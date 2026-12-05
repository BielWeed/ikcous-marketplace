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
  functionsNoAr,
  semVoltaAutomatica,
} from "../scripts/frota/orquestrador/functions.mjs";
import { atualizarBancoDaLoja } from "../scripts/frota/orquestrador/loja.mjs";
import {
  arquivosEsperados,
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

/** O pacote de `nome` no SHA (o que o download do ar devolveria). */
function pacote(arvores, sha, nome) {
  return new Map(
    [...arquivosEsperados(nome, (c) => arvores[sha]?.[c] ?? null)].filter(
      ([, v]) => v !== null,
    ),
  );
}

/**
 * O GitHub, a loja e as functions de mentira. `opcoes`:
 *   arvores      o código por SHA (padrão: arvore());
 *   noArDe       o SHA cujo código a loja tem no ar no começo (padrão
 *                ANTERIOR: a loja terminou a release anterior);
 *   vivoAntes    { nome: verify_jwt } no ar no começo (padrão: o do config do noArDe);
 *   publicar     (nome) → "success" | "failure" (padrão success);
 *   publicaDe    (nome) → o SHA cujo código o run põe no ar (padrão: o do run);
 *   vivo         { nome: verify_jwt } no ar depois de publicar (padrão: o do config);
 *   listarFalha  (n) → a n-ésima leitura da lista de functions lança;
 *   baixarFalha  (nome, n) → o n-ésimo download de `nome` lança;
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
  let listagens = 0;
  const downloads = new Map();
  const iso = (t) => new Date(t).toISOString();
  const vjDe = (sha, nome) =>
    verifyJwtDoConfig(arvores[sha]?.["supabase/config.toml"] ?? "")[nome] ??
    true;
  const vjDoConfig = (nome) => vjDe(SHA, nome);
  /** Põe `nome` no ar com o código do `sha` (versão nova, como um deploy). */
  const porNoAr = (nome, sha, verifyJwt = vjDe(sha, nome)) => {
    const antes = noAr.get(nome);
    noAr.set(nome, {
      slug: nome,
      verify_jwt: verifyJwt,
      version: (antes?.version ?? 0) + 1,
      updated_at: relogio.agora(),
      arquivos: pacote(arvores, sha, nome),
    });
  };
  const noArDe = opcoes.noArDe === undefined ? ANTERIOR : opcoes.noArDe;
  if (noArDe !== null) {
    for (const c of Object.keys(arvores[noArDe])) {
      const nome = /^supabase\/functions\/([^/_][^/]*)\/index\.ts$/.exec(
        c,
      )?.[1];
      if (nome)
        porNoAr(nome, noArDe, opcoes.vivoAntes?.[nome] ?? vjDe(noArDe, nome));
    }
  }

  const terminar = (run) => {
    run.status = "completed";
    run.updatedAt = iso(relogio.agora());
    if (run.workflow !== WORKFLOW_DAS_FUNCTIONS)
      throw new Error(`workflow inesperado: ${run.workflow}`);
    // um run publica a lista inteira ("a,b,c"), como o publicar-functions.yml
    const lista = run.inputs.functions;
    run.conclusion = opcoes.publicar?.(lista) ?? "success";
    if (run.conclusion === "success")
      for (const nome of lista.split(","))
        porNoAr(
          nome,
          opcoes.publicaDe?.(nome) ?? run.headSha,
          opcoes.vivo?.[nome] ?? vjDoConfig(nome),
        );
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
      if (opcoes.listarFalha?.(++listagens))
        throw new Error("Management API: 503");
      return [...noAr.values()].map(
        ({ slug, verify_jwt, version, updated_at }) => ({
          slug,
          verify_jwt,
          version,
          updated_at,
        }),
      );
    },
    baixarFuncao: async (ref, nome) => {
      assertEquals(ref, REF);
      eventos.push(`baixar:${nome}`);
      const n = (downloads.get(nome) ?? 0) + 1;
      downloads.set(nome, n);
      if (opcoes.baixarFalha?.(nome, n))
        throw new Error("functions download falhou");
      const viva = noAr.get(nome);
      if (!viva) throw new Error(`${nome} não existe no ar`);
      return [...viva.arquivos].map(([caminho, conteudo]) => ({
        caminho,
        conteudo,
      }));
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
      if (pedido.funcao === F2) {
        return {
          status: 401,
          headers: new Map([["content-type", "application/json"]]),
          corpo: JSON.stringify({ error: "Assinatura inválida." }),
        };
      }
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
    porNoAr,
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

async function rodar(
  m,
  { diario, functions, canal = CANAL, loja = LOJA } = {},
) {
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
    loja,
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
  // o repositório da frota, explícito: nunca o `origin` nem o padrão do gh
  assertEquals(v.repo, "BielWeed/ikcous-marketplace");
  assertEquals(
    v.linhas[0],
    `git push https://github.com/BielWeed/ikcous-marketplace.git ${ANTERIOR}:refs/heads/${v.disparo.ref}`,
  );
  assertStringIncludes(
    v.linhas[1],
    `gh workflow run ${WORKFLOW_DAS_FUNCTIONS} --repo "BielWeed/ikcous-marketplace" --ref "${v.disparo.ref}"`,
  );
  assert(!v.linhas.join(" ").includes("origin"), v.linhas.join(" | "));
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
    // a loja primeiro: o que ela tem no ar contra o SHA da release
    "listar",
    `baixar:${F1}`,
    `baixar:${F2}`,
    // depois, uma por vez: publica → no ar → o código é o da release → prova
    `publicar:${F1}`,
    "listar",
    `baixar:${F1}`,
    `chamar:${F1}`,
    `logs:${F1}`,
    `publicar:${F2}`,
    "listar",
    `baixar:${F2}`,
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

Deno.test("antes de qualquer disparo: function fora do canal ou topo diferente → PARADA", async () => {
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
  const c = mundo({
    arvoreIgual: false,
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
  });
  const { diario: dc } = diarioEm(c);
  const rc = await rodar(c, { diario: dc });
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

// ------------------------------------------- A1: o anterior é POR LOJA

const VELHO = "4".repeat(40);
/** A loja parou na release N-1: a F2 dela é a de VELHO; N (ANTERIOR) e N+1 (SHA) têm a F2 nova. */
function arvoreComVelho() {
  const a = arvore();
  a[VELHO] = {
    ...a[ANTERIOR],
    [`supabase/functions/${F2}/index.ts`]: "export const f2 = 0;\n",
  };
  return a;
}

Deno.test("A1: loja que não terminou a release N recebe na N+1 a function que mudou SÓ na N (a lista da frota não a tem) — PRONTA só com o código da release no ar", async () => {
  const m = mundo({ arvores: arvoreComVelho(), noArDe: VELHO });
  const { diario } = diarioEm(m);
  // a lista da frota (N → N+1) está vazia: nada mudou entre a N e a N+1
  assertEquals(
    functionsDaRelease({
      sha: SHA,
      shaAnterior: ANTERIOR,
      funcoesDoSha: [F1, F2],
      lerArquivoNoSha: m.deps.lerArquivoNoSha,
    }),
    [],
  );
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  // só a F2 (a que esta loja tem velha); a F1, em dia, não se republica
  assertEquals(m.publicadas(), [F2]);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F2],
  );
  // o que a loja tinha no ar ficou anotado nos passos
  const noAr = r.passos.find((p) => p.etapa === "functions-no-ar");
  assertEquals(noAr.lida, true);
  assertEquals(noAr.aPublicar, [F2]);
  diario.fechar();
});

Deno.test("A1: a lista de functions no ar não se lê no começo — não dá para saber o que a loja tem: publica TODAS as do fecho", async () => {
  const m = mundo({ listarFalha: (n) => n === 1 });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, functions: [] });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [F1, F2]);
  assertEquals(r.passos.find((p) => p.etapa === "functions-no-ar").lida, false);
  diario.fechar();
});

Deno.test("A1: o download de UMA function falha no começo — aquela é publicada (não deu para saber); as em dia não", async () => {
  const m = mundo({ baixarFalha: (nome, n) => nome === F1 && n === 1 });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, functions: [] });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [F1]);
  diario.fechar();
});

Deno.test("A1: o verify_jwt no ar diferente do config.toml da release também republica (só o deploy o aplica)", async () => {
  const m = mundo({ vivoAntes: { [F2]: true } });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, functions: [] });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [F2]);
  diario.fechar();
});

Deno.test("A1: depois de publicar, o código no ar tem de ser o da release — outro código PARA (CODIGO_DIFERENTE), sem prova, com a volta", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    publicaDe: (nome) => (nome === F1 ? ANTERIOR : undefined),
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "CODIGO_DIFERENTE");
  assertEquals(r.function, F1);
  assert(r.comandoDeVolta);
  assertEquals(m.chamadas, []);
  assertEquals(m.publicadas(), [F1]);
  diario.fechar();
});

Deno.test("A1: o download de depois da publicação falha — PARADA LEITURA_FALHOU (sem conferir o código, não há PRONTA)", async () => {
  const m = mundo({
    arvores: arvore({ mudar: MUDA_AS_DUAS }),
    baixarFalha: (nome, n) => nome === F1 && n === 2,
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "LEITURA_FALHOU");
  assertEquals(r.function, F1);
  assertEquals(m.chamadas, []);
  diario.fechar();
});

// ------------------- A2: a trava SEM_PROVA_DE_BOOT vale só para a function sem prova

const SEM_PROVA = "nova-fn";
function comSemProva(a) {
  for (const sha of [SHA, TOPO])
    a[sha] = {
      ...a[sha],
      [`supabase/functions/${SEM_PROVA}/index.ts`]: "export const n = 1;\n",
    };
  return a;
}
const CANAL_COM_SEM_PROVA = {
  ...CANAL,
  functionsPublicaveis: [F1, F2, SEM_PROVA],
};

Deno.test("A2: function sem prova de boot não trava as outras — F1 e F2 publicam e provam; a loja termina PAUSA_POS_CANARIO com ela como manual", async () => {
  const m = mundo({ arvores: comSemProva(arvore({ mudar: MUDA_AS_DUAS })) });
  const { diario, dir } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_COM_SEM_PROVA });
  assertEquals(r.estado, "PAUSA_POS_CANARIO", JSON.stringify(r));
  assertEquals(r.motivo, "SEM_PROVA_DE_BOOT");
  assertEquals(r.manuais, [SEM_PROVA]);
  // as que têm prova saíram, uma por vez, e foram provadas; a sem prova, nunca
  assertEquals(m.publicadas(), [F1, F2]);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1, F2],
  );
  diario.fechar();
  // um humano publica a sem prova (o código da release) e prova à mão:
  // a próxima execução não pausa por ela nem republica as outras
  m.porNoAr(SEM_PROVA, SHA);
  const { diario: d2 } = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2, canal: CANAL_COM_SEM_PROVA });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(m.publicadas(), [F1, F2]);
  d2.fechar();
});

Deno.test("A2: só a function sem prova mudou — nenhum disparo, PAUSA_POS_CANARIO direto", async () => {
  const m = mundo({ arvores: comSemProva(arvore()) });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_COM_SEM_PROVA });
  assertEquals(r.estado, "PAUSA_POS_CANARIO");
  assertEquals(r.manuais, [SEM_PROVA]);
  assertEquals(m.posts, []);
  diario.fechar();
});

// ------------- A3: a retomada confere que o código publicado ainda é o que está no ar

Deno.test("A3: retomada depois de um comandoDeVolta à mão — a version no ar mudou: PARADA FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO, nada se republica", async () => {
  for (const volta of [ANTERIOR, SHA]) {
    // ANTERIOR: a volta pôs o código velho; SHA: republicou o MESMO código
    // (o código confere, mas a âncora não: alguém publicou por cima)
    const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
    const { diario, dir } = diarioEm(m);
    const r = await rodar(m, { diario });
    assertEquals(r.estado, "PRONTA", JSON.stringify(r));
    const ancora = diario.estado().lojas[REF].disparos[0].publicacao;
    assertEquals(ancora.version, m.noAr.get(F1).version);
    diario.fechar();
    m.porNoAr(F1, volta);
    const { diario: d2 } = diarioEm(m, dir);
    const r2 = await rodar(m, { diario: d2 });
    assertEquals(r2.estado, "PARADA", volta);
    assertEquals(r2.motivo, "FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO", volta);
    assertEquals(r2.function, F1);
    assertEquals(r2.evidencia.anotada.version, ancora.version);
    assertEquals(r2.evidencia.noAr.version, ancora.version + 1);
    assertEquals(m.publicadas(), [F1, F2], "nada se republica sozinho");
    d2.fechar();
  }
});

Deno.test("A3: retomada sem nada mudado no ar — não republica, a âncora confere e a prova se refaz: PRONTA", async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
  const { diario, dir } = diarioEm(m);
  assertEquals((await rodar(m, { diario })).estado, "PRONTA");
  diario.fechar();
  const { diario: d2 } = diarioEm(m, dir);
  const r2 = await rodar(m, { diario: d2 });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(m.publicadas(), [F1, F2]);
  assertEquals(
    r2.passos
      .filter((p) => p.etapa === "prova-de-boot")
      .map((p) => [p.function, p.retomada]),
    [
      [F1, true],
      [F2, true],
    ],
  );
  d2.fechar();
});

// ------- R2 (revisão do 2e): function FORA do canal com código velho no ar

const FORA = "fora-fn";
const PROIBIDA = "proibida-fn";
/** `fora-fn` existe nos dois SHAs; `mudar` troca o código dela na release. */
function arvoreComFora({ mudarFora = true, nome = FORA } = {}) {
  const a = arvore();
  a[ANTERIOR] = {
    ...a[ANTERIOR],
    [`supabase/functions/${nome}/index.ts`]: "export const fora = 1;\n",
  };
  const nova = {
    ...a[SHA],
    [`supabase/functions/${nome}/index.ts`]: mudarFora
      ? "export const fora = 2;\n"
      : "export const fora = 1;\n",
  };
  a[SHA] = nova;
  a[TOPO] = nova;
  return a;
}
// o canal não publica a fora-fn (como nenhum canal publica a send-order-whatsapp)
const CANAIS_COM_PROIBIDA = { ...CANAIS, funcoesNaoPublicadas: [PROIBIDA] };

async function rodarCom(
  m,
  { diario, functions = [], canais = CANAIS, deveParar } = {},
) {
  const contexto = await contextoDaRelease({
    sha: SHA,
    politica: { migrationsForaDaRelease: [] },
    canais,
    deps: m.deps,
  });
  return atualizarBancoDaLoja({
    loja: LOJA,
    canal: CANAL,
    release: {
      sha: SHA,
      canais,
      contexto,
      shaAnterior: ANTERIOR,
      functions,
    },
    deps: m.deps,
    provaDeBoot: m.provaDeBoot,
    diario,
    api: m.api,
    lerRun: m.lerRun,
    relogio: m.relogio,
    ritmo: criarRitmo({ relogio: m.relogio }),
    ...(deveParar ? { deveParar } : {}),
  });
}

Deno.test("R2: function fora do canal com o código VELHO no ar — PARADA FORA_DO_CANAL antes de qualquer disparo, mesmo sem ela na lista da frota", async () => {
  const m = mundo({ arvores: arvoreComFora() });
  const { diario } = diarioEm(m);
  const r = await rodarCom(m, { diario });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "FORA_DO_CANAL");
  assertEquals(r.function, FORA);
  assertStringIncludes(r.detalhe, FORA);
  // decisão do dono: nada é publicado, e não há comando de volta (nada saiu)
  assertEquals(m.posts, []);
  assertEquals(r.comandoDeVolta, undefined);
  diario.fechar();
});

Deno.test("R2: verify_jwt no ar diferente do config.toml numa function fora do canal também PARA", async () => {
  const m = mundo({
    arvores: arvoreComFora({ mudarFora: false }),
    vivoAntes: { [FORA]: false },
  });
  const { diario } = diarioEm(m);
  const r = await rodarCom(m, { diario });
  assertEquals(r.motivo, "FORA_DO_CANAL", JSON.stringify(r));
  assertEquals(m.posts, []);
  diario.fechar();
});

Deno.test("R2: function fora do canal EM DIA no ar, ou AUSENTE do ar — não trava: PRONTA", async () => {
  const emDia = mundo({ arvores: arvoreComFora({ mudarFora: false }) });
  const { diario: d1 } = diarioEm(emDia);
  const r1 = await rodarCom(emDia, { diario: d1 });
  assertEquals(r1.estado, "PRONTA", JSON.stringify(r1));
  d1.fechar();
  // ausente do ar (despublicada, como a send-order-whatsapp): nada velho rodando
  const fora = mundo({ arvores: arvoreComFora() });
  fora.noAr.delete(FORA);
  const { diario: d2 } = diarioEm(fora);
  const r2 = await rodarCom(fora, { diario: d2 });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(fora.posts, []);
  d2.fechar();
});

Deno.test("R2: a function de funcoesNaoPublicadas (a send-order-whatsapp) que está no ar com código velho PARA a loja; ausente do ar, não", async () => {
  const velha = mundo({ arvores: arvoreComFora({ nome: PROIBIDA }) });
  const { diario: d1 } = diarioEm(velha);
  const r1 = await rodarCom(velha, { diario: d1, canais: CANAIS_COM_PROIBIDA });
  assertEquals(r1.estado, "PARADA", JSON.stringify(r1));
  assertEquals(r1.motivo, "FORA_DO_CANAL");
  assertEquals(r1.function, PROIBIDA);
  assertEquals(velha.posts, []);
  d1.fechar();
  const ausente = mundo({ arvores: arvoreComFora({ nome: PROIBIDA }) });
  ausente.noAr.delete(PROIBIDA);
  const { diario: d2 } = diarioEm(ausente);
  const r2 = await rodarCom(ausente, {
    diario: d2,
    canais: CANAIS_COM_PROIBIDA,
  });
  assertEquals(r2.estado, "PRONTA", JSON.stringify(r2));
  assertEquals(ausente.posts, []);
  d2.fechar();
});

Deno.test("R2: a lista no ar não se lê no começo — publica as do canal, e a fora do canal velha ainda PARA no fim (nunca PRONTA com ela velha)", async () => {
  const m = mundo({
    arvores: arvoreComFora(),
    listarFalha: (n) => n === 1,
  });
  const { diario } = diarioEm(m);
  const r = await rodarCom(m, { diario });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "FORA_DO_CANAL");
  assertEquals(r.function, FORA);
  // as do canal saíram (não dava para saber o que a loja tinha), a fora nunca
  assertEquals(m.publicadas(), [F1, F2]);
  diario.fechar();
});

Deno.test("R2: o download da function fora do canal falha — não dá para saber: PARADA LEITURA_FALHOU, nunca PRONTA", async () => {
  const m = mundo({
    arvores: arvoreComFora({ mudarFora: false }),
    baixarFalha: (nome) => nome === FORA,
  });
  const { diario } = diarioEm(m);
  const r = await rodarCom(m, { diario });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "LEITURA_FALHOU");
  assertEquals(r.function, FORA);
  diario.fechar();
});

Deno.test("frota parou depois da 1ª function: a 1ª termina publicada e provada; a 2ª não sai — PARADA FROTA_PAROU sem comando de volta (nada dela foi publicado)", async () => {
  const m = mundo({ arvores: arvore({ mudar: MUDA_AS_DUAS }) });
  const { diario } = diarioEm(m);
  const r = await rodarCom(m, {
    diario,
    deveParar: () => m.posts.length > 0,
  });
  assertEquals(r.estado, "PARADA", JSON.stringify(r));
  assertEquals(r.motivo, "FROTA_PAROU");
  assertEquals(r.function, F2);
  assertEquals(r.comandoDeVolta, undefined);
  assertEquals(m.publicadas(), [F1]);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1],
  );
  diario.fechar();
});

// ------------------------------------------------------- em lote (01/12)
// tarefa 4 do PLANO-E1-01-12: na loja comum, as functions com prova de boot
// que não são do login saem num disparo só ("a,b,c"); no canário (e na loja
// sem a marca), uma por disparo, como sempre.

const F3 = "calculate-shipping";
const LOGIN = "send-otp-email";
const MANUAL = "sem-prova-de-boot";
const idx = (n) => `supabase/functions/${n}/index.ts`;

/** Três functions que mudam (F1 pelo _shared), e opcionalmente a do login e uma sem prova. */
function arvoreDeTres({ comLogin = false, comManual = false } = {}) {
  const base = {
    "supabase/config.toml": CONFIG,
    [idx(F1)]: 'import { x } from "../_shared/a.ts";\nexport const f1 = x;\n',
    [idx(F2)]: "export const f2 = 1;\n",
    [idx(F3)]: "export const f3 = 1;\n",
    "supabase/functions/_shared/a.ts": "export const x = 1;\n",
    ...(comLogin ? { [idx(LOGIN)]: "export const otp = 1;\n" } : {}),
    ...(comManual ? { [idx(MANUAL)]: "export const m = 1;\n" } : {}),
  };
  const nova = {
    ...base,
    "supabase/functions/_shared/a.ts": "export const x = 2;\n",
    [idx(F2)]: "export const f2 = 2;\n",
    [idx(F3)]: "export const f3 = 2;\n",
    ...(comLogin ? { [idx(LOGIN)]: "export const otp = 2;\n" } : {}),
    ...(comManual ? { [idx(MANUAL)]: "export const m = 2;\n" } : {}),
  };
  return { [ANTERIOR]: base, [SHA]: nova, [TOPO]: nova };
}
const CANAL_DE_TRES = {
  ...CANAL,
  functionsPublicaveis: [F1, F2, F3, LOGIN, MANUAL, "auth-send-email"],
};
const COMUM = { ...LOJA, canario: false };
const CANARIO = { ...LOJA, canario: true };
const LISTA = `${F1},${F2},${F3}`;
/** A validação do send-otp-email ao corpo quebrado. */
const respostaDoLogin = (nome) =>
  nome === LOGIN
    ? {
        status: 400,
        headers: new Map([["content-type", "application/json"]]),
        corpo: JSON.stringify({ ok: false, motivo: "pedido_invalido" }),
      }
    : null;

Deno.test("loja COMUM: UM disparo com as 3 functions na ordem de comProva ('a,b,c') → uma listagem → código e prova de cada uma, em ordem → PRONTA", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [LISTA]);
  assertEquals(m.eventos, [
    "listar",
    `baixar:${F1}`,
    `baixar:${F2}`,
    `baixar:${F3}`,
    `publicar:${LISTA}`,
    "listar",
    `baixar:${F1}`,
    `chamar:${F1}`,
    `logs:${F1}`,
    `baixar:${F2}`,
    `chamar:${F2}`,
    `logs:${F2}`,
    `baixar:${F3}`,
    `chamar:${F3}`,
    `logs:${F3}`,
  ]);
  assertEquals(m.posts[0].inputs, {
    projeto: PROJETO,
    functions: LISTA,
    expected_sha: TOPO,
  });
  // um disparo no diário, com a âncora de CADA function
  const ds = diario.estado().lojas[REF].disparos;
  assertEquals(ds.length, 1);
  assertEquals(ds[0].resultado.estado, "SUCESSO");
  assertEquals(Object.keys(ds[0].publicacoes).sort(), [F1, F2, F3].sort());
  assertEquals(
    r.passos.filter((p) => p.etapa === "prova-de-boot").map((p) => p.function),
    [F1, F2, F3],
  );
  diario.fechar();
});

Deno.test("CANÁRIO: as mesmas 3 functions saem em 3 disparos, uma por vez (o ritmo da loja comum cai de 3 para 1)", async () => {
  for (const loja of [CANARIO, LOJA]) {
    const m = mundo({ arvores: arvoreDeTres() });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja });
    assertEquals(r.estado, "PRONTA", JSON.stringify(r));
    // canário, ou loja sem a marca (o lado seguro): uma por disparo
    assertEquals(m.publicadas(), [F1, F2, F3], JSON.stringify(loja));
    diario.fechar();
  }
});

Deno.test("loja comum, o run do LOTE falha: PARA sem prova nenhuma, e a volta republica as 3 (a lista inteira)", async () => {
  const m = mundo({
    arvores: arvoreDeTres(),
    publicar: (lista) => (lista === LISTA ? "failure" : "success"),
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "RUN_FALHOU");
  assertEquals(r.function, LISTA);
  assertEquals(r.comandoDeVolta.disparo.inputs.functions, LISTA);
  assertEquals(r.comandoDeVolta.disparo.inputs.expected_sha, ANTERIOR);
  assertStringIncludes(r.comandoDeVolta.linhas[1], `-f "functions=${LISTA}"`);
  assertEquals(m.chamadas, []);
  assertEquals(m.publicadas(), [LISTA]);
  diario.fechar();
});

Deno.test("loja comum, a prova de boot da 2ª falha: PARA nela, a 3ª nunca é provada, e a volta é da LISTA inteira (as 3 saíram juntas)", async () => {
  const m = mundo({
    arvores: arvoreDeTres(),
    logs: (nome) =>
      nome === F2
        ? [{ quando: T0 + 60_000, mensagem: "boot error: worker failed" }]
        : [],
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "BOOT");
  assertEquals(r.function, F2);
  assertEquals(r.comandoDeVolta.disparo.inputs.functions, LISTA);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1, F2],
  );
  assertEquals(m.publicadas(), [LISTA]);
  // nada da volta foi executado
  assertEquals(
    m.posts.filter((p) => p.inputs.expected_sha === ANTERIOR),
    [],
  );
  diario.fechar();
});

Deno.test("loja comum, retomada com o diário do LOTE em SUCESSO: 0 disparos — só confere a âncora, o código e prova de novo", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const { diario, dir } = diarioEm(m);
  assertEquals(
    (await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM })).estado,
    "PRONTA",
  );
  diario.fechar();
  const { diario: d2 } = diarioEm(m, dir);
  const r = await rodar(m, { diario: d2, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [LISTA], "nenhum disparo novo");
  assertEquals(
    r.passos
      .filter((p) => p.etapa === "prova-de-boot")
      .map((p) => [p.function, p.retomada]),
    [
      [F1, true],
      [F2, true],
      [F3, true],
    ],
  );
  d2.fechar();
});

Deno.test("loja comum, retomada: o run do lote terminou SUCESSO mas a execução caiu antes das âncoras — 0 disparos, as âncoras se anotam agora", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const { diario, dir } = diarioEm(m);
  const disparo = {
    workflow: WORKFLOW_DAS_FUNCTIONS,
    ref: RAMO,
    inputs: { projeto: PROJETO, functions: LISTA, expected_sha: TOPO },
  };
  const id = diario.anotarDisparo(REF, { etapa: ETAPA_DAS_FUNCTIONS, disparo });
  const run = m.criarRun(WORKFLOW_DAS_FUNCTIONS, disparo.inputs);
  diario.anotarRun(id, run.databaseId);
  for (const n of [F1, F2, F3]) m.porNoAr(n, TOPO);
  run.status = "completed";
  run.conclusion = "success";
  diario.anotarFim(id, { estado: "SUCESSO" });
  diario.fechar();
  const { diario: d2 } = diarioEm(m, dir);
  const r = await rodar(m, { diario: d2, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.posts, []);
  assertEquals(
    Object.keys(d2.estado().lojas[REF].disparos[0].publicacoes).sort(),
    [F1, F2, F3].sort(),
  );
  d2.fechar();
});

Deno.test("loja comum, retomada: UMA function do lote mudou no ar depois da publicação — PARA nela, com a volta da lista", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const { diario, dir } = diarioEm(m);
  await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  diario.fechar();
  // alguém publicou a F2 por cima (o mesmo código, versão nova)
  m.porNoAr(F2, SHA);
  const { diario: d2 } = diarioEm(m, dir);
  const r = await rodar(m, { diario: d2, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO");
  assertEquals(r.function, F2);
  assertEquals(r.comandoDeVolta.disparo.inputs.functions, LISTA);
  assertEquals(m.publicadas(), [LISTA]);
  d2.fechar();
});

Deno.test("loja comum: a do LOGIN fica fora do lote (um disparo só dela, depois), e a sem prova de boot nunca sai (PAUSA_POS_CANARIO)", async () => {
  const m = mundo({
    arvores: arvoreDeTres({ comLogin: true, comManual: true }),
    resposta: respostaDoLogin,
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(m.publicadas(), [LISTA, LOGIN]);
  assertEquals(r.estado, "PAUSA_POS_CANARIO", JSON.stringify(r));
  assertEquals(r.manuais, [MANUAL]);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1, F2, F3, LOGIN],
  );
  diario.fechar();
});

// ------------------------------------------------------- R3 (01/12)
// tarefa 5 do PLANO-E1-01-12: a volta republica a partir do SHA anterior DA
// FROTA — só é volta de verdade na loja que servia esse SHA. Nas outras, o
// texto diz que não há volta automática e onde está o registro "antes".

const OUTRO_SHA = "5".repeat(40);
const bootDaF2 = (nome) =>
  nome === F2
    ? [{ quando: T0 + 60_000, mensagem: "boot error: worker failed" }]
    : [];

Deno.test("R3: loja no SHA anterior da frota — o comando de volta é IGUAL, byte a byte, ao de comandoDeVolta (lote e uma por vez)", async () => {
  for (const [loja, funcao] of [
    [COMUM, LISTA],
    [CANARIO, F2],
  ]) {
    const m = mundo({ arvores: arvoreDeTres(), logs: bootDaF2 });
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja });
    assertEquals(r.motivo, "BOOT");
    assertEquals(
      JSON.stringify(r.comandoDeVolta),
      JSON.stringify(
        comandoDeVolta({ shaAnterior: ANTERIOR, projeto: PROJETO, funcao }),
      ),
    );
    diario.fechar();
  }
});

// (a loja que serve 0 ou 2 SHAs nem chega às functions: o portão dá a base
// como indefinida e o banco não fica pronto)
Deno.test("R3: loja que NÃO estava no SHA anterior (servia outro): sem volta automática — o texto aponta o run da publicação, que registrou o que estava no ar ANTES", async () => {
  for (const shasServidos of [[OUTRO_SHA]]) {
    const m = mundo({ arvores: arvoreDeTres(), logs: bootDaF2 });
    const { diario } = diarioEm(m);
    const r = await rodar(m, {
      diario,
      canal: CANAL_DE_TRES,
      loja: { ...COMUM, shasServidos },
    });
    assertEquals(r.motivo, "BOOT");
    assertEquals(r.function, F2);
    const v = r.comandoDeVolta;
    assertEquals(v.semVolta, true, JSON.stringify(shasServidos));
    assertEquals(v.disparo, null);
    const texto = v.linhas.join("\n");
    assertStringIncludes(texto, "sem volta automática");
    assertStringIncludes(texto, ANTERIOR);
    assertStringIncludes(texto, LISTA);
    // o run que publicou é o que tem o registro "antes"
    const run = m.runs[0].databaseId;
    assertEquals(v.runs, [run]);
    assertStringIncludes(texto, `run ${run}`);
    assertStringIncludes(
      texto,
      `gh run view ${run} --repo "BielWeed/ikcous-marketplace"`,
    );
    // nada que republique sozinho: nenhum push de ramo, nenhum disparo
    assert(!texto.includes("gh workflow run"), texto);
    assert(!texto.includes("git push"), texto);
    diario.fechar();
  }
});

Deno.test("R3: o run do lote FALHOU numa loja fora do SHA anterior — sem volta automática, com o id do run que falhou", async () => {
  const m = mundo({
    arvores: arvoreDeTres(),
    publicar: (lista) => (lista === LISTA ? "failure" : "success"),
  });
  const { diario } = diarioEm(m);
  const r = await rodar(m, {
    diario,
    canal: CANAL_DE_TRES,
    loja: { ...COMUM, shasServidos: [OUTRO_SHA] },
  });
  assertEquals(r.motivo, "RUN_FALHOU");
  assertEquals(r.comandoDeVolta.semVolta, true);
  assertEquals(r.comandoDeVolta.runs, [m.runs[0].databaseId]);
  diario.fechar();
});

Deno.test("R3: na retomada (function mudou no ar) numa loja fora do SHA anterior — o run apontado é o da publicação ANTERIOR, do diário", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const loja = { ...COMUM, shasServidos: [OUTRO_SHA] };
  const { diario, dir } = diarioEm(m);
  await rodar(m, { diario, canal: CANAL_DE_TRES, loja });
  diario.fechar();
  m.porNoAr(F2, SHA);
  const { diario: d2 } = diarioEm(m, dir);
  const r = await rodar(m, { diario: d2, canal: CANAL_DE_TRES, loja });
  assertEquals(r.motivo, "FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO");
  assertEquals(r.comandoDeVolta.semVolta, true);
  assertEquals(r.comandoDeVolta.runs, [m.runs[0].databaseId]);
  d2.fechar();
});

Deno.test("R3: semVoltaAutomatica sem id de run (o dispatch não devolveu) — manda achar o run no Actions; ids repetidos ou inválidos saem", () => {
  const sem = semVoltaAutomatica({
    ref: REF,
    shaAnterior: ANTERIOR,
    shasServidos: [ANTERIOR, OUTRO_SHA],
    funcoes: LISTA,
    runs: [null, undefined, 0],
  });
  assertEquals(sem.runs, []);
  assertEquals(sem.disparo, null);
  assertEquals(sem.linhas.length, 2);
  assertStringIncludes(sem.linhas[1], "não tem id");
  assertStringIncludes(sem.linhas[0], OUTRO_SHA);
  const com = semVoltaAutomatica({
    ref: REF,
    shaAnterior: ANTERIOR,
    shasServidos: [OUTRO_SHA],
    funcoes: F1,
    runs: [7001, 7001, 7002],
  });
  assertEquals(com.runs, [7001, 7002]);
  assertEquals(com.linhas.length, 4);
});

Deno.test("prova SEM leitura de logs (decisão da hub, 01/12): a loja publica e prova pela resposta da chamada — nenhum log é lido, PRONTA", async () => {
  const m = mundo({ arvores: arvoreDeTres() });
  const { lerLogs: _semLogs, ...soAChamada } = m.provaDeBoot;
  m.provaDeBoot = soAChamada;
  const { diario } = diarioEm(m);
  const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
  assertEquals(r.estado, "PRONTA", JSON.stringify(r));
  assertEquals(m.publicadas(), [LISTA]);
  assertEquals(
    m.chamadas.map((c) => c.funcao),
    [F1, F2, F3],
  );
  assert(!m.eventos.some((e) => e.startsWith("logs:")), m.eventos.join(" "));
  diario.fechar();
});

// ------------- achado 3 (01/12): a auth-send-email sem o segredo não "sobe"

const AUTH = "auth-send-email";
/** A auth-send-email muda na release (o resto, igual). */
function arvoreDoHook() {
  const base = {
    "supabase/config.toml": `${CONFIG}\n[functions."${AUTH}"]\nverify_jwt = false\n`,
    [idx(F1)]: 'import { x } from "../_shared/a.ts";\nexport const f1 = x;\n',
    [idx(F2)]: "export const f2 = 1;\n",
    "supabase/functions/_shared/a.ts": "export const x = 1;\n",
    [idx(AUTH)]: "export const hook = 1;\n",
  };
  const nova = { ...base, [idx(AUTH)]: "export const hook = 2;\n" };
  return { [ANTERIOR]: base, [SHA]: nova, [TOPO]: nova };
}
/** O 500 PRÓPRIO do hook à chamada inofensiva (com ou sem o segredo, igual). */
const respostaDoHook = (nome) =>
  nome === AUTH
    ? {
        status: 500,
        headers: new Map([["content-type", "application/json"]]),
        corpo: JSON.stringify({
          error: { http_code: 500, message: "Tente de novo." },
        }),
      }
    : null;

Deno.test("achado 3: a auth-send-email publicada numa loja SEM o SEND_EMAIL_HOOK_SECRET — PARADA SEGREDO_AUSENTE com o comando de volta (nunca PRONTA); com o segredo, PRONTA; sem ler a lista, SEGREDOS_NAO_LIDOS", async () => {
  const casos = [
    [["SUPABASE_URL"], "PARADA", "SEGREDO_AUSENTE"],
    [["SEND_EMAIL_HOOK_SECRET", "SUPABASE_URL"], "PRONTA", undefined],
    [null, "PARADA", "SEGREDOS_NAO_LIDOS"],
  ];
  for (const [nomes, estado, motivo] of casos) {
    const m = mundo({ arvores: arvoreDoHook(), resposta: respostaDoHook });
    const pedidos = [];
    const { lerLogs: _semLogs, ...soAChamada } = m.provaDeBoot;
    m.provaDeBoot = {
      ...soAChamada,
      ...(nomes
        ? {
            listarSegredos: async (pedido) => {
              pedidos.push(pedido);
              return nomes;
            },
          }
        : {}),
    };
    const { diario } = diarioEm(m);
    const r = await rodar(m, { diario, canal: CANAL_DE_TRES, loja: COMUM });
    const onde = JSON.stringify(nomes);
    assertEquals(r.estado, estado, `${onde}: ${JSON.stringify(r)}`);
    assertEquals(m.publicadas(), [AUTH], onde);
    if (nomes) assertEquals(pedidos, [{ ref: REF }], onde);
    if (motivo) {
      assertEquals(r.motivo, motivo, onde);
      assertEquals(r.function, AUTH, onde);
      assert(r.comandoDeVolta, `${onde}: a volta da function`);
    }
    diario.fechar();
  }
});

// ====================================================================
// T54-A: functionsNoAr paralelo (teto 4) + cache de arquivosEsperados
// ====================================================================

const esperarMs = (ms) => new Promise((r) => setTimeout(r, ms));

Deno.test("T54-A functionsNoAr: baixa até 4 functions em paralelo respeitando teto, mantém ordem exata de nomes em porNome e nunca pula function inalterada", async () => {
  const nomes = ["fn-1", "fn-2", "fn-3", "fn-4", "fn-5", "fn-6", "fn-7"];
  const arquivos = {};
  for (const n of nomes) {
    arquivos[`supabase/functions/${n}/index.ts`] = `export const f = "${n}";\n`;
  }
  const atrasos = {
    "fn-1": 60,
    "fn-2": 35,
    "fn-5": 5,
    "fn-6": 15,
    "fn-7": 20,
  };
  let emVoo = 0;
  let maxEmVoo = 0;
  const baixadas = [];

  const deps = {
    lerArquivoNoSha: (_sha, c) => arquivos[c] ?? null,
    listarFuncoes: async () => [
      { slug: "fn-1", verify_jwt: true },
      { slug: "fn-2", verify_jwt: true },
      // fn-3 ausente do ar
      { slug: "fn-4", verify_jwt: false }, // verify_jwt divergente
      { slug: "fn-5", verify_jwt: true },
      { slug: "fn-6", verify_jwt: true },
      { slug: "fn-7", verify_jwt: true },
    ],
    baixarFuncao: async (_ref, nome) => {
      baixadas.push(nome);
      emVoo++;
      maxEmVoo = Math.max(maxEmVoo, emVoo);
      try {
        await esperarMs(atrasos[nome] ?? 10);
        if (nome === "fn-2") throw new Error("timeout na rede fn-2");
        const conteudo =
          nome === "fn-5"
            ? 'export const f = "drift";\n'
            : arquivos[`supabase/functions/${nome}/index.ts`];
        return [{ caminho: `supabase/functions/${nome}/index.ts`, conteudo }];
      } finally {
        emVoo--;
      }
    },
  };

  const res = await functionsNoAr({
    ref: REF,
    nomes,
    sha: SHA,
    verifyJwt: {},
    deps,
  });

  assertEquals(res.lida, true);
  assertEquals(
    maxEmVoo,
    4,
    "deve rodar em paralelo (>1) respeitando exatamente o teto 4",
  );
  // Todas as 5 functions vivas com verify_jwt ok foram baixadas (nenhuma pulada)
  assertEquals([...baixadas].sort(), ["fn-1", "fn-2", "fn-5", "fn-6", "fn-7"]);
  // Ordem das chaves no Map é EXATAMENTE a ordem de `nomes`, mesmo fn-5 terminando antes de fn-1
  assertEquals([...res.porNome.keys()], nomes);
  assertEquals(res.porNome.get("fn-1"), { estado: "EM_DIA", detalhe: "" });
  assertEquals(res.porNome.get("fn-2").estado, "NAO_LIDA");
  assertStringIncludes(res.porNome.get("fn-2").detalhe, "timeout na rede fn-2");
  assertEquals(res.porNome.get("fn-3"), {
    estado: "AUSENTE",
    detalhe: "não está no ar",
  });
  assertEquals(res.porNome.get("fn-4").estado, "VERIFY_JWT");
  assertEquals(res.porNome.get("fn-5").estado, "CODIGO");
  assertEquals(res.porNome.get("fn-6"), { estado: "EM_DIA", detalhe: "" });
  assertEquals(res.porNome.get("fn-7"), { estado: "EM_DIA", detalhe: "" });

  // Entrada vazia
  const vazia = await functionsNoAr({
    ref: REF,
    nomes: [],
    sha: SHA,
    verifyJwt: {},
    deps,
  });
  assertEquals(vazia.lida, true);
  assertEquals(vazia.porNome.size, 0);
});

Deno.test("T54-A functionsNoAr: cacheia arquivosEsperados entre múltiplas lojas com o mesmo lerArquivoNoSha e isola 100% leitores distintos", async () => {
  const baseArquivos = {
    "supabase/functions/fn-1/index.ts":
      'import { a } from "../_shared/a.ts";\nexport const f = a;\n',
    "supabase/functions/_shared/a.ts": "export const a = 1;\n",
  };
  let leiturasA = 0;
  const lerA = (_sha, c) => {
    leiturasA++;
    return baseArquivos[c] ?? null;
  };
  const montarDeps = (lerArquivoNoSha) => ({
    lerArquivoNoSha,
    listarFuncoes: async () => [{ slug: "fn-1", verify_jwt: true }],
    baixarFuncao: async () => [
      {
        caminho: "supabase/functions/fn-1/index.ts",
        conteudo: baseArquivos["supabase/functions/fn-1/index.ts"],
      },
      {
        caminho: "supabase/functions/_shared/a.ts",
        conteudo: baseArquivos["supabase/functions/_shared/a.ts"],
      },
    ],
  });

  const depsA = montarDeps(lerA);
  for (const ref of [
    "aaaaaaaaaaaaaaaaaaaa",
    "bbbbbbbbbbbbbbbbbbbb",
    "cccccccccccccccccccc",
  ]) {
    const r = await functionsNoAr({
      ref,
      nomes: ["fn-1"],
      sha: SHA,
      verifyJwt: {},
      deps: depsA,
    });
    assertEquals(r.lida, true);
    assertEquals(r.porNome.get("fn-1").estado, "EM_DIA");
  }
  // 2 arquivos (index.ts + _shared/a.ts) lidos 1 vez só para as 3 lojas!
  assertEquals(leiturasA, 2);

  // Leitor distinto no MESMO sha: totalmente isolado (lê de novo e detecta diferença)
  let leiturasB = 0;
  const lerB = (_sha, c) => {
    leiturasB++;
    if (c === "supabase/functions/_shared/a.ts")
      return "export const a = 99;\n";
    return baseArquivos[c] ?? null;
  };
  const rB = await functionsNoAr({
    ref: "aaaaaaaaaaaaaaaaaaaa",
    nomes: ["fn-1"],
    sha: SHA,
    verifyJwt: {},
    deps: montarDeps(lerB),
  });
  assertEquals(leiturasB, 2);
  assertEquals(rB.porNome.get("fn-1").estado, "CODIGO");
});
