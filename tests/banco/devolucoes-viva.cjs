"use strict";

/**
 * PROVA VIVA da migration 20261175000000_a_devolucao_nasce_no_pedido.sql
 * (plano docs/superpowers/plans/2026-09-26-painel-cartao-e-devolucoes.md,
 * tarefa 1) contra o Postgres EFÊMERO com as migrations aplicadas do zero.
 *
 * O que fica provado, chamando as RPCs de verdade:
 *   (a) elegibilidade: só o dono vê; pedido não entregue não pode; métodos
 *       por modalidade (local x nacional x balcão).
 *   (b) o TIPO sai do servidor: arrependimento (online, até 7 dias), troca
 *       (fora do arrependimento, reembolso recusado), vício (fotos
 *       obrigatórias, só da própria pasta).
 *   (c) quantidade e duplicidade: uma devolução aberta por pedido; não
 *       devolve mais que o comprado.
 *   (d) máquina de estados do lojista: gate de admin, recusa exige motivo,
 *       recebida só depois de aprovada, conclusão só depois de recebida.
 *   (e) dinheiro: reembolso de pedido pago pelo app abre linha no ledger
 *       order_refunds com trava de saldo (inclui frete de ida quando o
 *       pedido volta inteiro); pedido pago no balcão vira reembolso manual.
 *   (f) estoque: reestoca por item, só o que a inspeção mandou, uma vez só.
 *   (g) RLS: o cliente só enxerga a própria devolução; aviso ao cliente nasce.
 *   (h) política: prazo abaixo da lei é recusado; só admin salva.
 *
 * Tudo com uuids fixos e valores de fixture. Para na primeira prova que
 * falhar.
 *
 * USO: node tests/banco/devolucoes-viva.cjs  (depois de provisionar.cjs e
 * aplicar-migrations.cjs, como no rpc-ci.yml)
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

// Lista que o painel pede de `politica_devolucao`, extraída de src/lib/devolucao.ts:
// se alguém pôr nela uma coluna sem grant, a prova do achado L reprova.
const COLUNAS_DO_FRONT = (() => {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho montado de literais do próprio teste.
  const fonte = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../../src/lib/devolucao.ts"),
    "utf8",
  );
  const m = fonte.match(/COLUNAS_DA_POLITICA =\s*"([^"]+)"/);
  assert.ok(m, "COLUNAS_DA_POLITICA não encontrada em src/lib/devolucao.ts");
  return m[1];
})();

const U_CLIENTE = "31111111-1111-1111-1111-111111111111";
const U_OUTRO = "31111111-1111-1111-1111-111111111112";
const U_ADMIN = "32222222-2222-2222-2222-222222222222";
const P_CAMISA = "3aaaaaaa-0000-0000-0000-000000000001";
const P_VESTIDO = "3aaaaaaa-0000-0000-0000-000000000002";
const V_VESTIDO_P = "3bbbbbbb-0000-0000-0000-000000000001";
// Desde a 20261683000000 a troca diz qual peca a loja entregou (sai do estoque): uma peca so para isso, com folga de estoque.
const P_ENTREGUE_NA_TROCA = "3aaaaaaa-0000-0000-0000-000000000009";
const ENTREGUE_NA_TROCA = JSON.stringify([
  { product_id: P_ENTREGUE_NA_TROCA, quantidade: 1 },
]);
const O_LOCAL = "3ccccccc-0000-0000-0000-000000000001";
const O_NACIONAL = "3ccccccc-0000-0000-0000-000000000002";
const O_BALCAO = "3ccccccc-0000-0000-0000-000000000003";
const O_A_CAMINHO = "3ccccccc-0000-0000-0000-000000000004";
const I_LOCAL = "3ddddddd-0000-0000-0000-000000000001";
const I_NACIONAL = "3ddddddd-0000-0000-0000-000000000002";
const I_BALCAO = "3ddddddd-0000-0000-0000-000000000003";
const I_A_CAMINHO = "3ddddddd-0000-0000-0000-000000000004";
const O_NACIONAL_SEM_TROCA = "3ccccccc-0000-0000-0000-000000000005";
const I_NACIONAL_SEM_TROCA = "3ddddddd-0000-0000-0000-000000000005";

async function logar(cliente, userId) {
  await cliente.query("SELECT set_config('app.rpc.user_id', $1, false)", [
    userId,
  ]);
}

async function valorUnico(cliente, sql, params = []) {
  const resultado = await cliente.query(sql, params);
  return resultado.rows[0][Object.keys(resultado.rows[0])[0]];
}

async function rpc(cliente, sql, params = []) {
  const resultado = await cliente.query(sql, params);
  return resultado.rows[0].r;
}

async function semear(cliente) {
  await cliente.query(
    `INSERT INTO public.store_config (id, origin_cep) VALUES (1, '38500-000')
     ON CONFLICT (id) DO NOTHING`,
  );
  for (const [id, email, meta] of [
    [U_CLIENTE, "cliente@devolucao.teste", "{}"],
    [U_OUTRO, "outro@devolucao.teste", "{}"],
    [U_ADMIN, "admin@devolucao.teste", '{"role":"admin"}'],
  ]) {
    await cliente.query(
      `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [id, email, meta],
    );
  }
  // Admin de verdade tem o papel nas DUAS fontes: desde a 20261197000000,
  // as RPCs de devolução que movem dinheiro/estoque exigem profiles.role =
  // 'admin' também — e desde a 20261198000000 update_order_status_atomic
  // também (admin ATUAL: contradição nega).
  await cliente.query(
    `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin Devolução', 'admin')
     ON CONFLICT (id) DO NOTHING`,
    [U_ADMIN],
  );
  await cliente.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria)
     VALUES ($1, 'Camisa de Prova', 40.00, 10, true, 'Camisas'),
            ($2, 'Vestido de Prova', 90.00, 3, true, 'Íntimos'),
            ($3, 'Peça Entregue na Troca', 60.00, 50, true, 'Prova da Troca')`,
    [P_CAMISA, P_VESTIDO, P_ENTREGUE_NA_TROCA],
  );
  await cliente.query(
    `INSERT INTO public.product_variants (id, product_id, name, value, stock_increment, active)
     VALUES ($1, $2, 'Tamanho', 'P', 4, true)`,
    [V_VESTIDO_P, P_VESTIDO],
  );

  const pedido = async (id, o) => {
    await cliente.query(
      `INSERT INTO public.marketplace_orders
         (id, user_id, customer_name, customer_data, total, subtotal, shipping, status, canal,
          payment_method, payment_status, paid_at, pagamento_recebido_em, gateway_payment_id,
          shipping_label_id)
       VALUES ($1, $2, 'Cliente de Prova', $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        id,
        o.userId,
        JSON.stringify(o.customerData),
        o.total,
        o.subtotal,
        o.shipping,
        o.status,
        o.canal,
        o.paymentMethod,
        o.paymentStatus,
        o.paidAt || null,
        o.recebidoEm || null,
        o.gateway || null,
        o.label || null,
      ],
    );
    await cliente.query(
      `INSERT INTO public.marketplace_order_items
         (id, order_id, product_id, variant_id, product_name, quantity, price)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [o.itemId, id, o.productId, o.variantId || null, o.nome, o.qtd, o.preco],
    );
    if (o.entregueHaDias !== undefined) {
      await cliente.query(
        `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
         VALUES ($1, 'shipping', 'delivered', now() - make_interval(days => $2::int))`,
        [id, o.entregueHaDias],
      );
    }
  };

  // Entrega local, paga pelo app, entregue há 2 dias: 2 x 40 + 20 de frete.
  await pedido(O_LOCAL, {
    userId: U_CLIENTE,
    customerData: {
      whatsapp: "5534999990000",
      shipping_option_id: "local-delivery",
    },
    total: 100,
    subtotal: 80,
    shipping: 20,
    status: "delivered",
    canal: "online",
    paymentMethod: "online",
    paymentStatus: "pago",
    paidAt: new Date(),
    gateway: "ORD-PROVA-1",
    itemId: I_LOCAL,
    productId: P_CAMISA,
    nome: "Camisa de Prova",
    qtd: 2,
    preco: 40,
    entregueHaDias: 2,
  });
  // Nacional (Melhor Envio, com etiqueta de ida), entregue há 20 dias.
  await pedido(O_NACIONAL, {
    userId: U_CLIENTE,
    customerData: {
      whatsapp: "5534999990000",
      shipping_option_id: "melhor-envio-1",
    },
    total: 105,
    subtotal: 90,
    shipping: 15,
    status: "delivered",
    canal: "online",
    paymentMethod: "online",
    paymentStatus: "pago",
    paidAt: new Date(),
    gateway: "ORD-PROVA-2",
    label: "ME-PROVA-2",
    itemId: I_NACIONAL,
    productId: P_VESTIDO,
    variantId: V_VESTIDO_P,
    nome: "Vestido de Prova",
    qtd: 1,
    preco: 90,
    entregueHaDias: 20,
  });
  // Balcão, pago em dinheiro, hoje.
  await pedido(O_BALCAO, {
    userId: U_CLIENTE,
    customerData: { whatsapp: "5534999990000", canal: "presencial" },
    total: 60,
    subtotal: 60,
    shipping: 0,
    status: "delivered",
    canal: "presencial",
    paymentMethod: "cash",
    paymentStatus: "recebido_na_entrega",
    recebidoEm: new Date(),
    itemId: I_BALCAO,
    productId: P_CAMISA,
    nome: "Camisa de Prova",
    qtd: 2,
    preco: 30,
    entregueHaDias: 0,
  });
  // Ainda a caminho.
  await pedido(O_A_CAMINHO, {
    userId: U_CLIENTE,
    customerData: { shipping_option_id: "local-delivery" },
    total: 40,
    subtotal: 40,
    shipping: 0,
    status: "shipping",
    canal: "online",
    paymentMethod: "online",
    paymentStatus: "pago",
    paidAt: new Date(),
    gateway: "ORD-PROVA-4",
    itemId: I_A_CAMINHO,
    productId: P_CAMISA,
    nome: "Camisa de Prova",
    qtd: 1,
    preco: 40,
  });
}

const elegibilidade = (cliente, orderId) =>
  rpc(cliente, "SELECT public.devolucao_elegibilidade($1::uuid) AS r", [
    orderId,
  ]);

const solicitar = (
  cliente,
  orderId,
  itens,
  motivo,
  resolucao,
  metodo,
  fotos = [],
) =>
  rpc(
    cliente,
    "SELECT public.solicitar_devolucao($1::uuid, $2::jsonb, $3, NULL, $4, $5, $6::text[]) AS r",
    [orderId, JSON.stringify(itens), motivo, resolucao, metodo, fotos],
  );

const PROVAS = [];
const estado = {};

PROVAS.push({
  nome: "(a) elegibilidade: dono vê, estranho não; não entregue não pode; métodos por modalidade",
  corpo: async (cliente) => {
    await semear(cliente);

    await logar(cliente, U_OUTRO);
    await assert.rejects(
      () => elegibilidade(cliente, O_LOCAL),
      /Pedido não encontrado/,
    );

    await logar(cliente, U_CLIENTE);
    const local = await elegibilidade(cliente, O_LOCAL);
    assert.equal(local.pode, true);
    assert.equal(local.modalidade, "local");
    assert.deepEqual(local.metodos, ["entrega_na_loja", "coleta"]);
    assert.equal(local.janelas.arrependimento, true);
    assert.equal(local.itens[0].disponivel, 2);

    const nacional = await elegibilidade(cliente, O_NACIONAL);
    assert.equal(nacional.modalidade, "nacional");
    assert.deepEqual(nacional.metodos, ["etiqueta_reversa", "envio_proprio"]);
    assert.equal(nacional.janelas.arrependimento, false, "20 dias > 7");
    assert.equal(nacional.janelas.troca, true, "20 dias <= 30");

    const balcao = await elegibilidade(cliente, O_BALCAO);
    assert.equal(balcao.modalidade, "local");
    assert.deepEqual(
      balcao.metodos,
      ["entrega_na_loja"],
      "balcão não tem coleta",
    );
    assert.equal(
      balcao.janelas.arrependimento,
      false,
      "compra na loja física não tem art. 49",
    );

    const aCaminho = await elegibilidade(cliente, O_A_CAMINHO);
    assert.equal(aCaminho.pode, false);
    assert.match(aCaminho.motivo_bloqueio, /depois que o pedido for entregue/);
  },
});

PROVAS.push({
  nome: "(b)(c) tipo decidido no servidor, fotos da própria pasta, quantidade e uma aberta por pedido",
  corpo: async (cliente) => {
    await logar(cliente, U_CLIENTE);
    // Vício sem foto é recusado (política exige).
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_LOCAL,
          [{ order_item_id: I_LOCAL, quantidade: 1 }],
          "defeito",
          "reembolso",
          "entrega_na_loja",
        ),
      /ao menos uma foto/,
    );
    // Foto fora da pasta do cliente é recusada.
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_LOCAL,
          [{ order_item_id: I_LOCAL, quantidade: 1 }],
          "defeito",
          "reembolso",
          "entrega_na_loja",
          [`${U_OUTRO}/${O_LOCAL}/foto.jpg`],
        ),
      /Foto inválida/,
    );
    // Mais do que o comprado.
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_LOCAL,
          [{ order_item_id: I_LOCAL, quantidade: 3 }],
          "tamanho_grande",
          "reembolso",
          "entrega_na_loja",
        ),
      /Quantidade indisponível/,
    );
    // Método que não existe para o pedido.
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_LOCAL,
          [{ order_item_id: I_LOCAL, quantidade: 1 }],
          "tamanho_grande",
          "reembolso",
          "etiqueta_reversa",
        ),
      /forma de devolver/,
    );

    // Arrependimento parcial: sem frete de ida.
    const parcial = await solicitar(
      cliente,
      O_LOCAL,
      [{ order_item_id: I_LOCAL, quantidade: 1 }],
      "tamanho_grande",
      "reembolso",
      "entrega_na_loja",
    );
    assert.equal(parcial.tipo, "arrependimento");
    assert.match(parcial.protocolo, /^DV\d{6}-[0-9A-F]{5}$/);
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT valor_frete_ida FROM public.devolucoes WHERE id = $1",
          [parcial.id],
        ),
      ),
      0,
    );
    // Segunda aberta no mesmo pedido: recusada.
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_LOCAL,
          [{ order_item_id: I_LOCAL, quantidade: 1 }],
          "desisti",
          "reembolso",
          "entrega_na_loja",
        ),
      /em andamento/,
    );
    // O cliente cancela e pede o pedido inteiro: agora o frete de ida volta.
    const cancelada = await rpc(
      cliente,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [parcial.id],
    );
    assert.equal(cancelada.status, "cancelada");
    const inteira = await solicitar(
      cliente,
      O_LOCAL,
      [{ order_item_id: I_LOCAL, quantidade: 2 }],
      "nao_gostei",
      "reembolso",
      "coleta",
    );
    assert.equal(inteira.tipo, "arrependimento");
    const linha = (
      await cliente.query(
        "SELECT valor_itens, valor_frete_ida, modalidade FROM public.devolucoes WHERE id = $1",
        [inteira.id],
      )
    ).rows[0];
    assert.equal(Number(linha.valor_itens), 80);
    assert.equal(
      Number(linha.valor_frete_ida),
      20,
      "pedido inteiro no arrependimento devolve o frete",
    );
    assert.equal(linha.modalidade, "local");
    estado.devolucaoLocal = inteira.id;

    // Nacional fora do arrependimento: reembolso recusado, troca aceita.
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_NACIONAL,
          [{ order_item_id: I_NACIONAL, quantidade: 1 }],
          "tamanho_pequeno",
          "reembolso",
          "envio_proprio",
        ),
      /troca ou vale-troca/,
    );
    // Cria outra compra sob a restrição. Desfaz a simulação inteira, para
    // não deixar versões de teste no histórico usado pelas outras provas.
    await cliente.query("BEGIN");
    try {
      await logar(cliente, U_ADMIN);
      await rpc(
        cliente,
        `SELECT public.salvar_politica_de_devolucao('{"categorias_sem_troca":["íntimos"]}'::jsonb) AS r`,
      );
      await pedidoCustom(cliente, O_NACIONAL_SEM_TROCA, {
        userId: U_CLIENTE,
        customerData: { shipping_option_id: "melhor-envio-1" },
        total: 105,
        subtotal: 90,
        shipping: 15,
        paymentMethod: "online",
        paymentStatus: "pago",
        paidAt: new Date(),
        gateway: "ORD-PROVA-RESTRICAO",
        itemId: I_NACIONAL_SEM_TROCA,
        productId: P_VESTIDO,
        variantId: V_VESTIDO_P,
        nome: "Vestido de Prova",
        qtd: 1,
        preco: 90,
        entregueHaDias: 20,
        compraDepoisDaPolitica: true,
      });
      const pedirTrocaSobRestricao = () =>
        solicitar(
          cliente,
          O_NACIONAL_SEM_TROCA,
          [{ order_item_id: I_NACIONAL_SEM_TROCA, quantidade: 1 }],
          "tamanho_pequeno",
          "troca",
          "envio_proprio",
        );
      await logar(cliente, U_CLIENTE);
      await cliente.query("SAVEPOINT categoria_sem_troca");
      await assert.rejects(pedirTrocaSobRestricao, /não aceita troca/);
      await cliente.query("ROLLBACK TO SAVEPOINT categoria_sem_troca");
      await logar(cliente, U_ADMIN);
      await rpc(
        cliente,
        `SELECT public.salvar_politica_de_devolucao('{"categorias_sem_troca":[]}'::jsonb) AS r`,
      );
      await logar(cliente, U_CLIENTE);
      assert.equal((await pedirTrocaSobRestricao()).tipo, "troca");
    } finally {
      await cliente.query("ROLLBACK");
    }
    await logar(cliente, U_CLIENTE);
    const troca = await solicitar(
      cliente,
      O_NACIONAL,
      [{ order_item_id: I_NACIONAL, quantidade: 1 }],
      "tamanho_pequeno",
      "troca",
      "envio_proprio",
    );
    assert.equal(troca.tipo, "troca");
    estado.devolucaoNacional = troca.id;

    // Vício no balcão, com foto da própria pasta.
    const vicio = await solicitar(
      cliente,
      O_BALCAO,
      [{ order_item_id: I_BALCAO, quantidade: 1 }],
      "defeito",
      "reembolso",
      "entrega_na_loja",
      [`${U_CLIENTE}/${O_BALCAO}/costura.jpg`],
    );
    assert.equal(vicio.tipo, "vicio");
    estado.devolucaoBalcao = vicio.id;
  },
});

PROVAS.push({
  nome: "(d)(e)(f) lojista: gate, recusa com motivo, estados, reembolso no ledger com trava e reestoque único",
  corpo: async (cliente) => {
    const idLocal = estado.devolucaoLocal;
    await logar(cliente, U_CLIENTE);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
          [idLocal],
        ),
      /Acesso negado/,
    );

    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_decidir($1::uuid, false, '  ') AS r",
          [idLocal],
        ),
      /motivo da recusa/,
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', '[]'::jsonb) AS r",
          [idLocal],
        ),
      /depois de receber/,
    );
    const aprovada = await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true, 'Coletamos amanhã à tarde.', now() + interval '1 day') AS r",
      [idLocal],
    );
    assert.equal(aprovada.status, "aprovada");
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT count(*) FROM public.notificacoes WHERE usuario_id = $1 AND dados->>'devolucao_id' = $2",
          [U_CLIENTE, idLocal],
        ),
      ),
      1,
      "o cliente recebe o aviso da aprovação",
    );
    const recebida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida') AS r",
      [idLocal],
    );
    assert.equal(recebida.status, "recebida");

    const itemId = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [idLocal],
    );
    const estoqueAntes = Number(
      await valorUnico(
        cliente,
        "SELECT estoque FROM public.produtos WHERE id = $1",
        [P_CAMISA],
      ),
    );
    // Reembolso acima do saldo do pedido é recusado.
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb, 150) AS r",
          [
            idLocal,
            JSON.stringify([
              { item_id: itemId, condicao: "nova", reestocar: true },
            ]),
          ],
        ),
      /passa do que ainda pode ser devolvido/,
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        idLocal,
        JSON.stringify([
          { item_id: itemId, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(concluida.status, "concluida");
    assert.equal(
      Number(concluida.valor_reembolso),
      100,
      "80 dos itens + 20 do frete de ida",
    );
    assert.equal(concluida.reembolso_manual, false);
    assert.ok(concluida.refund_id, "pedido pago pelo app abre linha no ledger");
    const refund = (
      await cliente.query(
        "SELECT amount, status, solicitado_por FROM public.order_refunds WHERE id = $1",
        [concluida.refund_id],
      )
    ).rows[0];
    assert.equal(Number(refund.amount), 100);
    assert.equal(refund.status, "solicitado");
    assert.equal(refund.solicitado_por, "lojista");
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 2,
    );
    // Concluir de novo: recusado, e o estoque não volta duas vezes.
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            idLocal,
            JSON.stringify([
              { item_id: itemId, condicao: "nova", reestocar: true },
            ]),
          ],
        ),
      /depois de receber/,
    );
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 2,
    );

    // Troca nacional: cliente informa o rastreio, loja recebe, item usado não reestoca.
    const idNacional = estado.devolucaoNacional;
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [idNacional],
    );
    await logar(cliente, U_CLIENTE);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.informar_envio_devolucao($1::uuid, 'x') AS r",
          [idNacional],
        ),
      /Código de rastreio inválido/,
    );
    const enviada = await rpc(
      cliente,
      "SELECT public.informar_envio_devolucao($1::uuid, 'qb123456789br') AS r",
      [idNacional],
    );
    assert.equal(enviada.status, "em_transito");
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida') AS r",
      [idNacional],
    );
    const itemNacional = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [idNacional],
    );
    const variacaoAntes = Number(
      await valorUnico(
        cliente,
        "SELECT stock_increment FROM public.product_variants WHERE id = $1",
        [V_VESTIDO_P],
      ),
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            idNacional,
            JSON.stringify([
              { item_id: itemNacional, condicao: "usada", reestocar: false },
            ]),
          ],
        ),
      /não gera reembolso/,
    );
    const trocaConcluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'troca', $2::jsonb, NULL, NULL, $3::jsonb) AS r",
      [
        idNacional,
        JSON.stringify([
          { item_id: itemNacional, condicao: "usada", reestocar: false },
        ]),
        ENTREGUE_NA_TROCA,
      ],
    );
    assert.equal(trocaConcluida.refund_id, null);
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT stock_increment FROM public.product_variants WHERE id = $1",
          [V_VESTIDO_P],
        ),
      ),
      variacaoAntes,
      "item usado não volta para a prateleira",
    );

    // Balcão pago em dinheiro: reembolso manual, com trava pelo total.
    const idBalcao = estado.devolucaoBalcao;
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [idBalcao],
    );
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida') AS r",
      [idBalcao],
    );
    const itemBalcao = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [idBalcao],
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb, 61) AS r",
          [
            idBalcao,
            JSON.stringify([
              { item_id: itemBalcao, condicao: "danificada", reestocar: false },
            ]),
          ],
        ),
      // 1343: o balcão (pago por fora) também respeita o saldo ainda devolvível; mesma classe de erro (22023).
      (e) => {
        assert.equal(e.code, "22023");
        assert.match(
          e.message,
          /O reembolso \(R\$ 61\.00\) passa do que ainda pode ser devolvido deste pedido \(R\$ 60\.00\)\./,
        );
        return true;
      },
    );
    const manual = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        idBalcao,
        JSON.stringify([
          { item_id: itemBalcao, condicao: "danificada", reestocar: false },
        ]),
      ],
    );
    assert.equal(manual.reembolso_manual, true);
    assert.equal(manual.refund_id, null, "balcão não passa pelo Mercado Pago");
    assert.equal(Number(manual.valor_reembolso), 30);
  },
});

PROVAS.push({
  nome: "(g)(h) RLS: cliente só lê o que é seu; política recusa prazo abaixo da lei e cliente não salva",
  corpo: async (cliente) => {
    await cliente.query("BEGIN");
    try {
      await logar(cliente, U_OUTRO);
      await cliente.query("SET LOCAL ROLE authenticated");
      assert.equal(
        Number(
          await valorUnico(cliente, "SELECT count(*) FROM public.devolucoes"),
        ),
        0,
      );
      await cliente.query("RESET ROLE");
      await logar(cliente, U_CLIENTE);
      await cliente.query("SET LOCAL ROLE authenticated");
      assert.equal(
        Number(
          await valorUnico(cliente, "SELECT count(*) FROM public.devolucoes"),
        ),
        4,
      );
      await assert.rejects(
        () =>
          cliente.query("UPDATE public.devolucoes SET status = 'concluida'"),
        /permission denied/,
      );
    } finally {
      await cliente.query("ROLLBACK");
    }

    // Desfaz a política e a versão criada para não contaminar as provas seguintes.
    await cliente.query("BEGIN");
    try {
      await logar(cliente, U_CLIENTE);
      await cliente.query("SAVEPOINT politica_cliente");
      await assert.rejects(
        () =>
          rpc(
            cliente,
            `SELECT public.salvar_politica_de_devolucao('{"prazo_troca_dias":0}'::jsonb) AS r`,
          ),
        /Acesso negado/,
      );
      await cliente.query("ROLLBACK TO SAVEPOINT politica_cliente");

      await logar(cliente, U_ADMIN);
      await cliente.query("SAVEPOINT politica_prazo_invalido");
      await assert.rejects(
        () =>
          rpc(
            cliente,
            `SELECT public.salvar_politica_de_devolucao('{"prazo_arrependimento_dias":5}'::jsonb) AS r`,
          ),
        /check constraint/,
      );
      await cliente.query("ROLLBACK TO SAVEPOINT politica_prazo_invalido");

      const salva = await rpc(
        cliente,
        `SELECT public.salvar_politica_de_devolucao('{"prazo_troca_dias":15,"aceita_vale":false}'::jsonb) AS r`,
      );
      assert.equal(salva.prazo_troca_dias, 15);
      assert.equal(
        salva.prazo_arrependimento_dias,
        7,
        "campo ausente fica como estava",
      );
      assert.equal(salva.aceita_vale, false);
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// ---------------------------------------------------------------------------
// Achados da revisão de risco de 26/09/2026 (migrations 75/76/77 nunca
// aplicadas em produção — corrigidas em vez de remendadas por cima).
// ---------------------------------------------------------------------------

/** Pedido customizado para os cenários abaixo (cupom, prazo, estoque já devolvido). */
async function pedidoCustom(cliente, id, o) {
  await cliente.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, discount, shipping, status, canal,
        payment_method, payment_status, paid_at, pagamento_recebido_em, gateway_payment_id, stock_returned_at, created_at)
     VALUES ($1, $2, 'Cliente de Prova', $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             CASE WHEN $16::boolean THEN clock_timestamp() ELSE now() END)`,
    [
      id,
      o.userId,
      JSON.stringify(
        o.customerData || {
          whatsapp: "5534999990000",
          shipping_option_id: "local-delivery",
        },
      ),
      o.total,
      o.subtotal,
      o.discount || 0,
      o.shipping || 0,
      o.status || "delivered",
      o.canal || "online",
      o.paymentMethod,
      o.paymentStatus,
      o.paidAt || null,
      o.recebidoEm || null,
      o.gateway || null,
      o.stockReturnedAt || null,
      o.compraDepoisDaPolitica === true,
    ],
  );
  await cliente.query(
    `INSERT INTO public.marketplace_order_items (id, order_id, product_id, variant_id, product_name, quantity, price)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      o.itemId,
      id,
      o.productId,
      o.variantId || null,
      o.nome || "Item de Prova",
      o.qtd,
      o.preco,
    ],
  );
  if (o.entregueHaDias !== undefined) {
    await cliente.query(
      `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
       VALUES ($1, 'shipping', 'delivered', now() - make_interval(days => $2::int))`,
      [id, o.entregueHaDias],
    );
  }
}

async function ateRecebida(cliente, devolucaoId) {
  await logar(cliente, U_ADMIN);
  await rpc(
    cliente,
    "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
    [devolucaoId],
  );
  await rpc(
    cliente,
    "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida') AS r",
    [devolucaoId],
  );
}

const O_CUPOM = "3eeeeeee-0000-0000-0000-000000000001";
const I_CUPOM = "3fffffff-0000-0000-0000-000000000001";
const O_CUPOM_INTEIRO = "3eeeeeee-0000-0000-0000-000000000002";
const I_CUPOM_INTEIRO = "3fffffff-0000-0000-0000-000000000002";
const O_180 = "3eeeeeee-0000-0000-0000-000000000003";
const I_180 = "3fffffff-0000-0000-0000-000000000003";
const O_REEMITIR = "3eeeeeee-0000-0000-0000-000000000004";
const I_REEMITIR = "3fffffff-0000-0000-0000-000000000004";
const O_SEM_PAGAMENTO = "3eeeeeee-0000-0000-0000-000000000005";
const I_SEM_PAGAMENTO = "3fffffff-0000-0000-0000-000000000005";
const O_SEM_HISTORICO = "3eeeeeee-0000-0000-0000-000000000006";
const I_SEM_HISTORICO = "3fffffff-0000-0000-0000-000000000006";
const O_H = "3eeeeeee-0000-0000-0000-000000000007";
const I_H = "3fffffff-0000-0000-0000-000000000007";
const O_MUTANTE = "3eeeeeee-0000-0000-0000-000000000008";
const I_MUTANTE = "3fffffff-0000-0000-0000-000000000008";
const O_RESTANTE = "3eeeeeee-0000-0000-0000-000000000009";
const I_RESTANTE = "3fffffff-0000-0000-0000-000000000009";
const O_JA_ESTORNADO_PARTE = "3eeeeeee-0000-0000-0000-00000000000a";
const I_JA_ESTORNADO_PARTE = "3fffffff-0000-0000-0000-00000000000a";
const O_ARREDONDA = "3eeeeeee-0000-0000-0000-00000000000b";
const I_ARREDONDA = "3fffffff-0000-0000-0000-00000000000b";
const O_H_PAGTO = "3eeeeeee-0000-0000-0000-00000000000c";
const I_H_PAGTO = "3fffffff-0000-0000-0000-00000000000c";
const O_REEMITIR_RECEBIDA = "3eeeeeee-0000-0000-0000-00000000000d";
const I_REEMITIR_RECEBIDA = "3fffffff-0000-0000-0000-00000000000d";
const O_REEMITIR_SALDO = "3eeeeeee-0000-0000-0000-00000000000e";
const I_REEMITIR_SALDO_A = "3fffffff-0000-0000-0000-00000000000e";
const I_REEMITIR_SALDO_B = "3fffffff-0000-0000-0000-00000000000f";
// Rodada 3 (revisão de 26/09/2026, achado A3): ataques N1/N2/N3/N4/N7 do
// revisor viram prova viva — cada um mata um mutante que sobrevivia a tudo.
// (0x10-0x0f já usados acima; 0x10 também é O_DEVOLVE_CANCELA/I_DEVOLVE_CANCELA
// lá embaixo — esta faixa começa em 0x18 para não colidir com nenhuma.)
const O_N1_FULL = "3eeeeeee-0000-0000-0000-000000000018";
const I_N1_FULL = "3fffffff-0000-0000-0000-000000000018";
const O_N4 = "3eeeeeee-0000-0000-0000-000000000019";
const I_N4_A = "3fffffff-0000-0000-0000-000000000019";
const I_N4_B = "3fffffff-0000-0000-0000-00000000001a";
const O_G2_MANUAL = "3eeeeeee-0000-0000-0000-00000000001b";
const I_G2_MANUAL = "3fffffff-0000-0000-0000-00000000001b";
const O_G2_REFUND_NULL = "3eeeeeee-0000-0000-0000-00000000001c";
const I_G2_REFUND_NULL = "3fffffff-0000-0000-0000-00000000001c";
const O_G2_STATUS = "3eeeeeee-0000-0000-0000-00000000001d";
const I_G2_STATUS = "3fffffff-0000-0000-0000-00000000001d";
const O_G2_PAGTO = "3eeeeeee-0000-0000-0000-00000000001e";
const I_G2_PAGTO = "3fffffff-0000-0000-0000-00000000001e";
const O_G2_180 = "3eeeeeee-0000-0000-0000-00000000001f";
const I_G2_180 = "3fffffff-0000-0000-0000-00000000001f";
const O_ESTORNO_JA_MANUAL = "3eeeeeee-0000-0000-0000-000000000020";
const I_ESTORNO_JA_MANUAL = "3fffffff-0000-0000-0000-000000000020";
const O_A2 = "3eeeeeee-0000-0000-0000-000000000021";
const I_A2 = "3fffffff-0000-0000-0000-000000000021";

PROVAS.push({
  nome: "(A) reembolso default rateia o cupom do pedido e não passa do disponível",
  corpo: async (cliente) => {
    // 2 unidades de 100, cupom -100, frete 20 -> pago 120 (cenário exato do achado A).
    await pedidoCustom(cliente, O_CUPOM, {
      userId: U_CLIENTE,
      total: 120,
      subtotal: 200,
      discount: 100,
      shipping: 20,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A-1",
      itemId: I_CUPOM,
      productId: P_CAMISA,
      qtd: 2,
      preco: 100,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);

    // (mutante R2_6_elegib_rateio) a FICHA do cliente (devolucao_elegibilidade,
    // achado 6) já mostra o valor rateado — antes de solicitar qualquer coisa,
    // não só no snapshot gravado por solicitar_devolucao logo abaixo.
    const fichaAntes = await elegibilidade(cliente, O_CUPOM);
    const itemFicha = fichaAntes.itens.find(
      (it) => it.order_item_id === I_CUPOM,
    );
    assert.equal(
      Number(itemFicha.valor_unitario),
      50,
      "achado 6: a ficha promete o valor rateado (100 * (200-100)/200 = 50), não o preço cheio",
    );

    const parcial = await solicitar(
      cliente,
      O_CUPOM,
      [{ order_item_id: I_CUPOM, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    const valorUnitario = Number(
      await valorUnico(
        cliente,
        "SELECT valor_unitario FROM public.devolucao_itens WHERE devolucao_id = $1",
        [parcial.id],
      ),
    );
    assert.equal(
      valorUnitario,
      50,
      "snapshot rateado: 100 * (200-100)/200 = 50, não o preço cheio",
    );
    await ateRecebida(cliente, parcial.id);
    const itemId = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [parcial.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        parcial.id,
        JSON.stringify([
          { item_id: itemId, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(
      Number(concluida.valor_reembolso),
      50,
      "reembolso proporcional (não 100, o preço cheio de 1 unidade)",
    );

    // Devolução do pedido INTEIRO: default é CAPADO em 120 (disponível), não
    // recusado por tentar devolver 220 (2 x 100 + frete, preço cheio).
    await pedidoCustom(cliente, O_CUPOM_INTEIRO, {
      userId: U_CLIENTE,
      total: 120,
      subtotal: 200,
      discount: 100,
      shipping: 20,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A-2",
      itemId: I_CUPOM_INTEIRO,
      productId: P_CAMISA,
      qtd: 2,
      preco: 100,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const inteira = await solicitar(
      cliente,
      O_CUPOM_INTEIRO,
      [{ order_item_id: I_CUPOM_INTEIRO, quantidade: 2 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, inteira.id);
    const itemInteira = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [inteira.id],
    );
    const concluidaInteira = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        inteira.id,
        JSON.stringify([
          { item_id: itemInteira, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(
      Number(concluidaInteira.valor_reembolso),
      120,
      "capado no disponível (100 dos itens rateados + 20 de frete), nunca 220",
    );

    // (mutante A_cap_default) o disponível pode ficar MENOR que o default
    // calculado (valor_itens + frete) por um motivo diferente do cupom: um
    // reembolso PARCIAL já CONFIRMADO (valor_estornado) do mesmo pedido.
    // Sem o LEAST(...), o default (100) passaria batido dos 40 disponíveis.
    await pedidoCustom(cliente, O_JA_ESTORNADO_PARTE, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A-3",
      itemId: I_JA_ESTORNADO_PARTE,
      productId: P_CAMISA,
      qtd: 1,
      preco: 100,
      entregueHaDias: 2,
    });
    // Simula um reembolso PARCIAL já confirmado pelo Mercado Pago fora desta
    // devolução (concluir_estorno somaria em valor_estornado; aqui só o fato).
    await cliente.query(
      "UPDATE public.marketplace_orders SET valor_estornado = 60 WHERE id = $1",
      [O_JA_ESTORNADO_PARTE],
    );
    await logar(cliente, U_CLIENTE);
    const devJaEstornado = await solicitar(
      cliente,
      O_JA_ESTORNADO_PARTE,
      [{ order_item_id: I_JA_ESTORNADO_PARTE, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, devJaEstornado.id);
    const itemJaEstornado = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [devJaEstornado.id],
    );
    const concluidaJaEstornado = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        devJaEstornado.id,
        JSON.stringify([
          { item_id: itemJaEstornado, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(
      Number(concluidaJaEstornado.valor_reembolso),
      40,
      "achado A (mutante cap_default): capa em 40 (100 - 60 já estornados), não tenta devolver 100",
    );

    // (mutante A_trava_arred) rateio por UNIDADE arredondado pode somar 1
    // centavo acima do que o pedido cobrou pelos itens: 3 un. x 10, cupom
    // 10 (fator 0,6667) -> 6,67 x 3 = 20,01, mas só 20,00 foi pago pelos
    // itens. Um único pedido de devolução com as 3 unidades tem de travar
    // em 20,00.
    await pedidoCustom(cliente, O_ARREDONDA, {
      userId: U_CLIENTE,
      total: 35,
      subtotal: 30,
      discount: 10,
      shipping: 15,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A-4",
      itemId: I_ARREDONDA,
      productId: P_CAMISA,
      qtd: 3,
      preco: 10,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const devArredonda = await solicitar(
      cliente,
      O_ARREDONDA,
      [{ order_item_id: I_ARREDONDA, quantidade: 3 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    const valorItensArredonda = Number(
      await valorUnico(
        cliente,
        "SELECT valor_itens FROM public.devolucoes WHERE id = $1",
        [devArredonda.id],
      ),
    );
    assert.equal(
      valorItensArredonda,
      20,
      "achado A (mutante trava_arred): 6,67 x 3 = 20,01 sem a trava; travado em 20,00 (o que os itens de fato custaram com o cupom)",
    );
  },
});

PROVAS.push({
  nome: "(B)(M) payment_status NULL e entrega sem histórico são RECUSADOS, não liberados",
  corpo: async (cliente) => {
    // "Ainda não" do admin: pedido delivered, payment_status NULL (nunca confirmado).
    await pedidoCustom(cliente, O_SEM_PAGAMENTO, {
      userId: U_CLIENTE,
      total: 80,
      subtotal: 80,
      paymentMethod: "cash",
      paymentStatus: null,
      itemId: I_SEM_PAGAMENTO,
      productId: P_CAMISA,
      qtd: 1,
      preco: 80,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const el = await elegibilidade(cliente, O_SEM_PAGAMENTO);
    assert.equal(el.pode, false, "payment_status NULL não pode devolver");
    assert.match(el.motivo_bloqueio, /não tem pagamento a devolver/);
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_SEM_PAGAMENTO,
          [{ order_item_id: I_SEM_PAGAMENTO, quantidade: 1 }],
          "desisti",
          "reembolso",
          "entrega_na_loja",
        ),
      /não tem pagamento a devolver/,
    );

    // Pedido 'delivered' sem linha 'delivered' no histórico (legado): sem
    // fallback para updated_at, fica sem data de entrega -> "fale com a loja".
    await pedidoCustom(cliente, O_SEM_HISTORICO, {
      userId: U_CLIENTE,
      total: 40,
      subtotal: 40,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-M-1",
      itemId: I_SEM_HISTORICO,
      productId: P_CAMISA,
      qtd: 1,
      preco: 40,
      // sem entregueHaDias: nenhuma linha em marketplace_order_history.
    });
    const elM = await elegibilidade(cliente, O_SEM_HISTORICO);
    assert.equal(elM.pode, false);
    assert.match(elM.motivo_bloqueio, /Fale com a loja/);
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_SEM_HISTORICO,
          [{ order_item_id: I_SEM_HISTORICO, quantidade: 1 }],
          "desisti",
          "reembolso",
          "entrega_na_loja",
        ),
      /Fale com a loja/,
    );
  },
});

PROVAS.push({
  nome: "(G) pagamento com mais de 180 dias vira manual; admin_devolucao_reemitir_reembolso reabre o recusado",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_180, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(Date.now() - 200 * 86400000),
      gateway: "ORD-G-1",
      itemId: I_180,
      productId: P_CAMISA,
      qtd: 1,
      preco: 100,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_180,
      [{ order_item_id: I_180, quantidade: 1 }],
      "defeito",
      "reembolso",
      "entrega_na_loja",
      [`${U_CLIENTE}/${O_180}/foto.jpg`],
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(
      concluida.reembolso_manual,
      true,
      "pagamento >180 dias: caminho manual (o MP recusaria)",
    );
    assert.equal(concluida.refund_id, null);
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT count(*) FROM public.order_refunds WHERE order_id = $1",
          [O_180],
        ),
      ),
      0,
      "nenhuma linha nasceu em order_refunds para o MP recusar depois",
    );

    // admin_devolucao_reemitir_reembolso: cenário do achado G onde a linha
    // NASCE (pedido recente) e o EXECUTOR recusa depois.
    await pedidoCustom(cliente, O_REEMITIR, {
      userId: U_CLIENTE,
      total: 90,
      subtotal: 90,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-G-2",
      itemId: I_REEMITIR,
      productId: P_CAMISA,
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d2 = await solicitar(
      cliente,
      O_REEMITIR,
      [{ order_item_id: I_REEMITIR, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d2.id);
    const item2 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d2.id],
    );
    const concluida2 = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d2.id,
        JSON.stringify([{ item_id: item2, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.ok(
      concluida2.refund_id,
      "pedido recente: caminho automático abre a linha",
    );

    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [d2.id],
        ),
      /não foi recusado/,
      "não há o que reemitir enquanto a linha não foi recusada",
    );

    // O executor recusou (simulado: só o STATUS muda, quem grava é a edge).
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado', ultimo_erro = 'pagamento com mais de 180 dias' WHERE id = $1",
      [concluida2.refund_id],
    );
    const reemitido = await rpc(
      cliente,
      "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
      [d2.id],
    );
    assert.ok(reemitido.refund_id, "nova linha nasce");
    assert.notEqual(
      reemitido.refund_id,
      concluida2.refund_id,
      "refund_id troca para a linha nova",
    );
    const refundAntigo = (
      await cliente.query(
        "SELECT status FROM public.order_refunds WHERE id = $1",
        [concluida2.refund_id],
      )
    ).rows[0];
    assert.equal(refundAntigo.status, "recusado", "a linha recusada não some");

    // Reemitir de novo (a nova linha está 'solicitado', não recusada): recusado.
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [d2.id],
        ),
      /não foi recusado/,
    );

    // p_manual = true registra como manual, sem depender do MP de novo.
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [reemitido.refund_id],
    );
    const manual = await rpc(
      cliente,
      "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, true) AS r",
      [d2.id],
    );
    assert.equal(manual.reembolso_manual, true);
    assert.equal(manual.refund_id, null);

    // (mutante G_reemitir_so_concluida) reemitir só vale para devolução
    // CONCLUÍDA com reembolso — não para uma ainda 'recebida'.
    await pedidoCustom(cliente, O_REEMITIR_RECEBIDA, {
      userId: U_CLIENTE,
      total: 70,
      subtotal: 70,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-G-3",
      itemId: I_REEMITIR_RECEBIDA,
      productId: P_CAMISA,
      qtd: 1,
      preco: 70,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const dRecebida = await solicitar(
      cliente,
      O_REEMITIR_RECEBIDA,
      [{ order_item_id: I_REEMITIR_RECEBIDA, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, dRecebida.id);
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dRecebida.id],
        ),
      /concluída com reembolso pode reemitir/,
    );

    // (mutante G_reemitir_saldo) a trava de saldo vale também na REEMISSÃO —
    // pedido com 2 itens, um já resolvido manualmente (achado 3) deixa só
    // parte do disponível para a reemissão do outro.
    await pedidoCustom(cliente, O_REEMITIR_SALDO, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-G-4",
      itemId: I_REEMITIR_SALDO_A,
      productId: P_CAMISA,
      qtd: 1,
      preco: 40,
      entregueHaDias: 2,
    });
    await cliente.query(
      `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, $3, 'Camisa de Prova', 1, 60)`,
      [I_REEMITIR_SALDO_B, O_REEMITIR_SALDO, P_CAMISA],
    );
    await logar(cliente, U_CLIENTE);
    // Item A (40): recusado -> manual (achado 3 consome 40 do disponível).
    const dA = await solicitar(
      cliente,
      O_REEMITIR_SALDO,
      [{ order_item_id: I_REEMITIR_SALDO_A, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, dA.id);
    const itemA = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [dA.id],
    );
    const concluidaA = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        dA.id,
        JSON.stringify([{ item_id: itemA, condicao: "nova", reestocar: true }]),
      ],
    );
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [concluidaA.refund_id],
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, true) AS r",
      [dA.id],
    );
    // Item B (60): recusado; disponível restante = 100 - 40 (manual de A) = 60.
    await logar(cliente, U_CLIENTE);
    const dB = await solicitar(
      cliente,
      O_REEMITIR_SALDO,
      [{ order_item_id: I_REEMITIR_SALDO_B, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, dB.id);
    const itemB = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [dB.id],
    );
    const concluidaB = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb, $3::numeric) AS r",
      [
        dB.id,
        JSON.stringify([{ item_id: itemB, condicao: "nova", reestocar: true }]),
        60,
      ],
    );
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [concluidaB.refund_id],
    );
    // Uma TERCEIRA linha em voo (simula outro pedido de estorno pendente do
    // mesmo pedido) consome o que sobrou: disponível = 100 - 40 (manual de
    // A) - 30 (em voo) = 30, menor que os 60 que a devolução B quer reemitir.
    await cliente.query(
      `INSERT INTO public.order_refunds (order_id, amount, motivo, solicitado_por, status)
       VALUES ($1, 30, 'outro pedido de estorno em andamento', 'lojista', 'solicitado')`,
      [O_REEMITIR_SALDO],
    );
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dB.id],
        ),
      /passa do que ainda pode ser devolvido/,
      "achado 3 + mutante G_reemitir_saldo: 60 não cabe em 30 de disponível (40 manual de A + 30 em voo já consomem 70 dos 100)",
    );
  },
});

// Achado A3 da revisão de 26/09/2026 (rodada 3): os ataques N1 e N4 do
// revisor, ao vivo — mutantes R2_1_registrar_trava, R2_1_cancelados_valor e
// R2_3_concluir_ja_manual sobreviviam a toda a suíte porque nenhuma prova
// tinha UMA devolução manual JÁ CONCLUÍDA competindo pelo saldo de outra
// ação no MESMO pedido.
PROVAS.push({
  nome: "(N1) devolução manual cobre TUDO -> cancela -> 'Já devolvi' recusa; a varredura de cancelados mostra o valor devolvido",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_N1_FULL, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      recebidoEm: new Date(),
      itemId: I_N1_FULL,
      productId: P_CAMISA,
      qtd: 1,
      preco: 100,
      entregueHaDias: 1,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_N1_FULL,
      [{ order_item_id: I_N1_FULL, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(
      concluida.reembolso_manual,
      true,
      "balcão em dinheiro: sempre manual",
    );
    assert.equal(concluida.valor_reembolso, 100);

    // Ataque N1 (H-inverso): pedido cancelado DEPOIS de a devolução já ter
    // pago tudo por fora.
    await cliente.query(
      "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
      [O_N1_FULL],
    );

    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(cliente, "SELECT public.registrar_estorno_manual($1::uuid) AS r", [
          O_N1_FULL,
        ]),
      /não tem mais nada a devolver/,
      "mutante R2_1_registrar_trava: sem a guarda, isto devolveria os 100 de novo",
    );

    const cancelados = await rpc(
      cliente,
      "SELECT public.get_admin_orders_cancelados_recentes(3650) AS r",
    );
    const linha = cancelados.data.find((o) => o.id === O_N1_FULL);
    assert.ok(linha, "o pedido cancelado aparece na varredura");
    assert.equal(
      Number(linha.valor_devolvido_por_devolucao),
      100,
      "mutante R2_1_cancelados_valor: sem a soma real, isto sairia 0 e o painel devolveria por cima",
    );
  },
});

PROVAS.push({
  nome: "(N4) saldo da conclusão com valor explícito não ignora reembolso manual de outra devolução do mesmo pedido",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_N4, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-N4-1",
      itemId: I_N4_A,
      productId: P_CAMISA,
      qtd: 1,
      preco: 50,
      entregueHaDias: 2,
    });
    await cliente.query(
      `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, $3, 'Camisa de Prova', 1, 50)`,
      [I_N4_B, O_N4, P_CAMISA],
    );
    await logar(cliente, U_CLIENTE);

    // dev1 (item A, 50): nasce automática, o executor recusa, a loja reemite
    // manual — os 50 saem por fora (achado 2).
    const d1 = await solicitar(
      cliente,
      O_N4,
      [{ order_item_id: I_N4_A, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d1.id);
    const item1 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d1.id],
    );
    const concluida1 = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d1.id,
        JSON.stringify([{ item_id: item1, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.ok(concluida1.refund_id, "dev1 nasce automática (pedido elegível)");
    await logar(cliente, U_ADMIN);
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [concluida1.refund_id],
    );
    const manual1 = await rpc(
      cliente,
      "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, true) AS r",
      [d1.id],
    );
    assert.equal(manual1.reembolso_manual, true);

    // dev2 (item B, 50): a loja tenta concluir pedindo 100 explícito (erro
    // dela) — o disponível já desconta os 50 manuais de dev1: só sobram 50.
    await logar(cliente, U_CLIENTE);
    const d2 = await solicitar(
      cliente,
      O_N4,
      [{ order_item_id: I_N4_B, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d2.id);
    const item2 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d2.id],
    );
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb, 100) AS r",
          [
            d2.id,
            JSON.stringify([
              { item_id: item2, condicao: "nova", reestocar: true },
            ]),
          ],
        ),
      /R\$ 50\.00/,
      "mutante R2_3_concluir_ja_manual: sem descontar os 50 manuais de dev1, 100 caberia no disponível de 100",
    );
  },
});

// Achado A3 (rodada 3): o MESMO desconto de reembolso manual concluído tem
// de valer no estorno CLÁSSICO (solicitar_estorno, pedido cancelado ANTES do
// envio) — não só na conclusão/reemissão da devolução. O pedido chega a
// 'cancelled' depois de a devolução já ter pago parte por fora (o mesmo
// truque do "(N1)": muda de vida por um caminho que não é o normal do
// e-commerce, mas que o SQL tem de aguentar do mesmo jeito).
PROVAS.push({
  nome: "(N1)(solicitar_estorno) devolução manual PARCIAL + pedido cancelado: o estorno clássico também desconta o que já saiu",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_ESTORNO_JA_MANUAL, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      // >180 dias: v_pago_pelo_app fica falso na conclusão -> vira manual
      // automaticamente, sem precisar do round-trip de reemitir(true).
      paidAt: new Date(Date.now() - 200 * 86400000),
      gateway: "ORD-ESTORNO-JA-MANUAL",
      itemId: I_ESTORNO_JA_MANUAL,
      productId: P_CAMISA,
      qtd: 1,
      preco: 40,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_ESTORNO_JA_MANUAL,
      [{ order_item_id: I_ESTORNO_JA_MANUAL, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(concluida.reembolso_manual, true, ">180 dias: caminho manual");
    assert.equal(concluida.valor_reembolso, 40);

    // O pedido "volta à vida" pré-envio e é cancelado (o mesmo tipo de
    // reviravolta do "(N1)"): status='cancelled', payment_status continua
    // 'pago' — exatamente as condições que solicitar_estorno exige.
    await cliente.query(
      "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
      [O_ESTORNO_JA_MANUAL],
    );

    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.solicitar_estorno($1::uuid, 100, 'teste') AS r",
          [O_ESTORNO_JA_MANUAL],
        ),
      /maior que o valor disponível para devolver/,
      "mutante R2_3_solicitar_estorno_ja_manual: sem descontar os 40 manuais, 100 caberia no disponível de 100 (devia ser só 60)",
    );

    // 60 (o disponível de verdade) passa.
    const estorno = await rpc(
      cliente,
      "SELECT public.solicitar_estorno($1::uuid, 60, 'teste') AS r",
      [O_ESTORNO_JA_MANUAL],
    );
    assert.ok(estorno.refund_id);
  },
});

// Achado A3, ataques N2/N3/N7: admin_devolucao_reemitir_reembolso revalida
// TUDO de novo no instante da reemissão — o próprio estado da devolução
// (manual? sem refund?) e o pedido inteiro (status/pagamento/180 dias), não
// só no instante em que ela foi concluída. Cada guarda tem o SEU cenário —
// nenhum mutante confunde o outro com um "false" genérico.
PROVAS.push({
  nome: "(G)(2) reemitir revalida o pedido e a própria devolução — cada guarda, seu cenário",
  corpo: async (cliente) => {
    // R2_2_reemitir_manual_final: devolução JÁ manual (balcão, nunca teve
    // refund) não reemite pelo MP.
    await pedidoCustom(cliente, O_G2_MANUAL, {
      userId: U_CLIENTE,
      total: 80,
      subtotal: 80,
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      recebidoEm: new Date(),
      itemId: I_G2_MANUAL,
      productId: P_CAMISA,
      qtd: 1,
      preco: 80,
      entregueHaDias: 1,
    });
    await logar(cliente, U_CLIENTE);
    const dManual = await solicitar(
      cliente,
      O_G2_MANUAL,
      [{ order_item_id: I_G2_MANUAL, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, dManual.id);
    const itemManual = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [dManual.id],
    );
    const concluidaManual = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        dManual.id,
        JSON.stringify([
          { item_id: itemManual, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(concluidaManual.reembolso_manual, true);
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dManual.id],
        ),
      /já foi resolvida manualmente/,
      "mutante R2_2_reemitir_manual_final",
    );

    // Os próximos quatro cenários compartilham o MESMO início: online,
    // elegível, concluído automático, refund recusado — e cada um estraga
    // uma coisa DIFERENTE antes de reemitir.
    const iniciar = async (pedidoId, itemId, total, gateway) => {
      await pedidoCustom(cliente, pedidoId, {
        userId: U_CLIENTE,
        total,
        subtotal: total,
        paymentMethod: "online",
        paymentStatus: "pago",
        paidAt: new Date(),
        gateway,
        itemId,
        productId: P_CAMISA,
        qtd: 1,
        preco: total,
        entregueHaDias: 2,
      });
      await logar(cliente, U_CLIENTE);
      const d = await solicitar(
        cliente,
        pedidoId,
        [{ order_item_id: itemId, quantidade: 1 }],
        "desisti",
        "reembolso",
        "entrega_na_loja",
      );
      await ateRecebida(cliente, d.id);
      const item = await valorUnico(
        cliente,
        "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
        [d.id],
      );
      const concluida = await rpc(
        cliente,
        "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
        [
          d.id,
          JSON.stringify([
            { item_id: item, condicao: "nova", reestocar: true },
          ]),
        ],
      );
      assert.ok(concluida.refund_id, "nasce automático (pedido elegível)");
      await logar(cliente, U_ADMIN);
      await cliente.query(
        "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
        [concluida.refund_id],
      );
      return d.id;
    };

    // R2_2_reemitir_refund_null: refund_id forçado a NULL (estado que a RPC
    // nunca produz sozinha, mas que a guarda tem de recusar do mesmo jeito).
    const dRefundNull = await iniciar(
      O_G2_REFUND_NULL,
      I_G2_REFUND_NULL,
      60,
      "ORD-G2-REFUND-NULL",
    );
    await cliente.query(
      "UPDATE public.devolucoes SET refund_id = NULL WHERE id = $1",
      [dRefundNull],
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dRefundNull],
        ),
      /não tem um reembolso recusado para reemitir/,
      "mutante R2_2_reemitir_refund_null",
    );

    // R2_2_reemitir_status: o pedido foi cancelado depois da recusa (a
    // mesma revalidação do achado H, agora do lado da reemissão).
    const dStatus = await iniciar(
      O_G2_STATUS,
      I_G2_STATUS,
      100,
      "ORD-G2-STATUS",
    );
    await cliente.query(
      "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
      [O_G2_STATUS],
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dStatus],
        ),
      /não está mais entregue/,
      "mutante R2_2_reemitir_status",
    );

    // R2_2_reemitir_pagto: o pedido segue 'delivered', mas o pagamento não
    // é mais um dos aceitos (cenário DIFERENTE do de cima, que não toca em
    // payment_status).
    const dPagto = await iniciar(O_G2_PAGTO, I_G2_PAGTO, 90, "ORD-G2-PAGTO");
    await cliente.query(
      "UPDATE public.marketplace_orders SET payment_status = 'estornado' WHERE id = $1",
      [O_G2_PAGTO],
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [dPagto],
        ),
      /não tem pagamento registrado para devolver/,
      "mutante R2_2_reemitir_pagto",
    );

    // R2_2_reemitir_180: elegível quando concluiu, mas o relógio andou mais
    // de 180 dias até a reemissão — a MESMA regra dos 180 dias, recalculada.
    const d180 = await iniciar(O_G2_180, I_G2_180, 70, "ORD-G2-180");
    await cliente.query(
      "UPDATE public.marketplace_orders SET paid_at = now() - interval '200 days' WHERE id = $1",
      [O_G2_180],
    );
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, false) AS r",
          [d180],
        ),
      /não é mais elegível para reembolso pelo Mercado Pago/,
      "mutante R2_2_reemitir_180",
    );
  },
});

PROVAS.push({
  nome: "(H)(4) conclusão revalida o pedido: cancelado/estornado travam; estoque já devolvido só desliga o reestoque",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_H, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "cash",
      paymentStatus: "recebido_na_entrega",
      recebidoEm: new Date(),
      itemId: I_H,
      productId: P_CAMISA,
      qtd: 1,
      preco: 100,
      entregueHaDias: 0,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_H,
      [{ order_item_id: I_H, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );

    // O admin cancela o pedido (venda de balcão) e registra o estorno fora do
    // app ENQUANTO a devolução está 'recebida' — exatamente o achado H.
    await cliente.query(
      "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
      [O_H],
    );
    await logar(cliente, U_ADMIN);
    await rpc(cliente, "SELECT public.registrar_estorno_manual($1::uuid)", [
      O_H,
    ]);

    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            d.id,
            JSON.stringify([
              { item_id: item, condicao: "nova", reestocar: true },
            ]),
          ],
        ),
      /não está mais entregue/,
      "pedido cancelado: a conclusão recusa mesmo com a devolução 'recebida'",
    );

    // (mutante H_concluir_pagto) o pedido pode continuar 'delivered' e ainda
    // assim não ter mais pagamento a devolver — isola a guarda de
    // payment_status da guarda de status testada acima.
    await pedidoCustom(cliente, O_H_PAGTO, {
      userId: U_CLIENTE,
      total: 90,
      subtotal: 90,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-H-3",
      itemId: I_H_PAGTO,
      productId: P_CAMISA,
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const dPagto = await solicitar(
      cliente,
      O_H_PAGTO,
      [{ order_item_id: I_H_PAGTO, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, dPagto.id);
    // payment_status muda por outro caminho (ex.: webhook de estorno direto
    // no MP) SEM cancelar o pedido — status continua 'delivered'.
    await cliente.query(
      "UPDATE public.marketplace_orders SET payment_status = 'estornado' WHERE id = $1",
      [O_H_PAGTO],
    );
    const itemPagto = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [dPagto.id],
    );
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            dPagto.id,
            JSON.stringify([
              { item_id: itemPagto, condicao: "nova", reestocar: true },
            ]),
          ],
        ),
      /não tem pagamento registrado/,
      "'delivered' continua, mas payment_status saiu da lista de permissão",
    );

    // Achado 4 (rodada 2): stock_returned_at NÃO bloqueia mais a conclusão
    // inteira (a política P1 — pago após expirar, honrado — reativa pedido
    // expirado até 'delivered' de verdade, e o carimbo nunca some). A
    // conclusão segue normal; só o REESTOQUE desliga à força, mesmo que o
    // admin peça reestocar=true — crédito duplicado seria o achado C de novo.
    await pedidoCustom(cliente, O_MUTANTE, {
      userId: U_CLIENTE,
      total: 50,
      subtotal: 50,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-H-2",
      itemId: I_MUTANTE,
      productId: P_CAMISA,
      qtd: 1,
      preco: 50,
      entregueHaDias: 1,
    });
    await logar(cliente, U_CLIENTE);
    const d2 = await solicitar(
      cliente,
      O_MUTANTE,
      [{ order_item_id: I_MUTANTE, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d2.id);
    await cliente.query(
      "UPDATE public.marketplace_orders SET stock_returned_at = now() WHERE id = $1",
      [O_MUTANTE],
    );
    const item2 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d2.id],
    );
    const estoqueAntesMutante = Number(
      await valorUnico(
        cliente,
        "SELECT estoque FROM public.produtos WHERE id = $1",
        [P_CAMISA],
      ),
    );
    const concluidaMutante = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d2.id,
        JSON.stringify([{ item_id: item2, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(
      concluidaMutante.status,
      "concluida",
      "achado 4: stock_returned_at não bloqueia mais a conclusão",
    );
    assert.equal(
      concluidaMutante.reestocados,
      0,
      "achado 4: reestoque desligado à força quando stock_returned_at já está preenchido",
    );
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntesMutante,
      "estoque não muda: crédito duplicado seria o achado C de novo",
    );
  },
});

PROVAS.push({
  nome: "(gap 1)(gap 2) item repetido na conclusão não dobra o reestoque; segunda devolução só pega o restante",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_RESTANTE, {
      userId: U_CLIENTE,
      total: 200,
      subtotal: 200,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-GAP-1",
      itemId: I_RESTANTE,
      productId: P_CAMISA,
      qtd: 2,
      preco: 100,
      entregueHaDias: 1,
    });
    await logar(cliente, U_CLIENTE);
    // Uma unidade primeiro.
    const primeira = await solicitar(
      cliente,
      O_RESTANTE,
      [{ order_item_id: I_RESTANTE, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, primeira.id);
    const itemPrimeira = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [primeira.id],
    );

    // (gap 1) o mesmo item_id duas vezes no p_itens não credita 2x.
    const estoqueAntes = Number(
      await valorUnico(
        cliente,
        "SELECT estoque FROM public.produtos WHERE id = $1",
        [P_CAMISA],
      ),
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        primeira.id,
        JSON.stringify([
          { item_id: itemPrimeira, condicao: "nova", reestocar: true },
          { item_id: itemPrimeira, condicao: "nova", reestocar: true },
        ]),
      ],
    );
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 1,
      "item repetido em p_itens credita 1 unidade, não 2",
    );

    // (gap 2) segunda devolução do MESMO item de pedido só pode pegar o
    // restante (1 de 2 já foi; pedir 2 de novo é recusado, pedir 1 passa).
    await logar(cliente, U_CLIENTE);
    await assert.rejects(
      () =>
        solicitar(
          cliente,
          O_RESTANTE,
          [{ order_item_id: I_RESTANTE, quantidade: 2 }],
          "tamanho_grande",
          "reembolso",
          "entrega_na_loja",
        ),
      /Quantidade indisponível/,
      "só resta 1 unidade — pedir 2 é recusado",
    );
    const segunda = await solicitar(
      cliente,
      O_RESTANTE,
      [{ order_item_id: I_RESTANTE, quantidade: 1 }],
      "tamanho_grande",
      "reembolso",
      "entrega_na_loja",
    );
    assert.ok(segunda.id, "a unidade restante ainda pode ser devolvida");
  },
});

const O_DEVOLVE_CANCELA = "3eeeeeee-0000-0000-0000-000000000010";
const I_DEVOLVE_CANCELA = "3fffffff-0000-0000-0000-000000000010";

PROVAS.push({
  nome: "(C) devolver_estoque desconta o que a devolução já repôs (conclui -> cancela)",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_DEVOLVE_CANCELA, {
      userId: U_CLIENTE,
      total: 200,
      subtotal: 200,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-C-1",
      itemId: I_DEVOLVE_CANCELA,
      productId: P_CAMISA,
      qtd: 2,
      preco: 100,
      entregueHaDias: 2,
    });
    const estoqueAntes = Number(
      await valorUnico(
        cliente,
        "SELECT estoque FROM public.produtos WHERE id = $1",
        [P_CAMISA],
      ),
    );
    await logar(cliente, U_CLIENTE);
    // Devolução de 1 das 2 unidades, concluída com reestoque — o pedido
    // continua 'delivered' (a devolução não muda o status do pedido).
    const d = await solicitar(
      cliente,
      O_DEVOLVE_CANCELA,
      [{ order_item_id: I_DEVOLVE_CANCELA, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 1,
      "1 unidade reestocada pela devolução",
    );

    // Agora o admin CANCELA o pedido 'delivered'. Desde a 20261198000000
    // (plano S1, item 4) isto NÃO devolve estoque: a peça entregue não voltou
    // por cancelar — estoque de mercadoria entregue só volta pelo fluxo de
    // devolução. Antes, este cancelamento disparava devolver_estoque.
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled', 'cliente devolveu o resto', false) AS r",
      [O_DEVOLVE_CANCELA],
    );
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 1,
      "20261198: entregue -> cancelado não credita nada (só a unidade da devolução voltou)",
    );

    // O achado C continua provado direto na função: quando devolver_estoque
    // roda neste pedido (qualquer chamador), ela desconta a unidade que a
    // devolução já repôs. Sem o desconto creditaria as 2 de novo (+3 no
    // total, a unidade devolvida vira fantasma); com ele, só a que faltava.
    await cliente.query("SELECT public.devolver_estoque($1::uuid)", [
      O_DEVOLVE_CANCELA,
    ]);
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT estoque FROM public.produtos WHERE id = $1",
          [P_CAMISA],
        ),
      ),
      estoqueAntes + 2,
      "achado C (mutante C_devolver_estoque): devolver_estoque credita só a unidade que faltava (2 no total, nunca 3)",
    );
  },
});

PROVAS.push({
  nome: "(storage) a policy de INSERT do bucket 'devolucoes' recusa gravar na pasta de outro usuário",
  corpo: async (cliente) => {
    const ESTRANHO = "31111111-1111-1111-1111-111111111199";
    await cliente.query(
      `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [ESTRANHO, "estranho@devolucao.teste"],
    );
    await cliente.query("BEGIN");
    try {
      await logar(cliente, ESTRANHO);
      await cliente.query("SET LOCAL ROLE authenticated");
      // Grava na PRÓPRIA pasta: passa.
      await cliente.query(
        `INSERT INTO storage.objects (bucket_id, name, owner)
         VALUES ('devolucoes', $1::text || '/foto.jpg', $2::uuid)`,
        [ESTRANHO, ESTRANHO],
      );
      // Grava na pasta de OUTRO cliente: a policy recusa (achado do mutante
      // storage_insert — sem o split_part(name,'/',1) = auth.uid(), qualquer
      // autenticado grava foto na pasta de qualquer um).
      await assert.rejects(
        () =>
          cliente.query(
            `INSERT INTO storage.objects (bucket_id, name, owner)
             VALUES ('devolucoes', $1::text || '/foto-alheia.jpg', $2::uuid)`,
            [U_CLIENTE, ESTRANHO],
          ),
        /permission denied|new row violates row-level security/,
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// Achado A2 (revisão de 26/09/2026, rodada 3, ataque X3): o estorno
// AUTOMÁTICO do cancelamento (update_order_status_atomic, LEDGER DO ESTORNO)
// abria order_refunds pelo v_total CHEIO sem saber que uma devolução deste
// MESMO pedido já tinha pago manualmente por fora — pedido reativado
// (delivered -> processing) e cancelado de novo pagava o dinheiro DUAS
// vezes. A prova do revisor (X3) nunca chegou a rodar (erro de fixture no
// próprio ataque) — esta é a versão que roda de verdade.
PROVAS.push({
  nome: "(A2) update_order_status_atomic não abre estorno automático por cima do que a devolução já pagou manual",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_A2, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      // >180 dias: a devolução vai automaticamente pelo caminho manual
      // (v_pago_pelo_app falso), mas payment_status continua 'pago' — as
      // DUAS condições que o LEDGER DO ESTORNO de update_order_status_atomic
      // também exige para abrir a linha automática.
      paidAt: new Date(Date.now() - 200 * 86400000),
      gateway: "ORD-A2-1",
      itemId: I_A2,
      productId: P_CAMISA,
      qtd: 1,
      preco: 100,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_A2,
      [{ order_item_id: I_A2, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(concluida.reembolso_manual, true, ">180 dias: caminho manual");
    assert.equal(concluida.valor_reembolso, 100);
    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT count(*) FROM public.order_refunds WHERE order_id = $1",
          [O_A2],
        ),
      ),
      0,
      "manual: nenhuma linha em order_refunds ainda",
    );

    // A loja REATIVA o pedido entregue (ex.: reembolso trocado por reenvio, ou
    // erro de operação) e depois desiste, cancelando de novo — a MESMA RPC
    // que qualquer cancelamento do painel usa.
    await logar(cliente, U_ADMIN);
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'processing') AS r",
      [O_A2],
    );
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled') AS r",
      [O_A2],
    );

    const pedidoDepois = (
      await cliente.query(
        "SELECT status FROM public.marketplace_orders WHERE id = $1",
        [O_A2],
      )
    ).rows[0];
    assert.equal(pedidoDepois.status, "cancelled");

    assert.equal(
      Number(
        await valorUnico(
          cliente,
          "SELECT count(*) FROM public.order_refunds WHERE order_id = $1",
          [O_A2],
        ),
      ),
      0,
      "mutante do achado A2: sem descontar os 100 manuais, o cancelamento abriria uma SEGUNDA saída de R$100 (200 por uma venda de 100)",
    );
  },
});

// Achados A2/A4 (revisão de 26/09/2026, rodada 4, sobre o resultado da rodada
// 3 — cenários A2-02/A2-06/A2-09/A4-01 de uma revisão independente que a
// suite acima (A2-01/X3) não cobria).
const O_A2_02 = "3eeeeeee-0000-0000-0000-000000000022";
const I_A2_02 = "3fffffff-0000-0000-0000-000000000022";
const O_A2_06 = "3eeeeeee-0000-0000-0000-000000000023";
const I_A2_06 = "3fffffff-0000-0000-0000-000000000023";
const O_A2_09 = "3eeeeeee-0000-0000-0000-000000000024";
const I_A2_09 = "3fffffff-0000-0000-0000-000000000024";
const O_A4_01 = "3eeeeeee-0000-0000-0000-000000000025";
const I_A4_01 = "3fffffff-0000-0000-0000-000000000025";
const O_A1_CANCELA = "3eeeeeee-0000-0000-0000-000000000026";
const I_A1_CANCELA = "3fffffff-0000-0000-0000-000000000026";
const O_A1_SEM_REVERSA = "3eeeeeee-0000-0000-0000-000000000027";
const I_A1_SEM_REVERSA = "3fffffff-0000-0000-0000-000000000027";
const O_R1_RESERVA = "3eeeeeee-0000-0000-0000-000000000028";
const I_R1_RESERVA = "3fffffff-0000-0000-0000-000000000028";
const O_R1_LIBERAR = "3eeeeeee-0000-0000-0000-000000000029";
const I_R1_LIBERAR = "3fffffff-0000-0000-0000-000000000029";
const O_R5_PAGO = "3eeeeeee-0000-0000-0000-000000000030";
const I_R5_PAGO = "3fffffff-0000-0000-0000-000000000030";

PROVAS.push({
  nome: "(A2-02) devolução PARCIAL manual (>180 dias, 1 de 2 itens de 50) -> reativa -> cancela: estorno de 50, não do total",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_A2_02, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      // >180 dias: caminho manual (o mesmo gatilho do achado G/A2 acima).
      paidAt: new Date(Date.now() - 200 * 86400000),
      gateway: "ORD-A2-02",
      itemId: I_A2_02,
      productId: P_CAMISA,
      qtd: 2,
      preco: 50,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_A2_02,
      [{ order_item_id: I_A2_02, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(concluida.reembolso_manual, true, ">180 dias: caminho manual");
    assert.equal(concluida.valor_reembolso, 50);

    await logar(cliente, U_ADMIN);
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'processing') AS r",
      [O_A2_02],
    );
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled') AS r",
      [O_A2_02],
    );

    const refunds = (
      await cliente.query(
        "SELECT amount::numeric AS amount, status FROM public.order_refunds WHERE order_id = $1",
        [O_A2_02],
      )
    ).rows;
    assert.equal(refunds.length, 1, `veio: ${JSON.stringify(refunds)}`);
    assert.equal(
      Number(refunds[0].amount),
      50,
      "mutante A2_sem_subtracao: sem descontar o manual, abriria o total cheio (100) em vez de 50 — 150 sairiam numa venda de 100",
    );
  },
});

PROVAS.push({
  nome: "(A2-06) devolução pelo MP RECUSADA e NÃO reemitida (não é manual) -> reativa -> cancela: estorno do TOTAL, não desconta o que nunca saiu",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_A2_06, {
      userId: U_CLIENTE,
      total: 100,
      subtotal: 100,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A2-06",
      itemId: I_A2_06,
      productId: P_CAMISA,
      qtd: 2,
      preco: 50,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_A2_06,
      [{ order_item_id: I_A2_06, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(
      concluida.reembolso_manual,
      false,
      "pedido recente e pago pelo app: caminho automático",
    );
    assert.ok(concluida.refund_id);

    // O Mercado Pago recusa e a loja NÃO reemite manual: o dinheiro nunca
    // saiu por fora, então não pode ser descontado do cancelamento.
    await logar(cliente, U_ADMIN);
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [concluida.refund_id],
    );
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'processing') AS r",
      [O_A2_06],
    );
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled') AS r",
      [O_A2_06],
    );

    const refunds = (
      await cliente.query(
        "SELECT id, amount::numeric AS amount, status FROM public.order_refunds WHERE order_id = $1 ORDER BY created_at",
        [O_A2_06],
      )
    ).rows;
    assert.equal(
      refunds.length,
      2,
      `a linha recusada fica, mais a do cancelamento (veio: ${JSON.stringify(refunds)})`,
    );
    const nova = refunds.find((r) => r.id !== concluida.refund_id);
    assert.equal(
      Number(nova.amount),
      100,
      "mutante A2_subtrai_nao_manual: sem exigir reembolso_manual, contaria os 50 recusados (nunca saíram) e abriria só 50 em vez de 100",
    );
  },
});

PROVAS.push({
  nome: "(A2-09) DUAS devoluções manuais (50 + 50 de 150) -> reativa -> cancela: estorno de 50 (soma todas, não o maior sozinho)",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_A2_09, {
      userId: U_CLIENTE,
      total: 150,
      subtotal: 150,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(Date.now() - 200 * 86400000),
      gateway: "ORD-A2-09",
      itemId: I_A2_09,
      productId: P_CAMISA,
      qtd: 3,
      preco: 50,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);

    const d1 = await solicitar(
      cliente,
      O_A2_09,
      [{ order_item_id: I_A2_09, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d1.id);
    const item1 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d1.id],
    );
    const c1 = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d1.id,
        JSON.stringify([{ item_id: item1, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(c1.reembolso_manual, true);
    assert.equal(c1.valor_reembolso, 50);

    await logar(cliente, U_CLIENTE);
    const d2 = await solicitar(
      cliente,
      O_A2_09,
      [{ order_item_id: I_A2_09, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d2.id);
    const item2 = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d2.id],
    );
    const c2 = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d2.id,
        JSON.stringify([{ item_id: item2, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.equal(c2.reembolso_manual, true);
    assert.equal(c2.valor_reembolso, 50);

    await logar(cliente, U_ADMIN);
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'processing') AS r",
      [O_A2_09],
    );
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled') AS r",
      [O_A2_09],
    );

    const refunds = (
      await cliente.query(
        "SELECT amount::numeric AS amount FROM public.order_refunds WHERE order_id = $1",
        [O_A2_09],
      )
    ).rows;
    assert.equal(refunds.length, 1, `veio: ${JSON.stringify(refunds)}`);
    assert.equal(
      Number(refunds[0].amount),
      50,
      "mutante A2_max_em_vez_de_soma: usar o MAIOR reembolso manual em vez da SOMA contaria só 50 dos 100 já manuais e abriria 100 em vez de 50",
    );
  },
});

PROVAS.push({
  nome: "(A4-01) get_admin_orders_cancelados_recentes traz valor_estornado; a fórmula do 'Devolver agora' bate com o que falta de verdade",
  corpo: async (cliente) => {
    await pedidoCustom(cliente, O_A4_01, {
      userId: U_CLIENTE,
      total: 150,
      subtotal: 150,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A4-01",
      itemId: I_A4_01,
      productId: P_CAMISA,
      qtd: 3,
      preco: 50,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_A4_01,
      [{ order_item_id: I_A4_01, quantidade: 1 }],
      "desisti",
      "reembolso",
      "entrega_na_loja",
    );
    await ateRecebida(cliente, d.id);
    const item = await valorUnico(
      cliente,
      "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
      [d.id],
    );
    const concluida = await rpc(
      cliente,
      "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
      [
        d.id,
        JSON.stringify([{ item_id: item, condicao: "nova", reestocar: true }]),
      ],
    );
    assert.ok(
      concluida.refund_id,
      "pedido recente e pago pelo app: caminho automático",
    );
    await logar(cliente, U_ADMIN);
    await cliente.query(
      "UPDATE public.order_refunds SET status = 'recusado' WHERE id = $1",
      [concluida.refund_id],
    );
    const manual = await rpc(
      cliente,
      "SELECT public.admin_devolucao_reemitir_reembolso($1::uuid, true) AS r",
      [d.id],
    );
    assert.equal(
      manual.reembolso_manual,
      true,
      "MP recusou: reemitida manual — 50 saem por fora",
    );

    // Cancela DIRETO de 'delivered' (sem reativar): não é o LEDGER DO
    // ESTORNO automático que abre a linha aqui — é o clássico
    // solicitar_estorno do painel, como no ataque X5 do revisor.
    await cliente.query(
      "SELECT public.update_order_status_atomic($1::uuid, 'cancelled') AS r",
      [O_A4_01],
    );
    // Um estorno PARCIAL de 60 já confirmado por fora desta devolução
    // (concluir_estorno somaria em valor_estornado; aqui só o fato, mesmo
    // atalho do achado A/cap_default acima).
    await cliente.query(
      "UPDATE public.marketplace_orders SET valor_estornado = 60 WHERE id = $1",
      [O_A4_01],
    );

    const cancelados = await rpc(
      cliente,
      "SELECT public.get_admin_orders_cancelados_recentes(3650) AS r",
    );
    const linha = cancelados.data.find((o) => o.id === O_A4_01);
    assert.ok(linha, "o pedido cancelado aparece na varredura");
    assert.ok(
      "valor_estornado" in linha,
      "mutante A4_rpc_sem_valor_estornado: a RPC precisa trazer a chave valor_estornado",
    );
    assert.equal(Number(linha.valor_estornado), 60);

    const front = Math.max(
      Number(linha.total) -
        Number(linha.valor_devolvido_por_devolucao) -
        Number(linha.valor_estornado),
      0,
    );
    assert.equal(
      front,
      40,
      "mutante A4_rpc_sem_valor_estornado: sem o campo, o painel mostraria 100 faltando (150 - 50) em vez de 40 (150 - 50 - 60)",
    );

    await logar(cliente, U_ADMIN);
    const jaDevolvi = await cliente.query(
      "SELECT public.registrar_estorno_manual($1::uuid) AS r",
      [O_A4_01],
    );
    assert.equal(jaDevolvi.rows[0].r.payment_status, "estornado");
  },
});

PROVAS.push({
  nome: "(A1/R1/R2/R5/N-a/1c/3 · 20261179000000) cancelar_devolucao só recusa com id REAL em voo (nunca na fase de reserva); código emitido cancela e avisa por evento; a RPC de liberar recusa vínculo PAGO ou INDETERMINADO (sem confirmação manual), distingue reserva de vínculo real, e recusa service_role/postgres sem sessão — provado inclusive AS CUSTOMER (RLS)",
  corpo: async (cliente) => {
    // Pedido nacional saído por etiqueta do Melhor Envio — mesmo desenho do
    // O_NACIONAL de semear() (shipping_option_id melhor-envio-1), com
    // shipping_label_id próprio: pedidoCustom() não grava essa coluna.
    await pedidoCustom(cliente, O_A1_CANCELA, {
      userId: U_CLIENTE,
      customerData: {
        whatsapp: "5534999990000",
        shipping_option_id: "melhor-envio-1",
      },
      total: 90,
      subtotal: 90,
      shipping: 0,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A1-CANCELA",
      itemId: I_A1_CANCELA,
      productId: P_VESTIDO,
      variantId: V_VESTIDO_P,
      nome: "Vestido de Prova",
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await cliente.query(
      "UPDATE public.marketplace_orders SET shipping_label_id = $1 WHERE id = $2",
      ["ME-PROVA-A1-CANCELA", O_A1_CANCELA],
    );

    await logar(cliente, U_CLIENTE);
    const d = await solicitar(
      cliente,
      O_A1_CANCELA,
      [{ order_item_id: I_A1_CANCELA, quantidade: 1 }],
      "nao_gostei",
      "reembolso",
      "etiqueta_reversa",
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [d.id],
    );

    // 0. Achado R1 (rodada 2): a fase de RESERVA (`reservando:<epoch>:<uuid>`,
    //    gravada pela edge ANTES de qualquer chamada ao Melhor Envio) NÃO
    //    bloqueia o cancelamento — o vínculo seguinte é condicionado a
    //    status='aprovada' e desfaz sozinho se o cliente cancelou aqui
    //    (provado com duas conexões em ataque.cjs, cenários T1/T4). Bloquear
    //    esta fase só prendia o cliente à toa.
    await pedidoCustom(cliente, O_R1_RESERVA, {
      userId: U_CLIENTE,
      customerData: {
        whatsapp: "5534999990000",
        shipping_option_id: "melhor-envio-1",
      },
      total: 90,
      subtotal: 90,
      shipping: 0,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-R1-RESERVA",
      itemId: I_R1_RESERVA,
      productId: P_VESTIDO,
      variantId: V_VESTIDO_P,
      nome: "Vestido de Prova",
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await cliente.query(
      "UPDATE public.marketplace_orders SET shipping_label_id = $1 WHERE id = $2",
      ["ME-PROVA-R1-RESERVA", O_R1_RESERVA],
    );
    await logar(cliente, U_CLIENTE);
    const dReserva = await solicitar(
      cliente,
      O_R1_RESERVA,
      [{ order_item_id: I_R1_RESERVA, quantidade: 1 }],
      "nao_gostei",
      "reembolso",
      "etiqueta_reversa",
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [dReserva.id],
    );
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [
        `reservando:${Date.now()}:00000000-0000-0000-0000-000000000000`,
        dReserva.id,
      ],
    );
    await logar(cliente, U_CLIENTE);
    const canceladaNaReserva = await rpc(
      cliente,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [dReserva.id],
    );
    assert.equal(
      canceladaNaReserva.status,
      "cancelada",
      "mutante R1_guard_tambem_na_reserva: a fase de reserva não pode travar o cliente",
    );

    // Simula o VÍNCULO que a edge `melhor-envio-etiqueta` grava (service
    // role, fora do PostgREST) ANTES do checkout — a "compra em voo" com id
    // REAL do Melhor Envio (não é mais uma reserva).
    const ME_REVERSO_DA_PROVA = "me-reverso-prova-a1";
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [ME_REVERSO_DA_PROVA, d.id],
    );

    // 1. EM VOO com id REAL (não 'reservando:'), código ainda não: cancelar é
    //    RECUSADO — sem isto, o checkout que está rodando no Melhor Envio
    //    pagaria uma etiqueta para uma devolução já cancelada. A mensagem não
    //    promete prazo (achado R1) — manda falar com a loja.
    await logar(cliente, U_CLIENTE);
    await assert.rejects(
      () =>
        rpc(cliente, "SELECT public.cancelar_devolucao($1::uuid) AS r", [d.id]),
      /fale com a loja/,
      "mutante A1_sem_guard_em_voo: sem o guard novo, a devolução cancela com a compra em voo",
    );
    const aindaAprovada = await valorUnico(
      cliente,
      "SELECT status FROM public.devolucoes WHERE id = $1",
      [d.id],
    );
    assert.equal(aindaAprovada, "aprovada");

    // 2. Código de postagem JÁ EMITIDO (etiqueta paga): agora cancelar é
    //    PERMITIDO — dinheiro já gasto, nada a bloquear — mas grava um
    //    evento PRÓPRIO (ator 'sistema') com texto NEUTRO (achado R2):
    //    `devolucao_eventos` libera o DONO por RLS, e `devolucao_detalhe`
    //    (que `useDevolucaoCliente` também chama) devolve `eventos` inteiro —
    //    então o CLIENTE pode ler esta nota, não só o lojista. A rodada 1
    //    achava (errado) que isso "não vaza para o cliente"; esta prova roda
    //    a leitura AS CUSTOMER (SET LOCAL ROLE authenticated) para não
    //    repetir o erro de medir como superusuário e não provar nada.
    await logar(cliente, U_ADMIN);
    await cliente.query(
      "UPDATE public.devolucoes SET codigo_postagem = $1 WHERE id = $2",
      ["PD123456789BR", d.id],
    );

    await logar(cliente, U_CLIENTE);
    const cancelada = await rpc(
      cliente,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [d.id],
    );
    assert.equal(cancelada.status, "cancelada");

    const eventos = (
      await cliente.query(
        "SELECT nota, ator FROM public.devolucao_eventos WHERE devolucao_id = $1 ORDER BY created_at, id",
        [d.id],
      )
    ).rows;
    const avisoAoLojista = eventos.find(
      (e) =>
        e.ator === "sistema" &&
        typeof e.nota === "string" &&
        e.nota.includes("Melhor Envio") &&
        e.nota.includes(ME_REVERSO_DA_PROVA),
    );
    assert.ok(
      avisoAoLojista,
      `mutante A1_sem_aviso_ao_lojista: esperava um evento (ator sistema) citando Melhor Envio e "${ME_REVERSO_DA_PROVA}" — eventos vistos: ${JSON.stringify(eventos)}`,
    );
    // Achado R2: nada de imperativo dirigido a alguém ("cancele você") — o
    // texto só CONSTATA o fato, porque o cliente também pode lê-lo.
    assert.ok(
      !avisoAoLojista.nota.includes("Cancele esse envio reverso"),
      "mutante R2_texto_ainda_imperativo: a nota não pode mandar ninguém 'cancelar' — o cliente também lê",
    );
    // O evento do CLIENTE (o cancelamento em si) continua existindo, sem o
    // texto do Melhor Envio dentro dele.
    const eventoDoCliente = eventos.find(
      (e) => e.ator === "cliente" && e.nota === null,
    );
    assert.ok(
      eventoDoCliente,
      "o evento de cancelamento do cliente continua sem nota do Melhor Envio dentro dele",
    );

    // Achado R2 — a prova de verdade: o DONO (cliente) lê este evento por
    // RLS, tanto direto em devolucao_eventos quanto via devolucao_detalhe
    // (a mesma RPC que useDevolucaoCliente chama na tela do pedido).
    await cliente.query("BEGIN");
    try {
      await logar(cliente, U_CLIENTE);
      await cliente.query("SET LOCAL ROLE authenticated");
      const comoCliente = (
        await cliente.query(
          "SELECT nota, ator FROM public.devolucao_eventos WHERE devolucao_id = $1 AND ator = 'sistema'",
          [d.id],
        )
      ).rows;
      assert.equal(
        comoCliente.length,
        1,
        "mutante R2_rls_esconde_do_dono: o dono da devolução tem que enxergar o evento 'sistema' por RLS (é isso que prova que o texto precisa ser neutro)",
      );
      assert.ok(comoCliente[0].nota.includes("Melhor Envio"));

      const detalheComoCliente = await rpc(
        cliente,
        "SELECT public.devolucao_detalhe($1::uuid) AS r",
        [d.id],
      );
      const eventosNoDetalhe = detalheComoCliente.eventos || [];
      assert.ok(
        eventosNoDetalhe.some(
          (e) =>
            e.ator === "sistema" &&
            String(e.nota || "").includes("Melhor Envio"),
        ),
        "mutante R2_detalhe_esconde_do_dono: devolucao_detalhe (a mesma RPC que useDevolucaoCliente chama) devolve o evento 'sistema' para o dono também",
      );

      // Outro cliente (não dono) continua sem ver nada — RLS de posse intacta.
      await cliente.query("RESET ROLE");
      await logar(cliente, U_OUTRO);
      await cliente.query("SET LOCAL ROLE authenticated");
      const comoOutro = (
        await cliente.query(
          "SELECT count(*) AS n FROM public.devolucao_eventos WHERE devolucao_id = $1",
          [d.id],
        )
      ).rows;
      assert.equal(Number(comoOutro[0].n), 0);
    } finally {
      await cliente.query("ROLLBACK");
    }

    // 3. Devolução SEM etiqueta reversa nenhuma (o caminho de sempre) — em
    //    pedido PRÓPRIO desta prova, para não depender do estado que outra
    //    prova já deixou em O_BALCAO — continua cancelando normalmente, sem
    //    evento extra.
    await pedidoCustom(cliente, O_A1_SEM_REVERSA, {
      userId: U_CLIENTE,
      total: 40,
      subtotal: 40,
      shipping: 0,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-A1-SEM-REVERSA",
      itemId: I_A1_SEM_REVERSA,
      productId: P_CAMISA,
      qtd: 1,
      preco: 40,
      entregueHaDias: 2,
    });
    await logar(cliente, U_CLIENTE);
    const semReversa = await solicitar(
      cliente,
      O_A1_SEM_REVERSA,
      [{ order_item_id: I_A1_SEM_REVERSA, quantidade: 1 }],
      "nao_gostei",
      "reembolso",
      "entrega_na_loja",
    );
    const canceladaSemReversa = await rpc(
      cliente,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [semReversa.id],
    );
    assert.equal(canceladaSemReversa.status, "cancelada");
    const eventosSemReversa = (
      await cliente.query(
        "SELECT ator FROM public.devolucao_eventos WHERE devolucao_id = $1",
        [semReversa.id],
      )
    ).rows;
    assert.equal(
      eventosSemReversa.filter((e) => e.ator === "sistema").length,
      0,
      "sem me_reverse_id/codigo_postagem, não há aviso de Melhor Envio nenhum a gravar",
    );

    // 4. Achado R1 (rodada 2): admin_devolucao_liberar_vinculo_reverso — a
    //    "saída" para um vínculo real preso sem código (edge que morreu,
    //    liberação que falhou, Sandbox do Melhor Envio que nunca gera o
    //    código da reversa). Só admin; nunca mexe se o código já saiu.
    await pedidoCustom(cliente, O_R1_LIBERAR, {
      userId: U_CLIENTE,
      customerData: {
        whatsapp: "5534999990000",
        shipping_option_id: "melhor-envio-1",
      },
      total: 90,
      subtotal: 90,
      shipping: 0,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-R1-LIBERAR",
      itemId: I_R1_LIBERAR,
      productId: P_VESTIDO,
      variantId: V_VESTIDO_P,
      nome: "Vestido de Prova",
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await cliente.query(
      "UPDATE public.marketplace_orders SET shipping_label_id = $1 WHERE id = $2",
      ["ME-PROVA-R1-LIBERAR", O_R1_LIBERAR],
    );
    await logar(cliente, U_CLIENTE);
    const dLiberar = await solicitar(
      cliente,
      O_R1_LIBERAR,
      [{ order_item_id: I_R1_LIBERAR, quantidade: 1 }],
      "nao_gostei",
      "reembolso",
      "etiqueta_reversa",
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [dLiberar.id],
    );

    // Sem vínculo nenhum ainda: 22023 (nada para destravar).
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [dLiberar.id],
        ),
      /não está vinculada/,
    );

    const ME_REVERSO_PRESO = "me-reverso-preso-r1";
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [ME_REVERSO_PRESO, dLiberar.id],
    );

    // Não-admin: 42501.
    await logar(cliente, U_CLIENTE);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [dLiberar.id],
        ),
      /Acesso negado/,
      "mutante R1_rpc_sem_gate_admin: só admin pode liberar o vínculo preso",
    );

    // Achado 1 (rodada 5, dinheiro — "negar por padrão", G5 do scratchpad
    // rev79/ataque4.cjs): SEM o 2º argumento, um vínculo REAL sem NENHUM
    // marcador (o cenário mais comum de "edge morreu no meio do caminho", ou
    // um link de produção anterior a esta proteção) agora RECUSA — antes da
    // rodada 5 soltava direto, sem pedir confirmação nenhuma.
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [dLiberar.id],
        ),
      /Não há nenhum registro de pagamento/,
      "mutante G5_negar_por_padrao: vínculo real SEM marcador nenhum não pode ser solto sem p_conferi_no_melhor_envio = true",
    );
    const meReverseAindaPresoSemMarcador = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dLiberar.id],
    );
    assert.equal(
      meReverseAindaPresoSemMarcador,
      ME_REVERSO_PRESO,
      "a recusa acima não pode ter mexido em nada",
    );

    // Achado 2 (rodada 6a, scratchpad rev79/ataque5.cjs, G8): um NULL
    // EXPLÍCITO em `p_conferi_no_melhor_envio` (PostgREST aceita
    // `{"p_conferi_no_melhor_envio": null}` no corpo JSON — diferente de
    // OMITIR o parâmetro, que usaria o DEFAULT `false`) tem que recusar IGUAL
    // a `false` — `NOT NULL` é `NULL` em SQL, e um `IF` com condição `NULL`
    // nunca entra no corpo, então `AND NOT p_conferi_no_melhor_envio` deixava
    // esse caso passar batido e soltar o vínculo sem confirmação nenhuma.
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid, $2) AS r",
          [dLiberar.id, null],
        ),
      /Não há nenhum registro de pagamento/,
      "mutante G8_null_explicito: p_conferi_no_melhor_envio = NULL explícito não pode se comportar como true",
    );
    const meReverseAindaPresoComNull = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dLiberar.id],
    );
    assert.equal(
      meReverseAindaPresoComNull,
      ME_REVERSO_PRESO,
      "a recusa com NULL explícito não pode ter mexido em nada",
    );

    // Admin libera de verdade, com p_conferi_no_melhor_envio = true (já olhou
    // "Meus envios" e não achou nada pago): me_reverse_id volta a NULL,
    // evento gravado.
    const liberado = await rpc(
      cliente,
      "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid, true) AS r",
      [dLiberar.id],
    );
    assert.equal(liberado.me_reverse_id_liberado, ME_REVERSO_PRESO);
    const meReverseDepois = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dLiberar.id],
    );
    assert.equal(
      meReverseDepois,
      null,
      "mutante R1_rpc_nao_solta: o vínculo tem que voltar a NULL de verdade",
    );
    const eventoDeLiberacao = (
      await cliente.query(
        "SELECT ator, nota FROM public.devolucao_eventos WHERE devolucao_id = $1 AND ator = 'sistema' ORDER BY id DESC LIMIT 1",
        [dLiberar.id],
      )
    ).rows[0];
    assert.ok(eventoDeLiberacao?.nota?.includes(ME_REVERSO_PRESO));
    assert.ok(
      !eventoDeLiberacao.nota.includes("Cancele"),
      "o texto do evento de liberação também é neutro (achado R2) — o dono da devolução pode ler",
    );

    // Cancelar agora funciona normalmente (o vínculo já foi liberado).
    await logar(cliente, U_CLIENTE);
    const canceladaAposLiberar = await rpc(
      cliente,
      "SELECT public.cancelar_devolucao($1::uuid) AS r",
      [dLiberar.id],
    );
    assert.equal(canceladaAposLiberar.status, "cancelada");

    // Código já emitido (reaproveita `d`, do passo 2 — codigo_postagem e
    // me_reverse_id continuam preenchidos mesmo depois de cancelada): a RPC
    // recusa — nada para "destravar", e liberar por baixo de um código já
    // pago só perderia o rastro. Cancelar direto no Melhor Envio é o caminho.
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [d.id],
        ),
      /código de postagem já foi emitido/,
      "mutante R1_rpc_libera_com_codigo: com o código já emitido não há vínculo 'preso' para liberar",
    );

    // 5. Achado R5 (rodada 3, DINHEIRO): a RPC recusa soltar um vínculo com
    //    pagamento CONFIRMADO no Melhor Envio. Sem este guard, a RPC soltava
    //    um vínculo PAGO do mesmo jeito que um morto — a gravação do código
    //    lá na frente (index.ts, concluirComCodigoDePostagem) batia 0 linhas
    //    SEM ERRO e a edge respondia 200 `ok: true` sem nada salvo; a próxima
    //    tentativa comprava um SEGUNDO envio reverso (T10 do scratchpad da
    //    revisão). O marcador é o mesmo evento 'sistema' que a edge grava
    //    (`gravarPagamentoConfirmadoReverso`, index.ts) assim que
    //    `pagoConfirmado` vira true — aqui ele é gravado à mão, como a edge
    //    faria, para provar o guard sem subir a function inteira.
    await pedidoCustom(cliente, O_R5_PAGO, {
      userId: U_CLIENTE,
      customerData: {
        whatsapp: "5534999990000",
        shipping_option_id: "melhor-envio-1",
      },
      total: 90,
      subtotal: 90,
      shipping: 0,
      paymentMethod: "online",
      paymentStatus: "pago",
      paidAt: new Date(),
      gateway: "ORD-R5-PAGO",
      itemId: I_R5_PAGO,
      productId: P_VESTIDO,
      variantId: V_VESTIDO_P,
      nome: "Vestido de Prova",
      qtd: 1,
      preco: 90,
      entregueHaDias: 2,
    });
    await cliente.query(
      "UPDATE public.marketplace_orders SET shipping_label_id = $1 WHERE id = $2",
      ["ME-PROVA-R5-PAGO", O_R5_PAGO],
    );
    await logar(cliente, U_CLIENTE);
    const dPago = await solicitar(
      cliente,
      O_R5_PAGO,
      [{ order_item_id: I_R5_PAGO, quantidade: 1 }],
      "nao_gostei",
      "reembolso",
      "etiqueta_reversa",
    );
    await logar(cliente, U_ADMIN);
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_decidir($1::uuid, true) AS r",
      [dPago.id],
    );

    const ME_REVERSO_PAGO = "me-reverso-pago-r5";
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [ME_REVERSO_PAGO, dPago.id],
    );
    // O texto abaixo é o CONTRATO com o guard da RPC (LIKE por cima da mesma
    // frase, casando o me_reverse_id) — index.ts:notaPagamentoConfirmadoReverso.
    await cliente.query(
      `INSERT INTO public.devolucao_eventos (devolucao_id, de_status, para_status, ator, nota)
       VALUES ($1, 'aprovada', 'aprovada', 'sistema', $2)`,
      [
        dPago.id,
        `O Melhor Envio confirmou o pagamento do envio reverso ${ME_REVERSO_PAGO}; o código de postagem ainda está sendo gerado.`,
      ],
    );

    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [dPago.id],
        ),
      /já confirmou o pagamento/,
      "mutante R5_rpc_solta_vinculo_pago: com o marcador de pagamento confirmado gravado para ESTE me_reverse_id, a RPC tem que recusar soltar",
    );
    // A recusa não mexeu em nada — o vínculo continua preso como estava.
    const meReverseAindaPreso = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dPago.id],
    );
    assert.equal(meReverseAindaPreso, ME_REVERSO_PAGO);

    // Achado 1 (rodada 5, G3 do scratchpad, segunda metade): o marcador
    // CONFIRMADO recusa MESMO com p_conferi_no_melhor_envio = true — dinheiro
    // confirmado não se destrava por auto-declaração, sem NENHUMA exceção.
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid, true) AS r",
          [dPago.id],
        ),
      /já confirmou o pagamento/,
      "mutante R5_confirmado_aceita_flag: o marcador CONFIRMADO não pode aceitar p_conferi_no_melhor_envio nunca",
    );
    const meReverseAindaPresoComFlag = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dPago.id],
    );
    assert.equal(meReverseAindaPresoComFlag, ME_REVERSO_PAGO);

    // Precisão do guard: o marcador de pagamento gravado ACIMA (para
    // ME_REVERSO_PAGO) continua na trilha de eventos desta MESMA devolução —
    // mas o vínculo já foi TROCADO para um id NOVO, sem marcador nenhum
    // gravado para ele. O LIKE tem que casar só com o me_reverse_id de HOJE;
    // se casasse com QUALQUER marcador de pagamento da devolução (guard
    // amplo demais), a liberação abaixo seria recusada à toa mesmo com
    // p_conferi_no_melhor_envio = true (achado 1, rodada 5: id real SEM
    // marcador próprio exige o 2º argumento, mas não pode cair no guard do
    // marcador CONFIRMADO de um id que já não é mais este).
    const ME_REVERSO_TROCADO = "me-reverso-trocado-r5";
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [ME_REVERSO_TROCADO, dPago.id],
    );
    const liberadoAposTroca = await rpc(
      cliente,
      "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid, true) AS r",
      [dPago.id],
    );
    assert.equal(
      liberadoAposTroca.me_reverse_id_liberado,
      ME_REVERSO_TROCADO,
      "mutante R5_guard_amplo_demais: o marcador de pagamento de um me_reverse_id JÁ SUBSTITUÍDO não pode travar a liberação do vínculo ATUAL",
    );

    // Achado N-a (rodada 3): soltar uma RESERVA (não um id real) grava uma
    // nota que NÃO chama a reserva de "envio reverso" — confuso, porque não
    // é um id do Melhor Envio.
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [`reservando:${Date.now()}:${dPago.id}`, dPago.id],
    );
    await rpc(
      cliente,
      "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
      [dPago.id],
    );
    const eventoDaReserva = (
      await cliente.query(
        "SELECT nota FROM public.devolucao_eventos WHERE devolucao_id = $1 AND ator = 'sistema' ORDER BY id DESC LIMIT 1",
        [dPago.id],
      )
    ).rows[0];
    assert.ok(
      eventoDaReserva.nota.includes("reserva em andamento"),
      `mutante N_a_nota_confusa: soltar uma RESERVA não pode ficar com a nota de vínculo real (id reservando:...) — nota vista: ${eventoDaReserva.nota}`,
    );
    assert.ok(!eventoDaReserva.nota.includes("reservando:"));

    // Achado 1c (rodada 4) + 1 (rodada 5, "negar por padrão"): pagamento
    // INDETERMINADO recusa por padrão — o texto do marcador mudou (achado 3,
    // rodada 5, G7: neutro, sem instrução dirigida à loja, porque o dono
    // também lê esta nota por RLS) e a exigência do 2º argumento agora é a
    // MESMA de qualquer vínculo real, mas a mensagem de recusa AVISA que há
    // esse registro. Libera com p_conferi_no_melhor_envio = true, depois de
    // um admin já ter olhado "Meus envios" na conta do Melhor Envio.
    const ME_REVERSO_INDETERMINADO = "me-reverso-indeterminado-r79r4";
    await cliente.query(
      "UPDATE public.devolucoes SET me_reverse_id = $1 WHERE id = $2",
      [ME_REVERSO_INDETERMINADO, dPago.id],
    );
    await cliente.query(
      `INSERT INTO public.devolucao_eventos (devolucao_id, de_status, para_status, ator, nota)
       VALUES ($1, 'aprovada', 'aprovada', 'sistema', $2)`,
      [
        dPago.id,
        `Pagamento do envio reverso ${ME_REVERSO_INDETERMINADO} em verificação; o Melhor Envio não confirmou nem recusou o checkout ainda.`,
      ],
    );
    await logar(cliente, U_ADMIN);
    await assert.rejects(
      () =>
        rpc(
          cliente,
          "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
          [dPago.id],
        ),
      /registro de pagamento indeterminado/,
      "mutante 1c_indeterminado_libera_direto: sem confirmar que já olhou o Melhor Envio, a RPC não pode soltar um vínculo com pagamento indeterminado",
    );
    const meReverseAindaPresoIndet = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dPago.id],
    );
    assert.equal(meReverseAindaPresoIndet, ME_REVERSO_INDETERMINADO);

    // Achado 3 (rodada 4, F3 do scratchpad): o baseline is_admin() aceita
    // `current_setting('role') IN ('postgres','service_role')` — correto
    // para outras RPCs (automações de confiança), mas ERRADO aqui: esta RPC
    // é uma decisão HUMANA pós-checagem manual no Melhor Envio. SET ROLE SEM
    // sessão nenhuma (sem `logar()`, `auth.uid()` fica NULL) tem que recusar
    // mesmo passando pelo baseline. Testado AQUI, com o vínculo indeterminado
    // ainda intacto — antes de liberá-lo de propósito logo abaixo — para que
    // "nada mudou" seja uma checagem real, não uma tautologia sobre um
    // vínculo que já tinha sido solto por outro caminho. Zera a GUC de sessão
    // para garantir que nenhum `logar()` anterior sobreviva (é
    // `set_config(..., false)` — session-level, não transaction-level).
    await cliente.query("SELECT set_config('app.rpc.user_id', '', false)");
    await cliente.query("BEGIN");
    try {
      await cliente.query("SET LOCAL ROLE service_role");
      await assert.rejects(
        () =>
          rpc(
            cliente,
            "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
            [dPago.id],
          ),
        /Acesso negado/,
        "mutante F3_service_role_sem_jwt: SET ROLE service_role sem auth.uid() tem que recusar mesmo sendo admin pelo baseline is_admin()",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
    await cliente.query("BEGIN");
    try {
      await cliente.query("SET LOCAL ROLE postgres");
      await assert.rejects(
        () =>
          rpc(
            cliente,
            "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid) AS r",
            [dPago.id],
          ),
        /Acesso negado/,
        "mutante F3_postgres_sem_jwt: SET ROLE postgres sem auth.uid() tem que recusar do mesmo jeito",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
    // O vínculo indeterminado continua intacto — as tentativas acima negadas
    // (indeterminado sem confirmar, service_role, postgres) não mexeram em nada.
    const meReverseDepoisDeF3 = await valorUnico(
      cliente,
      "SELECT me_reverse_id FROM public.devolucoes WHERE id = $1",
      [dPago.id],
    );
    assert.equal(meReverseDepoisDeF3, ME_REVERSO_INDETERMINADO);

    // Por fim, com p_conferi_no_melhor_envio = true (um admin autenticado que
    // já conferiu o Melhor Envio), a liberação funciona normalmente.
    await logar(cliente, U_ADMIN);
    const liberadoComConferencia = await rpc(
      cliente,
      "SELECT public.admin_devolucao_liberar_vinculo_reverso($1::uuid, true) AS r",
      [dPago.id],
    );
    assert.equal(
      liberadoComConferencia.me_reverse_id_liberado,
      ME_REVERSO_INDETERMINADO,
      "mutante 1c_conferencia_ignorada: com p_conferi_no_melhor_envio = true, a RPC tem que liberar",
    );
  },
});

// Achado L (26/09/2026): `updated_by` (uuid do admin) não é dado público.
// Migration 20261215000000: grant por coluna em politica_devolucao.
PROVAS.push({
  nome: "(achado L) a política é pública, mas anon e authenticated não leem updated_by",
  corpo: async (cliente) => {
    for (const papel of ["anon", "authenticated"]) {
      await cliente.query("BEGIN");
      try {
        await logar(cliente, U_CLIENTE);
        await cliente.query(`SET LOCAL ROLE ${papel}`);
        // As colunas que o painel pede (COLUNAS_DA_POLITICA, lida do código do
        // front para a lista não ficar copiada) continuam legíveis.
        const r = await cliente.query(
          `SELECT ${COLUNAS_DO_FRONT} FROM public.politica_devolucao WHERE id = 1`,
        );
        assert.equal(r.rowCount, 1, `${papel} lê a política pública`);
        // `*` e `updated_by` são recusados: era o vazamento.
        for (const sql of [
          "SELECT * FROM public.politica_devolucao",
          "SELECT updated_by FROM public.politica_devolucao WHERE id = 1",
        ]) {
          await cliente.query("SAVEPOINT s1");
          await assert.rejects(
            () => cliente.query(sql),
            /permission denied/,
            `${papel}: ${sql}`,
          );
          await cliente.query("ROLLBACK TO SAVEPOINT s1");
        }
        // Escrever continua só pela RPC.
        await assert.rejects(
          () =>
            cliente.query(
              "UPDATE public.politica_devolucao SET aceita_vale = false",
            ),
          /permission denied/,
        );
      } finally {
        await cliente.query("ROLLBACK");
      }
    }
    // Catálogo: nenhum privilégio de tabela inteira para os papéis públicos, e
    // o service_role (edges) continua lendo a linha inteira.
    for (const papel of ["anon", "authenticated"]) {
      assert.equal(
        await valorUnico(
          cliente,
          "SELECT has_table_privilege($1, 'public.politica_devolucao', 'SELECT')",
          [papel],
        ),
        false,
        `${papel} não tem SELECT da tabela inteira`,
      );
    }
    // service_role (edges) mantém o acesso à coluna. Checagem de catálogo: no
    // efêmero o papel nasce sem BYPASSRLS, então uma leitura devolveria 0 linhas.
    assert.equal(
      await valorUnico(
        cliente,
        "SELECT has_column_privilege('service_role', 'public.politica_devolucao', 'updated_by', 'SELECT')",
      ),
      true,
      "service_role continua lendo updated_by",
    );
    // A RPC do painel segue devolvendo a política (lê como dono da função).
    await cliente.query("BEGIN");
    try {
      await cliente.query(
        "UPDATE public.politica_devolucao SET aceita_vale = false WHERE id = 1",
      );
      await logar(cliente, U_ADMIN);
      const salva = await rpc(
        cliente,
        `SELECT public.salvar_politica_de_devolucao('{"aceita_vale":true}'::jsonb) AS r`,
      );
      assert.equal(salva.aceita_vale, true);
      assert.ok(!("updated_by" in salva), "a RPC não devolve updated_by");
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// Frete de ida (migrations 20261399992000 e 20261658000000, corpo vivo de solicitar_devolucao): o frete só volta quando as devoluções
// do pedido cobrem TODAS as unidades, e a conta só olha a devolução atual e as concluídas com reembolso (a que não valeu, a troca, o
// vale-troca e o item "Não veio" ficam de fora).
// MUTANTE_R100=<nome> troca UM trecho desse corpo dentro da transação desfeita (alvo único, instalação conferida).
const FRETE_ASSINATURA =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
// O filtro da 20261658000000 na soma do frete de ida (a conta da QUANTIDADE, v_ja, segue com a lista negativa).
const FRETE_FILTRO =
  "AND (d.id = v_id OR (d.status = 'concluida' AND d.resolucao_final = 'reembolso'))";
async function mutarFrete(cliente, nome, trecho, troca) {
  if (process.env.MUTANTE_R100 !== nome) return;
  const ler = async () =>
    (
      await cliente.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
        FRETE_ASSINATURA,
      ])
    ).rows[0].d.replace(/\r/g, "");
  const original = await ler();
  assert.equal(
    original.split(trecho).length - 1,
    1,
    `mutante ${nome}: alvo unico`,
  );
  const alterado = original.replace(trecho, () => troca);
  assert.notEqual(alterado, original, "sabotagem nao aplicada");
  await cliente.query(alterado);
  assert.equal(
    await ler(),
    alterado,
    "o banco nao instalou exatamente o mutante",
  );
  console.log(`MUTANTE aplicado: ${nome}`);
}

const O_FRETE_CANCELADA = "3eeeeeee-0000-0000-0000-000000000031";
const I_FRETE_CANCELADA = "3fffffff-0000-0000-0000-000000000031";
const O_FRETE_RECUSADA = "3eeeeeee-0000-0000-0000-000000000032";
const I_FRETE_RECUSADA = "3fffffff-0000-0000-0000-000000000032";
const O_FRETE_REPROVADA = "3eeeeeee-0000-0000-0000-000000000033";
const I_FRETE_REPROVADA = "3fffffff-0000-0000-0000-000000000033";
const O_FRETE_AUSENTE = "3eeeeeee-0000-0000-0000-000000000034";
const I_FRETE_AUSENTE = "3fffffff-0000-0000-0000-000000000034";
const O_FRETE_NOVA = "3eeeeeee-0000-0000-0000-000000000035";
const I_FRETE_NOVA = "3fffffff-0000-0000-0000-000000000035";

PROVAS.push({
  nome: "(frete de ida) só volta quando as devoluções que valeram cobrem todas as unidades do pedido",
  corpo: async (cliente) => {
    await cliente.query("BEGIN");
    try {
      await mutarFrete(
        cliente,
        "frete-ignora-o-estado-da-devolucao",
        FRETE_FILTRO,
        "AND true",
      );
      await mutarFrete(
        cliente,
        "frete-so-desconta-a-cancelada",
        FRETE_FILTRO,
        "AND d.status NOT IN ('cancelada')",
      );
      await mutarFrete(
        cliente,
        "frete-conta-o-item-que-nao-veio",
        "AND di.condicao IS DISTINCT FROM 'ausente';\n    IF v_total_coberto",
        "AND true;\n    IF v_total_coberto",
      );
      await mutarFrete(
        cliente,
        "frete-so-olha-a-devolucao-corrente",
        FRETE_FILTRO,
        "AND d.id = v_id",
      );

      // Pedido de 2 unidades (2 x 40) com frete de R$20, pago pelo app e entregue há 2 dias: arrependimento.
      const novoPedido = async (pedidoId, itemId) => {
        await pedidoCustom(cliente, pedidoId, {
          userId: U_CLIENTE,
          total: 100,
          subtotal: 80,
          shipping: 20,
          paymentMethod: "online",
          paymentStatus: "pago",
          paidAt: new Date(),
          gateway: `ORD-FRETE-${pedidoId.slice(-2)}`,
          itemId,
          productId: P_CAMISA,
          qtd: 2,
          preco: 40,
          entregueHaDias: 2,
        });
      };
      const pedirUma = async (pedidoId, itemId) => {
        await logar(cliente, U_CLIENTE);
        const d = await solicitar(
          cliente,
          pedidoId,
          [{ order_item_id: itemId, quantidade: 1 }],
          "desisti",
          "reembolso",
          "entrega_na_loja",
        );
        assert.equal(d.tipo, "arrependimento");
        return d;
      };
      const freteDe = async (devolucaoId) =>
        Number(
          await valorUnico(
            cliente,
            "SELECT valor_frete_ida FROM public.devolucoes WHERE id = $1",
            [devolucaoId],
          ),
        );
      const concluirComCondicao = async (devolucaoId, condicao) => {
        await ateRecebida(cliente, devolucaoId);
        const itemDevolvido = await valorUnico(
          cliente,
          "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
          [devolucaoId],
        );
        const r = await rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            devolucaoId,
            JSON.stringify([
              {
                item_id: itemDevolvido,
                condicao,
                reestocar: condicao === "nova",
              },
            ]),
          ],
        );
        assert.equal(r.status, "concluida");
      };

      // (a) A primeira devolução NÃO valeu (cancelada, recusada ou reprovada): a segunda, de 1 unidade, cobre só 1 de 2.
      await novoPedido(O_FRETE_CANCELADA, I_FRETE_CANCELADA);
      const aCancelada = await pedirUma(O_FRETE_CANCELADA, I_FRETE_CANCELADA);
      assert.equal(
        await freteDe(aCancelada.id),
        0,
        "1 de 2 unidades: sem frete",
      );
      const cancelou = await rpc(
        cliente,
        "SELECT public.cancelar_devolucao($1::uuid) AS r",
        [aCancelada.id],
      );
      assert.equal(cancelou.status, "cancelada");
      const bDepoisDaCancelada = await pedirUma(
        O_FRETE_CANCELADA,
        I_FRETE_CANCELADA,
      );
      assert.equal(
        await freteDe(bDepoisDaCancelada.id),
        0,
        "frete-ignora-o-estado-da-devolucao: a cancelada não cobriu nada, então a 2a (1 de 2 unidades) não leva o frete",
      );

      await novoPedido(O_FRETE_RECUSADA, I_FRETE_RECUSADA);
      const aRecusada = await pedirUma(O_FRETE_RECUSADA, I_FRETE_RECUSADA);
      await logar(cliente, U_ADMIN);
      const recusou = await rpc(
        cliente,
        "SELECT public.admin_devolucao_decidir($1::uuid, false, 'Fora do combinado com a loja') AS r",
        [aRecusada.id],
      );
      assert.equal(recusou.status, "recusada");
      const bDepoisDaRecusada = await pedirUma(
        O_FRETE_RECUSADA,
        I_FRETE_RECUSADA,
      );
      assert.equal(
        await freteDe(bDepoisDaRecusada.id),
        0,
        "frete-so-desconta-a-cancelada: a recusada não cobriu nada, então a 2a (1 de 2 unidades) não leva o frete",
      );

      await novoPedido(O_FRETE_REPROVADA, I_FRETE_REPROVADA);
      const aReprovada = await pedirUma(O_FRETE_REPROVADA, I_FRETE_REPROVADA);
      await ateRecebida(cliente, aReprovada.id);
      const reprovou = await rpc(
        cliente,
        "SELECT public.admin_devolucao_reprovar($1::uuid, 'Produto usado na inspecao') AS r",
        [aReprovada.id],
      );
      assert.equal(reprovou.status, "reprovada");
      const bDepoisDaReprovada = await pedirUma(
        O_FRETE_REPROVADA,
        I_FRETE_REPROVADA,
      );
      assert.equal(
        await freteDe(bDepoisDaReprovada.id),
        0,
        "frete-so-desconta-a-cancelada: a reprovada não cobriu nada, então a 2a (1 de 2 unidades) não leva o frete",
      );

      // (b) A primeira concluiu com o item "Não veio" (ausente): ele não voltou, então a 2a cobre só 1 de 2.
      await novoPedido(O_FRETE_AUSENTE, I_FRETE_AUSENTE);
      const aAusente = await pedirUma(O_FRETE_AUSENTE, I_FRETE_AUSENTE);
      await concluirComCondicao(aAusente.id, "ausente");
      const bDepoisDaAusente = await pedirUma(O_FRETE_AUSENTE, I_FRETE_AUSENTE);
      assert.equal(
        await freteDe(bDepoisDaAusente.id),
        0,
        "frete-conta-o-item-que-nao-veio: o item que não veio não voltou, então o pedido não voltou inteiro e o frete fica",
      );

      // (c) Controle da mesma conta: a primeira concluiu com o item "Nova" (voltou de verdade), a 2a completa as 2 unidades.
      await novoPedido(O_FRETE_NOVA, I_FRETE_NOVA);
      const aNova = await pedirUma(O_FRETE_NOVA, I_FRETE_NOVA);
      assert.equal(await freteDe(aNova.id), 0, "1 de 2 unidades: sem frete");
      await concluirComCondicao(aNova.id, "nova");
      const bDepoisDaNova = await pedirUma(O_FRETE_NOVA, I_FRETE_NOVA);
      assert.equal(
        await freteDe(bDepoisDaNova.id),
        20,
        "frete-so-olha-a-devolucao-corrente: a 1a (concluída, Nova) + a 2a cobrem as 2 unidades, então o frete de ida volta",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// Frete de ida e troca/vale (migration 20261658000000): troca e vale-troca não devolvem dinheiro, então não fazem o pedido "voltar
// inteiro". Pedido A R$ 100 + B R$ 100 + frete R$ 25: A concluída como troca (ou vale) e depois o reembolso de B NÃO leva o frete; A
// concluída com reembolso e depois o reembolso de B leva. A elegibilidade manda 'ja_reembolsada' (a conta do frete da tela) e segue
// contando a troca em 'ja_devolvida'/'disponivel' (a peça trocada não pode ser devolvida de novo). CONTROLE: com o rollback-manual da
// 20261658000000 (o corpo da 20261405400000) o caso da troca grava o frete (o defeito). MUTANTE_R1658=<nome> troca UM trecho do corpo
// vivo dentro da transação desfeita; a prova tem de cair.
const FRETE_REEMBOLSO_ARQ =
  "20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql";
const ELEGIBILIDADE_ASSINATURA = "public.devolucao_elegibilidade(uuid)";
async function mutarFreteReembolso(cliente, nome, assinatura, trecho, troca) {
  if (process.env.MUTANTE_R1658 !== nome) return;
  const ler = async () =>
    (
      await cliente.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
        assinatura,
      ])
    ).rows[0].d.replace(/\r/g, "");
  const original = await ler();
  assert.equal(
    original.split(trecho).length - 1,
    1,
    `mutante ${nome}: alvo unico`,
  );
  const alterado = original.replace(trecho, () => troca);
  assert.notEqual(alterado, original, "sabotagem nao aplicada");
  await cliente.query(alterado);
  assert.equal(
    await ler(),
    alterado,
    "o banco nao instalou exatamente o mutante",
  );
  console.log(`MUTANTE aplicado: ${nome}`);
}

const O_FR_TROCA = "3eeeeeee-0000-0000-0000-000000000051";
const O_FR_VALE = "3eeeeeee-0000-0000-0000-000000000052";
const O_FR_REEMBOLSO = "3eeeeeee-0000-0000-0000-000000000053";
const O_FR_CONTROLE = "3eeeeeee-0000-0000-0000-000000000054";
const O_FR_TUDO_TROCA = "3eeeeeee-0000-0000-0000-000000000055";
const itemA = (o) => `3fffffff-0000-0000-0000-0000000000${o.slice(-2)}`;
const itemB = (o) => `3fffffff-0000-0000-0000-0000000001${o.slice(-2)}`;

PROVAS.push({
  nome: "(frete de ida) troca e vale-troca não contam para o pedido voltar inteiro; só o reembolso conta",
  corpo: async (cliente) => {
    await cliente.query("BEGIN");
    try {
      await mutarFreteReembolso(
        cliente,
        "frete-conta-troca-e-vale",
        FRETE_ASSINATURA,
        FRETE_FILTRO,
        "AND (d.id = v_id OR d.status = 'concluida')",
      );
      await mutarFreteReembolso(
        cliente,
        "frete-regra-antiga",
        FRETE_ASSINATURA,
        FRETE_FILTRO,
        "AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
      );
      await mutarFreteReembolso(
        cliente,
        "elegibilidade-reembolsada-conta-a-troca",
        ELEGIBILIDADE_ASSINATURA,
        "AND d.status = 'concluida' AND d.resolucao_final = 'reembolso'",
        "AND d.status = 'concluida'",
      );
      await mutarFreteReembolso(
        cliente,
        "elegibilidade-ja-devolvida-sem-a-troca",
        ELEGIBILIDADE_ASSINATURA,
        "AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
        "AND d.status NOT IN ('recusada', 'cancelada', 'reprovada') AND d.resolucao_final IS DISTINCT FROM 'troca'",
      );

      // Troca e vale ligados (a prova não depende do que outra prova deixou na política).
      await cliente.query(
        "UPDATE public.politica_devolucao SET aceita_troca = true, aceita_vale = true WHERE id = 1",
      );

      // A R$ 100 + B R$ 100 (uma unidade cada) + frete R$ 25, pago pelo app e entregue há 2 dias: arrependimento.
      const novoPedido = async (pedidoId) => {
        await pedidoCustom(cliente, pedidoId, {
          userId: U_CLIENTE,
          total: 225,
          subtotal: 200,
          shipping: 25,
          paymentMethod: "online",
          paymentStatus: "pago",
          paidAt: new Date(),
          gateway: `ORD-FR1658-${pedidoId.slice(-2)}`,
          itemId: itemA(pedidoId),
          productId: P_CAMISA,
          nome: "Peça A",
          qtd: 1,
          preco: 100,
          entregueHaDias: 2,
        });
        await cliente.query(
          `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
           VALUES ($1, $2, $3, 'Peça B', 1, 100)`,
          [itemB(pedidoId), pedidoId, P_CAMISA],
        );
      };
      const pedir = async (pedidoId, itemId, resolucao) => {
        await logar(cliente, U_CLIENTE);
        const d = await solicitar(
          cliente,
          pedidoId,
          [{ order_item_id: itemId, quantidade: 1 }],
          "desisti",
          resolucao,
          "entrega_na_loja",
        );
        assert.equal(d.tipo, "arrependimento");
        return d;
      };
      const freteDe = async (devolucaoId) =>
        Number(
          await valorUnico(
            cliente,
            "SELECT valor_frete_ida FROM public.devolucoes WHERE id = $1",
            [devolucaoId],
          ),
        );
      const concluirComo = async (devolucaoId, resolucao) => {
        await ateRecebida(cliente, devolucaoId);
        const itemDevolvido = await valorUnico(
          cliente,
          "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
          [devolucaoId],
        );
        const r = await rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, $2, $3::jsonb, NULL, NULL, $4::jsonb) AS r",
          [
            devolucaoId,
            resolucao,
            JSON.stringify([
              { item_id: itemDevolvido, condicao: "nova", reestocar: false },
            ]),
            resolucao === "troca" ? ENTREGUE_NA_TROCA : null,
          ],
        );
        assert.equal(r.status, "concluida");
        assert.equal(
          await valorUnico(
            cliente,
            "SELECT resolucao_final FROM public.devolucoes WHERE id = $1",
            [devolucaoId],
          ),
          resolucao,
        );
      };
      const itensDaElegibilidade = async (pedidoId) => {
        await logar(cliente, U_CLIENTE);
        const e = await elegibilidade(cliente, pedidoId);
        return Object.fromEntries(
          e.itens.map((i) => [
            i.product_name,
            {
              ja_devolvida: i.ja_devolvida,
              ja_reembolsada: i.ja_reembolsada,
              disponivel: i.disponivel,
            },
          ]),
        );
      };

      // (a) A concluída como TROCA, depois o reembolso de B: o pedido não voltou inteiro em dinheiro, sem frete.
      await novoPedido(O_FR_TROCA);
      const aTroca = await pedir(O_FR_TROCA, itemA(O_FR_TROCA), "troca");
      await concluirComo(aTroca.id, "troca");
      assert.deepEqual(await itensDaElegibilidade(O_FR_TROCA), {
        "Peça A": { ja_devolvida: 1, ja_reembolsada: 0, disponivel: 0 },
        "Peça B": { ja_devolvida: 0, ja_reembolsada: 0, disponivel: 1 },
      });
      const bDepoisDaTroca = await pedir(
        O_FR_TROCA,
        itemB(O_FR_TROCA),
        "reembolso",
      );
      assert.equal(
        await freteDe(bDepoisDaTroca.id),
        0,
        "frete-conta-troca-e-vale: A trocada + B reembolsada não devolve o frete de ida",
      );

      // (b) O mesmo com VALE-TROCA.
      await novoPedido(O_FR_VALE);
      const aVale = await pedir(O_FR_VALE, itemA(O_FR_VALE), "vale");
      await concluirComo(aVale.id, "vale");
      assert.deepEqual(await itensDaElegibilidade(O_FR_VALE), {
        "Peça A": { ja_devolvida: 1, ja_reembolsada: 0, disponivel: 0 },
        "Peça B": { ja_devolvida: 0, ja_reembolsada: 0, disponivel: 1 },
      });
      const bDepoisDoVale = await pedir(
        O_FR_VALE,
        itemB(O_FR_VALE),
        "reembolso",
      );
      assert.equal(
        await freteDe(bDepoisDoVale.id),
        0,
        "frete-conta-troca-e-vale: A em vale-troca + B reembolsada não devolve o frete de ida",
      );

      // (c) Controle da mesma conta: A concluída com REEMBOLSO, depois o reembolso de B: o pedido voltou inteiro, o frete volta.
      await novoPedido(O_FR_REEMBOLSO);
      const aReembolso = await pedir(
        O_FR_REEMBOLSO,
        itemA(O_FR_REEMBOLSO),
        "reembolso",
      );
      assert.equal(await freteDe(aReembolso.id), 0, "1 de 2 peças: sem frete");
      await concluirComo(aReembolso.id, "reembolso");
      assert.deepEqual(await itensDaElegibilidade(O_FR_REEMBOLSO), {
        "Peça A": { ja_devolvida: 1, ja_reembolsada: 1, disponivel: 0 },
        "Peça B": { ja_devolvida: 0, ja_reembolsada: 0, disponivel: 1 },
      });
      const bDepoisDoReembolso = await pedir(
        O_FR_REEMBOLSO,
        itemB(O_FR_REEMBOLSO),
        "reembolso",
      );
      assert.equal(
        await freteDe(bDepoisDoReembolso.id),
        25,
        "A reembolsada + B reembolsada: o pedido voltou inteiro em dinheiro, o frete de ida volta",
      );

      // (d) A devolução ATUAL conta sozinha (mesmo pedida como troca): o pedido inteiro numa devolução só leva o frete, como antes.
      await novoPedido(O_FR_TUDO_TROCA);
      await logar(cliente, U_CLIENTE);
      const inteira = await solicitar(
        cliente,
        O_FR_TUDO_TROCA,
        [
          { order_item_id: itemA(O_FR_TUDO_TROCA), quantidade: 1 },
          { order_item_id: itemB(O_FR_TUDO_TROCA), quantidade: 1 },
        ],
        "desisti",
        "reembolso",
        "entrega_na_loja",
      );
      assert.equal(await freteDe(inteira.id), 25);

      // CONTROLE: com o corpo da 20261405400000 (o rollback-manual desta) o caso (a) grava o frete: a prova enxerga o defeito.
      await cliente.query("SAVEPOINT controle_1658");
      await require("./o-prazo-de-troca-posterior.cjs").desfazerPrazoDeTrocaNaTransacao(
        cliente,
      );
      await cliente.query(
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho literal do rollback-manual do repositório
        fs.readFileSync(
          path.join(
            __dirname,
            "..",
            "..",
            "supabase",
            "migrations",
            `rollback-manual-${FRETE_REEMBOLSO_ARQ}`,
          ),
          "utf8",
        ),
      );
      await novoPedido(O_FR_CONTROLE);
      const aControle = await pedir(
        O_FR_CONTROLE,
        itemA(O_FR_CONTROLE),
        "troca",
      );
      await concluirComo(aControle.id, "troca");
      const bControle = await pedir(
        O_FR_CONTROLE,
        itemB(O_FR_CONTROLE),
        "reembolso",
      );
      assert.equal(
        await freteDe(bControle.id),
        25,
        "CONTROLE: com o corpo antigo a troca conta e o frete de ida volta (o defeito)",
      );
      await logar(cliente, U_CLIENTE);
      const eControle = await elegibilidade(cliente, O_FR_CONTROLE);
      assert.ok(
        eControle.itens.every((i) => !("ja_reembolsada" in i)),
        "CONTROLE: o corpo antigo da elegibilidade não manda ja_reembolsada",
      );
      await cliente.query("ROLLBACK TO SAVEPOINT controle_1658");
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// Valor dos itens com cupom (migration 20261405400000, corpo vivo de solicitar_devolucao): o valor da LINHA devolvida é o proporcional
// ACUMULADO depois da devolução menos o de antes, arredondado uma vez; a soma das devoluções de uma linha (juntas ou separadas) fecha o
// total da linha. Antes, o preço de UMA unidade era arredondado e multiplicado: 3 x 50,00 com cupom de 2,00 devolvia 147,99 de 148,00.
// MUTANTE_R214=<nome> troca UM trecho desse corpo dentro da transação desfeita (alvo único, instalação conferida); a prova tem de cair.
const VALOR_ASSINATURA =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
const VALOR_CONTA_NOVA =
  "      + round(v_oi.price * v_cupom_num * (v_ja + v_qtd) / v_cupom_den, 2)\n      - round(v_oi.price * v_cupom_num * v_ja / v_cupom_den, 2);";
async function mutarValor(cliente, nome, trecho, troca) {
  if (process.env.MUTANTE_R214 !== nome) return;
  const ler = async () =>
    (
      await cliente.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
        VALOR_ASSINATURA,
      ])
    ).rows[0].d.replace(/\r/g, "");
  const original = await ler();
  assert.equal(
    original.split(trecho).length - 1,
    1,
    `mutante ${nome}: alvo unico`,
  );
  const alterado = original.replace(trecho, () => troca);
  assert.notEqual(alterado, original, "sabotagem nao aplicada");
  await cliente.query(alterado);
  assert.equal(
    await ler(),
    alterado,
    "o banco nao instalou exatamente o mutante",
  );
  console.log(`MUTANTE aplicado: ${nome}`);
}

// Referência INDEPENDENTE do Postgres: o proporcional acumulado em centavos inteiros (BigInt), meio centavo para cima, como o round() do numeric.
// preço, subtotal e desconto chegam em REAIS com 2 casas (como a fixture); n é o total de unidades da linha já devolvidas.
const emCentavos = (reais) => BigInt(Math.round(reais * 100));
function acumuladoEmCentavos(preco, subtotal, desconto, n) {
  const den = emCentavos(subtotal);
  const num = emCentavos(subtotal) - emCentavos(desconto);
  const a = emCentavos(preco) * num * BigInt(n);
  return Number((2n * a + den) / (2n * den));
}
const parteDaDevolucao = (preco, subtotal, desconto, antes, agora) =>
  (acumuladoEmCentavos(preco, subtotal, desconto, antes + agora) -
    acumuladoEmCentavos(preco, subtotal, desconto, antes)) /
  100;

const O_R214_1 = "3eeeeeee-0000-0000-0000-000000000040";
const O_R214_2 = "3eeeeeee-0000-0000-0000-000000000041";
const O_R214_3 = "3eeeeeee-0000-0000-0000-000000000042";
const O_R214_SEPARADAS = "3eeeeeee-0000-0000-0000-000000000043";
const O_R214_FRETE = "3eeeeeee-0000-0000-0000-000000000044";
const O_R214_SEM_CUPOM = "3eeeeeee-0000-0000-0000-000000000045";
const O_R214_SETE = "3eeeeeee-0000-0000-0000-000000000046";
const O_R214_AUSENTE = "3eeeeeee-0000-0000-0000-000000000047";
const O_R214_TETO = "3eeeeeee-0000-0000-0000-000000000048";
const O_R214_SUBTOTAL_ZERO = "3eeeeeee-0000-0000-0000-000000000049";
const O_R214_PARCIAL = "3eeeeeee-0000-0000-0000-00000000004a";
const I_R214_1 = "3fffffff-0000-0000-0000-000000000040";
const I_R214_2 = "3fffffff-0000-0000-0000-000000000041";
const I_R214_3 = "3fffffff-0000-0000-0000-000000000042";
const I_R214_SEPARADAS = "3fffffff-0000-0000-0000-000000000043";
const I_R214_FRETE = "3fffffff-0000-0000-0000-000000000044";
const I_R214_SEM_CUPOM = "3fffffff-0000-0000-0000-000000000045";
const I_R214_SETE = "3fffffff-0000-0000-0000-000000000046";
const I_R214_AUSENTE = "3fffffff-0000-0000-0000-000000000047";
const I_R214_TETO = "3fffffff-0000-0000-0000-000000000048";
const I_R214_SUBTOTAL_ZERO = "3fffffff-0000-0000-0000-000000000049";
const I_R214_PARCIAL = "3fffffff-0000-0000-0000-00000000004a";

PROVAS.push({
  nome: "(valor dos itens com cupom) a devolução integral fecha o que foi pago, junta ou em partes; sem cupom nada muda",
  corpo: async (cliente) => {
    await cliente.query("BEGIN");
    try {
      await mutarValor(
        cliente,
        "valor-por-unidade-arredondada",
        VALOR_CONTA_NOVA,
        "      + round(v_qtd * v_valor_unit, 2);",
      );
      await mutarValor(
        cliente,
        "sem-o-acumulado-de-antes",
        VALOR_CONTA_NOVA,
        "      + round(v_oi.price * v_cupom_num * (v_ja + v_qtd) / v_cupom_den, 2);",
      );
      await mutarValor(
        cliente,
        "o-que-nao-veio-conta-como-ja-devolvido",
        "AND di.condicao IS DISTINCT FROM 'ausente';\n    IF v_qtd IS NULL",
        "AND true;\n    IF v_qtd IS NULL",
      );
      await mutarValor(
        cliente,
        "fracao-sem-o-cupom",
        "    v_cupom_num := GREATEST(LEAST(v_o.subtotal - COALESCE(v_o.discount, 0), v_o.subtotal), 0);",
        "    v_cupom_num := v_o.subtotal;",
      );

      const novoPedido = async (pedidoId, itemId, o) => {
        await pedidoCustom(cliente, pedidoId, {
          userId: U_CLIENTE,
          total: o.total,
          subtotal: o.subtotal,
          discount: o.discount ?? 0,
          shipping: o.shipping ?? 0,
          paymentMethod: "online",
          paymentStatus: "pago",
          paidAt: new Date(),
          gateway: `ORD-R214-${pedidoId.slice(-2)}`,
          itemId,
          productId: P_CAMISA,
          qtd: o.qtd,
          preco: o.preco,
          entregueHaDias: 2,
        });
      };
      const pedir = async (pedidoId, itemId, quantidade) => {
        await logar(cliente, U_CLIENTE);
        return solicitar(
          cliente,
          pedidoId,
          [{ order_item_id: itemId, quantidade }],
          "desisti",
          "reembolso",
          "entrega_na_loja",
        );
      };
      const valorItensDe = async (devolucaoId) =>
        Number(
          await valorUnico(
            cliente,
            "SELECT valor_itens FROM public.devolucoes WHERE id = $1",
            [devolucaoId],
          ),
        );
      // Conclui pelo caminho do dono: valor DEFAULT (o que a tela sugere e envia), item voltando com a condição dada.
      const concluir = async (devolucaoId, condicao = "nova") => {
        await ateRecebida(cliente, devolucaoId);
        const itemDevolvido = await valorUnico(
          cliente,
          "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
          [devolucaoId],
        );
        const r = await rpc(
          cliente,
          "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
          [
            devolucaoId,
            JSON.stringify([
              {
                item_id: itemDevolvido,
                condicao,
                reestocar: condicao === "nova",
              },
            ]),
          ],
        );
        assert.equal(r.status, "concluida");
        return Number(r.valor_reembolso);
      };
      const saldoDe = async (pedidoId) =>
        Number(
          await valorUnico(
            cliente,
            "SELECT public.pedido__saldo_a_estornar($1::uuid)",
            [pedidoId],
          ),
        );

      // (1) O caso do defeito: 3 x 50,00, cupom de 2,00, sem frete: o cliente pagou 148,00. 1, 2 e 3 unidades de UMA vez (um pedido para cada).
      const cupomDe2 = {
        total: 148,
        subtotal: 150,
        discount: 2,
        qtd: 3,
        preco: 50,
      };
      const integral = [
        { pedidoId: O_R214_1, itemId: I_R214_1, unidades: 1, esperado: 49.33 },
        { pedidoId: O_R214_2, itemId: I_R214_2, unidades: 2, esperado: 98.67 },
        { pedidoId: O_R214_3, itemId: I_R214_3, unidades: 3, esperado: 148 },
      ];
      for (const { pedidoId, itemId, unidades, esperado } of integral) {
        await novoPedido(pedidoId, itemId, cupomDe2);
        const d = await pedir(pedidoId, itemId, unidades);
        assert.equal(
          await valorItensDe(d.id),
          esperado,
          `${unidades} unidade(s) de 3 x 50,00 com cupom de 2,00: ${esperado} (por unidade arredondada dava 49,33 / 98,66 / 147,99)`,
        );
        assert.equal(
          esperado,
          parteDaDevolucao(50, 150, 2, 0, unidades),
          "a referência em centavos inteiros concorda com o número acima",
        );
        assert.equal(
          Number(
            await valorUnico(
              cliente,
              "SELECT valor_unitario FROM public.devolucao_itens WHERE devolucao_id = $1",
              [d.id],
            ),
          ),
          49.33,
          "o valor por unidade gravado no item não muda (quem lê quantidade x valor_unitario continua vendo o mesmo)",
        );
        if (unidades === 3) {
          // A integral concluída pelo valor que a tela sugere (o do servidor): devolve TUDO o que foi pago e o saldo zera.
          assert.equal(
            await concluir(d.id),
            148,
            "a devolução integral devolve os 148,00 pagos, nem 1 centavo a menos",
          );
          assert.equal(
            await saldoDe(pedidoId),
            0,
            "depois da integral não sobra centavo para sempre no pedido",
          );
        }
      }

      // (2) As mesmas 3 unidades em TRÊS devoluções de 1 (cada uma concluída antes da próxima): a soma fecha 148,00, e cada parte é a do acumulado.
      await novoPedido(O_R214_SEPARADAS, I_R214_SEPARADAS, cupomDe2);
      const partes = [];
      for (let antes = 0; antes < 3; antes += 1) {
        const d = await pedir(O_R214_SEPARADAS, I_R214_SEPARADAS, 1);
        const parte = await valorItensDe(d.id);
        assert.equal(
          parte,
          parteDaDevolucao(50, 150, 2, antes, 1),
          `devolução ${antes + 1} de 3 (1 unidade cada)`,
        );
        partes.push(parte);
        await concluir(d.id);
      }
      assert.deepEqual(partes, [49.33, 49.34, 49.33]);
      assert.equal(
        Math.round(partes.reduce((s, v) => s + v, 0) * 100),
        14800,
        "três devoluções separadas somam os 148,00 pagos",
      );
      assert.equal(await saldoDe(O_R214_SEPARADAS), 0);

      // (3) Com frete de ida: 3 x 50,00, cupom de 2,00, frete de 10,00 (pago 158,00). A integral é arrependimento: itens 148,00 + frete 10,00.
      await novoPedido(O_R214_FRETE, I_R214_FRETE, {
        ...cupomDe2,
        shipping: 10,
        total: 158,
      });
      const comFrete = await pedir(O_R214_FRETE, I_R214_FRETE, 3);
      assert.equal(await valorItensDe(comFrete.id), 148);
      assert.equal(
        await concluir(comFrete.id),
        158,
        "itens com cupom + frete de ida = exatamente o que foi pago",
      );
      assert.equal(await saldoDe(O_R214_FRETE), 0);

      // (4) Sem cupom: idêntico ao de antes (preço x quantidade, cada devolução).
      await novoPedido(O_R214_SEM_CUPOM, I_R214_SEM_CUPOM, {
        total: 99.99,
        subtotal: 99.99,
        qtd: 3,
        preco: 33.33,
      });
      const semCupom = await pedir(O_R214_SEM_CUPOM, I_R214_SEM_CUPOM, 2);
      assert.equal(await valorItensDe(semCupom.id), 66.66);
      await concluir(semCupom.id);
      const restoSemCupom = await pedir(O_R214_SEM_CUPOM, I_R214_SEM_CUPOM, 1);
      assert.equal(await valorItensDe(restoSemCupom.id), 33.33);

      // (5) Sete unidades de 10,01 com cupom de 3,33 (nada redondo), devolvidas em 2 + 3 + 2: cada parte é a da referência, a soma é o total da linha.
      const sete = {
        total: 66.74,
        subtotal: 70.07,
        discount: 3.33,
        qtd: 7,
        preco: 10.01,
      };
      await novoPedido(O_R214_SETE, I_R214_SETE, sete);
      let acumulado = 0;
      let soma = 0;
      for (const lote of [2, 3, 2]) {
        const d = await pedir(O_R214_SETE, I_R214_SETE, lote);
        const parte = await valorItensDe(d.id);
        assert.equal(
          parte,
          parteDaDevolucao(10.01, 70.07, 3.33, acumulado, lote),
          `7 x 10,01 com cupom de 3,33: devolução de ${lote} depois de ${acumulado}`,
        );
        soma += Math.round(parte * 100);
        acumulado += lote;
        await concluir(d.id);
      }
      assert.equal(
        soma,
        6674,
        "2 + 3 + 2 unidades somam os 66,74 que a linha custou",
      );
      assert.equal(await saldoDe(O_R214_SETE), 0);

      // (6) O item que "não veio" não conta como já devolvido: a devolução seguinte da mesma unidade vale como a PRIMEIRA (49,33), não como a segunda.
      await novoPedido(O_R214_AUSENTE, I_R214_AUSENTE, cupomDe2);
      const aAusente = await pedir(O_R214_AUSENTE, I_R214_AUSENTE, 1);
      assert.equal(await valorItensDe(aAusente.id), 49.33);
      await concluir(aAusente.id, "ausente");
      const denovo = await pedir(O_R214_AUSENTE, I_R214_AUSENTE, 1);
      assert.equal(
        await valorItensDe(denovo.id),
        49.33,
        "a unidade que não veio volta a valer como a primeira devolvida",
      );

      // (7) O teto continua: dado antigo com itens que somam MAIS que o subtotal do pedido (3 x 50 = 150 contra subtotal 100) trava em 100,00.
      await novoPedido(O_R214_TETO, I_R214_TETO, {
        total: 100,
        subtotal: 100,
        qtd: 3,
        preco: 50,
      });
      const noTeto = await pedir(O_R214_TETO, I_R214_TETO, 3);
      assert.equal(
        await valorItensDe(noTeto.id),
        100,
        "o teto do que o pedido cobrou pelos itens segue valendo",
      );

      // (8) Dado antigo com subtotal 0 (fração 1, sem rateio): a conta dá 40,00, mas o teto (subtotal - desconto = 0) zera, igual ao corpo de antes.
      await novoPedido(O_R214_SUBTOTAL_ZERO, I_R214_SUBTOTAL_ZERO, {
        total: 40,
        subtotal: 0,
        qtd: 2,
        preco: 20,
      });
      const semSubtotal = await pedir(
        O_R214_SUBTOTAL_ZERO,
        I_R214_SUBTOTAL_ZERO,
        2,
      );
      assert.equal(
        await valorItensDe(semSubtotal.id),
        0,
        "subtotal 0 (dado legado): o teto do que o pedido cobrou pelos itens zera, como antes; sem erro de divisão por zero",
      );

      // (9) Devolução PARCIAL com cupom continua proporcional (1 de 2 unidades de 100,00 com cupom de 100,00 = 50,00, o caso (A) de cima).
      await novoPedido(O_R214_PARCIAL, I_R214_PARCIAL, {
        total: 120,
        subtotal: 200,
        discount: 100,
        shipping: 20,
        qtd: 2,
        preco: 100,
      });
      const parcial = await pedir(O_R214_PARCIAL, I_R214_PARCIAL, 1);
      assert.equal(await valorItensDe(parcial.id), 50);
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

async function prepararConclusao(
  cliente,
  sufixo,
  { manual = false, reestocar = true } = {},
) {
  const pedidoId = `3eeeeeee-0000-0000-0000-0000000000${sufixo}`;
  const itemId = `3fffffff-0000-0000-0000-0000000000${sufixo}`;
  await pedidoCustom(cliente, pedidoId, {
    userId: U_CLIENTE,
    total: 47.25,
    subtotal: 47.25,
    paymentMethod: manual ? "cash" : "online",
    paymentStatus: manual ? "recebido_na_entrega" : "pago",
    paidAt: manual ? null : new Date(),
    recebidoEm: manual ? new Date() : null,
    gateway: manual ? null : `ORD-CONCLUSAO-${sufixo}`,
    itemId,
    productId: P_CAMISA,
    qtd: 1,
    preco: 47.25,
    entregueHaDias: 2,
  });
  await logar(cliente, U_CLIENTE);
  const d = await solicitar(
    cliente,
    pedidoId,
    [{ order_item_id: itemId, quantidade: 1 }],
    "desisti",
    "reembolso",
    "entrega_na_loja",
  );
  await ateRecebida(cliente, d.id);
  const item = await valorUnico(
    cliente,
    "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
    [d.id],
  );
  return {
    pedidoId,
    devolucaoId: d.id,
    concluir: (valor = null) =>
      rpc(
        cliente,
        "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb, $3::numeric) AS r",
        [
          d.id,
          JSON.stringify([{ item_id: item, condicao: "nova", reestocar }]),
          valor,
        ],
      ),
  };
}

async function fotoConclusao(cliente, devolucaoId) {
  const {
    rows: [foto],
  } = await cliente.query(
    `SELECT o.status AS pedido_status, o.payment_status, p.estoque,
            to_jsonb(d) AS devolucao, to_jsonb(i) AS item,
            (SELECT count(*)::int FROM public.order_refunds r WHERE r.order_id = o.id) AS estornos
       FROM public.devolucoes d
       JOIN public.marketplace_orders o ON o.id = d.order_id
       JOIN public.devolucao_itens i ON i.devolucao_id = d.id
       JOIN public.produtos p ON p.id = i.product_id
      WHERE d.id = $1`,
    [devolucaoId],
  );
  return foto;
}

PROVAS.push({
  nome: "conclusão recusa pagamento que virou NULL depois do recebimento",
  corpo: async (cliente) => {
    const { pedidoId, devolucaoId, concluir } = await prepararConclusao(
      cliente,
      "4b",
    );
    // A solicitação só foi possível enquanto havia pagamento. Na conclusão,
    // NULL não pode passar pela guarda: NULL NOT IN (...) não é verdadeiro.
    await cliente.query(
      "UPDATE public.marketplace_orders SET payment_status = NULL WHERE id = $1",
      [pedidoId],
    );
    const antes = await fotoConclusao(cliente, devolucaoId);
    assert.equal(antes.pedido_status, "delivered");
    assert.equal(antes.payment_status, null);
    assert.equal(antes.devolucao.status, "recebida");
    assert.equal(antes.estornos, 0);

    await assert.rejects(() => concluir(), {
      code: "22023",
      message: /não tem pagamento registrado para devolver/,
    });
    assert.deepStrictEqual(await fotoConclusao(cliente, devolucaoId), antes);
  },
});

PROVAS.push({
  nome: "reembolso manual de R$ 0,004 arredonda a zero e desfaz o reestoque",
  corpo: async (cliente) => {
    const { devolucaoId, concluir } = await prepararConclusao(cliente, "4c", {
      manual: true,
    });
    const antes = await fotoConclusao(cliente, devolucaoId);
    assert.equal(antes.devolucao.status, "recebida");
    assert.equal(antes.item.reestocado_em, null);
    assert.equal(antes.estornos, 0);

    // No caminho manual não há INSERT no ledger cuja própria CHECK rejeite zero.
    await assert.rejects(() => concluir("0.004"), {
      code: "22023",
      message: /Informe o valor do reembolso/,
    });
    assert.deepStrictEqual(await fotoConclusao(cliente, devolucaoId), antes);
  },
});

PROVAS.push({
  nome: "180 dias exatos abrem estorno; um segundo a mais vira reembolso manual",
  corpo: async (cliente) => {
    await cliente.query("BEGIN");
    try {
      // now() é fixo na transação; UTC evita que a subtração de dias
      // atravesse uma mudança de fuso e fuja dos 180 dias exatos.
      await cliente.query("SET LOCAL TIME ZONE 'UTC'");
      for (const [sufixo, segundosAlem, manual] of [
        ["4d", 0, false],
        ["4e", 1, true],
      ]) {
        const { pedidoId, devolucaoId, concluir } = await prepararConclusao(
          cliente,
          sufixo,
          { reestocar: false },
        );
        const {
          rows: [idade],
        } = await cliente.query(
          `UPDATE public.marketplace_orders
              SET paid_at = now() - interval '180 days' - $2::int * interval '1 second'
            WHERE id = $1
            RETURNING EXTRACT(EPOCH FROM now() - paid_at) = $3::int AS exata`,
          [pedidoId, segundosAlem, 15_552_000 + segundosAlem],
        );
        assert.equal(
          idade.exata,
          true,
          "a idade do pagamento precisa ser exata",
        );

        const resultado = await concluir();
        assert.equal(
          resultado.reembolso_manual,
          manual,
          `180 dias + ${segundosAlem}s`,
        );
        const {
          rows: [gravada],
        } = await cliente.query(
          `SELECT status, valor_reembolso::text AS valor_reembolso,
                  reembolso_manual, refund_id
             FROM public.devolucoes WHERE id = $1`,
          [devolucaoId],
        );
        assert.deepStrictEqual(gravada, {
          status: "concluida",
          valor_reembolso: "47.25",
          reembolso_manual: manual,
          refund_id: resultado.refund_id,
        });
        const { rows: estornos } = await cliente.query(
          "SELECT id, amount::text AS amount, status FROM public.order_refunds WHERE order_id = $1",
          [pedidoId],
        );
        if (manual) {
          assert.equal(resultado.refund_id, null);
          assert.deepStrictEqual(estornos, []);
        } else {
          assert.ok(resultado.refund_id);
          assert.deepStrictEqual(estornos, [
            { id: resultado.refund_id, amount: "47.25", status: "solicitado" },
          ]);
        }
      }
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

async function main() {
  const url = lerDatabaseUrlEfemera();
  const cliente = new Client({ connectionString: url });
  try {
    await cliente.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }

  const linhas = [];
  try {
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo(cliente);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        console.error(`  FALHOU ${nome}`);
        console.error(`    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
        anexarAoSummary(
          "Prova viva das devoluções (rpc-ci)",
          linhas.join("\n"),
        );
        falhar(
          "FALHOU",
          "Uma regra da devolução foi quebrada — ver acima qual.",
        );
      }
    }
  } finally {
    await cliente.end().catch(() => {});
  }

  console.log(
    `\n[devolucoes] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
  anexarAoSummary(
    "Prova viva das devoluções (rpc-ci)",
    `${linhas.join("\n")}\n\n**${PROVAS.length}/${PROVAS.length} provas** contra as migrations aplicadas do zero.`,
  );
}

main();
