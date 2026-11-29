"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql";
const A = "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado";
const B = "229b-antes-o-prazo-de-troca-vale-o-da-compra-base-vigente";
const CLIENTE = "d2290000-0000-4000-8000-000000000001";
const PRODUTO = "d2290000-0000-4000-8000-000000000002";
const ADMIN = "d2290000-0000-4000-8000-000000000003";
const CATEGORIA = "d2290000-0000-4000-8000-000000000004";
const PRODUTO_INTIMO = "d2290000-0000-4000-8000-000000000005";
const { rodarProva } = criarBancada({
  prefixo: "p229",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "O prazo de troca vale o da compra (229a/229b)",
});

async function pedido(c, entregueHaDias, produtoId = PRODUTO) {
  const { id: pedidoId, entrega } = (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status, canal,
          payment_method, payment_status, paid_at, pagamento_recebido_em, created_at, gateway_payment_id)
       VALUES ($1, 'Pedido de prova', '{"shipping_option_id":"local-delivery"}', 40, 40, 0,
               'delivered', 'online', 'online', 'pago', now(), now(),
               clock_timestamp() - make_interval(days => $2::int), gen_random_uuid()::text)
       RETURNING id, (created_at AT TIME ZONE 'America/Sao_Paulo')::date::text AS entrega`,
      [CLIENTE, entregueHaDias],
    )
  ).rows[0];
  const itemId = (
    await c.query(
      `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, 'Camisa', 1, 40) RETURNING id`,
      [pedidoId, produtoId],
    )
  ).rows[0].id;
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     SELECT id, 'shipping', 'delivered', created_at FROM public.marketplace_orders WHERE id = $1`,
    [pedidoId],
  );
  return { pedidoId, itemId, entrega };
}

const elegibilidade = async (c, { pedidoId }) =>
  (await c.query("SELECT public.devolucao_elegibilidade($1) AS r", [pedidoId]))
    .rows[0].r;

const solicitar = async (c, { pedidoId, itemId }) =>
  (
    await c.query(
      `SELECT public.solicitar_devolucao($1, $2::jsonb, 'tamanho_pequeno', NULL,
                                       'troca', 'entrega_na_loja') AS r`,
      [pedidoId, JSON.stringify([{ order_item_id: itemId, quantidade: 1 }])],
    )
  ).rows[0].r;

const reduzir = (c) =>
  c.query(`UPDATE public.politica_devolucao
     SET prazo_troca_dias = 7, prazo_vicio_dias = 30, frete_troca_pago_por = 'cliente',
         categorias_sem_troca = ARRAY['BASICOS', 'Camisas']
   WHERE id = 1`);

const dia = (iso, dias) => {
  const d = new Date(iso);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

rodarProva(async (H) => {
  const {
    MIGRATION,
    usar,
    montarBase,
    emTransacao,
    consulta,
    marcar,
    tentar,
    sabotar,
    item,
  } = H;
  const antes = await montarBase();
  await usar(antes, (c) =>
    emTransacao(c, async () => {
      await consulta(c, B);
      await c.query(
        "INSERT INTO auth.users (id, email) VALUES ($1, 'cliente@prazo229.teste')",
        [CLIENTE],
      );
      await c.query(
        "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria) VALUES ($1, 'Camisa', 40, 10, true, 'Camisas')",
        [PRODUTO],
      );
      await c.query(
        `INSERT INTO auth.users (id, email, raw_app_meta_data)
         VALUES ($1, 'admin@prazo229.teste', '{"role":"admin"}'::jsonb)`,
        [ADMIN],
      );
      await c.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin da prova', 'admin')",
        [ADMIN],
      );
      await c.query(
        "INSERT INTO public.categorias (id, nome, slug, ativo) VALUES ($1, 'Íntimas', 'intimas', true)",
        [CATEGORIA],
      );
      await c.query(
        "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria) VALUES ($1, 'Peça', 40, 10, true, 'Íntimas')",
        [PRODUTO_INTIMO],
      );
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [
        CLIENTE,
      ]);
      await c.query(`UPDATE public.politica_devolucao
        SET aceita_troca = true, prazo_troca_dias = 30, prazo_arrependimento_dias = 7,
            prazo_vicio_dias = 90, frete_troca_pago_por = 'loja',
            categorias_sem_troca = ARRAY['Basicos', 'Íntimas'], metodos_locais = ARRAY['entrega_na_loja']
        WHERE id = 1`);
      const comprouAntes = await pedido(c, 10);
      const ganhaPrazo = await pedido(c, 10);
      const comRestricao = await pedido(c, 10, PRODUTO_INTIMO);

      await c.query("SAVEPOINT controle");
      await reduzir(c);
      assert.equal((await elegibilidade(c, comprouAntes)).janelas.troca, false);
      await assert.rejects(
        solicitar(c, comprouAntes),
        /prazo para devolução ou troca.*terminou/,
      );
      await c.query("ROLLBACK TO SAVEPOINT controle");
      await c.query("RELEASE SAVEPOINT controle");
      marcar(
        "controle: na base anterior, reduzir para 7 dias recusa a troca no dia 10",
      );

      await c.query(MIGRATION);
      await consulta(c, A);
      for (const papel of ["anon", "authenticated", "service_role"]) {
        assert.equal(
          await tentar(
            c,
            papel,
            "SELECT 1 FROM public.politica_devolucao_versoes",
          ),
          "42501",
          `${papel} não lê o histórico`,
        );
        assert.equal(
          await tentar(
            c,
            papel,
            "SELECT public.devolucao__politica_do_pedido(now())",
          ),
          "42501",
          `${papel} não chama a função interna`,
        );
      }
      await sabotar(
        c,
        "a ficha recusa um gatilho desativado",
        A,
        "ALTER TABLE public.politica_devolucao DISABLE TRIGGER tr_registrar_politica_devolucao_versao",
        [item(A, "politica_devolucao: gatilho")],
      );
      const rb = fs.readFileSync(
        require.resolve(
          "../../supabase/migrations/rollback-manual-20261676000000_o_prazo_de_troca_vale_o_da_compra.sql",
        ),
        "utf8",
      );
      await c.query("SAVEPOINT controle_rollback");
      await c.query(rb);
      await consulta(c, B);
      await c.query("ROLLBACK TO SAVEPOINT controle_rollback");
      await c.query("RELEASE SAVEPOINT controle_rollback");
      assert.equal(
        (await elegibilidade(c, comprouAntes)).prazos.troca_ate,
        dia(comprouAntes.entrega, 30),
      );

      // O renome não é uma política nova e não pode extinguir uma restrição.
      await c.query("SAVEPOINT renome_categoria");
      await c.query(
        "UPDATE public.politica_devolucao SET prazo_troca_dias = 31 WHERE id = 1",
      );
      const anotarVersoes = async () =>
        (
          await c.query(`SELECT id, vigente_desde::text, categorias_sem_troca
                          FROM public.politica_devolucao_versoes ORDER BY id`)
        ).rows;
      const versoesAntes = await anotarVersoes();
      assert.equal(versoesAntes.length, 2, "semente e versão posterior");
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [ADMIN]);
      await c.query("SET LOCAL ROLE authenticated");
      const renomeada = await c.query(
        "SELECT public.renomear_categoria($1, 'Moda íntima') AS r",
        [CATEGORIA],
      );
      await c.query("RESET ROLE");
      assert.equal(renomeada.rows[0].r.mudou, true);
      assert.deepEqual(
        await anotarVersoes(),
        versoesAntes.map((versao) => ({
          ...versao,
          categorias_sem_troca: ["Basicos", "Moda íntima"],
        })),
      );
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [
        CLIENTE,
      ]);
      const regraRenomeada = await elegibilidade(c, comRestricao);
      assert.equal(
        regraRenomeada.janelas.troca,
        true,
        "a recusa não é por prazo",
      );
      assert.ok(
        regraRenomeada.politica.categorias_sem_troca.includes("Moda íntima"),
      );
      await assert.rejects(
        solicitar(c, comRestricao),
        /não aceita troca pela política da loja/,
      );
      await c.query("ROLLBACK TO SAVEPOINT renome_categoria");
      await c.query("RELEASE SAVEPOINT renome_categoria");
      marcar(
        "renomear categoria não abre versão nem permite troca antes recusada",
      );

      await reduzir(c);
      const depoisDaReducao = await pedido(c, 0);
      const antiga = await elegibilidade(c, comprouAntes);
      assert.equal(antiga.janelas.troca, true);
      assert.equal(antiga.prazos.troca_ate, dia(comprouAntes.entrega, 30));
      assert.equal(antiga.politica.prazo_vicio_dias, 90);
      assert.deepEqual(
        antiga.politica.categorias_sem_troca.map((s) => s.toLowerCase()),
        ["basicos"],
      );
      assert.equal(antiga.politica.frete_troca_pago_por, "loja");
      const d = await solicitar(c, comprouAntes);
      assert.equal(d.tipo, "troca");
      const gravada = (
        await c.query(
          "SELECT prazo_ate::text, politica FROM public.devolucoes WHERE id = $1",
          [d.id],
        )
      ).rows[0];
      assert.equal(gravada.prazo_ate, antiga.prazos.troca_ate);
      assert.deepEqual(gravada.politica, antiga.politica);
      marcar(
        "compra antiga: dia 10 aceita, 30 dias, categoria nova não bloqueia, frete e vício mantidos",
      );

      const nova = await elegibilidade(c, depoisDaReducao);
      assert.equal(nova.prazos.troca_ate, dia(depoisDaReducao.entrega, 7));
      assert.equal(nova.politica.frete_troca_pago_por, "cliente");
      assert.ok(nova.politica.categorias_sem_troca.includes("Camisas"));
      assert.equal(nova.politica.prazo_vicio_dias, 30);
      marcar(
        "pedido criado depois da redução ganha 7 dias, não o prazo histórico maior",
      );

      await c.query(
        "UPDATE public.politica_devolucao SET prazo_troca_dias = 60 WHERE id = 1",
      );
      assert.equal(
        (await elegibilidade(c, ganhaPrazo)).prazos.troca_ate,
        dia(ganhaPrazo.entrega, 60),
      );
      const ampliada = await solicitar(c, ganhaPrazo);
      assert.equal(ampliada.tipo, "troca");
      assert.equal(
        (
          await c.query(
            "SELECT prazo_ate::text FROM public.devolucoes WHERE id = $1",
            [ampliada.id],
          )
        ).rows[0].prazo_ate,
        dia(ganhaPrazo.entrega, 60),
      );
      marcar(
        "melhoria para 60 dias vale também para pedido antigo, na consulta e na gravação",
      );

      await c.query(MIGRATION);
      await consulta(c, A);
      assert.equal(
        (await elegibilidade(c, ganhaPrazo)).prazos.troca_ate,
        dia(ganhaPrazo.entrega, 60),
      );

      await c.query("SAVEPOINT rollback_em_uso");
      await assert.rejects(
        c.query(rb),
        /POLITICA_DE_DEVOLUCAO_VERSIONADA_EM_USO/,
      );
      await c.query("ROLLBACK TO SAVEPOINT rollback_em_uso");
      await consulta(c, A);
      marcar("reaplicar preserva o histórico; rollback em uso recusa apagá-lo");
    }),
  );
});
