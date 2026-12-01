// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves são refs e nomes constantes do próprio arquivo. */
/**
 * scripts/frota/orquestrador/job/ensaio-do-job.mjs — o ensaio que o job da
 * frota monta sozinho, sem a Vercel (01/12/2026, tarefa T6f da
 * SPEC-T6-FROTA-NO-JOB-01-12, D2 e D5).
 *
 * O QUE ESTES TESTES MEDEM, sobre uma sondagem de mentira (a forma do retorno
 * de `inventariar(politica, { pedirVercel: false })`) e o `avaliarEnsaio` de
 * verdade, o mesmo que a `atualizarFrota` chama:
 *  - o caminho feliz passa em `avaliarEnsaio`: verde, 0 bloqueios;
 *  - a Savy (e qualquer loja fora do inventário do job), mesmo no pior estado,
 *    não deixa o ensaio vermelho;
 *  - viram bloqueio SEM `origem` (portanto VERMELHO no `avaliarEnsaio`): o
 *    canário com 2 SHAs, o `sha_anterior` diferente do servido, o canário já
 *    na versão, a loja do job sem chave, a loja do job não sondada (também a
 *    sem endereço e a de banco fora do ar), o canário fora do ar ou sem
 *    sondagem, o problema do contexto da release;
 *  - o texto "PARCIAL / sem Vercel" nunca aparece (D2);
 *  - D5: toda loja da org tem endereço de sondagem no politica.json — contra
 *    os arquivos de verdade (hoje a org tem 0 lojas: passa vazio) e contra
 *    fixtures que PROVAM que o teste falha.
 *
 * Nenhuma rede, nenhum gh, nenhum supabase.
 */
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { avaliarEnsaio } from "../scripts/frota/orquestrador/frota.mjs";
import {
  enderecoDeSondagem,
  lojasDaOrgSemEndereco,
  montarEnsaioDoJob,
} from "../scripts/frota/orquestrador/job/ensaio-do-job.mjs";

const SHA = "1".repeat(40);
const ANT = "2".repeat(40);
const OUTRO = "3".repeat(40);
const CAN = "c".repeat(20);
const A = "a".repeat(20);
const B = "b".repeat(20);
const SAVY = "s".repeat(20);
const CHAVE = "sb_publishable_chaveDeTeste1234";
const SEGREDO_DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";

const canal = (nome, extra = {}) => ({
  nome,
  migrations: nome.toLowerCase(),
  functions: nome.toLowerCase(),
  enderecoDeReserva: `${nome.toLowerCase()}.vercel.app`,
  ...extra,
});
const CANAIS = {
  canais: {
    [CAN]: canal("Canario", { canario: true }),
    [A]: canal("Alfa"),
    [B]: canal("Beta"),
    [SAVY]: canal("Savy"),
  },
};
const POLITICA = {
  enderecosEsperados: [
    {
      dominio: "velho.vercel.app",
      estado: "redirecionamento",
      para: "canario.vercel.app",
    },
  ],
  enderecosDeReserva: [
    "canario.vercel.app",
    "alfa.vercel.app",
    "beta.vercel.app",
    "savy.vercel.app",
  ],
  lojasQueNuncaDormem: [
    { ref: CAN, nome: "Canario" },
    { ref: SAVY, nome: "Savy" },
  ],
};

/** A loja como o montarInventario a entrega (e o inventário do job repassa). */
const lojaDoJob = (ref) => ({
  ref,
  projeto: CANAIS.canais[ref].nome.toLowerCase(),
  apelido: CANAIS.canais[ref].nome,
  titulo: CANAIS.canais[ref].nome,
  canario: false,
  canal: CANAIS.canais[ref],
});
const INVENTARIO = {
  lojas: [lojaDoJob(A), lojaDoJob(B)],
  canario: CAN,
  recusadas: [],
  problemas: [],
};

/** Uma sonda de loja no ar, como `sondarEndereco` a devolve. */
const sonda = (dominio, ref, opcoes = {}) => {
  const sha = "sha" in opcoes ? opcoes.sha : ANT;
  // `chave: undefined` é "a vitrine não serviu chave": vale como foi passado
  const chave = "chave" in opcoes ? opcoes.chave : CHAVE;
  return {
    dominio,
    ficha: {
      status: 200,
      caderneta: "hit",
      refs: [ref],
      estavel: true,
      titulo: dominio,
    },
    versao: sha === null ? null : { codeSha: sha },
    chavePublica: chave,
  };
};
/** Loja fora do ar por decisão (503 adormecida), provada pelo contrato do porteiro. */
const sondaAdormecida = (dominio, ref) => {
  const amostra = {
    status: 503,
    porteiro: "adormecida",
    estado: "adormecida",
    refPorteiro: ref,
    caderneta: "hit",
    refs: [],
  };
  return {
    dominio,
    ficha: { ...amostra, estavel: true },
    amostras: [amostra],
    versao: null,
    chavePublica: null,
  };
};
const sondaBancoFora = (dominio) => {
  const amostra = {
    status: 503,
    porteiro: "banco-indisponivel",
    caderneta: "hit",
    estado: null,
    refPorteiro: null,
    refs: [],
  };
  return {
    dominio,
    ficha: { ...amostra, estavel: true },
    amostras: [amostra],
    versao: null,
    chavePublica: null,
  };
};
const sondaIlegivel = (dominio) => ({
  dominio,
  ficha: { status: 500, caderneta: "erro", refs: [], estavel: true },
  versao: null,
  chavePublica: null,
});

/** A sondagem sem Vercel: a lista de reserva, e o inventário diz PARCIAL. */
const sondagemDe = (sondas) => ({
  origem: "reserva",
  completo: false,
  motivoParcial: "sem --vercel",
  dominios: sondas.map((s) => s.dominio),
  vercel: null,
  sondas,
});
const SONDAS_BOAS = () => [
  sonda("canario.vercel.app", CAN),
  sonda("alfa.vercel.app", A),
  sonda("beta.vercel.app", B),
  sonda("savy.vercel.app", SAVY, { sha: ANT }),
];

function montar(sobrescritas = {}) {
  return montarEnsaioDoJob({
    sondagem: sondagemDe(SONDAS_BOAS()),
    politica: POLITICA,
    canais: CANAIS,
    inventario: INVENTARIO,
    sha: SHA,
    shaAnterior: ANT,
    problemasDoContexto: [],
    ...sobrescritas,
  });
}

/** Vermelho de verdade: código 1, nenhum bloqueio com `origem`, e o avaliarEnsaio recusa. */
function exigirVermelho(r, inventario = INVENTARIO) {
  assertEquals(r.ensaio.codigo, 1, JSON.stringify(r.ensaio.bloqueios));
  assert(r.ensaio.bloqueios.length > 0);
  for (const b of r.ensaio.bloqueios) {
    assert(!("origem" in b), `bloqueio com origem: ${JSON.stringify(b)}`);
    assertEquals(typeof b.alvo, "string");
    assertEquals(typeof b.motivo, "string");
  }
  const av = avaliarEnsaio(r.ensaio, inventario);
  assertEquals(av.verde, false, JSON.stringify(av));
  assert(av.problemas.length > 0);
  return av;
}
const textoDosBloqueios = (r) =>
  r.ensaio.bloqueios.map((b) => `${b.alvo}: ${b.motivo}`).join("\n");

// ------------------------------------------------------------ o caminho feliz

Deno.test("ensaio do job: tudo sondado, canário serve o sha_anterior, chaves válidas = verde e 0 bloqueios no avaliarEnsaio", () => {
  const r = montar();
  assertEquals(r.ensaio.codigo, 0);
  assertEquals(r.ensaio.bloqueios, []);
  const av = avaliarEnsaio(r.ensaio, INVENTARIO);
  assertEquals(av.verde, true, JSON.stringify(av));
  assertEquals(av.problemas, []);
  // as lojas do job trazem os SHAs que servem (a prontidão da loja.mjs parte daí)
  assertEquals(av.lojas.get(A).shasServidos, [ANT]);
  assertEquals(av.lojas.get(B).shasServidos, [ANT]);
  assertEquals(av.foraDoAr.size, 0);
});

Deno.test("ensaio do job: as chaves públicas saem à parte e nunca dentro do ensaio", () => {
  const r = montar();
  assertEquals(r.chavesPublicas.get(A), CHAVE);
  assertEquals(r.chavesPublicas.get(B), CHAVE);
  assert(!JSON.stringify(r.ensaio).includes(CHAVE));
});

Deno.test("ensaio do job: o retorno tem a forma do publicarRelease (codigo, bloqueios, lojas, lojasForaDoAr)", () => {
  const { ensaio } = montar();
  assertEquals(Object.keys(ensaio).sort(), [
    "bloqueios",
    "codigo",
    "lojas",
    "lojasForaDoAr",
  ]);
  assert(Array.isArray(ensaio.lojas) && Array.isArray(ensaio.lojasForaDoAr));
});

Deno.test("ensaio do job: 0 lojas no job continua exigindo o canário (verde com canário certo; vermelho sem)", () => {
  const vazio = { ...INVENTARIO, lojas: [] };
  const verde = montar({ inventario: vazio });
  assertEquals(verde.ensaio.codigo, 0);
  assertEquals(avaliarEnsaio(verde.ensaio, vazio).verde, true);
  const sem = montar({
    inventario: vazio,
    sondagem: sondagemDe([sonda("savy.vercel.app", SAVY)]),
  });
  exigirVermelho(sem, vazio);
});

// ------------------------------------------------------------ a Savy fora do inventário

Deno.test("ensaio do job: a Savy fora do inventário nunca deixa o ensaio vermelho, em nenhum estado", () => {
  const estados = {
    "ausente da sondagem": SONDAS_BOAS().filter(
      (s) => s.dominio !== "savy.vercel.app",
    ),
    "adormecida (nunca dorme)": [
      ...SONDAS_BOAS().filter((s) => s.dominio !== "savy.vercel.app"),
      sondaAdormecida("savy.vercel.app", SAVY),
    ],
    "banco fora do ar": [
      ...SONDAS_BOAS().filter((s) => s.dominio !== "savy.vercel.app"),
      sondaBancoFora("savy.vercel.app"),
    ],
    "não é loja legível": [
      ...SONDAS_BOAS().filter((s) => s.dominio !== "savy.vercel.app"),
      sondaIlegivel("savy.vercel.app"),
    ],
    "serve outra versão": [
      ...SONDAS_BOAS().filter((s) => s.dominio !== "savy.vercel.app"),
      sonda("savy.vercel.app", SAVY, { sha: OUTRO }),
    ],
    "sem chave": [
      ...SONDAS_BOAS().filter((s) => s.dominio !== "savy.vercel.app"),
      sonda("savy.vercel.app", SAVY, { chave: null }),
    ],
  };
  for (const [porque, sondas] of Object.entries(estados)) {
    const r = montar({ sondagem: sondagemDe(sondas) });
    assertEquals(r.ensaio.bloqueios, [], porque);
    assertEquals(r.ensaio.codigo, 0, porque);
    assertEquals(avaliarEnsaio(r.ensaio, INVENTARIO).verde, true, porque);
  }
});

// ------------------------------------------------------------ o canário

Deno.test("ensaio do job: canário que serve 2 SHAs (um é o sha_anterior) = bloqueio sem origem", () => {
  const sondas = [
    ...SONDAS_BOAS(),
    sonda("canario-2.vercel.app", CAN, { sha: OUTRO }),
  ];
  const politica = {
    ...POLITICA,
    enderecosDeReserva: [
      ...POLITICA.enderecosDeReserva,
      "canario-2.vercel.app",
    ],
  };
  const r = montar({ sondagem: sondagemDe(sondas), politica });
  exigirVermelho(r);
  assertStringIncludes(textoDosBloqueios(r), "2 SHAs");
});

Deno.test("ensaio do job: sha_anterior diferente do que o canário serve = bloqueio sem origem", () => {
  const r = montar({ shaAnterior: OUTRO });
  exigirVermelho(r);
  const texto = textoDosBloqueios(r);
  assertStringIncludes(texto, "SHA anterior da frota");
  assertStringIncludes(texto, ANT.slice(0, 12));
  assertStringIncludes(texto, OUTRO.slice(0, 12));
});

Deno.test("ensaio do job: canário que já serve a versão nova = bloqueio sem origem", () => {
  const sondas = SONDAS_BOAS().map((s) =>
    s.dominio === "canario.vercel.app"
      ? sonda("canario.vercel.app", CAN, { sha: SHA })
      : s,
  );
  const r = montar({ sondagem: sondagemDe(sondas) });
  exigirVermelho(r);
  assertStringIncludes(textoDosBloqueios(r), "já serve a release");
});

Deno.test("ensaio do job: canário fora do ar, banco fora, sem sondagem ou sem o ref no inventário = bloqueio sem origem", () => {
  const semCanario = SONDAS_BOAS().filter(
    (s) => s.dominio !== "canario.vercel.app",
  );
  for (const [porque, [sondas, frase]] of Object.entries({
    "fora do ar": [
      [...semCanario, sondaAdormecida("canario.vercel.app", CAN)],
      "está adormecida: a release não tem por onde começar",
    ],
    "banco fora": [
      [...semCanario, sondaBancoFora("canario.vercel.app")],
      "o banco dele está fora do ar",
    ],
    "não sondado": [semCanario, "não está entre as lojas do ensaio"],
  })) {
    const r = montar({ sondagem: sondagemDe(sondas) });
    exigirVermelho(r);
    assertStringIncludes(textoDosBloqueios(r), "Canario", porque);
    assertStringIncludes(textoDosBloqueios(r), frase, porque);
  }
  const semRef = montar({ inventario: { ...INVENTARIO, canario: null } });
  exigirVermelho(semRef);
});

// ------------------------------------------------------------ as lojas do job

Deno.test("ensaio do job: loja do job sem chave pública válida = bloqueio sem origem", () => {
  for (const chave of [
    null,
    undefined,
    "",
    "nao-e-chave",
    "chave-de-servico-nao-publica",
  ]) {
    const sondas = SONDAS_BOAS().map((s) =>
      s.dominio === "alfa.vercel.app"
        ? sonda("alfa.vercel.app", A, { chave })
        : s,
    );
    const r = montar({ sondagem: sondagemDe(sondas) });
    exigirVermelho(r);
    const texto = textoDosBloqueios(r);
    assertStringIncludes(texto, "chave pública");
    assertStringIncludes(texto, "Alfa");
    assert(!texto.includes("Beta"), "só a Alfa está sem chave");
    assert(!r.chavesPublicas.has(A));
    assertEquals(r.chavesPublicas.get(B), CHAVE);
  }
});

Deno.test("ensaio do job: loja do job não sondada = bloqueio sem origem (ausente, sem endereço, banco fora, outro ref no endereço)", () => {
  const semAlfa = SONDAS_BOAS().filter((s) => s.dominio !== "alfa.vercel.app");
  const casos = {
    "ausente da sondagem": { sondas: semAlfa },
    "banco fora do ar": {
      sondas: [...semAlfa, sondaBancoFora("alfa.vercel.app")],
      texto: "banco",
    },
    ilegível: {
      sondas: [...semAlfa, sondaIlegivel("alfa.vercel.app")],
    },
    "o endereço serve outra loja": {
      sondas: [...semAlfa, sonda("alfa.vercel.app", SAVY)],
    },
  };
  for (const [porque, { sondas, texto }] of Object.entries(casos)) {
    const r = montar({ sondagem: sondagemDe(sondas) });
    exigirVermelho(r);
    const t = textoDosBloqueios(r);
    assertStringIncludes(t, "Alfa", porque);
    if (texto) assertStringIncludes(t, texto, porque);
    assert(!t.includes("Beta"), porque);
  }
});

Deno.test("ensaio do job: loja do job sem endereço no politica.json = não sondada, e o texto diz o porquê (D5)", () => {
  const canais = {
    canais: {
      ...CANAIS.canais,
      [A]: { ...CANAIS.canais[A], enderecoDeReserva: undefined },
    },
  };
  // sem a Vercel o `inventariar` só sonda o que a política lista; o canal sem
  // endereço é o cadastro que ficou para trás: a sondagem não traz a loja
  const semAlfa = SONDAS_BOAS().filter((s) => s.dominio !== "alfa.vercel.app");
  const r = montar({ canais, sondagem: sondagemDe(semAlfa) });
  exigirVermelho(r);
  assertStringIncludes(textoDosBloqueios(r), "enderecoDeReserva");
  // endereço do canal que a política não tem na reserva: idem
  const fora = montar({
    politica: {
      ...POLITICA,
      enderecosDeReserva: POLITICA.enderecosDeReserva.filter(
        (d) => d !== "alfa.vercel.app",
      ),
    },
    sondagem: sondagemDe(semAlfa),
  });
  exigirVermelho(fora);
  assertStringIncludes(textoDosBloqueios(fora), "enderecosDeReserva");
});

Deno.test("ensaio do job: loja do job adormecida por decisão não bloqueia e não pede chave (vai para lojasForaDoAr)", () => {
  const sondas = [
    ...SONDAS_BOAS().filter((s) => s.dominio !== "alfa.vercel.app"),
    sondaAdormecida("alfa.vercel.app", A),
  ];
  const r = montar({ sondagem: sondagemDe(sondas) });
  assertEquals(r.ensaio.bloqueios, []);
  assertEquals(
    r.ensaio.lojasForaDoAr.map((l) => l.ref),
    [A],
  );
  const av = avaliarEnsaio(r.ensaio, INVENTARIO);
  assertEquals(av.verde, true, JSON.stringify(av));
  assert(av.foraDoAr.has(A));
  assert(!r.chavesPublicas.has(A));
});

Deno.test("ensaio do job: um endereço da loja que diz uma coisa e outro que diz outra (ativa aqui, adormecida ali) = bloqueio", () => {
  const sondas = [...SONDAS_BOAS(), sondaAdormecida("alfa-2.vercel.app", A)];
  const politica = {
    ...POLITICA,
    enderecosDeReserva: [...POLITICA.enderecosDeReserva, "alfa-2.vercel.app"],
  };
  const r = montar({ sondagem: sondagemDe(sondas), politica });
  exigirVermelho(r);
});

// ------------------------------------------------------------ o contexto da release

Deno.test("ensaio do job: problema do contexto da release (topo do ramo não lido) = bloqueio sem origem", () => {
  const r = montar({
    problemasDoContexto: [
      { alvo: "ramo base", motivo: "topo de origin/base não lido (rede)" },
    ],
  });
  exigirVermelho(r);
  const texto = textoDosBloqueios(r);
  assertStringIncludes(texto, "ramo base");
  assertStringIncludes(texto, "topo de origin/base não lido");
});

// ------------------------------------------------------------ sem Vercel, sem PARCIAL (D2)

Deno.test("ensaio do job: 'PARCIAL' e 'sem Vercel' nunca aparecem, nem no verde nem no vermelho", () => {
  const verde = montar();
  const vermelho = montar({ shaAnterior: OUTRO });
  // (o domínio das lojas de teste termina em .vercel.app: o que não pode
  // aparecer são as frases do inventário sem Vercel, não a palavra solta)
  for (const r of [verde, vermelho]) {
    const tudo = JSON.stringify(r.ensaio.bloqueios);
    assert(!/parcial/i.test(tudo), tudo);
    assert(!/--vercel/.test(tudo), tudo);
    assert(!/lista oficial/i.test(tudo), tudo);
    assert(!/aliases/i.test(tudo), tudo);
  }
  // mesmo a sondagem dizendo, com todas as letras, que a lista da Vercel não veio
  const dizendo = montar({
    sondagem: {
      ...sondagemDe(SONDAS_BOAS()),
      completo: false,
      motivoParcial: "--vercel falhou: sem login",
      vercel: { ok: false, erro: "sem login" },
    },
  });
  assertEquals(dizendo.ensaio.codigo, 0);
  assertEquals(dizendo.ensaio.bloqueios, []);
});

// ------------------------------------------------------------ uso errado lança (e o ensaiar lança = vermelho)

Deno.test("ensaio do job: entrada torta lança, nunca vira verde", () => {
  for (const [porque, sobrescritas] of Object.entries({
    "sha curto": { sha: "abc" },
    "sha anterior curto": { shaAnterior: "abc" },
    "sha anterior igual ao sha": { shaAnterior: SHA },
    "sem sondagem": { sondagem: null },
    "sondas que não são lista": { sondagem: { sondas: "x" } },
    "sem política": { politica: null },
    "sem canais": { canais: null },
    "sem inventário": { inventario: null },
    "problemas do contexto que não são lista": { problemasDoContexto: "x" },
  })) {
    assertThrows(() => montar(sobrescritas), Error, "ensaio-do-job", porque);
  }
});

// ------------------------------------------------------------ D5: a consistência dos endereços

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const lerJson = (rel: string) =>
  JSON.parse(Deno.readTextFileSync(join(RAIZ, rel)));
const REAL = {
  cadastro: lerJson("scripts/frota/lojas.json"),
  canais: lerJson("scripts/frota/canais-de-backend.json"),
  politica: lerJson("scripts/frota/politica.json"),
  orgCentral: lerJson("scripts/frota/org-central.json"),
};
const LOJA_DA_ORG = (ref, extra = {}) => ({
  ref,
  classe: "assinante",
  projeto: `loja-${ref.slice(0, 3)}`,
  apelido: "Nova",
  segredoDoToken: SEGREDO_DA_ORG,
  ...extra,
});
const N1 = "n".repeat(20);

Deno.test("D5: toda loja da org do cadastro de verdade tem endereço de sondagem no politica.json (hoje a org tem 0 lojas e passa vazio)", () => {
  assertEquals(REAL.orgCentral.segredoDoGitHub, SEGREDO_DA_ORG);
  assertEquals(lojasDaOrgSemEndereco(REAL), []);
});

Deno.test("D5: o teste FALHA com uma loja da org sem endereço — injetada nos arquivos de verdade", () => {
  const comLojaNova = {
    ...REAL,
    cadastro: {
      ...REAL.cadastro,
      lojas: { ...REAL.cadastro.lojas, nova: LOJA_DA_ORG(N1) },
    },
  };
  const problemas = lojasDaOrgSemEndereco(comLojaNova);
  assertEquals(problemas.length, 1, JSON.stringify(problemas));
  assertStringIncludes(problemas[0], N1);
  assertStringIncludes(problemas[0], "enderecoDeReserva");
});

Deno.test("D5: cada jeito de a loja da org ficar sem endereço reprova; o certo e a loja de outro segredo passam", () => {
  const politica = {
    enderecosEsperados: [
      { dominio: "velho.vercel.app", estado: "redirecionamento" },
    ],
    enderecosDeReserva: ["nova.vercel.app"],
  };
  const orgCentral = { segredoDoGitHub: SEGREDO_DA_ORG };
  const rodar = (lojas, canais) =>
    lojasDaOrgSemEndereco({
      cadastro: { lojas },
      canais: { canais },
      politica,
      orgCentral,
    });
  const canalCom = (e) => ({ nome: "Nova", enderecoDeReserva: e });
  // certo
  assertEquals(
    rodar({ n: LOJA_DA_ORG(N1) }, { [N1]: canalCom("nova.vercel.app") }),
    [],
  );
  // sem canal, canal sem endereço, endereço que não é texto
  assertEquals(rodar({ n: LOJA_DA_ORG(N1) }, {}).length, 1);
  assertEquals(
    rodar({ n: LOJA_DA_ORG(N1) }, { [N1]: { nome: "Nova" } }).length,
    1,
  );
  assertEquals(rodar({ n: LOJA_DA_ORG(N1) }, { [N1]: canalCom(42) }).length, 1);
  // endereço fora da reserva
  const fora = rodar(
    { n: LOJA_DA_ORG(N1) },
    { [N1]: canalCom("outra.vercel.app") },
  );
  assertEquals(fora.length, 1);
  assertStringIncludes(fora[0], "enderecosDeReserva");
  // endereço que a política declara como "esperado" (não é loja: o inventário o ignora)
  const esperado = lojasDaOrgSemEndereco({
    cadastro: { lojas: { n: LOJA_DA_ORG(N1) } },
    canais: { canais: { [N1]: canalCom("velho.vercel.app") } },
    politica: { ...politica, enderecosDeReserva: ["velho.vercel.app"] },
    orgCentral,
  });
  assertEquals(esperado.length, 1);
  assertStringIncludes(esperado[0], "enderecosEsperados");
  // loja que não é da org (outro segredo, ou legado) não entra na conta
  assertEquals(
    rodar(
      { n: LOJA_DA_ORG(N1, { segredoDoToken: "SUPABASE_ACCESS_TOKEN_OUTRA" }) },
      {},
    ),
    [],
  );
  assertEquals(rodar({ n: LOJA_DA_ORG(N1, { classe: "legado" }) }, {}), []);
  // duas lojas da org sem endereço = duas linhas, uma por loja
  assertEquals(
    rodar({ n: LOJA_DA_ORG(N1), m: LOJA_DA_ORG("m".repeat(20)) }, {}).length,
    2,
  );
});

Deno.test("D5: org-central sem o nome do segredo lança (senão 'sem segredo' casaria com toda loja sem segredo)", () => {
  for (const orgCentral of [
    null,
    {},
    { segredoDoGitHub: "" },
    { segredoDoGitHub: 5 },
  ]) {
    assertThrows(
      () =>
        lojasDaOrgSemEndereco({
          cadastro: { lojas: { n: { classe: "assinante", ref: N1 } } },
          canais: { canais: {} },
          politica: POLITICA,
          orgCentral,
        }),
      Error,
      "ensaio-do-job",
    );
  }
});

Deno.test("D5: enderecoDeSondagem devolve o domínio só quando está na reserva e não é endereço esperado", () => {
  assertEquals(enderecoDeSondagem(CANAIS.canais[A], POLITICA), {
    dominio: "alfa.vercel.app",
    problema: null,
  });
  assertEquals(enderecoDeSondagem(null, POLITICA).dominio, null);
  assertEquals(enderecoDeSondagem({}, POLITICA).dominio, null);
  assertEquals(
    enderecoDeSondagem(
      { enderecoDeReserva: "velho.vercel.app" },
      {
        ...POLITICA,
        enderecosDeReserva: ["velho.vercel.app"],
      },
    ).dominio,
    null,
  );
});
