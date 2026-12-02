"use strict";

// Prova VIVA da migration 20261696000000 (o pedido sem item, com item malformado ou com lista grande demais e recusado):
// `create_marketplace_order_v23` e `create_marketplace_order_v24` ganham DUAS guardas no comeco (logo depois da idempotencia, do 0-bis e do 0-ter
// e ANTES do freio de visitante, do advisory lock e de qualquer leitura do carrinho): (0-ter-bis) `p_items` nulo, vazio ou que nao e' uma LISTA;
// (0-ter-ter) mais de 100 linhas, ou linha que nao e' objeto com product_id (texto) e quantity (numero inteiro de 1 a 2147483647), nas duas
// portas. DINHEIRO e DADO DE CLIENTE.
//
// So clone descartavel do rodar-isolado.cjs (CI_BANCO_EFEMERO=1 + localhost); tudo volta no ROLLBACK de cada caso.
//
//  O DEFEITO   chamada direta com `p_items = []` criava o pedido: R$ 0,00 na retirada, so o frete na entrega propria (e na v24 'online' o
//              pedido de so-frete ia ate a cobranca). 10 desses enchiam as 10 vagas do visitante (72 h) e a loja recusava TODO visitante.
//  A GUARDA    recusa P0001 com a frase que o front JA classifica (reconferir_carrinho) e o motivo estavel no DETAIL; nada e' escrito.
//  FRONTEIRA   nulo, `null` json, objeto, texto, numero e booleano caem na MESMA frase (antes: ou o pedido nascia, ou um erro cru de jsonb);
//              a retentativa com a chave de um pedido que ja nasceu devolve esse pedido (a guarda vem DEPOIS do passo 0); a compra
//              honesta continua nascendo; dez tentativas vazias nao gastam nenhuma vaga de visitante.
//  O 2o DEFEITO  50.000 linhas sem quantity somavam 0 no teto de 10 unidades do visitante: seguravam o advisory lock global e a trava do produto
//              ate o statement_timeout; quantity nula passava na validacao (NULL <= 0 e' NULL) e so' nao virava pedido por acidente
//              (subtotal NOT NULL), com erro cru do Postgres. Aqui: quantity nula/ausente/0/-1/1.5/2.0/"2"/true/{}, linha {}/null/texto,
//              product_id ausente, 101 linhas e 50.000 linhas; 100 linhas boas e a compra de R$ 100 seguem nascendo; o lock ocupado por outra
//              sessao nao segura a recusa; a retentativa com a chave devolve o pedido; o corpo de antes e' medido como CONTROLE.
//  MUTANTES    MUTANTE_R0212=<nome> remove SO uma guarda ou uma linha dela (alvo unico, instalacao confirmada, nome desconhecido recusa).
//
// USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres \
//        node tests/banco/rodar-isolado.cjs tests/banco/o-pedido-sem-item-e-recusado-viva.cjs

const P = require("./prova-de-objeto-novo.cjs");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");
const { assert, prova } = P;
const {
  PEDIDO_SEM_ITEM,
} = require("./o-pedido-sem-item-e-recusado-posterior.cjs");

const U = "b0212c00-0000-4000-8000-000000000001";
const PRODUTO = "b0212c00-0000-4000-8000-000000000010";
const SIG23 =
  "public.create_marketplace_order_v23(jsonb,numeric,numeric,text,uuid,text,text,text,text,jsonb,text,text,uuid)";
const SIG24 =
  "public.create_marketplace_order_v24(jsonb,numeric,numeric,text,uuid,text,text,text,text,jsonb,text,text,uuid)";
const ESTOQUE_INICIAL = 10;
const FRASE = "Quantidade inválida para um dos itens.";
const DETAIL_PREFIXO = "pedido_sem_item:";
const DETAIL_ITEM = "pedido_item_invalido:";
const TAXA_DA_ENTREGA = 8;

// A guarda, exatamente como a migration a escreve (cada RAISE e' uma linha; o mutante a tira inteira).
const GUARDA = `    IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN
        RAISE EXCEPTION '${FRASE}'
            USING DETAIL = 'pedido_sem_item: p_items nulo, vazio ou que não é uma lista de itens; nenhum pedido criado, nada reservado.';
    END IF;
`;
const SO_O_TAMANHO = `CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END`;
const MUTANTES = new Map([
  ["sem-guarda-v23", { sig: SIG23, tira: GUARDA, por: "" }],
  ["sem-guarda-v24", { sig: SIG24, tira: GUARDA, por: "" }],
  // So mede o tamanho de p_items: o NULL do SQL volta a passar (NULL = 0 nao e' verdade) e objeto/escalar voltam ao erro cru do jsonb.
  [
    "so-confere-o-tamanho-v23",
    { sig: SIG23, tira: SO_O_TAMANHO, por: "p_items" },
  ],
  [
    "so-confere-o-tamanho-v24",
    { sig: SIG24, tira: SO_O_TAMANHO, por: "p_items" },
  ],
]);
// A segunda guarda (0-ter-ter) e cada linha dela, lidas da PROPRIA migration (a prova nao copia o texto: o mutante tira o que la esta).
const MIG_TEXTO = P.norm(P.lerMigration(PEDIDO_SEM_ITEM.nome));
const INI_TER = MIG_TEXTO.indexOf(
  "    IF (CASE\n         WHEN jsonb_array_length(p_items) > 100 THEN true\n",
);
assert.ok(INI_TER > 0, "0-ter-ter nao achado na migration");
const GUARDA_ITEM = MIG_TEXTO.slice(
  INI_TER,
  MIG_TEXTO.indexOf("    END IF;\n", INI_TER) + "    END IF;\n".length,
);
const LINHA_TETO =
  "         WHEN jsonb_array_length(p_items) > 100 THEN true\n";
const WHEN = (resto) => `                         WHEN ${resto} THEN false\n`;
const LINHAS_DA_GUARDA = {
  teto: [LINHA_TETO, "         WHEN false THEN true\n"],
  produto: [
    WHEN("jsonb_typeof(e->'product_id') IS DISTINCT FROM 'string'"),
    "",
  ],
  "tipo-quantidade": [
    WHEN("jsonb_typeof(e->'quantity') IS DISTINCT FROM 'number'"),
    "",
  ],
  regex: [WHEN("(e->>'quantity') !~ '^[1-9][0-9]{0,9}$'"), ""],
  "limite-inteiro": [WHEN("(e->'quantity')::numeric > 2147483647"), ""],
};
for (const [porta, sig] of [
  ["v23", SIG23],
  ["v24", SIG24],
]) {
  MUTANTES.set(`sem-item-invalido-${porta}`, {
    sig,
    tira: GUARDA_ITEM,
    por: "",
  });
  for (const [nome, [tira, por]] of Object.entries(LINHAS_DA_GUARDA)) {
    assert.ok(MIG_TEXTO.includes(tira), `linha do mutante ${nome} ausente`);
    MUTANTES.set(`sem-${nome}-${porta}`, { sig, tira, por });
  }
}
const MUTANTE = process.env.MUTANTE_R0212;
// Nome desconhecido passaria em silencio como "sem mutante": aqui ele e' erro.
assert.ok(
  !MUTANTE || MUTANTES.has(MUTANTE),
  `MUTANTE_R0212 desconhecido: ${MUTANTE}`,
);

async function mutar() {
  if (!MUTANTE) return;
  const { sig, tira, por } = MUTANTES.get(MUTANTE);
  const c = P.conexao();
  const original = (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [sig])
  ).rows[0].d.replace(/\r/g, "");
  assert.equal(
    original.split(tira).length - 1,
    1,
    `mutante ${MUTANTE}: o trecho deve ocorrer uma vez na funcao viva`,
  );
  const alterado = original.replace(tira, () => por);
  assert.notEqual(alterado, original, "sabotagem nao aplicada");
  await c.query(alterado);
  const depois = (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [sig])
  ).rows[0].d.replace(/\r/g, "");
  assert.equal(depois, alterado, "o banco nao instalou exatamente o mutante");
  console.log(`MUTANTE aplicado: ${MUTANTE}`);
}

/** Pessoa, produto e a loja em "Entrego e retiro", sem frete gratis e com taxa de entrega (para o caso "so o frete"). */
async function semear(comMutante = true) {
  const c = P.conexao();
  await c.query(
    "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, 'cliente@r0212.fixture.invalid', '{}'::jsonb)",
    [U],
  );
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Cliente ficticio', 'customer')",
    [U],
  );
  await c.query(
    `INSERT INTO public.store_config
       (id, origin_cep, local_cep_range, free_shipping_min, shipping_coverage,
        pagamento_online, formas_pagamento_entrega, store_address, enabled_shipping_methods, local_delivery_fee)
     VALUES (1, '38500-000', '38500000-38505000', 0, 'national',
        true, ARRAY['pix', 'card', 'cash'], 'Rua Ficticia da Loja, 100 - Centro',
        ARRAY['local-delivery', 'store-pickup'], $1)
     ON CONFLICT (id) DO UPDATE
       SET origin_cep = EXCLUDED.origin_cep, local_cep_range = EXCLUDED.local_cep_range,
           free_shipping_min = EXCLUDED.free_shipping_min, shipping_coverage = EXCLUDED.shipping_coverage,
           pagamento_online = EXCLUDED.pagamento_online,
           formas_pagamento_entrega = EXCLUDED.formas_pagamento_entrega,
           store_address = EXCLUDED.store_address, enabled_shipping_methods = EXCLUDED.enabled_shipping_methods,
           local_delivery_fee = EXCLUDED.local_delivery_fee`,
    [TAXA_DA_ENTREGA],
  );
  await c.query(
    "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo, frete_gratis) VALUES ($1, 'Produto ficticio', 100, $2, true, 40, false)",
    [PRODUTO, ESTOQUE_INICIAL],
  );
  if (comMutante) await mutar();
}

/** Tudo o que uma compra escreve: se algo mudar, a recusa nao foi limpa. */
async function fotografar() {
  return (
    await P.conexao().query(`SELECT
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.produtos p) AS produtos,
      (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM public.marketplace_orders o) AS pedidos,
      (SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM public.marketplace_order_items i) AS itens,
      (SELECT jsonb_agg(to_jsonb(h) ORDER BY id) FROM public.marketplace_order_history h) AS historico`)
  ).rows[0];
}
const contarPedidos = async () =>
  Number(
    (
      await P.conexao().query(
        "SELECT count(*) AS n FROM public.marketplace_orders",
      )
    ).rows[0].n,
  );
const estoque = async () =>
  Number(
    (
      await P.conexao().query(
        "SELECT estoque FROM public.produtos WHERE id=$1",
        [PRODUTO],
      )
    ).rows[0].estoque,
  );

let sequencia = 0;
const chave = () =>
  `b0212c00-0000-4000-9000-${String(++sequencia).padStart(12, "0")}`;

const PORTAS = [
  ["v23", "create_marketplace_order_v23"],
  ["v24", "create_marketplace_order_v24"],
];
const sqlDaPorta = (funcao) => `SELECT public.${funcao}(
  $1::jsonb, $2::numeric, $3::numeric, $4::text, NULL::uuid, NULL::text,
  'Comprador ficticio', '5534999990000', NULL::text, NULL::jsonb, '38500-100', $5::text, $6::uuid) AS id`;

const VISITANTE = { papel: "anon", id: { uid: "", claims: "" } };
const CONTA = {
  papel: "authenticated",
  id: { uid: U, claims: JSON.stringify({ sub: U, role: "authenticated" }) },
};

/** Chama a porta como `quem`. `itens` e' o TEXTO json do p_items (ou null para o NULL do SQL). */
const pedir = (
  funcao,
  quem,
  itens,
  { total = 0, frete = 0, pagamento = "cash", opcao = "store-pickup", k } = {},
) =>
  P.tentar(
    quem.papel,
    sqlDaPorta(funcao),
    [itens, total, frete, pagamento, opcao, k ?? chave()],
    quem.id,
  );

const umItem = (quantidade = 1) =>
  JSON.stringify([
    { product_id: PRODUTO, variant_id: null, quantity: quantidade },
  ]);

function recusouComAFrase(r, rotulo, prefixo = DETAIL_PREFIXO) {
  assert.ok(
    r.erro,
    `${rotulo}: a chamada foi ACEITA e criou o pedido ${r.linhas?.[0]?.id} sem nenhum item`,
  );
  assert.equal(r.codigo, "P0001", `${rotulo}: ${r.erro}`);
  assert.equal(r.erro, FRASE, rotulo);
  assert.ok(
    String(r.detalhe).startsWith(prefixo),
    `${rotulo}: o motivo estavel (${prefixo}) nao esta no DETAIL (${r.detalhe})`,
  );
}

// 1. O DEFEITO, nas duas portas, para quem nao tem conta e para quem tem: a lista vazia e' recusada sem escrever nada.
for (const [rotuloPorta, funcao] of PORTAS) {
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    for (const [rotuloEntrega, opcao, frete] of [
      ["retirada (R$ 0,00)", "store-pickup", 0],
      ["entrega propria (so o frete)", "local-delivery", TAXA_DA_ENTREGA],
    ]) {
      prova(
        `${rotuloPorta} + ${rotuloQuem} + ${rotuloEntrega} + p_items=[]: recusa P0001 sem criar pedido, sem item, sem historico e sem mexer no estoque`,
        () =>
          P.emTransacao(async () => {
            await semear();
            const antes = await fotografar();
            const r = await pedir(funcao, quem, "[]", {
              total: frete,
              frete,
              opcao,
            });
            recusouComAFrase(
              r,
              `${rotuloPorta}/${rotuloQuem}/${rotuloEntrega}`,
            );
            assert.deepEqual(
              await fotografar(),
              antes,
              "a recusa escreveu pedido, item, historico ou estoque",
            );
          }),
      );
    }
  }
}

// 2. O CASO QUE DOI NA V24: pagar pelo app com so o frete (R$ 8,00) criava um pedido 'online' que a cobranca iria cobrar.
prova(
  "v24 + conta + pagamento pelo app + entrega propria + p_items=[]: o pedido de SO FRETE (R$ 8,00) nao nasce",
  () =>
    P.emTransacao(async () => {
      await semear();
      const antes = await fotografar();
      const r = await pedir("create_marketplace_order_v24", CONTA, "[]", {
        total: TAXA_DA_ENTREGA,
        frete: TAXA_DA_ENTREGA,
        pagamento: "online",
        opcao: "local-delivery",
      });
      recusouComAFrase(r, "v24/online/so-frete");
      assert.deepEqual(await fotografar(), antes);
    }),
);

// 3. FRONTEIRA: o que nao e' lista cai na MESMA frase (antes: erro cru de jsonb, ou o pedido nascia com o NULL do SQL).
const NAO_E_LISTA = [
  ["NULL do SQL", null],
  ["json null", "null"],
  ["objeto vazio", "{}"],
  ["objeto com item dentro", '{"product_id":"x","quantity":1}'],
  ["texto", '"abc"'],
  ["numero", "42"],
  ["booleano", "true"],
];
for (const [rotuloPorta, funcao] of PORTAS) {
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    for (const [rotulo, valor] of NAO_E_LISTA) {
      prova(
        `${rotuloPorta} + ${rotuloQuem} + p_items = ${rotulo}: a mesma recusa em portugues (nunca o erro cru do jsonb nem o pedido vazio)`,
        () =>
          P.emTransacao(async () => {
            await semear();
            const antes = await fotografar();
            const r = await pedir(funcao, quem, valor);
            recusouComAFrase(r, `${rotuloPorta}/${rotuloQuem}/${rotulo}`);
            assert.deepEqual(await fotografar(), antes);
          }),
      );
    }
  }
}

// 4. CONTROLE: a compra honesta continua nascendo, com o item, o total e a baixa de estoque de sempre.
for (const [rotuloPorta, funcao] of PORTAS) {
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    prova(
      `${rotuloPorta} + ${rotuloQuem}: a MESMA compra com um item de R$ 100 nasce (controle da guarda: nada de honesto foi barrado)`,
      () =>
        P.emTransacao(async () => {
          await semear();
          const r = await pedir(funcao, quem, umItem(), { total: 100 });
          assert.equal(r.erro, undefined, r.erro);
          const id = r.linhas[0].id;
          const pedido = (
            await P.conexao().query(
              "SELECT total, status FROM public.marketplace_orders WHERE id = $1",
              [id],
            )
          ).rows[0];
          assert.equal(Number(pedido.total), 100);
          const itens = Number(
            (
              await P.conexao().query(
                "SELECT count(*) AS n FROM public.marketplace_order_items WHERE order_id = $1",
                [id],
              )
            ).rows[0].n,
          );
          assert.equal(itens, 1, "o pedido honesto nasce com o seu item");
          assert.equal(await estoque(), ESTOQUE_INICIAL - 1);
        }),
    );
  }
}

// 5. IDEMPOTENCIA: a guarda vem DEPOIS do passo 0. Quem repete a chave de um pedido que JA nasceu recebe esse pedido, como sempre.
for (const [rotuloPorta, funcao] of PORTAS) {
  prova(
    `${rotuloPorta}: repetir a chave de um pedido que ja nasceu devolve o MESMO pedido, mesmo que a repeticao chegue com p_items=[] (o passo 0 vem antes da guarda; nenhum gemeo)`,
    () =>
      P.emTransacao(async () => {
        await semear();
        const k = chave();
        const primeira = await pedir(funcao, CONTA, umItem(), {
          total: 100,
          k,
        });
        assert.equal(primeira.erro, undefined, primeira.erro);
        const depois = await fotografar();
        const repeticao = await pedir(funcao, CONTA, "[]", { k });
        assert.equal(repeticao.erro, undefined, repeticao.erro);
        assert.equal(repeticao.linhas[0].id, primeira.linhas[0].id);
        assert.deepEqual(
          await fotografar(),
          depois,
          "a repeticao escreveu algo",
        );
        assert.equal(await contarPedidos(), 1);
      }),
  );
}

// 6. O ESTRAGO QUE A CACA ACHOU: dez tentativas vazias de visitante nao podem gastar as 10 vagas (72 h) da loja.
for (const [rotuloPorta, funcao] of PORTAS) {
  prova(
    `${rotuloPorta}: dez chamadas vazias de visitante nao ocupam nenhuma vaga; o visitante de verdade seguinte compra normalmente`,
    () =>
      P.emTransacao(async () => {
        await semear();
        for (let i = 1; i <= 10; i++) {
          const r = await pedir(funcao, VISITANTE, "[]");
          recusouComAFrase(r, `tentativa vazia ${i}`);
        }
        assert.equal(
          await contarPedidos(),
          0,
          "sobrou pedido das tentativas vazias",
        );
        const honesto = await pedir(funcao, VISITANTE, umItem(), {
          total: 100,
        });
        assert.equal(
          honesto.erro,
          undefined,
          `o visitante de verdade foi recusado: ${honesto.erro}`,
        );
        assert.equal(await contarPedidos(), 1);
      }),
  );
}

// ---------------------------------------------------------------------------
// A SEGUNDA GUARDA (0-ter-ter, 2a caca de 02/12/2026): item malformado e lista com mais de 100 linhas, nas duas portas.
// ---------------------------------------------------------------------------
const linhaQ = (q) =>
  `{"product_id":"${PRODUTO}","variant_id":null,"quantity":${q}}`;
const listaDe = (...linhas) => `[${linhas.join(",")}]`;
const umaLinha = (q) => listaDe(linhaQ(q));
const muitasLinhas = (n, q = 1) =>
  `[${Array.from({ length: n }, () => linhaQ(q)).join(",")}]`;

const ITEM_INVALIDO = [
  ["quantity nula", umaLinha("null")],
  [
    "quantity ausente",
    listaDe(`{"product_id":"${PRODUTO}","variant_id":null}`),
  ],
  ["quantity 0", umaLinha("0")],
  ["quantity -1", umaLinha("-1")],
  ["quantity fracionaria 1.5", umaLinha("1.5")],
  ["quantity 2.0 (numero com casa decimal)", umaLinha("2.0")],
  ['quantity "2" em TEXTO (o cast antigo aceitava)', umaLinha('"2"')],
  ['quantity "abc"', umaLinha('"abc"')],
  ["quantity true", umaLinha("true")],
  ["quantity false", umaLinha("false")],
  ["quantity 2147483648 (nao cabe no integer)", umaLinha("2147483648")],
  ["quantity 1e10", umaLinha("1e10")],
  ["quantity objeto", umaLinha("{}")],
  ["quantity lista", umaLinha("[]")],
  ["linha {}", "[{}]"],
  ["linha null", "[null]"],
  ["linha texto", '["x"]'],
  ["linha numero", "[1]"],
  ["linha lista", "[[1]]"],
  ["product_id ausente", '[{"quantity":1}]'],
  ["product_id null", '[{"product_id":null,"quantity":1}]'],
  ["product_id numero", '[{"product_id":5,"quantity":1}]'],
  [
    "uma linha boa e uma com quantity nula (a lista inteira e' recusada)",
    listaDe(linhaQ(1), linhaQ("null")),
  ],
  ["uma linha com quantity nula e uma boa", listaDe(linhaQ("null"), linhaQ(1))],
  ["uma linha boa e uma linha {} no fim", listaDe(linhaQ(1), "{}")],
];
for (const [rotuloPorta, funcao] of PORTAS) {
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    for (const [rotulo, itens] of ITEM_INVALIDO) {
      prova(
        `${rotuloPorta} + ${rotuloQuem} + ${rotulo}: recusa P0001 com a frase de sempre e o motivo pedido_item_invalido, sem escrever nada (nunca o erro cru do Postgres)`,
        () =>
          P.emTransacao(async () => {
            await semear();
            const antes = await fotografar();
            const r = await pedir(funcao, quem, itens, { total: 100 });
            recusouComAFrase(
              r,
              `${rotuloPorta}/${rotuloQuem}/${rotulo}`,
              DETAIL_ITEM,
            );
            assert.deepEqual(
              await fotografar(),
              antes,
              "a recusa escreveu pedido, item, historico ou estoque",
            );
          }),
      );
    }
  }
}

// A LISTA GRANDE: 101 linhas (todas boas) caem; 100 linhas (todas boas) ainda passam.
for (const [rotuloPorta, funcao] of PORTAS) {
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    prova(
      `${rotuloPorta} + ${rotuloQuem} + 101 linhas todas boas: recusa pelo teto de linhas (antes de qualquer outra conta), sem escrever nada`,
      () =>
        P.emTransacao(async () => {
          await semear();
          const antes = await fotografar();
          const r = await pedir(funcao, quem, muitasLinhas(101), {
            total: 10100,
          });
          recusouComAFrase(r, `${rotuloPorta}/${rotuloQuem}/101`, DETAIL_ITEM);
          assert.deepEqual(await fotografar(), antes);
        }),
    );
  }
  prova(
    `${rotuloPorta} + cliente com conta + 50.000 linhas todas boas: recusa pelo teto sem percorrer a lista (o laco de travas nao roda), sem escrever nada`,
    () =>
      P.emTransacao(async () => {
        await semear();
        const antes = await fotografar();
        const lista = muitasLinhas(50000);
        const t0 = Date.now();
        const r = await pedir(funcao, CONTA, lista, { total: 5000000 });
        console.log(
          `    (${rotuloPorta}: 50.000 linhas recusadas em ${Date.now() - t0} ms)`,
        );
        recusouComAFrase(r, `${rotuloPorta}/50000`, DETAIL_ITEM);
        assert.deepEqual(await fotografar(), antes);
      }),
  );
  prova(
    `${rotuloPorta} + cliente com conta + 100 linhas todas boas (o limite): a compra NASCE, com 100 itens, o total certo e a baixa de estoque de cada linha`,
    () =>
      P.emTransacao(async () => {
        await semear();
        await P.conexao().query(
          "UPDATE public.produtos SET estoque = 1000 WHERE id = $1",
          [PRODUTO],
        );
        const r = await pedir(funcao, CONTA, muitasLinhas(100), {
          total: 10000,
        });
        assert.equal(r.erro, undefined, r.erro);
        const id = r.linhas[0].id;
        const pedido = (
          await P.conexao().query(
            "SELECT total FROM public.marketplace_orders WHERE id = $1",
            [id],
          )
        ).rows[0];
        assert.equal(Number(pedido.total), 10000);
        const itens = Number(
          (
            await P.conexao().query(
              "SELECT count(*) AS n FROM public.marketplace_order_items WHERE order_id = $1",
              [id],
            )
          ).rows[0].n,
        );
        assert.equal(itens, 100);
        assert.equal(await estoque(), 900);
      }),
  );
}

// CONTROLES do que a guarda NAO pode barrar: a fronteira de cima do inteiro, a compra de 2 unidades e o teto antigo do visitante.
for (const [rotuloPorta, funcao] of PORTAS) {
  prova(
    `${rotuloPorta} + conta + quantity 2147483647 (o maior inteiro): passa pela guarda e cai na conta de estoque de sempre (nao no motivo pedido_item_invalido)`,
    () =>
      P.emTransacao(async () => {
        await semear();
        const antes = await fotografar();
        const r = await pedir(funcao, CONTA, umaLinha("2147483647"), {
          total: 100,
        });
        assert.ok(r.erro, "um estoque de 10 nao pode vender 2147483647");
        assert.match(r.erro, /Estoque insuficiente/);
        assert.ok(
          !String(r.detalhe ?? "").startsWith(DETAIL_ITEM),
          "a guarda barrou o inteiro maximo",
        );
        assert.deepEqual(await fotografar(), antes);
      }),
  );
  for (const [rotuloQuem, quem] of [
    ["visitante", VISITANTE],
    ["cliente com conta", CONTA],
  ]) {
    prova(
      `${rotuloPorta} + ${rotuloQuem} + quantity 2 (numero): a compra honesta de 2 unidades nasce com o total de R$ 200`,
      () =>
        P.emTransacao(async () => {
          await semear();
          const r = await pedir(funcao, quem, umaLinha("2"), { total: 200 });
          assert.equal(r.erro, undefined, r.erro);
          assert.equal(await estoque(), ESTOQUE_INICIAL - 2);
        }),
    );
  }
  prova(
    `${rotuloPorta} + visitante + 11 unidades numa linha so: o teto antigo de 10 unidades continua recusando com a frase dele (a guarda nova nao a rouba)`,
    () =>
      P.emTransacao(async () => {
        await semear();
        const r = await pedir(funcao, VISITANTE, umaLinha("11"), {
          total: 1100,
        });
        assert.ok(r.erro);
        assert.match(r.erro, /até 10 unidades/);
        assert.ok(!String(r.detalhe ?? "").startsWith(DETAIL_ITEM));
      }),
  );
  prova(
    `${rotuloPorta}: repetir a chave de um pedido que ja nasceu devolve o MESMO pedido mesmo que a repeticao venha com item malformado ou 101 linhas (o passo 0 vem antes das duas guardas)`,
    () =>
      P.emTransacao(async () => {
        await semear();
        const k = chave();
        const primeira = await pedir(funcao, CONTA, umItem(), {
          total: 100,
          k,
        });
        assert.equal(primeira.erro, undefined, primeira.erro);
        const depois = await fotografar();
        for (const itens of [umaLinha("null"), muitasLinhas(101), "[{}]"]) {
          const repeticao = await pedir(funcao, CONTA, itens, { k });
          assert.equal(repeticao.erro, undefined, repeticao.erro);
          assert.equal(repeticao.linhas[0].id, primeira.linhas[0].id);
        }
        assert.deepEqual(
          await fotografar(),
          depois,
          "a repeticao escreveu algo",
        );
        assert.equal(await contarPedidos(), 1);
      }),
  );
  prova(
    `${rotuloPorta}: dez chamadas invalidas de visitante (quantity nula, 101 linhas) nao ocupam nenhuma vaga; o visitante de verdade seguinte compra normalmente`,
    () =>
      P.emTransacao(async () => {
        await semear();
        for (let i = 1; i <= 10; i++) {
          const r = await pedir(
            funcao,
            VISITANTE,
            i % 2 ? umaLinha("null") : muitasLinhas(101),
          );
          recusouComAFrase(r, `tentativa invalida ${i}`, DETAIL_ITEM);
        }
        assert.equal(await contarPedidos(), 0);
        const honesto = await pedir(funcao, VISITANTE, umItem(), {
          total: 100,
        });
        assert.equal(
          honesto.erro,
          undefined,
          `o visitante de verdade foi recusado: ${honesto.erro}`,
        );
        assert.equal(await contarPedidos(), 1);
      }),
  );
}

// O FURO 1 do jeito que doi: outra sessao SEGURA o advisory lock global do visitante (o que 50.000 linhas sem quantity faziam). A compra
// honesta de visitante ESPERA o lock (controle: lock_timeout 55P03); a lista de 50.000 linhas sem quantity e' recusada NA HORA, sem nem
// pedir o lock. Sem a guarda (mutante), a chamada invalida tambem espera o lock e o teste cai.
for (const [rotuloPorta, funcao] of PORTAS) {
  prova(
    `${rotuloPorta}: com o lock global do visitante ocupado por outra sessao, a lista de 50.000 linhas sem quantity e' recusada na hora (nao pede o lock); a compra honesta espera o lock (controle)`,
    async () => {
      const { Client } = require("pg");
      const outra = new Client({ connectionString: lerDatabaseUrlEfemera() });
      await outra.connect();
      try {
        await outra.query("BEGIN");
        await outra.query(
          "SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_visitante_na_entrega', 0))",
        );
        await P.emTransacao(async () => {
          await semear();
          await P.conexao().query("SET LOCAL lock_timeout = '500ms'");
          const controle = await pedir(funcao, VISITANTE, umItem(), {
            total: 100,
          });
          assert.equal(
            controle.codigo,
            "55P03",
            `controle: a compra honesta devia esperar o lock (${controle.erro})`,
          );
          const semQuantidade = `[${Array.from({ length: 50000 }, () => `{"product_id":"${PRODUTO}"}`).join(",")}]`;
          const t0 = Date.now();
          const r = await pedir(funcao, VISITANTE, semQuantidade);
          console.log(
            `    (${rotuloPorta}: 50.000 linhas sem quantity recusadas em ${Date.now() - t0} ms com o lock ocupado)`,
          );
          recusouComAFrase(r, `${rotuloPorta}/lock`, DETAIL_ITEM);
        });
      } finally {
        await outra.query("ROLLBACK").catch(() => {});
        await outra.end();
      }
    },
  );
}

// CONTROLE DA BASE (o corpo de ANTES, o da 20261399997000): o que o defeito era, medido. Documenta tambem o UNICO comportamento que muda
// para chamada feita a mao: quantity em TEXTO ("2") nascia e agora e' recusada (o app so manda numero).
for (const [rotuloPorta, funcao] of PORTAS) {
  prova(
    `CONTROLE (corpo de antes) ${rotuloPorta}: quantity "2" em texto nascia; quantity nula caia no erro cru do Postgres; 101 linhas rodavam a lista inteira ate a baixa de estoque; 12 linhas sem quantity passavam do teto de 10 unidades do visitante`,
    () =>
      emAntes(async () => {
        await semear(false);
        const texto = await pedir(funcao, CONTA, umaLinha('"2"'), {
          total: 200,
        });
        assert.equal(texto.erro, undefined, `"2" em texto: ${texto.erro}`);
        assert.equal(await estoque(), ESTOQUE_INICIAL - 2);
        // total 0: a conta do servidor com quantity nula da 0 (GREATEST ignora o NULL) e a conferencia do total ACEITA 0 contra 0.
        const nula = await pedir(funcao, CONTA, umaLinha("null"), {
          total: 0,
        });
        assert.ok(nula.erro);
        assert.notEqual(nula.erro, FRASE);
        assert.equal(nula.codigo, "23502", `erro cru esperado: ${nula.erro}`);
        const grande = await pedir(funcao, CONTA, muitasLinhas(101), {
          total: 10100,
        });
        assert.match(grande.erro, /Estoque insuficiente/);
        const semQuantidade = await pedir(
          funcao,
          VISITANTE,
          listaDe(...Array.from({ length: 12 }, () => linhaQ("null"))),
        );
        assert.ok(semQuantidade.erro);
        assert.doesNotMatch(
          semQuantidade.erro,
          /até 10 unidades/,
          "o teto do visitante nao devia ter visto as 12 linhas sem quantity",
        );
        assert.equal(semQuantidade.codigo, "23502");
      }),
  );
}

// ---------------------------------------------------------------------------
// A MIGRATION em si: antes -> depois -> rollback, nos estados certos e nos estranhos. O banco do clone ja tem a migration; cada caso
// REINSTALA o corpo de antes (o da 20261399997000, por CREATE OR REPLACE do texto dela) dentro da transacao e desfaz tudo no fim.
// ---------------------------------------------------------------------------
const FUNCOES = PEDIDO_SEM_ITEM.funcoes;
const [F23, F24] = FUNCOES;
const V23 = F23.nome;
const V24 = F24.nome;
const NOME_MIG = PEDIDO_SEM_ITEM.nome;
const MIG = P.lerMigration(NOME_MIG);
const RB = P.lerMigration(`rollback-manual-${NOME_MIG}`);
const A249 = "249a-conferir-o-pedido-sem-item-e-recusado-aplicado";
const B249 = "249b-antes-o-pedido-sem-item-e-recusado-base-vigente";
const C = () => P.conexao();

/** O CREATE OR REPLACE inteiro de `f` dentro de `texto` (a migration ou o rollback). */
function definicaoEm(texto, f) {
  const ini = texto.indexOf(`CREATE OR REPLACE FUNCTION public.${f.nome}(`);
  assert.ok(ini >= 0, `sem ${f.nome}`);
  const fecha = texto.indexOf(`\n${f.delim};`, ini);
  assert.ok(fecha > ini);
  return texto.slice(ini, fecha + 1 + f.delim.length + 1);
}
const corpoDe = (definicao, f) => {
  const a = definicao.indexOf(`AS ${f.delim}`) + `AS ${f.delim}`.length;
  return definicao.slice(a, definicao.length - f.delim.length - 1);
};
const DEF_ANTES = new Map(
  FUNCOES.map((f) => [f.nome, P.norm(PEDIDO_SEM_ITEM.definicaoDe(f))]),
);
const DEF_DEPOIS = new Map(FUNCOES.map((f) => [f.nome, definicaoEm(MIG, f)]));
// Os hashes que a migration diz ter sao os dos TEXTOS (a prova nao confia no numero do cabecalho).
assert.equal(P.md5(corpoDe(DEF_ANTES.get(V23), F23)), F23.hashAntes);
assert.equal(P.md5(corpoDe(DEF_ANTES.get(V24), F24)), F24.hashAntes);
assert.equal(P.md5(corpoDe(DEF_DEPOIS.get(V23), F23)), F23.hashDesta);
assert.equal(P.md5(corpoDe(DEF_DEPOIS.get(V24), F24)), F24.hashDesta);

const instalarAntes = async () => {
  for (const f of FUNCOES) await C().query(DEF_ANTES.get(f.nome));
};
const hashes = async () => {
  const r = {};
  for (const f of FUNCOES)
    r[f.nome] = (
      await C().query(
        "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
        [f.assinatura],
      )
    ).rows[0]?.h;
  return r;
};
const prosrcs = async () => {
  const r = {};
  for (const f of FUNCOES)
    r[f.nome] = (
      await C().query(
        "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)",
        [f.assinatura],
      )
    ).rows[0]?.prosrc;
  return r;
};
const retratoDasFuncoes = async () => {
  const r = {};
  for (const f of FUNCOES)
    r[f.nome] = (
      await C().query(
        "SELECT p.oid::int AS oid, p.proacl::text AS acl, p.proowner::regrole::text AS dono, (to_jsonb(p) - 'prosrc')::text AS atributos FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
        [f.assinatura],
      )
    ).rows[0];
  return r;
};
const esperarHashes = async (estado, rotulo) => {
  const h = await hashes();
  for (const f of FUNCOES)
    assert.equal(
      h[f.nome],
      estado === "antes" ? f.hashAntes : f.hashDesta,
      `${rotulo}: ${f.nome} nao esta no estado ${estado}`,
    );
};
/** Uma transacao desfeita, ja com os dois corpos de ANTES (o da 3997) instalados. */
const emAntes = (fn) =>
  P.emTransacao(fn, async () => {
    await instalarAntes();
    await esperarHashes("antes", "montagem");
  });

prova(
  "MIGRATION: reaplicar 2x e em CRLF = mesmo estado (hash, oid, ACL, atributos); oid, dono, ACL e atributos iguais ao ANTES; o rollback tambem roda em CRLF",
  () =>
    emAntes(async () => {
      const antes = await retratoDasFuncoes();
      assert.equal(await P.aplicar(MIG), null);
      const d1 = await retratoDasFuncoes();
      await esperarHashes("depois", "aplicar 1x");
      assert.equal(await P.aplicar(MIG), null, "reaplicar 2x falhou");
      assert.deepEqual(await retratoDasFuncoes(), d1);
      assert.equal(
        await P.aplicar(P.emCRLF(MIG)),
        null,
        "a migration em CRLF falhou",
      );
      await esperarHashes("depois", "CRLF");
      assert.deepEqual(await retratoDasFuncoes(), d1);
      assert.deepEqual(d1, antes, "oid, dono, ACL ou atributos mudaram");
      assert.equal(
        await P.aplicar(P.emCRLF(RB)),
        null,
        "o rollback em CRLF falhou",
      );
      await esperarHashes("antes", "rollback CRLF");
    }),
);

prova(
  "ROLLBACK: devolve cada corpo byte a byte (md5, sha256 e texto) e a mesma ACL; o segundo rollback RECUSA sem escrever; ida e volta termina igual",
  () =>
    emAntes(async () => {
      const antes = await prosrcs();
      const retratoAntes = await retratoDasFuncoes();
      assert.equal(await P.aplicar(MIG), null);
      const d1 = await prosrcs();
      const retratoDepois = await retratoDasFuncoes();
      assert.equal(await P.aplicar(RB), null, "o rollback falhou");
      await esperarHashes("antes", "rollback");
      const volta = await prosrcs();
      for (const f of FUNCOES) {
        assert.equal(
          volta[f.nome],
          antes[f.nome],
          `${f.nome}: o rollback nao devolve o texto byte a byte`,
        );
        assert.equal(P.sha256(volta[f.nome]), P.sha256(antes[f.nome]));
        assert.equal(
          volta[f.nome],
          corpoDe(DEF_ANTES.get(f.nome), f),
          `${f.nome}: o rollback != texto da migration anterior`,
        );
      }
      assert.deepEqual(await retratoDasFuncoes(), retratoAntes);
      const recusa = await P.aplicar(RB);
      assert.ok(recusa, "o segundo rollback devia recusar");
      assert.match(recusa.erro, /B1_BASELINE_DIVERGENT/);
      await esperarHashes("antes", "segundo rollback");
      assert.equal(await P.aplicar(MIG), null);
      assert.deepEqual(await prosrcs(), d1, "ida e volta nao termina igual");
      assert.deepEqual(await retratoDasFuncoes(), retratoDepois);
    }),
);

for (const alvo of FUNCOES) {
  prova(
    `PRE-VOO: com o corpo de ${alvo.nome} desconhecido, a migration RECUSA (B1_BASELINE_DIVERGENT) e o rollback tambem, sem escrever nada`,
    () =>
      emAntes(async () => {
        const d = DEF_ANTES.get(alvo.nome).replace(
          `AS ${alvo.delim}\n`,
          () => `AS ${alvo.delim}\n    -- corpo desconhecido\n`,
        );
        assert.notEqual(d, DEF_ANTES.get(alvo.nome));
        await C().query(d);
        const foto = await prosrcs();
        const r = await P.aplicar(MIG);
        assert.ok(r, "a migration devia recusar");
        assert.match(r.erro, /B1_BASELINE_DIVERGENT/);
        assert.deepEqual(await prosrcs(), foto, "o pre-voo escreveu");
        const rr = await P.aplicar(RB);
        assert.ok(rr, "o rollback devia recusar");
        assert.match(rr.erro, /B1_BASELINE_DIVERGENT/);
        assert.deepEqual(
          await prosrcs(),
          foto,
          "o pre-voo do rollback escreveu",
        );
      }),
  );
}

const ESTADOS_ESTRANHOS = [
  [
    "ACL aberta (PUBLIC executa a v24)",
    () => C().query(`GRANT EXECUTE ON FUNCTION ${F24.assinatura} TO PUBLIC`),
  ],
  [
    "anon sem EXECUTE na v23 (o checkout do visitante quebraria)",
    () => C().query(`REVOKE EXECUTE ON FUNCTION ${F23.assinatura} FROM anon`),
  ],
  [
    "atributo trocado (a v24 vira SECURITY INVOKER)",
    () => C().query(`ALTER FUNCTION ${F24.assinatura} SECURITY INVOKER`),
  ],
  [
    "sobrecarga (uma segunda create_marketplace_order_v23 em public)",
    () =>
      C().query(
        "CREATE FUNCTION public.create_marketplace_order_v23(p_x integer) RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$",
      ),
  ],
  [
    "funcao ausente (a v24 nao existe)",
    () => C().query(`DROP FUNCTION ${F24.assinatura}`),
  ],
];
for (const [rotulo, montar] of ESTADOS_ESTRANHOS) {
  prova(
    `PRE-VOO (estado estranho): ${rotulo} -> RECUSA (B1_BASELINE_DIVERGENT) sem escrever`,
    () =>
      emAntes(async () => {
        await montar();
        const foto = await C().query(
          "SELECT proname, md5(prosrc) AS h FROM pg_proc WHERE proname IN ('create_marketplace_order_v23', 'create_marketplace_order_v24') ORDER BY proname, h",
        );
        const r = await P.aplicar(MIG);
        assert.ok(r, `a migration devia recusar: ${rotulo}`);
        assert.match(r.erro, /B1_BASELINE_DIVERGENT/);
        assert.deepEqual(
          (
            await C().query(
              "SELECT proname, md5(prosrc) AS h FROM pg_proc WHERE proname IN ('create_marketplace_order_v23', 'create_marketplace_order_v24') ORDER BY proname, h",
            )
          ).rows,
          foto.rows,
          "o pre-voo escreveu",
        );
      }),
  );
}

prova(
  "PRE-VOO e' a trava (mutante morto): a migration SEM o bloco de pre-voo sobrescreve um corpo desconhecido; com ele, recusa",
  () =>
    emAntes(async () => {
      const d = DEF_ANTES.get(V23).replace(
        "AS $function$\n",
        () => "AS $function$\n    -- corpo desconhecido\n",
      );
      await C().query(d);
      const ini = MIG.indexOf("DO $preflight_20261696000000$");
      const fim =
        MIG.indexOf("END $preflight_20261696000000$;") +
        "END $preflight_20261696000000$;".length;
      assert.ok(ini > 0 && fim > ini);
      const semPreVoo =
        MIG.slice(0, ini) +
        MIG.slice(fim).replace(
          "current_setting('ikcous.pedidosemitem_atributos')::jsonb",
          "v_atributos",
        );
      // Sem a fotografia do pre-voo a comparacao do pos-voo some; o que importa aqui: o corpo desconhecido e' sobrescrito.
      const r = await P.aplicar(semPreVoo);
      assert.equal(
        r,
        null,
        `sem o pre-voo a migration devia aplicar sobre o corpo desconhecido: ${r?.erro}`,
      );
      assert.equal(
        Reflect.get(await hashes(), V23),
        F23.hashDesta,
        "o corpo desconhecido foi sobrescrito sem o pre-voo",
      );
    }),
);

prova(
  "POS-VOO: se uma das duas funcoes sair com o corpo errado, o pos-voo RECUSA e a transacao desfaz TUDO (nenhuma fica pela metade)",
  () =>
    emAntes(async () => {
      // Migration sabotada: a v24 e' instalada SEM a guarda (o corpo vigente). O pre-voo passa; o pos-voo reprova pelo hash.
      const mut = MIG.replace(DEF_DEPOIS.get(V24), () => DEF_ANTES.get(V24));
      assert.notEqual(mut, MIG);
      const antes = await prosrcs();
      const r = await P.aplicar(mut);
      assert.ok(r, "o pos-voo devia recusar");
      assert.match(r.erro, /POSVOO_20261696000000/);
      assert.deepEqual(await prosrcs(), antes, "a migration ficou pela metade");
      await esperarHashes("antes", "apos o pos-voo recusar");
    }),
);

prova(
  "DADO: o pedido vazio que o defeito deixou (e um pedido honesto) ficam IDENTICOS depois da migration (nenhuma linha lida ou reescrita); o seguinte vazio ja e' recusado",
  () =>
    emAntes(async () => {
      await semear(false);
      // No estado de ANTES a chamada vazia ainda cria o pedido fantasma: e' a linha que ja estava la.
      const fantasma = await pedir(
        "create_marketplace_order_v23",
        VISITANTE,
        "[]",
      );
      assert.equal(fantasma.erro, undefined, fantasma.erro);
      const honesto = await pedir(
        "create_marketplace_order_v23",
        CONTA,
        umItem(),
        {
          total: 100,
        },
      );
      assert.equal(honesto.erro, undefined, honesto.erro);
      const foto = async () => ({
        pedidos: (
          await C().query(
            "SELECT to_jsonb(o) AS o FROM public.marketplace_orders o ORDER BY o.id",
          )
        ).rows,
        itens: (
          await C().query(
            "SELECT to_jsonb(i) AS i FROM public.marketplace_order_items i ORDER BY i.id",
          )
        ).rows,
        produtos: (
          await C().query(
            "SELECT to_jsonb(p) AS p FROM public.produtos p ORDER BY p.id",
          )
        ).rows,
      });
      const antes = await foto();
      assert.equal(antes.pedidos.length, 2);
      assert.equal(antes.itens.length, 1, "so o pedido honesto tem item");
      assert.equal(await P.aplicar(MIG), null);
      await esperarHashes("depois", "apos aplicar");
      assert.deepEqual(await foto(), antes, "a migration mexeu em dado");
      // Depois: o vazio de hoje e' recusado, e o de antes continua onde estava (limpar e' decisao da lojista).
      const r = await pedir("create_marketplace_order_v23", VISITANTE, "[]");
      recusouComAFrase(r, "depois da migration");
      assert.deepEqual(await foto(), antes);
    }),
);

prova(
  "CONSULTAS: a meia-guarda (so a do pedido sem item, sem a do item malformado) reprova o md5 e a linha das duas guardas na 249a",
  () =>
    emAntes(async () => {
      assert.equal(await P.aplicar(MIG), null);
      assert.deepEqual(await P.consulta(A249), [], "o estado completo aprova");
      const meia = DEF_DEPOIS.get(V24).replace(GUARDA_ITEM, () => "");
      assert.notEqual(meia, DEF_DEPOIS.get(V24), "meia-guarda nao montada");
      assert.equal(meia.split("pedido_item_invalido: ").length, 1);
      await C().query(meia);
      assert.deepEqual(
        await P.consulta(A249),
        [
          `${V24}: corpo exato (md5)`,
          `${V24}: o corpo recusa o pedido sem item e o item malformado (as duas guardas, uma vez cada)`,
        ].sort(),
        "a 249a devia reprovar a meia-guarda pelo md5 e pela linha das guardas",
      );
    }),
);

const VIZINHAS = [
  "31a-conferir-endereco-da-compra-fica-no-pedido",
  "37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado",
  "47a-conferir-a-loja-escolhe-como-entrega-aplicado",
  "81a-conferir-compra-online-trava-preco-e-chave-aplicado",
  "89a-conferir-o-pedido-pelo-app-exige-conta-aplicado",
  "106a-conferir-o-pedido-de-visitante-na-entrega-tem-freio-aplicado",
  "111a-conferir-a-v23-recusa-o-pagamento-pelo-app-aplicado",
  "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado",
  "150a-conferir-o-pedido-guarda-quem-vai-receber-aplicado",
];

prova(
  "CONSULTAS: 249a/249b tem rol fechado de 9 linhas, positivas no estado certo; no outro estado reprovam EXATAMENTE o corpo e a guarda das duas funcoes; as vizinhas aceitam o corpo novo",
  () =>
    emAntes(async () => {
      const esperadasRuins = FUNCOES.flatMap((f) => [
        `${f.nome}: corpo exato (md5)`,
        `${f.nome}: o corpo recusa o pedido sem item e o item malformado (as duas guardas, uma vez cada)`,
      ]).sort();
      for (const [estado, boa, ma] of [
        ["antes", B249, A249],
        ["depois", A249, B249],
      ]) {
        await instalarAntes();
        if (estado === "depois") assert.equal(await P.aplicar(MIG), null);
        assert.deepEqual(
          await P.consulta(boa),
          [],
          `a consulta certa para o estado ${estado} devia aprovar tudo`,
        );
        assert.deepEqual(
          await P.consulta(ma),
          esperadasRuins,
          `a consulta do outro estado devia reprovar so os corpos (estado ${estado})`,
        );
      }
      // ACL aberta e atributos trocados reprovam a linha certa (estado DEPOIS, ja aplicado acima).
      await C().query("SAVEPOINT acl");
      await C().query(`GRANT EXECUTE ON FUNCTION ${F23.assinatura} TO PUBLIC`);
      assert.deepEqual(await P.consulta(A249), [
        `${V23}: EXECUTE para anon, authenticated e service_role, sem PUBLIC`,
      ]);
      await C().query("ROLLBACK TO SAVEPOINT acl");
      await C().query("SAVEPOINT attr");
      await C().query(`ALTER FUNCTION ${F24.assinatura} SECURITY INVOKER`);
      assert.deepEqual(await P.consulta(A249), [
        `${V24}: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno uuid)`,
      ]);
      await C().query("ROLLBACK TO SAVEPOINT attr");
      // As vizinhas aceitam o corpo novo: nenhuma linha de CORPO das duas funcoes reprova no estado DEPOIS.
      for (const n of VIZINHAS) {
        const linhas = (await C().query(P.lerConsulta(n))).rows;
        const reprovadas = linhas.filter((l) => l.ok !== true);
        assert.deepEqual(
          reprovadas.map((l) => JSON.stringify(l)),
          [],
          `${n}: nao aceita o corpo da 20261696000000`,
        );
      }
    }),
);

async function main() {
  await P.conectar();
  try {
    await P.conexao().query(
      "GRANT USAGE ON SCHEMA auth TO authenticated, anon",
    );
    await P.executar("o pedido sem item e recusado");
  } finally {
    await P.conexao().end();
  }
}
main().catch((e) => P.falhar("FALHOU", e.stack || e.message));
