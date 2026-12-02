// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-require -- teste: as chaves vêm de constantes e mapas fechados deste arquivo; o require é do arquivo fixo lojas.cjs/org-central.cjs; os caminhos são os do próprio repositório e de uma pasta temporária criada aqui. */
/**
 * A TRAVA MÚTUA ENTRE O `frota.yml` E OS WORKFLOWS QUE TAMBÉM APLICAM NAS LOJAS
 * (T8 do plano E2, 01/12/2026): `scripts/frota/orquestrador/trava-mutua.mjs`.
 *
 * O QUE PROTEGE: o `frota.yml` percorre TODAS as lojas da org num job só. Um
 * apply, um conferir ou um deploy de functions disparado à mão em UMA dessas lojas
 * no meio do caminho mexeria no mesmo banco por fora do diário e do livro da
 * frota. Por isso os três workflows (aplicar-migrations, conferir-banco-da-loja,
 * publicar-functions) RECUSAM começar se há um `frota.yml` em andamento ou na fila
 * e o alvo é loja da org. Este arquivo mede o MÓDULO que decide isso (a consulta
 * ao GitHub, a regra "loja da org", a mensagem e o CLI dos passos); o encaixe nos
 * três YAML é medido por tests/frota_trava_mutua_workflows_test.ts.
 *
 * O QUE ESTE TESTE AFIRMA (cada afirmação tem uma CHAVE entre colchetes; o mutante
 * diz qual chave espera):
 *  - [STATUS] os cinco estados "não terminou" (queued, in_progress, waiting,
 *    pending, requested) travam, cada um sozinho;
 *  - [PAGINA] a leitura anda por TODAS as páginas (e passar do teto de páginas é
 *    erro, nunca "livre"); resposta inconsistente também é erro;
 *  - [FECHADO] leitura que falha, resposta torta ou `desde` ilegível LANÇA
 *    TRAVA_INDETERMINADA — nunca vira "livre";
 *  - [DESDE] com `desde` (a prova), run TERMINADO depois dela (cancelado,
 *    skipped, falho, qualquer conclusão) também trava; antes dela, não;
 *  - [SEM_CACHE] cada consulta lê de novo (o leitor real nunca passa `--cache`);
 *  - [ORG] só loja que usa o segredo da org é "da org"; as outras nem consultam o
 *    GitHub; projeto fora do cadastro é recusado;
 *  - [MENSAGEM] a mensagem nunca ecoa texto livre do GitHub (título do run vem
 *    de quem disparou) nem do ambiente;
 *  - [MENSAGEM_FILA] a recusa diz "não cancele" quando há run `in_progress` (ou estado que
 *    não se conhece, ou de outro workflow, ou lista vazia) e, SÓ quando TODOS os runs
 *    listados são da frota e estão na espera (requested/pending/waiting/queued), diz que a
 *    frota está NA FILA e que cancelar o run preso é seguro (nenhuma loja foi tocada);
 *  - [CLI] códigos de saída e mensagens do passo de workflow;
 *  - [VARIOS_WORKFLOWS] com mais de um workflow na lista, o run vivo em QUALQUER um
 *    deles (1º ou 2º, nas duas ordens) trava; todos são lidos; um que não existe
 *    (404) é erro, nunca "livre";
 *  - [ORG_FECHADA] cadastro da org sem `segredoDoGitHub` (ausente, vazio, de outro
 *    tipo) RECUSA (TRAVA_INDETERMINADA), no módulo e no CLI: o módulo se defende
 *    sozinho, não conta com quem chamou ter validado antes;
 *  - [IDS] contrato com quem consome (T6v): `runs` traz o `id` numérico de cada run
 *    que trava, para o chamador excluir o PRÓPRIO run (id que vem do artefato
 *    restaurado, nunca de input); o resumo só tem campos de forma conhecida e a
 *    mensagem de recusa continua só com id e estado.
 *
 * MUTANTES: `verificarModulo` roda TODAS as afirmações sobre um módulo e devolve
 * as chaves que falharam. O módulo real tem de dar lista vazia; cada defeito
 * plantado de volta no TEXTO do módulo (copiado para uma pasta temporária) tem de
 * derrubar a chave certa.
 */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const CAMINHO_MODULO = join(RAIZ, "scripts/frota/orquestrador/trava-mutua.mjs");
const REPO = "BielWeed/ikcous-marketplace";
const SEGREDO_DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const AGORA = "2026-12-02T12:00:00Z";
const ANTES = "2026-12-02T10:00:00Z";
const DEPOIS = "2026-12-02T13:00:00Z";
/**
 * Texto hostil: comando do runner, quebra de linha e dois "tokens". Os tokens são
 * MONTADOS aqui (prefixo + sufixo), nunca escritos por extenso: o secretlint do
 * commit barra qualquer sequência que pareça um token de verdade.
 */
const VENENO = `::error::pwned ${["gh", "p_"].join("")}${"A".repeat(36)} ${["sb", "p_"].join("")}${"B".repeat(28)}\n::add-mask::x`;

// ------------------------------------------------------------------ dublês

/** Um run no formato da API REST do GitHub (só os campos que o módulo conhece + o que NÃO pode vazar). */
const run = (o = {}) => ({
  id: 1001,
  name: "Frota das lojas",
  display_title: `frota das lojas na versao ${VENENO}`,
  head_branch: VENENO,
  html_url: `https://github.com/${REPO}/actions/runs/${o.id ?? 1001}?${VENENO}`,
  status: "in_progress",
  conclusion: null,
  created_at: AGORA,
  updated_at: AGORA,
  ...o,
});

/**
 * Um "GitHub" de mentira: responde `repos/<repo>/actions/workflows/<arquivo>/runs?…`
 * como a API (filtra por `status`, fatia por `per_page`/`page`, devolve
 * `total_count`). `chamadas` guarda cada caminho pedido.
 */
function servidor(porWorkflow, { total } = {}) {
  const chamadas = [];
  const ler = async (caminho) => {
    chamadas.push(caminho);
    const m =
      /^repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/?]+)\/runs\?(.*)$/.exec(
        caminho,
      );
    if (!m) throw new Error(`caminho inesperado: ${caminho}`);
    assertEquals(m[1], REPO, "o repositório é sempre o da frota");
    const q = new URLSearchParams(m[3]);
    const status = q.get("status");
    const porPagina = Number(q.get("per_page"));
    const pagina = Number(q.get("page"));
    assert(
      porPagina > 0 && pagina > 0,
      `per_page/page ilegíveis em ${caminho}`,
    );
    const lista = porWorkflow[m[2]];
    if (lista === undefined) {
      const e = new Error("gh: Not Found (HTTP 404)");
      e.status = 404;
      throw e;
    }
    const todos = lista.filter((r) => !status || r.status === status);
    return {
      total_count: total?.(status, todos) ?? todos.length,
      workflow_runs: todos.slice((pagina - 1) * porPagina, pagina * porPagina),
    };
  };
  return { ler, chamadas };
}

/** Cadastro e org mínimos: uma loja da org entre as de sempre. */
const CADASTRO = {
  lojas: {
    loja: {
      projeto: "loja",
      classe: "legado",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN",
    },
    sandbox: {
      projeto: "sandbox",
      classe: "legado",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN",
    },
    "ikcous-publicada": {
      projeto: "ikcous-publicada",
      classe: "assinante",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_IKCOUS",
    },
    savy: {
      projeto: "savy",
      classe: "assinante",
      segredoDoToken: "SUPABASE_ACCESS_TOKEN_SAVY",
    },
    "loja-nova": {
      projeto: "loja-nova",
      classe: "assinante",
      segredoDoToken: SEGREDO_DA_ORG,
    },
  },
};
const ORG = { segredoDoGitHub: SEGREDO_DA_ORG };

function saidaFalsa() {
  const out = [];
  const err = [];
  return {
    out: (t) => out.push(String(t)),
    err: (t) => err.push(String(t)),
    outs: out,
    errs: err,
  };
}

const exigir = (condicao, mensagem) => {
  if (!condicao) throw new Error(mensagem);
};

// ------------------------------------------------------ as afirmações (chaves)

/** Cada afirmação roda isolada: devolve as CHAVES das que falharam (com a mensagem). */
async function verificarModulo(m) {
  const falhas = [];
  const afirmar = async (chave, corpo) => {
    try {
      await corpo();
    } catch (e) {
      falhas.push({ chave, mensagem: String(e?.message ?? e) });
    }
  };
  const lanca = async (code, corpo, quem) => {
    try {
      await corpo();
    } catch (e) {
      exigir(
        e?.code === code,
        `${quem}: lançou ${e?.code}/${e?.message}, esperava ${code}`,
      );
      return e;
    }
    throw new Error(`${quem}: deveria lançar ${code} e seguiu`);
  };
  const consultar = (srv, extra = {}) =>
    m.consultarTrava({ ler: srv.ler, workflows: ["frota.yml"], ...extra });

  await afirmar("STATUS", async () => {
    exigir(
      JSON.stringify([...m.STATUS_QUE_TRAVAM].sort()) ===
        JSON.stringify([
          "in_progress",
          "pending",
          "queued",
          "requested",
          "waiting",
        ]),
      `STATUS_QUE_TRAVAM = ${JSON.stringify(m.STATUS_QUE_TRAVAM)}`,
    );
    // nada ativo = livre, e a leitura pediu CADA estado
    const livre = servidor({
      "frota.yml": [run({ id: 1, status: "completed", conclusion: "success" })],
    });
    const r = await consultar(livre);
    exigir(
      r.livre === true && r.runs.length === 0,
      "frota só terminada deveria estar livre",
    );
    for (const s of [
      "queued",
      "in_progress",
      "waiting",
      "pending",
      "requested",
    ])
      exigir(
        livre.chamadas.some(
          (c) => c.includes(`status=${s}&`) || c.endsWith(`status=${s}`),
        ),
        `a leitura nunca pediu status=${s}`,
      );
    // cada estado sozinho trava
    for (const s of [
      "queued",
      "in_progress",
      "waiting",
      "pending",
      "requested",
    ]) {
      const srv = servidor({ "frota.yml": [run({ id: 7, status: s })] });
      const t = await consultar(srv);
      exigir(t.livre === false, `status ${s} deveria travar`);
      exigir(
        t.runs.length === 1 && t.runs[0].id === 7 && t.runs[0].status === s,
        `status ${s}: ${JSON.stringify(t.runs)}`,
      );
    }
    // estado que a lista não conhece trava (falha fechada)
    const estranho = servidor({
      "frota.yml": [run({ id: 9, status: "queued" })],
    });
    const viaStatusNovo = {
      ler: async (c) => {
        const r = await estranho.ler(c);
        return {
          ...r,
          workflow_runs: r.workflow_runs.map((x) => ({
            ...x,
            status: "estado_novo_do_github",
          })),
        };
      },
    };
    const t = await consultar(viaStatusNovo);
    exigir(
      t.livre === false,
      "status desconhecido deveria travar (falha fechada)",
    );
    // um run que AVANÇA entre duas leituras (queued -> in_progress, logo depois da leitura de
    // in_progress) não escapa das duas: as leituras vão em ordem de ciclo de vida
    let avancou = false;
    const andando = async (c) => {
      const status = new URLSearchParams(c.split("?")[1]).get("status");
      const estado = avancou ? "in_progress" : "queued";
      if (status === "in_progress") avancou = true;
      const lista = status === estado ? [run({ id: 11, status: estado })] : [];
      return { total_count: lista.length, workflow_runs: lista };
    };
    const t3 = await m.consultarTrava({
      ler: andando,
      workflows: ["frota.yml"],
    });
    exigir(
      t3.livre === false,
      "o run que avançou entre as leituras escapou das duas",
    );
    // a FOTO (lista sem filtro) pega o que as leituras por estado não pegam: um estado novo
    // do GitHub (o filtro dele devolve lista vazia, como o GitHub faz com `status` que não conhece)
    const soNaFoto = {
      ler: async (c) => {
        const lista = c.includes("status=")
          ? []
          : [run({ id: 12, status: "preparando" })];
        return { total_count: lista.length, workflow_runs: lista };
      },
    };
    const t4 = await consultar(soNaFoto);
    exigir(
      t4.livre === false && t4.runs[0].status === "preparando",
      "o estado novo, que só a foto vê, não travou",
    );
    exigir(
      livre.chamadas.some((c) => !c.includes("status=")),
      "a leitura sem filtro (a foto) nunca aconteceu",
    );
    // run terminado devolvido numa consulta de estado ativo não trava sem `desde`
    const terminadoNoMeio = {
      ler: async () => ({
        total_count: 1,
        workflow_runs: [
          run({ id: 3, status: "completed", conclusion: "cancelled" }),
        ],
      }),
    };
    exigir(
      (await consultar(terminadoNoMeio)).livre === true,
      "completed sem desde não trava",
    );
  });

  await afirmar("PAGINA", async () => {
    // 250 na fila: três páginas de 100/100/50 (e a leitura dos outros estados vazia)
    const muitos = Array.from({ length: 250 }, (_, i) =>
      run({ id: 5000 + i, status: "queued" }),
    );
    const srv = servidor({ "frota.yml": muitos });
    const t = await consultar(srv);
    exigir(
      t.runs.length === 250,
      `leu ${t.runs.length} de 250 (paginação cortada?)`,
    );
    exigir(
      srv.chamadas.some(
        (c) => /status=queued/.test(c) && /page=3(&|$)/.test(c),
      ),
      "nunca pediu a página 3",
    );
    exigir(
      new Set(t.runs.map((r) => r.id)).size === 250,
      "ids repetidos entre páginas",
    );
    // com `desde`: a página 1 só tem terminados ANTIGOS; o run que trava está na página 2
    const antigos = Array.from({ length: 100 }, (_, i) =>
      run({
        id: 100 + i,
        status: "completed",
        conclusion: "success",
        updated_at: ANTES,
      }),
    );
    const depois = run({
      id: 99,
      status: "completed",
      conclusion: "cancelled",
      updated_at: DEPOIS,
    });
    const s2 = servidor({ "frota.yml": [...antigos, depois] });
    const t2 = await consultar(s2, { desde: AGORA });
    exigir(
      t2.livre === false,
      "o run terminado depois da prova está na página 2 e não foi visto",
    );
    // passar do teto de páginas = erro, nunca livre (1.100 na fila; só cabem 1.000)
    const gigante = servidor({
      "frota.yml": Array.from({ length: 1100 }, (_, i) =>
        run({ id: 8000 + i, status: "queued" }),
      ),
    });
    await lanca(
      "TRAVA_INDETERMINADA",
      () => consultar(gigante),
      "além do teto de páginas",
    );
    // total maior que o lido e página vazia = inconsistente, erro
    const vazia = servidor({ "frota.yml": [] }, { total: () => 3 });
    await lanca(
      "TRAVA_INDETERMINADA",
      () => consultar(vazia),
      "total sem runs",
    );
    exigir(
      vazia.chamadas.length === 1,
      `página vazia com total 3: leu ${vazia.chamadas.length} vezes, devia parar na 1ª`,
    );
  });

  await afirmar("FECHADO", async () => {
    await lanca(
      "TRAVA_INDETERMINADA",
      () =>
        consultar({
          ler: async () => {
            throw new Error(`gh: ${VENENO} (HTTP 502)`);
          },
        }),
      "leitura que falha",
    );
    await lanca(
      "TRAVA_INDETERMINADA",
      () => consultar(servidor({})),
      "frota.yml inexistente (404)",
    );
    for (const torta of [
      null,
      "texto",
      {},
      { total_count: 1 },
      { total_count: 1, workflow_runs: "x" },
      { workflow_runs: [] },
      { total_count: -1, workflow_runs: [] },
      { total_count: "1", workflow_runs: [run()] },
      { total_count: 1, workflow_runs: [null] },
    ])
      await lanca(
        "TRAVA_INDETERMINADA",
        () => consultar({ ler: async () => torta }),
        `resposta torta ${JSON.stringify(torta)?.slice(0, 40)}`,
      );
    for (const ruim of [
      "não é data",
      "",
      {},
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ])
      await lanca(
        "TRAVA_INDETERMINADA",
        () => consultar(servidor({ "frota.yml": [] }), { desde: ruim }),
        `desde ${String(ruim)}`,
      );
    // sem lista de workflows, ou com nome torto, a consulta não adivinha
    for (const workflows of [[], undefined, ["../x.yml"], ["frota"], [""]])
      await lanca(
        "TRAVA_INDETERMINADA",
        () =>
          m.consultarTrava({
            ler: async () => ({ total_count: 0, workflow_runs: [] }),
            workflows,
          }),
        `workflows ${JSON.stringify(workflows)}`,
      );
    // run terminado com horário ilegível, com `desde`, trava (não some)
    const horarioTorto = servidor({
      "frota.yml": [
        run({
          id: 4,
          status: "completed",
          conclusion: "skipped",
          updated_at: "ontem",
        }),
      ],
    });
    exigir(
      (await consultar(horarioTorto, { desde: AGORA })).livre === false,
      "horário torto deveria travar",
    );
  });

  await afirmar("DESDE", async () => {
    const conclusoes = [
      "cancelled",
      "skipped",
      "failure",
      "success",
      "timed_out",
      "neutral",
      "stale",
      "action_required",
    ];
    for (const c of conclusoes) {
      const srv = servidor({
        "frota.yml": [
          run({
            id: 20,
            status: "completed",
            conclusion: c,
            updated_at: DEPOIS,
          }),
        ],
      });
      exigir(
        (await consultar(srv, { desde: AGORA })).livre === false,
        `frota ${c} terminada DEPOIS da prova deveria travar`,
      );
      const velho = servidor({
        "frota.yml": [
          run({
            id: 21,
            status: "completed",
            conclusion: c,
            updated_at: ANTES,
          }),
        ],
      });
      exigir(
        (await consultar(velho, { desde: AGORA })).livre === true,
        `frota ${c} terminada ANTES da prova não trava`,
      );
    }
    // exatamente no instante da prova também trava (>=), e `desde` aceita número
    const igual = servidor({
      "frota.yml": [
        run({
          id: 22,
          status: "completed",
          conclusion: "cancelled",
          updated_at: AGORA,
        }),
      ],
    });
    exigir(
      (await consultar(igual, { desde: Date.parse(AGORA) })).livre === false,
      "no instante exato trava",
    );
    // sem `desde` o histórico não importa (nunca lê terminados)
    const srv = servidor({
      "frota.yml": [
        run({
          id: 23,
          status: "completed",
          conclusion: "cancelled",
          updated_at: DEPOIS,
        }),
      ],
    });
    const semDesde = await consultar(srv);
    exigir(semDesde.livre === true, "sem desde, terminado não trava");
    exigir(
      !srv.chamadas.some((c) => c.includes("status=completed")),
      "sem desde não lê os terminados",
    );
  });

  await afirmar("SEM_CACHE", async () => {
    let estado = "completed";
    const ler = async () => ({
      total_count: 1,
      workflow_runs: [
        run({
          id: 30,
          status: estado,
          conclusion: estado === "completed" ? "success" : null,
        }),
      ],
    });
    exigir(
      (await m.consultarTrava({ ler, workflows: ["frota.yml"] })).livre ===
        true,
      "1ª leitura",
    );
    estado = "queued";
    exigir(
      (await m.consultarTrava({ ler, workflows: ["frota.yml"] })).livre ===
        false,
      "a 2ª leitura serviu a resposta velha (cache)",
    );
    // o leitor de verdade: gh api, caminho completo, sem --cache, repositório fixo
    const executadas = [];
    const executar = async (args) => {
      executadas.push(args);
      return JSON.stringify({ total_count: 0, workflow_runs: [] });
    };
    const lerGh = m.criarLeitorGh({ executar });
    await lerGh(
      `repos/${REPO}/actions/workflows/frota.yml/runs?status=queued&per_page=100&page=1`,
    );
    exigir(executadas.length === 1, "uma chamada ao gh por leitura");
    const args = executadas[0];
    exigir(args[0] === "api", `1º argumento do gh = ${args[0]}`);
    exigir(
      !args.some((a) => /cache/i.test(String(a))),
      `o gh recebeu cache: ${JSON.stringify(args)}`,
    );
    exigir(
      !args.some((a) => /[{}]/.test(String(a))),
      "marcador {owner}/{repo} no caminho",
    );
    exigir(
      !args.includes("--method") &&
        !args.includes("-X") &&
        !args.includes("--input"),
      "o leitor só faz GET, sem corpo",
    );
    // falha do gh: tenta de novo e depois LANÇA (nunca devolve vazio)
    let n = 0;
    const dorme = [];
    const ruim = m.criarLeitorGh({
      executar: async () => {
        n++;
        throw new Error(`gh: ${VENENO}`);
      },
      dormir: async (ms) => dorme.push(ms),
    });
    const e = await lanca(
      "TRAVA_INDETERMINADA",
      () => ruim("repos/x/y"),
      "gh sempre falha",
    );
    exigir(n === 3, `esperava 3 tentativas, houve ${n}`);
    exigir(
      dorme.length === 2,
      "dorme entre as tentativas, não depois da última",
    );
    exigir(
      !String(e.message).includes("pwned") &&
        !String(e.message).includes("ghp_"),
      "a mensagem de erro do gh vazou",
    );
    // erro de cliente (404, 403) não se repete; 429 e 408 sim
    for (const [msg, esperadas] of [
      ["gh: Not Found (HTTP 404)", 1],
      ["gh: Forbidden (HTTP 403)", 1],
      ["gh: Too Many Requests (HTTP 429)", 3],
      ["gh: Bad Gateway (HTTP 502)", 3],
    ]) {
      let tent = 0;
      const lerGh2 = m.criarLeitorGh({
        executar: async () => {
          tent++;
          throw new Error(msg);
        },
        dormir: async () => {},
      });
      await lanca("TRAVA_INDETERMINADA", () => lerGh2("repos/x/y"), msg);
      exigir(
        tent === esperadas,
        `${msg}: ${tent} tentativas, esperava ${esperadas}`,
      );
    }
    // falha uma vez e depois lê: serve a resposta boa
    let k = 0;
    const flaky = m.criarLeitorGh({
      executar: async () => {
        if (++k < 2) throw new Error("rede");
        return JSON.stringify({ total_count: 0, workflow_runs: [] });
      },
      dormir: async () => {},
    });
    assertEquals(await flaky("repos/x/y"), {
      total_count: 0,
      workflow_runs: [],
    });
    // saída que não é JSON = erro
    await lanca(
      "TRAVA_INDETERMINADA",
      () =>
        m.criarLeitorGh({
          executar: async () => "<html>",
          dormir: async () => {},
        })("repos/x/y"),
      "saída que não é JSON",
    );
  });

  await afirmar("ORG", async () => {
    exigir(
      m.ehLojaDaOrg("loja-nova", { cadastro: CADASTRO, org: ORG }) === true,
      "loja-nova é da org",
    );
    for (const p of ["loja", "sandbox", "ikcous-publicada", "savy"])
      exigir(
        m.ehLojaDaOrg(p, { cadastro: CADASTRO, org: ORG }) === false,
        `${p} não usa o segredo da org: fora da trava`,
      );
    for (const p of [
      "nao-existe",
      "__proto__",
      "constructor",
      "",
      undefined,
      null,
      42,
      "LOJA-NOVA",
    ])
      exigir(
        (() => {
          try {
            m.ehLojaDaOrg(p, { cadastro: CADASTRO, org: ORG });
            return false;
          } catch (e) {
            return e?.code === "LOJA_DESCONHECIDA";
          }
        })(),
        `projeto ${String(p)} deveria ser recusado como LOJA_DESCONHECIDA`,
      );
    // o cadastro e a org de verdade: hoje nenhuma loja usa o segredo da org
    const lojas = require(join(RAIZ, "scripts/frota/lojas.cjs"));
    const org = require(
      join(RAIZ, "scripts/frota/org-central.cjs"),
    ).carregarOrgCentral();
    const cadastro = lojas.carregarLojas();
    for (const p of Object.keys(cadastro.lojas))
      exigir(
        m.ehLojaDaOrg(p, { cadastro, org }) ===
          (cadastro.lojas[p].segredoDoToken === org.segredoDoGitHub),
        `${p}: ehLojaDaOrg diverge do cadastro real`,
      );
    // loja da org sem consulta ao GitHub = recusa; loja de fora = nem pergunta
    const nunca = async () => {
      throw new Error("a consulta não podia acontecer");
    };
    for (const p of ["loja", "sandbox", "ikcous-publicada", "savy"]) {
      const s = saidaFalsa();
      const cod = await m.cli(["recusar-se-frota", p], {
        ler: nunca,
        cadastro: CADASTRO,
        org: ORG,
        saida: s,
      });
      exigir(cod === 0, `${p}: código ${cod}, esperava 0 sem consultar`);
      exigir(!s.errs.length, `${p}: escreveu erro ${s.errs}`);
    }
  });

  await afirmar("MENSAGEM", async () => {
    const srv = servidor({
      "frota.yml": [
        run({ id: 777, status: "in_progress" }),
        run({ id: 778, status: "queued" }),
      ],
    });
    const s = saidaFalsa();
    const cod = await m.cli(["recusar-se-frota", "loja-nova"], {
      ler: srv.ler,
      cadastro: CADASTRO,
      org: ORG,
      saida: s,
    });
    exigir(cod === 1, `código ${cod}, esperava 1`);
    const tudo = [...s.outs, ...s.errs].join("\n");
    exigir(
      s.errs.length === 1 && s.errs[0].startsWith("::error::"),
      `erro mal formado: ${s.errs}`,
    );
    exigir(
      !s.errs[0].includes("\n"),
      "a mensagem de erro tem quebra de linha (injeção de comando do runner)",
    );
    for (const proibido of [
      "pwned",
      "ghp_",
      "sbp_",
      "add-mask",
      "html_url",
      "head_branch",
      "Frota das lojas",
    ])
      exigir(
        !tudo.includes(proibido),
        `a saída ecoou texto livre do GitHub: ${proibido}`,
      );
    exigir(
      /\b777\b/.test(tudo) && /\b778\b/.test(tudo),
      "a mensagem deveria citar os ids dos runs",
    );
    exigir(
      /frota\.yml/.test(tudo) && /loja-nova/.test(tudo),
      "a mensagem diz qual workflow e qual loja",
    );
    exigir(
      /nunca cancele|não cancele|nao cancele/i.test(tudo),
      "a mensagem diz o que fazer (esperar, não cancelar)",
    );
    // projeto fora do cadastro: recusa sem ecoar o texto cru
    const s2 = saidaFalsa();
    const venenoso = `x${VENENO}`;
    const cod2 = await m.cli(["recusar-se-frota", venenoso], {
      ler: srv.ler,
      cadastro: CADASTRO,
      org: ORG,
      saida: s2,
    });
    exigir(cod2 === 1, "projeto desconhecido deveria dar 1");
    const t2 = [...s2.outs, ...s2.errs].join("\n");
    exigir(
      !t2.includes("ghp_") && !t2.includes("sbp_") && !t2.includes("add-mask"),
      `projeto cru na saída: ${t2}`,
    );
    // muitos runs: lista curta, não despeja
    const muitos = servidor({
      "frota.yml": Array.from({ length: 30 }, (_, i) =>
        run({ id: 9000 + i, status: "queued" }),
      ),
    });
    const s3 = saidaFalsa();
    await m.cli(["recusar-se-frota", "loja-nova"], {
      ler: muitos.ler,
      cadastro: CADASTRO,
      org: ORG,
      saida: s3,
    });
    exigir(
      s3.errs[0].length < 600,
      `mensagem longa demais (${s3.errs[0].length})`,
    );
    exigir(/\b30\b/.test(s3.errs[0]), "diz o total de runs");
  });

  await afirmar("CLI", async () => {
    const livre = servidor({
      "frota.yml": [run({ id: 1, status: "completed", conclusion: "success" })],
    });
    const ctx = (srv, s) => ({
      ler: srv.ler,
      cadastro: CADASTRO,
      org: ORG,
      saida: s,
    });
    // loja da org, frota livre: segue (0)
    const s0 = saidaFalsa();
    exigir(
      (await m.cli(["recusar-se-frota", "loja-nova"], ctx(livre, s0))) === 0,
      "livre = 0",
    );
    exigir(livre.chamadas.length > 0, "loja da org tem de consultar o GitHub");
    // leitura falha = 1 (falha fechada), mensagem curta
    const s1 = saidaFalsa();
    const cod = await m.cli(["recusar-se-frota", "loja-nova"], {
      ...ctx(livre, s1),
      ler: async () => {
        throw new Error("sem rede");
      },
    });
    exigir(
      cod === 1 && s1.errs.length === 1 && s1.errs[0].startsWith("::error::"),
      `leitura falha: ${cod} ${s1.errs}`,
    );
    // comando e argumentos
    for (const argv of [
      [],
      ["recusar-se-frota"],
      ["outra-coisa", "savy"],
      ["recusar-se-frota", "savy", "extra"],
    ]) {
      const s = saidaFalsa();
      const c = await m.cli(argv, ctx(livre, s));
      exigir(
        c === 1 && s.errs.length === 1,
        `argv ${JSON.stringify(argv)}: ${c}`,
      );
    }
    // cadastro ilegível = 1 (nunca "sem trava")
    const s4 = saidaFalsa();
    const c4 = await m.cli(["recusar-se-frota", "savy"], {
      ler: livre.ler,
      saida: s4,
      cadastro: undefined,
      org: ORG,
      carregarCadastro: () => {
        throw new Error("lojas.json inválido: teste");
      },
    });
    exigir(
      c4 === 1 && s4.errs[0].startsWith("::error::"),
      `cadastro ilegível: ${c4}`,
    );
    // frota travada em loja da org mas não em loja de fora (mesmo servidor)
    const ocupada = servidor({
      "frota.yml": [run({ id: 55, status: "in_progress" })],
    });
    const sa = saidaFalsa();
    exigir(
      (await m.cli(["recusar-se-frota", "loja-nova"], ctx(ocupada, sa))) === 1,
      "org + frota = 1",
    );
    const sb = saidaFalsa();
    exigir(
      (await m.cli(["recusar-se-frota", "savy"], ctx(ocupada, sb))) === 0,
      "fora da org + frota = 0",
    );
  });

  await afirmar("VARIOS_WORKFLOWS", async () => {
    const A = "frota.yml";
    const B = "publicar-functions.yml";
    const terminado = (id) =>
      run({ id, status: "completed", conclusion: "success" });
    const leu = (srv, w) =>
      srv.chamadas.some((c) => c.includes(`/workflows/${w}/runs?`));
    // a lista com dois workflows, nas duas ordens: o run vivo no 1º ou no 2º da lista
    // trava; a consulta nunca fica só com o primeiro (nem só com o último)
    for (const ordem of [
      [A, B],
      [B, A],
    ])
      for (const vivo of ordem) {
        const outro = ordem.find((w) => w !== vivo);
        const srv = servidor({
          [vivo]: [run({ id: 41, status: "in_progress" })],
          [outro]: [terminado(42)],
        });
        const t = await m.consultarTrava({ ler: srv.ler, workflows: ordem });
        exigir(
          t.livre === false &&
            t.runs.length === 1 &&
            t.runs[0].workflow === vivo &&
            t.runs[0].id === 41,
          `[${ordem}] run vivo só em ${vivo} (${ordem.indexOf(vivo) + 1}º da lista): ${JSON.stringify(t)}`,
        );
        exigir(
          leu(srv, A) && leu(srv, B),
          `[${ordem}] a consulta não leu os dois workflows: ${JSON.stringify(srv.chamadas)}`,
        );
      }
    // os dois com run vivo: os dois aparecem, cada um com o seu workflow
    const ambos = servidor({
      [A]: [run({ id: 51, status: "queued" })],
      [B]: [run({ id: 52, status: "in_progress" })],
    });
    const tAmbos = await m.consultarTrava({
      ler: ambos.ler,
      workflows: [B, A],
    });
    exigir(
      tAmbos.livre === false &&
        JSON.stringify(
          tAmbos.runs.map((r) => `${r.workflow}#${r.id}`).sort(),
        ) === JSON.stringify([`${A}#51`, `${B}#52`]),
      `os dois vivos: ${JSON.stringify(tAmbos.runs)}`,
    );
    // nenhum vivo: livre, e os dois foram lidos
    const nenhum = servidor({ [A]: [terminado(61)], [B]: [terminado(62)] });
    const tNenhum = await m.consultarTrava({
      ler: nenhum.ler,
      workflows: [A, B],
    });
    exigir(
      tNenhum.livre === true && leu(nenhum, A) && leu(nenhum, B),
      "nenhum vivo: devia ser livre depois de ler os dois",
    );
    // o OUTRO workflow da lista não existe (404): erro, nunca "livre" só com o 1º
    for (const ordem of [
      [A, B],
      [B, A],
    ])
      await lanca(
        "TRAVA_INDETERMINADA",
        () =>
          m.consultarTrava({
            ler: servidor({ [ordem[0]]: [terminado(71)] }).ler,
            workflows: ordem,
          }),
        `o 2º workflow (${ordem[1]}) da lista não existe`,
      );
  });

  await afirmar("ORG_FECHADA", async () => {
    // cadastro sem o segredo da org (ausente, vazio, de outro tipo): falha FECHADA
    // (TRAVA_INDETERMINADA), nunca "a loja é de fora da org" (que a deixa passar sem trava)
    const semSegredo = [
      ["sem org", undefined],
      ["org nula", null],
      ["org vazia", {}],
      ["segredoDoGitHub undefined", { segredoDoGitHub: undefined }],
      ["segredoDoGitHub null", { segredoDoGitHub: null }],
      ["segredoDoGitHub vazio", { segredoDoGitHub: "" }],
      ["segredoDoGitHub número", { segredoDoGitHub: 42 }],
      ["segredoDoGitHub objeto", { segredoDoGitHub: {} }],
      ["segredoDoGitHub lista", { segredoDoGitHub: [SEGREDO_DA_ORG] }],
      ["org que é lista", [SEGREDO_DA_ORG]],
    ];
    for (const [quem, org] of semSegredo)
      for (const p of ["loja-nova", "savy", "loja"])
        await lanca(
          "TRAVA_INDETERMINADA",
          async () => m.ehLojaDaOrg(p, { cadastro: CADASTRO, org }),
          `${p} com ${quem}`,
        );
    // loja sem `segredoDoToken` + org sem segredo: undefined === undefined não vira "da org"
    await lanca(
      "TRAVA_INDETERMINADA",
      async () =>
        m.ehLojaDaOrg("x", {
          cadastro: { lojas: { x: { projeto: "x", classe: "assinante" } } },
          org: {},
        }),
      "loja sem segredoDoToken e org sem segredo",
    );
    // pelo CLI: sai 1 com ::error::, não escreve "nada a travar" e nem consulta o GitHub
    const nunca = async () => {
      throw new Error("a consulta não podia acontecer");
    };
    for (const org of [{}, { segredoDoGitHub: "" }, { segredoDoGitHub: 7 }])
      for (const p of ["savy", "loja-nova"]) {
        const s = saidaFalsa();
        const cod = await m.cli(["recusar-se-frota", p], {
          ler: nunca,
          cadastro: CADASTRO,
          org,
          saida: s,
        });
        exigir(
          cod === 1 &&
            s.errs.length === 1 &&
            s.errs[0].startsWith("::error::") &&
            s.outs.length === 0,
          `${p} com org ${JSON.stringify(org)}: código ${cod}, saída ${JSON.stringify([...s.outs, ...s.errs])}`,
        );
      }
  });

  await afirmar("IDS", async () => {
    // CONTRATO COM QUEM CONSOME (a T6v, o portão): `runs` traz o id numérico de cada
    // run que trava, para o chamador excluir o PRÓPRIO run (o id vem do artefato
    // restaurado, nunca de input). O resumo tem só campos de forma conhecida.
    const srv = servidor({
      "frota.yml": [
        run({ id: 4242, status: "in_progress" }),
        run({ id: 4343, status: "queued" }),
      ],
    });
    const t = await consultar(srv);
    exigir(t.livre === false, "dois runs vivos deviam travar");
    exigir(
      t.runs.every((r) => Number.isSafeInteger(r.id) && r.id > 0) &&
        JSON.stringify(t.runs.map((r) => r.id).sort()) ===
          JSON.stringify([4242, 4343]),
      `ids no retorno: ${JSON.stringify(t.runs.map((r) => r.id))}`,
    );
    for (const r of t.runs) {
      exigir(
        JSON.stringify(Object.keys(r).sort()) ===
          JSON.stringify([
            "atualizadoEm",
            "conclusion",
            "criadoEm",
            "id",
            "status",
            "workflow",
          ]),
        `campos do resumo do run: ${JSON.stringify(Object.keys(r))}`,
      );
      exigir(
        !/pwned|ghp_|sbp_|add-mask|html_url|display_title/.test(
          JSON.stringify(r),
        ),
        `o resumo do run carrega texto livre do GitHub: ${JSON.stringify(r)}`,
      );
    }
    // o chamador que exclui o próprio run: sobra só o outro; sozinho, não sobra nada
    const proprio = 4242;
    const dosOutros = t.runs.filter((r) => r.id !== proprio);
    exigir(
      dosOutros.length === 1 && dosOutros[0].id === 4343,
      `excluindo o próprio run: ${JSON.stringify(dosOutros)}`,
    );
    const sozinho = await consultar(
      servidor({ "frota.yml": [run({ id: proprio, status: "in_progress" })] }),
    );
    exigir(
      sozinho.runs.length === 1 &&
        sozinho.runs.filter((r) => r.id !== proprio).length === 0,
      "o único run vivo é o próprio: sobra nada (e vem uma vez só, apesar das várias leituras)",
    );
    // a mensagem de recusa continua só com id e estado
    const msg = m.mensagemDaTrava(t.runs, "loja-nova");
    exigir(
      /run 4242: in_progress/.test(msg) && /run 4343: queued/.test(msg),
      `a mensagem não traz id e estado: ${msg}`,
    );
    exigir(
      !/pwned|ghp_|sbp_|add-mask|Frota das lojas|html_url|2026-|success|cancelled/.test(
        msg,
      ) && !msg.includes("\n"),
      `a mensagem traz mais que id e estado: ${msg}`,
    );
  });

  await afirmar("MENSAGEM_FILA", async () => {
    const r = (id, status, workflow = "frota.yml") => ({
      workflow,
      id,
      status,
    });
    const NA_FILA = "a frota está NA FILA e ainda não começou";
    const SEGURO = "cancelar este run é seguro (nenhuma loja foi tocada)";
    const NAO_CANCELE = "não cancele";
    const naFila = (runs, quem) => {
      const msg = m.mensagemDaTrava(runs, "loja-nova");
      exigir(
        msg.includes(NA_FILA) && msg.includes(SEGURO),
        `${quem}: a mensagem não diz que está na fila e que cancelar é seguro: ${msg}`,
      );
      exigir(
        !msg.toLowerCase().includes(NAO_CANCELE),
        `${quem}: a mensagem da fila ainda manda não cancelar: ${msg}`,
      );
      exigir(!msg.includes("\n"), `${quem}: a mensagem tem quebra de linha`);
    };
    const andando = (runs, quem) => {
      const msg = m.mensagemDaTrava(runs, "loja-nova");
      exigir(
        msg.includes(NAO_CANCELE),
        `${quem}: a mensagem perdeu o "não cancele": ${msg}`,
      );
      exigir(
        !msg.includes(NA_FILA) && !msg.includes(SEGURO),
        `${quem}: a mensagem diz que cancelar é seguro com a frota andando: ${msg}`,
      );
    };
    // TODOS na espera, de qualquer um dos quatro estados, sozinhos ou misturados
    for (const status of ["requested", "pending", "waiting", "queued"])
      naFila([r(1, status)], status);
    naFila(
      [r(1, "queued"), r(2, "waiting"), r(3, "pending"), r(4, "requested")],
      "vários na espera",
    );
    // um só run in_progress, ou UM in_progress no meio dos da fila: não cancele
    andando([r(5, "in_progress")], "in_progress");
    andando([r(5, "in_progress"), r(6, "queued")], "in_progress + queued");
    andando([r(6, "queued"), r(5, "in_progress")], "queued + in_progress");
    // o que a lista não conhece, outro workflow na fila e a lista vazia: fail-safe, não cancele
    andando([r(7, "desconhecido")], "estado desconhecido");
    andando([r(8, "queued", "aplicar-migrations.yml")], "outro workflow");
    andando(
      [r(1, "queued"), r(9, "queued", "publicar-functions.yml")],
      "misto de workflows",
    );
    andando([], "lista vazia");
    // o texto que as duas variantes têm em comum não muda: id, estado, loja e "Espere"
    for (const runs of [[r(1, "queued")], [r(5, "in_progress")]]) {
      const msg = m.mensagemDaTrava(runs, "loja-nova");
      exigir(
        msg.includes(`run ${runs[0].id}: ${runs[0].status}`) &&
          msg.includes("loja-nova") &&
          msg.includes("Espere a frota terminar") &&
          msg.includes("dispare de novo"),
        `parte comum da mensagem mudou: ${msg}`,
      );
    }
  });

  return falhas;
}

// ------------------------------------------------------------ o módulo real

const real = await import(pathToFileURL(CAMINHO_MODULO).href);

Deno.test({
  name: "trava mútua: o módulo real passa em todas as afirmações",
  ...SEM_SANITIZAR,
}, async () => {
  const falhas = await verificarModulo(real);
  assertEquals(falhas, [], `falharam: ${JSON.stringify(falhas, null, 2)}`);
});

Deno.test({
  name: "trava mútua: constantes — a frota e os workflows que gravam na loja",
  ...SEM_SANITIZAR,
}, () => {
  assertEquals(real.WORKFLOW_DA_FROTA, "frota.yml");
  assertEquals(
    [...real.WORKFLOWS_QUE_GRAVAM_NA_LOJA],
    ["aplicar-migrations.yml", "publicar-functions.yml"],
  );
  assertEquals(real.REPO_DA_FROTA, REPO);
  // os três workflows do lado de cá e o da frota existem de verdade
  for (const w of [
    "frota.yml",
    "aplicar-migrations.yml",
    "conferir-banco-da-loja.yml",
    "publicar-functions.yml",
  ])
    Deno.statSync(join(RAIZ, ".github/workflows", w));
});

Deno.test({
  name: "trava mútua: o módulo só importa módulos node: e os irmãos fixos (grafo curto, sem npm)",
  ...SEM_SANITIZAR,
}, () => {
  const fonte = Deno.readTextFileSync(CAMINHO_MODULO);
  const especificadores = [
    ...fonte.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g),
  ].map((m) => m[1]);
  const permitidos = new Set([
    "node:child_process",
    "node:module",
    "node:url",
    "node:path",
    "./esperar.mjs",
  ]);
  for (const e of especificadores)
    assert(permitidos.has(e), `import fora da lista curta: ${e}`);
  const requires = [
    ...fonte.matchAll(/require\w*\(\s*["']([^"']+)["']\s*\)/g),
  ].map((m) => m[1]);
  for (const r of requires)
    assert(
      ["../lojas.cjs", "../org-central.cjs"].includes(r),
      `require fora da lista curta: ${r}`,
    );
  assert(
    !/\bsecrets\b|process\.env\.(SUPABASE|GH_TOKEN|GITHUB_TOKEN)/.test(fonte),
    "o módulo não lê segredo",
  );
});

Deno.test({
  name: "trava mútua: CLI de verdade (processo node) — loja de fora da org sai 0 sem rede, desconhecida sai 1",
  ...SEM_SANITIZAR,
}, async () => {
  // sem GH_TOKEN e sem rede: se tentasse consultar o GitHub, falharia (falha fechada = 1)
  const env = {
    PATH: Deno.env.get("PATH") ?? "",
    SystemRoot: Deno.env.get("SystemRoot") ?? "",
  };
  const rodar = async (...args) => {
    const r = await new Deno.Command("node", {
      args: [CAMINHO_MODULO, ...args],
      cwd: RAIZ,
      env,
      clearEnv: true,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return {
      codigo: r.code,
      saida: dec.decode(r.stdout) + dec.decode(r.stderr),
    };
  };
  for (const p of ["loja", "sandbox", "ikcous-publicada", "savy"]) {
    const r = await rodar("recusar-se-frota", p);
    assertEquals(r.codigo, 0, `${p}: ${r.saida}`);
  }
  const desconhecida = await rodar(
    "recusar-se-frota",
    "nao-existe-no-cadastro",
  );
  assertEquals(desconhecida.codigo, 1, desconhecida.saida);
  assert(desconhecida.saida.includes("::error::"), desconhecida.saida);
  const semArgumento = await rodar();
  assertEquals(semArgumento.codigo, 1, semArgumento.saida);
});

// ------------------------------------------------------------------ mutantes

/**
 * Cada mutante troca um trecho do TEXTO do módulo real e roda `verificarModulo`
 * no resultado. O módulo mutante vive numa pasta temporária: os imports
 * relativos e o `import.meta.url` apontam para o lugar de verdade.
 */
const FONTE = Deno.readTextFileSync(CAMINHO_MODULO).replace(/\r\n/g, "\n");
const URL_REAL = pathToFileURL(CAMINHO_MODULO).href;
let contador = 0;

async function carregarMutante(fonte) {
  const pasta = await Deno.makeTempDir({ prefix: "trava-mutua-mutante-" });
  const arquivo = join(pasta, `m${++contador}.mjs`);
  const reescrito = fonte
    .replaceAll("import.meta.url", JSON.stringify(URL_REAL))
    .replace(
      /from "\.\/([^"]+)"/g,
      (_, nome) =>
        `from ${JSON.stringify(new URL(`./${nome}`, URL_REAL).href)}`,
    );
  Deno.writeTextFileSync(arquivo, reescrito);
  try {
    return await import(`${pathToFileURL(arquivo).href}?m=${contador}`);
  } finally {
    // o módulo já foi carregado; a pasta temporária pode sair
    Deno.removeSync(pasta, { recursive: true });
  }
}

/** [descrição, trecho original (tem de existir EXATAMENTE UMA vez), trecho novo, chave esperada] */
const MUTANTES = [
  [
    "a foto (lista sem filtro) deixa de ser lida",
    `    FOTO,
    ...STATUS_QUE_TRAVAM,`,
    "    ...STATUS_QUE_TRAVAM,",
    "STATUS",
  ],
  ["in_progress esquecido na lista de estados", '"in_progress",', "", "STATUS"],
  ["queued esquecido na lista de estados", '"queued",', "", "STATUS"],
  [
    "waiting e pending esquecidos",
    `"pending",
  "waiting",`,
    "",
    "STATUS",
  ],
  [
    "ordem do ciclo de vida invertida (in_progress lido ANTES de queued)",
    `"requested",
  "pending",
  "waiting",
  "queued",
  "in_progress",`,
    `"in_progress",
  "requested",
  "pending",
  "waiting",
  "queued",`,
    "STATUS",
  ],
  [
    "só a primeira página é lida",
    "if (lidos.length >= total || status === FOTO) return lidos;",
    "return lidos;",
    "PAGINA",
  ],
  [
    "no teto de páginas devolve o que leu em vez de lançar",
    "for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {",
    `for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
    if (pagina === PAGINAS_NO_MAXIMO) return lidos;`,
    "PAGINA",
  ],
  [
    "página vazia com total maior não é erro (segue até o teto)",
    "if (runs.length === 0 && lidos.length < total)",
    "if (false)",
    "PAGINA",
  ],
  [
    "cache mantido: o leitor real passa --cache 60s ao gh",
    '["api", caminho]',
    '["api", "--cache", "60s", caminho]',
    "SEM_CACHE",
  ],
  [
    "erro de cliente (404) também é repetido (a trava demora à toa)",
    "if (SEM_NOVA_TENTATIVA(statusHttp(e))) break;",
    "",
    "SEM_CACHE",
  ],
  [
    "falha de leitura vira fim da lista (falha aberta)",
    'if (e?.code === "TRAVA_INDETERMINADA") throw e;',
    `return lidos;
      if (e?.code === "TRAVA_INDETERMINADA") throw e;`,
    "FECHADO",
  ],
  [
    "estado desconhecido deixa de travar",
    'r.status !== "completed"',
    "STATUS_QUE_TRAVAM.includes(r.status)",
    "STATUS",
  ],
  [
    "`desde` ignorado: run terminado depois da prova não trava",
    "if (desdeMs === null) return false;",
    "return false;",
    "DESDE",
  ],
  [
    "terminado só trava se falhou (cancelado/skipped escapam)",
    "return !Number.isFinite(fim) || fim >= desdeMs;",
    'return (!Number.isFinite(fim) || fim >= desdeMs) && r.conclusion === "failure";',
    "DESDE",
  ],
  [
    "horário ilegível do run terminado deixa de travar",
    "!Number.isFinite(fim) ||",
    "Number.isFinite(fim) &&",
    "FECHADO",
  ],
  [
    "o título do run (texto livre de quem disparou) chega à mensagem",
    'status: estado(r.status) ?? "desconhecido",',
    'status: r.display_title ?? estado(r.status) ?? "desconhecido",',
    "MENSAGEM",
  ],
  [
    "loja fora da org também consulta (a regra da org some)",
    "return loja.segredoDoToken === org.segredoDoGitHub;",
    "return true;",
    "ORG",
  ],
  [
    "projeto desconhecido vira 'não é da org' em vez de recusa",
    "if (!loja)",
    `if (!loja) return false;
  if (false)`,
    "ORG",
  ],
  [
    "a mensagem da fila vale se ALGUM run espera (um in_progress junto também diz que cancelar é seguro)",
    "runs.every(",
    "runs.some(",
    "MENSAGEM_FILA",
  ],
  [
    "a mensagem da fila vale para lista vazia",
    "runs.length > 0 &&",
    "",
    "MENSAGEM_FILA",
  ],
  [
    "a mensagem da fila vale para run de outro workflow (apply na fila)",
    "r.workflow === WORKFLOW_DA_FROTA && STATUS_DE_ESPERA.has(r.status)",
    "STATUS_DE_ESPERA.has(r.status)",
    "MENSAGEM_FILA",
  ],
  [
    "in_progress entra entre os estados de espera (diz que cancelar é seguro com a frota andando)",
    'const STATUS_DE_ESPERA = new Set(["requested", "pending", "waiting", "queued"]);',
    'const STATUS_DE_ESPERA = new Set(["requested", "pending", "waiting", "queued", "in_progress"]);',
    "MENSAGEM_FILA",
  ],
  [
    "a variante da fila nunca aparece (a condição vira falsa)",
    "const naFila =",
    "const naFila = false &&",
    "MENSAGEM_FILA",
  ],
  [
    "o CLI recusa com mensagem mas sai 0",
    "    return 1;",
    "    return 0;",
    "CLI",
  ],
  [
    "[m9] só o 1º workflow da lista é consultado",
    "for (const workflow of workflows) {",
    "for (const workflow of workflows.slice(0, 1)) {",
    "VARIOS_WORKFLOWS",
  ],
  [
    "[m9 invertido] só o ÚLTIMO workflow da lista é consultado",
    "for (const workflow of workflows) {",
    "for (const workflow of workflows.slice(-1)) {",
    "VARIOS_WORKFLOWS",
  ],
  [
    "[m4] org sem segredo no cadastro passa a ser 'fora da org' (a loja passa SEM trava)",
    `if (typeof org?.segredoDoGitHub !== "string" || org.segredoDoGitHub === "")`,
    "if (false)",
    "ORG_FECHADA",
  ],
  [
    "[m4] segredo da org vazio ('') deixa de ser recusado",
    ' || org.segredoDoGitHub === ""',
    "",
    "ORG_FECHADA",
  ],
  [
    "[m4] segredo da org que não é texto (número, objeto, lista) deixa de ser recusado",
    'typeof org?.segredoDoGitHub !== "string" ||',
    "",
    "ORG_FECHADA",
  ],
  [
    "[ids] o resumo do run perde o id (o chamador não consegue excluir o PRÓPRIO run)",
    "id: Number.isSafeInteger(r.id) && r.id > 0 ? r.id : null,",
    "id: null,",
    "IDS",
  ],
  [
    "[ids] o resumo do run despeja o run inteiro (título e URL de quem disparou)",
    `return {
    workflow,
    id:`,
    `return {
    ...r,
    workflow,
    id:`,
    "IDS",
  ],
];

Deno.test({
  name: "mutantes do módulo: cada defeito plantado derruba a chave certa",
  ...SEM_SANITIZAR,
}, async () => {
  const sobreviventes = [];
  for (const [descricao, de, para, chave] of MUTANTES) {
    const ocorrencias = FONTE.split(de).length - 1;
    assert(
      ocorrencias === 1,
      `mutante «${descricao}»: o trecho aparece ${ocorrencias}x no módulo (precisa de exatamente 1): ${de}`,
    );
    const mutado = FONTE.replace(de, () => para);
    let falhas;
    try {
      falhas = await verificarModulo(await carregarMutante(mutado));
    } catch (e) {
      // o mutante nem carregou: não prova nada sobre a guarda
      throw new Error(`mutante «${descricao}» não carregou: ${e?.message}`);
    }
    if (!falhas.some((f) => f.chave === chave))
      sobreviventes.push(
        `${descricao} → esperava [${chave}], falhou ${JSON.stringify(falhas.map((f) => f.chave))}`,
      );
  }
  assertEquals(
    sobreviventes,
    [],
    `mutantes sobreviventes:\n${sobreviventes.join("\n")}`,
  );
});

Deno.test({
  name: "o teste não é vazio: um módulo que nunca trava e nunca lê é reprovado em várias chaves",
  ...SEM_SANITIZAR,
}, async () => {
  const oco = {
    STATUS_QUE_TRAVAM: [],
    PAGINAS_NO_MAXIMO: 1,
    WORKFLOW_DA_FROTA: "frota.yml",
    consultarTrava: async () => ({ livre: true, runs: [] }),
    criarLeitorGh: () => async () => ({ total_count: 0, workflow_runs: [] }),
    ehLojaDaOrg: () => false,
    cli: async () => 0,
  };
  const falhas = await verificarModulo(oco);
  const chaves = new Set(falhas.map((f) => f.chave));
  for (const c of [
    "STATUS",
    "PAGINA",
    "FECHADO",
    "DESDE",
    "SEM_CACHE",
    "ORG",
    "ORG_FECHADA",
    "VARIOS_WORKFLOWS",
    "IDS",
    "MENSAGEM",
    "CLI",
  ])
    assert(chaves.has(c), `a chave ${c} não pegou o módulo oco`);
});
