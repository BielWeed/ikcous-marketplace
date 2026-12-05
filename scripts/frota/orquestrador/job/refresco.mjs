/* eslint-disable security/detect-object-injection -- os índices e nomes indexados são constantes deste arquivo (CHAVES_DA_LEITURA e a lista fechada de leituras que as deps precisam ter), nunca entrada remota. */
/**
 * refresco.mjs — o refresco final do job da frota (01/12/2026, T6u da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B1 e B4).
 *
 * POR QUE EXISTE: a prova de banco ("ficha a") que deixa uma loja PRONTA vale
 * 6 h (validadeDaEvidenciaHoras), e o job dura até 5 h 15: uma loja que ficou
 * PRONTA cedo chega ao fim com a ficha velha, e o portão (T9/T10) a recusaria
 * depois. Antes de o job gravar o resumo, cada loja PRONTA cuja ficha tem MAIS
 * de 3 h (`IDADE_MAXIMA_DA_FICHA_MS`) tem a ficha refeita: 1 `conferir` (só
 * leitura) por lote vencido, pelo MESMO `dispararRun`/`esperarRun` da loja.mjs,
 * contra o `api`/`lerRun` do transporte local (T3) — nenhum run no GitHub.
 *
 * O QUE ELE FAZ (as fases):
 *   1. LÊ, loja por loja (as PRONTA que não são o canário; `CONCORRENCIA_LEITURA_REFRESCO`, hoje 16, ao mesmo tempo),
 *      a prontidão do banco pelo MESMO leitor da loja.mjs (prontidaoDaLoja
 *      com `partes: ["banco"]`) e separa: FRESCA (nenhuma ficha com mais de
 *      3 h), VENCIDA (alguma ficha a refazer: mais de 3 h, ou sem evidência
 *      porque passou da validade) ou NEGATIVA (o ledger perdeu uma versão, a
 *      ficha diz que o banco diverge, o portão pede outra coisa que não
 *      conferir, ou o ledger não se leu);
 *   2. DISPARA os conferir das VENCIDAS: um por (workflow, ref, inputs) igual,
 *      isto é, um por lote vencido de cada loja; o mesmo conferir pedido por
 *      duas lojas sai UMA vez. Até `emVoo` ao mesmo tempo, pelo ritmo do job;
 *   3. RELÊ cada loja VENCIDA e só a mantém PRONTA se o banco está pronto e cada
 *      ficha refeita voltou POSITIVA E é a do run que o refresco disparou (a
 *      leitura de um run alheio, mais novo, decidiria no lugar dele: mesma
 *      guarda RUN_ALHEIO da loja.mjs).
 *
 * O QUE ACONTECE COM A LOJA (REDESENHO B1 — nada fica PRONTA sem prova):
 *   REFRESCO_NEGATIVO       a ficha refeita NÃO voltou positiva: run que
 *                           falhou, INCERTO (prazo, API), dispatch recusado ou
 *                           incerto, leitura que falhou, ficha NEGATIVA, ledger
 *                           sem versão. A loja vira PARADA;
 *   REFRESCO_NAO_ALCANCOU   o refresco NÃO chegou a ela: passaram os 300 min
 *                           (`COMECO_MAXIMO_DO_REFRESCO_MS`: depois disso nada
 *                           novo sai), o prazo de FIM (315 min) chegou ou o
 *                           GitHub recusou por limite de requisições (a
 *                           releitura que a cota impede é "sem evidência";
 *                           ficha NEGATIVA ou run alheio é da loja, com cota
 *                           ou sem ela). A loja vira PARADA também (ficha vencida
 *                           não alcançada NÃO é PRONTA), mas o motivo diz que
 *                           NADA foi achado de errado: rodar de novo continua.
 * Qualquer das duas faz `codigo` = 1 (o código de saída não é 0) e `estado` =
 * FROTA_DIVIDIDA; `linhasDoResumo` diz qual loja e por quê.
 *
 * NUNCA `aplicar-migrations.yml`, NUNCA `gravar_ledger`: o único disparo é o
 * conferir só leitura (consulta, projeto, expected_sha), montado pelo MESMO
 * `passosDeConserto` do portão e conferido por `disparoEhSoLeitura` antes de
 * sair. Ficha NEGATIVA, ledger sem versão ou qualquer passo que não seja
 * conferir NUNCA é consertado aqui: a loja só sai de PRONTA.
 *
 * GH SÓ PELO EMBRULHO: este arquivo não importa gh, spawn nem fetch. As
 * leituras do portão vêm de `deps` (as do job, T6r: `listarRuns`/`logDoRun`
 * da evidência combinada, o gh embrulhado em `deps.rodarGh`/`deps.api` e o
 * `deps.orcamento`, que só se CONSULTA aqui: o 403/429 de cota do GitHub
 * (`cota: true`) fecha o refresco, nada novo é lido nem disparado; o piso
 * de 150 restantes NÃO fecha, porque a cota que sobra dele é para a ficha "a"
 * final), e o disparo vai pelo `api` do transporte, que não fala com o GitHub. O refresco exige `deps.rodarGh`, `deps.api` e `deps.orcamento`
 * só para recusar quem passar as dependências cruas do portão.
 *
 * O PRAZO: nenhum conferir sai a partir de `inicioMs + 300 min`
 * (`antesDoPost` pergunta de novo depois da vez no ritmo), e nenhuma espera
 * passa de `inicioMs + fimMs` (315 min): `esperarRun` recebe o menor entre o
 * prazo da etapa e o que falta até o fim. Nenhuma leitura começa depois do
 * fim. Quem chama (T6v-3) ainda encerra o transporte, grava livro, resumo e
 * manifesto e sai.
 *
 * O QUE NÃO FAZ: não anota no diário (conferir é só leitura, e um conferir
 * que falhasse ali viraria FALHA_ANTERIOR e travaria a loja na próxima
 * execução); não muda o que recebeu; não repete nada (rodar de novo só refaz
 * as fichas que voltaram a passar de 3 h); não lê functions.
 *
 * ENTRADAS: `lojas` = o `lojas` de atualizarFrota; `inventario` = o do job
 * (cada loja com `canal`); `ensaio` = o ensaio do job (`lojas[].shasServidos`);
 * `release` = { sha, canais, contexto }; `deps` = dependenciasDoJob(); `transporte`
 * = { api, lerRun }; `relogio`, `ritmo`, `disjuntor`, `repo`; `inicioMs` = o
 * início do processo; `valoresSecretos` = valores exatos que nunca podem sair
 * em mensagem (o token da org).
 *
 * DEVOLVE { estado (PRONTA | FROTA_DIVIDIDA), codigo (0 | 1: o código de saída
 * não pode ser menor), lojas (as da entrada, com o refresco aplicado: as
 * tocadas ganham `refresco` e os passos `etapa: "refresco"`), frescas,
 * refrescadas, rebaixadas (REFRESCO_NEGATIVO), naoAlcancadas
 * (REFRESCO_NAO_ALCANCOU), disparos, fechadoPor, linhasDoResumo }.
 */

import {
  mapearEmParalelo,
  passosDeConserto,
  prontidaoDaLoja,
} from "../../publicar-release.mjs";
import { exigirSemSegredo } from "../diario.mjs";
import { dispararRun } from "../disparar.mjs";
import {
  PRAZOS_POR_ETAPA_MS,
  REPO_DA_FROTA,
  criarDisjuntor,
  esperarRun,
} from "../esperar.mjs";
import { PRAZO_DE_FIM_MS } from "./janela.mjs";

/** Ficha "a" com MAIS que isto é refeita (a validade do portão é 6 h). */
export const IDADE_MAXIMA_DA_FICHA_MS = 3 * 3_600_000;
/** A partir daqui (do início do processo) nenhum conferir novo sai. */
export const COMECO_MAXIMO_DO_REFRESCO_MS = 300 * 60_000;
export const MOTIVO_REFRESCO_NEGATIVO = "REFRESCO_NEGATIVO";
export const MOTIVO_REFRESCO_NAO_ALCANCOU = "REFRESCO_NAO_ALCANCOU";
/** O único workflow que o refresco dispara. */
export const WORKFLOW_DO_REFRESCO = "conferir-banco-da-loja.yml";
/**
 * Quantas lojas PRONTA as Fases 1 e 3 leem ao mesmo tempo (só leitura de
 * prontidão do banco; cada loja é um projeto Supabase separado).
 */
export const CONCORRENCIA_LEITURA_REFRESCO = 16;
/**
 * Conferires simultâneos da Fase 2 (só `conferir-banco-da-loja.yml`, 100% HTTP
 * read-only sem Docker): padrão 10, teto 20.
 */
export const EM_VOO_PADRAO = 10;
export const EM_VOO_MAXIMO = 20;

const MOTIVO_DO_ORCAMENTO = "ORCAMENTO_DA_API";
const MOTIVO_DO_COMECO = "COMECO_DO_REFRESCO";
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAXIMO_DA_MENSAGEM = 300;
/** As únicas chaves que um conferir só leitura leva (ordenadas). */
const CHAVES_DA_LEITURA = Object.freeze([
  "consulta",
  "expected_sha",
  "projeto",
]);

const ehFuncao = (f) => typeof f === "function";
const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function exigir(condicao, mensagem) {
  if (!condicao) throw new Error(`refrescarFichas: ${mensagem}`);
}

/**
 * O disparo é um conferir SÓ LEITURA? O workflow é o de conferência e as
 * únicas chaves são consulta, projeto e expected_sha: `gravar_ledger` e
 * `confirmar` (que gravam o ledger), `migracoes` (apply) e qualquer outra
 * chave reprovam. Função pura.
 */
export function disparoEhSoLeitura(disparo) {
  if (!ehObjeto(disparo) || disparo.workflow !== WORKFLOW_DO_REFRESCO)
    return false;
  if (!ehObjeto(disparo.inputs)) return false;
  const chaves = Object.keys(disparo.inputs).sort();
  return (
    chaves.length === CHAVES_DA_LEITURA.length &&
    chaves.every((k, i) => k === CHAVES_DA_LEITURA[i])
  );
}

/** Tudo que pode recusar, ANTES de qualquer leitura ou disparo. */
function validar(o) {
  exigir(ehObjeto(o), "as opções precisam ser um objeto");
  const {
    lojas,
    inventario,
    ensaio,
    release,
    deps,
    transporte,
    relogio,
    ritmo,
    disjuntor,
    repo,
    inicioMs,
    emVoo,
    idadeMaximaMs,
    comecoMaximoMs,
    fimMs,
    valoresSecretos,
    passosDeConserto: injetado,
  } = o;
  exigir(
    Array.isArray(lojas) &&
      lojas.every((l) => ehObjeto(l) && typeof l.ref === "string"),
    "sem as lojas (o `lojas` de atualizarFrota)",
  );
  exigir(
    ehObjeto(inventario) && Array.isArray(inventario.lojas),
    "sem o inventário do job (inventario.lojas)",
  );
  exigir(
    ehObjeto(ensaio) && Array.isArray(ensaio.lojas),
    "sem o ensaio do job (ensaio.lojas com os SHAs que cada loja serve)",
  );
  exigir(
    ehObjeto(release) &&
      RE_SHA.test(String(release.sha)) &&
      ehObjeto(release.canais) &&
      ehObjeto(release.contexto) &&
      Array.isArray(release.contexto.requeridas) &&
      ehObjeto(release.contexto.ctxConserto),
    "release sem sha, canais ou contexto (contextoDaRelease)",
  );
  exigir(ehObjeto(deps), "sem as dependências do job");
  for (const nome of [
    "migrationList",
    "listarMigrationsNoSha",
    "listarRuns",
    "logDoRun",
    "arvoreIgual",
  ])
    exigir(ehFuncao(deps[nome]), `deps sem ${nome} (as leituras do portão)`);
  for (const nome of ["rodarGh", "api"])
    exigir(
      ehFuncao(deps[nome]),
      `deps sem ${nome} embrulhado (as dependências são as de dependenciasDoJob, T6r)`,
    );
  exigir(
    ehObjeto(deps.orcamento) && ehFuncao(deps.orcamento.motivo),
    "deps sem o orçamento da API (deps.orcamento, T6r)",
  );
  exigir(
    ehObjeto(transporte) &&
      ehFuncao(transporte.api) &&
      ehFuncao(transporte.lerRun),
    "sem o transporte local ({ api, lerRun })",
  );
  exigir(
    ehObjeto(relogio) && ehFuncao(relogio.agora) && ehFuncao(relogio.dormir),
    "sem relógio ({ agora, dormir })",
  );
  exigir(ehObjeto(ritmo) && ehFuncao(ritmo.vez), "sem ritmo (criarRitmo)");
  exigir(
    disjuntor === undefined ||
      (ehObjeto(disjuntor) && ehFuncao(disjuntor.aberto)),
    "disjuntor, se vier, é o criarDisjuntor()",
  );
  exigir(
    repo === undefined || (typeof repo === "string" && RE_REPO.test(repo)),
    "repo, se vier, é dono/nome",
  );
  exigir(Number.isFinite(inicioMs), "sem inicioMs (o início do processo, ms)");
  exigir(
    Number.isInteger(emVoo) && emVoo >= 1 && emVoo <= EM_VOO_MAXIMO,
    `emVoo precisa ser um inteiro de 1 a ${EM_VOO_MAXIMO}`,
  );
  exigir(
    Number.isFinite(idadeMaximaMs) && idadeMaximaMs > 0,
    "idadeMaximaMs precisa ser um número positivo",
  );
  exigir(
    Number.isFinite(comecoMaximoMs) && comecoMaximoMs > 0,
    "comecoMaximoMs precisa ser um número positivo",
  );
  exigir(
    Number.isFinite(fimMs) && fimMs > comecoMaximoMs,
    "fimMs precisa passar de comecoMaximoMs",
  );
  exigir(
    Array.isArray(valoresSecretos) &&
      valoresSecretos.every((v) => typeof v === "string"),
    "valoresSecretos precisa ser uma lista de textos",
  );
  exigir(
    injetado === undefined || ehFuncao(injetado),
    "passosDeConserto, se vier, precisa ser uma função",
  );
}

/** O texto de uma mensagem de fora, sem segredo e curto. */
function criarLimpador(valoresSecretos) {
  const segredos = valoresSecretos.filter((v) => v.length >= 8);
  return (texto) => {
    let s = String(texto ?? "")
      .replace(/\s+/g, " ")
      .trim();
    for (const v of segredos) s = s.split(v).join("***");
    try {
      exigirSemSegredo(s, "refresco");
    } catch {
      return "[mensagem omitida: tinha cara de segredo]";
    }
    return s.length > MAXIMO_DA_MENSAGEM
      ? `${s.slice(0, MAXIMO_DA_MENSAGEM)}…`
      : s;
  };
}

/**
 * O que a prontidão do banco diz de uma loja que estava PRONTA:
 *   { tipo: "FRESCA" }
 *   { tipo: "VENCIDA", consultas }   fichas a refazer
 *   { tipo: "NEGATIVA", detalhe }    não dá para continuar PRONTA
 * `agora` e `idadeMaximaMs` decidem o vencimento: idade > máximo (idade que
 * não se lê = vencida). Função pura.
 */
function classificar(pront, agora, idadeMaximaMs) {
  if (!pront.ledgerLido)
    return {
      tipo: "NEGATIVA",
      detalhe: `o ledger da loja não foi lido (${pront.problemas.join("; ") || "sem detalhe"})`,
    };
  const aRefazer = [];
  const ruins = [];
  for (const l of pront.lotes) {
    const acao = l.decisao?.acao;
    const prova = l.prova;
    if (l.faltam.length) {
      ruins.push(
        `o ledger não tem ${l.faltam.join(", ")} (lote ${l.consulta})`,
      );
      continue;
    }
    if (prova?.estado === "NEGATIVA") {
      ruins.push(
        `a ficha ${l.consulta} diz que o banco diverge (${prova.motivo})`,
      );
      continue;
    }
    if (acao === "NADA") {
      const idade = agora - Date.parse(prova?.run?.createdAt ?? "");
      if (!Number.isFinite(idade) || idade > idadeMaximaMs)
        aRefazer.push(l.consulta);
    } else if (acao === "CONFERIR") {
      aRefazer.push(l.consulta);
    } else {
      ruins.push(
        `lote ${l.consulta}: o portão pede ${acao ?? "?"}, e isso não se resolve aqui (${l.decisao?.motivo ?? "sem motivo"})`,
      );
    }
  }
  if (ruins.length) return { tipo: "NEGATIVA", detalhe: ruins.join("; ") };
  if (aRefazer.length) return { tipo: "VENCIDA", consultas: aRefazer };
  return pront.bancoPronto
    ? { tipo: "FRESCA" }
    : {
        tipo: "NEGATIVA",
        detalhe: `o banco não está pronto: ${pront.problemas.join("; ") || "sem detalhe"}`,
      };
}

/**
 * Refaz as fichas "a" vencidas das lojas PRONTA e rebaixa as que não voltam
 * positivas. Uso errado lança antes de qualquer leitura (ver o cabeçalho).
 */
export async function refrescarFichas(opcoes) {
  validar({
    emVoo: EM_VOO_PADRAO,
    idadeMaximaMs: IDADE_MAXIMA_DA_FICHA_MS,
    comecoMaximoMs: COMECO_MAXIMO_DO_REFRESCO_MS,
    fimMs: PRAZO_DE_FIM_MS,
    valoresSecretos: [],
    ...(ehObjeto(opcoes) ? opcoes : {}),
  });
  const {
    lojas,
    inventario,
    ensaio,
    release,
    deps,
    transporte,
    relogio,
    ritmo,
    disjuntor = criarDisjuntor(),
    repo = REPO_DA_FROTA,
    inicioMs,
    emVoo = EM_VOO_PADRAO,
    idadeMaximaMs = IDADE_MAXIMA_DA_FICHA_MS,
    comecoMaximoMs = COMECO_MAXIMO_DO_REFRESCO_MS,
    fimMs = PRAZO_DE_FIM_MS,
    valoresSecretos = [],
    // o montador dos passos do portão; só o teste troca (a produção usa o import)
    passosDeConserto: passosDoPortao = passosDeConserto,
  } = opcoes;
  const limpar = criarLimpador(valoresSecretos);
  const { sha, canais, contexto } = release;
  const doInventario = new Map(inventario.lojas.map((l) => [l.ref, l]));
  const shasDoEnsaio = new Map(
    ensaio.lojas.map((l) => [l.ref, l?.shasServidos]),
  );
  const comecoAte = inicioMs + comecoMaximoMs;
  const fimEm = inicioMs + fimMs;
  const minutos = (ms) => Math.floor(ms / 60_000);

  // --- o que fechou o refresco (o primeiro motivo vale até o fim)
  let fechadoPor = null;
  const fechar = (motivo, detalhe) => {
    fechadoPor ??= Object.freeze({ motivo, detalhe: limpar(detalhe) });
    return fechadoPor;
  };
  const passouDoFim = () => relogio.agora() >= fimEm;
  const passouDoComeco = () => {
    if (relogio.agora() < comecoAte) return false;
    fechar(
      MOTIVO_DO_COMECO,
      `passaram ${minutos(comecoMaximoMs)} min do início do job: o refresco não abre conferir novo depois disso`,
    );
    return true;
  };
  /**
   * O GitHub RECUSOU por cota (403/429 de limite)? Só se consulta; quem fecha é
   * o gh embrulhado. O piso do orçamento (restam menos de 150, sem recusa) NÃO
   * fecha o refresco: a cota que sobra do piso é justamente para a ficha "a"
   * final, e o refresco gasta pouco (listas em cache de 60 s). Recusa de
   * verdade fecha: ler ou reler não adianta mais.
   */
  const orcamentoFechado = () => {
    const o = deps.orcamento.motivo();
    if (!o || o.cota !== true) return null;
    return fechar(
      MOTIVO_DO_ORCAMENTO,
      String(o.detalhe ?? "o orçamento da API fechou"),
    );
  };
  /** O GitHub recusou por cota em algum momento (não o piso do orçamento)? */
  const cotaEstourou = () => deps.orcamento.motivo()?.cota === true;

  // --- o resultado de cada loja
  const resultados = new Map();
  const negativa = (detalhe, extra = {}) => ({
    tipo: "NEGATIVA",
    detalhe: limpar(detalhe),
    consultas: [],
    ...extra,
  });
  const naoAlcancou = (detalhe, extra = {}) => ({
    tipo: "NAO_ALCANCADA",
    detalhe: limpar(detalhe),
    consultas: [],
    ...extra,
  });

  const lerProntidao = (inv, shasServidos) =>
    prontidaoDaLoja(
      {
        ref: inv.ref,
        projeto: inv.projeto,
        apelido: inv.apelido,
        titulo: inv.titulo,
        shasServidos,
      },
      inv.canal,
      {
        sha,
        deps,
        requeridas: contexto.requeridas,
        funcoesDoSha: contexto.funcoesDoSha,
        verifyJwt: contexto.verifyJwt,
        canais,
        agora: relogio.agora(),
        topo: contexto.topo,
        partes: ["banco"],
      },
    );

  /** Os conferir só leitura das `consultas` (pelo mesmo montador do portão). */
  const disparosDe = (inv, consultas) => {
    const pront = {
      lotes: consultas.map((c) => ({
        consulta: c,
        decisao: {
          acao: "CONFERIR",
          consultas: [c],
          motivo: "refresco da ficha antes do fim do job",
        },
        faltam: [],
        lote: {},
      })),
      funcoes: [],
      bancoPronto: false,
      problemas: [],
    };
    const passos = passosDoPortao(
      { ref: inv.ref, titulo: inv.titulo },
      pront,
      inv.canal,
      contexto.ctxConserto,
    );
    const conferir = passos.filter((p) => p.etapa === "conferir");
    const outros = passos.filter((p) => p.etapa !== "conferir");
    if (outros.length || conferir.length !== consultas.length)
      return {
        problema: `sem como refazer a ficha: ${outros.map((p) => p.nota).join("; ") || "o portão não deu o conferir"}`,
      };
    const disparos = conferir.flatMap((p) =>
      p.disparos.map((d) => ({ ...d, consulta: p.consulta })),
    );
    const fora = disparos.find((d) => !disparoEhSoLeitura(d));
    if (fora)
      return {
        problema: `o portão pediu um disparo que não é só leitura (${String(fora.workflow)}): nada sai`,
      };
    return { disparos };
  };

  // ------------------------------------------------ fase 1: ler as fichas
  const candidatas = lojas.filter(
    (l) => l.estado === "PRONTA" && l.canario !== true,
  );
  const lidasFase1 = await mapearEmParalelo(
    candidatas,
    CONCORRENCIA_LEITURA_REFRESCO,
    async (l) => {
      try {
        if (passouDoFim()) {
          resultados.set(
            l.ref,
            naoAlcancou(
              "o prazo de fim do job chegou antes de ler a ficha desta loja: a idade dela não se sabe",
            ),
          );
          return null;
        }
        const fechou = orcamentoFechado();
        if (fechou) {
          resultados.set(
            l.ref,
            naoAlcancou(
              `o orçamento da API fechou antes de ler a ficha desta loja (${fechou.detalhe})`,
            ),
          );
          return null;
        }
        const inv = doInventario.get(l.ref);
        const shas = shasDoEnsaio.get(l.ref);
        if (!inv?.canal) {
          resultados.set(
            l.ref,
            negativa("a loja não está no inventário que o job usou"),
          );
          return null;
        }
        if (!Array.isArray(shas)) {
          resultados.set(
            l.ref,
            negativa(
              "o ensaio não trouxe os SHAs que a loja serve: sem eles a leitura da prontidão não tem base",
            ),
          );
          return null;
        }
        const pront = await lerProntidao(inv, shas);
        const c = classificar(pront, relogio.agora(), idadeMaximaMs);
        if (c.tipo === "FRESCA") {
          resultados.set(l.ref, { tipo: "FRESCA", consultas: [] });
          return null;
        }
        if (c.tipo === "NEGATIVA") {
          resultados.set(l.ref, negativa(c.detalhe));
          return null;
        }
        const montado = disparosDe(inv, c.consultas);
        if (montado.problema) {
          resultados.set(
            l.ref,
            negativa(montado.problema, { consultas: c.consultas }),
          );
          return null;
        }
        return {
          ref: l.ref,
          vencida: {
            inv,
            shas,
            consultas: c.consultas,
            disparos: montado.disparos,
          },
        };
      } catch (e) {
        resultados.set(
          l.ref,
          negativa(`a ficha não foi lida: ${limpar(e?.message ?? e)}`),
        );
        return null;
      }
    },
  );
  /** ref → { inv, shas, consultas, disparos } das VENCIDAS, na ordem da entrada. */
  const vencidas = new Map();
  for (const item of lidasFase1) {
    if (item) vencidas.set(item.ref, item.vencida);
  }

  // ------------------------------------------ fase 2: um conferir por lote
  /** chave → { disparo, consulta, projeto, lojas, runId, estado, classe, detalhe } */
  const registro = new Map();
  for (const [ref, v] of vencidas)
    for (const d of v.disparos) {
      const chave = JSON.stringify([d.workflow, d.ref, d.inputs]);
      if (!registro.has(chave))
        registro.set(chave, {
          disparo: { workflow: d.workflow, ref: d.ref, inputs: d.inputs },
          consulta: d.consulta,
          projeto: d.inputs.projeto,
          lojas: [],
          runId: null,
          estado: "NAO_SAIU",
          classe: "NAO_ALCANCOU",
          detalhe: "",
        });
      registro.get(chave).lojas.push(ref);
      v.chaves ??= [];
      v.chaves.push(chave);
    }

  const rodarDisparo = async (reg) => {
    const nao = (detalhe) => {
      reg.classe = "NAO_ALCANCOU";
      reg.estado = "NAO_SAIU";
      reg.detalhe = limpar(detalhe);
    };
    const negativo = (estado, detalhe) => {
      reg.classe = "NEGATIVA";
      reg.estado = estado;
      reg.detalhe = limpar(detalhe);
    };
    try {
      if (fechadoPor) return nao(fechadoPor.detalhe);
      if (passouDoComeco()) return nao(fechadoPor.detalhe);
      if (orcamentoFechado()) return nao(fechadoPor.detalhe);
      const antesDoPost = () =>
        passouDoComeco() || orcamentoFechado() !== null || fechadoPor !== null;
      const d = await dispararRun({
        disparo: reg.disparo,
        api: transporte.api,
        relogio,
        ritmo,
        repo,
        antesDoPost,
      });
      if (d.estado === "NAO_SAIU")
        return nao(
          fechadoPor?.detalhe ??
            "a vez no ritmo passou do prazo: o conferir não saiu",
        );
      if (d.estado === "LIMITE") {
        fechar(
          MOTIVO_DO_ORCAMENTO,
          `o GitHub recusou o disparo por limite de requisições${d.http ? ` (HTTP ${d.http})` : ""}: ${limpar(d.detalhe)}`,
        );
        return nao(fechadoPor.detalhe);
      }
      reg.runId = Number.isSafeInteger(d.runId) ? d.runId : null;
      if (d.estado !== "DISPARADO")
        return negativo(
          d.estado,
          `o dispatch do conferir ${reg.consulta} deu ${d.estado}${d.motivo ? `/${d.motivo}` : ""}: ${limpar(d.detalhe)}`,
        );
      const resto = fimEm - relogio.agora();
      if (resto <= 0)
        return negativo(
          "INCERTO",
          `o run ${d.runId} (${reg.consulta}) saiu, mas o prazo de fim do job chegou antes de esperar por ele`,
        );
      const w = await esperarRun({
        id: d.runId,
        etapa: "conferir",
        lerRun: transporte.lerRun,
        relogio,
        disjuntor,
        prazoMs: Math.min(PRAZOS_POR_ETAPA_MS.conferir, resto),
      });
      if (w.estado === "SUCESSO") {
        reg.classe = "SUCESSO";
        reg.estado = "SUCESSO";
        return undefined;
      }
      return negativo(
        w.estado,
        `o run ${d.runId} (conferir ${reg.consulta}) terminou ${w.estado}${w.motivo ? `/${w.motivo}` : ""}${w.conclusao ? ` (${w.conclusao})` : ""}`,
      );
    } catch (e) {
      return negativo(
        "INCERTO",
        `o conferir ${reg.consulta} não pôde ser disparado ou esperado: ${limpar(e?.message ?? e)}`,
      );
    }
  };
  await mapearEmParalelo([...registro.values()], emVoo, rodarDisparo);

  // ----------------------------------- fase 3: reler e só então manter PRONTA
  await mapearEmParalelo(
    [...vencidas.entries()],
    CONCORRENCIA_LEITURA_REFRESCO,
    async ([ref, v]) => {
      const regs = v.chaves.map((c) => registro.get(c));
      const consultas = v.consultas;
      const negativas = regs.filter((r) => r.classe === "NEGATIVA");
      if (negativas.length)
        return void resultados.set(
          ref,
          negativa(negativas.map((r) => r.detalhe).join("; "), { consultas }),
        );
      const faltou = regs.filter((r) => r.classe === "NAO_ALCANCOU");
      if (faltou.length)
        return void resultados.set(
          ref,
          naoAlcancou(
            `o refresco não chegou a refazer a ficha ${faltou.map((r) => r.consulta).join(", ")}: ${faltou[0].detalhe}`,
            { consultas },
          ),
        );
      try {
        if (passouDoFim())
          return void resultados.set(
            ref,
            naoAlcancou(
              "o prazo de fim do job chegou antes de reler a ficha refeita",
              { consultas },
            ),
          );
        const pront = await lerProntidao(v.inv, v.shas);
        // { texto, semEvidencia }: só o que é "sem evidência" a cota explica;
        // ficha NEGATIVA, run alheio e banco que mudou são da loja, com ou sem cota
        const problemas = [];
        for (const reg of regs) {
          const lote = pront.lotes.find((x) => x.consulta === reg.consulta);
          const lido = lote?.prova?.run?.databaseId ?? null;
          if (!lote || lote.prova?.estado !== "POSITIVA")
            problemas.push({
              texto: `a ficha ${reg.consulta} refeita (run ${reg.runId}) voltou ${lote?.prova?.estado ?? "sem lote"}: ${limpar(lote?.prova?.motivo ?? "o lote não apareceu na leitura")}`,
              semEvidencia: lote?.prova?.estado === "SEM_EVIDENCIA",
            });
          else if (lido !== reg.runId)
            problemas.push({
              texto: `a ficha ${reg.consulta} lida depois do refresco é do run ${lido ?? "nenhum"}, alheio ao run ${reg.runId} que o refresco disparou`,
              semEvidencia: false,
            });
        }
        if (!problemas.length && !(pront.ledgerLido && pront.bancoPronto))
          problemas.push({
            texto: `depois do refresco o banco não está pronto: ${limpar(pront.problemas.join("; ") || "sem detalhe")}`,
            semEvidencia: false,
          });
        if (problemas.length) {
          const texto = problemas.map((x) => x.texto).join("; ");
          return void resultados.set(
            ref,
            cotaEstourou() && problemas.every((x) => x.semEvidencia)
              ? naoAlcancou(
                  `o GitHub recusou por limite de requisições ao reler a ficha: ${texto}`,
                  { consultas },
                )
              : negativa(texto, { consultas }),
          );
        }
        resultados.set(ref, {
          tipo: "REFRESCADA",
          consultas,
          detalhe: "",
        });
      } catch (e) {
        resultados.set(
          ref,
          negativa(
            `a ficha refeita não foi relida: ${limpar(e?.message ?? e)}`,
            {
              consultas,
            },
          ),
        );
      }
    },
  );

  // ----------------------------------------------------------- o retorno
  const frescas = [];
  const refrescadas = [];
  const rebaixadas = [];
  const naoAlcancadas = [];
  const passosDo = (ref) =>
    (vencidas.get(ref)?.chaves ?? []).map((c) => {
      const reg = registro.get(c);
      return {
        etapa: "refresco",
        consulta: reg.consulta,
        workflow: WORKFLOW_DO_REFRESCO,
        runId: reg.runId,
        estado: reg.estado,
      };
    });
  const lojasDeSaida = lojas.map((l) => {
    const r = resultados.get(l.ref);
    if (!r) return { ...l, passos: [...(l.passos ?? [])] };
    const passos = [...(l.passos ?? []), ...passosDo(l.ref)];
    const refresco = { resultado: r.tipo, consultas: r.consultas ?? [] };
    if (r.tipo === "FRESCA") {
      frescas.push(l.ref);
      return { ...l, passos, refresco };
    }
    if (r.tipo === "REFRESCADA") {
      refrescadas.push({
        ref: l.ref,
        titulo: l.titulo,
        consultas: [...r.consultas],
      });
      return { ...l, passos, refresco };
    }
    const motivo =
      r.tipo === "NEGATIVA"
        ? MOTIVO_REFRESCO_NEGATIVO
        : MOTIVO_REFRESCO_NAO_ALCANCOU;
    const aviso = {
      ref: l.ref,
      titulo: l.titulo,
      motivo,
      detalhe: r.detalhe,
      consultas: [...(r.consultas ?? [])],
    };
    (r.tipo === "NEGATIVA" ? rebaixadas : naoAlcancadas).push(aviso);
    return {
      ...l,
      estado: "PARADA",
      motivo,
      detalhe: r.detalhe,
      passos,
      refresco,
    };
  });
  const disparos = [...registro.values()].map((reg) => ({
    workflow: WORKFLOW_DO_REFRESCO,
    consulta: reg.consulta,
    projeto: reg.projeto,
    runId: reg.runId,
    estado: reg.estado,
    detalhe: reg.detalhe || null,
    lojas: [...reg.lojas],
  }));
  const pioraram = rebaixadas.length + naoAlcancadas.length;
  const linhasDoResumo = [
    `Refresco final das fichas (só leitura): ${candidatas.length} loja(s) PRONTA lida(s), ${refrescadas.length} refeita(s), ${frescas.length} fresca(s), ${disparos.length} conferir disparado(s).`,
  ];
  if (fechadoPor)
    linhasDoResumo.push(
      `O refresco parou de abrir conferir novo: ${fechadoPor.motivo} — ${fechadoPor.detalhe}`,
    );
  for (const a of [...rebaixadas, ...naoAlcancadas])
    linhasDoResumo.push(
      `- ${a.titulo ?? a.ref} (${a.ref}): saiu de PRONTA, ${a.motivo} — ${a.detalhe}`,
    );
  return {
    estado: pioraram ? "FROTA_DIVIDIDA" : "PRONTA",
    codigo: pioraram ? 1 : 0,
    lojas: lojasDeSaida,
    frescas,
    refrescadas,
    rebaixadas,
    naoAlcancadas,
    disparos,
    fechadoPor,
    linhasDoResumo,
  };
}
