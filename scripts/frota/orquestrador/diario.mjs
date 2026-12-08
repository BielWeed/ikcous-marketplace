/* eslint-disable security/detect-object-injection -- as chaves de `lojas` são refs validados por RE_REF antes de qualquer uso. */
/**
 * diario.mjs — o diário em disco de UMA execução do orquestrador da frota e a
 * trava local por PID (29/11/2026, tarefa 9 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * POR QUE EXISTE: o orquestrador fica ~2 h disparando runs em várias lojas.
 * Se o PC cair no meio, a próxima execução precisa saber o que já estava em
 * voo — sem isso ela dispararia de novo um apply que talvez já tenha gravado.
 *
 * A ORDEM DE CADA DISPARO (cada passo vai ao disco ANTES de voltar):
 *   anotarDisparo  DISPARANDO  antes de chamar a API (a intenção) — a
 *                              loja.mjs anota DEPOIS da vez no ritmo, logo
 *                              antes do POST: o Ctrl+C na fila não deixa
 *                              intenção falsa;
 *   anotarRun      EM_VOO      a API devolveu o id do run;
 *   anotarFim      TERMINOU    o run acabou (ou o disparo não deu id, ou
 *                              NAO_SAIU: a frota parou antes do POST).
 *   anotarPublicacao           (só publicar-functions de SUCESSO) a version/
 *                              updated_at da function no ar logo depois: a
 *                              âncora que a retomada confere.
 * E uma vez por execução, no fim, anotarFrota: o desfecho da frota
 * ({ estado, em }) — a próxima execução sabe se a anterior PAUSOU depois do
 * canário (é só isso que libera o --depois-do-canario do orquestrar-release).
 * Na retomada, `pendentes()` diz o que fazer com o que não acabou de vez:
 *   ESPERAR         tem id: esperar aquele run (esperar.mjs), nunca disparar;
 *   INCERTO_SEM_ID  caiu entre a intenção e a resposta: um run PODE ter
 *                   nascido, e só um humano olhando o Actions decide;
 *   RESOLVER_A_MAO  TERMINOU, mas INCERTO (resposta perdida, 5xx, sem id,
 *                   prazo…) ou LIMITE: nada prova que nenhum run nasceu.
 * Os dois últimos ficam pendentes — e o MESMO disparo é recusado por
 * `anotarDisparo`, nesta execução e nas próximas — até um humano conferir o
 * Actions e dizer como foi: `orquestrar-release.mjs --resolver <id>
 * --como-foi <rodou|nao-rodou|falhou-corrigido> --motivo "…"`, que grava pelo
 * `resolverDisparo` quem, quando, o quê e por quê (o FALHOU/RECUSADO, que
 * para a loja sem ficar pendente, se destrava do mesmo jeito; o apply só com
 * a ficha "a" provando). A regra é uma só (`esperaAlguem`), para as duas
 * perguntas.
 *
 * A TRAVA (trava.json na mesma pasta): { pid, host, desde }. Criada de uma vez
 * só (o conteúdo vai inteiro para um temporário e um hard link o publica com o
 * nome da trava; o link falha se a trava já existe). Trava de PID VIVO, de
 * outra máquina ou ilegível = recusa (TRAVADO / TRAVA_ILEGIVEL). Trava de PID
 * MORTO = velha: retomada com aviso, sob uma segunda trava curta
 * (trava.json.retomada) e relendo a trava depois de pegá-la — duas retomadas
 * ao mesmo tempo nunca apagam a trava viva uma da outra. PID reaproveitado
 * por outro programa parece vivo: recusa (o lado seguro; quem confere apaga
 * a trava à mão).
 *
 * A ESCRITA do diário é atômica: o JSON inteiro vai para
 * diario.json.tmp-<pid>-<n>, com fsync, e um rename o põe no lugar. A queda no
 * meio deixa o diário anterior inteiro; a sobra é apagada na reabertura, com
 * aviso. Diário ilegível ou de outra release recusa sem sobrescrever
 * (DIARIO_ILEGIVEL / OUTRA_RELEASE): pode haver run em voo descrito nele.
 *
 * SEM SEGREDO: o diário inteiro é varrido ao abrir/reconstruir do disco e cada
 * delta novo/modificado é varrido antes de ir ao disco; nome de campo de
 * segredo (token, senha, service_role…) ou valor com cara de chave (JWT, sbp_,
 * sb_secret_, ghp_, github_pat_, APP_USR-) recusa a operação.
 */

import * as fsNode from "node:fs";
import os from "node:os";
import path from "node:path";

export const VERSAO_DO_DIARIO = 1;
export const ARQUIVO_DO_DIARIO = "diario.json";
export const ARQUIVO_DA_TRAVA = "trava.json";
const SUFIXO_DA_RETOMADA = ".retomada";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_REF = /^[a-z]{20}$/;
/**
 * NAO_SAIU: o disparo anotado não chegou à API (a frota parou enquanto ele
 * esperava a vez no ritmo — disparar.mjs `antesDoPost`). Nenhum run nasceu:
 * não pede ninguém, não é falha e não conta como apply feito.
 */
const ESTADOS_DO_FIM = new Set([
  "SUCESSO",
  "FALHOU",
  "INCERTO",
  "RECUSADO",
  "LIMITE",
  "NAO_SAIU",
]);
/** Os desfechos de uma execução da frota (os estados de atualizarFrota). */
const ESTADOS_DA_FROTA = new Set([
  "PRONTA",
  "INVENTARIO_INVALIDO",
  "ENSAIO_VERMELHO",
  "CANARIO_PAROU",
  "PAUSA_POS_CANARIO",
  "FROTA_DIVIDIDA",
]);
/** Fins que não provam que nenhum run nasceu: só um humano encerra. */
const FINS_QUE_ESPERAM_UM_HUMANO = new Set(["INCERTO", "LIMITE"]);
/** Fins que param a loja (D-1: falha não repete sozinha) até um humano dizer como foi. */
const FINS_QUE_PARAM_A_LOJA = new Set(["FALHOU", "RECUSADO"]);
const MAXIMO_DO_COMO_FOI = 500;

/**
 * O que um humano diz de um disparo parado (orquestrar-release.mjs
 * --resolver): RODOU = conta como feito (apply nunca se repete); NAO_RODOU =
 * nada aconteceu, pode disparar de novo; FALHOU_CORRIGIDO = falhou, a causa
 * foi consertada, refaz.
 */
export const COMOS_DO_RESOLVER = Object.freeze([
  "rodou",
  "nao-rodou",
  "falhou-corrigido",
]);
const COMOS_SEM_EFEITO = new Set(["nao-rodou", "falhou-corrigido"]);

/** O disparo grava no banco (apply, ou o backfill do ledger)? */
const gravaNoBanco = (d) =>
  d.workflow === "aplicar-migrations.yml" ||
  Object.hasOwn(d.inputs ?? {}, "gravar_ledger");

/**
 * O disparo não deixou efeito: não chegou à API (NAO_SAIU), ou um humano
 * provou que não rodou / que falhou e refaz (resolverDisparo). Não conta como
 * apply feito, como falha anterior, nem como versão PARCIAL da loja.
 */
export const semEfeito = (d) =>
  d?.resultado?.estado === "NAO_SAIU" ||
  COMOS_SEM_EFEITO.has(d?.resolucao?.como);

/**
 * O disparo para a loja até um humano dizer como foi (resolverDisparo):
 * caído sem id (DISPARANDO), ou TERMINOU INCERTO/LIMITE/FALHOU/RECUSADO sem
 * resolução. O EM_VOO não: a frota espera o run sozinha.
 */
export const pedeResolver = (d) =>
  d?.situacao === "DISPARANDO" ||
  (d?.situacao === "TERMINOU" &&
    (FINS_QUE_ESPERAM_UM_HUMANO.has(d.resultado?.estado) ||
      FINS_QUE_PARAM_A_LOJA.has(d.resultado?.estado)) &&
    !d.resolucao);

/**
 * A prova que libera a resolução de um APPLY (nunca reaplicar o que talvez
 * rodou): a ficha "a" do lote (`prova.consulta` = a do disparo), lida num run
 * criado DEPOIS da intenção do disparo — POSITIVA para "rodou"; NEGATIVA E o
 * ledger lido sem nenhum arquivo do apply para "nao-rodou" e
 * "falhou-corrigido". Lança dizendo o que falta; devolve o que vai ao diário.
 */
function provaDoApplyResolvido(d, como, prova) {
  const quer = como === "rodou" ? "POSITIVA" : "NEGATIVA";
  const falta = (o) =>
    new Error(
      `o disparo ${d.id} é um apply (${d.inputs?.migracoes ?? "?"}): "${como}" só com a ficha "a" ${d.consulta} ${quer}, de um run criado depois do disparo (${d.disparadoEm})${como === "rodou" ? "" : ", e o ledger lido sem nenhum arquivo do apply"} — ${o}. Apply que talvez rodou nunca se libera para reaplicar`,
    );
  if (prova === null || typeof prova !== "object")
    throw falta("sem a ficha lida");
  if (prova.consulta !== d.consulta)
    throw falta(`a ficha lida é da consulta ${prova.consulta}`);
  if (prova.estado !== quer)
    throw falta(`a ficha lida está ${prova.estado}, não ${quer}`);
  if (!Number.isSafeInteger(prova.runId) || prova.runId <= 0)
    throw falta("a ficha lida não diz o run");
  const criado = Date.parse(String(prova.criadoEm ?? ""));
  if (!Number.isFinite(criado) || !(criado > Date.parse(d.disparadoEm)))
    throw falta(
      `o run da ficha (${prova.criadoEm ?? "sem data"}) não é de depois do disparo`,
    );
  const ledger = prova.ledger;
  if (
    como !== "rodou" &&
    (ledger?.lido !== true ||
      !Array.isArray(ledger.doApply) ||
      ledger.doApply.length !== 0)
  )
    throw falta(
      ledger?.lido === true
        ? `o ledger já tem ${[].concat(ledger.doApply ?? []).join(", ")}`
        : "o ledger da loja não foi lido",
    );
  return {
    consulta: prova.consulta,
    estado: prova.estado,
    runId: prova.runId,
    criadoEm: prova.criadoEm,
    ledger: {
      lido: ledger?.lido === true,
      doApply: Array.isArray(ledger?.doApply) ? [...ledger.doApply] : [],
    },
  };
}

/**
 * O disparo ainda pede alguém? Não terminou (em voo ou sem id), ou terminou
 * incerto/no limite e ninguém resolveu. A ÚNICA regra de `pendentes()` e da
 * recusa de disparo repetido em `anotarDisparo`.
 */
const esperaAlguem = (d) =>
  d.situacao !== "TERMINOU" ||
  (FINS_QUE_ESPERAM_UM_HUMANO.has(d.resultado?.estado) && !d.resolucao);

/** O que fazer na retomada com um disparo que `esperaAlguem`. */
const oQueFazerCom = (d) => {
  if (d.situacao === "TERMINOU") return "RESOLVER_A_MAO";
  return d.runId === null ? "INCERTO_SEM_ID" : "ESPERAR";
};

/** O nome de quem roda o orquestrador (para a resolução à mão). */
function usuarioReal() {
  try {
    return os.userInfo().username;
  } catch {
    return "?";
  }
}

const NOME_DE_SEGREDO =
  /token|secret|senha|password|passwd|apikey|api_key|authorization|cookie|service_role|private_key/i;
export const VALORES_DE_SEGREDO = [
  /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/,
  /\bsbp_[A-Za-z0-9]{20,}/,
  /\bsb_secret_[A-Za-z0-9_-]{8,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\b(?:APP_USR|TEST)-\d{6,}/,
];

/** Erro com `codigo` (TRAVADO, TRAVA_ILEGIVEL, DIARIO_ILEGIVEL, OUTRA_RELEASE). */
function recusa(codigo, mensagem) {
  return Object.assign(new Error(mensagem), { codigo });
}

/** Lança se algo no valor tem nome ou cara de segredo. */
export function exigirSemSegredo(valor, onde = "diário") {
  const visitar = (v, caminho) => {
    if (typeof v === "string") {
      if (VALORES_DE_SEGREDO.some((re) => re.test(v)))
        throw new Error(
          `${onde}: ${caminho} tem cara de segredo — o diário não grava segredo`,
        );
      return;
    }
    if (v === null || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      if (NOME_DE_SEGREDO.test(k))
        throw new Error(
          `${onde}: o campo ${caminho}.${k} tem nome de segredo — o diário não grava segredo`,
        );
      visitar(x, `${caminho}.${k}`);
    }
  };
  visitar(valor, "$");
}

/** O PID existe? `kill(pid, 0)` não mata: só pergunta. EPERM = existe. */
export function processoVivoReal(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

/**
 * Serialização JSON compacta incremental (sem pretty-print): os objetos de
 * loja e de disparo do estado nunca se alteram no lugar, então cada um é
 * serializado uma única vez (reserializar 300+ lojas a cada mutação era O(N²)).
 */
const jsonDoDisparo = new WeakMap();
const serializarDisparo = (d) => {
  let texto = jsonDoDisparo.get(d);
  if (texto === undefined) {
    texto = JSON.stringify(d);
    jsonDoDisparo.set(d, texto);
  }
  return texto;
};

const jsonDaLoja = new WeakMap();
const serializarLoja = (loja) => {
  let texto = jsonDaLoja.get(loja);
  if (texto === undefined) {
    if (loja && typeof loja === "object" && Array.isArray(loja.disparos)) {
      const { disparos, ...resto } = loja;
      const cabeca = JSON.stringify(resto).slice(0, -1);
      const virgula = cabeca.length > 1 ? "," : "";
      const corpo = disparos.map(serializarDisparo).join(",");
      texto = `${cabeca}${virgula}"disparos":[${corpo}]}`;
    } else {
      texto = JSON.stringify(loja);
    }
    jsonDaLoja.set(loja, texto);
  }
  return texto;
};

function textoDoDiario(novo) {
  const { lojas, ...resto } = novo;
  const cabeca = JSON.stringify(resto).slice(0, -1);
  const virgula = cabeca.length > 1 ? "," : "";
  const entradas = Object.entries(lojas)
    .map(([ref, l]) => `${JSON.stringify(ref)}:${serializarLoja(l)}`)
    .join(",");
  return `${cabeca}${virgula}"lojas":{${entradas}}}\n`;
}

/** Grava `texto` em `destino` de uma vez: temporário com fsync + `publicar`. */
function gravarInteiro(fs, destino, texto, temporario, publicar) {
  const fd = fs.openSync(temporario, "w");
  try {
    fs.writeSync(fd, texto);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    publicar(temporario, destino);
  } finally {
    // depois do link a trava é o outro nome; depois do rename o temporário
    // já não existe; depois de uma falha, a sobra sai
    try {
      fs.unlinkSync(temporario);
    } catch {
      /* já não existe */
    }
  }
}

/** Lê uma trava: { pid, host, desde } ou "ILEGIVEL"; null se não existe. */
function lerTrava(fs, caminho) {
  let texto;
  try {
    texto = fs.readFileSync(caminho, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw e;
  }
  try {
    const t = JSON.parse(texto);
    if (!Number.isSafeInteger(t?.pid) || t.pid <= 0) return "ILEGIVEL";
    if (typeof t.host !== "string") return "ILEGIVEL";
    return t;
  } catch {
    return "ILEGIVEL";
  }
}

/**
 * Abre (ou retoma) o diário da release `sha` na `pasta`, pegando a trava.
 * Devolve { diario, retomada, avisos }; recusa lançando erro com `codigo`.
 * deps: fs, pid, host, processoVivo(pid), relogio { agora() }.
 */
export function abrirDiario({
  pasta,
  sha,
  fs = fsNode,
  pid = process.pid,
  host = os.hostname(),
  processoVivo = processoVivoReal,
  relogio = { agora: () => Date.now() },
  usuario = usuarioReal(),
}) {
  if (!RE_SHA.test(String(sha))) throw new Error(`sha inválido: ${sha}`);
  if (typeof pasta !== "string" || pasta === "")
    throw new Error("pasta do diário ausente");
  fs.mkdirSync(pasta, { recursive: true });
  const caminhoTrava = path.join(pasta, ARQUIVO_DA_TRAVA);
  const caminhoRetomada = caminhoTrava + SUFIXO_DA_RETOMADA;
  const caminhoDiario = path.join(pasta, ARQUIVO_DO_DIARIO);
  const agoraIso = () => new Date(relogio.agora()).toISOString();
  const minhaTrava = () =>
    `${JSON.stringify({ pid, host, desde: agoraIso() })}\n`;
  let seq = 0;
  const temporario = (base) => `${base}.tmp-${pid}-${++seq}`;
  const avisos = [];

  /** Cria a trava `caminho` só se ela não existe. true = pegou. */
  const criarTrava = (caminho) => {
    try {
      gravarInteiro(
        fs,
        caminho,
        minhaTrava(),
        temporario(caminho),
        (de, para) => fs.linkSync(de, para),
      );
      return true;
    } catch (e) {
      if (e?.code === "EEXIST") return false;
      throw e;
    }
  };

  const descrever = (t) => `PID ${t.pid} em ${t.host} desde ${t.desde ?? "?"}`;

  /** A trava `t` (lida) é de alguém que ainda pode estar rodando? */
  const avaliar = (t, nome) => {
    if (t === "ILEGIVEL")
      throw recusa(
        "TRAVA_ILEGIVEL",
        `${nome} existe mas não se lê: confira se há orquestrador rodando e apague ${nome} à mão`,
      );
    if (t.host !== host)
      throw recusa(
        "TRAVADO",
        `${nome} é de outra máquina (${descrever(t)}): o PID de lá não se confere daqui`,
      );
    if (t.pid === pid || processoVivo(t.pid))
      throw recusa(
        "TRAVADO",
        `outro orquestrador está rodando (${descrever(t)}); se não houver, apague ${nome} à mão`,
      );
  };

  /** Retoma a trava velha `velha` sob a trava curta de retomada. */
  const retomar = (velha) => {
    if (!criarTrava(caminhoRetomada)) {
      const r = lerTrava(fs, caminhoRetomada);
      if (r === null) return false; // terminou agora: tenta de novo
      avaliar(r, `${ARQUIVO_DA_TRAVA}${SUFIXO_DA_RETOMADA}`);
      // a retomada que caiu no meio (PID morto): sai e tenta de novo
      fs.unlinkSync(caminhoRetomada);
      avisos.push(
        `sobra de uma retomada interrompida (${descrever(r)}) apagada`,
      );
      return false;
    }
    try {
      // RELER sob a trava de retomada: outro pode ter retomado entre a
      // leitura e aqui, e a trava de agora é a dele, viva
      const agora = lerTrava(fs, caminhoTrava);
      if (agora !== null) {
        if (
          agora === "ILEGIVEL" ||
          agora.pid !== velha.pid ||
          agora.host !== velha.host ||
          agora.desde !== velha.desde
        )
          return false;
        fs.unlinkSync(caminhoTrava);
      }
      if (!criarTrava(caminhoTrava)) return false;
      avisos.push(
        `trava velha retomada: ${descrever(velha)} não está mais rodando — o diário diz o que ficou em voo`,
      );
      return true;
    } finally {
      fs.unlinkSync(caminhoRetomada);
    }
  };

  const travar = () => {
    for (let i = 0; i < 4; i++) {
      if (criarTrava(caminhoTrava)) return;
      const t = lerTrava(fs, caminhoTrava);
      if (t === null) continue; // sumiu entre o link e a leitura
      avaliar(t, ARQUIVO_DA_TRAVA);
      if (retomar(t)) return;
    }
    throw recusa(
      "TRAVADO",
      `a trava ${ARQUIVO_DA_TRAVA} mudou de dono várias vezes seguidas: outro orquestrador está começando agora`,
    );
  };

  const soltar = () => {
    const t = lerTrava(fs, caminhoTrava);
    if (t !== null && t !== "ILEGIVEL" && t.pid === pid && t.host === host)
      fs.unlinkSync(caminhoTrava);
  };

  travar();

  let estado;
  let retomada = false;
  try {
    for (const nome of fs.readdirSync(pasta)) {
      if (nome.startsWith(`${ARQUIVO_DO_DIARIO}.tmp-`)) {
        fs.unlinkSync(path.join(pasta, nome));
        avisos.push(
          `sobra de uma escrita interrompida apagada: ${nome} (o diário inteiro é o ${ARQUIVO_DO_DIARIO})`,
        );
      }
    }
    if (fs.existsSync(caminhoDiario)) {
      try {
        estado = JSON.parse(fs.readFileSync(caminhoDiario, "utf8"));
      } catch (e) {
        throw recusa(
          "DIARIO_ILEGIVEL",
          `${ARQUIVO_DO_DIARIO} não se lê (${String(e?.message).slice(0, 120)}): pode haver run em voo descrito nele — conferir à mão, nunca apagar sem olhar`,
        );
      }
      if (
        estado?.versao !== VERSAO_DO_DIARIO ||
        estado.lojas === null ||
        typeof estado.lojas !== "object"
      )
        throw recusa(
          "DIARIO_ILEGIVEL",
          `${ARQUIVO_DO_DIARIO} não é um diário da versão ${VERSAO_DO_DIARIO}`,
        );
      if (estado.sha !== sha)
        throw recusa(
          "OUTRA_RELEASE",
          `${ARQUIVO_DO_DIARIO} é da release ${estado.sha}, e esta é ${sha}: use outra pasta de saída`,
        );
      try {
        exigirSemSegredo(estado);
      } catch (e) {
        throw recusa("DIARIO_ILEGIVEL", `${ARQUIVO_DO_DIARIO}: ${e.message}`);
      }
      retomada = true;
    } else {
      estado = {
        versao: VERSAO_DO_DIARIO,
        sha,
        iniciadoEm: agoraIso(),
        atualizadoEm: agoraIso(),
        lojas: {},
      };
    }
  } catch (e) {
    soltar();
    throw e;
  }

  let fechado = false;
  /**
   * Valida `delta` (o dado novo ou alterado) contra segredos, grava o diário
   * inteiro em JSON compacto de forma atômica (temp + fsync + rename) e só
   * então troca `estado`: falha ou recusa deixam `estado` e disco intactos.
   */
  const gravar = (novo, delta) => {
    exigirSemSegredo(delta);
    const paraGravar = { ...novo, atualizadoEm: agoraIso() };
    gravarInteiro(
      fs,
      caminhoDiario,
      textoDoDiario(paraGravar),
      temporario(caminhoDiario),
      (de, para) => fs.renameSync(de, para),
    );
    estado = paraGravar;
  };
  if (!retomada) gravar({ ...estado, lojas: { ...estado.lojas } }, estado);

  const aberto = () => {
    if (fechado) throw new Error("diário fechado");
  };
  const acharDisparoComIndice = (e, id) => {
    const ref = String(id).split("#")[0];
    const loja = e.lojas[ref];
    const disparos = loja?.disparos;
    const indice = Array.isArray(disparos)
      ? disparos.findIndex((x) => x.id === id)
      : -1;
    if (indice < 0) throw new Error(`disparo desconhecido no diário: ${id}`);
    return { ref, loja, disparos, indice, disparo: disparos[indice] };
  };
  const comDisparoSubstituido = (
    e,
    ref,
    loja,
    disparos,
    indice,
    atualizado,
  ) => {
    const novosDisparos = disparos.slice();
    novosDisparos[indice] = atualizado;
    return {
      ...e,
      lojas: {
        ...e.lojas,
        [ref]: { ...loja, disparos: novosDisparos },
      },
    };
  };
  const pendentesDe = (e) =>
    Object.entries(e.lojas).flatMap(([loja, l]) =>
      l.disparos.filter(esperaAlguem).map((d) => ({
        id: d.id,
        loja,
        etapa: d.etapa,
        consulta: d.consulta,
        workflow: d.workflow,
        situacao: d.situacao,
        runId: d.runId,
        resultado: d.resultado ? { ...d.resultado } : null,
        oQueFazer: oQueFazerCom(d),
      })),
    );

  const diario = {
    /** Anota a INTENÇÃO de disparar (antes da API). Devolve o id do disparo. */
    anotarDisparo(loja, { etapa, consulta = null, disparo }) {
      aberto();
      if (!RE_REF.test(String(loja))) throw new Error(`ref inválido: ${loja}`);
      if (typeof etapa !== "string" || etapa === "")
        throw new Error("etapa ausente");
      const lojaAtual = estado.lojas[loja];
      const listaAtual = lojaAtual?.disparos ?? [];
      const igual = (d) =>
        esperaAlguem(d) &&
        d.workflow === disparo.workflow &&
        d.ref === disparo.ref &&
        JSON.stringify(d.inputs) === JSON.stringify(disparo.inputs);
      const pendente = listaAtual.find(igual);
      if (pendente)
        throw new Error(
          `o mesmo disparo já está pendente na loja ${loja} (${disparo.workflow}): esperar o run ou conferir o Actions e resolver o anterior (node scripts/frota/orquestrar-release.mjs --resolver ${pendente.id} --como-foi <${COMOS_DO_RESOLVER.join("|")}> --motivo "<o que foi conferido>" --sha <sha> --saida "<pasta>"), nunca disparar de novo`,
        );
      const id = `${loja}#${listaAtual.length + 1}`;
      const entrada = {
        id,
        etapa,
        consulta,
        workflow: disparo.workflow,
        ref: disparo.ref,
        inputs: disparo.inputs ? structuredClone(disparo.inputs) : {},
        situacao: "DISPARANDO",
        runId: null,
        disparadoEm: agoraIso(),
        terminouEm: null,
        resultado: null,
      };
      const novo = {
        ...estado,
        lojas: {
          ...estado.lojas,
          [loja]: { ...(lojaAtual ?? {}), disparos: [...listaAtual, entrada] },
        },
      };
      gravar(novo, entrada);
      return id;
    },
    /** A API devolveu o id do run: EM_VOO. O mesmo id de novo não muda nada. */
    anotarRun(id, runId) {
      aberto();
      if (!Number.isSafeInteger(runId) || runId <= 0)
        throw new Error(`id de run inválido: ${runId}`);
      const {
        ref,
        loja,
        disparos,
        indice,
        disparo: d,
      } = acharDisparoComIndice(estado, id);
      if (d.situacao === "EM_VOO" && d.runId === runId) return;
      if (d.situacao !== "DISPARANDO")
        throw new Error(
          `o disparo ${id} já está ${d.situacao} (run ${d.runId}): não se troca o run`,
        );
      const atualizado = { ...d, situacao: "EM_VOO", runId };
      gravar(
        comDisparoSubstituido(estado, ref, loja, disparos, indice, atualizado),
        { situacao: atualizado.situacao, runId },
      );
    },
    /** O disparo acabou: { estado, motivo?, conclusao? }. Uma vez só. */
    anotarFim(id, { estado: fim, motivo = null, conclusao = null }) {
      aberto();
      if (!ESTADOS_DO_FIM.has(fim))
        throw new Error(`estado do fim inválido: ${fim}`);
      const {
        ref,
        loja,
        disparos,
        indice,
        disparo: d,
      } = acharDisparoComIndice(estado, id);
      if (d.situacao === "TERMINOU")
        throw new Error(`o disparo ${id} já terminou (${d.resultado?.estado})`);
      const resultado = {
        estado: fim,
        motivo:
          motivo && typeof motivo === "object"
            ? structuredClone(motivo)
            : motivo,
        conclusao:
          conclusao && typeof conclusao === "object"
            ? structuredClone(conclusao)
            : conclusao,
      };
      const atualizado = {
        ...d,
        situacao: "TERMINOU",
        terminouEm: agoraIso(),
        resultado,
      };
      gravar(
        comDisparoSubstituido(estado, ref, loja, disparos, indice, atualizado),
        { resultado },
      );
    },
    /**
     * A function que o run de SUCESSO publicou, como ela está no ar logo
     * depois ({ version, updatedAt } da lista de functions): a âncora que a
     * retomada confere — mudou depois = alguém publicou por cima. Uma vez só;
     * a mesma de novo não muda nada, outra recusa (a âncora não se troca).
     * Disparo de UMA function: a âncora é `publicacao` (`funcao`, se vier,
     * tem de ser a dele). Disparo em LOTE ("a,b,c", um run publica as três):
     * uma âncora por function em `publicacoes[funcao]`, e `funcao` é
     * obrigatória e tem de ser uma do disparo.
     */
    anotarPublicacao(
      id,
      { version = null, updatedAt = null, funcao = null } = {},
    ) {
      aberto();
      const versaoOk =
        version === null || (Number.isSafeInteger(version) && version >= 0);
      const quandoOk =
        updatedAt === null ||
        (typeof updatedAt === "number" && Number.isFinite(updatedAt)) ||
        (typeof updatedAt === "string" && updatedAt !== "");
      if (!versaoOk || !quandoOk || (version === null && updatedAt === null))
        throw new Error(
          `anotarPublicacao: publicação sem version/updatedAt válidos (${JSON.stringify({ version, updatedAt })})`,
        );
      const {
        ref,
        loja,
        disparos,
        indice,
        disparo: d,
      } = acharDisparoComIndice(estado, id);
      if (d.situacao !== "TERMINOU" || d.resultado?.estado !== "SUCESSO")
        throw new Error(
          `o disparo ${id} está ${d.situacao}${d.resultado ? ` (${d.resultado.estado})` : ""}: só o run de SUCESSO tem publicação a anotar`,
        );
      const nomes = String(d.inputs?.functions ?? "")
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const emLote = nomes.length > 1;
      if (
        emLote
          ? !nomes.includes(funcao)
          : funcao !== null && funcao !== nomes[0]
      )
        throw new Error(
          `anotarPublicacao: ${emLote ? "o disparo em lote pede a function, e" : ""} ${JSON.stringify(funcao)} não é do disparo ${id} (${nomes.join(",")})`,
        );
      const atual = emLote
        ? new Map(Object.entries(d.publicacoes ?? {})).get(funcao)
        : d.publicacao;
      if (atual) {
        if (atual.version === version && atual.updatedAt === updatedAt) return;
        throw new Error(
          `a publicação ${emLote ? `de ${funcao} ` : ""}do disparo ${id} já anotada (version ${atual.version}, updatedAt ${atual.updatedAt}): a âncora não se troca`,
        );
      }
      const ancora = { version, updatedAt, anotadaEm: agoraIso() };
      const atualizado = emLote
        ? { ...d, publicacoes: { ...(d.publicacoes ?? {}), [funcao]: ancora } }
        : { ...d, publicacao: ancora };
      gravar(
        comDisparoSubstituido(estado, ref, loja, disparos, indice, atualizado),
        emLote ? { [funcao]: ancora } : ancora,
      );
    },
    /**
     * Um humano conferiu o Actions e diz como foi um disparo que parou a loja
     * (pedeResolver: caído sem id, INCERTO, LIMITE, FALHOU, RECUSADO) — é o
     * que o `orquestrar-release.mjs --resolver` grava. `como` =
     * COMOS_DO_RESOLVER; `motivo` = o que foi conferido (texto, sem
     * segredo). Grava { como, motivo, quem, quando, prova? }; o resultado
     * registrado não muda, e NADA é disparado. Na execução seguinte: "rodou"
     * conta como feito; "nao-rodou" e "falhou-corrigido" não deixaram efeito
     * (semEfeito) e o passo pode sair de novo. O APPLY só com a ficha "a"
     * (provaDoApplyResolvido); o backfill do ledger, nunca (é com o dono); a
     * publicação de function nunca como "rodou" (sairia sem prova de boot).
     */
    resolverDisparo(id, { como, motivo, prova = null } = {}) {
      aberto();
      if (!COMOS_DO_RESOLVER.includes(como))
        throw new Error(
          `resolverDisparo: como-foi precisa ser ${COMOS_DO_RESOLVER.join(", ")} (veio ${JSON.stringify(como)})`,
        );
      if (
        typeof motivo !== "string" ||
        motivo.trim() === "" ||
        motivo.length > MAXIMO_DO_COMO_FOI
      )
        throw new Error(
          `resolverDisparo: o motivo (o que foi conferido) é um texto de 1 a ${MAXIMO_DO_COMO_FOI} caracteres`,
        );
      const {
        ref,
        loja,
        disparos,
        indice,
        disparo: d,
      } = acharDisparoComIndice(estado, id);
      if (!pedeResolver(d))
        throw new Error(
          `o disparo ${id} está ${d.situacao}${d.resultado ? ` (${d.resultado.estado})` : ""}${d.resolucao ? ", já resolvido" : ""}: só se resolve o que caiu sem id, o INCERTO, o LIMITE, o FALHOU ou o RECUSADO (o EM_VOO a frota espera sozinha)`,
        );
      if (Object.hasOwn(d.inputs ?? {}, "gravar_ledger"))
        throw new Error(
          `o disparo ${id} grava o ledger (backfill): não se resolve por este comando — diagnóstico com o dono`,
        );
      if (d.workflow === "publicar-functions.yml" && como === "rodou")
        throw new Error(
          `o disparo ${id} publica function: "rodou" deixaria a function sem prova de boot — use nao-rodou ou falhou-corrigido (a frota republica e prova)`,
        );
      const provaGravada = gravaNoBanco(d)
        ? provaDoApplyResolvido(d, como, prova)
        : null;
      const resolucao = {
        como,
        motivo: motivo.trim(),
        quem: `${usuario}@${host}`,
        quando: agoraIso(),
        ...(provaGravada ? { prova: provaGravada } : {}),
      };
      const atualizado =
        d.situacao === "DISPARANDO"
          ? {
              ...d,
              situacao: "TERMINOU",
              terminouEm: agoraIso(),
              resultado: {
                estado: "INCERTO",
                motivo: "SEM_ID",
                conclusao: null,
              },
              resolucao,
            }
          : { ...d, resolucao };
      gravar(
        comDisparoSubstituido(estado, ref, loja, disparos, indice, atualizado),
        resolucao,
      );
    },
    /**
     * A forma antiga (sem comando que a chame): grava { comoFoi, quem, quando }
     * num INCERTO/LIMITE e o disparo deixa de ser pendente — conta como feito
     * (o mesmo que o "rodou" de resolverDisparo, sem a guarda do apply). O
     * comando usa resolverDisparo.
     */
    resolverIncerto(id, { comoFoi } = {}) {
      aberto();
      if (
        typeof comoFoi !== "string" ||
        comoFoi.trim() === "" ||
        comoFoi.length > MAXIMO_DO_COMO_FOI
      )
        throw new Error(
          `resolverIncerto: diga como foi (texto de 1 a ${MAXIMO_DO_COMO_FOI} caracteres)`,
        );
      const {
        ref,
        loja,
        disparos,
        indice,
        disparo: d,
      } = acharDisparoComIndice(estado, id);
      const semId = d.situacao === "DISPARANDO";
      if (!semId && (!esperaAlguem(d) || d.situacao !== "TERMINOU"))
        throw new Error(
          `o disparo ${id} está ${d.situacao}${d.resultado ? ` (${d.resultado.estado})` : ""}${d.resolucao ? ", já resolvido" : ""}: só se resolve à mão o INCERTO, o LIMITE ou o que caiu sem id`,
        );
      const resolucao = {
        comoFoi: comoFoi.trim(),
        quem: `${usuario}@${host}`,
        quando: agoraIso(),
      };
      const atualizado = semId
        ? {
            ...d,
            situacao: "TERMINOU",
            terminouEm: agoraIso(),
            resultado: { estado: "INCERTO", motivo: "SEM_ID", conclusao: null },
            resolucao,
          }
        : { ...d, resolucao };
      gravar(
        comDisparoSubstituido(estado, ref, loja, disparos, indice, atualizado),
        resolucao,
      );
    },
    /**
     * O desfecho da execução da frota (um dos estados de atualizarFrota): vai
     * ao disco e troca o da execução anterior. `depoisDoCanario` = a execução
     * rodou com --depois-do-canario (um humano já conferiu o login no
     * canário): a FROTA_DIVIDIDA dela continua valendo a flag na seguinte.
     */
    anotarFrota(desfecho, { depoisDoCanario = false } = {}) {
      aberto();
      if (!ESTADOS_DA_FROTA.has(desfecho))
        throw new Error(
          `anotarFrota: desfecho da frota inválido ${JSON.stringify(desfecho)}`,
        );
      const frota = {
        estado: desfecho,
        em: agoraIso(),
        depoisDoCanario: depoisDoCanario === true,
      };
      const novo = { ...estado, frota };
      gravar(novo, frota);
    },
    /** O que ainda pede alguém, com o que fazer na retomada. */
    pendentes: () => pendentesDe(estado),
    /** Os pendentes agrupados por loja. */
    emVoo() {
      const porLoja = {};
      for (const p of pendentesDe(estado)) (porLoja[p.loja] ??= []).push(p);
      return porLoja;
    },
    /** Cópia do diário inteiro (para o resumo). */
    estado: () => structuredClone(estado),
    /** Solta a trava (só se ainda for desta execução). */
    fechar() {
      if (fechado) return;
      fechado = true;
      soltar();
    },
  };
  return { diario, retomada, avisos };
}
