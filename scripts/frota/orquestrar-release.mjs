#!/usr/bin/env node
/**
 * orquestrar-release.mjs — UM comando leva o banco e as edge functions de uma
 * release à frota inteira (01/12/2026, tarefa 15 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11; tarefa 3 do PLANO-E1-01-12).
 *
 *   node scripts/frota/orquestrar-release.mjs --sha <40hex> --deployment <dpl_…>
 *        --saida <pasta absoluta fora do repositório> [--em-voo N] [--depois-do-canario]
 *
 * Quem roda: o DONO, como o publicar-release.mjs (o gh e o supabase logados
 * dele). É o passo 3 do runbook producao-unica-fonte.md feito por um comando:
 * no lugar de colar cada `gh workflow run` que o ensaio imprime, esperar e
 * ensaiar de novo, a frota (orquestrador/frota.mjs) faz o laço — canário
 * sozinho, depois até N lojas em voo, para no primeiro problema.
 *
 * NUNCA PROMOVE: o ensaio do portão vai sem --promover, e o `promover` que o
 * portão recebe daqui LANÇA. Promover o front continua o passo 4 do runbook,
 * à mão, com o publicar-release.mjs.
 *
 * ANTES DE QUALQUER LEITURA DA FROTA (código 2, nada disparado):
 *   - os argumentos (sha de 40 hex, dpl_…, --em-voo 1..10, --saida absoluta e
 *     fora do repositório) — sem montar nenhuma dependência, sem rede;
 *   - gh e supabase respondendo com login; o transporte da prova de boot das
 *     functions; o topo do ramo da release == --sha (os workflows rodam o
 *     topo: outro commit aplicaria outra coisa);
 *   - a trava do diário da pasta (outro orquestrador rodando = 2);
 *   - --depois-do-canario só vale com o diário da pasta em PAUSA_POS_CANARIO
 *     (a execução anterior pausou depois do canário).
 *
 * O SHA ANTERIOR DA FROTA (de onde as functions voltam, e contra o qual se
 * decide o que a release muda) é o que o canário serve no ensaio. Se ele
 * serve mais de um SHA, a própria release, ou um SHA que não está neste
 * clone, o ensaio vira VERMELHO aqui (um bloqueio a mais, que não é de
 * prontidão) e nada começa.
 *
 * A PROVA DE BOOT (decisão da hub, 01/12/2026) vale pela RESPOSTA da chamada
 * inofensiva (prova-de-boot.mjs chamarPelaRede): a URL da function da loja,
 * com a chave PÚBLICA que a vitrine serve — lida do MESMO inventário que o
 * ensaio do portão leu. Loja sem chave pública válida = o ensaio vira
 * VERMELHO aqui (nada começa). Os logs não são lidos (pendência do runbook).
 *
 * O LOGIN: release que muda send-otp-email ou auth-send-email pausa depois do
 * canário PRONTA (PAUSA_POS_CANARIO): um humano entra com código por e-mail
 * no canário, e só então roda de novo com --depois-do-canario.
 *
 * SAÍDA: o diário (diario.json, a retomada), o resumo (resumo.json/.md e
 * loja-<ref>.md, orquestrador/resumo.mjs) e o código:
 *   0 PRONTA             todas as lojas ativas com a release;
 *   1 PARADA             a frota parou (canário, ensaio, inventário ou uma
 *                        loja): o resumo diz quem e o conserto;
 *   2 USO                argumento ou pré-checagem: nada foi disparado;
 *   3 INCERTO            o diário tem disparo sem desfecho (um run pode ter
 *                        nascido), a prova de boot não sabe (rede, resposta
 *                        ilegível), ou a frota lançou no meio;
 *   4 PAUSA_POS_CANARIO  o canário pausou: conferir e rodar de novo.
 * Rodar de novo com os mesmos argumentos continua de onde parou.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { abrirDiario } from "./orquestrador/diario.mjs";
import { apiPeloGh } from "./orquestrador/disparar.mjs";
import { RELOGIO_REAL, lerRunPeloGh } from "./orquestrador/esperar.mjs";
import {
  JANELA_MAXIMA,
  JANELA_PADRAO,
  atualizarFrota,
} from "./orquestrador/frota.mjs";
import {
  FUNCTIONS_DE_LOGIN,
  functionsDaRelease,
} from "./orquestrador/functions.mjs";
import { inventarioDaFrota } from "./orquestrador/inventario.mjs";
import {
  MOTIVOS_INCERTOS,
  chamarPelaRede,
  chavePublicaValida,
} from "./orquestrador/prova-de-boot.mjs";
import { exigirPastaForaDoRepo, gravarResumo } from "./orquestrador/resumo.mjs";
import {
  contextoDaRelease,
  dependenciasReais,
  lojasDoInventario,
  publicarRelease,
} from "./publicar-release.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_DEPLOYMENT = /^dpl_[A-Za-z0-9]+$/;

export const CODIGO = Object.freeze({
  PRONTA: 0,
  PARADA: 1,
  USO: 2,
  INCERTO: 3,
  PAUSA_POS_CANARIO: 4,
});
/** As functions do login (o código por e-mail): mudou uma, o canário pausa. */
export { FUNCTIONS_DE_LOGIN };
const ALVO_DO_SHA_ANTERIOR = "SHA anterior da frota";
const ALVO_DA_CHAVE = "chave pública da vitrine";

export const USO =
  'Uso: node scripts/frota/orquestrar-release.mjs --sha <40hex> --deployment <dpl_…> --saida "<pasta absoluta fora do repositório>" [--em-voo 1..10] [--depois-do-canario]';

/** Os argumentos; lança com a mensagem do erro. Não lê nada além do argv. */
export function lerArgumentos(argv, { raizDoRepo = RAIZ } = {}) {
  const a = {
    sha: null,
    deployment: null,
    emVoo: JANELA_PADRAO,
    saida: null,
    depoisDoCanario: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const x = argv.at(i);
    if (x === "--depois-do-canario") a.depoisDoCanario = true;
    else if (x === "--promover")
      throw new Error(
        "--promover não existe aqui: o orquestrador nunca promove (o front é o passo 4, pelo publicar-release.mjs)",
      );
    else if (["--sha", "--deployment", "--saida", "--em-voo"].includes(x)) {
      const v = argv.at(++i);
      if (v === undefined || v.startsWith("--"))
        throw new Error(`${x} exige um valor`);
      if (x === "--sha") a.sha = v.toLowerCase();
      else if (x === "--deployment") a.deployment = v;
      else if (x === "--saida") a.saida = v;
      else {
        if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > JANELA_MAXIMA)
          throw new Error(
            `--em-voo precisa ser um inteiro de 1 a ${JANELA_MAXIMA} (veio ${v})`,
          );
        a.emVoo = Number(v);
      }
    } else throw new Error(`argumento desconhecido: ${x}`);
  }
  if (!RE_SHA.test(String(a.sha)))
    throw new Error("--sha <40 hex> é obrigatório");
  if (!RE_DEPLOYMENT.test(String(a.deployment)))
    throw new Error(
      "--deployment <dpl_…> é obrigatório (o candidato que o ensaio confere)",
    );
  if (a.saida === null)
    throw new Error(
      "--saida <pasta absoluta fora do repositório> é obrigatório",
    );
  exigirPastaForaDoRepo(a.saida, raizDoRepo);
  return a;
}

/**
 * O código de saída de uma execução: disparo sem desfecho no diário, ou prova
 * de boot incerta (MOTIVOS_INCERTOS) = 3 (vence tudo); PRONTA 0;
 * PAUSA_POS_CANARIO 4; o resto 1. Função pura.
 */
export function codigoDaFrota(resultado, pendentes) {
  if (Array.isArray(pendentes) && pendentes.length) return CODIGO.INCERTO;
  // a prova de boot que não sabe se a function subiu (rede, resposta ilegível)
  const incerta = (m) => MOTIVOS_INCERTOS.includes(m);
  if (
    incerta(resultado?.parada?.motivo) ||
    (Array.isArray(resultado?.lojas) &&
      resultado.lojas.some((l) => incerta(l?.motivo)))
  )
    return CODIGO.INCERTO;
  if (resultado?.estado === "PRONTA") return CODIGO.PRONTA;
  if (resultado?.estado === "PAUSA_POS_CANARIO")
    return CODIGO.PAUSA_POS_CANARIO;
  return CODIGO.PARADA;
}

/**
 * O SHA anterior da frota = o ÚNICO SHA que o canário serve no ensaio.
 * → { sha } ou { sha: null, problema }. `lerArquivoNoSha` (opcional) confere
 * que o commit está neste clone (as functions do SHA anterior se leem dele).
 */
export function shaAnteriorDaFrota(ensaio, canario, sha, lerArquivoNoSha) {
  const loja = (Array.isArray(ensaio?.lojas) ? ensaio.lojas : []).find(
    (l) => l?.ref === canario,
  );
  const shas = Array.isArray(loja?.shasServidos) ? loja.shasServidos : [];
  const problema = (p) => ({ sha: null, problema: p });
  if (!loja)
    return problema(
      `o canário ${canario} não está entre as lojas do ensaio: sem o SHA que ele serve, as functions não têm de onde voltar`,
    );
  if (shas.length !== 1 || !RE_SHA.test(String(shas[0])))
    return problema(
      `o canário ${canario} serve ${shas.length} SHAs (${shas.map((s) => String(s).slice(0, 8)).join(", ") || "nenhum"}): sem um SHA anterior único, a volta das functions não tem de onde sair — conferir a frota antes`,
    );
  if (shas[0] === sha)
    return problema(
      `o canário ${canario} já serve a release ${sha}: o SHA anterior não se lê do ensaio (o front foi promovido antes do backend?) — conferir à mão`,
    );
  if (
    typeof lerArquivoNoSha === "function" &&
    typeof lerArquivoNoSha(shas[0], "supabase/config.toml") !== "string"
  )
    return problema(
      `o SHA anterior ${shas[0]} não está neste clone (supabase/config.toml não se lê nele): git fetch antes de rodar`,
    );
  return { sha: shas[0] };
}

/** A linha que roda a frota de novo, com os mesmos argumentos. */
export function linhaDeRetomada(a, { depoisDoCanario = false } = {}) {
  return [
    "node scripts/frota/orquestrar-release.mjs",
    `--sha ${a.sha}`,
    `--deployment ${a.deployment}`,
    `--em-voo ${a.emVoo}`,
    `--saida "${a.saida}"`,
    ...(depoisDoCanario ? ["--depois-do-canario"] : []),
  ].join(" ");
}

/**
 * A execução inteira, com os argumentos já lidos (`a` = lerArgumentos).
 * `deps` = dependenciasDaFrota() (os testes passam dublês). → { codigo,
 * resultado (o da frota, ou null) }.
 */
export async function orquestrarRelease(a, deps) {
  const log = deps.log ?? ((l) => console.log(l));
  const sair = (codigo, ...linhas) => {
    for (const l of linhas) log(l);
    return { codigo, resultado: null };
  };
  const { portao } = deps;
  const { sha } = a;

  // ---------------------------------------------------- pré-checagem
  const ferramentas = await deps.conferirFerramentas();
  if (ferramentas.length)
    return sair(
      CODIGO.USO,
      "Pré-checagem: nada foi disparado.",
      ...ferramentas.map((p) => `- ${p}`),
    );
  if (typeof deps.provaDeBoot?.chamar !== "function")
    return sair(
      CODIGO.USO,
      "Pré-checagem: sem o transporte da prova de boot das functions (a chamada inofensiva): a frota não publica function sem prova. Nada foi disparado.",
    );
  const ramo = portao.canais?.ramoDaRelease;
  let topo;
  try {
    topo = String(await portao.topoDoRamo(ramo)).trim();
  } catch (e) {
    return sair(
      CODIGO.USO,
      `Pré-checagem: o topo de ${ramo} não foi lido (${String(e?.message ?? e).slice(0, 200)}). Nada foi disparado.`,
    );
  }
  if (topo !== sha)
    return sair(
      CODIGO.USO,
      `Pré-checagem: o topo de ${ramo} é ${topo}, não a release ${sha} — os workflows rodariam outro commit. Nada foi disparado.`,
    );

  // ---------------------------------------------------- o diário (a trava)
  let diario;
  try {
    ({ diario } = (deps.abrirDiario ?? abrirDiario)({ pasta: a.saida, sha }));
  } catch (e) {
    return sair(
      CODIGO.USO,
      `O diário de ${a.saida} recusou (${e?.codigo ?? "ERRO"}): ${String(e?.message ?? e)}`,
      "Outro orquestrador pode estar rodando nesta pasta. Nada foi disparado.",
    );
  }
  try {
    if (
      a.depoisDoCanario &&
      diario.estado().frota?.estado !== "PAUSA_POS_CANARIO"
    )
      return sair(
        CODIGO.USO,
        `--depois-do-canario só vale quando a execução anterior nesta pasta parou em PAUSA_POS_CANARIO (o diário diz ${diario.estado().frota?.estado ?? "nenhuma execução"}). Nada foi disparado.`,
      );

    // ---------------------------------------------------- a release
    let release;
    let ensaiar;
    let pausarDepoisDoCanario = null;
    const inventario = deps.inventario();
    try {
      const contexto = await contextoDaRelease({
        sha,
        politica: portao.politica,
        canais: portao.canais,
        deps: portao,
      });
      // UM ensaio, sem --promover; o promover que o portão recebe lança. O
      // inventário que ele lê fica guardado: as chaves públicas saem dele
      let inventarioDoEnsaio = null;
      const depsDoEnsaio = {
        ...portao,
        ...(typeof portao.inventariar === "function"
          ? {
              inventariar: async (politica) => {
                inventarioDoEnsaio = await portao.inventariar(politica);
                return inventarioDoEnsaio;
              },
            }
          : {}),
        promover: async () => {
          throw new Error(
            "o orquestrador nunca promove: o front é o passo 4, pelo publicar-release.mjs",
          );
        },
      };
      let ensaio = null;
      let erroDoEnsaio = null;
      try {
        ensaio = await deps.publicarRelease(
          { sha, deploymentId: a.deployment, promover: false },
          depsDoEnsaio,
        );
      } catch (e) {
        erroDoEnsaio = e;
      }
      let anterior = { sha: null, problema: null };
      if (!erroDoEnsaio)
        anterior = shaAnteriorDaFrota(
          ensaio,
          inventario.canario,
          sha,
          portao.lerArquivoNoSha,
        );
      // bloqueios do orquestrador (nenhum é de prontidão: o ensaio vira vermelho)
      const extras = [];
      if (anterior.problema)
        extras.push({ alvo: ALVO_DO_SHA_ANTERIOR, motivo: anterior.problema });
      if (deps.chavesPublicas instanceof Map && !erroDoEnsaio) {
        // as chaves PÚBLICAS que a vitrine serve, do inventário do ensaio;
        // só as que são públicas de fato ficam guardadas para a chamada
        deps.chavesPublicas.clear();
        const lidas = inventarioDoEnsaio
          ? lojasDoInventario(inventarioDoEnsaio, portao.politica).chavesPorRef
          : new Map();
        for (const [ref, chave] of lidas)
          if (chavePublicaValida(chave)) deps.chavesPublicas.set(ref, chave);
        const foraDoAr = new Set(
          (Array.isArray(ensaio?.lojasForaDoAr)
            ? ensaio.lojasForaDoAr
            : []
          ).map((l) => l?.ref),
        );
        const semChave = inventario.lojas.filter(
          (l) => !foraDoAr.has(l.ref) && !deps.chavesPublicas.has(l.ref),
        );
        if (semChave.length)
          extras.push({
            alvo: ALVO_DA_CHAVE,
            motivo: `${semChave.map((l) => `${l.titulo ?? l.ref} (${l.ref})`).join(", ")} sem chave pública válida na vitrine: a prova de boot não tem como chamar as functions`,
          });
      }
      const functions = anterior.sha
        ? functionsDaRelease({
            sha,
            shaAnterior: anterior.sha,
            funcoesDoSha: contexto.funcoesDoSha,
            lerArquivoNoSha: portao.lerArquivoNoSha,
          }).map((f) => f.nome)
        : [];
      ensaiar = async () => {
        if (erroDoEnsaio) throw erroDoEnsaio;
        if (!extras.length) return ensaio;
        // sem SHA anterior ou sem chave a frota não começa
        return {
          ...ensaio,
          codigo: 1,
          bloqueios: [
            ...(Array.isArray(ensaio?.bloqueios) ? ensaio.bloqueios : []),
            ...extras,
          ],
        };
      };
      release = {
        sha,
        canais: portao.canais,
        contexto,
        functions,
        shaAnterior: anterior.sha,
      };
      const login = functions.filter((n) => FUNCTIONS_DE_LOGIN.includes(n));
      if (login.length && !a.depoisDoCanario) pausarDepoisDoCanario = login;
    } catch (e) {
      return sair(
        CODIGO.USO,
        `A release não foi lida (${String(e?.message ?? e).slice(0, 300)}). Nada foi disparado.`,
      );
    }

    // ---------------------------------------------------- a frota
    let resultado;
    try {
      resultado = await deps.atualizarFrota({
        release,
        inventario,
        ensaiar,
        emVoo: a.emVoo,
        deps: portao,
        provaDeBoot: deps.provaDeBoot,
        diario,
        api: deps.api,
        lerRun: deps.lerRun,
        relogio: deps.relogio,
        pausarDepoisDoCanario,
      });
    } catch (e) {
      return sair(
        CODIGO.INCERTO,
        `A frota lançou no meio: ${String(e?.message ?? e).slice(0, 300)}`,
        `O diário (${a.saida}) diz o que ficou em voo; conferir o Actions antes de rodar de novo.`,
      );
    }
    diario.anotarFrota(resultado.estado);
    const retomada = linhaDeRetomada(a, {
      depoisDoCanario: resultado.estado === "PAUSA_POS_CANARIO",
    });
    gravarResumo({ pasta: a.saida, resultado, retomada });
    const codigo = codigoDaFrota(resultado, diario.pendentes());
    log(`Frota: ${resultado.estado} (código ${codigo}).`);
    if (resultado.parada)
      log(
        `Parou em ${resultado.parada.ref}: ${resultado.parada.motivo ?? resultado.parada.estado}.`,
      );
    log(`Resumo: ${path.join(a.saida, "resumo.md")}`);
    if (resultado.estado !== "PRONTA") log(`Rodar de novo: ${retomada}`);
    return { codigo, resultado };
  } finally {
    diario.fechar();
  }
}

/** O `.exe` do PATH no Windows (o execFile não acha o comando sem extensão). */
function comandoNoWindows(nome) {
  if (process.platform !== "win32") return nome;
  for (const dir of (process.env.PATH ?? process.env.Path ?? "").split(
    path.delimiter,
  )) {
    const c = path.join(dir, `${nome}.exe`);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- `c` é <pasta do PATH>/<gh|supabase>.exe, nome fixo deste arquivo.
    if (dir && existsSync(c)) return c;
  }
  return nome;
}

/** Roda um CLI e diz só se saiu 0 (a saída não é lida nem impressa). */
function respondeu(comando, args) {
  return new Promise((ok) => {
    execFile(
      comandoNoWindows(comando),
      args,
      { timeout: 60_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (erro) => ok(!erro),
    );
  });
}

/** gh e supabase com login de quem roda (só leitura). → lista de problemas. */
async function conferirFerramentasReais() {
  const problemas = [];
  if (!(await respondeu("gh", ["auth", "status"])))
    problemas.push("gh sem login ou fora do PATH (gh auth status falhou)");
  if (!(await respondeu("supabase", ["projects", "list", "-o", "json"])))
    problemas.push(
      "supabase sem login ou fora do PATH (supabase projects list falhou)",
    );
  return problemas;
}

/**
 * As dependências reais. A PROVA DE BOOT é a chamada inofensiva pela rede
 * (chamarPelaRede), com a chave pública que a vitrine de cada loja serve —
 * `chavesPublicas` se enche com o inventário do ensaio. Sem leitura de logs.
 */
export function dependenciasDaFrota() {
  const portao = dependenciasReais();
  const chavesPublicas = new Map();
  return {
    portao,
    publicarRelease,
    conferirFerramentas: conferirFerramentasReais,
    inventario: () => inventarioDaFrota(),
    chavesPublicas,
    provaDeBoot: {
      chamar: chamarPelaRede({
        chavePublicaDe: (ref) => chavesPublicas.get(ref),
      }),
    },
    api: apiPeloGh(),
    lerRun: lerRunPeloGh(),
    relogio: RELOGIO_REAL,
    atualizarFrota,
  };
}

/**
 * O comando. `fabricarDeps` só é chamado DEPOIS dos argumentos válidos
 * (argumento errado nunca monta dependência nem toca a rede).
 */
export async function main(
  argv = process.argv.slice(2),
  {
    fabricarDeps = dependenciasDaFrota,
    raizDoRepo = RAIZ,
    log = (l) => console.log(l),
    erro = (l) => console.error(l),
  } = {},
) {
  let a;
  try {
    a = lerArgumentos(argv, { raizDoRepo });
  } catch (e) {
    erro(`${e.message}\n${USO}`);
    return CODIGO.USO;
  }
  const r = await orquestrarRelease(a, { ...fabricarDeps(), log });
  return r.codigo;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().then(
    (c) => {
      process.exitCode = c;
    },
    (e) => {
      console.error(`erro inesperado: ${e.message}`);
      process.exitCode = CODIGO.INCERTO;
    },
  );
}
