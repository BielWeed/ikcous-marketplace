"use strict";
/* eslint-disable security/detect-non-literal-fs-filename --
 * Arquivos SQL locais do repositorio, todos com nomes literais fechados. */
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada vem de constante fechada deste arquivo (CONSULTA, QUEM, FUNCOES) ou do catalogo do Postgres efemero. */
/**
 * PROVA VIVA da migration 20261710000000_rpcs_paginadas_painel_escala.sql (Escala 300 Banco Fase 3:
 * T48-02, T48-03, T48-04 — hardening e otimizacao de get_admin_orders_paged, get_admin_reviews_paged,
 * get_reviews_metrics e get_admin_questions_paged) contra o Postgres 17 EFEMERO com as migrations
 * aplicadas do zero (rpc-ci, job bloqueante contrato-dinheiro).
 * Nunca conecta em banco de loja. Roda num CLONE proprio (rodar-isolado.cjs) que some no fim.
 *
 * O que prova:
 *  (a) 263a no banco recem-migrado (13/13 ok, rol fechado, papel authenticated + transaction_read_only),
 *      263b reprovando so os 4 md5 de corpo, e TODAS as 11 consultas historicas (8e, 9a, 25a, 86a, 92a,
 *      123a, 125a, 140a, 148a, 166a, 201a) passando 100% ok com a 1710 no ar; apos rollback, 263b passa
 *      13/13 ok e 263a reprova exatamente os 4 md5; defeitos plantados em ACL e search_path derrubam so o item certo;
 *  (b) idempotencia (rollback 2x + apply LF, CRLF, LF) preservando OID, assinatura, dono, atributos e ACL,
 *      pre-voo B1_BASELINE_DIVERGENT nos dois sentidos (migration e rollback via SAVEPOINT) e mutante
 *      B2_POSTFLIGHT_FAILED;
 *  (c) matriz de seguranca nas 4 RPCs: anon (42501), cliente authenticated (Acesso negado), EX-ADMIN
 *      (JWT role=admin, profiles.role=customer -> Acesso negado) e admin atual (OK);
 *  (d) equivalencia EXATA antes (pos-rollback) vs depois (1710) nas 4 RPCs com fixtures reais:
 *      pedidos (sem busca, filtros, pagina vazia preservando total_count, busca acentuada, cupom, rastreio,
 *      produto, telefone com +55, whatsapp em customer_data, sufixo 6-char priorizado 1o, nome historico da
 *      variacao da 20261410, address nulo vs populado), avaliacoes (sem filtro, pendente, sem_resposta, nota,
 *      busca, pagina vazia preservando os 4 agregados filtrados + 4 globais so das publicadas, user nulo vs
 *      full_name nulo), get_reviews_metrics (publicadas, nota, busca por comentario/public_profiles.full_name/
 *      produtos.nome) e perguntas (all, pending com p_page_size=1 do sino/sidebar, busca, pagina vazia
 *      preservando total_count, is_verified, answers, user nulo);
 *  (e) limites que doem (hardening de paginacao): CONTROLE pos-rollback quebra em p_page=-1 (2201X),
 *      p_page_size=-1 (2201W) e p_page=2147483647,p_page_size=100 (22003); DEPOIS da 1710, as 3 RPCs
 *      paginadas respondem sem erro para p_page=-5, p_page_size=0/-10/NULL/100/500 e p_page=2147483647;
 *  (f) massa sintetica (3000 pedidos, 250 avaliacoes, 250 perguntas + VACUUM ANALYZE): prova teto 100
 *      (p_page_size=500 -> 100 linhas; p_page_size=100 -> 100 linhas preservando CSV) e EXPLAIN (COSTS OFF)
 *      confirmando uso de idx_marketplace_orders_payment_status_created_id (sem Sort/CASE),
 *      idx_questions_created_at_desc (sem JOIN profiles/produtos) e EXISTS semi-join em get_reviews_metrics.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/rpcs-paginadas-painel-escala-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "../..");
const NOME = "20261710000000_rpcs_paginadas_painel_escala.sql";
const ler = (rel) =>
  fs.readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r/g, "");
const MIGRATION = ler(`supabase/migrations/${NOME}`);
const ROLLBACK = ler(`supabase/migrations/rollback-manual-${NOME}`);
// eslint-disable-next-line security/detect-non-literal-require -- caminho constante do proprio repositorio
const CONF = require(
  path.join(RAIZ, "scripts", "publicacao", "conferir-banco.cjs"),
);

const A263 = "263a-conferir-rpcs-paginadas-painel-escala-aplicado";
const B263 = "263b-antes-rpcs-paginadas-painel-escala-base-vigente";
const HISTORICAS = [
  "8e-conferir-92-a-202-aplicado",
  "9a-conferir-60-a-66-aplicado",
  "25a-conferir-media-de-avaliacoes-so-admin",
  "86a-conferir-ex-admin-no-resto-do-painel-aplicado",
  "92a-conferir-a-busca-de-pedido-pelo-numero-aplicado",
  "123a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-aplicado",
  "125a-conferir-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-aplicado",
  "140a-conferir-as-listas-do-painel-nao-repetem-ninguem-aplicado",
  "148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado",
  "166a-conferir-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-aplicado",
  "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado",
];

const CONSULTA = Object.fromEntries(
  [A263, B263, ...HISTORICAS].map((nome) => [
    nome,
    ler(`scripts/publicacao/consultas/${nome}.sql`),
  ]),
);
const ROL_A = CONF.ROL_FECHADO_POR_CONSULTA[A263];
const ROL_B = CONF.ROL_FECHADO_POR_CONSULTA[B263];

const FUNCOES = [
  {
    nome: "get_admin_orders_paged",
    assinatura:
      "public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)",
    hashAntes: "bfef98c2eeeaf9014d92d3e4cd97764d",
    hashDepois: "fd18e1ac8141196bebf8caffb2c68a38",
  },
  {
    nome: "get_admin_questions_paged",
    assinatura: "public.get_admin_questions_paged(text,text,integer,integer)",
    hashAntes: "b81c0e320713adacfb5bf60ff1a8f100",
    hashDepois: "ff294685f31d3cf44f91d44263a5e979",
  },
  {
    nome: "get_admin_reviews_paged",
    assinatura:
      "public.get_admin_reviews_paged(text,text,integer,integer,text)",
    hashAntes: "21ba271d66edd776cab2443d32800db7",
    hashDepois: "16d2dc9ca78a2cade31931cc1bd383dc",
  },
  {
    nome: "get_reviews_metrics",
    assinatura: "public.get_reviews_metrics(text,integer)",
    hashAntes: "971268999fce410628356d65b99fbca5",
    hashDepois: "51d4b6decc4fd3e9d420525c0086a1ee",
  },
];

const SO = (rol, ...trechos) =>
  rol.filter((item) => trechos.some((t) => item.includes(t))).sort();

// Fixtures UUIDs (b1710...)
const U_ADMIN = "b1710000-0000-4000-8000-000000000001";
const U_EX_ADMIN = "b1710000-0000-4000-8000-000000000002";
const U_CLI_A = "b1710000-0000-4000-8000-0000000000a1";
const U_CLI_B = "b1710000-0000-4000-8000-0000000000b2";
const U_CLI_C = "b1710000-0000-4000-8000-0000000000c3";
const U_CLI_D = "b1710000-0000-4000-8000-0000000000d4";
const U_CLI_E = "b1710000-0000-4000-8000-0000000000e5";
const PROD_1 = "b1710000-0000-4000-8000-000000000101";
const PROD_2 = "b1710000-0000-4000-8000-000000000102";
const VAR_1 = "b1710000-0000-4000-8000-000000000111";
const ADDR_1 = "b1710000-0000-4000-8000-000000000201";
const ORD_1 = "b1710000-0000-4000-8000-000000000301";
const ORD_2 = "b1710000-0000-4000-8000-000000000302";
const ORD_3 = "b1710000-0000-4000-8000-000000000303";
const ORD_4 = "b1710000-0000-4000-8000-000000000304";
const REV_1 = "b1710000-0000-4000-8000-000000000401";
const REV_2 = "b1710000-0000-4000-8000-000000000402";
const REV_3 = "b1710000-0000-4000-8000-000000000403";
const REV_4 = "b1710000-0000-4000-8000-000000000404";
const Q_1 = "b1710000-0000-4000-8000-000000000501";
const Q_2 = "b1710000-0000-4000-8000-000000000502";
const Q_3 = "b1710000-0000-4000-8000-000000000503";
const A_1 = "b1710000-0000-4000-8000-000000000601";

const claims = (uid, papel) =>
  JSON.stringify({
    sub: uid,
    role: "authenticated",
    app_metadata: papel ? { role: papel } : {},
  });

const QUEM = {
  admin: {
    papel: "authenticated",
    uid: U_ADMIN,
    jwt: claims(U_ADMIN, "admin"),
  },
  exAdmin: {
    papel: "authenticated",
    uid: U_EX_ADMIN,
    jwt: claims(U_EX_ADMIN, "admin"),
  },
  cliente: {
    papel: "authenticated",
    uid: U_CLI_A,
    jwt: claims(U_CLI_A, "customer"),
  },
  anon: { papel: "anon", uid: "", jwt: "" },
};

async function emTransacao(c, acao) {
  await c.query("BEGIN");
  try {
    return await acao();
  } finally {
    await c.query("ROLLBACK");
  }
}

async function recusa(c, sql, padrao) {
  await c.query("SAVEPOINT recusa1710");
  try {
    await assert.rejects(() => c.query(sql), padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa1710");
    await c.query("RELEASE SAVEPOINT recusa1710");
  }
}

async function consulta(c, nome, { comoAuthenticated = true } = {}) {
  await c.query("SAVEPOINT consulta1710");
  try {
    assert.equal(CONF.contarStatements(CONSULTA[nome]), 1, `${nome}: 1 stmt`);
    if (comoAuthenticated) {
      await c.query("SET LOCAL ROLE authenticated");
    }
    await c.query("SET LOCAL transaction_read_only = on");
    const { rows } = await c.query(CONSULTA[nome]);
    const rol = CONF.ROL_FECHADO_POR_CONSULTA[nome];
    if (rol) {
      assert.equal(
        CONF.estruturaDoRolFechado(rows, rol),
        null,
        `${nome}: estrutura do rol fechado`,
      );
    }
    for (const l of rows) {
      assert.equal(typeof l.ok, "boolean", `${nome}: ok nao booleano`);
    }
    return rows
      .filter((l) => !l.ok)
      .map((l) => l.item)
      .sort();
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT consulta1710");
    await c.query("RELEASE SAVEPOINT consulta1710");
  }
}

async function comoQuem(c, chave, sql, params = []) {
  const q = QUEM[chave];
  await c.query("SAVEPOINT quem1710");
  try {
    await c.query(`SET LOCAL ROLE ${q.papel}`);
    await c.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [q.uid, q.jwt],
    );
    const r = await c.query(sql, params);
    return { ok: true, rows: r.rows };
  } catch (erro) {
    return { ok: false, code: erro.code, message: erro.message };
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT quem1710");
    await c.query("RELEASE SAVEPOINT quem1710");
  }
}

async function retratoFuncoes(c) {
  const { rows } = await c.query(
    `SELECT p.oid,
            p.proname,
            md5(replace(p.prosrc, chr(13), '')) AS hash,
            to_jsonb(p) - 'prosrc' AS atributos,
            pg_get_function_arguments(p.oid) AS argumentos,
            pg_get_function_result(p.oid) AS resultado
       FROM pg_catalog.pg_proc p
      WHERE p.oid IN (
        to_regprocedure($1),
        to_regprocedure($2),
        to_regprocedure($3),
        to_regprocedure($4)
      )
      ORDER BY p.proname`,
    FUNCOES.map((f) => f.assinatura),
  );
  assert.equal(rows.length, 4);
  return rows;
}

async function semearFixtures(c) {
  await c.query("GRANT USAGE ON SCHEMA auth TO anon, authenticated");
  await c.query("GRANT USAGE ON SCHEMA extensions TO anon, authenticated");

  const usuarios = [
    [U_ADMIN, "admin", "admin", "Admin 1710", null],
    [U_EX_ADMIN, "admin", "customer", "Ex Admin 1710", null],
    [U_CLI_A, "customer", "customer", "João Ávila", "https://ex.invalid/a.png"],
    [U_CLI_B, "customer", "customer", null, null],
    [U_CLI_C, "customer", "customer", "Ana Pergunta", null],
    [U_CLI_D, "customer", "customer", "Carlos Souza", null],
    [U_CLI_E, "customer", "customer", "Elena Pendente", null],
  ];
  for (const [id, metaRole, profRole, fullName, avatar] of usuarios) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $2, $3::jsonb)",
      [
        id,
        `${id}@rpcs1710.fixture.invalid`,
        JSON.stringify({ role: metaRole }),
      ],
    );
    await c.query(
      `INSERT INTO public.profiles (id, full_name, role, avatar_url)
       VALUES ($1::uuid, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, avatar_url = EXCLUDED.avatar_url`,
      [id, fullName, profRole, avatar],
    );
    await c.query(
      `INSERT INTO public.public_profiles (id, full_name, avatar_url)
       VALUES ($1::uuid, $2, $3)
       ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, avatar_url = EXCLUDED.avatar_url`,
      [id, fullName, avatar],
    );
  }

  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, imagem_url, imagem_urls)
     VALUES ($1, 'Tênis Café Esportivo', 200, 50, true, 'https://ex.invalid/p1.png', ARRAY['https://ex.invalid/p1.png']),
            ($2, 'Camiseta Básica', 80, 50, true, 'https://ex.invalid/p2.png', ARRAY['https://ex.invalid/p2.png'])`,
    [PROD_1, PROD_2],
  );
  await c.query(
    "INSERT INTO public.product_variants (id, product_id, name, value) VALUES ($1, $2, 'Cor', 'Azul')",
    [VAR_1, PROD_1],
  );
  await c.query(
    `INSERT INTO public.user_addresses (id, user_id, name, recipient_name, cep, street, number, neighborhood, city, state)
     VALUES ($1, $2, 'Casa', 'João Ávila', '01001000', 'Rua A', '10', 'Centro', 'São Paulo', 'SP')`,
    [ADDR_1, U_CLI_A],
  );

  // ORD_1: entregue, pago, online, telefone com mascara, cupom, rastreio, endereco e variacao historica Cor/Azul.
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data, address_id, total, subtotal, status, canal,
        payment_method, payment_status, coupon_code, tracking_code, created_at)
     VALUES
       ($1, $2, 'João Ávila', '(11) 98765-4321', '{"whatsapp":"11987654321"}'::jsonb, $3, 200, 200, 'delivered', 'online',
        'online', 'pago', 'PROMO10', 'BR123456', '2026-11-10T10:00:00Z')`,
    [ORD_1, U_CLI_A, ADDR_1],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, variant_id, product_name, quantity, price)
     VALUES ($1, $2, $3, 'Tênis Café Esportivo', 1, 200)`,
    [ORD_1, PROD_1, VAR_1],
  );
  // Renomeia a variante depois do pedido para testar congelamento historico da 20261410.
  await c.query(
    "UPDATE public.product_variants SET name = 'Tom', value = 'Verde' WHERE id = $1",
    [VAR_1],
  );

  // ORD_2: pendente, payment_status NULL (sem_cobranca), presencial, telefone so em customer_data->>'whatsapp'.
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data, address_id, total, subtotal, status, canal,
        payment_method, payment_status, created_at)
     VALUES
       ($1, $2, 'Maria Balcão', NULL, '{"whatsapp":"5511999998888"}'::jsonb, NULL, 80, 80, 'pending', 'presencial',
        'presencial', NULL, '2026-11-12T10:00:00Z')`,
    [ORD_2, U_CLI_B],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, 'Camiseta Básica', 1, 80)`,
    [ORD_2, PROD_2],
  );

  // ORD_3 (sufixo 000303, mais antigo) e ORD_4 (telefone contem 000303, mais novo):
  // busca por '000303' deve trazer ORD_3 PRIMEIRO pela prioridade de sufixo 6-char.
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data, total, subtotal, status, canal,
        payment_method, payment_status, created_at)
     VALUES
       ($1, $2, 'Carlos Cancelado', '11911112222', '{}'::jsonb, 120, 120, 'cancelled', 'online',
        'online', 'estornado', '2026-11-11T10:00:00Z'),
       ($3, $4, 'Cliente Telefone Sufixo', '11900030399', '{}'::jsonb, 150, 150, 'processing', 'online',
        'online', 'pago', '2026-11-15T10:00:00Z')`,
    [ORD_3, U_CLI_D, ORD_4, U_CLI_A],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, 'Tênis Café Esportivo', 1, 150)`,
    [ORD_4, PROD_1],
  );

  // Reviews: 2 publicadas (5 verificada/respondida, 3 nao verificada/sem resposta) + 2 pendentes (1 Elena, 4 reply so espacos).
  await c.query(
    `INSERT INTO public.reviews (id, product_id, user_id, rating, comment, status, verified, merchant_reply, created_at)
     VALUES
       ($1, $5, $7, 5, 'Ótimo tênis café', 'publicada', true, 'Obrigado!', '2026-11-10T10:00:00Z'),
       ($2, $6, $8, 3, 'Regular', 'publicada', false, NULL, '2026-11-11T10:00:00Z'),
       ($3, $5, $10, 1, 'Aguardando moderação', 'pendente', false, NULL, '2026-11-12T10:00:00Z'),
       ($4, $6, $9, 4, 'Bom atendimento', 'pendente', true, '   ', '2026-11-13T10:00:00Z')`,
    [
      REV_1,
      REV_2,
      REV_3,
      REV_4,
      PROD_1,
      PROD_2,
      U_CLI_A,
      U_CLI_B,
      U_CLI_D,
      U_CLI_E,
    ],
  );

  // Questions: Q_1 (CLI_A + PROD_1 -> is_verified=true, com resposta), Q_2 (CLI_B full_name NULL, pendente), Q_3 (CLI_C sem row em profiles -> user NULL, pendente, mais nova).
  await c.query(
    `INSERT INTO public.questions (id, product_id, user_id, question, created_at)
     VALUES
       ($1, $4, $6, 'Esse tênis café tem forma grande?', '2026-11-10T10:00:00Z'),
       ($2, $5, $7, 'A camiseta encolhe?', '2026-11-11T10:00:00Z'),
       ($3, $4, $8, 'Qual o prazo de entrega?', '2026-11-12T10:00:00Z')`,
    [Q_1, Q_2, Q_3, PROD_1, PROD_2, U_CLI_A, U_CLI_B, U_CLI_C],
  );
  await c.query(
    `INSERT INTO public.answers (id, question_id, user_id, answer, created_at)
     VALUES ($1, $2, $3, 'Forma normal, pode pedir seu numero.', '2026-11-10T12:00:00Z')`,
    [A_1, Q_1, U_ADMIN],
  );
}

async function rodarMatrizEquivalencia(c) {
  const chamar = async (sql, params) => {
    const r = await comoQuem(c, "admin", sql, params);
    assert.equal(r.ok, true, `chamada falhou: ${r.code} ${r.message} (${sql})`);
    return r.rows;
  };

  return {
    orders: {
      padrao: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      open: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'open', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      pending: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'pending', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      pago: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 10, 'pago', 'all') AS r",
        )
      )[0].r,
      semCobranca: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 10, 'sem_cobranca', 'all') AS r",
        )
      )[0].r,
      presencial: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 10, 'all', 'presencial') AS r",
        )
      )[0].r,
      periodo: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '2026-11-11T00:00:00Z', '2026-11-13T00:00:00Z', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      paginaVaziaSemBusca: (
        await chamar(
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 5, 2, 'all', 'all') AS r",
        )
      )[0].r,
      buscaNomeAcento: (
        await chamar(
          "SELECT public.get_admin_orders_paged('joao avila', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaCupom: (
        await chamar(
          "SELECT public.get_admin_orders_paged('promo10', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaRastreio: (
        await chamar(
          "SELECT public.get_admin_orders_paged('br123456', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaProduto: (
        await chamar(
          "SELECT public.get_admin_orders_paged('tenis cafe', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaTelefoneMais55: (
        await chamar(
          "SELECT public.get_admin_orders_paged('+55 (11) 98765-4321', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaWhatsappJson: (
        await chamar(
          "SELECT public.get_admin_orders_paged('5511999998888', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      buscaSufixo6Char: (
        await chamar(
          "SELECT public.get_admin_orders_paged('000303', 'all', '', '', 0, 10, 'all', 'all') AS r",
        )
      )[0].r,
      paginaVaziaComBusca: (
        await chamar(
          "SELECT public.get_admin_orders_paged('000303', 'all', '', '', 5, 2, 'all', 'all') AS r",
        )
      )[0].r,
    },
    reviews: {
      todas: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('', 'all', 0, 10, 'todas') AS r",
        )
      )[0].r,
      pendentes: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('', 'all', 0, 10, 'pendente') AS r",
        )
      )[0].r,
      semResposta: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('', 'all', 0, 10, 'sem_resposta') AS r",
        )
      )[0].r,
      nota5: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('', '5', 0, 10, 'todas') AS r",
        )
      )[0].r,
      paginaVaziaSemBusca: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('', 'all', 5, 2, 'todas') AS r",
        )
      )[0].r,
      buscaComentario: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('tenis cafe', 'all', 0, 10, 'todas') AS r",
        )
      )[0].r,
      buscaCliente: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('joao', 'all', 0, 10, 'todas') AS r",
        )
      )[0].r,
      buscaProduto: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('camiseta', 'all', 0, 10, 'todas') AS r",
        )
      )[0].r,
      paginaVaziaComBusca: (
        await chamar(
          "SELECT public.get_admin_reviews_paged('camiseta', 'all', 5, 2, 'todas') AS r",
        )
      )[0].r,
    },
    metrics: {
      tudo: await chamar(
        "SELECT * FROM public.get_reviews_metrics(NULL, NULL)",
      ),
      vazio: await chamar("SELECT * FROM public.get_reviews_metrics('', NULL)"),
      nota5: await chamar("SELECT * FROM public.get_reviews_metrics(NULL, 5)"),
      comentario: await chamar(
        "SELECT * FROM public.get_reviews_metrics('tênis', NULL)",
      ),
      perfilPublico: await chamar(
        "SELECT * FROM public.get_reviews_metrics('Ávila', NULL)",
      ),
      produto: await chamar(
        "SELECT * FROM public.get_reviews_metrics('Camiseta', NULL)",
      ),
      soPendenteExcluida: await chamar(
        "SELECT * FROM public.get_reviews_metrics('moderação', NULL)",
      ),
    },
    questions: {
      todas: (
        await chamar(
          "SELECT public.get_admin_questions_paged('', 'all', 0, 10) AS r",
        )
      )[0].r,
      sinoPendente1: (
        await chamar(
          "SELECT public.get_admin_questions_paged('', 'pending', 0, 1) AS r",
        )
      )[0].r,
      paginaVaziaSemBusca: (
        await chamar(
          "SELECT public.get_admin_questions_paged('', 'all', 5, 2) AS r",
        )
      )[0].r,
      buscaPergunta: (
        await chamar(
          "SELECT public.get_admin_questions_paged('cafe', 'all', 0, 10) AS r",
        )
      )[0].r,
      buscaCliente: (
        await chamar(
          "SELECT public.get_admin_questions_paged('avila', 'all', 0, 10) AS r",
        )
      )[0].r,
      buscaProdutoPendente: (
        await chamar(
          "SELECT public.get_admin_questions_paged('camiseta', 'pending', 0, 10) AS r",
        )
      )[0].r,
      paginaVaziaComBusca: (
        await chamar(
          "SELECT public.get_admin_questions_paged('cafe', 'all', 5, 2) AS r",
        )
      )[0].r,
    },
  };
}

// ---------------------------------------------------------------------------
// Provas
// ---------------------------------------------------------------------------

const PROVAS = [];
const provar = (nome, corpo) => PROVAS.push({ nome, corpo });

provar(
  "(a) 263a 13/13 ok + 263b reprova so 4 md5 + todas as 11 consultas historicas passam 100% + rollback inverte 263a/263b + defeitos plantados",
  async (c) => {
    await emTransacao(c, async () => {
      assert.deepEqual(await consulta(c, A263), []);
      assert.deepEqual(await consulta(c, B263), SO(ROL_B, "corpo exato (md5)"));

      for (const h of HISTORICAS) {
        const falhas = await consulta(c, h, { comoAuthenticated: false });
        assert.deepEqual(
          falhas,
          [],
          `consulta historica ${h} falhou com a 1710 no ar: ${falhas.join(", ")}`,
        );
      }

      await c.query(ROLLBACK);
      assert.deepEqual(await consulta(c, B263), []);
      assert.deepEqual(await consulta(c, A263), SO(ROL_A, "corpo exato (md5)"));
    });

    // Defeito plantado 1: GRANT EXECUTE para anon derruba exatamente o item ACL.
    await emTransacao(c, async () => {
      await c.query(
        "GRANT EXECUTE ON FUNCTION public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text) TO anon",
      );
      assert.deepEqual(await consulta(c, A263), [
        "get_admin_orders_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
      ]);
    });

    // Defeito plantado 2: ALTER FUNCTION search_path derruba exatamente o item de atributos.
    await emTransacao(c, async () => {
      await c.query(
        "ALTER FUNCTION public.get_reviews_metrics(text,integer) SET search_path TO 'public', 'extensions'",
      );
      assert.deepEqual(await consulta(c, A263), [
        "get_reviews_metrics: assinatura e atributos conhecidos",
      ]);
    });
  },
);

provar(
  "(b) idempotencia (rollback 2x + apply LF/CRLF/LF) preservando OID/atributos/ACL + B1_BASELINE_DIVERGENT nos 2 sentidos + mutante B2_POSTFLIGHT_FAILED",
  async (c) => {
    await emTransacao(c, async () => {
      const depois = await retratoFuncoes(c);
      assert.deepEqual(
        depois.map((r) => [r.proname, r.hash]),
        FUNCOES.map((f) => [f.nome, f.hashDepois]),
      );

      await c.query(ROLLBACK);
      await c.query(ROLLBACK);
      const antes = await retratoFuncoes(c);
      assert.deepEqual(
        antes.map((r) => [r.proname, r.hash]),
        FUNCOES.map((f) => [f.nome, f.hashAntes]),
      );
      assert.deepEqual(
        antes.map((r) => ({
          oid: r.oid,
          atributos: r.atributos,
          argumentos: r.argumentos,
          resultado: r.resultado,
        })),
        depois.map((r) => ({
          oid: r.oid,
          atributos: r.atributos,
          argumentos: r.argumentos,
          resultado: r.resultado,
        })),
        "rollback mudou OID, atributos, assinatura ou ACL",
      );

      for (const texto of [
        MIGRATION,
        MIGRATION.replace(/\n/g, "\r\n"),
        MIGRATION,
      ]) {
        await c.query(texto);
        assert.deepEqual(await retratoFuncoes(c), depois);
        assert.deepEqual(await consulta(c, A263), []);
      }
    });

    // Pre-voo B1_BASELINE_DIVERGENT nos dois sentidos (corpo estranho em get_reviews_metrics).
    const corpoEstranho = `
      CREATE OR REPLACE FUNCTION public.get_reviews_metrics(p_search text DEFAULT NULL::text, p_rating integer DEFAULT NULL::integer)
      RETURNS TABLE(average_rating numeric, total_verified bigint, total_replied bigint)
      LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
      AS $fn$ BEGIN RETURN; END; $fn$;
    `;
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await c.query(corpoEstranho);
      const retratoAntes = await retratoFuncoes(c);
      await recusa(c, MIGRATION, /B1_BASELINE_DIVERGENT:/);
      assert.deepEqual(await retratoFuncoes(c), retratoAntes);
    });
    await emTransacao(c, async () => {
      await c.query(corpoEstranho);
      const retratoAntes = await retratoFuncoes(c);
      await recusa(c, ROLLBACK, /B1_BASELINE_DIVERGENT:/);
      assert.deepEqual(await retratoFuncoes(c), retratoAntes);
    });

    // Mutante de pos-voo: altera um comentario no corpo da migration sem mudar o hash esperado -> B2_POSTFLIGHT_FAILED.
    const trechoAlvo =
      "-- Troca os dois array_agg(id) sem LIMIT por EXISTS semi-join (20261710000000).";
    assert.equal(MIGRATION.split(trechoAlvo).length - 1, 1);
    const mutante = MIGRATION.replace(
      trechoAlvo,
      `${trechoAlvo} /* mutante */`,
    );
    await emTransacao(c, async () => {
      await c.query(ROLLBACK);
      await recusa(c, mutante, /B2_POSTFLIGHT_FAILED:/);
      assert.deepEqual(await consulta(c, B263), []);
    });
  },
);

provar(
  "(c) matriz de seguranca nas 4 RPCs: anon (42501), cliente (Acesso negado), EX-ADMIN (Acesso negado) e admin atual (OK)",
  async (c) => {
    await emTransacao(c, async () => {
      await semearFixtures(c);
      const chamadas = [
        [
          "get_admin_orders_paged",
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 10, 'all', 'all') AS r",
        ],
        [
          "get_admin_reviews_paged",
          "SELECT public.get_admin_reviews_paged('', 'all', 0, 10, 'todas') AS r",
        ],
        [
          "get_reviews_metrics",
          "SELECT * FROM public.get_reviews_metrics(NULL, NULL)",
        ],
        [
          "get_admin_questions_paged",
          "SELECT public.get_admin_questions_paged('', 'all', 0, 10) AS r",
        ],
      ];

      for (const [nome, sql] of chamadas) {
        const rAnon = await comoQuem(c, "anon", sql);
        assert.equal(rAnon.ok, false, `${nome}: anon devia falhar`);
        assert.equal(rAnon.code, "42501", `${nome}: anon erro inesperado`);

        const rCli = await comoQuem(c, "cliente", sql);
        assert.equal(rCli.ok, false, `${nome}: cliente devia falhar`);
        assert.match(rCli.message, /Acesso negado/, `${nome}: cliente msg`);

        const rEx = await comoQuem(c, "exAdmin", sql);
        assert.equal(rEx.ok, false, `${nome}: ex-admin devia falhar`);
        assert.match(rEx.message, /Acesso negado/, `${nome}: ex-admin msg`);

        const rAdm = await comoQuem(c, "admin", sql);
        assert.equal(
          rAdm.ok,
          true,
          `${nome}: admin atual falhou: ${rAdm.message}`,
        );
      }
    });
  },
);

provar(
  "(d) equivalencia EXATA antes (pos-rollback) vs depois (1710) nas 4 RPCs + invariantes de pagina vazia, sufixo 6-char, nome historico, publicadas e user nulo",
  async (c) => {
    await emTransacao(c, async () => {
      await semearFixtures(c);

      const depois = await rodarMatrizEquivalencia(c);

      // Invariantes observaveis diretas com a 1710 no ar:
      assert.equal(Number(depois.orders.padrao.total_count), 4);
      assert.equal(depois.orders.paginaVaziaSemBusca.data.length, 0);
      assert.equal(Number(depois.orders.paginaVaziaSemBusca.total_count), 4);
      assert.deepEqual(
        depois.orders.buscaSufixo6Char.data.map((o) => o.id),
        [ORD_3, ORD_4],
        "sufixo 6-char (ORD_3) deve vir antes do pedido mais novo com telefone coincidente (ORD_4)",
      );
      assert.equal(depois.orders.paginaVaziaComBusca.data.length, 0);
      assert.equal(Number(depois.orders.paginaVaziaComBusca.total_count), 2);
      const ord1 = depois.orders.padrao.data.find((o) => o.id === ORD_1);
      const ord2 = depois.orders.padrao.data.find((o) => o.id === ORD_2);
      assert.equal(ord1.items[0].variacao_nome_na_compra, "Cor");
      assert.equal(ord1.items[0].variacao_valor_na_compra, "Azul");
      assert.ok(ord1.address && ord1.address.id === ADDR_1);
      assert.equal(ord2.address, null);

      // Reviews: 4 totais, 2 publicadas (media 4.0, 1 verificada, 1 respondida); pagina vazia preserva os 8 agregados!
      assert.equal(Number(depois.reviews.todas.total_count), 4);
      assert.equal(Number(depois.reviews.todas.global_total_count), 2);
      assert.equal(Number(depois.reviews.todas.global_average_rating), 4);
      assert.equal(Number(depois.reviews.todas.global_total_verified), 1);
      assert.equal(Number(depois.reviews.todas.global_total_replied), 1);
      assert.equal(depois.reviews.paginaVaziaSemBusca.data.length, 0);
      assert.equal(Number(depois.reviews.paginaVaziaSemBusca.total_count), 4);
      assert.equal(
        Number(depois.reviews.paginaVaziaSemBusca.global_total_count),
        2,
      );
      assert.equal(depois.reviews.paginaVaziaComBusca.data.length, 0);
      assert.equal(Number(depois.reviews.paginaVaziaComBusca.total_count), 2);
      assert.equal(
        Number(depois.reviews.paginaVaziaComBusca.global_total_count),
        2,
      );
      const rev2 = depois.reviews.todas.data.find((r) => r.id === REV_2);
      const rev3 = depois.reviews.todas.data.find((r) => r.id === REV_3);
      assert.deepEqual(rev2.user, { full_name: null });
      assert.deepEqual(rev3.user, { full_name: "Elena Pendente" });

      // get_reviews_metrics: so publicadas (pendente 'moderação' excluida).
      assert.equal(Number(depois.metrics.tudo[0].average_rating), 4);
      assert.equal(
        Number(depois.metrics.soPendenteExcluida[0].average_rating),
        0,
      );
      assert.equal(Number(depois.metrics.perfilPublico[0].total_verified), 1);

      // Questions: sino pendente com p_page_size = 1 devolve 1 item e total_count = 2.
      assert.equal(depois.questions.sinoPendente1.data.length, 1);
      assert.equal(Number(depois.questions.sinoPendente1.total_count), 2);
      assert.equal(depois.questions.paginaVaziaSemBusca.data.length, 0);
      assert.equal(Number(depois.questions.paginaVaziaSemBusca.total_count), 3);
      assert.equal(depois.questions.paginaVaziaComBusca.data.length, 0);
      assert.equal(Number(depois.questions.paginaVaziaComBusca.total_count), 2);
      const q1 = depois.questions.todas.data.find((q) => q.id === Q_1);
      const q2 = depois.questions.todas.data.find((q) => q.id === Q_2);
      const q3 = depois.questions.todas.data.find((q) => q.id === Q_3);
      assert.equal(q1.is_verified, true);
      assert.equal(q1.answers.length, 1);
      assert.equal(q2.is_verified, false);
      assert.deepEqual(q2.user, { full_name: null, avatar_url: null });
      assert.deepEqual(q3.user, {
        full_name: "Ana Pergunta",
        avatar_url: null,
      });

      // Comparacao estrita com o estado ANTES (pos-rollback):
      await c.query(ROLLBACK);
      const antes = await rodarMatrizEquivalencia(c);
      assert.deepEqual(
        depois,
        antes,
        "divergencia entre resultado da 1710 e corpos vigentes anteriores",
      );
    });
  },
);

provar(
  "(e) limites que doem (hardening de paginacao): controle pre-1710 quebra em 2201X/2201W/22003; pos-1710 protege p_page<0, p_page_size<=0/NULL e overflow int4",
  async (c) => {
    await emTransacao(c, async () => {
      await semearFixtures(c);

      // CONTROLE (pos-rollback): os 3 defeitos de paginacao existiam antes da 1710.
      await c.query(ROLLBACK);
      const controles = [
        [
          "orders p_page=-1",
          "SELECT public.get_admin_orders_paged('', 'all', '', '', -1, 10, 'all', 'all')",
          "2201X",
        ],
        [
          "orders p_page_size=-1",
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, -1, 'all', 'all')",
          "2201W",
        ],
        [
          "orders overflow int4",
          "SELECT public.get_admin_orders_paged('', 'all', '', '', 2147483647, 100, 'all', 'all')",
          "22003",
        ],
        [
          "reviews overflow int4",
          "SELECT public.get_admin_reviews_paged('', 'all', 2147483647, 100, 'todas')",
          "22003",
        ],
        [
          "questions overflow int4",
          "SELECT public.get_admin_questions_paged('', 'all', 2147483647, 100)",
          "22003",
        ],
      ];
      for (const [rotulo, sql, codigo] of controles) {
        const r = await comoQuem(c, "admin", sql);
        assert.equal(r.ok, false, `controle ${rotulo}: deveria falhar antes`);
        assert.equal(
          r.code,
          codigo,
          `controle ${rotulo}: esperado ${codigo}, veio ${r.code} (${r.message})`,
        );
      }

      // Re-aplica 1710 e confirma que TODOS os casos de borda respondem limpo.
      await c.query(MIGRATION);

      const bordasOrders = [
        ["p_page=-5", -5, 2, 2, 4],
        ["p_page_size=0", 0, 0, 1, 4],
        ["p_page_size=-10", 0, -10, 1, 4],
        ["p_page_size=NULL", 0, null, 4, 4],
        ["overflow int4", 2147483647, 100, 0, 4],
      ];
      for (const [rotulo, pg, sz, lenEsperado, totalEsperado] of bordasOrders) {
        const r = await comoQuem(
          c,
          "admin",
          "SELECT public.get_admin_orders_paged('', 'all', '', '', $1, $2, 'all', 'all') AS r",
          [pg, sz],
        );
        assert.equal(r.ok, true, `orders ${rotulo}: ${r.code} ${r.message}`);
        assert.equal(r.rows[0].r.data.length, lenEsperado, `orders ${rotulo}`);
        assert.equal(
          Number(r.rows[0].r.total_count),
          totalEsperado,
          `orders total ${rotulo}`,
        );
      }

      const bordasReviews = [
        ["p_page=-5", -5, 2, 2, 4],
        ["p_page_size=0", 0, 0, 1, 4],
        ["p_page_size=-10", 0, -10, 1, 4],
        ["p_page_size=NULL", 0, null, 4, 4],
        ["overflow int4", 2147483647, 100, 0, 4],
      ];
      for (const [
        rotulo,
        pg,
        sz,
        lenEsperado,
        totalEsperado,
      ] of bordasReviews) {
        const r = await comoQuem(
          c,
          "admin",
          "SELECT public.get_admin_reviews_paged('', 'all', $1, $2, 'todas') AS r",
          [pg, sz],
        );
        assert.equal(r.ok, true, `reviews ${rotulo}: ${r.code} ${r.message}`);
        assert.equal(r.rows[0].r.data.length, lenEsperado, `reviews ${rotulo}`);
        assert.equal(
          Number(r.rows[0].r.total_count),
          totalEsperado,
          `reviews total ${rotulo}`,
        );
        assert.equal(
          Number(r.rows[0].r.global_total_count),
          2,
          `reviews global ${rotulo}`,
        );
      }

      const bordasQuestions = [
        ["p_page=-5", -5, 2, 2, 3],
        ["p_page_size=0", 0, 0, 1, 3],
        ["p_page_size=-10", 0, -10, 1, 3],
        ["p_page_size=NULL", 0, null, 3, 3],
        ["overflow int4", 2147483647, 100, 0, 3],
      ];
      for (const [
        rotulo,
        pg,
        sz,
        lenEsperado,
        totalEsperado,
      ] of bordasQuestions) {
        const r = await comoQuem(
          c,
          "admin",
          "SELECT public.get_admin_questions_paged('', 'all', $1, $2) AS r",
          [pg, sz],
        );
        assert.equal(r.ok, true, `questions ${rotulo}: ${r.code} ${r.message}`);
        assert.equal(
          r.rows[0].r.data.length,
          lenEsperado,
          `questions ${rotulo}`,
        );
        assert.equal(
          Number(r.rows[0].r.total_count),
          totalEsperado,
          `questions total ${rotulo}`,
        );
      }
    });
  },
);

const VOL = (prefixo, g) =>
  `('${prefixo}-0000-4000-8000-' || lpad((${g})::text, 12, '0'))::uuid`;

async function semearMassaEscala(c) {
  await c.query("BEGIN");
  await c.query("GRANT USAGE ON SCHEMA auth TO anon, authenticated");
  await c.query("GRANT USAGE ON SCHEMA extensions TO anon, authenticated");
  await c.query("SET LOCAL session_replication_role = replica");
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data)
     VALUES ($1::uuid, 'admin1710massa@rpcs1710.fixture.invalid', '{"role":"admin"}'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [U_ADMIN],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role)
     VALUES ($1::uuid, 'Admin Massa 1710', 'admin')
     ON CONFLICT (id) DO UPDATE SET role = 'admin'`,
    [U_ADMIN],
  );
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo)
     VALUES ($1::uuid, 'Produto Massa 1710', 100, 500, true)
     ON CONFLICT (id) DO NOTHING`,
    [PROD_1],
  );
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, status, total, subtotal, canal, payment_method, payment_status, created_at, updated_at)
     SELECT
       ${VOL("b7100000", "g")},
       ${VOL("b7100001", "g")},
       'Cliente Massa ' || g,
       '{}'::jsonb,
       CASE WHEN g % 5 = 0 THEN 'cancelled' ELSE 'delivered' END,
       100,
       100,
       'online',
       'online',
       CASE WHEN g % 30 = 0 THEN 'aguardando' WHEN g % 4 = 0 THEN 'estornado' ELSE 'pago' END,
       now() - make_interval(mins => ((g * 7919) % 3000)),
       now() - make_interval(mins => ((g * 7919) % 3000))
     FROM generate_series(1, 3000) AS g`,
  );
  await c.query(
    `INSERT INTO public.reviews (id, product_id, user_id, rating, comment, status, verified, created_at)
     SELECT
       ${VOL("b7100002", "g")},
       '${PROD_1}'::uuid,
       ${VOL("b7100001", "g")},
       ((g % 5) + 1),
       'Comentario massa ' || g,
       CASE WHEN g % 3 = 0 THEN 'pendente' ELSE 'publicada' END,
       (g % 2 = 0),
       now() - make_interval(mins => g)
     FROM generate_series(1, 250) AS g`,
  );
  await c.query(
    `INSERT INTO public.questions (id, product_id, user_id, question, created_at)
     SELECT
       ${VOL("b7100003", "g")},
       '${PROD_1}'::uuid,
       ${VOL("b7100001", "g")},
       'Pergunta massa ' || g,
       now() - make_interval(mins => g)
     FROM generate_series(1, 250) AS g`,
  );
  await c.query("SET LOCAL session_replication_role = origin");
  await c.query("COMMIT");
  await c.query(
    "VACUUM ANALYZE public.marketplace_orders, public.reviews, public.questions, public.answers, public.public_profiles, public.produtos",
  );
}

provar(
  "(f) massa sintetica (3000 pedidos, 250 avaliacoes, 250 perguntas): teto 100 preservando CSV (100) e EXPLAIN (COSTS OFF) dos planos otimizados",
  async (c) => {
    await semearMassaEscala(c);

    await emTransacao(c, async () => {
      // Teto 100 (p_page_size=500 -> 100; p_page_size=100 -> 100 preservando exportacao CSV):
      const ord500 = await comoQuem(
        c,
        "admin",
        "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 500, 'all', 'all') AS r",
      );
      assert.equal(ord500.ok, true, ord500.message);
      assert.equal(ord500.rows[0].r.data.length, 100);
      assert.ok(Number(ord500.rows[0].r.total_count) >= 500);

      const ord100 = await comoQuem(
        c,
        "admin",
        "SELECT public.get_admin_orders_paged('', 'all', '', '', 0, 100, 'all', 'all') AS r",
      );
      assert.equal(ord100.ok, true, ord100.message);
      assert.equal(ord100.rows[0].r.data.length, 100);

      const rev500 = await comoQuem(
        c,
        "admin",
        "SELECT public.get_admin_reviews_paged('', 'all', 0, 500, 'todas') AS r",
      );
      assert.equal(rev500.ok, true, rev500.message);
      assert.equal(rev500.rows[0].r.data.length, 100);
      assert.ok(Number(rev500.rows[0].r.total_count) >= 250);
      assert.equal(
        rev500.rows[0].r.data[0].user,
        null,
        "review sem linha em profiles deve devolver user: null",
      );

      const q500 = await comoQuem(
        c,
        "admin",
        "SELECT public.get_admin_questions_paged('', 'all', 0, 500) AS r",
      );
      assert.equal(q500.ok, true, q500.message);
      assert.equal(q500.rows[0].r.data.length, 100);
      assert.ok(Number(q500.rows[0].r.total_count) >= 250);
      assert.equal(
        q500.rows[0].r.data[0].user,
        null,
        "question sem linha em profiles deve devolver user: null",
      );

      // EXPLAIN 1: pagina de orders sem busca (payment_status = 'aguardando', ORDER BY created_at DESC, id LIMIT 20):
      const expOrders = (
        await c.query(
          `EXPLAIN (COSTS OFF)
           SELECT o.*
           FROM public.marketplace_orders o
           WHERE o.payment_status = 'aguardando'
           ORDER BY o.created_at DESC, o.id
           LIMIT 20 OFFSET 0`,
        )
      ).rows
        .map((l) => l["QUERY PLAN"])
        .join("\n");
      assert.match(
        expOrders,
        /idx_marketplace_orders_payment_status_created_id/,
        `EXPLAIN orders nao usou idx_marketplace_orders_payment_status_created_id:\n${expOrders}`,
      );
      assert.doesNotMatch(
        expOrders,
        /\bSort\b/,
        `EXPLAIN orders ainda gerou Sort:\n${expOrders}`,
      );

      // CONTROLE EXPLAIN 1: o ORDER BY CASE antigo forcava Sort mesmo sem busca.
      const expOrdersControle = (
        await c.query(
          `EXPLAIN (COSTS OFF)
           SELECT o.*
           FROM public.marketplace_orders o
           WHERE o.payment_status = 'aguardando'
           ORDER BY CASE WHEN upper(right(o.id::text, 6)) = '' THEN 0 ELSE 1 END, o.created_at DESC, o.id
           LIMIT 20 OFFSET 0`,
        )
      ).rows
        .map((l) => l["QUERY PLAN"])
        .join("\n");
      assert.match(
        expOrdersControle,
        /\bSort\b/,
        `CONTROLE EXPLAIN orders nao gerou Sort com ORDER BY CASE:\n${expOrdersControle}`,
      );

      // EXPLAIN 2: sino/sidebar de questions sem busca (p_filter='pending', LIMIT 1):
      const expQuestions = (
        await c.query(
          `EXPLAIN (COSTS OFF)
           SELECT q.*
           FROM public.questions q
           WHERE NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id)
           ORDER BY q.created_at DESC
           LIMIT 1 OFFSET 0`,
        )
      ).rows
        .map((l) => l["QUERY PLAN"])
        .join("\n");
      assert.match(
        expQuestions,
        /idx_questions_created_at_desc/,
        `EXPLAIN questions nao usou idx_questions_created_at_desc:\n${expQuestions}`,
      );
      assert.doesNotMatch(
        expQuestions,
        /\b(profiles|produtos)\b/,
        `EXPLAIN questions ainda tocou profiles/produtos antes do LIMIT:\n${expQuestions}`,
      );

      // EXPLAIN 3: get_reviews_metrics com busca (EXISTS semi-join sem array_agg):
      const expMetrics = (
        await c.query(
          `EXPLAIN (COSTS OFF)
           SELECT COALESCE(AVG(r.rating), 0.0)::numeric,
                  COUNT(CASE WHEN r.verified = true THEN 1 END)::bigint,
                  COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)::bigint
           FROM public.reviews r
           WHERE r.status = 'publicada'
             AND (
               r.comment ILIKE '%massa%'
               OR EXISTS (SELECT 1 FROM public.public_profiles pp WHERE pp.id = r.user_id AND pp.full_name ILIKE '%massa%')
               OR EXISTS (SELECT 1 FROM public.produtos pr WHERE pr.id = r.product_id AND pr.nome ILIKE '%massa%')
             )`,
        )
      ).rows
        .map((l) => l["QUERY PLAN"])
        .join("\n");
      assert.match(
        expMetrics,
        /SubPlan|Semi Join|Index Scan/,
        `EXPLAIN metrics inesperado:\n${expMetrics}`,
      );
      assert.doesNotMatch(
        expMetrics,
        /array_agg/i,
        `EXPLAIN metrics nao pode usar array_agg:\n${expMetrics}`,
      );

      console.log(
        "   EXPLAIN orders (idx_marketplace_orders_payment_status_created_id, sem Sort): OK",
      );
      console.log(
        "   EXPLAIN questions (idx_questions_created_at_desc, sem profiles/produtos): OK",
      );
      console.log("   EXPLAIN metrics (EXISTS sem array_agg): OK");
    });
  },
);

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_rpcs_paginadas_painel_escala_viva",
    "Rode somente no clone criado por rodar-isolado.cjs.",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  let falhas = 0;
  try {
    for (const p of PROVAS) {
      try {
        await p.corpo(c, url);
        console.log(`[21710] OK   ${p.nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`[21710] FALHOU ${p.nome}\n${erro.stack || erro}`);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end();
  }
  console.log(`[21710] ${PROVAS.length - falhas}/${PROVAS.length} provas`);
  if (falhas > 0) process.exitCode = 1;
}

main().catch((erro) => {
  console.error("[21710]", erro);
  process.exitCode = 1;
});
