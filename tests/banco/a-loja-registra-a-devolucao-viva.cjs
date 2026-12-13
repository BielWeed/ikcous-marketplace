"use strict";

// Prova viva da 20261716000000 (só Postgres efêmero; roda ISOLADA, num clone, pelo rodar-isolado.cjs): a loja registra a devolução
// de pedido já finalizado e pago na mão (inclui venda de balcão sem conta). O corpo de solicitar_devolucao (20261698000000) mudou
// para devolucao__abrir(p_origem, ...); a devolução pedida pela cliente NÃO pode mudar um centavo.
//
// O que ela mede (cada cenário numa transação desfeita, salvo a corrida, que grava num clone):
//   não muda     200 pedidos gerados (a semente da prova da 1698: 2 a 4 linhas, cupom fixo ou em %, frete, devolução inteira ou
//                parcial, desistência ou defeito): a devolução pedida pela cliente grava A MESMA linha e os mesmos itens antes (corpo
//                da 1698 reposto) e depois; e no pedido pago na mão a porta da loja grava o mesmo dinheiro que a da cliente;
//   porta nova   balcão sem conta (user_id NULO, 'recebida', histórico 'loja', zero aviso sem dono, conclusão em reembolso manual sem
//                order_refunds); balcão com conta (a dona é a cliente, avisada e enxerga); pedido nacional despachado pago na mão
//                entra como entrega_na_loja; a RPC da loja sai com admin logado no papel authenticated;
//   recusas      pago no app (payment_method 'online' ou gateway_payment_id), não admin, admin rebaixado, anônimo, pedido não entregue,
//                não pago, fora do prazo, reembolso de balcão por desistência, item repetido/vazio/a mais, segunda com a primeira aberta;
//   atômica      se o recebimento falha no meio, nada fica;
//   nacional     admin_devolucao_registrar leva aprovada -> recebida num pedido nacional (etiqueta/envio), sem passar por em_transito;
//   corrida      duas conexões no mesmo pedido (loja x loja e loja x cliente): uma grava, a outra espera a trava e recebe 23505;
//   mutantes     sem a recusa do MP, sem a posse na porta da cliente, sem a forma fixa, com o dono errado, exigindo foto da loja e sem
//                o ajuste do centavo: cada um troca UM trecho do corpo (alvo único) e o cenário correspondente CAI;
//   migration    pré-voo recusa corpo desconhecido e base sem a 1715; reaplicar 2x e CRLF; rollback devolve o corpo da 1698 byte a
//                byte com os mesmos atributos e ACL e não toca em devolução registrada; conferência sabotada derruba tudo; fichas.

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos do repositório (migrations, rollbacks e fichas), nunca entrada externa. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

const ARQUIVO =
  "20261716000000_a_loja_registra_a_devolucao_do_pedido_pago_na_mao.sql";
const RAIZ = path.join(__dirname, "..", "..");
const lerDe = (...p) =>
  fs.readFileSync(path.join(RAIZ, ...p), "utf8").replace(/\r\n/g, "\n");
const lerSql = (n) => lerDe("supabase", "migrations", n);
const ficha = (n) => lerDe("scripts", "publicacao", "consultas", `${n}.sql`);
const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");
const MIGRATION = lerSql(ARQUIVO);
const ROLLBACK = lerSql(`rollback-manual-${ARQUIVO}`);

const SOLIC =
  "public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])";
const ABRIR =
  "public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])";
const PORTA =
  "public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)";
const H_1698 = "2419b89c75e56b081d99c5ed943a8aef";
const F_A = "268a-conferir-a-loja-registra-a-devolucao-aplicado";
const F_B = "268b-antes-a-loja-registra-a-devolucao-base-vigente";

const U_CLIENTE = "a7160000-0000-4000-8000-000000000001";
const U_ADMIN = "a7160000-0000-4000-8000-000000000002";
const U_REBAIXADO = "a7160000-0000-4000-8000-000000000003";
const U_OUTRA = "a7160000-0000-4000-8000-000000000004";
const P_CAMISA = "a716aaaa-0000-4000-8000-000000000001";

/* eslint-disable security/detect-object-injection, security/detect-non-literal-regexp -- chaves e padrões literais desta prova, sem entrada externa. */
/** A definição (CREATE ... tag;) de uma função dentro de um arquivo, e o corpo dela. */
function definicao(texto, nome, tag) {
  const ini = texto.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert.ok(ini >= 0, `o texto não define ${nome}`);
  const abre = texto.indexOf(`AS ${tag}`, ini) + `AS ${tag}`.length;
  const fecha = texto.indexOf(`${tag};`, abre);
  return {
    def: texto.slice(ini, fecha + tag.length + 1),
    corpo: texto.slice(abre, fecha),
  };
}
const NOVO_ABRIR = definicao(MIGRATION, "devolucao__abrir", "$$");
assert.equal(
  md5(definicao(ROLLBACK, "solicitar_devolucao", "$$").corpo),
  H_1698,
  "o rollback tem de trazer o corpo da 1698 byte a byte",
);

async function valor(c, sql, params = []) {
  const r = await c.query(sql, params);
  return r.rows[0] ? r.rows[0][Object.keys(r.rows[0])[0]] : undefined;
}
const linha = async (c, sql, params = []) =>
  (await c.query(sql, params)).rows[0];
const logar = (c, id) =>
  c.query("SELECT set_config('app.rpc.user_id', $1, true)", [id ?? ""]);
const hashVivo = (c, f) =>
  valor(
    c,
    "SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = to_regprocedure($1)",
    [f],
  );
const reais = (centavos) => (centavos / 100).toFixed(2);

async function semear(c) {
  await c.query(
    "INSERT INTO public.store_config (id, origin_cep) VALUES (1, '38500-000') ON CONFLICT (id) DO NOTHING",
  );
  for (const [id, papel, meta] of [
    [U_CLIENTE, "customer", "{}"],
    [U_OUTRA, "customer", "{}"],
    [U_ADMIN, "admin", '{"role":"admin"}'],
    // Rebaixado: o JWT/auth.users ainda diz admin, o profiles não.
    [U_REBAIXADO, "customer", '{"role":"admin"}'],
  ]) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@loja.test', $2::jsonb) ON CONFLICT (id) DO NOTHING",
      [id, meta],
    );
    await c.query(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa sintética', $2) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role",
      [id, papel],
    );
  }
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, categoria)
     VALUES ($1, 'Camisa da Prova', 59.90, 100000, true, 'Camisas') ON CONFLICT (id) DO NOTHING`,
    [P_CAMISA],
  );
}

/**
 * Pedido ENTREGUE. Padrão: pago na mão (pix, recebido_na_entrega, sem gateway), online, entrega local, há 2 dias. `linhas`:
 * [{ precoC, qtd }] em centavos.
 */
async function pedido(
  c,
  {
    linhas = [{ precoC: 5990, qtd: 1 }],
    cupomC = 0,
    freteC = 0,
    dono = U_CLIENTE,
    canal = "online",
    forma = "pix",
    pagamento = "recebido_na_entrega",
    gateway = null,
    envio = "local-delivery",
    status = "delivered",
    dias = 2,
  } = {},
) {
  const sub = linhas.reduce((s, l) => s + l.precoC * l.qtd, 0);
  const id = crypto.randomUUID();
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, discount, shipping, status, canal,
        payment_method, payment_status, paid_at, gateway_payment_id)
     VALUES ($1, $2, 'Pessoa sintética', jsonb_build_object('whatsapp', '5534999990000', 'shipping_option_id', $3::text),
             $4, $5, $6, $7, $8, $9, $10, $11, now(), $12)`,
    [
      id,
      dono,
      envio,
      reais(Math.max(sub - cupomC, 0) + freteC),
      reais(sub),
      reais(cupomC),
      reais(freteC),
      status,
      canal,
      forma,
      pagamento,
      gateway,
    ],
  );
  const itens = [];
  for (const l of linhas) {
    const itemId = crypto.randomUUID();
    itens.push(itemId);
    await c.query(
      `INSERT INTO public.marketplace_order_items (id, order_id, product_id, product_name, quantity, price)
       VALUES ($1, $2, $3, 'Camisa da Prova', $4, $5)`,
      [itemId, id, P_CAMISA, l.qtd, reais(l.precoC)],
    );
  }
  if (status === "delivered")
    await c.query(
      `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
       VALUES ($1, 'shipping', 'delivered', now() - make_interval(days => $2::int))`,
      [id, dias],
    );
  return { id, itens, linhas };
}

const partesDe = (p, partes) =>
  JSON.stringify(
    (partes ?? p.linhas.map((l, i) => ({ i, qtd: l.qtd }))).map(
      ({ i, qtd }) => ({ order_item_id: p.itens[i], quantidade: qtd }),
    ),
  );

/** A porta da loja, como o admin no papel authenticated (o caminho do PostgREST). */
async function naLoja(
  c,
  p,
  {
    partes,
    motivo = "defeito",
    resolucao = "reembolso",
    quem = U_ADMIN,
    detalhe = null,
    itensJson,
  } = {},
) {
  await logar(c, quem);
  await c.query("SET ROLE authenticated");
  try {
    return (
      await c.query(
        "SELECT public.admin_devolucao_registrar_na_loja($1::uuid, $2::jsonb, $3, $4, $5) AS r",
        [p.id, itensJson ?? partesDe(p, partes), motivo, detalhe, resolucao],
      )
    ).rows[0].r;
  } finally {
    // Depois de um erro a transação fica abortada até o ROLLBACK TO do chamador; o RESET roda lá.
    await c.query("RESET ROLE").catch(() => {});
  }
}

async function daCliente(
  c,
  p,
  {
    partes,
    motivo = "desisti",
    resolucao = "reembolso",
    metodo = "entrega_na_loja",
    fotos,
    quem = U_CLIENTE,
  } = {},
) {
  await logar(c, quem);
  const vicio = motivo === "defeito";
  return (
    await c.query(
      "SELECT public.solicitar_devolucao($1::uuid, $2::jsonb, $3, NULL, $4, $5, $6::text[]) AS r",
      [
        p.id,
        partesDe(p, partes),
        motivo,
        resolucao,
        metodo,
        fotos ?? (vicio ? [`${quem}/foto.jpg`] : []),
      ],
    )
  ).rows[0].r;
}

async function ateRecebida(c, id) {
  await logar(c, U_ADMIN);
  await c.query("SELECT public.admin_devolucao_decidir($1::uuid, true)", [id]);
  await c.query(
    "SELECT public.admin_devolucao_registrar($1::uuid, 'recebida')",
    [id],
  );
}

const devolucoesDo = (c, pedidoId) =>
  valor(c, "SELECT count(*)::int FROM public.devolucoes WHERE order_id = $1", [
    pedidoId,
  ]);
const avisosSemDono = (c) =>
  valor(
    c,
    "SELECT count(*)::int FROM public.notificacoes WHERE usuario_id IS NULL",
  );

/** Recusa dentro de um savepoint, conferindo o SQLSTATE e que nenhuma devolução ficou no pedido. */
async function recusa(c, fn, { codigo, mensagem, pedidoId } = {}) {
  await c.query("SAVEPOINT recusa");
  let erro = null;
  try {
    await fn();
  } catch (e) {
    erro = e;
  }
  await c.query("ROLLBACK TO SAVEPOINT recusa");
  await c.query("RESET ROLE");
  await c.query("RELEASE SAVEPOINT recusa");
  assert.ok(erro, "esperava uma recusa e passou");
  if (codigo) assert.equal(erro.code, codigo, erro.message);
  if (mensagem) assert.match(erro.message, mensagem);
  if (pedidoId) assert.equal(await devolucoesDo(c, pedidoId), 0);
}

/** Venda de balcão de verdade (registrar_venda_presencial), como o admin. */
async function balcao(c, { cliente = null, quantidade = 3, cupom = 20 } = {}) {
  await logar(c, U_ADMIN);
  const { id } = await linha(
    c,
    `SELECT (public.registrar_venda_presencial($1::jsonb, 'cash', $2::uuid, NULL, NULL, $3, 'desconto de balcão') #>> '{order,id}')::uuid AS id`,
    [
      JSON.stringify([
        { product_id: P_CAMISA, variant_id: null, quantity: quantidade },
      ]),
      cliente,
      cupom,
    ],
  );
  const itens = (
    await c.query(
      "SELECT id, quantity FROM public.marketplace_order_items WHERE order_id = $1",
      [id],
    )
  ).rows;
  return {
    id,
    itens: itens.map((i) => i.id),
    linhas: itens.map((i) => ({ qtd: i.quantity })),
  };
}

const PROVAS = [];
function prova(nome, corpo) {
  PROVAS.push({
    nome,
    corpo: async (c) => {
      await c.query("BEGIN");
      try {
        await semear(c);
        await corpo(c);
      } finally {
        await c.query("ROLLBACK");
      }
    },
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Equivalência: os pedidos gerados da prova da 1698 (mesma semente e mesmas faixas), mais frete, motivo e devolução parcial.
function gerador(semente) {
  let x = semente;
  return (n) => {
    x ^= (x << 13) >>> 0;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    x >>>= 0;
    return x % n;
  };
}
function cenarios(quantos = 200) {
  const sorteio = gerador(20261698);
  return Array.from({ length: quantos }, (_, n) => {
    const quantas = 2 + sorteio(3);
    const linhas = Array.from({ length: quantas }, () => ({
      precoC: 500 + sorteio(11500),
      qtd: 1 + sorteio(3),
    }));
    const soma = linhas.reduce((s, l) => s + l.precoC * l.qtd, 0);
    const cupomC =
      n % 2 === 0
        ? Math.min(500 + sorteio(4500), soma - 1)
        : Math.round((soma * (5 + sorteio(26))) / 100);
    const freteC = n % 3 === 0 ? 0 : 500 + sorteio(3000);
    // A cada 4, parcial: só a primeira linha, uma unidade.
    const partes = n % 4 === 3 ? [{ i: 0, qtd: 1 }] : undefined;
    const motivo = n % 5 === 0 ? "defeito" : "desisti";
    return { linhas, cupomC, freteC, partes, motivo };
  });
}
/** A devolução como ficou gravada, sem os ids e relógios (que mudam a cada chamada). */
const retratoDe = (c, id) =>
  valor(
    c,
    `SELECT jsonb_build_object(
        'd', to_jsonb(d) - ARRAY['id','protocolo','created_at','updated_at','aprovada_em','recebida_em'],
        'itens', (SELECT jsonb_agg(to_jsonb(i) - ARRAY['id','devolucao_id'] ORDER BY i.order_item_id)
                    FROM public.devolucao_itens i WHERE i.devolucao_id = d.id))::text
       FROM public.devolucoes d WHERE d.id = $1`,
    [id],
  );
const dinheiroDe = (c, id) =>
  valor(
    c,
    `SELECT jsonb_build_object('itens', d.valor_itens, 'frete', d.valor_frete_ida, 'tipo', d.tipo, 'prazo', d.prazo_ate,
        'linhas', (SELECT jsonb_agg(jsonb_build_object('i', i.order_item_id, 'q', i.quantidade, 'u', i.valor_unitario) ORDER BY i.order_item_id)
                     FROM public.devolucao_itens i WHERE i.devolucao_id = d.id))::text
       FROM public.devolucoes d WHERE d.id = $1`,
    [id],
  );

prova(
  "(não muda) 200 pedidos gerados: a devolução pedida pela cliente grava a mesma linha e os mesmos itens antes (corpo da 1698) e depois",
  async (c) => {
    const todos = [];
    for (const cen of cenarios()) {
      // Os da 1698: pagos pelo app (online + gateway).
      todos.push({
        cen,
        p: await pedido(c, {
          ...cen,
          forma: "online",
          pagamento: "pago",
          gateway: `ORD-1716-${crypto.randomUUID().slice(0, 8)}`,
        }),
      });
    }
    const colher = async () => {
      const r = [];
      await c.query("SAVEPOINT rodada");
      for (const { cen, p } of todos) {
        const d = await daCliente(c, p, cen);
        r.push(await retratoDe(c, d.id));
      }
      await c.query("ROLLBACK TO SAVEPOINT rodada");
      return r;
    };
    const depois = await colher();
    await c.query("SAVEPOINT antigo");
    await c.query(ROLLBACK);
    assert.equal(await hashVivo(c, SOLIC), H_1698);
    const antes = await colher();
    await c.query("ROLLBACK TO SAVEPOINT antigo");
    assert.equal(antes.length, 200);
    for (let i = 0; i < antes.length; i++)
      assert.equal(depois[i], antes[i], `pedido gerado ${i} mudou`);
    assert.ok(
      antes.some((t) => JSON.parse(t).d.valor_frete_ida > 0),
      "a amostra precisa ter frete devolvido",
    );
  },
);

prova(
  "(mesmo dinheiro) 200 pedidos pagos na mão: a porta da loja grava o mesmo valor, frete, tipo, prazo e itens que a da cliente",
  async (c) => {
    let i = 0;
    for (const cen of cenarios()) {
      const p = await pedido(c, cen);
      await c.query("SAVEPOINT lados");
      const d = await daCliente(c, p, cen);
      await ateRecebida(c, d.id);
      const cliente = await dinheiroDe(c, d.id);
      await c.query("ROLLBACK TO SAVEPOINT lados");
      const l = await naLoja(c, p, cen);
      assert.equal(l.status, "recebida");
      assert.equal(await dinheiroDe(c, l.id), cliente, `pedido gerado ${i}`);
      await c.query("ROLLBACK TO SAVEPOINT lados");
      await c.query("RELEASE SAVEPOINT lados");
      i += 1;
    }
    assert.equal(i, 200);
  },
);

prova(
  "(o exemplo) 3 x R$ 59,90 no balcão com desconto de R$ 20,00, sem conta: 159,70, 'recebida', dono nulo, origem 'loja', zero aviso sem dono; concluir em reembolso é manual, sem order_refunds",
  async (c) => {
    const p = await balcao(c);
    const semDonoAntes = await avisosSemDono(c);
    const r = await naLoja(c, p, { detalhe: "  costura aberta " });
    assert.equal(r.status, "recebida");
    assert.equal(r.tipo, "vicio");
    const d = await linha(
      c,
      "SELECT user_id, origem, status, valor_itens::text, metodo_retorno, modalidade, fotos, detalhe, order_id FROM public.devolucoes WHERE id = $1",
      [r.id],
    );
    assert.equal(d.user_id, null);
    assert.equal(d.origem, "loja");
    assert.equal(d.status, "recebida");
    assert.equal(d.valor_itens, "159.70");
    assert.equal(d.metodo_retorno, "entrega_na_loja");
    assert.deepEqual(d.fotos, []);
    assert.equal(d.detalhe, "costura aberta");
    const eventos = (
      await c.query(
        "SELECT para_status, ator, created_by FROM public.devolucao_eventos WHERE devolucao_id = $1 ORDER BY created_at, para_status DESC",
        [r.id],
      )
    ).rows;
    assert.deepEqual(eventos.map((e) => e.para_status).sort(), [
      "aprovada",
      "recebida",
      "solicitada",
    ]);
    assert.deepEqual(
      [...new Set(eventos.map((e) => `${e.ator}:${e.created_by}`))],
      [`loja:${U_ADMIN}`],
    );
    assert.equal(await avisosSemDono(c), semDonoAntes);

    await logar(c, U_ADMIN);
    const itens = (
      await c.query(
        "SELECT id FROM public.devolucao_itens WHERE devolucao_id = $1",
        [r.id],
      )
    ).rows.map((i) => ({ item_id: i.id, condicao: "nova", reestocar: true }));
    const fim = (
      await c.query(
        "SELECT public.admin_devolucao_concluir($1::uuid, 'reembolso', $2::jsonb) AS r",
        [r.id, JSON.stringify(itens)],
      )
    ).rows[0].r;
    assert.equal(fim.status, "concluida");
    assert.equal(fim.reembolso_manual, true);
    assert.equal(fim.refund_id, null);
    assert.equal(
      await valor(
        c,
        "SELECT count(*)::int FROM public.order_refunds WHERE order_id = $1",
        [p.id],
      ),
      0,
    );
    assert.equal(await avisosSemDono(c), semDonoAntes, "nem na conclusão");
  },
);

prova(
  "(com conta) venda de balcão de uma cliente: a devolução é dela, ela é avisada e enxerga; nenhum aviso sem dono",
  async (c) => {
    const p = await balcao(c, { cliente: U_CLIENTE });
    const semDonoAntes = await avisosSemDono(c);
    const r = await naLoja(c, p);
    assert.equal(
      await valor(c, "SELECT user_id FROM public.devolucoes WHERE id = $1", [
        r.id,
      ]),
      U_CLIENTE,
    );
    const titulos = async (id) =>
      (
        await c.query(
          "SELECT titulo FROM public.notificacoes WHERE usuario_id = $1 AND dados ->> 'devolucao_id' = $2 ORDER BY titulo",
          [U_CLIENTE, id],
        )
      ).rows.map((l) => l.titulo);
    // A peça já está na loja: nada de "aprovada, veja as instruções"; só o recebimento.
    assert.deepEqual(await titulos(r.id), ["Produto recebido pela loja"]);
    // A pedida pela própria cliente continua avisando a aprovação.
    const dela = await daCliente(c, await pedido(c));
    await logar(c, U_ADMIN);
    await c.query("SELECT public.admin_devolucao_decidir($1::uuid, true)", [
      dela.id,
    ]);
    assert.deepEqual(await titulos(dela.id), ["Devolução aprovada"]);
    assert.equal(await avisosSemDono(c), semDonoAntes);
    await logar(c, U_CLIENTE);
    const lista = await valor(
      c,
      "SELECT public.devolucoes_do_pedido($1::uuid)::text",
      [p.id],
    );
    assert.match(lista, new RegExp(r.id));
  },
);

prova(
  "(nacional) pedido despachado pago na mão: a loja recebe no balcão (entrega_na_loja); a cliente nesse pedido não pode escolher isso; e uma devolução nacional da cliente vai de aprovada a recebida",
  async (c) => {
    const p = await pedido(c, { envio: "correios-pac", freteC: 1500 });
    await recusa(c, () => daCliente(c, p), {
      codigo: "22023",
      mensagem: /forma de devolver/,
      pedidoId: p.id,
    });
    const r = await naLoja(c, p, { motivo: "desisti" });
    const d = await linha(
      c,
      "SELECT modalidade, metodo_retorno, status, tipo FROM public.devolucoes WHERE id = $1",
      [r.id],
    );
    assert.deepEqual(
      [d.modalidade, d.metodo_retorno, d.status, d.tipo],
      ["nacional", "entrega_na_loja", "recebida", "arrependimento"],
    );

    const outro = await pedido(c, { envio: "correios-pac" });
    const c1 = await daCliente(c, outro, { metodo: "envio_proprio" });
    await ateRecebida(c, c1.id);
    assert.equal(
      await valor(c, "SELECT status FROM public.devolucoes WHERE id = $1", [
        c1.id,
      ]),
      "recebida",
    );
  },
);

prova(
  "(pago no app) payment_method 'online' ou gateway_payment_id preenchido: a loja é recusada e nada é gravado; a cliente continua podendo",
  async (c) => {
    for (const opcoes of [
      { forma: "online", pagamento: "pago" },
      { forma: "online", pagamento: "pago", gateway: "ORD-1" },
      { forma: "pix", pagamento: "pago", gateway: "ORD-2" },
    ]) {
      const p = await pedido(c, opcoes);
      await recusa(c, () => naLoja(c, p), {
        codigo: "22023",
        mensagem: /Mercado Pago/,
        pedidoId: p.id,
      });
      await daCliente(c, p);
    }
  },
);

prova(
  "(quem pode) cliente, dona do pedido ou não, admin rebaixado, anônimo e service_role são recusados; devolucao__abrir não é alcançável pela API",
  async (c) => {
    const p = await pedido(c);
    for (const quem of [U_CLIENTE, U_OUTRA, U_REBAIXADO, null]) {
      await recusa(c, () => naLoja(c, p, { quem }), {
        codigo: "42501",
        pedidoId: p.id,
      });
    }
    for (const papel of ["anon", "service_role"]) {
      await recusa(
        c,
        async () => {
          await logar(c, U_ADMIN);
          await c.query(`SET ROLE ${papel}`);
          await c.query(
            "SELECT public.admin_devolucao_registrar_na_loja($1::uuid, $2::jsonb, 'defeito', NULL, 'reembolso')",
            [p.id, partesDe(p)],
          );
        },
        { codigo: "42501", pedidoId: p.id },
      );
    }
    for (const origem of ["cliente", "loja"]) {
      await recusa(
        c,
        async () => {
          await logar(c, U_ADMIN);
          await c.query("SET ROLE authenticated");
          await c.query(
            "SELECT public.devolucao__abrir($1, $2::uuid, $3::jsonb, 'defeito', NULL, 'reembolso', 'entrega_na_loja', '{}'::text[])",
            [origem, p.id, partesDe(p)],
          );
        },
        { codigo: "42501", mensagem: /permission denied/, pedidoId: p.id },
      );
    }
    // A porta da cliente segue só da dona.
    for (const quem of [U_OUTRA, U_ADMIN]) {
      await recusa(c, () => daCliente(c, p, { quem, fotos: [] }), {
        codigo: "P0002",
        pedidoId: p.id,
      });
    }
  },
);

prova(
  "(as regras da loja valem igual) não entregue, não pago, fora do prazo, reembolso de desistência no balcão, itens errados, inexistente e segunda devolução",
  async (c) => {
    const casos = [
      [{ status: "shipping" }, {}, "22023", /depois que o pedido for entregue/],
      [{ pagamento: "aguardando" }, {}, "22023", /não tem pagamento/],
      [{ dias: 100 }, {}, "22023", /prazo/],
      [{ dias: 40 }, { motivo: "desisti" }, "22023", /prazo/],
      [
        { canal: "presencial" },
        { motivo: "desisti" },
        "22023",
        /troca ou vale/,
      ],
      [{}, { itensJson: "[]" }, "22023", /ao menos um item/],
      [{}, { partes: [{ i: 0, qtd: 2 }] }, "22023", /Quantidade/],
      [
        {},
        {
          partes: [
            { i: 0, qtd: 1 },
            { i: 0, qtd: 1 },
          ],
        },
        "22023",
        /repetido/,
      ],
      [{}, { motivo: "qualquer" }, "22023", /motivo/],
      [{}, { resolucao: "dinheiro" }, "22023", /resolver/],
    ];
    for (const [doPedido, daChamada, codigo, mensagem] of casos) {
      const p = await pedido(c, doPedido);
      await recusa(c, () => naLoja(c, p, daChamada), {
        codigo,
        mensagem,
        pedidoId: p.id,
      });
    }
    await recusa(
      c,
      () => naLoja(c, { id: crypto.randomUUID(), itens: [], linhas: [] }, {}),
      { codigo: "P0002" },
    );
    const p = await pedido(c, { linhas: [{ precoC: 1000, qtd: 2 }] });
    await naLoja(c, p, { partes: [{ i: 0, qtd: 1 }] });
    await recusa(c, () => naLoja(c, p, { partes: [{ i: 0, qtd: 1 }] }), {
      codigo: "23505",
    });
    await recusa(c, () => daCliente(c, p, { partes: [{ i: 0, qtd: 1 }] }), {
      codigo: "23505",
    });
    assert.equal(await devolucoesDo(c, p.id), 1);
  },
);

prova(
  "(atômica) se o recebimento falha no meio, não fica devolução, item, histórico nem aviso",
  async (c) => {
    await c.query(`CREATE FUNCTION public.prova_falha_recebida() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN IF NEW.status = 'recebida' THEN RAISE EXCEPTION 'falha da prova'; END IF; RETURN NEW; END $f$`);
    await c.query(
      "CREATE TRIGGER prova_falha BEFORE UPDATE ON public.devolucoes FOR EACH ROW EXECUTE FUNCTION public.prova_falha_recebida()",
    );
    const contar = () =>
      valor(
        c,
        `SELECT concat_ws('/', (SELECT count(*) FROM public.devolucoes), (SELECT count(*) FROM public.devolucao_itens),
            (SELECT count(*) FROM public.devolucao_eventos), (SELECT count(*) FROM public.notificacoes))`,
      );
    const p = await pedido(c);
    const antes = await contar();
    await recusa(c, () => naLoja(c, p), {
      mensagem: /falha da prova/,
      pedidoId: p.id,
    });
    assert.equal(await contar(), antes);
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
// Mutantes: troca UM trecho do corpo vivo (alvo único) e mede o que o trecho garante.
async function mutar(c, alvo, por) {
  assert.equal(NOVO_ABRIR.def.split(alvo).length - 1, 1, `alvo: ${alvo}`);
  await c.query(NOVO_ABRIR.def.replace(alvo, () => por));
}

prova(
  "(mutantes) sem a recusa do MP, sem a posse, sem a forma fixa, com o dono errado, exigindo foto da loja e sem o ajuste do centavo, o comportamento medido muda",
  async (c) => {
    const rodar = async (alvo, por, medir) => {
      await c.query("SAVEPOINT mutante");
      await mutar(c, alvo, por);
      await medir();
      await c.query("ROLLBACK TO SAVEPOINT mutante");
      await c.query("RELEASE SAVEPOINT mutante");
    };
    const mp = await pedido(c, { forma: "online", pagamento: "pago" });
    await rodar(
      "IF p_origem = 'loja' AND (v_o.payment_method = 'online' OR v_o.gateway_payment_id IS NOT NULL) THEN",
      "IF false THEN",
      async () => {
        await naLoja(c, mp);
        assert.equal(await devolucoesDo(c, mp.id), 1, "o MP entraria");
      },
    );
    const alheio = await pedido(c);
    await rodar(
      "IF NOT FOUND OR (p_origem IS DISTINCT FROM 'loja' AND v_o.user_id IS DISTINCT FROM v_uid) THEN",
      "IF NOT FOUND THEN",
      async () => {
        await daCliente(c, alheio, { quem: U_OUTRA });
        assert.equal(
          await devolucoesDo(c, alheio.id),
          1,
          "qualquer conta abriria",
        );
      },
    );
    const nacional = await pedido(c, { envio: "correios-pac" });
    await rodar(
      "    p_metodo := 'entrega_na_loja';\n",
      "    IF NOT (p_metodo = ANY (v_metodos)) THEN RAISE EXCEPTION 'forma' USING ERRCODE = '22023'; END IF;\n",
      async () =>
        recusa(c, () => naLoja(c, nacional), {
          codigo: "22023",
          pedidoId: nacional.id,
        }),
    );
    const daDona = await pedido(c);
    await rodar(
      "v_id, v_protocolo, v_o.id, v_o.user_id,",
      "v_id, v_protocolo, v_o.id, v_uid,",
      async () => {
        const r = await naLoja(c, daDona);
        assert.equal(
          await valor(
            c,
            "SELECT user_id FROM public.devolucoes WHERE id = $1",
            [r.id],
          ),
          U_ADMIN,
          "a devolução ficaria no nome de quem atende",
        );
      },
    );
    const semFoto = await pedido(c);
    await rodar(
      "IF p_origem IS DISTINCT FROM 'loja' AND v_vicio",
      "IF v_vicio",
      async () =>
        recusa(c, () => naLoja(c, semFoto), {
          codigo: "22023",
          mensagem: /foto/,
          pedidoId: semFoto.id,
        }),
    );
    const camisas = await pedido(c, {
      linhas: [
        { precoC: 5990, qtd: 1 },
        { precoC: 5990, qtd: 1 },
        { precoC: 5990, qtd: 1 },
      ],
      cupomC: 2000,
    });
    await rodar(
      "IF round(v_soma_dos_itens, 2) = round(v_o.subtotal, 2) THEN",
      "IF false THEN",
      async () => {
        const r = await naLoja(c, camisas);
        assert.equal(
          await valor(
            c,
            "SELECT valor_itens::text FROM public.devolucoes WHERE id = $1",
            [r.id],
          ),
          "159.69",
        );
      },
    );
    const r = await naLoja(c, camisas);
    assert.equal(
      await valor(
        c,
        "SELECT valor_itens::text FROM public.devolucoes WHERE id = $1",
        [r.id],
      ),
      "159.70",
    );
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
const atributos = (c) =>
  valor(
    c,
    "SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
    [SOLIC],
  );
const retrato = (c) =>
  valor(
    c,
    "SELECT COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.id), '[]'::jsonb)::text FROM public.devolucoes d",
  );
const existe = (c, f) =>
  valor(c, "SELECT to_regprocedure($1) IS NOT NULL", [f]);
async function conferirFicha(c, nome, esperado) {
  const { rows } = await c.query(ficha(nome));
  assert.ok(rows.length >= 4, nome);
  assert.equal(
    rows.every((r) => r.ok === true),
    esperado,
    `${nome}: ${JSON.stringify(rows.filter((r) => !r.ok))}`,
  );
}

prova(
  "(migration) rollback devolve o corpo da 1698 byte a byte, com os mesmos atributos e ACL, sem tocar em devolução; reaplicar 2x e CRLF; fichas 268a/268b",
  async (c) => {
    const p = await balcao(c);
    await naLoja(c, p);
    await conferirFicha(c, F_A, true);
    await conferirFicha(c, F_B, false);
    const attr = await atributos(c);
    const linhas = await retrato(c);
    await c.query(ROLLBACK);
    await c.query(ROLLBACK);
    assert.equal(await hashVivo(c, SOLIC), H_1698);
    assert.equal(await existe(c, ABRIR), false);
    assert.equal(await existe(c, PORTA), false);
    assert.equal(await atributos(c), attr);
    assert.equal(await retrato(c), linhas, "devolução registrada fica");
    await conferirFicha(c, F_A, false);
    await conferirFicha(c, F_B, true);
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    assert.equal(await atributos(c), attr);
    assert.equal(await retrato(c), linhas);
    await conferirFicha(c, F_A, true);
    await conferirFicha(c, F_B, false);
  },
);

prova(
  "(migration) recusa sem a 1715, com corpo desconhecido ou porta alheia, sem escrever; conferência sabotada derruba tudo; rollback da 1715 recusa com a 1716 no ar",
  async (c) => {
    await recusa(
      c,
      () =>
        c.query(
          lerSql(
            "rollback-manual-20261715000000_a_devolucao_aguenta_nao_ter_dono.sql",
          ),
        ),
      { mensagem: /rode antes o rollback da 20261716000000/ },
    );
    await c.query("SAVEPOINT sem1715");
    await c.query(ROLLBACK);
    await c.query(
      lerSql(
        "rollback-manual-20261715000000_a_devolucao_aguenta_nao_ter_dono.sql",
      ),
    );
    await recusa(c, () => c.query(MIGRATION), {
      mensagem: /aplique a 20261715000000 antes/,
    });
    assert.equal(await hashVivo(c, SOLIC), H_1698);
    await c.query("ROLLBACK TO SAVEPOINT sem1715");

    for (const funcao of [SOLIC, ABRIR, PORTA]) {
      await c.query("SAVEPOINT alheio");
      const def = await valor(
        c,
        "SELECT pg_get_functiondef(to_regprocedure($1))",
        [funcao],
      );
      const i = def.indexOf("BEGIN");
      await c.query(`${def.slice(0, i)}-- alheio\n${def.slice(i)}`);
      const estranho = await hashVivo(c, funcao);
      for (const sql of [MIGRATION, ROLLBACK]) {
        await recusa(c, () => c.query(sql), {
          mensagem: /B1_BASELINE_DIVERGENT/,
        });
        assert.equal(await hashVivo(c, funcao), estranho);
      }
      await c.query("ROLLBACK TO SAVEPOINT alheio");
    }

    await c.query(ROLLBACK);
    const alvo =
      "RAISE EXCEPTION 'conferencia 20261716: ACL da porta da loja nao e a desta migration';\n  END IF;";
    assert.equal(MIGRATION.split(alvo).length - 1, 1);
    await recusa(
      c,
      () =>
        c.query(
          MIGRATION.replace(
            alvo,
            () => `${alvo}\n  RAISE EXCEPTION 'sabotagem da prova';`,
          ),
        ),
      { mensagem: /sabotagem da prova/ },
    );
    assert.equal(await hashVivo(c, SOLIC), H_1698);
    assert.equal(await existe(c, ABRIR), false);
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
/** Grava de verdade (o clone é descartado): a corrida precisa de duas transações vivas ao mesmo tempo. */
async function corrida(c, url, segunda) {
  await c.query("BEGIN");
  await semear(c);
  const p = await pedido(c);
  await c.query("COMMIT");
  const a = new Client({ connectionString: url });
  const b = new Client({ connectionString: url });
  await a.connect();
  await b.connect();
  try {
    await a.query("BEGIN");
    await b.query("BEGIN");
    const pid = await valor(b, "SELECT pg_backend_pid()");
    await naLoja(a, p);
    const doB = segunda(b, p).then(
      () => ({ ok: true }),
      (e) => ({ ok: false, codigo: e.code, mensagem: e.message }),
    );
    let esperando = false;
    for (let i = 0; i < 100 && !esperando; i++) {
      await new Promise((r) => setTimeout(r, 50));
      esperando = await valor(
        c,
        "SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = $1",
        [pid],
      );
    }
    assert.equal(esperando, true, "a segunda tinha de esperar a trava");
    await a.query("COMMIT");
    const r = await doB;
    assert.equal(r.ok, false, "duas devoluções do mesmo pedido");
    assert.equal(r.codigo, "23505", r.mensagem);
    await b.query("ROLLBACK");
    assert.equal(await devolucoesDo(c, p.id), 1);
  } finally {
    await a.end().catch(() => {});
    await b.end().catch(() => {});
  }
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  try {
    await c.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  const todas = [
    ...PROVAS,
    {
      nome: "(corrida) loja x loja no mesmo pedido: uma grava, a outra espera a trava e recebe 23505",
      corpo: () => corrida(c, url, (b, p) => naLoja(b, p)),
    },
    {
      nome: "(corrida) loja x cliente no mesmo pedido: a cliente espera e recebe 23505",
      corpo: () => corrida(c, url, (b, p) => daCliente(b, p)),
    },
  ];
  const linhas = [];
  let falhas = 0;
  try {
    for (const { nome, corpo } of todas) {
      try {
        await corpo(c);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`  FALHOU ${nome}\n    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
        await c.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await c.end().catch(() => {});
  }
  anexarAoSummary(
    "Prova viva: a loja registra a devolução do pedido pago na mão (rpc-ci)",
    linhas.join("\n"),
  );
  if (falhas > 0) falhar("FALHOU", `${falhas} de ${todas.length} provas.`);
  console.log(`\n[na-loja] ${todas.length}/${todas.length} provas passaram.`);
}

main().catch((erro) => falhar("PROVA", erro.stack ?? String(erro)));
