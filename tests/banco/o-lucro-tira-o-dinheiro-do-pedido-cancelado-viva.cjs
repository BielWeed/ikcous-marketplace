"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename, security/detect-non-literal-require --
 * Toda chave indexada aqui vem de constante do próprio teste (MUTANTES, PERIODOS, CHAVES, ids de cenário) ou do JSON da
 * própria RPC no Postgres efêmero; todo caminho de arquivo e de require é literal do repositório. */

/**
 * PROVA VIVA da 20261690000000 (o lucro tira o dinheiro do pedido cancelado no dia do cancelamento).
 * `public.fin_dre(date,date)`: o pedido pago e depois cancelado vira UMA dedução "Pedidos cancelados" (chave nova `cancelamentos`) no
 * dia do cancelamento = o total MENOS o que estorno, estorno por fora e devolução dele já descontaram ANTES; a saída desse pedido no dia
 * do cancelamento ou depois sai de "Estornos e devoluções" (não desconta duas vezes). O dia do cancelamento é o maior entre o dia do
 * pagamento, o ÚLTIMO registro de ENTRADA em 'cancelled' do histórico (vindo de outro status: o pedido reativado e cancelado de novo
 * vale o último cancelamento; sem registro, o dia do pagamento) e, no cancelado depois de enviado, o dia em que o produto voltou;
 * enquanto ele não voltou, nada muda.
 *
 * O que esta prova mede (cada cenário num SAVEPOINT; a conta é por DIFERENÇA do fin_dre de cada mês de set a dez/2026 e do período
 * inteiro, para não depender do que outra prova deixou no banco; os esperados são escritos à MÃO, em centavos):
 *   D-<pedido>        um pedido por cenário (cancelado sem devolver, devolvido no mês seguinte, estorno parcial antes, sem histórico,
 *                     enviado sem retorno, enviado que voltou, estorno por fora no dia, pago depois do cancelamento, devolução manual
 *                     antes, reativado e cancelado de novo, nota gravada depois do cancelamento) e dois CONTROLES (pedido não pago e pedido pago normal). Em todo cancelado dentro da regra o lucro do
 *                     período inteiro é ZERO (a invariante) e o mês da devolução não muda.
 *   D-soma-de-todos   todos os pedidos de uma vez: a soma bate (um pedido não mascara o outro).
 *   L-linha           a linha "Pedidos cancelados" vem logo depois de "Estornos e devoluções", com o valor da chave nova.
 *   I-inicio          o lucro do Início (painel_inicio) continua igual ao do Resultado no mesmo mês, e cai junto.
 *   S-acl             anon e PUBLIC não executam; authenticated sim.
 *   M-reaplicar       aplicar duas vezes (e em CRLF) deixa o mesmo corpo, os mesmos atributos e a mesma ACL.
 *   M-rollback        o rollback devolve o corpo da 20261683000000 BYTE A BYTE; repetir recusa sem escrever; reaplicar volta.
 *   M-preflight       corpo desconhecido, atributo trocado, ACL aberta e coluna ausente são recusados antes de escrever.
 *   M-atomica         conferência final sabotada derruba a migration inteira.
 *   C-consultas       243a/243b (rol fechado; corpo novo, anterior e estranho) e as vizinhas que leem fin_dre aceitam o corpo novo.
 *
 * MUTANTES (MUTANTE_R1690=<nome>|todos; a RODADA PADRÃO roda os cenários e DEPOIS a lista inteira): cada um TEM de ficar vermelho nos
 * cenários prometidos e verde nos controles. `corpo-anterior` instala o corpo da 1683 (o controle de que os cenários nascem VERMELHOS
 * sem a migration). Nome desconhecido é ERRO.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… \
 *        node tests/banco/rodar-isolado.cjs tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs
 */

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

const TITULO =
  "Prova viva: o lucro tira o dinheiro do pedido cancelado (rpc-ci)";
const DRE = "public.fin_dre(date,date)";
const NOME_NOVA =
  "20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql";
const NOME_ANTERIOR =
  "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql";
const HASH_VIGENTE = "d450c4da8b767f39d5204f6dfe9e8345"; // corpo da 20261683000000
const HASH_NOVO = "66302bf72340d1b309b70bc35400cbc3"; // corpo da 20261690000000

const U_ADMIN = "d0d16900-0000-4000-8000-0000000000a1";
const U_CLIENTE = "d0d16900-0000-4000-8000-0000000000b1";

const raiz = path.join(__dirname, "..", "..");
const lerArquivo = (...partes) =>
  fs.readFileSync(path.join(raiz, ...partes), "utf8").replace(/\r/g, "");
const MIGRATION = lerArquivo("supabase", "migrations", NOME_NOVA);
const ROLLBACK = lerArquivo(
  "supabase",
  "migrations",
  `rollback-manual-${NOME_NOVA}`,
);
const ANTERIOR = lerArquivo("supabase", "migrations", NOME_ANTERIOR);

const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");

/** O corpo (prosrc) que uma migration instala em fin_dre: do `AS $$` ao `$$;` da função. */
function corpoDe(sql) {
  const ini = sql.indexOf(
    "CREATE OR REPLACE FUNCTION public.fin_dre(p_inicio date, p_fim date)",
  );
  assert.ok(ini >= 0, "a migration não define fin_dre");
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  return sql.slice(abre, sql.indexOf("\n$$;", abre) + 1);
}
const CORPO_NOVO = corpoDe(MIGRATION);
const CORPO_ANTERIOR = corpoDe(ANTERIOR);

// ---------------------------------------------------------------- períodos e chaves
const PERIODOS = {
  set: ["2026-09-01", "2026-09-30"],
  out: ["2026-10-01", "2026-10-31"],
  nov: ["2026-11-01", "2026-11-30"],
  dez: ["2026-12-01", "2026-12-31"],
  tudo: ["2026-09-01", "2026-12-31"],
};
const MESES = ["set", "out", "nov", "dez"];
const CHAVES = [
  "receita_bruta",
  "estornos_e_devolucoes_reais",
  "cancelamentos",
  "deducoes",
  "lucro_liquido",
];
const centavosDe = (valor) => Math.round(Number(valor ?? 0) * 100);
const hora = (dia) => `${dia}T12:00:00-03:00`;

// ---------------------------------------------------------------- pedidos
// `esperado` = o que cada mês (e o período inteiro) ganha, em centavos, escrito à MÃO. Mês ou chave ausente = 0.
// `regra` = o pedido está na regra nova (cancelado com o dinheiro recebido e, se enviado, com o produto de volta): lucro do período
// inteiro ZERO.
const PEDIDOS = [
  {
    id: "cancelado-sem-devolver",
    descricao:
      "150 pago em 10/10, cancelado em 12/10 e ainda não devolvido: o lucro de outubro NÃO sobe (antes subia 150, margem 100%)",
    pedido: { total: 150, payment_status: "pago", pago: "2026-10-10" },
    historico: ["2026-10-12"],
    regra: true,
    esperado: {
      out: { receita_bruta: 15000, cancelamentos: 15000, deducoes: 15000 },
    },
  },
  {
    id: "devolvido-no-mes-seguinte",
    descricao:
      "150 pago em 28/09, cancelado em 20/10, estornado pelo app em 05/11: setembro tem a venda, outubro o cancelamento e novembro NADA",
    pedido: {
      total: 150,
      payment_status: "estornado",
      valor_estornado: 150,
      pago: "2026-09-28",
    },
    historico: ["2026-10-20"],
    reembolsos: [{ amount: 150, concluido: "2026-11-05" }],
    regra: true,
    esperado: {
      set: { receita_bruta: 15000, lucro_liquido: 15000 },
      out: { cancelamentos: 15000, deducoes: 15000, lucro_liquido: -15000 },
    },
  },
  {
    id: "estorno-parcial-antes",
    descricao:
      "100 pago em 05/10, estorno de 30 em 08/10, cancelado em 15/10 e o resto (70) estornado em 03/11: o cancelamento desconta só os 70",
    pedido: {
      total: 100,
      payment_status: "estornado",
      valor_estornado: 100,
      pago: "2026-10-05",
    },
    historico: ["2026-10-15"],
    reembolsos: [
      { amount: 30, concluido: "2026-10-08" },
      { amount: 70, concluido: "2026-11-03" },
    ],
    regra: true,
    esperado: {
      out: {
        receita_bruta: 10000,
        estornos_e_devolucoes_reais: 3000,
        cancelamentos: 7000,
        deducoes: 10000,
      },
    },
  },
  {
    id: "sem-historico",
    descricao:
      "100 pago em 10/10, cancelado sem registro no histórico e estornado em 02/11: o cancelamento cai no dia do pagamento",
    pedido: {
      total: 100,
      payment_status: "estornado",
      valor_estornado: 100,
      pago: "2026-10-10",
    },
    reembolsos: [{ amount: 100, concluido: "2026-11-02" }],
    regra: true,
    esperado: {
      out: { receita_bruta: 10000, cancelamentos: 10000, deducoes: 10000 },
    },
  },
  {
    id: "enviado-sem-retorno",
    descricao:
      "100 pago em 10/10, cancelado DEPOIS de enviado em 12/10 e o produto ainda não voltou: nada muda (o lucro continua com os 100)",
    pedido: {
      total: 100,
      payment_status: "pago",
      pago: "2026-10-10",
      cancelled_after_shipping: true,
    },
    historico: ["2026-10-12"],
    regra: false,
    esperado: { out: { receita_bruta: 10000, lucro_liquido: 10000 } },
  },
  {
    id: "enviado-e-voltou-depois",
    descricao:
      "100 pago em 10/10, cancelado depois de enviado em 12/10, o produto voltou em 04/11 e o estorno saiu em 06/11: o desconto cai em 04/11",
    pedido: {
      total: 100,
      payment_status: "estornado",
      valor_estornado: 100,
      pago: "2026-10-10",
      cancelled_after_shipping: true,
      voltou: "2026-11-04",
    },
    historico: ["2026-10-12"],
    reembolsos: [{ amount: 100, concluido: "2026-11-06" }],
    regra: true,
    esperado: {
      out: { receita_bruta: 10000, lucro_liquido: 10000 },
      nov: { cancelamentos: 10000, deducoes: 10000, lucro_liquido: -10000 },
    },
  },
  {
    id: "estorno-por-fora-no-dia",
    descricao:
      "100 pago em 10/10, cancelado em 14/10 e 'Já estornei' (por fora) no mesmo dia: o dinheiro sai como cancelamento, não duas vezes",
    pedido: {
      total: 100,
      payment_status: "estornado",
      pago: "2026-10-10",
      estorno_por_fora: "2026-10-14",
    },
    historico: ["2026-10-14"],
    regra: true,
    esperado: {
      out: { receita_bruta: 10000, cancelamentos: 10000, deducoes: 10000 },
    },
  },
  {
    id: "pago-depois-do-cancelamento",
    descricao:
      "PIX cancelado por vencer em 29/10 e pago depois, em 02/11: o cancelamento nunca vem antes do dinheiro (cai em 02/11)",
    pedido: {
      total: 100,
      payment_status: "pago_apos_expirar",
      pago: "2026-11-02",
    },
    historico: ["2026-10-29"],
    regra: true,
    esperado: {
      nov: { receita_bruta: 10000, cancelamentos: 10000, deducoes: 10000 },
    },
  },
  {
    id: "devolucao-manual-antes",
    descricao:
      "100 pago em 05/10, devolução manual de 40 em 08/10, cancelado em 15/10 e o resto (60) estornado em 03/11: o cancelamento desconta 60",
    pedido: { total: 100, payment_status: "pago", pago: "2026-10-05" },
    devolucoes: [{ valor: 40, concluida: "2026-10-08" }],
    historico: ["2026-10-15"],
    reembolsos: [{ amount: 60, concluido: "2026-11-03" }],
    regra: true,
    esperado: {
      out: {
        receita_bruta: 10000,
        estornos_e_devolucoes_reais: 4000,
        cancelamentos: 6000,
        deducoes: 10000,
      },
    },
  },
  {
    id: "reativado-e-cancelado-de-novo",
    descricao:
      "120 pago em 20/10, cancelado em 28/10, REATIVADO (processing) em 29/10 e cancelado de novo em 05/11: outubro fica com a venda e SEM dedução; novembro tem a dedução (vale o ÚLTIMO cancelamento)",
    pedido: { total: 120, payment_status: "pago", pago: "2026-10-20" },
    historico: [
      "2026-10-28",
      { dia: "2026-10-29", de: "cancelled", para: "processing" },
      { dia: "2026-11-05", de: "processing", para: "cancelled" },
    ],
    regra: true,
    esperado: {
      out: { receita_bruta: 12000, lucro_liquido: 12000 },
      nov: { cancelamentos: 12000, deducoes: 12000, lucro_liquido: -12000 },
    },
  },
  {
    id: "nota-depois-do-cancelamento",
    descricao:
      "90 pago em 10/10, cancelado em 14/10 e uma nota gravada em 03/11 com o status JÁ cancelado (cancelled -> cancelled): não é entrada em cancelado, a dedução fica em outubro",
    pedido: { total: 90, payment_status: "pago", pago: "2026-10-10" },
    historico: [
      "2026-10-14",
      { dia: "2026-11-03", de: "cancelled", para: "cancelled" },
    ],
    regra: true,
    esperado: {
      out: { receita_bruta: 9000, cancelamentos: 9000, deducoes: 9000 },
    },
  },
  {
    id: "controle-nao-pago",
    descricao:
      "CONTROLE: PIX que venceu sem pagar e foi cancelado: não entra em nada",
    pedido: { total: 100, payment_status: "expirado" },
    historico: ["2026-10-12"],
    regra: false,
    controle: true,
    esperado: {},
  },
  {
    id: "controle-pago-normal",
    descricao: "CONTROLE: 100 pago em 10/10 e entregue: lucro de outubro +100",
    pedido: {
      total: 100,
      payment_status: "pago",
      pago: "2026-10-10",
      status: "delivered",
    },
    regra: false,
    controle: true,
    esperado: { out: { receita_bruta: 10000, lucro_liquido: 10000 } },
  },
];

/** O esperado completo de UM pedido: mês a mês e o período inteiro (a soma dos meses), lucro = receita - deduções (sem CMV). */
function esperadoCompleto(p) {
  const r = {};
  for (const mes of MESES) {
    const e = p.esperado[mes] ?? {};
    const bruta = e.receita_bruta ?? 0;
    const deducoes = e.deducoes ?? 0;
    r[mes] = {
      receita_bruta: bruta,
      estornos_e_devolucoes_reais: e.estornos_e_devolucoes_reais ?? 0,
      cancelamentos: e.cancelamentos ?? 0,
      deducoes,
      lucro_liquido: e.lucro_liquido ?? bruta - deducoes,
    };
  }
  r.tudo = Object.fromEntries(
    CHAVES.map((k) => [k, MESES.reduce((s, m) => s + r[m][k], 0)]),
  );
  return r;
}

// ---------------------------------------------------------------- mutantes
const IDS = (lista) => lista.map((x) => `D-${x}`);
const MUTANTES = {
  "corpo-anterior": {
    instalar: "rollback",
    vermelho: [
      ...IDS(PEDIDOS.filter((p) => p.regra).map((p) => p.id)),
      "D-soma-de-todos",
      "L-linha",
      "I-inicio",
    ],
    verde: IDS(["controle-nao-pago", "controle-pago-normal"]),
  },
  "sem-exclusao-da-saida-posterior": {
    trocas: [
      [
        "AND NOT EXISTS (SELECT 1 FROM cancelados c WHERE c.id = m.pedido_id AND m.data_competencia >= c.dia)",
        "AND true",
      ],
    ],
    vermelho: IDS([
      "devolvido-no-mes-seguinte",
      "estorno-parcial-antes",
      "sem-historico",
      "enviado-e-voltou-depois",
      "estorno-por-fora-no-dia",
      "devolucao-manual-antes",
    ]),
    verde: IDS([
      "cancelado-sem-devolver",
      "controle-nao-pago",
      "controle-pago-normal",
    ]),
  },
  "sem-desconto-do-que-saiu-antes": {
    trocas: [
      [
        "AND t.data_competencia < c.dia), 0)) AS valor",
        "AND false), 0)) AS valor",
      ],
    ],
    vermelho: IDS(["estorno-parcial-antes", "devolucao-manual-antes"]),
    verde: IDS(["cancelado-sem-devolver", "devolvido-no-mes-seguinte"]),
  },
  "sem-espera-do-produto": {
    trocas: [
      [
        "AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)",
        "AND true",
      ],
    ],
    vermelho: IDS(["enviado-sem-retorno"]),
    verde: IDS(["enviado-e-voltou-depois", "cancelado-sem-devolver"]),
  },
  "cancelamento-no-dia-do-pagamento": {
    trocas: [
      [
        "                    COALESCE((SELECT public.fin__dia(max(h.created_at)) FROM public.marketplace_order_history h\n                               WHERE h.order_id = o.id AND h.new_status = 'cancelled'\n                                 AND h.old_status IS DISTINCT FROM 'cancelled'),\n                             public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at))),\n",
        "",
      ],
    ],
    vermelho: IDS(["devolvido-no-mes-seguinte"]),
    verde: IDS(["sem-historico", "cancelado-sem-devolver"]),
  },
  // Socio 30/11: o pedido reativado e cancelado de novo vale o ULTIMO cancelamento; voltar para o primeiro (min) TEM de cair.
  "primeiro-cancelamento": {
    trocas: [
      [
        "COALESCE((SELECT public.fin__dia(max(h.created_at)) FROM public.marketplace_order_history h",
        "COALESCE((SELECT public.fin__dia(min(h.created_at)) FROM public.marketplace_order_history h",
      ],
    ],
    vermelho: IDS(["reativado-e-cancelado-de-novo"]),
    verde: IDS([
      "cancelado-sem-devolver",
      "devolvido-no-mes-seguinte",
      "nota-depois-do-cancelamento",
    ]),
  },
  // Sem o filtro de ENTRADA em cancelado, a nota gravada com o status ja cancelado empurra a deducao para o mes da nota.
  "sem-filtro-de-entrada": {
    trocas: [
      [
        "\n                                 AND h.old_status IS DISTINCT FROM 'cancelled'),\n",
        "),\n",
      ],
    ],
    vermelho: IDS(["nota-depois-do-cancelamento"]),
    verde: IDS([
      "cancelado-sem-devolver",
      "devolvido-no-mes-seguinte",
      "reativado-e-cancelado-de-novo",
    ]),
  },
  "cancelamento-antes-do-pagamento": {
    trocas: [
      [
        "           GREATEST(public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)),\n",
        "           GREATEST(NULL::date,\n",
      ],
    ],
    vermelho: IDS(["pago-depois-do-cancelamento"]),
    verde: IDS(["cancelado-sem-devolver", "devolvido-no-mes-seguinte"]),
  },
  "cancelado-estornado-fora-da-regra": {
    trocas: [
      [
        "     WHERE o.status = 'cancelled'\n       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')",
        "     WHERE o.status = 'cancelled'\n       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
      ],
    ],
    vermelho: IDS(["estorno-por-fora-no-dia", "devolvido-no-mes-seguinte"]),
    verde: IDS(["cancelado-sem-devolver", "devolucao-manual-antes"]),
  },
};

// ---------------------------------------------------------------- ajudantes
async function logar(c, id) {
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [id]);
}
const dre = async (c, periodo) =>
  (
    await c.query(
      "SELECT public.fin_dre($1::date, $2::date) AS r",
      PERIODOS[periodo],
    )
  ).rows[0].r;
const hashVivo = async (c) =>
  (
    await c.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = $1::regprocedure",
      [DRE],
    )
  ).rows[0].h;
const prosrc = async (c) =>
  (
    await c.query(
      "SELECT replace(prosrc, chr(13), '') AS s FROM pg_proc WHERE oid = $1::regprocedure",
      [DRE],
    )
  ).rows[0].s;
const atributos = async (c) =>
  (
    await c.query(
      "SELECT (to_jsonb(p) - 'prosrc') AS a FROM pg_proc p WHERE oid = $1::regprocedure",
      [DRE],
    )
  ).rows[0].a;

/** Ponto de salvamento aninhado: devolve o erro (ou null) e desfaz tudo o que a ação fez. */
async function recusa(c, acao) {
  await c.query("SAVEPOINT recusa");
  let erro = null;
  try {
    await acao();
  } catch (e) {
    erro = e;
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa");
    await c.query("RELEASE SAVEPOINT recusa");
  }
  return erro;
}

/** As cinco chaves (em centavos) de cada mês e do período inteiro. Chave ausente (corpo antigo) = 0. */
async function foto(c) {
  const r = {};
  for (const p of [...MESES, "tudo"]) {
    const j = await dre(c, p);
    r[p] = Object.fromEntries(CHAVES.map((k) => [k, centavosDe(j[k])]));
  }
  return r;
}
function diferenca(antes, depois) {
  return Object.fromEntries(
    Object.keys(depois).map((p) => [
      p,
      Object.fromEntries(CHAVES.map((k) => [k, depois[p][k] - antes[p][k]])),
    ]),
  );
}

let ordemDoPedido = 0;
/** Semeia UM pedido: o pedido, o histórico de cancelamento, as devoluções manuais e as linhas do ledger concluídas. */
async function semear(c, p) {
  ordemDoPedido += 1;
  const x = p.pedido;
  const pago = x.pago ? hora(x.pago) : null;
  const pedido = (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method, payment_status, paid_at,
          cancelled_after_shipping, returned_to_seller_at, valor_estornado, estorno_manual_registrado_em, created_at, updated_at)
       VALUES ($1, $2, '{}'::jsonb, $3, $3, $4, 'online', 'online', $5, $6::timestamptz, $7, $8::timestamptz, $9,
               $10::timestamptz, $11::timestamptz, $11::timestamptz)
       RETURNING id`,
      [
        U_CLIENTE,
        `Cliente 1690 ${ordemDoPedido}`,
        x.total,
        x.status ?? "cancelled",
        x.payment_status,
        pago,
        x.cancelled_after_shipping === true,
        x.voltou ? hora(x.voltou) : null,
        x.valor_estornado ?? 0,
        x.estorno_por_fora ? hora(x.estorno_por_fora) : null,
        pago ?? hora("2026-10-01"),
      ],
    )
  ).rows[0].id;
  // Cada item: o dia (de 'pending' para 'cancelled') ou { dia, de, para } (reativação e nota com o status já cancelado).
  for (const h of p.historico ?? []) {
    const r =
      typeof h === "string" ? { dia: h, de: "pending", para: "cancelled" } : h;
    await c.query(
      `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, notes, created_at)
       VALUES ($1, $2, $3, 'prova 1690', $4::timestamptz)`,
      [pedido, r.de, r.para, hora(r.dia)],
    );
  }
  let n = 0;
  for (const d of p.devolucoes ?? []) {
    n += 1;
    await c.query(
      `INSERT INTO public.devolucoes
         (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno, valor_itens, prazo_ate,
          politica, status, valor_reembolso, reembolso_manual, concluida_em)
       VALUES ($1, $2, $3, 'arrependimento', 'desisti', 'reembolso', 'local', 'entrega_na_loja', 0, DATE '2026-12-31',
               '{}'::jsonb, 'concluida', $4, true, $5::timestamptz)`,
      [
        `P1690-${ordemDoPedido}-${n}`,
        pedido,
        U_CLIENTE,
        d.valor,
        hora(d.concluida),
      ],
    );
  }
  for (const r of p.reembolsos ?? [])
    await c.query(
      `INSERT INTO public.order_refunds (order_id, amount, status, solicitado_por, tentativas, concluido_em)
       VALUES ($1, $2, 'concluido', 'lojista', 1, $3::timestamptz)`,
      [pedido, r.amount, hora(r.concluido)],
    );
  return pedido;
}

async function fixarRelogio(c, dia) {
  await c.query(
    `CREATE OR REPLACE FUNCTION public.fin__hoje() RETURNS date LANGUAGE sql STABLE
       SET search_path TO 'public' AS $$ SELECT DATE '${dia}' $$`,
  );
}

// ---------------------------------------------------------------- cenários
const CENARIOS = [];
const cenario = (id, nome, corpo) => CENARIOS.push({ id, nome, corpo });

for (const p of PEDIDOS) {
  cenario(`D-${p.id}`, `${p.id}: ${p.descricao}`, async (c) => {
    await logar(c, U_ADMIN);
    const antes = await foto(c);
    await semear(c, p);
    const visto = diferenca(antes, await foto(c));
    const esperado = esperadoCompleto(p);
    if (p.regra)
      assert.strictEqual(
        esperado.tudo.lucro_liquido,
        0,
        `[${p.id}] o esperado escrito à mão quebra a invariante (lucro do período inteiro 0)`,
      );
    assert.deepStrictEqual(
      visto,
      esperado,
      `[${p.id}] o que cada mês (e o período inteiro) ganha no Resultado`,
    );
  });
}

cenario(
  "D-soma-de-todos",
  "todos os pedidos de uma vez: a soma bate e um pedido não mascara o outro",
  async (c) => {
    await logar(c, U_ADMIN);
    const antes = await foto(c);
    for (const p of PEDIDOS) await semear(c, p);
    const visto = diferenca(antes, await foto(c));
    const esperado = {};
    for (const p of PEDIDOS) {
      const e = esperadoCompleto(p);
      for (const per of Object.keys(e)) {
        esperado[per] ??= Object.fromEntries(CHAVES.map((k) => [k, 0]));
        for (const k of CHAVES) esperado[per][k] += e[per][k];
      }
    }
    assert.deepStrictEqual(visto, esperado);
  },
);

cenario(
  "L-linha",
  "a linha 'Pedidos cancelados' vem logo depois de 'Estornos e devoluções', com o valor da chave nova",
  async (c) => {
    await logar(c, U_ADMIN);
    // Um mês sem nenhum outro pedido (2026-08): o estorno parcial antes (30) e o cancelamento do resto (70).
    await semear(c, {
      pedido: {
        total: 100,
        payment_status: "estornado",
        valor_estornado: 100,
        pago: "2026-08-05",
      },
      historico: ["2026-08-15"],
      reembolsos: [
        { amount: 30, concluido: "2026-08-08" },
        { amount: 70, concluido: "2026-09-03" },
      ],
    });
    const r = (
      await c.query(
        "SELECT public.fin_dre(DATE '2026-08-01', DATE '2026-08-31') AS r",
      )
    ).rows[0].r;
    const linhas = r.linhas.filter((l) => l.grupo === "deducao");
    const iEst = linhas.findIndex(
      (l) => l.categoria === "Estornos e devoluções",
    );
    const iCan = linhas.findIndex((l) => l.categoria === "Pedidos cancelados");
    assert.ok(iCan >= 0, "não há a linha 'Pedidos cancelados'");
    assert.strictEqual(
      iCan,
      iEst + 1,
      "'Pedidos cancelados' vem logo depois de 'Estornos e devoluções'",
    );
    assert.strictEqual(
      centavosDe(linhas[iCan].valor),
      centavosDe(r.cancelamentos),
      "a linha tem o valor da chave 'cancelamentos'",
    );
    const todas = r.linhas.map((l) => l.categoria);
    assert.strictEqual(
      todas.indexOf("Pedidos cancelados"),
      todas.indexOf("Estornos e devoluções") + 1,
      "no array inteiro também (o bloco derivado vem antes das linhas manuais)",
    );
  },
);

cenario(
  "I-inicio",
  "o lucro do Início continua igual ao do Resultado no mesmo mês, e cai junto com o cancelamento",
  async (c) => {
    await logar(c, U_ADMIN);
    await fixarRelogio(c, "2026-10-31");
    const painel = async () =>
      (await c.query("SELECT public.painel_inicio() AS r")).rows[0].r;
    const antesP = await painel();
    const antesD = await dre(c, "out");
    await semear(c, PEDIDOS[0]); // 150 pago e cancelado em outubro, sem devolver
    const depoisP = await painel();
    const depoisD = await dre(c, "out");
    const dP =
      centavosDe(depoisP.mes.lucro_estimado) -
      centavosDe(antesP.mes.lucro_estimado);
    const dD =
      centavosDe(depoisD.lucro_liquido) - centavosDe(antesD.lucro_liquido);
    assert.strictEqual(dP, dD, "o Início e o Resultado dizem o mesmo lucro");
    assert.strictEqual(
      dD,
      0,
      "o pedido cancelado não soma lucro (antes: +150 nos dois)",
    );
  },
);

cenario(
  "S-acl",
  "anon e PUBLIC não executam fin_dre; authenticated executa",
  async (c) => {
    const r = (
      await c.query(
        `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS auth,
                EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                         WHERE p.oid = $1::regprocedure AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) AS publico`,
        [DRE],
      )
    ).rows[0];
    assert.deepStrictEqual(r, { anon: false, auth: true, publico: false });
  },
);

cenario(
  "M-reaplicar",
  "aplicar duas vezes deixa o mesmo corpo, os mesmos atributos e a mesma ACL",
  async (c) => {
    const antes = { h: await hashVivo(c), a: await atributos(c) };
    assert.strictEqual(antes.h, HASH_NOVO);
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    assert.deepStrictEqual(
      { h: await hashVivo(c), a: await atributos(c) },
      antes,
    );
    // CRLF (arquivo baixado no Windows): o mesmo corpo para o banco, porque o pré-voo e a conferência normalizam o CR.
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
  },
);

cenario(
  "M-rollback",
  "o rollback devolve o corpo da 20261683000000 byte a byte; repetir recusa; reaplicar volta ao novo",
  async (c) => {
    const atrAntes = await atributos(c);
    await c.query(ROLLBACK);
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    assert.strictEqual(
      await prosrc(c),
      CORPO_ANTERIOR,
      "o corpo restaurado não é o texto da 20261683000000, byte a byte",
    );
    assert.deepStrictEqual(
      await atributos(c),
      atrAntes,
      "OID, dono, ACL e atributos intactos",
    );
    const erro = await recusa(c, () => c.query(ROLLBACK));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT/.test(erro.message),
      "repetir o rollback tem de ser recusado",
    );
    assert.strictEqual(
      await hashVivo(c),
      HASH_VIGENTE,
      "a recusa não gravou nada",
    );
    await c.query(MIGRATION);
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
    assert.strictEqual(await prosrc(c), CORPO_NOVO);
  },
);

cenario(
  "M-preflight",
  "corpo desconhecido, atributo trocado, ACL aberta e coluna ausente são recusados antes de escrever",
  async (c) => {
    await c.query(ROLLBACK);
    const comentado = (
      await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [DRE])
    ).rows[0].d.replace(
      "v_cmv := v_cmv + v_cmv_troca;",
      "v_cmv := v_cmv + v_cmv_troca; -- adulterado",
    );
    await c.query(comentado);
    assert.notStrictEqual(await hashVivo(c), HASH_VIGENTE);
    let erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*corpo vivo/.test(erro.message),
      `corpo desconhecido: ${erro?.message}`,
    );
    await c.query(comentado.replace(" -- adulterado", ""));
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);

    await c.query("ALTER FUNCTION public.fin_dre(date, date) SECURITY INVOKER");
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*atributos/.test(erro.message),
      `atributo trocado: ${erro?.message}`,
    );
    await c.query("ALTER FUNCTION public.fin_dre(date, date) SECURITY DEFINER");

    await c.query(
      "GRANT EXECUTE ON FUNCTION public.fin_dre(date, date) TO anon",
    );
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*ACL/.test(erro.message),
      `ACL aberta: ${erro?.message}`,
    );
    await c.query(
      "REVOKE EXECUTE ON FUNCTION public.fin_dre(date, date) FROM anon",
    );

    // A coluna do histórico sumiu (renomeada DENTRO da recusa, desfeita junto): o corpo novo a leria e quebraria na hora de rodar.
    erro = await recusa(c, async () => {
      await c.query(
        "ALTER TABLE public.marketplace_order_history RENAME COLUMN new_status TO new_status_sumiu",
      );
      await c.query(MIGRATION);
    });
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*colunas.*new_status/.test(erro.message),
      `coluna ausente: ${erro?.message}`,
    );

    // Nada foi gravado pelas recusas: o corpo segue o vigente e a migration ainda aplica limpa.
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    await c.query(MIGRATION);
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
  },
);

cenario(
  "M-atomica",
  "conferência final sabotada derruba a migration inteira: depois de desfeita a transação o corpo é o vigente",
  async (c) => {
    await c.query(ROLLBACK);
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    const sabotada = MIGRATION.replace(
      `IS DISTINCT FROM '${HASH_NOVO}'`,
      "IS DISTINCT FROM '00000000000000000000000000000000'",
    );
    assert.notStrictEqual(
      sabotada,
      MIGRATION,
      "a sabotagem não achou o trecho",
    );
    const erro = await recusa(c, () => c.query(sabotada));
    assert.ok(
      erro && /conferencia 20261690/.test(erro.message),
      `a conferência sabotada tinha de abortar: ${erro?.message}`,
    );
    assert.strictEqual(
      await hashVivo(c),
      HASH_VIGENTE,
      "nada ficou gravado depois do erro",
    );
    await c.query(MIGRATION);
  },
);

cenario(
  "C-consultas",
  "243a/243b leem o estado certo e as vizinhas que leem fin_dre aceitam o corpo novo",
  async (c) => {
    const { ROL_FECHADO_POR_CONSULTA } = require(
      path.join(raiz, "scripts", "publicacao", "conferir-banco.cjs"),
    );
    const A243 =
      "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado";
    const B243 =
      "243b-antes-o-lucro-tira-o-dinheiro-do-pedido-cancelado-base-vigente";
    const rodarConsulta = async (nome) =>
      (
        await c.query(
          lerArquivo("scripts", "publicacao", "consultas", `${nome}.sql`),
        )
      ).rows;
    const reprovadas = (rows) =>
      rows
        .filter((r) => r.ok !== true)
        .map((r) => r.item)
        .sort();
    const LINHA_CORPO = "fin_dre: corpo exato (md5)";
    const VIZINHAS = [
      "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado",
      "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado",
      "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
      "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
      "45a-conferir-custo-do-dia-aplicado",
      "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado",
      "8e-conferir-92-a-202-aplicado",
    ];

    // Corpo novo no ar: a 243a fecha, a 243b reprova SO a linha do corpo; o rol é fechado nas duas.
    const a = await rodarConsulta(A243);
    const b = await rodarConsulta(B243);
    for (const [nome, rows] of [
      [A243, a],
      [B243, b],
    ])
      assert.deepStrictEqual(
        rows.map((r) => r.item).sort(),
        [...ROL_FECHADO_POR_CONSULTA[nome]].sort(),
        `${nome}: rol fechado`,
      );
    assert.deepStrictEqual(reprovadas(a), [], "243a com o corpo novo");
    assert.deepStrictEqual(
      reprovadas(b),
      [LINHA_CORPO],
      "243b com o corpo novo",
    );
    for (const item of [
      "pedidos pagos e cancelados que passam a descontar no dia do cancelamento nesta loja",
      "meses do resultado em que o desconto do cancelamento cai nesta loja",
    ])
      assert.match(
        b.find((r) => r.item === item).vivo,
        /^\d+$/,
        `243b: ${item} é um número (visibilidade completa)`,
      );
    for (const nome of VIZINHAS)
      assert.deepStrictEqual(
        reprovadas(await rodarConsulta(nome)),
        [],
        `${nome} com o corpo novo`,
      );

    // A contagem da 243b conta o pedido da regra (e não o enviado sem retorno nem o não pago).
    const contar = async () =>
      Number(
        (await rodarConsulta(B243)).find((r) =>
          /passam a descontar/.test(r.item),
        ).vivo,
      );
    const antes = await contar();
    for (const id of [
      "cancelado-sem-devolver",
      "enviado-sem-retorno",
      "controle-nao-pago",
    ])
      await semear(
        c,
        PEDIDOS.find((p) => p.id === id),
      );
    assert.strictEqual(
      (await contar()) - antes,
      1,
      "243b: só o cancelado da regra entra na contagem",
    );

    // Corpo anterior (o rollback): a 243b fecha e a 243a reprova SO a linha do corpo; as vizinhas seguem aceitando.
    await c.query("SAVEPOINT anterior");
    await c.query(ROLLBACK);
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(A243)),
      [LINHA_CORPO],
      "243a com o corpo anterior",
    );
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(B243)),
      [],
      "243b com o corpo anterior",
    );
    for (const nome of VIZINHAS)
      assert.deepStrictEqual(
        reprovadas(await rodarConsulta(nome)),
        [],
        `${nome} com o corpo anterior`,
      );
    await c.query("ROLLBACK TO SAVEPOINT anterior");
    await c.query("RELEASE SAVEPOINT anterior");

    // Corpo estranho: reprova a linha do corpo na 243a e na 243b, e as vizinhas que leem o corpo.
    const estranho = (
      await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [DRE])
    ).rows[0].d.replace(
      "v_cmv := v_cmv + v_cmv_troca;",
      "v_cmv := v_cmv + v_cmv_troca; -- estranho",
    );
    await c.query(estranho);
    for (const nome of [A243, B243])
      assert.ok(
        reprovadas(await rodarConsulta(nome)).includes(LINHA_CORPO),
        `${nome}: aceitou fin_dre estranho`,
      );
    for (const nome of VIZINHAS)
      assert.ok(
        reprovadas(await rodarConsulta(nome)).length > 0,
        `${nome}: aceitou fin_dre estranho`,
      );
  },
);

// ------------------------------------------------------------------ rodada
async function aplicarMutante(c, nome) {
  const m = MUTANTES[nome];
  if (m.instalar === "rollback") {
    await c.query(ROLLBACK);
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    return m;
  }
  let def = (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [DRE])
  ).rows[0].d.replace(/\r/g, "");
  for (const [de, para] of m.trocas) {
    const n = def.split(de).length - 1;
    assert.strictEqual(
      n,
      1,
      `mutante ${nome}: o trecho tem de aparecer 1x no corpo vivo (achei ${n}): ${JSON.stringify(de.slice(0, 90))}`,
    );
    def = def.replace(de, () => para);
  }
  await c.query(def);
  assert.notStrictEqual(
    await hashVivo(c),
    HASH_NOVO,
    "o mutante não alterou o corpo",
  );
  return m;
}

/** Uma transação só, SEMPRE desfeita; cada cenário num SAVEPOINT. Erro que não é de asserção sobe: é do teste, não do corpo. */
async function rodar(c, nomeMutante) {
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL TimeZone = 'UTC'");
    await c.query(
      `INSERT INTO auth.users (id, email, raw_app_meta_data)
       VALUES ($1::uuid, 'admin@lucro1690.fixture.invalid', '{"role":"admin"}'::jsonb),
              ($2::uuid, 'cliente@lucro1690.fixture.invalid', '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [U_ADMIN, U_CLIENTE],
    );
    await c.query(
      `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin 1690', 'admin'), ($2, 'Cliente 1690', 'customer')
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
      [U_ADMIN, U_CLIENTE],
    );
    const resultado = { mutante: null, passou: [], falhou: [] };
    if (!nomeMutante)
      assert.strictEqual(
        await hashVivo(c),
        HASH_NOVO,
        "o fin_dre vivo não é o corpo da 20261690000000",
      );
    // Com mutante só rodam os cenários de VALOR (D-, L-, I-): S, M e C testam a migration e o rollback, que o mutante deixa de ser.
    const doRodada = nomeMutante
      ? CENARIOS.filter((x) => /^[DLI]-/.test(x.id))
      : CENARIOS;
    for (const { id, nome, corpo } of doRodada) {
      await c.query("SAVEPOINT cenario");
      try {
        // O mutante é instalado DENTRO do savepoint do cenário e desfeito junto: cada cenário vê o corpo mutante, e o seguinte o vivo.
        if (nomeMutante)
          resultado.mutante = await aplicarMutante(c, nomeMutante);
        await corpo(c);
        resultado.passou.push(id);
      } catch (erro) {
        if (erro?.code !== "ERR_ASSERTION") throw erro;
        resultado.falhou.push({ id, nome, erro });
      } finally {
        await c.query("ROLLBACK TO SAVEPOINT cenario");
        await c.query("RELEASE SAVEPOINT cenario");
      }
    }
    return resultado;
  } finally {
    await c.query("ROLLBACK");
  }
}

const linha = (e) =>
  `${e.message.split("\n")[0]} (visto ${JSON.stringify(e.actual)}, esperado ${JSON.stringify(e.expected)})`;

/** Confere um mutante contra a promessa; devolve a lista de falhas da PROMESSA (vazia = pego como prometido). */
function conferirMutante(nome, r) {
  const falhou = new Set(r.falhou.map((f) => f.id));
  const m = MUTANTES[nome];
  const problemas = [];
  for (const id of m.vermelho)
    if (!falhou.has(id))
      problemas.push(`${id} deveria ficar VERMELHO e ficou verde`);
  for (const id of m.verde)
    if (falhou.has(id))
      problemas.push(`${id} é controle e deveria ficar VERDE`);
  return problemas;
}

/** Roda os mutantes pedidos; cada um TEM de ficar vermelho onde prometeu e verde nos controles. Devolve quantos foram pegos. */
async function rodarMutantes(cliente, nomes) {
  let pegos = 0;
  for (const nome of nomes) {
    const r = await rodar(cliente, nome);
    if (r.falhou.length === 0) {
      falhar(
        "SOBREVIVEU",
        `o mutante ${nome} deixou TODOS os cenários verdes: a prova não guarda esse trecho`,
      );
    }
    const problemas = conferirMutante(nome, r);
    if (problemas.length > 0) {
      falhar(
        "ASSERCAO-ERRADA",
        `o mutante ${nome} ficou vermelho em lugar diferente do prometido:\n  ${problemas.join("\n  ")}`,
      );
    }
    pegos += 1;
    console.log(
      `  MUTANTE ${nome}: pego, vermelho em [${r.falhou.map((f) => f.id).join(", ")}]`,
    );
  }
  return pegos;
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const pedido = process.env.MUTANTE_R1690 || "";
  if (pedido && pedido !== "todos" && !MUTANTES[pedido]) {
    falhar(
      "ERRO",
      `MUTANTE_R1690='${pedido}' desconhecido. Nomes: todos, ${Object.keys(MUTANTES).join(", ")}`,
    );
  }
  assert.strictEqual(
    md5(CORPO_NOVO),
    HASH_NOVO,
    "o HASH_NOVO não é o do arquivo",
  );
  assert.strictEqual(
    md5(CORPO_ANTERIOR),
    HASH_VIGENTE,
    "o HASH_VIGENTE não é o do arquivo da 1683",
  );
  const cliente = new Client({ connectionString: url });
  try {
    await cliente.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  try {
    if (pedido) {
      const nomes = pedido === "todos" ? Object.keys(MUTANTES) : [pedido];
      const pegos = await rodarMutantes(cliente, nomes);
      console.log(
        `\n[o-lucro-tira-o-dinheiro-do-pedido-cancelado] ${pegos}/${nomes.length} mutantes pegos como prometido.`,
      );
      if (pedido !== "todos") process.exitCode = 1; // mutante único: vermelho de propósito
      return;
    }

    const r = await rodar(cliente, "");
    for (const id of r.passou) console.log(`  PASSOU ${id}`);
    for (const f of r.falhou)
      console.error(`  VERMELHO ${f.id}: ${linha(f.erro)}`);
    if (r.falhou.length > 0) {
      anexarAoSummary(
        TITULO,
        r.falhou
          .map(
            (f) => `- ❌ ${f.nome}\n  - \`${f.erro.message.split("\n")[0]}\``,
          )
          .join("\n"),
      );
      falhar(
        "FALHOU",
        "O Resultado saiu diferente do esperado com pedido cancelado — ver acima qual cenário.",
      );
    }
    console.log(
      `\n[o-lucro-tira-o-dinheiro-do-pedido-cancelado] ${CENARIOS.length}/${CENARIOS.length} cenários passaram.`,
    );
    // A rodada padrão TAMBÉM prova que cada mutante é pego (um passo só no CI: o job do dinheiro cobra uma execução por prova).
    const nomesDosMutantes = Object.keys(MUTANTES);
    const pegos = await rodarMutantes(cliente, nomesDosMutantes);
    console.log(
      `[o-lucro-tira-o-dinheiro-do-pedido-cancelado] ${pegos}/${nomesDosMutantes.length} mutantes pegos como prometido.`,
    );
    anexarAoSummary(
      TITULO,
      `${CENARIOS.map((x) => `- ✅ ${x.nome}`).join("\n")}\n\n**${CENARIOS.length}/${CENARIOS.length} cenários** e ${pegos} mutantes contra as migrations aplicadas do zero.`,
    );
  } finally {
    await cliente.end().catch(() => {});
  }
}

main();
