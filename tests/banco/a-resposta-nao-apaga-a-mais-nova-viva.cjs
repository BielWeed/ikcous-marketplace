"use strict";

// Só no Postgres efêmero do CI. Duas sessões reais disputam a mesma linha.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { setTimeout: dormir } = require("node:timers/promises");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const {
  A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA: { nome, noAr },
} = require("./a-resposta-nao-apaga-a-mais-nova-posterior.cjs");

const root = resolve(__dirname, "../..");
// eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos do repositorio, escolhidos por esta prova.
const ler = (caminho) => readFileSync(resolve(root, caminho), "utf8");
const antes = ler(
  "scripts/publicacao/consultas/223b-antes-a-resposta-nao-apaga-a-mais-nova-base-vigente.sql",
);
const depois = ler(
  "scripts/publicacao/consultas/223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado.sql",
);
const admin = "64600000-0000-4000-8000-00000000000a";
const cliente = "64600000-0000-4000-8000-00000000000c";
const produto = "64600000-0000-4000-8000-00000000000f";
const pergunta = "64600000-0000-4000-8000-000000000001";
const antiga = "64600000-0000-4000-8000-000000000002";
const inserirPergunta =
  "INSERT INTO public.questions (id, product_id, user_id, question) VALUES ($1, $2, $3, $4)";
const gravar =
  "SELECT public.answer_question_if_current($1, $2, $3::jsonb) AS ok";

async function conferir(c, sql, esperado) {
  const { rows } = await c.query(sql);
  assert.equal(rows.length, 4);
  assert.equal(
    rows.every((r) => r.ok === true),
    esperado,
    JSON.stringify(rows),
  );
}

async function entrar(c, uid, role) {
  await c.query(
    "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
    [uid, JSON.stringify({ role: "authenticated", app_metadata: { role } })],
  );
  await c.query("SET LOCAL ROLE authenticated");
}

async function versao(c) {
  const { rows } = await c.query(
    'SELECT id, created_at::text AS "createdAt", answer FROM public.answers WHERE question_id = $1',
    [pergunta],
  );
  return rows[0];
}

async function disputar(a, b, pid, vista) {
  await a.query("BEGIN");
  await b.query("BEGIN");
  await entrar(a, admin, "admin");
  await entrar(b, admin, "admin");
  await b.query("SET LOCAL statement_timeout = '8s'");
  const primeira = await a.query(gravar, [pergunta, "Mais nova", vista]);
  assert.equal(primeira.rows[0].ok, true);
  const atrasada = b.query(gravar, [pergunta, "Desatualizada", vista]).then(
    (r) => ({ r }),
    (erro) => ({ erro }),
  );
  let esperou = false;
  try {
    for (let i = 0; i < 80; i += 1) {
      const { rows } = await a.query(
        "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS bloqueada",
        [pid],
      );
      if (rows[0].bloqueada) {
        esperou = true;
        break;
      }
      await dormir(25);
    }
  } finally {
    await a.query("COMMIT");
  }
  const { r, erro } = await atrasada;
  if (erro) throw erro;
  assert.ok(esperou, "a segunda gravação precisa disputar a linha da primeira");
  assert.equal(r.rows[0].ok, false);
  await b.query("COMMIT");
  assert.equal((await versao(a)).answer, "Mais nova");
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const a = new Client({ connectionString: url });
  const b = new Client({ connectionString: url });
  try {
    await a.connect();
    await b.connect();
    const pid = (await b.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;

    await conferir(a, depois, true);
    await conferir(a, antes, false);
    assert.equal((await a.query(noAr)).rows[0].sim, true);
    await a.query(ler(`supabase/migrations/rollback-manual-${nome}`));
    assert.equal((await a.query(noAr)).rows[0].sim, false);
    await conferir(a, antes, true);
    for (const [id, role] of [
      [admin, "admin"],
      [cliente, "customer"],
    ]) {
      const meta = JSON.stringify({ role });
      await a.query(
        "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@646.teste', $2::jsonb)",
        [id, meta],
      );
      await a.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Equipe Teste', $2)",
        [id, role],
      );
    }
    await a.query(
      "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo) VALUES ($1, 'Produto 646', 100, 10, true, 40)",
      [produto],
    );
    await a.query(inserirPergunta, [antiga, produto, cliente, "   "]);
    await a.query(ler(`supabase/migrations/${nome}`));
    await conferir(a, depois, true);
    assert.equal(
      (
        await a.query("SELECT question FROM public.questions WHERE id = $1", [
          antiga,
        ])
      ).rows[0].question,
      "   ",
    );
    for (const texto of [
      "",
      " ",
      "\t",
      "\n",
      "\r",
      "\f",
      "\v",
      " \t\n\r\f\v ",
    ]) {
      await assert.rejects(
        a.query(inserirPergunta, [pergunta, produto, cliente, texto]),
        { code: "23514", constraint: "questions_question_nao_vazia" },
      );
    }
    await a.query(inserirPergunta, [
      pergunta,
      produto,
      cliente,
      " \tTem em azul?\n ",
    ]);

    await a.query("BEGIN");
    await entrar(a, cliente, "customer");
    await assert.rejects(
      a.query(gravar, [pergunta, "Não autorizado", null]),
      /Only admins/,
    );
    await a.query("ROLLBACK");

    await disputar(a, b, pid, null);
    const aberta = await versao(a);
    await disputar(a, b, pid, aberta);
    const editada = await versao(a);
    assert.notEqual(editada.createdAt, aberta.createdAt);

    const avisos = await a.query(
      "SELECT usuario_id FROM public.notificacoes WHERE dados ->> 'question_id' = $1",
      [pergunta],
    );
    assert.deepEqual(avisos.rows, [{ usuario_id: cliente }]);

    await a.query("BEGIN");
    await entrar(a, admin, "admin");
    await a.query("SELECT public.answer_question_atomic($1::uuid, $2::text)", [
      pergunta,
      "Editada pelo painel",
    ]);
    await a.query("COMMIT");
    assert.equal((await versao(a)).answer, "Editada pelo painel");
    console.log(
      "PASSOU 20261670000000: duas corridas, aviso único, guarda de admin, CHECK NOT VALID, fichas e RPC legada.",
    );
  } finally {
    await Promise.allSettled([a.end(), b.end()]);
  }
}

main().catch((erro) => {
  console.error(erro);
  process.exitCode = 1;
});
