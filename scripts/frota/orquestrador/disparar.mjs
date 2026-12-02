/**
 * disparar.mjs — dispara UM run do GitHub Actions e devolve o id dele, sem
 * nunca disparar duas vezes por engano (29/11/2026, tarefa 6 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * Recebe um disparo { workflow, ref, inputs } — o formato de cada item de
 * `disparos` em `passosDeConserto` (scripts/frota/publicar-release.mjs) — e
 * chama a API de dispatch com `return_run_details: true`: a resposta 200 traz
 * `workflow_run_id`, `run_url` e `html_url` (changelog do GitHub de
 * 19/02/2026, "Workflow dispatch API now returns run IDs"; doc "Create a
 * workflow dispatch event", apiVersion 2022-11-28; sem o parâmetro a API
 * segue devolvendo 204 sem corpo). Depois LÊ o run pelo id e confere que ele
 * é o pedido: workflow, ramo, evento workflow_dispatch e, quando o disparo
 * leva `expected_sha`, o commit.
 *
 * O QUE ELE DEVOLVE ({ estado, motivo?, runId, runUrl, htmlUrl, http?,
 * detalhe?, esperarMs?, tentativas }):
 *   DISPARADO  o run existe e é o pedido (runId conferido);
 *   INCERTO    um run PODE existir, e o orquestrador PARA sem repetir:
 *              RESPOSTA_PERDIDA  rede, timeout, gh caiu no meio;
 *              ERRO_DO_SERVIDOR  5xx no dispatch;
 *              SEM_ID            2xx sem `workflow_run_id` válido;
 *              RUN_ALHEIO        o run lido é de outro workflow, ramo,
 *                                evento ou id;
 *              RAMO_ANDOU        o run nasceu noutro commit que o expected_sha;
 *              RUN_NAO_CONFERIDO o id veio, mas a leitura do run falhou;
 *   RECUSADO   a API recusou (4xx que não é limite): nada foi criado, e
 *              repetir não muda a resposta;
 *   LIMITE     o limite do GitHub recusou (nada foi criado) e não houve
 *              repetição (`esperarMs` diz quando dá para tentar);
 *   NAO_SAIU   `antesDoPost()` disse que a frota parou: nada foi chamado.
 *
 * QUEM REPETE: o apply (aplicar-migrations.yml) e o backfill do ledger
 * (conferir-banco-da-loja.yml com `gravar_ledger`) gravam no banco e NUNCA
 * repetem — nem no limite. Os outros repetem UMA vez, e só no limite PRIMÁRIO
 * (`x-ratelimit-remaining: 0`: a cota acabou e a API recusou antes de
 * processar), depois de esperar o que ela pediu (até
 * ESPERA_MAXIMA_DO_LIMITE_MS). O secundário (retry-after, só a mensagem, 429
 * sem cabeçalho), 5xx e resposta perdida não repetem.
 *
 * O REPOSITÓRIO é fixo (REPO_DA_FROTA, ou o `repo` explícito do chamador):
 * nunca o `{owner}/{repo}` que o gh preencheria pelo diretório. E cada
 * workflow só recebe os inputs de INPUTS_POR_WORKFLOW — `permitir_reaplicar`
 * nunca sai daqui.
 *
 * A FROTA PAROU NA FILA: `antesDoPost()` (opcional) é perguntado DEPOIS da
 * vez no ritmo e antes de cada POST — com a cota da hora esgotada a espera
 * dura até uma hora, e a frota pode ter parado nesse meio-tempo. Verdadeiro
 * = NAO_SAIU (motivo FROTA_PAROU): nenhuma chamada foi feita.
 *
 * RITMO: cada tentativa de POST pede vez a `ritmo.vez()` — no máximo 30
 * disparos por minuto e 400 por hora (o GitHub aceita 80/min e 500/h de
 * requisições que criam conteúdo, contando as do site), mesmo com várias
 * lojas disparando ao mesmo tempo. A leitura do run não gasta vez.
 *
 * Nada aqui cancela, repete run, promove ou publica: o transporte real só
 * roda `gh api -i --method POST …/dispatches` e `gh api -i …/runs/<id>`.
 */

import { spawn } from "node:child_process";
import {
  RELOGIO_REAL,
  REPO_DA_FROTA,
  codigoHttpDoErro,
  limiteDoGitHub,
} from "./esperar.mjs";

export const DISPAROS_POR_MINUTO = 30;
export const DISPAROS_POR_HORA = 400;
/** O limite que pede mais espera que isto não ganha repetição: vira LIMITE. */
export const ESPERA_MAXIMA_DO_LIMITE_MS = 5 * 60_000;
/** Leituras do run depois do dispatch (só leitura: repetir não cria nada). */
export const LEITURAS_DO_RUN = 3;
const ESPERA_ENTRE_LEITURAS_MS = 5_000;
const MINUTO_MS = 60_000;
const HORA_MS = 3_600_000;
/** A doc: "The maximum number of properties is 25". */
const MAXIMO_DE_INPUTS = 25;

/** O workflow que publica UMA versão em todas as lojas da org (T7/T10 do E2). */
export const WORKFLOW_DA_FROTA = "frota.yml";

/**
 * Os únicos workflows que o orquestrador dispara (os três dos passos de
 * conserto, a suíte na nuvem da medição da tarefa 7 e o `frota.yml`, o job
 * que leva a versão às lojas da org num disparo só: E2, T10). Nenhum promove
 * nem publica o front. O transporte local do job NÃO herda esta lista: ele
 * tem a dele (WORKFLOWS_DO_TRANSPORTE) e o `frota.yml` não está nela, para o
 * job nunca disparar a si mesmo.
 */
export const WORKFLOWS_DISPARAVEIS = Object.freeze([
  "conferir-banco-da-loja.yml",
  "aplicar-migrations.yml",
  "publicar-functions.yml",
  "rodar-na-nuvem.yml",
  WORKFLOW_DA_FROTA,
]);

/**
 * Os inputs que o orquestrador pode mandar a cada workflow — os que os passos
 * de conserto e a medição usam, e nenhum outro. Fica de fora, de propósito, o
 * `permitir_reaplicar` do apply (a única chave que solta a guarda do ledger) e
 * os `ikcous_publicado`/`ikcous_original` do conferir (outro alvo).
 */
export const INPUTS_POR_WORKFLOW = Object.freeze({
  "conferir-banco-da-loja.yml": Object.freeze([
    "consulta",
    "projeto",
    "expected_sha",
    "gravar_ledger",
    "confirmar",
  ]),
  "aplicar-migrations.yml": Object.freeze([
    "projeto",
    "expected_sha",
    "migracoes",
  ]),
  "publicar-functions.yml": Object.freeze([
    "projeto",
    "functions",
    "expected_sha",
  ]),
  "rodar-na-nuvem.yml": Object.freeze(["ref", "suite", "arquivo", "marca"]),
  // os de .github/workflows/frota.yml (T7); `resolucoes` só vem de flag do dono
  [WORKFLOW_DA_FROTA]: Object.freeze([
    "sha",
    "sha_anterior",
    "canario_prova",
    "login_conferido",
    "resolucoes",
    "em_voo",
  ]),
});

/**
 * O repositório dos workflows, fixo: o `{owner}/{repo}` do `gh api` seria o
 * repositório padrão do diretório onde o comando roda (um fork, outro clone).
 * Definido em esperar.mjs (a leitura do run usa o mesmo).
 */
export { REPO_DA_FROTA };

// ramo/tag: sem espaço, sem "..", sem começar com "-" (não vira opção) nem "/"
const RE_REF = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;
const RE_CHAVE_DE_INPUT = /^[A-Za-z_][A-Za-z0-9_-]{0,99}$/;
const RE_SHA_COMPLETO = /^[0-9a-f]{40}$/;

/** O disparo grava no banco? Então NUNCA repete sozinho. */
export function disparoGrava(disparo) {
  if (disparo.workflow === "aplicar-migrations.yml") return true;
  // o frota.yml aplica e publica em todas as lojas da org por dentro
  if (disparo.workflow === WORKFLOW_DA_FROTA) return true;
  return (
    disparo.workflow === "conferir-banco-da-loja.yml" &&
    Object.hasOwn(disparo.inputs, "gravar_ledger")
  );
}

function validarDisparo(disparo) {
  if (disparo === null || typeof disparo !== "object")
    throw new Error("disparo inválido: precisa ser { workflow, ref, inputs }");
  const { workflow, ref, inputs } = disparo;
  if (!WORKFLOWS_DISPARAVEIS.includes(workflow))
    throw new Error(
      `workflow fora da lista do orquestrador: ${String(workflow)} (${WORKFLOWS_DISPARAVEIS.join(", ")})`,
    );
  if (typeof ref !== "string" || !RE_REF.test(ref) || ref.includes(".."))
    throw new Error(`ref inválido: ${JSON.stringify(ref)}`);
  if (inputs === null || typeof inputs !== "object" || Array.isArray(inputs))
    throw new Error("inputs inválidos: precisa ser um objeto");
  const chaves = Object.keys(inputs);
  if (chaves.length > MAXIMO_DE_INPUTS)
    throw new Error(
      `inputs demais: ${chaves.length} (a API aceita ${MAXIMO_DE_INPUTS})`,
    );
  // eslint-disable-next-line security/detect-object-injection -- `workflow` já foi conferido contra WORKFLOWS_DISPARAVEIS (as chaves deste objeto congelado).
  const aceitos = INPUTS_POR_WORKFLOW[workflow];
  for (const [k, v] of Object.entries(inputs)) {
    if (!RE_CHAVE_DE_INPUT.test(k))
      throw new Error(`nome de input inválido: ${JSON.stringify(k)}`);
    if (!aceitos.includes(k))
      throw new Error(
        `o input ${k} não é dos que o orquestrador manda ao ${workflow} (${aceitos.join(", ")})`,
      );
    if (typeof v !== "string")
      throw new Error(`o input ${k} precisa ser texto`);
  }
  // o commit do run do frota.yml se confere pelo `sha` (o expected_sha dos
  // outros): sem ele a conferência de commit sumiria em silêncio
  if (workflow === WORKFLOW_DA_FROTA && !RE_SHA_COMPLETO.test(inputs.sha ?? ""))
    throw new Error(
      `${WORKFLOW_DA_FROTA} exige o input sha com 40 hex minúsculos (o commit do run se confere por ele)`,
    );
}

// dono/nome do GitHub: letras, números, ponto, hífen e sublinhado; nunca "." ou ".."
const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
function validarRepo(repo) {
  if (
    typeof repo !== "string" ||
    !RE_REPO.test(repo) ||
    repo.split("/").some((p) => p === "." || p === "..")
  )
    throw new Error(
      `repo inválido: ${JSON.stringify(repo)} (dono/nome, como ${REPO_DA_FROTA})`,
    );
}

/**
 * O limite que recusou é o PRIMÁRIO (a cota da hora acabou:
 * `x-ratelimit-remaining: 0`, sem a mensagem de secundário)? Só ele prova que
 * a requisição nem foi processada; o secundário (retry-after, só a mensagem,
 * 429 sem cabeçalho) não ganha repetição.
 */
function limitePrimario(r) {
  const restante = r?.headers?.get?.("x-ratelimit-remaining");
  return (
    typeof restante === "string" &&
    restante.trim() === "0" &&
    !/secondary/i.test(mensagemDo(r))
  );
}

/**
 * O ritmo dos disparos, compartilhado por todas as lojas: `await vez()` volta
 * quando cabe mais um disparo nas duas janelas (minuto e hora) e já o conta.
 * Conferir e contar acontecem no mesmo trecho síncrono, então várias esperas
 * ao mesmo tempo não furam o teto: quem acorda e não cabe, dorme de novo.
 */
export function criarRitmo({
  relogio = RELOGIO_REAL,
  porMinuto = DISPAROS_POR_MINUTO,
  porHora = DISPAROS_POR_HORA,
  jaDisparados = [],
} = {}) {
  // os disparos de uma execução anterior (o diário) ainda contam na janela:
  // rodar de novo logo depois de gastar a cota não começa do zero
  if (
    !Array.isArray(jaDisparados) ||
    jaDisparados.some((t) => !Number.isFinite(t))
  )
    throw new Error(
      "criarRitmo: jaDisparados precisa ser uma lista de instantes (ms)",
    );
  const instantes = [...jaDisparados].sort((a, b) => a - b);
  const espera = (agora) => {
    while (instantes.length && instantes[0] <= agora - HORA_MS)
      instantes.shift();
    let ms = 0;
    if (instantes.length >= porHora)
      ms = Math.max(
        ms,
        instantes[instantes.length - porHora] + HORA_MS - agora,
      );
    if (instantes.length >= porMinuto)
      ms = Math.max(
        ms,
        instantes[instantes.length - porMinuto] + MINUTO_MS - agora,
      );
    return ms;
  };
  return {
    async vez() {
      for (;;) {
        const agora = relogio.agora();
        const ms = espera(agora);
        if (ms <= 0) {
          instantes.push(agora);
          return;
        }
        await relogio.dormir(ms);
      }
    },
  };
}

const mensagemDo = (r) =>
  String(r?.corpo?.message ?? "")
    .replace(/\s+/g, " ")
    .slice(0, 300);

/** Lê o run `id` e confere que ele é o disparo pedido. */
async function conferirRun({ id, disparo, api, relogio, repo }) {
  let ultimoErro = "";
  for (let i = 1; i <= LEITURAS_DO_RUN; i++) {
    let r;
    let espera = ESPERA_ENTRE_LEITURAS_MS;
    try {
      r = await api({
        metodo: "GET",
        caminho: `repos/${repo}/actions/runs/${id}`,
      });
    } catch (e) {
      r = null;
      ultimoErro = String(e?.message ?? e).slice(0, 300);
    }
    if (r && r.status >= 200 && r.status < 300) {
      const run = r.corpo ?? {};
      const caminho = String(run.path ?? "").replace(/@.*$/, "");
      if (
        run.id !== id ||
        caminho !== `.github/workflows/${disparo.workflow}` ||
        run.head_branch !== disparo.ref ||
        run.event !== "workflow_dispatch"
      )
        return {
          motivo: "RUN_ALHEIO",
          detalhe: `pedido ${disparo.workflow} em ${disparo.ref}; o run ${id} é ${caminho || "?"} em ${run.head_branch ?? "?"} (${run.event ?? "?"}, id ${run.id ?? "?"})`,
        };
      // o frota.yml não tem expected_sha: o commit que ele roda é o `sha`
      const esperado =
        disparo.inputs.expected_sha ??
        (disparo.workflow === WORKFLOW_DA_FROTA
          ? disparo.inputs.sha
          : undefined);
      if (esperado !== undefined && run.head_sha !== esperado)
        return {
          motivo: "RAMO_ANDOU",
          detalhe: `o run ${id} nasceu em ${run.head_sha ?? "?"}, e o disparo pedia ${esperado}`,
        };
      return null;
    }
    if (r) {
      ultimoErro = `HTTP ${r.status}: ${mensagemDo(r)}`;
      const lim = limiteDoGitHub(
        { status: r.status, headers: r.headers, mensagem: mensagemDo(r) },
        relogio.agora(),
      );
      // 4xx que não é limite: insistir não muda a resposta
      if (r.status < 500 && !lim) break;
      if (lim) {
        // ler antes do que o limite pede pode banir o token (doc do GitHub):
        // espera o pedido; acima do teto, nem tenta — o run fica sem conferir
        if (lim.esperarMs > ESPERA_MAXIMA_DO_LIMITE_MS) {
          ultimoErro += ` (o limite pede ${Math.ceil(lim.esperarMs / 1000)} s, acima do teto de ${ESPERA_MAXIMA_DO_LIMITE_MS / 1000} s)`;
          break;
        }
        espera = lim.esperarMs;
      }
    }
    if (i < LEITURAS_DO_RUN) await relogio.dormir(espera);
  }
  return {
    motivo: "RUN_NAO_CONFERIDO",
    detalhe: `o dispatch devolveu o run ${id}, mas ele não foi lido: ${ultimoErro}`,
  };
}

/**
 * Dispara `disparo` ({ workflow, ref, inputs }). `api({ metodo, caminho,
 * corpo })` → { status, headers (Map, nomes em minúsculas), corpo } ou LANÇA
 * quando não houve resposta (rede, timeout); `relogio` = { agora(), dormir(ms)
 * }; `ritmo` = criarRitmo(), compartilhado por todos os disparos da execução.
 * Uso errado lança ANTES de qualquer chamada.
 */
export async function dispararRun({
  disparo,
  api,
  relogio = RELOGIO_REAL,
  ritmo,
  repo = REPO_DA_FROTA,
  antesDoPost = () => false,
}) {
  validarDisparo(disparo);
  validarRepo(repo);
  if (typeof api !== "function") throw new Error("sem api");
  if (typeof ritmo?.vez !== "function") throw new Error("sem ritmo");
  if (typeof antesDoPost !== "function")
    throw new Error("antesDoPost precisa ser uma função");
  const podeRepetir = !disparoGrava(disparo);
  const sair = (estado, tentativas, resto = {}) => ({
    estado,
    runId: null,
    runUrl: null,
    htmlUrl: null,
    tentativas,
    ...resto,
  });

  for (let tentativa = 1; ; tentativa++) {
    await ritmo.vez();
    // a vez pode ter demorado (cota da hora): a frota pode ter parado na fila
    if (antesDoPost())
      return sair("NAO_SAIU", tentativa, {
        motivo: "FROTA_PAROU",
        detalhe:
          "a frota parou enquanto o disparo esperava a vez no ritmo: nada foi chamado",
      });
    let r;
    try {
      r = await api({
        metodo: "POST",
        caminho: `repos/${repo}/actions/workflows/${disparo.workflow}/dispatches`,
        corpo: {
          ref: disparo.ref,
          inputs: { ...disparo.inputs },
          return_run_details: true,
        },
      });
    } catch (e) {
      return sair("INCERTO", tentativa, {
        motivo: "RESPOSTA_PERDIDA",
        http: codigoHttpDoErro(e),
        detalhe: String(e?.message ?? e).slice(0, 300),
      });
    }
    const status = r?.status;
    if (Number.isInteger(status) && status >= 200 && status < 300) {
      const id = r.corpo?.workflow_run_id;
      if (!Number.isSafeInteger(id) || id <= 0)
        return sair("INCERTO", tentativa, {
          motivo: "SEM_ID",
          http: status,
          detalhe: `o dispatch respondeu ${status} sem workflow_run_id: um run pode ter nascido`,
        });
      const achados = {
        runId: id,
        runUrl: r.corpo.run_url ?? null,
        htmlUrl: r.corpo.html_url ?? null,
      };
      const problema = await conferirRun({ id, disparo, api, relogio, repo });
      if (problema)
        return sair("INCERTO", tentativa, { ...achados, ...problema });
      return sair("DISPARADO", tentativa, achados);
    }
    if (!Number.isInteger(status) || status >= 500)
      return sair("INCERTO", tentativa, {
        motivo: "ERRO_DO_SERVIDOR",
        http: Number.isInteger(status) ? status : null,
        detalhe: mensagemDo(r),
      });
    const lim = limiteDoGitHub(
      { status, headers: r.headers, mensagem: mensagemDo(r) },
      relogio.agora(),
    );
    if (!lim)
      return sair("RECUSADO", tentativa, {
        http: status,
        detalhe: mensagemDo(r),
      });
    if (
      !podeRepetir ||
      !limitePrimario(r) ||
      tentativa >= 2 ||
      lim.esperarMs > ESPERA_MAXIMA_DO_LIMITE_MS
    )
      return sair("LIMITE", tentativa, {
        http: status,
        esperarMs: lim.esperarMs,
        detalhe: mensagemDo(r),
      });
    await relogio.dormir(lim.esperarMs);
  }
}

// ------------------------------------------------------------- o gh real

/**
 * Lê a saída do `gh api -i`: "HTTP/2.0 200 OK", os cabeçalhos, uma linha em
 * branco e o corpo. O gh escreve isso no stdout também quando a resposta é
 * erro (medido com gh 2.89.0 num 404). Sem a linha de status, null.
 */
export function respostaDoGhIncluida(stdout) {
  const texto = String(stdout ?? "");
  const m = /^HTTP\/[\d.]+ (\d{3})[^\n]*\n/.exec(texto);
  if (!m) return null;
  const fim = /\r?\n\r?\n/.exec(texto);
  const cabecalho = fim ? texto.slice(0, fim.index) : texto;
  const resto = fim ? texto.slice(fim.index + fim[0].length) : "";
  const headers = new Map();
  for (const linha of cabecalho.split(/\r?\n/).slice(1)) {
    const i = linha.indexOf(":");
    if (i > 0)
      headers.set(
        linha.slice(0, i).trim().toLowerCase(),
        linha.slice(i + 1).trim(),
      );
  }
  let corpo = null;
  if (resto.trim() !== "") {
    try {
      corpo = JSON.parse(resto);
    } catch {
      corpo = { message: resto.slice(0, 300) };
    }
  }
  return { status: Number(m[1]), headers, corpo };
}

function ghComEntrada(args, entrada) {
  return new Promise((resolve, reject) => {
    const filho = spawn("gh", args, {
      windowsHide: true,
      timeout: 60_000,
    });
    let stdout = "";
    let stderr = "";
    filho.stdout.on("data", (b) => {
      stdout += b;
    });
    filho.stderr.on("data", (b) => {
      stderr += b;
    });
    filho.on("error", reject);
    filho.on("close", (codigo, sinal) => {
      // morto pelo timeout: a resposta se perdeu (o POST pode ter chegado)
      if (sinal) reject(new Error(`gh interrompido (${sinal})`));
      else resolve({ stdout, stderr, codigo });
    });
    filho.stdin.end(entrada ?? "");
  });
}

/**
 * A `api` pelo gh: `gh api -i --method <M> <caminho>` (o corpo JSON vai pelo
 * stdin com `--input -`). Resposta com linha de status — inclusive 4xx/5xx —
 * vira { status, headers, corpo }; sem ela (gh sem login, rede, timeout),
 * LANÇA: quem dispara trata como resposta perdida.
 */
export function apiPeloGh(executarGh = ghComEntrada) {
  return async ({ metodo, caminho, corpo }) => {
    // {owner}/{repo} o gh preenche com o repositório padrão do diretório
    if (/[{}]/.test(String(caminho)))
      throw new Error(
        `caminho com marcador ({owner}/{repo}): o repositório vai explícito — ${caminho}`,
      );
    const args = ["api", "-i", "--method", metodo, caminho];
    const entrada = corpo === undefined ? null : JSON.stringify(corpo);
    if (entrada !== null) args.push("--input", "-");
    const { stdout, stderr } = await executarGh(args, entrada);
    const r = respostaDoGhIncluida(stdout);
    if (r) return r;
    const erro = new Error(
      `gh api ${metodo} ${caminho}: ${String(stderr || "sem resposta")
        .trim()
        .slice(0, 300)}`,
    );
    erro.status = codigoHttpDoErro({ message: stderr });
    throw erro;
  };
}
