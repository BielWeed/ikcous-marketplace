/**
 * resolucoes.mjs — aplica ao diário RESTAURADO as resoluções MANUAIS que o
 * dono passou no disparo do job da frota (input `resolucoes`)
 * (01/12/2026, tarefa T6o da SPEC-T6-FROTA-NO-JOB-01-12, §1.1 e D12).
 *
 * POR QUE EXISTE: uma loja que parou por FALHOU, RECUSADO, INCERTO ou LIMITE
 * só anda quando um humano diz como foi o disparo (`diario.resolverDisparo`,
 * o mesmo que o `--resolver` do orquestrar-release.mjs usa). No job não há
 * terminal: o humano escreve o veredito no input, e esta porta o grava. O
 * que decide é SEMPRE a guarda do diário (apply só com a ficha "a" lida
 * agora, `provaDoApply` de orquestrar-release.mjs — fonte única, D12; nunca
 * "rodou" em function; nunca o backfill do ledger). Aqui só se acrescenta o
 * que o job precisa a mais.
 *
 * O QUE FAZ, em ordem:
 *  1. A forma (a entrada vem de gente): lista de até 20 itens com as chaves
 *     exatas { id, como, motivo }; `como` de COMOS_DO_RESOLVER; motivo de 1 a
 *     500 caracteres SEM caractere de controle, quebra de linha nem formatação
 *     invisível (o motivo vai para arquivo e para o resumo: nada de linha
 *     falsa nem de texto que muda de direção); sem id repetido. Torta = lança.
 *     Lista VAZIA não faz nada (não abre diário, não pede ambiente).
 *  2. Quem gravou: usuario = `github:<GITHUB_ACTOR>`, host = `run <RUN_ID>`
 *     (o diário grava `quem = usuario@host`). Os dois são texto externo e se
 *     validam (identidadeDoJob). A mensagem de recusa nunca repete o valor.
 *  3. Só se aplica a um diário que a restauração (T6j) trouxe: `restaurado`
 *     tem de ser o booleano `true` E o diario.json tem de estar na pasta.
 *     Sem isso lança — e NÃO abre o diário, porque `abrirDiario` cria um
 *     diário vazio quando não há arquivo e o id nunca existiria em lugar nenhum.
 *  4. Cada id tem de existir no diário, pedir resolução (`pedeResolver`) e não
 *     ser "rodou" de function. Para o apply, a ficha "a" é lida UMA vez.
 *  5. TUDO OU NADA: o lote inteiro é ensaiado primeiro numa CÓPIA do diário
 *     numa pasta temporária (o veredito é o do próprio diário, não uma
 *     reimplementação); só se o ensaio passa inteiro, o diário de verdade
 *     recebe as resoluções, uma a uma (cada gravação já é atômica por
 *     arquivo: temporário + rename). Qualquer recusa antes disso deixa o
 *     diario.json BYTE A BYTE como estava.
 *
 * O QUE ESTE MÓDULO NÃO PODE GARANTIR: a única janela não atômica é o disco
 * falhar (cheio, I/O) NO MEIO da gravação de verdade, depois de o ensaio ter
 * passado. Aí lança GRAVACAO_PARCIAL dizendo quais ids ficaram gravados
 * (`e.gravadas`); o diário no disco continua válido (cada item é inteiro),
 * e o job termina com código 2 sem subir artefato (B2 do crítico).
 *
 * CONTRATO COM A T6v: esta função ABRE e FECHA o diário da pasta (precisa
 * dele aberto com o usuário e a máquina do job); quem chama não pode estar
 * segurando a trava da mesma pasta (senão lança DIARIO_RECUSOU: o lado
 * seguro). Rodar duas vezes com a mesma lista: a segunda recusa
 * (NAO_PEDE_RESOLUCAO) e não muda nada.
 *
 * Toda recusa é `ResolucaoRecusada` com `codigo` 2 (o código de entrada
 * inválida do job) e `motivo` (um dos nomes abaixo, para o resumo e o teste).
 */

import * as fsNode from "node:fs";
import os from "node:os";
import path from "node:path";
import { provaDoApply as provaDoApplyReal } from "../../orquestrar-release.mjs";
import {
  ARQUIVO_DO_DIARIO,
  COMOS_DO_RESOLVER,
  abrirDiario as abrirDiarioReal,
  pedeResolver,
} from "../diario.mjs";

export const CODIGO_DE_RESOLUCAO_RECUSADA = 2;
export const MAXIMO_DE_RESOLUCOES = 20;
export const MAXIMO_DO_MOTIVO = 500;

/** `<ref>#<n>`: o ref de 20 letras e o número do disparo (diario.mjs). */
const RE_ID = /^[a-z]{20}#[1-9][0-9]*$/;
/** Nome de usuário do GitHub (ou de bot: `algo[bot]`), com folga para o sufixo de conta gerenciada. */
const RE_ACTOR = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}(?:\[bot\])?$/;
const RE_RUN_ID = /^[1-9][0-9]{0,15}$/;
/** Controle (C0, DEL, C1), formatação invisível (zero-width, inversão de direção, BOM) e separadores de linha/parágrafo. */
const RE_INVISIVEL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const RE_INVISIVEL_TODOS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const CHAVES_DO_ITEM = ["como", "id", "motivo"].join(",");
const WORKFLOW_DO_APPLY = "aplicar-migrations.yml";
const WORKFLOW_DE_FUNCTIONS = "publicar-functions.yml";

/** Recusa desta porta: `codigo` 2 e `motivo` (o nome da regra); o resto vai em `extra`. */
export class ResolucaoRecusada extends Error {
  constructor(motivo, mensagem, extra = {}) {
    super(mensagem);
    this.name = "ResolucaoRecusada";
    this.codigo = CODIGO_DE_RESOLUCAO_RECUSADA;
    this.motivo = motivo;
    Object.assign(this, extra);
  }
}

/** A mensagem de um erro de fora, sem caractere de controle e com teto. */
const textoSeguro = (e) =>
  String(e?.message ?? e)
    .replace(RE_INVISIVEL_TODOS, " ")
    .slice(0, 300);

/**
 * Quem gravou e em qual "máquina", a partir do ambiente do GitHub:
 * { usuario: "github:<actor>", host: "run <id>" }. Os dois são texto externo:
 * formato errado lança IDENTIDADE (sem repetir o valor).
 */
export function identidadeDoJob(env) {
  const actor = env?.GITHUB_ACTOR;
  const runId = env?.GITHUB_RUN_ID;
  if (typeof actor !== "string" || !RE_ACTOR.test(actor))
    throw new ResolucaoRecusada(
      "IDENTIDADE",
      "GITHUB_ACTOR: precisa ser um nome de usuário do GitHub (letras, números, hífen e sublinhado, até 39, ou terminar em [bot])",
    );
  if (
    typeof runId !== "string" ||
    !RE_RUN_ID.test(runId) ||
    !Number.isSafeInteger(Number(runId))
  )
    throw new ResolucaoRecusada(
      "IDENTIDADE",
      "GITHUB_RUN_ID: precisa ser um inteiro positivo seguro",
    );
  return { usuario: `github:${actor}`, host: `run ${runId}` };
}

const entradaTorta = (onde, regra) =>
  new ResolucaoRecusada("ENTRADA", `resolucoes${onde}: ${regra}`);

/** A forma da lista; devolve CÓPIAS { id, como, motivo } (nada do que o chamador guarda muda depois). */
function validarLista(resolucoes) {
  if (!Array.isArray(resolucoes))
    throw entradaTorta("", "precisa ser uma lista");
  if (resolucoes.length > MAXIMO_DE_RESOLUCOES)
    throw entradaTorta("", `no máximo ${MAXIMO_DE_RESOLUCOES} itens`);
  const vistos = new Set();
  return resolucoes.map((bruto, i) => {
    const onde = `[${i}]`;
    if (bruto === null || typeof bruto !== "object" || Array.isArray(bruto))
      throw entradaTorta(
        onde,
        "cada item precisa ser um objeto {id, como, motivo}",
      );
    if (Object.keys(bruto).sort().join(",") !== CHAVES_DO_ITEM)
      throw entradaTorta(
        onde,
        "as chaves precisam ser exatamente id, como e motivo",
      );
    const { id, como, motivo } = bruto;
    if (typeof id !== "string" || !RE_ID.test(id))
      throw entradaTorta(
        `${onde}.id`,
        "precisa ser <ref>#<n> (ref de 20 letras minúsculas, n inteiro positivo)",
      );
    if (vistos.has(id))
      throw entradaTorta(`${onde}.id`, "repetido em outro item da lista");
    vistos.add(id);
    if (typeof como !== "string" || !COMOS_DO_RESOLVER.includes(como))
      throw entradaTorta(
        `${onde}.como`,
        `precisa ser ${COMOS_DO_RESOLVER.join(", ")}`,
      );
    if (
      typeof motivo !== "string" ||
      motivo.trim() === "" ||
      motivo.length > MAXIMO_DO_MOTIVO
    )
      throw entradaTorta(
        `${onde}.motivo`,
        `precisa ser um texto de 1 a ${MAXIMO_DO_MOTIVO} caracteres`,
      );
    if (RE_INVISIVEL.test(motivo))
      throw entradaTorta(
        `${onde}.motivo`,
        "não pode ter caractere de controle, quebra de linha nem formatação invisível",
      );
    return { id, como, motivo };
  });
}

/** Apaga a pasta temporária do ensaio: só os arquivos dela e depois a pasta, nunca recursivo. */
function limparTemporaria(fs, dir) {
  try {
    for (const nome of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, nome));
    fs.rmdirSync(dir);
  } catch {
    // sobra num disco temporário do runner: inofensiva, e não esconde o erro de verdade
  }
}

/**
 * Aplica as resoluções ao diário restaurado da `pasta`. Tudo ou nada (ver o
 * cabeçalho). → { gravadas: [{ id, como }] }; lança ResolucaoRecusada.
 *
 * @param {object} p
 * @param {unknown} p.resolucoes  a lista validada na forma pela T6c (aqui se confere de novo)
 * @param {object} p.env          GITHUB_ACTOR e GITHUB_RUN_ID
 * @param {string} p.pasta        a pasta do diário (o que a restauração T6j copiou)
 * @param {string} p.sha          a release (o diário recusa o de outra)
 * @param {boolean} p.restaurado  `true` só se a restauração trouxe o diário (não DESCONFIADO)
 * @param {object} [p.deps]       { provaDoApply, abrirDiario, relogio, pastaTemporaria, fs, ... } — o resto
 *                                (inventario, portao, relogio) vai à provaDoApply, como no --resolver
 */
export async function aplicarResolucoes({
  resolucoes,
  env,
  pasta,
  sha,
  restaurado,
  deps = {},
}) {
  const lista = validarLista(resolucoes);
  if (lista.length === 0) return { gravadas: [] };
  const { usuario, host } = identidadeDoJob(env);

  const fs = deps.fs ?? fsNode;
  if (
    restaurado !== true ||
    typeof pasta !== "string" ||
    pasta === "" ||
    !fs.existsSync(path.join(pasta, ARQUIVO_DO_DIARIO))
  )
    throw new ResolucaoRecusada(
      "SEM_DIARIO_RESTAURADO",
      `há ${lista.length} resolução(ões) no disparo, mas este run não restaurou um diário de run anterior: não há o que resolver (dispare sem resoluções, ou depois de um run que tenha subido o artefato do diário)`,
    );

  const abrir = deps.abrirDiario ?? abrirDiarioReal;
  const abrirEm = (onde) => {
    try {
      return abrir({
        pasta: onde,
        sha,
        usuario,
        host,
        ...(deps.relogio ? { relogio: deps.relogio } : {}),
      }).diario;
    } catch (e) {
      throw new ResolucaoRecusada(
        "DIARIO_RECUSOU",
        `o diário não abriu (${e?.codigo ?? "ERRO"}): ${textoSeguro(e)}`,
      );
    }
  };

  const diario = abrirEm(pasta);
  try {
    const estado = diario.estado();
    const lojas = new Map(Object.entries(estado.lojas ?? {}));
    const disparoDe = (id) =>
      lojas.get(id.split("#")[0])?.disparos?.find((x) => x.id === id);

    // 4a. cada id existe, pede resolução e não é "rodou" de function
    for (const { id, como } of lista) {
      const d = disparoDe(id);
      if (!d)
        throw new ResolucaoRecusada(
          "ID_FORA_DO_DIARIO",
          `o disparo ${id} não está no diário restaurado (confira o id no resumo da execução anterior)`,
        );
      if (!pedeResolver(d))
        throw new ResolucaoRecusada(
          "NAO_PEDE_RESOLUCAO",
          `o disparo ${id} (${d.workflow}) está ${d.situacao}${d.resultado ? ` (${d.resultado.estado})` : ""}${d.resolucao ? ", já resolvido" : ""}: só se resolve o que caiu sem id, o INCERTO, o LIMITE, o FALHOU ou o RECUSADO`,
        );
      if (d.workflow === WORKFLOW_DE_FUNCTIONS && como === "rodou")
        throw new ResolucaoRecusada(
          "RODOU_EM_FUNCTION",
          `o disparo ${id} publica function: "rodou" deixaria a function sem prova de boot — só a ficha "a" prova o apply de migration; use nao-rodou ou falhou-corrigido (a frota republica e prova)`,
        );
    }

    // 4b. a ficha "a" do apply, lida UMA vez (a mesma leitura do --resolver)
    const lerProva = deps.provaDoApply ?? provaDoApplyReal;
    const provas = new Map();
    for (const { id } of lista) {
      const d = disparoDe(id);
      if (d.workflow !== WORKFLOW_DO_APPLY) continue;
      let lida;
      try {
        lida = await lerProva(d, { sha }, deps);
      } catch (e) {
        throw new ResolucaoRecusada(
          "SEM_PROVA",
          `o disparo ${id} é um apply: sem ler a ficha "a", ele não se resolve — ${textoSeguro(e)}`,
        );
      }
      if (lida === null || typeof lida !== "object" || lida.problema)
        throw new ResolucaoRecusada(
          "SEM_PROVA",
          `o disparo ${id} é um apply: sem ler a ficha "a", ele não se resolve — ${textoSeguro(lida?.problema ?? "a leitura não devolveu a ficha")}`,
          { comandoDaFicha: lida?.comandoDaFicha ?? null },
        );
      provas.set(id, {
        prova: lida.prova ?? null,
        comandoDaFicha: lida.comandoDaFicha ?? null,
      });
    }

    const resolver = (alvo, { id, como, motivo }) =>
      alvo.resolverDisparo(id, {
        como,
        motivo,
        prova: provas.get(id)?.prova ?? null,
      });

    // 5a. o ensaio: o lote inteiro numa cópia; o veredito é o do diário
    const tmp = fs.mkdtempSync(
      path.join(deps.pastaTemporaria ?? os.tmpdir(), "frota-resolucoes-"),
    );
    try {
      fs.writeFileSync(
        path.join(tmp, ARQUIVO_DO_DIARIO),
        JSON.stringify(estado),
      );
      const copia = abrirEm(tmp);
      try {
        for (const r of lista) {
          try {
            resolver(copia, r);
          } catch (e) {
            throw new ResolucaoRecusada(
              "RECUSADA_PELO_DIARIO",
              `o diário recusou a resolução de ${r.id} (${r.como}): ${textoSeguro(e)}. Nada foi gravado.`,
              { comandoDaFicha: provas.get(r.id)?.comandoDaFicha ?? null },
            );
          }
        }
      } finally {
        copia.fechar();
      }
    } finally {
      limparTemporaria(fs, tmp);
    }

    // 5b. a gravação de verdade (o ensaio passou: só o disco pode falhar daqui)
    const gravadas = [];
    for (const r of lista) {
      try {
        resolver(diario, r);
      } catch (e) {
        throw new ResolucaoRecusada(
          "GRAVACAO_PARCIAL",
          `o disco falhou ao gravar ${r.id} depois de ${gravadas.length} de ${lista.length} (gravadas: ${gravadas.join(", ") || "nenhuma"}; não gravadas: ${lista
            .slice(gravadas.length)
            .map((x) => x.id)
            .join(", ")}): ${textoSeguro(e)}`,
          { gravadas: [...gravadas] },
        );
      }
      gravadas.push(r.id);
    }
    return { gravadas: lista.map(({ id, como }) => ({ id, como })) };
  } finally {
    diario.fechar();
  }
}
