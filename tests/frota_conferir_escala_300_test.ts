// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/conferir-frota.mjs — Escala 300 (Lote T46-04):
 *
 *  1) `lerTitulosNoBanco` limitado via `emLotes` (`CONCORRENCIA_LEITURA_BANCO`):
 *     - com 50-60+ lojas de título repetido (ex.: título assado do build ou
 *       nomes coincidentes), a concorrência simultânea ao Supabase NUNCA passa
 *       do teto, preservando a ordem das chaves e o tratamento exato de erros/
 *       retries/chaves ausentes;
 *     - `concorrencia` inválida (0, negativa, NaN, Infinity, decimal) cai no
 *       teto padrão seguro (nunca dispara ilimitado nem pula todas as leituras).
 *
 *  2) Prazo global gracioso (`PRAZO_GLOBAL_MS` / `prazoGlobalMs` + `agora`
 *     injetável) em `inventariar`, `conferirFrota` e `main`:
 *     - sob incidente massivo (>= 35% de 600 domínios em timeout), quando o
 *       prazo global esgota entre sondas/lotes, para de iniciar novas sondas
 *       graciosamente (0 novos fetchs), marca todos os domínios não sondados
 *       explicitamente como `NAO_SONDADO` (fail-closed: `ok: false`, código 1,
 *       `inventario.completo: false`, fora de `dominiosSondados`), emite o
 *       relatório markdown + JSON completo antes de o runner matar o job;
 *     - bordas: `prazoGlobalMs: 0`, relógio `NaN`, relógio não-monotônico,
 *       `prazoGlobalMs` inválido, redirecionamento e canônico cortados pelo
 *       prazo, corte durante `lerTitulosNoBanco`, `inventarioPronto` já
 *       cortado, `--email-hook` não disparado após prazo, e `agora` numérico
 *       legado preservado.
 *
 * Dublês com dados inventados: nenhuma rede, nenhum CLI, nenhuma pausa real.
 */
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CLASSES_SEM_FALHA,
  COMO_RECUPERAR,
  CONCORRENCIA_DA_SONDA,
  CONCORRENCIA_LEITURA_BANCO,
  ESPERAS_DA_NOVA_TENTATIVA_MS,
  GRAVIDADE,
  PRAZO_GLOBAL_MS,
  TIMEOUT_DA_SONDA_MS,
  conferirFrota,
  inventariar,
  lerTitulosNoBanco,
  main,
} from "../scripts/frota/conferir-frota.mjs";
import {
  incertezaDepoisDoPromote,
  problemasAntesDoPromote,
} from "../scripts/frota/publicar-release.mjs";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const WORKFLOW = join(RAIZ, ".github/workflows/frota-conferir.yml");

const SHA = "a".repeat(40);
const IDENT = "b".repeat(64);
const POLITICA_BASE = {
  projetoVercel: { id: "prj_ESCALA300", time: "team_ESCALA300" },
  enderecosEsperados: [],
  aliasesDePreview: [],
  enderecosDeReserva: [],
};

const semEspera = async () => {};

const LETRAS = "abcdefghijklmnopqrstuvwxyz";
const refDa = (i) =>
  `esca${[3, 2, 1, 0].map((k) => LETRAS[Math.floor(i / 26 ** k) % 26]).join("")}${"m".repeat(12)}`;

const chaveDa = (ref) => `sb_publishable_${ref}`;

function sondaDeLoja(dominio, ref, titulo, chavePublica = chaveDa(ref)) {
  const amostra = {
    status: 200,
    caderneta: "hit",
    porteiro: "ok",
    estado: null,
    refPorteiro: null,
    cadernetaVersao: null,
    location: null,
    titulo,
    refs: [ref],
    publicUrl: `https://${dominio}`,
  };
  return {
    dominio,
    versao: {
      codeVersion: "1.5.262",
      codeSha: SHA,
      identityRevision: IDENT,
      version: `1.5.262-sha.${SHA.slice(0, 7)}-identity.${IDENT}`,
      source: "database",
      promotable: true,
    },
    erroVersao: null,
    versaoTropecou: false,
    ficha: { ...amostra, estavel: true },
    errosPagina: [],
    errosPaginaTropecouEm: [],
    amostras: [amostra, amostra, amostra],
    redirecionamento: null,
    chavePublica,
  };
}

function respostaLojaOk(dominio, ref, titulo, publicUrlHost = dominio) {
  const ficha = JSON.stringify({
    identidade: { publicUrl: `https://${publicUrlHost}` },
    conexao: { publishableKey: chaveDa(ref) },
  });
  return new Response(
    `<title>${titulo}</title><script src="https://${ref}.supabase.co/x.js"></script><script id="ikcous-loja">${ficha}</script>`,
    { headers: { "x-ikcous-caderneta": "hit", "x-ikcous-porteiro": "ok" } },
  );
}

function respostaVersaoOk() {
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

function criarFrotaSintetica(n, { tituloFixo = null } = {}) {
  const lojas = new Map();
  const dominios = [];
  for (let i = 0; i < n; i++) {
    const num = String(i).padStart(3, "0");
    const dominio = `loja-${num}.example.com.br`;
    const ref = refDa(i);
    const titulo = tituloFixo ?? `Loja ${num}`;
    lojas.set(dominio, { i, dominio, ref, titulo });
    dominios.push(dominio);
  }
  return { lojas, dominios };
}

// ================================================== 1) lerTitulosNoBanco emLotes

Deno.test("lerTitulosNoBanco: 60 lojas com título repetido respeitam CONCORRENCIA_LEITURA_BANCO e preservam a ordem", async () => {
  assert(
    Number.isInteger(CONCORRENCIA_LEITURA_BANCO) &&
      CONCORRENCIA_LEITURA_BANCO >= 1 &&
      CONCORRENCIA_LEITURA_BANCO <= 20,
    `CONCORRENCIA_LEITURA_BANCO fora da faixa esperada: ${CONCORRENCIA_LEITURA_BANCO}`,
  );
  const total = 60;
  const sondas = Array.from({ length: total }, (_, i) =>
    sondaDeLoja(
      `loja-${String(i).padStart(3, "0")}.com.br`,
      refDa(i),
      "Bella Modas",
    ),
  );
  const refsEsperados = sondas.map((s) => s.ficha.refs[0]);

  let emVoo = 0;
  let maxEmVoo = 0;
  let pedidos = 0;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    const ref = u.hostname.split(".")[0];
    const idx = refsEsperados.indexOf(ref);
    pedidos++;
    emVoo++;
    if (emVoo > maxEmVoo) maxEmVoo = emVoo;
    try {
      // Atraso invertido para respostas chegarem fora de ordem e testar
      // preservação determinística da ordem das chaves no resultado.
      await new Promise((r) => setTimeout(r, (total - idx) % 7));
      return new Response(
        JSON.stringify([
          { store_name: "Bella Modas", store_city: null, store_state: null },
        ]),
        { status: 200 },
      );
    } finally {
      emVoo--;
    }
  };

  const titulos = await lerTitulosNoBanco(sondas, new Set(), {
    fetchImpl,
    esperar: semEspera,
  });

  assertEquals(pedidos, total);
  assertEquals(emVoo, 0);
  assert(
    maxEmVoo <= CONCORRENCIA_LEITURA_BANCO,
    `concorrência simultânea (${maxEmVoo}) passou do teto ${CONCORRENCIA_LEITURA_BANCO}`,
  );
  assert(
    maxEmVoo >= 2,
    `esperava execução concorrente em lotes (maxEmVoo=${maxEmVoo})`,
  );
  assertEquals(Object.keys(titulos), refsEsperados);
  for (const ref of refsEsperados) {
    assertEquals(titulos[ref], "Bella Modas", ref);
  }
});

Deno.test("lerTitulosNoBanco: concorrencia customizada vale e valores inválidos caem no padrão seguro", async () => {
  const total = 25;
  const sondas = Array.from({ length: total }, (_, i) =>
    sondaDeLoja(`c-${i}.com.br`, refDa(i), "Moda Centro"),
  );

  const medir = async (concorrencia) => {
    let emVoo = 0;
    let maxEmVoo = 0;
    const fetchImpl = async () => {
      emVoo++;
      if (emVoo > maxEmVoo) maxEmVoo = emVoo;
      try {
        await new Promise((r) => setTimeout(r, 2));
        return new Response(
          JSON.stringify([
            { store_name: "Moda Centro", store_city: null, store_state: null },
          ]),
          { status: 200 },
        );
      } finally {
        emVoo--;
      }
    };
    const titulos = await lerTitulosNoBanco(sondas, new Set(), {
      fetchImpl,
      esperar: semEspera,
      concorrencia,
    });
    return { maxEmVoo, titulos };
  };

  // Customizada = 3
  const r3 = await medir(3);
  assertEquals(Object.keys(r3.titulos).length, total);
  assert(r3.maxEmVoo <= 3, `maxEmVoo=${r3.maxEmVoo} > 3`);
  assertEquals(r3.maxEmVoo, 3);

  // Inválidas: nunca dispara tudo de uma vez nem pula leituras
  for (const invalida of [
    0,
    -5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1.5,
    "3",
  ]) {
    const r = await medir(invalida);
    assertEquals(
      Object.keys(r.titulos).length,
      total,
      `concorrencia=${String(invalida)}`,
    );
    assert(
      r.maxEmVoo <= CONCORRENCIA_LEITURA_BANCO,
      `concorrencia=${String(invalida)} abriu ${r.maxEmVoo} simultâneas`,
    );
  }
});

Deno.test("lerTitulosNoBanco: entrada vazia não toca rede; mistura de sucesso, 401, 500, retry e sem chave preserva resultados exatos dentro do teto", async () => {
  let chamadasVazio = 0;
  assertEquals(
    await lerTitulosNoBanco([], new Set(), {
      fetchImpl: async () => {
        chamadasVazio++;
        return new Response("[]", { status: 200 });
      },
    }),
    {},
  );
  assertEquals(chamadasVazio, 0);

  const total = 52;
  const sondas = Array.from({ length: total }, (_, i) =>
    sondaDeLoja(
      `mix-${String(i).padStart(2, "0")}.com.br`,
      refDa(i),
      "Ateliê Sol",
      // i === 50: sem chave pública (não deve chamar fetch)
      i === 50 ? null : chaveDa(refDa(i)),
    ),
  );
  const tentativasPorRef = new Map();
  let emVoo = 0;
  let maxEmVoo = 0;

  const fetchImpl = async (url) => {
    const ref = new URL(url).hostname.split(".")[0];
    const idx = Array.from({ length: total }, (_, i) => refDa(i)).indexOf(ref);
    const n = (tentativasPorRef.get(ref) ?? 0) + 1;
    tentativasPorRef.set(ref, n);
    emVoo++;
    if (emVoo > maxEmVoo) maxEmVoo = emVoo;
    try {
      await new Promise((r) => setTimeout(r, 1));
      if (idx === 10)
        return new Response('{"message":"Invalid API key"}', { status: 401 });
      if (idx === 20) return new Response("erro", { status: 500 });
      if (idx === 30 && n === 1) throw new TypeError("fetch failed");
      if (idx === 40) return new Response("[]", { status: 200 });
      return new Response(
        JSON.stringify([
          { store_name: "Ateliê Sol", store_city: null, store_state: null },
        ]),
        { status: 200 },
      );
    } finally {
      emVoo--;
    }
  };

  const titulos = await lerTitulosNoBanco(sondas, new Set(), {
    fetchImpl,
    esperar: semEspera,
  });

  assert(
    maxEmVoo <= CONCORRENCIA_LEITURA_BANCO,
    `maxEmVoo=${maxEmVoo} > ${CONCORRENCIA_LEITURA_BANCO}`,
  );
  assertEquals(Object.keys(titulos).length, total);
  assertEquals(titulos[refDa(0)], "Ateliê Sol");
  assertEquals(titulos[refDa(10)], null, "401 vira null");
  assertEquals(tentativasPorRef.get(refDa(10)), 1, "401 não repete");
  assertEquals(titulos[refDa(20)], null, "500 persistente vira null");
  assertEquals(tentativasPorRef.get(refDa(20)), 3, "500 repete 3 vezes");
  assertEquals(
    titulos[refDa(30)],
    "Ateliê Sol",
    "rede recupera na 2ª tentativa",
  );
  assertEquals(tentativasPorRef.get(refDa(30)), 2);
  assertEquals(titulos[refDa(40)], null, "0 linhas vira null");
  assertEquals(titulos[refDa(50)], null, "sem chave pública vira null");
  assertEquals(
    tentativasPorRef.get(refDa(50)),
    undefined,
    "sem chave não chama fetch",
  );
  assertEquals(titulos[refDa(51)], "Ateliê Sol");
});

Deno.test("conferirFrota ponta a ponta: 55 lojas com mesmo nome respeitam o teto de leitura no banco e passam com AVISO", async () => {
  const { lojas, dominios } = criarFrotaSintetica(55, {
    tituloFixo: "Bella Modas",
  });
  let emVooBanco = 0;
  let maxEmVooBanco = 0;
  let leiturasBanco = 0;

  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname.endsWith(".supabase.co")) {
      leiturasBanco++;
      emVooBanco++;
      if (emVooBanco > maxEmVooBanco) maxEmVooBanco = emVooBanco;
      try {
        await new Promise((r) => setTimeout(r, 2));
        return new Response(
          JSON.stringify([
            { store_name: "Bella Modas", store_city: null, store_state: null },
          ]),
          { status: 200 },
        );
      } finally {
        emVooBanco--;
      }
    }
    const loja = lojas.get(u.hostname);
    if (!loja) return new Response("x", { status: 404 });
    if (u.pathname === "/version.json") return respostaVersaoOk();
    return respostaLojaOk(loja.dominio, loja.ref, loja.titulo);
  };

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    fetchImpl,
    esperar: semEspera,
  });

  assertEquals(r.ok, true, r.relatorio.slice(0, 2000));
  assertEquals(leiturasBanco, 55);
  assert(
    maxEmVooBanco <= CONCORRENCIA_LEITURA_BANCO,
    `maxEmVooBanco=${maxEmVooBanco} > ${CONCORRENCIA_LEITURA_BANCO}`,
  );
  assertEquals(r.prazoGlobal.esgotado, false);
  assertEquals(r.prazoGlobal.dominiosNaoSondados, []);
  assertEquals(r.prazoGlobal.bancosNaoLidos, []);
});

// ================================================== 2) Prazo global gracioso

Deno.test("constantes e GRAVIDADE: constantes antigas intocadas, PRAZO_GLOBAL_MS cabe abaixo do workflow e NAO_SONDADO é falha fechada", () => {
  // Travas do lote: nunca alterar as constantes existentes do teste 2'
  assertEquals(CONCORRENCIA_DA_SONDA, 6);
  assertEquals(TIMEOUT_DA_SONDA_MS, 15000);
  assertEquals([...ESPERAS_DA_NOVA_TENTATIVA_MS], [2000, 5000]);

  // PRAZO_GLOBAL_MS = 25 min, abaixo do timeout-minutes (30) do workflow e >= 21 min
  assertEquals(PRAZO_GLOBAL_MS, 25 * 60 * 1000);
  const yaml = Deno.readTextFileSync(WORKFLOW);
  const m = /^\s*timeout-minutes:\s*(\d+)\s*$/m.exec(yaml);
  assert(m, "workflow precisa declarar timeout-minutes");
  const tetoWorkflowMs = Number(m[1]) * 60 * 1000;
  assert(
    PRAZO_GLOBAL_MS < tetoWorkflowMs,
    `PRAZO_GLOBAL_MS (${PRAZO_GLOBAL_MS}) >= workflow (${tetoWorkflowMs})`,
  );
  assert(
    tetoWorkflowMs - PRAZO_GLOBAL_MS >= 3 * 60 * 1000,
    "margem de drenagem abaixo de 3 min",
  );

  // NAO_SONDADO em GRAVIDADE e COMO_RECUPERAR, fora de CLASSES_SEM_FALHA
  assert(
    GRAVIDADE.includes("NAO_SONDADO"),
    "NAO_SONDADO precisa estar em GRAVIDADE",
  );
  assert(GRAVIDADE.indexOf("NAO_SONDADO") < GRAVIDADE.indexOf("OK"));
  assert(
    !CLASSES_SEM_FALHA.has("NAO_SONDADO"),
    "NAO_SONDADO nunca pode ser classe sem falha",
  );
  assert(
    typeof COMO_RECUPERAR.NAO_SONDADO === "string" &&
      COMO_RECUPERAR.NAO_SONDADO.length > 0,
    "NAO_SONDADO precisa ter COMO_RECUPERAR",
  );
});

Deno.test("prazo global em conferirFrota: incidente massivo (60 domínios) estoura após 12 endereços -> para novas sondas, marca NAO_SONDADO, ok=false e relatório completo", async () => {
  const { lojas, dominios } = criarFrotaSintetica(60);
  const prazoGlobalMs = 10_000;
  let tempoAtual = 1_000_000;
  const dominiosComFetch = new Set();
  const dominiosComFetchDepoisDoPrazo = new Set();
  const inicio = tempoAtual;

  const fetchImpl = async (url) => {
    const u = new URL(url);
    const dominio = u.hostname;
    const estourouAntes = tempoAtual - inicio >= prazoGlobalMs;
    if (!dominiosComFetch.has(dominio)) {
      if (estourouAntes) dominiosComFetchDepoisDoPrazo.add(dominio);
      dominiosComFetch.add(dominio);
    }
    const loja = lojas.get(dominio);
    // Avança o relógio de forma determinística: cada novo domínio custa 1s;
    // a partir do 10º domínio, o tempo acumulado passa de prazoGlobalMs (10s).
    if (u.pathname === "/version.json") {
      tempoAtual += 1_000;
      if (loja.i % 2 === 1) {
        throw new DOMException("signal timed out", "TimeoutError");
      }
      return respostaVersaoOk();
    }
    return respostaLojaOk(loja.dominio, loja.ref, loja.titulo);
  };

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    dominiosDeLojasAntes: dominios,
    fetchImpl,
    esperar: semEspera,
    prazoGlobalMs,
    agora: () => tempoAtual,
  });

  // 1) Nunca inicia novas sondas depois de o prazo global estourar
  assertEquals(
    [...dominiosComFetchDepoisDoPrazo],
    [],
    "iniciou sonda nova depois de o prazo global estourar",
  );
  assert(
    dominiosComFetch.size < 60,
    `era para cortar antes de sondar todos (sondou ${dominiosComFetch.size})`,
  );

  // 2) Fail-closed: nunca finge verde
  assertEquals(r.ok, false);
  assertEquals(r.inventario.completo, false);
  assertStringIncludes(r.inventario.motivoParcial, "prazo global esgotado");
  assertEquals(r.prazoGlobal.esgotado, true);
  assertEquals(r.prazoGlobal.limiteMs, prazoGlobalMs);
  assertEquals(
    r.prazoGlobal.dominiosNaoSondados.length,
    60 - dominiosComFetch.size,
  );

  // 3) Todos os 60 domínios presentes em resultados; não sondados = NAO_SONDADO
  assertEquals(r.resultados.length, 60);
  const naoSondados = r.resultados.filter((x) => x.classe === "NAO_SONDADO");
  assertEquals(
    naoSondados.map((x) => x.dominio),
    r.prazoGlobal.dominiosNaoSondados,
  );
  for (const item of naoSondados) {
    assertEquals(item.versao, null);
    assertEquals(item.ficha, null);
    assertEquals(item.achados.length, 1);
    assertEquals(item.achados[0].classe, "NAO_SONDADO");
    assertStringIncludes(item.achados[0].motivo, "prazo global");
  }
  // Os sondados antes do prazo mantêm classificação real (OK nos pares, INALCANCAVEL nos ímpares)
  const sondados = r.resultados.filter((x) => x.classe !== "NAO_SONDADO");
  assertEquals(sondados.length, dominiosComFetch.size);
  assert(sondados.some((x) => x.classe === "OK"));
  assert(sondados.some((x) => x.classe === "INALCANCAVEL"));

  // 4) Cobertura pós-promote: endereços NAO_SONDADO NÃO contam como sondados
  assertEquals(
    r.cobertura.dominiosNaoSondados,
    r.prazoGlobal.dominiosNaoSondados,
  );

  // 5) Relatório markdown explícito
  assertStringIncludes(r.relatorio, "## Prazo global esgotado");
  assertStringIncludes(r.relatorio, "NAO_SONDADO");
  assertStringIncludes(r.relatorio, "## Como recuperar");
  assertStringIncludes(r.relatorio, "- **NAO_SONDADO**");
});

Deno.test("prazo global: prazoGlobalMs=0 e relógio NaN falham fechado na hora sem tocar a rede", async () => {
  const { dominios } = criarFrotaSintetica(8);

  for (const [rotulo, opts] of [
    ["prazoGlobalMs=0", { prazoGlobalMs: 0, agora: () => 5000 }],
    ["relógio NaN", { prazoGlobalMs: 60_000, agora: () => Number.NaN }],
    [
      "relógio Infinity na 2ª chamada",
      (() => {
        let n = 0;
        return {
          prazoGlobalMs: 60_000,
          agora: () => (n++ === 0 ? 1000 : Number.POSITIVE_INFINITY),
        };
      })(),
    ],
  ]) {
    let fetchChamado = 0;
    let esperarChamado = 0;
    const r = await conferirFrota(POLITICA_BASE, {
      sha: SHA,
      enderecosExtras: dominios,
      fetchImpl: async () => {
        fetchChamado++;
        return new Response("", { status: 200 });
      },
      esperar: async () => {
        esperarChamado++;
      },
      ...opts,
    });

    assertEquals(fetchChamado, 0, `${rotulo}: não pode chamar fetch`);
    assertEquals(esperarChamado, 0, `${rotulo}: não pode dormir`);
    assertEquals(r.ok, false, rotulo);
    assertEquals(r.prazoGlobal.esgotado, true, rotulo);
    assertEquals(r.prazoGlobal.dominiosNaoSondados, dominios, rotulo);
    assertEquals(
      r.resultados.map((x) => x.classe),
      dominios.map(() => "NAO_SONDADO"),
      rotulo,
    );
  }
});

Deno.test("prazo global: prazoGlobalMs inválido (NaN, negativo, Infinity, texto, null) é recusado em inventariar e conferirFrota", async () => {
  for (const invalido of [
    Number.NaN,
    -1,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "1500000",
    null,
  ]) {
    await assertRejects(
      () =>
        inventariar(POLITICA_BASE, {
          prazoGlobalMs: invalido,
          fetchImpl: async () => new Response("", { status: 200 }),
        }),
      Error,
      "prazoGlobalMs",
      `inventariar aceitou prazoGlobalMs=${String(invalido)}`,
    );
    await assertRejects(
      () =>
        conferirFrota(POLITICA_BASE, {
          sha: SHA,
          prazoGlobalMs: invalido,
          fetchImpl: async () => new Response("", { status: 200 }),
        }),
      Error,
      "prazoGlobalMs",
      `conferirFrota aceitou prazoGlobalMs=${String(invalido)}`,
    );
  }
});

Deno.test("prazo global: relógio que recua após já ter estourado NÃO retoma sondas (latch irreversível)", async () => {
  const { lojas, dominios } = criarFrotaSintetica(20);
  // 1ª chamada = início (1000); 2ª = 1000 (sonda 0 inicia); 3ª = 99999 (estoura!);
  // todas as seguintes recuam para 1000 (não pode retomar sondas).
  let n = 0;
  const tempos = [1000, 1000, 99999];
  const agora = () => tempos[n++] ?? 1000;
  const sondados = new Set();

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    concorrencia: 1,
    prazoGlobalMs: 5000,
    agora,
    esperar: semEspera,
    fetchImpl: async (url) => {
      const u = new URL(url);
      sondados.add(u.hostname);
      const loja = lojas.get(u.hostname);
      if (u.pathname === "/version.json") return respostaVersaoOk();
      return respostaLojaOk(loja.dominio, loja.ref, loja.titulo);
    },
  });

  assertEquals(
    sondados.size,
    1,
    "depois de estourar no 2º item não pode retomar",
  );
  assertEquals(r.ok, false);
  assertEquals(r.prazoGlobal.esgotado, true);
  assertEquals(r.prazoGlobal.dominiosNaoSondados.length, 19);
});

Deno.test("prazo global: redirecionamento não sondado vira NAO_SONDADO (sem falso CANONICO_INVALIDO) e canônico apontando para destino não sondado falha fechado com motivo claro", async () => {
  const politica = {
    ...POLITICA_BASE,
    enderecosEsperados: [
      {
        dominio: "z-redir.example.com.br",
        estado: "redirecionamento",
        para: "m-canonico.example.com.br",
      },
    ],
  };
  // Ordem alfabética: a-alias < m-canonico < z-redir.
  // Com concorrencia=1, só a-alias é sondado (aponta publicUrl para m-canonico);
  // depois o prazo estoura antes de m-canonico e z-redir.
  let t = 0;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === "/version.json") {
      t = 5000; // estoura antes do 2º domínio
      return respostaVersaoOk();
    }
    return respostaLojaOk(
      "a-alias.example.com.br",
      refDa(0),
      "Loja A",
      "m-canonico.example.com.br",
    );
  };

  const r = await conferirFrota(politica, {
    sha: SHA,
    enderecosExtras: ["a-alias.example.com.br", "m-canonico.example.com.br"],
    concorrencia: 1,
    prazoGlobalMs: 1000,
    agora: () => t,
    esperar: semEspera,
    fetchImpl,
  });

  assertEquals(r.ok, false);
  const porDominio = Object.fromEntries(
    r.resultados.map((x) => [x.dominio, x]),
  );
  // Redirecionamento cortado pelo prazo = NAO_SONDADO, nunca CANONICO_INVALIDO
  assertEquals(porDominio["z-redir.example.com.br"].classe, "NAO_SONDADO");
  assert(
    !porDominio["z-redir.example.com.br"].achados.some(
      (a) => a.classe === "CANONICO_INVALIDO",
    ),
    JSON.stringify(porDominio["z-redir.example.com.br"].achados),
  );
  // Canônico cortado pelo prazo = NAO_SONDADO
  assertEquals(porDominio["m-canonico.example.com.br"].classe, "NAO_SONDADO");
  // Alias sondado apontando para canônico não sondado = CANONICO_INVALIDO fail-closed com motivo honesto
  assertEquals(
    porDominio["a-alias.example.com.br"].classe,
    "CANONICO_INVALIDO",
  );
  assertStringIncludes(
    porDominio["a-alias.example.com.br"].achados[0].motivo,
    "não foi sondado (prazo global esgotado)",
  );
});

Deno.test("prazo global durante lerTitulosNoBanco: corta novas leituras ao banco, marca prazoGlobal.esgotado e falha fechado (SUSPEITA_ISOLAMENTO)", async () => {
  const { lojas, dominios } = criarFrotaSintetica(25, {
    tituloFixo: "Bella Modas",
  });
  let t = 0;
  let leiturasBanco = 0;

  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.hostname.endsWith(".supabase.co")) {
      leiturasBanco++;
      // Na 3ª leitura ao banco o relógio salta além do prazo
      if (leiturasBanco >= 3) t = 50_000;
      await new Promise((r) => setTimeout(r, 1));
      return new Response(
        JSON.stringify([
          { store_name: "Bella Modas", store_city: null, store_state: null },
        ]),
        { status: 200 },
      );
    }
    const loja = lojas.get(u.hostname);
    if (u.pathname === "/version.json") return respostaVersaoOk();
    return respostaLojaOk(loja.dominio, loja.ref, loja.titulo);
  };

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    prazoGlobalMs: 10_000,
    agora: () => t,
    esperar: semEspera,
    fetchImpl,
  });

  assert(
    leiturasBanco < 25,
    `era para cortar leituras ao banco (leu ${leiturasBanco} de 25)`,
  );
  assertEquals(r.ok, false);
  assertEquals(r.prazoGlobal.esgotado, true);
  assertEquals(r.prazoGlobal.dominiosNaoSondados, []);
  assert(
    r.prazoGlobal.bancosNaoLidos.length === 25 - leiturasBanco,
    `bancosNaoLidos=${r.prazoGlobal.bancosNaoLidos.length}, leituras=${leiturasBanco}`,
  );
  // Fail-closed: grupo de título repetido sem todos os bancos confirmados = SUSPEITA_ISOLAMENTO
  assert(
    r.resultados.every((x) => x.classe === "SUSPEITA_ISOLAMENTO"),
    JSON.stringify(r.resultados.map((x) => x.classe)),
  );
  assertStringIncludes(r.relatorio, "## Prazo global esgotado");
});

Deno.test("prazo global: compatibilidade com `agora` numérico legado (carimbo ?t=NOW) e relatório limpo sem estouro", async () => {
  const NOW = 1_791_316_800_000;
  const { lojas, dominios } = criarFrotaSintetica(3);
  const urls = [];

  const fetchImpl = async (url) => {
    urls.push(String(url));
    const u = new URL(url);
    const loja = lojas.get(u.hostname);
    if (u.pathname === "/version.json") return respostaVersaoOk();
    return respostaLojaOk(loja.dominio, loja.ref, loja.titulo);
  };

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    agora: NOW,
    fetchImpl,
    esperar: semEspera,
  });

  assertEquals(r.ok, true, r.relatorio);
  assertEquals(r.prazoGlobal.esgotado, false);
  assertEquals(r.prazoGlobal.dominiosNaoSondados, []);
  assertEquals(r.prazoGlobal.bancosNaoLidos, []);
  assert(
    urls.some((u) => u.includes(`/version.json?t=${NOW}`)),
    `carimbo numérico legado não preservado: ${urls[0]}`,
  );
  assert(!r.relatorio.includes("Prazo global esgotado"), r.relatorio);
});

Deno.test("prazo global com inventarioPronto já cortado e com --email-hook: herda falha fechada e não dispara Management API", async () => {
  const { dominios } = criarFrotaSintetica(4);
  let apiChamadas = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes("api.supabase.com")) apiChamadas++;
    return new Response("", { status: 200 });
  };

  const inv = await inventariar(POLITICA_BASE, {
    enderecosExtras: dominios,
    prazoGlobalMs: 0,
    agora: () => 1000,
    fetchImpl,
    esperar: semEspera,
  });
  assertEquals(inv.prazoGlobalEsgotado, true);
  assertEquals(inv.dominiosNaoSondadosPorPrazo, dominios);

  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    inventarioPronto: inv,
    emailHook: true,
    env: { SUPABASE_ACCESS_TOKEN_LOJAS: "token-teste" },
    lojasEmailHook: [
      {
        projeto: "loja-0",
        apelido: "Loja 0",
        ref: refDa(0),
        classe: "assinante",
        segredoDoToken: "SUPABASE_ACCESS_TOKEN_LOJAS",
      },
    ],
    fetchImpl,
    esperar: semEspera,
  });

  assertEquals(
    apiChamadas,
    0,
    "não deve chamar Management API após prazo global esgotado",
  );
  assertEquals(r.ok, false);
  assertEquals(r.prazoGlobal.esgotado, true);
  assertEquals(r.prazoGlobal.dominiosNaoSondados, dominios);
  assertEquals(r.prazoGlobal.emailHookIgnoradoPorPrazo, true);
  assertStringIncludes(r.relatorio, "## Prazo global esgotado");
});

Deno.test("main (CLI): prazo global esgotado sai com código 1, imprime relatório, grava --json completo e GITHUB_STEP_SUMMARY; FROTA_PRAZO_GLOBAL_MS inválido cai no default", async () => {
  const dir = Deno.makeTempDirSync();
  const logs = [];
  const logAntes = console.log;
  console.log = (m) => logs.push(String(m));
  try {
    const json = join(dir, "prazo.json");
    const resumo = join(dir, "resumo.md");
    let fetchChamado = 0;

    const codigo = await main(
      ["--sha", SHA, "--json", json],
      { GITHUB_STEP_SUMMARY: resumo },
      {
        fetchImpl: async () => {
          fetchChamado++;
          return new Response("", { status: 200 });
        },
        esperar: semEspera,
        prazoGlobalMs: 0,
        agora: () => 10_000,
      },
    );

    assertEquals(codigo, 1, "prazo esgotado nunca pode sair 0");
    assertEquals(fetchChamado, 0);
    const saida = logs.join("\n");
    assertStringIncludes(saida, "# Conferência da frota");
    assertStringIncludes(saida, "## Prazo global esgotado");
    assertStringIncludes(saida, "NAO_SONDADO");
    assertStringIncludes(
      Deno.readTextFileSync(resumo),
      "## Prazo global esgotado",
    );

    const estruturado = JSON.parse(Deno.readTextFileSync(json));
    assertEquals(estruturado.ok, false);
    assertEquals(estruturado.prazoGlobal.esgotado, true);
    assertEquals(estruturado.prazoGlobal.limiteMs, 0);
    assert(estruturado.prazoGlobal.dominiosNaoSondados.length > 0);
    assert(
      estruturado.resultados.every((x) => x.classe === "NAO_SONDADO"),
      JSON.stringify(estruturado.resultados.map((x) => x.classe)),
    );

    // FROTA_PRAZO_GLOBAL_MS válido (positivo finito) é aplicado
    const jsonValido = join(dir, "valido.json");
    await main(
      ["--sha", SHA, "--json", jsonValido],
      { FROTA_PRAZO_GLOBAL_MS: "60000", GITHUB_STEP_SUMMARY: "" },
      {
        fetchImpl: async () => new Response("", { status: 503 }),
        esperar: semEspera,
      },
    );
    const dadosValido = JSON.parse(Deno.readTextFileSync(jsonValido));
    assertEquals(dadosValido.prazoGlobal.limiteMs, 60000);
    assertEquals(dadosValido.prazoGlobal.esgotado, false);

    // FROTA_PRAZO_GLOBAL_MS inválido ("0", "-5", "abc", "Infinity") cai no padrão de 25 min
    for (const ruim of ["0", "-5", "abc", "Infinity"]) {
      const jsonRuim = join(
        dir,
        `ruim-${ruim.replace(/[^a-z0-9]/gi, "_")}.json`,
      );
      await main(
        ["--sha", SHA, "--json", jsonRuim],
        { FROTA_PRAZO_GLOBAL_MS: ruim, GITHUB_STEP_SUMMARY: "" },
        {
          fetchImpl: async () => new Response("", { status: 503 }),
          esperar: semEspera,
        },
      );
      const dados = JSON.parse(Deno.readTextFileSync(jsonRuim));
      assertEquals(
        dados.prazoGlobal.limiteMs,
        PRAZO_GLOBAL_MS,
        `FROTA_PRAZO_GLOBAL_MS=${ruim}`,
      );
      assertEquals(dados.prazoGlobal.esgotado, false, ruim);
    }
  } finally {
    console.log = logAntes;
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("contrato global com publicar-release: NAO_SONDADO bloqueia antes do promote e nunca vira INCERTO depois do promote", async () => {
  const { dominios } = criarFrotaSintetica(4);
  const r = await conferirFrota(POLITICA_BASE, {
    sha: SHA,
    enderecosExtras: dominios,
    prazoGlobalMs: 0,
    agora: () => 1000,
    fetchImpl: async () => new Response("", { status: 200 }),
    esperar: semEspera,
  });

  // Antes do promote: todo endereço NAO_SONDADO bloqueia
  const bloqueios = problemasAntesDoPromote(r, SHA);
  assertEquals(bloqueios.length, 4, JSON.stringify(bloqueios));
  for (const b of bloqueios) assertStringIncludes(b, "NAO_SONDADO");

  // Depois do promote: mesmo que o deploymentId batesse, NAO_SONDADO e
  // inventario.completo=false impedem de virar INCERTO (fica FALHOU fechado)
  const pos = {
    ...r,
    vercel: { ok: true, producaoOficial: "dpl_X" },
    resultados: r.resultados.map((x) => ({ ...x, deploymentId: "dpl_X" })),
  };
  assertEquals(incertezaDepoisDoPromote(pos, "dpl_X"), null);
});
