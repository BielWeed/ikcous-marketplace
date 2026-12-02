// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e de refs/dias montados no próprio arquivo, nunca de entrada externa. */
/**
 * O vigia de gasto do Supabase (02/12/2026), parte T1: a MENSAGEM do aviso, em
 * português simples (`scripts/ci/vigia-de-gasto/mensagem.mjs`).
 *
 * O QUE ESTES TESTES MEDEM:
 *  - os números saem no formato brasileiro (US$ 1.234,56; 12,3 GB);
 *  - o título diz o que aconteceu para quem usa a coisa, na ordem de gravidade:
 *    dinheiro, ritmo, adicional, vigia cego;
 *  - só o VERMELHO gera o corpo da issue; o amarelo e o verde ficam só no resumo;
 *  - as 3 lojas que puxaram a saída aparecem, com o tamanho;
 *  - texto que vem da API (nome e tipo do adicional) é dado não confiável: uma
 *    menção "@alguém", HTML, crase, barra vertical ou linha nova NÃO chegam à issue;
 *  - listas são cortadas, e 300 lojas com adicional cabem numa issue (limite do
 *    GitHub: 65.536 caracteres);
 *  - nunca sai "undefined", "NaN" nem "[object Object]".
 *
 * Os resultados vêm do `avaliar` DE VERDADE (regras.mjs) sobre cenários, e de
 * objetos montados à mão quando o caso pede um dado que a regra não produziria.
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
const C = "cccccccccccccccccccc";
const D = "dddddddddddddddddddd";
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
/** Dezembro inteiro, hoje 01/01; `ultimoDia(refs)` troca o registro do dia 31. */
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

const CASOS = [];
const caso = (nome, fn) => CASOS.push([nome, fn]);

// ---------- números ----------

caso(
  "números: dólar e GB no formato brasileiro",
  ({ formatarUsd, formatarGb }) => {
    assertEquals(formatarUsd(0), "US$ 0,00");
    assertEquals(formatarUsd(2), "US$ 2,00");
    assertEquals(formatarUsd(2.01), "US$ 2,01");
    assertEquals(formatarUsd(1234.5), "US$ 1.234,50");
    assertEquals(formatarUsd(1234567.891), "US$ 1.234.567,89");
    assertEquals(formatarGb(12.34), "12,3 GB");
    assertEquals(formatarGb(0), "0,0 GB");
    assertEquals(formatarGb(1234.56), "1.234,6 GB");
  },
);

// ---------- verde e amarelo: só resumo ----------

caso(
  "verde: título tranquilo, resumo com a tabela e sem corpo de issue",
  ({ formatarResultado }) => {
    const m = formatarResultado(avaliar(dezembro()));
    assertEquals(m.veredito, "verde");
    assertStringIncludes(m.titulo, "gasto sob controle");
    assertStringIncludes(m.titulo, "US$ 0,00");
    assertEquals(m.corpoDaIssue, null);
    assertStringIncludes(m.resumo, "tudo certo");
    assertStringIncludes(m.resumo, "| lojas | 1 |");
    assertStringIncludes(m.resumo, "| ciclo | 2026-12-01 a 2026-12-31 |");
    assertStringIncludes(m.resumo, "| dia avaliado (UTC) | 2026-12-31 |");
  },
);
caso(
  "amarelo: aparece no resumo, e NÃO gera issue (sem e-mail)",
  ({ formatarResultado }) => {
    const r = avaliar(
      dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(1.5)) } }),
    );
    assertEquals(r.veredito, "amarelo");
    const m = formatarResultado(r);
    assertEquals(m.corpoDaIssue, null);
    assertStringIncludes(m.titulo, "US$ 1,50");
    assertStringIncludes(m.titulo, "mais da metade");
    assertStringIncludes(m.resumo, "atenção (amarelo)");
  },
);

// ---------- vermelho ----------

caso(
  "dinheiro vermelho: título do desenho e corpo com as lojas que puxaram",
  ({ formatarResultado }) => {
    const r = avaliar(
      dezembro({
        refs: [A, B, C, D],
        ultimoDia: {
          [A]: reg(1 * GB, 0, funcoesParaUsd(10)),
          [B]: reg(9 * GB),
          [C]: reg(1 * GB, 1 * GB),
          [D]: reg(7 * GB),
        },
      }),
    );
    const m = formatarResultado(r);
    assertEquals(m.veredito, "vermelho");
    assertStringIncludes(
      m.titulo,
      "Supabase: gasto extra estimado de US$ 10,00 passou do alarme de US$ 8,00",
    );
    assert(m.corpoDaIssue !== null);
    assertStringIncludes(m.corpoDaIssue, "US$ 2,00 por loja");
    assertStringIncludes(m.corpoDaIssue, "4 lojas");
    const culpadas = `${B} (9,0 GB), ${D} (7,0 GB), ${C} (2,0 GB)`;
    assertStringIncludes(m.corpoDaIssue, culpadas);
    assertStringIncludes(m.corpoDaIssue, "estimativa");
  },
);
caso("uma loja: 'loja' no singular", ({ formatarResultado }) => {
  const m = formatarResultado(
    avaliar(dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(5)) } })),
  );
  assertStringIncludes(m.corpoDaIssue, "são 1 loja:");
  assertNotMatch(m.corpoDaIssue, /1 lojas/);
});
caso(
  "pico de saída: diz quanto foi e qual era o normal",
  ({ formatarResultado }) => {
    const e = dezembro({ refs: [A, B] });
    e.estado.dias["2026-12-31"] = {
      lojas: { [A]: reg(20 * GB), [B]: reg(2 * GB) },
    };
    const r = avaliar(e);
    const m = formatarResultado(r);
    assertStringIncludes(m.titulo, "saída de dados de ontem foi de 22,0 GB");
    assertStringIncludes(m.corpoDaIssue, "O normal é até 10,0 GB");
    assertStringIncludes(m.corpoDaIssue, `${A} (20,0 GB), ${B} (2,0 GB)`);
  },
);
caso(
  "projeção: diz o extra projetado e os dias que faltam",
  ({ formatarResultado }) => {
    const r = {
      veredito: "vermelho",
      hoje: "2026-11-11",
      ontem: "2026-11-10",
      ciclo: { inicio: "2026-11-01", fim: "2026-12-01" },
      nLojas: 1,
      limiteUsd: 2,
      extra: { totalUsd: 0.3, itens: [], naoMedidos: [] },
      saida: null,
      alarmes: [
        {
          regra: "ritmo",
          motivo: "projecao",
          nivel: "vermelho",
          extraProjetadoUsd: 2.9,
          limiteUsd: 2,
          diasQueFaltam: 20,
          culpadas: [{ ref: A, bytes: 3 * GB }],
        },
      ],
    };
    const m = formatarResultado(r);
    assertStringIncludes(m.titulo, "no ritmo dos últimos dias");
    assertStringIncludes(m.titulo, "US$ 2,90");
    assertStringIncludes(m.corpoDaIssue, "20 dias que faltam");
    assertStringIncludes(m.corpoDaIssue, `${A} (3,0 GB)`);
  },
);
caso("projeção: 1 dia que falta no singular", ({ formatarResultado }) => {
  const r = {
    veredito: "vermelho",
    hoje: "2026-11-30",
    ontem: "2026-11-29",
    ciclo: { inicio: "2026-11-01", fim: "2026-12-01" },
    nLojas: 1,
    limiteUsd: 2,
    extra: { totalUsd: 0, itens: [], naoMedidos: [] },
    saida: null,
    alarmes: [
      {
        regra: "ritmo",
        motivo: "projecao",
        nivel: "vermelho",
        extraProjetadoUsd: 3,
        limiteUsd: 2,
        diasQueFaltam: 1,
        culpadas: [],
      },
    ],
  };
  assertStringIncludes(formatarResultado(r).corpoDaIssue, "1 dia que falta");
});
caso("adicional: loja, nome, tipo e preço da API", ({ formatarResultado }) => {
  const e = dezembro({
    adicionais: {
      [A]: [
        MICRO,
        {
          tipo: "pitr",
          id: "pitr_7",
          nome: "PITR 7 dias",
          preco: {
            tipo: "fixed",
            intervalo: "monthly",
            valor: 100,
            descricao: "x",
          },
        },
      ],
    },
  });
  const m = formatarResultado(avaliar(e));
  assertStringIncludes(m.titulo, "adicional pago inesperado");
  assertStringIncludes(
    m.corpoDaIssue,
    `A loja ${A} tem um adicional pago fora do esperado: PITR 7 dias, pitr/pitr_7 (US$ 100,00 por mês).`,
  );
});
caso(
  "adicional: preço por hora com casas pequenas e preço ausente",
  ({ formatarResultado }) => {
    const e = dezembro({
      adicionais: {
        [A]: [
          {
            tipo: "x",
            id: "x1",
            nome: "X",
            preco: {
              tipo: "usage",
              intervalo: "hourly",
              valor: 0.01344,
              descricao: "",
            },
          },
          { tipo: "y", id: "y1", nome: "Y", preco: null },
        ],
      },
    });
    const m = formatarResultado(avaliar(e));
    assertStringIncludes(m.corpoDaIssue, "(US$ 0,01344 por hora)");
    assertStringIncludes(m.corpoDaIssue, "(preço não informado pela API)");
  },
);
caso(
  "adicional em várias lojas: o título conta as lojas",
  ({ formatarResultado }) => {
    const e = dezembro({
      refs: [A, B],
      adicionais: {
        [A]: [{ ...MICRO, tipo: "ipv4", id: "ipv4_default", nome: "IPv4" }],
        [B]: [{ ...MICRO, tipo: "ipv4", id: "ipv4_default", nome: "IPv4" }],
      },
    });
    assertEquals(
      formatarResultado(avaliar(e)).titulo,
      "Supabase: adicional pago inesperado em 2 lojas",
    );
  },
);
caso(
  "vigia cego: explica o que falhou, por status, sem dizer que está tudo bem",
  ({ formatarResultado }) => {
    const e = dezembro({
      refs: [A, B],
      falhas: [
        { ref: A, etapa: "logs", status: 401 },
        { ref: B, etapa: "logs", status: 429 },
        { ref: B, etapa: "addons", status: 429 },
        { ref: A, etapa: "addons", status: null },
      ],
    });
    Reflect.deleteProperty(e.estado.dias, "2026-12-10");
    const m = formatarResultado(avaliar(e));
    assertEquals(m.titulo, "Supabase: o vigia de gasto ficou cego");
    assertStringIncludes(m.corpoDaIssue, "NÃO pode garantir que está tudo bem");
    assertStringIncludes(
      m.corpoDaIssue,
      "4 leituras falharam (HTTP 401: 1, HTTP 429: 2, sem resposta: 1).",
    );
    assertStringIncludes(
      m.corpoDaIssue,
      "Faltam os dados de 1 dia: 2026-12-10.",
    );
  },
);
caso(
  "vigia cego: estado ilegível e lista de lojas vazia têm frase própria",
  ({ formatarResultado }) => {
    const ilegivel = formatarResultado(
      avaliar({ ...dezembro(), estado: null }),
    );
    assertStringIncludes(
      ilegivel.corpoDaIssue,
      "histórico do vigia está ilegível",
    );
    assertStringIncludes(
      ilegivel.resumo,
      "| extra estimado do ciclo | não calculado |",
    );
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
    // o status é dado de fora: texto, objeto e número fora de HTTP não passam crus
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
      `${hostis.length + 2} leituras falharam (HTTP 429: 1, HTTP 503: 1, sem resposta: ${hostis.length}).`,
    );
  },
);
caso(
  "ritmo: o texto diz os limites das regras (3 vezes, 14 dias, 10 GB, 3 dias)",
  ({ formatarResultado }) => {
    const e = dezembro({ ultimoDia: { [A]: reg(20 * GB) } });
    const pico = formatarResultado(avaliar(e));
    assertStringIncludes(
      pico.corpoDaIssue,
      "3 vezes a mediana dos 14 dias anteriores (0,0 GB), ou 10 GB no mínimo",
    );
    const projecao = formatarResultado({
      veredito: "vermelho",
      hoje: "2026-11-11",
      ontem: "2026-11-10",
      ciclo: { inicio: "2026-11-01", fim: "2026-12-01" },
      nLojas: 1,
      limiteUsd: 2,
      extra: { totalUsd: 0, itens: [], naoMedidos: [] },
      saida: null,
      alarmes: [
        {
          regra: "ritmo",
          motivo: "projecao",
          nivel: "vermelho",
          extraProjetadoUsd: 3,
          limiteUsd: 2,
          diasQueFaltam: 20,
          culpadas: [],
        },
      ],
    });
    assertStringIncludes(projecao.corpoDaIssue, "uso dos últimos 3 dias");
  },
);
caso(
  "ritmo: os números do texto vêm das constantes das regras, não do texto",
  async (_modulo, arquivo) => {
    // o mesmo módulo, ao lado de um regras.mjs de constantes DIFERENTES
    const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-constantes-" });
    Deno.copyFileSync(arquivo, join(dir, "mensagem.mjs"));
    Deno.writeTextFileSync(
      join(dir, "regras.mjs"),
      "export const BYTES_POR_GB = 1000;\n" +
        "export const LIMITES = Object.freeze({ fatorDoRitmo: 5, pisoDoRitmoGb: 20, diasDaMediana: 7, diasDaProjecao: 2 });\n",
    );
    const { formatarResultado } = await import(
      toFileUrl(join(dir, "mensagem.mjs")).href
    );
    const resultado = (alarme) => ({
      veredito: "vermelho",
      hoje: "2026-11-11",
      ontem: "2026-11-10",
      ciclo: { inicio: "2026-11-01", fim: "2026-12-01" },
      nLojas: 1,
      limiteUsd: 2,
      extra: { totalUsd: 0, itens: [], naoMedidos: [] },
      saida: null,
      alarmes: [alarme],
    });
    const pico = formatarResultado(
      resultado({
        regra: "ritmo",
        motivo: "pico",
        nivel: "vermelho",
        saidaOntemGb: 22,
        medianaGb: 4,
        limiarGb: 20,
        culpadas: [{ ref: A, bytes: 3000 }],
      }),
    );
    assertStringIncludes(
      pico.corpoDaIssue,
      "5 vezes a mediana dos 7 dias anteriores (4,0 GB), ou 20 GB no mínimo",
    );
    assertStringIncludes(pico.corpoDaIssue, `${A} (3,0 GB)`);
    const projecao = formatarResultado(
      resultado({
        regra: "ritmo",
        motivo: "projecao",
        nivel: "vermelho",
        extraProjetadoUsd: 3,
        limiteUsd: 2,
        diasQueFaltam: 20,
        culpadas: [],
      }),
    );
    assertStringIncludes(projecao.corpoDaIssue, "uso dos últimos 2 dias");
  },
);
caso(
  "vigia cego: saída sem bytes tem frase própria e não é contada como leitura que falhou",
  ({ formatarResultado }) => {
    const sozinha = formatarResultado(
      avaliar(
        dezembro({
          falhas: [{ ref: null, etapa: "saida-sem-bytes", status: null }],
        }),
      ),
    );
    assertStringIncludes(sozinha.corpoDaIssue, "0 bytes de saída de dados");
    assertNotMatch(sozinha.corpoDaIssue, /leitura(s)? falh/);
    const junto = formatarResultado(
      avaliar(
        dezembro({
          falhas: [
            { ref: A, etapa: "logs", status: 401 },
            { ref: null, etapa: "saida-sem-bytes", status: null },
          ],
        }),
      ),
    );
    assertStringIncludes(junto.corpoDaIssue, "1 leitura falhou (HTTP 401: 1).");
    assertStringIncludes(junto.corpoDaIssue, "0 bytes de saída de dados");
  },
);
caso(
  "vigia cego: a coleta que não rodou diz o motivo por frase fixa, nunca texto de fora",
  ({ formatarResultado }) => {
    const cego = (motivo) => ({
      veredito: "vermelho",
      hoje: "2026-12-15",
      ontem: "2026-12-14",
      ciclo: { inicio: "2026-12-01", fim: "2027-01-01" },
      nLojas: 0,
      limiteUsd: 0,
      extra: null,
      saida: null,
      alarmes: [
        {
          regra: "cego",
          nivel: "vermelho",
          motivos: [{ tipo: "coleta-falhou", motivo }],
        },
      ],
    });
    const semToken = formatarResultado(cego("sem-token"));
    assertEquals(semToken.titulo, "Supabase: o vigia de gasto ficou cego");
    assertStringIncludes(semToken.corpoDaIssue, "SUPABASE_ACCESS_TOKEN_VIGIA");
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
caso(
  "prioridade do título: dinheiro, depois ritmo, depois adicional, depois cego",
  ({ formatarResultado }) => {
    const todos = dezembro({
      ultimoDia: { [A]: reg(30 * GB, 0, funcoesParaUsd(5)) },
      adicionais: {
        [A]: [{ ...MICRO, tipo: "ipv4", id: "ipv4_default", nome: "IPv4" }],
      },
      falhas: [{ ref: A, etapa: "logs", status: 503 }],
    });
    const m = formatarResultado(avaliar(todos));
    assertStringIncludes(m.titulo, "gasto extra estimado");
    // o corpo traz todos os assuntos, na mesma ordem do título
    const i = (t) => m.corpoDaIssue.indexOf(t);
    assert(i("extra estimado deste ciclo") >= 0);
    assert(i("extra estimado deste ciclo") < i("A saída de dados"));
    assert(i("A saída de dados") < i("adicional pago fora do esperado"));
    assert(i("adicional pago fora do esperado") < i("NÃO pode garantir"));
    // sem o dinheiro, o ritmo vira o título
    const semDinheiro = dezembro({
      ultimoDia: { [A]: reg(30 * GB) },
      adicionais: {
        [A]: [{ ...MICRO, tipo: "ipv4", id: "ipv4_default", nome: "IPv4" }],
      },
    });
    assertStringIncludes(
      formatarResultado(avaliar(semDinheiro)).titulo,
      "saída de dados de ontem",
    );
  },
);

// ---------- texto que vem da API ----------

caso(
  "texto da API: menção, HTML, crase, barra vertical e linha nova não passam",
  ({ formatarResultado }) => {
    const sujo =
      "@dono <img src=x onerror=1> `rm` | **x**\n::error::falso [l](http://x)";
    const e = dezembro({
      adicionais: {
        [A]: [
          {
            tipo: "pitr",
            id: "id|ruim",
            nome: sujo,
            preco: {
              tipo: "fixed",
              intervalo: "monthly",
              valor: 1,
              descricao: sujo,
            },
          },
        ],
      },
    });
    const m = formatarResultado(avaliar(e));
    for (const saida of [m.corpoDaIssue, m.resumo, m.titulo]) {
      assertNotMatch(saida, /@dono/, "menção");
      assertNotMatch(saida, /<img|onerror=1>/, "HTML");
      assertNotMatch(saida, /`rm`/, "crase");
      assertNotMatch(saida, /id\|ruim/, "barra vertical");
      assertNotMatch(saida, /\*\*x\*\*/, "negrito");
      assertNotMatch(saida, /\[l\]\(http/, "link");
    }
    assertNotMatch(
      m.corpoDaIssue,
      /^::error::/m,
      "comando de workflow no começo de linha",
    );
    assertNotMatch(m.titulo, /\n/);
  },
);
caso("texto da API: o tamanho é limitado", ({ formatarResultado }) => {
  const e = dezembro({
    adicionais: {
      [A]: [{ tipo: "pitr", id: "x", nome: "n".repeat(5000), preco: null }],
    },
  });
  const m = formatarResultado(avaliar(e));
  assert(m.corpoDaIssue.length < 3000, `corpo de ${m.corpoDaIssue.length}`);
});
caso(
  "rótulos: o chamador pode mostrar outro nome que o ref (e ele também é limpo)",
  ({ formatarResultado }) => {
    const r = avaliar(
      dezembro({ ultimoDia: { [A]: reg(5 * GB, 0, funcoesParaUsd(5)) } }),
    );
    const m = formatarResultado(r, { rotulos: { [A]: "Loja Um @todos" } });
    assertStringIncludes(m.corpoDaIssue, "Loja Um ?todos (5,0 GB)");
    assertNotMatch(m.corpoDaIssue, new RegExp(A));
  },
);

// ---------- tamanho e forma ----------

caso("300 lojas com adicional cabem numa issue", ({ formatarResultado }) => {
  const letra = (n) => String.fromCharCode(97 + n);
  const refs = Array.from(
    { length: 300 },
    (_, i) =>
      `${"a".repeat(17)}${letra(Math.floor(i / 676) % 26)}${letra(Math.floor(i / 26) % 26)}${letra(i % 26)}`,
  );
  const adicionais = Object.fromEntries(
    refs.map((r) => [
      r,
      [
        {
          ...MICRO,
          tipo: "pitr",
          id: "pitr_7",
          nome: "PITR 7 dias",
          preco: {
            tipo: "fixed",
            intervalo: "monthly",
            valor: 100,
            descricao: "x",
          },
        },
      ],
    ]),
  );
  const m = formatarResultado(avaliar(dezembro({ refs, adicionais })));
  assert(m.corpoDaIssue.length < 20_000, `corpo de ${m.corpoDaIssue.length}`);
  assertEquals(m.titulo, "Supabase: adicional pago inesperado em 300 lojas");
  assertStringIncludes(
    m.corpoDaIssue,
    "E mais 290 adicional(is) pago(s) inesperado(s) em outras lojas.",
  );
  const mostrados =
    m.corpoDaIssue.split("tem um adicional pago fora do esperado").length - 1;
  assertEquals(mostrados, 10);
});
caso(
  "listas de lojas no vigia cego são cortadas em 5",
  ({ formatarResultado }) => {
    const refs = "abcdefgh".split("").map((c) => c.repeat(20));
    const e = dezembro({ refs });
    for (const r of refs) delete e.estado.dias["2026-12-31"].lojas[r];
    const m = formatarResultado(avaliar(e));
    assertStringIncludes(
      m.corpoDaIssue,
      "8 lojas ficaram sem registro de ontem: ",
    );
    assertStringIncludes(m.corpoDaIssue, "e mais 3.");
  },
);
caso(
  "nunca sai undefined, NaN nem [object Object]",
  ({ formatarResultado }) => {
    const cenarios = [
      dezembro(),
      dezembro({ ultimoDia: { [A]: reg(0, 0, funcoesParaUsd(1.5)) } }),
      dezembro({ ultimoDia: { [A]: reg(30 * GB, 0, funcoesParaUsd(5)) } }),
      dezembro({ falhas: [{ ref: A, etapa: "logs", status: 503 }] }),
      dezembro({ adicionais: { [A]: [{ tipo: "x", id: "y" }] } }),
      { ...dezembro(), estado: "ruim" },
      { ...dezembro(), projetos: [], adicionais: {} },
    ];
    for (const c of cenarios) {
      const m = formatarResultado(avaliar(c));
      for (const texto of [m.titulo, m.resumo, m.corpoDaIssue ?? ""]) {
        assertNotMatch(texto, /undefined|NaN|\[object|null/);
      }
    }
  },
);
caso(
  "o resumo avisa que a estimativa é um piso e lista o que não mediu",
  ({ formatarResultado }) => {
    const m = formatarResultado(avaliar(dezembro()));
    assertStringIncludes(m.resumo, "A estimativa é um piso");
    assertStringIncludes(m.resumo, "usuariosAtivos, storage, disco");
  },
);
caso("não altera o resultado que recebeu", ({ formatarResultado }) => {
  const r = avaliar(
    dezembro({ ultimoDia: { [A]: reg(30 * GB, 0, funcoesParaUsd(5)) } }),
  );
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
  Deno.test(`vigia de gasto, mensagem: ${nome}`, SEM_SANITIZAR, () =>
    fn(real, MODULO),
  );
}

// ---------- mutantes ----------

const fonte = () => Deno.readTextFileSync(MODULO);

async function carregarMutante(velho: string, novo: string, nome: string) {
  const src = fonte();
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  const dir = Deno.makeTempDirSync({ prefix: "vigia-gasto-mensagem-mutante-" });
  const arq = join(dir, "mensagem.mjs");
  Deno.writeTextFileSync(arq, src.replace(velho, novo));
  // a mensagem importa as constantes das regras: o mutante precisa do vizinho
  Deno.copyFileSync(REGRAS, join(dir, "regras.mjs"));
  return { modulo: await import(toFileUrl(arq).href), arq };
}

/** [nome, trecho original, trecho mutado, caso que TEM de reprovar] */
const MUTANTES: Array<[string, string, string, string]> = [
  [
    "texto da API sem limpeza",
    '.replace(/[^\\p{L}\\p{N} ._()+/,-]/gu, "?")',
    "",
    "texto da API: menção, HTML, crase, barra vertical e linha nova não passam",
  ],
  [
    "texto da API sem corte de tamanho",
    ".slice(0, TAMANHO_DO_TEXTO)",
    "",
    "texto da API: o tamanho é limitado",
  ],
  [
    "issue também para o amarelo",
    'veredito === "vermelho"\n      ? [',
    'veredito !== "verde"\n      ? [',
    "amarelo: aparece no resumo, e NÃO gera issue (sem e-mail)",
  ],
  [
    "lista de adicionais sem corte (10 vira 1000)",
    "const MAXIMO_DE_ADICIONAIS = 10;",
    "const MAXIMO_DE_ADICIONAIS = 1000;",
    "300 lojas com adicional cabem numa issue",
  ],
  [
    "lista de lojas corta em 6 em vez de 5",
    "const MAXIMO_NA_LISTA = 5;",
    "const MAXIMO_NA_LISTA = 6;",
    "listas de lojas no vigia cego são cortadas em 5",
  ],
  [
    "vírgula decimal virou ponto",
    "`,${decimal}`",
    "`.${decimal}`",
    "números: dólar e GB no formato brasileiro",
  ],
  [
    "ordem de prioridade invertida",
    'const ORDEM = ["dinheiro", "ritmo", "adicional", "cego"];',
    'const ORDEM = ["cego", "adicional", "ritmo", "dinheiro"];',
    "prioridade do título: dinheiro, depois ritmo, depois adicional, depois cego",
  ],
  [
    "singular virou plural",
    "`${n} ${n === 1 ? um : varios}`",
    "`${n} ${varios}`",
    "uma loja: 'loja' no singular",
  ],
  [
    "status da API entra cru",
    "return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;",
    "return valor;",
    "vigia cego: o status vindo da API entra limpo (número de HTTP ou 'sem resposta')",
  ],
  [
    "status fora de HTTP aceito (só inteiro)",
    "Number.isInteger(n) && n >= 100 && n <= 599",
    "Number.isFinite(n) && n >= 100 && n <= 99999",
    "vigia cego: o status vindo da API entra limpo (número de HTTP ou 'sem resposta')",
  ],
  [
    "o texto fixa '3 vezes' à mão",
    "${enxuto(LIMITES.fatorDoRitmo)} vezes",
    "3 vezes",
    "ritmo: os números do texto vêm das constantes das regras, não do texto",
  ],
  [
    "o texto fixa '14 dias' à mão",
    "${enxuto(LIMITES.diasDaMediana)} dias anteriores",
    "14 dias anteriores",
    "ritmo: os números do texto vêm das constantes das regras, não do texto",
  ],
  [
    "o texto fixa '10 GB' à mão",
    "${enxuto(LIMITES.pisoDoRitmoGb)} GB no mínimo",
    "10 GB no mínimo",
    "ritmo: os números do texto vêm das constantes das regras, não do texto",
  ],
  [
    "o texto fixa 'últimos 3 dias' à mão",
    "últimos ${enxuto(LIMITES.diasDaProjecao)} dias",
    "últimos 3 dias",
    "ritmo: os números do texto vêm das constantes das regras, não do texto",
  ],
  [
    "o GB usa 1e9 à mão",
    "bytes / BYTES_POR_GB",
    "bytes / 1e9",
    "ritmo: os números do texto vêm das constantes das regras, não do texto",
  ],
  [
    "saída sem bytes volta a ser contada como leitura que falhou",
    "todas.filter((f) => !temFraseDaEtapa(f))",
    "todas",
    "vigia cego: saída sem bytes tem frase própria e não é contada como leitura que falhou",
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
      assert(
        CASOS.some(([n]) => n === casoQueDeveCair),
        `o caso "${casoQueDeveCair}" não existe`,
      );
      const { modulo, arq } = await carregarMutante(velho, novo, nome);
      const falhou = [];
      for (const [n, fn] of CASOS) {
        try {
          await fn(modulo, arq);
        } catch {
          falhou.push(n);
        }
      }
      assert(
        falhou.includes(casoQueDeveCair),
        `o caso "${casoQueDeveCair}" deixou o mutante "${nome}" passar (caiu em: ${falhou.join(" | ") || "nenhum"})`,
      );
    },
  );
}
