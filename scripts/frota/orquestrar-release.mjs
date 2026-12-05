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
 *   4 PAUSA_POS_CANARIO  o canário pausou: conferir e rodar de novo;
 *   5 VAZAMENTO          a varredura do frota.yml achou o valor de um segredo
 *                        (só vem do job): avisar o dono antes de tudo.
 * Rodar de novo com os mesmos argumentos continua de onde parou.
 *
 * UM DISPARO POR VERSÃO (E2, T10, 01/12/2026): o canário (IKCOUS) e as lojas
 * fora da org seguem pelo caminho ANTIGO (atualizarFrota, acima). Só quando
 * isso termina PRONTA (sem pausa do login, sem disparo sem desfecho) e há lojas
 * da org (orquestrador/job/inventario-do-job.mjs), sai UM `frota.yml` — com 1,
 * 3 ou 300 lojas, o mesmo único dispatch: ele leva a versão a elas todas, o
 * orquestrador espera até 330 min, baixa o artefato pelo leitor do portão
 * (livro-da-frota.mjs, T9) e guarda o desfecho em <saida>/frota-job.md (e o
 * diário do job, sem o motivo das resoluções, em frota-job-diario.json).
 * disparo-da-frota.mjs diz o que cada código de saída do job vira; só
 * "success + artefato validado + sem pendência" é 0, e NADA aqui promove.
 *   --sem-job            o caminho antigo INTEIRO (nenhum dispatch);
 *   --resolucoes '<json>'  as resoluções que o DONO digitou para o job (o
 *                        orquestrador nunca as escreve nem repete o motivo);
 *   --canario-prova <id> o run que provou o canário, quando o diário desta
 *                        pasta não o tem (o job confere tudo de novo).
 * O ensaio do portão não barra a frota por causa da PRONTIDÃO das lojas do
 * job (é o frota.yml que as leva); qualquer outro bloqueio delas continua.
 */

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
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
  ESTADOS_DO_JOB,
  lerCanarioProva,
  lerResolucoes,
  levarAsLojasDaOrgPeloJob,
  resumoDoJobMd,
} from "./orquestrador/disparo-da-frota.mjs";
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
import { montarInventarioDoJob } from "./orquestrador/job/inventario-do-job.mjs";
import { carregarLivroDaFrota } from "./orquestrador/livro-da-frota.mjs";
import {
  MOTIVOS_INCERTOS,
  chamarPelaRede,
  chavePublicaValida,
  listarSegredosPeloSupabase,
} from "./orquestrador/prova-de-boot.mjs";
import {
  exigirPastaForaDoRepo,
  gravarResumo,
  semChaves,
} from "./orquestrador/resumo.mjs";
import { REFS_NUNCA_TOCADAS } from "./orquestrador/transporte-local.mjs";
import {
  comRetentativaNasLeiturasCli,
  contextoDaRelease,
  dependenciasReais,
  evidenciaDaProva,
  lojasDoInventario,
  publicarRelease,
  versoesAplicadas,
} from "./publicar-release.mjs";

const require = createRequire(import.meta.url);
const { carregarLojas } = require("./lojas.cjs");
const { carregarOrgCentral } = require("./org-central.cjs");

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
  VAZAMENTO: 5,
});
/** As functions do login (o código por e-mail): mudou uma, o canário pausa. */
export { FUNCTIONS_DE_LOGIN };
const ALVO_DO_SHA_ANTERIOR = "SHA anterior da frota";
const ALVO_DA_CHAVE = "chave pública da vitrine";

export const USO = [
  'Uso: node scripts/frota/orquestrar-release.mjs --sha <40hex> --deployment <dpl_…> --saida "<pasta absoluta fora do repositório>" [--em-voo 1..10] [--depois-do-canario] [--sem-job] [--resolucoes "<json>"] [--canario-prova <id>]',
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
    // o frota.yml (T10): `emVooDoJob` só existe se o dono digitou --em-voo
    semJob: false,
    resolucoes: null,
    canarioProva: null,
    emVooDoJob: null,
  };
  let emVooVeio = false;
  for (let i = 0; i < argv.length; i++) {
    const x = argv.at(i);
    if (x === "--depois-do-canario") a.depoisDoCanario = true;
    else if (x === "--sem-job") a.semJob = true;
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
        "--resolucoes",
        "--canario-prova",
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
      // as duas lançam sem repetir o valor (o texto das resoluções é do dono)
      else if (x === "--resolucoes") a.resolucoes = lerResolucoes(v);
      else if (x === "--canario-prova") a.canarioProva = lerCanarioProva(v);
      else {
        emVooVeio = true;
        if (!/^\d+$/.test(v) || Number(v) < 1 || Number(v) > JANELA_MAXIMA)
          throw new Error(
            `--em-voo precisa ser um inteiro de 1 a ${JANELA_MAXIMA} (veio ${v})`,
          );
        a.emVoo = Number(v);
        a.emVooDoJob = a.emVoo;
      }
    } else throw new Error(`argumento desconhecido: ${x}`);
  }
  if (a.resolver !== null || a.comoFoi !== null || a.motivo !== null)
    return argumentosDoResolver(a, { emVooVeio, raizDoRepo });
  if (!RE_SHA.test(String(a.sha)))
    throw new Error("--sha <40 hex> é obrigatório");
  if (a.semJob && (a.resolucoes !== null || a.canarioProva !== null))
    throw new Error(
      "--sem-job não combina com --resolucoes nem --canario-prova: o caminho antigo não usa o frota.yml, e os dois só existem para ele",
    );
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
  if (
    a.deployment !== null ||
    emVooVeio ||
    a.depoisDoCanario ||
    a.semJob ||
    a.resolucoes !== null ||
    a.canarioProva !== null
  )
    throw new Error(
      "--resolver não se mistura com --deployment, --em-voo, --depois-do-canario, --sem-job, --resolucoes nem --canario-prova: ele só anota no diário (rodar a frota é o comando de sempre, depois)",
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
  if (resultado?.estado === "PRONTA")
    // PRONTA com loja em quarentena é incoerente: nunca sai verde
    return Array.isArray(resultado.quarentena) && resultado.quarentena.length
      ? CODIGO.PARADA
      : CODIGO.PRONTA;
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

/**
 * Quais lojas do inventário vão pelo frota.yml (T10). `deps.lojasDoJob()` diz
 * os refs da org (inventario-do-job.mjs); daqui só saem as que o INVENTÁRIO DA
 * FROTA também tem, e NUNCA o canário, a IKCOUS, a Savy nem as de teste
 * (REFS_NUNCA_TOCADAS), mesmo que a lista diga. `--sem-job`, ou sem
 * `deps.lojasDoJob`, é o caminho antigo inteiro: a org nem se lê. Lista que não
 * se lê ou não é lista de refs = uso (2): nada se ensaia nem dispara.
 * → { lojas } ou { erro: [linhas] }.
 */
async function lojasDaOrgNoJob(a, deps, inventario) {
  if (a.semJob === true || typeof deps.lojasDoJob !== "function")
    return { lojas: [] };
  let refs;
  try {
    refs = await deps.lojasDoJob();
  } catch (e) {
    return {
      erro: [
        `Pré-checagem: a lista das lojas da org não se leu (${String(e?.message ?? e).slice(0, 200)}): sem ela não sei quem vai pelo frota.yml. Nada foi disparado.`,
        "Para a frota antiga inteira, sem o frota.yml: rodar de novo com --sem-job.",
      ],
    };
  }
  if (!Array.isArray(refs) || !refs.every((r) => typeof r === "string"))
    return {
      erro: [
        "Pré-checagem: a lista das lojas da org não é uma lista de refs: sem ela não sei quem vai pelo frota.yml. Nada foi disparado.",
      ],
    };
  const daOrg = new Set(refs);
  const lojas = (inventario.lojas ?? []).filter(
    (l) =>
      daOrg.has(l.ref) &&
      l.ref !== inventario.canario &&
      l.canario !== true &&
      !Object.hasOwn(REFS_NUNCA_TOCADAS, l.ref),
  );
  if (lojas.length === 0) return { lojas };
  const faltando = [
    ["rodarGh", deps.rodarGh],
    ["carregarLivroDaFrota", deps.carregarLivroDaFrota],
    ["api", deps.api],
    ["lerRun", deps.lerRun],
  ]
    .filter(([, f]) => typeof f !== "function")
    .map(([nome]) => nome);
  if (faltando.length || typeof deps.relogio?.agora !== "function")
    return {
      erro: [
        `Pré-checagem: faltam as dependências do frota.yml (${[...faltando, ...(typeof deps.relogio?.agora === "function" ? [] : ["relogio"])].join(", ")}). Nada foi disparado.`,
      ],
    };
  return { lojas };
}

/**
 * O ensaio SEM a prontidão das lojas do job: elas ainda não têm a release, e
 * levá-la é o que o frota.yml faz. Só sai o bloqueio `origem: "prontidao"` de
 * um ref do job; qualquer outro (do canário, das lojas do caminho antigo, do
 * ensaio todo) fica. O código 0/1 é refeito pela lista; outro código não é
 * "consertado" aqui. Função pura.
 */
export function semAProntidaoDoJob(ensaio, refsDoJob) {
  if (
    refsDoJob.size === 0 ||
    ensaio === null ||
    typeof ensaio !== "object" ||
    !Array.isArray(ensaio.bloqueios)
  )
    return ensaio;
  const bloqueios = ensaio.bloqueios.filter(
    (b) => !(b?.origem === "prontidao" && refsDoJob.has(b?.ref)),
  );
  if (bloqueios.length === ensaio.bloqueios.length) return ensaio;
  const codigo =
    ensaio.codigo === 0 || ensaio.codigo === 1
      ? bloqueios.length === 0
        ? 0
        : 1
      : ensaio.codigo;
  return { ...ensaio, codigo, bloqueios };
}

/**
 * Das lojas do job (`refsDoJob`, na ordem), quais o diário do frota.yml TEM de
 * provar: as COM TRABALHO. O diário só ganha linha quando há passo: a loja que
 * já está na versão o job devolve PRONTA com `passos: []`, e a adormecida por
 * decisão ele nem abre; as duas ficam sem linha, e cobrar prova delas faria
 * toda release com uma loja assim terminar em LOJAS_SEM_PROVA (3).
 *
 * Só sai da lista o que o ensaio PROVA que não tem trabalho (a falha segura é
 * ficar na lista):
 *  - `lojasForaDoAr` (adormecida/encerrada por decisão: "ao acordar, recebe
 *    tudo"), se nenhum bloqueio cita o ref dela; ou
 *  - ativa (`ensaio.lojas`) SEM nenhum bloqueio que cite o ref dela, de
 *    qualquer origem: a prontidão leu banco e functions e não achou o que levar.
 * Loja que o ensaio não viu, ensaio sem `lojas`/`lojasForaDoAr` legíveis, ou loja
 * de `semBackend` (a prontidão não a lê: não há prova de nada) = fica.
 * O bloqueio de prontidão da loja do job é tirado do ensaio da frota antiga por
 * `semAProntidaoDoJob`; aqui ele é o SINAL de que ela tem trabalho, e por isso
 * esta função lê o ensaio ANTES desse filtro. Função pura.
 */
export function lojasComTrabalhoNoJob(ensaio, refsDoJob, semBackend = []) {
  if (
    ensaio === null ||
    typeof ensaio !== "object" ||
    !Array.isArray(ensaio.bloqueios) ||
    !Array.isArray(ensaio.lojas) ||
    !Array.isArray(ensaio.lojasForaDoAr) ||
    !Array.isArray(semBackend)
  )
    return [...refsDoJob];
  const foraDoAr = new Set(ensaio.lojasForaDoAr.map((l) => l?.ref));
  const ativas = new Set(ensaio.lojas.map((l) => l?.ref));
  const bloqueadas = new Set(ensaio.bloqueios.map((b) => b?.ref));
  const semProntidao = new Set(semBackend);
  return refsDoJob.filter(
    (ref) =>
      bloqueadas.has(ref) ||
      !(foraDoAr.has(ref) || (ativas.has(ref) && !semProntidao.has(ref))),
  );
}

/** O resultado da frota antiga com o aviso de que as lojas da org vão pelo frota.yml. */
function comNotaDoJob(resultado, quantas) {
  return {
    ...resultado,
    problemas: [
      ...(Array.isArray(resultado.problemas) ? resultado.problemas : []),
      `As ${quantas} loja(s) da org NÃO estão nesta lista: elas vão todas num frota.yml só, depois do canário (o desfecho está em frota-job.md, na mesma pasta). Este resumo não diz que "todas as lojas" têm a release.`,
    ],
  };
}

/** O diário do job sem o motivo que o dono digitou nas resoluções (o texto fica no run do GitHub). */
export function semMotivoDoDono(diario) {
  const copia = structuredClone(diario);
  for (const l of Object.values(copia?.lojas ?? {}))
    for (const d of Array.isArray(l?.disparos) ? l.disparos : [])
      if (
        d?.resolucao !== null &&
        typeof d?.resolucao === "object" &&
        "motivo" in d.resolucao
      )
        d.resolucao.motivo = "(o texto do dono fica no run do GitHub)";
  return copia;
}

/** Grava `texto` inteiro (temporário e rename), como o resumo faz. */
function gravarInteiro(destino, texto) {
  const tmp = `${destino}.tmp-${process.pid}`;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- `destino` é <--saida validada>/<nome fixo deste arquivo>.
    writeFileSync(tmp, texto, "utf8");
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- o mesmo destino.
    renameSync(tmp, destino);
  } finally {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- o mesmo destino.
      unlinkSync(tmp);
    } catch {
      /* já foi renomeado */
    }
  }
}

/**
 * O desfecho do frota.yml na pasta de saída: frota-job.md (sempre) e, só se
 * ele terminou PRONTA com o artefato validado, frota-job-diario.json (o diário
 * do job sem o motivo das resoluções e sem nada com cara de chave: se tiver,
 * não se grava e o log diz).
 */
function gravarDesfechoDoJob({ a, job, retomada, log }) {
  exigirPastaForaDoRepo(a.saida);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- a pasta de saída já validada (absoluta, fora do repositório).
  mkdirSync(a.saida, { recursive: true });
  const md =
    job.estado === ESTADOS_DO_JOB.PRONTA
      ? resumoDoJobMd(job)
      : `${resumoDoJobMd(job)}
Rodar de novo (o mesmo comando; continua de onde parou):

    ${semChaves(retomada)}
`;
  gravarInteiro(path.join(a.saida, "frota-job.md"), md);
  if (job.estado !== ESTADOS_DO_JOB.PRONTA || !job.diario) return;
  const texto = `${JSON.stringify(semMotivoDoDono(job.diario), null, 2)}
`;
  if (semChaves(texto) !== texto) {
    log(
      "O diário do job tem algo com cara de chave: ele NÃO foi gravado aqui (o artefato do run segue a prova).",
    );
    return;
  }
  gravarInteiro(path.join(a.saida, "frota-job-diario.json"), texto);
}

/**
 * A linha que roda a frota de novo, com os mesmos argumentos. `comJob`: a
 * execução tem lojas no frota.yml — aí o --em-voo só volta se o dono o digitou
 * (o job tem o padrão dele, 5; escrever o 10 da frota antiga o dobraria).
 * `--sem-job` e `--canario-prova` voltam como foram digitados; `--resolucoes`
 * NUNCA (o texto é do dono e o orquestrador não o repete).
 */
export function linhaDeRetomada(
  a,
  { depoisDoCanario = false, comJob = false } = {},
) {
  const emVoo = comJob ? (a.emVooDoJob ?? null) : a.emVoo;
  return [
    "node scripts/frota/orquestrar-release.mjs",
    `--sha ${a.sha}`,
    `--deployment ${a.deployment}`,
    ...(emVoo === null ? [] : [`--em-voo ${emVoo}`]),
    `--saida "${a.saida}"`,
    ...(depoisDoCanario ? ["--depois-do-canario"] : []),
    ...(a.semJob === true ? ["--sem-job"] : []),
    ...(a.canarioProva ? [`--canario-prova ${a.canarioProva}`] : []),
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

    // ---------------------------------------------------- quem vai pelo frota.yml (T10)
    // O canário, a IKCOUS, a Savy e as lojas fora da org seguem pelo caminho
    // antigo; as da org saem da frota antiga e vão TODAS num frota.yml só.
    const particao = await lojasDaOrgNoJob(a, deps, inventario);
    if (particao.erro) return sair(CODIGO.USO, ...particao.erro);
    const lojasDoJob = particao.lojas;
    const comJob = lojasDoJob.length > 0;
    const refsDoJob = new Set(lojasDoJob.map((l) => l.ref));
    const inventarioAntigo = comJob
      ? {
          ...inventario,
          lojas: inventario.lojas.filter((l) => !refsDoJob.has(l.ref)),
        }
      : inventario;

    // ---------------------------------------------------- a release
    // as lojas do job que o diário do frota.yml tem de provar (as com trabalho);
    // sem ensaio lido ficam TODAS (a falha segura), e sem ensaio nada se dispara
    let refsAProvar = lojasDoJob.map((l) => l.ref);
    let release;
    let ensaiar;
    let pausarDepoisDoCanario = null;
    let loginDaRelease = [];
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
      if (!erroDoEnsaio) {
        // ANTES de `semAProntidaoDoJob`: o bloqueio de prontidão é o sinal de trabalho
        refsAProvar = lojasComTrabalhoNoJob(
          ensaio,
          refsAProvar,
          Array.isArray(portao.politica?.lojasSemBackendGerenciado)
            ? portao.politica.lojasSemBackendGerenciado.map((l) => l?.ref)
            : portao.politica?.lojasSemBackendGerenciado === undefined
              ? []
              : null,
        );
        anterior = shaAnteriorDaFrota(
          ensaio,
          inventario.canario,
          sha,
          portao.lerArquivoNoSha,
        );
      }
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
        // só as do caminho antigo: o job lê a chave das dele sozinho
        const semChave = inventarioAntigo.lojas.filter(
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
        // a prontidão das lojas do job não barra a frota antiga (T10)
        const visto = semAProntidaoDoJob(ensaio, refsDoJob);
        if (!extras.length) return visto;
        // sem SHA anterior ou sem chave a frota não começa
        return {
          ...visto,
          codigo: 1,
          bloqueios: [
            ...(Array.isArray(visto?.bloqueios) ? visto.bloqueios : []),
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
      loginDaRelease = login;
      if (login.length && !a.depoisDoCanario) pausarDepoisDoCanario = login;
    } catch (e) {
      return sair(
        CODIGO.USO,
        `A release não foi lida (${String(e?.message ?? e).slice(0, 300)}). Nada foi disparado.`,
      );
    }

    // ---------------------------------------------------- a frota
    const retomadaInicial = linhaDeRetomada(a, {
      depoisDoCanario:
        a.depoisDoCanario === true || canarioJaConferido(diario.estado().frota),
      comJob,
    });
    const resultadoInicial = {
      estado: "EM_ANDAMENTO",
      sha,
      emVoo: a.emVoo,
      canario: inventarioAntigo.canario ?? null,
      ensaio: null,
      parada: null,
      problemas: [],
      recusadas: inventarioAntigo.recusadas ?? [],
      lojas: (inventarioAntigo.lojas ?? []).map((l) => ({
        ref: l.ref,
        titulo: l.titulo,
        canario: l.canario === true,
        estado: "NAO_ABERTA",
        motivo: null,
        detalhe: null,
        versao: "ANTERIOR",
        passos: [],
      })),
    };
    try {
      gravarResumo({
        pasta: a.saida,
        resultado: comJob
          ? comNotaDoJob(resultadoInicial, lojasDoJob.length)
          : resultadoInicial,
        retomada: retomadaInicial,
        refsParaGravar: [],
      });
    } catch {
      // falha ao gravar checkpoint inicial não interrompe a frota
    }
    const aoConcluirLoja = ({ indice, total, loja, parcial }) => {
      const resumoMotivo = loja.motivo ? ` ${loja.motivo}` : "";
      log(
        `[${indice}/${total}] ${loja.titulo ?? loja.ref} (${loja.ref}): ${loja.estado}${resumoMotivo} (${loja.versao})`,
      );
      try {
        gravarResumo({
          pasta: a.saida,
          resultado: comJob
            ? comNotaDoJob(parcial, lojasDoJob.length)
            : parcial,
          retomada: retomadaInicial,
          refsParaGravar: [loja.ref],
        });
      } catch {
        // falha ao gravar checkpoint intermediário não interrompe a frota
      }
    };
    let resultado;
    try {
      resultado = await deps.atualizarFrota({
        release,
        inventario: inventarioAntigo,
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
        // a quarentena e as lojas que nunca dormem (desligada = a 1ª parada fecha)
        politica: portao.politica,
        aoConcluirLoja,
        ...(typeof deps.devePararExterno === "function"
          ? { devePararExterno: deps.devePararExterno }
          : {}),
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
      comJob,
    });
    // o resumo da frota antiga NÃO vale por "todas as lojas": diz onde estão as da org
    gravarResumo({
      pasta: a.saida,
      resultado: comJob
        ? comNotaDoJob(resultado, lojasDoJob.length)
        : resultado,
      retomada,
    });
    const codigo = codigoDaFrota(resultado, diario.pendentes());
    log(`Frota: ${resultado.estado} (código ${codigo}).`);
    if (resultado.parada)
      log(
        `Parou em ${resultado.parada.ref}: ${resultado.parada.motivo ?? resultado.parada.estado}.`,
      );
    // só com a quarentena ligada (as chaves não existem desligada): o log é o de sempre
    if (Array.isArray(resultado.quarentena) && resultado.quarentena.length)
      log(
        `ATENÇÃO — ${resultado.quarentena.length} loja(s) em quarentena (a frota seguiu sem elas): ${resultado.quarentena
          .slice(0, 10)
          .map((q) => `${q?.ref} ${q?.motivo ?? q?.estado}`)
          .join(
            ", ",
          )}${resultado.quarentena.length > 10 ? ", …" : ""}. O app novo NÃO foi promovido.`,
      );
    if (resultado.disjuntorGeral?.aberto === true)
      log(
        resultado.disjuntorGeral.causa === "NAO_CONSULTADO"
          ? `ATENÇÃO — a frota parou de abrir lojas novas porque uma loja terminou com erro inesperado; o disjuntor geral não chegou a ser consultado: ${String(resultado.disjuntorGeral.motivo ?? "sem motivo").slice(0, 300)}`
          : `ATENÇÃO — o disjuntor geral fechou a janela: ${String(resultado.disjuntorGeral.motivo ?? "sem motivo").slice(0, 300)}`,
      );
    log(`Resumo: ${path.join(a.saida, "resumo.md")}`);
    if (resultado.estado !== "PRONTA") log(`Rodar de novo: ${retomada}`);
    if (!comJob) return { codigo, resultado };
    if (codigo !== CODIGO.PRONTA) {
      log(
        `O frota.yml das ${lojasDoJob.length} loja(s) da org NÃO foi disparado: ele só sai com o canário e as lojas do caminho antigo PRONTA, sem pausa do login e sem disparo sem desfecho.`,
      );
      return { codigo, resultado };
    }
    if (
      typeof deps.devePararExterno === "function" &&
      deps.devePararExterno() === true
    ) {
      log(
        `Execução interrompida por sinal: o frota.yml das ${lojasDoJob.length} loja(s) da org NÃO foi disparado.`,
      );
      log(`Rodar de novo: ${retomada}`);
      return { codigo: CODIGO.PARADA, resultado };
    }

    // ---------------------------------------------------- UM frota.yml (T10)
    if (refsAProvar.length < lojasDoJob.length)
      log(
        `Das ${lojasDoJob.length} loja(s) da org, ${refsAProvar.length} têm trabalho a provar no diário do frota.yml; as outras ${lojasDoJob.length - refsAProvar.length} já estavam na versão ou fora do ar no ensaio (sem passo, sem linha no diário). O portão do passo 4 lê a ficha de todas.`,
      );
    const job = await levarAsLojasDaOrgPeloJob({
      sha,
      shaAnterior: release.shaAnterior,
      ramo,
      canario: inventario.canario,
      login: loginDaRelease,
      depoisDoCanario: a.depoisDoCanario === true,
      emVoo: a.emVooDoJob ?? null,
      resolucoes: a.resolucoes ?? null,
      canarioProva: a.canarioProva ?? null,
      diarioEstado: diario.estado(),
      // entregues ao job: todas as da org que o inventário também tem
      refsDoJob: lojasDoJob.map((l) => l.ref),
      // o diário do artefato tem de provar CADA uma destas (senão, nunca 0): as com trabalho
      refsAProvar,
      quantas: lojasDoJob.length,
      api: deps.api,
      lerRun: deps.lerRun,
      relogio: deps.relogio,
      rodarGh: deps.rodarGh,
      portao,
      carregarLivroDaFrota: deps.carregarLivroDaFrota,
      log,
    });
    const codigoDoJob = CODIGO[job.estado] ?? CODIGO.INCERTO;
    for (const l of job.linhas) log(l);
    log(`Frota (frota.yml): ${job.estado} (código ${codigoDoJob}).`);
    if (job.estado === ESTADOS_DO_JOB.PAUSA_POS_CANARIO)
      diario.anotarFrota("PAUSA_POS_CANARIO", { depoisDoCanario: false });
    try {
      gravarDesfechoDoJob({ a, job, retomada, log });
    } catch (e) {
      log(
        `O desfecho do frota.yml não foi gravado em ${a.saida} (${String(e?.message ?? e).slice(0, 200)}): vale o que está acima.`,
      );
    }
    if (job.estado !== ESTADOS_DO_JOB.PRONTA) log(`Rodar de novo: ${retomada}`);
    return { codigo: codigoDoJob, resultado, job };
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
 * O `gh` com a saída em texto, para o que o frota.yml lê (a lista de runs, o
 * log do job, o artefato). Só diz que o comando falhou: nem o stderr nem os
 * argumentos entram na mensagem.
 */
function rodarGhDoJob(args, opcoes = {}) {
  return new Promise((ok, falha) => {
    execFile(
      comandoNoWindows("gh"),
      args,
      {
        timeout: opcoes.timeout ?? 120_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      },
      (erro, stdout) => {
        if (erro) {
          falha(new Error(`gh ${String(args[0])} falhou`));
          return;
        }
        ok(String(stdout));
      },
    );
  });
}

/**
 * As dependências reais. A PROVA DE BOOT é a chamada inofensiva pela rede
 * (chamarPelaRede), com a chave pública que a vitrine de cada loja serve —
 * `chavesPublicas` se enche com o inventário do ensaio. Sem leitura de logs.
 *
 * `sha` (obrigatório, 40 hex): a versão da execução. O portão sai de
 * `dependenciasReais({ frota: { sha } })` — sem isso ele não enxerga o
 * frota.yml e trata o apply do job como prova velha ou fresca sem o livro
 * (E2 T9, obrigação (a) da T10); vale também para o --resolver, que lê a ficha
 * "a" pelo mesmo portão. `fabricarPortao` só muda em teste.
 */
export function dependenciasDaFrota(
  { sha } = {},
  {
    fabricarPortao = dependenciasReais,
    esperaDeRetentativaMs,
    dormirDeRetentativa,
  } = {},
) {
  if (!RE_SHA.test(String(sha)))
    throw new Error(
      "dependenciasDaFrota: `sha` precisa ter 40 hex minúsculos (o portão lê o frota.yml dessa versão)",
    );
  const opcoesDeRetentativa = {
    ...(esperaDeRetentativaMs === undefined
      ? {}
      : { esperaMs: esperaDeRetentativaMs }),
    ...(dormirDeRetentativa === undefined
      ? {}
      : { dormir: dormirDeRetentativa }),
  };
  const portao = comRetentativaNasLeiturasCli(
    fabricarPortao({ frota: { sha } }),
    opcoesDeRetentativa,
  );
  const chavesPublicas = new Map();
  return {
    portao,
    publicarRelease,
    conferirFerramentas: conferirFerramentasReais,
    inventario: () => inventarioDaFrota(),
    // os refs das lojas da org, do cadastro + org-central.json + canais; a
    // org sem slug (hoje) dá lista vazia e a frota antiga anda tudo
    lojasDoJob: async () =>
      montarInventarioDoJob({
        cadastro: carregarLojas(),
        canais: portao.canais,
        orgCentral: carregarOrgCentral(),
      }).lojas.map((l) => l.ref),
    chavesPublicas,
    provaDeBoot: {
      chamar: chamarPelaRede({
        chavePublicaDe: (ref) => chavesPublicas.get(ref),
      }),
      // a auth-send-email sem o segredo responde o mesmo 500 da recusa: a
      // prova confere o NOME na lista da loja (só nomes; o digest não sai)
      listarSegredos: comRetentativaNasLeiturasCli(
        {
          listarSegredos: listarSegredosPeloSupabase({
            comando: comandoNoWindows("supabase"),
          }),
        },
        opcoesDeRetentativa,
      ).listarSegredos,
    },
    api: apiPeloGh(),
    lerRun: lerRunPeloGh(),
    rodarGh: rodarGhDoJob,
    carregarLivroDaFrota,
    relogio: RELOGIO_REAL,
    atualizarFrota,
  };
}

/**
 * O comando. `fabricarDeps` só é chamado DEPOIS dos argumentos válidos
 * (argumento errado nunca monta dependência nem toca a rede).
 * Em execução da frota (`!a.resolver`), instala `SIGINT` e `SIGTERM` limpos
 * que sinalizam parada graciosa (`devePararExterno`) e são removidos no
 * `finally` sem deixar listener pendurado.
 */
export async function main(
  argv = process.argv.slice(2),
  {
    fabricarDeps = dependenciasDaFrota,
    raizDoRepo = RAIZ,
    log = (l) => console.log(l),
    erro = (l) => console.error(l),
    processo = process,
  } = {},
) {
  let a;
  try {
    a = lerArgumentos(argv, { raizDoRepo });
  } catch (e) {
    erro(`${e.message}\n${USO}`);
    return CODIGO.USO;
  }
  if (a.resolver) {
    const deps = { ...fabricarDeps(a), log };
    const r = await resolverDisparo(a, deps);
    return r.codigo;
  }
  let interrompido = false;
  const registrados = [];
  const removerSinais = () => {
    const remover = processo?.off ?? processo?.removeListener;
    if (typeof remover !== "function") {
      registrados.length = 0;
      return;
    }
    while (registrados.length) {
      const [sinal, ouvinte] = registrados.pop();
      try {
        remover.call(processo, sinal, ouvinte);
      } catch {
        /* ambiente sem suporte ao sinal */
      }
    }
  };
  if (typeof processo?.on === "function") {
    for (const sinal of ["SIGINT", "SIGTERM"]) {
      const ouvinte = () => {
        if (interrompido) return;
        interrompido = true;
        removerSinais();
        log(
          `Sinal ${sinal} recebido: parando com segurança (nenhuma loja nova abre; as em voo terminam o passo atual e o resumo será gravado).`,
        );
      };
      try {
        processo.on(sinal, ouvinte);
        registrados.push([sinal, ouvinte]);
      } catch {
        /* ambiente sem suporte ao sinal */
      }
    }
  }
  try {
    const depsBase = fabricarDeps(a);
    const externoDaDep = depsBase.devePararExterno;
    const devePararExterno = () =>
      interrompido ||
      (typeof externoDaDep === "function" && externoDaDep() === true);
    const deps = { ...depsBase, log, devePararExterno };
    const r = await orquestrarRelease(a, deps);
    return r.codigo;
  } finally {
    removerSinais();
  }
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
