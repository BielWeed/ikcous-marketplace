// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são refs sintéticos e nomes constantes do próprio arquivo. */
/* eslint-disable security/detect-non-literal-fs-filename -- teste: os caminhos são pastas temporárias criadas aqui. */
/**
 * scripts/frota/orquestrador/frota.mjs LIGADO ao disjuntor geral (LOTE Q,
 * tarefa Q3, 02/12/2026): com `politica.quarentena.ativa === true`, a loja que
 * para por causa LOCAL não fecha a janela; a frota segue com as outras. O
 * disjuntor (disjuntor-geral.mjs, já aprovado) é consultado a CADA parada
 * nova e, se abrir, a janela fecha como sempre.
 *
 * O QUE ESTES TESTES MEDEM, com `atualizarLoja` de mentira (a loja.mjs de
 * verdade é medida no frota_orquestrador_frota_test.ts) e 20 lojas sintéticas
 * (nenhum ref real em fixture, só os de lojasQueNuncaDormem lidos do
 * politica.json):
 *  - CONTROLE: com a quarentena desligada (ativa:false), ausente, torta ou
 *    sem `politica` nenhuma, o resultado é IDÊNTICO, byte a byte, e o
 *    disjuntor nunca é consultado;
 *  - 1 loja local de 20 não fecha a janela: fica PARADA, em `quarentena`, e as
 *    19 restantes rodam; 3 locais ainda seguem, 4 fecham;
 *  - o mesmo código+etapa em 2 lojas, motivo sistêmico ou desconhecido, falha
 *    do canário, da IKCOUS ou da Savy: fecham;
 *  - FALHA SEGURA: o disjuntor que lança, ou devolve lixo, fecha a janela;
 *  - a loja em quarentena não é tentada de novo na mesma janela e aparece no
 *    resumo com o motivo; o motivo do disjuntor também;
 *  - o denominador do teto conta as lojas que ainda não abriram.
 *
 * Nenhuma rede, nenhum run, nenhum sleep real.
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import { refsProtegidosDe } from "../scripts/frota/orquestrador/disjuntor-geral.mjs";
import { atualizarFrota } from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import { gravarResumo } from "../scripts/frota/orquestrador/resumo.mjs";

const T0 = Date.parse("2026-12-02T12:00:00Z");
const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const POLITICA_REAL = lerPolitica();
const PROTEGIDOS = refsProtegidosDe(POLITICA_REAL);
const LIGADA = { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 };

/** Ref sintético de 20 letras minúsculas, único por `i`. */
function refDe(i) {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `lojasintetica${s}`.padEnd(20, "x").slice(0, 20);
}

const lojaDe = (ref, i) => ({
  ref,
  projeto: `loja-sint-${i}`,
  nome: `Loja Sintetica ${i}`,
});

const canalDe = (l, extra = {}) => ({
  nome: l.nome,
  migrations: l.projeto,
  functions: l.projeto,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});

const cadastroDe = (lojas) => ({
  lojas: Object.fromEntries(
    lojas.map((l) => [
      l.projeto,
      {
        projeto: l.projeto,
        ref: l.ref,
        classe: "assinante",
        apelido: l.nome,
        segredoDoToken: "SUPABASE_ACCESS_TOKEN_X",
        functionsNomeadas: true,
        refDasFunctions: l.ref,
      },
    ]),
  ),
});

/** `n` lojas sintéticas; a de índice 0 é o canário. `refs` troca o ref de índices. */
function lojasDe(n, refs = {}) {
  return Array.from({ length: n }, (_, i) => lojaDe(refs[i] ?? refDe(i), i));
}

function relogioFalso() {
  return { agora: () => T0, dormir: async () => {} };
}

const PASTAS = [];
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});
let pid = 700;
function diarioNovo() {
  const dir = Deno.makeTempDirSync({ prefix: "orq-frota-quar-" });
  PASTAS.push(dir);
  const { diario } = abrirDiario({
    pasta: dir,
    sha: SHA,
    pid: ++pid,
    host: "PC-TESTE",
    processoVivo: () => false,
    relogio: relogioFalso(),
    usuario: "teste",
  });
  return diario;
}

const ensaioVerde = (lojas) => ({
  codigo: 1,
  bloqueios: lojas.map((l) => ({
    alvo: `${l.nome} (${l.ref})`,
    motivo: "prontidao da loja",
    ref: l.ref,
    origem: "prontidao",
  })),
  lojas: lojas.map((l) => ({
    ref: l.ref,
    titulo: l.nome,
    dominios: [`${l.projeto}.vercel.app`],
    shasServidos: [BASE],
  })),
  lojasForaDoAr: [],
});

/** O resultado de uma loja que PAROU, na forma do loja.mjs (parar()). */
const parada = (ref, motivo, etapa = "aplicar", extra = {}) => ({
  estado: "PARADA",
  ref,
  motivo,
  detalhe: `${motivo} em ${ref}`,
  passo: etapa === null ? null : { etapa, consulta: "c", nota: "n" },
  evidencia: {},
  passos: [],
  ...extra,
});
const pronta = (ref) => ({ estado: "PRONTA", ref, passos: [] });

/**
 * Roda a frota com `atualizarLoja` de mentira. `saidas`: ref → resultado (ou
 * função que o devolve); o que não está lá fica PRONTA. `politica`:
 * `undefined` = não passa (o chamador de antes); senão é o objeto inteiro.
 */
async function rodar({
  n = 20,
  refs = {},
  saidas = {},
  politica,
  emVoo = 1,
  avaliarDisjuntor,
  esperaPorLoja = false,
} = {}) {
  const lojas = lojasDe(n, refs);
  const canais = {
    ramoDaRelease: "claude/release-teste",
    canais: Object.fromEntries(
      lojas.map((l, i) => [
        l.ref,
        canalDe(l, i === 0 ? { canario: true } : {}),
      ]),
    ),
  };
  const inventario = montarInventario({
    cadastro: cadastroDe(lojas),
    canais,
  });
  const chamadas = [];
  const disparosDoDisjuntor = [];
  const diario = diarioNovo();
  const atualizarLoja = async ({ loja, deveParar }) => {
    chamadas.push(loja.ref);
    if (esperaPorLoja) await new Promise((ok) => setTimeout(ok, 0));
    const s = saidas[loja.ref];
    const r = typeof s === "function" ? await s({ loja, deveParar }) : s;
    return r ?? pronta(loja.ref);
  };
  const espiao =
    avaliarDisjuntor === undefined
      ? undefined
      : (entrada) => {
          disparosDoDisjuntor.push(entrada);
          return avaliarDisjuntor(entrada);
        };
  const resultado = await atualizarFrota({
    release: {
      sha: SHA,
      canais,
      contexto: {},
      functions: [],
      shaAnterior: BASE,
    },
    inventario,
    ensaiar: async () => ensaioVerde(lojas),
    emVoo,
    deps: {},
    provaDeBoot: null,
    diario,
    api: async () => {
      throw new Error("a API não é usada com atualizarLoja de mentira");
    },
    lerRun: async () => {
      throw new Error("lerRun não é usado com atualizarLoja de mentira");
    },
    relogio: relogioFalso(),
    atualizarLoja,
    ...(politica === undefined ? {} : { politica }),
    ...(espiao ? { avaliarDisjuntor: espiao } : {}),
  });
  diario.fechar();
  return { resultado, chamadas, lojas, disparosDoDisjuntor };
}

const comQuarentena = (q) => ({ ...POLITICA_REAL, quarentena: q });
const LIGADA_P = () => comQuarentena({ ...LIGADA });
const porRef = (r) => Object.fromEntries(r.lojas.map((l) => [l.ref, l]));

// ------------------------------------------------------------ 1. controle: desligada = hoje

/** Os cenários em que, HOJE, a 1ª loja que não fica PRONTA fecha a janela. */
const CENARIOS_DE_CONTROLE = {
  "1 loja local de 20": () => ({
    saidas: { [refDe(5)]: parada(refDe(5), "RUN_FALHOU") },
  }),
  "2 lojas locais, janela 3": () => ({
    emVoo: 3,
    esperaPorLoja: true,
    saidas: {
      [refDe(2)]: parada(refDe(2), "RUN_FALHOU"),
      [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
    },
  }),
  "motivo sistêmico": () => ({
    saidas: { [refDe(4)]: parada(refDe(4), "LIMITE", null) },
  }),
  "uma loja que lança": () => ({
    saidas: {
      [refDe(6)]: () => {
        throw new Error("explodiu");
      },
    },
  }),
  "todas PRONTA": () => ({}),
  "o canário para": () => ({
    saidas: { [refDe(0)]: parada(refDe(0), "RUN_FALHOU") },
  }),
};

const DESLIGADAS = {
  "ativa:false": comQuarentena({
    ativa: false,
    tetoDeLojas: 3,
    tetoPercentual: 5,
  }),
  "chave ausente": (() => {
    const { quarentena: _q, ...resto } = POLITICA_REAL;
    return resto;
  })(),
  "chave torta (ativa como texto)": comQuarentena({
    ativa: "true",
    tetoDeLojas: 3,
    tetoPercentual: 5,
  }),
  "ativa:true com teto absurdo (1e300)": comQuarentena({
    ativa: true,
    tetoDeLojas: 1e300,
    tetoPercentual: 5,
  }),
  "politica que não é objeto": null,
  "politica sem lojasQueNuncaDormem e sem quarentena": {},
};

for (const [nomeDoCenario, fazer] of Object.entries(CENARIOS_DE_CONTROLE)) {
  Deno.test(`controle (${nomeDoCenario}): quarentena desligada, ausente ou torta = o resultado de hoje, byte a byte, sem consultar o disjuntor`, async () => {
    const hoje = await rodar(fazer());
    assertEquals("quarentena" in hoje.resultado, false);
    assertEquals("disjuntorGeral" in hoje.resultado, false);
    const base = JSON.stringify(hoje.resultado);
    for (const [nome, politica] of Object.entries(DESLIGADAS)) {
      const consultas = [];
      const r = await rodar({
        ...fazer(),
        politica,
        avaliarDisjuntor: (e) => {
          consultas.push(e);
          return { aberto: false, locais: 0, teto: 99 };
        },
      });
      assertEquals(
        JSON.stringify(r.resultado),
        base,
        `resultado mudou: ${nome}`,
      );
      assertEquals(r.chamadas, hoje.chamadas, `chamadas mudaram: ${nome}`);
      assertEquals(r.disparosDoDisjuntor, [], `consultou o disjuntor: ${nome}`);
      assertEquals(consultas, []);
    }
  });
}

Deno.test("controle: com a quarentena desligada, a 1ª loja local de 20 fecha a janela (as outras NAO_ABERTA, nenhuma chamada a mais)", async () => {
  const { resultado: r, chamadas } = await rodar({
    politica: comQuarentena({
      ativa: false,
      tetoDeLojas: 3,
      tetoPercentual: 5,
    }),
    saidas: { [refDe(5)]: parada(refDe(5), "RUN_FALHOU") },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.parada.ref, refDe(5));
  assertEquals(chamadas.length, 6, "canário + 4 PRONTA + a que parou");
  assertEquals(porRef(r)[refDe(6)].estado, "NAO_ABERTA");
});

// ------------------------------------------------------------ 2. uma loja local segue

Deno.test("quarentena ligada + 1 loja LOCAL de 20: a janela NÃO fecha — a loja fica PARADA e em `quarentena`, as outras 18 rodam", async () => {
  const ruim = refDe(5);
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: { [ruim]: parada(ruim, "RUN_FALHOU", "aplicar") },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.parada, null, "ninguém fechou a janela");
  assertEquals(chamadas.length, 20, "todas as lojas foram tentadas");
  assertEquals(new Set(chamadas).size, 20);
  const lojas = porRef(r);
  assertEquals(lojas[ruim].estado, "PARADA");
  assertEquals(lojas[ruim].motivo, "RUN_FALHOU");
  assertEquals(
    r.lojas.filter((l) => l.estado === "PRONTA").length,
    19,
    "canário + 18",
  );
  assertEquals(
    r.lojas.filter((l) => l.estado === "NAO_ABERTA").length,
    0,
    "nenhuma ficou sem abrir",
  );
  assertEquals(r.quarentena.length, 1);
  assertEquals(r.quarentena[0].ref, ruim);
  assertEquals(r.quarentena[0].motivo, "RUN_FALHOU");
  assert(Array.isArray(r.quarentena[0].comandos));
  assertEquals(r.disjuntorGeral, null);
});

Deno.test("3 locais de 20 ainda seguem (teto 3), distintos entre si; a 4ª fecha a janela e as seguintes NÃO abrem", async () => {
  const quatro = {
    [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
    [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
    [refDe(4)]: parada(refDe(4), "BANCO_NAO_PRONTO", "aplicar"),
    [refDe(5)]: parada(refDe(5), "LEITURA_FALHOU", "functions"),
  };
  // só 3: segue até o fim
  const tres = Object.fromEntries(Object.entries(quatro).slice(0, 3));
  const seguiu = await rodar({ politica: LIGADA_P(), saidas: tres });
  assertEquals(seguiu.resultado.parada, null);
  assertEquals(seguiu.resultado.quarentena.length, 3);
  assertEquals(seguiu.chamadas.length, 20);
  // 4: a 4ª abre
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: quatro,
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.parada.ref, refDe(5), "a loja que ABRIU o disjuntor");
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(2), refDe(3), refDe(4)],
  );
  assertEquals(r.disjuntorGeral.aberto, true);
  assertStringIncludes(r.disjuntorGeral.motivo, "teto");
  assertEquals(
    chamadas.length,
    6,
    "canário + 5 lojas; da 6ª em diante não abre",
  );
  assertEquals(porRef(r)[refDe(6)].estado, "NAO_ABERTA");
  assertEquals(porRef(r)[refDe(19)].estado, "NAO_ABERTA");
});

Deno.test("o disjuntor é consultado a CADA parada nova, com TODAS as paradas até ali e o canário do inventário", async () => {
  const saidas = {
    [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
    [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
    [refDe(4)]: parada(refDe(4), "BANCO_NAO_PRONTO", "functions"),
  };
  const { disparosDoDisjuntor: d, resultado } = await rodar({
    politica: LIGADA_P(),
    saidas,
    avaliarDisjuntor: (e) => ({
      aberto: false,
      locais: e.paradas.length,
      teto: 3,
    }),
  });
  assertEquals(d.length, 3, "uma consulta por parada");
  assertEquals(
    d.map((e) => e.paradas.length),
    [1, 2, 3],
  );
  assertEquals(
    d[2].paradas.map((p) => p.ref),
    [refDe(2), refDe(3), refDe(4)],
  );
  assertEquals(d[2].refDoCanario, refDe(0));
  assertEquals(d[2].refsProtegidos, PROTEGIDOS);
  assertEquals(
    d[2].paradas[1].passo.etapa,
    "conferir",
    "a etapa do loja.mjs chega",
  );
  assertEquals(resultado.quarentena.length, 3);
});

// ------------------------------------------------------------ 3. o que fecha

Deno.test("o MESMO código+etapa em 2 lojas abre mesmo abaixo do teto: a janela fecha na 2ª", async () => {
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
      [refDe(3)]: parada(refDe(3), "RUN_FALHOU", "aplicar"),
    },
  });
  assertEquals(r.parada.ref, refDe(3));
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(2)],
  );
  assertEquals(r.disjuntorGeral.aberto, true);
  assertStringIncludes(r.disjuntorGeral.motivo, "mesmo erro");
  assertEquals(chamadas.length, 4);
  assertEquals(porRef(r)[refDe(4)].estado, "NAO_ABERTA");
  // controle: mesmo código, etapa DIFERENTE, segue
  const diferente = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
      [refDe(3)]: parada(refDe(3), "RUN_FALHOU", "conferir"),
    },
  });
  assertEquals(diferente.resultado.parada, null);
  assertEquals(diferente.chamadas.length, 20);
});

Deno.test("falha SISTÊMICA ou de código desconhecido na 1ª loja fecha a janela", async () => {
  for (const motivo of [
    "LIMITE",
    "DISPARO_RECUSADO",
    "RAMO_ANDOU",
    "TRAVA_DE_TEXTO",
    "PORTAO_PAROU",
    "FROTA_PAROU",
    "DISPARO_INCERTO",
    "SEM_PROGRESSO",
    "CODIGO_QUE_NINGUEM_CLASSIFICOU",
  ]) {
    const ruim = refDe(2);
    const { resultado: r, chamadas } = await rodar({
      politica: LIGADA_P(),
      saidas: { [ruim]: parada(ruim, motivo, null) },
    });
    assertEquals(r.parada?.ref, ruim, motivo);
    assertEquals(r.quarentena, [], motivo);
    assertEquals(r.disjuntorGeral.aberto, true, motivo);
    assertEquals(chamadas.length, 3, `${motivo}: a frota seguiu`);
  }
});

Deno.test("loja que LANÇA (estado ERRO, motivo ERRO) é sistêmica: fecha a janela", async () => {
  const ruim = refDe(2);
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [ruim]: () => {
        throw new Error("explodiu");
      },
    },
  });
  assertEquals(r.parada.ref, ruim);
  assertEquals(r.parada.estado, "ERRO");
  assertEquals(r.quarentena, []);
  assertEquals(chamadas.length, 3);
  // a janela fechou sem passar pelo disjuntor: o resultado diz por quê
  assertEquals(r.disjuntorGeral.aberto, true);
  assertEquals(r.disjuntorGeral.causa, "NAO_CONSULTADO");
});

Deno.test("estado que NÃO é PARADA (PAUSA_POS_CANARIO de loja comum, mesmo com motivo local) fecha a janela", async () => {
  const ruim = refDe(2);
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [ruim]: { ...parada(ruim, "RUN_FALHOU"), estado: "PAUSA_POS_CANARIO" },
    },
  });
  assertEquals(r.parada.ref, ruim);
  assertEquals(r.quarentena, []);
  assertEquals(chamadas.length, 3);
  assertEquals(r.disjuntorGeral.causa, "NAO_CONSULTADO");
});

Deno.test("quarentena DESLIGADA: a loja que lança fecha a janela como sempre e o resultado NÃO ganha `disjuntorGeral` (nada de NAO_CONSULTADO)", async () => {
  const ruim = refDe(2);
  const { resultado: r } = await rodar({
    politica: comQuarentena({
      ativa: false,
      tetoDeLojas: 3,
      tetoPercentual: 5,
    }),
    saidas: {
      [ruim]: () => {
        throw new Error("explodiu");
      },
    },
  });
  assertEquals(r.parada.estado, "ERRO");
  assertEquals("disjuntorGeral" in r, false);
  assertEquals("quarentena" in r, false);
});

Deno.test("etapa torta (objeto) numa parada local: o disjuntor abre e a janela fecha", async () => {
  const ruim = refDe(2);
  const { resultado: r } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [ruim]: parada(ruim, "RUN_FALHOU", null, { passo: { etapa: { x: 1 } } }),
    },
  });
  assertEquals(r.parada.ref, ruim);
  assertEquals(r.quarentena, []);
  assertStringIncludes(r.disjuntorGeral.motivo, "etapa");
});

Deno.test("o CANÁRIO que falha fecha tudo, mesmo local e com a quarentena ligada: ninguém mais abre e o disjuntor nem é consultado", async () => {
  const {
    resultado: r,
    chamadas,
    disparosDoDisjuntor,
  } = await rodar({
    politica: LIGADA_P(),
    saidas: { [refDe(0)]: parada(refDe(0), "RUN_FALHOU") },
    avaliarDisjuntor: () => ({ aberto: false }),
  });
  assertEquals(r.estado, "CANARIO_PAROU");
  assertEquals(chamadas, [refDe(0)]);
  assertEquals(disparosDoDisjuntor, []);
  assertEquals(r.parada.ref, refDe(0));
});

Deno.test("IKCOUS e Savy (lojasQueNuncaDormem do politica.json): a falha de uma delas fecha, local e só uma; a mesma falha numa loja comum segue", async () => {
  assert(PROTEGIDOS.length >= 2);
  for (const [i, protegido] of PROTEGIDOS.entries()) {
    const { resultado: r, chamadas } = await rodar({
      politica: LIGADA_P(),
      refs: { [3 + i]: protegido },
      saidas: { [protegido]: parada(protegido, "RUN_FALHOU") },
    });
    assertEquals(r.parada.ref, protegido, `protegido ${i}`);
    assertEquals(r.quarentena, []);
    assertStringIncludes(r.disjuntorGeral.motivo, "nunca dorme");
    assertEquals(chamadas.length, 4 + i, "para ali");
  }
  const comum = await rodar({
    politica: LIGADA_P(),
    refs: { 3: PROTEGIDOS[0] },
    saidas: { [refDe(7)]: parada(refDe(7), "RUN_FALHOU") },
  });
  assertEquals(comum.resultado.parada, null);
  assertEquals(comum.chamadas.length, 20);
});

Deno.test("politica sem lojasQueNuncaDormem (ligada): lista vazia é entrada torta, o disjuntor abre e a frota fecha como hoje", async () => {
  const { lojasQueNuncaDormem: _l, ...semLista } = POLITICA_REAL;
  const ruim = refDe(5);
  const { resultado: r } = await rodar({
    politica: { ...semLista, quarentena: { ...LIGADA } },
    saidas: { [ruim]: parada(ruim, "RUN_FALHOU") },
  });
  assertEquals(r.parada.ref, ruim);
  assertEquals(r.quarentena, []);
  assertStringIncludes(r.disjuntorGeral.motivo, "refsProtegidos");
});

// ------------------------------------------------------------ 4. falha segura

Deno.test("exceção DENTRO do disjuntor fecha a janela (nunca vira 'segue'); o motivo diz que ele lançou", async () => {
  const ruim = refDe(5);
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: { [ruim]: parada(ruim, "RUN_FALHOU") },
    avaliarDisjuntor: () => {
      throw new Error("bug no disjuntor");
    },
  });
  assertEquals(r.estado, "FROTA_DIVIDIDA");
  assertEquals(r.parada.ref, ruim);
  assertEquals(r.quarentena, []);
  assertEquals(r.disjuntorGeral.aberto, true);
  assertStringIncludes(r.disjuntorGeral.motivo, "lançou");
  assertEquals(chamadas.length, 6);
});

Deno.test("a `causa` do disjuntor chega ao resultado (teto, mesmo erro, protegida, sistêmico); exceção e lixo ganham EXCECAO e RESPOSTA_TORTA", async () => {
  const causaDe = async (saidas, extra = {}) =>
    (
      await rodar({
        politica: LIGADA_P(),
        saidas,
        ...extra,
      })
    ).resultado.disjuntorGeral?.causa;
  assertEquals(
    await causaDe({
      [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
      [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
      [refDe(4)]: parada(refDe(4), "BANCO_NAO_PRONTO", "aplicar"),
      [refDe(5)]: parada(refDe(5), "LEITURA_FALHOU", "functions"),
    }),
    "TETO",
  );
  assertEquals(
    await causaDe({
      [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
      [refDe(3)]: parada(refDe(3), "RUN_FALHOU", "aplicar"),
    }),
    "MESMO_ERRO",
  );
  assertEquals(
    await causaDe({ [refDe(2)]: parada(refDe(2), "LIMITE", null) }),
    "SISTEMICO",
  );
  assertEquals(
    await causaDe({ [refDe(2)]: parada(refDe(2), "NOVO_CODIGO", null) }),
    "DESCONHECIDO",
  );
  const teto = (
    await rodar({
      politica: LIGADA_P(),
      saidas: {
        [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
        [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
        [refDe(4)]: parada(refDe(4), "BANCO_NAO_PRONTO", "aplicar"),
        [refDe(5)]: parada(refDe(5), "LEITURA_FALHOU", "functions"),
      },
    })
  ).resultado.disjuntorGeral;
  assertEquals([teto.locais, teto.teto], [4, 3]);
  const ruim = { [refDe(2)]: parada(refDe(2), "RUN_FALHOU") };
  assertEquals(
    await causaDe(ruim, {
      avaliarDisjuntor: () => {
        throw new Error("bug");
      },
    }),
    "EXCECAO",
  );
  assertEquals(
    await causaDe(ruim, { avaliarDisjuntor: () => ({}) }),
    "RESPOSTA_TORTA",
  );
  // uma causa que o disjuntor inventa não passa: só a lista fechada
  assertEquals(
    await causaDe(ruim, {
      avaliarDisjuntor: () => ({
        aberto: true,
        causa: "<script>",
        motivo: "m",
      }),
    }),
    "RESPOSTA_TORTA",
  );
});

Deno.test("o disjuntor que devolve LIXO (nada, objeto vazio, aberto não booleano) fecha a janela; só `aberto:false` de verdade deixa seguir", async () => {
  for (const lixo of [
    undefined,
    null,
    {},
    { aberto: null },
    { aberto: "false" },
    { aberto: 0 },
    "ok",
    [],
  ]) {
    const ruim = refDe(5);
    const { resultado: r, chamadas } = await rodar({
      politica: LIGADA_P(),
      saidas: { [ruim]: parada(ruim, "RUN_FALHOU") },
      avaliarDisjuntor: () => lixo,
    });
    assertEquals(r.parada?.ref, ruim, JSON.stringify(lixo));
    assertEquals(r.quarentena, [], JSON.stringify(lixo));
    assertEquals(chamadas.length, 6, JSON.stringify(lixo));
  }
  const ruim = refDe(5);
  const ok = await rodar({
    politica: LIGADA_P(),
    saidas: { [ruim]: parada(ruim, "RUN_FALHOU") },
    avaliarDisjuntor: () => ({ aberto: false, locais: 1, teto: 3 }),
  });
  assertEquals(ok.resultado.parada, null);
  assertEquals(ok.chamadas.length, 20);
});

// ------------------------------------------------------------ 5. o denominador

Deno.test("o denominador do teto conta as lojas que AINDA NÃO ABRIRAM: 2 locais de 20 com 10 % (teto 2) seguem; com 4 de 20 sem contar as não abertas o teto cairia", async () => {
  // tetoDeLojas 1 e 10 %: o teto de 20 lojas é 2; se só contasse as 3 já
  // abertas (canário + 2 paradas), 10 % de 3 daria 1 e as 2 locais fechariam
  const politica = comQuarentena({
    ativa: true,
    tetoDeLojas: 1,
    tetoPercentual: 10,
  });
  const { resultado: r, disparosDoDisjuntor } = await rodar({
    politica,
    saidas: {
      [refDe(1)]: parada(refDe(1), "RUN_FALHOU", "aplicar"),
      [refDe(2)]: parada(refDe(2), "PRAZO", "conferir"),
    },
    avaliarDisjuntor: () => ({ aberto: false }),
  });
  // o total que o frota.mjs entregou: as 20 (nenhuma adormecida), não as 3 abertas
  assertEquals(
    disparosDoDisjuntor.map((e) => e.totalDeLojas),
    [20, 20],
  );
  assertEquals(r.parada, null);
});

Deno.test("denominador de verdade (disjuntor real): 2 locais com teto 2 por percentual seguem; a 3ª fecha", async () => {
  const politica = comQuarentena({
    ativa: true,
    tetoDeLojas: 1,
    tetoPercentual: 10,
  });
  const dois = await rodar({
    politica,
    saidas: {
      [refDe(1)]: parada(refDe(1), "RUN_FALHOU", "aplicar"),
      [refDe(2)]: parada(refDe(2), "PRAZO", "conferir"),
    },
  });
  assertEquals(dois.resultado.parada, null);
  assertEquals(dois.resultado.quarentena.length, 2);
  assertEquals(dois.chamadas.length, 20);
  const tres = await rodar({
    politica,
    saidas: {
      [refDe(1)]: parada(refDe(1), "RUN_FALHOU", "aplicar"),
      [refDe(2)]: parada(refDe(2), "PRAZO", "conferir"),
      [refDe(3)]: parada(refDe(3), "BANCO_NAO_PRONTO", "aplicar"),
    },
  });
  assertEquals(tres.resultado.parada.ref, refDe(3));
  assertEquals(tres.chamadas.length, 4);
});

Deno.test("adormecidas (FORA_DO_AR) e recusadas não entram no denominador: o total é o das lojas do job", async () => {
  // 2 das 20 lojas ficam fora do ar no ensaio: o job tem 18
  const lojas = lojasDe(20);
  const foraDoAr = [lojas[10], lojas[11]];
  const canais = {
    ramoDaRelease: "claude/release-teste",
    canais: Object.fromEntries(
      lojas.map((l, i) => [
        l.ref,
        canalDe(l, i === 0 ? { canario: true } : {}),
      ]),
    ),
  };
  const diario = diarioNovo();
  const entradas = [];
  await atualizarFrota({
    release: {
      sha: SHA,
      canais,
      contexto: {},
      functions: [],
      shaAnterior: BASE,
    },
    inventario: montarInventario({ cadastro: cadastroDe(lojas), canais }),
    ensaiar: async () => ({
      ...ensaioVerde(lojas.filter((l) => !foraDoAr.includes(l))),
      lojasForaDoAr: foraDoAr.map((l) => ({ ref: l.ref })),
    }),
    emVoo: 1,
    deps: {},
    provaDeBoot: null,
    diario,
    api: async () => {},
    lerRun: async () => {},
    relogio: relogioFalso(),
    politica: LIGADA_P(),
    avaliarDisjuntor: (e) => {
      entradas.push(e);
      return { aberto: false };
    },
    atualizarLoja: async ({ loja }) =>
      loja.ref === refDe(4) ? parada(loja.ref, "RUN_FALHOU") : pronta(loja.ref),
  });
  diario.fechar();
  assertEquals(entradas.length, 1);
  assertEquals(entradas[0].totalDeLojas, 18);
});

// ------------------------------------------------------------ 6. janela com várias lojas em voo

Deno.test("com várias lojas em voo: a loja local segue, a sistêmica fecha, e a que volta FROTA_PAROU NÃO entra na quarentena", async () => {
  const tick = async (k) => {
    for (let i = 0; i < k; i++) await new Promise((ok) => setTimeout(ok, 0));
  };
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    emVoo: 3,
    n: 12,
    saidas: {
      // as três primeiras depois do canário abrem juntas (1, 2, 3)
      [refDe(1)]: async () => {
        await tick(1);
        return parada(refDe(1), "RUN_FALHOU", "aplicar");
      },
      [refDe(2)]: async () => {
        await tick(3);
        return parada(refDe(2), "LIMITE", null);
      },
      // as de trás demoram: quando a janela fecha (tique 3) elas ainda não abriram
      ...Object.fromEntries(
        Array.from({ length: 8 }, (_, k) => [
          refDe(4 + k),
          async () => {
            await tick(10);
            return pronta(refDe(4 + k));
          },
        ]),
      ),
      [refDe(3)]: async ({ deveParar }) => {
        await tick(6);
        assert(deveParar(), "a janela fechou");
        return parada(refDe(3), "FROTA_PAROU", "aplicar");
      },
    },
  });
  assertEquals(r.parada.ref, refDe(2), "quem abriu o disjuntor");
  assertStringIncludes(r.disjuntorGeral.motivo, "LIMITE");
  assert(
    !r.disjuntorGeral.motivo.includes("FROTA_PAROU"),
    "o motivo do disjuntor é o da loja que fechou, não o da que só parou depois",
  );
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(1)],
  );
  assertEquals(porRef(r)[refDe(3)].motivo, "FROTA_PAROU");
  assert(
    !r.quarentena.some((q) => q.ref === refDe(3)),
    "FROTA_PAROU não é quarentena",
  );
  assertEquals(porRef(r)[refDe(11)].estado, "NAO_ABERTA");
  assert(chamadas.length < 12);
});

// ------------------------------------------------------------ 7. não volta, e o resumo diz

Deno.test("a loja em quarentena NÃO volta a ser tentada na mesma janela, e o resumo traz o motivo dela e o do disjuntor", async () => {
  const quatro = {
    [refDe(2)]: parada(refDe(2), "RUN_FALHOU", "aplicar"),
    [refDe(3)]: parada(refDe(3), "PRAZO", "conferir"),
    [refDe(4)]: parada(refDe(4), "BANCO_NAO_PRONTO", "aplicar"),
    [refDe(5)]: parada(refDe(5), "LEITURA_FALHOU", "functions"),
  };
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: quatro,
  });
  for (const ref of chamadas)
    assertEquals(
      chamadas.filter((c) => c === ref).length,
      1,
      `${ref} foi tentada mais de uma vez`,
    );
  const pasta = path.join(
    os.tmpdir(),
    `orq-resumo-quar-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  PASTAS.push(pasta);
  const { arquivos } = gravarResumo({ pasta, resultado: r });
  const md = fs.readFileSync(path.join(pasta, "resumo.md"), "utf8");
  assertStringIncludes(md, "quarentena");
  for (const ref of [refDe(2), refDe(3), refDe(4)]) {
    assertStringIncludes(md, ref);
    const doLoja = fs.readFileSync(path.join(pasta, `loja-${ref}.md`), "utf8");
    assert(
      !doLoja.includes("a frota parou"),
      `a loja em quarentena herdou o texto de 'a frota parou': ${ref}`,
    );
  }
  assertStringIncludes(md, "RUN_FALHOU");
  assertStringIncludes(md, "PRAZO");
  assertStringIncludes(md, r.disjuntorGeral.motivo);
  const json = JSON.parse(
    fs.readFileSync(path.join(pasta, "resumo.json"), "utf8"),
  );
  assertEquals(json.quarentena.length, 3);
  assertEquals(json.disjuntorGeral.aberto, true);
  assert(arquivos.length >= 3);
});

Deno.test("resumo de execução SEM quarentena não ganha chave nem seção nova (igual a hoje)", async () => {
  const { resultado: r } = await rodar({
    saidas: { [refDe(5)]: parada(refDe(5), "RUN_FALHOU") },
  });
  const pasta = path.join(
    os.tmpdir(),
    `orq-resumo-sem-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  PASTAS.push(pasta);
  gravarResumo({ pasta, resultado: r });
  const json = JSON.parse(
    fs.readFileSync(path.join(pasta, "resumo.json"), "utf8"),
  );
  assertEquals("quarentena" in json, false);
  assertEquals("disjuntorGeral" in json, false);
  const md = fs.readFileSync(path.join(pasta, "resumo.md"), "utf8");
  assertEquals(md.includes("quarentena"), false);
});

// ------------------------------------------------------------ 5. a retomada (plano C7, A5)
//
// Na 2ª rodada, as lojas que o diário já tinha parado voltam como
// FALHA_ANTERIOR (evidencia.disparo.workflow) ou RESOLVER_A_MAO
// (evidencia.pendentes[].workflow), SEM `passo`: sem ler a etapa de lá, duas
// paradas por motivos diferentes viravam "mesmo erro, sem etapa" e abriam o
// disjuntor sozinhas.

/** FALHA_ANTERIOR na forma do loja.mjs: sem `passo`, o disparo que falhou na evidência. */
const falhaAnterior = (ref, workflow) =>
  parada(ref, "FALHA_ANTERIOR", null, {
    evidencia: {
      disparo: { id: `d-${ref}`, workflow, resultado: { estado: "FALHOU" } },
      resolver: [`d-${ref}`],
    },
  });

/** RESOLVER_A_MAO do 1º caso do loja.mjs: sem `passo`, os pendentes na evidência. */
const resolverAMao = (ref, ...workflows) =>
  parada(ref, "RESOLVER_A_MAO", null, {
    evidencia: {
      pendentes: workflows.map((w, i) => ({ id: `p${i}-${ref}`, workflow: w })),
      resolver: workflows.map((_, i) => `p${i}-${ref}`),
    },
  });

Deno.test("A5: 2 lojas FALHA_ANTERIOR de workflows DIFERENTES (aplicar x publicar) NÃO abrem o disjuntor: a frota segue", async () => {
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: falhaAnterior(refDe(2), "aplicar-migrations.yml"),
      [refDe(3)]: falhaAnterior(refDe(3), "publicar-functions.yml"),
    },
  });
  assertEquals(r.disjuntorGeral, null);
  assertEquals(r.parada, null);
  assertEquals(
    r.quarentena.map((q) => q.ref),
    [refDe(2), refDe(3)],
  );
  assertEquals(chamadas.length, 20, "as outras 18 rodaram");
});

Deno.test("A5 controle: 2 lojas FALHA_ANTERIOR do MESMO workflow abrem (MESMO_ERRO) e a janela fecha", async () => {
  const { resultado: r, chamadas } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: falhaAnterior(refDe(2), "aplicar-migrations.yml"),
      [refDe(3)]: falhaAnterior(refDe(3), "aplicar-migrations.yml"),
    },
  });
  assertEquals(r.disjuntorGeral.aberto, true);
  assertEquals(r.disjuntorGeral.causa, "MESMO_ERRO");
  assertEquals(r.parada.ref, refDe(3));
  assertEquals(chamadas.length, 4);
  assertEquals(porRef(r)[refDe(4)].estado, "NAO_ABERTA");
});

Deno.test("A5: RESOLVER_A_MAO com pendentes de workflows diferentes segue; do mesmo workflow (1º pendente) abre", async () => {
  const diferentes = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: resolverAMao(refDe(2), "aplicar-migrations.yml"),
      [refDe(3)]: resolverAMao(refDe(3), "publicar-functions.yml"),
    },
  });
  assertEquals(diferentes.resultado.disjuntorGeral, null);
  assertEquals(diferentes.chamadas.length, 20);
  const iguais = await rodar({
    politica: LIGADA_P(),
    saidas: {
      // só o 1º pendente decide a etapa: o 2º da loja 3 não a muda
      [refDe(2)]: resolverAMao(refDe(2), "aplicar-migrations.yml"),
      [refDe(3)]: resolverAMao(
        refDe(3),
        "aplicar-migrations.yml",
        "publicar-functions.yml",
      ),
    },
  });
  assertEquals(iguais.resultado.disjuntorGeral.causa, "MESMO_ERRO");
  assertEquals(iguais.chamadas.length, 4);
});

Deno.test("A5 lado seguro: sem NENHUMA etapa legível, o mesmo código em 2 lojas abre; etapa torta na evidência abre", async () => {
  const semEtapa = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: parada(refDe(2), "FALHA_ANTERIOR", null),
      [refDe(3)]: parada(refDe(3), "FALHA_ANTERIOR", null),
    },
  });
  assertEquals(semEtapa.resultado.disjuntorGeral.causa, "MESMO_ERRO");
  assertEquals(semEtapa.chamadas.length, 4);
  const torta = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: falhaAnterior(refDe(2), { nao: "e texto" }),
    },
  });
  assertEquals(torta.resultado.disjuntorGeral.causa, "ENTRADA_INVALIDA");
  assertEquals(torta.resultado.parada.ref, refDe(2));
  const pendentesTortos = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: parada(refDe(2), "RESOLVER_A_MAO", null, {
        evidencia: { pendentes: [{ workflow: 42 }] },
      }),
    },
  });
  assertEquals(
    pendentesTortos.resultado.disjuntorGeral.causa,
    "ENTRADA_INVALIDA",
  );
});

Deno.test("A5: a etapa que o loja.mjs põe em `passo` continua valendo (não é trocada pela da evidência)", async () => {
  // mesmo código, passo.etapa IGUAL, evidência com workflows DIFERENTES: é o
  // mesmo erro (a etapa de `passo` vem primeiro) e abre
  const { resultado: r } = await rodar({
    politica: LIGADA_P(),
    saidas: {
      [refDe(2)]: parada(refDe(2), "RESOLVER_A_MAO", "retomada", {
        evidencia: { pendentes: [{ workflow: "aplicar-migrations.yml" }] },
      }),
      [refDe(3)]: parada(refDe(3), "RESOLVER_A_MAO", "retomada", {
        evidencia: { pendentes: [{ workflow: "publicar-functions.yml" }] },
      }),
    },
  });
  assertEquals(r.disjuntorGeral.causa, "MESMO_ERRO");
});
