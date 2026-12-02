"use strict";

/**
 * Prova VIVA da migration 20261704000000 (a conta com 3 pedidos pelo app sem pagar espera 24 h) num Postgres EFEMERO, com os
 * papeis de verdade e a porta REAL do pagamento pelo app (`create_marketplace_order_v24`). O clone (rodar-isolado.cjs) e' a arvore
 * migrada: a 20261704000000 ja esta no ar. Cada caso roda numa transacao que termina em ROLLBACK (menos a corrida de duas conexoes,
 * que precisa de dado commitado e limpa o que criou).
 *
 *  O LIMITE         3 pedidos que VENCERAM (varredura real, expirar_pedidos_vencidos) -> o 4o e' recusado com a frase inteira, a data de
 *                   liberacao em Brasilia e o DETAIL; nada nasce e o estoque nao se mexe; com 2 o 3o passa (a fronteira).
 *  CANCELAR NAO ZERA  3 cancelados pela PROPRIA cliente (update_order_status_atomic) -> o 4o e' recusado; a ponte do estacionamento.
 *  SO O NAO PAGO    2 vencidos + 1 pago com atraso (pago_apos_expirar) passa; pago e depois cancelado pela loja, estornado, pago legado
 *                   sem data, recebido na mao, nao pago cancelado pela LOJA, pedido ainda aberto e cartao vivo em analise/verificacao nao
 *                   contam; PIX expirado e cartao sem cobranca viva continuam contando.
 *  A JANELA         pedido de mais de 24 h nao conta; o 4o passa quando o mais antigo completa 24 h; com mais de 3 a liberacao e' a do
 *                   pedido que faz a contagem cair abaixo do limite.
 *  QUEM NAO ENTRA   outra conta nao e afetada; pagar na entrega (v23), visitante e balcao passam; o pedido da loja/sistema idem.
 *  REPETIR O ENVIO  a mesma chave devolve o MESMO pedido (v24) e, direto no INSERT, cai no indice unico (23505), nunca no limite.
 *  CORRIDA          duas conexoes da mesma conta: a segunda ESPERA a primeira terminar e le a contagem ja atualizada (recusada); duas
 *                   com pedidos abertos passam as duas (a regra do socio: pedido aberto ainda nao terminou) -- documentado.
 *  PERMISSAO        ninguem executa a funcao do gatilho (anon, authenticated, service_role).
 *  MIGRATION        reaplicar 2x e em CRLF = mesmo catalogo; so objeto novo; rollback tira gatilho e funcao sem residuo e e idempotente;
 *                   o pre-voo recusa SEM escrever; o pos-voo recusa cada estrago; a trava aberta falha limpa em 5 s.
 *  MUTANTES         3->4, sem a janela, sem o filtro da conta, sem o lock, sem o atalho da chave, sem cada condicao do "nunca pago",
 *                   sem "quem cancelou", sem o vencido-sem-varredura e sem o gatilho: vermelho.
 *  CONSULTAS        257a positiva depois e negativa antes; 257b positiva nos dois.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@127.0.0.1:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs
 */

/* eslint-disable security/detect-object-injection --
 * Tabelas de estados e de numeros indexadas por chaves FECHADAS escritas neste arquivo, nunca entrada de fora. */

const { Client } = require("pg");
const P = require("./prova-de-objeto-novo.cjs");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");
const { assert, prova } = P;

const ARQ =
  "20261704000000_a_conta_com_tres_pedidos_pelo_app_sem_pagar_espera.sql";
const MIGRATION = P.norm(P.lerMigration(ARQ));
const ROLLBACK = P.norm(P.lerMigration(`rollback-manual-${ARQ}`));

const SIG = "public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()";
const H_FUNCAO = "b6a47640c4fe4e27ed3231443e948b2e";
const GATILHO = "tr_pedido_pelo_app_sem_pagar_tem_limite";
const DETAIL = "pedido_pelo_app_limite_sem_pagar";

const id = (n) => `1704cafe-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U1 = id(1);
const U2 = id(2);
const ADMIN = id(3);
const U3 = id(4);
const P1 = id(10);
const P2 = id(11);
const ESTOQUE = 10;
const claims = (uid) => JSON.stringify({ sub: uid, role: "authenticated" });
const FRASE =
  /^Você já fez 3 pedidos pelo app nas últimas 24 horas que não chegaram a ser pagos, e cada um deixa as peças reservadas enquanto espera\. Um novo pedido pelo app fica liberado em (\d{2}\/\d{2}\/\d{4}) às (\d{2}:\d{2})\. Se precisar antes, fale com a loja\.$/;

const q = (sql, params) => P.conexao().query(sql, params);
const agora = async () => (await q("SELECT now() AS n")).rows[0].n;
const hash = async (sig = SIG) =>
  (
    await q(
      "SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [sig],
    )
  ).rows[0]?.h ?? null;
const catalogo = async () =>
  (
    await q(
      `SELECT jsonb_build_object(
         'funcao', (SELECT to_jsonb(p) - 'prosrc' - 'oid' FROM pg_proc p WHERE p.oid = to_regprocedure($1)),
         'corpo', (SELECT md5(replace(prosrc, E'\\r', '')) FROM pg_proc p WHERE p.oid = to_regprocedure($1)),
         'gatilho', (SELECT jsonb_agg(pg_get_triggerdef(t.oid) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgname = $2)
       )::text AS j`,
      [SIG, GATILHO],
    )
  ).rows[0].j;

/** Liberacao esperada, calculada AQUI (JS), sem usar o SQL: created_at + 24 h, arredondada para cima ao minuto, em Brasilia (UTC-3). */
function liberacaoEsperada(criadoEm) {
  const ms = criadoEm.getTime() + 24 * 3600 * 1000;
  const cima = Math.ceil(ms / 60000) * 60000;
  const d = new Date(cima - 3 * 3600 * 1000);
  const dois = (n) => String(n).padStart(2, "0");
  return {
    data: `${dois(d.getUTCDate())}/${dois(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`,
    hora: `${dois(d.getUTCHours())}:${dois(d.getUTCMinutes())}`,
  };
}

// ---------------------------------------------------------------------------
// Semente
// ---------------------------------------------------------------------------
async function semear(c = P.conexao()) {
  await c.query("GRANT USAGE ON SCHEMA auth TO authenticated, anon");
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
       ($1, 'cliente1@1704.fixture.invalid', '{}'::jsonb),
       ($2, 'cliente2@1704.fixture.invalid', '{}'::jsonb),
       ($3, 'admin@1704.fixture.invalid', '{"role":"admin"}'::jsonb),
       ($4, 'cliente3@1704.fixture.invalid', '{}'::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [U1, U2, ADMIN, U3],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role) VALUES
       ($1, 'Cliente ficticia 1704 A', 'customer'), ($2, 'Cliente ficticia 1704 B', 'customer'),
       ($3, 'Admin ficticio 1704', 'admin'), ($4, 'Cliente ficticia 1704 C', 'customer')
     ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
    [U1, U2, ADMIN, U3],
  );
  await c.query(
    `UPDATE auth.users SET raw_app_meta_data = '{"role":"admin"}'::jsonb WHERE id = $1`,
    [ADMIN],
  );
  await c.query(
    `INSERT INTO public.store_config
       (id, origin_cep, local_cep_range, free_shipping_min, shipping_coverage,
        pagamento_online, formas_pagamento_entrega, store_address, enabled_shipping_methods,
        entrega_confirmada_em, pagamento_confirmado_em)
     VALUES (1, '38500-000', '38500000-38505000', 0.01, 'national',
        true, ARRAY['pix', 'card', 'cash'], 'Rua Ficticia da Loja, 100', ARRAY['local-delivery', 'store-pickup'], now(), now())
     ON CONFLICT (id) DO UPDATE
       SET origin_cep = EXCLUDED.origin_cep, local_cep_range = EXCLUDED.local_cep_range,
           free_shipping_min = EXCLUDED.free_shipping_min, shipping_coverage = EXCLUDED.shipping_coverage,
           pagamento_online = EXCLUDED.pagamento_online, formas_pagamento_entrega = EXCLUDED.formas_pagamento_entrega,
           store_address = EXCLUDED.store_address, enabled_shipping_methods = EXCLUDED.enabled_shipping_methods,
           entrega_confirmada_em = now(), pagamento_confirmado_em = now(), manutencao = false,
           local_delivery_enabled = true`,
  );
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo, frete_gratis) VALUES
       ($1, 'Produto ficticio 1704 A', 100, $3, true, 40, false),
       ($2, 'Produto ficticio 1704 B', 100, $3, true, 40, false)
     ON CONFLICT (id) DO UPDATE SET estoque = EXCLUDED.estoque, ativo = true`,
    [P1, P2, ESTOQUE],
  );
}

let sequencia = 0;
const chave = () =>
  `1704cafe-0000-4000-9000-${String(++sequencia).padStart(12, "0")}`;
const itens = (produto) =>
  JSON.stringify([{ product_id: produto, variant_id: null, quantity: 1 }]);
const SQL_V24 = `SELECT public.create_marketplace_order_v24(
       $1::jsonb, 100::numeric, 0::numeric, $2::text, NULL::uuid, NULL::text,
       'Comprador ficticio 1704', '5534999990000', NULL::text, NULL::jsonb, '38500-100', 'store-pickup'::text, $3::uuid) AS id`;
const SQL_V23 = SQL_V24.replace(
  "create_marketplace_order_v24",
  "create_marketplace_order_v23",
);

/** A porta real do pagamento pelo app (v24, 'online'), como a conta `uid`. */
const comprarPeloApp = (
  uid,
  { produto = P1, k = chave(), meio = "online" } = {},
) =>
  P.tentar("authenticated", SQL_V24, [itens(produto), meio, k], {
    uid,
    claims: claims(uid),
  });
const comprarNaEntrega = (uid, k = chave()) =>
  P.tentar("authenticated", SQL_V23, [itens(P1), "cash", k], {
    uid,
    claims: claims(uid),
  });

/** Um pedido pelo app que a v24 criou de verdade; falha a prova se a v24 recusar. */
async function pedidoPeloApp(uid, opcoes) {
  const r = await comprarPeloApp(uid, opcoes);
  assert.equal(
    r.erro,
    undefined,
    `a v24 recusou um pedido que devia passar: ${r.erro}`,
  );
  return r.linhas[0].id;
}

/** O pedido passa a estar vencido (o prazo de 30 min ja passou) e a varredura REAL o expira. */
async function vencerEVarrer(...ids) {
  await q(
    "UPDATE public.marketplace_orders SET expires_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])",
    [ids],
  );
  await P.como("service_role", "SELECT public.expirar_pedidos_vencidos()");
}
async function cancelarComo(uid, pedido) {
  const r = await P.tentar(
    "authenticated",
    "SELECT public.update_order_status_atomic($1::uuid, 'cancelled', NULL, false)",
    [pedido],
    {
      uid,
      claims: JSON.stringify({
        sub: uid,
        role: "authenticated",
        app_metadata: uid === ADMIN ? { role: "admin" } : {},
      }),
    },
  );
  assert.equal(r.erro, undefined, `cancelar falhou: ${r.erro}`);
}
const estado = async (pedido) =>
  (
    await q(
      "SELECT status, payment_status, paid_at IS NOT NULL AS pago_em FROM public.marketplace_orders WHERE id = $1",
      [pedido],
    )
  ).rows[0];

/**
 * Um pedido pelo app do PASSADO, gravado direto (gatilhos desligados so para a semente). `horas` = idade. O historico do
 * cancelamento diz quem cancelou. Estados: o nome diz o que o pedido e.
 */
const ESTADOS = {
  expirado: { status: "cancelled", ps: "expirado" },
  recusado: { status: "cancelled", ps: "recusado" },
  cancelado_pela_cliente: {
    status: "cancelled",
    ps: "aguardando",
    quem: "cliente",
  },
  cancelado_pela_loja: { status: "cancelled", ps: "aguardando", quem: "loja" },
  vencido_sem_varredura: { status: "pending", ps: "aguardando", vencido: true },
  aberto: { status: "pending", ps: "aguardando", vencido: false },
  pago_apos_expirar: {
    status: "cancelled",
    ps: "pago_apos_expirar",
    pago: true,
  },
  pago_cancelado_pela_loja: {
    status: "cancelled",
    ps: "pago",
    pago: true,
    quem: "loja",
  },
  estornado: { status: "cancelled", ps: "estornado", pago: true, quem: "loja" },
  pago_legado_sem_data: { status: "cancelled", ps: "pago", quem: "loja" },
  aguardando_com_data_de_pagamento: {
    status: "cancelled",
    ps: "aguardando",
    pago: true,
    quem: "cliente",
  },
  recebido_na_mao: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    recebido: true,
  },
  recebido_na_entrega: {
    status: "cancelled",
    ps: "recebido_na_entrega",
    quem: "cliente",
  },
  cartao_credito_em_analise: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    gw: "mp-1704-credito",
    metodoOnline: "credito",
  },
  cartao_debito_em_analise: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    gw: "mp-1704-debito",
    metodoOnline: "debito",
  },
  cartao_em_verificacao: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    gw: "verificando:1704:c1",
    metodoOnline: null,
  },
  pix_vencido_sem_varredura: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    gw: "mp-1704-pix",
    metodoOnline: "pix",
  },
  cartao_sem_cobranca_viva: {
    status: "pending",
    ps: "aguardando",
    vencido: true,
    gw: null,
    metodoOnline: "credito",
  },
};
async function semearPassado(uid, nomeDoEstado, horas = 1, minutos = 0) {
  const e = ESTADOS[nomeDoEstado];
  assert.ok(e, `estado desconhecido ${nomeDoEstado}`);
  const gw = e.gw ? `${e.gw}-${++sequencia}` : null;
  await q("SET LOCAL session_replication_role = replica");
  try {
    const r = await q(
      `INSERT INTO public.marketplace_orders
         (user_id, total, subtotal, shipping, payment_method, status, payment_status, expires_at, paid_at, pagamento_recebido_em,
          gateway_payment_id, metodo_online, canal, customer_name, customer_data, created_at)
       VALUES ($1, 100, 100, 0, 'online', $2, $3,
          CASE WHEN $4::boolean IS TRUE THEN now() - interval '1 minute' ELSE now() + interval '10 minutes' END,
          CASE WHEN $5::boolean THEN now() - interval '30 minutes' END,
          CASE WHEN $6::boolean THEN now() - interval '30 minutes' END,
          $9, $10, 'online', 'Pedido ficticio 1704', '{}'::jsonb,
          now() - make_interval(hours => $7::int, mins => $8::int))
       RETURNING id`,
      [
        uid,
        e.status,
        e.ps,
        e.vencido ?? null,
        e.pago === true,
        e.recebido === true,
        horas,
        minutos,
        gw,
        e.metodoOnline ?? null,
      ],
    );
    const pedido = r.rows[0].id;
    if (e.quem) {
      await q(
        `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, notes, created_by)
         VALUES ($1, 'pending', 'cancelled', 'semente 1704', $2)`,
        [pedido, e.quem === "cliente" ? uid : ADMIN],
      );
    }
    return pedido;
  } finally {
    await q("SET LOCAL session_replication_role = origin");
  }
}

/** Tudo o que uma compra escreve: se algo mudar, a recusa nao foi limpa. */
async function fotografar() {
  return (
    await q(`SELECT
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.produtos p) AS produtos,
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM public.marketplace_orders o) AS pedidos,
      (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.marketplace_order_items i) AS itens,
      (SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.marketplace_order_history h) AS historico`)
  ).rows[0];
}

/** A recusa: frase inteira, P0001, DETAIL e a data certa; nada escrito. Devolve a data/hora da frase. */
async function recusada(uid, opcoes, { criadoEm } = {}) {
  const antes = await fotografar();
  const r = await comprarPeloApp(uid, opcoes);
  assert.equal(r.codigo, "P0001", JSON.stringify(r));
  const m = FRASE.exec(r.erro);
  assert.ok(m, `frase inesperada: ${r.erro}`);
  assert.match(r.detalhe, new RegExp(`^${DETAIL}:`));
  assert.deepEqual(
    await fotografar(),
    antes,
    "a recusa escreveu ou reservou algo",
  );
  if (criadoEm) {
    const esperado = liberacaoEsperada(criadoEm);
    assert.deepEqual(
      { data: m[1], hora: m[2] },
      esperado,
      "a data de liberacao esta errada",
    );
  }
  return r;
}
const passa = async (uid, opcoes) => {
  const r = await comprarPeloApp(uid, opcoes);
  assert.equal(r.erro, undefined, `devia passar: ${r.erro}`);
  return r.linhas[0].id;
};

// ---------------------------------------------------------------------------
// Os comportamentos (os mutantes os reusam sobre o corpo mutado)
// ---------------------------------------------------------------------------

/** 3 que venceram de verdade (a varredura real); a fronteira em 2; o vencido sem varredura tambem conta. */
async function tresVencidosRecusam() {
  await semear();
  const a = await pedidoPeloApp(U1, { produto: P1 });
  await vencerEVarrer(a);
  assert.deepEqual(await estado(a), {
    status: "cancelled",
    payment_status: "expirado",
    pago_em: false,
  });
  const b = await pedidoPeloApp(U1, { produto: P1 });
  await vencerEVarrer(b);
  // Fronteira: com 2 vencidos o 3o passa (e o estoque e descontado na criacao).
  const c = await pedidoPeloApp(U1, { produto: P1 });
  assert.equal((await estado(c)).payment_status, "aguardando");
  await vencerEVarrer(c);
  const criado = await agora(); // as tres nasceram nesta transacao: created_at = now()
  await recusada(U1, { produto: P1 }, { criadoEm: criado });
  // O estoque voltou a 10 (os 3 expiraram) e nenhum pedido novo existe.
  assert.equal(
    (await q("SELECT estoque FROM public.produtos WHERE id = $1", [P1])).rows[0]
      .estoque,
    ESTOQUE,
  );
}

async function vencidoSemVarreduraConta() {
  await semear();
  await semearPassado(U1, "expirado", 2);
  await semearPassado(U1, "expirado", 1);
  // Venceu ha 1 minuto e a varredura (a cada 5 min) ainda nao passou: a vaga continua ocupada e o pedido ja conta.
  await semearPassado(U1, "vencido_sem_varredura", 0, 40);
  await recusada(U1);
}

async function tresCanceladosPelaClienteRecusam() {
  await semear();
  const a = await pedidoPeloApp(U1);
  await cancelarComo(U1, a);
  // Fronteira: 1 cancelado e o outro passa. Cancelar no minuto 29 e refazer NAO zera o relogio (conta o total ocupado).
  const b = await pedidoPeloApp(U1);
  await cancelarComo(U1, b);
  const c = await pedidoPeloApp(U1);
  await cancelarComo(U1, c);
  assert.deepEqual(await estado(c), {
    status: "cancelled",
    payment_status: "aguardando",
    pago_em: false,
  });
  await recusada(U1, undefined, { criadoEm: await agora() });
}

async function soContaOQueNuncaFoiPago() {
  await semear();
  // 2 vencidos + 1 que venceu e foi PAGO COM ATRASO (webhook depois do prazo): conta 2, o proximo passa.
  const a = await pedidoPeloApp(U1);
  const b = await pedidoPeloApp(U1);
  const pago = await pedidoPeloApp(U1);
  await vencerEVarrer(a, b, pago);
  // Controle: com 3 vencidos a conta esta barrada...
  await recusada(U1);
  // ...e o pagamento que chega tarde (confirmar_pagamento com o id da cobranca) tira o pedido da conta.
  await q(
    "UPDATE public.marketplace_orders SET gateway_payment_id = 'mp-1704-atrasado' WHERE id = $1",
    [pago],
  );
  await P.como(
    "service_role",
    "SELECT public.confirmar_pagamento($1::uuid, 'mp-1704-atrasado', 'pago') AS r",
    [pago],
  );
  const e = await estado(pago);
  assert.equal(e.payment_status, "pago_apos_expirar", JSON.stringify(e));
  assert.equal(e.pago_em, true);
  await passa(U1);
}

/** Cada estado que NAO e "terminou sem pagamento" fica de fora da conta: 3 deles sozinhos nao barram. */
async function oQueNaoContaNaoBarra(nome) {
  await semear();
  for (const h of [3, 2, 1]) await semearPassado(U1, nome, h);
  await passa(U1);
}
const NAO_CONTAM = [
  "aberto",
  "pago_apos_expirar",
  "pago_cancelado_pela_loja",
  "estornado",
  "pago_legado_sem_data",
  "aguardando_com_data_de_pagamento",
  "recebido_na_mao",
  "recebido_na_entrega",
  "cancelado_pela_loja",
  "cartao_credito_em_analise",
  "cartao_debito_em_analise",
  "cartao_em_verificacao",
];
const CONTAM = [
  "expirado",
  "recusado",
  "cancelado_pela_cliente",
  "vencido_sem_varredura",
  "pix_vencido_sem_varredura",
  "cartao_sem_cobranca_viva",
];
async function oQueContaBarra(nome) {
  await semear();
  for (const h of [3, 2, 1]) await semearPassado(U1, nome, h);
  await recusada(U1);
}

async function janelaDe24Horas() {
  await semear();
  // Tres de 25 h atras ja sairam da janela.
  for (const h of [27, 26, 25]) await semearPassado(U1, "expirado", h);
  await passa(U1);
  // Tres de 5 h, 3 h e 1 h: barrada; liberacao = o MAIS ANTIGO + 24 h (daqui a 19 h).
  for (const h of [5, 3, 1]) await semearPassado(U2, "expirado", h);
  const n = await agora();
  const opcoesU2 = { produto: P2 };
  await recusada(U2, opcoesU2, {
    criadoEm: new Date(n.getTime() - 5 * 3600 * 1000),
  });
  // O RELOGIO ANDA: o mais antigo completa 24 h (e 1 minuto) e o 4o passa de novo.
  await q(
    `UPDATE public.marketplace_orders SET created_at = now() - interval '24 hours 1 minute'
      WHERE id = (SELECT id FROM public.marketplace_orders WHERE user_id = $1 ORDER BY created_at LIMIT 1)`,
    [U2],
  );
  await passa(U2, opcoesU2);
  // E 1 minuto ANTES de completar 24 h ainda esta barrada.
  await semearPassado(U3, "expirado", 23, 59);
  await semearPassado(U3, "expirado", 3);
  await semearPassado(U3, "expirado", 1);
  await recusada(U3);
}

async function maisDeTresLiberaQuandoAContagemCaiAbaixo() {
  await semear();
  // 5 pedidos (a conta passou de 3 porque os abertos venceram juntos): para a contagem cair para 2 saem OS 3 MAIS ANTIGOS.
  for (const h of [20, 15, 10, 5, 1]) await semearPassado(U1, "expirado", h);
  const n = await agora();
  // O 3o mais antigo foi criado ha 10 h: libera daqui a 14 h.
  await recusada(U1, undefined, {
    criadoEm: new Date(n.getTime() - 10 * 3600 * 1000),
  });
}

async function outraContaNaoE_Afetada() {
  await semear();
  for (const h of [3, 2, 1]) await semearPassado(U1, "expirado", h);
  await recusada(U1);
  await passa(U2, { produto: P2 });
}

async function quemNaoEntra() {
  await semear();
  for (const h of [3, 2, 1]) await semearPassado(U1, "expirado", h);
  // Pagar na entrega (v23) nao e afetado.
  const entrega = await comprarNaEntrega(U1);
  assert.equal(entrega.erro, undefined, entrega.erro);
  // Pedido da loja/sistema: balcao (canal presencial) do proprio cliente e visitante (user_id nulo) passam direto no INSERT.
  // `carimbo` = o que SO a v24 grava (payment_status 'aguardando' + prazo); a v23 e o balcao inserem sem ele.
  const inserir = (uid, meio, canal, carimbo = true) =>
    P.tentar(
      null,
      `INSERT INTO public.marketplace_orders (user_id, total, subtotal, shipping, payment_method, status, payment_status, expires_at, canal, customer_name, customer_data)
       VALUES ($1, 50, 50, 0, $2, 'pending', CASE WHEN $4::boolean THEN 'aguardando' END,
               CASE WHEN $4::boolean THEN now() + interval '30 minutes' END, $3, 'Pedido ficticio 1704', '{}'::jsonb) RETURNING id`,
      [uid, meio, canal, carimbo],
    );
  for (const [uid, meio, canal, carimbo] of [
    // balcao e visitante passam mesmo com o carimbo: as outras duas guardas
    [U1, "online", "presencial", true],
    [null, "online", "online", true],
    [null, "cash", "online", true],
    // pagar na entrega (v23) nasce sem carimbo
    [U1, "cash", "online", false],
    [U1, "pix", "online", false],
  ]) {
    const r = await inserir(uid, meio, canal, carimbo);
    assert.equal(
      r.erro,
      undefined,
      `${uid ? "conta" : "visitante"}/${meio}/${canal}/carimbo=${carimbo}: ${r.erro}`,
    );
  }
  // Controle: o mesmo INSERT carimbado pelo app, da conta barrada, e recusado (o gatilho esta ligado na tabela).
  const direto = await inserir(U1, "online", "online");
  assert.equal(direto.codigo, "P0001", JSON.stringify(direto));
  assert.equal(direto.detalhe.split(":")[0], DETAIL);
}

/**
 * O ACHADO DO CRITICO (02/12/2026): a v24 aceita online/pix/card/cash e, para todos, grava 'aguardando' + prazo de 30 min e baixa o
 * estoque. Quem chama a RPC direto com 'cash' segurava o estoque e escapava de um limite preso ao meio 'online'. Aqui o limite e do
 * CARIMBO: os tres pedidos de meios diferentes vencem de verdade e contam; o 4o, por qualquer meio, e recusado.
 */
async function qualquerMeioDaV24ContaEBarra() {
  await semear();
  // Fronteira: os 3 primeiros passam (a v24 recebeu cash/pix/card e criou, reservando o estoque como sempre).
  const a = await pedidoPeloApp(U1, { meio: "cash" });
  const b = await pedidoPeloApp(U1, { meio: "pix" });
  const c = await pedidoPeloApp(U1, { meio: "card" });
  for (const id of [a, b, c]) {
    const e = await estado(id);
    assert.equal(
      e.payment_status,
      "aguardando",
      `o carimbo da v24 mudou: ${JSON.stringify(e)}`,
    );
  }
  await vencerEVarrer(a, b, c);
  assert.equal((await estado(a)).payment_status, "expirado");
  // O 4o, por qualquer meio da v24 (inclusive o 'online' do app), e recusado: nada nasce, nada fica reservado.
  for (const meio of ["cash", "pix", "card", "online"])
    await recusada(U1, { meio });
  // E o pagamento na entrega de verdade (v23) continua livre.
  const entrega = await comprarNaEntrega(U1);
  assert.equal(entrega.erro, undefined, entrega.erro);
}

async function repetirOEnvio() {
  await semear();
  // O pedido K nasce com a conta livre.
  const k = chave();
  const primeiro = await pedidoPeloApp(U1, { k });
  // Depois a conta estoura o limite.
  for (const h of [3, 2, 1]) await semearPassado(U1, "expirado", h);
  await recusada(U1);
  // Repetir o envio da MESMA compra (mesma chave) devolve o MESMO pedido: nem chega ao INSERT.
  const reenvio = await comprarPeloApp(U1, { k });
  assert.equal(reenvio.erro, undefined, reenvio.erro);
  assert.equal(reenvio.linhas[0].id, primeiro);
  // Direto no INSERT (a corrida entre duas chamadas com a mesma chave): o atalho do gemeo passa e o indice unico responde.
  const gemeo = await P.tentar(
    null,
    `INSERT INTO public.marketplace_orders (user_id, total, subtotal, shipping, payment_method, status, payment_status, expires_at, canal, customer_name, customer_data, idempotency_key)
     VALUES ($1, 100, 100, 0, 'online', 'pending', 'aguardando', now() + interval '30 minutes', 'online', 'Pedido ficticio 1704', '{}'::jsonb, $2::uuid)`,
    [U1, k],
  );
  assert.equal(gemeo.codigo, "23505", JSON.stringify(gemeo));
}

// ---------------------------------------------------------------------------
// As provas
// ---------------------------------------------------------------------------

const noEstado = (qual) => async () => {
  await q(
    "INSERT INTO public.store_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING",
  );
  assert.equal(
    await hash(),
    H_FUNCAO,
    "o clone tem de estar com a 20261704000000 no ar",
  );
  if (qual === "antes") {
    assert.equal(await P.aplicar(ROLLBACK), null, "o rollback nao aplicou");
    assert.equal(await hash(), null);
  }
};
const depois = noEstado("depois");
const antes = noEstado("antes");

prova(
  "O LIMITE: 3 vencidos (varredura real) recusam o 4o com a frase inteira, a data de Brasilia e o DETAIL; com 2 o 3o passa",
  () => P.emTransacao(tresVencidosRecusam, depois),
);
prova(
  "O LIMITE: o pedido vencido que a varredura ainda nao alcancou ja conta",
  () => P.emTransacao(vencidoSemVarreduraConta, depois),
);
prova(
  "CANCELAR NAO ZERA O RELOGIO: 3 cancelados pela propria cliente recusam o 4o",
  () => P.emTransacao(tresCanceladosPelaClienteRecusam, depois),
);
prova(
  "SO O NAO PAGO: 2 vencidos + 1 pago com atraso passa; o pagamento tardio tira o pedido da conta",
  () => P.emTransacao(soContaOQueNuncaFoiPago, depois),
);
for (const nome of CONTAM)
  prova(`CONTA: tres pedidos "${nome}" barram a conta`, () =>
    P.emTransacao(() => oQueContaBarra(nome), depois),
  );
for (const nome of NAO_CONTAM)
  prova(`NAO CONTA: tres pedidos "${nome}" nao barram a conta`, () =>
    P.emTransacao(() => oQueNaoContaNaoBarra(nome), depois),
  );
prova(
  "A JANELA: 25 h nao conta; o 4o passa quando o mais antigo completa 24 h; 23 h 59 ainda barra",
  () => P.emTransacao(janelaDe24Horas, depois),
);
prova(
  "MAIS DE 3: a liberacao e a do pedido que faz a contagem cair abaixo do limite",
  () => P.emTransacao(maisDeTresLiberaQuandoAContagemCaiAbaixo, depois),
);
prova("OUTRA CONTA nao e afetada", () =>
  P.emTransacao(outraContaNaoE_Afetada, depois),
);
prova(
  "QUEM NAO ENTRA: pagar na entrega, balcao, visitante e pedido da loja passam; o INSERT pelo app da conta barrada e recusado",
  () => P.emTransacao(quemNaoEntra, depois),
);
prova(
  "O CARIMBO, NAO O MEIO: 3 pedidos da v24 com cash/pix/card contam e o 4o por qualquer meio e recusado; a v23 segue livre",
  () => P.emTransacao(qualquerMeioDaV24ContaEBarra, depois),
);
prova(
  "REPETIR O ENVIO: a mesma chave devolve o mesmo pedido (v24) e cai no indice unico no INSERT, nunca no limite",
  () => P.emTransacao(repetirOEnvio, depois),
);

prova(
  "PERMISSAO: ninguem executa a funcao do gatilho (anon, authenticated, service_role) e ela e SECURITY DEFINER com search_path fixo",
  async () => {
    await P.emTransacao(async () => {
      const r = (
        await q(
          `SELECT p.prosecdef, p.proconfig::text AS cfg, p.provolatile,
                has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
                has_function_privilege('service_role', p.oid, 'EXECUTE') AS service,
                (SELECT count(*) FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')::int AS publico
           FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
          [SIG],
        )
      ).rows[0];
      assert.equal(r.prosecdef, true);
      assert.equal(r.cfg, '{"search_path=public, pg_temp"}');
      assert.deepEqual(
        [r.anon, r.auth, r.service, r.publico],
        [false, false, false, 0],
      );
      const chamada = await P.tentar(
        "authenticated",
        `SELECT ${SIG.replace("public.", "public.")}`,
      );
      assert.ok(chamada.erro, "authenticated chamou a funcao do gatilho");
    }, depois);
  },
);

// ----- A corrida de duas conexoes (dado COMMITADO; limpa o que criou) -----
async function comoConta(c, uid) {
  await c.query("BEGIN");
  await c.query("SET LOCAL TIME ZONE 'UTC'");
  await c.query(
    "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
    [uid, claims(uid)],
  );
}
const esperarTrava = async (c, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = await c.query(
      "SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
    );
    if (r.rowCount > 0) return true;
    await new Promise((res) => setTimeout(res, 100));
  }
  return false;
};
async function corrida({ dois }) {
  const url = lerDatabaseUrlEfemera();
  const s = new Client({ connectionString: url });
  const c1 = new Client({ connectionString: url });
  const c2 = new Client({ connectionString: url });
  await Promise.all([s.connect(), c1.connect(), c2.connect()]);
  const limpar = async () => {
    await s.query(
      "DELETE FROM public.marketplace_order_items WHERE order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = $1)",
      [U1],
    );
    await s.query(
      "DELETE FROM public.marketplace_order_history WHERE order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = $1)",
      [U1],
    );
    await s.query("DELETE FROM public.marketplace_orders WHERE user_id = $1", [
      U1,
    ]);
  };
  try {
    await s.query("BEGIN");
    await semear(s);
    await s.query("SET LOCAL session_replication_role = replica");
    for (const h of [3, 2]) {
      await s.query(
        `INSERT INTO public.marketplace_orders (user_id, total, subtotal, shipping, payment_method, status, payment_status, expires_at, canal, customer_name, customer_data, created_at)
         VALUES ($1, 100, 100, 0, 'online', 'cancelled', 'expirado', now() - interval '1 minute', 'online', 'Pedido ficticio 1704', '{}'::jsonb, now() - make_interval(hours => $2::int))`,
        [U1, h],
      );
    }
    await s.query("COMMIT");

    // c1: a conta tem 2 vencidos; o pedido novo passa e SEGURA o lock da conta (transacao aberta).
    await comoConta(c1, U1);
    await c1.query("SET LOCAL ROLE authenticated");
    const r1 = await c1.query(SQL_V24, [itens(P1), "online", chave()]);
    const pedido1 = r1.rows[0].id;
    await c1.query("RESET ROLE");
    if (!dois) {
      // O pedido de c1 TERMINA sem pagamento dentro da mesma transacao: vira o 3o vencido quando commitar.
      await c1.query(
        "UPDATE public.marketplace_orders SET status = 'cancelled', payment_status = 'expirado' WHERE id = $1",
        [pedido1],
      );
    }
    // c2: a MESMA conta, outro produto (nao espera por linha de produto: so pode esperar pelo lock da conta).
    await comoConta(c2, U1);
    await c2.query("SET LOCAL ROLE authenticated");
    const emVoo = c2.query(SQL_V24, [itens(P2), "online", chave()]).then(
      (r) => ({ id: r.rows[0].id }),
      (e) => ({ erro: e.message, codigo: e.code, detalhe: e.detail }),
    );
    const esperou = await esperarTrava(s);
    assert.equal(
      esperou,
      true,
      "a segunda chamada da mesma conta nao esperou o lock da conta",
    );
    await c1.query("COMMIT");
    const r2 = await emVoo;
    await c2.query("COMMIT").catch(() => {});
    return r2;
  } finally {
    for (const c of [c1, c2]) await c.query("ROLLBACK").catch(() => {});
    await limpar().catch(() => {});
    await s.query("ROLLBACK").catch(() => {});
    await Promise.all(
      [s.end(), c1.end(), c2.end()].map((p) => p.catch(() => {})),
    );
  }
}
const corridaRecusa = async () => {
  const r2 = await corrida({ dois: false });
  assert.equal(
    r2.codigo,
    "P0001",
    `a segunda devia ser recusada depois de esperar: ${JSON.stringify(r2)}`,
  );
  assert.match(r2.erro, FRASE);
};
prova(
  "CORRIDA: a 2a chamada da mesma conta ESPERA a 1a terminar e le a contagem atualizada (3 vencidos): recusada",
  corridaRecusa,
);
prova(
  "CORRIDA (documentada): dois pedidos ABERTOS da mesma conta passam os dois -- pedido aberto ainda nao terminou sem pagar",
  async () => {
    const r2 = await corrida({ dois: true });
    assert.equal(
      r2.erro,
      undefined,
      `o pedido aberto nao conta: ${JSON.stringify(r2)}`,
    );
  },
);

// ----- Migration -----
prova(
  "MIGRATION: reaplicar 2x e em CRLF = mesmo catalogo; rollback sem residuo, idempotente, e a ida de novo devolve o mesmo",
  () =>
    P.emTransacao(async () => {
      const cat = await catalogo();
      for (const texto of [MIGRATION, MIGRATION, P.emCRLF(MIGRATION)]) {
        assert.equal(await P.aplicar(texto), null);
        assert.equal(await hash(), H_FUNCAO);
        assert.equal(await catalogo(), cat, "reaplicar mudou o catalogo");
      }
      const R0 = await P.retrato();
      assert.equal(await P.aplicar(P.emCRLF(ROLLBACK)), null);
      assert.equal(await hash(), null, "a funcao ficou");
      assert.equal(
        JSON.parse(await catalogo()).gatilho,
        null,
        "o gatilho ficou",
      );
      // O ANTES e' exatamente o DEPOIS menos os dois objetos novos: a migration so ACRESCENTA (nenhuma funcao, tabela, politica ou
      // restricao que ja existia muda), e o rollback nao deixa residuo.
      const R1 = await P.retrato();
      assert.equal(await P.aplicar(MIGRATION), null);
      assert.deepEqual(
        await P.retrato({
          funcoes: ["a_conta_nao_acumula_pedido_pelo_app_sem_pagar"],
          gatilhos: [GATILHO],
        }),
        R1,
        "a migration mexeu em objeto que ja existia, ou o rollback deixou residuo",
      );
      assert.equal(await P.aplicar(ROLLBACK), null);
      // Repetir o rollback nao falha e nao muda nada.
      assert.equal(await P.aplicar(ROLLBACK), null);
      assert.deepEqual(await P.retrato(), R1);
      // Sem o gatilho o comportamento de antes: a conta barrada volta a poder abrir pedido.
      await semear();
      for (const h of [3, 2, 1]) await semearPassado(U1, "expirado", h);
      await passa(U1);
      assert.equal(
        await P.aplicar(MIGRATION),
        null,
        "ida de novo depois do rollback",
      );
      assert.equal(await catalogo(), cat);
      // Ida, volta e ida de novo: o resto do mundo e o mesmo (so o OID da funcao recriada muda).
      assert.deepEqual(
        await P.retrato({
          funcoes: ["a_conta_nao_acumula_pedido_pelo_app_sem_pagar"],
          gatilhos: [GATILHO],
        }),
        R1,
      );
      assert.ok(R0.funcoes.length > 0);
    }, depois),
);

prova(
  "PRE-VOO: funcao homonima de outro corpo, gatilho homonimo de outra funcao e coluna ausente recusam SEM escrever",
  async () => {
    const casos = [
      [
        "funcao de outro corpo",
        async () => {
          await q(
            "CREATE OR REPLACE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN RETURN NEW; END $x$",
          );
        },
      ],
      [
        "gatilho homonimo de outra funcao",
        async () => {
          await q(
            "CREATE FUNCTION public.outra_1704() RETURNS trigger LANGUAGE plpgsql AS $x$ BEGIN RETURN NEW; END $x$",
          );
          await q(
            `CREATE TRIGGER ${GATILHO} BEFORE INSERT ON public.marketplace_orders FOR EACH ROW EXECUTE FUNCTION public.outra_1704()`,
          );
        },
      ],
      [
        "coluna ausente",
        async () => {
          await q(
            "ALTER TABLE public.marketplace_order_history RENAME COLUMN created_by TO created_by_x",
          );
        },
      ],
    ];
    for (const [nome, estragar] of casos) {
      await P.emTransacao(async () => {
        await estragar();
        const h = await hash();
        const cat = await catalogo();
        await P.recusa(MIGRATION, /B1_BASELINE_DIVERGENT/);
        assert.equal(await hash(), h, `${nome}: trocou a funcao`);
        assert.equal(await catalogo(), cat, `${nome}: mexeu no catalogo`);
      }, antes);
    }
  },
);

prova(
  "POS-VOO: gatilho desligado, funcao com EXECUTE para a plateia e corpo trocado fazem a conferencia recusar",
  async () => {
    const bloco = P.blocoDe(MIGRATION, "conferencia_20261704000000");
    const estragos = [
      [
        "gatilho desligado",
        `ALTER TABLE public.marketplace_orders DISABLE TRIGGER ${GATILHO}`,
      ],
      [
        "EXECUTE para authenticated",
        `GRANT EXECUTE ON FUNCTION ${SIG} TO authenticated`,
      ],
      ["EXECUTE para o publico", `GRANT EXECUTE ON FUNCTION ${SIG} TO PUBLIC`],
      ["funcao trocada para INVOKER", `ALTER FUNCTION ${SIG} SECURITY INVOKER`],
      ["search_path trocado", `ALTER FUNCTION ${SIG} SET search_path = public`],
    ];
    for (const [, sql] of estragos) {
      await P.emTransacao(async () => {
        await q(sql);
        await P.recusa(bloco, /B2_POSVOO_DIVERGENTE/);
      }, depois);
    }
    await P.emTransacao(async () => {
      assert.equal(
        await P.aplicar(bloco),
        null,
        "a conferencia recusou o estado certo",
      );
    }, depois);
  },
);

prova(
  "TRAVA ABERTA: um pedido em voo segura a tabela e a migration FALHA LIMPA em 5 s, sem deixar nada; depois aplica",
  async () => {
    // travaAberta usa duas conexoes novas sobre o clone (descartavel): o estado ANTES tem de estar COMMITADO nele, e a ida volta no fim.
    await q(ROLLBACK);
    try {
      await P.travaAberta({
        sqlMigracao: MIGRATION,
        gravar: async (c2) => {
          await c2.query(
            `INSERT INTO public.marketplace_orders (user_id, total, subtotal, shipping, payment_method, status, canal, customer_name, customer_data)
           VALUES (NULL, 50, 50, 0, 'cash', 'pending', 'presencial', 'Em voo 1704', '{}'::jsonb)`,
          );
        },
        aplicado: async (c) =>
          (
            await c.query(
              "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = $1",
              [GATILHO],
            )
          ).rows[0].n === 1,
      });
    } finally {
      await q(MIGRATION);
    }
    assert.equal(await hash(), H_FUNCAO);
  },
);

// ----- Mutantes -----
async function vermelho(nome, fn) {
  let passou = false;
  await q("SAVEPOINT mutante");
  try {
    await fn();
    passou = true;
  } catch (e) {
    if (process.env.MOSTRAR_VERMELHO === "1")
      console.log(`    vermelho ${nome}: ${String(e.message).split("\n")[0]}`);
  } finally {
    await q("ROLLBACK TO SAVEPOINT mutante");
  }
  assert.equal(passou, false, `MUTANTE ${nome}: a prova continuou verde`);
}
const mutar = (de, para) => {
  assert.equal(
    MIGRATION.split(de).length - 1,
    1,
    `mutante: trecho ausente ou repetido: ${de}`,
  );
  return MIGRATION.replace(de, () => para);
};
const funcaoDe = (texto) => {
  const marca =
    "CREATE OR REPLACE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()";
  const i = texto.indexOf(marca);
  assert.ok(i >= 0, "funcao ausente no texto mutado");
  return texto.slice(i, texto.indexOf("$function$;", i) + "$function$;".length);
};
const comOMutante = (de, para, comportamento) => async () => {
  const sql = funcaoDe(mutar(de, para));
  await P.emTransacao(async () => {
    await q(sql);
    await vermelho(`${de} -> ${para}`, comportamento);
  }, depois);
};
const CASOS_DE_MUTANTE = [
  [
    "c_limite CONSTANT integer := 3;",
    "c_limite CONSTANT integer := 4;",
    tresVencidosRecusam,
    "3 trocado por 4",
  ],
  [
    "AND o.created_at > now() - pg_catalog.make_interval(hours => c_janela_horas)",
    "AND true",
    janelaDe24Horas,
    "sem a janela de 24 h",
  ],
  [
    "WHERE o.user_id = NEW.user_id",
    "WHERE true",
    outraContaNaoE_Afetada,
    "sem o filtro da conta",
  ],
  [
    "AND o.paid_at IS NULL",
    "AND true",
    () => oQueNaoContaNaoBarra("aguardando_com_data_de_pagamento"),
    "sem a condicao paid_at (nunca pago)",
  ],
  [
    "AND o.pagamento_recebido_em IS NULL",
    "AND true",
    () => oQueNaoContaNaoBarra("recebido_na_mao"),
    "sem a condicao pagamento_recebido_em",
  ],
  [
    "o.payment_status IN ('expirado', 'recusado')",
    "o.payment_status IS NOT NULL",
    () => oQueNaoContaNaoBarra("pago_legado_sem_data"),
    "a lista positiva de nao pago vira 'qualquer estado'",
  ],
  [
    "o.payment_status IN ('expirado', 'recusado')",
    "o.payment_status IS NOT NULL",
    () => oQueNaoContaNaoBarra("recebido_na_entrega"),
    "a lista positiva vira 'qualquer estado' (recebido na entrega)",
  ],
  [
    "AND h.created_by = o.user_id",
    "AND true",
    () => oQueNaoContaNaoBarra("cancelado_pela_loja"),
    "sem o quem cancelou",
  ],
  [
    "OR (o.payment_status = 'aguardando' AND o.status = 'pending' AND o.expires_at < now()\n              AND NOT COALESCE(o.gateway_payment_id LIKE 'verificando:%'\n                               OR (o.gateway_payment_id IS NOT NULL AND o.metodo_online IN ('credito', 'debito')),\n                               false))",
    "OR false",
    vencidoSemVarreduraConta,
    "sem o vencido-sem-varredura",
  ],
  [
    "AND NOT COALESCE(o.gateway_payment_id LIKE 'verificando:%'\n                               OR (o.gateway_payment_id IS NOT NULL AND o.metodo_online IN ('credito', 'debito')),\n                               false)",
    "AND true",
    () => oQueNaoContaNaoBarra("cartao_credito_em_analise"),
    "sem a guarda de cartao vivo em analise antifraude",
  ],
  [
    "o.gateway_payment_id LIKE 'verificando:%'",
    "false",
    () => oQueNaoContaNaoBarra("cartao_em_verificacao"),
    "sem a guarda do sentinela verificando:%",
  ],
  [
    "IF NEW.idempotency_key IS NOT NULL\n     AND EXISTS",
    "IF false\n     AND EXISTS",
    repetirOEnvio,
    "sem o atalho da chave",
  ],
  // O achado do critico: contagem presa ao meio 'online' em vez do carimbo da v24 (cash/pix/card da v24 deixam de contar).
  [
    "AND o.expires_at IS NOT NULL\n     AND o.canal",
    "AND o.payment_method = 'online'\n     AND o.canal",
    qualquerMeioDaV24ContaEBarra,
    "a contagem presa ao meio 'online' (e nao ao carimbo da v24)",
  ],
  // ...e a guarda da funcao presa ao meio: o 'cash' direto da v24 passa a ser ignorado pelo corpo.
  [
    "IF NEW.payment_status IS DISTINCT FROM 'aguardando'\n     OR NEW.expires_at IS NULL\n     OR NEW.user_id IS NULL",
    "IF NEW.payment_method IS DISTINCT FROM 'online'\n     OR NEW.user_id IS NULL",
    qualquerMeioDaV24ContaEBarra,
    "a guarda da funcao presa ao meio 'online'",
  ],
];
for (const [de, para, comportamento, nome] of CASOS_DE_MUTANTE)
  prova(
    `MUTANTE: ${nome} deixa a prova vermelha`,
    comOMutante(de, para, comportamento),
  );

// A guarda "so o pedido pelo app de uma conta" mora em DOIS lugares (o WHEN do gatilho e o inicio da funcao): cada uma sozinha e sombreada
// pela outra (defesa em profundidade); tirando as DUAS, a conta que paga na entrega e o balcao passam a ser contados e recusados.
prova(
  "MUTANTE: sem a guarda do WHEN e sem a da funcao, quem nao entra e recusado (vermelho)",
  () =>
    P.emTransacao(async () => {
      const sql = funcaoDe(
        mutar(
          "IF NEW.payment_status IS DISTINCT FROM 'aguardando'\n     OR NEW.expires_at IS NULL\n     OR NEW.user_id IS NULL\n     OR NEW.canal IS NOT DISTINCT FROM 'presencial' THEN",
          "IF false THEN",
        ),
      );
      await q(sql);
      await q(
        `CREATE OR REPLACE TRIGGER ${GATILHO} BEFORE INSERT ON public.marketplace_orders FOR EACH ROW
         EXECUTE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()`,
      );
      await vermelho("sem as duas guardas", quemNaoEntra);
    }, depois),
);

// O WHEN do gatilho preso ao meio 'online' (o desenho de antes do achado do critico): o 'cash' direto na v24 nem dispara o gatilho.
prova(
  "MUTANTE: o WHEN preso ao meio 'online' deixa o cash da v24 escapar (vermelho)",
  () =>
    P.emTransacao(async () => {
      await q(
        `CREATE OR REPLACE TRIGGER ${GATILHO} BEFORE INSERT ON public.marketplace_orders FOR EACH ROW
         WHEN (NEW.canal IS DISTINCT FROM 'presencial' AND NEW.user_id IS NOT NULL AND NEW.payment_method = 'online')
         EXECUTE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()`,
      );
      await vermelho("WHEN preso ao meio", qualquerMeioDaV24ContaEBarra);
    }, depois),
);

prova("MUTANTE: sem o gatilho (DROP) nada e recusado", () =>
  P.emTransacao(async () => {
    await q(`DROP TRIGGER ${GATILHO} ON public.marketplace_orders`);
    await vermelho("sem o gatilho", oQueContaBarra.bind(null, "expirado"));
  }, depois),
);

prova(
  "MUTANTE: sem o lock da conta a corrida deixa de esperar (vermelho)",
  async () => {
    const sql = funcaoDe(
      mutar(
        "PERFORM pg_catalog.pg_advisory_xact_lock(\n    pg_catalog.hashtextextended('pedido_pelo_app_sem_pagar:' || NEW.user_id::text, 0));",
        "NULL;",
      ),
    );
    // A corrida usa conexoes novas sobre o clone: o corpo mutado tem de estar COMMITADO no clone (que e descartavel).
    const c = P.conexao();
    const original = (
      await c.query("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
        SIG,
      ])
    ).rows[0].d;
    await c.query(sql);
    try {
      let passou = false;
      try {
        await corridaRecusa();
        passou = true;
      } catch {
        // vermelho: o esperado
      }
      assert.equal(
        passou,
        false,
        "MUTANTE sem o lock: a prova continuou verde",
      );
    } finally {
      await c.query(original);
    }
    assert.equal(await hash(), H_FUNCAO, "a prova nao restaurou o corpo");
  },
);

// ----- Consultas (fichas) -----
const C257A =
  "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado";
const C257B =
  "257b-antes-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-base-vigente";
const reprovadas = async (nome) => {
  await q("SAVEPOINT consulta");
  try {
    await q("SET LOCAL transaction_read_only = on");
    return await P.consulta(nome);
  } finally {
    await q("ROLLBACK TO SAVEPOINT consulta");
  }
};
const OS_TRES_NOVOS = [
  "a_conta_nao_acumula_pedido_pelo_app_sem_pagar: corpo exato (md5)",
  "a_conta_nao_acumula_pedido_pelo_app_sem_pagar: uma so, SECURITY DEFINER plpgsql VOLATILE, search_path fixo, retorno trigger e EXECUTE so do dono",
  "tr_pedido_pelo_app_sem_pagar_tem_limite: ligado em marketplace_orders com a definicao exata",
].sort();
prova(
  "CONSULTAS: 257a positiva depois e negativa antes (os tres itens novos); 257b positiva antes e negativa depois (os mesmos tres)",
  async () => {
    await P.emTransacao(async () => {
      assert.deepEqual(await reprovadas(C257A), []);
      assert.deepEqual(await reprovadas(C257B), OS_TRES_NOVOS);
    }, depois);
    await P.emTransacao(async () => {
      assert.deepEqual(await reprovadas(C257B), []);
      assert.deepEqual(await reprovadas(C257A), OS_TRES_NOVOS);
    }, antes);
  },
);

// ----- As medicoes de ANTES do apply (257m e 257n): so contagens, a mesma definicao do gatilho -----
prova(
  "MEDICAO 257m: o pico por conta, as contas com 2/3/4 e 'pagou depois de chegar a 3' batem com o que foi semeado; so contagens",
  () =>
    P.emTransacao(async () => {
      await semear();
      // U1: 3 sem pagar em 24 h e DEPOIS um pago. U2: 2 sem pagar + 1 cartao em analise antifraude (nao sobe o pico para 3). U3: 4 sem pagar e nenhum pago.
      for (const h of [10, 9, 8]) await semearPassado(U1, "expirado", h);
      await semearPassado(U1, "pago_apos_expirar", 1);
      for (const h of [5, 4])
        await semearPassado(U2, "cancelado_pela_cliente", h);
      await semearPassado(U2, "cartao_credito_em_analise", 3);
      for (const h of [4, 3, 2, 1]) await semearPassado(U3, "recusado", h);
      const linhas = (
        await q(
          P.lerConsulta(
            "257m-medir-pedidos-pelo-app-sem-pagar-por-conta-90-dias",
          ),
        )
      ).rows;
      const por = (inicio) =>
        linhas.find((l) => l.item.startsWith(inicio)).valor;
      assert.equal(por("controle: pedidos pelo app"), "11");
      assert.equal(por("contas com pelo menos 1"), "3");
      assert.equal(por("(i) maior numero"), "4");
      assert.equal(por("(ii) contas que chegaram a 2"), "3");
      assert.equal(por("(ii) contas que chegaram a 3"), "2");
      assert.equal(por("(ii) contas que chegaram a 4"), "1");
      assert.equal(por("(iii)"), "sim: 1");
      // Nenhum id, e-mail ou nome nas linhas: so texto de rotulo e numero.
      assert.ok(
        linhas.every((l) => Object.keys(l).sort().join() === "item,valor"),
      );
      assert.ok(!JSON.stringify(linhas).includes(U1));
      // Sem o pago depois, o (iii) e' "nao".
      await q(
        "DELETE FROM public.marketplace_orders WHERE user_id = $1 AND paid_at IS NOT NULL",
        [U1],
      );
      const de = (
        await q(
          P.lerConsulta(
            "257m-medir-pedidos-pelo-app-sem-pagar-por-conta-90-dias",
          ),
        )
      ).rows;
      assert.equal(de.find((l) => l.item.startsWith("(iii)")).valor, "nao");
    }, depois),
);
prova(
  "MEDICAO 257n: conta anonima e pedido de conta anonima sao contados (zero quando nao ha login anonimo)",
  () =>
    P.emTransacao(async () => {
      await semear();
      const ler = async () =>
        (
          await q(
            P.lerConsulta(
              "257n-medir-login-anonimo-e-pedidos-de-conta-anonima",
            ),
          )
        ).rows.map((r) => r.valor);
      // Compatibilidade: antes do ALTER, sem a coluna is_anonymous no efemero a 257n devolve ["0", "0"] sem erro.
      assert.deepEqual(await ler(), ["0", "0"]);
      // Ramo positivo incondicional (a transacao faz ROLLBACK no fim).
      await q(
        "ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS is_anonymous boolean DEFAULT false",
      );
      await q("UPDATE auth.users SET is_anonymous = true WHERE id = $1", [U2]);
      await semearPassado(U2, "aberto", 1);
      assert.deepEqual(await ler(), ["1", "1"]);
    }, depois),
);

async function main() {
  await P.conectar();
  try {
    await q("GRANT USAGE ON SCHEMA auth TO authenticated, anon");
    await P.executar("a conta com 3 pedidos pelo app sem pagar espera 24 h");
  } finally {
    await P.conexao().end();
  }
}
main().catch((e) => P.falhar("FALHOU", e.stack || e.message));
