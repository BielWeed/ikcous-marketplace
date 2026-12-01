// @ts-nocheck
/**
 * scripts/frota/orquestrador/job/janela.mjs — a janela do job da frota: quando
 * nenhuma loja nova abre e quando as em voo param (01/12/2026, T6p da
 * SPEC-T6-FROTA-NO-JOB-01-12, com o REDESENHO B1 e B4).
 *
 * O QUE ESTES TESTES MEDEM, com relógio falso e leituras de mentira:
 *  - a janela fecha aos 270 min (JANELA_DO_JOB), com o topo do ramo diferente
 *    do sha (RAMO_ANDOU), com a tag frota-parar-<sha12> (SINAL_DE_PARAR) e
 *    com o orçamento da API (ORCAMENTO_DA_API); fechada fica fechada;
 *  - topo e tag são lidos no máximo UMA vez a cada 60 s, compartilhados por
 *    todas as lojas (50 lojas em 2 min = no máximo 3 leituras de cada; 10
 *    lojas ao mesmo tempo = 1 leitura);
 *  - leitura que falha (ou volta torta) FECHA a janela, com motivo próprio;
 *  - o embrulho da loja não chama a loja com a janela fechada (PARADA com o
 *    motivo da janela) e passa a ela um `deveParar` composto (o da frota OU o
 *    da janela), que também enxerga a tag nova com a loja já em voo;
 *  - o 403 de cota numa loja em voo vira fechamento da janela, não PARADA da
 *    loja — e só da loja que bateu nela;
 *  - prazoDeFim a partir de 315 min (B1).
 *
 * Nenhuma rede, nenhum gh, nenhum sleep real.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  CACHE_DAS_LEITURAS_MS,
  IDADE_MAXIMA_DA_COTA_MS,
  JANELA_DO_JOB_MS,
  LEITURAS_SEM_COTA_PARA_FECHAR,
  PRAZO_DA_LEITURA_MS,
  PRAZO_DE_FIM_MS,
  criarJanela,
  nomeDaTagDeParar,
} from "../scripts/frota/orquestrador/job/janela.mjs";
import { criarOrcamentoDaApi } from "../scripts/frota/orquestrador/job/ritmo-e-orcamento.mjs";

const T0 = Date.parse("2026-12-01T18:00:00Z");
const SHA = "abcdef0123456789".padEnd(40, "0");
const OUTRO = "f".repeat(40);
const MIN = 60_000;

/**
 * Relógio falso com temporizador: o prazo de uma leitura só estoura quando o
 * TESTE anda o relógio até ele (nunca sozinho, nunca de verdade).
 */
function relogioFalso() {
  let t = T0;
  let timers = [];
  const disparar = () => {
    const vencidos = timers.filter((x) => x.ate <= t);
    timers = timers.filter((x) => x.ate > t);
    for (const x of vencidos) x.ok();
  };
  return {
    agora: () => t,
    dormir: async (ms) => {
      if (!(ms > 0)) throw new Error(`sono de ${ms} ms: laço sem fim`);
      t += ms;
    },
    andar: (ms) => {
      t += ms;
      disparar();
    },
    irPara: (ms) => {
      t = T0 + ms;
      disparar();
    },
    /** O `temporizador` da janela: { promessa, cancelar }. */
    temporizador: (ms) => {
      let ok;
      const promessa = new Promise((r) => {
        ok = r;
      });
      const x = { ate: t + ms, ok };
      timers.push(x);
      return {
        promessa,
        cancelar: () => {
          timers = timers.filter((y) => y !== x);
        },
      };
    },
    pendentes: () => timers.length,
  };
}

/** Topo, tag e rate_limit de mentira, que contam as leituras. */
function leituras(valores = {}) {
  // `in`, e não valor padrão: o teste passa undefined de propósito
  const st = {
    topo: "topo" in valores ? valores.topo : SHA,
    tag: "tag" in valores ? valores.tag : false,
    /** O `remaining` que o GET rate_limit devolve. */
    restante: "restante" in valores ? valores.restante : 4000,
    lidosTopo: 0,
    lidasTag: 0,
    lidasCota: 0,
    nomes: [],
    falharTopo: null,
    falharTag: null,
    falharCota: null,
    /** Segura as leituras até soltar() (para ver leituras ao mesmo tempo). */
    segurar: null,
    /** Trava UMA leitura para sempre ("tag", "topo" ou "cota"). */
    travar: null,
  };
  const nunca = new Promise(() => {});
  return {
    st,
    lerTopo: async () => {
      st.lidosTopo++;
      if (st.travar === "topo") await nunca;
      if (st.segurar) await st.segurar;
      if (st.falharTopo) throw st.falharTopo;
      return st.topo;
    },
    lerTag: async (nome) => {
      st.lidasTag++;
      st.nomes.push(nome);
      if (st.travar === "tag") await nunca;
      if (st.segurar) await st.segurar;
      if (st.falharTag) throw st.falharTag;
      return st.tag;
    },
    /** A `api` crua (o orçamento a embrulha): só responde o rate_limit. */
    api: async ({ metodo, caminho }) => {
      if (metodo !== "GET" || caminho !== "rate_limit")
        throw new Error(`api inesperada: ${metodo} ${caminho}`);
      st.lidasCota++;
      if (st.travar === "cota") await nunca;
      if (st.falharCota) throw st.falharCota;
      return {
        status: 200,
        headers: new Map(),
        corpo: {
          resources: {
            core: {
              limit: 1000,
              remaining: st.restante,
              reset: Math.floor(T0 / 1000) + 3600,
              used: 1000 - st.restante,
            },
          },
        },
      };
    },
  };
}

function montar(opcoes = {}) {
  const relogio = opcoes.relogio ?? relogioFalso();
  const l = leituras(opcoes.leituras);
  const orcamento = opcoes.orcamento ?? criarOrcamentoDaApi({ relogio });
  const janela = criarJanela({
    inicioMs: T0,
    relogio,
    lerTopo: l.lerTopo,
    lerTag: l.lerTag,
    orcamento,
    api: orcamento.envolverApi(l.api),
    temporizador: relogio.temporizador,
    sha: SHA,
    ...(opcoes.extra ?? {}),
  });
  return { relogio, st: l.st, orcamento, janela };
}

/** Os argumentos que a frota.mjs passa a cada loja (o que importa aqui). */
const argsDaLoja = (ref, deveParar = () => false) => ({
  loja: { ref, titulo: `Loja ${ref}` },
  release: { sha: SHA },
  deveParar,
  ritmo: { vez: async () => {} },
});

/** Deixa rodar o que ficou na fila de microtarefas (a leitura em fundo). */
const escoar = () => new Promise((ok) => setTimeout(ok, 0));

const RE_REF = (i) => `loja${String(i).padStart(16, "0")}`;

// ------------------------------------------------------------- constantes

Deno.test("janela: os prazos padrão são 270 min, fim aos 315 min, leituras a cada 60 s", () => {
  assertEquals(JANELA_DO_JOB_MS, 270 * MIN);
  assertEquals(PRAZO_DE_FIM_MS, 315 * MIN);
  assertEquals(CACHE_DAS_LEITURAS_MS, 60_000);
  assertEquals(nomeDaTagDeParar(SHA), "frota-parar-abcdef012345");
});

// ---------------------------------------------------------- antesDaLoja

Deno.test("antesDaLoja: tudo certo = null, e lê o topo e a tag com o nome da sha12", async () => {
  const { janela, st } = montar();
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(st.lidosTopo, 1);
  assertEquals(st.nomes, ["frota-parar-abcdef012345"]);
  assertEquals(janela.motivo(), null);
});

Deno.test("antesDaLoja: aos 270 min fecha (JANELA_DO_JOB); um instante antes, não", async () => {
  const { janela, relogio } = montar();
  relogio.irPara(270 * MIN - 1);
  assertEquals(await janela.antesDaLoja(), null);
  relogio.irPara(270 * MIN);
  const m = await janela.antesDaLoja();
  assertEquals(m.motivo, "JANELA_DO_JOB");
  assertEquals(janela.motivo().motivo, "JANELA_DO_JOB");
});

Deno.test("antesDaLoja: topo diferente do sha fecha (RAMO_ANDOU), com o topo lido no detalhe", async () => {
  const { janela } = montar({ leituras: { topo: OUTRO } });
  const m = await janela.antesDaLoja();
  assertEquals(m.motivo, "RAMO_ANDOU");
  assert(m.detalhe.includes(OUTRO), m.detalhe);
});

Deno.test("antesDaLoja: a tag de parar existe = SINAL_DE_PARAR", async () => {
  const { janela } = montar({ leituras: { tag: true } });
  assertEquals((await janela.antesDaLoja()).motivo, "SINAL_DE_PARAR");
});

Deno.test("antesDaLoja: orçamento da API abaixo do piso = ORCAMENTO_DA_API", async () => {
  const relogio = relogioFalso();
  const orcamento = criarOrcamentoDaApi({ relogio });
  await orcamento.envolverApi(async () => ({
    status: 200,
    headers: new Map([["x-ratelimit-remaining", "12"]]),
    corpo: {},
  }))({ metodo: "GET", caminho: "x" });
  const { janela } = montar({ relogio, orcamento });
  const m = await janela.antesDaLoja();
  assertEquals(m.motivo, "ORCAMENTO_DA_API");
  assert(m.detalhe.includes("12"), m.detalhe);
});

Deno.test("antesDaLoja: fechada fica fechada, mesmo que o motivo suma (o primeiro vale)", async () => {
  const { janela, st, relogio } = montar({ leituras: { tag: true } });
  assertEquals((await janela.antesDaLoja()).motivo, "SINAL_DE_PARAR");
  st.tag = false;
  relogio.andar(5 * MIN);
  assertEquals((await janela.antesDaLoja()).motivo, "SINAL_DE_PARAR");
  assertEquals(st.lidasTag, 1, "fechada não lê mais nada");
});

// ------------------------------------------------------ leituras que falham

Deno.test("leitura do topo que lança FECHA a janela (falha fechada), nunca segue", async () => {
  const { janela, st, relogio } = montar();
  st.falharTopo = new Error("gh api: connection reset");
  const m = await janela.antesDaLoja();
  assertEquals(m.motivo, "LEITURA_DO_TOPO_FALHOU");
  assert(m.detalhe.includes("connection reset"), m.detalhe);
  // a leitura volta a funcionar depois: continua fechada
  st.falharTopo = null;
  relogio.andar(2 * MIN);
  assertEquals((await janela.antesDaLoja()).motivo, "LEITURA_DO_TOPO_FALHOU");
});

Deno.test("leitura da tag que lança FECHA a janela (falha fechada), nunca segue", async () => {
  const { janela, st } = montar();
  st.falharTag = new Error("HTTP 502");
  assertEquals((await janela.antesDaLoja()).motivo, "LEITURA_DA_TAG_FALHOU");
});

Deno.test("leitura torta fecha: topo que não é sha de 40, tag que não é true/false", async () => {
  for (const topo of [
    "",
    null,
    undefined,
    "abc",
    SHA.toUpperCase(),
    ` ${SHA}`,
  ]) {
    const { janela } = montar({ leituras: { topo } });
    assertEquals(
      (await janela.antesDaLoja())?.motivo,
      "LEITURA_DO_TOPO_FALHOU",
      JSON.stringify(topo),
    );
  }
  for (const tag of [null, undefined, "false", 0, 1, {}]) {
    const { janela } = montar({ leituras: { tag } });
    assertEquals(
      (await janela.antesDaLoja())?.motivo,
      "LEITURA_DA_TAG_FALHOU",
      JSON.stringify(tag),
    );
  }
});

// --------------------------------------------------- uma leitura por minuto

Deno.test("cache: 50 lojas em 2 min = no máximo 3 leituras do topo e 3 da tag", async () => {
  const { janela, st, relogio } = montar();
  const vistas = [];
  const loja = janela.envolverAtualizarLoja(async ({ loja }) => {
    vistas.push(loja.ref);
    return { estado: "PRONTA", ref: loja.ref, passos: [] };
  });
  // 10 em voo por vez, uma loja nova a cada 2,4 s: 50 lojas em 120 s
  for (let lote = 0; lote < 5; lote++) {
    const emVoo = [];
    for (let i = 0; i < 10; i++) {
      emVoo.push(loja(argsDaLoja(RE_REF(lote * 10 + i))));
      relogio.andar(2_400);
    }
    for (const r of await Promise.all(emVoo)) assertEquals(r.estado, "PRONTA");
  }
  assertEquals(vistas.length, 50, "todas as 50 abriram");
  assert(st.lidosTopo >= 1 && st.lidosTopo <= 3, `topo lido ${st.lidosTopo}x`);
  assert(st.lidasTag >= 1 && st.lidasTag <= 3, `tag lida ${st.lidasTag}x`);
});

Deno.test("cache: 10 lojas ao mesmo tempo dividem UMA leitura em curso", async () => {
  const { janela, st } = montar();
  let soltar;
  st.segurar = new Promise((ok) => {
    soltar = ok;
  });
  const todas = Array.from({ length: 10 }, () => janela.antesDaLoja());
  await escoar();
  soltar();
  assertEquals(await Promise.all(todas), Array(10).fill(null));
  assertEquals(st.lidosTopo, 1);
  assertEquals(st.lidasTag, 1);
});

Deno.test("cache: depois de 60 s a leitura se refaz e vê a tag nova", async () => {
  const { janela, st, relogio } = montar();
  assertEquals(await janela.antesDaLoja(), null);
  st.tag = true;
  relogio.andar(59_999);
  assertEquals(await janela.antesDaLoja(), null, "ainda no cache");
  relogio.andar(1);
  assertEquals((await janela.antesDaLoja()).motivo, "SINAL_DE_PARAR");
  assertEquals(st.lidasTag, 2);
});

// ------------------------------------------------- o embrulho da loja

Deno.test("envolverAtualizarLoja: janela fechada NÃO chama a loja e devolve PARADA com o motivo", async () => {
  const { janela } = montar({ leituras: { tag: true } });
  let chamadas = 0;
  const loja = janela.envolverAtualizarLoja(async () => {
    chamadas++;
    return { estado: "PRONTA" };
  });
  const r = await loja(argsDaLoja("lojaaaaaaaaaaaaaaaaa"));
  assertEquals(chamadas, 0);
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "SINAL_DE_PARAR");
  assertEquals(r.ref, "lojaaaaaaaaaaaaaaaaa");
  assertEquals(r.daJanela, true);
  assertEquals(r.passos, []);
});

Deno.test("envolverAtualizarLoja: aberta, chama a loja com os MESMOS argumentos e devolve o que ela devolve", async () => {
  const { janela } = montar();
  const args = argsDaLoja("lojabbbbbbbbbbbbbbbb");
  let recebidos;
  const devolvido = {
    estado: "PRONTA",
    ref: "lojabbbbbbbbbbbbbbbb",
    passos: [1],
  };
  const loja = janela.envolverAtualizarLoja(async (a) => {
    recebidos = a;
    return devolvido;
  });
  assertStrictEquals(await loja(args), devolvido);
  assertStrictEquals(recebidos.loja, args.loja);
  assertStrictEquals(recebidos.release, args.release);
  assertStrictEquals(recebidos.ritmo, args.ritmo);
  assertEquals(Object.keys(recebidos).sort(), Object.keys(args).sort());
  assert(typeof recebidos.deveParar === "function");
  assert(recebidos.deveParar !== args.deveParar, "o deveParar é o composto");
});

Deno.test("deveParar composto: o da frota OU o da janela", async () => {
  const { janela, relogio } = montar();
  let frotaParou = false;
  const vistos = [];
  const loja = janela.envolverAtualizarLoja(async ({ deveParar }) => {
    vistos.push(deveParar());
    frotaParou = true;
    vistos.push(deveParar());
    frotaParou = false;
    vistos.push(deveParar());
    relogio.irPara(270 * MIN);
    vistos.push(deveParar());
    return { estado: "PARADA", motivo: "FROTA_PAROU" };
  });
  await loja(argsDaLoja("lojacccccccccccccccc", () => frotaParou));
  assertEquals(vistos, [false, true, false, true]);
  assertEquals(janela.motivo().motivo, "JANELA_DO_JOB");
});

Deno.test("deveParar composto: a tag criada com a loja EM VOO chega a ela (leitura em fundo, 1x por minuto)", async () => {
  const { janela, st, relogio } = montar();
  const vistos = [];
  const loja = janela.envolverAtualizarLoja(async ({ deveParar }) => {
    vistos.push(deveParar());
    st.tag = true;
    relogio.andar(61_000);
    for (let i = 0; i < 100; i++) deveParar();
    vistos.push(deveParar());
    await escoar();
    vistos.push(deveParar());
    return { estado: "PARADA", motivo: "FROTA_PAROU" };
  });
  await loja(argsDaLoja("lojadddddddddddddddd"));
  assertEquals(vistos, [false, false, true]);
  assertEquals(st.lidasTag, 2, "a de antes da loja e UMA em fundo, não 100");
  assertEquals(janela.motivo().motivo, "SINAL_DE_PARAR");
});

Deno.test("deveParar composto: leitura em fundo que falha fecha a janela", async () => {
  const { janela, st, relogio } = montar();
  const vistos = [];
  const loja = janela.envolverAtualizarLoja(async ({ deveParar }) => {
    st.falharTopo = new Error("rede");
    relogio.andar(61_000);
    deveParar();
    await escoar();
    vistos.push(deveParar());
    return { estado: "PARADA", motivo: "FROTA_PAROU" };
  });
  await loja(argsDaLoja("lojaeeeeeeeeeeeeeeee"));
  assertEquals(vistos, [true]);
  assertEquals(janela.motivo().motivo, "LEITURA_DO_TOPO_FALHOU");
});

Deno.test("envolverAtualizarLoja: a loja que lança sem cota faz a exceção subir igual", async () => {
  const { janela } = montar();
  const e = new Error("quebrou");
  const loja = janela.envolverAtualizarLoja(async () => {
    throw e;
  });
  const pego = await assertRejects(() =>
    loja(argsDaLoja("lojaffffffffffffffff")),
  );
  assertStrictEquals(pego, e);
});

// --------------------------------------------- 403 de cota com a loja em voo

/** Uma `api` que responde 403 de cota (remaining 0). */
const api403 = async () => ({
  status: 403,
  headers: new Map([["x-ratelimit-remaining", "0"]]),
  corpo: { message: "API rate limit exceeded for installation ID 7." },
});

Deno.test("403 de cota numa loja em voo: fecha a janela e NÃO vira PARADA da loja", async () => {
  const { janela, orcamento } = montar();
  const api = orcamento.envolverApi(api403);
  let outra = 0;
  const loja = janela.envolverAtualizarLoja(async ({ loja }) => {
    const r = await api({ metodo: "POST", caminho: "dispatches" });
    // o que a loja.mjs devolveria: PARADA LIMITE (a disparar.mjs viu o 403)
    return {
      estado: "PARADA",
      ref: loja.ref,
      motivo: "LIMITE",
      detalhe: `HTTP ${r.status}`,
      passos: ["conferir"],
    };
  });
  const r = await loja(argsDaLoja("lojagggggggggggggggg"));
  assertEquals(r.estado, "PARADA");
  assertEquals(
    r.motivo,
    "ORCAMENTO_DA_API",
    "o motivo é da janela, não da loja",
  );
  assertEquals(r.daJanela, true);
  assertEquals(r.evidencia.daLoja, {
    estado: "PARADA",
    motivo: "LIMITE",
    detalhe: "HTTP 403",
  });
  assertEquals(r.passos, ["conferir"], "o que a loja rodou continua visível");
  // a janela fechou: a próxima loja nem abre
  const seguinte = janela.envolverAtualizarLoja(async () => {
    outra++;
    return { estado: "PRONTA" };
  });
  assertEquals(
    (await seguinte(argsDaLoja("lojahhhhhhhhhhhhhhhh"))).motivo,
    "ORCAMENTO_DA_API",
  );
  assertEquals(outra, 0);
});

Deno.test("403 de cota numa loja em voo: a loja que LANÇOU também vira fechamento da janela", async () => {
  const { janela, orcamento } = montar();
  const gh = orcamento.envolverGh(async () => {
    throw new Error("gh run falhou: HTTP 403: API rate limit exceeded");
  });
  const loja = janela.envolverAtualizarLoja(async () => {
    await gh(["run", "list"]);
    return { estado: "PRONTA" };
  });
  const r = await loja(argsDaLoja("lojaiiiiiiiiiiiiiiii"));
  assertEquals(r.estado, "PARADA");
  assertEquals(r.motivo, "ORCAMENTO_DA_API");
  assertEquals(r.evidencia.daLoja.estado, "ERRO");
});

Deno.test("403 de cota: só a loja que bateu nela muda; a vizinha que falhou por conta própria mantém o motivo dela", async () => {
  const { janela, orcamento } = montar();
  const api = orcamento.envolverApi(api403);
  let soltar;
  const depoisDoCota = new Promise((ok) => {
    soltar = ok;
  });
  const bateu = janela.envolverAtualizarLoja(async ({ loja }) => {
    await api({ metodo: "GET", caminho: "x" });
    soltar();
    return { estado: "PARADA", ref: loja.ref, motivo: "LIMITE", passos: [] };
  });
  const vizinha = janela.envolverAtualizarLoja(async ({ loja }) => {
    await depoisDoCota;
    return {
      estado: "PARADA",
      ref: loja.ref,
      motivo: "RUN_FALHOU",
      passos: [],
    };
  });
  const [a, b] = await Promise.all([
    bateu(argsDaLoja("lojajjjjjjjjjjjjjjjj")),
    vizinha(argsDaLoja("lojakkkkkkkkkkkkkkkk")),
  ]);
  assertEquals(a.motivo, "ORCAMENTO_DA_API");
  assertEquals(b.motivo, "RUN_FALHOU", "a falha real da vizinha não some");
  assertEquals(b.daJanela, undefined);
});

Deno.test("403 de cota: motivo da loja que diz que algo PODE ter rodado (RUN_INCERTO) não é escondido", async () => {
  const { janela, orcamento } = montar();
  const api = orcamento.envolverApi(api403);
  const loja = janela.envolverAtualizarLoja(async ({ loja }) => {
    await api({ metodo: "GET", caminho: "x" });
    return {
      estado: "PARADA",
      ref: loja.ref,
      motivo: "RUN_INCERTO",
      passos: [],
    };
  });
  const r = await loja(argsDaLoja("lojallllllllllllllll"));
  assertEquals(r.motivo, "RUN_INCERTO");
  assertEquals(
    janela.motivo().motivo,
    "ORCAMENTO_DA_API",
    "mas a janela fecha",
  );
});

Deno.test("403 de cota: a loja que ficou PRONTA mesmo assim continua PRONTA", async () => {
  const { janela, orcamento } = montar();
  const api = orcamento.envolverApi(api403);
  const loja = janela.envolverAtualizarLoja(async ({ loja }) => {
    await api({ metodo: "GET", caminho: "x" });
    return { estado: "PRONTA", ref: loja.ref, passos: [] };
  });
  assertEquals(
    (await loja(argsDaLoja("lojammmmmmmmmmmmmmmm"))).estado,
    "PRONTA",
  );
});

// ------------------------------------------------------------ prazoDeFim

Deno.test("prazoDeFim: falso até 315 min, verdadeiro a partir dele (B1); configurável", () => {
  const { janela, relogio } = montar();
  relogio.irPara(315 * MIN - 1);
  assertEquals(janela.prazoDeFim(), false);
  relogio.irPara(315 * MIN);
  assertEquals(janela.prazoDeFim(), true);
  const outra = montar({ extra: { fimMs: 300 * MIN } });
  outra.relogio.irPara(300 * MIN);
  assertEquals(outra.janela.prazoDeFim(), true);
});

Deno.test("janela configurável: janelaMs e cacheMs", async () => {
  const { janela, relogio, st } = montar({
    extra: { janelaMs: 100 * MIN, cacheMs: 10_000 },
  });
  assertEquals(await janela.antesDaLoja(), null);
  relogio.andar(10_000);
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(st.lidosTopo, 2);
  relogio.irPara(100 * MIN);
  assertEquals((await janela.antesDaLoja()).motivo, "JANELA_DO_JOB");
});

// --------------------------------------------------------------- uso errado

Deno.test("criarJanela: uso errado lança antes de qualquer leitura", () => {
  const relogio = relogioFalso();
  const l = leituras();
  const orcamento = criarOrcamentoDaApi({ relogio });
  const base = {
    inicioMs: T0,
    relogio,
    lerTopo: l.lerTopo,
    lerTag: l.lerTag,
    orcamento,
    api: orcamento.envolverApi(l.api),
    temporizador: relogio.temporizador,
    sha: SHA,
  };
  for (const [campo, valor] of [
    ["inicioMs", Number.NaN],
    ["inicioMs", undefined],
    ["relogio", {}],
    ["lerTopo", null],
    ["lerTag", "tag"],
    ["orcamento", {}],
    ["sha", "abc"],
    ["sha", SHA.toUpperCase()],
    ["janelaMs", 0],
    ["fimMs", 100 * MIN],
    ["cacheMs", -1],
    ["api", undefined],
    ["temporizador", "já"],
    ["prazoDaLeituraMs", 0],
    ["idadeMaximaDaCotaMs", -5],
    ["leiturasSemCotaParaFechar", 0],
    ["leiturasSemCotaParaFechar", 1.5],
  ])
    assertThrows(
      () => criarJanela({ ...base, [campo]: valor }),
      Error,
      undefined,
      `${campo}=${String(valor)}`,
    );
  assertEquals(l.st.lidosTopo + l.st.lidasTag + l.st.lidasCota, 0);
  const janela = criarJanela(base);
  assertThrows(() => janela.envolverAtualizarLoja(null), Error, "função");
});

// ------------------------------------- a cota lida no rate_limit (T6p-b)

/** Um erro do gh como o `rodar` da publicar-release.mjs o monta. */
const erroDoGh = (msg, status) => {
  const e = new Error(msg);
  if (status) e.status = status;
  return e;
};

Deno.test("cota: padrões — prazo da leitura 180 s, cota velha depois de 2 min, fecha com 3 leituras sem cota", () => {
  assertEquals(PRAZO_DA_LEITURA_MS, 180_000);
  assertEquals(IDADE_MAXIMA_DA_COTA_MS, 2 * MIN);
  assertEquals(LEITURAS_SEM_COTA_PARA_FECHAR, 3);
});

Deno.test("cota: a leitura de 60 s também lê o GET rate_limit (uma vez, compartilhada)", async () => {
  const { janela, st, orcamento } = montar({ leituras: { restante: 777 } });
  await Promise.all([janela.antesDaLoja(), janela.antesDaLoja()]);
  assertEquals(st.lidasCota, 1);
  assertEquals(orcamento.ultimaLeitura().restante, 777);
  assertEquals(orcamento.ultimaLeitura().fonte, "rate_limit");
});

Deno.test("cota: gasta só por envolverGh (sem cabeçalho) até abaixo do piso — o rate_limit da janela vê e fecha", async () => {
  const { janela, st, relogio, orcamento } = montar({
    leituras: { restante: 300 },
  });
  assertEquals(await janela.antesDaLoja(), null);
  // lerRun/rodarGh gastando cota: nenhuma resposta delas traz cabeçalho
  const lerRun = orcamento.envolverGh(async () => ({ status: "in_progress" }));
  for (let i = 0; i < 200; i++) await lerRun(1);
  st.restante = 100; // o CI do repo gastou o resto ao mesmo tempo
  assertEquals(orcamento.ultimaLeitura().restante, 300, "o gh não atualiza");
  relogio.andar(60_000);
  const m = await janela.antesDaLoja();
  assertEquals(m?.motivo, "ORCAMENTO_DA_API");
  assert(m.detalhe.includes("100"), m.detalhe);
});

Deno.test("cota: o rate_limit falhando 1x não fecha; N (3) leituras seguidas sem cota fecham", async () => {
  const { janela, st, relogio } = montar();
  st.falharCota = erroDoGh("gh api GET rate_limit: HTTP 502", 502);
  assertEquals(await janela.antesDaLoja(), null, "1ª sem cota");
  assertEquals(janela.estadoDaCota().leiturasSemCota, 1);
  assert(janela.estadoDaCota().ultimaFalha.includes("502"));
  relogio.andar(60_000);
  assertEquals(await janela.antesDaLoja(), null, "2ª sem cota");
  relogio.andar(60_000);
  const m = await janela.antesDaLoja();
  assertEquals(m?.motivo, "ORCAMENTO_DA_API", "3ª sem cota: cota desconhecida");
  assert(m.detalhe.includes("3"), m.detalhe);
});

Deno.test("cota: uma leitura boa no meio zera a contagem", async () => {
  const { janela, st, relogio } = montar();
  st.falharCota = erroDoGh("rede");
  await janela.antesDaLoja();
  relogio.andar(60_000);
  await janela.antesDaLoja();
  st.falharCota = null;
  relogio.andar(60_000);
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(janela.estadoDaCota().leiturasSemCota, 0);
  st.falharCota = erroDoGh("rede");
  for (let i = 0; i < 2; i++) {
    relogio.andar(60_000);
    assertEquals(await janela.antesDaLoja(), null);
  }
});

Deno.test("cota: rate_limit falhando com cabeçalho FRESCO da api não conta; cabeçalho de mais de 2 min conta como desconhecida", async () => {
  const { janela, st, relogio, orcamento } = montar();
  const disparo = orcamento.envolverApi(async () => ({
    status: 204,
    headers: new Map([["x-ratelimit-remaining", "900"]]),
    corpo: null,
  }));
  st.falharCota = erroDoGh("rede");
  await disparo({ metodo: "POST", caminho: "x" });
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(
    janela.estadoDaCota().leiturasSemCota,
    0,
    "a api trouxe cota agora",
  );
  relogio.andar(2 * MIN + 1); // o cabeçalho envelheceu
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(janela.estadoDaCota().leiturasSemCota, 1);
});

Deno.test("cota: 403 de COTA na leitura da tag fecha com ORCAMENTO_DA_API, não LEITURA_DA_TAG_FALHOU", async () => {
  const { janela, st } = montar();
  st.falharTag = erroDoGh(
    "gh api falhou: HTTP 403: API rate limit exceeded for installation ID 3",
    403,
  );
  assertEquals((await janela.antesDaLoja())?.motivo, "ORCAMENTO_DA_API");
});

Deno.test("cota: 403 de COTA na leitura do topo também é ORCAMENTO_DA_API; 403 de permissão continua falha da leitura", async () => {
  const a = montar();
  a.st.falharTopo = erroDoGh("HTTP 429: too many requests", 429);
  assertEquals((await a.janela.antesDaLoja())?.motivo, "ORCAMENTO_DA_API");
  const b = montar();
  b.st.falharTopo = erroDoGh(
    "HTTP 403: Resource not accessible by integration",
    403,
  );
  assertEquals(
    (await b.janela.antesDaLoja())?.motivo,
    "LEITURA_DO_TOPO_FALHOU",
  );
});

// ------------------------------------------- leitura travada (prazo próprio)

Deno.test("prazo: lerTag travada — antesDaLoja não espera para sempre: fecha no prazo (180 s)", async () => {
  const { janela, st, relogio } = montar();
  st.travar = "tag";
  let resultado = "pendente";
  const p = janela.antesDaLoja().then((m) => {
    resultado = m;
  });
  await escoar();
  relogio.andar(PRAZO_DA_LEITURA_MS - 1);
  await escoar();
  assertEquals(resultado, "pendente", "antes do prazo ainda espera");
  relogio.andar(1);
  await p;
  assertEquals(resultado?.motivo, "LEITURA_DA_TAG_FALHOU");
  assert(resultado.detalhe.includes("180"), resultado.detalhe);
});

Deno.test("prazo: lerTopo travado fecha com LEITURA_DO_TOPO_FALHOU no prazo", async () => {
  const { janela, st, relogio } = montar();
  st.travar = "topo";
  const p = janela.antesDaLoja();
  await escoar();
  relogio.andar(PRAZO_DA_LEITURA_MS);
  assertEquals((await p)?.motivo, "LEITURA_DO_TOPO_FALHOU");
});

Deno.test("prazo: rate_limit travado não fecha sozinho (conta como leitura sem cota)", async () => {
  const { janela, st, relogio } = montar();
  st.travar = "cota";
  const p = janela.antesDaLoja();
  await escoar();
  relogio.andar(PRAZO_DA_LEITURA_MS);
  assertEquals(await p, null);
  assertEquals(janela.estadoDaCota().leiturasSemCota, 1);
});

Deno.test("prazo: leitura que responde a tempo cancela o temporizador (nada fica pendurado)", async () => {
  const { janela, relogio } = montar();
  assertEquals(await janela.antesDaLoja(), null);
  assertEquals(relogio.pendentes(), 0);
});
