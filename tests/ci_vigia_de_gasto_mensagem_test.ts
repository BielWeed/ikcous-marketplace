// @ts-nocheck
/**
 * O vigia de gasto do Supabase: a MENSAGEM do aviso, em português simples
 * (`scripts/ci/vigia-de-gasto/mensagem.mjs`).
 *
 * O REPOSITÓRIO É PÚBLICO (08/12/2026): a issue, o título e o resumo da rodada são
 * lidos por qualquer um. A mensagem diz SÓ O TIPO do alarme e manda olhar a tela
 * Usage do Supabase. O que estes testes medem:
 *  - nenhum valor (dólar, GB, contagem, data), nenhum ref de loja e nenhum texto
 *    vindo da API chega a título, resumo ou corpo, em nenhum cenário; a única
 *    coisa com número é o código da falha (`HTTP 429`);
 *  - cada tipo de alarme tem título e frase própria, na ordem de gravidade;
 *  - só o VERMELHO gera o corpo da issue;
 *  - o vigia cego diz a causa (inclusive o histórico que não abriu) e nunca diz
 *    que está tudo bem.
 *
 * Os resultados vêm do `avaliar` DE VERDADE (regras.mjs) sobre cenários com
 * números que se reconheceriam no texto, e de objetos montados à mão quando o caso
 * pede um dado que a regra não produziria.
 */
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertNotMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const MODULO = join(RAIZ, "scripts/ci/vigia-de-gasto/mensagem.mjs");
const REGRAS = join(RAIZ, "scripts/ci/vigia-de-gasto/regras.mjs");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const { avaliar } = await import(toFileUrl(REGRAS).href);

const GB = 1e9;
const A = "aaaaaaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbbbbbb";
const MICRO = {
  tipo: "compute_instance",
  id: "ci_micro",
  nome: "Micro",
  preco: {
    tipo: "usage",
    intervalo: "hourly",
    valor: 0.01344,
    descricao: "Micro",
  },
};
const PITR = {
  tipo: "pitr",
  id: "pitr_7",
  nome: "PITR secreto",
  preco: { tipo: "fixed", intervalo: "monthly", valor: 100, descricao: "x" },
};
const reg = (sem = 0, com = 0, funcoes = 0) => ({
  bytesSemCache: sem,
  bytesComCache: com,
  funcoes,
});

function dias(de, ate, lojas) {
  const out = {};
  let ms = Date.parse(`${de}T00:00:00Z`);
  const fim = Date.parse(`${ate}T00:00:00Z`);
  for (; ms <= fim; ms += 86400000) {
    out[new Date(ms).toISOString().slice(0, 10)] = { lojas: lojas() };
  }
  return out;
}
/** Dezembro inteiro, hoje 01/01; `ultimoDia` troca o registro do dia 31. */
function dezembro({ refs = [A], ultimoDia, adicionais, falhas = [] } = {}) {
  const base = () => Object.fromEntries(refs.map((r) => [r, reg()]));
  const estado = { dias: dias("2026-12-01", "2026-12-31", base) };
  if (ultimoDia) estado.dias["2026-12-31"] = { lojas: ultimoDia };
  return {
    hoje: "2027-01-01",
    estado,
    projetos: refs.map((ref) => ({ ref })),
    adicionais: adicionais ?? Object.fromEntries(refs.map((r) => [r, [MICRO]])),
    falhas,
  };
}
const funcoesParaUsd = (usd) => 2_000_000 + Math.round((usd / 2) * 1_000_000);

const textos = (m) => [m.titulo, m.resumo, m.corpoDaIssue ?? ""];

/**
 * A regra do repositório público: nada de ref, nada de nome de adicional e, tirado
 * o código de falha, NENHUM algarismo.
 */
function discreto(m) {
  for (const t of textos(m)) {
    assertNotMatch(t, /[a-z]{20}/, "ref de loja");
    assertNotMatch(t, /secreto|pitr/i, "texto vindo da API");
    assertNotMatch(t, /US\$|\bGB\b/, "valor");
    assertNotMatch(t.replace(/HTTP \d{3}/g, ""), /\d/, `algarismo em: ${t}`);
    assertNotMatch(t, /undefined|NaN|\[object|null/);
  }
}

/** Tudo junto: dinheiro, pico, adicional e leitura que falhou, com duas lojas. */
const tudo = () =>
  dezembro({
    refs: [A, B],
    ultimoDia: {
      [A]: reg(37 * GB, 0, funcoesParaUsd(5)),
      [B]: reg(2 * GB),
    },
    adicionais: { [A]: [PITR], [B]: [PITR] },
    falhas: [
      { ref: A, etapa: "logs", status: 429 },
      { ref: B, etapa: "addons", status: 429 },
      { ref: B, etapa: "funcoes", status: 401 },
      { ref: A, etapa: "funcoes", status: null },
    ],
  });

const montado = (alarme, extra = {}) => ({
  veredito: "vermelho",
  hoje: "2026-11-11",
  ontem: "2026-11-10",
  ciclo: { inicio: "2026-11-01", fim: "2026-12-01" },
  nLojas: 7,
  limiteUsd: 14,
  extra: { totalUsd: 13.37, itens: [], naoMedidos: ["disco"] },
  saida: { ontemGb: 33, medianaGb: 4, limiarGb: 12 },
  alarmes: [alarme],
  ...extra,
});

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

caso(
  "público: nenhum valor, ref ou texto da API em título, resumo ou corpo",
  ({ formatarResultado }) => {
    const cenarios = [
      avaliar(tudo()),
      avaliar(dezembro()),
      avaliar(dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(1.5)) } })),
      avaliar({ ...dezembro(), estado: "ruim" }),
      avaliar({ ...dezembro(), projetos: [], adicionais: {} }),
      montado({
        regra: "ritmo",
        motivo: "projecao",
        nivel: "vermelho",
        extraProjetadoUsd: 29.9,
        limiteUsd: 14,
        diasQueFaltam: 20,
        culpadas: [{ ref: A, bytes: 3 * GB }],
      }),
    ];
    for (const r of cenarios) discreto(formatarResultado(r));
    // o histórico parcial é dito, sem a data
    const parcial = avaliar(dezembro());
    parcial.contadoDesde = "2026-12-08";
    const m = formatarResultado(parcial);
    discreto(m);
    assertStringIncludes(m.resumo, "ainda não cobre o ciclo inteiro");
    assertNotMatch(
      formatarResultado(avaliar(dezembro())).resumo,
      /ainda não cobre/,
    );
  },
);
caso(
  "público: o corpo e o resumo mandam olhar o Usage da organização IKCOUS Lojas",
  ({ formatarResultado }) => {
    const m = formatarResultado(avaliar(tudo()));
    for (const t of [m.corpoDaIssue, m.resumo]) {
      assertStringIncludes(t, 'organização "IKCOUS Lojas"');
      assertStringIncludes(t, "Usage");
    }
  },
);
caso(
  "tipos: cada alarme vermelho tem a sua frase e o título é o do mais grave",
  ({ formatarResultado }) => {
    const m = formatarResultado(avaliar(tudo()));
    assertEquals(m.titulo, "Supabase: o gasto extra passou do limite do vigia");
    const i = (t) => m.corpoDaIssue.indexOf(t);
    assert(i("**Gasto:**") >= 0);
    assert(i("**Gasto:**") < i("**Ritmo:**"));
    assert(i("**Ritmo:**") < i("**Adicional pago:**"));
    assert(i("**Adicional pago:**") < i("**Vigia cego:**"));
    // duas lojas com adicional dão UMA linha
    assertEquals(m.corpoDaIssue.split("**Adicional pago:**").length - 1, 1);
    const so = (alarme) => formatarResultado(montado(alarme)).titulo;
    assertEquals(
      so({ regra: "ritmo", motivo: "pico", nivel: "vermelho" }),
      "Supabase: o ritmo de gasto saiu do normal",
    );
    assertEquals(
      so({ regra: "adicional", nivel: "vermelho", ref: A }),
      "Supabase: apareceu um adicional pago inesperado",
    );
    assertEquals(
      so({ regra: "cego", nivel: "vermelho", motivos: [] }),
      "Supabase: o vigia de gasto ficou cego",
    );
  },
);
caso(
  "verde e amarelo: só resumo, sem corpo de issue",
  ({ formatarResultado }) => {
    const verde = formatarResultado(avaliar(dezembro()));
    assertEquals(verde.veredito, "verde");
    assertEquals(verde.titulo, "Supabase: gasto sob controle");
    assertEquals(verde.corpoDaIssue, null);
    assertStringIncludes(verde.resumo, "tudo certo");
    const r = avaliar(
      dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(1.5)) } }),
    );
    assertEquals(r.veredito, "amarelo");
    const amarelo = formatarResultado(r);
    assertEquals(amarelo.corpoDaIssue, null);
    assertEquals(
      amarelo.titulo,
      "Supabase: o gasto extra está chegando perto do limite",
    );
    assertStringIncludes(amarelo.resumo, "atenção (amarelo)");
  },
);
caso(
  "vigia cego: diz o código das falhas uma vez cada, sem contar nem nomear loja",
  ({ formatarResultado }) => {
    const e = tudo();
    Reflect.deleteProperty(e.estado.dias, "2026-12-10");
    const m = formatarResultado(avaliar(e));
    assertStringIncludes(m.corpoDaIssue, "NÃO pode garantir que está tudo bem");
    assertStringIncludes(
      m.corpoDaIssue,
      "Houve leitura que falhou (HTTP 401, HTTP 429, sem resposta).",
    );
    assertStringIncludes(m.corpoDaIssue, "Faltam dados de ao menos um dia");
    discreto(m);
  },
);
caso(
  "vigia cego: lojas sem registro ou sem adicionais, estado ilegível e lista vazia",
  ({ formatarResultado }) => {
    const e = dezembro({ refs: [A, B], adicionais: {} });
    e.estado.dias["2026-12-31"] = { lojas: {} };
    const m = formatarResultado(avaliar(e));
    assertStringIncludes(
      m.corpoDaIssue,
      "Ao menos uma loja ficou sem o registro de ontem.",
    );
    assertStringIncludes(
      m.corpoDaIssue,
      "Ao menos uma loja ficou sem a leitura dos adicionais pagos.",
    );
    const ilegivel = formatarResultado(
      avaliar({ ...dezembro(), estado: null }),
    );
    for (const t of [ilegivel.corpoDaIssue, ilegivel.resumo]) {
      assertStringIncludes(
        t,
        "histórico guardado do vigia não pôde ser aberto",
      );
    }
    const vazia = formatarResultado(
      avaliar({ ...dezembro(), projetos: [], adicionais: {} }),
    );
    assertStringIncludes(
      vazia.corpoDaIssue,
      "lista de lojas da organização veio vazia",
    );
  },
);
caso(
  "vigia cego: o status vindo da API entra limpo (número de HTTP ou 'sem resposta')",
  ({ formatarResultado }) => {
    const hostis = [
      "401 @dono",
      "<b>x</b>",
      "200\n- injetado",
      "99999",
      1.5,
      {},
      [],
      true,
      "abc",
    ];
    const falhas = [
      ...hostis.map((status) => ({ ref: A, etapa: "logs", status })),
      { ref: B, etapa: "logs", status: "429" },
      { ref: B, etapa: "addons", status: 503 },
    ];
    const m = formatarResultado(avaliar(dezembro({ refs: [A, B], falhas })));
    assertNotMatch(m.corpoDaIssue, /@dono|<b>|injetado|99999/);
    assertStringIncludes(
      m.corpoDaIssue,
      "Houve leitura que falhou (HTTP 429, HTTP 503, sem resposta).",
    );
  },
);
caso(
  "vigia cego: saída sem bytes e prazo estourado têm frase própria, não são leitura que falhou",
  ({ formatarResultado }) => {
    for (const [etapa, frase] of [
      ["saida-sem-bytes", "sem nenhum byte de saída de dados"],
      ["prazo", "passou do tempo interno"],
    ]) {
      const m = formatarResultado(
        avaliar(dezembro({ falhas: [{ ref: null, etapa, status: null }] })),
      );
      assertStringIncludes(m.corpoDaIssue, frase);
      assertNotMatch(m.corpoDaIssue, /leitura que falhou/);
      discreto(m);
    }
  },
);
caso(
  "vigia cego: a coleta que não rodou diz o motivo por frase fixa, nunca texto de fora",
  ({ formatarResultado }) => {
    const cego = (motivo) =>
      montado(
        {
          regra: "cego",
          nivel: "vermelho",
          motivos: [{ tipo: "coleta-falhou", motivo }],
        },
        { extra: null, saida: null, nLojas: 0, limiteUsd: 0 },
      );
    const semToken = formatarResultado(cego("sem-token"));
    assertEquals(semToken.titulo, "Supabase: o vigia de gasto ficou cego");
    assertStringIncludes(semToken.corpoDaIssue, "SUPABASE_ACCESS_TOKEN_VIGIA");
    assertStringIncludes(
      formatarResultado(cego("sem-chave")).corpoDaIssue,
      "VIGIA_CHAVE_ESTADO",
    );
    assertStringIncludes(
      formatarResultado(cego("projetos")).corpoDaIssue,
      "lista de projetos",
    );
    assertStringIncludes(
      formatarResultado(cego("historico")).corpoDaIssue,
      "não pôde ser baixado",
    );
    for (const ruim of ["<script>@dono</script>", "constructor", "__proto__"]) {
      const hostil = formatarResultado(cego(ruim));
      assertNotMatch(hostil.corpoDaIssue, /<script>|@dono|constructor|object/);
      assertStringIncludes(hostil.corpoDaIssue, "A coleta não conseguiu rodar");
    }
    const naoTexto = formatarResultado(cego({ toString: () => "@dono" }));
    assertNotMatch(naoTexto.corpoDaIssue, /@dono/);
  },
);
caso("não altera o resultado que recebeu", ({ formatarResultado }) => {
  const r = avaliar(tudo());
  const antes = JSON.stringify(r);
  const funda = (o) => {
    if (o && typeof o === "object") {
      Object.freeze(o);
      for (const v of Object.values(o)) funda(v);
    }
    return o;
  };
  formatarResultado(funda(r));
  assertEquals(JSON.stringify(r), antes);
  assertEquals(formatarResultado(r), formatarResultado(r));
});

// ---------- o módulo de verdade ----------

const real = await import(toFileUrl(MODULO).href);

for (const [nome, fn] of CASOS) {
  Deno.test(`vigia de gasto, mensagem: ${nome}`, SEM_SANITIZAR, () => fn(real));
}

// ---------- mutantes ----------

async function carregarMutante(velho: string, novo: string, nome: string) {
  const src = Deno.readTextFileSync(MODULO);
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-mensagem-mutante-" });
  const arq = join(dir, "mensagem.mjs");
  Deno.writeTextFileSync(arq, src.replace(velho, novo));
  return await import(toFileUrl(arq).href);
}

/** [nome, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string]> = [
  [
    "issue também para o amarelo",
    'veredito === "vermelho"\n      ? [',
    'veredito !== "verde"\n      ? [',
    "verde e amarelo: só resumo, sem corpo de issue",
  ],
  [
    "ordem de gravidade invertida",
    'const ORDEM = ["dinheiro", "ritmo", "adicional", "cego"];',
    'const ORDEM = ["cego", "adicional", "ritmo", "dinheiro"];',
    "tipos: cada alarme vermelho tem a sua frase e o título é o do mais grave",
  ],
  [
    "status da API entra cru",
    "return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;",
    "return valor;",
    "vigia cego: o status vindo da API entra limpo (número de HTTP ou 'sem resposta')",
  ],
  [
    "as falhas voltam a ser contadas por código",
    "const codigos = [...new Set(falhas.map(rotuloDaFalha))].sort();",
    "const codigos = falhas.map(rotuloDaFalha).sort();",
    "vigia cego: diz o código das falhas uma vez cada, sem contar nem nomear loja",
  ],
  [
    "saída sem bytes volta a ser contada como leitura que falhou",
    "todas.filter((f) => !temFraseDaEtapa(f))",
    "todas",
    "vigia cego: saída sem bytes e prazo estourado têm frase própria, não são leitura que falhou",
  ],
  [
    "motivo da coleta de fora ecoado no texto",
    '? FRASES_DA_COLETA[motivo]\n    : "A coleta não conseguiu rodar.";',
    "? FRASES_DA_COLETA[motivo]\n    : String(motivo);",
    "vigia cego: a coleta que não rodou diz o motivo por frase fixa, nunca texto de fora",
  ],
];

for (const [nome, velho, novo, casoQueDeveCair] of MUTANTES) {
  Deno.test(
    `vigia de gasto, mensagem: mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const alvo = CASOS.find(([n]) => n === casoQueDeveCair);
      assert(alvo, `o caso "${casoQueDeveCair}" não existe`);
      const modulo = await carregarMutante(velho, novo, nome);
      let falhou = false;
      try {
        await alvo[1](modulo);
      } catch {
        falhou = true;
      }
      assert(falhou, `o caso "${casoQueDeveCair}" deixou o mutante passar`);
    },
  );
}
