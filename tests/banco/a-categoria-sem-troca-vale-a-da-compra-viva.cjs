"use strict";
/**
 * Prova VIVA da 20261684000000 (a categoria sem troca vale a da compra) num Postgres EFÊMERO, com as portas reais
 * (solicitar_devolucao, renomear_categoria) e as fichas 237b/237a do rol fechado.
 *
 *  CONTROLE   na base anterior, mover a Blusa para "Promoção" depois da compra recusa a troca (o defeito).
 *  DEPOIS     movida depois da compra: troca; já estava em "Promoção" na compra: recusa (mesma mensagem); renomear a
 *             categoria mantém a recusa sem abrir linha no histórico; saiu de "Promoção" depois da compra: troca; pedido
 *             anterior ao conserto (mudou antes do apply, só a linha do backfill): decide como antes; categoria que
 *             entra na lista depois da compra não pesa.
 *  BORDAS     o gatilho só grava quando a categoria muda; pedido anterior ao cadastro usa a primeira categoria
 *             conhecida; pedido sem data usa só a regra de hoje; nenhum papel de aplicação lê a tabela ou chama a regra.
 *  VOLTA      reaplicar não duplica; rollback comum devolve a regra antiga e deixa a tabela selada (a 237b acusa só
 *             ela); reaplicar depois dele grava quem mudou no intervalo; o destrutivo exige confirmação.
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql";
const A = "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado";
const B = "237b-antes-a-categoria-sem-troca-vale-a-da-compra-base-vigente";
const CLIENTE = "d2370000-0000-4000-8000-000000000001";
const ADMIN = "d2370000-0000-4000-8000-000000000002";
const CAT_PROMOCAO = "d2370000-0000-4000-8000-000000000003";
const P = Object.freeze({
  movida: "d2370000-0000-4000-8000-000000000011",
  jaEstava: "d2370000-0000-4000-8000-000000000012",
  renomeada: "d2370000-0000-4000-8000-000000000013",
  saiu: "d2370000-0000-4000-8000-000000000014",
  antiga: "d2370000-0000-4000-8000-000000000015",
  blusa: "d2370000-0000-4000-8000-000000000016",
  volta: "d2370000-0000-4000-8000-000000000017",
  nova: "d2370000-0000-4000-8000-000000000018",
  novaMovida: "d2370000-0000-4000-8000-000000000019",
});
const RECUSA = /O produto Blusa não aceita troca pela política da loja\./;
const SOLICITAR =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
const { rodarProva } = criarBancada({
  prefixo: "p237",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "A categoria sem troca vale a da compra (237a/237b)",
});

const produto = (c, id, categoria) =>
  c.query(
    "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria) VALUES ($1, 'Blusa', 40, 10, true, $2)",
    [id, categoria],
  );
const mover = (c, id, categoria) =>
  c.query("UPDATE public.produtos SET categoria = $2 WHERE id = $1", [
    id,
    categoria,
  ]);

/** Compra feita AGORA (depois da política e do cadastro), entregue há 10 dias: fora do arrependimento, dentro da troca. */
async function pedido(c, produtoId) {
  const pedidoId = (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status, canal,
          payment_method, payment_status, paid_at, pagamento_recebido_em, created_at, gateway_payment_id)
       VALUES ($1, 'Pedido de prova', '{"shipping_option_id":"local-delivery"}', 40, 40, 0,
               'delivered', 'online', 'online', 'pago', now(), now(), clock_timestamp(), gen_random_uuid()::text)
       RETURNING id`,
      [CLIENTE],
    )
  ).rows[0].id;
  const itemId = (
    await c.query(
      `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, 'Blusa', 1, 40) RETURNING id`,
      [pedidoId, produtoId],
    )
  ).rows[0].id;
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     VALUES ($1, 'shipping', 'delivered', now() - interval '10 days')`,
    [pedidoId],
  );
  return { pedidoId, itemId };
}

const solicitar = async (c, { pedidoId, itemId }) =>
  (
    await c.query(
      `SELECT public.solicitar_devolucao($1, $2::jsonb, 'tamanho_pequeno', NULL,
                                       'troca', 'entrega_na_loja') AS r`,
      [pedidoId, JSON.stringify([{ order_item_id: itemId, quantidade: 1 }])],
    )
  ).rows[0].r;

/** O erro aborta a transação: a recusa roda num savepoint e volta. */
async function recusa(c, promessa, padrao) {
  await c.query("SAVEPOINT recusa");
  try {
    await assert.rejects(promessa(), padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa");
    await c.query("RELEASE SAVEPOINT recusa");
  }
}

const linhas = async (c, id) =>
  (
    await c.query(
      `SELECT categoria, origem, vigente_desde = '-infinity'::timestamptz AS desde_sempre
         FROM public.produto_historico_categoria
        WHERE produto_id = $1 ORDER BY vigente_desde, id`,
      [id],
    )
  ).rows;
const total = async (c) =>
  (
    await c.query(
      "SELECT count(*)::int AS n FROM public.produto_historico_categoria",
    )
  ).rows[0].n;
const semTroca = async (c, id, quando) =>
  (
    await c.query(
      "SELECT public.devolucao__produto_sem_troca($1, $2::timestamptz) AS r",
      [id, quando],
    )
  ).rows[0].r;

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
    trocarCorpo,
    item,
  } = H;
  const rb = fs.readFileSync(
    require.resolve(
      "../../supabase/migrations/rollback-manual-20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql",
    ),
    "utf8",
  );
  const destrutivo = fs.readFileSync(
    require.resolve(
      "../../supabase/migrations/rollback-manual-destrutivo-20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql",
    ),
    "utf8",
  );
  const antes = await montarBase();
  await usar(antes, (c) =>
    emTransacao(c, async () => {
      await consulta(c, B);
      await c.query(
        "INSERT INTO auth.users (id, email) VALUES ($1, 'cliente@categoria237.teste')",
        [CLIENTE],
      );
      await c.query(
        `INSERT INTO auth.users (id, email, raw_app_meta_data)
         VALUES ($1, 'admin@categoria237.teste', '{"role":"admin"}'::jsonb)`,
        [ADMIN],
      );
      await c.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin da prova', 'admin')",
        [ADMIN],
      );
      await c.query(
        "INSERT INTO public.categorias (id, nome, slug, ativo) VALUES ($1, 'Promoção', 'promocao', true)",
        [CAT_PROMOCAO],
      );
      // A política vem ANTES das compras: a versão da 1676 que vale para elas já tem "Promoção" sem troca.
      await c.query(`UPDATE public.politica_devolucao
        SET aceita_troca = true, prazo_troca_dias = 30, prazo_arrependimento_dias = 7,
            prazo_vicio_dias = 90, frete_troca_pago_por = 'loja',
            categorias_sem_troca = ARRAY['Promoção'], metodos_locais = ARRAY['entrega_na_loja']
        WHERE id = 1`);
      await produto(c, P.movida, "Blusas");
      await produto(c, P.jaEstava, "Promoção");
      await produto(c, P.renomeada, "Promoção");
      await produto(c, P.saiu, "Promoção");
      await produto(c, P.antiga, "Blusas");
      await produto(c, P.blusa, "Blusas");
      await produto(c, P.volta, "Blusas");
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [
        CLIENTE,
      ]);
      const compra = {
        movida: await pedido(c, P.movida),
        jaEstava: await pedido(c, P.jaEstava),
        renomeada: await pedido(c, P.renomeada),
        saiu: await pedido(c, P.saiu),
        antiga: await pedido(c, P.antiga),
        blusa: await pedido(c, P.blusa),
        volta: await pedido(c, P.volta),
      };

      await c.query("SAVEPOINT controle");
      await mover(c, P.movida, "Promoção");
      await assert.rejects(solicitar(c, compra.movida), RECUSA);
      await c.query("ROLLBACK TO SAVEPOINT controle");
      await c.query("RELEASE SAVEPOINT controle");
      marcar(
        "controle: na base anterior, mover a Blusa para Promoção depois da compra recusa a troca (o defeito)",
      );

      // Mudou de categoria depois da compra e ANTES do conserto: o histórico não tem como saber.
      await mover(c, P.antiga, "Promoção");

      await c.query(MIGRATION);
      await consulta(c, A);
      for (const id of Object.values(P)) {
        if (id === P.nova || id === P.novaMovida) continue;
        const [linha, ...resto] = await linhas(c, id);
        assert.deepEqual(resto, [], "uma linha por produto no backfill");
        assert.equal(linha.origem, "migracao");
        assert.equal(linha.desde_sempre, true);
      }
      assert.equal((await linhas(c, P.antiga))[0].categoria, "Promoção");
      for (const papel of ["anon", "authenticated", "service_role"]) {
        assert.equal(
          await tentar(
            c,
            papel,
            "SELECT 1 FROM public.produto_historico_categoria",
          ),
          "42501",
          `${papel} não lê o histórico de categoria`,
        );
        assert.equal(
          await tentar(
            c,
            papel,
            "SELECT public.devolucao__produto_sem_troca(gen_random_uuid(), now())",
          ),
          "42501",
          `${papel} não chama a regra interna`,
        );
      }
      marcar(
        "aplicada: 237a positiva, uma linha 'desde sempre' por produto, tabela e regra fora do alcance da aplicação",
      );

      await sabotar(
        c,
        "a ficha recusa o gatilho desligado",
        A,
        "ALTER TABLE public.produtos DISABLE TRIGGER tr_produto_historico_de_categoria",
        [item(A, "produtos: gatilho")],
      );
      await sabotar(
        c,
        "a ficha recusa o histórico aberto ao authenticated",
        A,
        "GRANT SELECT ON public.produto_historico_categoria TO authenticated",
        [item(A, "produto_historico_categoria:")],
      );
      await sabotar(
        c,
        "a ficha recusa outro corpo em solicitar_devolucao",
        A,
        (cc) => trocarCorpo(cc, SOLICITAR),
        [item(A, "solicitar_devolucao:")],
      );

      // (1) movida para Promoção DEPOIS da compra: troca.
      await mover(c, P.movida, "Promoção");
      assert.deepEqual(
        (await linhas(c, P.movida)).map((l) => [l.categoria, l.origem]),
        [
          ["Blusas", "migracao"],
          ["Promoção", "mudanca"],
        ],
      );
      assert.equal((await solicitar(c, compra.movida)).tipo, "troca");
      marcar("movida para Promoção depois da compra: a troca é aceita");

      // (2) já estava em Promoção na compra: recusa, com a mesma mensagem.
      await recusa(c, () => solicitar(c, compra.jaEstava), RECUSA);
      marcar("já estava em Promoção na compra: a troca é recusada");

      // (4) saiu de Promoção depois da compra: hoje não é sem troca, troca.
      await mover(c, P.saiu, "Blusas");
      assert.equal((await solicitar(c, compra.saiu)).tipo, "troca");
      marcar(
        "saiu de Promoção depois da compra: a troca é aceita (a mais favorável)",
      );

      // (5) pedido anterior ao conserto, só com a linha do backfill: como antes.
      await recusa(c, () => solicitar(c, compra.antiga), RECUSA);
      marcar(
        "pedido anterior ao conserto, mudança antes do apply: decide como antes (recusa)",
      );

      // O gatilho só grava quando a categoria muda.
      const totalAntes = await total(c);
      await c.query(
        "UPDATE public.produtos SET categoria = categoria, preco_venda = 41 WHERE id = $1",
        [P.jaEstava],
      );
      await c.query(
        "UPDATE public.produtos SET preco_venda = 42 WHERE id = $1",
        [P.jaEstava],
      );
      assert.equal(
        await total(c),
        totalAntes,
        "salvar sem mudar a categoria não grava",
      );

      // (3) renomear a categoria não é mudar o produto de categoria e mantém a recusa.
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [ADMIN]);
      await c.query("SET LOCAL ROLE authenticated");
      const renomeada = (
        await c.query(
          "SELECT public.renomear_categoria($1, 'Liquidação') AS r",
          [CAT_PROMOCAO],
        )
      ).rows[0].r;
      await c.query("RESET ROLE");
      assert.equal(renomeada.mudou, true);
      assert.equal(await total(c), totalAntes, "renomear não abre linha");
      assert.equal(
        (
          await c.query(
            "SELECT count(*)::int AS n FROM public.produto_historico_categoria WHERE categoria = 'Promoção'",
          )
        ).rows[0].n,
        0,
        "o nome antigo some do histórico",
      );
      assert.deepEqual(
        (await linhas(c, P.movida)).map((l) => l.categoria),
        ["Blusas", "Liquidação"],
      );
      assert.deepEqual(
        (await linhas(c, P.saiu)).map((l) => l.categoria),
        ["Liquidação", "Blusas"],
      );
      await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [
        CLIENTE,
      ]);
      await recusa(c, () => solicitar(c, compra.renomeada), RECUSA);
      marcar(
        "renomear Promoção para Liquidação mantém a recusa e não abre linha no histórico",
      );

      // Categoria que entra na lista DEPOIS da compra não pesa (a lista é a da compra).
      await c.query("SAVEPOINT lista_nova");
      await c.query(
        "UPDATE public.politica_devolucao SET categorias_sem_troca = ARRAY['Liquidação', 'Blusas'] WHERE id = 1",
      );
      assert.equal((await solicitar(c, compra.blusa)).tipo, "troca");
      await c.query("ROLLBACK TO SAVEPOINT lista_nova");
      await c.query("RELEASE SAVEPOINT lista_nova");
      marcar("Blusas entra na lista depois da compra: a troca é aceita");

      // Bordas da regra interna (chamada direta, só o superusuário da prova).
      await c.query("SAVEPOINT bordas");
      await c.query(
        "UPDATE public.politica_devolucao_versoes SET categorias_sem_troca = ARRAY['Liquidação'] WHERE vigente_desde = '-infinity'::timestamptz",
      );
      await produto(c, P.nova, "Liquidação");
      await produto(c, P.novaMovida, "Blusas");
      assert.deepEqual(
        (await linhas(c, P.nova)).map((l) => [
          l.categoria,
          l.origem,
          l.desde_sempre,
        ]),
        [["Liquidação", "cadastro", false]],
      );
      await mover(c, P.novaMovida, "Liquidação");
      assert.equal(await semTroca(c, P.nova, "2020-01-01T00:00:00Z"), true);
      assert.equal(
        await semTroca(c, P.novaMovida, "2020-01-01T00:00:00Z"),
        false,
        "antes do cadastro vale a primeira categoria conhecida, não a de hoje",
      );
      assert.equal(
        await semTroca(c, P.novaMovida, null),
        true,
        "pedido sem data: só a regra de hoje",
      );
      await c.query("ROLLBACK TO SAVEPOINT bordas");
      await c.query("RELEASE SAVEPOINT bordas");
      marcar(
        "bordas: cadastro grava, antes do cadastro vale a primeira categoria, sem data vale a de hoje",
      );

      // Reaplicar não duplica.
      const totalReaplicar = await total(c);
      await c.query(MIGRATION);
      await consulta(c, A);
      assert.equal(await total(c), totalReaplicar);
      marcar("reaplicar mantém o histórico sem duplicar");

      // Rollback comum: regra antiga de volta, tabela selada, a 237b acusa só a tabela.
      await c.query(rb);
      await consulta(c, B, [item(B, "produto_historico_categoria:")]);
      assert.equal(
        await total(c),
        totalReaplicar,
        "o rollback comum não apaga linha",
      );
      await mover(c, P.volta, "Liquidação");
      await recusa(c, () => solicitar(c, compra.volta), RECUSA);
      await recusa(c, () => c.query(rb), /B1_BASELINE_DIVERGENT/);
      marcar(
        "rollback comum: volta a regra da 1676, a tabela fica selada e repetir recusa",
      );

      // Reaplicar depois do rollback comum grava quem mudou no intervalo.
      await c.query(MIGRATION);
      await consulta(c, A);
      const volta = await linhas(c, P.volta);
      assert.deepEqual(
        volta.map((l) => [l.categoria, l.origem]),
        [
          ["Blusas", "migracao"],
          ["Liquidação", "migracao"],
        ],
      );
      marcar(
        "reaplicar depois do rollback comum grava a categoria de quem mudou no intervalo",
      );

      // Destrutivo: só com confirmação e depois do comum.
      await recusa(
        c,
        () => c.query(destrutivo),
        /HISTORICO_DE_CATEGORIA_SO_COM_O_DONO/,
      );
      await c.query(
        "SET LOCAL app.confirmo_apagar_historico_de_categoria = 'APAGAR'",
      );
      await recusa(
        c,
        () => c.query(destrutivo),
        /HISTORICO_DE_CATEGORIA_ROLLBACK_COMUM_PRIMEIRO/,
      );
      await c.query(rb);
      await c.query(destrutivo);
      await consulta(c, B);
      await c.query(MIGRATION);
      await consulta(c, A);
      assert.equal(
        (await linhas(c, P.volta)).length,
        1,
        "recomeça com uma linha por produto",
      );
      marcar(
        "destrutivo exige confirmação e o rollback comum; reaplicar recomeça do backfill",
      );
    }),
  );
});
