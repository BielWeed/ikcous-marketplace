// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são o SHA e os nomes de function constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/functions.mjs — as functions de UMA loja, depois
 * do banco PRONTO (29/11/2026, tarefa 11 do
 * PLANO-ORQUESTRADOR-BANCO-EM-LOTE-29-11).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - functionsDaRelease: o que publicar é o fecho de importações de cada
 *    function (classificarFuncao do portão) entre o SHA anterior e o da
 *    release, mais o verify_jwt que mudou no config.toml; nada mudou = lista
 *    vazia;
 *  - pela loja.mjs, num GitHub e numa loja de mentira: banco PRONTO → uma
 *    function por vez (um disparo do publicar-functions.yml cada, com o topo
 *    do ramo) → o verify_jwt no ar igual ao do config.toml → a prova de boot;
 *  - lista vazia pula; banco não pronto não publica nada;
 *  - boot error, 5xx ou 404 do gateway na 1ª → PARADA, a 2ª nunca é
 *    publicada, e a parada traz o comando de volta (republicar a partir do
 *    SHA anterior), sem executar;
 *  - publicação que falhou PARA e não se repete (nem na próxima execução);
 *  - retomada com publicação em voo: espera o MESMO run e prova a function;
 *  - function sem prova de boot, fora do canal ou topo diferente: PARADA
 *    antes de qualquer disparo.
 *
 * Relógio, GitHub, gh e a loja são dublês; o diário é o de verdade numa pasta
 * temporária (nenhuma rede, nenhum run, nenhum sleep real).
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { criarRitmo } from "../scripts/frota/orquestrador/disparar.mjs";
import {
  ETAPA_DAS_FUNCTIONS,
  WORKFLOW_DAS_FUNCTIONS,
  comandoDeVolta,
  functionsDaRelease,
} from "../scripts/frota/orquestrador/functions.mjs";
import { atualizarBancoDaLoja } from "../scripts/frota/orquestrador/loja.mjs";
import {
  contextoDaRelease,
  verifyJwtDoConfig,
} from "../scripts/frota/publicar-release.mjs";

const T0 = Date.parse("2026-11-29T18:00:00Z");
const SHA = "1".repeat(40);
const ANTERIOR = "2".repeat(40);
const TOPO = "3".repeat(40);
const RAMO = "claude/release-teste";
// loja inventada (o repositório é público: nenhum ref real em fixture)
const REF = "qwertyuiopasdfghjklz";
const PROJETO = "loja-x";
const V0 = "20260101000000";
const ARQ0 = `${V0}_base.sql`;
const DURACAO_DO_RUN_MS = 40_000;
const F1 = "criar-pagamento";
const F2 = "webhook-mercadopago";

const CONFIG = `[functions."${F1}"]\nverify_jwt = true\n\n[functions."${F2}"]\nverify_jwt = false\n`;

/** O código das functions em cada SHA (o _shared entra pelo fecho). */
function arvore({ mudar = [], config = CONFIG, configAnterior = CONFIG } = {}) {
  const base = {
    "supabase/config.toml": configAnterior,
    [`supabase/functions/${F1}/index.ts`]:
      'import { x } from "../_shared/a.ts";\nexport const f1 = x;\n',
    [`supabase/functions/${F2}/index.ts`]: "export const f2 = 1;\n",
    "supabase/functions/_shared/a.ts": "export const x = 1;\n",
  };
  const nova = { ...base, "supabase/config.toml": config };
  for (const [c, v] of mudar) nova[c] = v;
  return {
    [ANTERIOR]: base,
    [SHA]: nova,
    [TOPO]: nova,
  };
}

const LOJA = {
  ref: REF,
  projeto: PROJETO,
  apelido: "Loja X",
  titulo: "Loja X",
  shasServidos: [ANTERIOR],
};
const CANAL = {
  nome: "Loja X",
  migrations: PROJETO,
  functions: PROJETO,
  functionsPublicaveis: [F1, F2, "auth-send-email"],
};
const CANAIS = {
  ramoDaRelease: RAMO,
  validadeDaEvidenciaHoras: 6,
  canais: { [REF]: CANAL },
  provasDeObjetos: [],
};

function relogioFalso() {
  let t = T0;
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      t += ms;
    },
  };
}

/**
 * O GitHub, a loja e as functions de mentira. `opcoes`:
 *   arvores      o código por SHA (padrão: arvore());
 *   publicar     (nome) → "success" | "failure" (padrão success);
 *   vivo         { nome: verify_jwt } no ar depois de publicar (padrão: o do config);
 *   resposta     (nome) → resposta da chamada inofensiva (padrão: a validação dela);
 *   logs         (nome) → logs desde o deploy (padrão: nenhum);
 *   migrations   migrations da release (padrão: só a V0, já no ledger);
 *   arvoreIgual  o topo tem as mesmas functions da release (padrão true).
 */
function mundo(opcoes = {}) {
  const relogio = relogioFalso();
  const arvores = opcoes.arvores ?? arvore();
  const runs = [];
  const posts = [];
  const lidos = [];
  const eventos = [];
  const noAr = new Map();
  let proximo = 7000;
  const iso = (t) => new Date(t).toISOString();
  const vjDoConfig = (nome) =>
    verifyJwtDoConfig(arvores[SHA]["supabase/config.toml"])[nome] ?? true;

  const terminar = (run) => {
    run.status = "completed";
    run.updatedAt = iso(relogio.agora());
    if (run.workflow !== WORKFLOW_DAS_FUNCTIONS)
      throw new Error(`workflow inesperado: ${run.workflow}`);
    const nome = run.inputs.functions;
    run.conclusion = opcoes.publicar?.(nome) ?? "success";
    if (run.conclusion === "success")
      noAr.set(nome, {
        slug: nome,
        verify_jwt: opcoes.vivo?.[nome] ?? vjDoConfig(nome),
      });
  };
  const avancar = () => {
    for (const r of runs)
      if (
        r.status !== "completed" &&
        relogio.agora() >= r.inicio + DURACAO_DO_RUN_MS
      )
        terminar(r);
  };
  const criarRun = (workflow, inputs) => {
    const run = {
      databaseId: proximo++,
      workflow,
      ref: RAMO,
      inputs: { ...inputs },
      displayTitle: `publicar functions em ${inputs.projeto}: ${inputs.functions}`,
      headSha: inputs.expected_sha,
      inicio: relogio.agora(),
      createdAt: iso(relogio.agora()),
      updatedAt: iso(relogio.agora()),
      status: "in_progress",
      conclusion: null,
    };
    runs.push(run);
    return run;
  };
  const resp = (status, corpo) => ({ status, headers: new Map(), corpo });
  const api = async ({ metodo, caminho, corpo }) => {
    avancar();
    let m =
      /^repos\/BielWeed\/ikcous-marketplace\/actions\/workflows\/([^/]+)\/dispatches$/.exec(
        caminho,
      );
    if (metodo === "POST" && m) {
      posts.push({
        workflow: m[1],
        ref: corpo.ref,
        inputs: { ...corpo.inputs },
      });
      eventos.push(`publicar:${corpo.inputs.functions}`);
      const run = criarRun(m[1], corpo.inputs);
      return resp(200, {
        workflow_run_id: run.databaseId,
        run_url: "u",
        html_url: "h",
      });
    }
    m = /^repos\/BielWeed\/ikcous-marketplace\/actions\/runs\/(\d+)$/.exec(
      caminho,
    );
    if (metodo === "GET" && m) {
      const run = runs.find((r) => r.databaseId === Number(m[1]));
      return resp(200, {
        id: run.databaseId,
        path: `.github/workflows/${run.workflow}`,
        head_branch: run.ref,
        head_sha: run.headSha,
        event: "workflow_dispatch",
      });
    }
    throw new Error(`chamada inesperada à API: ${metodo} ${caminho}`);
  };
  const lerRun = async (id) => {
    avancar();
    lidos.push(id);
    const r = runs.find((x) => x.databaseId === id);
    return {
      databaseId: r.databaseId,
      status: r.status,
      conclusion: r.conclusion,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      headSha: r.headSha,
      displayTitle: r.displayTitle,
      url: `https://github.com/x/${r.databaseId}`,
    };
  };
  const migrations = opcoes.migrations ?? [ARQ0];
  const listaDeFuncoes = (sha) => [
    ...new Set(
      Object.keys(arvores[sha])
        .map((c) => /^supabase\/functions\/([^/]+)\//.exec(c)?.[1])
        .filter(Boolean),
    ),
  ];
  const deps = {
    listarMigrationsNoSha: async (sha) =>
      sha === ANTERIOR ? [ARQ0] : migrations,
    listarFuncoesNoSha: async (sha) => listaDeFuncoes(sha),
    lerArquivoNoSha: (sha, c) => arvores[sha]?.[c] ?? null,
    topoDoRamo: async () => TOPO,
    arvoreIgual: async () => opcoes.arvoreIgual ?? true,
    migrationList: async () =>
      JSON.stringify({ migrations: [{ local: V0, remote: V0 }] }),
    listarRuns: async () => [],
    logDoRun: async () => "",
    listarFuncoes: async (ref) => {
      assertEquals(ref, REF);
      eventos.push("listar");
      return [...noAr.values()];
    },
    baixarFuncao: async () => {
      throw new Error("a corrente das functions não baixa function");
    },
  };
  const chamadas = [];
  const provaDeBoot = {
    esperaDosLogsMs: 1000,
    chamar: async (pedido) => {
      eventos.push(`chamar:${pedido.funcao}`);
      chamadas.push(pedido);
      const outra = opcoes.resposta?.(pedido.funcao);
      if (outra) return outra;
      return {
        status: 400,
        headers: new Map([["content-type", "application/json"]]),
        corpo: JSON.stringify({ error: "Corpo inválido." }),
      };
    },
    lerLogs: async (pedido) => {
      eventos.push(`logs:${pedido.funcao}`);
      return opcoes.logs?.(pedido.funcao) ?? [];
    },
  };
  return {
    relogio,
    api,
    lerRun,
    deps,
    runs,
    posts,
    lidos,
    eventos,
    chamadas,
    noAr,
    provaDeBoot,
    criarRun,
    publicadas: () => posts.map((p) => p.inputs.functions),
  };
}

const PASTAS = [];
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});
function diarioEm(m, pasta) {
  const dir = pasta ?? Deno.makeTempDirSync({ prefix: "orq-fn-" });
  if (!pasta) PASTAS.push(dir);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: 200 + PASTAS.length,
    host: "PC-TESTE",
    processoVivo: () => false,
    relogio: m.relogio,
    usuario: "teste",
  });
  return { diario, dir };
}

async function rodar(m, { diario, functions, canal = CANAL } = {}) {
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais: CANAIS,
    deps: m.deps,
  });
  const lista =
    functions ??
    functionsDaRelease({
      sha: SHA,
      shaAnterior: ANTERIOR,
      funcoesDoSha: contexto.funcoesDoSha,
      lerArquivoNoSha: m.deps.lerArquivoNoSha,
    }).map((f) => f.nome);
  return atualizarBancoDaLoja({
    loja: LOJA,
    canal,
    release: {
      sha: SHA,
      canais: CANAIS,
      contexto,
      shaAnterior: ANTERIOR,
      functions: lista,
    },
    deps: m.deps,
    provaDeBoot: m.provaDeBoot,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ritmo: criarRitmo({ relogio: m.relogio }),
  });
}

const MUDA_AS_DUAS = [
  ["supabase/functions/_shared/a.ts", "export const x = 2;\n"],
  [`supabase/functions/${F2}/index.ts`, "export const f2 = 2;\n"],
];

// ------------------------------------------------------- o que publicar

Deno.test("functionsDaRelease: o fecho de importações decide — _shared mudado puxa quem o importa; nada mudado = lista vazia", () => {
  const ler = (arvores) => (sha, c) => arvores[sha]?.[c] ?? null;
  const de = (arvores) =>
    functionsDaRelease({
      sha: SHA,
      shaAnterior: ANTERIOR,
      funcoesDoSha: [F1, F2],
      lerArquivoNoSha: ler(arvores),
    });
  // só o _shared mudou: a F1 (que o importa) entra; a F2 não
  const so = de(
    arvore({
      mudar: [["supabase/functions/_shared/a.ts", "export const x = 2;\n"]],
    }),
  );
  assertEquals(
    so.map((f) => f.nome),
    [F1],
  );
  assertStringIncludes(so[0].motivo, "_shared/a.ts");
  // nada mudou
  assertEquals(de(arvore()), []);
  // só fim de linha diferente não é mudança (o portão normaliza \r\n)
  assertEquals(
    de(
      arvore({
        mudar: [
          [`supabase/functions/${F2}/index.ts`, "export const f2 = 1;\r\n"],
        ],
      }),
    ),
    [],
  );
  // function nova (não existia no SHA anterior) entra
  const nova = arvore();
  nova[SHA]["supabase/functions/nova-fn/index.ts"] = "export {};\n";
  const r = functionsDaRelease({
    sha: SHA,
    shaAnterior: ANTERIOR,
    funcoesDoSha: [F1, F2, "nova-fn"],
    lerArquivoNoSha: ler(nova),
  });
  assertEquals(
    r.map((f) => f.nome),
    ["nova-fn"],
  );
});

Deno.test("functionsDaRelease: verify_jwt que mudou no config.toml republica a function (o deploy é que o aplica)", () => {
  const config = `[functions."${F1}"]\nverify_jwt = true\n\n[functions."${F2}"]\nverify_jwt = true\n`;
  const arvores = arvore({ config });
  const r = functionsDaRelease({
    sha: SHA,
    shaAnterior: ANTERIOR,
    funcoesDoSha: [F1, F2],
    lerArquivoNoSha: (sha, c) => arvores[sha]?.[c] ?? null,
  });
  assertEquals(
    r.map((f) => f.nome),
    [F2],
  );
  assertStringIncludes(r[0].motivo, "verify_jwt");
});

Deno.test("comandoDeVolta: republicar a partir do SHA anterior, só texto e o disparo (nada é executado)", () => {
  const v = comandoDeVolta({
    shaAnterior: ANTERIOR,
    projeto: PROJETO,
    funcao: F1,
  });
  assertEquals(v.disparo.workflow, WORKFLOW_DAS_FUNCTIONS);
  assertEquals(v.disparo.inputs, {
    projeto: PROJETO,
    functions: F1,
    expected_sha: ANTERIOR,
  });
  assertStringIncludes(
    v.linhas[0],
    `git push origin ${ANTERIOR}:refs/heads/${v.disparo.ref}`,
  );
  assertStringIncludes(
    v.linhas[1],
    `gh workflow run ${WORKFLOW_DAS_FUNCTIONS} --ref "${v.disparo.ref}"`,
  );
  assertStringIncludes(v.linhas[1], `-f "expected_sha=${ANTERIOR}"`);
  assert(
    !v.linhas.join(" ").includes("verify"),
    "verify_jwt nunca vai por flag: o config.toml do SHA anterior decide",
  );
});

// ------------------------------------------------------- pela loja

Deno.test("caminho feliz, 2 functions: banco PRONTO → publica uma por vez, confere o verify_jwt e prova o boot de cada uma → PRONTA", async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  // uma function por disparo, na ordem; cada uma publicada e provada antes da seguinte
  assertEquals(m.eventos, [
    `publicar:${F1}`,
    "listar",
    `chamar:${F1}`,
    `logs:${F1}`,
    `publicar:${F2}`,
    "listar",
    `chamar:${F2}`,
    `logs:${F2}`,
  ]);
  for (const p of m.posts) {
    assertEquals(p.workflow, WORKFLOW_DAS_FUNCTIONS);
    assertEquals(p.ref, RAMO);
    assertEquals(p.inputs.projeto, PROJETO);
    assertEquals(p.inputs.expected_sha, TOPO);
    // o verify_jwt nunca vai ao workflow: o config.toml do commit decide
    assertEquals(Object.keys(p.inputs).sort(), [
      "expected_sha",
      "functions",
      "projeto",
    ]);
  }
  // a prova usa o verify_jwt do config.toml da release
  assertEquals(
    m.chamadas.map((c) => [c.funcao, c.verifyJwt]),
    [
      [F1, true],
      [F2, false],
    ],
  );
  const ds = diario.estado().lojas[REF].disparos;
  assertEquals(
    ds.map((d) => [d.etapa, d.inputs.functions, d.resultado.estado]),
    [
      [ETAPA_DAS_FUNCTIONS, F1, "SUCESSO"],
      [ETAPA_DAS_FUNCTIONS, F2, "SUCESSO"],
    ],
  );
  assertEquals(
    r.passos.filter((p) => p.etapa === "prova-de-boot").map((p) => p.function),
    [F1, F2],
  );
  diario.fechar();
});

Deno.test("nenhuma function no fecho: pula — nenhum disparo, nenhuma chamada, PRONTA", async () => {
  const m = mundo();
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.posts, []);
  assertEquals(m.chamadas, []);
  diario.fechar();
});

Deno.test("banco NÃO pronto: nenhuma function é publicada", async () => {
  // migration da release fora do ledger e de qualquer lote: o banco não fica pronto
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    migrations: [ARQ0, "20269990000000_solta.sql"],
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "BANCO_NAO_PRONTO");
  assertEquals(m.posts, []);
  assertEquals(m.chamadas, []);
  diario.fechar();
});

Deno.test("boot error nos logs da 1ª: PARADA BOOT com a function e o comando de volta — a 2ª nunca é publicada", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    logs: (nome) =>
      nome === F1
        ? [
            {
              quando: T0 + 60_000,
              mensagem: "boot error: worker failed to boot",
            },
          ]
        : [],
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "BOOT");
  assertEquals(r.function, F1);
  assertEquals(r.evidencia.logs, ["boot error: worker failed to boot"]);
  assertEquals(m.publicadas(), [F1]);
  // o comando de volta vem pronto, e nada dele foi executado
  assertEquals(r.comandoDeVolta.disparo.inputs.expected_sha, ANTERIOR);
  assertEquals(r.comandoDeVolta.disparo.inputs.functions, F1);
  assertEquals(
    m.posts.filter((p) => p.inputs.expected_sha === ANTERIOR),
    [],
  );
  diario.fechar();
});

Deno.test("5xx na chamada inofensiva: PARADA BOOT, sem a 2ª", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    resposta: (nome) =>
      nome === F1
        ? {
            status: 503,
            headers: new Map(),
            corpo: JSON.stringify({
              code: "BOOT_ERROR",
              message: "Function failed to start",
            }),
          }
        : null,
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.motivo, "BOOT");
  assertEquals(r.function, F1);
  assertEquals(r.evidencia.status, 503);
  assertEquals(m.publicadas(), [F1]);
  diario.fechar();
});

Deno.test("404 do gateway na chamada: PARADA GATEWAY, sem a 2ª", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    resposta: () => ({
      status: 404,
      headers: new Map([["content-type", "application/json"]]),
      corpo: JSON.stringify({
        code: "NOT_FOUND",
        message: "Requested function was not found",
      }),
    }),
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "GATEWAY");
  assertEquals(m.publicadas(), [F1]);
  assert(r.comandoDeVolta);
  diario.fechar();
});

Deno.test("verify_jwt no ar diferente do config.toml: PARADA VERIFY_JWT antes da prova, sem a 2ª", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    vivo: { [F1]: false },
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "VERIFY_JWT");
  assertEquals(r.function, F1);
  assertEquals(r.evidencia, { noAr: false, configToml: true });
  assertEquals(m.chamadas, []);
  assertEquals(m.publicadas(), [F1]);
  diario.fechar();
});

Deno.test("function sem bloco no config.toml: verify_jwt = true (o padrão do Supabase), no ar e na prova", async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS, config: "" }) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(
    m.chamadas.map((c) => c.verifyJwt),
    [true, true],
  );
  diario.fechar();
});

Deno.test("publicação que FALHOU: PARA sem prova e sem a 2ª — e a próxima execução PARA em FALHA_ANTERIOR", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    publicar: (n) => (n === F1 ? "failure" : "success"),
  });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_FALHOU");
  assertEquals(r.function, F1);
  assert(r.comandoDeVolta, "o run pode ter publicado antes de falhar");
  assertEquals(m.chamadas, []);
  assertEquals(m.publicadas(), [F1]);
  diario.fechar();
  const { diario: d2 } = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2 });
  assertEquals(r2.motivo, "FALHA_ANTERIOR");
  assertEquals(m.publicadas(), [F1]);
  d2.fechar();
});

Deno.test("retomada com publicação EM VOO: espera o MESMO run, prova a function e segue para a próxima", async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
  const { diario, dir } = diarioEm(m);
  // a execução anterior caiu depois do dispatch da F1: o run existe e o diário o tem
  const disparo = {
    workflow: WORKFLOW_DAS_FUNCTIONS,
    ref: RAMO,
    inputs: { projeto: PROJETO, functions: F1, expected_sha: TOPO },
  };
  const id = diario.anotarDisparo(REF, { etapa: ETAPA_DAS_FUNCTIONS, disparo });
  const run = m.criarRun(WORKFLOW_DAS_FUNCTIONS, disparo.inputs);
  diario.anotarRun(id, run.databaseId);
  diario.fechar();

  const { diario: d2 } = diarioEm(m, dir);
  const r = await rodar(m, { diario: d2 });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  // a F1 não foi disparada de novo: esperou o run que já existia e o provou
  assertEquals(m.publicadas(), [F2]);
  assert(m.lidos.includes(run.databaseId));
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1, F2],
  );
  const ds = d2.estado().lojas[REF].disparos;
  assertEquals(
    ds.map((d) => [
      d.inputs.functions,
      d.runId === run.databaseId || d.inputs.functions === F2,
      d.resultado.estado,
    ]),
    [
      [F1, true, "SUCESSO"],
      [F2, true, "SUCESSO"],
    ],
  );
  d2.fechar();
});

Deno.test("antes de qualquer disparo: function sem prova de boot (auth-send-email), fora do canal ou topo diferente → PARADA", async () => {
  // auth-send-email: publicável, mas sem chamada inofensiva — a frota não a publica sozinha
  const a = mundo();
  const { diario: da } = diarioEm(a);
  const ra = await rodar(a, { diario: da, functions: [F1, "auth-send-email"] });
  assertEquals(ra.estado, "PARADA");
  assertEquals(ra.motivo, "SEM_PROVA_DE_BOOT");
  assertEquals(ra.function, "auth-send-email");
  assertEquals(a.posts, []);
  da.fechar();
  // fora do canal: o workflow recusaria
  const b = mundo();
  const { diario: db } = diarioEm(b);
  const rb = await rodar(b, {
    diario: db,
    functions: [F1],
    canal: { ...CANAL, functionsPublicaveis: [F2] },
  });
  assertEquals(rb.motivo, "FORA_DO_CANAL");
  assertEquals(b.posts, []);
  db.fechar();
  // topo do ramo com functions/config diferentes da release
  const c = mundo({ arvoreIgual: false });
  const { diario: dc } = diarioEm(c);
  const rc = await rodar(c, { diario: dc, functions: [F1] });
  assertEquals(rc.motivo, "TOPO_DIFERENTE");
  assertEquals(c.posts, []);
  dc.fechar();
});

Deno.test('uso errado: release sem a lista de functions (esquecer não vira "nenhuma"), ou com function e sem a prova de boot, lança antes de qualquer leitura', async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
  const { diario } = diarioEm(m);
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais: CANAIS,
    deps: m.deps,
  });
  const base = {
    loja: LOJA,
    canal: CANAL,
    deps: m.deps,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ritmo: criarRitmo({ relogio: m.relogio }),
  };
  let e = null;
  try {
    await atualizarBancoDaLoja({
      ...base,
      release: { sha: SHA, canais: CANAIS, contexto },
    });
  } catch (x) {
    e = x;
  }
  assertStringIncludes(String(e?.message), "lista de functions");
  e = null;
  try {
    await atualizarBancoDaLoja({
      ...base,
      release: {
        sha: SHA,
        canais: CANAIS,
        contexto,
        functions: [F1],
        shaAnterior: ANTERIOR,
      },
    });
  } catch (x) {
    e = x;
  }
  assertStringIncludes(String(e?.message), "provaDeBoot");
  assertEquals(m.posts, []);
  assertEquals(m.eventos, []);
  diario.fechar();
});
