// O AVISO do vigia de gasto do Supabase (02/12/2026): abre UMA issue quando o vigia
// fica vermelho e só volta a comentar quando o quadro PIORA mais de 25% (ou muda de
// natureza), para o dono não receber o mesmo e-mail todo dia. É o passo do workflow
// que tem `issues: write` (job separado, SEM o segredo do Supabase); o teste é
// tests/ci_vigia_de_gasto_avisar_test.ts.
//
// COMO LEMBRA O QUE JÁ AVISOU: cada issue e cada comentário carrega no fim um
// marcador `<!-- vigia-de-gasto {"chaves":{...}} -->` com a gravidade de cada
// alarme na hora do aviso. A rodada seguinte lê o marcador MAIS RECENTE e compara.
// Só vale marcador escrito pelo próprio GitHub Actions: um comentário de outra
// pessoa com um marcador de valor enorme calaria o vigia para sempre, e silêncio
// nunca vale como "tudo bem".
//
// O QUE É "PIOROU": uma chave que não estava no último aviso (alarme novo), ou um
// valor MAIOR que 1,25 vezes o do último aviso. Marcador ausente ou ilegível vale
// "nada foi avisado ainda": comenta (errar para o lado de avisar).
//
// SEGURANÇA: o `gh` roda sem shell (execFile), o corpo vai por stdin, o login a
// mencionar é validado, e a issue só carrega texto que a mensagem.mjs já limpou.
/* eslint-disable security/detect-object-injection -- as chaves do marcador passam por RE_CHAVE e por Object.hasOwn antes de qualquer acesso. */
/* eslint-disable security/detect-non-literal-fs-filename -- o único caminho é o argumento do passo do workflow (aviso.json baixado do job anterior), nunca entrada externa. */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const executar = promisify(execFile);

export const ROTULO = "vigia-de-gasto";
/** Passou disto (25%) acima do último aviso, é piora. */
export const FATOR_DE_PIORA = 1.25;
const LIMITE_DO_CORPO = 60_000;
const RE_MARCADOR = /<!-- vigia-de-gasto (\{[^\n]*?\}) -->/g;
const RE_AUTOR_DO_ACTIONS = /^(app\/)?github-actions(\[bot\])?$/;
const RE_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const RE_CHAVE = /^[a-z-]{1,60}$/;

const ehObjeto = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const numeroFinito = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * A gravidade de cada alarme VERMELHO, por chave. Dinheiro e ritmo valem pelo
 * número que os fez disparar; adicional vale 1 por loja; cego vale o número de
 * motivos. Amarelo não gera aviso, então não entra.
 */
export function chavesDoAlarme(resultado) {
  const chaves = {};
  for (const a of resultado.alarmes) {
    if (a.nivel !== "vermelho") continue;
    if (a.regra === "dinheiro") chaves.dinheiro = a.extraUsd;
    else if (a.regra === "ritmo" && a.motivo === "pico")
      chaves["ritmo-pico"] = a.saidaOntemGb;
    else if (a.regra === "ritmo")
      chaves["ritmo-projecao"] = a.extraProjetadoUsd;
    else if (a.regra === "adicional") chaves[`adicional-${a.ref}`] = 1;
    else if (a.regra === "cego") chaves.cego = a.motivos.length;
  }
  return chaves;
}

/** O marcador que fica no fim do texto, com as chaves de agora. */
export function marcador(chaves) {
  return `<!-- vigia-de-gasto ${JSON.stringify({ chaves })} -->`;
}

/** As chaves do marcador mais recente do texto, ou `null` se não há (ou é torto). */
function chavesDoTexto(texto) {
  if (typeof texto !== "string") return null;
  const achados = [...texto.matchAll(RE_MARCADOR)];
  const ultimo = achados.at(-1);
  if (!ultimo) return null;
  let bruto;
  try {
    bruto = JSON.parse(ultimo[1]);
  } catch {
    return null;
  }
  if (!ehObjeto(bruto) || !ehObjeto(bruto.chaves)) return null;
  const chaves = {};
  for (const [k, v] of Object.entries(bruto.chaves)) {
    if (!RE_CHAVE.test(k) || !numeroFinito(v) || v < 0) return null;
    chaves[k] = v;
  }
  return chaves;
}

/**
 * O que já foi avisado nesta issue: o marcador mais recente entre o corpo e os
 * comentários, só dos escritos pelo GitHub Actions. `null` se não há nenhum.
 * @param issue `{ numero, corpo, autor, comentarios: [{ corpo, autor }] }`
 */
export function avisadoNaIssue(issue) {
  const textos = [
    { corpo: issue.corpo, autor: issue.autor },
    ...(Array.isArray(issue.comentarios) ? issue.comentarios : []),
  ];
  let atual = null;
  for (const t of textos) {
    if (typeof t?.autor !== "string" || !RE_AUTOR_DO_ACTIONS.test(t.autor)) {
      continue;
    }
    const achadas = chavesDoTexto(t.corpo);
    if (achadas) atual = achadas;
  }
  return atual;
}

/** Piorou mais de 25% (ou apareceu alarme de natureza nova) desde o último aviso? */
export function piorou(chaves, anteriores) {
  for (const [chave, valor] of Object.entries(chaves)) {
    if (!Object.hasOwn(anteriores, chave)) return true;
    if (valor > anteriores[chave] * FATOR_DE_PIORA) return true;
  }
  return false;
}

/**
 * Decide o que fazer.
 * @param chaves a gravidade de agora (`chavesDoAlarme`); vazia = nada vermelho.
 * @param issueAberta a issue aberta do vigia (`null` se não há).
 * @returns `{ acao: "nada" | "abrir" | "comentar", numero? }`
 */
export function decidirAviso({ chaves, issueAberta }) {
  if (Object.keys(chaves).length === 0) return { acao: "nada" };
  if (!issueAberta) return { acao: "abrir" };
  const anteriores = avisadoNaIssue(issueAberta) ?? {};
  if (piorou(chaves, anteriores)) {
    return { acao: "comentar", numero: issueAberta.numero };
  }
  return { acao: "nada" };
}

function limitar(texto) {
  return texto.length <= LIMITE_DO_CORPO
    ? texto
    : `${texto.slice(0, LIMITE_DO_CORPO)}\n\n_(texto cortado: passou do limite da issue)_`;
}

/** O corpo da issue nova: menção ao dono (se o login for válido) e o marcador. */
export function corpoDaIssueNova({ corpo, chaves, dono }) {
  const mencao = RE_LOGIN.test(dono ?? "") ? `@${dono} ` : "";
  return `${limitar(`${mencao}${corpo}`)}\n\n${marcador(chaves)}\n`;
}

/** O comentário de "piorou": o corpo de agora e o marcador de agora. */
export function corpoDoComentario({ corpo, chaves }) {
  const aviso =
    "**O vigia soou de novo:** o quadro piorou mais de 25% desde o último aviso (ou apareceu um alarme de outro tipo).";
  return `${limitar(`${aviso}\n\n${corpo}`)}\n\n${marcador(chaves)}\n`;
}

/** Lê o `aviso.json` que a coleta deixou. Devolve `{ erro }` se estiver torto. */
export function lerAviso(texto) {
  let bruto;
  try {
    bruto = JSON.parse(texto);
  } catch {
    return { erro: "o arquivo de aviso não é um JSON válido" };
  }
  if (
    !ehObjeto(bruto) ||
    bruto.versao !== 1 ||
    typeof bruto.titulo !== "string" ||
    !ehObjeto(bruto.chaves) ||
    (bruto.corpo !== null && typeof bruto.corpo !== "string")
  ) {
    return { erro: "o arquivo de aviso está fora do formato" };
  }
  for (const [k, v] of Object.entries(bruto.chaves)) {
    if (!RE_CHAVE.test(k) || !numeroFinito(v) || v < 0) {
      return { erro: "o arquivo de aviso tem uma chave fora do formato" };
    }
  }
  return { aviso: bruto };
}

/**
 * O aviso FIXO de quando a coleta nem chegou a deixar o `aviso.json` (erro antes de
 * gravar, ou saída barrada pela conferência do segredo): o vigia está cego e não
 * sabe dizer por quê. Mesmo título e mesma chave (`cego`) do aviso normal de "vigia
 * cego", então cai na mesma issue; vale 1, e por isso não repete o aviso enquanto
 * a issue aberta já tiver `cego` registrado.
 */
export const AVISO_DE_CEGUEIRA = {
  versao: 1,
  veredito: "vermelho",
  titulo: "Supabase: o vigia de gasto ficou cego",
  corpo:
    "O vigia de gasto ficou cego: a rodada de hoje quebrou antes de deixar o resultado, então ele NÃO pode garantir que está tudo bem. Silêncio não vale como tudo certo. Abra a rodada do workflow `vigia-de-gasto` na aba Actions para ver em que passo parou.",
  chaves: { cego: 1 },
};

/**
 * Executa o aviso. `gh(args, entrada?)` roda o GitHub CLI e devolve o texto da
 * saída (injetado: o teste passa um dublê). Devolve `{ acao, numero? }`.
 */
export async function avisar({ aviso, gh, repo, dono }) {
  if (Object.keys(aviso.chaves).length === 0 || aviso.corpo === null) {
    return { acao: "nada" };
  }
  await gh([
    "label",
    "create",
    ROTULO,
    "--repo",
    repo,
    "--description",
    "Alarme do vigia diário de gasto do Supabase",
    "--color",
    "B60205",
    "--force",
  ]);
  const saida = await gh([
    "issue",
    "list",
    "--repo",
    repo,
    "--label",
    ROTULO,
    "--state",
    "open",
    "--limit",
    "1",
    "--json",
    "number,body,author,comments",
  ]);
  const lista = JSON.parse(saida);
  const primeira = Array.isArray(lista) ? lista[0] : undefined;
  const issueAberta = primeira
    ? {
        numero: primeira.number,
        corpo: primeira.body,
        autor: primeira.author?.login,
        comentarios: (primeira.comments ?? []).map((c) => ({
          corpo: c.body,
          autor: c.author?.login,
        })),
      }
    : null;
  const decisao = decidirAviso({ chaves: aviso.chaves, issueAberta });
  if (decisao.acao === "abrir") {
    await gh(
      [
        "issue",
        "create",
        "--repo",
        repo,
        "--title",
        aviso.titulo,
        "--label",
        ROTULO,
        "--body-file",
        "-",
      ],
      corpoDaIssueNova({ corpo: aviso.corpo, chaves: aviso.chaves, dono }),
    );
  } else if (decisao.acao === "comentar") {
    await gh(
      [
        "issue",
        "comment",
        String(decisao.numero),
        "--repo",
        repo,
        "--body-file",
        "-",
      ],
      corpoDoComentario({ corpo: aviso.corpo, chaves: aviso.chaves }),
    );
  }
  return decisao;
}

/** O `gh` de verdade: sem shell, o corpo por stdin, o token só no ambiente. */
function ghDeVerdade(env) {
  return async (args, entrada) => {
    const filho = executar("gh", args, {
      env: { ...env, GH_PROMPT_DISABLED: "1" },
      maxBuffer: 10_000_000,
      timeout: 60_000,
    });
    if (entrada !== undefined) {
      filho.child.stdin.end(entrada);
    } else {
      filho.child.stdin.end();
    }
    const { stdout } = await filho;
    return stdout;
  };
}

/**
 * O passo do workflow: `node avisar.mjs <aviso.json>`. Devolve o código de saída.
 * Arquivo AUSENTE (a coleta quebrou antes de gravá-lo) vira o aviso fixo de vigia
 * cego; arquivo que existe e está torto continua sendo erro.
 */
export async function main(
  argv = process.argv,
  env = process.env,
  gh = ghDeVerdade(env),
) {
  const caminho = argv[2];
  const repo = env.GITHUB_REPOSITORY ?? "";
  if (!caminho || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.error(
      "::error::O passo de aviso precisa do arquivo de aviso e de GITHUB_REPOSITORY.",
    );
    return 1;
  }
  const lido = existsSync(caminho)
    ? lerAviso(readFileSync(caminho, "utf8"))
    : { aviso: AVISO_DE_CEGUEIRA };
  if (lido.erro) {
    console.error(`::error::${lido.erro}.`);
    return 1;
  }
  try {
    const r = await avisar({
      aviso: lido.aviso,
      gh,
      repo,
      dono: env.VIGIA_DONO,
    });
    console.log(`Vigia de gasto, aviso: ${r.acao}.`);
    return 0;
  } catch {
    console.error(
      "::error::Não consegui abrir ou comentar a issue do vigia de gasto (erro do GitHub CLI; a mensagem não é impressa).",
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await main();
}
