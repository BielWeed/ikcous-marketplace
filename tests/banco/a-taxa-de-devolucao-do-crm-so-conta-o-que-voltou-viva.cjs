"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename, security/detect-non-literal-require --
 * Toda chave indexada aqui vem de constante do próprio teste (MUTANTES, nomes
 * de cenário) ou do JSON da própria RPC no Postgres efêmero; nunca de entrada
 * de rede nem de terceiro. Todo caminho de arquivo e de require é literal do
 * repositório. */

/**
 * PROVA VIVA do KPI "taxa de devolução" do CRM:
 * public.crm_visao(date,date)->'kpis'->'taxa_devolucao', corpo vigente desde
 * 20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql
 * (antes, 20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql),
 * contra o Postgres EFÊMERO com as migrations aplicadas do zero (rpc-ci).
 *
 * 20261691000000: o pedido CANCELADO ANTES DE SAIR para o cliente não entra na
 * taxa (nem embaixo nem em cima): cancelamento não é devolução. A venda do
 * balcão anulada (20261204000000 grava cancelled + estornado) cai na mesma
 * regra. O cancelado DEPOIS de enviado (o produto foi e voltou) continua
 * contando. Cenários `cancelado-*` e `balcao-anulado`; o mutante
 * `manter-cancelado-na-base` (o corpo da 1232) fica vermelho neles.
 *
 * A taxa só pode somar DINHEIRO QUE DE FATO VOLTOU ao cliente:
 *   - linha de order_refunds só entra com status = 'concluido' (o estorno
 *     solicitado, em processamento, que falhou ou foi recusado NÃO voltou);
 *   - devolução (devolucoes) só entra com status = 'concluida' E
 *     reembolso_manual (devolução aprovada, recebida, em trânsito etc. ainda
 *     está em andamento; devolução concluída SEM reembolso manual não é dinheiro
 *     devolvido na mão — o dinheiro dela, se houve, está no ledger).
 * A prova vizinha (numeros-do-painel-viva.cjs) só enxerga linhas que TERMINAM
 * 'concluido'/'concluida'; apagar qualquer um dos dois filtros deixava tudo
 * verde. Aqui cada status que não é dinheiro devolvido tem o seu cenário.
 *
 * CENÁRIOS (cada um num SAVEPOINT desfeito; um dia de 2025 sem outro pedido;
 * pedido pago de R$ 100, taxa = devolvido / 100):
 *   ledger-<status>     refund de 50 em solicitado | em_processamento | falhou |
 *                       recusado                                    -> 0
 *   ledger-misto        refund 50 concluido + refund 50 falhou      -> 0.5
 *   devolucao-<status>  devolução manual de 40 em solicitada | aprovada |
 *                       em_transito | recebida | recusada | cancelada |
 *                       reprovada                                   -> 0
 *   devolucao-misto     refund 30 concluido + devolução aprovada 40 -> 0.3
 *   controle-*          refund 50 concluido -> 0.5; devolução concluida manual
 *                       40 -> 0.4; os dois -> 0.9; devolução concluida SEM
 *                       reembolso manual de 40 -> 0
 *   cancelado-dez-vendas 10 vendas de 100, 2 canceladas antes do envio e
 *                       estornadas                                  -> 0 (antes 0.2)
 *   cancelado-pago-sai-da-base venda de 100 com estorno de 50 + cancelada
 *                       antes do envio ainda sem estorno            -> 0.5 (antes 0.25)
 *   cancelado-depois-do-envio venda normal de 100 + cancelada DEPOIS de
 *                       enviada e estornada                         -> 0.5 (CONTROLE)
 *   balcao-anulado      venda do balcão de 100 + venda do balcão anulada
 *                       (presencial, cash, cancelled + estornado)   -> 0 (antes 0.5)
 *
 * MECÂNICA DA 20261691000000 (só na rodada sem mutante): S-acl, M-reaplicar
 * (LF e CRLF), M-rollback (corpo da 1232 BYTE A BYTE; repetir recusa;
 * reaplicar volta), M-preflight (corpo desconhecido, atributo trocado, ACL
 * aberta, coluna ausente), M-atomica (conferência sabotada derruba tudo) e
 * C-consultas (244a/244b com rol fechado e as vizinhas 30a, 33a e 8e com o
 * corpo novo, o anterior e um estranho).
 *
 * MUTANTES: a RODADA PADRÃO roda os cenários e DEPOIS a lista inteira; cada
 * mutante troca UM trecho do corpo vivo (via pg_get_functiondef, dentro da
 * transação desfeita) e roda os cenários de valor: TEM de ficar vermelho, e
 * vermelho EXATAMENTE nos cenários que o nome promete (os controles ficam
 * verdes). MUTANTE_R119A=<nome> roda só aquele (vermelho de propósito). Nome
 * desconhecido é ERRO.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… \
 *        node tests/banco/rodar-isolado.cjs tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs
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
  "Prova viva: a taxa de devolução do CRM só conta o que voltou (rpc-ci)";
const CRM = "public.crm_visao(date,date)";
const NOME_NOVA =
  "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql";
const NOME_ANTERIOR =
  "20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql";
const HASH_VIGENTE = "0dfda3ea5129c6f8aabfcf0052fd2936"; // corpo da 20261232000000
const HASH_NOVO = "03f22ccab2125d9618948f3a7b0dff51"; // corpo da 20261691000000
const raiz = path.join(__dirname, "..", "..");
const lerArquivo = (...partes) =>
  fs.readFileSync(path.join(raiz, ...partes), "utf8").replace(/\r/g, "");
const MIGRATION = lerArquivo("supabase", "migrations", NOME_NOVA);
const ROLLBACK = lerArquivo(
  "supabase",
  "migrations",
  `rollback-manual-${NOME_NOVA}`,
);
/** O corpo (prosrc) que uma migration instala em crm_visao: do `AS $$` ao `$$;` da função. */
function corpoDe(sql) {
  const ini = sql.indexOf(
    "CREATE OR REPLACE FUNCTION public.crm_visao(p_inicio date, p_fim date)",
  );
  assert.ok(ini >= 0, "a migration não define crm_visao");
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  return sql.slice(abre, sql.indexOf("\n$$;", abre) + 1);
}
const CORPO_NOVO = corpoDe(MIGRATION);
const CORPO_ANTERIOR = corpoDe(
  lerArquivo("supabase", "migrations", NOME_ANTERIOR),
);
const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");
const U_ADMIN = "d0d11900-0000-4000-8000-0000000000a1";
const U_CLIENTE = "d0d11900-0000-4000-8000-0000000000a2";

// Um dia de 2025, longe de qualquer pedido do clone; o fuso da loja é -03:00 o ano todo.
const DIA = "2025-05-14";
const AS_12H = `${DIA}T12:00:00-03:00`;

const STATUS_LEDGER_SEM_DINHEIRO = [
  "solicitado",
  "em_processamento",
  "falhou",
  "recusado",
];
const STATUS_DEVOLUCAO_SEM_DINHEIRO = [
  "solicitada",
  "aprovada",
  "em_transito",
  "recebida",
  "recusada",
  "cancelada",
  "reprovada",
];

// ---------------------------------------------------------------- mutantes
// de/para são trechos EXATOS do corpo vivo (pg_get_functiondef); cada de tem
// de aparecer 1x. `espera` = os cenários EXATOS onde a prova TEM de ficar
// vermelha (e só eles: o resto, inclusive os controles, fica verde).
const MUTANTES = {
  "taxa-sem-filtro-do-ledger": {
    espera: [
      ...STATUS_LEDGER_SEM_DINHEIRO.map((s) => `ledger-${s}`),
      "ledger-misto",
    ],
    de: " AND r.status = 'concluido'",
    para: "",
  },
  "taxa-sem-filtro-da-devolucao": {
    espera: [
      ...STATUS_DEVOLUCAO_SEM_DINHEIRO.map((s) => `devolucao-${s}`),
      "devolucao-misto",
    ],
    de: " AND d.status = 'concluida'",
    para: "",
  },
  "taxa-sem-a-marca-de-reembolso-manual": {
    espera: ["controle-devolucao-concluida-sem-reembolso-manual"],
    de: " AND d.reembolso_manual)",
    para: ")",
  },
  // O corpo da 20261232000000: o cancelado antes do envio volta para a turma.
  "manter-cancelado-na-base": {
    espera: [
      "cancelado-dez-vendas",
      "cancelado-pago-sai-da-base",
      "balcao-anulado",
    ],
    de: "\n       AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))",
    para: "",
  },
  // O cancelado DEPOIS de enviado (o produto foi e voltou) também sairia: ele é devolução, e tem de contar.
  "cancelado-enviado-fora-da-taxa": {
    espera: ["cancelado-depois-do-envio"],
    de: "AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))",
    para: "AND (o.status IS DISTINCT FROM 'cancelled')",
  },
};

// ------------------------------------------------------------------ semente

/** Pedido pago (online) de `total`, pago em AS_12H. Devolve o id. */
async function pedidoPago(c, total) {
  const r = await c.query(
    `INSERT INTO public.marketplace_orders
       (user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method,
        payment_status, paid_at, created_at)
     VALUES (NULL, 'Cliente taxa 119a', '{}'::jsonb, $1, $1, 'delivered', 'online', 'online',
             'pago', $2::timestamptz, $2::timestamptz)
     RETURNING id`,
    [total, AS_12H],
  );
  return r.rows[0].id;
}

/**
 * Pedido pago em AS_12H com status, pagamento e canal escolhidos (o cancelado, o anulado do balcão). No balcão (pagamento que
 * não é 'online') o dinheiro fica em pagamento_recebido_em, como grava registrar_venda_presencial.
 */
async function pedidoCom(c, o) {
  const online = (o.pagamento ?? "online") === "online";
  const r = await c.query(
    `INSERT INTO public.marketplace_orders
       (user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method,
        payment_status, paid_at, pagamento_recebido_em, cancelled_after_shipping, created_at)
     VALUES (NULL, 'Cliente taxa 1691', '{}'::jsonb, $1, $1, $2, $3, $4, $5,
             CASE WHEN $6 THEN $7::timestamptz END, CASE WHEN NOT $6 THEN $7::timestamptz END,
             $8, $7::timestamptz)
     RETURNING id`,
    [
      o.total ?? 100,
      o.status ?? "delivered",
      o.canal ?? "online",
      o.pagamento ?? "online",
      o.paymentStatus ?? "pago",
      online,
      AS_12H,
      o.depoisDoEnvio === true,
    ],
  );
  return r.rows[0].id;
}

/** Linha do ledger de estorno no status pedido (insert direto: o status é o que se prova). */
async function refund(c, orderId, valor, status) {
  await c.query(
    `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status, concluido_em)
     VALUES ($1, $2, 'lojista', $3,
             CASE WHEN $3 = 'concluido' THEN $4::timestamptz END)`,
    [orderId, valor, status, AS_12H],
  );
}

let protocolo = 0;
/** Devolução de `valor` no status pedido, com ou sem reembolso manual. */
async function devolucao(c, orderId, valor, status, manual = true) {
  protocolo += 1;
  await c.query(
    `INSERT INTO public.devolucoes
       (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, resolucao_final, modalidade,
        metodo_retorno, status, valor_itens, valor_reembolso, reembolso_manual, prazo_ate, politica,
        concluida_em)
     VALUES ($1, $2, $3, 'arrependimento', 'desisti', 'reembolso', 'reembolso', 'local',
             'entrega_na_loja', $4, $5, $5, $6, current_date, '{}'::jsonb,
             CASE WHEN $4 = 'concluida' THEN $7::timestamptz END)`,
    [`R119A-${protocolo}`, orderId, U_CLIENTE, status, valor, manual, AS_12H],
  );
}

async function visao(c) {
  await c.query("SELECT set_config('app.rpc.user_id', $1, false)", [U_ADMIN]);
  const r = await c.query("SELECT public.crm_visao($1::date, $1::date) AS r", [
    DIA,
  ]);
  return r.rows[0].r;
}

async function taxa(c) {
  return Number((await visao(c)).kpis.taxa_devolucao);
}

// ---------------------------------------------------------------- cenários

const CENARIOS = [];

for (const status of STATUS_LEDGER_SEM_DINHEIRO) {
  CENARIOS.push({
    id: `ledger-${status}`,
    nome: `ledger-${status}: pedido pago de 100 com estorno de 50 '${status}' -> taxa 0 (o dinheiro não voltou)`,
    corpo: async (c) => {
      const o = await pedidoPago(c, 100);
      await refund(c, o, 50, status);
      assert.strictEqual(
        await taxa(c),
        0,
        `[ledger-${status}] estorno '${status}' não é dinheiro devolvido: taxa tem de ser 0`,
      );
    },
  });
}

CENARIOS.push({
  id: "ledger-misto",
  nome: "ledger-misto: pedido pago de 100 com estorno de 50 concluido e outro de 50 falhou -> taxa 0.5 (só o concluído)",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await refund(c, o, 50, "concluido");
    await refund(c, o, 50, "falhou");
    assert.strictEqual(
      await taxa(c),
      0.5,
      "[ledger-misto] só os 50 concluídos contam; o estorno que falhou não soma",
    );
  },
});

for (const status of STATUS_DEVOLUCAO_SEM_DINHEIRO) {
  CENARIOS.push({
    id: `devolucao-${status}`,
    nome: `devolucao-${status}: pedido pago de 100 com devolução '${status}' (reembolso manual, 40) -> taxa 0 (devolução ainda não concluída)`,
    corpo: async (c) => {
      const o = await pedidoPago(c, 100);
      await devolucao(c, o, 40, status, true);
      assert.strictEqual(
        await taxa(c),
        0,
        `[devolucao-${status}] devolução '${status}' não é dinheiro devolvido: taxa tem de ser 0`,
      );
    },
  });
}

CENARIOS.push({
  id: "devolucao-misto",
  nome: "devolucao-misto: estorno concluido de 30 + devolução aprovada de 40 (reembolso manual) no mesmo pedido de 100 -> taxa 0.3",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await refund(c, o, 30, "concluido");
    await devolucao(c, o, 40, "aprovada", true);
    assert.strictEqual(
      await taxa(c),
      0.3,
      "[devolucao-misto] só os 30 do ledger concluído contam; a devolução aprovada ainda não devolveu nada",
    );
  },
});

CENARIOS.push({
  id: "controle-ledger-concluido",
  nome: "controle-ledger-concluido: estorno concluido de 50 num pedido de 100 -> taxa 0.5",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await refund(c, o, 50, "concluido");
    assert.strictEqual(
      await taxa(c),
      0.5,
      "[controle-ledger-concluido] 50 de 100",
    );
  },
});

CENARIOS.push({
  id: "controle-devolucao-concluida",
  nome: "controle-devolucao-concluida: devolução concluida com reembolso manual de 40 num pedido de 100 -> taxa 0.4",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await devolucao(c, o, 40, "concluida", true);
    assert.strictEqual(
      await taxa(c),
      0.4,
      "[controle-devolucao-concluida] 40 de 100",
    );
  },
});

CENARIOS.push({
  id: "controle-ledger-mais-devolucao",
  nome: "controle-ledger-mais-devolucao: estorno concluido de 50 + devolução concluida manual de 40 num pedido de 100 -> taxa 0.9",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await refund(c, o, 50, "concluido");
    await devolucao(c, o, 40, "concluida", true);
    assert.strictEqual(
      await taxa(c),
      0.9,
      "[controle-ledger-mais-devolucao] 50 + 40 de 100",
    );
  },
});

CENARIOS.push({
  id: "controle-devolucao-concluida-sem-reembolso-manual",
  nome: "controle-devolucao-concluida-sem-reembolso-manual: devolução concluida de 40 SEM reembolso manual -> taxa 0 (o dinheiro dela, se houve, está no ledger)",
  corpo: async (c) => {
    const o = await pedidoPago(c, 100);
    await devolucao(c, o, 40, "concluida", false);
    assert.strictEqual(
      await taxa(c),
      0,
      "[controle-devolucao-concluida-sem-reembolso-manual] sem reembolso manual não soma",
    );
  },
});

// ---- 20261691000000: cancelamento antes do envio não é devolução ----

CENARIOS.push({
  id: "cancelado-dez-vendas",
  nome: "cancelado-dez-vendas: 10 vendas de 100, 2 canceladas antes do envio e estornadas -> taxa 0 (antes 20%)",
  corpo: async (c) => {
    for (let i = 0; i < 8; i += 1) await pedidoCom(c, {});
    for (let i = 0; i < 2; i += 1) {
      const o = await pedidoCom(c, {
        status: "cancelled",
        paymentStatus: "estornado",
      });
      await refund(c, o, 100, "concluido");
    }
    assert.strictEqual(
      await taxa(c),
      0,
      "[cancelado-dez-vendas] cancelamento antes do envio não é devolução: nada voltou de produto enviado",
    );
  },
});

CENARIOS.push({
  id: "cancelado-pago-sai-da-base",
  nome: "cancelado-pago-sai-da-base: venda de 100 com estorno de 50 + venda cancelada antes do envio ainda sem estorno -> taxa 0.5 (antes 0.25)",
  corpo: async (c) => {
    const o = await pedidoCom(c, {});
    await refund(c, o, 50, "concluido");
    await pedidoCom(c, { status: "cancelled", paymentStatus: "pago" });
    assert.strictEqual(
      await taxa(c),
      0.5,
      "[cancelado-pago-sai-da-base] o cancelado também sai de baixo: 50 de 100, não 50 de 200",
    );
  },
});

CENARIOS.push({
  id: "cancelado-depois-do-envio",
  nome: "cancelado-depois-do-envio (CONTROLE): venda normal de 100 + venda cancelada DEPOIS de enviada e estornada -> taxa 0.5 (o produto foi e voltou)",
  corpo: async (c) => {
    await pedidoCom(c, {});
    const o = await pedidoCom(c, {
      status: "cancelled",
      paymentStatus: "estornado",
      depoisDoEnvio: true,
    });
    await refund(c, o, 100, "concluido");
    assert.strictEqual(
      await taxa(c),
      0.5,
      "[cancelado-depois-do-envio] cancelado depois de enviado é devolução: continua contando",
    );
  },
});

CENARIOS.push({
  id: "balcao-anulado",
  nome: "balcao-anulado: venda do balcão de 100 + venda do balcão anulada no ato (presencial, cash, cancelled + estornado) -> taxa 0 (antes 0.5)",
  corpo: async (c) => {
    await pedidoCom(c, {
      canal: "presencial",
      pagamento: "cash",
      paymentStatus: "recebido_na_entrega",
    });
    await pedidoCom(c, {
      canal: "presencial",
      pagamento: "cash",
      status: "cancelled",
      paymentStatus: "estornado",
    });
    assert.strictEqual(
      await taxa(c),
      0,
      "[balcao-anulado] a venda anulada no balcão é cancelamento (cancelled + estornado), não devolução",
    );
  },
});

// ---- mecânica da 20261691000000 (só na rodada sem mutante) ----

const hashVivo = async (c) =>
  (
    await c.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = $1::regprocedure",
      [CRM],
    )
  ).rows[0].h;
const prosrc = async (c) =>
  (
    await c.query(
      "SELECT replace(prosrc, chr(13), '') AS s FROM pg_proc WHERE oid = $1::regprocedure",
      [CRM],
    )
  ).rows[0].s;
const atributos = async (c) =>
  (
    await c.query(
      "SELECT (to_jsonb(p) - 'prosrc') AS a FROM pg_proc p WHERE oid = $1::regprocedure",
      [CRM],
    )
  ).rows[0].a;
const definicao = async (c) =>
  (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [CRM])
  ).rows[0].d.replace(/\r/g, "");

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

CENARIOS.push({
  id: "S-acl",
  mecanica: true,
  nome: "S-acl: anon e PUBLIC não executam crm_visao; authenticated e service_role executam",
  corpo: async (c) => {
    const r = (
      await c.query(
        `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS auth,
                has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') AS servico,
                EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                         WHERE p.oid = $1::regprocedure AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) AS publico`,
        [CRM],
      )
    ).rows[0];
    assert.deepStrictEqual(r, {
      anon: false,
      auth: true,
      servico: true,
      publico: false,
    });
  },
});

CENARIOS.push({
  id: "M-reaplicar",
  mecanica: true,
  nome: "M-reaplicar: aplicar duas vezes (e em CRLF) deixa o mesmo corpo, os mesmos atributos e a mesma ACL",
  corpo: async (c) => {
    const antes = { h: await hashVivo(c), a: await atributos(c) };
    assert.strictEqual(antes.h, HASH_NOVO);
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    assert.deepStrictEqual(
      { h: await hashVivo(c), a: await atributos(c) },
      antes,
    );
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
  },
});

CENARIOS.push({
  id: "M-rollback",
  mecanica: true,
  nome: "M-rollback: o rollback devolve o corpo da 20261232000000 byte a byte; repetir recusa; reaplicar volta ao novo",
  corpo: async (c) => {
    const atrAntes = await atributos(c);
    await c.query(ROLLBACK);
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    assert.strictEqual(
      await prosrc(c),
      CORPO_ANTERIOR,
      "o corpo restaurado não é o texto da 20261232000000, byte a byte",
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
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    await c.query(MIGRATION);
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
    assert.strictEqual(await prosrc(c), CORPO_NOVO);
  },
});

CENARIOS.push({
  id: "M-preflight",
  mecanica: true,
  nome: "M-preflight: corpo desconhecido, atributo trocado, ACL aberta e coluna ausente são recusados antes de escrever",
  corpo: async (c) => {
    await c.query(ROLLBACK);
    const adulterado = (await definicao(c)).replace(
      "RETURN v_res;",
      "RETURN v_res; -- adulterado",
    );
    await c.query(adulterado);
    let erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*corpo vivo/.test(erro.message),
      `corpo desconhecido: ${erro?.message}`,
    );
    await c.query(adulterado.replace(" -- adulterado", ""));
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);

    await c.query(
      "ALTER FUNCTION public.crm_visao(date, date) SECURITY INVOKER",
    );
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*atributos/.test(erro.message),
      `atributo trocado: ${erro?.message}`,
    );
    await c.query(
      "ALTER FUNCTION public.crm_visao(date, date) SECURITY DEFINER",
    );

    await c.query(
      "GRANT EXECUTE ON FUNCTION public.crm_visao(date, date) TO anon",
    );
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*ACL/.test(erro.message),
      `ACL aberta: ${erro?.message}`,
    );
    await c.query(
      "REVOKE EXECUTE ON FUNCTION public.crm_visao(date, date) FROM anon",
    );

    erro = await recusa(c, async () => {
      await c.query(
        "ALTER TABLE public.marketplace_orders RENAME COLUMN cancelled_after_shipping TO cancelled_after_shipping_sumiu",
      );
      await c.query(MIGRATION);
    });
    assert.ok(
      erro &&
        /B1_BASELINE_DIVERGENT.*colunas.*cancelled_after_shipping/.test(
          erro.message,
        ),
      `coluna ausente: ${erro?.message}`,
    );

    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    await c.query(MIGRATION);
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
  },
});

CENARIOS.push({
  id: "M-atomica",
  mecanica: true,
  nome: "M-atomica: conferência final sabotada derruba a migration inteira (o corpo segue o vigente)",
  corpo: async (c) => {
    await c.query(ROLLBACK);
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
      erro && /conferencia 20261691/.test(erro.message),
      `a conferência sabotada tinha de abortar: ${erro?.message}`,
    );
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    await c.query(MIGRATION);
  },
});

CENARIOS.push({
  id: "C-consultas",
  mecanica: true,
  nome: "C-consultas: 244a/244b leem o estado certo e as vizinhas (30a, 33a, 8e) aceitam o corpo novo e reprovam um estranho",
  corpo: async (c) => {
    const { ROL_FECHADO_POR_CONSULTA } = require(
      path.join(raiz, "scripts", "publicacao", "conferir-banco.cjs"),
    );
    const A244 =
      "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado";
    const B244 =
      "244b-antes-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-base-vigente";
    const VIZINHAS = [
      "30a-conferir-numeros-do-painel-aplicado",
      "33a-conferir-grade-do-crm-aplicado",
      "8e-conferir-92-a-202-aplicado",
    ];
    const LINHA_CORPO = "crm_visao: corpo exato (md5)";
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

    const a = await rodarConsulta(A244);
    const b = await rodarConsulta(B244);
    for (const [nome, rows] of [
      [A244, a],
      [B244, b],
    ])
      assert.deepStrictEqual(
        rows.map((r) => r.item).sort(),
        [...ROL_FECHADO_POR_CONSULTA[nome]].sort(),
        `${nome}: rol fechado`,
      );
    assert.deepStrictEqual(reprovadas(a), [], "244a com o corpo novo");
    assert.deepStrictEqual(
      reprovadas(b),
      [LINHA_CORPO],
      "244b com o corpo novo",
    );
    for (const nome of VIZINHAS)
      assert.deepStrictEqual(
        reprovadas(await rodarConsulta(nome)),
        [],
        `${nome} com o corpo novo`,
      );

    // A contagem da 244b conta só o cancelado ANTES do envio com o dinheiro recebido.
    const contar = async () =>
      Number(
        (await rodarConsulta(B244)).find((r) => /saem da taxa/.test(r.item))
          .vivo,
      );
    const antes = await contar();
    await pedidoCom(c, { status: "cancelled", paymentStatus: "estornado" });
    await pedidoCom(c, {
      status: "cancelled",
      paymentStatus: "estornado",
      depoisDoEnvio: true,
    });
    await pedidoCom(c, {});
    assert.strictEqual(
      (await contar()) - antes,
      1,
      "244b: só o cancelado antes do envio entra na contagem",
    );

    await c.query("SAVEPOINT anterior");
    await c.query(ROLLBACK);
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(A244)),
      [LINHA_CORPO],
      "244a com o corpo anterior",
    );
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(B244)),
      [],
      "244b com o corpo anterior",
    );
    for (const nome of VIZINHAS)
      assert.deepStrictEqual(
        reprovadas(await rodarConsulta(nome)),
        [],
        `${nome} com o corpo anterior`,
      );
    await c.query("ROLLBACK TO SAVEPOINT anterior");
    await c.query("RELEASE SAVEPOINT anterior");

    await c.query(
      (await definicao(c)).replace(
        "RETURN v_res;",
        "RETURN v_res; -- estranho",
      ),
    );
    for (const nome of [A244, B244])
      assert.ok(
        reprovadas(await rodarConsulta(nome)).includes(LINHA_CORPO),
        `${nome}: aceitou crm_visao estranho`,
      );
    for (const nome of VIZINHAS)
      assert.ok(
        reprovadas(await rodarConsulta(nome)).length > 0,
        `${nome}: aceitou crm_visao estranho`,
      );
  },
});

// ------------------------------------------------------------------ rodada

/** Aplica o mutante AO CORPO VIVO, dentro da transação aberta (some no ROLLBACK). */
async function aplicarMutante(c, nome) {
  const m = MUTANTES[nome];
  if (!m) {
    falhar(
      "ERRO",
      `MUTANTE_R119A='${nome}' desconhecido. Nomes: ${Object.keys(MUTANTES).join(", ")}`,
    );
  }
  const def = (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [CRM])
  ).rows[0].d.replace(/\r/g, "");
  const ocorrencias = def.split(m.de).length - 1;
  assert.strictEqual(
    ocorrencias,
    1,
    `mutante ${nome}: o trecho tem de aparecer 1x no corpo vivo (achei ${ocorrencias}): ${JSON.stringify(m.de.slice(0, 80))}`,
  );
  const mutado = def.replace(m.de, () => m.para);
  assert.notStrictEqual(mutado, def, "mutante não alterou nada");
  await c.query(mutado);
  const depois = (
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [CRM])
  ).rows[0].d.replace(/\r/g, "");
  assert.strictEqual(
    depois,
    mutado,
    "o banco não instalou exatamente o mutante",
  );
  return m;
}

/**
 * Uma transação só, SEMPRE desfeita: (mutante), admin, dia vazio, e cada
 * cenário num SAVEPOINT. Devolve {passou:[ids], falhou:[{id, nome, erro}]}.
 * Erro que não é de asserção (SQL, conexão) sobe: é do teste, não do corpo.
 */
async function rodar(c, nomeMutante) {
  await c.query("BEGIN");
  try {
    // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede o crm_visao da 1691: sai antes (some no ROLLBACK).
    await require("./os-numeros-do-crm-e-do-painel-fecham-com-a-lista-posterior.cjs").desfazerNumerosDoCrmNaTransacao(
      c,
    );
    const mutante = nomeMutante ? await aplicarMutante(c, nomeMutante) : null;
    await c.query(
      `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
         ($1, 'admin@taxa119a.fixture.invalid', '{"role":"admin"}'::jsonb),
         ($2, 'cliente@taxa119a.fixture.invalid', '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [U_ADMIN, U_CLIENTE],
    );
    await c.query(
      `INSERT INTO public.profiles (id, full_name, role) VALUES
         ($1, 'Admin Taxa 119a', 'admin'), ($2, 'Cliente Taxa 119a', 'customer')
       ON CONFLICT (id) DO NOTHING`,
      [U_ADMIN, U_CLIENTE],
    );
    // O dia da prova precisa estar VAZIO: senão a taxa mediria pedido que não é nosso.
    const vazio = await visao(c);
    assert.strictEqual(
      Number(vazio.kpis.pedidos),
      0,
      `o dia ${DIA} já tem pedido pago no clone: a prova mede só os seus`,
    );

    const resultado = { mutante, passou: [], falhou: [] };
    if (!nomeMutante)
      assert.strictEqual(
        await hashVivo(c),
        HASH_NOVO,
        "o crm_visao vivo não é o corpo da 20261691000000",
      );
    // Com mutante só rodam os cenários de VALOR: a mecânica testa a migration e o rollback, que o mutante deixa de ser.
    const doRodada = nomeMutante
      ? CENARIOS.filter((x) => !x.mecanica)
      : CENARIOS;
    for (const { id, nome, corpo } of doRodada) {
      await c.query("SAVEPOINT cenario");
      try {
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

async function main() {
  const url = lerDatabaseUrlEfemera();
  const nomeMutante = process.env.MUTANTE_R119A || "";
  if (nomeMutante && !MUTANTES[nomeMutante]) {
    falhar(
      "ERRO",
      `MUTANTE_R119A='${nomeMutante}' desconhecido. Nomes: ${Object.keys(MUTANTES).join(", ")}`,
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
    "o HASH_VIGENTE não é o do arquivo da 1232",
  );
  const cliente = new Client({ connectionString: url });
  try {
    await cliente.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  try {
    const r = await rodar(cliente, nomeMutante);
    for (const id of r.passou) console.log(`  PASSOU ${id}`);
    for (const f of r.falhou) {
      console.error(`  VERMELHO ${f.id}: ${linha(f.erro)}`);
    }

    if (nomeMutante) {
      console.log(
        `  MUTANTE ${nomeMutante}: vermelho em [${r.falhou.map((f) => f.id).join(", ")}], verde em [${r.passou.join(", ")}]`,
      );
      if (r.falhou.length === 0) {
        falhar(
          "SOBREVIVEU",
          `o mutante ${nomeMutante} deixou TODOS os cenários verdes: a prova não guarda esse trecho`,
        );
      }
      const faltou = r.mutante.espera.filter(
        (id) => !r.falhou.some((f) => f.id === id),
      );
      const demais = r.falhou
        .map((f) => f.id)
        .filter((id) => !r.mutante.espera.includes(id));
      if (faltou.length > 0 || demais.length > 0) {
        falhar(
          "ASSERCAO-ERRADA",
          `o mutante ${nomeMutante} ficou vermelho em lugar diferente do prometido: faltou [${faltou.join(", ")}], a mais [${demais.join(", ")}] (esperado ${r.mutante.espera.join(", ")})`,
        );
      }
      falhar(
        "VERMELHO",
        `mutante ${nomeMutante} pego, como esperado, em [${r.mutante.espera.join(", ")}]`,
      );
    }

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
        "A taxa de devolução do CRM contou dinheiro que não voltou (ou deixou de contar o que voltou) — ver acima qual cenário.",
      );
    }
    console.log(
      `\n[a-taxa-de-devolucao-do-crm] ${CENARIOS.length}/${CENARIOS.length} cenários passaram.`,
    );
    // A rodada padrão TAMBÉM prova que cada mutante é pego, e só onde prometeu (um passo só no CI).
    let pegos = 0;
    for (const nome of Object.keys(MUTANTES)) {
      const m = await rodar(cliente, nome);
      if (m.falhou.length === 0)
        falhar(
          "SOBREVIVEU",
          `o mutante ${nome} deixou TODOS os cenários verdes: a prova não guarda esse trecho`,
        );
      const faltou = m.mutante.espera.filter(
        (id) => !m.falhou.some((f) => f.id === id),
      );
      const demais = m.falhou
        .map((f) => f.id)
        .filter((id) => !m.mutante.espera.includes(id));
      if (faltou.length > 0 || demais.length > 0)
        falhar(
          "ASSERCAO-ERRADA",
          `o mutante ${nome} ficou vermelho em lugar diferente do prometido: faltou [${faltou.join(", ")}], a mais [${demais.join(", ")}]`,
        );
      pegos += 1;
      console.log(
        `  MUTANTE ${nome}: pego, vermelho em [${m.falhou.map((f) => f.id).join(", ")}]`,
      );
    }
    console.log(
      `[a-taxa-de-devolucao-do-crm] ${pegos}/${Object.keys(MUTANTES).length} mutantes pegos como prometido.`,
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
