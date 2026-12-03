#!/usr/bin/env node
/**
 * A TRAVA MÚTUA ENTRE O `frota.yml` E OS WORKFLOWS QUE TAMBÉM GRAVAM NAS LOJAS
 * (T8 do plano E2, 01/12/2026, PLANO-E2-UM-DISPARO-POR-VERSAO).
 *
 * POR QUE EXISTE: o `frota.yml` percorre TODAS as lojas da org central num job só,
 * com o diário e o livro dele. Um apply, um conferir ou um deploy de functions
 * disparado à mão (aplicar-migrations.yml, conferir-banco-da-loja.yml,
 * publicar-functions.yml) numa dessas lojas no meio do caminho mexeria no mesmo
 * banco POR FORA desse diário: a ficha "a" da frota ficaria velha sem ninguém
 * saber. Os três recusam começar enquanto houver um `frota.yml` em andamento ou na
 * fila e o alvo for loja da org. A outra metade (a frota recusar começar com apply
 * ou functions em andamento) NÃO existe em código: o que separa um apply à mão de um
 * apply da frota é a trava do próprio apply (advisory lock + cerca do ledger). O
 * `disparo-da-frota.mjs` e o `job/restauracao.mjs` importam `STATUS_QUE_TRAVAM` daqui
 * só para achar OUTRO `frota.yml` ativo.
 *
 * QUEM É "LOJA DA ORG": a que usa o segredo da org no cadastro
 * (`segredoDoToken === org-central.segredoDoGitHub`), exatamente o que dá ao job da
 * frota o token do banco dela. IKCOUS, Savy, `loja` e `sandbox` têm segredo próprio
 * ou legado: a frota nunca as toca, então ficam FORA da trava e este passo nem
 * consulta o GitHub nelas (nada muda hoje para quem aplica nelas).
 *
 * AS REGRAS (todas em falha FECHADA: o que não se afirma não vira "livre"):
 *  - o que conta como "em andamento": QUALQUER run que não terminou — `queued`,
 *    `in_progress`, `waiting`, `pending`, `requested` — e qualquer estado que esta
 *    lista não conheça. Run na FILA conta: o `frota.yml` espera na fila do grupo
 *    de concorrência dele, e quando a vez chega o job abre sem avisar ninguém;
 *  - a lista anda por TODAS as páginas (100 por página, no máximo 10: o GitHub não
 *    devolve mais de 1.000 por consulta com filtro de estado); total maior que o
 *    lido, página vazia no meio ou resposta torta = erro, nunca "livre";
 *  - `desde` (opcional, usado pela evidência/portão, não pelos três workflows): run
 *    TERMINADO a partir desse instante também conta, com QUALQUER conclusão —
 *    cancelado e skipped inclusive: um job cancelado no meio de um apply pode ter
 *    gravado, e o log dele não prova o contrário;
 *  - SEM CACHE: cada consulta lê o GitHub de novo, e o leitor de verdade nunca
 *    passa `gh api --cache`. É o que fecha o cache de 60 s da lista de runs da
 *    evidência combinada (T4): ali um run criado depois da leitura só aparece até
 *    60 s depois, e é esta trava que o impede de existir para loja da org;
 *  - a leitura falha, a lista do `frota.yml` não existe (404: ele só existe na
 *    branch padrão) ou a resposta é torta = TRAVA_INDETERMINADA. O preço, aceito:
 *    num soluço do GitHub, aplicar numa loja da org espera (repetir resolve);
 *  - além das leituras por estado há uma "FOTO": a lista sem filtro, só os 100
 *    runs mais novos, num pedido só. O GitHub não recusa um `status=` que não
 *    conhece (devolve lista vazia), então um estado novo escaparia sozinho; na foto
 *    todo run que não terminou aparece, com o nome de estado que tiver;
 *  - as leituras por estado vão em ORDEM de ciclo de vida (requested, pending, waiting,
 *    queued, in_progress): um run só anda para frente, então um run vivo durante
 *    a varredura inteira cai em pelo menos uma das leituras. Na ordem contrária
 *    um run que passa de `queued` para `in_progress` entre as duas leituras
 *    escaparia das duas.
 *
 * O QUE A MENSAGEM NUNCA FAZ: ecoar texto livre. O título do run (`run-name`) é
 * montado dos inputs de quem disparou, antes de qualquer validação; imprimi-lo numa
 * linha `::error::` deixaria esse alguém escrever comando do runner no log. Saem
 * só o nome do workflow (da nossa lista fixa), o id numérico e o estado.
 *
 * O QUE ESTA TRAVA NÃO É: exclusão mútua perfeita. Dois disparos no MESMO segundo
 * podem ambos recusar (nada roda, repete-se) ou, se o GitHub ainda não listou um
 * run recém-criado, ambos seguirem; o que garante a exclusão no banco é a trava do
 * próprio apply (advisory lock + cerca do ledger, a peça `claude/frota-trava-banco`
 * do mesmo lote E2). Aqui se fecha a porta de quem dispara à mão.
 *
 * USO NOS WORKFLOWS (passo depois do checkout e do cadastro, antes de qualquer
 * segredo; só precisa do `github.token` com `actions: read`):
 *   node scripts/frota/orquestrador/trava-mutua.mjs recusar-se-frota "$PROJETO"
 * Saída 0 = pode seguir; 1 = recusado (mensagem `::error::` de uma linha).
 *
 * Só módulos `node:`, o `esperar.mjs` e os dois cadastros CommonJS irmãos: nenhum
 * pacote npm, nenhum segredo lido.
 */

import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_DA_FROTA } from "./esperar.mjs";

export { REPO_DA_FROTA };

/** O workflow da frota (T7). */
export const WORKFLOW_DA_FROTA = "frota.yml";
/**
 * Os workflows que gravam na loja por fora da frota. Lista de referência: hoje
 * nenhum módulo de `scripts/` a importa (só o teste confere que ela bate com os
 * workflows). O `conferir-banco-da-loja.yml` não entra aqui porque esta lista é
 * só dos workflows de escrita (e o job `ledger` dele hoje só libera faixas para
 * lojas que a frota nunca toca) — mas a trava mútua (`recusar-se-frota`) também
 * bloqueia o job `conferir` (somente leitura) em lojas da org enquanto `frota.yml`
 * está em andamento ou na fila (`.github/workflows/conferir-banco-da-loja.yml:609-620`,
 * além do job `ledger` em `:725-732`).
 */
export const WORKFLOWS_QUE_GRAVAM_NA_LOJA = Object.freeze([
  "aplicar-migrations.yml",
  "publicar-functions.yml",
]);
/** Estados de "não terminou", em ORDEM de ciclo de vida (ver o cabeçalho). */
export const STATUS_QUE_TRAVAM = Object.freeze([
  "requested",
  "pending",
  "waiting",
  "queued",
  "in_progress",
]);
export const POR_PAGINA = 100;
export const PAGINAS_NO_MAXIMO = 10;
/*
 * SEM JANELA DE DATA (T12-6): a lista do `frota.yml` NÃO leva `created=>=`. Run que
 * espera na fila (`concurrency: frota-das-lojas`, `cancel-in-progress: false`) ou num
 * environment com aprovação tem `created_at` antigo e roda DEPOIS (o job tem
 * `timeout-minutes: 330`, e o da vez começa quando o anterior acaba): um corte por
 * data o esconderia em pleno `in_progress`. As leituras por estado só devolvem run que
 * não terminou, lista que não cresce com o histórico; não há o que cortar.
 */
const COMANDO = "recusar-se-frota";
const MOSTRAR_NA_MENSAGEM = 5;
const RE_WORKFLOW = /^[a-z0-9][a-z0-9._-]*\.ya?ml$/;
const RE_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const RE_ESTADO = /^[a-z_]{1,32}$/;
const RE_HORARIO = /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/;

/** Erro com `code` (TRAVA_INDETERMINADA, LOJA_DESCONHECIDA). */
function recusa(code, mensagem) {
  return Object.assign(new Error(`trava mútua: ${mensagem}`), { code });
}

/** O código HTTP de um erro do gh, ou null. Nunca devolve o texto do erro. */
function statusHttp(e) {
  if (Number.isInteger(e?.status)) return e.status;
  const m = /HTTP (\d{3})/.exec(String(e?.message ?? ""));
  return m ? Number(m[1]) : null;
}
const SEM_NOVA_TENTATIVA = (s) =>
  s !== null && s >= 400 && s < 500 && s !== 408 && s !== 429;
const detalheDoErro = (e) => {
  const s = statusHttp(e);
  return s === null ? "sem resposta" : `HTTP ${s}`;
};

// ---------------------------------------------------------------- o leitor

function executarGh(args) {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      { maxBuffer: 8 * 1024 * 1024, timeout: 60_000, windowsHide: true },
      (erro, stdout, stderr) => {
        if (erro)
          reject(
            new Error(
              String(stderr || erro.message)
                .trim()
                .slice(0, 300),
            ),
          );
        else resolve(stdout);
      },
    );
  });
}

/**
 * O leitor de verdade: `gh api <caminho>` (GET puro, sem corpo, SEM `--cache`),
 * em até `tentativas` vezes. Devolve o JSON; esgotadas as tentativas LANÇA
 * TRAVA_INDETERMINADA sem repetir o texto do erro do gh (pode trazer qualquer
 * coisa). `executar` e `dormir` são injetáveis.
 */
export function criarLeitorGh({
  executar = executarGh,
  tentativas = 3,
  esperaMs = 2000,
  dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)),
} = {}) {
  return async (caminho) => {
    let ultimo = null;
    for (let i = 1; i <= tentativas; i++) {
      try {
        const saida = await executar(["api", caminho]);
        try {
          return JSON.parse(saida);
        } catch {
          throw new Error("resposta que não é JSON");
        }
      } catch (e) {
        ultimo = e;
        // 404, 401, 403...: repetir não muda a resposta (só 408 e 429 voltam)
        if (SEM_NOVA_TENTATIVA(statusHttp(e))) break;
        if (i < tentativas) await dormir(esperaMs * i);
      }
    }
    throw recusa(
      "TRAVA_INDETERMINADA",
      `o gh não conseguiu ler a lista de runs do GitHub (${detalheDoErro(ultimo)})`,
    );
  };
}

// ----------------------------------------------------------------- a consulta

function instanteDeDesde(desde) {
  if (desde === undefined) return null;
  const ms =
    typeof desde === "number"
      ? desde
      : typeof desde === "string"
        ? Date.parse(desde)
        : Number.NaN;
  if (!Number.isFinite(ms))
    throw recusa(
      "TRAVA_INDETERMINADA",
      "`desde` precisa ser um instante legível (data ISO ou milissegundos)",
    );
  return ms;
}

/** Valida a resposta de uma página e devolve `{ total, runs }`. */
function lerPagina(resposta, workflow) {
  const ruim = () =>
    recusa(
      "TRAVA_INDETERMINADA",
      `a lista de runs de ${workflow} veio num formato que não se entende`,
    );
  if (resposta === null || typeof resposta !== "object") throw ruim();
  const { total_count: total, workflow_runs: runs } = resposta;
  if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(runs))
    throw ruim();
  for (const r of runs) {
    if (r === null || typeof r !== "object" || Array.isArray(r)) throw ruim();
  }
  return { total, runs };
}

/**
 * A "foto": a leitura SEM filtro de estado, só a primeira página (os 100 runs mais
 * novos num pedido só). É a segunda via das leituras por estado: o GitHub não
 * recusa um valor de `status` que não conhece (devolve lista vazia), então um
 * estado novo ou um filtro que mudou de sentido escaparia em silêncio; na foto
 * todo run que não terminou aparece, qualquer que seja o nome do estado dele.
 */
const FOTO = null;

/**
 * As páginas de `workflow` no estado `status` (ou a foto): todas, ou exceção.
 * FALHA FECHADA (as mesmas guardas das listas de runs do antes-de-crescer: disparo-da-frota.mjs
 * e job/restauracao.mjs; este módulo só importa `node:`, então elas vivem aqui também): página
 * curta com `total_count` maior que o lido, total que ENCOLHE no meio da leitura (o corte de
 * 1.000 do GitHub devolve total 0 e nada) e itens a MAIS que o total lançam, nunca "lista completa".
 */
async function lerTodasAsPaginas({ ler, repo, workflow, status }) {
  const rotulo = status === FOTO ? "sem filtro" : status;
  const filtro = status === FOTO ? "" : `status=${status}&`;
  const lidos = [];
  let maiorTotal = null;
  for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
    let resposta;
    try {
      resposta = await ler(
        `repos/${repo}/actions/workflows/${workflow}/runs?${filtro}per_page=${POR_PAGINA}&page=${pagina}`,
      );
    } catch (e) {
      if (e?.code === "TRAVA_INDETERMINADA") throw e;
      throw recusa(
        "TRAVA_INDETERMINADA",
        `não deu para ler a lista de runs de ${workflow} (${rotulo}): ${detalheDoErro(e)}`,
      );
    }
    const { total, runs } = lerPagina(resposta, workflow);
    lidos.push(...runs);
    if (maiorTotal !== null && total < maiorTotal)
      throw recusa(
        "TRAVA_INDETERMINADA",
        `a lista de runs de ${workflow} (${rotulo}) diz ${maiorTotal} runs na página anterior e ${total} na página ${pagina}: lista cortada`,
      );
    maiorTotal = total;
    if (lidos.length > total)
      throw recusa(
        "TRAVA_INDETERMINADA",
        `a lista de runs de ${workflow} (${rotulo}) trouxe ${lidos.length} runs para um total de ${total}`,
      );
    if (runs.length === 0 && lidos.length < total)
      throw recusa(
        "TRAVA_INDETERMINADA",
        `a lista de runs de ${workflow} (${rotulo}) diz ${total} runs e a página ${pagina} veio vazia`,
      );
    if (lidos.length >= total || status === FOTO) return lidos;
  }
  throw recusa(
    "TRAVA_INDETERMINADA",
    `a lista de runs de ${workflow} (${rotulo}) passa de ${PAGINAS_NO_MAXIMO * POR_PAGINA} runs: não dá para ler inteira`,
  );
}

/** Este run, que veio de uma leitura, trava? (`desdeMs` = instante da prova ou null.) */
function travaPor(r, desdeMs) {
  // ainda não terminou, OU um estado que esta lista não conhece: trava
  if (r.status !== "completed") return true;
  if (desdeMs === null) return false;
  const fim = Date.parse(r.updated_at);
  return !Number.isFinite(fim) || fim >= desdeMs;
}

/** O que sai de um run: só campos de forma conhecida, NUNCA o título nem a URL. */
function resumoDoRun(r, workflow) {
  const estado = (v) => (typeof v === "string" && RE_ESTADO.test(v) ? v : null);
  const horario = (v) =>
    typeof v === "string" && RE_HORARIO.test(v) ? v : null;
  return {
    workflow,
    id: Number.isSafeInteger(r.id) && r.id > 0 ? r.id : null,
    status: estado(r.status) ?? "desconhecido",
    conclusion: estado(r.conclusion),
    criadoEm: horario(r.created_at),
    atualizadoEm: horario(r.updated_at),
  };
}

/**
 * A consulta. Para cada workflow de `workflows` lê, em ordem de ciclo de vida,
 * cada estado de `STATUS_QUE_TRAVAM` (e `completed` quando há `desde`) e junta o
 * que trava. Devolve `{ livre, runs }`; qualquer leitura que falha, resposta torta
 * ou argumento ilegível LANÇA `TRAVA_INDETERMINADA`.
 */
export async function consultarTrava({
  ler,
  repo = REPO_DA_FROTA,
  workflows,
  desde,
} = {}) {
  if (typeof ler !== "function")
    throw recusa("TRAVA_INDETERMINADA", "falta o leitor da lista de runs");
  if (typeof repo !== "string" || !RE_REPO.test(repo))
    throw recusa(
      "TRAVA_INDETERMINADA",
      "repositório fora do formato dono/nome",
    );
  if (
    !Array.isArray(workflows) ||
    workflows.length === 0 ||
    !workflows.every((w) => typeof w === "string" && RE_WORKFLOW.test(w))
  )
    throw recusa(
      "TRAVA_INDETERMINADA",
      "a lista de workflows a consultar está vazia ou fora do formato",
    );
  const desdeMs = instanteDeDesde(desde);
  const estados = [
    FOTO,
    ...STATUS_QUE_TRAVAM,
    ...(desdeMs === null ? [] : ["completed"]),
  ];
  const achados = new Map();
  for (const workflow of workflows) {
    for (const status of estados) {
      for (const r of await lerTodasAsPaginas({
        ler,
        repo,
        workflow,
        status,
      })) {
        if (!travaPor(r, desdeMs)) continue;
        const chave = Number.isSafeInteger(r.id)
          ? `${workflow}#${r.id}`
          : Symbol("run sem id");
        achados.set(chave, resumoDoRun(r, workflow));
      }
    }
  }
  const runs = [...achados.values()];
  return { livre: runs.length === 0, runs };
}

// ------------------------------------------------------------ loja da org

/**
 * A loja `projeto` é da org? Só se usa o segredo da org. Projeto fora do cadastro
 * LANÇA `LOJA_DESCONHECIDA` (nunca "não é da org": loja desconhecida não pode
 * escapar da trava por falta de cadastro).
 */
export function ehLojaDaOrg(projeto, { cadastro, org } = {}) {
  const lojas = cadastro?.lojas;
  // sem indexar por texto de fora: só se acha o que o cadastro tem de próprio
  const loja =
    lojas !== null && typeof lojas === "object"
      ? (Object.entries(lojas).find(([nome]) => nome === projeto)?.[1] ?? null)
      : null;
  if (!loja)
    throw recusa(
      "LOJA_DESCONHECIDA",
      "loja desconhecida (não está em scripts/frota/lojas.json)",
    );
  if (typeof org?.segredoDoGitHub !== "string" || org.segredoDoGitHub === "")
    throw recusa(
      "TRAVA_INDETERMINADA",
      "o cadastro da org central não traz o segredo da org",
    );
  return loja.segredoDoToken === org.segredoDoGitHub;
}

// ------------------------------------------------------------ mensagem e CLI

/** Estados em que o run da frota ainda NÃO começou a gravar: esperando vaga, aprovação ou início. */
const STATUS_DE_ESPERA = new Set(["requested", "pending", "waiting", "queued"]);

/**
 * A mensagem de recusa: ids e estados, nada de texto livre do GitHub. Só quando TODOS
 * os runs listados são do `frota.yml` e estão na espera ela diz que cancelar o run
 * preso na fila é seguro; com qualquer `in_progress`, estado desconhecido, outro
 * workflow ou lista vazia, continua "não cancele".
 */
export function mensagemDaTrava(runs, projeto) {
  const naFila =
    runs.length > 0 &&
    runs.every(
      (r) => r.workflow === WORKFLOW_DA_FROTA && STATUS_DE_ESPERA.has(r.status),
    );
  const conselho = naFila
    ? "Espere a frota terminar e dispare de novo; a frota está NA FILA e ainda não começou; se ficou presa, cancelar este run é seguro (nenhuma loja foi tocada)"
    : "Espere a frota terminar (não cancele) e dispare de novo";
  const nomes = [...new Set(runs.map((r) => r.workflow))].join(", ");
  const lista = runs
    .slice(0, MOSTRAR_NA_MENSAGEM)
    .map((r) => `run ${r.id ?? "sem id"}: ${r.status}`)
    .join("; ");
  const resto =
    runs.length > MOSTRAR_NA_MENSAGEM
      ? ` e mais ${runs.length - MOSTRAR_NA_MENSAGEM}`
      : "";
  return `a frota das lojas (${nomes}) está em andamento ou na fila (${runs.length} run${runs.length === 1 ? "" : "s"}: ${lista}${resto}); este workflow não começa na loja ${projeto}, que é da org. ${conselho}`;
}

const requireDoRepo = createRequire(import.meta.url);

/**
 * O CLI dos passos de workflow: `recusar-se-frota <projeto>`. Devolve o código de
 * saída. `ler`, `cadastro`, `org` e `saida` são injetáveis (os testes).
 */
export async function cli(
  argv,
  {
    saida = { out: console.log, err: console.log },
    ler,
    cadastro,
    org,
    carregarCadastro = () => requireDoRepo("../lojas.cjs").carregarLojas(),
    carregarOrg = () =>
      requireDoRepo("../org-central.cjs").carregarOrgCentral(),
  } = {},
) {
  const falhar = (mensagem) => {
    saida.err(`::error::${mensagem}`);
    return 1;
  };
  const [comando, projeto, ...resto] = argv;
  if (comando !== COMANDO || typeof projeto !== "string" || resto.length > 0)
    return falhar(`uso: trava-mutua.mjs ${COMANDO} <projeto>`);
  let daOrg;
  try {
    daOrg = ehLojaDaOrg(projeto, {
      cadastro: cadastro ?? carregarCadastro(),
      org: org ?? carregarOrg(),
    });
  } catch (e) {
    return falhar(
      e?.code
        ? e.message
        : `não deu para ler o cadastro das lojas: ${e?.message}`,
    );
  }
  if (!daOrg) {
    saida.out(
      `trava mútua com a frota: a loja ${projeto} não usa o segredo da org; nada a travar`,
    );
    return 0;
  }
  let consulta;
  try {
    consulta = await consultarTrava({
      ler: ler ?? criarLeitorGh(),
      workflows: [WORKFLOW_DA_FROTA],
    });
  } catch (e) {
    return falhar(
      e?.code === "TRAVA_INDETERMINADA"
        ? `${e.message}; sem saber se a frota está rodando, este workflow não começa (repita em instantes)`
        : "a consulta à frota falhou por um erro inesperado; este workflow não começa",
    );
  }
  if (!consulta.livre) return falhar(mensagemDaTrava(consulta.runs, projeto));
  saida.out(
    `trava mútua com a frota: nenhum ${WORKFLOW_DA_FROTA} em andamento nem na fila; segue`,
  );
  return 0;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  process.exitCode = await cli(process.argv.slice(2));
}
