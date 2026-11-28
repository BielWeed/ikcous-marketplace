"use strict";

// Prova com papéis reais, apenas no clone descartável do rpc-ci.
/* eslint-disable security/detect-non-literal-fs-filename -- arquivos versionados */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: esperar } = require("node:timers/promises");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");

const REGISTRAR =
  "SELECT public.registrar_desistencia_por_contato($1, $2, $3, $4) AS r";
const LISTAR = "SELECT public.admin_desistencias_listar($1, 0) AS r";
const MARCAR = "SELECT public.admin_desistencia_marcar($1) AS r";
const PEDIDO = "63400000-0000-4000-8000-000000a1b2c3";
const EMAIL = "visita-634@exemplo.test";
const WPP = "11900000634";
const migration = "20261666000000_a_cliente_sem_conta_pede_desistencia.sql";
const pastaSql = resolve(__dirname, "../../supabase/migrations");
const pastaFichas = resolve(__dirname, "../../scripts/publicacao/consultas");

async function emTransacao(c, fn) {
  await c.query("BEGIN");
  try {
    await fn();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function como(c, papel, sql, args, sub = null) {
  assert.ok(["anon", "authenticated"].includes(papel));
  await c.query("SAVEPOINT papel");
  try {
    await c.query(`SET LOCAL ROLE ${papel}`);
    await c.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('app.rpc.user_id', $2, true)",
      [
        JSON.stringify({ sub, role: papel, app_metadata: { role: "admin" } }),
        sub ?? "",
      ],
    );
    const r = await c.query(sql, args);
    await c.query("RESET ROLE");
    await c.query("RELEASE SAVEPOINT papel");
    return r.rows[0]?.r;
  } catch (erro) {
    await c.query("ROLLBACK TO SAVEPOINT papel");
    await c.query("RELEASE SAVEPOINT papel");
    throw erro;
  }
}

const registrar = (c, numero, tipo, contato, motivo = "") =>
  como(c, "anon", REGISTRAR, [numero, tipo, contato, motivo]);

const negativo = (p, code = "42501") => assert.rejects(p, { code });

function protocolo(resposta) {
  assert.deepEqual(Object.keys(resposta).sort(), [
    "ok",
    "protocolo",
    "recebida_em",
  ]);
  assert.equal(resposta.ok, true);
  assert.match(
    resposta.protocolo,
    /^DES-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/,
  );
  assert.ok(Number.isFinite(Date.parse(resposta.recebida_em)));
  return resposta.protocolo;
}

async function conta(c, papel) {
  const id = randomUUID();
  await c.query(
    "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@conta-634.test', '{}'::jsonb)",
    [id],
  );
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa sintética', $2)",
    [id, papel],
  );
  return id;
}

async function pedido(c, id, usuario, canal, email, whatsapp) {
  await c.query(
    "INSERT INTO public.marketplace_orders (id, user_id, customer_name, customer_phone, customer_data, total, subtotal, payment_status, payment_method, canal) VALUES ($1, $2, 'Pessoa sintética', $3, $4::jsonb, 50, 50, 'aguardando', 'cash', $5)",
    [id, usuario, whatsapp, JSON.stringify({ email, whatsapp }), canal],
  );
}

async function conferirFicha(c, nome, esperado) {
  const { rows } = await c.query(
    readFileSync(resolve(pastaFichas, `${nome}.sql`), "utf8"),
  );
  assert.equal(rows.length, 5);
  assert.equal(
    rows.every((linha) => linha.ok === true),
    esperado,
    JSON.stringify(rows.filter((linha) => !linha.ok)),
  );
}

async function regras(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    const cliente = await conta(c, "customer");
    await pedido(c, PEDIDO, null, "online", EMAIL, `+55 ${WPP}`);
    const outro = "63400000-0000-4000-8000-000000abc999";
    await pedido(
      c,
      outro,
      cliente,
      "online",
      "conta-634@exemplo.test",
      "11900000635",
    );
    await pedido(
      c,
      "63400000-0000-4000-8000-000000abc998",
      null,
      "presencial",
      "pdv-634@exemplo.test",
      "11900000636",
    );

    const foto = async () =>
      (
        await c.query(
          "SELECT to_jsonb(o) AS retrato FROM public.marketplace_orders o WHERE id = $1",
          [PEDIDO],
        )
      ).rows[0].retrato;
    const antes = await foto();
    await negativo(registrar(c, "ABC", "email", EMAIL), "22023");
    await negativo(registrar(c, "", "whatsapp", ""), "22023");

    const p1 = protocolo(
      await registrar(
        c,
        " #a1 b2c3 ",
        "email",
        " VISITA-634@EXEMPLO.TEST ",
        "  Motivo de teste  ",
      ),
    );
    const p2 = protocolo(await registrar(c, "", "whatsapp", "(11) 90000-0634"));
    const p3 = protocolo(await registrar(c, "#FFFFFF", "email", EMAIL));
    const p4 = protocolo(
      await registrar(c, "#A1B2C3", "email", "outro-634@exemplo.test"),
    );
    const p5 = protocolo(
      await registrar(c, "#ABC999", "email", "conta-634@exemplo.test"),
    );
    const p6 = protocolo(
      await registrar(c, "", "email", "pdv-634@exemplo.test"),
    );
    const p7 = protocolo(
      await como(
        c,
        "authenticated",
        REGISTRAR,
        ["", "email", EMAIL, ""],
        cliente,
      ),
    );
    assert.equal(new Set([p1, p2, p3, p4, p5, p6, p7]).size, 7);
    assert.deepEqual(await registrar(c, "", "email", EMAIL), {
      limite: true,
      tipo: "cliente",
    });

    // Mesmo contato com duas compras: sem número, não associa ao acaso.
    await pedido(
      c,
      "63400000-0000-4000-8000-000000abc997",
      null,
      "online",
      "um-634@exemplo.test",
      WPP,
    );
    const p8 = protocolo(
      await registrar(c, "", "whatsapp", "+55 (11) 90000-0634"),
    );

    for (const papel of ["anon", "authenticated"]) {
      await negativo(
        como(
          c,
          papel,
          "SELECT * FROM public.desistencias_por_contato",
          [],
          admin,
        ),
      );
      await negativo(
        como(
          c,
          papel,
          "INSERT INTO public.desistencias_por_contato DEFAULT VALUES",
          [],
          admin,
        ),
      );
      await negativo(como(c, papel, LISTAR, [true], cliente));
      await negativo(como(c, papel, MARCAR, [PEDIDO], cliente));
    }
    const lista = await como(c, "authenticated", LISTAR, [true], admin);
    assert.equal(lista.total, 8);
    const itens = new Map(lista.itens.map((i) => [i.protocolo, i]));
    assert.equal(itens.get(p1).pedido_id, PEDIDO);
    assert.equal(itens.get(p1).numero_digitado, "A1B2C3");
    assert.equal(itens.get(p1).motivo, "Motivo de teste");
    assert.equal(itens.get(p2).pedido_id, PEDIDO);
    for (const p of [p3, p4, p5, p6, p8])
      assert.equal(itens.get(p).pedido_id, null);

    const id = itens.get(p1).id;
    assert.equal(await como(c, "authenticated", MARCAR, [id], admin), true);
    const depois = await c.query(
      "SELECT conferida_em, email_enviado FROM public.desistencias_por_contato WHERE id = $1",
      [id],
    );
    assert.ok(depois.rows[0].conferida_em);
    assert.equal(depois.rows[0].email_enviado, false);
    assert.equal(await como(c, "authenticated", MARCAR, [id], admin), true);
    assert.deepEqual(
      (
        await c.query(
          "SELECT conferida_em, email_enviado FROM public.desistencias_por_contato WHERE id = $1",
          [id],
        )
      ).rows,
      depois.rows,
    );
    assert.deepEqual(await como(c, "authenticated", LISTAR, [false], admin), {
      total: 7,
      itens: [],
    });
    assert.deepEqual(await registrar(c, "", "email", EMAIL), {
      limite: true,
      tipo: "cliente",
    });
    assert.deepEqual(await foto(), antes);
  });
}

async function tetoDaLoja(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    // 24h do contato e 72h da loja são janelas independentes.
    const antigas = [];
    for (let i = 0; i < 3; i += 1)
      antigas.push(
        protocolo(await registrar(c, "", "email", "antiga-634@exemplo.test")),
      );
    await c.query(
      "UPDATE public.desistencias_por_contato SET recebida_em = now() - interval '25 hours' WHERE protocolo = ANY($1)",
      [antigas],
    );
    protocolo(await registrar(c, "", "email", "antiga-634@exemplo.test"));
    await c.query(
      "UPDATE public.desistencias_por_contato SET recebida_em = now() - interval '73 hours' WHERE protocolo = ANY($1)",
      [antigas],
    );

    let ultimo;
    for (let i = 0; i < 29; i += 1)
      ultimo = protocolo(
        await registrar(c, "", "email", `loja-634-${i}@exemplo.test`),
      );
    assert.deepEqual(
      await registrar(c, "", "email", "outra-634@exemplo.test"),
      { limite: true, tipo: "loja" },
    );
    const { rows } = await c.query(
      "SELECT id FROM public.desistencias_por_contato WHERE protocolo = $1",
      [ultimo],
    );
    assert.equal(
      await como(c, "authenticated", MARCAR, [rows[0].id], admin),
      true,
    );
    protocolo(await registrar(c, "", "email", "outra-634@exemplo.test"));
  });
}

async function corrida(c, conexao) {
  const c2 = new Client({ connectionString: conexao });
  await c2.connect();
  const email = `corrida-${randomUUID()}@exemplo.test`;
  let concorrente;
  try {
    await c.query("BEGIN");
    protocolo(await registrar(c, "", "email", email));
    protocolo(await registrar(c, "", "email", email));
    await c.query("COMMIT");

    await c.query("BEGIN");
    protocolo(await registrar(c, "", "email", email)); // mantém a 3ª vaga sem commit
    await c2.query("BEGIN");
    await c2.query("SET LOCAL statement_timeout = '8s'");
    // Guarda imediatamente a rejeição para nenhum erro virar promise não tratada.
    concorrente = registrar(c2, "", "email", email).then(
      (valor) => ({ valor }),
      (erro) => ({ erro }),
    );
    let esperou = false;
    for (let i = 0; i < 50; i += 1) {
      const consulta = await c.query(
        "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS bloqueado",
        [c2.processID],
      );
      if (consulta.rows[0].bloqueado) {
        esperou = true;
        break;
      }
      await esperar(20);
    }
    assert.ok(esperou, "a quarta tentativa tem de aguardar a terceira");
    await c.query("COMMIT");
    const resultado = await concorrente;
    assert.ifError(resultado.erro);
    assert.deepEqual(resultado.valor, { limite: true, tipo: "cliente" });
  } finally {
    await c.query("ROLLBACK");
    if (concorrente) await concorrente;
    await c2.query("ROLLBACK");
    await c2.end();
    await c.query(
      "DELETE FROM public.desistencias_por_contato WHERE contato = $1",
      [email],
    );
  }
}

async function migrarEDesfazer(c) {
  const aplicar = readFileSync(resolve(pastaSql, migration), "utf8");
  const rollback = readFileSync(
    resolve(pastaSql, `rollback-manual-${migration}`),
    "utf8",
  );
  await emTransacao(c, async () => {
    await conferirFicha(c, "220a-conferir-desistencia-por-contato", true);
    await conferirFicha(c, "220b-antes-desistencia-por-contato", false);

    // Sem dados: o par volta ao schema de antes.
    await c.query(rollback);
    await conferirFicha(c, "220a-conferir-desistencia-por-contato", false);
    await conferirFicha(c, "220b-antes-desistencia-por-contato", true);
    const vazio = await c.query(
      "SELECT to_regclass('public.desistencias_por_contato') IS NULL AS ausente",
    );
    assert.equal(vazio.rows[0].ausente, true);

    await c.query(aplicar);
    await c.query(aplicar);
    await conferirFicha(c, "220a-conferir-desistencia-por-contato", true);

    // Com dado: o rollback fecha as portas, sem apagar a solicitação.
    const p = protocolo(
      await registrar(c, "", "email", "preservar-634@exemplo.test"),
    );
    await c.query(rollback);
    await conferirFicha(c, "220b-antes-desistencia-por-contato", true);
    const selada = await c.query(
      "SELECT protocolo FROM public.desistencias_por_contato WHERE protocolo = $1",
      [p],
    );
    assert.equal(selada.rows[0].protocolo, p);
    await c.query(aplicar);
    await conferirFicha(c, "220a-conferir-desistencia-por-contato", true);
  });
}

async function main() {
  const conexao = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: conexao });
  await c.connect();
  try {
    await regras(c);
    await tetoDaLoja(c);
    await corrida(c, conexao);
    await migrarEDesfazer(c);
    console.log(
      "Desistência por contato: forma, privacidade, associação, tetos, corrida e rollback OK.",
    );
  } finally {
    await c.end();
  }
}
main().catch((erro) => falhar(erro.stack ?? String(erro)));
