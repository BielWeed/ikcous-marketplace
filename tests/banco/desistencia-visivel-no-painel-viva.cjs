"use strict";

// Prova com papéis reais, apenas no clone descartável do rpc-ci.
/* eslint-disable security/detect-non-literal-fs-filename -- arquivos versionados */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");

const CONFERIDAS = "SELECT public.admin_desistencias_conferidas($1, $2) AS r";
const DOS_PEDIDOS =
  "SELECT public.admin_desistencias_dos_pedidos($1::uuid[]) AS r";
const PEDIDO = "71400000-0000-4000-8000-000000a1b2c3";
const OUTRO = "71400000-0000-4000-8000-000000a1b2c4";
const SEM_DESISTENCIA = "71400000-0000-4000-8000-000000a1b2c5";
const migration = "20261714000000_a_desistencia_continua_visivel_no_painel.sql";
const APLICADO = "266a-conferir-a-desistencia-continua-visivel-aplicado";
const AUSENTE = "266b-antes-a-desistencia-continua-visivel-ausente";
const pastaSql = resolve(__dirname, "../../supabase/migrations");
const pastaFichas = resolve(__dirname, "../../scripts/publicacao/consultas");
const LETRAS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

async function emTransacao(c, fn) {
  await c.query("BEGIN");
  try {
    await fn();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function como(c, papel, sql, args, sub = null) {
  assert.ok(["anon", "authenticated", "service_role"].includes(papel));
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

async function conta(c, papel) {
  const id = randomUUID();
  await c.query(
    "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@conta-714.test', '{}'::jsonb)",
    [id],
  );
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa sintética', $2)",
    [id, papel],
  );
  return id;
}

async function pedido(c, id, email) {
  await c.query(
    "INSERT INTO public.marketplace_orders (id, user_id, customer_name, customer_phone, customer_data, total, subtotal, payment_status, payment_method, canal) VALUES ($1, NULL, 'Pessoa sintética', '11900000714', $2::jsonb, 50, 50, 'aguardando', 'cash', 'online')",
    [id, JSON.stringify({ email, whatsapp: "11900000714" })],
  );
}

let contador = 0;
/** Uma linha da fila, escrita direto pelo dono do banco (sem os tetos). */
async function linha(c, { pedidoId = null, recebida, conferida = null }) {
  contador += 1;
  let resto = contador;
  let sufixo = "";
  for (let i = 0; i < 6; i += 1) {
    sufixo = LETRAS[resto % LETRAS.length] + sufixo;
    resto = Math.floor(resto / LETRAS.length);
  }
  const protocolo = `DES-${sufixo}`;
  const { rows } = await c.query(
    "INSERT INTO public.desistencias_por_contato (protocolo, recebida_em, contato_tipo, contato, motivo, pedido_id, status, conferida_em) VALUES ($1, $2, 'email', 'fila-714@exemplo.test', 'Motivo sintético', $3, $4, $5) RETURNING id",
    [
      protocolo,
      recebida,
      pedidoId,
      conferida ? "conferida" : "a_conferir",
      conferida,
    ],
  );
  return { id: rows[0].id, protocolo };
}

const retratoDaFila = async (c) =>
  (
    await c.query(
      "SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.id), '[]'::jsonb) AS r FROM public.desistencias_por_contato d",
    )
  ).rows[0].r;

const recusa = (p, code = "42501") => assert.rejects(p, { code });

async function permissoes(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    const cliente = await conta(c, "customer");
    for (const [sql, args] of [
      [CONFERIDAS, [true, 0]],
      [DOS_PEDIDOS, [[PEDIDO]]],
    ]) {
      // O JWT diz "admin" nos três; quem manda é o cargo gravado.
      await recusa(como(c, "anon", sql, args, admin));
      await recusa(como(c, "service_role", sql, args, admin));
      await recusa(como(c, "authenticated", sql, args, cliente));
      await recusa(como(c, "authenticated", sql, args, null));
      await como(c, "authenticated", sql, args, admin);
    }
    // Cargo retirado: o mesmo login perde a leitura na hora.
    await c.query(
      "UPDATE public.profiles SET role = 'customer' WHERE id = $1",
      [admin],
    );
    await recusa(como(c, "authenticated", CONFERIDAS, [true, 0], admin));
    await recusa(como(c, "authenticated", DOS_PEDIDOS, [[PEDIDO]], admin));
  });
}

async function conferidas(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    const ler = (itens, pagina) =>
      como(c, "authenticated", CONFERIDAS, [itens, pagina], admin);
    await c.query("DELETE FROM public.desistencias_por_contato");
    assert.deepEqual(await ler(true, 0), { total: 0, itens: [] });

    const criadas = [];
    for (let i = 0; i < 31; i += 1) {
      const minuto = String(i).padStart(2, "0");
      criadas.push(
        await linha(c, {
          recebida: `2026-11-01T10:${minuto}:00Z`,
          conferida: `2026-11-02T10:${minuto}:00Z`,
        }),
      );
    }
    await linha(c, { recebida: "2026-11-03T10:00:00Z" }); // a conferir: não entra
    const antes = await retratoDaFila(c);

    assert.deepEqual(await ler(false, 0), { total: 31, itens: [] });
    const primeira = await ler(true, 0);
    assert.equal(primeira.total, 31);
    assert.equal(primeira.itens.length, 30);
    assert.deepEqual(
      primeira.itens.map((i) => i.protocolo),
      criadas
        .slice(1)
        .reverse()
        .map((x) => x.protocolo),
    );
    assert.deepEqual(Object.keys(primeira.itens[0]).sort(), [
      "conferida_em",
      "contato",
      "contato_tipo",
      "id",
      "motivo",
      "numero_digitado",
      "pedido_id",
      "protocolo",
      "recebida_em",
    ]);
    const segunda = await ler(true, 1);
    assert.deepEqual(
      segunda.itens.map((i) => i.protocolo),
      [criadas[0].protocolo],
    );
    assert.deepEqual((await ler(true, 2)).itens, []);
    assert.deepEqual((await ler(true, -5)).itens, primeira.itens);
    assert.deepEqual((await ler(true, null)).itens, primeira.itens);
    assert.deepEqual(await retratoDaFila(c), antes);
  });
}

async function dosPedidos(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    const ler = (ids) => como(c, "authenticated", DOS_PEDIDOS, [ids], admin);
    await c.query("DELETE FROM public.desistencias_por_contato");
    for (const [id, email] of [
      [PEDIDO, "a-714@exemplo.test"],
      [OUTRO, "b-714@exemplo.test"],
      [SEM_DESISTENCIA, "c-714@exemplo.test"],
    ]) {
      await pedido(c, id, email);
    }
    // PEDIDO: a pendente é MAIS VELHA que a conferida e mesmo assim vence.
    const pendente = await linha(c, {
      pedidoId: PEDIDO,
      recebida: "2026-11-01T10:00:00Z",
    });
    await linha(c, {
      pedidoId: PEDIDO,
      recebida: "2026-11-05T10:00:00Z",
      conferida: "2026-11-06T10:00:00Z",
    });
    // OUTRO: duas conferidas, vale a recebida por último.
    await linha(c, {
      pedidoId: OUTRO,
      recebida: "2026-11-01T10:00:00Z",
      conferida: "2026-11-09T10:00:00Z",
    });
    const nova = await linha(c, {
      pedidoId: OUTRO,
      recebida: "2026-11-02T10:00:00Z",
      conferida: "2026-11-03T10:00:00Z",
    });
    await linha(c, { recebida: "2026-11-04T10:00:00Z" }); // sem pedido localizado
    const antes = await retratoDaFila(c);

    const achadas = await ler([PEDIDO, OUTRO, SEM_DESISTENCIA, PEDIDO]);
    assert.deepEqual(
      achadas.map((a) => [a.pedido_id, a.status, a.protocolo]),
      [
        [PEDIDO, "a_conferir", pendente.protocolo],
        [OUTRO, "conferida", nova.protocolo],
      ],
    );
    assert.deepEqual(Object.keys(achadas[0]).sort(), [
      "pedido_id",
      "protocolo",
      "recebida_em",
      "status",
    ]);
    assert.deepEqual(await ler([]), []);
    assert.deepEqual(await ler(null), []);
    assert.deepEqual(await ler([SEM_DESISTENCIA, randomUUID()]), []);
    const duzentos = Array.from({ length: 199 }, () => randomUUID());
    assert.equal((await ler([...duzentos, PEDIDO])).length, 1);
    await recusa(ler([...duzentos, PEDIDO, OUTRO]), "22023");
    assert.deepEqual(await retratoDaFila(c), antes);

    // Pedido apagado: o vínculo some (FK), a desistência continua na lista.
    await c.query("DELETE FROM public.marketplace_orders WHERE id = $1", [
      OUTRO,
    ]);
    assert.deepEqual(await ler([OUTRO]), []);
    const r = await como(c, "authenticated", CONFERIDAS, [true, 0], admin);
    assert.equal(r.total, 3);
    assert.equal(r.itens.filter((i) => i.pedido_id === null).length, 2);
  });
}

/** O caminho da loja: a cliente pede, a lojista marca e continua vendo. */
async function doPedidoDaClienteAoPainel(c) {
  await emTransacao(c, async () => {
    const admin = await conta(c, "admin");
    await c.query("DELETE FROM public.desistencias_por_contato");
    await pedido(c, PEDIDO, "visita-714@exemplo.test");
    const resposta = await como(
      c,
      "anon",
      "SELECT public.registrar_desistencia_por_contato($1, $2, $3, $4) AS r",
      ["#A1B2C3", "email", "visita-714@exemplo.test", "Não quero mais"],
    );
    const comoAdmin = (sql, args) => como(c, "authenticated", sql, args, admin);
    const [antes] = await comoAdmin(DOS_PEDIDOS, [[PEDIDO]]);
    assert.equal(antes.status, "a_conferir");
    assert.equal(antes.protocolo, resposta.protocolo);
    const fila = await comoAdmin(
      "SELECT public.admin_desistencias_listar(true, 0) AS r",
      [],
    );
    await comoAdmin("SELECT public.admin_desistencia_marcar($1) AS r", [
      fila.itens[0].id,
    ]);
    const lidas = await comoAdmin(CONFERIDAS, [true, 0]);
    assert.equal(lidas.total, 1);
    assert.equal(lidas.itens[0].protocolo, resposta.protocolo);
    assert.equal(lidas.itens[0].contato, "visita-714@exemplo.test");
    assert.equal(lidas.itens[0].motivo, "Não quero mais");
    assert.ok(lidas.itens[0].conferida_em);
    const [depois] = await comoAdmin(DOS_PEDIDOS, [[PEDIDO]]);
    assert.equal(depois.status, "conferida");
  });
}

async function conferirFicha(c, nome, esperado) {
  const { rows } = await c.query(
    readFileSync(resolve(pastaFichas, `${nome}.sql`), "utf8"),
  );
  assert.equal(rows.length, 3);
  assert.equal(
    rows.every((r) => r.ok === true),
    esperado,
    `${nome}: ${JSON.stringify(rows.filter((r) => !r.ok))}`,
  );
}

async function migrarEDesfazer(c) {
  const aplicar = readFileSync(resolve(pastaSql, migration), "utf8");
  const rollback = readFileSync(
    resolve(pastaSql, `rollback-manual-${migration}`),
    "utf8",
  );
  await emTransacao(c, async () => {
    await linha(c, {
      recebida: "2026-11-01T10:00:00Z",
      conferida: "2026-11-02T10:00:00Z",
    });
    const antes = await retratoDaFila(c);
    await conferirFicha(c, APLICADO, true);
    await conferirFicha(c, AUSENTE, false);

    await c.query(rollback);
    await c.query(rollback); // duas vezes não quebra
    await conferirFicha(c, APLICADO, false);
    await conferirFicha(c, AUSENTE, true);
    await c.query(aplicar);
    await c.query(aplicar);
    await conferirFicha(c, APLICADO, true);
    assert.deepEqual(await retratoDaFila(c), antes);

    // Uma porta aberta a mais derruba a ficha.
    await c.query("SAVEPOINT porta");
    await c.query(
      "GRANT EXECUTE ON FUNCTION public.admin_desistencias_dos_pedidos(uuid[]) TO anon",
    );
    await conferirFicha(c, APLICADO, false);
    await c.query("ROLLBACK TO SAVEPOINT porta");

    // Outro corpo no ar: nem aplicar nem desfazer passam por cima.
    await c.query(
      "CREATE OR REPLACE FUNCTION public.admin_desistencias_dos_pedidos(p_pedidos uuid[]) RETURNS jsonb LANGUAGE sql STABLE AS $x$ SELECT '[]'::jsonb $x$",
    );
    for (const sql of [aplicar, rollback]) {
      await c.query("SAVEPOINT alheio");
      await assert.rejects(c.query(sql), /B1_BASELINE_DIVERGENT/);
      await c.query("ROLLBACK TO SAVEPOINT alheio");
    }
  });
}

async function main() {
  const c = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await c.connect();
  try {
    await permissoes(c);
    await conferidas(c);
    await dosPedidos(c);
    await doPedidoDaClienteAoPainel(c);
    await migrarEDesfazer(c);
    console.log(
      "Desistência visível no painel: permissões, páginas, vínculo com o pedido e rollback OK.",
    );
  } finally {
    await c.end();
  }
}
main().catch((erro) => falhar("PROVA", erro.stack ?? String(erro)));
