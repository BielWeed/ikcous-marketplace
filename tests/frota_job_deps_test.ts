// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/deps-do-job.mjs — as dependências que o
 * programa do job (frota-no-job, T6v) injeta no `atualizarFrota` e na
 * evidência (E2 T6r, SPEC-T6-FROTA-NO-JOB-01-12 + REDESENHO B4).
 *
 * O QUE ESTES TESTES MEDEM (relógio, gh, CLI do Supabase e api, todos dublês;
 * nenhuma rede, nenhum token de verdade, nenhum processo filho):
 *  - o job NÃO tem Vercel e NÃO promove: `promover`, `inventariar`,
 *    `conferirFrota` e `vercelApi` LANÇAM (NAO_NO_JOB) e nenhum gh/CLI é
 *    tocado; montar as dependências sem o CLI da Vercel no PATH não lança (a
 *    nota do planejador: fábrica preguiçosa do executor Vercel);
 *  - `migrationList`, `listarFuncoes`, `baixarFuncao` e `listarSegredos`
 *    rodam o CLI com o ambiente de CHAVES EXATAS {HOME, PATH,
 *    SUPABASE_ACCESS_TOKEN}, mesmo que o chamador peça outro (o `token` do
 *    baixarFuncao) e mesmo com GH_TOKEN e o segredo da org no ambiente do
 *    processo; o token passa pela régua da T3 (`/^[\x21-\x7e]{8,}$/`) ANTES de
 *    qualquer chamada e nunca é ecoado (nem no erro do CLI);
 *  - `listarRuns`/`logDoRun` são os da evidência combinada, e `runsDoLivro`
 *    vem SÓ da proveniência do artefato restaurado (as duas portas do
 *    `fonteNoLivro:false`), nunca de variável de ambiente nem de opção;
 *  - a fonte da evidência nasce na montagem, ANTES do primeiro `registrar`:
 *    o run virtual que o próprio job registra depois não é "restaurado";
 *  - TODA chamada gh do job passa pelo orçamento: o `rodarGh` embrulhado (que
 *    a evidência, o topo e o resto usam) e a `api` embrulhada.
 */
import os from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { REPO_DA_FROTA } from "../scripts/frota/orquestrador/esperar.mjs";
import {
  CHAVES_DO_AMBIENTE_DO_CLI,
  NAO_NO_JOB,
  ambienteDasLeiturasDoCli,
  dependenciasDoJob,
  runsDoLivroDaProveniencia,
} from "../scripts/frota/orquestrador/job/deps-do-job.mjs";
import {
  MOTIVO_DO_ORCAMENTO,
  criarOrcamentoDaApi,
} from "../scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs";
import {
  ARQUIVO_DO_LIVRO,
  criarLivro,
} from "../scripts/frota/orquestrador/livro.mjs";

const SHA = "a".repeat(40);
const REF = "abcdefghijklmnopqrst";
const CONFERIR = "conferir-banco-da-loja.yml";
const APLICAR = "aplicar-migrations.yml";
const T0 = Date.parse("2026-12-01T12:00:00Z");
const MIN = 60_000;
const HORA = 3_600_000;
/** Token de mentira (a régua é de formato: ASCII visível, 8 ou mais). */
const TOKEN = "token-da-org-de-teste-0001";
/** O ambiente do job: tem de sobrar coisa que NÃO pode chegar ao filho. */
const BASE = Object.freeze({
  PATH: "/usr/local/bin:/usr/bin",
  HOME: "/home/runner",
  GH_TOKEN: "gh-falso-do-teste-0002",
  SUPABASE_ACCESS_TOKEN_LOJAS: "outro-token-falso-0003",
  SUPABASE_ACCESS_TOKEN: "token-velho-do-ambiente-0004",
  AWS_SECRET_ACCESS_KEY: "chave-falsa-0005",
  NODE_OPTIONS: "--max-old-space-size=1",
});

const relogioEm = (t) => {
  const r = { t, agora: () => r.t };
  return r;
};
const pasta = () => Deno.makeTempDirSync({ prefix: "deps-job-" });
const abrirLivro = (dir, relogio) =>
  criarLivro({ caminho: path.join(dir, ARQUIVO_DO_LIVRO), relogio });

const valorDe = (args, flag) => {
  const i = args.indexOf(flag);
  return i < 0 ? undefined : args[i + 1];
};

/** Um run do GitHub no formato do `gh run list --json`. */
const runReal = (
  databaseId,
  displayTitle,
  createdAt,
  { status = "completed", conclusion = "success", headSha = SHA } = {},
) => ({
  databaseId,
  displayTitle,
  headSha,
  createdAt: new Date(createdAt).toISOString(),
  updatedAt: new Date(createdAt + MIN).toISOString(),
  conclusion: status === "completed" ? conclusion : "",
  status,
});
/** Um frota.yml no ar: conta como apply em toda loja (regra d da evidência). */
const frotaNoAr = (id) =>
  runReal(id, `frota ${id}`, T0 - id * 1000, { status: "in_progress" });

/**
 * Dublê do `gh`: `run list` devolve `runs[workflow]`, `run view --log` devolve
 * `logs[id]`; `falhar(args)` devolve um erro para lançar.
 */
function ghFalso({ runs = {}, logs = {}, falhar } = {}) {
  const chamadas = [];
  const rodarGh = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = falhar?.(args);
    if (erro) throw erro;
    if (args[0] === "run" && args[1] === "view") return logs[args[2]] ?? "";
    assertEquals(args.slice(0, 2), ["run", "list"]);
    assertEquals(valorDe(args, "--repo"), REPO_DA_FROTA);
    return JSON.stringify(runs[valorDe(args, "--workflow")] ?? []);
  };
  return { chamadas, rodarGh };
}

/** Dublê do CLI do Supabase: grava o que recebeu (incluindo o `env`). */
function cliFalso({ falhar } = {}) {
  const chamadas = [];
  const rodarSupabase = async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    const erro = falhar?.(args);
    if (erro) throw erro;
    if (args[0] === "functions" && args[1] === "list") return "[]";
    if (args[0] === "secrets")
      return JSON.stringify([
        { name: "SEND_EMAIL_HOOK_SECRET", value: "d1g3st" },
      ]);
    return "";
  };
  return { chamadas, rodarSupabase };
}

/** Dublê do executor do `gh api -i`: devolve o texto cru de uma resposta. */
function apiFalsa(stdout = "HTTP/2.0 200 OK\r\n\r\n{}") {
  const chamadas = [];
  const executar = async (args, entrada) => {
    chamadas.push({ args, entrada });
    return { stdout, stderr: "", codigo: 0 };
  };
  return { chamadas, executar };
}

/** Monta as dependências do job com dublês; `extra` troca qualquer peça. */
function montar(extra = {}) {
  const dir = extra.dir ?? pasta();
  const relogio = extra.relogio ?? relogioEm(T0);
  const livro = extra.livro ?? abrirLivro(dir, relogio);
  const gh = extra.gh ?? ghFalso();
  const cli = extra.cli ?? cliFalso();
  const api = extra.api ?? apiFalsa();
  const deps = dependenciasDoJob({
    sha: SHA,
    livro,
    relogio,
    runIdAtual: 100,
    tokenDaOrg: TOKEN,
    ambiente: BASE,
    rodarGh: gh.rodarGh,
    rodarSupabase: cli.rodarSupabase,
    executarGhDaApi: api.executar,
    ...(extra.opcoes ?? {}),
  });
  return { deps, dir, relogio, livro, gh, cli, api };
}

/** Os ids de frota.yml que a fonte combinada pôs na lista de applies. */
async function frotasContadasComoApply(deps, relogio) {
  const lista = await deps.listarRuns(APLICAR, {
    desde: relogio.agora() - 6 * HORA,
    ate: relogio.agora(),
  });
  return lista
    .filter((r) => r.displayTitle.startsWith("frota.yml "))
    .map((r) => r.databaseId)
    .sort((a, b) => a - b);
}

async function comAmbiente(chaves, corpo) {
  const antes = Object.fromEntries(
    Object.keys(chaves).map((k) => [k, Deno.env.get(k)]),
  );
  for (const [k, v] of Object.entries(chaves)) Deno.env.set(k, v);
  try {
    return await corpo();
  } finally {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

const erroDeCota = () =>
  Object.assign(
    new Error("gh run list falhou: HTTP 403: API rate limit exceeded"),
    {
      status: 403,
    },
  );

// ============================================================ ambiente do CLI

Deno.test("ambiente do CLI: EXATAMENTE HOME, PATH e SUPABASE_ACCESS_TOKEN, com o token da org e nada do resto do ambiente", () => {
  const env = ambienteDasLeiturasDoCli({ tokenDaOrg: TOKEN, base: BASE });
  assertEquals(Object.keys(env).sort(), [
    "HOME",
    "PATH",
    "SUPABASE_ACCESS_TOKEN",
  ]);
  assertEquals([...CHAVES_DO_AMBIENTE_DO_CLI].sort(), Object.keys(env).sort());
  assertEquals(env.HOME, BASE.HOME);
  assertEquals(env.PATH, BASE.PATH);
  // o token do ambiente do processo (`token-velho…`) NÃO vence o da org
  assertEquals(env.SUPABASE_ACCESS_TOKEN, TOKEN);
});

Deno.test("ambiente do CLI: HOME ou PATH ausente ou vazio = recusa (o CLI sem HOME procuraria login no lugar errado)", () => {
  for (const tira of ["HOME", "PATH"]) {
    for (const valor of [undefined, "", 7]) {
      const base = { ...BASE, [tira]: valor };
      const e = assertThrows(() =>
        ambienteDasLeiturasDoCli({ tokenDaOrg: TOKEN, base }),
      );
      assert(!String(e.message).includes(TOKEN));
    }
  }
});

Deno.test("régua do token (a da T3, /^[\\x21-\\x7e]{8,}$/): 8 caracteres visíveis passam; 7, espaço, quebra de linha, tab, DEL, acento e não-texto recusam sem ecoar o valor", () => {
  for (const bom of ["12345678", "!!!!!!!!", "~~~~~~~~", TOKEN]) {
    assertEquals(
      ambienteDasLeiturasDoCli({ tokenDaOrg: bom, base: BASE })
        .SUPABASE_ACCESS_TOKEN,
      bom,
    );
  }
  const ruins = [
    "",
    "1234567",
    "tem espaço no meio",
    "quebra\nde-linha-1234",
    "retorno\rde-carro-1",
    "abcdefg\t",
    "\u007f12345678",
    "acentuação-é-1234",
    " 12345678",
    "12345678 ",
    undefined,
    null,
    12345678,
    { toString: () => "12345678" },
  ];
  for (const ruim of ruins) {
    const e = assertThrows(
      () => ambienteDasLeiturasDoCli({ tokenDaOrg: ruim, base: BASE }),
      Error,
    );
    if (typeof ruim === "string" && ruim.length > 3)
      assert(!e.message.includes(ruim), "o valor do token vazou na mensagem");
  }
});

Deno.test("token fora da régua: dependenciasDoJob recusa ANTES de qualquer gh, CLI, api ou rede, e sem ecoar o valor", () => {
  for (const ruim of [
    "curto",
    "tem espaço no meio ok",
    "linha\nquebrada-123",
  ]) {
    const gh = ghFalso();
    const cli = cliFalso();
    const api = apiFalsa();
    let fetches = 0;
    const e = assertThrows(() =>
      montar({
        gh,
        cli,
        api,
        opcoes: {
          tokenDaOrg: ruim,
          sobrescritas: {
            fetchImpl: () => {
              fetches++;
              throw new Error("rede");
            },
          },
        },
      }),
    );
    assert(!e.message.includes(ruim), "o valor do token vazou na mensagem");
    assertEquals(gh.chamadas.length, 0);
    assertEquals(cli.chamadas.length, 0);
    assertEquals(api.chamadas.length, 0);
    assertEquals(fetches, 0);
  }
});

Deno.test("as 4 leituras do CLI (ledger, functions list, download, secrets list) rodam com o ambiente de chaves exatas, mesmo com GH_TOKEN e o segredo da org no processo", async () => {
  await comAmbiente(
    {
      GH_TOKEN: "gh-falso-no-processo-0006",
      SUPABASE_ACCESS_TOKEN_LOJAS: "org-falso-no-processo-0007",
      SUPABASE_ACCESS_TOKEN: "velho-no-processo-0008",
    },
    async () => {
      const { deps, cli } = montar();
      await deps.migrationList(REF);
      assertEquals(await deps.listarFuncoes(REF), []);
      // o `token` que o chamador pede (nova-loja) NÃO muda o token do job
      assertEquals(
        await deps.baixarFuncao(REF, "send-otp-email", {
          token: async () => "token-de-outra-conta-9999",
        }),
        [],
      );
      assertEquals(await deps.listarSegredos({ ref: REF }), [
        "SEND_EMAIL_HOOK_SECRET",
      ]);
      const comandos = cli.chamadas.map((c) => c.args.slice(0, 2).join(" "));
      assertEquals(comandos, [
        "link --project-ref",
        "migration list",
        "functions list",
        "functions download",
        "secrets list",
      ]);
      for (const { args, opcoes } of cli.chamadas) {
        assert(opcoes?.env, `${args[0]} ${args[1]} rodou sem env explícito`);
        assertEquals(
          Object.keys(opcoes.env).sort(),
          ["HOME", "PATH", "SUPABASE_ACCESS_TOKEN"],
          `${args[0]} ${args[1]}: ambiente com chave a mais ou a menos`,
        );
        assertEquals(opcoes.env.SUPABASE_ACCESS_TOKEN, TOKEN);
        assertEquals(opcoes.env.HOME, BASE.HOME);
        assertEquals(opcoes.env.PATH, BASE.PATH);
      }
    },
  );
});

Deno.test("o erro do CLI que ecoa o token chega ao chamador com o token apagado", async () => {
  const cli = cliFalso({
    falhar: () => new Error(`supabase link falhou: token ${TOKEN} inválido`),
  });
  const { deps } = montar({ cli });
  const e = await assertRejects(() => deps.migrationList(REF), Error);
  assert(!e.message.includes(TOKEN), "o token vazou no erro do CLI");
  assert(e.message.includes("supabase link falhou"));
});

Deno.test("o erro do CLI com o token na mensagem E na pilha chega sem o token em message, stack e util.inspect (a pilha também vaza em log)", async () => {
  const erro = new Error(`supabase link falhou: token ${TOKEN} inválido`);
  erro.stack = `${erro.stack}\n    at executarCli (token=${TOKEN})`;
  // pré-condição: o dublê MESMO carrega o token nos dois campos
  assert(erro.message.includes(TOKEN));
  assert(erro.stack.includes(TOKEN));
  const cli = cliFalso({ falhar: () => erro });
  const { deps } = montar({ cli });
  const e = await assertRejects(() => deps.migrationList(REF), Error);
  assert(!e.message.includes(TOKEN), "o token vazou na mensagem");
  assert(!String(e.stack).includes(TOKEN), "o token vazou na pilha");
  assert(!inspect(e).includes(TOKEN), "o token vazou no util.inspect do erro");
  assert(!String(e).includes(TOKEN), "o token vazou no String(erro)");
  // o resto da pilha e da mensagem continua útil para diagnosticar
  assert(e.message.includes("supabase link falhou"));
  assert(String(e.stack).includes("executarCli"));
});

Deno.test("listarSegredos com a saída do CLI torta falha fechada (nunca lista vazia) e sem citar a saída", async () => {
  const cli = cliFalso();
  const torto = async () => "isto não é a lista";
  const { deps } = montar({
    cli: { chamadas: cli.chamadas, rodarSupabase: torto },
  });
  const e = await assertRejects(() => deps.listarSegredos({ ref: REF }), Error);
  assert(!e.message.includes("isto não é a lista"));
  // ref fora do formato: recusa antes de chamar o CLI
  const { deps: d2, cli: c2 } = montar();
  await assertRejects(() => d2.listarSegredos({ ref: "../etc" }), Error);
  assertEquals(c2.chamadas.length, 0);
});

// ============================================================ sem Vercel

Deno.test("sem o CLI da Vercel no PATH, montar as dependências NÃO lança, não toca gh nem CLI, e devolve o PATH como estava", () => {
  const vazio = Deno.makeTempDirSync({ prefix: "path-sem-vercel-" });
  const antes = Deno.env.get("PATH");
  const sobras = () =>
    [...Deno.readDirSync(os.tmpdir())].filter((e) =>
      e.name.startsWith("frota-vercel-de-fachada-"),
    ).length;
  const sobrasAntes = sobras();
  Deno.env.set("PATH", vazio);
  try {
    const { deps, gh, cli, api } = montar();
    assertEquals(typeof deps.vercelApi, "function");
    assertEquals(gh.chamadas.length, 0);
    assertEquals(cli.chamadas.length, 0);
    assertEquals(api.chamadas.length, 0);
    assertEquals(Deno.env.get("PATH"), vazio, "o PATH não foi devolvido");
  } finally {
    Deno.env.set("PATH", antes);
    Deno.removeSync(vazio, { recursive: true });
  }
  assertEquals(sobras(), sobrasAntes, "sobrou pasta da fachada da Vercel");
});

Deno.test("promover, inventariar, conferirFrota e vercelApi LANÇAM NAO_NO_JOB na hora, sem tocar gh, CLI ou api", () => {
  const { deps, gh, cli, api } = montar();
  const chamadas = {
    // argumentos que, se a função real rodasse, falhariam por OUTRO motivo
    promover: () => deps.promover("id-invalido"),
    inventariar: () => deps.inventariar(undefined),
    conferirFrota: () => deps.conferirFrota(undefined, SHA, undefined, {}),
    vercelApi: () => deps.vercelApi("/v9/projetos-inexistentes"),
    "sem argumento": () => deps.promover(),
  };
  for (const [nome, chamar] of Object.entries(chamadas)) {
    let retorno;
    let erro;
    try {
      retorno = chamar();
    } catch (e) {
      erro = e;
    }
    // função de verdade que rodou: a promessa dela não pode derrubar o teste à parte
    if (typeof retorno?.catch === "function") retorno.catch(() => {});
    assert(erro, `${nome} não lançou na hora`);
    assertEquals(erro.code, NAO_NO_JOB, `${nome} não lançou NAO_NO_JOB`);
  }
  assertEquals(gh.chamadas.length, 0);
  assertEquals(cli.chamadas.length, 0);
  assertEquals(api.chamadas.length, 0);
});

Deno.test("sobrescritas: só as peças locais; religar Vercel, promover, evidência, gh, api ou CLI recusa; chave desconhecida recusa", () => {
  const protegidas = [
    "promover",
    "inventariar",
    "conferirFrota",
    "vercelApi",
    "listarRuns",
    "logDoRun",
    "rodarGh",
    "api",
    "orcamento",
    "fonte",
    "topoDoRamo",
    "migrationList",
    "listarFuncoes",
    "baixarFuncao",
    "listarSegredos",
  ];
  for (const k of protegidas) {
    assertThrows(
      () => montar({ opcoes: { sobrescritas: { [k]: () => "ligado" } } }),
      Error,
      "sobrescrita",
    );
  }
  assertThrows(
    () => montar({ opcoes: { sobrescritas: { naoExiste: 1 } } }),
    Error,
    "sobrescrita",
  );
  const sonda = () => "sondado";
  const { deps } = montar({ opcoes: { sobrescritas: { sondarBanco: sonda } } });
  assertStrictEquals(deps.sondarBanco, sonda);
});

Deno.test("opção desconhecida (typo) recusa em vez de ser ignorada; sem sha, sem livro e sem run atual também", () => {
  assertThrows(() => montar({ opcoes: { orcamentoo: {} } }), Error, "opção");
  assertThrows(() => montar({ opcoes: { sha: "xyz" } }), Error);
  assertThrows(() => montar({ opcoes: { livro: undefined } }), Error);
  for (const ruim of [undefined, 0, -1, 1.5, "100", Number.NaN, 2 ** 52]) {
    assertThrows(() => montar({ opcoes: { runIdAtual: ruim } }), Error);
  }
});

// ============================================================ runsDoLivro

Deno.test("runsDoLivroDaProveniencia: sem restauração = só o run atual; com restauração = atual + escritores + o restaurado", () => {
  assertEquals(
    [...runsDoLivroDaProveniencia({ runIdAtual: 100, restauracao: null })],
    [100],
  );
  assertEquals(
    [...runsDoLivroDaProveniencia({ runIdAtual: 100 })].sort(),
    [100],
  );
  const conjunto = runsDoLivroDaProveniencia({
    runIdAtual: 100,
    restauracao: {
      runId: 90,
      fonteNoLivro: true,
      escritores: [
        { runId: 80, attempt: 1, desde: "2026-12-01T10:00:00.000Z" },
        { runId: 90, attempt: 1, desde: "2026-12-01T11:00:00.000Z" },
        { runId: 100 },
      ],
    },
  });
  assertEquals(
    [...conjunto].sort((a, b) => a - b),
    [80, 90, 100],
  );
});

Deno.test("runsDoLivroDaProveniencia: fonteNoLivro:false fecha as DUAS portas (o id restaurado e o escritor com o mesmo id)", () => {
  // porta 1: o id restaurado não entra por conta própria
  assertEquals(
    [
      ...runsDoLivroDaProveniencia({
        runIdAtual: 100,
        restauracao: {
          runId: 90,
          fonteNoLivro: false,
          escritores: [{ runId: 80 }],
        },
      }),
    ].sort((a, b) => a - b),
    [80, 100],
  );
  // porta 2: ele não volta pelos escritores do livro restaurado
  assertEquals(
    [
      ...runsDoLivroDaProveniencia({
        runIdAtual: 100,
        restauracao: {
          runId: 90,
          fonteNoLivro: false,
          escritores: [{ runId: 90 }, { runId: 80 }],
        },
      }),
    ].sort((a, b) => a - b),
    [80, 100],
  );
});

Deno.test("runsDoLivroDaProveniencia: id torto, campo desconhecido, fonteNoLivro que não é booleano e escritores que não é lista = recusa (falha fechada)", () => {
  const boa = { runId: 90, fonteNoLivro: true, escritores: [{ runId: 80 }] };
  const recusa = (restauracao, runIdAtual = 100) =>
    assertThrows(
      () => runsDoLivroDaProveniencia({ runIdAtual, restauracao }),
      Error,
    );
  for (const id of [0, -5, 1.5, "90", Number.NaN, null, 2 ** 52, 2 ** 53]) {
    recusa({ ...boa, runId: id });
    recusa({ ...boa, escritores: [{ runId: id }] });
  }
  recusa({ ...boa, fonteNoLivro: "true" });
  recusa({ ...boa, fonteNoLivro: undefined });
  recusa({ ...boa, escritores: "80" });
  recusa({ ...boa, escritores: [80] });
  // o campo "runsDoLivro" (ou qualquer outro) dentro da proveniência é entrada digitada
  recusa({ ...boa, runsDoLivro: [70] });
  recusa({ ...boa, inputs: {} });
  recusa("restaurado");
  recusa([]);
  for (const ruim of [undefined, 0, "100", Number.NaN, 2 ** 52]) {
    assertThrows(
      () => runsDoLivroDaProveniencia({ runIdAtual: ruim, restauracao: null }),
      Error,
    );
  }
});

Deno.test("fonte combinada pelas dependências: o run atual e os do artefato restaurado ficam FORA da lista de applies; os outros frota.yml contam", async () => {
  const runs = {
    [APLICAR]: [],
    "frota.yml": [100, 90, 80, 70, 60].map(frotaNoAr),
  };
  // sem restauração: só o atual (100) é do livro
  let m = montar({ gh: ghFalso({ runs }) });
  assertEquals(
    await frotasContadasComoApply(m.deps, m.relogio),
    [60, 70, 80, 90],
  );
  // restaurado 90 (fonte do livro) e escritor 80: ficam de fora do apply
  m = montar({
    gh: ghFalso({ runs }),
    opcoes: {
      restauracao: {
        runId: 90,
        fonteNoLivro: true,
        escritores: [{ runId: 80, attempt: 1, desde: "2026-12-01T10:00:00Z" }],
      },
    },
  });
  assertEquals(await frotasContadasComoApply(m.deps, m.relogio), [60, 70]);
  // fonteNoLivro:false, porta 1 (só o runId): o 90 volta a contar como apply
  m = montar({
    gh: ghFalso({ runs }),
    opcoes: {
      restauracao: {
        runId: 90,
        fonteNoLivro: false,
        escritores: [{ runId: 80 }],
      },
    },
  });
  assertEquals(await frotasContadasComoApply(m.deps, m.relogio), [60, 70, 90]);
  // fonteNoLivro:false, porta 2 (o 90 também entre os escritores): continua contando
  m = montar({
    gh: ghFalso({ runs }),
    opcoes: {
      restauracao: {
        runId: 90,
        fonteNoLivro: false,
        escritores: [{ runId: 90 }, { runId: 80 }],
      },
    },
  });
  assertEquals(await frotasContadasComoApply(m.deps, m.relogio), [60, 70, 90]);
});

Deno.test("runsDoLivro NUNCA vem de input digitado: variáveis de ambiente do job não mudam a lista, e a opção `runsDoLivro`/`entradas` recusa", async () => {
  const runs = {
    [APLICAR]: [],
    "frota.yml": [100, 90, 80, 70, 60].map(frotaNoAr),
  };
  await comAmbiente(
    {
      FROTA_RUNS_DO_LIVRO: "90,80,70,60",
      RUNS_DO_LIVRO: "[90,80,70,60]",
      FROTA_ESCRITORES: "90,80,70,60",
      FROTA_RESOLUCOES: "[]",
      GITHUB_RUN_ID: "60",
    },
    async () => {
      const m = montar({ gh: ghFalso({ runs }) });
      // a lista é a de quem digitou NADA: só o 100 (runIdAtual) fica de fora
      assertEquals(
        await frotasContadasComoApply(m.deps, m.relogio),
        [60, 70, 80, 90],
      );
    },
  );
  assertThrows(
    () => montar({ opcoes: { runsDoLivro: [70, 60] } }),
    Error,
    "runsDoLivro",
  );
  assertThrows(() => montar({ opcoes: { entradas: { sha: SHA } } }), Error);
  assertThrows(
    () => montar({ opcoes: { escritores: [{ runId: 70 }] } }),
    Error,
  );
});

// ============================================================ a fonte e o livro

Deno.test("listarRuns e logDoRun são os da evidência combinada: o run virtual do livro aparece, e o log dele sai do livro", async () => {
  const relogio = relogioEm(T0);
  const m = montar({ relogio });
  const virtual = m.livro.registrar({
    workflow: CONFERIR,
    displayTitle: "conferir 9a-x em loja-a",
    headSha: SHA,
    inputs: { projeto: "loja-a" },
  });
  relogio.t += 20_000;
  m.livro.concluir(virtual.databaseId, {
    conclusion: "success",
    log: "VEREDITO-CONSULTA ok",
  });
  const lista = await m.deps.listarRuns(CONFERIR, {
    desde: T0 - HORA,
    ate: relogio.agora(),
  });
  assertEquals(
    lista.map((r) => r.databaseId),
    [virtual.databaseId],
  );
  assertEquals(
    await m.deps.logDoRun(virtual.databaseId),
    "VEREDITO-CONSULTA ok",
  );
  // id do GitHub vai ao gh (embrulhado): `run view <id> --log`
  await m.deps.logDoRun(4242);
  assertEquals(m.gh.chamadas.at(-1).args, [
    "run",
    "view",
    "4242",
    "--log",
    "--repo",
    REPO_DA_FROTA,
  ]);
});

Deno.test("a fonte nasce na montagem, ANTES do primeiro registrar: o run que o job registra depois não é 'restaurado'; o que veio do disco em andamento é INCERTO", async () => {
  const dir = pasta();
  const relogio = relogioEm(T0);
  // a execução anterior morreu no meio do passo
  const antigo = abrirLivro(dir, relogio);
  const restaurado = antigo.registrar({
    workflow: CONFERIR,
    displayTitle: "conferir 9a-x em loja-a",
    headSha: SHA,
    inputs: {},
  });
  // o processo anterior morreu: o livro v2 é uma instância por arquivo, e a
  // dele soltou o caminho (encerrar) antes de o job novo abrir
  antigo.encerrar();
  // o job novo abre o livro e monta as dependências...
  relogio.t = T0 + 10 * MIN;
  const livro = abrirLivro(dir, relogio);
  const m = montar({ dir, relogio, livro });
  // ...e só depois registra (o transporte) e lê a lista
  relogio.t += 1000;
  const novo = livro.registrar({
    workflow: CONFERIR,
    displayTitle: "conferir 9a-x em loja-b",
    headSha: SHA,
    inputs: {},
  });
  relogio.t += 1000;
  const lista = await m.deps.listarRuns(CONFERIR, {
    desde: T0 - HORA,
    ate: relogio.agora(),
  });
  const porId = new Map(lista.map((r) => [r.databaseId, r]));
  assertEquals(m.deps.fonte.ehIncerto(porId.get(restaurado.databaseId)), true);
  assertEquals(m.deps.fonte.ehIncerto(porId.get(novo.databaseId)), false);
  const e = await assertRejects(
    () => m.deps.logDoRun(restaurado.databaseId),
    Error,
  );
  assertEquals(e.code, "INCERTO");
  // o do job conclui e vira prova
  livro.concluir(novo.databaseId, { conclusion: "success", log: "ok" });
  assertEquals(await m.deps.logDoRun(novo.databaseId), "ok");
});

// ============================================================ o orçamento da API

Deno.test("o JOB liga a conferência por sentinela da lista real: aos 60 s sem run novo, 1 chamada `api` e nenhuma releitura (cota do GITHUB_TOKEN)", async () => {
  const relogio = relogioEm(T0);
  const lista = [runReal(101, "conferir 9a-x em loja-a", T0 - HORA)];
  const chamadas = [];
  const rodarGh = async (args) => {
    chamadas.push(args);
    if (args[0] === "api")
      return JSON.stringify({
        total_count: lista.length,
        workflow_runs: lista.slice(0, 1).map((r) => ({
          id: r.databaseId,
          status: r.status,
          conclusion: r.conclusion,
          updated_at: r.updatedAt,
        })),
      });
    return JSON.stringify(lista);
  };
  const m = montar({ relogio, gh: { rodarGh, chamadas: [] } });
  const janela = () => ({
    desde: relogio.agora() - 7 * HORA,
    ate: relogio.agora() + HORA,
  });
  await m.deps.listarRuns(CONFERIR, janela());
  const listas = () => chamadas.filter((a) => a[1] === "list").length;
  const sentinelas = () => chamadas.filter((a) => a[0] === "api").length;
  assertEquals(listas(), 1);
  const antes = sentinelas();
  relogio.t += 61_000;
  await m.deps.listarRuns(CONFERIR, janela());
  assertEquals(listas(), 1, "a lista não foi relida");
  assertEquals(sentinelas(), antes + 1, "uma sentinela");
});

Deno.test("TODA chamada gh do job passa pelo orçamento: lista, log, topo do ramo e o rodarGh que o job reparte; o erro de cota vira o motivo da janela", async () => {
  const caminhos = {
    "lista da evidência (gh run list)": (d, r) =>
      d.listarRuns(CONFERIR, { desde: T0 - HORA, ate: r.agora() }),
    "log da evidência (gh run view --log)": (d) => d.logDoRun(4242),
    "topo do ramo (gh api git/ref)": (d) => d.topoDoRamo("main"),
    "o rodarGh repartido pelo job": (d) =>
      d.rodarGh(["api", "rate_limit"], { timeout: 1000 }),
  };
  for (const [nome, chamar] of Object.entries(caminhos)) {
    const relogio = relogioEm(T0);
    const orcamento = criarOrcamentoDaApi({ relogio });
    const erro = erroDeCota();
    const gh = ghFalso({ falhar: () => erro });
    const m = montar({ relogio, gh, opcoes: { orcamento } });
    assertStrictEquals(m.deps.orcamento, orcamento);
    assertEquals(orcamento.motivo(), null, nome);
    const r = await orcamento.acompanhar(() => chamar(m.deps, relogio));
    assertStrictEquals(r.erro, erro, `${nome}: o erro mudou no embrulho`);
    assertEquals(
      r.cota?.motivo,
      MOTIVO_DO_ORCAMENTO,
      `${nome}: a cota não passou pelo orçamento`,
    );
    assertEquals(orcamento.motivo()?.motivo, MOTIVO_DO_ORCAMENTO, nome);
    assert(gh.chamadas.length >= 1, `${nome}: nenhum gh chamado`);
  }
});

Deno.test("erro do gh que NÃO é cota (rede, 404, 403 de permissão) passa transparente e não fecha a janela", async () => {
  const relogio = relogioEm(T0);
  const orcamento = criarOrcamentoDaApi({ relogio });
  const rede = new Error("gh run view falhou: connection reset");
  const permissao = Object.assign(
    new Error("HTTP 403: Resource not accessible"),
    {
      status: 403,
    },
  );
  for (const erro of [rede, permissao]) {
    const m = montar({
      relogio,
      gh: ghFalso({ falhar: () => erro }),
      opcoes: { orcamento },
    });
    const r = await orcamento.acompanhar(() => m.deps.logDoRun(7));
    assertStrictEquals(r.erro, erro);
    assertEquals(r.cota, null);
  }
  assertEquals(orcamento.motivo(), null);
});

Deno.test("o rodarGh embrulhado devolve a mesma saída e o gh recebe os mesmos argumentos e opções (transparente)", async () => {
  const gh = ghFalso({ logs: { 4242: "log inteiro" } });
  const { deps } = montar({ gh });
  assertEquals(
    await deps.rodarGh(["run", "view", "4242", "--log"], { timeout: 5 }),
    "log inteiro",
  );
  assertEquals(gh.chamadas.length, 1);
  assertEquals(gh.chamadas[0].args, ["run", "view", "4242", "--log"]);
  assertEquals(gh.chamadas[0].opcoes, { timeout: 5 });
});

Deno.test("a api do job (gh api -i) é a do orçamento: lê x-ratelimit-remaining de TODA resposta e fecha abaixo do piso; 403 de cota marca quem chamou", async () => {
  const relogio = relogioEm(T0);
  const orcamento = criarOrcamentoDaApi({ relogio });
  const api = apiFalsa(
    [
      "HTTP/2.0 200 OK",
      "x-ratelimit-limit: 1000",
      "x-ratelimit-remaining: 5",
      "x-ratelimit-resource: core",
      "",
      "{}",
    ].join("\r\n"),
  );
  const m = montar({ relogio, api, opcoes: { orcamento } });
  const r = await m.deps.api({ metodo: "GET", caminho: "rate_limit" });
  assertEquals(r.status, 200);
  assertEquals(api.chamadas.length, 1);
  assertEquals(orcamento.ultimaLeitura()?.restante, 5);
  assertEquals(orcamento.motivo()?.motivo, MOTIVO_DO_ORCAMENTO);

  // 403 de cota numa api de OUTRO orçamento: quem chamou fica marcado
  const orc2 = criarOrcamentoDaApi({ relogio });
  const api2 = apiFalsa(
    [
      "HTTP/2.0 403 Forbidden",
      "x-ratelimit-remaining: 0",
      "x-ratelimit-resource: core",
      "",
      JSON.stringify({ message: "API rate limit exceeded" }),
    ].join("\r\n"),
  );
  const m2 = montar({ relogio, api: api2, opcoes: { orcamento: orc2 } });
  const r2 = await orc2.acompanhar(() =>
    m2.deps.api({ metodo: "GET", caminho: "repos/x/y/git/ref/tags/t" }),
  );
  assertEquals(r2.valor.status, 403);
  assertEquals(r2.cota?.motivo, MOTIVO_DO_ORCAMENTO);
});

Deno.test("sem orçamento passado, o job cria um com o relógio dele e o devolve (a janela usa o MESMO)", async () => {
  const relogio = relogioEm(T0);
  const gh = ghFalso({ falhar: () => erroDeCota() });
  const m = montar({ relogio, gh });
  assertEquals(typeof m.deps.orcamento.motivo, "function");
  assertEquals(m.deps.orcamento.motivo(), null);
  await m.deps.rodarGh(["api", "x"]).catch(() => {});
  assertEquals(m.deps.orcamento.motivo()?.motivo, MOTIVO_DO_ORCAMENTO);
  // orçamento torto = recusa
  assertThrows(() => montar({ opcoes: { orcamento: {} } }), Error);
});

Deno.test("orçamento torto recusa na montagem, sem tocar gh, CLI ou api: não-objeto, número negativo ou NaN, texto, nulo e objeto a que falta UM dos quatro métodos", () => {
  const completo = criarOrcamentoDaApi({ relogio: relogioEm(T0) });
  const metodos = ["envolverGh", "envolverApi", "motivo", "acompanhar"];
  const tortos = {
    texto: "orcamento",
    "número negativo": -1,
    NaN: Number.NaN,
    zero: 0,
    nulo: null,
    "lista vazia": [],
    "objeto vazio": {},
    "objeto com campos que não são função": Object.fromEntries(
      metodos.map((m) => [m, "função"]),
    ),
  };
  // objeto de verdade a que falta um só método: cada um dos quatro importa
  for (const falta of metodos) {
    const incompleto = Object.fromEntries(
      Object.entries(completo).filter(
        ([k]) => metodos.includes(k) && k !== falta,
      ),
    );
    assertEquals(Object.keys(incompleto).length, 3, `sem ${falta}`);
    tortos[`sem ${falta}`] = incompleto;
    tortos[`${falta} que não é função`] = { ...completo, [falta]: 1 };
  }
  for (const [nome, torto] of Object.entries(tortos)) {
    const gh = ghFalso();
    const cli = cliFalso();
    const api = apiFalsa();
    const e = assertThrows(
      () => montar({ gh, cli, api, opcoes: { orcamento: torto } }),
      Error,
      "orçamento torto",
    );
    assert(e.message.includes("orçamento torto"), nome);
    assertEquals(gh.chamadas.length, 0, `${nome}: tocou o gh`);
    assertEquals(cli.chamadas.length, 0, `${nome}: tocou o CLI`);
    assertEquals(api.chamadas.length, 0, `${nome}: tocou a api`);
  }
  // o orçamento inteiro, com os quatro métodos, continua passando
  assertStrictEquals(
    montar({ opcoes: { orcamento: completo } }).deps.orcamento,
    completo,
  );
});

Deno.test("o objeto devolvido é CONGELADO: reatribuir, trocar, apagar ou acrescentar peça lança TypeError (módulo ESM é modo estrito) e o valor não muda", () => {
  const { deps } = montar();
  assert(Object.isFrozen(deps), "o objeto das dependências não está congelado");
  const rodarGhDeVerdade = deps.rodarGh;
  const promoverDeVerdade = deps.promover;
  assertThrows(() => {
    deps.rodarGh = () => "desviado";
  }, TypeError);
  assertStrictEquals(deps.rodarGh, rodarGhDeVerdade, "o rodarGh foi trocado");
  // a trava da Vercel também não se religa depois de montado
  assertThrows(() => {
    deps.promover = () => "promovido";
  }, TypeError);
  assertStrictEquals(
    deps.promover,
    promoverDeVerdade,
    "o promover foi trocado",
  );
  assertThrows(() => {
    // biome-ignore lint/performance/noDelete: o teste prova que APAGAR a chave de um objeto congelado lança; atribuir `undefined` seria outra operação.
    delete deps.orcamento;
  }, TypeError);
  assertEquals(typeof deps.orcamento?.motivo, "function");
  assertThrows(() => {
    deps.pecaNova = 1;
  }, TypeError);
  assertEquals("pecaNova" in deps, false);
});

Deno.test("montar não faz chamada nenhuma: gh, CLI, api e fetch ficam zerados até alguém usar", () => {
  let fetches = 0;
  const { gh, cli, api } = montar({
    opcoes: {
      sobrescritas: {
        fetchImpl: () => {
          fetches++;
        },
        sondarBanco: () => {
          fetches++;
        },
      },
    },
  });
  assertEquals(gh.chamadas.length, 0);
  assertEquals(cli.chamadas.length, 0);
  assertEquals(api.chamadas.length, 0);
  assertEquals(fetches, 0);
});

// ============================================================ retentativa nas leituras CLI (escala 300)

Deno.test("retentativa CLI: erro transitório (429/502/ECONNRESET/503) na 1ª tentativa de migrationList, listarFuncoes, baixarFuncao e listarSegredos retenta 1x com env exato e vence", async () => {
  const errosTransitorios = [
    Object.assign(new Error("supabase link falhou: HTTP 429: rate limit"), {
      transitorio: true,
    }),
    Object.assign(
      new Error("supabase functions falhou: HTTP 502: Bad Gateway"),
      {
        transitorio: true,
      },
    ),
    Object.assign(new Error("supabase functions falhou: ECONNRESET"), {
      transitorio: true,
    }),
    Object.assign(new Error("supabase secrets falhou: HTTP 503: unavailable"), {
      transitorio: true,
    }),
  ];

  // 1) migrationList: link falha transitório na 1ª vez, passa na 2ª
  let tentativas = 0;
  const cli1 = cliFalso({
    falhar: (args) => {
      if (args[0] === "link" && ++tentativas === 1) return errosTransitorios[0];
      return null;
    },
  });
  const m1 = montar({ cli: cli1, opcoes: { esperaMs: 0 } });
  await m1.deps.migrationList(REF);
  assertEquals(tentativas, 2);
  assertEquals(
    cli1.chamadas.map((c) => c.args.slice(0, 2).join(" ")),
    ["link --project-ref", "link --project-ref", "migration list"],
  );
  for (const { opcoes } of cli1.chamadas) {
    assertEquals(Object.keys(opcoes.env).sort(), [
      "HOME",
      "PATH",
      "SUPABASE_ACCESS_TOKEN",
    ]);
    assertEquals(opcoes.env.SUPABASE_ACCESS_TOKEN, TOKEN);
  }

  // 2) listarFuncoes: 502 transitório na 1ª, passa na 2ª
  tentativas = 0;
  const cli2 = cliFalso({
    falhar: () => (++tentativas === 1 ? errosTransitorios[1] : null),
  });
  const m2 = montar({ cli: cli2, opcoes: { esperaMs: 0 } });
  assertEquals(await m2.deps.listarFuncoes(REF), []);
  assertEquals(tentativas, 2);

  // 3) baixarFuncao: ECONNRESET transitório na 1ª, passa na 2ª
  tentativas = 0;
  const cli3 = cliFalso({
    falhar: () => (++tentativas === 1 ? errosTransitorios[2] : null),
  });
  const m3 = montar({ cli: cli3, opcoes: { esperaMs: 0 } });
  assertEquals(await m3.deps.baixarFuncao(REF, "send-otp-email"), []);
  assertEquals(tentativas, 2);

  // 4) listarSegredos: 503 transitório na 1ª, passa na 2ª
  tentativas = 0;
  const cli4 = cliFalso({
    falhar: () => (++tentativas === 1 ? errosTransitorios[3] : null),
  });
  const m4 = montar({ cli: cli4, opcoes: { esperaMs: 0 } });
  assertEquals(await m4.deps.listarSegredos({ ref: REF }), [
    "SEND_EMAIL_HOOK_SECRET",
  ]);
  assertEquals(tentativas, 2);
});

Deno.test("retentativa CLI: erro transitório PERSISTENTE faz exatamente 2 tentativas e apaga o token em message, stack, cause e util.inspect", async () => {
  const criarErroComToken = () => {
    const e = Object.assign(
      new Error(`supabase falhou: HTTP 502 com token ${TOKEN}`),
      {
        transitorio: true,
        stderr: `HTTP 502 token=${TOKEN}`,
      },
    );
    e.stack = `${e.stack}\n    at cli (token=${TOKEN})`;
    return e;
  };
  const casos = [
    ["migrationList", (d) => d.migrationList(REF)],
    ["listarFuncoes", (d) => d.listarFuncoes(REF)],
    ["baixarFuncao", (d) => d.baixarFuncao(REF, "send-otp-email")],
    ["listarSegredos", (d) => d.listarSegredos({ ref: REF })],
  ];
  for (const [nome, chamar] of casos) {
    const cli = cliFalso({ falhar: criarErroComToken });
    const { deps } = montar({ cli, opcoes: { esperaMs: 0 } });
    const e = await assertRejects(() => chamar(deps), Error);
    assertEquals(cli.chamadas.length, 2, `${nome}: exatamente 2 tentativas`);
    assert(
      e.message.includes("nova tentativa"),
      `${nome}: aviso de nova tentativa`,
    );
    assert(!e.message.includes(TOKEN), `${nome}: token vazou em message`);
    assert(!String(e.stack).includes(TOKEN), `${nome}: token vazou em stack`);
    assert(!inspect(e).includes(TOKEN), `${nome}: token vazou em util.inspect`);
    assert(!String(e).includes(TOKEN), `${nome}: token vazou em String(e)`);
    if (e.cause) {
      assert(
        !inspect(e.cause).includes(TOKEN),
        `${nome}: token vazou em e.cause`,
      );
    }
  }
});

Deno.test("retentativa CLI: erro NÃO-transitório (401/403/404, saída malformada, transitorio não booleano) falha na 1ª tentativa sem retentar nem dormir", async () => {
  const esperas = [];
  const relogio = {
    t: T0,
    agora: () => relogio.t,
    dormir: (ms) => esperas.push(ms),
  };
  const naoTransitorios = [
    new Error("supabase falhou: HTTP 401: Invalid access token"),
    new Error("supabase falhou: HTTP 403: Forbidden"),
    new Error("supabase falhou: HTTP 404: Project not found"),
    Object.assign(new Error("supabase falhou: transitorio string"), {
      transitorio: "true",
    }),
  ];
  for (const erro of naoTransitorios) {
    for (const [nome, chamar] of [
      ["migrationList", (d) => d.migrationList(REF)],
      ["listarFuncoes", (d) => d.listarFuncoes(REF)],
      ["baixarFuncao", (d) => d.baixarFuncao(REF, "send-otp-email")],
      ["listarSegredos", (d) => d.listarSegredos({ ref: REF })],
    ]) {
      const cli = cliFalso({ falhar: () => erro });
      const { deps } = montar({ relogio, cli, opcoes: { esperaMs: 100 } });
      await assertRejects(() => chamar(deps), Error);
      assertEquals(
        cli.chamadas.length,
        1,
        `${nome} (${erro.message}): não devia retentar`,
      );
    }
  }
  // saída malformada em listarFuncoes e listarSegredos: 1 chamada só
  let chamadasFuncoes = 0;
  const mFuncoes = montar({
    relogio,
    cli: {
      chamadas: [],
      rodarSupabase: async () => {
        chamadasFuncoes++;
        return "nao e json";
      },
    },
    opcoes: { esperaMs: 100 },
  });
  await assertRejects(() => mFuncoes.deps.listarFuncoes(REF), Error);
  assertEquals(chamadasFuncoes, 1);

  let chamadasSegredos = 0;
  const mSegredos = montar({
    relogio,
    cli: {
      chamadas: [],
      rodarSupabase: async () => {
        chamadasSegredos++;
        return "nao e lista de segredos";
      },
    },
    opcoes: { esperaMs: 100 },
  });
  await assertRejects(() => mSegredos.deps.listarSegredos({ ref: REF }), Error);
  assertEquals(chamadasSegredos, 1);
  assertEquals(esperas, [], "não dormiu em erro não-transitório");
});

Deno.test("retentativa CLI: respeita Retry-After (segundos e data HTTP) sem nunca dormir acima do teto de 30s; Retry-After inválido cai na espera base", async () => {
  const rodarCaso = async (erro, esperaMs = 0) => {
    const esperas = [];
    const relogio = {
      t: T0,
      agora: () => relogio.t,
      dormir: async (ms) => {
        esperas.push(ms);
        relogio.t += ms;
      },
    };
    let n = 0;
    const cli = cliFalso({
      falhar: () => (++n === 1 ? erro : null),
    });
    const { deps } = montar({ relogio, cli, opcoes: { esperaMs } });
    assertEquals(await deps.listarFuncoes(REF), []);
    assertEquals(n, 2);
    return esperas;
  };

  // Retry-After: 5 segundos na mensagem
  assertEquals(
    await rodarCaso(
      Object.assign(new Error("HTTP 429 Too Many Requests; Retry-After: 5"), {
        transitorio: true,
      }),
    ),
    [5000],
  );
  // Retry-After muito alto (120s) clampa no teto seguro de 30s
  assertEquals(
    await rodarCaso(
      Object.assign(new Error("HTTP 429 Too Many Requests"), {
        transitorio: true,
        retryAfter: "120",
      }),
    ),
    [30_000],
  );
  // Retry-After em data HTTP válida (+7s a partir de T0)
  const daqui7s = new Date(T0 + 7000).toUTCString();
  assertEquals(
    await rodarCaso(
      Object.assign(new Error("HTTP 429 Too Many Requests"), {
        transitorio: true,
        retryAfter: daqui7s,
      }),
    ),
    [7000],
  );
  // Retry-After inválido / negativo / no passado cai na espera base (250ms)
  for (const ruim of ["abc", "-10", new Date(T0 - 5000).toUTCString()]) {
    assertEquals(
      await rodarCaso(
        Object.assign(new Error("HTTP 429 Too Many Requests"), {
          transitorio: true,
          retryAfter: ruim,
        }),
        250,
      ),
      [250],
      `Retry-After inválido: ${ruim}`,
    );
  }
  // listarSegredos também preserva Retry-After (sanitizado) e respeita teto
  const esperasSegredos = [];
  const relogioSeg = {
    t: T0,
    agora: () => relogioSeg.t,
    dormir: async (ms) => {
      esperasSegredos.push(ms);
    },
  };
  let nSeg = 0;
  const cliSeg = cliFalso({
    falhar: () =>
      ++nSeg === 1
        ? Object.assign(new Error("HTTP 429; Retry-After: 4"), {
            transitorio: true,
          })
        : null,
  });
  const mSeg = montar({
    relogio: relogioSeg,
    cli: cliSeg,
    opcoes: { esperaMs: 0 },
  });
  assertEquals(await mSeg.deps.listarSegredos({ ref: REF }), [
    "SEND_EMAIL_HOOK_SECRET",
  ]);
  assertEquals(nSeg, 2);
  assertEquals(esperasSegredos, [4000]);

  // esperaMs inválido recusa na montagem
  for (const ruim of [-1, Number.NaN, Number.POSITIVE_INFINITY, "10"]) {
    assertThrows(
      () => montar({ opcoes: { esperaMs: ruim } }),
      Error,
      "esperaMs",
    );
  }
});
