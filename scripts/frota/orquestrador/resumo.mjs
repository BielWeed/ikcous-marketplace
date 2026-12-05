/**
 * resumo.mjs — o resumo em disco de UMA execução da frota (01/12/2026, tarefa
 * 14 do PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11; tarefa 2 do PLANO-E1-01-12).
 *
 * O QUE GRAVA, na pasta de saída (a mesma do diário):
 *   resumo.json      o retorno do frota.mjs, com a data, a contagem por
 *                    versão e o comando de rodar de novo;
 *   resumo.md        o mesmo para um humano: o estado, a loja que parou com o
 *                    comando de conserto, e a tabela loja → estado → versão;
 *   loja-<ref>.md    uma por loja: estado, versão, motivo, os passos que
 *                    rodaram e o conserto DELA (o da parada, ou rodar de novo).
 * A VERSÃO de cada loja é a do frota.mjs: RELEASE (pronta nesta execução),
 * PARCIAL (esta release já gravou apply ou function nela) ou ANTERIOR (nada
 * desta release foi gravado nela). O conserto é SEMPRE texto: nada aqui roda.
 *
 * NENHUMA CHAVE SAI: todo texto, antes de ir ao disco, passa por semChaves —
 * chave publicável (sb_publishable_), secreta (sb_secret_), token de acesso
 * (sbp_, ghp_…, github_pat_) e JWT (eyJ…) viram "[chave removida]". O resumo
 * troca em vez de recusar: ele é o que o humano lê no meio de uma parada, e
 * ficar sem ele é pior que ficar sem o trecho.
 *
 * A PASTA só vale ABSOLUTA e FORA do repositório (o resumo e o diário nunca
 * entram num commit, nem por engano): senão nada é gravado. Cada arquivo vai
 * inteiro para um temporário e um rename o põe no lugar — rodar de novo
 * substitui o resumo inteiro.
 */

import * as fsNode from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { montarAlertaAoDono } from "./alerta-ao-dono.mjs";

export const ARQUIVO_DO_RESUMO_JSON = "resumo.json";
export const ARQUIVO_DO_RESUMO_MD = "resumo.md";
export const VERSAO_DO_RESUMO = 1;
const VERSOES = ["RELEASE", "PARCIAL", "ANTERIOR"];
const RE_REF = /^[a-z]{20}$/;
const RAIZ_DO_REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const CHAVE_REMOVIDA = "[chave removida]";
const RE_CHAVES = [
  /\bsb_(?:publishable|secret)_[A-Za-z0-9_-]*/g,
  /\bsbp_[A-Za-z0-9_]*/g,
  /\bgh[pousr]_[A-Za-z0-9]+/g,
  /\bgithub_pat_[A-Za-z0-9_]+/g,
  /eyJ[A-Za-z0-9_.-]*/g,
];

/** O que cada versão quer dizer, para quem lê. */
const SENTIDO_DA_VERSAO = new Map([
  ["RELEASE", "pronta nesta execução: banco e functions da release"],
  [
    "PARCIAL",
    "esta release já gravou parte (apply ou function) nesta loja: ela está entre as duas versões",
  ],
  ["ANTERIOR", "nada desta release foi gravado nesta loja"],
]);
/** Estados em que a loja não pede conserto. */
const SEM_CONSERTO = new Set(["PRONTA", "RECUSADA", "FORA_DO_AR"]);

/** Troca toda chave do texto por "[chave removida]". */
export function semChaves(texto) {
  let t = String(texto);
  for (const re of RE_CHAVES) t = t.replace(re, CHAVE_REMOVIDA);
  return t;
}

function erro(mensagem) {
  return new Error(`resumo: ${mensagem}`);
}

/** O nome do arquivo de uma loja; o ref tem de ser de 20 letras (vira caminho). */
export function arquivoDaLoja(ref) {
  if (!RE_REF.test(String(ref)))
    throw erro(`ref inválido para nome de arquivo: ${JSON.stringify(ref)}`);
  return `loja-${ref}.md`;
}

/** Lança se `pasta` não é absoluta ou está dentro de `raizDoRepo` (ou é ela). */
export function exigirPastaForaDoRepo(pasta, raizDoRepo = RAIZ_DO_REPO) {
  if (typeof pasta !== "string" || pasta === "" || !path.isAbsolute(pasta))
    throw erro(
      `a pasta de saída tem de ser um caminho absoluto (veio ${JSON.stringify(pasta)})`,
    );
  const rel = path.relative(path.resolve(raizDoRepo), path.resolve(pasta));
  const fora =
    rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
  if (!fora)
    throw erro(
      `a pasta de saída ${pasta} está dentro do repositório (${raizDoRepo}): use uma pasta fora dele, o resumo e o diário nunca entram num commit`,
    );
}

const celula = (v) =>
  String(v ?? "-")
    .replace(/\|/g, "/")
    .replace(/\s+/g, " ");
const bloco = (linhas) => ["```powershell", ...linhas, "```"];

/** As linhas do --resolver de uma loja (o disparo dela que só um humano destrava). */
const resolverDa = (loja) =>
  Array.isArray(loja?.resolver) ? loja.resolver.map(String) : [];
const AVISO_DO_RESOLVER =
  "# destravar esta loja: conferir o run no Actions e dizer como foi (o comando só anota no diário, não dispara nada):";

/** As lojas em quarentena do resultado (só existe com a quarentena ligada). */
const quarentenaDe = (r) => (Array.isArray(r?.quarentena) ? r.quarentena : []);

/** O conserto de UMA loja, em linhas de texto (vazio = não pede). */
function consertoDa(loja, resultado, retomada) {
  if (SEM_CONSERTO.has(loja.estado)) return [];
  if (resultado.parada?.ref === loja.ref)
    return Array.isArray(resultado.parada.comandos)
      ? resultado.parada.comandos.map(String)
      : [];
  // em quarentena: parou por causa dela e a frota seguiu sem ela (o conserto é o dela)
  const deQuarentena = quarentenaDe(resultado).find((q) => q?.ref === loja.ref);
  if (deQuarentena)
    return Array.isArray(deQuarentena.comandos)
      ? deQuarentena.comandos.map(String)
      : [];
  // o disparo desta loja sem desfecho: sem resolver, rodar de novo para nela
  const resolver = resolverDa(loja);
  const destravar = resolver.length ? [AVISO_DO_RESOLVER, ...resolver] : [];
  return [
    ...destravar,
    ...(retomada
      ? [
          "# esta loja não terminou porque a frota parou: depois do conserto da loja que parou, rodar de novo",
          retomada,
        ]
      : [
          "# esta loja não terminou porque a frota parou: depois do conserto da loja que parou, rodar a frota de novo",
        ]),
  ];
}

function mdDaLoja(loja, resultado, retomada) {
  const linhas = [
    `# ${loja.titulo ?? loja.ref} (${loja.ref})${loja.canario ? " — canário" : ""}`,
    "",
    `Release \`${resultado.sha}\` · execução: ${resultado.estado}`,
    "",
    `- Estado: **${loja.estado}**`,
    `- Versão: **${loja.versao}** — ${SENTIDO_DA_VERSAO.get(loja.versao) ?? "?"}`,
  ];
  if (loja.motivo) linhas.push(`- Motivo: ${loja.motivo}`);
  if (loja.detalhe) linhas.push(`- Detalhe: ${String(loja.detalhe)}`);
  linhas.push("", "## Passos");
  const passos = Array.isArray(loja.passos) ? loja.passos : [];
  if (!passos.length) linhas.push("", "Nenhum passo rodou nesta execução.");
  else {
    linhas.push(
      "",
      "| # | etapa | workflow / function | run | estado |",
      "|---|---|---|---|---|",
    );
    passos.forEach((p, i) =>
      linhas.push(
        `| ${i + 1} | ${celula(p.etapa)}${p.consulta ? ` ${celula(p.consulta)}` : ""} | ${celula(p.workflow ?? p.function ?? "")} | ${celula(p.runId ?? "")} | ${celula(p.estado ?? (p.ok === undefined ? "" : p.ok ? "ok" : (p.motivo ?? "falhou")))} |`,
      ),
    );
  }
  const conserto = consertoDa(loja, resultado, retomada);
  linhas.push("", "## Conserto", "");
  if (!conserto.length) linhas.push("Nada a consertar nesta loja.");
  else
    linhas.push(
      "Só texto: nada aqui foi executado. Rodar só depois de entender a parada.",
      "",
      ...bloco(conserto),
    );
  return `${linhas.join("\n")}\n`;
}

function mdDoResumo(resumo) {
  const r = resumo;
  const linhas = ["# Release na frota — resumo", ""];
  // o ALERTA AO DONO vem antes de tudo (só com disjuntor aberto ou loja em quarentena)
  const alerta = montarAlertaAoDono({
    disjuntorGeral: r.disjuntorGeral,
    quarentena: r.quarentena,
    parada: r.parada,
    lojas: r.lojas,
    retomada: r.retomada,
  });
  if (alerta) linhas.push(...alerta);
  linhas.push(
    `Release \`${r.sha}\` · ${r.geradoEm} · lojas em voo: ${r.emVoo ?? "-"} · canário: ${r.canario ?? "-"}`,
    "",
    `**Estado: ${r.estado}**`,
    "",
    `Versões: RELEASE ${r.contagem.RELEASE} · PARCIAL ${r.contagem.PARCIAL} · ANTERIOR ${r.contagem.ANTERIOR}`,
  );
  if (r.ensaio && r.ensaio.verde === false)
    linhas.push(
      "",
      "## Ensaio do portão: vermelho",
      "",
      ...(r.ensaio.problemas ?? []).map((p) => `- ${String(p)}`),
    );
  if (r.problemas?.length)
    linhas.push(
      "",
      "## Problemas",
      "",
      ...r.problemas.map((p) => `- ${String(p)}`),
    );
  if (r.parada) {
    linhas.push(
      "",
      `## A loja que parou: ${r.parada.ref} (${r.parada.estado} ${r.parada.motivo ?? ""})`,
      "",
      String(r.parada.detalhe ?? ""),
      "",
      "Conserto (só texto: nada aqui foi executado):",
      "",
      ...bloco((r.parada.comandos ?? []).map(String)),
    );
  }
  if (r.disjuntorGeral)
    linhas.push(
      "",
      "## Disjuntor geral: a janela fechou",
      "",
      String(r.disjuntorGeral.motivo ?? ""),
    );
  const emQuarentena = quarentenaDe(r);
  if (emQuarentena.length) {
    linhas.push(
      "",
      `## Lojas em quarentena (${emQuarentena.length})`,
      "",
      r.disjuntorGeral?.causa === "NAO_CONSULTADO"
        ? "Pararam por causa delas e a frota seguiu sem elas, até a frota parar de abrir lojas novas porque uma loja terminou com erro inesperado; o disjuntor geral não chegou a ser consultado. Cada uma continua na versão em que estava; o conserto é de cada uma."
        : r.disjuntorGeral
          ? "Pararam por causa delas e a frota seguiu sem elas, até o disjuntor geral abrir. Cada uma continua na versão em que estava; o conserto é de cada uma."
          : "Pararam por causa delas e a frota seguiu sem elas. Cada uma continua na versão em que estava; o conserto é de cada uma.",
    );
    for (const q of emQuarentena)
      linhas.push(
        "",
        `### ${q.ref} (${q.estado} ${q.motivo ?? ""})`,
        "",
        String(q.detalhe ?? ""),
        "",
        "Conserto (só texto: nada aqui foi executado):",
        "",
        ...bloco((q.comandos ?? []).map(String)),
      );
  }
  // as OUTRAS lojas com disparo sem desfecho (a da parada já está acima)
  const outras = r.lojas.filter(
    (l) => l.ref !== r.parada?.ref && resolverDa(l).length,
  );
  if (outras.length)
    linhas.push(
      "",
      "## Destravar também (outras lojas com disparo sem desfecho)",
      "",
      ...bloco([AVISO_DO_RESOLVER, ...outras.flatMap(resolverDa)]),
    );
  if (r.retomada && r.estado !== "PRONTA")
    linhas.push(
      "",
      "## Rodar de novo (continua de onde parou, sem repetir apply)",
      "",
      ...bloco([r.retomada]),
    );
  linhas.push(
    "",
    "## Lojas",
    "",
    "| loja | ref | estado | versão | motivo | arquivo |",
    "|---|---|---|---|---|---|",
    ...r.lojas.map(
      (l) =>
        `| ${celula(l.titulo)} | ${l.ref} | ${l.estado} | ${l.versao} | ${celula(l.motivo ?? "")} | ${arquivoDaLoja(l.ref)} |`,
    ),
  );
  if (r.recusadas?.length)
    linhas.push(
      "",
      "## Fora desta execução (lojas de teste)",
      "",
      ...r.recusadas.map(
        (x) => `- ${celula(x?.ref ?? x?.projeto ?? JSON.stringify(x))}`,
      ),
    );
  return `${linhas.join("\n")}\n`;
}

/** Grava `texto` em `destino` de uma vez (temporário + rename). */
function gravarInteiro(fs, destino, texto) {
  const tmp = `${destino}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, texto, "utf8");
    fs.renameSync(tmp, destino);
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* já foi renomeado */
    }
  }
}

/** Um contador do resumo: inteiro seguro >= 0; qualquer outra coisa vale 0. */
const contador = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);

/**
 * Grava o resumo de `resultado` (o retorno de atualizarFrota) em `pasta`.
 * `retomada` = a linha de comando que roda a frota de novo (texto, opcional);
 * `refsParaGravar` = opcional (Array ou Set de refs): quando omitido
 * (`undefined`), grava resumo.json, resumo.md e todos os loja-<ref>.md; quando
 * informado (`[]` grava só os 2 arquivos do resumo; `[ref]` grava só os 2 do
 * resumo + o `loja-<ref>.md` daquela loja, O(1) para checkpoints por loja);
 * `raizDoRepo`, `fs` e `agora` só mudam em teste. → { arquivos } (caminhos
 * absolutos). Uso errado lança antes de gravar qualquer arquivo.
 */
export function gravarResumo({
  pasta,
  resultado,
  retomada = null,
  raizDoRepo = RAIZ_DO_REPO,
  fs = fsNode,
  agora = Date.now,
  refsParaGravar,
}) {
  exigirPastaForaDoRepo(pasta, raizDoRepo);
  if (
    resultado === null ||
    typeof resultado !== "object" ||
    typeof resultado.estado !== "string" ||
    !Array.isArray(resultado.lojas)
  )
    throw erro("sem o resultado da frota (estado e lojas)");
  let filtroDeRefs = null;
  if (refsParaGravar !== undefined) {
    if (!Array.isArray(refsParaGravar) && !(refsParaGravar instanceof Set))
      throw erro(
        "refsParaGravar, se vier, precisa ser uma lista (Array ou Set) de refs",
      );
    filtroDeRefs = new Set();
    for (const ref of refsParaGravar) {
      arquivoDaLoja(ref);
      filtroDeRefs.add(ref);
    }
  }
  const lojas = resultado.lojas.map((l) => ({
    ...l,
    versao: VERSOES.includes(l?.versao) ? l.versao : "ANTERIOR",
  }));
  // todo nome de arquivo é conferido ANTES de gravar o primeiro
  const porLoja = lojas.map((l) => [arquivoDaLoja(l.ref), l]);
  const contagem = Object.fromEntries(
    VERSOES.map((v) => [v, lojas.filter((l) => l.versao === v).length]),
  );
  const resumo = {
    versao: VERSAO_DO_RESUMO,
    geradoEm: new Date(agora()).toISOString(),
    estado: resultado.estado,
    sha: resultado.sha ?? null,
    emVoo: resultado.emVoo ?? null,
    canario: resultado.canario ?? null,
    ensaio: resultado.ensaio ?? null,
    parada: resultado.parada ?? null,
    problemas: resultado.problemas ?? [],
    recusadas: resultado.recusadas ?? [],
    // as conferências da fase de auto-resolução (T6m): número inteiro >= 0, e 0 quando o
    // resultado não as traz (a frota sem job) ou traz coisa torta
    conferirsDisparados: contador(resultado.conferirsDisparados),
    conferirsReaproveitados: contador(resultado.conferirsReaproveitados),
    contagem,
    retomada,
    lojas,
    // só existem com a quarentena ligada: desligada, o resumo é o de sempre
    ...(Array.isArray(resultado.quarentena)
      ? {
          quarentena: resultado.quarentena,
          disjuntorGeral: resultado.disjuntorGeral ?? null,
        }
      : {}),
  };
  const lojasParaGravar = filtroDeRefs
    ? porLoja.filter(([, l]) => filtroDeRefs.has(l.ref))
    : porLoja;
  const arquivos = [
    [ARQUIVO_DO_RESUMO_JSON, `${JSON.stringify(resumo, null, 2)}\n`],
    [ARQUIVO_DO_RESUMO_MD, mdDoResumo(resumo)],
    ...lojasParaGravar.map(([nome, l]) => [
      nome,
      mdDaLoja(l, resumo, retomada),
    ]),
  ];
  fs.mkdirSync(pasta, { recursive: true });
  const gravados = [];
  for (const [nome, texto] of arquivos) {
    const destino = path.join(pasta, nome);
    gravarInteiro(fs, destino, semChaves(texto));
    gravados.push(destino);
  }
  return { arquivos: gravados };
}
