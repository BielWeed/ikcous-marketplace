// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: chaves vêm de mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/conferir-frota.mjs — blindagem de Escala 300:
 *
 *  A) Paginação de aliases Vercel (/v4/aliases) para 300-900 domínios:
 *     - 350+ e 900 domínios (com previews = 1.360 aliases) paginados em 4-14
 *       páginas com `next` estritamente decrescente -> COMPLETO, sem perdas;
 *     - sobreposição de fronteira (mesmo `createdAt`, repetição por `alias` ou
 *       `uid`) -> deduplicado sem perder nenhum;
 *     - múltiplo exato de `limit` (última página só repete a fronteira e traz
 *       `next: null`) -> COMPLETO sem duplicação;
 *     - cursor `pagination.next` estagnado (`next === anterior` mesmo trazendo
 *       itens novos, `next === until`, `next > until`, cursor opaco repetido ou
 *       ciclo) -> falha fechada IMEDIATA (`listaCompleta: false`, 0 chamadas
 *       desperdiçadas além da página que estagnou) com diagnóstico claro;
 *     - `pagination.next` malformado (`NaN`, `Infinity`, só espaços) -> fora
 *       do contrato (`ok: false`).
 *
 *  B) Orientação de endereço encaminhado (308 + `x-ikcous-porteiro: encaminha`
 *     fora de `politica.json` / `enderecosEsperados`):
 *     - continua bloqueando como `ESTADO_INESPERADO` (nunca `OK`), sem falso
 *       `LOJA_TROCADA` nem `CANONICO_INVALIDO`, nomeando a entrada exata
 *       `{ dominio, estado: "redirecionamento", para }` para `politica.json`;
 *     - sem `x-ikcous-porteiro: encaminha`, divergente entre amostras ou com
 *       `caderneta: "reserva"`, as travas originais permanecem intactas.
 *
 * Dublês com dados inventados: nenhuma rede, nenhum CLI.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  classificar,
  conferirFrota,
  consultarVercel,
  inventariar,
} from "../scripts/frota/conferir-frota.mjs";

const PROJETO = "prj_ESCALA300";
const TIME = "team_ESCALA300";
const DPL = "dpl_ESCALA300";
const SHA = "a".repeat(40);
const IDENT = "b".repeat(64);
const REF_A = "a".repeat(20);

const POLITICA = {
  projetoVercel: { id: PROJETO, time: TIME },
  enderecosEsperados: [],
  aliasesDePreview: ["^preview-.+\\.vercel\\.app$"],
  enderecosDeReserva: [],
};

function aliasItem(alias, { createdAt, uid, deploymentId = DPL } = {}) {
  return {
    ...(uid ? { uid } : {}),
    alias,
    deploymentId,
    projectId: PROJETO,
    ...(createdAt !== undefined ? { createdAt } : {}),
  };
}

/**
 * Simula `/v4/aliases` fiel à Vercel: lista ordenada por `createdAt` DESC,
 * `until` estritamente menor (`<`), `pagination.next` = `createdAt` do último
 * item quando a página sai cheia (ou quando sobram itens).
 */
function vercelPorLista(itens, { nextQuandoCheiaSemResto = false } = {}) {
  const chamadas = [];
  const executor = async (caminho) => {
    if (caminho.startsWith("/v9/projects/")) {
      return { targets: { production: { id: DPL } } };
    }
    if (!caminho.startsWith("/v4/aliases?")) {
      throw new Error(`caminho inesperado: ${caminho}`);
    }
    chamadas.push(caminho);
    const q = new URL(`https://x${caminho}`).searchParams;
    const limite = Number(q.get("limit"));
    const ate = q.has("until")
      ? Number(q.get("until"))
      : Number.POSITIVE_INFINITY;
    const resto = itens.filter((a) => a.createdAt < ate);
    const pagina = resto.slice(0, limite);
    const temMais = nextQuandoCheiaSemResto
      ? pagina.length === limite
      : resto.length > limite;
    return {
      aliases: pagina,
      pagination: {
        next: temMais && pagina.length ? pagina.at(-1).createdAt : null,
      },
    };
  };
  return { executor, chamadas };
}

/** Executor com fila explícita de respostas de `/v4/aliases?`. */
function vercelPorPaginas(paginas) {
  const chamadas = [];
  const executor = async (caminho) => {
    if (caminho.startsWith("/v9/projects/")) {
      return { targets: { production: { id: DPL } } };
    }
    if (!caminho.startsWith("/v4/aliases?")) {
      throw new Error(`caminho inesperado: ${caminho}`);
    }
    chamadas.push(caminho);
    const idx = chamadas.length - 1;
    if (idx >= paginas.length) {
      throw new Error(`chamada extra inesperada #${idx + 1}: ${caminho}`);
    }
    return paginas[idx];
  };
  return { executor, chamadas };
}

function fetchLojaOk(dominios = {}) {
  return async (url) => {
    const u = new URL(url);
    const cfg = dominios[u.hostname];
    if (!cfg) return new Response("nao existe", { status: 404 });
    if (u.pathname === "/version.json") {
      return new Response(
        JSON.stringify({
          codeVersion: "1.5.262",
          codeSha: SHA,
          identityRevision: IDENT,
          version: `1.5.262-sha.${SHA.slice(0, 7)}-identity.${IDENT}`,
          source: "database",
          promotable: true,
        }),
      );
    }
    if (cfg.tipo === "encaminha") {
      const headers = {
        "x-ikcous-porteiro": cfg.porteiro ?? "encaminha",
        "x-ikcous-caderneta": cfg.caderneta ?? "hit",
        ...(cfg.location ? { location: cfg.location } : {}),
      };
      return new Response(cfg.body ?? "", {
        status: cfg.status ?? 308,
        headers,
      });
    }
    const ficha = JSON.stringify({
      identidade: { publicUrl: `https://${cfg.publicUrlHost ?? u.hostname}` },
      conexao: { publishableKey: `sb_publishable_${cfg.ref}` },
    });
    return new Response(
      `<title>${cfg.titulo}</title><script src="https://${cfg.ref}.supabase.co/x.js"></script><script id="ikcous-loja">${ficha}</script>`,
      { headers: { "x-ikcous-caderneta": "hit", "x-ikcous-porteiro": "ok" } },
    );
  };
}

// -------------------------------------------------- Parte A: paginação 300-900

Deno.test("paginação 300: 350 aliases em 4 páginas com next estritamente decrescente = COMPLETO, todos presentes", async () => {
  const itens = Array.from({ length: 350 }, (_, i) =>
    aliasItem(`loja-${i}.com.br`, {
      uid: `al_${i}`,
      createdAt: 1_790_000_000_000 - i * 10,
    }),
  );
  const { executor, chamadas } = vercelPorLista(itens);
  const r = await consultarVercel(POLITICA, [], executor, 100);
  assertEquals(r.ok, true, r.erro);
  assertEquals(r.listaCompleta, true);
  assertEquals(r.avisos, []);
  assertEquals(chamadas.length, 4);
  assertEquals(r.aliasesProjeto.length, 350);
  assertEquals(
    new Set(r.aliasesProjeto.map((a) => a.alias)).size,
    350,
    "todos os 350 aliases únicos presentes",
  );
});

Deno.test("paginação 300: 900 domínios de produção + 460 previews (1.360 aliases, 14 páginas) cabem no teto e saem COMPLETOS", async () => {
  const itens = [
    ...Array.from({ length: 900 }, (_, i) =>
      aliasItem(`loja-${i}.example.com.br`, {
        uid: `prod_${i}`,
        createdAt: 1_790_000_010_000 - i,
      }),
    ),
    ...Array.from({ length: 460 }, (_, i) =>
      aliasItem(`preview-pr-${i}.vercel.app`, {
        uid: `prev_${i}`,
        createdAt: 1_790_000_005_000 - i,
      }),
    ),
  ];
  const { executor, chamadas } = vercelPorLista(itens);
  const r = await consultarVercel(POLITICA, [], executor, 100);
  assertEquals(r.ok, true, r.erro);
  assertEquals(r.listaCompleta, true);
  assertEquals(r.avisos, []);
  assertEquals(r.aliasesProjeto.length, 1360);
  assertEquals(chamadas.length, 14);
});

Deno.test("paginação 300: múltiplo exato de limit (300 aliases) onde a última página só repete a fronteira com next=null = COMPLETO", async () => {
  const itens = Array.from({ length: 300 }, (_, i) =>
    aliasItem(`exata-${i}.com.br`, {
      uid: `ex_${i}`,
      createdAt: 1_790_000_000_000 - i,
    }),
  );
  // Página cheia devolve next mesmo quando não há mais itens antigos;
  // a página seguinte com next+1 devolve só o último item repetido e next=null.
  const { executor, chamadas } = vercelPorLista(itens, {
    nextQuandoCheiaSemResto: true,
  });
  const r = await consultarVercel(POLITICA, [], executor, 100);
  assertEquals(r.ok, true, r.erro);
  assertEquals(r.listaCompleta, true);
  assertEquals(r.avisos, []);
  assertEquals(r.aliasesProjeto.length, 300);
  assertEquals(chamadas.length, 4);
});

Deno.test("paginação 300: sobreposição de fronteira no mesmo createdAt e repetição por alias/uid -> deduplicado sem perder nenhum", async () => {
  // 85 itens acima de 5000, 30 empatados em createdAt=5000 (atravessam a fronteira
  // da página 1 para a página 2 com limit=100), 40 itens abaixo de 5000 = 155 total.
  const itens = [
    ...Array.from({ length: 85 }, (_, i) =>
      aliasItem(`acima-${i}.com.br`, { uid: `u_a_${i}`, createdAt: 6000 - i }),
    ),
    ...Array.from({ length: 30 }, (_, i) =>
      aliasItem(`empate-${i}.com.br`, { uid: `u_e_${i}`, createdAt: 5000 }),
    ),
    ...Array.from({ length: 40 }, (_, i) =>
      aliasItem(`abaixo-${i}.com.br`, { uid: `u_b_${i}`, createdAt: 4999 - i }),
    ),
  ];
  const { executor, chamadas } = vercelPorLista(itens);
  const r = await consultarVercel(POLITICA, [], executor, 100);
  assertEquals(r.ok, true, r.erro);
  assertEquals(r.listaCompleta, true);
  assertEquals(chamadas.length, 2);
  assertEquals(r.aliasesProjeto.length, 155);
  assertEquals(new Set(r.aliasesProjeto.map((a) => a.alias)).size, 155);
  for (let i = 0; i < 30; i++) {
    assert(
      r.aliasesProjeto.some((a) => a.alias === `empate-${i}.com.br`),
      `faltou empate-${i}.com.br`,
    );
  }

  // Sobreposição explícita com mesmo `uid` entre páginas não duplica
  const { executor: execUid } = vercelPorPaginas([
    {
      aliases: [
        aliasItem("a.com.br", { uid: "al_shared", createdAt: 2000 }),
        aliasItem("b.com.br", { uid: "al_2", createdAt: 1000 }),
      ],
      pagination: { next: 1000 },
    },
    {
      aliases: [
        aliasItem("b.com.br", { uid: "al_2", createdAt: 1000 }),
        aliasItem("a-alias-duplicado-uid.com.br", {
          uid: "al_shared",
          createdAt: 900,
        }),
        aliasItem("c.com.br", { uid: "al_3", createdAt: 800 }),
      ],
      pagination: { next: null },
    },
  ]);
  const rUid = await consultarVercel(POLITICA, [], execUid, 2);
  assertEquals(rUid.ok, true, rUid.erro);
  assertEquals(rUid.listaCompleta, true);
  assertEquals(
    rUid.aliasesProjeto.map((a) => a.alias),
    ["a.com.br", "b.com.br", "c.com.br"],
  );
});

Deno.test("paginação 300: >100 aliases com o mesmo createdAt (empate de promote) trazendo itens novos na pág 2 -> falha fechado IMEDIATA na pág 2, 0 chamadas desperdiçadas", async () => {
  // 40 itens em t=6000 + 150 itens em t=5000 + 50 itens em t=4000, limit=100:
  // Pág 1 devolve 40 de 6000 + 60 de 5000, next=5000 -> pede until=5001.
  // Pág 2 (until=5001) devolve 60 repetidos + 40 NOVOS de 5000, next=5000!
  // Sem checagem de cursor, o código antigo desperdiçava a 3ª chamada com until=5001.
  const itens = [
    ...Array.from({ length: 40 }, (_, i) =>
      aliasItem(`antes-${i}.com.br`, { uid: `p_${i}`, createdAt: 6000 - i }),
    ),
    ...Array.from({ length: 150 }, (_, i) =>
      aliasItem(`lote-${i}.com.br`, { uid: `l_${i}`, createdAt: 5000 }),
    ),
    ...Array.from({ length: 50 }, (_, i) =>
      aliasItem(`depois-${i}.com.br`, { uid: `d_${i}`, createdAt: 4000 - i }),
    ),
  ];
  const { executor, chamadas } = vercelPorLista(itens);
  const r = await consultarVercel(POLITICA, [], executor, 100);
  assertEquals(r.ok, true, r.erro);
  assertEquals(r.listaCompleta, false);
  assertEquals(
    chamadas.length,
    2,
    `não pode gastar 3ª chamada repetindo until=5001: ${chamadas.join(" | ")}`,
  );
  assert(
    r.avisos.some((a) => a.includes("estagnado") && a.includes("createdAt")),
    `aviso deve explicar cursor estagnado/createdAt empatado: ${r.avisos.join(" | ")}`,
  );
  assert(
    r.avisos.some((a) => a.includes("INCOMPLETA")),
    r.avisos.join(" | "),
  );
});

Deno.test("paginação 300: cursor next === until e next > until (mesmo com aliases novos) -> falha fechado IMEDIATA na pág 2, sem chamar pág 3", async () => {
  for (const [rotulo, nextP2] of [
    ["next === anterior", 1000],
    ["next === until", 1001],
    ["next > until (numérico)", 2500],
    ["next > until (string numérica)", "2500"],
  ]) {
    const { executor, chamadas } = vercelPorPaginas([
      {
        aliases: [aliasItem("a.com.br", { createdAt: 1000 })],
        pagination: { next: 1000 },
      },
      {
        aliases: [aliasItem("b.com.br", { createdAt: 1000 })],
        pagination: { next: nextP2 },
      },
      {
        aliases: [aliasItem("c.com.br", { createdAt: 500 })],
        pagination: { next: null },
      },
    ]);
    const r = await consultarVercel(POLITICA, [], executor, 100);
    assertEquals(r.ok, true, `${rotulo}: ${r.erro}`);
    assertEquals(r.listaCompleta, false, rotulo);
    assertEquals(
      chamadas.length,
      2,
      `${rotulo}: 0 chamadas além da página que estagnou`,
    );
    assert(
      r.avisos.some((a) => a.includes("estagnado") && a.includes("página 2")),
      `${rotulo}: ${r.avisos.join(" | ")}`,
    );
  }
});

Deno.test("paginação 300: cursor opaco repetido ou em ciclo (com aliases novos) -> falha fechado imediata sem laço", async () => {
  // Repetição imediata
  const { executor: execRep, chamadas: chRep } = vercelPorPaginas([
    { aliases: [aliasItem("a.com.br")], pagination: { next: "cur-A" } },
    { aliases: [aliasItem("b.com.br")], pagination: { next: "cur-A" } },
    { aliases: [aliasItem("c.com.br")], pagination: { next: null } },
  ]);
  const rRep = await consultarVercel(POLITICA, [], execRep, 100);
  assertEquals(rRep.ok, true);
  assertEquals(rRep.listaCompleta, false);
  assertEquals(chRep.length, 2);
  assert(
    rRep.avisos.some((a) => a.includes("repetido") && a.includes("cur-A")),
    rRep.avisos.join(" | "),
  );

  // Ciclo A -> B -> A
  const { executor: execCiclo, chamadas: chCiclo } = vercelPorPaginas([
    { aliases: [aliasItem("a.com.br")], pagination: { next: "cur-A" } },
    { aliases: [aliasItem("b.com.br")], pagination: { next: "cur-B" } },
    { aliases: [aliasItem("c.com.br")], pagination: { next: "cur-A" } },
    { aliases: [aliasItem("d.com.br")], pagination: { next: null } },
  ]);
  const rCiclo = await consultarVercel(POLITICA, [], execCiclo, 100);
  assertEquals(rCiclo.ok, true);
  assertEquals(rCiclo.listaCompleta, false);
  assertEquals(chCiclo.length, 3);
  assert(
    rCiclo.avisos.some((a) => a.includes("repetido") && a.includes("cur-A")),
    rCiclo.avisos.join(" | "),
  );
});

Deno.test("paginação 300: pagination.next NaN, Infinity ou só espaços = fora do contrato (ok:false)", async () => {
  for (const nextRuim of [Number.NaN, Number.POSITIVE_INFINITY, "   "]) {
    const { executor } = vercelPorPaginas([
      { aliases: [aliasItem("a.com.br")], pagination: { next: nextRuim } },
    ]);
    const r = await consultarVercel(POLITICA, [], executor, 100);
    assertEquals(r.ok, false, String(nextRuim));
    assertStringIncludes(r.erro, "pagination.next fora do formato");
  }
});

Deno.test("paginação 300 ponta a ponta: estagnação de cursor em inventariar e conferirFrota -> PARCIAL, ok=false, relatório com diagnóstico", async () => {
  const { executor, chamadas } = vercelPorPaginas([
    { aliases: [aliasItem("a.com.br")], pagination: { next: 5000 } },
    { aliases: [aliasItem("b.com.br")], pagination: { next: 5001 } },
    { aliases: [aliasItem("c.com.br")], pagination: { next: null } },
  ]);
  const fetchImpl = fetchLojaOk({
    "a.com.br": { ref: REF_A, titulo: "Loja A" },
    "b.com.br": { ref: "b".repeat(20), titulo: "Loja B" },
  });
  const inv = await inventariar(POLITICA, {
    pedirVercel: true,
    executorVercel: executor,
    fetchImpl,
  });
  assertEquals(inv.completo, false);
  assertEquals(inv.origem, "vercel");
  assertEquals(
    inv.motivoParcial,
    "a lista de aliases da Vercel veio incompleta",
  );
  assertEquals(chamadas.length, 2);

  const res = await conferirFrota(POLITICA, {
    sha: SHA,
    pedirVercel: true,
    inventarioPronto: inv,
    fetchImpl,
  });
  assertEquals(res.ok, false);
  assertEquals(res.inventario.completo, false);
  assertStringIncludes(res.relatorio, "inventário: PARCIAL");
  assertStringIncludes(res.relatorio, "cursor pagination.next estagnado");
});

// -------------------------------------------------- Parte B: endereço encaminhado

const CTX = {
  shaEsperado: SHA,
  identidadeRef: IDENT,
  codeVersionRef: "1.5.262",
  cruzado: {},
  canonicos: new Set(["nova-loja.com.br"]),
};

function versaoOk() {
  return {
    codeVersion: "1.5.262",
    codeSha: SHA,
    identityRevision: IDENT,
    version: `1.5.262-sha.${SHA.slice(0, 7)}-identity.${IDENT}`,
    source: "database",
    promotable: true,
  };
}

function sondaEncaminha(dominio, extra = {}) {
  const base = {
    status: 308,
    caderneta: "hit",
    porteiro: "encaminha",
    estado: null,
    refPorteiro: null,
    location: "https://nova-loja.com.br/?t=123",
    titulo: null,
    refs: [],
    publicUrl: null,
    ...extra,
  };
  const amostras = [base, base, base];
  return {
    dominio,
    versao: versaoOk(),
    erroVersao: null,
    errosPagina: [],
    amostras,
    redirecionamento: null,
    ficha: { ...base, estavel: true },
  };
}

Deno.test("Parte B classificar: 308 com x-ikcous-porteiro: encaminha fora de politica.json -> ESTADO_INESPERADO com instrução exata (nunca LOJA_TROCADA nem OK)", () => {
  const dominio = "antiga-loja.vercel.app";
  const r = classificar(
    { dominio, esperado: null },
    sondaEncaminha(dominio),
    CTX,
  );
  assertEquals(r.classe, "ESTADO_INESPERADO", JSON.stringify(r));
  assertEquals(r.achados.length, 1, JSON.stringify(r.achados));
  assertStringIncludes(
    r.achados[0].motivo,
    "endereço que encaminha sem declaração em politica.json",
  );
  assertStringIncludes(r.achados[0].motivo, dominio);
  assertStringIncludes(r.achados[0].motivo, '"estado": "redirecionamento"');
  assertStringIncludes(r.achados[0].motivo, '"para": "nova-loja.com.br"');
  assertStringIncludes(r.achados[0].motivo, "enderecosEsperados");
});

Deno.test("Parte B classificar: 308 encaminha com caderneta miss e sem Location válido -> ESTADO_INESPERADO com placeholder <destino>", () => {
  const dominio = "www.nova-loja.com.br";
  for (const location of [null, "http://inseguro.com.br/", "nao-e-url"]) {
    const r = classificar(
      { dominio, esperado: null },
      sondaEncaminha(dominio, { caderneta: "miss", location }),
      CTX,
    );
    assertEquals(r.classe, "ESTADO_INESPERADO", String(location));
    assertStringIncludes(
      r.achados[0].motivo,
      "endereço que encaminha sem declaração em politica.json",
    );
    assertStringIncludes(r.achados[0].motivo, '"para": "<destino>"');
  }
});

Deno.test("Parte B conferirFrota ponta a ponta: 308 encaminha com caderneta hit fora da política -> bloqueia (ok=false) como ESTADO_INESPERADO sem falso CANONICO_INVALIDO nem LOJA_TROCADA", async () => {
  const fetchImpl = fetchLojaOk({
    "nova-loja.com.br": { ref: REF_A, titulo: "Nova Loja" },
    "antiga-loja.vercel.app": {
      tipo: "encaminha",
      status: 308,
      caderneta: "hit",
      porteiro: "encaminha",
      location: "https://nova-loja.com.br/?t=1",
    },
  });
  const res = await conferirFrota(POLITICA, {
    sha: SHA,
    enderecosExtras: ["nova-loja.com.br", "antiga-loja.vercel.app"],
    fetchImpl,
  });
  assertEquals(res.ok, false);
  const antiga = res.resultados.find(
    (r) => r.dominio === "antiga-loja.vercel.app",
  );
  assertEquals(antiga.classe, "ESTADO_INESPERADO", JSON.stringify(antiga));
  assert(
    !antiga.achados.some(
      (a) => a.classe === "LOJA_TROCADA" || a.classe === "CANONICO_INVALIDO",
    ),
    JSON.stringify(antiga.achados),
  );
  assertStringIncludes(
    res.relatorio,
    "endereço que encaminha sem declaração em politica.json",
  );
  assertStringIncludes(res.relatorio, '"para": "nova-loja.com.br"');
});

Deno.test("Parte B bordas de segurança: 308 sem porteiro=encaminha, divergente entre amostras, ou pela reserva mantém travas originais", () => {
  const dominio = "suspeito.vercel.app";

  // 1) 308 com caderneta hit mas SEM x-ikcous-porteiro: encaminha -> continua LOJA_TROCADA
  const semSelo = classificar(
    { dominio, esperado: null },
    sondaEncaminha(dominio, { porteiro: null }),
    CTX,
  );
  assertEquals(semSelo.classe, "LOJA_TROCADA", JSON.stringify(semSelo));

  // 2) 308 encaminha apenas em 2 de 3 amostras (1 amostra com porteiro ok) -> não vira só orientação
  const sDiv = sondaEncaminha(dominio);
  sDiv.amostras[1] = { ...sDiv.amostras[1], porteiro: "ok" };
  const div = classificar({ dominio, esperado: null }, sDiv, CTX);
  assertEquals(div.classe, "LOJA_TROCADA", JSON.stringify(div));

  // 3) 308 encaminha pela reserva -> CADERNETA_NA_RESERVA vence (mais grave), e orientação segue nos achados
  const naReserva = classificar(
    { dominio, esperado: null },
    sondaEncaminha(dominio, { caderneta: "reserva" }),
    CTX,
  );
  assertEquals(
    naReserva.classe,
    "CADERNETA_NA_RESERVA",
    JSON.stringify(naReserva),
  );
  assert(
    naReserva.achados.some(
      (a) =>
        a.classe === "ESTADO_INESPERADO" &&
        a.motivo.includes(
          "endereço que encaminha sem declaração em politica.json",
        ),
    ),
    JSON.stringify(naReserva.achados),
  );

  // 4) 308 encaminha com ref Supabase no corpo (não é resposta vazia do porteiro) -> não é tratado como encaminha limpo
  const comRef = classificar(
    { dominio, esperado: null },
    sondaEncaminha(dominio, { refs: [REF_A], titulo: "Loja" }),
    CTX,
  );
  assert(
    !comRef.achados.some((a) =>
      a.motivo.includes(
        "endereço que encaminha sem declaração em politica.json",
      ),
    ),
    JSON.stringify(comRef.achados),
  );
});
