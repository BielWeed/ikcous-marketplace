// @ts-nocheck
/**
 * scripts/frota/politica.json › `quarentena` e como `lerPolitica`
 * (scripts/frota/conferir-frota.mjs) a lê (LOTE Q, tarefa Q1, 02/12/2026).
 *
 * A chave diz se a frota passa a TOLERAR a falha de poucas lojas ruins sem
 * fechar a janela inteira (o disjuntor geral, tarefa Q2/Q3). Ela nasce
 * DESLIGADA, e ligada só por decisão: `ativa:false` = o comportamento de hoje
 * (a 1ª loja que não fica PRONTA fecha tudo). Por isso a leitura falha PARA O
 * LADO DE HOJE: chave ausente, torta ou com número inválido vira `ativa:false`
 * com aviso, nunca `ativa:true` por engano.
 *
 * O QUE ESTES TESTES MEDEM:
 *  - o politica.json REAL (controle): `ativa:false`, 3 lojas, 5 %, sem aviso;
 *  - chave ausente → ativa:false COM aviso (política velha não liga nada);
 *  - chave torta (não é objeto, `ativa` não booleana) → ativa:false com aviso;
 *  - tetoDeLojas só vale inteiro >= 1; tetoPercentual só número em (0,100];
 *    inválido → ativa:false MESMO com `ativa:true` escrito (e com aviso);
 *  - valores válidos com `ativa:true` ficam como escritos;
 *  - o aviso também sai no stderr (console.warn) quando a chave está
 *    ausente/torta, e NÃO sai quando está certa;
 *  - o resto da política (lojasQueNuncaDormem, enderecosDeReserva…) volta
 *    intacto: quem já consome `lerPolitica` não muda de resposta.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";

const REAL = JSON.parse(Deno.readTextFileSync("scripts/frota/politica.json"));

/** Escreve uma política (a real, com a chave `quarentena` trocada) e a lê. */
function lerCom(quarentena, { semAChave = false } = {}) {
  const dir = Deno.makeTempDirSync({ prefix: "frota-quarentena-" });
  try {
    const p = { ...REAL };
    // JSON.stringify descarta `undefined`: a chave some do arquivo
    p.quarentena = semAChave ? undefined : quarentena;
    const caminho = `${dir}/politica.json`;
    Deno.writeTextFileSync(caminho, JSON.stringify(p));
    const avisos = [];
    const original = console.warn;
    console.warn = (...a) => avisos.push(a.join(" "));
    try {
      return { politica: lerPolitica(caminho), avisos };
    } finally {
      console.warn = original;
    }
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
}

const DESLIGADA = (extra = {}) => ({
  ativa: false,
  tetoDeLojas: 3,
  tetoPercentual: 5,
  ...extra,
});

Deno.test("controle: o politica.json REAL traz a quarentena DESLIGADA, 3 lojas e 5 %, sem aviso", () => {
  const avisos = [];
  const original = console.warn;
  console.warn = (...a) => avisos.push(a.join(" "));
  let p;
  try {
    p = lerPolitica();
  } finally {
    console.warn = original;
  }
  assertEquals(p.quarentena.ativa, false);
  assertEquals(p.quarentena.tetoDeLojas, 3);
  assertEquals(p.quarentena.tetoPercentual, 5);
  assertEquals(p.quarentena.aviso, null);
  assertEquals(avisos, []);
  // o arquivo em si diz o mesmo (a leitura não inventou o desligado)
  assertEquals(REAL.quarentena, {
    ativa: false,
    tetoDeLojas: 3,
    tetoPercentual: 5,
  });
});

Deno.test("o arquivo real explica a chave em português, no _comentario da casa", () => {
  assert(
    typeof REAL._comentario?.quarentena === "string" &&
      REAL._comentario.quarentena.length > 20,
    "falta o _comentario.quarentena",
  );
  assertStringIncludes(REAL._comentario.quarentena, "desligada");
});

Deno.test("chave AUSENTE: ativa:false com aviso (política velha não liga nada)", () => {
  const { politica, avisos } = lerCom(undefined, { semAChave: true });
  assertEquals(politica.quarentena.ativa, false);
  assertEquals(politica.quarentena.tetoDeLojas, 3);
  assertEquals(politica.quarentena.tetoPercentual, 5);
  assertStringIncludes(politica.quarentena.aviso, "quarentena");
  assertEquals(avisos.length, 1);
  assertStringIncludes(avisos[0], "quarentena");
});

Deno.test("chave TORTA: nunca vira ativa:true", () => {
  for (const torta of [
    null,
    true,
    "ligada",
    42,
    [],
    [{ ativa: true, tetoDeLojas: 3, tetoPercentual: 5 }],
    {},
    { ativa: "true", tetoDeLojas: 3, tetoPercentual: 5 },
    { ativa: 1, tetoDeLojas: 3, tetoPercentual: 5 },
    { ativa: null, tetoDeLojas: 3, tetoPercentual: 5 },
    { tetoDeLojas: 3, tetoPercentual: 5 },
    { ativa: true },
  ]) {
    const { politica, avisos } = lerCom(torta);
    assertEquals(
      politica.quarentena.ativa,
      false,
      `ligou com ${JSON.stringify(torta)}`,
    );
    assert(
      typeof politica.quarentena.aviso === "string",
      `sem aviso para ${JSON.stringify(torta)}`,
    );
    assertEquals(avisos.length, 1);
  }
});

Deno.test("tetoDeLojas: só inteiro >= 1; o resto desliga a quarentena, mesmo com ativa:true", () => {
  for (const ruim of [
    0,
    -1,
    1.5,
    2.9,
    "3",
    null,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    undefined,
    true,
    [3],
    // sem limite de cima, 1e300 desligaria o teto: acima de 1000 é torto
    1001,
    10_000,
    1e300,
    Number.MAX_SAFE_INTEGER,
  ]) {
    const { politica, avisos } = lerCom({
      ativa: true,
      tetoDeLojas: ruim,
      tetoPercentual: 5,
    });
    assertEquals(
      politica.quarentena.ativa,
      false,
      `ligou com tetoDeLojas ${String(ruim)}`,
    );
    assertStringIncludes(politica.quarentena.aviso, "tetoDeLojas");
    assertEquals(avisos.length, 1);
  }
  for (const bom of [1, 2, 3, 10, 1000]) {
    const { politica, avisos } = lerCom({
      ativa: true,
      tetoDeLojas: bom,
      tetoPercentual: 5,
    });
    assertEquals(politica.quarentena.ativa, true);
    assertEquals(politica.quarentena.tetoDeLojas, bom);
    assertEquals(politica.quarentena.aviso, null);
    assertEquals(avisos, []);
  }
});

Deno.test("tetoPercentual: só número em (0,100]; o resto desliga a quarentena", () => {
  // JSON não carrega NaN/Infinity: `null` é o que sobra deles no arquivo
  for (const ruim of [0, -5, 100.0001, 101, 1000, "5", null, true, [5], {}]) {
    const { politica, avisos } = lerCom({
      ativa: true,
      tetoDeLojas: 3,
      tetoPercentual: ruim,
    });
    assertEquals(
      politica.quarentena.ativa,
      false,
      `ligou com tetoPercentual ${JSON.stringify(ruim)}`,
    );
    assertStringIncludes(politica.quarentena.aviso, "tetoPercentual");
    assertEquals(avisos.length, 1);
  }
  for (const bom of [0.1, 1, 5, 5.5, 50, 99.99, 100]) {
    const { politica, avisos } = lerCom({
      ativa: true,
      tetoDeLojas: 3,
      tetoPercentual: bom,
    });
    assertEquals(politica.quarentena.ativa, true, `desligou com ${bom}`);
    assertEquals(politica.quarentena.tetoPercentual, bom);
    assertEquals(politica.quarentena.aviso, null);
    assertEquals(avisos, []);
  }
});

Deno.test("ligada e certa: fica ligada; desligada e certa: fica desligada, sem aviso", () => {
  const ligada = lerCom({ ativa: true, tetoDeLojas: 4, tetoPercentual: 10 });
  assertEquals(ligada.politica.quarentena, {
    ativa: true,
    tetoDeLojas: 4,
    tetoPercentual: 10,
    aviso: null,
  });
  assertEquals(ligada.avisos, []);
  const desligada = lerCom(DESLIGADA());
  assertEquals(desligada.politica.quarentena.ativa, false);
  assertEquals(desligada.politica.quarentena.aviso, null);
  assertEquals(desligada.avisos, []);
});

Deno.test("desligada com número torto: continua desligada e AVISA (o arquivo está errado)", () => {
  const { politica, avisos } = lerCom(DESLIGADA({ tetoDeLojas: 0 }));
  assertEquals(politica.quarentena.ativa, false);
  assertStringIncludes(politica.quarentena.aviso, "tetoDeLojas");
  assertEquals(avisos.length, 1);
});

Deno.test("chave desconhecida dentro da quarentena é ignorada; o resto da política volta intacto", () => {
  const { politica } = lerCom({
    ativa: true,
    tetoDeLojas: 3,
    tetoPercentual: 5,
    futuro: "x",
  });
  assertEquals(politica.quarentena.ativa, true);
  // quem já consome lerPolitica recebe o mesmo de antes (fora a chave nova)
  const lido = new Map(Object.entries(politica));
  for (const [k, v] of Object.entries(REAL)) {
    if (k === "quarentena") continue;
    assertEquals(lido.get(k), v, `a chave ${k} mudou na leitura`);
  }
  assert(Array.isArray(politica.lojasQueNuncaDormem));
  assert(politica.lojasQueNuncaDormem.length >= 2);
});
