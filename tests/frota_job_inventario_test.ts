// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename -- teste: as chaves vêm de constantes e fixtures do próprio arquivo, e o único arquivo lido é o módulo testado, por caminho fixo. */
/**
 * scripts/frota/orquestrador/job/inventario-do-job.mjs — o inventário que o
 * job da frota leva a atualizarFrota (01/12/2026, tarefa T6d da
 * SPEC-T6-FROTA-NO-JOB-01-12, §1.3 invariantes 2 e 3, com o B5 do REDESENHO
 * de 02/12).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - IKCOUS e Savy NUNCA entram (NUNCA_NO_JOB), nem com o segredo trocado
 *    para o da org;
 *  - Almeida, Brand Meliz e Space NUNCA entram (LOJA_DE_TESTE): pelo REF,
 *    mesmo com nome neutro e o segredo da org — um caso por ref da lista
 *    fixa (REFS_NUNCA_TOCADAS da T3); o NOME não decide: cliente real com
 *    "Almeida" ou "Space" no nome entra;
 *  - segredo diferente do da org = FORA_DA_ORG; org sem slug (null) com
 *    alguma loja no segredo da org = problema, e nenhuma loja entra;
 *  - o canário fica SÓ em `.canario` (nunca na lista comum);
 *  - 0 lojas é inventário válido (sem problema);
 *  - org-central torto LANÇA (falha fechada); a entrada não é alterada;
 *  - com os arquivos de VERDADE: nenhuma loja, canário IKCOUS, sem problema.
 *
 * Nenhuma rede: fixtures e os JSON do repositório.
 */
import * as fs from "node:fs";
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  MOTIVOS_DO_JOB,
  montarInventarioDoJob,
} from "../scripts/frota/orquestrador/job/inventario-do-job.mjs";
import { REFS_NUNCA_TOCADAS } from "../scripts/frota/orquestrador/transporte-local.mjs";
import { lerCanais } from "../scripts/frota/publicar-release.mjs";

const require = createRequire(import.meta.url);
const { carregarLojas } = require("../scripts/frota/lojas.cjs");
const { carregarOrgCentral } = require("../scripts/frota/org-central.cjs");

const IKCOUS = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const ALMEIDA = "cuemaffjmhkebhmghbap";
const BRAND_MELIZ = "htblgvlosaihdgckokld";
const SPACE = "bgwpxpcbffxazrxjduns";
const UM = "aaaaaaaaaabbbbbbbbbb";
const DOIS = "ccccccccccdddddddddd";
const TRES = "eeeeeeeeeeffffffffff";

const DA_ORG = "SUPABASE_ACCESS_TOKEN_LOJAS";
const ORG = Object.freeze({
  slug: "qwertyuiopasdfghjklz",
  nome: "IKCOUS Lojas",
  chaveDoCofre: "org-ikcous-lojas",
  segredoDoGitHub: DA_ORG,
});
const ORG_SEM_SLUG = Object.freeze({ ...ORG, slug: null });

const assinante = (projeto, ref, segredoDoToken, apelido = projeto) => ({
  projeto,
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken,
  functionsNomeadas: true,
  refDasFunctions: ref,
});
const canal = (nome, alvo, extra = {}) => ({
  nome,
  migrations: alvo,
  functions: alvo,
  functionsPublicaveis: ["criar-pagamento"],
  ...extra,
});
const cadastroDe = (...lojas) => ({
  lojas: Object.fromEntries(lojas.map((l) => [l.projeto, l])),
});

/** IKCOUS (canário) e Savy com segredo próprio, e duas lojas da org. */
function frotaDoJob() {
  return {
    cadastro: cadastroDe(
      assinante(
        "ikcous-publicada",
        IKCOUS,
        "SUPABASE_ACCESS_TOKEN_IKCOUS",
        "CAF",
      ),
      assinante("savy", SAVY, "SUPABASE_ACCESS_TOKEN_SAVY", "Savy"),
      assinante("loja-um", UM, DA_ORG, "Loja Um"),
      assinante("loja-dois", DOIS, DA_ORG, "Loja Dois"),
    ),
    canais: {
      canais: {
        [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
        [SAVY]: canal("Savy", "savy"),
        [UM]: canal("Loja Um", "loja-um"),
        [DOIS]: canal("Loja Dois", "loja-dois"),
      },
    },
    orgCentral: ORG,
  };
}

const projetos = (inv) => inv.lojas.map((l) => l.projeto);
const recusa = (inv, projeto) =>
  inv.recusadas.filter((r) => r.projeto === projeto);

// ------------------------------------------------------------ o caminho

Deno.test("job: entram só as lojas da org; IKCOUS e Savy recusadas; canário só em .canario", () => {
  const inv = montarInventarioDoJob(frotaDoJob());
  assertEquals(projetos(inv), ["loja-um", "loja-dois"]);
  assertEquals(
    inv.lojas.map((l) => [l.ref, l.titulo, l.canario]),
    [
      [UM, "Loja Um", false],
      [DOIS, "Loja Dois", false],
    ],
  );
  assertEquals(inv.canario, IKCOUS);
  assertEquals(
    inv.recusadas.map((r) => [r.projeto, r.ref, r.motivo]),
    [
      ["ikcous-publicada", IKCOUS, MOTIVOS_DO_JOB.NUNCA_NO_JOB],
      ["savy", SAVY, MOTIVOS_DO_JOB.NUNCA_NO_JOB],
    ],
  );
  assertEquals(inv.problemas, []);
});

Deno.test("os motivos são os nomes da spec", () => {
  assertEquals(
    { ...MOTIVOS_DO_JOB },
    {
      NUNCA_NO_JOB: "NUNCA_NO_JOB",
      LOJA_DE_TESTE: "LOJA_DE_TESTE",
      FORA_DA_ORG: "FORA_DA_ORG",
      CANARIO: "CANARIO",
    },
  );
  assert(Object.isFrozen(MOTIVOS_DO_JOB));
});

// ---------------------------------------- IKCOUS e Savy: nem com _LOJAS

Deno.test("IKCOUS com o segredo trocado para o da org continua NUNCA_NO_JOB (e segue sendo o canário)", () => {
  const f = frotaDoJob();
  f.cadastro.lojas["ikcous-publicada"].segredoDoToken = DA_ORG;
  const inv = montarInventarioDoJob(f);
  assert(!projetos(inv).includes("ikcous-publicada"));
  assert(!inv.lojas.some((l) => l.ref === IKCOUS));
  assertEquals(
    recusa(inv, "ikcous-publicada").map((r) => r.motivo),
    [MOTIVOS_DO_JOB.NUNCA_NO_JOB],
  );
  assertStringIncludes(recusa(inv, "ikcous-publicada")[0].detalhe, IKCOUS);
  assertEquals(inv.canario, IKCOUS);
  assertEquals(inv.problemas, []);
});

Deno.test("Savy com o segredo trocado para o da org continua NUNCA_NO_JOB", () => {
  const f = frotaDoJob();
  f.cadastro.lojas.savy.segredoDoToken = DA_ORG;
  const inv = montarInventarioDoJob(f);
  assert(!projetos(inv).includes("savy"));
  assert(!inv.lojas.some((l) => l.ref === SAVY));
  assertEquals(
    recusa(inv, "savy").map((r) => r.motivo),
    [MOTIVOS_DO_JOB.NUNCA_NO_JOB],
  );
  assertEquals(projetos(inv), ["loja-um", "loja-dois"]);
});

// ------------------------------------------- a lista fixa por REF (B5)

Deno.test("a lista fixa da T3 tem exatamente os cinco refs que este teste cobre", () => {
  assertEquals(
    Object.keys(REFS_NUNCA_TOCADAS).sort(),
    [IKCOUS, SAVY, ALMEIDA, BRAND_MELIZ, SPACE].sort(),
  );
});

/**
 * Um caso por ref: a loja tem nome, apelido e canal NEUTROS e o segredo da
 * org — só o ref a denuncia. O canário é uma loja neutra da org (outro ref),
 * para que nenhuma outra regra tire a loja do caminho.
 */
for (const [ref, motivo] of [
  [IKCOUS, "NUNCA_NO_JOB"],
  [SAVY, "NUNCA_NO_JOB"],
  [ALMEIDA, "LOJA_DE_TESTE"],
  [BRAND_MELIZ, "LOJA_DE_TESTE"],
  [SPACE, "LOJA_DE_TESTE"],
]) {
  Deno.test(`ref ${ref} com nome neutro e o segredo da org: recusada por REF (${motivo})`, () => {
    const inv = montarInventarioDoJob({
      cadastro: cadastroDe(
        assinante("loja-farol", TRES, DA_ORG, "Farol"),
        assinante("loja-neutra", ref, DA_ORG, "Loja Neutra"),
        assinante("loja-um", UM, DA_ORG, "Loja Um"),
      ),
      canais: {
        canais: {
          [TRES]: canal("Farol", "loja-farol", { canario: true }),
          [ref]: canal("Loja Neutra", "loja-neutra"),
          [UM]: canal("Loja Um", "loja-um"),
        },
      },
      orgCentral: ORG,
    });
    assertEquals(projetos(inv), ["loja-um"]);
    assert(!inv.lojas.some((l) => l.ref === ref));
    const r = recusa(inv, "loja-neutra");
    assertEquals(
      r.map((x) => [x.ref, x.motivo]),
      [[ref, motivo]],
    );
    assertStringIncludes(r[0].detalhe, ref);
    assertEquals(inv.canario, TRES);
    assertEquals(inv.problemas, []);
  });
}

Deno.test("refDasFunctions na lista fixa (cadastro cru) também recusa, mesmo com ref neutro", () => {
  const f = frotaDoJob();
  f.cadastro.lojas["loja-dois"].refDasFunctions = ALMEIDA;
  const inv = montarInventarioDoJob(f);
  assertEquals(projetos(inv), ["loja-um"]);
  assertEquals(
    recusa(inv, "loja-dois").map((r) => r.motivo),
    [MOTIVOS_DO_JOB.LOJA_DE_TESTE],
  );
});

Deno.test("o módulo não copia a lista: nenhum dos cinco refs aparece no código dele", () => {
  const texto = fs.readFileSync(
    new URL(
      "../scripts/frota/orquestrador/job/inventario-do-job.mjs",
      import.meta.url,
    ),
    "utf8",
  );
  for (const ref of [IKCOUS, SAVY, ALMEIDA, BRAND_MELIZ, SPACE])
    assert(!texto.includes(ref), `o ref ${ref} está escrito no módulo`);
  assertStringIncludes(texto, "REFS_NUNCA_TOCADAS");
});

// ------------------------------------------------ lojas de teste pelo nome

Deno.test("cliente real com Almeida, Brand Meliz ou Space no NOME, ref comum e o segredo da org: ENTRA no job (o nome não recusa ninguém)", () => {
  for (const [projeto, apelido, nomeDoCanal] of [
    ["almeida-modas", "Almeida Modas", "Almeida Modas"],
    ["almeida", "Almeida", "Almeida Store"],
    ["loja-x", "Brand Meliz", "Loja X"],
    ["pet-space", "Pet Space", "Pet Space"],
    ["loja-y", "Loja Y", "Space Loja dos Kit"],
  ]) {
    const f = frotaDoJob();
    f.cadastro.lojas[projeto] = assinante(projeto, TRES, DA_ORG, apelido);
    f.canais.canais[TRES] = canal(nomeDoCanal, projeto);
    const inv = montarInventarioDoJob(f);
    assertEquals(projetos(inv), ["loja-um", "loja-dois", projeto], projeto);
    assertEquals(recusa(inv, projeto), [], projeto);
    assertEquals(inv.problemas, [], projeto);
  }
});

// --------------------------------------------------------- nada fora da org

Deno.test("segredo diferente do da org: FORA_DA_ORG", () => {
  const f = frotaDoJob();
  f.cadastro.lojas["loja-dois"].segredoDoToken = "SUPABASE_ACCESS_TOKEN_DOIS";
  const inv = montarInventarioDoJob(f);
  assertEquals(projetos(inv), ["loja-um"]);
  const r = recusa(inv, "loja-dois");
  assertEquals(
    r.map((x) => x.motivo),
    [MOTIVOS_DO_JOB.FORA_DA_ORG],
  );
  assertStringIncludes(r[0].detalhe, "SUPABASE_ACCESS_TOKEN_DOIS");
  assertEquals(inv.problemas, []);
});

Deno.test("loja do inventário sem entrada assinante correspondente no cadastro: FORA_DA_ORG (não se afirma o segredo)", () => {
  const f = frotaDoJob();
  // a chave do cadastro diz uma coisa e o `projeto` dentro dela outra: o
  // inventário lê o `projeto`, e o segredo não é afirmável por ele sozinho
  const l = f.cadastro.lojas["loja-dois"];
  f.cadastro.lojas["loja-dois"] = { ...l };
  f.cadastro.lojas.gemea = { ...l, segredoDoToken: "SUPABASE_ACCESS_TOKEN_G" };
  const inv = montarInventarioDoJob(f);
  assert(!projetos(inv).includes("loja-dois"));
  assert(
    recusa(inv, "loja-dois").every(
      (r) => r.motivo === MOTIVOS_DO_JOB.FORA_DA_ORG,
    ),
  );
  assert(recusa(inv, "loja-dois").length >= 1);
});

Deno.test("org sem slug (null) e alguma loja no segredo da org: problema, e nenhuma loja entra", () => {
  const f = frotaDoJob();
  f.orgCentral = ORG_SEM_SLUG;
  const inv = montarInventarioDoJob(f);
  assertEquals(inv.lojas, []);
  assertEquals(inv.problemas.length, 1);
  assertStringIncludes(inv.problemas[0], "slug");
  for (const p of ["loja-um", "loja-dois"])
    assertEquals(
      recusa(inv, p).map((r) => r.motivo),
      [MOTIVOS_DO_JOB.FORA_DA_ORG],
      p,
    );
});

Deno.test("org sem slug e a IKCOUS trocada para o segredo da org: problema (qualquer loja _LOJAS conta)", () => {
  const f = frotaDoJob();
  f.orgCentral = ORG_SEM_SLUG;
  f.cadastro = cadastroDe(
    assinante("ikcous-publicada", IKCOUS, DA_ORG, "CAF"),
    assinante("savy", SAVY, "SUPABASE_ACCESS_TOKEN_SAVY", "Savy"),
  );
  f.canais.canais = {
    [IKCOUS]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
    [SAVY]: canal("Savy", "savy"),
  };
  const inv = montarInventarioDoJob(f);
  assertEquals(inv.lojas, []);
  assertEquals(inv.problemas.length, 1);
});

Deno.test("org sem slug e nenhuma loja no segredo da org (o estado de hoje): 0 lojas, sem problema", () => {
  const f = frotaDoJob();
  f.orgCentral = ORG_SEM_SLUG;
  f.cadastro = cadastroDe(
    f.cadastro.lojas["ikcous-publicada"],
    f.cadastro.lojas.savy,
  );
  f.canais.canais = {
    [IKCOUS]: f.canais.canais[IKCOUS],
    [SAVY]: f.canais.canais[SAVY],
  };
  const inv = montarInventarioDoJob(f);
  assertEquals(inv.lojas, []);
  assertEquals(inv.problemas, []);
  assertEquals(inv.canario, IKCOUS);
});

// ------------------------------------------------------------- o canário

Deno.test("canário da org fora da lista fixa: fica SÓ em .canario, nunca na lista comum", () => {
  const inv = montarInventarioDoJob({
    cadastro: cadastroDe(
      assinante("loja-farol", TRES, DA_ORG, "Farol"),
      assinante("loja-um", UM, DA_ORG, "Loja Um"),
    ),
    canais: {
      canais: {
        [TRES]: canal("Farol", "loja-farol", { canario: true }),
        [UM]: canal("Loja Um", "loja-um"),
      },
    },
    orgCentral: ORG,
  });
  assertEquals(projetos(inv), ["loja-um"]);
  assert(!inv.lojas.some((l) => l.ref === TRES || l.canario));
  assertEquals(inv.canario, TRES);
  assertEquals(
    recusa(inv, "loja-farol").map((r) => r.motivo),
    [MOTIVOS_DO_JOB.CANARIO],
  );
  assertEquals(inv.problemas, []);
});

Deno.test("dois canários da org: .canario vira null e NENHUM dos dois entra na lista comum", () => {
  // com dois marcados o inventário de base devolve canario null; quem segura
  // os dois fora é a marca `canario` de cada loja, não a comparação com o ref
  const inv = montarInventarioDoJob({
    cadastro: cadastroDe(
      assinante("loja-farol", TRES, DA_ORG, "Farol"),
      assinante("loja-um", UM, DA_ORG, "Loja Um"),
      assinante("loja-dois", DOIS, DA_ORG, "Loja Dois"),
    ),
    canais: {
      canais: {
        [TRES]: canal("Farol", "loja-farol", { canario: true }),
        [UM]: canal("Loja Um", "loja-um", { canario: true }),
        [DOIS]: canal("Loja Dois", "loja-dois"),
      },
    },
    orgCentral: ORG,
  });
  assertEquals(inv.canario, null);
  assertEquals(projetos(inv), ["loja-dois"]);
  assert(!inv.lojas.some((l) => l.ref === TRES || l.ref === UM || l.canario));
  for (const p of ["loja-farol", "loja-um"])
    assertEquals(
      recusa(inv, p).map((r) => r.motivo),
      [MOTIVOS_DO_JOB.CANARIO],
      p,
    );
  const duplo = inv.problemas.filter((p) => p.startsWith("mais de um can"));
  assertEquals(duplo.length, 1);
  assertStringIncludes(duplo[0], TRES);
  assertStringIncludes(duplo[0], UM);
});

Deno.test("os problemas do inventário de base passam (nenhum canário declarado)", () => {
  const f = frotaDoJob();
  f.canais.canais[IKCOUS] = canal("IKCOUS", "ikcous-publicada");
  const inv = montarInventarioDoJob(f);
  assertEquals(inv.canario, null);
  assert(inv.problemas.some((p) => p.includes("nenhum canal é canário")));
});

// ------------------------------------------------------------ 0 lojas

Deno.test("0 lojas é válido: só IKCOUS e Savy no cadastro", () => {
  const f = frotaDoJob();
  f.cadastro = cadastroDe(
    f.cadastro.lojas["ikcous-publicada"],
    f.cadastro.lojas.savy,
  );
  f.canais.canais = {
    [IKCOUS]: f.canais.canais[IKCOUS],
    [SAVY]: f.canais.canais[SAVY],
  };
  const inv = montarInventarioDoJob(f);
  assertEquals(inv.lojas, []);
  assertEquals(inv.problemas, []);
  assertEquals(inv.canario, IKCOUS);
});

// ---------------------------------------------------------- falha fechada

Deno.test("org-central torto LANÇA (nunca vira 'aceita qualquer segredo')", () => {
  for (const orgCentral of [
    undefined,
    null,
    {},
    { ...ORG, segredoDoGitHub: undefined },
    { ...ORG, segredoDoGitHub: "SUPABASE_ACCESS_TOKEN" },
    { ...ORG, segredoDoGitHub: "SUPABASE_ACCESS_TOKEN_IKCOUS" },
    { ...ORG, slug: "curto" },
  ]) {
    const f = frotaDoJob();
    f.orgCentral = orgCentral;
    assertThrows(
      () => montarInventarioDoJob(f),
      Error,
      undefined,
      JSON.stringify(orgCentral),
    );
  }
});

Deno.test("é puro: não altera a entrada (congelada fundo)", () => {
  const congelar = (o) => {
    if (o && typeof o === "object") {
      for (const v of Object.values(o)) congelar(v);
      Object.freeze(o);
    }
    return o;
  };
  const f = congelar(frotaDoJob());
  const inv = montarInventarioDoJob(f);
  assertEquals(projetos(inv), ["loja-um", "loja-dois"]);
});

// ------------------------------------------------- com os arquivos de VERDADE

Deno.test("com os arquivos de VERDADE: entram exatamente as assinantes do segredo da org, canário IKCOUS, IKCOUS e Savy recusadas, sem problema", () => {
  const cadastro = carregarLojas();
  const inv = montarInventarioDoJob({
    cadastro,
    canais: lerCanais(),
    orgCentral: carregarOrgCentral(),
  });
  // a lista esperada sai do cadastro (loja nova da org entra por dado): o
  // segredo é o literal, nunca o que o org-central disser
  assertEquals(
    projetos(inv).sort(),
    Object.entries(cadastro.lojas)
      .filter(([, l]) => l.segredoDoToken === DA_ORG)
      .map(([projeto]) => projeto)
      .sort(),
  );
  for (const protegida of ["ikcous-publicada", "savy", "loja", "sandbox"])
    assert(!projetos(inv).includes(protegida), protegida);
  assertEquals(inv.canario, IKCOUS);
  assertEquals(
    inv.recusadas.map((r) => [r.ref, r.motivo]).sort(),
    [
      [IKCOUS, MOTIVOS_DO_JOB.NUNCA_NO_JOB],
      [SAVY, MOTIVOS_DO_JOB.NUNCA_NO_JOB],
    ].sort(),
  );
  assertEquals(inv.problemas, []);
});
