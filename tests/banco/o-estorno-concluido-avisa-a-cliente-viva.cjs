"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261677000000_o_estorno_concluido_avisa_a_cliente.sql";
const A = "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado";
const B = "230b-antes-o-estorno-concluido-avisa-a-cliente-base-vigente";
const CLIENTE = "d2300000-0000-4000-8000-000000000001";
const { rodarProva } = criarBancada({
  prefixo: "p230",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "O estorno concluído avisa a cliente (230a/230b)",
});

async function pedido(
  c,
  {
    status = "cancelled",
    metodo = "pix",
    usuario = CLIENTE,
    pagamento = "pago",
    total = "179.80",
  } = {},
) {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status,
          canal, payment_method, payment_status, metodo_online, paid_at)
       VALUES ($1, 'Cliente de teste', '{}', $2, $2, 0, $3, 'online', 'online',
               $4, $5, CASE WHEN $4 = 'pago' THEN now() END)
       RETURNING id`,
      [usuario, total, status, pagamento, metodo],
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

async function concluir(c, id) {
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.concluir_estorno($1, $1::uuid::text, 'refunded', 'refunded') AS r",
    [id],
  );
  await c.query("RESET ROLE");
  return rows[0].r;
}

async function registrarExterno(c, id, gatewayId) {
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.registrar_estorno_externo_do_mp($1, $2, 89.90, 'processed', NULL) AS r",
    [id, gatewayId],
  );
  await c.query("RESET ROLE");
  return rows[0].r;
}

async function devolucao(c, pedidoId, { refundId = null, origem = null } = {}) {
  return (
    await c.query(
      `INSERT INTO public.devolucoes
         (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final,
          modalidade, metodo_retorno, status, valor_itens, valor_reembolso, reembolso_manual,
          prazo_ate, politica, concluida_em, refund_id, origem_saida)
       VALUES (gen_random_uuid()::text, $1, $2, 'arrependimento', 'desisti', 'reembolso',
               'reembolso', 'local', 'entrega_na_loja', 'concluida', 89.90, 89.90,
               $3::uuid IS NULL, current_date, '{}', now(), $3, $4) RETURNING id`,
      [pedidoId, CLIENTE, refundId, origem],
    )
  ).rows[0].id;
}

async function avisos(c, pedidoId, evento = "estorno_cancelado_concluido") {
  return (
    await c.query(
      `SELECT usuario_id, mensagem, dados->>'refund_id' AS refund_id
         FROM public.notificacoes
        WHERE dados->>'order_id' = $1 AND dados->>'evento' = $2
        ORDER BY refund_id`,
      [pedidoId, evento],
    )
  ).rows;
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
    "../../supabase/migrations/rollback-manual-20261677000000_o_estorno_concluido_avisa_a_cliente.sql",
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
      await c.query(
        "INSERT INTO auth.users (id, email) VALUES ($1, 'cliente@estorno230.teste')",
        [CLIENTE],
      );
      await emTransacao(c, async () => {
        await consulta(c, B);
        const id = await pedido(c);
        const refund = await parcela(c, id);
        assert.equal((await concluir(c, refund)).valor_estornado, 89.9);
        assert.deepEqual(await avisos(c, id), []);
      });
      marcar("controle anterior: dinheiro gravado, sininho sem aviso");

      await gravar(c, () => c.query(MIGRATION));
      await emTransacao(c, async () => {
        await consulta(c, A);
        await sabotar(
          c,
          "gatilho desligado não passa por aplicado",
          A,
          "ALTER TABLE public.order_refunds DISABLE TRIGGER tr_order_refunds_avisa_estorno_cancelado",
          [item(A, "order_refunds:")],
        );
      });

      const parciais = await gravar(c, async () => {
        const id = await pedido(c);
        const primeira = await parcela(c, id);
        const segunda = await parcela(c, id);
        // Enquanto o dinheiro não sai, nem mesmo uma parcela solicitada avisa.
        assert.deepEqual(await avisos(c, id), []);
        const parcial = await concluir(c, primeira);
        assert.equal(parcial.valor_estornado, 89.9);
        assert.equal(parcial.payment_status, "pago");
        assert.equal((await concluir(c, primeira)).ja_concluida, true);
        const integral = await concluir(c, segunda);
        assert.equal(integral.valor_estornado, 179.8);
        assert.equal(integral.payment_status, "estornado");
        return { id, parcelas: [primeira, segunda].sort() };
      });
      assert.deepEqual(
        await avisos(c, parciais.id),
        parciais.parcelas.map((refund_id) => ({
          usuario_id: CLIENTE,
          mensagem:
            "Seu dinheiro voltou: R$ 89,90. No Pix, cai na conta de origem.",
          refund_id,
        })),
      );
      marcar(
        "parciais do mesmo valor têm avisos distintos; retentativa não repete",
      );

      for (const [opcoes, esperado, valor = "0.05"] of [
        [
          { total: "1234.56" },
          "Seu dinheiro voltou: R$ 1.234,56. No Pix, cai na conta de origem.",
          "1234.56",
        ],
        [
          { metodo: "credito" },
          "Seu dinheiro voltou: R$ 0,05. No cartão de crédito, o estorno aparece na fatura.",
        ],
        [
          { metodo: "debito" },
          "Seu dinheiro voltou: R$ 0,05. No débito, o valor volta para a conta do cartão.",
        ],
        [{ metodo: null }, "Seu dinheiro voltou: R$ 0,05."],
        [{ usuario: null }, null],
        [{ status: "delivered" }, null],
        // concluir_estorno carimba a parcela ANTES de cancelar a reserva pendente.
        [
          { status: "pending", pagamento: "aguardando", total: "0.05" },
          "Seu dinheiro voltou: R$ 0,05. No Pix, cai na conta de origem.",
        ],
      ]) {
        const id = await gravar(c, async () => {
          const id = await pedido(c, opcoes);
          await concluir(c, await parcela(c, id, valor));
          return id;
        });
        assert.deepEqual(
          (await avisos(c, id)).map((n) => n.mensagem),
          esperado ? [esperado] : [],
        );
      }
      marcar(
        "Pix, cartão e texto neutro; sem aviso a visitante ou pedido entregue",
      );

      const externo = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal(
          (await registrarExterno(c, id, "externo-230")).resultado,
          "inserido",
        );
        assert.equal(
          (await registrarExterno(c, id, "externo-230")).resultado,
          "ja_registrado",
        );
        return id;
      });
      assert.equal((await avisos(c, externo)).length, 1);
      marcar(
        "a confirmação externa também avisa, embora insira o status antes do carimbo",
      );

      const devolvido = await gravar(c, async () => {
        const id = await pedido(c);
        const produto = await parcela(c, id);
        await devolucao(c, id, { refundId: produto });
        await concluir(c, produto);
        const outra = await parcela(c, id);
        await concluir(c, outra);
        return { id, outra };
      });
      assert.equal(
        (await avisos(c, devolvido.id, "reembolso_liberado")).length,
        1,
      );
      assert.deepEqual(
        (await avisos(c, devolvido.id)).map((n) => n.refund_id),
        [devolvido.outra],
      );

      const conciliado = await gravar(c, async () => {
        const id = await pedido(c);
        const dev = await devolucao(c, id, { origem: "mp_painel" });
        // O aviso combinado já saiu pelo fluxo original. A conciliação só vincula
        // produto e parcela depois de concluir_estorno, na mesma transação.
        await c.query(
          `SELECT public.devolucao__avisar_reembolso($1, 'reembolso_combinado',
                    'success', 'Reembolso combinado', 'Devolução de teste')`,
          [dev],
        );
        assert.equal(
          (await registrarExterno(c, id, "externo-produto-230")).resultado,
          "inserido",
        );
        assert.ok(
          (
            await c.query(
              "SELECT refund_id FROM public.devolucoes WHERE id = $1",
              [dev],
            )
          ).rows[0].refund_id,
        );
        return id;
      });
      assert.equal(
        (await avisos(c, conciliado, "reembolso_combinado")).length,
        1,
      );
      assert.deepEqual(await avisos(c, conciliado), []);
      marcar(
        "o aviso de produto ganha só na sua parcela, inclusive se o vínculo chega após o carimbo",
      );

      await c.query(`ALTER TABLE public.notificacoes ADD CONSTRAINT falha_de_aviso_230
      CHECK (dados->>'evento' IS DISTINCT FROM 'estorno_cancelado_concluido') NOT VALID`);
      const { id, refund } = await gravar(c, async () => {
        const id = await pedido(c, { total: "89.90" });
        const refund = await parcela(c, id);
        assert.equal((await concluir(c, refund)).payment_status, "estornado");
        return { id, refund };
      });
      assert.deepEqual(
        (
          await c.query(
            `SELECT r.status, r.concluido_em IS NOT NULL AS carimbado, o.valor_estornado, o.payment_status
           FROM public.order_refunds r JOIN public.marketplace_orders o ON o.id = r.order_id
          WHERE r.id = $1`,
            [refund],
          )
        ).rows[0],
        {
          status: "concluido",
          carimbado: true,
          valor_estornado: "89.90",
          payment_status: "estornado",
        },
      );
      assert.deepEqual(await avisos(c, id), []);
      await c.query(
        "ALTER TABLE public.notificacoes DROP CONSTRAINT falha_de_aviso_230",
      );
      marcar(
        "falha de verdade ao inserir; mesmo assim o COMMIT do estorno sobrevive",
      );

      await gravar(c, () => c.query(ROLLBACK));
      await emTransacao(c, () => consulta(c, B));
      assert.equal((await avisos(c, parciais.id)).length, 2);
      const aposRollback = await gravar(c, async () => {
        const id = await pedido(c);
        await concluir(c, await parcela(c, id));
        return id;
      });
      assert.deepEqual(await avisos(c, aposRollback), []);
      marcar("rollback mantém o histórico e só desliga novos avisos");
    });
  },
);
