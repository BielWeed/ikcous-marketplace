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
 *     (a execução anterior pausou depois do canário), ou em FROTA_DIVIDIDA de
 *     uma execução que já rodou com a flag (o login já foi conferido: a
 *     linha de retomada a mantém);
 *   - o inventário (lojas.json e canais) que não se lê = 2, nunca 3.
 *
 * DESTRAVAR UMA LOJA PARADA (achado 1 da revisão Opus, 01/12/2026): o
 * disparo sem desfecho (caído sem id, INCERTO, LIMITE) ou que falhou
 * (FALHOU, RECUSADO) para a loja até um humano conferir o Actions e dizer
 * como foi — rodar de novo só repete a parada. O resumo traz a linha exata:
 *
 *   node scripts/frota/orquestrar-release.mjs --resolver <ref>#<n>
 *        --como-foi <rodou|nao-rodou|falhou-corrigido> --motivo "<texto>"
 *        --sha <40hex> --saida "<a mesma pasta>"
 *
 * Ele só anota no diário (data, quem e o motivo; nada com cara de segredo) e
 * NÃO dispara nada. Na execução seguinte: rodou = conta como feito;
 * nao-rodou = o passo pode sair de novo; falhou-corrigido = refaz. Apply
 * nunca se libera para reaplicar sem prova: ele lê a ficha "a" do lote agora
 * (a mesma leitura do portão) e o ledger — rodou só com a ficha POSITIVA,
 * nao-rodou/falhou-corrigido só com a NEGATIVA e o ledger sem o arquivo, as
 * duas de um run criado depois do disparo. Sem provar, recusa (2), explica e
 * mostra o comando que tira a ficha fresca. 0 = gravou.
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
 * A auth-send-email sem o segredo responde o mesmo 500 da recusa: a prova
 * dela confere o NOME do segredo na lista da loja (`supabase secrets list`,
 * só os nomes — o digest nunca é gravado nem impresso); lista que não se lê
 * = incerto (3).
 *
 * O LOGIN: release que muda send-otp-email ou auth-send-email pausa depois do
 * canário PRONTA (PAUSA_POS_CANARIO): um humano entra com código por e-mail
 * no canário, e só então roda de novo com --depois-do-canario.
 *
 * SAÍDA: o diário (diario.json, a retomada), o resumo (resumo.json/.md e
 * loja-<ref>.md, orquestrador/resumo.mjs) e o código:
 *   0 PRONTA             todas as lojas ativas com a release;
 *   1 PARADA             a frota parou (canário, ensaio, inventário ou uma
 *                        loja): o resumo diz quem e o conserto (com o
 *                        --resolver do disparo, quando é ele que trava);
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
import {
  ARQUIVO_DO_DIARIO,
  COMOS_DO_RESOLVER,
  abrirDiario,
  pedeResolver,
} from "./orquestrador/diario.mjs";
import { apiPeloGh } from "./orquestrador/disparar.mjs";
import {
  RELOGIO_REAL,
  REPO_DA_FROTA,
  lerRunPeloGh,
} from "./orquestrador/esperar.mjs";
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
  listarSegredosPeloSupabase,
} from "./orquestrador/prova-de-boot.mjs";
import { exigirPastaForaDoRepo, gravarResumo } from "./orquestrador/resumo.mjs";
import {
  contextoDaRelease,
  dependenciasReais,
  evidenciaDaProva,
  lojasDoInventario,
  publicarRelease,
  versoesAplicadas,
} from "./publicar-release.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const RE_SHA = /^[0-9a-f]{40}$/;
const RE_DEPLOYMENT = /^dpl_[A-Za-z0-9]+$/;
/** O id de um disparo no diário: <ref de 20 letras>#<n>. */
const RE_ID_DO_DISPARO = /^[a-z]{20}#[1-9]\d{0,5}$/;
const RE_VERSAO_DO_ARQUIVO = /^(\d{13,14})_[^/]+\.sql$/;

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

export const USO = [
  'Uso: node scripts/frota/orquestrar-release.mjs --sha <40hex> --deployment <dpl_…> --saida "<pasta absoluta fora do repositório>" [--em-voo 1..10] [--depois-do-canario]',
  `  ou: node scripts/frota/orquestrar-release.mjs --resolver <ref>#<n> --como-foi <${COMOS_DO_RESOLVER.join("|")}> --motivo "<o que foi conferido>" --sha <40hex> --saida "<a mesma pasta>"`,
].join("\n");

/**
 * Os argumentos; lança com a mensagem do erro. Não lê nada além do argv.
 * Com --resolver (ou --como-foi/--motivo), os do destravar
 * (argumentosDoResolver); senão, os da execução da frota.
 */
export function lerArgumentos(argv, { raizDoRepo = RAIZ } = {}) {
  const a = {
    sha: null,
    deployment: null,
    emVoo: JANELA_PADRAO,
    saida: null,
    depoisDoCanario: false,
    resolver: null,
    comoFoi: null,
    motivo: null,
  };
  let emVooVeio = false;
  for (let i = 0; i < argv.length; i++) {
    const x = argv.at(i);
    if (x === "--depois-do-canario") a.depoisDoCanario = true;
    else if (x === "--promover")
      throw new Error(
        "--promover não existe aqui: o orquestrador nunca promove (o front é o passo 4, pelo publicar-release.mjs)",
      );
    else if (
      [
        "--sha",
        "--deployment",
        "--saida",
        "--em-voo",
        "--resolver",
        "--como-foi",
        "--motivo",
      ].includes(x)
    ) {
      const v = argv.at(++i);
      if (v === undefined || v.startsWith("--"))
        throw new Error(`${x} exige um valor`);
      if (x === "--sha") a.sha = v.toLowerCase();
      else if (x === "--deployment") a.deployment = v;
      else if (x === "--saida") a.saida = v;
      else if (x === "--resolver") a.resolver = v;
      else if (x === "--como-foi") a.comoFoi = v;
      else if (x === "--motivo") a.motivo = v;
      else {
        emVooVeio = true;
        if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > JANELA_MAXIMA)
          throw new Error(
            `--em-voo precisa ser um inteiro de 1 a ${JANELA_MAXIMA} (veio ${v})`,
          );
        a.emVoo = Number(v);
      }
    } else throw new Error(`argumento desconhecido: ${x}`);
  }
  if (a.resolver !== null || a.comoFoi !== null || a.motivo !== null)
    return argumentosDoResolver(a, { emVooVeio, raizDoRepo });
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
 * Os argumentos do --resolver (destravar UM disparo do diário): o id, o
 * como-foi da lista, o motivo, o --sha e a --saida da execução que parou.
 * Ele só anota no diário: --deployment, --em-voo e --depois-do-canario não
 * se misturam.
 */
function argumentosDoResolver(a, { emVooVeio, raizDoRepo }) {
  if (a.resolver === null)
    throw new Error(
      "--como-foi e --motivo só existem com --resolver <ref>#<n> (o id do disparo no resumo)",
    );
  if (!RE_ID_DO_DISPARO.test(a.resolver))
    throw new Error(
      `--resolver <ref de 20 letras>#<n>: o id do disparo como o resumo mostra (veio ${a.resolver})`,
    );
  if (!COMOS_DO_RESOLVER.includes(a.comoFoi))
    throw new Error(
      `--como-foi precisa ser ${COMOS_DO_RESOLVER.join(", ")} (veio ${a.comoFoi ?? "nada"})`,
    );
  if (typeof a.motivo !== "string" || a.motivo.trim() === "")
    throw new Error(
      '--motivo "<o que foi conferido no Actions>" é obrigatório (vai ao diário)',
    );
  if (a.deployment !== null || emVooVeio || a.depoisDoCanario)
    throw new Error(
      "--resolver não se mistura com --deployment, --em-voo nem --depois-do-canario: ele só anota no diário (rodar a frota é o comando de sempre, depois)",
    );
  if (!RE_SHA.test(String(a.sha)))
    throw new Error("--sha <40 hex> é obrigatório (a release do diário)");
  if (a.saida === null)
    throw new Error(
      "--saida <a pasta da execução que parou> é obrigatório (o diário está nela)",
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

/**
 * O desfecho anterior (`diario.estado().frota`) libera --depois-do-canario?
 * PAUSA_POS_CANARIO (o canário pausou, um humano confere o login); ou a
 * FROTA_DIVIDIDA de uma execução que JÁ rodou com --depois-do-canario: o
 * canário ficou PRONTA nela e o login já foi conferido — sem a flag, a
 * retomada pausaria no canário de novo. Função pura.
 */
export function canarioJaConferido(frota) {
  return (
    frota?.estado === "PAUSA_POS_CANARIO" ||
    (frota?.estado === "FROTA_DIVIDIDA" && frota?.depoisDoCanario === true)
  );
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
    if (a.depoisDoCanario && !canarioJaConferido(diario.estado().frota))
      return sair(
        CODIGO.USO,
        `--depois-do-canario só vale quando a execução anterior nesta pasta parou em PAUSA_POS_CANARIO, ou dividiu a frota já com --depois-do-canario (o diário diz ${diario.estado().frota?.estado ?? "nenhuma execução"}). Nada foi disparado.`,
      );

    // ---------------------------------------------------- o inventário
    // lojas.json ou canais inválidos: uso (2), nunca "a frota lançou" (3)
    let inventario;
    try {
      inventario = deps.inventario();
    } catch (e) {
      return sair(
        CODIGO.USO,
        `O inventário da frota não foi lido (${String(e?.message ?? e).slice(0, 300)}): conferir scripts/frota/lojas.json e canais-de-backend.json. Nada foi disparado.`,
      );
    }

    // ---------------------------------------------------- a release
    let release;
    let ensaiar;
    let pausarDepoisDoCanario = null;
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
        // o conserto manda o comando EXATO de destravar (o id do disparo)
        comandoDeResolver: (id) => linhaDeResolver(a, id),
      });
    } catch (e) {
      return sair(
        CODIGO.INCERTO,
        `A frota lançou no meio: ${String(e?.message ?? e).slice(0, 300)}`,
        `O diário (${a.saida}) diz o que ficou em voo; conferir o Actions antes de rodar de novo.`,
      );
    }
    diario.anotarFrota(resultado.estado, {
      depoisDoCanario: a.depoisDoCanario,
    });
    const retomada = linhaDeRetomada(a, {
      depoisDoCanario: canarioJaConferido(diario.estado().frota),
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

/**
 * A linha que destrava o disparo `id` do diário desta execução (o --sha e a
 * --saida dela; o como-foi e o motivo, um humano preenche). Só texto.
 */
export function linhaDeResolver(a, id) {
  return [
    "node scripts/frota/orquestrar-release.mjs",
    `--resolver ${id}`,
    `--como-foi <${COMOS_DO_RESOLVER.join("|")}>`,
    '--motivo "<o que foi conferido no Actions>"',
    `--sha ${a.sha}`,
    `--saida "${a.saida}"`,
  ].join(" ");
}

/**
 * Lê o que libera a resolução de um APPLY (a guarda, que decide, é a do
 * diário: resolverDisparo): a ficha "a" do lote na loja (evidenciaDaProva, a
 * MESMA leitura do portão — a mais nova conferência decide, e apply neste
 * banco depois dela a vence) e o ledger (os arquivos do apply que ele já
 * registra). → { prova, comandoDaFicha } ou { problema, comandoDaFicha? }.
 * Só leitura: nada é disparado.
 */
export async function provaDoApply(d, a, deps) {
  const ref = d.id.split("#")[0];
  const { portao } = deps;
  let inventario;
  try {
    inventario = deps.inventario();
  } catch (e) {
    return {
      problema: `o inventário da frota não foi lido (${String(e?.message ?? e).slice(0, 200)})`,
    };
  }
  const loja = (inventario?.lojas ?? []).find((l) => l.ref === ref);
  const projeto = loja?.canal?.migrations;
  if (typeof projeto !== "string" || projeto === "")
    return {
      problema: `a loja ${ref} não está no inventário com canal: sem o projeto, a ficha "a" não se lê`,
    };
  const ramo = portao.canais?.ramoDaRelease;
  let topo;
  try {
    topo = String(await portao.topoDoRamo(ramo)).trim();
  } catch (e) {
    return {
      problema: `o topo de ${ramo} não foi lido (${String(e?.message ?? e).slice(0, 200)})`,
    };
  }
  const comandoDaFicha = [
    `gh workflow run conferir-banco-da-loja.yml --repo "${REPO_DA_FROTA}" --ref "${ramo}"`,
    `-f "consulta=${d.consulta}"`,
    `-f "projeto=${projeto}"`,
    `-f "expected_sha=${topo}"`,
  ].join(" ");
  let ficha;
  try {
    ficha = await evidenciaDaProva({
      consulta: d.consulta,
      projeto,
      projetosNoMesmoBanco: loja.canal.projetosNoMesmoBanco ?? [],
      ref,
      sha: a.sha,
      topo,
      validadeHoras: portao.canais?.validadeDaEvidenciaHoras ?? 6,
      agora: deps.relogio.agora(),
      deps: portao,
    });
  } catch (e) {
    return {
      problema: `a ficha "a" ${d.consulta} não foi lida (${String(e?.message ?? e).slice(0, 200)})`,
      comandoDaFicha,
    };
  }
  const versoes = String(d.inputs?.migracoes ?? "")
    .split(",")
    .map((n) => RE_VERSAO_DO_ARQUIVO.exec(n.trim())?.[1])
    .filter(Boolean);
  let ledger = { lido: false, doApply: [] };
  try {
    const aplicadas = versoesAplicadas(await portao.migrationList(ref));
    ledger = { lido: true, doApply: versoes.filter((v) => aplicadas.has(v)) };
  } catch {
    // não lido: só o "rodou" passa (o diário exige o ledger para os outros)
  }
  return {
    prova: {
      consulta: d.consulta,
      estado: ficha.estado,
      runId: ficha.run?.databaseId ?? null,
      criadoEm: ficha.run?.createdAt ?? null,
      ledger,
    },
    motivoDaFicha: String(ficha.motivo ?? "").slice(0, 300),
    comandoDaFicha,
  };
}

/**
 * O --resolver: um humano conferiu o Actions e diz como foi UM disparo que
 * parou a loja (achado 1 da revisão Opus, 01/12/2026). Abre o diário da
 * --saida (a trava: nunca junto com uma execução da frota), confere que o
 * disparo pede resolução e grava a decisão com data e motivo
 * (diario.resolverDisparo). NADA é disparado, ensaiado ou publicado. APPLY:
 * só com a ficha "a" lida agora (provaDoApply) — o diário recusa o que não
 * prova; a recusa sai com o comando que tira a ficha fresca (só texto).
 * → { codigo }: 0 gravou; 2 recusou, nada gravado.
 */
export async function resolverDisparo(a, deps) {
  const log = deps.log ?? ((l) => console.log(l));
  const sair = (codigo, ...linhas) => {
    for (const l of linhas) log(l);
    return { codigo };
  };
  const existe = deps.existe ?? existsSync;
  if (!existe(path.join(a.saida, ARQUIVO_DO_DIARIO)))
    return sair(
      CODIGO.USO,
      `Não há diário em ${a.saida}: o --saida tem de ser a pasta da execução que parou. Nada foi gravado.`,
    );
  let diario;
  try {
    ({ diario } = (deps.abrirDiario ?? abrirDiario)({
      pasta: a.saida,
      sha: a.sha,
    }));
  } catch (e) {
    return sair(
      CODIGO.USO,
      `O diário de ${a.saida} recusou (${e?.codigo ?? "ERRO"}): ${String(e?.message ?? e)}`,
      "Outro orquestrador pode estar rodando nesta pasta. Nada foi gravado.",
    );
  }
  try {
    const ref = a.resolver.split("#")[0];
    const d = (
      new Map(Object.entries(diario.estado().lojas ?? {})).get(ref)?.disparos ??
      []
    ).find((x) => x.id === a.resolver);
    if (!d)
      return sair(
        CODIGO.USO,
        `O diário de ${a.saida} não tem o disparo ${a.resolver} (confira o id no resumo.md). Nada foi gravado.`,
      );
    if (!pedeResolver(d))
      return sair(
        CODIGO.USO,
        `O disparo ${a.resolver} (${d.workflow}) está ${d.situacao}${d.resultado ? ` (${d.resultado.estado})` : ""}${d.resolucao ? `, já resolvido como ${d.resolucao.como ?? d.resolucao.comoFoi}` : ""}: não há o que resolver (o EM_VOO a frota espera sozinha). Nada foi gravado.`,
      );
    let prova = null;
    let comandoDaFicha = null;
    if (d.workflow === "aplicar-migrations.yml") {
      const lida = await provaDoApply(d, a, deps);
      comandoDaFicha = lida.comandoDaFicha ?? null;
      if (lida.problema)
        return sair(
          CODIGO.USO,
          `O disparo ${a.resolver} é um apply: sem ler a ficha "a", ele não se resolve — ${lida.problema}.`,
          ...(comandoDaFicha
            ? [
                'Para tirar a ficha "a" fresca (só leitura), rodar e esperar terminar verde:',
                comandoDaFicha,
              ]
            : []),
          "Nada foi gravado.",
        );
      prova = lida.prova;
      log(
        `Ficha "a" ${d.consulta}: ${prova.estado} (${lida.motivoDaFicha}); ledger ${prova.ledger.lido ? `com ${prova.ledger.doApply.join(", ") || "nenhum arquivo do apply"}` : "não lido"}.`,
      );
    }
    try {
      diario.resolverDisparo(a.resolver, {
        como: a.comoFoi,
        motivo: a.motivo,
        prova,
      });
    } catch (e) {
      return sair(
        CODIGO.USO,
        `O diário recusou a resolução: ${String(e?.message ?? e)}`,
        ...(comandoDaFicha
          ? [
              'Para tirar a ficha "a" fresca (só leitura) e tentar de novo, rodar e esperar terminar verde:',
              comandoDaFicha,
            ]
          : []),
        "Nada foi gravado.",
      );
    }
    return sair(
      0,
      `Resolvido: ${a.resolver} (${d.workflow}) como ${a.comoFoi}, anotado no diário de ${a.saida}. Nada foi disparado.`,
      'Agora rode a frota de novo com o MESMO comando de antes (a linha de "Rodar de novo" do resumo.md): ela continua de onde parou.',
    );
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
      // a auth-send-email sem o segredo responde o mesmo 500 da recusa: a
      // prova confere o NOME na lista da loja (só nomes; o digest não sai)
      listarSegredos: listarSegredosPeloSupabase({
        comando: comandoNoWindows("supabase"),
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
  const deps = { ...fabricarDeps(), log };
  const r = a.resolver
    ? await resolverDisparo(a, deps)
    : await orquestrarRelease(a, deps);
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
