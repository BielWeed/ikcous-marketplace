"use strict";

/**
 * Prova VIVA da migration 20261703000000 (o pedido "pagar na entrega/retirada" de CONTA que a loja nao aceitou em 7 dias vence; o
 * VISITANTE continua em 72 h), num Postgres EFEMERO (rpc-ci), nunca num banco de loja. Decisao do socio de 02/12/2026.
 *
 * COMO A PROVA E CONSTRUIDA (o corte nao pode depender do relogio do CI):
 * a data de corte real e' 2026-12-03 18:00 UTC. Um pedido "criado depois do corte e com mais de 7 dias" so existe a partir de 2026-12-10,
 * entao com o relogio verdadeiro a prova nao conseguiria montar o caso. Por isso, dentro da transacao, o literal do corte nas DUAS funcoes
 * vivas e' trocado por um corte de teste (agora menos 200 h): a logica provada e' a MESMA, so a data muda. A data REAL e' conferida a parte
 * (a constante tem o valor certo, uma vez em cada funcao, e um pedido de conta criado 1 s antes do corte real nunca vence).
 *
 *  ANTES       os dois corpos da 20261681000000: o pedido de conta de 169 h NAO vence (o defeito; a prova de cenarios fica vermelha).
 *  DEPOIS      conta com mais de 7 dias vence (entrega e retirada) devolvendo estoque e cupom, uma vez so, mesmo varrendo duas vezes;
 *              7 dias e 1 h vence, 7 dias exatos e 6 dias e 23 h NAO; conta de 73 h NAO vence (a regra de 72 h e' so do visitante); o limite
 *              do corte (criado EXATAMENTE no corte vence, 1 s antes nao); conta antiga, aceita, com pagamento marcado (recebido na entrega
 *              e legado), online, com cobranca na vaga, ja cancelada, enviada ou entregue: INTACTOS; visitante continua igual (72 h; 71 h e
 *              72 h exatas nao; o criado antes do corte vence); a reconferencia sob trava recusa o que nao deve.
 *  MUTANTES    corte tirado, visitante preso ao corte, reconferencia que volta a recusar conta, laco que volta a exigir visitante, corte
 *              invertido, prazo da conta de 72 h, pagamento em branco dispensado: cada um deixa a prova VERMELHA pelo caso certo.
 *  MIGRATION   corpo novo = o velho mais so as edicoes previstas; o rollback devolve os corpos da 20261681000000 byte a byte e com o mesmo
 *              contrato; reaplicar e repetir o rollback dao o mesmo estado; o pre-voo recusa corpo ou ACL de fora SEM escrever.
 *  FICHAS      256a (depois), 256b (antes) e as fichas antigas que aceitam o corpo novo (234a, 103a, 158a, 159a).
 *  TETO DE 10  o teto de 10 pedidos pendentes (v23) continua contando SO visitante: 50 pedidos pendentes de conta nao o enchem.
 *  CONCORRENCIA o aceite da loja em outra conexao (trava da linha) e duas varreduras simultaneas: cada pedido vence uma vez, o estoque volta uma vez.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@localhost:<porta>/postgres  *        node tests/banco/rodar-isolado.cjs tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs
 */

/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection --
 * Os caminhos vem do proprio repositorio (migrations e consultas); os indices vem de listas fechadas deste arquivo. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { randomUUID } = crypto;
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  estruturaDoRolFechado,
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const RAIZ = path.resolve(__dirname, "..", "..");
const MIGRATIONS = path.join(RAIZ, "supabase", "migrations");
const norm = (s) => s.replace(/\r\n/g, "\n");
const ler = (nome) =>
  norm(fs.readFileSync(path.join(MIGRATIONS, nome), "utf8"));
const lerFicha = (nome) =>
  fs.readFileSync(
    path.join(RAIZ, "scripts", "publicacao", "consultas", `${nome}.sql`),
    "utf8",
  );

const ARQ = "20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql";
const MIGRATION = ler(ARQ);
const ROLLBACK = ler(`rollback-manual-${ARQ}`);
const BASE = ler("20261681000000_visitante_sem_confirmacao_vence.sql");

const F_EXP = "expirar_pedidos_vencidos";
const F_MUD = "pedido__mudar_status_com_etapa";
const ASSINATURA = {
  [F_EXP]: "public.expirar_pedidos_vencidos()",
  [F_MUD]:
    "public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)",
};
const H_VELHO = {
  [F_EXP]: "c7d572c30eff71ac9c17725a4f48275a",
  [F_MUD]: "85c89bcdaa332d00ddcb26bceb93f6ca",
};
const H_NOVO = {
  [F_EXP]: "6673e97b1a8d9ac0face0c0c92fbb037",
  [F_MUD]: "89d849b2ad61bc0faaa21402931bdb4e",
};
const CORTE_REAL = "'2026-12-03 18:00:00+00'";
const NOTA = "visitante_sem_confirmacao_72h";
const FICHA_A =
  "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado";
const FICHA_B =
  "256b-antes-o-pedido-de-conta-sem-aceite-vence-em-7-dias-base-vigente";

/** Diff de linhas por LCS: as linhas so da esquerda (removidas) e so da direita (adicionadas), na ordem. */
function difLinhas(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const removidas = [];
  const adicionadas = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) removidas.push(a[i++]);
    else adicionadas.push(b[j++]);
  }
  while (i < n) removidas.push(a[i++]);
  while (j < m) adicionadas.push(b[j++]);
  return { removidas, adicionadas };
}

/** O bloco `CREATE OR REPLACE FUNCTION public.<fn>(` ... fim do dollar-quote, tal como esta no arquivo. */
function bloco(sql, fn) {
  const fecha = fn === F_EXP ? "$expirar$;" : "$$;";
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  assert.ok(ini >= 0, `declaracao de ${fn} nao achada`);
  const fim = sql.indexOf(fecha, ini);
  assert.ok(fim > ini, `fim de ${fn} nao achado`);
  return sql.slice(ini, fim + fecha.length);
}
/** So o corpo (prosrc): entre `AS <delim>` e o fecha. */
function corpo(b, fn) {
  const abre = fn === F_EXP ? "AS $expirar$" : "AS $$";
  const fecha = fn === F_EXP ? "$expirar$;" : "$$;";
  return b.slice(b.indexOf(abre) + abre.length, b.lastIndexOf(fecha));
}
const NOVO = {
  [F_EXP]: bloco(MIGRATION, F_EXP),
  [F_MUD]: bloco(MIGRATION, F_MUD),
};
const VELHO = { [F_EXP]: bloco(BASE, F_EXP), [F_MUD]: bloco(BASE, F_MUD) };
const NO_ROLLBACK = {
  [F_EXP]: bloco(ROLLBACK, F_EXP),
  [F_MUD]: bloco(ROLLBACK, F_MUD),
};

// ----------------------------------------------------------------------------------------------- utilitarios de banco
const hashVivo = async (c, fn) =>
  (
    await c.query(
      "SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [ASSINATURA[fn]],
    )
  ).rows[0]?.h;
const contratoVivo = async (c, fn) =>
  (
    await c.query(
      "SELECT (to_jsonb(p) - 'prosrc')::text AS j FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
      [ASSINATURA[fn]],
    )
  ).rows[0]?.j;
const prosrcVivo = async (c, fn) =>
  (
    await c.query(
      "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)",
      [ASSINATURA[fn]],
    )
  ).rows[0]?.prosrc;

let contador = 0;
/** Roda `fn` dentro de um savepoint que e SEMPRE desfeito (DDL inclusive). */
async function desfazendo(c, fn) {
  const nome = `sp_${(contador += 1)}`;
  await c.query(`SAVEPOINT ${nome}`);
  try {
    return await fn();
  } finally {
    await c.query(`ROLLBACK TO SAVEPOINT ${nome}`);
    await c.query(`RELEASE SAVEPOINT ${nome}`);
  }
}

/** Instala os dois corpos (texto de bloco) por CREATE OR REPLACE direto, com o corte trocado por `corte` (ISO) se vier. */
async function instalar(c, blocos, corte = null) {
  for (const fn of [F_MUD, F_EXP]) {
    let sql = blocos[fn];
    if (corte !== null) {
      assert.equal(
        sql.split(CORTE_REAL).length - 1,
        1,
        `o literal do corte nao esta exatamente uma vez em ${fn}`,
      );
      sql = sql.split(CORTE_REAL).join(`'${corte}'`);
    }
    await c.query(sql);
  }
}
/** Troca o corte das funcoes VIVAS (pg_get_functiondef): a logica provada e' a que esta no ar. */
async function cortarVivas(c, corte) {
  for (const fn of [F_MUD, F_EXP]) {
    const def = (
      await c.query("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
        ASSINATURA[fn],
      ])
    ).rows[0].d;
    assert.equal(
      def.split(CORTE_REAL).length - 1,
      1,
      `o literal do corte nao esta exatamente uma vez na ${fn} viva`,
    );
    await c.query(def.split(CORTE_REAL).join(`'${corte}'`));
  }
}

async function novaConta(c) {
  const id = randomUUID();
  await c.query("INSERT INTO auth.users (id, email) VALUES ($1, $2)", [
    id,
    `${id}@teste.invalid`,
  ]);
  return id;
}

/** Um pedido (e um produto proprio, estoque 7, 3 unidades no pedido). `horas` ou `criado` (ISO com microssegundos). */
async function pedido(
  c,
  {
    horas = 73,
    criado = null,
    ajuste = 0,
    status = "pending",
    meio = "cash",
    userId = null,
    cupom = null,
    retirada = false,
    pagamento = null,
    gateway = null,
  } = {},
) {
  const id = randomUUID();
  const produto = randomUUID();
  await c.query(
    `INSERT INTO public.produtos (id, nome, custo, preco_venda, estoque, ativo, frete_gratis)
     VALUES ($1, 'Produto ficticio 1703', 10, 25, 7, true, false)`,
    [produto],
  );
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, status, canal,
        payment_method, payment_status, gateway_payment_id, created_at, coupon_id, notes)
     VALUES ($1, $2, 'Cliente ficticia 1703', $3, 75, 75, $4, 'online',
             $5, $6, $7, COALESCE($8::timestamptz + make_interval(secs => $11::float8), now() - make_interval(hours => $9::int)), $10, 'nota interna de teste')`,
    [
      id,
      userId,
      {
        // O pedido de CONTA nasce SEM e-mail dentro dele (o e-mail e' o da conta, em auth.users); so o do visitante o traz.
        ...(userId === null ? { email: "cliente-1703@teste.invalid" } : {}),
        whatsapp: "11900001703",
        ...(retirada ? { shipping_option_id: "store-pickup" } : {}),
      },
      status,
      meio,
      pagamento,
      gateway,
      criado,
      horas,
      cupom,
      ajuste,
    ],
  );
  await c.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, 'Produto ficticio 1703', 3, 25)`,
    [id, produto],
  );
  return { id, produto };
}

async function observar(c, { id, produto }) {
  return (
    await c.query(
      `SELECT o.status, o.stock_returned_at IS NOT NULL AS devolveu,
              (SELECT estoque FROM public.produtos WHERE id = $2) AS estoque,
              (SELECT count(*)::int FROM public.marketplace_order_history h
                WHERE h.order_id = o.id AND h.new_status = 'cancelled'
                  AND h.created_by IS NULL AND h.notes = '${NOTA}') AS automacoes
         FROM public.marketplace_orders o WHERE o.id = $1`,
      [id, produto],
    )
  ).rows[0];
}
const VENCEU = {
  status: "cancelled",
  devolveu: true,
  estoque: 10,
  automacoes: 1,
};
const INTACTO = {
  status: "pending",
  devolveu: false,
  estoque: 7,
  automacoes: 0,
};
const confere = async (c, rotulo, p, esperado) =>
  assert.deepEqual(await observar(c, p), esperado, rotulo);
const comStatus = (status) => ({ ...INTACTO, status });

async function registrarRecebimento(c, { id }) {
  const admin = randomUUID();
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data)
     VALUES ($1, $2, '{"role":"admin"}'::jsonb)`,
    [admin, `${admin}@teste.invalid`],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role)
     VALUES ($1, 'Admin ficticio 1703', 'admin')
     ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
    [admin],
  );
  await c.query("SET LOCAL ROLE authenticated");
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [admin]);
  const { rows } = await c.query(
    "SELECT public.registrar_pagamento_recebido($1, true) AS recibo",
    [id],
  );
  await c.query("RESET ROLE");
  await c.query("SELECT set_config('app.rpc.user_id', '', true)");
  assert.equal(rows[0].recibo.payment_status, "recebido_na_entrega");
}

/** A rotina privada, como dono: devolve o resultado (NULL = recusou sob a trava). */
async function cancelarPelaRotina(c, { id }) {
  const { rows } = await c.query(
    `SELECT public.pedido__mudar_status_com_etapa(
       $1, 'cancelled', '${NOTA}', NULL::uuid, true, false, 'pending') AS r`,
    [id],
  );
  return rows[0].r;
}

async function corteDeTeste(c) {
  return (
    await c.query(
      `SELECT to_char((now() AT TIME ZONE 'UTC') - interval '200 hours',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS t0`,
    )
  ).rows[0].t0;
}

// ------------------------------------------------------------------------------------------------------- os cenarios
/**
 * Os cenarios de COMPORTAMENTO, contra as funcoes que estiverem vivas (com o corte de teste: agora menos 90 h).
 * Cada afirmacao leva o nome do caso; os mutantes e o ANTES dependem desses nomes.
 */
async function cenarios(c, t0) {
  const conta = await novaConta(c);
  const cupom = randomUUID();
  await c.query(
    `INSERT INTO public.coupons (id, code, type, value, active, usage_count, usage_limit)
     VALUES ($1, $2, 'percentage', 10, true, 1, 1)`,
    [cupom, `T1703${cupom.slice(0, 8)}`],
  );

  // CONTA que deve vencer (mais de 7 dias = 168 h, criada depois do corte de teste = 200 h atras).
  const contaEntrega = await pedido(c, { horas: 169, userId: conta, cupom });
  const contaRetirada = await pedido(c, {
    horas: 169,
    userId: conta,
    meio: "pix",
    retirada: true,
  });
  const noCorte = await pedido(c, { criado: t0, userId: conta });
  const conta180 = await pedido(c, { horas: 180, userId: conta });
  // CONTA que NAO vence.
  const umSegundoAntes = await pedido(c, {
    criado: t0,
    ajuste: -1,
    userId: conta,
  });
  const umaHoraAntes = await pedido(c, { horas: 201, userId: conta });
  const contaAntiga = await pedido(c, { horas: 250, userId: conta });
  const conta73 = await pedido(c, { horas: 73, userId: conta });
  const conta100 = await pedido(c, { horas: 100, userId: conta });
  const conta167 = await pedido(c, { horas: 167, userId: conta }); // 6 dias e 23 h
  const conta168 = await pedido(c, { horas: 168, userId: conta }); // 7 dias exatos
  const aceito = await pedido(c, {
    horas: 180,
    userId: conta,
    status: "processing",
  });
  const enviado = await pedido(c, {
    horas: 180,
    userId: conta,
    status: "shipping",
  });
  const entregue = await pedido(c, {
    horas: 180,
    userId: conta,
    status: "delivered",
  });
  const jaCancelado = await pedido(c, {
    horas: 180,
    userId: conta,
    status: "cancelled",
  });
  const recebido = await pedido(c, { horas: 180, userId: conta, meio: "pix" });
  await registrarRecebimento(c, recebido);
  const legado = await pedido(c, {
    horas: 180,
    userId: conta,
    pagamento: "pago",
  });
  const online = await pedido(c, { horas: 180, userId: conta, meio: "online" });
  const onlinePago = await pedido(c, {
    horas: 180,
    userId: conta,
    meio: "online",
    pagamento: "pago",
  });
  const comCobranca = await pedido(c, {
    horas: 180,
    userId: conta,
    gateway: `MP-1703-${randomUUID()}`,
  });
  // VISITANTE: igual a hoje (72 h, sem corte).
  const visitante = await pedido(c, { horas: 73 });
  const visitanteAntigo = await pedido(c, { horas: 250 });
  const visitante71 = await pedido(c, { horas: 71 });
  const visitante72 = await pedido(c, { horas: 72 });

  await c.query("SELECT public.expirar_pedidos_vencidos()");
  await confere(
    c,
    "conta com mais de 7 dias (entrega) vence",
    contaEntrega,
    VENCEU,
  );
  await confere(
    c,
    "conta com mais de 7 dias (retirada) vence",
    contaRetirada,
    VENCEU,
  );
  await confere(c, "conta criada EXATAMENTE no corte vence", noCorte, VENCEU);
  await confere(c, "conta de 180 h vence", conta180, VENCEU);
  await confere(
    c,
    "conta criada 1 s antes do corte nao vence",
    umSegundoAntes,
    INTACTO,
  );
  await confere(
    c,
    "conta criada 1 h antes do corte nao vence",
    umaHoraAntes,
    INTACTO,
  );
  await confere(
    c,
    "conta antiga (antes do corte) nao vence",
    contaAntiga,
    INTACTO,
  );
  await confere(
    c,
    "conta de 73 h nao vence (as 72 h sao so do visitante)",
    conta73,
    INTACTO,
  );
  await confere(c, "conta de 100 h nao vence", conta100, INTACTO);
  await confere(c, "conta de 6 dias e 23 h nao vence", conta167, INTACTO);
  await confere(c, "conta de 7 dias exatos nao vence", conta168, INTACTO);
  await confere(c, "conta aceita nao vence", aceito, comStatus("processing"));
  await confere(c, "conta enviada nao vence", enviado, comStatus("shipping"));
  await confere(
    c,
    "conta entregue nao vence",
    entregue,
    comStatus("delivered"),
  );
  await confere(
    c,
    "conta ja cancelada nao e tocada",
    jaCancelado,
    comStatus("cancelled"),
  );
  await confere(
    c,
    "conta com recebimento marcado nao vence",
    recebido,
    INTACTO,
  );
  await confere(c, "conta com pagamento legado nao vence", legado, INTACTO);
  await confere(c, "conta paga pelo app (online) nao vence", online, INTACTO);
  await confere(c, "conta paga pelo app (pago) nao muda", onlinePago, INTACTO);
  await confere(
    c,
    "conta com cobranca na vaga nao vence",
    comCobranca,
    INTACTO,
  );
  await confere(c, "visitante de 73 h vence", visitante, VENCEU);
  await confere(
    c,
    "visitante criado ANTES do corte continua vencendo",
    visitanteAntigo,
    VENCEU,
  );
  await confere(c, "visitante de 71 h nao vence", visitante71, INTACTO);
  await confere(c, "visitante de 72 h exatas nao vence", visitante72, INTACTO);

  // O historico do que venceu: uma linha, sem autor, com a nota de sempre, de 'pending' para 'cancelled'.
  const h = (
    await c.query(
      `SELECT old_status, new_status, notes, created_by FROM public.marketplace_order_history
        WHERE order_id = $1`,
      [contaEntrega.id],
    )
  ).rows;
  assert.deepEqual(
    h,
    [
      {
        old_status: "pending",
        new_status: "cancelled",
        notes: NOTA,
        created_by: null,
      },
    ],
    "historico do pedido de conta que venceu",
  );

  // Varrer de novo e devolver cupom duas vezes: estoque e cupom voltam UMA vez.
  for (let ciclo = 0; ciclo < 2; ciclo += 1) {
    await c.query("SELECT public.expirar_pedidos_vencidos()");
    await c.query("SELECT public.devolver_cupons_de_pedidos_mortos()");
    await confere(
      c,
      "varrer de novo nao devolve em dobro",
      contaEntrega,
      VENCEU,
    );
    assert.equal(
      (
        await c.query("SELECT usage_count FROM public.coupons WHERE id = $1", [
          cupom,
        ])
      ).rows[0].usage_count,
      0,
      "a vaga do cupom da conta volta UMA vez",
    );
  }

  // A reconferencia sob a trava, chamada direto (como a varredura faria depois de escolher o candidato).
  for (const [rotulo, p] of [
    ["antiga", contaAntiga],
    ["de 73 h", conta73],
    ["de 6 dias e 23 h", conta167],
    ["com recebimento", recebido],
    ["com cobranca na vaga", comCobranca],
    ["online", online],
  ]) {
    assert.equal(
      await cancelarPelaRotina(c, p),
      null,
      `reconferencia recusa a conta ${rotulo}`,
    );
    await confere(
      c,
      `reconferencia deixa a conta ${rotulo} intacta`,
      p,
      INTACTO,
    );
  }
  const visitante70 = await pedido(c, { horas: 71 });
  assert.equal(
    await cancelarPelaRotina(c, visitante70),
    null,
    "reconferencia recusa o visitante de 71 h",
  );
  const elegivel = await pedido(c, { horas: 180, userId: conta });
  assert.notEqual(
    await cancelarPelaRotina(c, elegivel),
    null,
    "reconferencia deixa passar a conta elegivel",
  );
  await confere(c, "reconferencia cancela a conta elegivel", elegivel, VENCEU);
  const elegivelVisitante = await pedido(c, { horas: 73 });
  assert.notEqual(
    await cancelarPelaRotina(c, elegivelVisitante),
    null,
    "reconferencia deixa passar o visitante de 73 h",
  );
}

// ------------------------------------------------------------------------------------------------------ as fichas
async function conferirFicha(c, ficha) {
  const { rows } = await c.query(lerFicha(ficha));
  const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(ficha);
  assert.ok(rol, `a ficha ${ficha} nao tem rol fechado registrado`);
  assert.equal(estruturaDoRolFechado(rows, rol), null, `rol da ${ficha}`);
  assert.deepEqual(
    rows.filter(({ ok }) => ok !== true),
    [],
    `ficha ${ficha}: ha linha vermelha`,
  );
}

// --------------------------------------------------------------------------------------------------- caso principal
async function casos(c) {
  await c.query("BEGIN");
  try {
    const t0 = await corteDeTeste(c);

    // ---- INTACTO: o corpo novo e o velho mais so as edicoes previstas; o rollback e o velho, byte a byte.
    for (const fn of [F_EXP, F_MUD]) {
      assert.equal(
        NO_ROLLBACK[fn],
        VELHO[fn],
        `o rollback nao e o corpo da 1681 byte a byte (${fn})`,
      );
      assert.notEqual(
        NOVO[fn],
        VELHO[fn],
        `${fn}: a migration nao mudou o corpo`,
      );
      assert.equal(
        crypto.createHash("md5").update(corpo(NOVO[fn], fn)).digest("hex"),
        H_NOVO[fn],
        `hash do corpo novo de ${fn}`,
      );
    }
    // As linhas que SAEM sao exatamente estas; as que ENTRAM so falam das constantes novas, do user_id e da data (ou sao comentario).
    const SAEM = {
      [F_EXP]: [
        "    -- Reservas da visitante na entrega/retirada não têm expires_at do Pix.",
        "    -- O painel e o estorno travam primeiro o ledger, depois o pedido. A",
        "         WHERE o.user_id IS NULL",
        "           AND o.created_at < now() - interval '72 hours'",
      ],
      [F_MUD]: [
        "        OR v_user_id IS NOT NULL",
        "        OR v_created_at >= now() - interval '72 hours'",
      ],
    };
    const ENTRAM =
      /^\s*(--|WHERE \(|\)|\(|OR \(|OR v_created_at |AND |v_inicio_da_regra_de_7_dias_para_conta |v_dias_para_vencer_pedido_de_conta |\(o\.user_id|OR \(o\.user_id)/;
    for (const fn of [F_EXP, F_MUD]) {
      const { removidas, adicionadas } = difLinhas(
        VELHO[fn].split("\n"),
        NOVO[fn].split("\n"),
      );
      assert.deepEqual(removidas, SAEM[fn], `${fn}: as linhas que saem`);
      for (const l of adicionadas)
        assert.ok(
          ENTRAM.test(l) && !/DELETE|UPDATE|INSERT|DROP/.test(l),
          `${fn}: linha nova fora do previsto: ${l}`,
        );
    }
    console.log(
      "PASSOU corpo novo = corpo da 1681 + so as edicoes previstas; rollback = corpo da 1681 byte a byte.",
    );

    // ---- ANTES: os corpos da 1681 no ar. A ficha 256b confere; os cenarios ficam VERMELHOS por causa da conta.
    await instalar(c, VELHO);
    for (const fn of [F_EXP, F_MUD])
      assert.equal(await hashVivo(c, fn), H_VELHO[fn], `estado ANTES de ${fn}`);
    await conferirFicha(c, FICHA_B);
    const contratoAntes = {
      [F_EXP]: await contratoVivo(c, F_EXP),
      [F_MUD]: await contratoVivo(c, F_MUD),
    };
    await desfazendo(c, async () => {
      await assert.rejects(
        () => cenarios(c, t0),
        (erro) =>
          /conta com mais de 7 dias \(entrega\) vence/.test(erro.message),
      );
    });
    console.log(
      "PASSOU ANTES: com os corpos da 1681 a conta com mais de 7 dias nao vence (o defeito) e a ficha 256b confere.",
    );

    // ---- DEPOIS: a migration inteira (pre-voo, troca e pos-voo) sobre o estado ANTES.
    await c.query(MIGRATION);
    for (const fn of [F_EXP, F_MUD]) {
      assert.equal(await hashVivo(c, fn), H_NOVO[fn], `estado DEPOIS de ${fn}`);
      assert.equal(
        await contratoVivo(c, fn),
        contratoAntes[fn],
        `mesmo contrato (dono, OID, ACL, atributos) de ${fn}`,
      );
      const fonte = await prosrcVivo(c, fn);
      assert.equal(
        fonte.split("'2026-12-03 18:00:00+00'").length - 1,
        1,
        `a data do corte aparece uma vez em ${fn}`,
      );
    }
    await conferirFicha(c, FICHA_A);
    for (const ficha of [
      "234a-conferir-visitante-sem-confirmacao-vence-aplicado",
      "103a-conferir-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-aplicado",
      "158a-conferir-cancelar-retirada-pronta-aplicado",
      "159a-conferir-cancelar-pedido-do-painel-confere-a-etapa-aplicado",
    ]) {
      const { rows } = await c.query(lerFicha(ficha));
      assert.deepEqual(
        rows.filter(({ ok }) => ok !== true),
        [],
        `a ficha antiga ${ficha} tem de aceitar o corpo novo`,
      );
    }
    console.log(
      "PASSOU DEPOIS: corpos novos, mesmo contrato, a data do corte uma vez em cada funcao, fichas 256a e as antigas.",
    );

    // ---- A DATA REAL: um pedido de conta criado 1 s antes do corte REAL nunca vence (qualquer que seja o relogio de hoje).
    // Dentro de um savepoint desfeito: esse pedido tem 03/12 17:59:59 e, depois de 10/12 18:00 UTC, ficaria no banco como
    // "conta pendente com mais de 7 dias" e o pre-voo de dado (B3) abaixo contaria 2 pedidos em vez de 1 (CI de 11/12/2026).
    await desfazendo(c, async () => {
      const antesDoCorteReal = await pedido(c, {
        userId: await novaConta(c),
        criado: "2026-12-03T17:59:59.000Z",
      });
      await c.query("SELECT public.expirar_pedidos_vencidos()");
      await confere(
        c,
        "conta criada 1 s antes do corte REAL nunca vence",
        antesDoCorteReal,
        INTACTO,
      );
      assert.equal(
        await cancelarPelaRotina(c, antesDoCorteReal),
        null,
        "reconferencia com o corte REAL",
      );
    });
    console.log("PASSOU data real: a conta de 03/12 17:59:59 UTC nunca vence.");

    // ---- ROLLBACK, REAPLICAR, PRE-VOO (tudo desfeito no savepoint).
    await desfazendo(c, async () => {
      await c.query(ROLLBACK);
      for (const fn of [F_EXP, F_MUD]) {
        assert.equal(
          await hashVivo(c, fn),
          H_VELHO[fn],
          `rollback devolve o hash da 1681 (${fn})`,
        );
        assert.equal(
          await prosrcVivo(c, fn),
          corpo(VELHO[fn], fn),
          `rollback devolve o prosrc byte a byte (${fn})`,
        );
        assert.equal(
          await contratoVivo(c, fn),
          contratoAntes[fn],
          `rollback mantem o contrato (${fn})`,
        );
      }
      await c.query(ROLLBACK); // repetir o rollback: mesmo estado
      for (const fn of [F_EXP, F_MUD])
        assert.equal(
          await hashVivo(c, fn),
          H_VELHO[fn],
          `segundo rollback (${fn})`,
        );
      await c.query(MIGRATION);
      await c.query(MIGRATION); // reaplicar: mesmo estado
      for (const fn of [F_EXP, F_MUD]) {
        assert.equal(await hashVivo(c, fn), H_NOVO[fn], `reaplicar (${fn})`);
        assert.equal(
          await contratoVivo(c, fn),
          contratoAntes[fn],
          `reaplicar mantem o contrato (${fn})`,
        );
      }
    });
    for (const [rotulo, estrago] of [
      [
        "corpo de fora",
        `CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $x$ BEGIN RETURN 0; END; $x$;`,
      ],
      [
        "ACL aberta",
        "GRANT EXECUTE ON FUNCTION public.expirar_pedidos_vencidos() TO anon",
      ],
      [
        "mudar aberta ao service_role",
        "GRANT EXECUTE ON FUNCTION public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text) TO service_role",
      ],
    ]) {
      for (const [nome, sql] of [
        ["migration", MIGRATION],
        ["rollback", ROLLBACK],
      ]) {
        await desfazendo(c, async () => {
          await instalar(c, VELHO); // parte do corpo velho: so o estrago desvia
          if (
            rotulo === "ACL aberta" ||
            rotulo === "mudar aberta ao service_role" ||
            rotulo === "corpo de fora"
          )
            await c.query(estrago);
          const antes = [await hashVivo(c, F_EXP), await hashVivo(c, F_MUD)];
          await assert.rejects(
            () => c.query(sql),
            (erro) => /B1_BASELINE_DIVERGENT/.test(erro.message),
            `${nome} recusa ${rotulo}`,
          );
          // o erro derruba a transacao: o savepoint e quem a recompoe; o estado a medir e o do savepoint (nada escrito).
          return antes;
        }).catch(async (e) => {
          throw e;
        });
      }
    }
    console.log(
      "PASSOU rollback byte a byte, 2x, reaplicar 2x e o pre-voo recusando corpo/ACL de fora (sem escrever).",
    );

    // ---- PRE-VOO DE DADO (B3): o apply recusa se a 1a varredura cancelaria pedido de conta de surpresa.
    // O bloco da guarda roda sozinho com o corte trocado pelo de teste (agora - 200 h): com o relogio de hoje nenhum pedido
    // "criado depois do corte real e com mais de 7 dias" pode existir, e a logica provada e a mesma (so a data muda).
    const FIM_DA_GUARDA = "END $guarda_20261703000000$;";
    const GUARDA = MIGRATION.slice(
      MIGRATION.indexOf("DO $guarda_20261703000000$"),
      MIGRATION.indexOf(FIM_DA_GUARDA) + FIM_DA_GUARDA.length,
    );
    assert.equal(
      GUARDA.split(CORTE_REAL).length - 1,
      1,
      "a guarda B3 tem de ter o corte real uma vez",
    );
    const guardaDeTeste = GUARDA.split(CORTE_REAL).join(`'${t0}'`);
    const contaDaGuarda = await novaConta(c);
    const naGuarda = async (rotulo, { montar, quebra, vigenteNova = false }) =>
      desfazendo(c, async () => {
        if (!vigenteNova) await c.query(ROLLBACK); // os corpos da 1681 no ar: esta migration VAI trocar
        await montar();
        if (quebra)
          await assert.rejects(
            () => c.query(guardaDeTeste),
            (erro) =>
              erro.message.startsWith(
                `B3_PEDIDO_DE_CONTA_VENCERIA_NA_1A_VARREDURA: ${quebra} pedido`,
              ) && !/@|Cliente ficticia|[0-9]{11}/.test(erro.message),
            rotulo,
          );
        else await c.query(guardaDeTeste);
      });
    const conta199 = { horas: 199, userId: contaDaGuarda }; // criada 1 h depois do corte de teste, 8 dias e 7 h de idade
    await naGuarda(
      "1 conta sem aceite com mais de 7 dias depois do corte: PARA",
      {
        montar: () => pedido(c, conta199),
        quebra: 1,
      },
    );
    await naGuarda("2 contas (uma de retirada): PARA e diz 2", {
      montar: async () => {
        await pedido(c, conta199);
        await pedido(c, {
          ...conta199,
          horas: 190,
          retirada: true,
          meio: "pix",
        });
      },
      quebra: 2,
    });
    await naGuarda(
      "nada que a regra cancelaria: PASSA (criada antes do corte, jovem, visitante, aceita, paga, online, cobranca)",
      {
        montar: async () => {
          await pedido(c, { ...conta199, horas: 201 }); // antes do corte de teste: nunca vence
          await pedido(c, { ...conta199, horas: 100 }); // ainda dentro dos 7 dias
          await pedido(c, { ...conta199, userId: null }); // visitante: nunca entra nesta guarda
          await pedido(c, { ...conta199, status: "processing" });
          await pedido(c, { ...conta199, pagamento: "recebido_na_entrega" });
          await pedido(c, { ...conta199, meio: "online" });
          await pedido(c, { ...conta199, gateway: `MP-1703-${randomUUID()}` });
        },
        quebra: 0,
      },
    );
    await naGuarda("sem pedido nenhum (loja nova, banco efemero): PASSA", {
      montar: async () => {},
      quebra: 0,
    });
    await naGuarda(
      "reaplicar com o corpo novo ja no ar nao reler nada: PASSA mesmo com o pedido",
      {
        montar: () => pedido(c, conta199),
        quebra: 0,
        vigenteNova: true,
      },
    );
    // MUTANTE: sem a guarda de conta (user_id), o pedido de visitante antigo passaria a parar o apply.
    const semConta = guardaDeTeste
      .split("WHERE o.user_id IS NOT NULL\n     AND ")
      .join("WHERE ");
    assert.notEqual(
      semConta,
      guardaDeTeste,
      "mutante da guarda: trecho nao casou",
    );
    await desfazendo(c, async () => {
      await c.query(ROLLBACK);
      await pedido(c, { ...conta199, userId: null });
      await assert.rejects(
        () => c.query(semConta),
        /B3_PEDIDO_DE_CONTA/,
        "mutante: sem o filtro de conta o visitante para o apply",
      );
    });
    console.log(
      "PASSOU pre-voo B3: o apply recusa a conta que venceria de surpresa (so conta, sem dado pessoal na mensagem) e passa sem ela, na loja nova e na reaplicacao.",
    );

    // ---- COMPORTAMENTO com o corte de teste nas funcoes VIVAS.
    await cortarVivas(c, t0);
    await cenarios(c, t0);
    console.log(
      "PASSOU cenarios: conta vence e devolve estoque e cupom; aceito, pago, antigo, online, cobranca e jovem ficam; visitante igual.",
    );

    // ---- MUTANTES: cada regra sabotada deixa a prova vermelha pelo caso certo.
    const sem = (texto, de, para) => {
      assert.equal(
        texto.split(de).length - 1,
        1,
        `mutante: trecho nao casa uma vez: ${de.slice(0, 50)}`,
      );
      return texto.split(de).join(para);
    };
    const L_CORTE =
      "                    AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta\n";
    const L_CONTA = `                OR (o.user_id IS NOT NULL
                    AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta
                    AND o.created_at < now() - make_interval(days => v_dias_para_vencer_pedido_de_conta))
`;
    const L_VIS =
      "(o.user_id IS NULL AND o.created_at < now() - interval '72 hours')";
    const R_CORTE =
      "(v_created_at < v_inicio_da_regra_de_7_dias_para_conta\n                 OR v_created_at >= now()";
    const R_VIS =
      "(v_user_id IS NULL AND v_created_at >= now() - interval '72 hours')";
    const R_CONTA =
      "OR (v_user_id IS NOT NULL\n            AND (v_created_at <";
    const DIAS7 = "make_interval(days => v_dias_para_vencer_pedido_de_conta)";
    const mutantes = [
      {
        nome: "corte tirado dos DOIS lugares",
        blocos: {
          [F_EXP]: sem(NOVO[F_EXP], L_CORTE, ""),
          [F_MUD]: sem(
            NOVO[F_MUD],
            R_CORTE,
            "(FALSE\n                 OR v_created_at >= now()",
          ),
        },
        cai: /conta (antiga|criada 1 s antes|criada 1 h antes).*nao vence/,
      },
      {
        nome: "corte tirado SO da reconferencia (o laco ainda segura, a trava direta cai)",
        blocos: {
          [F_EXP]: NOVO[F_EXP],
          [F_MUD]: sem(
            NOVO[F_MUD],
            R_CORTE,
            "(FALSE\n                 OR v_created_at >= now()",
          ),
        },
        cai: /reconferencia recusa a conta antiga/,
      },
      {
        nome: "visitante preso ao corte",
        blocos: {
          [F_EXP]: sem(
            NOVO[F_EXP],
            L_VIS,
            "(o.user_id IS NULL AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta AND o.created_at < now() - interval '72 hours')",
          ),
          [F_MUD]: sem(
            NOVO[F_MUD],
            R_VIS,
            "(v_user_id IS NULL AND (v_created_at < v_inicio_da_regra_de_7_dias_para_conta OR v_created_at >= now() - interval '72 hours'))",
          ),
        },
        cai: /visitante criado ANTES do corte continua vencendo/,
      },
      {
        nome: "a reconferencia volta a recusar toda conta",
        blocos: {
          [F_EXP]: NOVO[F_EXP],
          [F_MUD]: sem(
            NOVO[F_MUD],
            R_CONTA,
            `OR v_user_id IS NOT NULL\n        ${R_CONTA}`,
          ),
        },
        cai: /conta com mais de 7 dias \(entrega\) vence/,
      },
      {
        nome: "o laco volta a exigir visitante",
        blocos: {
          [F_EXP]: sem(NOVO[F_EXP], L_CONTA, ""),
          [F_MUD]: NOVO[F_MUD],
        },
        cai: /conta com mais de 7 dias \(entrega\) vence/,
      },
      {
        nome: "corte invertido (so conta ANTIGA vence)",
        blocos: {
          [F_EXP]: sem(
            NOVO[F_EXP],
            "AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta",
            "AND o.created_at < v_inicio_da_regra_de_7_dias_para_conta",
          ),
          [F_MUD]: sem(
            NOVO[F_MUD],
            R_CORTE,
            "(v_created_at >= v_inicio_da_regra_de_7_dias_para_conta\n                 OR v_created_at >= now()",
          ),
        },
        cai: /conta com mais de 7 dias \(entrega\) vence/,
      },
      {
        nome: "prazo da conta de 72 h em vez de 7 dias (nos dois lugares)",
        blocos: {
          [F_EXP]: sem(NOVO[F_EXP], DIAS7, "interval '72 hours'"),
          [F_MUD]: sem(NOVO[F_MUD], DIAS7, "interval '72 hours'"),
        },
        cai: /conta de 73 h nao vence/,
      },
      {
        nome: "a varredura deixa de exigir o pagamento em branco (conta paga)",
        blocos: {
          [F_EXP]: sem(
            NOVO[F_EXP],
            "           AND o.payment_status IS NULL\n",
            "",
          ),
          [F_MUD]: sem(
            NOVO[F_MUD],
            "        OR v_payment_status IS NOT NULL\n",
            "",
          ),
        },
        cai: /conta (com recebimento marcado|com pagamento legado) nao vence/,
      },
    ];
    for (const m of mutantes) {
      await desfazendo(c, async () => {
        await instalar(c, m.blocos, t0);
        await assert.rejects(
          () => cenarios(c, t0),
          (erro) => {
            const caiuNoCasoCerto = m.cai.test(erro.message);
            if (!caiuNoCasoCerto)
              console.error(
                `mutante "${m.nome}" caiu por outro motivo: ${erro.message}`,
              );
            return caiuNoCasoCerto;
          },
          `mutante "${m.nome}" tem de deixar a prova vermelha pelo caso certo`,
        );
      });
      console.log(`PASSOU mutante morto: ${m.nome}.`);
    }
    // O mutante que tira o corte SO do laco NAO muda o resultado: a reconferencia sob trava segura (defesa em profundidade).
    await desfazendo(c, async () => {
      await instalar(
        c,
        { [F_EXP]: sem(NOVO[F_EXP], L_CORTE, ""), [F_MUD]: NOVO[F_MUD] },
        t0,
      );
      await cenarios(c, t0);
    });
    console.log(
      "PASSOU defesa em profundidade: sem o corte so no laco, a reconferencia sob trava ainda segura o pedido antigo.",
    );
  } finally {
    await c.query("ROLLBACK");
  }
}

// ------------------------------------------------------------------------------- teto de 10 pedidos pendentes de visitante
const PROD = "7e7e1703-0000-4000-8000-0000000000f0";
const DIGITADO = {
  cep: "38500-120",
  street: "Rua Digitada",
  number: "5",
  neighborhood: "Centro",
  city: "Cidade Prova",
  state: "MG",
};
const SQL_LOJA = `INSERT INTO public.store_config
       (id, origin_cep, local_cep_range, free_shipping_min, shipping_coverage, enable_coupons,
        pagamento_online, formas_pagamento_entrega, store_address, enabled_shipping_methods)
     VALUES (1, '38500-000', '38500000-38505000', 0.01, 'national', true,
        true, ARRAY['pix', 'card', 'cash'], 'Rua da Loja, 100 - Centro', ARRAY['local-delivery', 'store-pickup'])
     ON CONFLICT (id) DO UPDATE
       SET origin_cep = EXCLUDED.origin_cep, local_cep_range = EXCLUDED.local_cep_range,
           free_shipping_min = EXCLUDED.free_shipping_min, shipping_coverage = EXCLUDED.shipping_coverage,
           enable_coupons = EXCLUDED.enable_coupons, pagamento_online = EXCLUDED.pagamento_online,
           formas_pagamento_entrega = EXCLUDED.formas_pagamento_entrega,
           store_address = EXCLUDED.store_address, enabled_shipping_methods = EXCLUDED.enabled_shipping_methods`;

async function visitantePede(c) {
  await c.query("SAVEPOINT tentativa");
  try {
    await c.query("SELECT set_config('app.rpc.user_id', '', true)");
    await c.query("SET LOCAL ROLE anon");
    const { rows } = await c.query(
      `SELECT public.create_marketplace_order_v23($1::jsonb, 100::numeric, 0::numeric, 'cash'::text, NULL::uuid,
         NULL::text, 'Comprador Prova', '5534999990000', NULL::text, $2::jsonb, $3::text, 'local-delivery'::text, $4::uuid) AS id`,
      [
        JSON.stringify([{ product_id: PROD, variant_id: null, quantity: 1 }]),
        JSON.stringify(DIGITADO),
        DIGITADO.cep,
        randomUUID(),
      ],
    );
    await c.query("RESET ROLE");
    await c.query("RELEASE SAVEPOINT tentativa");
    return { id: rows[0].id };
  } catch (e) {
    await c.query("RESET ROLE").catch(() => {});
    await c.query("ROLLBACK TO SAVEPOINT tentativa");
    return { erro: e.message, detalhe: e.detail };
  }
}
async function fila(c, n, userId) {
  await c.query(
    `INSERT INTO public.marketplace_orders
       (user_id, total, subtotal, shipping, payment_method, status, customer_name, customer_data, created_at)
     SELECT $1::uuid, 100, 100, 0, 'cash', 'pending', 'fila-1703', '{}'::jsonb, now() - interval '1 hour'
       FROM generate_series(1, $2)`,
    [userId, n],
  );
}

async function tetoDeDez(c) {
  await c.query("BEGIN");
  try {
    await c.query(SQL_LOJA);
    await c.query(
      "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo, frete_gratis) VALUES ($1, 'Camiseta 1703', 100, 1000, true, 40, false)",
      [PROD],
    );
    const conta = await novaConta(c);
    // 50 pedidos pendentes de CONTA nao enchem o teto do visitante.
    await fila(c, 50, conta);
    const comContas = await visitantePede(c);
    assert.ok(
      comContas.id,
      `50 pedidos de conta nao podem encher o teto de visitante: ${comContas.erro}`,
    );
    // MUTANTE do teto: se a contagem deixasse de olhar so o visitante, os 50 pedidos de conta o encheriam e esta prova ficaria vermelha.
    const def = (
      await c.query(
        "SELECT pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.proname = 'create_marketplace_order_v23'",
      )
    ).rows[0].d;
    const contagem =
      "WHERE user_id IS NULL\n               AND status = 'pending'";
    assert.equal(
      def.split(contagem).length - 1,
      1,
      "a contagem do teto de visitante nao esta onde a prova espera",
    );
    await desfazendo(c, async () => {
      await c.query(def.split(contagem).join("WHERE status = 'pending'"));
      const comMutante = await visitantePede(c);
      assert.ok(
        comMutante.erro,
        "mutante do teto (conta passa a contar) tem de recusar o visitante",
      );
      assert.match(comMutante.detalhe ?? "", /^visitante_teto_da_loja:/);
    });
    // 8 de visitante + o que acabou de nascer = 9; mais um passa (o 10o) e o seguinte e recusado.
    await fila(c, 8, null);
    const decimo = await visitantePede(c);
    assert.ok(decimo.id, `o 10o pendente de visitante passa: ${decimo.erro}`);
    const onze = await visitantePede(c);
    assert.ok(onze.erro, "o 11o pendente de visitante e recusado");
    assert.match(
      onze.detalhe ?? "",
      /^visitante_teto_da_loja:/,
      "motivo da recusa",
    );
    // Depois que as contas VENCEM (corte de teste) o teto de visitante continua o mesmo: a conta nunca contou.
    console.log(
      "PASSOU teto de 10: 50 pedidos pendentes de conta nao o enchem; o 10o de visitante passa, o 11o e recusado.",
    );
  } finally {
    await c.query("ROLLBACK");
  }
}

// ------------------------------------------------------------------------------------------------------- medicao previa (256m)
const FICHA_M = "256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias";

/** Historico do pedido: 'pending' -> `para` em (created_at do pedido + `dias`). Pedido sem esta linha = pedido antigo sem historico. */
async function aceitarEm(c, { id }, dias, para = "processing") {
  await c.query(
    `INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, created_at)
     SELECT id, 'pending', $2, created_at + make_interval(days => $3::int) FROM public.marketplace_orders WHERE id = $1`,
    [id, para, dias],
  );
}

/**
 * A ficha de MEDICAO (256m) devolve o que a regra de PARADA precisa, SEM dado pessoal. Aqui: numeros certos num cenario com limite (espera
 * de EXATAMENTE 7 dias nao conta), a mesma conta nao inclui visitante, online, pagamento marcado nem cobranca na vaga, o pedido sem historico
 * aparece a parte, nenhum dado pessoal sai, e dois mutantes (limite >= 7; visitante entrando) deixam a prova VERMELHA.
 */
async function medicao(c) {
  const sql = lerFicha(FICHA_M);
  await c.query("BEGIN");
  try {
    const rodar = async (texto = sql) => (await c.query(texto)).rows[0];
    const vazio = await rodar();
    assert.equal(
      vazio.pendentes_de_conta_hoje,
      "0",
      "o clone nasce sem pedido de conta pendente",
    );
    assert.equal(
      vazio.aceitos_de_conta_no_total,
      "0",
      "o clone nasce sem pedido de conta aceito",
    );
    assert.equal(
      vazio.entregues_espera_p50_dias,
      null,
      "sem entregue, o percentil e' NULL (nao zero)",
    );

    const conta = await novaConta(c);
    const corte = Date.parse("2026-12-03T18:00:00Z");
    const criados = [];
    const parado = async (horas, extra = {}) => {
      criados.push({ horas, conta: extra.conta ?? true });
      return pedido(c, { horas, userId: conta, ...extra });
    };
    // PARADOS hoje (conta, na entrega/retirada, em Novo, sem pagamento, sem cobranca): 10, 8, 4 e 1 dia.
    await parado(240);
    await parado(192);
    await parado(96);
    await parado(24, { retirada: true });
    // fora da conta dos parados: pagamento marcado, online, cobranca na vaga, e VISITANTE (nunca entra na regra de 7 dias).
    await pedido(c, {
      horas: 240,
      userId: conta,
      pagamento: "recebido_na_entrega",
    });
    await pedido(c, { horas: 240, userId: conta, meio: "online" });
    await pedido(c, {
      horas: 240,
      userId: conta,
      gateway: `MP-1703-${randomUUID()}`,
    });
    await pedido(c, { horas: 240, userId: null });

    // ACEITOS (a espera em Novo vem do historico): 9, 2, 7 (exatos), 8 (ainda a caminho), sem historico, 12 (pagamento marcado depois).
    const a1 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "delivered",
    });
    await aceitarEm(c, a1, 9);
    const a2 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "delivered",
    });
    await aceitarEm(c, a2, 2);
    const a3 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "delivered",
    });
    await aceitarEm(c, a3, 7);
    const a4 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "processing",
    });
    await aceitarEm(c, a4, 8);
    await pedido(c, { horas: 480, userId: conta, status: "delivered" }); // sem linha de historico
    const a6 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "delivered",
      pagamento: "recebido_na_entrega",
    });
    await aceitarEm(c, a6, 12);
    // fora: visitante entregue depois de 9 dias, entregue online, cancelado pela rotina (nao e aceite).
    const v1 = await pedido(c, {
      horas: 480,
      userId: null,
      status: "delivered",
    });
    await aceitarEm(c, v1, 9);
    const o1 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "delivered",
      meio: "online",
    });
    await aceitarEm(c, o1, 9);
    const x1 = await pedido(c, {
      horas: 480,
      userId: conta,
      status: "cancelled",
    });
    await aceitarEm(c, x1, 9, "cancelled");

    const antesDoCorte = criados.filter(
      (p) => Date.now() - p.horas * 3600e3 < corte,
    ).length;
    const esperado = {
      rls_visivel_pedidos: "false",
      rls_visivel_historico: "false",
      pendentes_de_conta_hoje: "4",
      parados_ha_mais_de_3_dias: "3",
      parados_ha_mais_de_6_dias: "2",
      parados_ha_mais_de_7_dias: "2",
      parados_criados_antes_do_corte: String(antesDoCorte),
      parados_idade_p50_dias: "6.0",
      parados_idade_maxima_dias: "10.0",
      aceitos_de_conta_no_total: "6",
      aceitos_sem_historico: "1",
      aceitos_apos_mais_de_3_dias_em_novo: "4",
      aceitos_apos_mais_de_6_dias_em_novo: "4",
      aceitos_apos_mais_de_7_dias_em_novo: "3",
      entregues_apos_mais_de_7_dias_em_novo: "2",
      entregues_apos_mais_de_7_dias_sem_pagamento_marcado_hoje: "1",
      entregues_com_historico: "4",
      entregues_espera_p50_dias: "8.0",
      entregues_espera_p90_dias: "11.1",
      entregues_espera_maxima_dias: "12.0",
    };
    const linha = await rodar();
    for (const [chave, valor] of Object.entries(esperado))
      assert.equal(linha[chave], valor, `256m: ${chave}`);
    assert.ok(
      linha.parados_mais_de_7_dias_primeiro_criado_em,
      "256m: data do primeiro parado de mais de 7 dias",
    );
    assert.ok(
      linha.entregues_apos_7_dias_ultimo_criado_em,
      "256m: data do ultimo entregue depois de 7 dias",
    );
    // SEM DADO PESSOAL: nenhuma coluna ou valor da linha carrega nome, e-mail, telefone, id ou nota do pedido.
    const texto = JSON.stringify(linha);
    for (const proibido of [
      conta,
      "ficticia",
      "teste.invalid",
      "11900001703",
      "nota interna",
    ])
      assert.ok(!texto.includes(proibido), `256m: a linha vazou ${proibido}`);

    // MUTANTES: o limite de 7 dias virar >= 7 (entra a espera de 7 exatos) e o visitante entrar na conta: ficam vermelhos.
    const trechoLimite =
      "status = 'delivered' AND espera_dias > 7) AS entregues_apos_mais_de_7_dias_em_novo";
    assert.equal(
      sql.split(trechoLimite).length - 1,
      1,
      "256m: o trecho do limite nao esta onde a prova espera",
    );
    const limite = await rodar(
      sql.split(trechoLimite).join(trechoLimite.replace("> 7", ">= 7")),
    );
    assert.equal(
      limite.entregues_apos_mais_de_7_dias_em_novo,
      "3",
      "mutante do limite: tem de contar a espera de 7 exatos",
    );
    assert.notEqual(
      limite.entregues_apos_mais_de_7_dias_em_novo,
      esperado.entregues_apos_mais_de_7_dias_em_novo,
    );
    const trechoConta = "WHERE o.user_id IS NOT NULL AND o.payment_method";
    assert.equal(
      sql.split(trechoConta).length - 1,
      1,
      "256m: o filtro da conta nao esta onde a prova espera",
    );
    const semConta = await rodar(
      sql.split(trechoConta).join("WHERE o.payment_method"),
    );
    assert.notEqual(
      semConta.entregues_apos_mais_de_7_dias_em_novo,
      esperado.entregues_apos_mais_de_7_dias_em_novo,
    );
    assert.notEqual(
      semConta.pendentes_de_conta_hoje,
      esperado.pendentes_de_conta_hoje,
    );
    console.log(
      "PASSOU medicao 256m: contagens e percentis certos no limite (7 dias exatos nao conta), sem dado pessoal, dois mutantes vermelhos.",
    );
  } finally {
    await c.query("ROLLBACK");
  }
}

// ------------------------------------------------------------------------------------------------------- concorrencia
async function concorrencia(connectionString, t0) {
  const c = new Client({ connectionString });
  await c.connect();
  try {
    // Sem BEGIN: tudo aqui e COMMITADO no clone descartavel. As funcoes entram com o corte de teste.
    await instalar(c, NOVO, t0);
    const conta = await novaConta(c);

    // 1) o aceite da loja em outra conexao, com a trava da linha: a varredura pula e depois respeita.
    const emAceite = await pedido(c, { horas: 180, userId: conta });
    const painel = new Client({ connectionString });
    await painel.connect();
    try {
      await painel.query("BEGIN");
      await painel.query(
        "UPDATE public.marketplace_orders SET status = 'processing' WHERE id = $1",
        [emAceite.id],
      );
      await c.query("SET statement_timeout = '3s'");
      await c.query("SELECT public.expirar_pedidos_vencidos()");
      await painel.query("COMMIT");
      await c.query("SELECT public.expirar_pedidos_vencidos()");
      await confere(
        c,
        "aceite em outra conexao: a conta fica aceita",
        emAceite,
        comStatus("processing"),
      );
    } finally {
      await painel.end();
      await c.query("RESET statement_timeout");
    }
    console.log(
      "PASSOU aceite em outra conexao: a varredura pulou a trava e respeitou o aceite da conta.",
    );

    // 2) duas varreduras ao mesmo tempo: cada pedido vence UMA vez e o estoque volta UMA vez.
    const lote = [];
    for (let i = 0; i < 4; i += 1)
      lote.push(await pedido(c, { horas: 180, userId: conta }));
    const outra = new Client({ connectionString });
    await outra.connect();
    try {
      await Promise.all([
        c.query("SELECT public.expirar_pedidos_vencidos()"),
        outra.query("SELECT public.expirar_pedidos_vencidos()"),
      ]);
      // quem foi pulado pela trava da outra varredura sai na proxima rodada (a regra de sempre).
      await c.query("SELECT public.expirar_pedidos_vencidos()");
    } finally {
      await outra.end();
    }
    for (const [i, p] of lote.entries())
      await confere(
        c,
        `duas varreduras ao mesmo tempo: pedido ${i} vence uma vez`,
        p,
        VENCEU,
      );
    console.log(
      "PASSOU duas varreduras simultaneas: cada pedido de conta venceu uma vez e o estoque voltou uma vez.",
    );
  } finally {
    await c.end();
  }
}

async function main() {
  const connectionString = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(connectionString).pathname,
    "/prova_o_pedido_de_conta_sem_aceite_vence_em_7_dias_viva",
    "esta prova so roda no clone descartavel do rodar-isolado",
  );
  const c = new Client({ connectionString });
  await c.connect();
  let t0;
  try {
    await casos(c);
    await tetoDeDez(c);
    await medicao(c);
    t0 = await corteDeTeste(c);
  } finally {
    await c.end();
  }
  await concorrencia(connectionString, t0);
}

main().catch((erro) => {
  console.error(erro);
  process.exitCode = 1;
});
