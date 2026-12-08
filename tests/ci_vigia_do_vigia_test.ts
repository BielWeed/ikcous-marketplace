// @ts-nocheck
/**
 * O "vigia do vigia" (01/12/2026): um workflow diário que fica VERMELHO — e aí
 * o GitHub manda e-mail de Actions falhas — quando o vigia do app de gestão
 * (que confere as lojas a cada hora) está parado, ou quando o aviso ao celular
 * do dono está quebrado.
 *
 *   (a) a decisão (`scripts/ci/vigia-do-vigia.mjs`, função `decidir`): idade da
 *       última rodada (`ultimaRodadaHaSegundos`) > 7200 s = vermelho (7200 exato
 *       ainda é verde); `aviso` (TEXTO): "falhando" = vermelho, "ligado" = verde,
 *       "sem_chaves" = verde (o dono ainda não armou o aviso); "sem_inscricao" =
 *       verde SÓ se o dono nunca armou o aviso, e VERMELHO quando a variável
 *       `GESTAO_AVISO_ARMADO` diz que ele já armou (celular trocado ou app
 *       limpo: o serviço de push devolve 404/410, a gestão apaga a inscrição e
 *       o estado volta a "sem_inscricao" sem nenhum alerta chegar mais);
 *       qualquer resposta ilegível = vermelho (falha FECHADA); URL não
 *       configurada = verde "desligado";
 *   (b) o workflow: cron diário, 2 min, sem segredo, sem environment,
 *       permissões mínimas, a URL só por `env:` (nunca dentro do script), curl
 *       com `--fail` e `--max-time 20`, e nada no `run:` que imprima a URL (o
 *       cabeçalho `env:` do passo é impresso pelo GitHub: ver o workflow);
 *   (c) o fio de ponta a ponta: o bloco `run:` REAL rodado em bash, sem rede
 *       (URL vazia = verde; endereço que recusa conexão = vermelho).
 *
 * MUTANTES: a mesma bateria que julga o script de verdade roda sobre cópias com
 * um defeito plantado (`>` virou `>=`; "quebrado"/"falhando" ignorado; resposta
 * ilegível tratada como verde) e TEM de reprovar cada uma.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertMatch,
  assertNotMatch,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const SCRIPT = join(RAIZ, "scripts/ci/vigia-do-vigia.mjs");
const WORKFLOW = join(RAIZ, ".github/workflows/vigia-do-vigia.yml");
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };

/** O corpo REAL de GET /api/saude-publica do app de gestão (avisos.mjs, obterSaudePublica). */
const corpo = (ultimaRodadaHaSegundos: unknown, aviso: unknown) =>
  JSON.stringify({ ultimaRodadaHaSegundos, aviso });
const LIGADO = "ligado";

/** A bateria que julga QUALQUER implementação de `decidir`. Lança se errar. */
function bateria(decidir: (e: unknown) => { veredito: string; frase: string }) {
  const com = (c: string | null, urlConfigurada = true, avisoArmado = false) =>
    decidir({ urlConfigurada, corpo: c, avisoArmado });
  const quer = (
    r: { veredito: string; frase: string },
    veredito: string,
    nome: string,
  ) => {
    assertEquals(r.veredito, veredito, `${nome}: ${JSON.stringify(r)}`);
    assert(r.frase.length > 10, `${nome}: frase vazia`);
    assertNotMatch(
      r.frase,
      /https?:|\/\/|undefined|\[object/,
      `${nome}: frase suja`,
    );
  };

  // URL não configurada: verde, e diz por quê (não é vermelho antes de ligar).
  const desligado = com(null, false);
  quer(desligado, "desligado", "url vazia");
  assertStringIncludes(desligado.frase, "GESTAO_URL_PUBLICA");
  assertStringIncludes(desligado.frase, "desligado");

  // O corpo literal que o app de gestão publicado devolve hoje (medido 02/12/2026).
  quer(
    com('{"ultimaRodadaHaSegundos":144,"aviso":"sem_chaves"}'),
    "verde",
    "corpo real publicado",
  );

  // A idade da última rodada: o limite é 7200 s e só o que PASSA dele reprova.
  quer(com(corpo(0, LIGADO)), "verde", "idade 0");
  quer(com(corpo(7199, LIGADO)), "verde", "idade 7199");
  quer(com(corpo(7200, LIGADO)), "verde", "idade 7200 exata");
  const parado = com(corpo(7201, LIGADO));
  quer(parado, "vermelho", "idade 7201");
  assertStringIncludes(parado.frase, "vigia");
  quer(com(corpo(99999, LIGADO)), "vermelho", "idade enorme");
  quer(com(corpo(99999, "sem_chaves")), "vermelho", "idade enorme sem chaves");

  // O aviso ao celular: `aviso` é TEXTO (ligado | falhando | sem_chaves | sem_inscricao).
  quer(com(corpo(60, "ligado")), "verde", "aviso ligado");
  const quebrado = com(corpo(60, "falhando"));
  quer(quebrado, "vermelho", "aviso falhando");
  assertStringIncludes(quebrado.frase, "aviso");
  quer(com(corpo(60, " Falhando ")), "vermelho", "falhando com caixa/espaço");
  // Ainda não armado pelo dono: não é queda do vigia, não é vermelho.
  quer(com(corpo(144, "sem_chaves")), "verde", "aviso sem chaves");
  quer(com(corpo(144, "sem_inscricao")), "verde", "aviso sem inscrição");
  // Nunca armado (avisoArmado ausente/falso) continua verde e diz como armar.
  const nuncaArmado = com(corpo(144, "sem_inscricao"), true, false);
  quer(nuncaArmado, "verde", "sem inscrição, nunca armado");
  assertStringIncludes(nuncaArmado.frase, "GESTAO_AVISO_ARMADO");
  // JÁ armado e a inscrição sumiu: o celular do dono não recebe mais nada.
  const perdido = com(corpo(144, "sem_inscricao"), true, true);
  quer(perdido, "vermelho", "sem inscrição, mas já armado");
  assertStringIncludes(perdido.frase, "celular");
  assertStringIncludes(perdido.frase, "avisos");
  assertStringIncludes(perdido.frase, "painel da gestão");
  quer(
    com(corpo(144, " Sem_Inscricao "), true, true),
    "vermelho",
    "sem inscrição já armado, com caixa/espaço",
  );
  // "Armado" só muda o sem_inscricao: os outros estados seguem iguais.
  quer(com(corpo(144, "ligado"), true, true), "verde", "ligado e armado");
  quer(
    com(corpo(144, "sem_chaves"), true, true),
    "verde",
    "sem chaves e armado",
  );
  quer(com(corpo(60, "falhando"), true, true), "vermelho", "falhando e armado");
  quer(com(corpo(9000, "ligado"), true, true), "vermelho", "parado e armado");
  const armadoSemUrl = com(null, false, true);
  quer(armadoSemUrl, "desligado", "armado mas sem URL");
  // Sem inscrição + vigia parado: a frase cita os dois.
  const duplo = com(corpo(9000, "sem_inscricao"), true, true);
  quer(duplo, "vermelho", "sem inscrição armado e vigia parado");
  assertStringIncludes(duplo.frase, "parado");
  assertStringIncludes(duplo.frase, "celular");
  // Os dois problemas juntos: a frase cita os dois.
  const ambos = com(corpo(9000, "falhando"));
  quer(ambos, "vermelho", "os dois problemas");
  assertStringIncludes(ambos.frase, "vigia");
  assertStringIncludes(ambos.frase, "aviso");

  // Tolerância: campo a mais não derruba (o contrato ainda está nascendo).
  quer(
    com(
      JSON.stringify({
        ultimaRodadaHaSegundos: 5,
        aviso: "ligado",
        extra: 1,
      }),
    ),
    "verde",
    "campos extras",
  );

  // Falha FECHADA: o que não dá para ler nunca é verde.
  const ilegiveis: Array<[string, string | null]> = [
    ["sem resposta (curl falhou)", null],
    ["corpo vazio", ""],
    ["só espaços", "   \n"],
    ["JSON torto", '{ "ultimaRodadaHaSegundos": '],
    ["não é JSON", "<html>502 Bad Gateway</html>"],
    ["null", "null"],
    ["lista", "[]"],
    ["número", "42"],
    ["texto", '"ok"'],
    ["sem a idade (campo faltando)", JSON.stringify({ aviso: LIGADO })],
    ["idade nula (o vigia nunca rodou)", corpo(null, LIGADO)],
    ["idade em texto", corpo("10", LIGADO)],
    ["idade negativa", corpo(-5, LIGADO)],
    [
      "idade fora da escala",
      '{"ultimaRodadaHaSegundos":1e999,"aviso":"ligado"}',
    ],
    [
      "formato antigo inventado",
      JSON.stringify({ vigia: { idadeSegundos: 5 }, aviso: { estado: "ok" } }),
    ],
    [
      "sem aviso (campo faltando)",
      JSON.stringify({ ultimaRodadaHaSegundos: 5 }),
    ],
    ["aviso nulo", corpo(5, null)],
    ["aviso desconhecido", corpo(5, "talvez")],
    ["aviso com nome herdado do Object", corpo(5, "constructor")],
    ["aviso não é texto", corpo(5, 1)],
    ["aviso é objeto", corpo(5, { estado: "ligado" })],
  ];
  for (const [nome, c] of ilegiveis)
    quer(com(c), "vermelho", `ilegível: ${nome}`);
}

// ---------- (a) a decisão ----------

Deno.test("vigia-do-vigia: a decisão passa na bateria inteira", async () => {
  const { decidir, LIMITE_IDADE_SEGUNDOS } = await import(
    toFileUrl(SCRIPT).href
  );
  assertEquals(LIMITE_IDADE_SEGUNDOS, 7200);
  bateria(decidir);
});

// ---------- (a-bis) o vigia de gasto rodou nas últimas 36 h? ----------

const AGORA = Date.parse("2026-12-16T12:00:00Z");
const horasAtras = (h: number) => new Date(AGORA - h * 3_600_000).toISOString();
const rodadas = (...datas: string[]) =>
  JSON.stringify(datas.map((createdAt) => ({ createdAt })));

/** A bateria que julga QUALQUER implementação de `decidirGasto`. Lança se errar. */
function bateriaGasto(
  decidirGasto: (e: unknown) => { veredito: string; frase: string },
) {
  const com = (c: string | null) => decidirGasto({ corpo: c, agora: AGORA });
  const quer = (
    r: { veredito: string; frase: string },
    veredito: string,
    nome: string,
  ) => {
    assertEquals(r.veredito, veredito, `${nome}: ${JSON.stringify(r)}`);
    assert(r.frase.length > 10, `${nome}: frase vazia`);
    assertNotMatch(r.frase, /https?:|\/\/|undefined|\[object|NaN/, nome);
  };
  // O limite é 36 h e só o que PASSA dele reprova (36 h exatas ainda é verde).
  quer(com(rodadas(horasAtras(0))), "verde", "agora");
  quer(com(rodadas(horasAtras(10))), "verde", "10 h");
  quer(com(rodadas(horasAtras(35.99))), "verde", "35,99 h");
  quer(com(rodadas(horasAtras(36))), "verde", "36 h exatas");
  const parado = com(rodadas(horasAtras(36.01)));
  quer(parado, "vermelho", "36,01 h");
  assertStringIncludes(parado.frase, "vigia de gasto");
  assertStringIncludes(parado.frase, "parado");
  quer(com(rodadas(horasAtras(500))), "vermelho", "500 h");
  // várias rodadas: vale a mais recente, em qualquer ordem
  quer(com(rodadas(horasAtras(100), horasAtras(5))), "verde", "recente depois");
  quer(com(rodadas(horasAtras(5), horasAtras(100))), "verde", "recente antes");
  // relógio um pouco adiantado não derruba; data no futuro de verdade é ilegível
  quer(com(rodadas(horasAtras(-0.5))), "verde", "30 min no futuro");
  quer(com(rodadas(horasAtras(-5))), "vermelho", "5 h no futuro");
  // nunca teve rodada bem-sucedida: vermelho, e diz isso
  const nunca = com("[]");
  quer(nunca, "vermelho", "lista vazia");
  assertStringIncludes(nunca.frase, "nunca teve");
  // falha FECHADA: o que não dá para ler nunca é verde
  const ilegiveis: Array<[string, string | null]> = [
    ["sem resposta (o gh falhou)", null],
    ["corpo vazio", ""],
    ["JSON torto", "[{ "],
    ["não é lista", "{}"],
    ["null", "null"],
    ["número", "42"],
    ["item sem data", "[{}]"],
    ["data nula", JSON.stringify([{ createdAt: null }])],
    ["data em número", JSON.stringify([{ createdAt: 1765886400 }])],
    ["data que não é data", JSON.stringify([{ createdAt: "ontem" }])],
    ["item que não é objeto", JSON.stringify(["2026-12-16T11:00:00Z"])],
    [
      "uma boa e uma torta",
      JSON.stringify([{ createdAt: horasAtras(1) }, { createdAt: "x" }]),
    ],
  ];
  for (const [nome, c] of ilegiveis)
    quer(com(c), "vermelho", `ilegível: ${nome}`);
  // sem resposta do gh tem a sua própria frase (não é "lista ilegível")
  assertStringIncludes(com(null).frase, "não respondeu");
}

Deno.test("vigia-do-vigia: o vigia de gasto parado há mais de 36 h é vermelho", async () => {
  const { decidirGasto, LIMITE_GASTO_SEGUNDOS } = await import(
    toFileUrl(SCRIPT).href
  );
  assertEquals(LIMITE_GASTO_SEGUNDOS, 36 * 3600);
  bateriaGasto(decidirGasto);
});

// ---------- mutantes ----------

const fonte = () => Deno.readTextFileSync(SCRIPT);

async function carregarMutante(velho: string, novo: string, nome: string) {
  const src = fonte();
  assertEquals(
    src.split(velho).length - 1,
    1,
    `${nome}: o trecho a mutar tem de existir uma única vez`,
  );
  const dir = Deno.makeTempDirSync({ prefix: "vigia-mutante-" });
  const arq = join(dir, "vigia-do-vigia.mjs");
  Deno.writeTextFileSync(arq, src.replace(velho, novo));
  return (await import(toFileUrl(arq).href)).decidir;
}

const MUTANTES: Array<[string, string, string]> = [
  [
    "sem_inscricao já armado deixa de ser vermelho",
    'estado === "sem_aparelho" && avisoArmado',
    'estado === "sem_aparelho" && false',
  ],
  [
    "sem_inscricao passa a ser vermelho mesmo sem ter sido armado",
    'estado === "sem_aparelho" && avisoArmado',
    'estado === "sem_aparelho"',
  ],
  [
    "`>` virou `>=` (7200 exato passaria a ser vermelho)",
    "idade > LIMITE_IDADE_SEGUNDOS",
    "idade >= LIMITE_IDADE_SEGUNDOS",
  ],
  [
    'aviso "quebrado" ignorado',
    'estado === "quebrado"',
    'estado === "__nunca__"',
  ],
  [
    'aviso "falhando" deixa de contar como quebrado',
    '["falhando", "quebrado"]',
    '["falhando", "ok"]',
  ],
  [
    'aviso "sem_chaves" passa a contar como quebrado',
    '["sem_chaves", "desligado"]',
    '["sem_chaves", "quebrado"]',
  ],
  [
    "resposta ilegível tratada como verde",
    "const ilegivel = (motivo) =>\n  vermelho(",
    "const ilegivel = (motivo) =>\n  verde(",
  ],
];

const MUTANTES_DO_GASTO: Array<[string, string, string]> = [
  [
    "gasto: `>` virou `>=` (36 h exatas passariam a ser vermelho)",
    "idade > LIMITE_GASTO_SEGUNDOS",
    "idade >= LIMITE_GASTO_SEGUNDOS",
  ],
  [
    "gasto: lista vazia (nunca rodou) tratada como verde",
    "if (rodadas.length === 0) {",
    "if (false) {",
  ],
  [
    "gasto: sem resposta do gh tratada como verde",
    'if (typeof corpo !== "string") {',
    "if (false) {",
  ],
  [
    "gasto: vale a rodada mais ANTIGA e não a mais recente",
    "const recente = Math.max(...datas);",
    "const recente = Math.min(...datas);",
  ],
  [
    "gasto: data torta ignorada em vez de vermelho",
    "if (!Number.isFinite(ms)) return ilegivelGasto();",
    "if (!Number.isFinite(ms)) continue;",
  ],
  [
    "gasto: data no futuro aceita",
    "if (idade < -TOLERANCIA_DE_RELOGIO_SEGUNDOS) return ilegivelGasto();",
    "",
  ],
];

for (const [nome, velho, novo] of MUTANTES_DO_GASTO) {
  Deno.test(
    `vigia-do-vigia: mutante reprovado — ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const src = fonte();
      assertEquals(
        src.split(velho).length - 1,
        1,
        `${nome}: o trecho a mutar tem de existir uma única vez`,
      );
      const dir = Deno.makeTempDirSync({ prefix: "vigia-mutante-gasto-" });
      const arq = join(dir, "vigia-do-vigia.mjs");
      Deno.writeTextFileSync(arq, src.replace(velho, novo));
      const { decidirGasto } = await import(toFileUrl(arq).href);
      let reprovou = false;
      try {
        bateriaGasto(decidirGasto);
      } catch {
        reprovou = true;
      }
      assert(reprovou, `a bateria deixou o mutante passar: ${nome}`);
    },
  );
}

// ---------- a variável do dono ----------

Deno.test("vigia-do-vigia: GESTAO_AVISO_ARMADO — vazio = não armado; qualquer outra coisa liga, menos 0/false/nao", async () => {
  const { lerAvisoArmado } = await import(toFileUrl(SCRIPT).href);
  for (const v of [
    undefined,
    "",
    "   ",
    "0",
    "false",
    "FALSE",
    "nao",
    "não",
    "no",
  ])
    assertEquals(lerAvisoArmado(v), false, `valor ${JSON.stringify(v)}`);
  for (const v of ["1", "true", "sim", "SIM", " 1 ", "armado"])
    assertEquals(lerAvisoArmado(v), true, `valor ${JSON.stringify(v)}`);
});

for (const [nome, velho, novo] of MUTANTES) {
  Deno.test(
    `vigia-do-vigia: mutante reprovado — ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const decidirMutante = await carregarMutante(velho, novo, nome);
      let reprovou = false;
      try {
        bateria(decidirMutante);
      } catch {
        reprovou = true;
      }
      assert(reprovou, `a bateria deixou o mutante passar: ${nome}`);
    },
  );
}

// ---------- (b) o workflow ----------

const BRUTO = () => Deno.readTextFileSync(WORKFLOW);
const wf = () => parse(BRUTO());
const semComentarios = (t: string) =>
  t
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
const passos = () => Object.values(wf().jobs)[0].steps;
const blocoRun = () =>
  passos().find(
    (p) => typeof p.run === "string" && p.run.includes("vigia-do-vigia.mjs"),
  ).run;

Deno.test("vigia-do-vigia: dispara todo dia às 12:00 UTC e à mão, e em mais nada", () => {
  const w = wf();
  const gatilhos = w.on ?? w[true];
  assertEquals(Object.keys(gatilhos).sort(), ["schedule", "workflow_dispatch"]);
  assertEquals(gatilhos.schedule, [{ cron: "0 12 * * *" }]);
});

Deno.test("vigia-do-vigia: um job só, leve, com nome estável e prazo de 2 min", () => {
  const w = wf();
  const ids = Object.keys(w.jobs);
  assertEquals(ids, ["vigiar"]);
  const job = w.jobs.vigiar;
  assertEquals(job.name, "Vigia do vigia");
  assertEquals(job["runs-on"], "ubuntu-latest");
  assertEquals(job["timeout-minutes"], 2);
});

Deno.test("vigia-do-vigia: sem segredo, sem environment, permissões mínimas", () => {
  const bruto = BRUTO();
  assertNotMatch(bruto, /secrets\./);
  assertNotMatch(bruto, /^\s*environment\s*:/m);
  assertNotMatch(bruto, /id-token|write/);
  const w = wf();
  // `actions: read` é para o passo do vigia de gasto listar as rodadas do outro
  // workflow (só leitura); nada de escrita.
  assertEquals(w.permissions, { contents: "read", actions: "read" });
  assertEquals(w.jobs.vigiar.permissions, undefined);
  const co = passos().find((p) =>
    String(p.uses ?? "").startsWith("actions/checkout@"),
  );
  assert(co, "o script mora no repositório: precisa do checkout");
  assertEquals(co.with["persist-credentials"], false);
});

Deno.test("vigia-do-vigia: a URL entra só por env:, nunca dentro do script", () => {
  const util = semComentarios(BRUTO());
  const usos = util.match(/\$\{\{[^}]*\}\}/g) ?? [];
  // a URL e o "armado" da gestão, o `always()` do passo do gasto e o
  // token/repositório/ramo padrão do próprio run
  assertEquals(usos, [
    "${{ vars.GESTAO_URL_PUBLICA }}",
    "${{ vars.GESTAO_AVISO_ARMADO }}",
    "${{ always() }}",
    "${{ github.token }}",
    "${{ github.repository }}",
    "${{ github.event.repository.default_branch }}",
  ]);
  const armado = passos().find((p) => p.env?.GESTAO_AVISO_ARMADO !== undefined);
  assert(armado, "o passo tem de receber GESTAO_AVISO_ARMADO por env:");
  assertEquals(
    armado.env.GESTAO_AVISO_ARMADO,
    "${{ vars.GESTAO_AVISO_ARMADO }}",
  );
  const passo = passos().find((p) => p.env?.GESTAO_URL_PUBLICA !== undefined);
  assert(passo, "algum passo tem de receber a URL por env:");
  assertEquals(passo.env.GESTAO_URL_PUBLICA, "${{ vars.GESTAO_URL_PUBLICA }}");
  for (const p of passos()) if (p.run) assertNotMatch(p.run, /\$\{\{/);
});

Deno.test("vigia-do-vigia: curl falha em erro HTTP, tem prazo e o run: não imprime a URL", () => {
  const run = blocoRun();
  assertMatch(run, /curl\b[^\n]*--fail\b/);
  assertMatch(run, /--max-time 20\b/);
  assertMatch(run, /--proto '=https'/);
  assertNotMatch(run, /--show-error|--verbose|\bcurl\b[^\n]*\s-v\b|set -x/);
  assertNotMatch(run, /\b(echo|printf)\b[^\n]*GESTAO_URL_PUBLICA/);
  assertStringIncludes(run, "node scripts/ci/vigia-do-vigia.mjs");
});

// ---------- (c) o fio de ponta a ponta ----------

async function rodarBloco(url: string) {
  const temp = Deno.makeTempDirSync({ prefix: "vigia-run-" });
  const resumo = join(temp, "resumo.md");
  Deno.writeTextFileSync(resumo, "");
  const r = await new Deno.Command("bash", {
    args: ["-eo", "pipefail", "-c", blocoRun()],
    cwd: RAIZ,
    clearEnv: true,
    env: {
      PATH: Deno.env.get("PATH") ?? "",
      SystemRoot: Deno.env.get("SystemRoot") ?? "",
      RUNNER_TEMP: temp,
      GITHUB_STEP_SUMMARY: resumo,
      GESTAO_URL_PUBLICA: url,
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  return {
    codigo: r.code,
    saida: dec.decode(r.stdout) + dec.decode(r.stderr),
    resumo: Deno.readTextFileSync(resumo),
  };
}

Deno.test(
  "vigia-do-vigia: URL vazia = verde, 'desligado', sem rede",
  SEM_SANITIZAR,
  async () => {
    for (const url of ["", "   "]) {
      const r = await rodarBloco(url);
      assertEquals(r.codigo, 0, r.saida);
      assertStringIncludes(
        r.saida,
        "vigia-do-vigia desligado: falta GESTAO_URL_PUBLICA",
      );
      assertStringIncludes(r.resumo, "desligado");
    }
  },
);

Deno.test(
  "vigia-do-vigia: gestão fora do ar = vermelho, sem vazar a URL",
  SEM_SANITIZAR,
  async () => {
    const url = "https://localhost:1/segredo-de-caminho";
    const r = await rodarBloco(url);
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "::error::");
    assertNotMatch(r.saida + r.resumo, /localhost|segredo-de-caminho|https?:/);
    assertStringIncludes(r.resumo, "gestão");
  },
);

Deno.test(
  "vigia-do-vigia: o script, lendo um corpo real, decide pelo arquivo",
  SEM_SANITIZAR,
  async () => {
    const temp = Deno.makeTempDirSync({ prefix: "vigia-cli-" });
    const arq = join(temp, "saude.json");
    const rodar = async (conteudo: string, armado?: string) => {
      Deno.writeTextFileSync(arq, conteudo);
      const r = await new Deno.Command("node", {
        args: [SCRIPT, arq],
        clearEnv: true,
        env: {
          PATH: Deno.env.get("PATH") ?? "",
          SystemRoot: Deno.env.get("SystemRoot") ?? "",
          GESTAO_URL_PUBLICA: "https://exemplo.invalid",
          ...(armado === undefined ? {} : { GESTAO_AVISO_ARMADO: armado }),
        },
        stdout: "piped",
        stderr: "piped",
      }).output();
      return r.code;
    };
    assertEquals(await rodar(corpo(100, LIGADO)), 0);
    assertEquals(await rodar(corpo(144, "sem_chaves")), 0);
    assertEquals(await rodar(corpo(7201, LIGADO)), 1);
    assertEquals(await rodar(corpo(100, "falhando")), 1);
    assertEquals(await rodar("{ torto"), 1);
    // O aviso já armado e a inscrição perdida: o job fica vermelho (exit 1).
    assertEquals(await rodar(corpo(144, "sem_inscricao")), 0);
    assertEquals(await rodar(corpo(144, "sem_inscricao"), ""), 0);
    assertEquals(await rodar(corpo(144, "sem_inscricao"), "1"), 1);
    assertEquals(await rodar(corpo(144, "ligado"), "1"), 0);
  },
);

// ---------- (d) o passo do vigia de gasto ----------

const passoDoGasto = () =>
  passos().find((p) => typeof p.run === "string" && p.run.includes("--gasto"));

Deno.test("vigia-do-vigia: o passo do vigia de gasto roda sempre, só lê e usa o token do próprio run", () => {
  const passo = passoDoGasto();
  assert(passo, "falta o passo que confere o vigia de gasto");
  assertStringIncludes(passo.name, "vigia de gasto");
  assertStringIncludes(passo.name, "36 horas");
  // roda mesmo se o passo da gestão falhar
  assertEquals(passo.if, "${{ always() }}");
  assertEquals(passo.env, {
    GH_TOKEN: "${{ github.token }}",
    REPOSITORIO: "${{ github.repository }}",
    // só rodadas do ramo padrão: rodada à mão noutro ramo pode sair "success" sem coletar
    RAMO_PADRAO: "${{ github.event.repository.default_branch }}",
  });
  assertNotMatch(passo.run, /\$\{\{/);
  // só a última rodada BEM-SUCEDIDA do workflow certo, e só o instante; e só
  // agendada ou à mão: `--branch` compara o NOME, e um PR de fork pode repeti-lo
  assertStringIncludes(
    passo.run,
    'gh run list --repo "$REPOSITORIO" --workflow vigia-de-gasto.yml --branch "$RAMO_PADRAO" --event "$1" --status success --limit 1 --json createdAt',
  );
  assertEquals(passo.run.match(/gh run list/g).length, 1);
  assertEquals(
    [...passo.run.matchAll(/\$\(listar (\w+)\)/g)].map((m) => m[1]).sort(),
    ["schedule", "workflow_dispatch"],
  );
  assertStringIncludes(
    passo.run,
    'node scripts/ci/vigia-do-vigia.mjs --gasto "$corpo"',
  );
  // o arquivo velho é apagado antes: se o gh falhar, o script lê "sem resposta"
  assertMatch(passo.run, /rm -f "\$corpo"/);
  // nada de escrita nas rodadas, e a gestão vem antes (o passo do gasto é o último)
  assertNotMatch(passo.run, /run (cancel|delete|rerun)|workflow (run|enable)/);
  assertEquals(passos().at(-1), passo);
});

/** Roda o bloco do passo do gasto com um `gh` de mentira que imprime `json` (ou falha). */
async function rodarPassoDoGasto(gh: string) {
  const temp = Deno.makeTempDirSync({ prefix: "vigia-gasto-run-" });
  try {
    Deno.mkdirSync(join(temp, "bin"));
    Deno.writeTextFileSync(join(temp, "bin", "gh"), gh);
    const resumo = join(temp, "resumo.md");
    Deno.writeTextFileSync(resumo, "");
    const r = await new Deno.Command("bash", {
      args: [
        "-eo",
        "pipefail",
        "-c",
        `chmod +x ./bin/gh; export PATH="$PWD/bin:$PATH"
cd "${RAIZ.replaceAll("\\", "/")}"
${passoDoGasto().run}`,
      ],
      cwd: temp,
      env: {
        RUNNER_TEMP: temp,
        GITHUB_STEP_SUMMARY: resumo,
        GH_TOKEN: "x",
        REPOSITORIO: "dono/repo",
        RAMO_PADRAO: "main",
      },
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return {
      codigo: r.code,
      saida: dec.decode(r.stdout) + dec.decode(r.stderr),
      resumo: Deno.readTextFileSync(resumo),
    };
  } finally {
    Deno.removeSync(temp, { recursive: true });
  }
}
/**
 * `gh run list` falso: imprime os instantes (o formato do `--jq`) conforme o
 * `--event`. Sem `--event`, como no GitHub, vem a rodada mais recente de qualquer
 * evento: a de um PR de fork com ramo de mesmo nome, feita agora. "falha" derruba.
 */
const ghDoVigia = ({ agendada = "", manual = "" }) =>
  `#!/bin/bash
evento=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--event" ]; then evento="$2"; fi
  shift
done
responder() { [ "$1" = "falha" ] && exit 1; [ -z "$1" ] || printf '%s\\n' "$1"; }
case "$evento" in
  schedule) responder '${agendada}' ;;
  workflow_dispatch) responder '${manual}' ;;
  *) printf '%s\\n' '${new Date().toISOString()}' ;;
esac
exit 0
`;

Deno.test(
  "vigia-do-vigia: o fio do vigia de gasto, rodada recente verde; velha, vazia ou gh que falha, vermelho",
  SEM_SANITIZAR,
  async () => {
    const agora = Date.now();
    const h = (n: number) => new Date(agora - n * 3_600_000).toISOString();
    for (const [nome, rodadas] of [
      ["agendada há 5 h", { agendada: h(5) }],
      ["à mão há 5 h, agendada velha", { agendada: h(90), manual: h(5) }],
      ["agendada há 5 h, à mão velha", { agendada: h(5), manual: h(90) }],
    ] as Array<[string, Record<string, string>]>) {
      const verde = await rodarPassoDoGasto(ghDoVigia(rodadas));
      assertEquals(verde.codigo, 0, `${nome}: ${verde.saida}`);
      assertStringIncludes(
        verde.saida,
        "o vigia de gasto do Supabase rodou há 5 hora",
      );
      assertStringIncludes(verde.resumo, "vigia de gasto");
    }

    for (const [nome, rodadas, frase] of [
      ["rodada de 40 h atrás", { agendada: h(40) }, "está parado"],
      ["só um PR de fork rodou agora", {}, "nunca teve"],
      ["fork agora, a de verdade há 40 h", { manual: h(40) }, "está parado"],
      ["gh que falha", { agendada: "falha" }, "não respondeu"],
      [
        "só a consulta à mão falha",
        { agendada: h(5), manual: "falha" },
        "não respondeu",
      ],
      [
        "gh que imprime lixo",
        { agendada: "<html>erro</html>" },
        "não consegui",
      ],
    ] as Array<[string, Record<string, string>, string]>) {
      const r = await rodarPassoDoGasto(ghDoVigia(rodadas));
      assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
      assertStringIncludes(r.saida, "::error::");
      assertStringIncludes(r.saida.toLowerCase(), frase, nome);
      assertStringIncludes(r.resumo, "ATENÇÃO");
    }
  },
);

Deno.test(
  "vigia-do-vigia: o fio do vigia de gasto só pergunta pelas rodadas do ramo padrão",
  SEM_SANITIZAR,
  async () => {
    // o gh falso só responde se vier `--branch main`; sem o filtro, falha = vermelho
    const exigeRamo = (instante: string) =>
      `#!/bin/bash
case " $* " in *" --branch main "*) ;; *) exit 1 ;; esac
echo '${instante}'
`;
    const r = await rodarPassoDoGasto(exigeRamo(new Date().toISOString()));
    assertEquals(r.codigo, 0, r.saida);
    assertStringIncludes(r.saida, "o vigia de gasto do Supabase rodou há");
  },
);

Deno.test(
  "vigia-do-vigia: o script, com --gasto, decide pelo arquivo e sem arquivo é vermelho",
  SEM_SANITIZAR,
  async () => {
    const temp = Deno.makeTempDirSync({ prefix: "vigia-cli-gasto-" });
    try {
      const arq = join(temp, "rodadas.json");
      const rodar = async (args: string[]) => {
        const r = await new Deno.Command("node", {
          args: [SCRIPT, ...args],
          clearEnv: true,
          env: {
            PATH: Deno.env.get("PATH") ?? "",
            SystemRoot: Deno.env.get("SystemRoot") ?? "",
          },
          stdout: "piped",
          stderr: "piped",
        }).output();
        return r.code;
      };
      Deno.writeTextFileSync(
        arq,
        JSON.stringify([{ createdAt: new Date().toISOString() }]),
      );
      assertEquals(await rodar(["--gasto", arq]), 0);
      Deno.writeTextFileSync(
        arq,
        JSON.stringify([{ createdAt: "2026-01-01T00:00:00Z" }]),
      );
      assertEquals(await rodar(["--gasto", arq]), 1);
      assertEquals(await rodar(["--gasto", join(temp, "nao-existe.json")]), 1);
      assertEquals(await rodar(["--gasto"]), 1);
    } finally {
      Deno.removeSync(temp, { recursive: true });
    }
  },
);
