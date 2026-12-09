"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * Toda chave indexada aqui vem de constante do próprio teste (nomes de grupo e de mutante) ou do
 * JSON da própria RPC no Postgres efêmero; todo caminho de arquivo é literal do repositório. */

/**
 * PROVA VIVA da 20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql
 * (quatro funções de leitura, só `CREATE OR REPLACE`), contra o Postgres EFÊMERO com as migrations
 * aplicadas do zero (rpc-ci). Cada grupo é UM defeito medido pelo cético da caça de 09/12/2026:
 *
 *   G3    crm__pedidos_nao_pagos / crm_visao / crm_clientes: quem PAGOU com o número sem 55 e deixou
 *         outro pedido sem pagar digitado com +55 não é "pediu e não pagou"; dois pedidos sem pagar do
 *         mesmo número (um com 55, outro sem) são UM cartão. Controles: DDD 55 com 11 dígitos não perde
 *         o 55; quem só pediu com +55 aparece UMA vez, com o número original para cobrar; outra pessoa
 *         sem pagar continua aparecendo.
 *   G2tot get_admin_analytics_v2 -> executive (todo o período): o pedido devolvido a mão por inteiro
 *         (uma devolução, ou duas somadas, ou devolução + ledger) sai de pedidos, receita e ticket.
 *         Controles: devolução parcial, devolução ainda em andamento, brinde de R$ 0 e pedido comum
 *         continuam contando.
 *   G2mes get_admin_analytics_v2 -> month (últimos 30 dias): a mesma exclusão.
 *   G2ant get_admin_analytics_v2 -> o mês anterior (visto pela tendência de pedidos e de receita).
 *   G2cat get_category_analytics: a mesma exclusão no faturamento, no número de pedidos e no ticket.
 *   G4    crm_visao -> pipeline ("Pedidos em aberto agora"): pedido estornado por inteiro não está em
 *         aberto em nenhum status; bate com painel_inicio.pendencias.pedidos_para_preparar.
 *   INV   o topo bate com a lista: pedidos e receita do topo de Clientes == o que crm__vendas
 *         (a lista) enxerga, e a lista da própria cliente mostra o mesmo total.
 *
 * MECÂNICA: o estado de ANTES é medido por diferença (baseline + fixture), não por "banco vazio".
 * Mutantes (um por defeito, via pg_get_functiondef dentro de SAVEPOINT) TÊM de deixar vermelho
 * EXATAMENTE o grupo que prometem. O rollback (corpo de antes, byte a byte, com os mesmos atributos
 * e ACL) TEM de devolver os defeitos (controle: a prova enxerga o que a migration conserta) e repetir
 * o rollback é no-op; reaplicar a migration (LF e CRLF) volta ao mesmo estado, sem escrever dado
 * nenhum (soma de verificação das tabelas de dinheiro); pré-voo recusa corpo desconhecido sem trocar
 * nenhuma das quatro; conferência sabotada derruba as quatro trocas juntas; sem admin, as três RPCs
 * do painel recusam.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… \
 *        node tests/banco/rodar-isolado.cjs tests/banco/os-numeros-do-crm-e-do-painel-fecham-com-a-lista-viva.cjs
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const TAG = "[20261712]";
const NOME =
  "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql";
const raiz = path.join(__dirname, "..", "..");
const ler = (...p) => fs.readFileSync(path.join(raiz, ...p), "utf8");
const MIGRATION = ler("supabase", "migrations", NOME);
const ROLLBACK = ler("supabase", "migrations", `rollback-manual-${NOME}`);

const ADMIN = "d0d17120-0000-4000-8000-0000000000a1";
const CLIENTE = "d0d17120-0000-4000-8000-0000000000a2";
const OUTRO = "d0d17120-0000-4000-8000-0000000000a3";
const NOME_CLIENTE = "crm1712cliente";

const FUNCOES = {
  nao_pagos: {
    sig: "public.crm__pedidos_nao_pagos(timestamptz)",
    nome: "crm__pedidos_nao_pagos",
    antes: "20261183000000_o_crm_ve_todo_mundo.sql",
  },
  analytics: {
    sig: "public.get_admin_analytics_v2(integer)",
    nome: "get_admin_analytics_v2",
    antes: "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql",
  },
  categoria: {
    sig: "public.get_category_analytics(timestamp with time zone,timestamp with time zone)",
    nome: "get_category_analytics",
    antes: "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql",
  },
  visao: {
    sig: "public.crm_visao(date,date)",
    nome: "crm_visao",
    antes:
      "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql",
  },
};

/** O corpo (prosrc) que um arquivo instala numa função: do `AS $$` ao `$$` seguinte, sem CR. */
function corpoDe(sql, nome) {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert.ok(ini >= 0, `o arquivo não define ${nome}`);
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  return sql.slice(abre, sql.indexOf("$$", abre)).replace(/\r/g, "");
}
const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");

const PAGO = "('pago', 'pago_apos_expirar', 'recebido_na_entrega')";
const arred = (n) => Math.round(Number(n) * 100) / 100;

// ---------------------------------------------------------------- estado das quatro funções
async function estadoDasFuncoes(c) {
  const saida = {};
  for (const [k, f] of Object.entries(FUNCOES)) {
    const { rows } = await c.query(
      "SELECT prosrc, to_jsonb(p) - 'prosrc' AS atributos FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
      [f.sig],
    );
    assert.equal(rows.length, 1, `${f.nome} ausente`);
    saida[k] = rows[0];
  }
  return saida;
}
const hashes = (estado) =>
  Object.fromEntries(
    Object.entries(estado).map(([k, v]) => [
      k,
      md5(v.prosrc.replace(/\r/g, "")),
    ]),
  );

/** Soma de verificação das tabelas de dinheiro: reaplicar a migration não escreve dado. */
async function somaDosDados(c) {
  const { rows } = await c.query(
    `SELECT (SELECT md5(string_agg(o::text, '|' ORDER BY o.id)) FROM public.marketplace_orders o) AS pedidos,
            (SELECT md5(string_agg(d::text, '|' ORDER BY d.id)) FROM public.devolucoes d) AS devolucoes,
            (SELECT md5(string_agg(r::text, '|' ORDER BY r.id)) FROM public.order_refunds r) AS estornos,
            (SELECT md5(string_agg(i::text, '|' ORDER BY i.id)) FROM public.marketplace_order_items i) AS itens`,
  );
  return rows[0];
}

// ---------------------------------------------------------------- fixtures
async function semear(c) {
  await c.query(
    `INSERT INTO auth.users(id, email, raw_app_meta_data) VALUES
       ($1, 'crm1712admin@fixture.test', '{"role":"admin"}'),
       ($2, 'crm1712cliente@fixture.test', '{}'),
       ($3, 'crm1712outro@fixture.test', '{}')`,
    [ADMIN, CLIENTE, OUTRO],
  );
  await c.query(
    `INSERT INTO public.profiles(id, full_name, role) VALUES
       ($1, 'CRM1712 admin', 'admin'), ($2, $4, 'customer'), ($3, 'CRM1712 outro', 'customer')
     ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name`,
    [ADMIN, CLIENTE, OUTRO, NOME_CLIENTE],
  );
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [ADMIN]);
}

let protocolo = 0;
async function pedido(
  c,
  {
    user = null,
    total,
    status = "delivered",
    pst = "pago",
    wa = null,
    ha = "2 days",
    pago = true,
    comItem = false,
  },
) {
  const { rows } = await c.query(
    `INSERT INTO public.marketplace_orders
       (user_id, customer_name, customer_data, total, subtotal, status, canal,
        payment_method, payment_status, paid_at, created_at)
     VALUES ($1, 'crm1712', $2::jsonb, $3, $3, $4, 'online', 'online', $5,
             CASE WHEN $6 THEN now() - $7::interval END, now() - $7::interval)
     RETURNING id`,
    [
      user,
      wa ? JSON.stringify({ whatsapp: wa }) : "{}",
      total,
      status,
      pst,
      pago,
      ha,
    ],
  );
  const id = rows[0].id;
  if (comItem) {
    await c.query(
      `INSERT INTO public.marketplace_order_items (order_id, product_id, quantity, price)
       VALUES ($1, NULL, 1, $2)`,
      [id, total],
    );
  }
  return id;
}
async function devolver(
  c,
  id,
  valor,
  { status = "concluida", manual = true } = {},
) {
  protocolo += 1;
  await c.query(
    `INSERT INTO public.devolucoes
       (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final,
        modalidade, metodo_retorno, status, valor_itens, valor_reembolso, reembolso_manual,
        prazo_ate, politica, concluida_em)
     VALUES ($1, $2, $3, 'arrependimento', 'desisti', 'reembolso', 'reembolso', 'local',
             'entrega_na_loja', $4, $5, $5, $6, current_date, '{}',
             CASE WHEN $4 = 'concluida' THEN now() END)`,
    [`CRM1712-${protocolo}`, id, CLIENTE, status, valor, manual],
  );
}
async function estornar(c, id, valor, status = "concluido") {
  await c.query(
    `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status, concluido_em)
     VALUES ($1, $2, 'lojista', $3, CASE WHEN $3 = 'concluido' THEN now() END)`,
    [id, valor, status],
  );
}

// Telefones da fixture (cada cenário tem o seu; dígitos sem máscara).
const TEL = {
  compradora: {
    sem55: "(34) 96666-0000",
    com55: "+55 34 96666-0000",
    chave: "34966660000",
  },
  dupla: {
    sem55: "(34) 97777-0000",
    com55: "+55 34 97777-0000",
    chave: "34977770000",
  },
  so55: {
    com55: "+55 34 98888-0000",
    chave: "34988880000",
    exibido: "5534988880000",
  },
  ddd55: { sem55: "(55) 99999-1234", chave: "55999991234" },
  outra: { sem55: "(34) 95555-0000", chave: "34955550000" },
};

async function fixture(c) {
  // G3 -- WhatsApp com e sem 55 (sem conta; o balcão e o app gravam o número do jeito que a pessoa digitou).
  await pedido(c, { total: 150, wa: TEL.compradora.sem55 });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.compradora.com55,
  });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.dupla.sem55,
  });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.dupla.com55,
  });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.so55.com55,
  });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.ddd55.sem55,
  });
  await pedido(c, {
    total: 100,
    status: "pending",
    pst: "aguardando",
    pago: false,
    wa: TEL.outra.sem55,
  });

  // G2 -- pedidos da cliente com conta (todos entregues e pagos; cada um com um item sem produto, para a análise por categoria).
  const o = { user: CLIENTE, comItem: true };
  const m1 = await pedido(c, { ...o, total: 200 }); // integral, devolução manual de 200
  await devolver(c, m1, 200);
  const m2 = await pedido(c, { ...o, total: 200 }); // em duas partes: 100 manual + 100 no ledger
  await devolver(c, m2, 100);
  await estornar(c, m2, 100, "concluido");
  const m3 = await pedido(c, { ...o, total: 200 }); // parcial: 150 de 200 (CONTROLE: conta)
  await devolver(c, m3, 150);
  const m4 = await pedido(c, { ...o, total: 200 }); // devolução ainda em andamento (CONTROLE: conta)
  await devolver(c, m4, 200, { status: "recebida" });
  await pedido(c, { ...o, total: 0 }); // brinde (CONTROLE: conta como pedido, R$ 0)
  await pedido(c, { ...o, total: 80 }); // comum (CONTROLE)
  const p1 = await pedido(c, { ...o, total: 100, ha: "45 days" }); // mês anterior, integral
  await devolver(c, p1, 100);
  await pedido(c, { ...o, total: 50, ha: "45 days" }); // mês anterior, comum

  // G4 -- pedidos em aberto: o pago conta, o estornado por inteiro não, em nenhum status.
  const aberto = { total: 70, wa: null };
  await pedido(c, { ...aberto, status: "processing", pst: "pago" });
  await pedido(c, { ...aberto, status: "processing", pst: "estornado" });
  await pedido(c, { ...aberto, status: "shipping", pst: "estornado" });
  await pedido(c, { ...aberto, status: "new", pst: "estornado" });
  await pedido(c, { ...aberto, status: "pending", pst: "estornado" });
  await pedido(c, {
    ...aberto,
    status: "processing",
    pst: "aguardando",
    pago: false,
  });
}

// ---------------------------------------------------------------- medições
async function hojeSP(c) {
  const { rows } = await c.query(
    "SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d",
  );
  return rows[0].d;
}
const dataIso = (d) =>
  d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);

async function medirTudo(c) {
  const hoje = dataIso(await hojeSP(c));
  const an = (await c.query("SELECT public.get_admin_analytics_v2(90) AS r"))
    .rows[0].r;
  const vis = (
    await c.query("SELECT public.crm_visao($1::date, $1::date) AS r", [hoje])
  ).rows[0].r;
  const np = (
    await c.query(
      `SELECT chave, whatsapp, pedidos::int AS pedidos, valor_em_aberto::numeric AS valor
         FROM public.crm__pedidos_nao_pagos(now())
        WHERE regexp_replace(whatsapp, '\\D', '', 'g') ~ ANY($1)
        ORDER BY chave`,
      [
        [
          "^(55)?(34966660000|34977770000|34988880000|34955550000)$",
          "^55999991234$",
        ],
      ],
    )
  ).rows;
  const ven = (
    await c.query(
      "SELECT count(*)::int AS n, COALESCE(sum(total), 0)::numeric AS soma FROM public.crm__vendas(now())",
    )
  ).rows[0];
  const catMes = (
    await c.query(
      "SELECT * FROM public.get_category_analytics(now() - interval '10 days', now())",
    )
  ).rows;
  const catAnt = (
    await c.query(
      "SELECT * FROM public.get_category_analytics(now() - interval '50 days', now() - interval '40 days')",
    )
  ).rows;
  const lista = (
    await c.query("SELECT public.get_admin_customers_paged($1) AS r", [
      NOME_CLIENTE,
    ])
  ).rows[0].r;
  const clientes = (
    await c.query("SELECT public.crm_clientes(NULL, $1, 50, 0) AS r", [
      TEL.compradora.chave,
    ])
  ).rows[0].r;
  const prevBase = (
    await c.query(
      `SELECT count(*)::int AS n, COALESCE(sum(total), 0)::numeric AS soma FROM public.marketplace_orders
        WHERE created_at >= now() - interval '60 days' AND created_at < now() - interval '30 days'
          AND status NOT IN ('cancelled', 'returned') AND payment_status IN ${PAGO}`,
    )
  ).rows[0];
  const inicio = (await c.query("SELECT public.painel_inicio() AS r")).rows[0]
    .r;
  const pipe = Object.fromEntries(
    (vis.pipeline ?? []).map((l) => [l.status, Number(l.quantidade)]),
  );
  const seg = (vis.segmentos ?? []).find(
    (s) => s.segmento === "pediu_nao_pagou",
  ) ?? {
    clientes: 0,
    receita: 0,
  };
  const linhaCat = (rows) =>
    rows.find((r) => r.name === "Sem produto vinculado") ?? {
      value: 0,
      orders: 0,
      avg_ticket: 0,
    };
  return {
    an,
    vis,
    np,
    ven: { n: ven.n, soma: Number(ven.soma) },
    catMes: linhaCat(catMes),
    catAnt: linhaCat(catAnt),
    lista,
    clientes,
    prev: { n: prevBase.n, soma: Number(prevBase.soma) },
    pipe,
    inicio: Number(inicio.pendencias.pedidos_para_preparar),
    seg: { clientes: Number(seg.clientes), receita: Number(seg.receita) },
  };
}

/** Cada grupo devolve um valor simples; `esperado` calcula o mesmo valor a partir do baseline. */
function grupos(m, base) {
  const por = (chave) => m.np.filter((r) => r.chave === chave);
  const tel = (k) => [`wa:${TEL[k].chave}`, `wa:55${TEL[k].chave}`];
  const dupla = m.np.filter((r) => tel("dupla").includes(r.chave));
  const compradora = m.np.filter((r) => tel("compradora").includes(r.chave));
  const so55 = m.np.filter((r) => tel("so55").includes(r.chave));
  const ddd55 = m.np.filter((r) => r.chave === "wa:55999991234");
  const outra = por(`wa:${TEL.outra.chave}`);
  const doClienteNaLista = m.clientes.clientes.filter(
    (x) => x.segmento === "pediu_nao_pagou",
  );
  const g3 = {
    compradoraSaiDeNaoPagou: compradora.length,
    compradoraNaBuscaDoCrm: m.clientes.total,
    compradoraComoPediuNaoPagou: doClienteNaLista.length,
    duplaUmCartao: dupla.map((r) => [r.chave, r.pedidos, arred(r.valor)]),
    so55UmaVezComNumeroOriginal: so55.map((r) => [r.chave, r.whatsapp]),
    ddd55NaoPerdeOs55: ddd55.map((r) => r.chave),
    outraContinua: outra.map((r) => r.chave),
    topoPediuNaoPagou: [
      m.seg.clientes - base.seg.clientes,
      arred(m.seg.receita - base.seg.receita),
    ],
  };
  const dMes = {
    n: m.an.month.count - base.an.month.count,
    r: arred(m.an.month.revenue - base.an.month.revenue),
  };
  const dTot = {
    n: m.an.executive.totalOrders - base.an.executive.totalOrders,
    r: arred(m.an.executive.totalRevenue - base.an.executive.totalRevenue),
  };
  const mcT = base.an.month.count + 6; // M3, M4, brinde, comum + os 2 pagos dos outros grupos
  const pmcT = base.prev.n + 1; // so o comum do mes anterior
  const tendC =
    pmcT > 0
      ? arred(Math.round(((mcT - pmcT) / pmcT) * 1000) / 10)
      : mcT > 0
        ? 100
        : 0;
  const mrT = base.an.month.revenue + 700; // 480 da cliente + 150 + 70
  const pmrT = base.prev.soma + 50;
  const tendR =
    pmrT > 0
      ? arred(Math.round(((mrT - pmrT) / pmrT) * 1000) / 10)
      : mrT > 0
        ? 100
        : 0;
  const totN = base.an.executive.totalOrders + 7; // 5 da cliente (M3, M4, brinde, comum, P2) + 2
  const totR = base.an.executive.totalRevenue + 750; // 530 da cliente + 150 + 70
  const g = {
    G3: g3,
    G2tot: [dTot, arred(m.an.executive.avgTicket) === arred(totR / totN)],
    G2mes: dMes,
    G2ant: [
      arred(m.an.month.countTrend),
      arred(m.an.month.revenueTrend),
      tendC,
      tendR,
    ],
    G2cat: [
      [
        arred(m.catMes.value - base.catMes.value),
        Number(m.catMes.orders) - Number(base.catMes.orders),
      ],
      [
        arred(m.catAnt.value - base.catAnt.value),
        Number(m.catAnt.orders) - Number(base.catAnt.orders),
      ],
    ],
    G4: {
      processing: (m.pipe.processing ?? 0) - (base.pipe.processing ?? 0),
      shipping: (m.pipe.shipping ?? 0) - (base.pipe.shipping ?? 0),
      new: (m.pipe.new ?? 0) - (base.pipe.new ?? 0),
      pending: (m.pipe.pending ?? 0) - (base.pipe.pending ?? 0),
      bateComInicio:
        m.inicio - base.inicio ===
        (m.pipe.new ?? 0) +
          (m.pipe.pending ?? 0) +
          (m.pipe.processing ?? 0) -
          ((base.pipe.new ?? 0) +
            (base.pipe.pending ?? 0) +
            (base.pipe.processing ?? 0)),
    },
    INV: {
      topoPedidosIgualLista:
        m.an.executive.totalOrders - base.an.executive.totalOrders ===
        m.ven.n - base.ven.n,
      topoReceitaIgualLista:
        arred(m.an.executive.totalRevenue - base.an.executive.totalRevenue) ===
        arred(m.ven.soma - base.ven.soma),
      listaDaCliente: arred(m.lista.data?.[0]?.total_spent ?? -1),
    },
  };
  return { grupos: g, dTot, dMes, tendC, tendR, totN, totR };
}

/** O que cada grupo TEM de valer quando a migration está no ar. */
const ESPERADO = {
  G3: {
    compradoraSaiDeNaoPagou: 0,
    compradoraNaBuscaDoCrm: 1,
    compradoraComoPediuNaoPagou: 0,
    duplaUmCartao: [["wa:34977770000", 2, 200]],
    so55UmaVezComNumeroOriginal: [["wa:34988880000", "5534988880000"]],
    ddd55NaoPerdeOs55: ["wa:55999991234"],
    outraContinua: ["wa:34955550000"],
    // quatro cartões novos (dupla, so55, ddd55, outra) = 200 + 100 + 100 + 100
    topoPediuNaoPagou: [4, 500],
  },
  // Pagos fora da conta da cliente: a venda de R$ 150 do G3 e o pedido em preparo de R$ 70 do G4 (contam em tudo).
  G2tot: [{ n: 7, r: 750 }, true],
  G2mes: { n: 6, r: 700 },
  G2cat: [
    [480, 4],
    [50, 1],
  ],
  G4: { processing: 1, shipping: 0, new: 0, pending: 0, bateComInicio: true },
  INV: {
    topoPedidosIgualLista: true,
    topoReceitaIgualLista: true,
    listaDaCliente: 530,
  },
};

/** Grupos que divergem do esperado (lista de nomes). */
function vermelhos(g, extra) {
  const esperado = {
    ...ESPERADO,
    G2ant: [extra.tendC, extra.tendR, extra.tendC, extra.tendR],
  };
  const nomes = [];
  for (const k of Object.keys(esperado)) {
    try {
      assert.deepEqual(g[k], esperado[k]);
    } catch {
      nomes.push(k);
    }
  }
  return nomes;
}

async function medirEAvaliar(c, base) {
  const m = await medirTudo(c);
  const r = grupos(m, base);
  return { m, ...r, vermelhos: vermelhos(r.grupos, r) };
}

// ---------------------------------------------------------------- mutantes
/** Troca UMA ocorrência de `de` por `para` depois da primeira ocorrência de `depoisDe`. */
function mutar(def, depoisDe, de, para) {
  const a = def.indexOf(depoisDe);
  assert.ok(a >= 0, `ancora do mutante ausente: ${depoisDe.slice(0, 50)}`);
  const i = def.indexOf(de, a);
  assert.ok(i >= 0, `trecho do mutante ausente: ${de.slice(0, 50)}`);
  return def.slice(0, i) + para + def.slice(i + de.length);
}
const SEM_DEVOLVIDO = ">= marketplace_orders.total::numeric";
const MUTANTES = [
  {
    nome: "nao-pagos-chave-crua-com-55",
    funcao: "nao_pagos",
    troca: (d) =>
      mutar(
        d,
        "COALESCE(t.user_id::text",
        "CASE WHEN t.wa_chave IS NOT NULL THEN 'wa:' || t.wa_chave END",
        "CASE WHEN t.wa IS NOT NULL THEN 'wa:' || t.wa END",
      ),
    promete: ["G3"],
  },
  {
    nome: "analytics-total-sem-a-exclusao",
    funcao: "analytics",
    troca: (d) =>
      mutar(
        d,
        "INTO total_rev, total_ord",
        SEM_DEVOLVIDO,
        ">= marketplace_orders.total::numeric + 1000000",
      ),
    promete: ["G2tot", "INV"],
  },
  {
    nome: "analytics-mes-sem-a-exclusao",
    funcao: "analytics",
    troca: (d) =>
      mutar(
        d,
        "created_at >= now() - interval '30 days'",
        SEM_DEVOLVIDO,
        ">= marketplace_orders.total::numeric + 1000000",
      ),
    promete: ["G2mes", "G2ant"],
  },
  {
    nome: "analytics-mes-anterior-sem-a-exclusao",
    funcao: "analytics",
    troca: (d) =>
      mutar(
        d,
        "created_at >= now() - interval '60 days'",
        SEM_DEVOLVIDO,
        ">= marketplace_orders.total::numeric + 1000000",
      ),
    promete: ["G2ant"],
  },
  {
    nome: "categoria-sem-a-exclusao",
    funcao: "categoria",
    troca: (d) =>
      mutar(
        d,
        "pedidos AS (",
        ">= o.total::numeric",
        ">= o.total::numeric + 1000000",
      ),
    promete: ["G2cat"],
  },
  {
    // Excesso de zelo: cortar o 55 de TODO numero (inclusive o DDD 55 de 11 digitos) junta pessoas diferentes.
    nome: "nao-pagos-corta-o-55-sempre",
    funcao: "nao_pagos",
    troca: (d) =>
      mutar(
        d,
        "COALESCE(t.user_id::text",
        "'wa:' || t.wa_chave END",
        "'wa:' || regexp_replace(t.wa, '^55', '') END",
      ),
    promete: ["G3"],
  },
  {
    // Excesso de zelo: devolucao PARCIAL (150 de 200) tambem sairia do topo.
    nome: "analytics-total-exclui-devolucao-parcial",
    funcao: "analytics",
    troca: (d) =>
      mutar(d, "INTO total_rev, total_ord", SEM_DEVOLVIDO, ">= 0::numeric"),
    promete: ["G2tot", "INV"],
  },
  {
    // Excesso de zelo: devolucao ainda EM ANDAMENTO (recebida, nao concluida) tambem sairia da categoria.
    nome: "categoria-exclui-devolucao-em-andamento",
    funcao: "categoria",
    troca: (d) =>
      mutar(
        d,
        "pedidos AS (",
        "d.status = 'concluida'",
        "d.status IS NOT NULL",
      ),
    promete: ["G2cat"],
  },
  {
    nome: "pipeline-sem-estornado",
    funcao: "visao",
    troca: (d) =>
      mutar(d, "'pipeline'", "'recusado', 'estornado')", "'recusado')"),
    promete: ["G4"],
  },
];

// ---------------------------------------------------------------- execução
async function definicao(c, sig) {
  return (
    await c.query("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [sig])
  ).rows[0].d;
}
async function erroDe(c, sql) {
  await c.query("SAVEPOINT erro_esperado");
  try {
    await c.query(sql);
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT erro_esperado");
    await c.query("RELEASE SAVEPOINT erro_esperado");
    return e;
  }
  await c.query("ROLLBACK TO SAVEPOINT erro_esperado");
  await c.query("RELEASE SAVEPOINT erro_esperado");
  return null;
}

async function provas(c) {
  await semear(c);
  const base = await medirTudo(c);
  await fixture(c);
  const dadosAntes = await somaDosDados(c);

  // (A) com a migration no ar: todos os grupos no esperado.
  const nova = await estadoDasFuncoes(c);
  const depois = await medirEAvaliar(c, base);
  assert.deepEqual(
    depois.vermelhos,
    [],
    [
      `${TAG} grupos fora do esperado COM a migration: ${depois.vermelhos.join(", ")}`,
      JSON.stringify(
        Object.fromEntries(depois.vermelhos.map((k) => [k, depois.grupos[k]])),
        null,
        1,
      ),
    ].join("\n"),
  );
  console.log(
    `${TAG} G3, G2 (total, mês, anterior, categoria), G4 e INV: todos no esperado.`,
  );

  // (B) cada função está com o corpo que o arquivo da migration instala (byte a byte, sem CR).
  for (const [k, f] of Object.entries(FUNCOES)) {
    assert.equal(
      nova[k].prosrc.replace(/\r/g, ""),
      corpoDe(MIGRATION, f.nome),
      `${f.nome}: corpo vivo != corpo da migration`,
    );
  }

  // (C) mutantes: cada um deixa vermelho EXATAMENTE o que promete.
  for (const mu of MUTANTES) {
    await c.query("SAVEPOINT mutante");
    const def = await definicao(c, FUNCOES[mu.funcao].sig);
    const mutada = mu.troca(def);
    assert.notEqual(mutada, def, `${mu.nome}: o mutante não mudou nada`);
    await c.query(mutada);
    const r = await medirEAvaliar(c, base);
    assert.deepEqual(
      r.vermelhos.sort(),
      mu.promete.slice().sort(),
      `${TAG} mutante ${mu.nome} deixou vermelho ${JSON.stringify(r.vermelhos)}`,
    );
    await c.query("ROLLBACK TO SAVEPOINT mutante");
    await c.query("RELEASE SAVEPOINT mutante");
  }
  assert.deepEqual((await medirEAvaliar(c, base)).vermelhos, []);
  console.log(
    `${TAG} ${MUTANTES.length} mutantes: cada um vermelho só no grupo que promete.`,
  );

  // (D) rollback: o corpo de antes volta byte a byte, com os mesmos atributos e ACL, e os DEFEITOS voltam (controle).
  await c.query(ROLLBACK);
  const antiga = await estadoDasFuncoes(c);
  for (const [k, f] of Object.entries(FUNCOES)) {
    assert.equal(
      antiga[k].prosrc.replace(/\r/g, ""),
      corpoDe(ler("supabase", "migrations", f.antes), f.nome),
      `${f.nome}: o rollback não devolveu o corpo de ${f.antes}`,
    );
    assert.deepEqual(
      antiga[k].atributos,
      nova[k].atributos,
      `${f.nome}: atributos/ACL mudaram`,
    );
    assert.notEqual(antiga[k].prosrc, nova[k].prosrc);
  }
  const controle = await medirEAvaliar(c, base);
  assert.deepEqual(
    controle.vermelhos.sort(),
    ["G2ant", "G2cat", "G2mes", "G2tot", "G3", "G4", "INV"].sort(),
    `${TAG} com o corpo de antes a prova tem de enxergar TODOS os defeitos`,
  );
  // O defeito, na voz de quem lê (G2tot/INV): o topo conta o que a lista não conta.
  assert.equal(
    controle.dTot.n,
    10,
    "antes: o topo contava os 8 pedidos pagos da cliente + 2",
  );
  assert.equal(
    controle.m.ven.n - base.ven.n,
    7,
    "a lista (crm__vendas) sempre contou 5 da cliente + 2",
  );
  assert.equal(
    controle.grupos.G3.compradoraSaiDeNaoPagou,
    1,
    "antes: a compradora aparecia em 'pediu e não pagou'",
  );
  assert.equal(
    controle.grupos.G4.processing,
    2,
    "antes: o estornado em preparo contava como aberto",
  );
  // repetir o rollback é no-op
  await c.query(ROLLBACK);
  assert.deepEqual(hashes(await estadoDasFuncoes(c)), hashes(antiga));
  assert.deepEqual(
    await somaDosDados(c),
    dadosAntes,
    "o rollback não escreve dado",
  );
  console.log(
    `${TAG} rollback: 4 corpos byte a byte (defeitos de volta: ${controle.vermelhos.length} grupos vermelhos), repetir é no-op.`,
  );

  // (E) pré-voo: com o corpo de antes (aceito) a migration aplica; com corpo DESCONHECIDO recusa sem trocar nenhuma.
  await c.query("SAVEPOINT desconhecido");
  const defVisao = await definicao(c, FUNCOES.visao.sig);
  await c.query(
    mutar(defVisao, "'pipeline'", "'recusado')", "'recusado', 'x')"),
  );
  const hDesconhecido = hashes(await estadoDasFuncoes(c));
  const recusa = await erroDe(c, MIGRATION);
  assert.ok(
    recusa &&
      /B1_BASELINE_DIVERGENT: corpo vivo de crm_visao/.test(recusa.message),
    `pré-voo não recusou o corpo desconhecido: ${recusa?.message}`,
  );
  assert.deepEqual(
    hashes(await estadoDasFuncoes(c)),
    hDesconhecido,
    "a recusa não trocou nenhuma função",
  );
  await c.query("ROLLBACK TO SAVEPOINT desconhecido");
  await c.query("RELEASE SAVEPOINT desconhecido");
  // atributo trocado e ACL aberta também recusam
  await c.query("SAVEPOINT atributo");
  await c.query(
    "ALTER FUNCTION public.get_category_analytics(timestamptz, timestamptz) SECURITY INVOKER",
  );
  const rAttr = await erroDe(c, MIGRATION);
  assert.ok(
    rAttr && /atributos de get_category_analytics/.test(rAttr.message),
    `atributo trocado não recusou: ${rAttr?.message}`,
  );
  await c.query("ROLLBACK TO SAVEPOINT atributo");
  await c.query("RELEASE SAVEPOINT atributo");
  await c.query("SAVEPOINT acl");
  await c.query(
    "GRANT EXECUTE ON FUNCTION public.crm__pedidos_nao_pagos(timestamptz) TO authenticated",
  );
  const rAcl = await erroDe(c, MIGRATION);
  assert.ok(
    rAcl && /ACL de crm__pedidos_nao_pagos/.test(rAcl.message),
    `ACL aberta não recusou: ${rAcl?.message}`,
  );
  await c.query("ROLLBACK TO SAVEPOINT acl");
  await c.query("RELEASE SAVEPOINT acl");

  // (F) conferência sabotada derruba as quatro trocas juntas (tudo ou nada dentro da transação do aplicador).
  const ultimo = hashes(nova).visao;
  const iUltimo = MIGRATION.lastIndexOf(ultimo);
  assert.ok(iUltimo > 0);
  const sabotada =
    MIGRATION.slice(0, iUltimo) +
    "0".repeat(32) +
    MIGRATION.slice(iUltimo + 32);
  const antesSab = hashes(await estadoDasFuncoes(c));
  const rSab = await erroDe(c, sabotada);
  assert.ok(
    rSab &&
      /conferencia 20261712: corpo vivo de public\.crm_visao/.test(
        rSab.message,
      ),
    `conferência sabotada não abortou: ${rSab?.message}`,
  );
  assert.deepEqual(
    hashes(await estadoDasFuncoes(c)),
    antesSab,
    "o aborto desfez as quatro trocas",
  );

  // (G) aplicar a migration sobre dado que já existia: mesmo estado, nenhum dado escrito; reaplicar (LF e CRLF) é no-op.
  await c.query(MIGRATION);
  const aplicada = await estadoDasFuncoes(c);
  assert.deepEqual(hashes(aplicada), hashes(nova));
  assert.deepEqual(
    Object.values(aplicada).map((v) => v.atributos),
    Object.values(nova).map((v) => v.atributos),
  );
  await c.query(MIGRATION);
  assert.deepEqual(
    hashes(await estadoDasFuncoes(c)),
    hashes(nova),
    "reaplicar não muda o corpo",
  );
  await c.query(MIGRATION.replace(/\n/g, "\r\n"));
  const crlf = await estadoDasFuncoes(c);
  assert.deepEqual(hashes(crlf), hashes(nova), "CRLF: o md5 sem CR é o mesmo");
  assert.deepEqual(
    Object.values(crlf).map((v) => v.atributos),
    Object.values(nova).map((v) => v.atributos),
  );
  assert.deepEqual(
    await somaDosDados(c),
    dadosAntes,
    "aplicar/reaplicar não escreve dado",
  );
  assert.deepEqual((await medirEAvaliar(c, base)).vermelhos, []);
  console.log(
    `${TAG} pré-voo recusa corpo/atributo/ACL estranhos; conferência sabotada desfaz tudo; reaplicar (LF e CRLF) é no-op, sem escrever dado.`,
  );

  // (H) sem admin as três RPCs do painel recusam (a guarda não saiu do corpo).
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [OUTRO]);
  for (const sql of [
    "SELECT public.get_admin_analytics_v2(90)",
    "SELECT * FROM public.get_category_analytics(now() - interval '1 day', now())",
    "SELECT public.crm_visao(current_date, current_date)",
  ]) {
    const e = await erroDe(c, sql);
    assert.ok(
      e && /Acesso negado/.test(e.message),
      `sem admin deveria recusar: ${sql} -> ${e?.message}`,
    );
  }
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [ADMIN]);
  console.log(`${TAG} sem admin: as 3 RPCs recusam.`);
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_os_numeros_do_crm_e_do_painel_fecham_com_a_lista_viva",
    "Rode somente no clone criado por rodar-isolado.cjs.",
  );
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN");
    await provas(c);
  } finally {
    try {
      await c.query("ROLLBACK");
    } finally {
      await c.end();
    }
  }
}

main().catch((erro) => {
  console.error(TAG, erro);
  process.exitCode = 1;
});
