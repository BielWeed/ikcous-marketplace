"use strict";
/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos dos SQLs versionados, nunca entrada de rede. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.join(__dirname, "..", "..");
const ROLLBACK = fs.readFileSync(
  path.join(
    RAIZ,
    "supabase",
    "migrations",
    "rollback-manual-20261678000000_o_lucro_desconta_as_saidas_distintas.sql",
  ),
  "utf8",
);
const MIGRATION = fs.readFileSync(
  path.join(
    RAIZ,
    "supabase",
    "migrations",
    "20261678000000_o_lucro_desconta_as_saidas_distintas.sql",
  ),
  "utf8",
);
const ficha = (n) =>
  fs.readFileSync(
    path.join(RAIZ, "scripts", "publicacao", "consultas", `${n}.sql`),
    "utf8",
  );
const A = ficha("231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado");
const B = ficha("231b-antes-o-lucro-desconta-as-saidas-distintas-base-vigente");
const ANCESTRAIS = [
  "8e-conferir-92-a-202-aplicado",
  "17a-conferir-estoque-do-painel-aplicado",
  "35a-conferir-lucro-so-com-custo-aplicado",
  "45a-conferir-custo-do-dia-aplicado",
  "48a-conferir-lucro-com-desconto-aplicado",
  "53a-conferir-faturamento-potencial-aplicado",
  "54a-conferir-lucro-do-estoque-aplicado",
  "135a-conferir-o-ranking-de-lucro-desconta-a-devolucao-aplicado",
  "146a-conferir-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-aplicado",
  "147a-conferir-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-aplicado",
  "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
  "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
].map(ficha);

const ADMIN = "7e7e1678-0000-4000-8000-0000000000a1";
const CLIENTE = "7e7e1678-0000-4000-8000-0000000000c1";
const RECEITA = 250;
const CUSTO = 40;
const SAIDA = 100;

async function main() {
  const c = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await c.connect();
  const q = (sql, params) => c.query(sql, params);
  const ler = async (sql, params) => (await q(sql, params)).rows[0]?.r;
  const analytics = () => ler("SELECT public.get_admin_analytics_v2(30) AS r");
  const dre = () =>
    ler("SELECT public.fin_dre(public.fin__hoje(), public.fin__hoje()) AS r");
  const catalogo = (sql) => q(sql).then((r) => r.rows);
  const corpo = () =>
    ler(
      "SELECT prosrc AS r FROM pg_proc WHERE oid = 'public.get_admin_analytics_v2(integer)'::regprocedure",
    );
  const hash = () =>
    ler(
      "SELECT md5(replace(prosrc, chr(13), '')) AS r FROM pg_proc WHERE oid = 'public.get_admin_analytics_v2(integer)'::regprocedure",
    );
  const atributos = () =>
    ler(
      "SELECT to_jsonb(p) - 'prosrc' AS r FROM pg_proc p WHERE p.oid = 'public.get_admin_analytics_v2(integer)'::regprocedure",
    );
  const lucroNoDia = (r, dia) =>
    Number(r.revenueHistory.find((linha) => linha.date === dia)?.profit ?? 0);

  async function cenario({ origem, deducao, financeiro, vinculado }) {
    await q("SAVEPOINT cenario");
    try {
      const dia = await ler(
        "SELECT to_char(public.fin__hoje(), 'YYYY-MM-DD') AS r",
      );
      const antesGrafico = lucroNoDia(await analytics(), dia);
      const antesDre = await dre();
      const produto = await ler(
        `INSERT INTO public.produtos (nome, preco_venda, custo, estoque, ativo, frete_gratis)
         VALUES ('Produto fictício 1678', $1, $2, 5, true, false) RETURNING id AS r`,
        [RECEITA, CUSTO],
      );
      const pedido = await ler(
        `INSERT INTO public.marketplace_orders
           (user_id, customer_name, customer_data, total, subtotal, discount, shipping,
            status, canal, payment_method, payment_status, paid_at)
         VALUES ($1, 'Cliente fictício 1678', '{}', $2, $2, 0, 0, 'delivered', 'online', 'online', 'pago', now())
         RETURNING id AS r`,
        [CLIENTE, RECEITA],
      );
      const item = await ler(
        `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
         VALUES ($1, $2, 'Produto fictício 1678', 1, $3) RETURNING id AS r`,
        [pedido, produto, RECEITA],
      );
      const falhou =
        origem === null
          ? null
          : await ler(
              `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status, motivo)
         VALUES ($1, $2, 'lojista', 'falhou', 'Estorno fictício 1678') RETURNING id AS r`,
              [pedido, SAIDA],
            );
      const dev = await ler(
        `INSERT INTO public.devolucoes
           (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final,
            modalidade, metodo_retorno, status, valor_itens, valor_frete_ida, valor_reembolso,
            reembolso_manual, prazo_ate, politica, concluida_em, refund_id)
         VALUES ('DV-1678-TESTE', $1, $2, 'arrependimento', 'desisti', 'reembolso',
                 'reembolso', 'local', 'entrega_na_loja', 'concluida', $3, 0, $4,
                 $5::uuid IS NULL, current_date + 7, '{}', now(), $5) RETURNING id AS r`,
        [pedido, CLIENTE, RECEITA, SAIDA, falhou],
      );
      // Peça danificada: o custo da venda não volta ao estoque.
      await q(
        `INSERT INTO public.devolucao_itens
           (devolucao_id, order_item_id, product_id, quantidade, valor_unitario, condicao, reestocar)
         VALUES ($1, $2, $3, 1, $4, 'danificada', false)`,
        [dev, item, produto, RECEITA],
      );
      if (origem !== null) {
        await ler(
          "SELECT public.admin_devolucao_reembolso_por_fora_com_origem($1, $2, $3) AS r",
          [dev, falhou, origem],
        );
      }
      const estorno = await ler(
        "SELECT public.registrar_estorno_externo_do_mp($1, 'r1678', $2, 'processed', NULL) AS r",
        [pedido, SAIDA],
      );
      assert.equal(
        estorno.resultado,
        "inserido",
        "o webhook precisa registrar a segunda fonte",
      );
      const d = (
        await q(
          "SELECT refund_id, reembolso_manual, origem_saida FROM public.devolucoes WHERE id = $1",
          [dev],
        )
      ).rows[0];
      assert.equal(d.origem_saida, origem);
      assert.equal(d.reembolso_manual, !vinculado);
      if (vinculado) {
        assert.equal(
          d.refund_id,
          await ler(
            "SELECT id AS r FROM public.order_refunds WHERE order_id = $1 AND mp_refund_id = 'r1678'",
            [pedido],
          ),
        );
      } else {
        assert.equal(d.refund_id, null);
      }
      const movimentos = (
        await q(
          `SELECT valor FROM public.fin__movimentos(public.fin__hoje(), public.fin__hoje())
         WHERE pedido_id = $1 AND tipo = 'saida' AND status = 'realizado'`,
          [pedido],
        )
      ).rows.map((linha) => Number(linha.valor));
      assert.deepEqual(movimentos, vinculado ? [SAIDA] : [SAIDA, SAIDA]);

      const depoisDre = await dre();
      assert.equal(
        Number(depoisDre.estornos_e_devolucoes_reais) -
          Number(antesDre.estornos_e_devolucoes_reais),
        financeiro,
      );
      assert.equal(Number(depoisDre.cmv) - Number(antesDre.cmv), CUSTO);
      const lucroDre =
        Number(depoisDre.lucro_bruto) - Number(antesDre.lucro_bruto);
      assert.equal(lucroDre, RECEITA - financeiro - CUSTO);

      const relatorio = await analytics();
      const lucroRanking = Number(
        relatorio.topProducts.find((p) => p.id === produto)?.total,
      );
      const lucroGrafico = lucroNoDia(relatorio, dia) - antesGrafico;
      const esperado = RECEITA - deducao - CUSTO;
      assert.equal(lucroRanking, esperado, `ranking: ${origem}`);
      assert.equal(lucroGrafico, esperado, `gráfico: ${origem}`);
      return { lucroRanking, lucroGrafico, lucroDre };
    } finally {
      await q("ROLLBACK TO SAVEPOINT cenario");
      await q("RELEASE SAVEPOINT cenario");
    }
  }

  const independente = {
    origem: "banco_pix",
    deducao: 200,
    financeiro: 200,
    vinculado: false,
  };
  const vinculado = {
    origem: "mp_painel",
    deducao: 100,
    financeiro: 100,
    vinculado: true,
  };
  const legado = {
    origem: null,
    deducao: 100,
    financeiro: 200,
    vinculado: false,
  };

  try {
    assert.match(await ler("SELECT current_database() AS r"), /^prova_/);
    // A 20261683000000 sucede o analytics desta: sai antes, COMMITADO so neste clone descartavel (o rollback desta exige o corpo da 1678).
    await require("./a-troca-baixa-a-peca-entregue-posterior.cjs").desfazerTrocaBaixaNaTransacao(
      c,
    );
    assert.equal(
      await hash(),
      "f15c05d4a4009eb7115e66880bfb97aa",
      "a 1678 precisa estar aplicada no clone",
    );
    assert.ok((await catalogo(A)).every(({ ok }) => ok));
    assert.ok((await catalogo(B)).every(({ ok }) => ok));
    const fotos = await atributos();
    const fichasAntes = [];
    for (const sql of ANCESTRAIS) fichasAntes.push(await catalogo(sql));

    await q("BEGIN");
    for (const [id, papel, meta] of [
      [ADMIN, "admin", '{"role":"admin"}'],
      [CLIENTE, "customer", "{}"],
    ]) {
      await q(
        "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@r1678.invalid', $2::jsonb)",
        [id, meta],
      );
      await q(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa fictícia 1678', $2) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role",
        [id, papel],
      );
    }
    await q("SELECT set_config('app.rpc.user_id', $1, true)", [ADMIN]);
    // Pedidos preexistentes ficam fora do ranking, só nesta transação no clone.
    // Não dispara a reposição, o histórico nem os outros gatilhos do pedido.
    await q("SET LOCAL session_replication_role = replica");
    await q("UPDATE public.marketplace_orders SET status = 'cancelled'");
    await q("SET LOCAL session_replication_role = origin");

    assert.deepEqual(await cenario(independente), {
      lucroRanking: 10,
      lucroGrafico: 10,
      lucroDre: 10,
    });
    assert.deepEqual(await cenario(vinculado), {
      lucroRanking: 110,
      lucroGrafico: 110,
      lucroDre: 110,
    });
    const legadoNovo = await cenario(legado);

    await q(ROLLBACK);
    assert.equal(await hash(), "b6cb9b487fdc4b603ce9313b46184897");
    const definicaoAnterior = await corpo();
    assert.deepEqual(await atributos(), fotos);
    assert.deepEqual(
      (await catalogo(A)).filter(({ ok }) => !ok).map(({ item }) => item),
      ["get_admin_analytics_v2: corpo esperado (md5)"],
    );
    assert.ok((await catalogo(B)).every(({ ok }) => ok));
    const fichasDepois = [];
    for (const sql of ANCESTRAIS) fichasDepois.push(await catalogo(sql));
    assert.deepEqual(
      fichasDepois,
      fichasAntes,
      "as fichas ancestrais aceitam os dois corpos",
    );
    assert.deepEqual(
      await cenario({ ...independente, deducao: 100 }),
      { lucroRanking: 110, lucroGrafico: 110, lucroDre: 10 },
      "a 1662 superestima em R$ 100 nas duas partes dos Relatórios",
    );
    assert.deepEqual(await cenario(vinculado), {
      lucroRanking: 110,
      lucroGrafico: 110,
      lucroDre: 110,
    });
    assert.deepEqual(await cenario(legado), legadoNovo);
    await q(MIGRATION);
    await q(MIGRATION);
    assert.equal(await hash(), "f15c05d4a4009eb7115e66880bfb97aa");
    assert.deepEqual(await atributos(), fotos);
    await q(ROLLBACK);
    assert.equal(await corpo(), definicaoAnterior);
    await q("ROLLBACK");
  } finally {
    await c.end();
  }

  console.log(
    "PASS: duas saídas PIX/MP descontam R$ 200 no ranking e gráfico (R$ 100 com a 1662); MP vinculado desconta R$ 100; legado inalterado; fichas, reaplicação e rollback.",
  );
}

main().catch((erro) => falhar("LUCRO-1678", erro.stack ?? String(erro)));
