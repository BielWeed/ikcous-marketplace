"use strict";

/**
 * Prova VIVA da migration 20261683000000 (a troca baixa do estoque a peca entregue), no Postgres EFEMERO do CI, num clone descartavel
 * (rodar-isolado.cjs): o CI ja aplicou a fila inteira, entao o clone chega com ela no ar.
 *
 *  O DEFEITO     concluir uma devolucao como TROCA nao tirava do estoque a peca que a loja entregou: o tamanho G seguia "1 em estoque"
 *                depois de sair da loja na mao da cliente, e a proxima compra de G vendia o que nao existe. Sem a linha da peca entregue,
 *                o custo dela nao entrava no Financeiro nem no ranking de lucro.
 *  A CORRECAO    (1) M->G com G=1: G zera, a linha da peca entregue fica gravada (custo e preco da hora) e a compra seguinte de G recusa;
 *                (2) G=0: recusa "Nao ha 1 unidade(s) de ..." e NADA muda (nem a peca que voltou); (3) a segunda conclusao recusa sem
 *                baixar de novo; (4) troca sem peca, peca incompleta, produto excluido ou desligado, tamanho desligado ou de outro produto e
 *                produto com grade sem tamanho: recusa com o motivo, sem escrever; (5) reembolso e vale IGNORAM p_entregues; (6) a porta com
 *                origem repassa p_entregues; (7) a mesma peca repetida soma numa linha; (8) cancelar o pedido depois da troca NAO devolve a
 *                peca entregue; (9) ranking, grafico e DRE contam a peca entregue igual (mesmo produto, outro produto, peca que voltou
 *                danificada); (10) troca antiga, sem linha, conta igual antes e depois da migration; (11) RLS: so o admin atual le, ninguem
 *                escreve direto.
 *  CORRIDA       compra x conclusao em DUAS CONEXOES com COMMIT: a compra tranca a variacao G e depois o produto (a ordem da compra, em
 *                dois passos, como em a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-viva.cjs); a conclusao espera e termina,
 *                sem 40P01. CONTROLE: com a peca entregue FORA das travas (mutante so na transacao da conclusao) o banco derruba uma das
 *                duas com 40P01 — a prova enxerga o defeito que a ordem global evita.
 *  MIGRATION     fichas 236a/236b nos dois estados; as fichas antigas que aceitam esta como sucessora dao o mesmo resultado nos dois
 *                corpos; o rollback devolve os quatro corpos byte a byte (assinaturas e EXECUTE de antes) e RECUSA com peca entregue
 *                gravada; reaplicar (LF, de novo e em CRLF) da o mesmo estado; o pre-voo recusa corpo estranho sem escrever nada.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos montados de literais deste arquivo (migrations e consultas do repositorio), nunca entrada de rede. */

/* eslint-disable security/detect-object-injection --
 * Os indices vem de listas fechadas deste arquivo (assinaturas, nomes de fichas, tamanhos dos fixtures), nunca de entrada de rede. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");
const T = require("./a-troca-baixa-a-peca-entregue-posterior.cjs");

const RAIZ = path.join(__dirname, "..", "..");
const lerArquivo = (...partes) =>
  fs.readFileSync(path.join(RAIZ, ...partes), "utf8");
const NOME = "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql";
const MIGRATION = lerArquivo("supabase", "migrations", NOME);
const ROLLBACK = lerArquivo(
  "supabase",
  "migrations",
  `rollback-manual-${NOME}`,
);
const ficha = (n) =>
  lerArquivo("scripts", "publicacao", "consultas", `${n}.sql`);
const A = ficha(
  "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
);
const B = ficha(
  "236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente",
);
// As fichas antigas que conferem uma das quatro funcoes: aceitam esta como sucessora (o mesmo resultado nos dois corpos).
const ANCESTRAIS = [
  "8e-conferir-92-a-202-aplicado",
  "17a-conferir-estoque-do-painel-aplicado",
  "35a-conferir-lucro-so-com-custo-aplicado",
  "43a-conferir-reembolso-em-duvida-aplicado",
  "45a-conferir-custo-do-dia-aplicado",
  "48a-conferir-lucro-com-desconto-aplicado",
  "53a-conferir-faturamento-potencial-aplicado",
  "54a-conferir-lucro-do-estoque-aplicado",
  "67a-conferir-reembolso-manual-reserva-aplicado",
  "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado",
  "110a-conferir-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-aplicado",
  "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado",
  "135a-conferir-o-ranking-de-lucro-desconta-a-devolucao-aplicado",
  "146a-conferir-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-aplicado",
  "147a-conferir-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-aplicado",
  "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado",
  "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado",
  "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
  "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado",
  "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
  "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
  "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
  "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado",
].map((n) => [n, ficha(n)]);
// Os corpos de antes (md5 do corpo VIVO sem CR). O teste Deno da migration confere o rollback byte a byte contra os arquivos das
// antecessoras; aqui se confere que o banco ficou com eles.
const ANTES = [
  [T.CONCLUIR_ANTES, T.HASH_CONCLUIR_1659],
  [
    "public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)",
    T.HASH_ORIGEM_1675,
  ],
  ["public.fin_dre(date,date)", T.HASH_DRE_1675],
  ["public.get_admin_analytics_v2(integer)", T.HASH_ANALYTICS_1678],
];
const DESTA = [
  [T.CONCLUIR_DESTA, T.HASH_CONCLUIR_DESTA],
  [
    "public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)",
    T.HASH_ORIGEM_DESTA,
  ],
  ["public.fin_dre(date,date)", T.HASH_DRE_DESTA],
  ["public.get_admin_analytics_v2(integer)", T.HASH_ANALYTICS_DESTA],
];

const ADMIN = "7e7e1683-0000-4000-8000-0000000000a1";
const CLIENTE = "7e7e1683-0000-4000-8000-0000000000c1";
const JWT = (uid, papel) =>
  JSON.stringify({
    sub: uid,
    role: "authenticated",
    app_metadata: papel ? { role: papel } : {},
  });
const PRECO = 100;
const CUSTO = 40;
const FRETE = 20;

let C; // conexao principal (as provas em BEGIN/ROLLBACK)
const q = (sql, params) => C.query(sql, params);
const um = async (sql, params) => (await q(sql, params)).rows[0]?.r;

/** Roda `sql` no papel pedido sem derrubar a transacao: {linhas} ou {erro, codigo}. */
async function como(papel, uid, sql, params = []) {
  await q("SAVEPOINT tentativa");
  try {
    await q(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [uid ?? "", uid ? JWT(uid, uid === ADMIN ? "admin" : null) : ""],
    );
    if (papel) await q(`SET LOCAL ROLE ${papel}`);
    const linhas = (await q(sql, params)).rows;
    await q("RESET ROLE");
    await q("RELEASE SAVEPOINT tentativa");
    return { linhas };
  } catch (e) {
    await q("ROLLBACK TO SAVEPOINT tentativa");
    await q("RESET ROLE");
    return { erro: e.message, codigo: e.code };
  }
}
const comoAdmin = (sql, params) => como("authenticated", ADMIN, sql, params);

/** A conclusao pelo painel (PostgREST: authenticated + JWT do admin). `entregues` cru (string) vai como esta. */
function concluir(dev, resolucao, itens, entregues, { origem = false } = {}) {
  const ent =
    entregues === undefined || entregues === null
      ? null
      : typeof entregues === "string"
        ? entregues
        : JSON.stringify(entregues);
  return comoAdmin(
    origem
      ? "SELECT public.admin_devolucao_concluir_com_origem($1::uuid, $2, $3::jsonb, NULL, NULL, NULL, $4::jsonb) AS r"
      : "SELECT public.admin_devolucao_concluir($1::uuid, $2, $3::jsonb, NULL, NULL, $4::jsonb) AS r",
    [dev, resolucao, JSON.stringify(itens), ent],
  );
}

/** Tudo o que uma conclusao recusada nao pode tocar. */
async function foto() {
  return um(`SELECT md5(COALESCE(string_agg(t, '|' ORDER BY t), '')) AS r FROM (
    SELECT 'p' || p::text AS t FROM public.produtos p
    UNION ALL SELECT 'v' || v::text FROM public.product_variants v
    UNION ALL SELECT 'd' || d::text FROM public.devolucoes d
    UNION ALL SELECT 'i' || i::text FROM public.devolucao_itens i
    UNION ALL SELECT 'e' || e::text FROM public.devolucao_eventos e
    UNION ALL SELECT 'x' || x::text FROM public.devolucao_itens_entregues x
    UNION ALL SELECT 'r' || r::text FROM public.order_refunds r
    UNION ALL SELECT 'o' || o::text FROM public.marketplace_orders o) z`);
}

const estoqueVar = (v) =>
  um("SELECT stock_increment AS r FROM public.product_variants WHERE id = $1", [
    v,
  ]);
const estoqueProd = (p) =>
  um("SELECT estoque AS r FROM public.produtos WHERE id = $1", [p]);
const linhasEntregues = async (dev) =>
  (
    await q(
      `SELECT product_id, variant_id, quantidade, custo_unitario::float8 AS custo, preco_unitario::float8 AS preco
         FROM public.devolucao_itens_entregues WHERE devolucao_id = $1 ORDER BY product_id, variant_id NULLS FIRST`,
      [dev],
    )
  ).rows;

// ---------------------------------------------------------------------------------------------------------------------------------
// Fixtures (sempre dentro da transacao da prova, salvo a corrida)
// ---------------------------------------------------------------------------------------------------------------------------------
async function semearPessoas() {
  for (const [id, papel, meta] of [
    [ADMIN, "admin", '{"role":"admin"}'],
    [CLIENTE, "customer", "{}"],
  ]) {
    await q(
      `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@r1683.fixture.invalid', $2::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [id, meta],
    );
    await q(
      `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa ficticia R1683', $2)
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
      [id, papel],
    );
  }
}

/** Produto ficticio; `grade` = {M: estoque, G: estoque} (variacoes ligadas, salvo `desligadas`). */
async function produto({
  nome = "Blusa ficticia R1683",
  preco = PRECO,
  custo = CUSTO,
  estoque = 0,
  grade = {},
  desligadas = [],
} = {}) {
  const id = crypto.randomUUID();
  await q(
    `INSERT INTO public.produtos (id, nome, preco_venda, custo, estoque, ativo, frete_gratis)
     VALUES ($1, $2, $3, $4, $5, true, false)`,
    [id, nome, preco, custo, estoque],
  );
  const v = {};
  for (const [valor, e] of Object.entries(grade)) {
    v[valor] = crypto.randomUUID();
    await q(
      `INSERT INTO public.product_variants (id, product_id, name, value, stock_increment, active)
       VALUES ($1, $2, 'Tamanho', $3, $4, $5)`,
      [v[valor], id, valor, e, !desligadas.includes(valor)],
    );
  }
  return { id, v, nome };
}

/** Pedido ENTREGUE e pago pelo app, hoje, com os itens [{p, v, q}] e uma devolucao 'recebida' com todos eles. */
async function devolucaoRecebida(itens) {
  const order = crypto.randomUUID();
  const dev = crypto.randomUUID();
  const total = itens.reduce((s, i) => s + PRECO * i.q, 0);
  await q(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, shipping, discount, status, canal, payment_method,
        payment_status, paid_at, pagamento_recebido_em, gateway_payment_id, valor_estornado)
     VALUES ($1, $2, 'Pessoa ficticia R1683', '{}'::jsonb, $3, $3, 0, 0, 'delivered', 'online', 'online', 'pago', now(), now(), $4, 0)`,
    [order, CLIENTE, total, `ORD-R1683-${order}`],
  );
  await q(
    `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno, status, valor_itens,
        valor_frete_ida, prazo_ate, politica)
     VALUES ($1, $2, $3, $4, 'arrependimento', 'outro', 'troca', 'local', 'entrega_na_loja', 'recebida', $5, 0, current_date + 7, '{}')`,
    [dev, `DEV-R1683-${dev.slice(0, 8)}`, order, CLIENTE, total],
  );
  const di = [];
  for (const { p, v, q: n } of itens) {
    const item = await um(
      `INSERT INTO public.marketplace_order_items (order_id, product_id, variant_id, product_name, quantity, price)
       VALUES ($1, $2, $3, 'Item R1683', $4, $5) RETURNING id AS r`,
      [order, p, v ?? null, n, PRECO],
    );
    di.push(
      await um(
        `INSERT INTO public.devolucao_itens (devolucao_id, order_item_id, product_id, variant_id, product_name, quantidade, valor_unitario)
         VALUES ($1, $2, $3, $4, 'Item R1683', $5, $6) RETURNING id AS r`,
        [dev, item, p, v ?? null, n, PRECO],
      ),
    );
  }
  return { order, dev, di };
}
const voltou = (di, condicao = "nova", reestocar = true) =>
  di.map((item_id) => ({ item_id, condicao, reestocar }));

/** A loja que vende pelo app com entrega na cidade (o mesmo molde de a-compra-so-vende-variacao-ativa-de-produto-ativo-viva.cjs). */
async function lojaQueVende() {
  await q(`INSERT INTO public.store_config
    (id, origin_cep, local_cep_range, free_shipping_min, local_delivery_fee, local_delivery_enabled, shipping_coverage,
     enable_coupons, pagamento_online, formas_pagamento_entrega, enabled_shipping_methods, store_address)
    VALUES (1,'38500-000','38500000-38505000',0,${FRETE},true,'national',true,true,
      ARRAY['pix','card','cash'],ARRAY['local-delivery','store-pickup'],'Rua Ficticia, 1')
    ON CONFLICT (id) DO UPDATE SET
      origin_cep=EXCLUDED.origin_cep, local_cep_range=EXCLUDED.local_cep_range,
      free_shipping_min=EXCLUDED.free_shipping_min, local_delivery_fee=EXCLUDED.local_delivery_fee,
      local_delivery_enabled=EXCLUDED.local_delivery_enabled, shipping_coverage=EXCLUDED.shipping_coverage,
      enable_coupons=EXCLUDED.enable_coupons, pagamento_online=EXCLUDED.pagamento_online,
      formas_pagamento_entrega=EXCLUDED.formas_pagamento_entrega,
      enabled_shipping_methods=EXCLUDED.enabled_shipping_methods, store_address=EXCLUDED.store_address`);
}

/** A compra de UMA unidade pelo app (create_marketplace_order_v24, como a cliente logada). */
function comprar(p, v) {
  return como(
    "authenticated",
    CLIENTE,
    `SELECT public.create_marketplace_order_v24(
      $1::jsonb,$2::numeric,$3::numeric,'online'::text,NULL::uuid,NULL::text,
      'Pessoa ficticia R1683','5534000000000',NULL::text,NULL::jsonb,
      '38500-100','local-delivery',$4::uuid) AS id`,
    [
      JSON.stringify([{ product_id: p, variant_id: v, quantity: 1 }]),
      PRECO + FRETE,
      FRETE,
      crypto.randomUUID(),
    ],
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------
// As provas
// ---------------------------------------------------------------------------------------------------------------------------------
const PROVAS = [];
const prova = (nome, corpo) => PROVAS.push({ nome, corpo });
async function emTransacao(corpo) {
  await q("BEGIN");
  try {
    await semearPessoas();
    return await corpo();
  } finally {
    await q("ROLLBACK");
  }
}

prova(
  "(1) M->G com G=1: G zera, a linha fica gravada com custo e preco da hora, 'entregues' volta com nome e tamanho, a peca M volta ao estoque e a compra seguinte de G recusa (antes da troca a mesma compra passava)",
  () =>
    emTransacao(async () => {
      await lojaQueVende();
      const p = await produto({ grade: { M: 0, G: 1 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      // CONTROLE: antes da troca, a compra de G passa (a chamada e valida; a recusa de depois e' so do estoque).
      await q("SAVEPOINT controle");
      const antes = await comprar(p.id, p.v.G);
      assert.equal(
        antes.erro,
        undefined,
        `a compra de G devia passar antes da troca: ${antes.erro}`,
      );
      await q("ROLLBACK TO SAVEPOINT controle");
      assert.equal(await estoqueVar(p.v.G), 1);

      const r = await concluir(d.dev, "troca", voltou(d.di), [
        { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
      ]);
      assert.equal(r.erro, undefined, r.erro);
      const res = r.linhas[0].r;
      assert.equal(res.status, "concluida");
      assert.deepEqual(res.entregues, [
        {
          product_id: p.id,
          variant_id: p.v.G,
          quantidade: 1,
          produto: p.nome,
          tamanho: "G",
        },
      ]);
      assert.equal(await estoqueVar(p.v.G), 0, "G saiu do estoque");
      assert.equal(await estoqueVar(p.v.M), 1, "M voltou ao estoque");
      assert.deepEqual(await linhasEntregues(d.dev), [
        {
          product_id: p.id,
          variant_id: p.v.G,
          quantidade: 1,
          custo: CUSTO,
          preco: PRECO,
        },
      ]);
      assert.equal(
        await um(
          "SELECT resolucao_final AS r FROM public.devolucoes WHERE id = $1",
          [d.dev],
        ),
        "troca",
      );

      const depois = await comprar(p.id, p.v.G);
      assert.equal(
        depois.codigo,
        "P0001",
        `a compra de G devia recusar: ${JSON.stringify(depois)}`,
      );
      assert.match(depois.erro, /\(Disponível: 0, Solicitado: 1\)/);
    }),
);

prova(
  "(2) G=0: recusa 'Nao ha 1 unidade(s) de <produto> G no estoque.' (22023) e NADA muda, nem a peca M que voltou",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 0 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const antes = await foto();
      const r = await concluir(d.dev, "troca", voltou(d.di), [
        { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
      ]);
      assert.equal(r.codigo, "22023");
      assert.equal(r.erro, `Não há 1 unidade(s) de ${p.nome} G no estoque.`);
      assert.equal(await foto(), antes);
      // Produto sem grade: a mesma guarda no estoque do produto.
      const s = await produto({ nome: "Bolsa ficticia R1683", estoque: 1 });
      const r2 = await concluir(d.dev, "troca", voltou(d.di), [
        { product_id: s.id, quantidade: 2 },
      ]);
      assert.equal(
        r2.erro,
        "Não há 2 unidade(s) de Bolsa ficticia R1683 no estoque.",
      );
      assert.equal(await estoqueProd(s.id), 1);
    }),
);

prova(
  "(3) a segunda conclusao recusa sem baixar de novo nem gravar outra linha",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 3 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const ent = [{ product_id: p.id, variant_id: p.v.G, quantidade: 1 }];
      assert.equal(
        (await concluir(d.dev, "troca", voltou(d.di), ent)).erro,
        undefined,
      );
      assert.equal(await estoqueVar(p.v.G), 2);
      const antes = await foto();
      const r = await concluir(d.dev, "troca", voltou(d.di), ent);
      assert.equal(r.codigo, "22023");
      assert.equal(r.erro, "Conclua a devolução depois de receber o produto.");
      assert.equal(await estoqueVar(p.v.G), 2);
      assert.equal((await linhasEntregues(d.dev)).length, 1);
      assert.equal(await foto(), antes);
    }),
);

prova(
  "(4) troca sem peca (nulo, lista vazia, objeto) e peca incompleta recusam com a frase da loja, sem escrever nada",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 3 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const antes = await foto();
      for (const ent of [null, "[]", "{}", '"G"']) {
        const r = await concluir(d.dev, "troca", voltou(d.di), ent);
        assert.equal(r.codigo, "22023", `sem peca: ${ent}`);
        assert.equal(
          r.erro,
          "Para concluir a troca, diga qual peça foi entregue. Se a tela não mostra esse campo, recarregue o app.",
        );
      }
      // Pela porta com origem, o mesmo.
      const o = await concluir(d.dev, "troca", voltou(d.di), null, {
        origem: true,
      });
      assert.match(
        o.erro,
        /^Para concluir a troca, diga qual peça foi entregue\./,
      );
      const incompletas = [
        [{ variant_id: p.v.G, quantidade: 1 }],
        [{ product_id: "nao-e-uuid", quantidade: 1 }],
        [{ product_id: p.id, variant_id: "G", quantidade: 1 }],
        [{ product_id: p.id, variant_id: p.v.G, quantidade: 0 }],
        [{ product_id: p.id, variant_id: p.v.G, quantidade: -1 }],
        [{ product_id: p.id, variant_id: p.v.G, quantidade: 1.5 }],
        [{ product_id: p.id, variant_id: p.v.G, quantidade: 1000 }],
        [{ product_id: p.id, variant_id: p.v.G }],
        ["G"],
        Array.from({ length: 21 }, () => ({
          product_id: p.id,
          variant_id: p.v.G,
          quantidade: 1,
        })),
      ];
      for (const ent of incompletas) {
        const r = await concluir(d.dev, "troca", voltou(d.di), ent);
        assert.equal(r.codigo, "22023", JSON.stringify(ent).slice(0, 80));
        assert.equal(
          r.erro,
          "A peça entregue na troca veio incompleta. Recarregue o app e escolha a peça de novo.",
        );
      }
      assert.equal(await foto(), antes);
    }),
);

prova(
  "(5) produto excluido, produto desligado, tamanho desligado, tamanho de outro produto e produto com grade sem tamanho: recusa com o motivo, sem escrever",
  () =>
    emTransacao(async () => {
      const p = await produto({
        grade: { M: 0, G: 3, GG: 3 },
        desligadas: ["GG"],
      });
      const outro = await produto({
        nome: "Saia ficticia R1683",
        grade: { P: 3 },
      });
      const excluido = await produto({
        nome: "Calca ficticia R1683",
        estoque: 3,
      });
      await q("UPDATE public.produtos SET deleted_at = now() WHERE id = $1", [
        excluido.id,
      ]);
      const desligado = await produto({
        nome: "Cinto ficticio R1683",
        estoque: 3,
      });
      await q("UPDATE public.produtos SET ativo = false WHERE id = $1", [
        desligado.id,
      ]);
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const antes = await foto();
      for (const [ent, msg] of [
        [
          { product_id: excluido.id, quantidade: 1 },
          "A peça escolhida para a troca é de um produto excluído. Escolha outra peça.",
        ],
        [
          { product_id: crypto.randomUUID(), quantidade: 1 },
          "A peça escolhida para a troca é de um produto excluído. Escolha outra peça.",
        ],
        [
          { product_id: desligado.id, quantidade: 1 },
          "A peça escolhida para a troca é de um produto desligado (Cinto ficticio R1683). Ligue o produto ou escolha outra peça.",
        ],
        [
          { product_id: p.id, variant_id: p.v.GG, quantidade: 1 },
          `O tamanho GG de ${p.nome} está desligado. Escolha outro tamanho para a troca.`,
        ],
        [
          { product_id: p.id, variant_id: outro.v.P, quantidade: 1 },
          `O tamanho escolhido para a troca não é de ${p.nome}. Recarregue o app e escolha de novo.`,
        ],
        [
          { product_id: p.id, quantidade: 1 },
          `Escolha o tamanho de ${p.nome} entregue na troca.`,
        ],
      ]) {
        const r = await concluir(d.dev, "troca", voltou(d.di), [ent]);
        assert.equal(r.codigo, "22023", msg);
        assert.equal(r.erro, msg);
      }
      assert.equal(await foto(), antes);
    }),
);

prova(
  "(6) reembolso e vale IGNORAM p_entregues: nada sai do estoque, nenhuma linha, 'entregues' vazio",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 3 } });
      const ent = [{ product_id: p.id, variant_id: p.v.G, quantidade: 1 }];
      for (const resolucao of ["vale", "reembolso"]) {
        const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
        const r = await concluir(d.dev, resolucao, voltou(d.di), ent);
        assert.equal(r.erro, undefined, `${resolucao}: ${r.erro}`);
        assert.deepEqual(r.linhas[0].r.entregues, []);
        assert.deepEqual(await linhasEntregues(d.dev), []);
        assert.equal(await estoqueVar(p.v.G), 3, resolucao);
      }
    }),
);

prova(
  "(7) a porta com origem repassa p_entregues; a mesma peca repetida soma numa linha so; outro produto sem grade sai do estoque do produto",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 2 } });
      const bolsa = await produto({
        nome: "Bolsa ficticia R1683",
        estoque: 2,
        custo: 30,
      });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const r = await concluir(
        d.dev,
        "troca",
        voltou(d.di),
        [
          { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
          { product_id: bolsa.id, quantidade: 1 },
          { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
        ],
        { origem: true },
      );
      assert.equal(r.erro, undefined, r.erro);
      assert.equal(await estoqueVar(p.v.G), 0);
      assert.equal(await estoqueProd(bolsa.id), 1);
      const linhas = await linhasEntregues(d.dev);
      assert.equal(linhas.length, 2);
      assert.deepEqual(
        linhas.find((l) => l.product_id === p.id),
        {
          product_id: p.id,
          variant_id: p.v.G,
          quantidade: 2,
          custo: CUSTO,
          preco: PRECO,
        },
      );
      assert.deepEqual(
        linhas.find((l) => l.product_id === bolsa.id),
        {
          product_id: bolsa.id,
          variant_id: null,
          quantidade: 1,
          custo: 30,
          preco: PRECO,
        },
      );
    }),
);

prova(
  "(8) cancelar o pedido depois da troca NAO devolve a peca entregue (devolver_estoque so conhece os itens do pedido)",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 1 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      const r = await concluir(d.dev, "troca", voltou(d.di), [
        { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
      ]);
      assert.equal(r.erro, undefined, r.erro);
      assert.equal(await estoqueVar(p.v.G), 0);
      // O cancelamento do painel: o pedido vira cancelado e o estoque do pedido volta (devolver_estoque).
      await q("SET LOCAL session_replication_role = replica");
      await q(
        "UPDATE public.marketplace_orders SET status = 'cancelled' WHERE id = $1",
        [d.order],
      );
      await q("SET LOCAL session_replication_role = origin");
      await q("SELECT public.devolver_estoque($1)", [d.order]);
      assert.equal(
        await estoqueVar(p.v.G),
        0,
        "a peca entregue nao volta ao estoque",
      );
      assert.equal(
        (await linhasEntregues(d.dev)).length,
        1,
        "a linha da peca entregue fica",
      );
    }),
);

prova(
  "(9) RLS: o admin atual le a peca entregue; a cliente nao le; ninguem do app escreve direto; anon nem le",
  () =>
    emTransacao(async () => {
      const p = await produto({ grade: { M: 0, G: 1 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      assert.equal(
        (
          await concluir(d.dev, "troca", voltou(d.di), [
            { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
          ])
        ).erro,
        undefined,
      );
      const ler =
        "SELECT count(*)::int AS n FROM public.devolucao_itens_entregues WHERE devolucao_id = $1";
      assert.equal((await comoAdmin(ler, [d.dev])).linhas[0].n, 1);
      assert.equal(
        (await como("authenticated", CLIENTE, ler, [d.dev])).linhas[0].n,
        0,
      );
      const anon = await como("anon", null, ler, [d.dev]);
      assert.equal(anon.codigo, "42501");
      for (const [quem, sql] of [
        [
          ADMIN,
          "INSERT INTO public.devolucao_itens_entregues (devolucao_id, product_id, quantidade) VALUES ($1, $2, 1)",
        ],
        [
          CLIENTE,
          "INSERT INTO public.devolucao_itens_entregues (devolucao_id, product_id, quantidade) VALUES ($1, $2, 1)",
        ],
        [
          ADMIN,
          "UPDATE public.devolucao_itens_entregues SET quantidade = 9 WHERE devolucao_id = $1 AND product_id = $2",
        ],
        [
          ADMIN,
          "DELETE FROM public.devolucao_itens_entregues WHERE devolucao_id = $1 AND product_id = $2",
        ],
      ]) {
        const r = await como("authenticated", quem, sql, [d.dev, p.id]);
        assert.equal(r.codigo, "42501", `${quem}: ${sql.slice(0, 30)}`);
      }
      assert.equal((await linhasEntregues(d.dev))[0].quantidade, 1);
    }),
);

/** O lucro de hoje no ranking (por produto), no grafico e na DRE, antes e depois de `cena`. */
async function lucros(cena) {
  // Pedidos de outras provas ficam fora do ranking (so nesta transacao, sem disparar gatilho nenhum).
  await q("SET LOCAL session_replication_role = replica");
  await q("UPDATE public.marketplace_orders SET status = 'cancelled'");
  await q("SET LOCAL session_replication_role = origin");
  const dia = await um("SELECT to_char(public.fin__hoje(), 'YYYY-MM-DD') AS r");
  // Como a prova da 1678 (o-lucro-desconta-as-saidas-distintas-viva.cjs): o leitor e' o dono do banco com o admin atual em
  // app.rpc.user_id (a guarda de admin das duas passa; o EXECUTE do papel nao e' o que esta prova mede). Erro aparece com o texto.
  // O usuario e' posto a cada leitura: um `como` que deu certo deixa o dele na transacao.
  const peloAdmin = async (sql) => {
    await q(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [ADMIN, JWT(ADMIN, "admin")],
    );
    return um(sql);
  };
  const relatorio = () =>
    peloAdmin("SELECT public.get_admin_analytics_v2(30) AS r");
  const dre = () =>
    peloAdmin(
      "SELECT public.fin_dre(public.fin__hoje(), public.fin__hoje()) AS r",
    );
  const noDia = (r) =>
    Number(r.revenueHistory.find((l) => l.date === dia)?.profit ?? 0);
  const g0 = noDia(await relatorio());
  const d0 = await dre();
  const ids = await cena();
  const rel = await relatorio();
  const d1 = await dre();
  // Sem os ids: cada cena cria produtos novos, e a comparacao antes x depois do rollback e' pelos valores.
  const ranking = ids.map((id) =>
    Number(rel.topProducts.find((p) => p.id === id)?.total ?? Number.NaN),
  );
  return {
    ranking,
    soma: ranking.reduce((a, b) => a + b, 0),
    grafico: noDia(rel) - g0,
    dre: Number(d1.lucro_bruto) - Number(d0.lucro_bruto),
    cmv: Number(d1.cmv) - Number(d0.cmv),
  };
}

prova(
  "(10) ranking, grafico e DRE contam a peca entregue igual: mesmo produto (60), outro produto (70) e peca que voltou danificada (20)",
  () =>
    emTransacao(async () => {
      for (const [rotulo, condicao, reestocar, outro, esperado] of [
        ["mesmo produto", "nova", true, false, { lucro: 60, cmv: 40 }],
        ["outro produto", "nova", true, true, { lucro: 70, cmv: 30 }],
        ["danificada", "danificada", false, false, { lucro: 20, cmv: 80 }],
      ]) {
        await q("SAVEPOINT cena");
        const r = await lucros(async () => {
          const p = await produto({ grade: { M: 0, G: 1 } });
          const saia = await produto({
            nome: "Saia ficticia R1683",
            custo: 30,
            estoque: 1,
          });
          const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
          const ent = outro
            ? [{ product_id: saia.id, quantidade: 1 }]
            : [{ product_id: p.id, variant_id: p.v.G, quantidade: 1 }];
          const c = await concluir(
            d.dev,
            "troca",
            voltou(d.di, condicao, reestocar),
            ent,
          );
          assert.equal(c.erro, undefined, `${rotulo}: ${c.erro}`);
          return outro ? [p.id, saia.id] : [p.id];
        });
        assert.equal(
          r.dre,
          esperado.lucro,
          `${rotulo}: DRE ${JSON.stringify(r)}`,
        );
        assert.equal(
          r.cmv,
          esperado.cmv,
          `${rotulo}: CMV ${JSON.stringify(r)}`,
        );
        assert.equal(
          r.soma,
          esperado.lucro,
          `${rotulo}: ranking ${JSON.stringify(r)}`,
        );
        assert.equal(
          r.grafico,
          esperado.lucro,
          `${rotulo}: grafico ${JSON.stringify(r)}`,
        );
        await q("ROLLBACK TO SAVEPOINT cena");
      }
    }),
);

/** Uma troca concluida ANTES desta migration: sem linha de peca entregue (o banco so tinha o carimbo da troca). */
async function trocaAntiga() {
  const p = await produto({ grade: { M: 0, G: 1 } });
  const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
  await q(
    "UPDATE public.devolucao_itens SET condicao = 'nova', reestocar = true, reestocado_em = now() WHERE devolucao_id = $1",
    [d.dev],
  );
  await q(
    "UPDATE public.devolucoes SET status = 'concluida', resolucao_final = 'troca', concluida_em = now() WHERE id = $1",
    [d.dev],
  );
  return [p.id];
}

prova(
  "(11) MIGRATION: troca antiga sem linha conta igual nos dois corpos; rollback devolve os quatro corpos byte a byte, as assinaturas e o EXECUTE de antes; fichas 236a/236b e as antigas nos dois estados; reaplicar (2x e CRLF) da o mesmo; o pre-voo recusa corpo estranho sem escrever",
  () =>
    emTransacao(async () => {
      const fichas = async () => {
        const saida = {};
        for (const [nome, sql] of ANCESTRAIS) saida[nome] = (await q(sql)).rows;
        return saida;
      };
      const reprovadas = async (sql) =>
        (await q(sql)).rows
          .filter(({ ok }) => ok !== true)
          .map(({ item }) => item)
          .sort();
      const atributos = (assinatura) =>
        um(
          "SELECT (to_jsonb(p) - 'prosrc')::text AS r FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
          [assinatura],
        );
      const execs = (assinatura) =>
        um(
          `SELECT jsonb_build_object('public', EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                                                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'),
                                    'anon', has_function_privilege('anon', p.oid, 'EXECUTE'),
                                    'authenticated', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                                    'service_role', has_function_privilege('service_role', p.oid, 'EXECUTE'),
                                    'config', p.proconfig) AS r
             FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
          [assinatura],
        );
      const hashes = async () => {
        const h = {};
        for (const [assinatura] of [...DESTA, ...ANTES])
          h[assinatura] = await um(
            "SELECT md5(replace(prosrc, chr(13), '')) AS r FROM pg_proc WHERE oid = to_regprocedure($1)",
            [assinatura],
          );
        return h;
      };

      // ---- NO AR (o clone chega com a fila inteira) ----
      for (const [assinatura, h] of DESTA)
        assert.equal(
          await um(
            "SELECT md5(replace(prosrc, chr(13), '')) AS r FROM pg_proc WHERE oid = to_regprocedure($1)",
            [assinatura],
          ),
          h,
          `${assinatura}: a 1683 tem de estar no ar no clone`,
        );
      assert.deepEqual(await reprovadas(A), []);
      assert.deepEqual(await reprovadas(B), [
        "admin_devolucao_concluir: assinatura com p_entregues",
        "base: as quatro funcoes nos corpos vigentes (1659, 1675 e 1678)",
        "devolucao_itens_entregues: tabela da peca entregue",
      ]);
      const fichasNoAr = await fichas();
      // O clone tem a fila inteira: toda ficha antiga que confere uma das quatro aceita esta como sucessora (tudo ok).
      for (const [nome] of ANCESTRAIS)
        assert.deepEqual(
          fichasNoAr[nome]
            .filter(({ ok }) => ok !== true)
            .map(({ item, vivo }) => `${item} (${vivo})`),
          [],
          `${nome}: a ficha antiga recusa a 1683 no ar`,
        );
      const fotoDre = await atributos("public.fin_dre(date,date)");
      const fotoAna = await atributos("public.get_admin_analytics_v2(integer)");
      const execDesta = {};
      for (const [assinatura] of DESTA)
        execDesta[assinatura] = await execs(assinatura);
      assert.deepEqual(execDesta[T.CONCLUIR_DESTA], {
        public: false,
        anon: false,
        authenticated: true,
        service_role: true,
        config: ['search_path=""'],
      });
      assert.deepEqual(execDesta[DESTA[1][0]], {
        public: false,
        anon: false,
        authenticated: true,
        service_role: false,
        config: ['search_path=""'],
      });

      // A troca antiga (sem linha) no corpo desta.
      const antiga = await lucros(trocaAntiga);
      const linhasDaAntiga = await um(
        "SELECT count(*)::int AS r FROM public.devolucao_itens_entregues",
      );
      assert.equal(linhasDaAntiga, 0);

      // ---- O ROLLBACK recusa com peca entregue gravada ----
      await q("SAVEPOINT com_linha");
      const p = await produto({ grade: { M: 0, G: 1 } });
      const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
      assert.equal(
        (
          await concluir(d.dev, "troca", voltou(d.di), [
            { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
          ])
        ).erro,
        undefined,
      );
      await assert.rejects(q(ROLLBACK), /TROCA_COM_PECA_ENTREGUE/);
      await q("ROLLBACK TO SAVEPOINT com_linha");

      // ---- ROLLBACK (sem linha gravada) ----
      await q(ROLLBACK);
      const posRollback = await hashes();
      for (const [assinatura, h] of ANTES)
        assert.equal(
          posRollback[assinatura],
          h,
          `${assinatura}: o rollback nao devolveu o corpo de antes`,
        );
      for (const [assinatura] of DESTA.slice(0, 2))
        assert.equal(
          await um("SELECT to_regprocedure($1) IS NULL AS r", [assinatura]),
          true,
          `${assinatura} sobrou`,
        );
      assert.equal(
        await um(
          "SELECT to_regclass('public.devolucao_itens_entregues') IS NULL AS r",
        ),
        true,
      );
      assert.equal(await atributos("public.fin_dre(date,date)"), fotoDre);
      assert.equal(
        await atributos("public.get_admin_analytics_v2(integer)"),
        fotoAna,
      );
      assert.deepEqual(await execs(T.CONCLUIR_ANTES), {
        public: false,
        anon: false,
        authenticated: true,
        service_role: true,
        config: ["search_path=public"],
      });
      assert.deepEqual(await execs(ANTES[1][0]), {
        public: false,
        anon: false,
        authenticated: true,
        service_role: false,
        config: ["search_path=public"],
      });
      assert.deepEqual(await reprovadas(B), []);
      assert.deepEqual(await reprovadas(A), [
        "admin_devolucao_concluir: uma assinatura so, com p_entregues, corpo desta e EXECUTE de sempre",
        "admin_devolucao_concluir_com_origem: uma assinatura so, repassa p_entregues, EXECUTE so do painel",
        "devolucao_itens_entregues: RLS, so leitura do admin atual, sem escrita",
        "fin_dre e get_admin_analytics_v2: corpos que contam a peca entregue",
      ]);
      assert.deepEqual(
        await fichas(),
        fichasNoAr,
        "as fichas antigas aceitam os dois corpos",
      );
      // A troca antiga conta igual no corpo de antes (a mesma cena, de novo, no corpo da 1678/1675).
      const antigaAntes = await lucros(trocaAntiga);
      assert.deepEqual(
        antigaAntes,
        antiga,
        "a troca antiga sem linha mudou de conta",
      );
      // CONTROLE: no corpo de antes a troca nao exige peca e nao baixa nada (o defeito).
      const p2 = await produto({ grade: { M: 0, G: 1 } });
      const d2 = await devolucaoRecebida([{ p: p2.id, v: p2.v.M, q: 1 }]);
      const velho = await comoAdmin(
        "SELECT public.admin_devolucao_concluir($1::uuid, 'troca', $2::jsonb) AS r",
        [d2.dev, JSON.stringify(voltou(d2.di))],
      );
      assert.equal(velho.erro, undefined, velho.erro);
      assert.equal(
        await estoqueVar(p2.v.G),
        1,
        "CONTROLE: no corpo de antes a troca nao baixa a peca entregue",
      );

      // ---- PRE-VOO recusa corpo estranho, sem escrever nada ----
      await q("SAVEPOINT estranho");
      const def = await um(
        "SELECT pg_get_functiondef('public.fin_dre(date,date)'::regprocedure) AS r",
      );
      const alterada = def.replace("BEGIN\n", "BEGIN\n  -- corpo estranho\n");
      assert.notEqual(alterada, def, "o corpo estranho nao foi montado");
      await q(alterada);
      // O erro derruba a transacao: savepoint proprio em volta da tentativa. O pre-voo e' o primeiro bloco da migration, entao a
      // recusa vem antes de qualquer escrita.
      await q("SAVEPOINT tentativa_migration");
      await assert.rejects(
        q(MIGRATION),
        /B1_BASELINE_DIVERGENT: corpo vivo de public\.fin_dre/,
      );
      await q("ROLLBACK TO SAVEPOINT tentativa_migration");
      await q("ROLLBACK TO SAVEPOINT estranho");

      // ---- REAPLICAR: LF, de novo, em CRLF: o mesmo estado ----
      await q(MIGRATION);
      const depois = await hashes();
      for (const [assinatura, h] of DESTA)
        assert.equal(depois[assinatura], h, assinatura);
      await q(MIGRATION);
      await q(MIGRATION.replace(/\r?\n/g, "\r\n"));
      assert.deepEqual(await hashes(), depois);
      assert.deepEqual(await reprovadas(A), []);
      assert.equal(await atributos("public.fin_dre(date,date)"), fotoDre);
      assert.equal(
        await atributos("public.get_admin_analytics_v2(integer)"),
        fotoAna,
      );
      for (const [assinatura] of DESTA)
        assert.deepEqual(
          await execs(assinatura),
          execDesta[assinatura],
          assinatura,
        );
    }),
);

// ---------------------------------------------------------------------------------------------------------------------------------
// A corrida (COMMIT de verdade no clone; por ultimo, porque grava linha de peca entregue)
// ---------------------------------------------------------------------------------------------------------------------------------
const TRAVA_VAR =
  "SELECT 1 FROM public.product_variants WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE";
const TRAVA_PROD =
  "SELECT 1 FROM public.produtos WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE";
// O mutante: a peca entregue FORA dos conjuntos de travas (so na transacao da conclusao; o ROLLBACK dela o desfaz).
const SEM_A_PECA_NAS_TRAVAS = [
  "          UNION\n          SELECT (e ->> 'variant_id')::uuid\n            FROM jsonb_array_elements(v_entregues) e\n",
  "          UNION\n          SELECT (e ->> 'product_id')::uuid\n            FROM jsonb_array_elements(v_entregues) e\n",
];

async function corrida(url, { mutante }) {
  // Fixtures COMMITADAS (as duas conexoes precisam ver).
  await semearPessoas();
  const p = await produto({ grade: { M: 0, G: 5 } });
  const d = await devolucaoRecebida([{ p: p.id, v: p.v.M, q: 1 }]);
  const D = new Client({ connectionString: url });
  const E = new Client({ connectionString: url });
  await D.connect();
  await E.connect();
  const erros = [];
  try {
    const pidD = (await D.query("SELECT pg_backend_pid() AS p")).rows[0].p;
    // A COMPRA (passo 1): tranca a variacao G (todas as variacoes do carrinho, por id).
    await q("BEGIN");
    await q(TRAVA_VAR, [[p.v.G]]);
    // A CONCLUSAO, na outra conexao: espera pela trava de G.
    await D.query("BEGIN");
    if (mutante) {
      const def = (
        await D.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
          T.CONCLUIR_DESTA,
        ])
      ).rows[0].d.replace(/\r/g, "");
      let m = def;
      for (const trecho of SEM_A_PECA_NAS_TRAVAS) {
        assert.equal(
          m.split(trecho).length - 1,
          1,
          "o mutante nao achou o trecho",
        );
        m = m.replace(trecho, "");
      }
      await D.query(m);
    }
    await D.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [ADMIN, JWT(ADMIN, "admin")],
    );
    await D.query("SET LOCAL ROLE authenticated");
    const conclusao = D.query(
      "SELECT public.admin_devolucao_concluir($1::uuid, 'troca', $2::jsonb, NULL, NULL, $3::jsonb) AS r",
      [
        d.dev,
        JSON.stringify(voltou(d.di)),
        JSON.stringify([
          { product_id: p.id, variant_id: p.v.G, quantidade: 1 },
        ]),
      ],
    ).then(
      () => null,
      (e) => e,
    );
    // Espera a conclusao parar numa trava (no corpo certo: na de G, sem segurar o produto; no mutante: no UPDATE de G, segurando o produto).
    let esperando = false;
    for (let i = 0; i < 100 && !esperando; i++) {
      const r = await E.query(
        "SELECT wait_event_type AS w FROM pg_stat_activity WHERE pid = $1",
        [pidD],
      );
      esperando = r.rows[0]?.w === "Lock";
      if (!esperando) await new Promise((ok) => setTimeout(ok, 50));
    }
    assert.ok(esperando, "a conclusao nao chegou a esperar a trava da compra");
    // A COMPRA (passo 2): tranca o produto e fecha.
    try {
      await q(TRAVA_PROD, [[p.id]]);
      await q("COMMIT");
    } catch (e) {
      erros.push(`compra: ${e.code} ${e.message}`);
      await q("ROLLBACK");
    }
    const e = await conclusao;
    if (e) erros.push(`conclusao: ${e.code} ${e.message}`);
    await D.query(e || mutante ? "ROLLBACK" : "COMMIT");
  } finally {
    await D.end().catch(() => {});
    await E.end().catch(() => {});
  }
  return { erros, p, d };
}

async function provaDaCorrida(url) {
  // CONTROLE: a peca entregue fora das travas -> 40P01 (o defeito que a ordem global evita).
  const controle = await corrida(url, { mutante: true });
  assert.ok(
    controle.erros.some((x) => x.includes("40P01")),
    `CONTROLE: sem a peca nas travas a corrida devia dar 40P01; deu: ${JSON.stringify(controle.erros)}`,
  );
  // O CORPO DESTA: ninguem cai, a troca conclui e G sai uma vez.
  const certo = await corrida(url, { mutante: false });
  assert.deepEqual(
    certo.erros,
    [],
    "a corrida compra x conclusao derrubou alguem",
  );
  assert.equal(await estoqueVar(certo.p.v.G), 4);
  assert.equal((await linhasEntregues(certo.d.dev)).length, 1);
  assert.equal(
    await um("SELECT status AS r FROM public.devolucoes WHERE id = $1", [
      certo.d.dev,
    ]),
    "concluida",
  );
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  C = new Client({ connectionString: url, statement_timeout: 30000 });
  await C.connect();
  const falhas = [];
  try {
    assert.match(
      await um("SELECT current_database() AS r"),
      /^prova_/,
      "use rodar-isolado.cjs: nunca o banco base",
    );
    // A 20261690000000 (o lucro tira o dinheiro do pedido cancelado) sucede o fin_dre desta: sai antes, no clone (o corpo desta prova e o da 1683).
    await require("./o-lucro-tira-o-dinheiro-do-pedido-cancelado-posterior.cjs").desfazerLucroTiraOCanceladoNaTransacao(
      C,
    );
    // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede o analytics desta: sai antes, no clone.
    await require("./os-numeros-do-crm-e-do-painel-fecham-com-a-lista-posterior.cjs").desfazerNumerosDoCrmNaTransacao(
      C,
    );
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo();
        console.log(`PASSOU  ${nome}`);
      } catch (e) {
        await q("ROLLBACK").catch(() => {});
        falhas.push(`${nome}\n   ${e.stack ?? e}`);
        console.log(`FALHOU  ${nome}`);
      }
    }
    try {
      await provaDaCorrida(url);
      console.log(
        "PASSOU  (12) corrida compra x conclusao sem 40P01 (controle com a peca fora das travas: 40P01)",
      );
    } catch (e) {
      await q("ROLLBACK").catch(() => {});
      falhas.push(`(12) corrida\n   ${e.stack ?? e}`);
      console.log("FALHOU  (12) corrida");
    }
  } finally {
    await C.end().catch(() => {});
  }
  if (falhas.length > 0)
    falhar(
      "TROCA-1683",
      `${falhas.length} prova(s) falharam:\n${falhas.join("\n")}`,
    );
  console.log(
    `\na-troca-baixa-a-peca-entregue-viva: ${PROVAS.length + 1} provas`,
  );
}

main().catch((erro) => falhar("TROCA-1683", erro.stack ?? String(erro)));
