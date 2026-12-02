// @ts-nocheck
/**
 * scripts/frota/orquestrador/disjuntor-geral.mjs — a decisão PURA "a frota
 * segue depois da falha de uma loja, ou a janela fecha?" (LOTE Q, tarefa Q2,
 * 02/12/2026). NÃO é o `criarDisjuntor` do esperar.mjs (aquele conta 3 falhas
 * de API do GitHub seguidas): este olha as lojas paradas.
 *
 * `aberto:true` = FECHA a janela (o comportamento de hoje); `aberto:false` =
 * a falha é de uma loja só e a frota segue. Ninguém chama a função ainda (a
 * tarefa Q3 liga ao frota.mjs): estes testes medem a decisão sozinha.
 *
 * O QUE ESTES TESTES MEDEM (cada regra com o seu controle, para o teste não
 * passar por acaso):
 *  - teto de paradas LOCAIS: max(tetoDeLojas, ceil(tetoPercentual % do total)),
 *    abre só ACIMA do teto (3 em 20 fecha, 4 abre; 100 lojas = 5, 101 = 6);
 *  - o MESMO par (código, etapa) em 2+ lojas abre, mesmo abaixo do teto;
 *  - motivo SISTÊMICO abre com uma loja só; código DESCONHECIDO vale sistêmico;
 *  - o canário, a IKCOUS e a Savy (lidos de politica.json, nunca digitados)
 *    abrem com qualquer código;
 *  - o denominador do percentual é o das lojas do JOB (sem adormecidas nem
 *    recusadas), e a conta fica em `totalDeLojasDoJob`;
 *  - `quarentena.ativa:false` (ou torta, ou ausente) = SEMPRE aberto, com o
 *    motivo "quarentena desligada" (= o comportamento de hoje);
 *  - entrada torta (paradas que não é lista, total <= 0/NaN, ref inválido,
 *    ref repetido, mais paradas que lojas…) = aberto: falha FECHADA;
 *  - função pura: entradas congeladas não quebram, e a mesma entrada dá a
 *    mesma saída;
 *  - os códigos das listas EXISTEM no código do orquestrador (erro de digitação
 *    ou código renomeado reprova aqui).
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { lerPolitica } from "../scripts/frota/conferir-frota.mjs";
import {
  LOCAIS,
  SISTEMICOS,
  avaliarDisjuntorGeral,
  refsProtegidosDe,
  totalDeLojasDoJob,
} from "../scripts/frota/orquestrador/disjuntor-geral.mjs";

const POLITICA = lerPolitica();
const PROTEGIDOS = refsProtegidosDe(POLITICA);
const CANARIO = "canarioaaaaaaaaaaaaa"; // 20 letras, de loja que não é protegida
const LIGADA = { ativa: true, tetoDeLojas: 3, tetoPercentual: 5 };

/** Ref sintético de 20 letras minúsculas, único por `i` (nunca um ref real). */
function refDe(i) {
  let n = i;
  let s = "";
  do {
    s = String.fromCharCode(97 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return `lojaficticia${s}`.padEnd(20, "x").slice(0, 20);
}

/** `n` paradas LOCAIS, cada uma com um par (código, etapa) DIFERENTE. */
function locaisDistintas(n, deslocamento = 0) {
  const pares = [];
  for (const etapa of ["conferir", "aplicar", "functions", "prova-de-boot"])
    for (const motivo of LOCAIS) pares.push({ motivo, etapa });
  assert(n <= pares.length, "o teste pede mais pares distintos que existem");
  return pares.slice(0, n).map((p, i) => ({
    ref: refDe(deslocamento + i),
    estado: "PARADA",
    motivo: p.motivo,
    etapa: p.etapa,
  }));
}

function avaliar(sobre = {}) {
  return avaliarDisjuntorGeral({
    paradas: [],
    totalDeLojas: 20,
    quarentena: LIGADA,
    refsProtegidos: PROTEGIDOS,
    refDoCanario: CANARIO,
    ...sobre,
  });
}

// ------------------------------------------------------------------ de onde vêm os refs

Deno.test("os refs protegidos vêm do politica.json (lojasQueNuncaDormem), nunca digitados", () => {
  assertEquals(
    PROTEGIDOS,
    POLITICA.lojasQueNuncaDormem.map((l) => l.ref),
  );
  assert(PROTEGIDOS.length >= 2);
  for (const r of PROTEGIDOS) assert(/^[a-z]{20}$/.test(r), r);
  assert(
    /^[a-z]{20}$/.test(CANARIO),
    "o canário sintético tem de ter 20 letras",
  );
  assert(!PROTEGIDOS.includes(CANARIO), "o canário do teste não pode ser real");
});

Deno.test("refsProtegidosDe: política sem a lista, vazia ou com ref torto devolve [] (o chamador cai em aberto)", () => {
  assertEquals(refsProtegidosDe({}), []);
  assertEquals(refsProtegidosDe(null), []);
  assertEquals(refsProtegidosDe({ lojasQueNuncaDormem: [] }), []);
  assertEquals(refsProtegidosDe({ lojasQueNuncaDormem: "x" }), []);
  assertEquals(
    refsProtegidosDe({
      lojasQueNuncaDormem: [{ ref: "cafkrminfnokvgjqtkle" }, { ref: "curto" }],
    }),
    [],
  );
});

// ------------------------------------------------------------------ o teto

Deno.test("3 falhas locais em 20 lojas: FECHADO (a frota segue); 4: ABERTO", () => {
  const tres = avaliar({ paradas: locaisDistintas(3) });
  assertEquals(tres.aberto, false);
  assertEquals(tres.locais, 3);
  assertEquals(tres.teto, 3);
  const quatro = avaliar({ paradas: locaisDistintas(4) });
  assertEquals(quatro.aberto, true);
  assertStringIncludes(quatro.motivo, "4");
  assertStringIncludes(quatro.motivo, "3");
});

Deno.test("sem nenhuma falha e entrada certa: fechado", () => {
  const r = avaliar({ paradas: [] });
  assertEquals(r.aberto, false);
  assertEquals(r.locais, 0);
});

Deno.test("o limite do percentual: 100 lojas = teto 5 (6 abre), 101 lojas = teto 6 (7 abre)", () => {
  for (const [total, teto] of [
    [100, 5],
    [101, 6],
  ]) {
    const no = avaliar({ totalDeLojas: total, paradas: locaisDistintas(teto) });
    assertEquals(no.aberto, false, `${total} lojas, ${teto} falhas`);
    assertEquals(no.teto, teto);
    const acima = avaliar({
      totalDeLojas: total,
      paradas: locaisDistintas(teto + 1),
    });
    assertEquals(acima.aberto, true, `${total} lojas, ${teto + 1} falhas`);
  }
});

Deno.test("o teto é o MAIOR entre tetoDeLojas e o percentual", () => {
  // 20 lojas: 5 % = 1; tetoDeLojas 10 vence
  const a = avaliar({
    quarentena: { ativa: true, tetoDeLojas: 10, tetoPercentual: 5 },
    paradas: locaisDistintas(10),
  });
  assertEquals(a.aberto, false);
  assertEquals(a.teto, 10);
  assertEquals(
    avaliar({
      quarentena: { ativa: true, tetoDeLojas: 10, tetoPercentual: 5 },
      paradas: locaisDistintas(11),
    }).aberto,
    true,
  );
  // 200 lojas: 5 % = 10, vence o tetoDeLojas 3
  const b = avaliar({ totalDeLojas: 200, paradas: locaisDistintas(10) });
  assertEquals(b.aberto, false);
  assertEquals(b.teto, 10);
  assertEquals(
    avaliar({ totalDeLojas: 200, paradas: locaisDistintas(11) }).aberto,
    true,
  );
});

Deno.test("o percentual arredonda PARA CIMA e a conta de ponto flutuante não escapa (8,8 % de 375 = 33, e não 34)", () => {
  // 8,8 * 375 / 100 dá 33.00000000000001 em ponto flutuante: sem o arredondamento
  // em 9 casas o teto sairia 34 e uma loja a mais seria tolerada
  const q = { ativa: true, tetoDeLojas: 1, tetoPercentual: 8.8 };
  const trinta3 = avaliar({
    quarentena: q,
    totalDeLojas: 375,
    paradas: locaisDistintas(33),
  });
  assertEquals(
    trinta3.teto,
    33,
    "8,8 % de 375 deu mais que 33 (ruído de float)",
  );
  assertEquals(trinta3.aberto, false);
  assertEquals(
    avaliar({
      quarentena: q,
      totalDeLojas: 375,
      paradas: locaisDistintas(34),
    }).aberto,
    true,
  );
  // 5 % de 21 lojas = 1,05 -> teto 2 pelo percentual (o 3 do tetoDeLojas vence)
  const q2 = { ativa: true, tetoDeLojas: 1, tetoPercentual: 5 };
  assertEquals(
    avaliar({ quarentena: q2, totalDeLojas: 21, paradas: [] }).teto,
    2,
  );
  assertEquals(
    avaliar({ quarentena: q2, totalDeLojas: 20, paradas: [] }).teto,
    1,
  );
});

// ------------------------------------------------------------------ o mesmo erro em 2+ lojas

Deno.test("o MESMO par (código, etapa) em 2 lojas abre, mesmo abaixo do teto", () => {
  const r = avaliar({
    paradas: [
      { ref: refDe(1), motivo: "RUN_FALHOU", etapa: "aplicar" },
      { ref: refDe(2), motivo: "RUN_FALHOU", etapa: "aplicar" },
    ],
  });
  assertEquals(r.aberto, true);
  assertStringIncludes(r.motivo, "RUN_FALHOU");
  assertStringIncludes(r.motivo, "aplicar");
});

Deno.test("controles do mesmo-erro: código igual com etapa DIFERENTE, ou etapa igual com código DIFERENTE, fecha", () => {
  assertEquals(
    avaliar({
      paradas: [
        { ref: refDe(1), motivo: "RUN_FALHOU", etapa: "aplicar" },
        { ref: refDe(2), motivo: "RUN_FALHOU", etapa: "conferir" },
      ],
    }).aberto,
    false,
  );
  assertEquals(
    avaliar({
      paradas: [
        { ref: refDe(1), motivo: "RUN_FALHOU", etapa: "aplicar" },
        { ref: refDe(2), motivo: "PRAZO", etapa: "aplicar" },
      ],
    }).aberto,
    false,
  );
});

Deno.test("a etapa pode vir em `passo.etapa` (a forma do loja.mjs) ou em `workflow`", () => {
  const dupla = (a, b) =>
    avaliar({
      paradas: [
        { ref: refDe(1), motivo: "BANCO_NAO_PRONTO", ...a },
        { ref: refDe(2), motivo: "BANCO_NAO_PRONTO", ...b },
      ],
    }).aberto;
  assertEquals(
    dupla({ passo: { etapa: "conferir" } }, { etapa: "conferir" }),
    true,
  );
  assertEquals(
    dupla(
      { workflow: "aplicar-migrations.yml" },
      { workflow: "aplicar-migrations.yml" },
    ),
    true,
  );
  assertEquals(
    dupla({ passo: { etapa: "conferir" } }, { passo: { etapa: "aplicar" } }),
    false,
  );
  // sem etapa nenhuma nas duas: o par é (código, sem etapa) e IGUAL: abre (falha fechada)
  assertEquals(dupla({}, {}), true);
  assertEquals(dupla({ passo: null }, { passo: null }), true);
  // uma com etapa e outra sem: pares diferentes
  assertEquals(dupla({ etapa: "conferir" }, {}), false);
});

Deno.test("etapa que não é texto (objeto, número, lista, passo torto) ABRE mesmo com 1 loja de 100", () => {
  for (const [nome, extra] of [
    ["etapa objeto", { etapa: { nome: "aplicar" } }],
    ["etapa número", { etapa: 7 }],
    ["etapa lista", { etapa: ["aplicar"] }],
    ["etapa booleana", { etapa: false }],
    ["passo.etapa objeto", { passo: { etapa: { nome: "aplicar" } } }],
    ["passo.etapa número", { passo: { etapa: 3 } }],
    ["passo que é texto", { passo: "aplicar" }],
    ["workflow objeto", { workflow: { x: 1 } }],
    ["evidencia.workflow número", { evidencia: { workflow: 9 } }],
  ]) {
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref: refDe(1), motivo: "RUN_FALHOU", ...extra }],
    });
    assertEquals(r.aberto, true, `${nome} seguiu`);
    assertStringIncludes(r.motivo, "etapa", nome);
  }
});

Deno.test("tetoDeLojas sem limite (1e300, 1001) NÃO desliga o teto: a quarentena vale desligada e a janela fecha", () => {
  for (const teto of [1e300, 1001, Number.MAX_SAFE_INTEGER]) {
    const r = avaliar({
      quarentena: { ativa: true, tetoDeLojas: teto, tetoPercentual: 5 },
      paradas: locaisDistintas(10),
    });
    assertEquals(r.aberto, true, `teto ${teto} deixou 10 lojas seguirem`);
    assertStringIncludes(r.motivo, "quarentena desligada");
  }
});

Deno.test("controle da etapa: ausente, null ou texto (também vazio) NÃO abrem sozinhos", () => {
  for (const extra of [
    {},
    { etapa: null },
    { etapa: undefined },
    { etapa: "" },
    { etapa: "aplicar" },
    { passo: null },
    { passo: { etapa: "aplicar" } },
    { passo: { etapa: null } },
    { workflow: "aplicar-migrations.yml" },
    { evidencia: null },
  ]) {
    assertEquals(
      avaliar({
        totalDeLojas: 100,
        paradas: [{ ref: refDe(1), motivo: "RUN_FALHOU", ...extra }],
      }).aberto,
      false,
      JSON.stringify(extra),
    );
  }
});

Deno.test("toda abertura traz a `causa` (código fixo, para o alerta ao dono): cada passo da conferência tem a sua", () => {
  const causa = (sobre) => avaliar(sobre).causa;
  // entrada torta
  assertEquals(causa({ paradas: "x" }), "ENTRADA_INVALIDA");
  assertEquals(causa({ totalDeLojas: 0 }), "ENTRADA_INVALIDA");
  assertEquals(causa({ refsProtegidos: [] }), "ENTRADA_INVALIDA");
  assertEquals(causa({ refDoCanario: "x" }), "ENTRADA_INVALIDA");
  assertEquals(
    causa({ paradas: [{ ref: refDe(1), motivo: "RUN_FALHOU", etapa: {} }] }),
    "ENTRADA_INVALIDA",
  );
  // sistêmico e desconhecido
  assertEquals(
    causa({ paradas: [{ ref: refDe(1), motivo: "LIMITE", etapa: "a" }] }),
    "SISTEMICO",
  );
  assertEquals(
    causa({ paradas: [{ ref: refDe(1), motivo: "NOVO_CODIGO", etapa: "a" }] }),
    "DESCONHECIDO",
  );
  // protegida
  assertEquals(
    causa({
      paradas: [{ ref: PROTEGIDOS[0], motivo: "RUN_FALHOU", etapa: "a" }],
    }),
    "PROTEGIDA",
  );
  assertEquals(
    causa({ paradas: [{ ref: CANARIO, motivo: "RUN_FALHOU", etapa: "a" }] }),
    "PROTEGIDA",
  );
  // mesmo erro em 2 lojas
  assertEquals(
    causa({
      paradas: [
        { ref: refDe(1), motivo: "RUN_FALHOU", etapa: "aplicar" },
        { ref: refDe(2), motivo: "RUN_FALHOU", etapa: "aplicar" },
      ],
    }),
    "MESMO_ERRO",
  );
  // teto
  const teto = avaliar({ paradas: locaisDistintas(4) });
  assertEquals(teto.causa, "TETO");
  assertEquals([teto.locais, teto.teto], [4, 3]);
  // a quarentena desligada e a que segue não ganham causa
  assertEquals(avaliar({ quarentena: { ativa: false } }).causa, undefined);
  assertEquals(avaliar({ paradas: locaisDistintas(2) }).causa, undefined);
});

// ------------------------------------------------------------------ sistêmico e desconhecido

Deno.test("cada motivo SISTÊMICO abre com UMA loja só em 100", () => {
  assert(SISTEMICOS.length >= 8);
  for (const motivo of SISTEMICOS) {
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref: refDe(1), motivo, etapa: "aplicar" }],
    });
    assertEquals(r.aberto, true, motivo);
    assertStringIncludes(r.motivo, motivo);
    // a razão é a certa: sistêmico declarado, não "desconhecido" por tabela
    assertStringIncludes(r.motivo, "sistêmico");
    assert(!r.motivo.includes("desconhecido"), r.motivo);
  }
});

Deno.test("controle: cada motivo LOCAL, sozinho, deixa a frota seguir", () => {
  assert(LOCAIS.length >= 8);
  for (const motivo of LOCAIS) {
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref: refDe(1), motivo, etapa: "aplicar" }],
    });
    assertEquals(r.aberto, false, motivo);
  }
});

Deno.test("código DESCONHECIDO vale sistêmico (inclusive de outra caixa ou com espaço)", () => {
  for (const motivo of [
    "CODIGO_QUE_NINGUEM_CONHECE",
    "run_falhou",
    "RUN_FALHOU ",
    "Prazo",
    "NOVO_APOS_ESTA_TAREFA",
  ]) {
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref: refDe(1), motivo, etapa: "aplicar" }],
    });
    assertEquals(r.aberto, true, JSON.stringify(motivo));
    assertStringIncludes(r.motivo, "desconhecido");
  }
});

Deno.test("as duas listas não se cruzam, e cada código existe de fato no código do orquestrador", () => {
  for (const c of SISTEMICOS) assert(!LOCAIS.includes(c), `${c} nas duas`);
  assertEquals(new Set(SISTEMICOS).size, SISTEMICOS.length);
  assertEquals(new Set(LOCAIS).size, LOCAIS.length);
  let codigo = "";
  for (const arq of [
    "loja",
    "frota",
    "functions",
    "disparar",
    "esperar",
    "job/janela",
  ])
    codigo += Deno.readTextFileSync(`scripts/frota/orquestrador/${arq}.mjs`);
  for (const c of [...SISTEMICOS, ...LOCAIS])
    assert(
      codigo.includes(`"${c}"`),
      `${c} não aparece como código no orquestrador`,
    );
});

/**
 * Plano C7, A6: os motivos que FECHAM a janela do job (job/janela.mjs) valem
 * para a frota inteira, e cada um precisa estar em SISTEMICOS POR NOME. O
 * teste lê o TEXTO da janela, tira todo literal passado a `fechar(...)` ou
 * `fecharPelaFalha(...)` e o valor de MOTIVO_DO_ORCAMENTO, e exige cada um na
 * lista. Motivo novo (o da "versão carimbada", por exemplo) deixa este teste
 * vermelho até alguém o classificar: sem ele, cairia em "desconhecido", que
 * também abre, mas com a causa errada no alerta ao dono.
 */
Deno.test("A6: todo motivo com que a janela do job fecha está em SISTEMICOS, e cada um abre com UMA loja só", () => {
  const texto = Deno.readTextFileSync(
    "scripts/frota/orquestrador/job/janela.mjs",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  const motivos = new Set();
  for (const m of texto.matchAll(/\bfechar(?:PelaFalha)?\(\s*"([A-Z_]+)"/g))
    motivos.add(m[1]);
  const orcamento = texto.match(/const MOTIVO_DO_ORCAMENTO = "([A-Z_]+)"/);
  assert(orcamento, "MOTIVO_DO_ORCAMENTO não foi achado: o teste ficou cego");
  motivos.add(orcamento[1]);
  // a leitura não pode ficar cega: estes seis existem hoje na janela
  for (const esperado of [
    "JANELA_DO_JOB",
    "SINAL_DE_PARAR",
    "ORCAMENTO_DA_API",
    "LEITURA_DO_TOPO_FALHOU",
    "LEITURA_DA_TAG_FALHOU",
    "RAMO_ANDOU",
  ])
    assert(motivos.has(esperado), `a leitura da janela não achou ${esperado}`);
  for (const motivo of motivos) {
    assert(
      SISTEMICOS.includes(motivo),
      `${motivo} fecha a janela mas não está em SISTEMICOS`,
    );
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref: refDe(7), motivo, etapa: "aplicar" }],
    });
    assertEquals(r.aberto, true, motivo);
    assertEquals(r.causa, "SISTEMICO", motivo);
  }
});

// ------------------------------------------------------------------ A8: as lojas que não responderam dividem o teto

Deno.test("A8: 20 lojas, 2 de fora do ensaio + 2 paradas locais DIFERENTES = abre TETO (4 > 3); com 1 parada segue (3)", () => {
  const abre = avaliar({ foraDoEnsaio: 2, paradas: locaisDistintas(2) });
  assertEquals(abre.aberto, true);
  assertEquals(abre.causa, "TETO");
  assertEquals(abre.teto, 3);
  assertEquals(
    abre.locais,
    4,
    "o número que passou do teto: paradas + de fora",
  );
  assertEquals(abre.foraDoEnsaio, 2);
  assertStringIncludes(abre.motivo, "não responderam");
  const segue = avaliar({ foraDoEnsaio: 2, paradas: locaisDistintas(1) });
  assertEquals(segue.aberto, false);
  assertEquals(segue.locais, 1);
  assertEquals(segue.teto, 3);
  assertEquals(segue.foraDoEnsaio, 2);
});

Deno.test("A8: as de fora SOMAM no teto e nunca no MESMO_ERRO: nenhuma parada, ou 1 parada, com 3 de fora segue; a 2ª parada diferente abre", () => {
  assertEquals(avaliar({ foraDoEnsaio: 3, paradas: [] }).aberto, false);
  assertEquals(
    avaliar({ foraDoEnsaio: 2, paradas: locaisDistintas(1) }).aberto,
    false,
  );
  const r = avaliar({ foraDoEnsaio: 3, paradas: locaisDistintas(1) });
  assertEquals(r.aberto, true);
  assertEquals(r.causa, "TETO", "4 > 3, e não MESMO_ERRO");
});

Deno.test("A8 controle: sem `foraDoEnsaio` (ou 0) o resultado é BYTE a BYTE o de antes — sem a chave nova, texto igual", () => {
  const base = avaliar({ paradas: locaisDistintas(4) });
  for (const f of [{}, { foraDoEnsaio: 0 }]) {
    assertEquals(avaliar({ paradas: locaisDistintas(4), ...f }), base);
  }
  assertEquals("foraDoEnsaio" in base, false);
  assertStringIncludes(base.motivo, "4 lojas paradas passam do teto de 3");
  const segue = avaliar({ paradas: locaisDistintas(3), foraDoEnsaio: 0 });
  assertEquals(segue, { aberto: false, locais: 3, teto: 3 });
});

Deno.test("A8: `foraDoEnsaio` torto (-1, '2', 1.5, NaN, Infinity, null, true, objeto) = ENTRADA_INVALIDA; mais lojas que o total também", () => {
  for (const torto of [
    -1,
    "2",
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    null,
    true,
    {},
    [],
  ]) {
    const r = avaliar({ foraDoEnsaio: torto, paradas: locaisDistintas(1) });
    assertEquals(r.aberto, true, String(torto));
    assertEquals(r.causa, "ENTRADA_INVALIDA", String(torto));
    assertStringIncludes(r.motivo, "foraDoEnsaio");
  }
  const demais = avaliar({
    totalDeLojas: 3,
    foraDoEnsaio: 2,
    paradas: locaisDistintas(2),
  });
  assertEquals(
    demais.causa,
    "ENTRADA_INVALIDA",
    "2 paradas + 2 de fora em 3 lojas",
  );
  // no limite exato do total: 1 parada + 2 de fora em 3 lojas é entrada certa
  const exato = avaliar({
    totalDeLojas: 3,
    foraDoEnsaio: 2,
    paradas: locaisDistintas(1),
  });
  assertEquals(exato.causa === "ENTRADA_INVALIDA", false);
});

Deno.test("A8: desligada continua SEMPRE aberta, com o motivo de hoje, mesmo com `foraDoEnsaio` torto", () => {
  for (const f of [0, 2, -1, "x"]) {
    const r = avaliar({
      quarentena: { ...LIGADA, ativa: false },
      foraDoEnsaio: f,
    });
    assertEquals(r, { aberto: true, motivo: "quarentena desligada" });
  }
});

Deno.test("A8: o denominador do percentual segue o `totalDeLojas`: 100 lojas = teto 5, 3 de fora + 2 paradas seguem, 3 de fora + 3 paradas abrem", () => {
  const segue = avaliar({
    totalDeLojas: 100,
    foraDoEnsaio: 3,
    paradas: locaisDistintas(2),
  });
  assertEquals(segue.aberto, false);
  assertEquals(segue.teto, 5);
  const abre = avaliar({
    totalDeLojas: 100,
    foraDoEnsaio: 3,
    paradas: locaisDistintas(3),
  });
  assertEquals(abre.aberto, true);
  assertEquals(abre.causa, "TETO");
  assertEquals(abre.locais, 6);
});

// ------------------------------------------------------------------ canário, IKCOUS e Savy

Deno.test("falha no CANÁRIO, na IKCOUS ou na Savy abre, mesmo com código local e só uma loja", () => {
  for (const ref of [CANARIO, ...PROTEGIDOS]) {
    const r = avaliar({
      totalDeLojas: 100,
      paradas: [{ ref, motivo: "RUN_FALHOU", etapa: "aplicar" }],
    });
    assertEquals(r.aberto, true, ref);
    assertStringIncludes(r.motivo, ref);
  }
});

Deno.test("controle: a mesma falha numa loja comum fecha; protegido entre várias comuns também abre", () => {
  assertEquals(
    avaliar({
      paradas: [{ ref: refDe(7), motivo: "RUN_FALHOU", etapa: "aplicar" }],
    }).aberto,
    false,
  );
  const misto = [
    ...locaisDistintas(2),
    {
      ref: PROTEGIDOS[1],
      motivo: "PRAZO",
      etapa: "aplicar",
    },
  ];
  assertEquals(avaliar({ paradas: misto }).aberto, true);
});

// ------------------------------------------------------------------ o denominador

Deno.test("totalDeLojasDoJob não conta adormecidas (FORA_DO_AR) nem recusadas (RECUSADA)", () => {
  assertEquals(
    totalDeLojasDoJob([
      "PRONTA",
      "PARADA",
      "ERRO",
      "NAO_ABERTA",
      "PAUSA_POS_CANARIO",
      "FORA_DO_AR",
      "FORA_DO_AR",
      "RECUSADA",
    ]),
    5,
  );
  assertEquals(totalDeLojasDoJob([]), 0);
  assertEquals(totalDeLojasDoJob(["FORA_DO_AR", "RECUSADA"]), 0);
  // estado que não conhecemos NÃO entra: denominador menor = teto menor = lado seguro
  assertEquals(totalDeLojasDoJob(["PRONTA", "ESTADO_NOVO"]), 1);
  assertEquals(totalDeLojasDoJob(null), 0);
});

Deno.test("o denominador errado (com as adormecidas) toleraria mais do que o teto: com o certo, abre", () => {
  // 140 no inventário, 40 adormecidas/recusadas: o job tem 100 lojas, teto 5
  const estados = [
    ...Array.from({ length: 100 }, () => "NAO_ABERTA"),
    ...Array.from({ length: 30 }, () => "FORA_DO_AR"),
    ...Array.from({ length: 10 }, () => "RECUSADA"),
  ];
  const certo = totalDeLojasDoJob(estados);
  assertEquals(certo, 100);
  const seis = locaisDistintas(6);
  assertEquals(avaliar({ totalDeLojas: certo, paradas: seis }).aberto, true);
  // o erro que o teste evita: com 140 o teto sairia 7 e a mesma falha seria tolerada
  assertEquals(avaliar({ totalDeLojas: 140, paradas: seis }).aberto, false);
});

// ------------------------------------------------------------------ quarentena desligada

Deno.test("quarentena.ativa:false: SEMPRE aberto (o comportamento de hoje), até sem falha nenhuma", () => {
  for (const paradas of [[], locaisDistintas(1)]) {
    assertEquals(
      avaliar({
        quarentena: { ativa: false, tetoDeLojas: 3, tetoPercentual: 5 },
        paradas,
      }),
      { aberto: true, motivo: "quarentena desligada" },
    );
  }
});

Deno.test("quarentena ausente ou torta vale desligada; ativa:true com número torto também", () => {
  for (const quarentena of [
    undefined,
    null,
    "ligada",
    [],
    {},
    { ativa: "true", tetoDeLojas: 3, tetoPercentual: 5 },
    { ativa: true, tetoDeLojas: 0, tetoPercentual: 5 },
    { ativa: true, tetoDeLojas: 3, tetoPercentual: 0 },
    { ativa: true, tetoDeLojas: 3, tetoPercentual: 101 },
    { ativa: true, tetoDeLojas: 1.5, tetoPercentual: 5 },
    { ativa: true, tetoDeLojas: 3, tetoPercentual: Number.NaN },
  ]) {
    const r = avaliar({ quarentena, paradas: locaisDistintas(1) });
    assertEquals(r.aberto, true, JSON.stringify(quarentena));
    assertEquals(r.motivo, "quarentena desligada");
  }
});

Deno.test("aceita a quarentena JÁ normalizada pelo lerPolitica (com o campo aviso)", () => {
  const real = POLITICA.quarentena; // ativa:false hoje
  assertEquals(avaliar({ quarentena: real }).aberto, true);
  assertEquals(
    avaliar({
      quarentena: { ...real, ativa: true },
      paradas: locaisDistintas(3),
    }).aberto,
    false,
  );
});

// ------------------------------------------------------------------ entrada torta = aberto (falha fechada)

Deno.test("entrada torta: aberto, nunca exceção e nunca 'fechado' por engano", () => {
  const OK = locaisDistintas(1);
  const casos = {
    "paradas null": { paradas: null },
    "paradas undefined": { paradas: undefined },
    "paradas objeto": { paradas: { 0: OK[0], length: 1 } },
    "paradas texto": { paradas: "RUN_FALHOU" },
    "total 0": { totalDeLojas: 0 },
    "total negativo": { totalDeLojas: -3 },
    "total NaN": { totalDeLojas: Number.NaN },
    "total Infinity": { totalDeLojas: Number.POSITIVE_INFINITY },
    "total fracionado": { totalDeLojas: 20.5 },
    "total texto": { totalDeLojas: "20" },
    "total null": { totalDeLojas: null },
    "total ausente": { totalDeLojas: undefined },
    "refsProtegidos vazio": { refsProtegidos: [] },
    "refsProtegidos null": { refsProtegidos: null },
    "refsProtegidos texto": { refsProtegidos: PROTEGIDOS[0] },
    "refsProtegidos com ref torto": {
      refsProtegidos: [...PROTEGIDOS, "curto"],
    },
    "canário ausente": { refDoCanario: undefined },
    "canário torto": { refDoCanario: "Canario" },
    "parada sem ref": { paradas: [{ motivo: "RUN_FALHOU", etapa: "aplicar" }] },
    "parada com ref torto": {
      paradas: [{ ref: "curto", motivo: "RUN_FALHOU", etapa: "aplicar" }],
    },
    "parada sem motivo": { paradas: [{ ref: refDe(1), etapa: "aplicar" }] },
    "parada com motivo vazio": {
      paradas: [{ ref: refDe(1), motivo: "", etapa: "aplicar" }],
    },
    "parada null": { paradas: [null] },
    "parada texto": { paradas: ["RUN_FALHOU"] },
    "a mesma loja duas vezes": {
      paradas: [
        { ref: refDe(1), motivo: "RUN_FALHOU", etapa: "aplicar" },
        { ref: refDe(1), motivo: "PRAZO", etapa: "conferir" },
      ],
    },
    "mais paradas que lojas": {
      totalDeLojas: 1,
      paradas: locaisDistintas(2),
    },
  };
  for (const [nome, sobre] of Object.entries(casos)) {
    const r = avaliar(sobre);
    assertEquals(r.aberto, true, nome);
    assert(typeof r.motivo === "string" && r.motivo.length > 0, nome);
  }
  // sem argumento nenhum e com argumento torto
  assertEquals(avaliarDisjuntorGeral().aberto, true);
  assertEquals(avaliarDisjuntorGeral(null).aberto, true);
  assertEquals(avaliarDisjuntorGeral("x").aberto, true);
  assertEquals(avaliarDisjuntorGeral({}).aberto, true);
});

// ------------------------------------------------------------------ pureza

Deno.test("pura: entradas congeladas não quebram, nada é alterado, e a mesma entrada dá a mesma saída", () => {
  const paradas = locaisDistintas(3).map((p) => Object.freeze(p));
  const entrada = Object.freeze({
    paradas: Object.freeze(paradas),
    totalDeLojas: 20,
    quarentena: Object.freeze({ ...LIGADA }),
    refsProtegidos: Object.freeze([...PROTEGIDOS]),
    refDoCanario: CANARIO,
  });
  const antes = JSON.stringify(entrada);
  const a = avaliarDisjuntorGeral(entrada);
  const b = avaliarDisjuntorGeral(entrada);
  assertEquals(a, b);
  assertEquals(JSON.stringify(entrada), antes);
  assertEquals(a.aberto, false);
});

Deno.test("a ordem das paradas não muda a decisão", () => {
  const paradas = [
    ...locaisDistintas(3),
    { ref: refDe(40), motivo: "RUN_FALHOU", etapa: "functions" },
  ];
  const direta = avaliar({ paradas }).aberto;
  const invertida = avaliar({ paradas: [...paradas].reverse() }).aberto;
  assertEquals(direta, invertida);
  assertEquals(direta, true);
});

Deno.test("o módulo não reaproveita o nome nem o código do disjuntor da API do GitHub (esperar.mjs)", () => {
  // só o código: o cabeçalho cita o outro disjuntor justamente para separar os dois
  const texto = Deno.readTextFileSync(
    "scripts/frota/orquestrador/disjuntor-geral.mjs",
  )
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert(!texto.includes("criarDisjuntor"));
  assert(!/from\s+["']\.\/esperar\.mjs["']/.test(texto));
});
