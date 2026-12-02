// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são índices e nomes constantes do próprio arquivo. */
/**
 * Plano C7 (02/12/2026), bloco A, tarefas A7 e A8: lojas que NÃO RESPONDERAM
 * ao ensaio do job (`FORA_DO_ENSAIO`) passam a contar contra um teto.
 *
 * O job já deixa de fora a loja que não responde (ensaio-do-job.mjs), mas só
 * parava quando TODAS ficavam de fora: 290 de 300 sem responder passaria
 * calado. A7: acima de max(tetoDeLojas, ceil(tetoPercentual % das lojas do
 * job)) a frota nem começa (ENSAIO_VERMELHO), SEMPRE, mesmo com a quarentena
 * desligada. A8: com a quarentena ligada as lojas de fora e as paradas
 * dividem o MESMO teto (disjuntor geral; testado em frota_disjuntor_geral_test).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - 20 lojas: 3 de fora seguem, 4 = ENSAIO_VERMELHO e nenhuma loja é chamada;
 *  - adormecida POR DECISÃO não conta (nem no número, nem no total);
 *  - loja de teste e ref fora do inventário não contam como "de fora";
 *  - o percentual (100 lojas = 5, 101 = 6) e os números do politica.json
 *    (`ativa:false` com tetos próprios vale); sem `politica` vale 3 e 5 %;
 *  - o estado "FORA_DO_ENSAIO" do frota.mjs é o mesmo do ensaio-do-job.mjs;
 *  - `avaliarEnsaio` devolve `deForaDoEnsaio` só com os de estado FORA_DO_ENSAIO.
 *
 * Nenhuma rede, nenhum run, nenhum ref real (sintéticos).
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import { abrirDiario } from "../scripts/frota/orquestrador/diario.mjs";
import {
  atualizarFrota,
  avaliarEnsaio,
} from "../scripts/frota/orquestrador/frota.mjs";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";
import { ESTADO_DE_FORA } from "../scripts/frota/orquestrador/job/ensaio-do-job.mjs";

const T0 = Date.parse("2026-12-02T12:00:00Z");
const SHA = "1".repeat(40);
const BASE = "2".repeat(40);
const POLITICA_REAL = lerPolitica();

/** Ref sintético de 20 letras, sempre com 2 letras no fim: único até 676 lojas. */
function refDe(i) {
  const letra = (n) => String.fromCharCode(97 + n);
  return `lojasinteticacsete${letra(Math.floor(i / 26))}${letra(i % 26)}`;
}

const lojaDe = (ref, i, projeto = `loja-sint-${i}`) => ({
  ref,
  projeto,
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

const relogioFalso = () => ({ agora: () => T0, dormir: async () => {} });

const PASTAS = [];
globalThis.addEventListener("unload", () => {
  for (const p of PASTAS) Deno.removeSync(p, { recursive: true });
});
let pid = 900;
function diarioNovo() {
  const dir = Deno.makeTempDirSync({ prefix: "orq-frota-c7-" });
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

/**
 * O ensaio na forma do publicarRelease: as lojas de `foraDoEnsaio` e de
 * `adormecidas` (índices) vão para `lojasForaDoAr`, as outras para `lojas`;
 * `extraForaDoAr` soma entradas cruas (refs de fora do inventário etc.).
 */
function ensaioDe(lojas, { foraDoEnsaio = [], adormecidas = [], extra = [] }) {
  const fora = new Set(foraDoEnsaio);
  const dorme = new Set(adormecidas);
  return {
    codigo: 0,
    bloqueios: [],
    lojas: lojas
      .filter((_, i) => !fora.has(i) && !dorme.has(i))
      .map((l) => ({
        ref: l.ref,
        titulo: l.nome,
        dominios: [`${l.projeto}.vercel.app`],
        shasServidos: [BASE],
      })),
    lojasForaDoAr: [
      ...lojas
        .filter((_, i) => fora.has(i))
        .map((l) => ({
          ref: l.ref,
          estado: "FORA_DO_ENSAIO",
          dominios: [`${l.projeto}.vercel.app`],
          motivo: "não respondeu",
        })),
      ...lojas
        .filter((_, i) => dorme.has(i))
        .map((l) => ({ ref: l.ref, estado: "adormecida", dominios: [] })),
      ...extra,
    ],
  };
}

/** Roda a frota com `atualizarLoja` de mentira (todas PRONTA). */
async function rodar({
  n = 20,
  foraDoEnsaio = [],
  adormecidas = [],
  extra = [],
  projetos = {},
  lojaDeTesteNoInventario = null,
  politica,
} = {}) {
  const lojas = Array.from({ length: n }, (_, i) =>
    lojaDe(refDe(i), i, projetos[i]),
  );
  const canais = {
    ramoDaRelease: "claude/release-teste",
    canais: Object.fromEntries(
      lojas.map((l, i) => [
        l.ref,
        canalDe(l, i === 0 ? { canario: true } : {}),
      ]),
    ),
  };
  const inventario = montarInventario({ cadastro: cadastroDe(lojas), canais });
  // o montarInventario já recusa a loja de teste; o frota.mjs a recusa de novo
  // (defesa em profundidade): põe uma na lista à mão para medir esse ramo
  if (lojaDeTesteNoInventario)
    inventario.lojas.push({
      ref: lojaDeTesteNoInventario,
      projeto: "brand-meliz",
      apelido: "Brand Meliz",
      titulo: "Brand Meliz",
      canario: false,
      canal: {
        nome: "Brand Meliz",
        migrations: "brand-meliz",
        functions: "brand-meliz",
      },
    });
  const chamadas = [];
  const diario = diarioNovo();
  const resultado = await atualizarFrota({
    release: {
      sha: SHA,
      canais,
      contexto: {},
      functions: [],
      shaAnterior: BASE,
    },
    inventario,
    ensaiar: async () => ensaioDe(lojas, { foraDoEnsaio, adormecidas, extra }),
    emVoo: 1,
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
    atualizarLoja: async ({ loja }) => {
      chamadas.push(loja.ref);
      return { estado: "PRONTA", ref: loja.ref, passos: [] };
    },
    ...(politica === undefined ? {} : { politica }),
  });
  diario.fechar();
  return { resultado, chamadas, inventario, lojas };
}

const comQuarentena = (q) => ({ ...POLITICA_REAL, quarentena: q });
const DESLIGADA = comQuarentena({
  ativa: false,
  tetoDeLojas: 3,
  tetoPercentual: 5,
});
const LIGADA = comQuarentena({
  ativa: true,
  tetoDeLojas: 3,
  tetoPercentual: 5,
});

// índices de fora a partir do 1 (o 0 é o canário); `k` lojas
const deFora = (k, de = 1) => Array.from({ length: k }, (_, i) => de + i);

// ------------------------------------------------------------ A7: o teto de lojas que não responderam

Deno.test("A7: 20 lojas, 4 NÃO responderam ao ensaio = ENSAIO_VERMELHO, com a frase de problema geral e nenhuma loja chamada", async () => {
  const { resultado: r, chamadas } = await rodar({
    foraDoEnsaio: deFora(4),
    politica: DESLIGADA,
  });
  assertEquals(r.estado, "ENSAIO_VERMELHO");
  assertEquals(chamadas.length, 0, "nem o canário rodou");
  assertEquals(r.ensaio.verde, false);
  assertEquals(r.problemas.length, 1);
  assertStringIncludes(
    r.problemas[0],
    "4 lojas não responderam: sinal de problema geral",
  );
  assertStringIncludes(r.problemas[0], "teto 3 de 20 lojas");
});

Deno.test("A7 controle: 3 de 20 não responderam = a frota SEGUE (as outras 17 rodam, as 3 ficam FORA_DO_AR)", async () => {
  const { resultado: r, chamadas } = await rodar({
    foraDoEnsaio: deFora(3),
    politica: DESLIGADA,
  });
  assertEquals(r.estado, "PRONTA");
  assertEquals(chamadas.length, 17);
  for (const i of deFora(3))
    assert(!chamadas.includes(refDe(i)), `a loja ${i} não podia ser chamada`);
});

Deno.test("A7: vale SEMPRE, também com a quarentena ligada, ausente (sem politica) ou torta", async () => {
  for (const politica of [
    LIGADA,
    undefined,
    { ...POLITICA_REAL, quarentena: "torta" },
  ]) {
    const r4 = await rodar({ foraDoEnsaio: deFora(4), politica });
    assertEquals(r4.resultado.estado, "ENSAIO_VERMELHO");
    assertEquals(r4.chamadas.length, 0);
    const r3 = await rodar({ foraDoEnsaio: deFora(3), politica });
    assertEquals(r3.resultado.estado, "PRONTA");
  }
});

Deno.test("A7: adormecida POR DECISÃO não conta: 2 adormecidas + 3 de fora segue; 2 adormecidas + 4 de fora para", async () => {
  const seguem = await rodar({
    foraDoEnsaio: deFora(3),
    adormecidas: deFora(2, 10),
    politica: DESLIGADA,
  });
  assertEquals(seguem.resultado.estado, "PRONTA");
  const param = await rodar({
    foraDoEnsaio: deFora(4),
    adormecidas: deFora(2, 10),
    politica: DESLIGADA,
  });
  assertEquals(param.resultado.estado, "ENSAIO_VERMELHO");
});

Deno.test("A7: o denominador é o das lojas do JOB (sem as adormecidas por decisão): 100 lojas, 60 dormem, 4 de fora = para (teto 3 e não 5)", async () => {
  const { resultado: r } = await rodar({
    n: 100,
    foraDoEnsaio: deFora(4),
    adormecidas: deFora(60, 10),
    politica: DESLIGADA,
  });
  assertEquals(r.estado, "ENSAIO_VERMELHO");
  assertStringIncludes(r.problemas[0], "teto 3 de 40 lojas");
  // controle: com as 60 acordadas o teto sobe a 5 e 4 de fora seguem
  const acordadas = await rodar({
    n: 100,
    foraDoEnsaio: deFora(4),
    politica: DESLIGADA,
  });
  assertEquals(acordadas.resultado.estado, "PRONTA");
});

Deno.test("A7: o percentual arredonda para cima, no limite: 100 lojas = teto 5 (6 para), 101 lojas = teto 6 (7 para)", async () => {
  const cem5 = await rodar({
    n: 100,
    foraDoEnsaio: deFora(5),
    politica: DESLIGADA,
  });
  assertEquals(cem5.resultado.estado, "PRONTA");
  const cem6 = await rodar({
    n: 100,
    foraDoEnsaio: deFora(6),
    politica: DESLIGADA,
  });
  assertEquals(cem6.resultado.estado, "ENSAIO_VERMELHO");
  const c101_6 = await rodar({
    n: 101,
    foraDoEnsaio: deFora(6),
    politica: DESLIGADA,
  });
  assertEquals(c101_6.resultado.estado, "PRONTA");
  const c101_7 = await rodar({
    n: 101,
    foraDoEnsaio: deFora(7),
    politica: DESLIGADA,
  });
  assertEquals(c101_7.resultado.estado, "ENSAIO_VERMELHO");
});

Deno.test("A7: usa os números do politica.json mesmo desligada (tetoDeLojas 1, 10 %) e, sem politica, 3 lojas e 5 %", async () => {
  const apertada = comQuarentena({
    ativa: false,
    tetoDeLojas: 1,
    tetoPercentual: 1,
  });
  assertEquals(
    (await rodar({ foraDoEnsaio: deFora(1), politica: apertada })).resultado
      .estado,
    "PRONTA",
  );
  assertEquals(
    (await rodar({ foraDoEnsaio: deFora(2), politica: apertada })).resultado
      .estado,
    "ENSAIO_VERMELHO",
  );
  const folgada = comQuarentena({
    ativa: false,
    tetoDeLojas: 1,
    tetoPercentual: 10,
  });
  assertEquals(
    (await rodar({ n: 100, foraDoEnsaio: deFora(10), politica: folgada }))
      .resultado.estado,
    "PRONTA",
  );
  assertEquals(
    (await rodar({ n: 100, foraDoEnsaio: deFora(11), politica: folgada }))
      .resultado.estado,
    "ENSAIO_VERMELHO",
  );
});

Deno.test("A7: loja de TESTE no inventário e ref fora do inventário não contam como 'de fora' (3 de verdade + 2 que não valem = segue)", async () => {
  const { resultado: r, chamadas } = await rodar({
    foraDoEnsaio: deFora(3),
    lojaDeTesteNoInventario: refDe(50),
    extra: [
      {
        ref: refDe(50),
        estado: ESTADO_DE_FORA,
        dominios: [],
        motivo: "não respondeu",
      },
      {
        ref: refDe(51),
        estado: ESTADO_DE_FORA,
        dominios: [],
        motivo: "não respondeu",
      },
    ],
    politica: DESLIGADA,
  });
  assertEquals(r.estado, "PRONTA");
  assert(!chamadas.includes(refDe(50)), "a loja de teste nunca é chamada");
  // controle: com 4 de verdade a mesma montagem para
  const quatro = await rodar({
    foraDoEnsaio: deFora(4),
    lojaDeTesteNoInventario: refDe(50),
    extra: [
      {
        ref: refDe(50),
        estado: ESTADO_DE_FORA,
        dominios: [],
        motivo: "não respondeu",
      },
    ],
    politica: DESLIGADA,
  });
  assertEquals(quatro.resultado.estado, "ENSAIO_VERMELHO");
});

Deno.test("A7: o estado FORA_DO_ENSAIO do frota.mjs é o do ensaio-do-job.mjs, e avaliarEnsaio devolve só esses em deForaDoEnsaio", () => {
  assertEquals(ESTADO_DE_FORA, "FORA_DO_ENSAIO");
  const lojas = Array.from({ length: 6 }, (_, i) => lojaDe(refDe(i), i));
  const canais = {
    ramoDaRelease: "r",
    canais: Object.fromEntries(
      lojas.map((l, i) => [
        l.ref,
        canalDe(l, i === 0 ? { canario: true } : {}),
      ]),
    ),
  };
  const inventario = montarInventario({ cadastro: cadastroDe(lojas), canais });
  const ensaio = ensaioDe(lojas, { foraDoEnsaio: [1, 2], adormecidas: [3] });
  const av = avaliarEnsaio(ensaio, inventario);
  assertEquals(av.verde, true);
  assertEquals([...av.deForaDoEnsaio].sort(), [refDe(1), refDe(2)].sort());
  assertEquals(av.foraDoAr.size, 3, "o foraDoAr de sempre continua com as 3");
  // sem lojas de fora: conjunto vazio; ensaio que nem é objeto: conjunto vazio
  assertEquals(
    avaliarEnsaio(ensaioDe(lojas, {}), inventario).deForaDoEnsaio.size,
    0,
  );
  assertEquals(avaliarEnsaio(null, inventario).deForaDoEnsaio.size, 0);
});
