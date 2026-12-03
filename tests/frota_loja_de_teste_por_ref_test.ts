// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e fixtures do próprio arquivo, nunca de entrada externa. */
/**
 * "É loja de teste?" se decide por REF, nunca por NOME (02/12/2026, achado da
 * caça: o filtro por nome — /almeida/, /brand meliz/, /space/ — barrava uma
 * cliente real chamada "Almeida Modas" ou "Pet Space": lerCanais LANÇAVA e
 * nenhuma release rodava para a frota inteira, ou só o slug batia e a loja era
 * recusada pelo job mas continuava exigida pelo portão).
 *
 * REGRA DO DONO (inegociável): as lojas de teste Almeida, Brand Meliz e Space
 * NUNCA são tocadas por nenhuma ferramenta. Elas continuam recusadas — agora
 * pela UMA função `ehLojaDeTeste({ ref, refDasFunctions })`, sobre os refs de
 * REFS_DE_LOJA_DE_TESTE (publicar-release.mjs), que REFS_NUNCA_TOCADAS
 * (transporte-local.mjs) junta à IKCOUS e à Savy.
 *
 * O QUE ESTES TESTES MEDEM (a unidade e os caminhos que não precisam de dublê
 * pesado; os caminhos da corrente — loja.mjs, frota.mjs, transporte-local e o
 * resumo do job — têm o mesmo par de casos nos testes de cada um, citados):
 *  (a) as três lojas de teste, pelo ref e com nome LIMPO, são recusadas em
 *      lerCanais, no inventário e no inventário do job;
 *  (b) cliente real com Almeida/Space no slug, no apelido e no canal NÃO é
 *      recusada em nenhum deles (lerCanais não lança, entra no inventário e no
 *      job) — o defeito de 02/12;
 *  (c) loja de teste com nome limpo continua recusada (o ref é o que vale), e o
 *      ref das functions vale como o do banco;
 *  (d) a função falha FECHADA no formato: o uso antigo (passar o NOME) lança em
 *      vez de devolver `false` calado.
 *
 * Citados: loja.mjs e frota.mjs (tests/frota_orquestrador_loja_test.ts,
 * tests/frota_orquestrador_frota_test.ts e _c7_test.ts), transporte-local
 * (tests/frota_transporte_local_test.ts), resumo do job
 * (tests/frota_no_job_test.ts CASO A e A2).
 *
 * Nenhuma rede: só fixtures e os JSON do repositório (lidos).
 */
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  inventarioDaFrota,
  montarInventario,
} from "../scripts/frota/orquestrador/inventario.mjs";
import { montarInventarioDoJob } from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { REFS_NUNCA_TOCADAS } from "../scripts/frota/orquestrador/transporte-local.mjs";
import {
  REFS_DE_LOJA_DE_TESTE,
  ehLojaDeTeste,
  lerCanais,
} from "../scripts/frota/publicar-release.mjs";

const require = createRequire(import.meta.url);
const { carregarLojas } = require("../scripts/frota/lojas.cjs");

const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const ALMEIDA = "cuemaffjmhkebhmghbap";
const BRAND_MELIZ = "htblgvlosaihdgckokld";
const SPACE = "bgwpxpcbffxazrxjduns";
const TESTES = [ALMEIDA, BRAND_MELIZ, SPACE];
const CLIENTE = "abcdefghijabcdefghij";
const FAROL = "tttttttttttttttttttt";
const DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const ORG = Object.freeze({
  slug: "qwertyuiopasdfghjklz",
  nome: "IKCOUS Lojas",
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: DA_ORG,
});

const assinante = (projeto, ref, apelido = projeto, extra = {}) => ({
  projeto,
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken: DA_ORG,
  functionsNomeadas: true,
  refDasFunctions: ref,
  ...extra,
});
const canal = (nome, alvo, extra = {}) => ({
  nome,
  migrations: alvo,
  functions: alvo,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});

/** Um canário comum (outro ref) e a loja extra: o mínimo para um inventário válido. */
function frotaCom(loja, nomeDoCanal) {
  return {
    cadastro: {
      lojas: {
        "loja-farol": assinante("loja-farol", FAROL, "Farol"),
        [loja.projeto]: loja,
      },
    },
    canais: {
      canais: {
        [FAROL]: canal("Farol", "loja-farol", { canario: true }),
        [loja.ref]: canal(nomeDoCanal, loja.projeto),
      },
    },
    orgCentral: ORG,
  };
}

/** lerCanais com o objeto num arquivo temporário. */
function canaisEmArquivo(objeto) {
  const arquivo = Deno.makeTempFileSync({ suffix: ".json" });
  Deno.writeTextFileSync(arquivo, JSON.stringify(objeto));
  try {
    return lerCanais(arquivo);
  } finally {
    Deno.removeSync(arquivo);
  }
}

// ------------------------------------------------------------ a função, só

Deno.test("ehLojaDeTeste: os três refs de teste são loja de teste, o nome que vier junto não muda nada", () => {
  for (const ref of TESTES) {
    assertEquals(ehLojaDeTeste({ ref }), true, ref);
    assertEquals(ehLojaDeTeste({ ref, nome: "Loja Limpa" }), true, ref);
    assertEquals(ehLojaDeTeste({ ref, projeto: "loja-limpa" }), true, ref);
  }
});

Deno.test("ehLojaDeTeste: o ref das FUNCTIONS de teste basta, mesmo com o ref do banco comum", () => {
  for (const refDasFunctions of TESTES)
    assertEquals(
      ehLojaDeTeste({ ref: CLIENTE, refDasFunctions }),
      true,
      refDasFunctions,
    );
  assertEquals(
    ehLojaDeTeste({ ref: CLIENTE, refDasFunctions: CLIENTE }),
    false,
  );
  assertEquals(
    ehLojaDeTeste({ ref: CLIENTE, refDasFunctions: undefined }),
    false,
  );
});

Deno.test("ehLojaDeTeste: cliente real NÃO é loja de teste, com Almeida/Brand Meliz/Space no nome, e IKCOUS e Savy também não (têm regra própria)", () => {
  for (const nome of [
    "Almeida Modas",
    "almeida-modas",
    "Pet Space",
    "pet-space",
    "Brand Meliz",
    "Space Loja dos Kit",
    "ALMEIDA",
  ])
    assertEquals(
      ehLojaDeTeste({ ref: CLIENTE, nome, projeto: nome, apelido: nome }),
      false,
      nome,
    );
  assertEquals(ehLojaDeTeste({ ref: IKCOUS }), false);
  assertEquals(ehLojaDeTeste({ ref: SAVY }), false);
});

Deno.test("ehLojaDeTeste: ref ausente, torto ou herdado do Object (__proto__, constructor) não é de teste — e não lança", () => {
  for (const ref of [
    undefined,
    null,
    "",
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
    123,
    ["cuemaffjmhkebhmghbap"],
    { ref: ALMEIDA },
  ])
    assertEquals(ehLojaDeTeste({ ref }), false, String(ref));
  assertEquals(ehLojaDeTeste({}), false);
});

Deno.test("ehLojaDeTeste falha FECHADA no formato: passar o NOME (o uso antigo), nada, null ou lista LANÇA, nunca devolve false calado", () => {
  for (const velho of [
    "Almeida Store",
    "almeida",
    "",
    undefined,
    null,
    42,
    [ALMEIDA],
  ])
    assertThrows(
      () => ehLojaDeTeste(velho),
      TypeError,
      "por ref",
      String(velho),
    );
});

Deno.test("a lista: REFS_DE_LOJA_DE_TESTE tem só os três refs, congelada, e REFS_NUNCA_TOCADAS os contém com o mesmo nome (uma fonte só)", () => {
  assertEquals(Object.keys(REFS_DE_LOJA_DE_TESTE).sort(), [...TESTES].sort());
  assert(Object.isFrozen(REFS_DE_LOJA_DE_TESTE));
  for (const ref of TESTES)
    assertEquals(REFS_NUNCA_TOCADAS[ref], REFS_DE_LOJA_DE_TESTE[ref], ref);
  assertEquals(
    Object.keys(REFS_NUNCA_TOCADAS).sort(),
    [IKCOUS, SAVY, ...TESTES].sort(),
  );
  // nenhum nome da lista é decisão: só o ref entra na conta
  for (const ref of TESTES)
    assert(ehLojaDeTeste({ ref }), `${ref} na lista e não é de teste`);
});

// ------------------------------------------ (a) e (c): teste recusada, por ref

Deno.test("(a)+(c) lerCanais LANÇA para o ref de cada loja de teste, com nome de canal LIMPO", () => {
  for (const ref of TESTES)
    assertThrows(
      () => canaisEmArquivo({ canais: { [ref]: { nome: "Loja Limpa" } } }),
      Error,
      "loja de teste",
      ref,
    );
});

Deno.test("(a)+(c) inventário: o ref de cada loja de teste é LOJA_DE_TESTE com nome, apelido e canal limpos; o ref das functions também", () => {
  for (const ref of TESTES) {
    const { cadastro, canais } = frotaCom(
      assinante("loja-limpa", ref, "Limpa"),
      "Limpa",
    );
    const inv = montarInventario({ cadastro, canais });
    assert(!inv.lojas.some((l) => l.ref === ref), ref);
    assertEquals(
      inv.recusadas.filter((r) => r.ref === ref).map((r) => r.motivo),
      ["LOJA_DE_TESTE"],
      ref,
    );
    assertStringIncludes(inv.recusadas.find((r) => r.ref === ref).detalhe, ref);
  }
  const { cadastro, canais } = frotaCom(
    assinante("loja-limpa", CLIENTE, "Limpa", { refDasFunctions: SPACE }),
    "Limpa",
  );
  const inv = montarInventario({ cadastro, canais });
  assertEquals(
    inv.recusadas.filter((r) => r.ref === CLIENTE).map((r) => r.motivo),
    ["LOJA_DE_TESTE"],
  );
});

Deno.test("(a)+(c) inventário do JOB: o ref de cada loja de teste fica de fora, com o segredo da org e nome neutro", () => {
  for (const ref of TESTES) {
    const inv = montarInventarioDoJob(
      frotaCom(assinante("loja-limpa", ref, "Limpa"), "Limpa"),
    );
    assert(!inv.lojas.some((l) => l.ref === ref), ref);
    assertEquals(
      inv.recusadas.filter((r) => r.ref === ref).map((r) => r.motivo),
      ["LOJA_DE_TESTE"],
      ref,
    );
  }
});

// ---------------------------- (b): cliente real com o NOME parecido ENTRA

const CLIENTES_COM_NOME_PARECIDO = [
  ["almeida-modas", "Almeida Modas", "Almeida Modas"],
  ["pet-space", "Pet Space", "Pet Space"],
  ["almeida", "Almeida", "Almeida Store"],
  ["space", "Space", "Space Loja dos Kit"],
  ["brand-meliz", "Brand Meliz", "Brand Meliz"],
  ["loja-x", "Loja X", "SPACE loja dos kit"],
];

Deno.test("(b) lerCanais NÃO lança para o canal 'Almeida Modas' (nem 'Pet Space'): o portão da frota inteira não trava por um nome", () => {
  for (const [, , nomeDoCanal] of CLIENTES_COM_NOME_PARECIDO) {
    const c = canaisEmArquivo({ canais: { [CLIENTE]: { nome: nomeDoCanal } } });
    assertEquals(Object.keys(c.canais), [CLIENTE], nomeDoCanal);
  }
});

Deno.test("(b) inventário: a cliente 'almeida-modas' / 'pet-space' (slug, apelido e canal) ENTRA, sem recusa nem problema", () => {
  for (const [projeto, apelido, nomeDoCanal] of CLIENTES_COM_NOME_PARECIDO) {
    const { cadastro, canais } = frotaCom(
      assinante(projeto, CLIENTE, apelido),
      nomeDoCanal,
    );
    const inv = montarInventario({ cadastro, canais });
    assertEquals(
      inv.lojas.map((l) => l.projeto).sort(),
      ["loja-farol", projeto].sort(),
      projeto,
    );
    assertEquals(inv.recusadas, [], projeto);
    assertEquals(inv.problemas, [], projeto);
  }
});

Deno.test("(b) inventário do JOB: a cliente 'almeida-modas' / 'pet-space' ENTRA na lista do job", () => {
  for (const [projeto, apelido, nomeDoCanal] of CLIENTES_COM_NOME_PARECIDO) {
    const inv = montarInventarioDoJob(
      frotaCom(assinante(projeto, CLIENTE, apelido), nomeDoCanal),
    );
    assertEquals(
      inv.lojas.map((l) => l.projeto),
      [projeto],
      projeto,
    );
    // só o canário (loja-farol) sai da lista do job, e por ser canário
    assertEquals(
      inv.recusadas.map((r) => [r.projeto, r.motivo]),
      [["loja-farol", "CANARIO"]],
      projeto,
    );
    assertEquals(inv.problemas, [], projeto);
  }
});

Deno.test("(b) o portão e o inventário juntos, no arquivo real: nenhum canal ou assinante do repositório é de teste, e nada é recusado (o filtro velho recusaria um nome parecido, este não existe mais)", () => {
  const real = lerCanais();
  for (const ref of Object.keys(real.canais))
    assert(!ehLojaDeTeste({ ref }), `canal ${ref} é de loja de teste`);
  for (const l of Object.values(carregarLojas().lojas))
    assert(
      !ehLojaDeTeste({ ref: l.ref, refDasFunctions: l.refDasFunctions }),
      `${l.projeto} é de loja de teste`,
    );
  const inv = inventarioDaFrota();
  assertEquals(inv.recusadas, []);
  assertEquals(inv.problemas, []);
});
