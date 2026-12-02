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
  assertEquals(w.permissions, { contents: "read" });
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
  assertEquals(usos, [
    "${{ vars.GESTAO_URL_PUBLICA }}",
    "${{ vars.GESTAO_AVISO_ARMADO }}",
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
