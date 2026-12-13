/* eslint-disable security/detect-object-injection -- chaves literais deste teste, sem entrada externa. */
// A LOJA DESFAZ O REGISTRO DE DEVOLUCAO (20261718000000): prova offline do par migration/rollback e da publicacao (fichas
// 270a/270b). O comportamento (a da cliente nunca passa, o que andou nao se desfaz, corrida com a conclusao) fica na prova viva
// tests/banco/a-loja-desfaz-o-registro-de-devolucao-viva.cjs.
// Roda em `deno test --allow-read --allow-env --no-check --sloppy-imports`.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const DIR = new URL("../", import.meta.url);
const ler = (rel: string) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const NOME = "20261718000000_a_loja_desfaz_o_registro_de_devolucao.sql";
const MIGRATION = `supabase/migrations/${NOME}`;
const ROLLBACK = `supabase/migrations/rollback-manual-${NOME}`;
const FA = "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado";
const FB = "270b-antes-a-loja-desfaz-o-registro-de-devolucao-ausente";
const ficha = (n: string) => ler(`scripts/publicacao/consultas/${n}.sql`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex") as string;

function corpo(nome: string, tag: string): string {
  const t = ler(MIGRATION);
  const i = t.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert(i >= 0, `a migration nao define ${nome}`);
  const a = t.indexOf(`AS ${tag}`, i) + `AS ${tag}`.length;
  return t.slice(a, t.indexOf(`${tag};`, a));
}
const DESFAZER = () =>
  corpo("admin_devolucao_desfazer_registro", "$desfazer_registro$");
const LISTA = () => corpo("devolucoes_desfeitas_pela_loja", "$desfeitas$");

Deno.test("1718: migration, rollback e ficha citam o md5 dos corpos do arquivo", () => {
  for (const rel of [
    MIGRATION,
    ROLLBACK,
    `scripts/publicacao/consultas/${FA}.sql`,
  ])
    for (const h of [md5(DESFAZER()), md5(LISTA())])
      assert(ler(rel).includes(`'${h}'`), `${rel}: ${h}`);
});

Deno.test("1718: trava a devolucao ANTES de conferir, e a da cliente e o que andou saem antes de gravar", () => {
  const c = DESFAZER();
  const posicoes = [
    "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
    "WHERE id = p_id FOR UPDATE;",
    "IF v_d.origem IS DISTINCT FROM 'loja' THEN",
    "'ja_desfeita', true",
    "IF v_d.status IS DISTINCT FROM 'recebida'",
    "UPDATE public.devolucoes SET status = 'cancelada'",
    "devolucao__registrar_evento(",
    "devolucao__avisar_reembolso(",
  ].map((alvo) => {
    const i = c.indexOf(alvo);
    assert(i >= 0, alvo);
    return i;
  });
  assert.deepEqual(
    posicoes,
    [...posicoes].sort((a, b) => a - b),
  );
  // Grava SÓ a devolução: nem pedido, nem estoque, nem dinheiro.
  assert.deepEqual(
    [...c.matchAll(/\b(UPDATE|INSERT INTO|DELETE FROM)\s+(public\.\w+)/g)].map(
      (m) => m[2],
    ),
    ["public.devolucoes"],
  );
  assert(!/\b(UPDATE|INSERT|DELETE)\b/.test(LISTA()), "a lista so le");
});

Deno.test("1718: aditiva, LF, sem BEGIN/COMMIT, so authenticated; o rollback so retira as duas", () => {
  const {
    detectarTransacaoExplicita,
    removerRuido,
  } = require("../scripts/db-prove-rollback.cjs");
  for (const rel of [MIGRATION, ROLLBACK]) {
    const bruto = Deno.readTextFileSync(new URL(rel, DIR));
    assert(!bruto.includes("\r"), `${rel}: CRLF`);
    assert.deepEqual(
      detectarTransacaoExplicita(removerRuido(bruto)).achados,
      [],
      rel,
    );
    assert(bruto.includes("SET LOCAL lock_timeout = '5s';"), rel);
    assert(bruto.includes("SET LOCAL statement_timeout = '30s';"), rel);
    assert(bruto.includes("NOTIFY pgrst, 'reload schema';"), rel);
  }
  const sql = ler(MIGRATION);
  for (const porta of [
    "public.admin_devolucao_desfazer_registro(uuid)",
    "public.devolucoes_desfeitas_pela_loja(uuid[])",
  ]) {
    assert(
      sql.includes(
        `REVOKE ALL ON FUNCTION ${porta} FROM PUBLIC, anon, authenticated, service_role;`,
      ),
      porta,
    );
    assert(
      sql.includes(`GRANT EXECUTE ON FUNCTION ${porta} TO authenticated;`),
    );
    assert(ler(ROLLBACK).includes(`DROP FUNCTION IF EXISTS ${porta};`), porta);
  }
  assert.equal((sql.match(/^GRANT /gm) ?? []).length, 2);
  assert(
    !/^\s*(DROP|ALTER)\s/m.test(sql),
    "a 1718 nao apaga nem altera tabela",
  );
  assert(!/^(UPDATE|DELETE|INSERT)\s/m.test(sql), "nenhuma linha no apply");
  assert(!/^(UPDATE|DELETE|INSERT|ALTER)\s/m.test(ler(ROLLBACK)));
});

Deno.test("1718: db-apply, fichas, menu, rpc-ci, release, canais, nivel e a porta do visitante registram o lote", async () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const checagens = VERIFICACOES[NOME];
  assert(checagens, "sem VERIFICACOES o db-apply pula em silencio");
  const corpos: Record<string, string> = {
    admin_devolucao_desfazer_registro: DESFAZER(),
    devolucoes_desfeitas_pela_loja: LISTA(),
  };
  for (const c of checagens)
    for (const e of c.esperado)
      assert.equal(
        corpos[c.funcao].split(e.texto).length - 1,
        e.vezes,
        e.texto,
      );

  const {
    ROL_FECHADO_POR_CONSULTA,
    contarStatements,
    listarConsultas,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");
  for (const [f, linhas] of [
    [FA, 8],
    [FB, 4],
  ] as [string, number][]) {
    assert(listarConsultas().includes(f), f);
    assert.equal(contarStatements(ficha(f)), 1, f);
    assert.equal(ROL_FECHADO_POR_CONSULTA[f].length, linhas, f);
    for (const item of ROL_FECHADO_POR_CONSULTA[f])
      assert(ficha(f).includes(`'${item}`), `${f}: ${item}`);
    assert(CONSULTAS_DE_ROL_FECHADO.has(f), f);
    assert(menu.includes(`          - ${f}\n`), f);
    assert.equal(
      rpc.split(`"scripts/publicacao/consultas/${f}.sql"`).length - 1,
      2,
      f,
    );
  }
  const lote = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  ).provasDeObjetos.find((l: { consulta: string }) => l.consulta === FA);
  assert.deepEqual(
    [lote?.versoes, lote?.ausenciaConfirmadaPor],
    [["20261718000000"], FB],
  );
  assert(
    rpc.includes(
      "run: node tests/banco/rodar-isolado.cjs tests/banco/a-loja-desfaz-o-registro-de-devolucao-viva.cjs\n",
    ),
  );
  const portas = ler("tests/banco/portas-do-visitante-permitidas.json");
  assert(
    portas.includes('"public.admin_devolucao_desfazer_registro(p_id uuid)"'),
  );
  assert(
    portas.includes('"public.devolucoes_desfeitas_pela_loja(p_ids uuid[])"'),
  );
});
