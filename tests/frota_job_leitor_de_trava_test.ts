// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves indexadas são constantes deste arquivo (colunas da consulta, mapa de lojas de mentira). */
/**
 * scripts/frota/orquestrador/job/leitor-de-trava.mjs — o LEITOR DE TRAVA do
 * banco da frota (E2, T6x; contrato `lerTrava` da T6m / `decidirAutoResolucao`
 * da T6l): "há um apply segurando o banco desta loja agora?".
 *
 * O QUE ESTES TESTES MEDEM (o risco é um "livre" errado = migration repetida
 * em banco de cliente, então a maior parte é sobre RECUSAR):
 *  - só `{ lida: true, livre: true }` sai quando a consulta ao banco da LOJA
 *    CERTA respondeu bem formada, com ZERO trava do tipo do apply, em TODAS as
 *    leituras; trava presente = `{ lida: true, livre: false }`; qualquer
 *    dúvida (erro, prazo, resposta torta, ref ou projeto divergente, mais de
 *    uma linha, coluna a mais ou a menos, número que não é contagem, banco
 *    fora do esperado, entrada torta) = `{ lida: false }`;
 *  - o leitor nunca lança e devolve só `{ lida }` ou `{ lida, livre }`;
 *  - o texto SQL é UM SELECT só, sem `;`, sem escrita, sem função que toma
 *    trava, e é o MESMO para qualquer loja (nada do pedido entra no SQL);
 *  - nenhum segredo/token aparece no retorno nem no que o leitor conta de si;
 *  - duas leituras ao mesmo tempo, de lojas diferentes, não se misturam.
 *
 * `consultar` é um DUBLÊ: nenhuma rede, nenhum token. O que NÃO se mede aqui
 * (o SQL contra um Postgres de verdade) está dito no cabeçalho do módulo.
 */
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertNotEquals,
  assertStrictEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  COLUNAS_DA_TRAVA,
  SQL_DA_TRAVA,
  criarLeitorDeTrava,
} from "../scripts/frota/orquestrador/job/leitor-de-trava.mjs";

const require = createRequire(import.meta.url);
// o MESMO contador de statements que o conferir usa para recusar corpo com mais de um
const {
  contarStatements,
} = require("../scripts/publicacao/conferir-banco.cjs");
const lojasCjs = require("../scripts/frota/lojas.cjs");

const REF_A = "abcdefghijklmnopqrst";
const REF_B = "tsrqponmlkjihgfedcba";
const CADASTRO = { "loja-a": REF_A, "loja-b": REF_B };
const resolverRef = (projeto) =>
  Object.hasOwn(CADASTRO, projeto) ? CADASTRO[projeto] : undefined;

const TOKEN = "sbp_0123456789abcdef0123456789abcdef01234567";

const LIVRE = Object.freeze({
  advisory: 0,
  enxerga: 1,
  ledger: 0,
  ledger_existe: 1,
  replica: 0,
});
const com = (mudanca) => ({ ...LIVRE, ...mudanca });
const pedido = (o = {}) => ({
  ref: REF_A,
  projeto: "loja-a",
  disparo: `${REF_A}#1`,
  ...o,
});

/** O que o transporte devolve: a loja que ele de fato consultou + as linhas. */
const eco =
  (linhas, chamadas = []) =>
  async (c) => {
    chamadas.push(c);
    return { ref: c.ref, projeto: c.projeto, linhas };
  };
const eco1 = (linha, chamadas) => eco([linha], chamadas);

function montar(opcoes = {}) {
  const dormidas = [];
  const avisos = [];
  const lerTrava = criarLeitorDeTrava({
    resolverRef,
    dormir: async (ms) => {
      dormidas.push(ms);
    },
    esperaEntreLeiturasMs: 0,
    timeoutMs: 250,
    diagnostico: (d) => avisos.push(d),
    ...opcoes,
  });
  return { lerTrava, dormidas, avisos };
}

const NAO_LIDA = { lida: false };
const LIVRE_LIDA = { lida: true, livre: true };
const OCUPADA_LIDA = { lida: true, livre: false };

// ── o caminho feliz e a trava presente ─────────────────────────────────────

Deno.test("sem trava de nenhum tipo, em duas leituras, a loja está livre", async () => {
  const chamadas = [];
  const { lerTrava, dormidas } = montar({
    consultar: eco1(LIVRE, chamadas),
  });
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  assertEquals(chamadas.length, 2); // 2 leituras por padrão
  assertEquals(dormidas.length, 1); // uma espera entre as duas
});

Deno.test("a trava advisory (20261201,1) presente = lida e NÃO livre, sem precisar da 2ª leitura", async () => {
  const chamadas = [];
  const { lerTrava } = montar({
    consultar: eco1(com({ advisory: 1 }), chamadas),
  });
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
  assertEquals(chamadas.length, 1);
});

Deno.test("a tranca do ledger presente (sem a advisory) = lida e NÃO livre", async () => {
  const { lerTrava } = montar({ consultar: eco1(com({ ledger: 1 })) });
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
});

Deno.test("as duas travas juntas e várias de cada = NÃO livre", async () => {
  const { lerTrava } = montar({
    consultar: eco1(com({ advisory: 3, ledger: 2 })),
  });
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
});

Deno.test("a trava que só aparece na 2ª leitura derruba o livre da 1ª", async () => {
  let n = 0;
  const chamadas = [];
  const { lerTrava } = montar({
    consultar: async (c) => {
      chamadas.push(c);
      n += 1;
      return {
        ref: c.ref,
        projeto: c.projeto,
        linhas: [n === 1 ? LIVRE : com({ advisory: 1 })],
      };
    },
  });
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
  assertEquals(chamadas.length, 2);
});

Deno.test("uma trava lida antes não contamina a leitura seguinte (sem estado entre chamadas)", async () => {
  let ocupado = true;
  const { lerTrava } = montar({
    consultar: async (c) => ({
      ref: c.ref,
      projeto: c.projeto,
      linhas: [ocupado ? com({ advisory: 1 }) : LIVRE],
    }),
  });
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
  ocupado = false;
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  ocupado = true;
  assertEquals(await lerTrava(pedido()), OCUPADA_LIDA);
});

Deno.test("as contagens que chegam como texto canônico valem; texto fora do padrão não", async () => {
  const texto = com({
    advisory: "0",
    enxerga: "2",
    ledger: "0",
    ledger_existe: "1",
    replica: "0",
  });
  const { lerTrava } = montar({ consultar: eco1(texto) });
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  for (const torto of ["", " 0", "0 ", "00", "01", "+1", "1.0", "0x1", "1e0"]) {
    const { lerTrava: l } = montar({
      consultar: eco1(com({ advisory: torto })),
    });
    assertEquals(
      await l(pedido()),
      NAO_LIDA,
      `advisory=${JSON.stringify(torto)}`,
    );
  }
});

// ── a forma do retorno e o "nunca lança" ───────────────────────────────────

Deno.test("só devolve { lida } ou { lida, livre }, com booleanos, e nunca lança", async () => {
  const casos = [
    eco1(LIVRE),
    eco1(com({ advisory: 1 })),
    async () => {
      throw new Error("boom");
    },
    () => {
      throw new Error("boom síncrono");
    },
    async () => undefined,
    async () => null,
    async () => 42,
    async () => ({ ref: REF_A, projeto: "loja-a", linhas: "x" }),
    () => new Promise(() => {}),
  ];
  for (const consultar of casos) {
    const { lerTrava } = montar({ consultar, timeoutMs: 20 });
    const r = await lerTrava(pedido());
    assert(r !== null && typeof r === "object" && !Array.isArray(r));
    const chaves = Object.keys(r).sort().join(",");
    assert(chaves === "lida" || chaves === "lida,livre", chaves);
    assertEquals(typeof r.lida, "boolean");
    if (r.lida === false) assertEquals(chaves, "lida");
    if (r.lida === true) assertEquals(typeof r.livre, "boolean");
  }
});

Deno.test("só lida:true e livre:true libera; nenhum dos outros resultados tem as duas coisas", async () => {
  const resultados = [
    await montar({ consultar: eco1(LIVRE) }).lerTrava(pedido()),
    await montar({ consultar: eco1(com({ advisory: 1 })) }).lerTrava(pedido()),
    await montar({ consultar: eco([]) }).lerTrava(pedido()),
  ];
  assertEquals(
    resultados.map((r) => r.lida === true && r.livre === true),
    [true, false, false],
  );
});

Deno.test("erro do consultar (síncrono, assíncrono, valor estranho) = lida:false", async () => {
  for (const consultar of [
    () => {
      throw new Error("síncrono");
    },
    async () => {
      throw new Error("assíncrono");
    },
    async () => {
      throw undefined;
    },
    async () => {
      throw { status: 403 };
    },
    () => Promise.reject("texto solto"),
  ]) {
    const { lerTrava } = montar({ consultar });
    assertEquals(await lerTrava(pedido()), NAO_LIDA);
  }
});

Deno.test("a 1ª leitura livre e a 2ª com erro = lida:false (livre exige todas)", async () => {
  let n = 0;
  const { lerTrava } = montar({
    consultar: async (c) => {
      n += 1;
      if (n === 2) throw new Error("a segunda caiu");
      return { ref: c.ref, projeto: c.projeto, linhas: [LIVRE] };
    },
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
});

Deno.test("a 2ª leitura de outra loja (ref que trocou no meio) = lida:false", async () => {
  let n = 0;
  const { lerTrava } = montar({
    consultar: async (c) => ({
      ref: n++ === 0 ? c.ref : REF_B,
      projeto: c.projeto,
      linhas: [LIVRE],
    }),
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
});

// ── o prazo ────────────────────────────────────────────────────────────────

Deno.test("consulta que não responde no prazo = lida:false, e o sinal de cancelamento é disparado", async () => {
  let sinal;
  const { lerTrava, avisos } = montar({
    timeoutMs: 20,
    consultar: (c) => {
      sinal = c.signal;
      return new Promise(() => {});
    },
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
  assertStrictEquals(sinal.aborted, true);
  assertEquals(avisos.at(-1).motivo, "PRAZO");
});

Deno.test("resposta 'livre' que chega DEPOIS do prazo é ignorada", async () => {
  const { lerTrava } = montar({
    timeoutMs: 20,
    consultar: (c) =>
      new Promise((resolve) =>
        setTimeout(
          () => resolve({ ref: c.ref, projeto: c.projeto, linhas: [LIVRE] }),
          80,
        ),
      ),
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
  await new Promise((r) => setTimeout(r, 120)); // deixa o dublê terminar (sem timer solto)
});

Deno.test("a consulta recebe o prazo e o SQL fixo, congelados", async () => {
  const chamadas = [];
  const { lerTrava } = montar({
    timeoutMs: 123,
    consultar: eco1(LIVRE, chamadas),
  });
  await lerTrava(pedido());
  const c = chamadas[0];
  assertEquals(c.timeoutMs, 123);
  assertStrictEquals(c.query, SQL_DA_TRAVA);
  assertEquals(Object.isFrozen(c), true);
  assertEquals(c.ref, REF_A);
  assertEquals(c.projeto, "loja-a");
});

// ── a loja certa ───────────────────────────────────────────────────────────

Deno.test("ref ecoado diferente do pedido = lida:false, mesmo com resposta 'livre'", async () => {
  const { lerTrava } = montar({
    consultar: async (c) => ({
      ref: REF_B,
      projeto: c.projeto,
      linhas: [LIVRE],
    }),
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
});

Deno.test("projeto ecoado diferente do pedido = lida:false", async () => {
  const { lerTrava } = montar({
    consultar: async (c) => ({
      ref: c.ref,
      projeto: "loja-b",
      linhas: [LIVRE],
    }),
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
});

Deno.test("resposta sem ref ou sem projeto ecoado = lida:false", async () => {
  for (const r of [
    { projeto: "loja-a", linhas: [LIVRE] },
    { ref: REF_A, linhas: [LIVRE] },
    { linhas: [LIVRE] },
    { ref: null, projeto: "loja-a", linhas: [LIVRE] },
    { ref: REF_A.toUpperCase(), projeto: "loja-a", linhas: [LIVRE] },
  ]) {
    const { lerTrava } = montar({ consultar: async () => r });
    assertEquals(await lerTrava(pedido()), NAO_LIDA);
  }
});

Deno.test("o par ref/projeto do pedido que não é o do cadastro nem chega a consultar", async () => {
  const chamadas = [];
  const { lerTrava, avisos } = montar({ consultar: eco1(LIVRE, chamadas) });
  // o ref da loja-b com o nome da loja-a
  assertEquals(await lerTrava(pedido({ ref: REF_B })), NAO_LIDA);
  // projeto fora do cadastro
  assertEquals(await lerTrava(pedido({ projeto: "loja-z" })), NAO_LIDA);
  assertEquals(chamadas.length, 0);
  assertEquals(
    avisos.map((a) => a.motivo),
    ["LOJA_DIFERENTE", "LOJA_DIFERENTE"],
  );
});

Deno.test("resolverRef que lança ou devolve lixo = lida:false sem consultar", async () => {
  for (const r of [
    () => {
      throw new Error("cadastro ilegível");
    },
    () => undefined,
    () => null,
    () => 123,
    () => "curto",
  ]) {
    const chamadas = [];
    const { lerTrava } = montar({
      resolverRef: r,
      consultar: eco1(LIVRE, chamadas),
    });
    assertEquals(await lerTrava(pedido()), NAO_LIDA);
    assertEquals(chamadas.length, 0);
  }
});

Deno.test("ref fora do formato de 20 letras não passa nem se o cadastro (de mentira) concordar com ele", async () => {
  const chamadas = [];
  for (const torto of ["ABCDEFGHIJKLMNOPQRST", "curto", `${REF_A}x`, ""]) {
    const { lerTrava } = montar({
      resolverRef: () => torto,
      consultar: eco1(LIVRE, chamadas),
    });
    assertEquals(await lerTrava(pedido({ ref: torto })), NAO_LIDA);
  }
  assertEquals(chamadas.length, 0);
});

Deno.test("linha ou resposta que é instância de classe (não os dados simples do JSON) = lida:false", async () => {
  const comProto = (dados) =>
    Object.assign(Object.create({ herdado: 1 }), dados);
  const { lerTrava } = montar({
    consultar: async (c) => ({
      ref: c.ref,
      projeto: c.projeto,
      linhas: [comProto(LIVRE)],
    }),
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
  const { lerTrava: l2 } = montar({
    consultar: async (c) =>
      comProto({ ref: c.ref, projeto: c.projeto, linhas: [LIVRE] }),
  });
  assertEquals(await l2(pedido()), NAO_LIDA);
  assertEquals(
    await montar({ consultar: eco1(LIVRE) }).lerTrava(comProto(pedido())),
    NAO_LIDA,
  );
});

Deno.test("o cadastro de verdade (lojas.json) resolve o par de uma loja assinante", async () => {
  const loja = Object.values(lojasCjs.carregarLojas().lojas).find(
    (l) => l.classe === "assinante",
  );
  assert(loja, "o cadastro precisa ter ao menos uma assinante");
  const chamadas = [];
  const lerTrava = criarLeitorDeTrava({
    consultar: eco1(LIVRE, chamadas),
    dormir: async () => {},
    esperaEntreLeiturasMs: 0,
  });
  assertEquals(
    await lerTrava({ ref: loja.ref, projeto: loja.projeto, disparo: "d#1" }),
    LIVRE_LIDA,
  );
  // o par trocado pelo da outra ponta não passa
  assertEquals(
    await lerTrava({ ref: REF_A, projeto: loja.projeto, disparo: "d#1" }),
    NAO_LIDA,
  );
  assertEquals(chamadas.length, 2);
});

Deno.test("pedido torto (ref, projeto, disparo ou o próprio pedido) não consulta e dá lida:false", async () => {
  const tortos = [
    undefined,
    null,
    "texto",
    [],
    {},
    pedido({ ref: undefined }),
    pedido({ ref: "ABCDEFGHIJKLMNOPQRST" }),
    pedido({ ref: `${REF_A}x` }),
    pedido({ ref: 12 }),
    pedido({ projeto: undefined }),
    pedido({ projeto: "../x" }),
    pedido({ projeto: "loja-a'; DROP TABLE x; --" }),
    pedido({ projeto: "Loja-A" }),
    pedido({ disparo: undefined }),
    pedido({ disparo: "" }),
    pedido({ disparo: 5 }),
    pedido({ disparo: "x".repeat(201) }),
  ];
  const chamadas = [];
  const { lerTrava } = montar({ consultar: eco1(LIVRE, chamadas) });
  for (const t of tortos)
    assertEquals(await lerTrava(t), NAO_LIDA, JSON.stringify(t));
  assertEquals(chamadas.length, 0);
});

// ── a resposta torta ───────────────────────────────────────────────────────

Deno.test("resposta vazia ou de forma errada = lida:false", async () => {
  const respostas = [
    undefined,
    null,
    "livre",
    7,
    [],
    {},
    { ref: REF_A, projeto: "loja-a" },
    { ref: REF_A, projeto: "loja-a", linhas: undefined },
    { ref: REF_A, projeto: "loja-a", linhas: null },
    { ref: REF_A, projeto: "loja-a", linhas: {} },
    { ref: REF_A, projeto: "loja-a", linhas: "x" },
    { ref: REF_A, projeto: "loja-a", linhas: [] }, // vazio NÃO é "sem trava"
    { ref: REF_A, projeto: "loja-a", linhas: [null] },
    { ref: REF_A, projeto: "loja-a", linhas: [[]] },
    { ref: REF_A, projeto: "loja-a", linhas: [Object.values(LIVRE)] },
    { ref: REF_A, projeto: "loja-a", linhas: ["0"] },
  ];
  for (const r of respostas) {
    const { lerTrava } = montar({ consultar: async () => r });
    assertEquals(await lerTrava(pedido()), NAO_LIDA, JSON.stringify(r));
  }
});

Deno.test("mais de uma linha (mesmo que todas livres) = lida:false", async () => {
  for (const linhas of [
    [LIVRE, LIVRE],
    [LIVRE, com({ advisory: 1 })],
    [com({ advisory: 1 }), LIVRE],
    [LIVRE, null],
    [LIVRE, {}],
  ]) {
    const { lerTrava } = montar({ consultar: eco(linhas) });
    assertEquals(await lerTrava(pedido()), NAO_LIDA);
  }
});

Deno.test("coluna a mais, a menos ou com outro nome = lida:false", async () => {
  const sem = (c) => {
    const l = { ...LIVRE };
    delete l[c];
    return l;
  };
  const renomeada = (c) => {
    const { [c]: v, ...resto } = LIVRE;
    return { ...resto, [`${c}_x`]: v };
  };
  const linhas = [
    ...COLUNAS_DA_TRAVA.map(sem),
    ...COLUNAS_DA_TRAVA.map(renomeada),
    { ...LIVRE, extra: 0 },
    { ...LIVRE, advisory_a_mais: 1 },
    { ...LIVRE, zzz: 0 }, // a mais, e por último na ordem alfabética
  ];
  assertEquals(COLUNAS_DA_TRAVA.length, 5);
  for (const l of linhas) {
    const { lerTrava } = montar({ consultar: eco1(l) });
    assertEquals(await lerTrava(pedido()), NAO_LIDA, JSON.stringify(l));
  }
});

Deno.test("contagem que não é número inteiro não negativo = lida:false (em qualquer coluna)", async () => {
  const tortas = [
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    -1,
    -0.5,
    0.5,
    1.5,
    2 ** 60,
    false,
    true,
    "abc",
    [],
    [0],
    {},
    { valueOf: () => 0 },
  ];
  for (const coluna of COLUNAS_DA_TRAVA)
    for (const v of tortas) {
      const { lerTrava } = montar({
        consultar: eco1(com({ [coluna]: v })),
      });
      assertEquals(
        await lerTrava(pedido()),
        NAO_LIDA,
        `${coluna}=${String(v)}`,
      );
    }
});

Deno.test("banco fora do esperado (sem ledger, vista de locks cega, réplica) = lida:false", async () => {
  for (const [muda, quando] of [
    [{ ledger_existe: 0 }, "o ledger não existe: não é um banco de loja"],
    [{ ledger_existe: 2 }, "mais de um ledger"],
    [{ enxerga: 0 }, "o pg_locks não mostrou nem o próprio processo"],
    [{ replica: 1 }, "réplica: os locks do primário não aparecem"],
  ]) {
    const { lerTrava } = montar({ consultar: eco1(com(muda)) });
    assertEquals(await lerTrava(pedido()), NAO_LIDA, quando);
  }
});

Deno.test("o linha com trava e canário errado não vira livre de jeito nenhum", async () => {
  const { lerTrava } = montar({
    consultar: eco1(com({ advisory: 1, ledger_existe: 0 })),
  });
  const r = await lerTrava(pedido());
  assertNotEquals(r.livre, true);
});

// ── o SQL: só leitura, um comando, sempre o mesmo ──────────────────────────

const SEM_TEXTOS = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''");

Deno.test("o SQL é um único SELECT só de leitura, sem ponto e vírgula", () => {
  assertEquals(typeof SQL_DA_TRAVA, "string");
  assert(SQL_DA_TRAVA.length > 100);
  assert(/^\s*SELECT\b/i.test(SQL_DA_TRAVA));
  assertEquals(SQL_DA_TRAVA.includes(";"), false); // nem o do fim
  assertEquals(contarStatements(SQL_DA_TRAVA), 1); // o MESMO contador do conferir
  const corpo = SEM_TEXTOS(SQL_DA_TRAVA);
  // cada palavra do SQL (fora dos textos entre aspas), em maiúsculas
  const palavras = new Set(corpo.toUpperCase().split(/[^A-Z0-9_]+/));
  for (const proibida of [
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "CREATE",
    "TRUNCATE",
    "GRANT",
    "REVOKE",
    "COPY",
    "CALL",
    "DO",
    "LOCK",
    "SET",
    "INTO",
    "FOR",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "VACUUM",
    "ANALYZE",
    "EXECUTE",
    "MERGE",
    "REINDEX",
    "REFRESH",
    "NOTIFY",
    "LISTEN",
  ])
    assertEquals(
      palavras.has(proibida),
      false,
      `o SQL tem a palavra ${proibida}`,
    );
  // nenhuma função que toma trava, mata sessão ou grava
  assertEquals(
    /pg_(?:try_)?advisory|pg_terminate|pg_cancel|pg_sleep|nextval|setval|set_config|lo_|dblink|pg_read|pg_ls/i.test(
      corpo,
    ),
    false,
  );
  // só lê as visões e catálogos esperados
  const lidas = [...corpo.matchAll(/\b(?:FROM|JOIN)\s+([A-Za-z_.]+)/gi)].map(
    (m) => m[1],
  );
  assertEquals([...new Set(lidas)].sort(), [
    "pg_catalog.pg_class",
    "pg_catalog.pg_database",
    "pg_catalog.pg_locks",
    "pg_catalog.pg_namespace",
  ]);
});

Deno.test("o SQL procura exatamente a trava do apply: advisory 20261201,1 (duas chaves) e escrita no ledger", () => {
  assert(/classid\s*=\s*20261201\b/.test(SQL_DA_TRAVA));
  assert(/objid\s*=\s*1\b/.test(SQL_DA_TRAVA));
  assert(/objsubid\s*=\s*2\b/.test(SQL_DA_TRAVA)); // a forma de duas chaves int4
  assert(/locktype\s*=\s*'advisory'/.test(SQL_DA_TRAVA));
  assert(/nspname\s*=\s*'supabase_migrations'/.test(SQL_DA_TRAVA));
  assert(/relname\s*=\s*'schema_migrations'/.test(SQL_DA_TRAVA));
  assert(/'ShareRowExclusiveLock'/.test(SQL_DA_TRAVA)); // a tranca da f3a4238f7
  assert(/'RowExclusiveLock'/.test(SQL_DA_TRAVA)); // quem grava no ledger sem a tranca
  // leitura de locks de OUTRO banco não vale: tudo é do banco atual
  assert(/current_database\(\)/.test(SQL_DA_TRAVA));
  // ...e as DUAS leituras de pg_locks (advisory e ledger) filtram pelo banco atual
  assertEquals(SQL_DA_TRAVA.split("l.database = (SELECT d.oid").length - 1, 2);
  // as colunas que a resposta tem de trazer, uma a uma
  const apelidos = [...SQL_DA_TRAVA.matchAll(/\bAS\s+([a-z_]+)\b/g)]
    .map((m) => m[1])
    .sort();
  assertEquals(apelidos, [...COLUNAS_DA_TRAVA]);
});

Deno.test("a chave da trava do SQL é a que o aplicar-migrations.cjs toma", async () => {
  const { readFileSync } = await import("node:fs");
  const apply = readFileSync(
    new URL("../scripts/publicacao/aplicar-migrations.cjs", import.meta.url),
    "utf8",
  );
  assert(apply.includes("const CHAVE_DA_TRAVA = '20261201, 1';"));
  assert(
    apply.includes(
      "LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;",
    ),
  );
});

Deno.test("o texto enviado é o mesmo para qualquer loja e em toda leitura (nada do pedido entra no SQL)", async () => {
  const chamadas = [];
  const { lerTrava } = montar({ consultar: eco1(LIVRE, chamadas) });
  await lerTrava(pedido());
  await lerTrava(pedido({ ref: REF_B, projeto: "loja-b", disparo: "outro#9" }));
  assertEquals(chamadas.length, 4);
  for (const c of chamadas) {
    assertStrictEquals(c.query, SQL_DA_TRAVA);
    assertEquals(c.query.includes(c.ref), false);
    assertEquals(c.query.includes(c.projeto), false);
  }
});

// ── segredo ────────────────────────────────────────────────────────────────

Deno.test("nenhum segredo sai no retorno nem no que o leitor conta de si", async () => {
  const quentes = [
    async () => {
      throw new Error(`HTTP 401: Bearer ${TOKEN}`);
    },
    async () => {
      const e = new Error(`falhou com ${TOKEN}`);
      e.status = 401;
      e.stack = `pilha ${TOKEN}`;
      throw e;
    },
    async (c) => ({
      ref: c.ref,
      projeto: c.projeto,
      linhas: [{ ...LIVRE, advisory: TOKEN }],
      token: TOKEN,
    }),
    async () => ({ ref: TOKEN, projeto: TOKEN, linhas: [TOKEN] }),
    async () => TOKEN,
    () => Promise.reject(TOKEN),
  ];
  for (const consultar of quentes) {
    const { lerTrava, avisos } = montar({ consultar });
    const r = await lerTrava(pedido());
    assertEquals(r, NAO_LIDA);
    const tudo = JSON.stringify({ r, avisos });
    assertEquals(tudo.includes(TOKEN), false);
    assertEquals(tudo.includes("sbp_"), false);
    assertEquals(tudo.includes("Bearer"), false);
    for (const a of avisos) {
      assertEquals(Object.keys(a).sort(), [
        "disparo",
        "leitura",
        "motivo",
        "projeto",
        "ref",
      ]);
      assertEquals(/^[A-Z_]+$/.test(a.motivo), true);
    }
  }
});

Deno.test("o texto do pedido que vai ao diagnóstico passa pelo saneamento (nada de quebra de linha nem de segredo colado)", async () => {
  const { lerTrava, avisos } = montar({ consultar: eco1(LIVRE) });
  await lerTrava({
    ref: REF_A,
    projeto: "loja-a\n::error::forjado",
    disparo: `d#1\n${TOKEN}`,
  });
  const a = avisos.at(-1);
  assertEquals(a.motivo, "ENTRADA");
  assertEquals(/[^A-Za-z0-9._?()-]/.test(a.projeto), false);
  assertEquals(/[^A-Za-z0-9._?()#-]/.test(a.disparo), false);
  assertEquals(a.projeto.length <= 40, true);
  assertEquals(a.disparo.length <= 80, true);
});

Deno.test("diagnóstico que lança, ou que nem é função, não derruba nem muda o resultado", async () => {
  const { lerTrava } = montar({
    consultar: eco1(LIVRE),
    diagnostico: () => {
      throw new Error(TOKEN);
    },
  });
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  const { lerTrava: l2 } = montar({
    consultar: async () => {
      throw new Error("x");
    },
    diagnostico: () => {
      throw new Error(TOKEN);
    },
  });
  assertEquals(await l2(pedido()), NAO_LIDA);
  assertThrows(
    () =>
      criarLeitorDeTrava({
        consultar: eco1(LIVRE),
        diagnostico: "não é função",
      }),
    TypeError,
  );
});

// ── ligação, concorrência e pureza ─────────────────────────────────────────

Deno.test("duas leituras ao mesmo tempo, de lojas diferentes, não se misturam", async () => {
  const consultar = async (c) => {
    // a loja-a demora mais que a loja-b: as respostas chegam trocadas de ordem
    await new Promise((r) => setTimeout(r, c.projeto === "loja-a" ? 30 : 5));
    return {
      ref: c.ref,
      projeto: c.projeto,
      linhas: [c.projeto === "loja-a" ? LIVRE : com({ advisory: 1 })],
    };
  };
  const { lerTrava } = montar({ consultar });
  const [a, b] = await Promise.all([
    lerTrava(pedido()),
    lerTrava(pedido({ ref: REF_B, projeto: "loja-b", disparo: "b#1" })),
  ]);
  assertEquals(a, LIVRE_LIDA);
  assertEquals(b, OCUPADA_LIDA);
});

Deno.test("não muda o pedido recebido nem as linhas devolvidas; mesma resposta duas vezes", async () => {
  const p = Object.freeze(pedido());
  const linha = Object.freeze({ ...LIVRE });
  const linhas = Object.freeze([linha]);
  const { lerTrava } = montar({
    consultar: async (c) =>
      Object.freeze({ ref: c.ref, projeto: c.projeto, linhas }),
  });
  const antes = JSON.stringify([p, linhas]);
  assertEquals(await lerTrava(p), LIVRE_LIDA);
  assertEquals(await lerTrava(p), LIVRE_LIDA);
  assertEquals(JSON.stringify([p, linhas]), antes);
});

Deno.test("devolve um objeto novo a cada chamada (quem recebe não contamina o próximo)", async () => {
  const { lerTrava } = montar({ consultar: eco1(LIVRE) });
  const a = await lerTrava(pedido());
  a.livre = false;
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  const { lerTrava: l2 } = montar({ consultar: eco([]) });
  const n1 = await l2(pedido());
  n1.lida = true;
  n1.livre = true;
  assertEquals(await l2(pedido()), NAO_LIDA);
});

Deno.test("o padrão é MAIS de uma leitura, com espera entre elas", async () => {
  const chamadas = [];
  const dormidas = [];
  const lerTrava = criarLeitorDeTrava({
    resolverRef,
    consultar: eco1(LIVRE, chamadas),
    dormir: async (ms) => {
      dormidas.push(ms);
    },
  });
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  assert(chamadas.length >= 2);
  assertEquals(dormidas.length, chamadas.length - 1);
  assert(dormidas.every((ms) => ms > 0));
});

Deno.test("N leituras configuradas = N consultas, todas precisam estar livres", async () => {
  const chamadas = [];
  const { lerTrava, dormidas } = montar({
    leituras: 4,
    consultar: eco1(LIVRE, chamadas),
  });
  assertEquals(await lerTrava(pedido()), LIVRE_LIDA);
  assertEquals(chamadas.length, 4);
  assertEquals(dormidas.length, 3);
  let n = 0;
  const { lerTrava: l2 } = montar({
    leituras: 4,
    consultar: async (c) => ({
      ref: c.ref,
      projeto: c.projeto,
      linhas: [++n === 4 ? com({ ledger: 1 }) : LIVRE],
    }),
  });
  assertEquals(await l2(pedido()), OCUPADA_LIDA); // só a última viu a trava
});

Deno.test("dormir que falha = lida:false (o livre não sai sem a 2ª leitura)", async () => {
  const { lerTrava } = montar({
    consultar: eco1(LIVRE),
    dormir: async () => {
      throw new Error("relógio quebrado");
    },
  });
  assertEquals(await lerTrava(pedido()), NAO_LIDA);
});

Deno.test("opções inválidas na montagem falham alto (erro de ligação, não resposta de loja)", () => {
  const ok = { consultar: eco1(LIVRE) };
  assertThrows(() => criarLeitorDeTrava(), TypeError);
  assertThrows(() => criarLeitorDeTrava({}), TypeError);
  assertThrows(() => criarLeitorDeTrava({ consultar: "x" }), TypeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, leituras: 1 }), RangeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, leituras: 0 }), RangeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, leituras: 6 }), RangeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, leituras: 2.5 }), RangeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, timeoutMs: 0 }), RangeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, timeoutMs: -5 }), RangeError);
  assertThrows(
    () => criarLeitorDeTrava({ ...ok, timeoutMs: Number.NaN }),
    RangeError,
  );
  assertThrows(
    () => criarLeitorDeTrava({ ...ok, esperaEntreLeiturasMs: -1 }),
    RangeError,
  );
  assertThrows(() => criarLeitorDeTrava({ ...ok, dormir: 5 }), TypeError);
  assertThrows(() => criarLeitorDeTrava({ ...ok, resolverRef: 5 }), TypeError);
});
