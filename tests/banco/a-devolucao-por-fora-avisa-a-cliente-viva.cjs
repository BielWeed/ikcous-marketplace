"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261685000000_a_devolucao_por_fora_avisa_a_cliente.sql";
const A = "238a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado";
const B = "238b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente";
const CLIENTE = "d2380000-0000-4000-8000-000000000001";
const ADMIN = "d2380000-0000-4000-8000-000000000002";
const EVENTO = "estorno_manual_registrado";
const TITULO = "A loja informou a devolução";
const MENSAGEM =
  "A loja informou que já devolveu o dinheiro deste pedido. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer. Se não recebeu, fale com a loja informando o número do pedido.";
const FRASE = "DEVOLVI POR FORA";
const { rodarProva } = criarBancada({
  prefixo: "p238",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "A devolução registrada por fora avisa a cliente (238a/238b)",
});

/** Pedido do site, cancelado e pago: o caso do "Já estornei". */
async function pedido(c, { usuario = CLIENTE, total = "89.90" } = {}) {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status,
          canal, payment_method, payment_status, metodo_online, paid_at)
       VALUES ($1, 'Cliente de teste', '{}', $2, $2, 0, 'cancelled', 'online', 'online',
               'pago', 'pix', now())
       RETURNING id`,
      [usuario, total],
    )
  ).rows[0].id;
}

/** Venda do balcão recebida na hora, com a cliente identificada. */
async function vendaDoBalcao(c) {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, status, canal,
          payment_method, payment_status, pagamento_recebido_em, pagamento_recebido_por,
          valor_estornado)
       VALUES ($1, 'Venda direta', '{}', 30, 30, 'delivered', 'presencial', 'cash',
               'recebido_na_entrega', now(), $2, 0)
       RETURNING id`,
      [CLIENTE, ADMIN],
    )
  ).rows[0].id;
}

/** A lojista logada, com o papel de admin nas duas fontes (is_admin e is_admin_atual). */
async function comoAdmin(c, sql, params) {
  await c.query("SET LOCAL ROLE authenticated");
  await c.query(
    "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
    [
      ADMIN,
      JSON.stringify({
        sub: ADMIN,
        role: "authenticated",
        app_metadata: { role: "admin" },
      }),
    ],
  );
  const { rows } = await c.query(sql, params);
  await c.query("RESET ROLE");
  return rows[0].r;
}

const jaEstornei = (c, id) =>
  comoAdmin(c, "SELECT public.registrar_estorno_manual($1) AS r", [id]);
const jaEstorneiComOrigem = (c, id, origem) =>
  comoAdmin(
    c,
    "SELECT public.registrar_estorno_manual_com_origem($1, $2) AS r",
    [id, origem],
  );
const aposEspera = (c, id, refund) =>
  comoAdmin(
    c,
    "SELECT public.registrar_estorno_manual_apos_espera($1, $2, $3) AS r",
    [id, refund, FRASE],
  );

/** Parcela que o MP nunca respondeu, enviada há 8 dias: libera a saída dos 7 dias. */
async function parcelaSemResposta(c, pedidoId, valor = "89.90") {
  return (
    await c.query(
      `INSERT INTO public.order_refunds
         (order_id, amount, solicitado_por, status, tentativas, criada_sob_autorizacao,
          post_autorizado_em)
       VALUES ($1, $2, 'lojista', 'em_processamento', 1, true, now() - interval '8 days')
       RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

async function parcela(c, pedidoId, valor = "89.90") {
  return (
    await c.query(
      `INSERT INTO public.order_refunds (order_id, amount, solicitado_por)
       VALUES ($1, $2, 'lojista') RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

async function concluirPeloMp(c, id) {
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.concluir_estorno($1, $1::uuid::text, 'refunded', 'refunded') AS r",
    [id],
  );
  await c.query("RESET ROLE");
  return rows[0].r;
}

async function avisos(c, pedidoId, evento = EVENTO) {
  return (
    await c.query(
      `SELECT usuario_id, tipo, titulo, mensagem, dados
         FROM public.notificacoes
        WHERE dados->>'order_id' = $1 AND dados->>'evento' = $2
        ORDER BY created_at, id`,
      [pedidoId, evento],
    )
  ).rows;
}

const UM_AVISO = (id) => [
  {
    usuario_id: CLIENTE,
    tipo: "info",
    titulo: TITULO,
    mensagem: MENSAGEM,
    dados: { order_id: id, evento: EVENTO },
  },
];

async function estado(c, id) {
  return (
    await c.query(
      `SELECT status, payment_status, estorno_manual_registrado_em IS NOT NULL AS marcado
         FROM public.marketplace_orders WHERE id = $1`,
      [id],
    )
  ).rows[0];
}

async function gravar(c, fn) {
  await c.query("BEGIN");
  try {
    const valor = await fn();
    await c.query("COMMIT");
    return valor;
  } catch (erro) {
    await c.query("ROLLBACK");
    throw erro;
  }
}

const ROLLBACK = fs.readFileSync(
  require.resolve(
    "../../supabase/migrations/rollback-manual-20261685000000_a_devolucao_por_fora_avisa_a_cliente.sql",
  ),
  "utf8",
);

rodarProva(
  async ({
    MIGRATION,
    usar,
    montarBase,
    emTransacao,
    consulta,
    marcar,
    item,
    sabotar,
  }) => {
    const base = await montarBase();
    await usar(base, async (c) => {
      for (const [id, meta] of [
        [CLIENTE, "{}"],
        [ADMIN, '{"role":"admin"}'],
      ]) {
        await c.query(
          "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@estorno238.teste', $2)",
          [id, meta],
        );
      }
      await c.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin de teste', 'admin') ON CONFLICT (id) DO NOTHING",
        [ADMIN],
      );

      await emTransacao(c, async () => {
        await consulta(c, B);
        const id = await pedido(c);
        await jaEstornei(c, id);
        assert.deepEqual(await estado(c, id), {
          status: "cancelled",
          payment_status: "estornado",
          marcado: true,
        });
        assert.deepEqual(await avisos(c, id), []);
      });
      marcar(
        "controle anterior: devolução por fora gravada, sininho sem aviso",
      );

      await gravar(c, () => c.query(MIGRATION));
      await emTransacao(c, async () => {
        await consulta(c, A);
        await sabotar(
          c,
          "gatilho desligado não passa por aplicado",
          A,
          "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_marketplace_orders_avisa_estorno_manual",
          [item(A, "marketplace_orders:")],
        );
        await sabotar(
          c,
          "função aberta à cliente não passa por aplicado",
          A,
          "GRANT EXECUTE ON FUNCTION public.estorno_manual_avisa_cliente() TO authenticated",
          [item(A, "estorno_manual_avisa_cliente:")],
        );
      });

      // Porta 1: "Já estornei" de sempre. Repetir encontra o pedido estornado e não avisa de novo.
      const simples = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        return id;
      });
      await gravar(c, () => jaEstornei(c, simples));
      assert.deepEqual(await avisos(c, simples), UM_AVISO(simples));
      marcar("registrar_estorno_manual: um aviso, e repetir não duplica");

      // Porta 2: com a origem do dinheiro. A segunda origem não troca nada nem avisa.
      const comOrigem = await gravar(c, async () => {
        const id = await pedido(c);
        await jaEstorneiComOrigem(c, id, "gaveta");
        await jaEstorneiComOrigem(c, id, "banco_pix");
        return id;
      });
      await gravar(c, () => jaEstorneiComOrigem(c, comOrigem, "maquininha"));
      assert.deepEqual(await avisos(c, comOrigem), UM_AVISO(comOrigem));
      assert.equal(
        (
          await c.query(
            "SELECT estorno_manual_origem_saida AS o FROM public.marketplace_orders WHERE id = $1",
            [comOrigem],
          )
        ).rows[0].o,
        "gaveta",
      );
      marcar(
        "registrar_estorno_manual_com_origem: um aviso, e repetir não duplica",
      );

      // Porta 3: a saída dos 7 dias para a parcela que o MP nunca respondeu.
      const espera = await gravar(c, async () => {
        const id = await pedido(c);
        const refund = await parcelaSemResposta(c, id);
        const r = await aposEspera(c, id, refund);
        assert.equal(r.resultado, "registrado");
        assert.equal(r.payment_status, "estornado");
        return { id, refund };
      });
      assert.equal(
        (await gravar(c, () => aposEspera(c, espera.id, espera.refund)))
          .resultado,
        "ja_concluido",
      );
      assert.deepEqual(await avisos(c, espera.id), UM_AVISO(espera.id));
      marcar(
        "registrar_estorno_manual_apos_espera: um aviso, e repetir não duplica",
      );

      // Saída PARCIAL dos 7 dias: o pedido não vira estornado, então ainda não há aviso.
      const parcial = await gravar(c, async () => {
        const id = await pedido(c, { total: "179.80" });
        const refund = await parcelaSemResposta(c, id, "89.90");
        const r = await aposEspera(c, id, refund);
        assert.equal(r.detalhe, "parcial");
        return id;
      });
      assert.deepEqual(await avisos(c, parcial), []);
      marcar("saída parcial não estorna o pedido e não avisa");

      // Aviso que já existe (ex.: registrado antes de um rollback e reaplicação) não se repete.
      const jaAvisado = await gravar(c, async () => {
        const id = await pedido(c);
        await c.query(
          `INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
           VALUES ($1, 'info', $2, $3, jsonb_build_object('order_id', $4::uuid, 'evento', $5::text))`,
          [CLIENTE, TITULO, MENSAGEM, id, EVENTO],
        );
        await jaEstornei(c, id);
        return id;
      });
      assert.equal((await avisos(c, jaAvisado)).length, 1);
      marcar("aviso anterior do mesmo pedido impede o repetido");

      const balcao = await gravar(c, async () => {
        const id = await vendaDoBalcao(c);
        const r = await comoAdmin(
          c,
          "SELECT public.anular_venda_presencial($1, 'forma de pagamento errada') AS r",
          [id],
        );
        assert.equal(r.payment_status, "estornado");
        return id;
      });
      assert.deepEqual(await estado(c, balcao), {
        status: "cancelled",
        payment_status: "estornado",
        marcado: true,
      });
      assert.deepEqual(await avisos(c, balcao), []);
      marcar("venda do balcão anulada marca a devolução e não avisa");

      const convidado = await gravar(c, async () => {
        const id = await pedido(c, { usuario: null });
        await jaEstornei(c, id);
        return id;
      });
      assert.equal((await estado(c, convidado)).payment_status, "estornado");
      assert.deepEqual(await avisos(c, convidado), []);
      marcar("pedido de convidado não tem sino");

      const porMp = await gravar(c, async () => {
        const id = await pedido(c);
        const r = await concluirPeloMp(c, await parcela(c, id));
        assert.equal(r.payment_status, "estornado");
        return id;
      });
      assert.equal(
        (await avisos(c, porMp, "estorno_cancelado_concluido")).length,
        1,
      );
      assert.deepEqual(await avisos(c, porMp), []);
      marcar("estorno pelo MP segue com o aviso da 1677 e não ganha este");

      await c.query(`ALTER TABLE public.notificacoes ADD CONSTRAINT falha_de_aviso_238
      CHECK (dados->>'evento' IS DISTINCT FROM '${EVENTO}') NOT VALID`);
      const falhou = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        return id;
      });
      assert.deepEqual(await estado(c, falhou), {
        status: "cancelled",
        payment_status: "estornado",
        marcado: true,
      });
      assert.deepEqual(await avisos(c, falhou), []);
      await c.query(
        "ALTER TABLE public.notificacoes DROP CONSTRAINT falha_de_aviso_238",
      );
      marcar(
        "falha de verdade ao inserir o aviso; a devolução registrada sobrevive",
      );

      await gravar(c, () => c.query(ROLLBACK));
      await emTransacao(c, () => consulta(c, B));
      assert.deepEqual(await avisos(c, simples), UM_AVISO(simples));
      const aposRollback = await gravar(c, async () => {
        const id = await pedido(c);
        await jaEstornei(c, id);
        return id;
      });
      assert.deepEqual(await avisos(c, aposRollback), []);
      marcar("rollback mantém o histórico e só desliga novos avisos");
    });
  },
);
