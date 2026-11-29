"use strict";

const assert = require("node:assert/strict");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");

const ADMIN = "66400000-0000-4000-8000-000000000001";
const CLIENTE = "66400000-0000-4000-8000-000000000002";
const CAIXA = "f1000000-0000-4000-8000-000000000001";
const BANCO = "f1000000-0000-4000-8000-000000000002";
const MP = "f1000000-0000-4000-8000-000000000003";

async function main() {
  const cliente = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await cliente.connect();
  const q = (sql, params) => cliente.query(sql, params);
  const ler = async (sql, params) => (await q(sql, params)).rows[0]?.r;
  const dia = "public.fin__hoje()";
  let n = 0;

  async function pedido(forma, total = 150) {
    return ler(
      `INSERT INTO public.marketplace_orders
       (user_id, customer_name, customer_data, total, subtotal, status,
        canal, payment_method, payment_status, paid_at, pagamento_recebido_em)
       VALUES ($1, 'Cliente de teste', '{}', $2, $2, 'delivered',
               'online', $3, CASE WHEN $3 = 'online' THEN 'pago' ELSE 'recebido_na_entrega' END,
               CASE WHEN $3 = 'online' THEN now() END,
               CASE WHEN $3 <> 'online' THEN now() END)
       RETURNING id AS r`,
      [CLIENTE, total, forma],
    );
  }

  async function devolucao(
    order,
    valor,
    { origem = null, falhou = false } = {},
  ) {
    const refund = falhou
      ? await ler(
          `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status, motivo)
           VALUES ($1, $2, 'lojista', 'falhou', 'Estorno de teste') RETURNING id AS r`,
          [order, valor],
        )
      : null;
    const id = await ler(
      `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final,
        modalidade, metodo_retorno, status, valor_itens, valor_reembolso, reembolso_manual,
        prazo_ate, politica, concluida_em, refund_id, origem_saida)
       VALUES (gen_random_uuid(), $1, $2, $3, 'arrependimento', 'desisti', 'reembolso',
               'reembolso', 'local', 'entrega_na_loja', 'concluida', $4, $4,
               $5::uuid IS NULL, current_date, '{}', now(), $5, $6)
       RETURNING id AS r`,
      [`DV-664-TESTE-${++n}`, order, CLIENTE, valor, refund, origem],
    );
    return { id, refund };
  }

  const movimentos = async (order) =>
    (
      await q(
        `SELECT * FROM public.fin__movimentos(${dia}, ${dia})
        WHERE pedido_id = $1 AND tipo = 'saida' AND status = 'realizado' ORDER BY id`,
        [order],
      )
    ).rows;
  const caixa = () => ler("SELECT public.fin_caixa_atual() AS r");
  const dre = () => ler(`SELECT public.fin_dre(${dia}, ${dia}) AS r`);
  const webhook = (order, id, valor) =>
    ler(
      "SELECT public.registrar_estorno_externo_do_mp($1, $2, $3, 'processed', NULL) AS r",
      [order, id, valor],
    );
  const registrar = ({ id, refund }, origem) =>
    ler(
      "SELECT public.admin_devolucao_reembolso_por_fora_com_origem($1, $2, $3) AS r",
      [id, refund, origem],
    );

  try {
    for (const [id, meta] of [
      [CLIENTE, "{}"],
      [ADMIN, '{"role":"admin"}'],
    ]) {
      await q(
        "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@financeiro.teste', $2)",
        [id, meta],
      );
    }
    // Mesmo fixture do Financeiro: admin nas duas fontes, não só no JWT.
    await q(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin de teste', 'admin') ON CONFLICT (id) DO NOTHING",
      [ADMIN],
    );
    await q("SELECT set_config('app.rpc.user_id', $1, false)", [ADMIN]);

    const caso = async (descricao, prova) => {
      await q("BEGIN");
      try {
        await prova();
        console.log(`PASS: ${descricao}`);
      } finally {
        await q("ROLLBACK");
      }
    };

    for (const [forma, origem, conta] of [
      ["cash", "gaveta", CAIXA],
      ["pix", "banco_pix", BANCO],
      ["card", "maquininha", BANCO],
      ["online", "mp_painel", MP],
    ]) {
      await caso(`identidade da forma original: ${origem}`, async () => {
        await ler("SELECT public.fin_caixa_abrir(0) AS r");
        const order = await pedido(forma);
        const { id } = await devolucao(order, 40);
        const antes = await movimentos(order);
        const financeiro = await dre();
        const esperado = (await caixa()).esperado;
        assert.equal(antes[0]?.conta_id, conta);
        await q(
          "UPDATE public.devolucoes SET origem_saida = $2 WHERE id = $1",
          [id, origem],
        );
        assert.deepEqual(await movimentos(order), antes);
        assert.deepEqual(await dre(), financeiro);
        assert.equal((await caixa()).esperado, esperado);
      });
    }

    for (const [forma, origem, valor, abertura, esperado, conta] of [
      ["cash", "banco_pix", 40, 0, 200, BANCO],
      ["pix", "gaveta", 40, 200, 160, CAIXA],
    ]) {
      await caso(`venda em ${forma}, devolução por ${origem}`, async () => {
        await ler("SELECT public.fin_caixa_abrir($1) AS r", [abertura]);
        const order = await pedido(forma, 200);
        await devolucao(order, valor, { origem });
        assert.equal(Number((await caixa()).esperado), esperado);
        assert.equal((await movimentos(order))[0]?.conta_id, conta);
        assert.equal(
          Number(
            (
              await ler(
                "SELECT public.fin_caixa_fechar($1, 'Conferência de teste') AS r",
                [esperado],
              )
            ).diferenca,
          ),
          0,
        );
      });
    }

    await caso(
      "estorno manual de cancelamento usa a gaveta e não troca a origem no retry",
      async () => {
        await ler("SELECT public.fin_caixa_abrir(200) AS r");
        const order = await pedido("pix", 40);
        await q(
          "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
          [order],
        );
        await ler(
          "SELECT public.registrar_estorno_manual_com_origem($1, 'gaveta') AS r",
          [order],
        );
        await ler(
          "SELECT public.registrar_estorno_manual_com_origem($1, 'banco_pix') AS r",
          [order],
        );
        assert.equal(Number((await caixa()).esperado), 160);
        assert.equal((await movimentos(order))[0]?.conta_id, CAIXA);
      },
    );

    for (const ordem of ["webhook primeiro", "admin primeiro"]) {
      await caso(
        `MP: ${ordem}, uma saída de 100 em pedido de 150`,
        async () => {
          const order = await pedido("online");
          const d = await devolucao(order, 100, { falhou: true });
          if (ordem === "webhook primeiro") await webhook(order, "um", 100);
          await registrar(d, "mp_painel");
          if (ordem === "admin primeiro") await webhook(order, "um", 100);
          await webhook(order, "um", 100);
          const saidas = await movimentos(order);
          assert.equal(saidas.length, 1);
          assert.equal(Number(saidas[0]?.valor), 100);
          assert.equal(saidas[0]?.conta_id, MP);
          const resultado = await dre();
          assert.equal(Number(resultado.deducoes), 100);
          assert.equal(Number(resultado.estornos_e_devolucoes_reais), 100);
          assert.equal(
            Number(
              await ler(
                "SELECT total AS r FROM public.crm__vendas(now()) WHERE order_id = $1",
                [order],
              ),
            ),
            150,
          );
          assert.equal(
            Number(
              await ler("SELECT public.pedido__saldo_a_estornar($1) AS r", [
                order,
              ]),
            ),
            50,
          );
        },
      );
    }

    await caso(
      "controle: mutante sem a ligação volta a contar o mesmo pagamento duas vezes",
      async () => {
        const order = await pedido("online");
        const d = await devolucao(order, 100, { falhou: true });
        await registrar(d, "mp_painel");
        const corpo = await ler(
          "SELECT pg_get_functiondef('public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)'::regprocedure) AS r",
        );
        const mutante = corpo.replace(
          "IF v_candidatas = 1 THEN",
          "IF false THEN",
        );
        assert.notEqual(mutante, corpo, "a âncora do mutante precisa existir");
        await q(mutante);
        await webhook(order, "um", 100);
        const saidas = await movimentos(order);
        assert.equal(saidas.length, 2);
        assert.equal(
          saidas.reduce((soma, m) => soma + Number(m.valor), 0),
          200,
        );
        assert.equal(Number((await dre()).deducoes), 200);
      },
    );

    await caso(
      "dois avisos do MP antes do registro: mantém R$ 225 e sinaliza possível dobro",
      async () => {
        const order = await pedido("online", 350);
        const d = await devolucao(order, 100, { falhou: true });
        await webhook(order, "um", 100);
        await webhook(order, "dois", 25);
        const resultado = await registrar(d, "mp_painel");
        assert.equal(
          resultado.aviso_origem_saida,
          "possivel_pagamento_em_dobro",
        );
        assert.equal(
          await ler(
            "SELECT aviso AS r FROM public.devolucao_conferencia_mp WHERE devolucao_id = $1",
            [d.id],
          ),
          "possivel_pagamento_em_dobro",
        );
        assert.equal(
          await ler(
            "SELECT refund_id AS r FROM public.devolucoes WHERE id = $1",
            [d.id],
          ),
          null,
        );
        const saidas = await movimentos(order);
        assert.equal(saidas.length, 3);
        assert.equal(
          saidas.reduce((soma, m) => soma + Number(m.valor), 0),
          225,
        );
      },
    );

    await caso(
      "MP depois do registro, com valor diferente: mantém R$ 180 e sinaliza possível dobro",
      async () => {
        const order = await pedido("online", 350);
        const d = await devolucao(order, 100, { falhou: true });
        const resultado = await registrar(d, "mp_painel");
        assert.equal(resultado.aviso_origem_saida, "mp_nao_conferido");

        await webhook(order, "um", 80);
        assert.equal(
          await ler(
            "SELECT aviso AS r FROM public.devolucao_conferencia_mp WHERE devolucao_id = $1",
            [d.id],
          ),
          "possivel_pagamento_em_dobro",
        );
        assert.equal(
          await ler(
            "SELECT refund_id AS r FROM public.devolucoes WHERE id = $1",
            [d.id],
          ),
          null,
        );
        const saidas = await movimentos(order);
        assert.equal(saidas.length, 2);
        assert.equal(
          saidas.reduce((soma, m) => soma + Number(m.valor), 0),
          180,
        );
      },
    );

    await caso(
      "MP depois de devolução por PIX: mantém as duas saídas e avisa",
      async () => {
        const order = await pedido("online", 250);
        const d = await devolucao(order, 100, { falhou: true });
        await registrar(d, "banco_pix");
        await webhook(order, "um", 100);
        assert.equal((await movimentos(order)).length, 2);
        assert.equal(
          await ler(
            "SELECT aviso AS r FROM public.devolucao_conferencia_mp WHERE devolucao_id = $1",
            [d.id],
          ),
          "possivel_pagamento_em_dobro",
        );
      },
    );
  } finally {
    await cliente.end();
  }
}
main().catch((erro) => falhar("FALHOU", erro.stack ?? String(erro)));
