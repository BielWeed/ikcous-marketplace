// Contrato offline; o RPC CI exercita as cotas em um banco efêmero.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const lerRepo = (rel: string) =>
  Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url)).replace(
    /\r/g,
    "",
  );
const ler = (nome: string) => lerRepo(`supabase/migrations/${nome}`);
const A = "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado";
const B = "226b-antes-cada-pedido-tem-um-codigo-por-dia-garantido-base-vigente";
const nova = "20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql";
const anterior =
  "20261665000000_o_codigo_do_pedido_vale_nos_dois_celulares.sql";
const sucessora =
  "20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql";
const definicao = (sql: string) => {
  const inicio = sql.indexOf(
    "CREATE OR REPLACE FUNCTION public.generate_order_otp_v2(",
  );
  const fim = sql.indexOf("\n$$;", inicio);
  assert.ok(inicio >= 0 && fim > inicio);
  return sql.slice(inicio, fim + 4);
};

Deno.test("1673: só o primeiro código dispensa o teto do destinatário; pedido e loja mantêm seus tetos", () => {
  const depois = definicao(ler(nova));
  assert.ok(
    depois.includes(
      "CASE WHEN v_primeiro_codigo THEN NULL ELSE v_teto_por_destinatario END",
    ),
    "faltou a exceção ao teto do destinatário",
  );
  assert.match(
    depois,
    /v_chave_do_pedido := 'codigo:pedido:' \|\| v_order_id::text;/,
  );
  assert.match(
    depois,
    /reservar_vaga_de_email\(v_chave_do_pedido, v_teto_por_pedido\)/,
  );
  assert.match(
    depois,
    /reservar_vaga_de_email\('codigo:loja', v_teto_do_codigo_na_loja\)/,
  );
  assert.match(depois, /c\.hora > v_hora_do_contador - INTERVAL '24 hours'/);
  assert.match(depois, /c\.hora <= v_hora_do_contador/);
});

Deno.test("1673: mantém assinatura e atributos; rollback repõe a 1665 byte a byte", () => {
  const sql = ler(nova);
  const rollback = ler(`rollback-manual-${nova}`);
  const antes = definicao(ler(anterior));
  const depois = definicao(sql);
  assert.equal(definicao(rollback), antes);
  assert.equal(depois.split("AS $$")[0], antes.split("AS $$")[0]);
  assert.notEqual(depois, antes);
  const {
    dividirEmStatements,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const texto of [sql, rollback]) {
    const comandos: string[] = dividirEmStatements(texto).map((s: string) =>
      s
        .split("\n")
        .filter((l) => !l.trimStart().startsWith("--"))
        .join("\n")
        .trimStart(),
    );
    assert.deepEqual(
      comandos.map((s) => s.split(/\s+/).slice(0, 2).join(" ")),
      [
        "SET LOCAL",
        "SET LOCAL",
        "DO $preflight$",
        "CREATE OR",
        "DO $conferencia$",
      ],
    );
    assert.match(texto, /SET LOCAL lock_timeout = '5s';/);
  }
});

Deno.test("226a/b: a ficha certa para cada corpo, em todos os portões de publicação", async () => {
  const {
    dividirEmStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const rois = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA));
  const verificacoes = new Map(Object.entries(VERIFICACOES));
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const workflow = lerRepo(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = lerRepo(".github/workflows/rpc-ci.yml");
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((lote: { versoes: string[] }) =>
    lote.versoes.includes("20261673000000"),
  );
  assert.equal(lotes.length, 1);
  assert.deepEqual(lotes[0].versoes, ["20261673000000"]);
  assert.equal(lotes[0].consulta, A);
  assert.equal(lotes[0].ausenciaConfirmadaPor, B);
  const md5 = (fonte: string) => {
    const d = definicao(ler(fonte));
    return createHash("md5")
      .update(d.slice(d.indexOf("AS $$") + 5, -3))
      .digest("hex");
  };
  for (const [nome, fontes] of [
    [A, [nova, sucessora]],
    [B, [anterior]],
  ] as const) {
    const caminho = `scripts/publicacao/consultas/${nome}.sql`;
    const ficha = lerRepo(caminho);
    assert.equal(dividirEmStatements(ficha).length, 1);
    assert.deepEqual(
      [...new Set([...ficha.matchAll(/'([a-f0-9]{32})'/g)].map((m) => m[1]))],
      fontes.map(md5),
    );
    const nomes = [...ficha.matchAll(/SELECT '([^']+)',/g)].map((m) => m[1]);
    assert.equal(nomes.length, 4);
    assert.deepEqual(nomes, rois.get(nome));
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(nome));
    assert.ok(workflow.includes(`- ${nome}\n`));
    assert.equal(rpc.split(`"${caminho}"`).length - 1, 2);
  }
  assert.ok(
    rpc.includes(
      "node tests/banco/rodar-isolado.cjs tests/banco/primeiro-codigo-do-pedido-viva.cjs",
    ),
  );
  const [verificacao] = verificacoes.get(nova) as Array<{
    funcao: string;
    esperado: Array<{ texto: string; vezes: number }>;
  }>;
  assert.equal(verificacao.funcao, "generate_order_otp_v2");
  for (const { texto, vezes } of verificacao.esperado) {
    assert.equal(definicao(ler(nova)).split(texto).length - 1, vezes);
  }
});

Deno.test("1680: db-apply confere o teto de códigos de visitante na função certa", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const verificacoes = new Map(Object.entries(VERIFICACOES));
  const marcador =
    "CASE WHEN v_usuario_do_pedido IS NULL THEN v_teto_por_pedido_visitante ELSE v_teto_por_pedido END";
  assert.deepEqual(verificacoes.get(sucessora), [
    {
      funcao: "generate_order_otp_v2",
      esperado: [{ texto: marcador, vezes: 1 }],
    },
  ]);
  assert.equal(definicao(ler(sucessora)).split(marcador).length - 1, 1);
});
