"use strict";

// Prova viva da 20261718000000 (só Postgres efêmero; roda ISOLADA, num clone, pelo rodar-isolado.cjs): a loja desfaz o registro de
// uma devolução que ELA abriu e em que nada foi feito ("Registrei errado").
//
// O que ela mede (cada cenário numa transação desfeita, salvo as corridas, que gravam num clone):
//   desfaz       balcão com conta: a devolução vai a 'cancelada' com o 4º evento (loja), UM aviso neutro, pedido, estoque,
//                order_refunds e itens iguais; a anulação da venda volta a valer e dá para registrar de novo;
//   sem conta    zero aviso (usuario_id nulo seria campanha para toda cliente);
//   2 toques     responde ja_desfeita e não grava evento, aviso nem linha;
//   recusas      aberta pela cliente (recebida e cancelada por ela), concluída, reprovada, com evento ou condição depois do
//                registro, não admin, admin rebaixado, anônimo, id que não existe: nada muda;
//   lista        devolucoes_desfeitas_pela_loja: admin vê; a dona vê a dela; outra cliente e a cancelada pela cliente, não;
//   corrida      desfazer x concluir nas duas ordens: quem chega depois espera a trava e é recusado;
//   mutantes     sem a guarda do que andou, a concluída se desfaz; sem a do admin atual, o rebaixado passa;
//   migration    reaplicar 2x e CRLF; rollback retira as duas funções e mantém o desfeito; pré-voo recusa corpo alheio; fichas.

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos do repositório (migration, rollback e fichas), nunca entrada externa. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

const ARQUIVO = "20261718000000_a_loja_desfaz_o_registro_de_devolucao.sql";
const RAIZ = path.join(__dirname, "..", "..");
const lerDe = (...p) =>
  fs.readFileSync(path.join(RAIZ, ...p), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = lerDe("supabase", "migrations", ARQUIVO);
const ROLLBACK = lerDe("supabase", "migrations", `rollback-manual-${ARQUIVO}`);
const ficha = (n) => lerDe("scripts", "publicacao", "consultas", `${n}.sql`);

const DESFAZER = "public.admin_devolucao_desfazer_registro(uuid)";
const LISTA = "public.devolucoes_desfeitas_pela_loja(uuid[])";
const F_A = "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado";
const F_B = "270b-antes-a-loja-desfaz-o-registro-de-devolucao-ausente";
const AVISO = "registro_desfeito";

const U_CLIENTE = "a7180000-0000-4000-8000-000000000001";
const U_ADMIN = "a7180000-0000-4000-8000-000000000002";
const U_REBAIXADO = "a7180000-0000-4000-8000-000000000003";
const U_OUTRA = "a7180000-0000-4000-8000-000000000004";
const P_CAMISA = "a718aaaa-0000-4000-8000-000000000001";

async function valor(c, sql, params = []) {
  const r = await c.query(sql, params);
  return r.rows[0] ? r.rows[0][Object.keys(r.rows[0])[0]] : undefined;
}
const linha = async (c, sql, params = []) =>
  (await c.query(sql, params)).rows[0];
const logar = (c, id) =>
  c.query("SELECT set_config('app.rpc.user_id', $1, true)", [id ?? ""]);
// Admin rebaixado de verdade: o token antigo ainda diz admin (is_admin() passa), o banco já não (is_admin_atual() nega).
// Sem o token, o primeiro portão recusa antes e a guarda do admin atual não é exercitada.
const tokenAntigoDeAdmin = (c, id) =>
  c.query("SELECT set_config('request.jwt.claims', $1, true)", [
    id
      ? JSON.stringify({
          sub: id,
          role: "authenticated",
          app_metadata: { role: "admin" },
        })
      : "",
  ]);
const existe = (c, f) =>
  valor(c, "SELECT to_regprocedure($1) IS NOT NULL", [f]);

async function semear(c) {
  await c.query(
    "INSERT INTO public.store_config (id, origin_cep) VALUES (1, '38500-000') ON CONFLICT (id) DO NOTHING",
  );
  for (const [id, papel, meta] of [
    [U_CLIENTE, "customer", "{}"],
    [U_OUTRA, "customer", "{}"],
    [U_ADMIN, "admin", '{"role":"admin"}'],
    // Rebaixado: o JWT/auth.users ainda diz admin, o profiles não.
    [U_REBAIXADO, "customer", '{"role":"admin"}'],
  ]) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@loja.test', $2::jsonb) ON CONFLICT (id) DO NOTHING",
      [id, meta],
    );
    await c.query(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa sintética', $2) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role",
      [id, papel],
    );
  }
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria)
     VALUES ($1, 'Camisa da Prova', 59.90, 100000, true, 'Camisas') ON CONFLICT (id) DO NOTHING`,
    [P_CAMISA],
  );
}

/** Venda de balcão de verdade (registrar_venda_presencial), como o admin. */
async function balcao(c, cliente = U_CLIENTE) {
  await logar(c, U_ADMIN);
  const { id } = await linha(
    c,
    `SELECT (public.registrar_venda_presencial($1::jsonb, 'cash', $2::uuid, NULL, NULL, 20, 'desconto de balcão') #>> '{order,id}')::uuid AS id`,
    [
      JSON.stringify([{ product_id: P_CAMISA, variant_id: null, quantity: 2 }]),
      cliente,
    ],
  );
  const item = await valor(
    c,
    "SELECT id FROM public.marketplace_order_items WHERE order_id = $1",
    [id],
  );
  return { id, item };
}

/** Uma porta do banco como o PostgREST a chama: papel authenticated (ou anon) e o login da prova. */
async function comoApi(c, quem, sql, params, papel = "authenticated") {
  await logar(c, quem);
  await c.query(`SET ROLE ${papel}`);
  try {
    return (await c.query(sql, params)).rows[0].r;
  } finally {
    // Depois de um erro a transação fica abortada até o ROLLBACK TO do chamador; o RESET roda lá.
    await c.query("RESET ROLE").catch(() => {});
  }
}

const registrar = (c, p) =>
  comoApi(
    c,
    U_ADMIN,
    "SELECT public.admin_devolucao_registrar_na_loja($1::uuid, $2::jsonb, 'defeito', NULL, 'reembolso') AS r",
    [p.id, JSON.stringify([{ order_item_id: p.item, quantidade: 1 }])],
  );

const desfazer = (c, id, { quem = U_ADMIN, papel } = {}) =>
  comoApi(
    c,
    quem,
    "SELECT public.admin_devolucao_desfazer_registro($1::uuid) AS r",
    [id],
    papel,
  );

const desfeitas = (c, ids, quem) =>
  comoApi(
    c,
    quem,
    "SELECT public.devolucoes_desfeitas_pela_loja($1::uuid[]) AS r",
    [ids],
  );

/** Pedido do app, ENTREGUE há 2 dias e pago na mão, da cliente. */
async function pedidoDoApp(c) {
  const id = crypto.randomUUID();
  const item = crypto.randomUUID();
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, discount, shipping, status, canal,
        payment_method, payment_status, paid_at)
     VALUES ($1, $2, 'Pessoa sintética',
             jsonb_build_object('whatsapp', '5534999990000', 'shipping_option_id', 'local-delivery'),
             59.90, 59.90, 0, 0, 'delivered', 'online', 'pix', 'recebido_na_entrega', now())`,
    [id, U_CLIENTE],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, $3, 'Camisa da Prova', 1, 59.90)`,
    [item, id, P_CAMISA],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     VALUES ($1, 'shipping', 'delivered', now() - interval '2 days')`,
    [id],
  );
  return { id, item };
}

/** A devolução que a PRÓPRIA cliente abre num pedido entregue dela. */
async function daCliente(c) {
  const p = await pedidoDoApp(c);
  const r = await comoApi(
    c,
    U_CLIENTE,
    "SELECT public.solicitar_devolucao($1::uuid, $2::jsonb, 'defeito', NULL, 'reembolso', 'entrega_na_loja', $3::text[]) AS r",
    [
      p.id,
      JSON.stringify([{ order_item_id: p.item, quantidade: 1 }]),
      [`${U_CLIENTE}/foto.jpg`],
    ],
  );
  return { ...p, devolucao: r.id };
}

async function concluir(c, id) {
  await logar(c, U_ADMIN);
  const itens = (
    await c.query(
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [id],
    )
  ).rows.map((i) => ({ item_id: i.id, condicao: "nova", reestocar: true }));
  return c.query(
    "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
    [id, JSON.stringify(itens)],
  );
}

/** Tudo que o desfazer NÃO pode tocar. */
const intocaveis = (c, p) =>
  valor(
    c,
    `SELECT jsonb_build_object(
       'pedido', (SELECT to_jsonb(o) FROM public.marketplace_orders o WHERE o.id = $1),
       'estoque', (SELECT estoque FROM public.produtos WHERE id = $2),
       'reembolsos', (SELECT count(*) FROM public.order_refunds),
       'itens', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM public.devolucao_itens i
                   JOIN public.devolucoes d ON d.id = i.devolucao_id WHERE d.order_id = $1))::text`,
    [p.id, P_CAMISA],
  );

/** O que uma recusa ou um segundo toque não pode mudar. */
const retrato = (c) =>
  valor(
    c,
    `SELECT concat_ws('|',
       (SELECT md5(COALESCE(string_agg(d::text, ',' ORDER BY d.id), '')) FROM public.devolucoes d),
       (SELECT count(*) FROM public.devolucao_eventos),
       (SELECT count(*) FROM public.notificacoes))`,
  );

const avisos = async (c, id) =>
  (
    await c.query(
      "SELECT usuario_id, titulo, mensagem, dados->>'evento' AS evento FROM public.notificacoes WHERE dados->>'devolucao_id' = $1 ORDER BY dados->>'evento'",
      [id],
    )
  ).rows;

/** Recusa dentro de um savepoint: confere o SQLSTATE e que nada foi gravado. */
async function recusa(c, fn, { codigo, mensagem } = {}) {
  const antes = await retrato(c);
  await c.query("SAVEPOINT recusa");
  let erro = null;
  try {
    await fn();
  } catch (e) {
    erro = e;
  }
  await c.query("ROLLBACK TO SAVEPOINT recusa");
  await c.query("RESET ROLE");
  await c.query("RELEASE SAVEPOINT recusa");
  assert.ok(erro, "esperava uma recusa e passou");
  if (codigo) assert.equal(erro.code, codigo, erro.message);
  if (mensagem) assert.match(erro.message, mensagem);
  assert.equal(await retrato(c), antes, "a recusa gravou");
}

const PROVAS = [];
function prova(nome, corpo) {
  PROVAS.push({
    nome,
    corpo: async (c) => {
      await c.query("BEGIN");
      try {
        await semear(c);
        await corpo(c);
      } finally {
        await c.query("ROLLBACK");
      }
    },
  });
}

prova(
  "(desfaz) balcão com conta: cancelada com o evento da loja, um aviso neutro, pedido/estoque/dinheiro intactos, anular volta a valer e registra de novo",
  async (c) => {
    const p = await balcao(c);
    const { id, protocolo } = await registrar(c, p);
    const antes = await intocaveis(c, p);
    const avisosAntes = await avisos(c, id);

    const anular = () =>
      comoApi(
        c,
        U_ADMIN,
        "SELECT public.anular_venda_presencial($1::uuid, 'venda errada') AS r",
        [p.id],
      );
    await recusa(c, anular, { mensagem: /devolução/ });

    assert.deepEqual(await desfazer(c, id), {
      id,
      status: "cancelada",
      ja_desfeita: false,
    });
    assert.equal(await intocaveis(c, p), antes);
    const d = await linha(
      c,
      "SELECT status, origem, encerrada_em IS NOT NULL AS encerrada, concluida_em, resolucao_final FROM public.devolucoes WHERE id = $1",
      [id],
    );
    assert.deepEqual(d, {
      status: "cancelada",
      origem: "loja",
      encerrada: true,
      concluida_em: null,
      resolucao_final: null,
    });
    const eventos = (
      await c.query(
        "SELECT de_status, para_status, ator, nota FROM public.devolucao_eventos WHERE devolucao_id = $1 ORDER BY id",
        [id],
      )
    ).rows;
    assert.equal(eventos.length, 4);
    assert.deepEqual(eventos[3], {
      de_status: "recebida",
      para_status: "cancelada",
      ator: "loja",
      nota: "A loja desfez este registro.",
    });
    const depois = await avisos(c, id);
    assert.equal(depois.length, avisosAntes.length + 1);
    assert.deepEqual(
      depois.filter((a) => a.evento === AVISO),
      [
        {
          usuario_id: U_CLIENTE,
          titulo: "Registro de devolução desfeito",
          mensagem: `A loja desfez o registro da devolução ${protocolo}. Nada muda no seu pedido.`,
          evento: AVISO,
        },
      ],
    );

    // Dá para registrar de novo, e a anulação da venda volta a valer (num galho desfeito).
    await c.query("SAVEPOINT anula");
    assert.equal((await anular()).order_id, p.id);
    await c.query("ROLLBACK TO SAVEPOINT anula");
    const nova = await registrar(c, p);
    assert.equal(nova.status, "recebida");
    assert.notEqual(nova.id, id);
  },
);

prova(
  "(sem conta) balcão sem cliente: desfaz sem gravar aviso nenhum",
  async (c) => {
    const p = await balcao(c, null);
    const { id } = await registrar(c, p);
    const total = await valor(
      c,
      "SELECT count(*)::int FROM public.notificacoes",
    );
    assert.equal((await desfazer(c, id)).status, "cancelada");
    assert.equal(
      await valor(c, "SELECT count(*)::int FROM public.notificacoes"),
      total,
    );
  },
);

prova(
  "(2 toques) a segunda chamada responde ja_desfeita e não grava nada",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    await desfazer(c, id);
    const antes = await retrato(c);
    assert.deepEqual(await desfazer(c, id), {
      id,
      status: "cancelada",
      ja_desfeita: true,
    });
    assert.equal(await retrato(c), antes);
  },
);

prova(
  "(recusas) a aberta pela cliente nunca passa: recebida, e cancelada por ela",
  async (c) => {
    const { devolucao } = await daCliente(c);
    const daClienteRecusa = () =>
      recusa(c, () => desfazer(c, devolucao), {
        codigo: "22023",
        mensagem: /aberta pela cliente/,
      });
    await daClienteRecusa();
    await c.query("SAVEPOINT cancelou");
    await comoApi(
      c,
      U_CLIENTE,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [devolucao],
    );
    await daClienteRecusa();
    assert.deepEqual(await desfeitas(c, [devolucao], U_ADMIN), []);
    await c.query("ROLLBACK TO SAVEPOINT cancelou");
    await logar(c, U_ADMIN);
    await c.query("SELECT public.admin_devolucao_decidir($1::uuid, true)", [
      devolucao,
    ]);
    await c.query(
      "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida')",
      [devolucao],
    );
    await daClienteRecusa();
  },
);

prova(
  "(recusas) o que já andou não se desfaz: concluída, reprovada, evento, condição ou campo gravado depois",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    const andou = () =>
      recusa(c, () => desfazer(c, id), {
        codigo: "22023",
        mensagem: /já andou depois do registro/,
      });
    const galhos = [
      () => concluir(c, id),
      async () => {
        await logar(c, U_ADMIN);
        await c.query(
          "SELECT public.admin_devolucao_reprovar($1::uuid, 'peça trocada')",
          [id],
        );
      },
      () =>
        c.query(
          "SELECT public.devolucao__registrar_evento($1::uuid, 'recebida', 'recebida', 'sistema', 'algo depois')",
          [id],
        ),
      () =>
        c.query(
          "UPDATE public.devolucao_itens SET condicao = 'nova' WHERE devolucao_id = $1",
          [id],
        ),
      () =>
        c.query(
          "UPDATE public.devolucoes SET codigo_rastreio = 'AB123456789BR' WHERE id = $1",
          [id],
        ),
    ];
    for (const galho of galhos) {
      await c.query("SAVEPOINT galho");
      await galho();
      await andou();
      await c.query("ROLLBACK TO SAVEPOINT galho");
    }
    // Controle: sem nada disso, a mesma devolução se desfaz.
    assert.equal((await desfazer(c, id)).status, "cancelada");
  },
);

prova(
  "(quem pode) cliente dona, admin rebaixado, anônimo e id que não existe",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    for (const quem of [U_CLIENTE, U_OUTRA, U_REBAIXADO]) {
      await recusa(c, () => desfazer(c, id, { quem }), { codigo: "42501" });
    }
    await tokenAntigoDeAdmin(c, U_REBAIXADO);
    await recusa(c, () => desfazer(c, id, { quem: U_REBAIXADO }), {
      codigo: "42501",
    });
    await tokenAntigoDeAdmin(c, null);
    await recusa(c, () => desfazer(c, id, { quem: null, papel: "anon" }), {
      codigo: "42501",
      mensagem: /permission denied/,
    });
    await recusa(c, () => desfazer(c, crypto.randomUUID()), {
      codigo: "P0002",
    });
  },
);

prova(
  "(lista) só o que a loja desfez: admin vê, a dona vê a dela, outra cliente não vê",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    assert.deepEqual(await desfeitas(c, [id], U_ADMIN), [], "ainda recebida");
    await desfazer(c, id);
    assert.deepEqual(await desfeitas(c, [id], U_ADMIN), [id]);
    assert.deepEqual(await desfeitas(c, [id], U_CLIENTE), [id]);
    assert.deepEqual(await desfeitas(c, [id], U_OUTRA), []);
    assert.deepEqual(await desfeitas(c, [id], U_REBAIXADO), []);
    assert.deepEqual(await desfeitas(c, [], U_ADMIN), []);
    await recusa(c, () => desfeitas(c, [id], null), { codigo: "42501" });
    await recusa(
      c,
      () =>
        desfeitas(
          c,
          Array.from({ length: 501 }, () => id),
          U_ADMIN,
        ),
      { codigo: "22023" },
    );
  },
);

/** Troca um trecho único do corpo vivo (mutante); a transação da prova desfaz. */
async function mutar(c, funcao, de, para) {
  const def = await valor(c, "SELECT pg_get_functiondef(to_regprocedure($1))", [
    funcao,
  ]);
  const corpo = def.replace(/\r\n/g, "\n");
  assert.equal(corpo.split(de).length - 1, 1, `alvo do mutante: ${de}`);
  await c.query(corpo.replace(de, () => para));
}

prova(
  "(mutantes) sem a guarda do que andou a concluída se desfaz; sem a do admin atual o rebaixado passa",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    await c.query("SAVEPOINT m1");
    await concluir(c, id);
    await mutar(
      c,
      DESFAZER,
      "RAISE EXCEPTION 'Esta devolução já andou depois do registro. Não dá mais para desfazer.' USING ERRCODE = '22023';",
      "NULL;",
    );
    assert.equal((await desfazer(c, id)).status, "cancelada");
    await c.query("ROLLBACK TO SAVEPOINT m1");
    await mutar(
      c,
      DESFAZER,
      "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
      "IF false THEN",
    );
    await tokenAntigoDeAdmin(c, U_REBAIXADO);
    assert.equal(
      (await desfazer(c, id, { quem: U_REBAIXADO })).status,
      "cancelada",
    );
  },
);

const atributos = (c) =>
  valor(
    c,
    "SELECT string_agg((to_jsonb(p) - 'oid')::text, ',' ORDER BY p.proname) FROM pg_proc p WHERE p.oid IN (to_regprocedure($1), to_regprocedure($2))",
    [DESFAZER, LISTA],
  );

async function conferirFicha(c, nome, esperado) {
  const { rows } = await c.query(ficha(nome));
  assert.ok(rows.length >= 4, nome);
  assert.equal(
    rows.every((r) => r.ok === true),
    esperado,
    `${nome}: ${JSON.stringify(rows.filter((r) => !r.ok))}`,
  );
}

prova(
  "(migration) reaplicar 2x e CRLF; rollback retira as duas e mantém o desfeito; corpo alheio recusa; fichas 270a/270b",
  async (c) => {
    const p = await balcao(c);
    const { id } = await registrar(c, p);
    await desfazer(c, id);
    await conferirFicha(c, F_A, true);
    await conferirFicha(c, F_B, false);
    const attr = await atributos(c);
    const gravado = await retrato(c);
    await c.query(MIGRATION);
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    assert.equal(await retrato(c), gravado);
    await c.query(MIGRATION);
    assert.equal(await atributos(c), attr);

    await c.query(ROLLBACK);
    await c.query(ROLLBACK);
    assert.equal(await existe(c, DESFAZER), false);
    assert.equal(await existe(c, LISTA), false);
    assert.equal(await retrato(c), gravado, "o desfeito continua desfeito");
    await conferirFicha(c, F_A, false);
    await conferirFicha(c, F_B, true);
    await c.query(MIGRATION);
    await conferirFicha(c, F_A, true);

    for (const funcao of [DESFAZER, LISTA]) {
      await c.query("SAVEPOINT alheio");
      await mutar(c, funcao, "\nBEGIN\n", "\n-- alheio\nBEGIN\n");
      for (const sql of [MIGRATION, ROLLBACK]) {
        await recusa(c, () => c.query(sql), {
          mensagem: /B1_BASELINE_DIVERGENT/,
        });
      }
      await c.query("ROLLBACK TO SAVEPOINT alheio");
    }
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
/** Grava de verdade (o clone é descartado): a corrida precisa de duas transações vivas ao mesmo tempo. */
async function corrida(c, url, primeira, segunda, statusFinal) {
  await c.query("BEGIN");
  await semear(c);
  const p = await balcao(c);
  const { id } = await registrar(c, p);
  await c.query("COMMIT");
  const a = new Client({ connectionString: url });
  const b = new Client({ connectionString: url });
  await a.connect();
  await b.connect();
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    const pid = await valor(b, "SELECT pg_backend_pid()");
    await primeira(a, id);
    const doB = segunda(b, id).then(
      () => ({ ok: true }),
      (e) => ({ ok: false, codigo: e.code, mensagem: e.message }),
    );
    let esperando = false;
    for (let i = 0; i < 100 && !esperando; i++) {
      await new Promise((r) => setTimeout(r, 50));
      esperando = await valor(
        c,
        "SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = $1",
        [pid],
      );
    }
    assert.equal(esperando, true, "a segunda tinha de esperar a trava");
    await a.query("COMMIT");
    const r = await doB;
    assert.equal(r.ok, false, "as duas gravaram");
    assert.equal(r.codigo, "22023", r.mensagem);
    await b.query("ROLLBACK");
    assert.equal(
      await valor(c, "SELECT status FROM public.devolucoes WHERE id = $1", [
        id,
      ]),
      statusFinal,
    );
  } finally {
    await a.end().catch(() => {});
    await b.end().catch(() => {});
  }
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  try {
    await c.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  const todas = [
    ...PROVAS,
    {
      nome: "(corrida) desfazer x concluir: a conclusão espera a trava e é recusada",
      corpo: () =>
        corrida(
          c,
          url,
          (a, id) => desfazer(a, id),
          (b, id) => concluir(b, id),
          "cancelada",
        ),
    },
    {
      nome: "(corrida) concluir x desfazer: o desfazer espera a trava e é recusado",
      corpo: () =>
        corrida(
          c,
          url,
          (a, id) => concluir(a, id),
          (b, id) => desfazer(b, id),
          "concluida",
        ),
    },
  ];
  const linhas = [];
  let falhas = 0;
  try {
    for (const { nome, corpo } of todas) {
      try {
        await corpo(c);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`  FALHOU ${nome}\n    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end().catch(() => {});
  }
  anexarAoSummary(
    "Prova viva: a loja desfaz o registro de devolução (rpc-ci)",
    linhas.join("\n"),
  );
  if (falhas > 0) falhar("FALHOU", `${falhas} de ${todas.length} provas.`);
  console.log(`\n[desfaz] ${todas.length}/${todas.length} provas passaram.`);
}

main().catch((erro) => falhar("PROVA", erro.stack ?? String(erro)));
