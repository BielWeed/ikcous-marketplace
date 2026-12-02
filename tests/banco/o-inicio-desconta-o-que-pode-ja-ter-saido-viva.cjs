"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename, security/detect-non-literal-require --
 * Toda chave indexada aqui vem de constante do próprio teste (MUTANTES, ids de cenário) ou do JSON
 * da própria RPC no Postgres efêmero; todo caminho de arquivo e de require é literal do repositório. */

/**
 * PROVA VIVA da 20261688000000 (o Início desconta o que pode já ter saído do "Dinheiro a devolver").
 * `public.painel_inicio()`: o resto de cada pedido do `dinheiro_a_devolver` passa a ser LEAST(conta da lista "Devolver agora",
 * saldo da ficha = pedido__saldo_a_estornar) e nasce `dinheiro_a_devolver.pedidos_em_duvida` (pedidos cujo saldo ficou abaixo da lista).
 *
 * O que esta prova mede (cada cenário num SAVEPOINT; a conta é por DIFERENÇA, para não depender do que outra prova deixou no banco):
 *   D-<duvida>          linha falhou/recusado que PODE ter saído (parcial, total, legado), por fora parcial (em linha falhou e em linha
 *                       em processamento) e várias linhas juntas: o valor é o SALDO da ficha e o pedido entra em pedidos_em_duvida.
 *   D-<controle>        o que NÃO é dúvida (recusado sem envio, falhou com código "nada saiu", linha substituída por reembolso manual):
 *                       o valor é o da lista e pedidos_em_duvida não muda.
 *   D-json-<id>         cada cenário COMPARTILHADO da 20261402000000 (dinheiro-a-devolver-cenarios.json): o esperado escrito à mão de lá
 *                       vale igual (caso normal), salvo o ÚNICO cenário com linha parada que pode ter saído (linha-morta-do-ledger), cujo
 *                       esperado novo é escrito à mão aqui (ALTERADOS) — é o defeito que esta migration corrige.
 *   D-soma-de-todos     todos os cenários semeados de uma vez: a soma bate (um pedido não mascara o outro).
 *   J-caso-normal       os cenários da 1402 SEM linha parada, semeados juntos: o JSON inteiro do corpo novo, menos pedidos_em_duvida, é
 *                       IDÊNTICO ao do corpo anterior (o rollback), no mesmo banco e instante; pedidos_em_duvida = o de antes.
 *   S-admin             cliente comum recebe 42501; anon e PUBLIC não executam; authenticated e service_role sim.
 *   M-reaplicar         aplicar duas vezes (e em CRLF) deixa o mesmo corpo, os mesmos atributos e a mesma ACL (idempotência).
 *   M-rollback          o rollback devolve o corpo da 20261402000000 BYTE A BYTE; repetir é recusado sem escrever; reaplicar volta.
 *   M-preflight         corpo desconhecido, atributo trocado, ACL aberta e saldo da ficha ausente são recusados antes de escrever.
 *   M-atomica           conferência final sabotada derruba a migration inteira.
 *   C-consultas         241a/241b (rol fechado; corpo novo, anterior e estranho) e as vizinhas 154a, 116a, 97a, 30a, 17a, 8e e 119a.
 *
 * MUTANTES (MUTANTE_R1688=<nome>|todos; a RODADA PADRÃO roda os cenários e DEPOIS a lista inteira): cada um TEM de ficar vermelho nos
 * cenários prometidos e verde nos controles. `corpo-anterior` instala o corpo da 1402 (o controle de que os cenários nascem VERMELHOS sem
 * a migration); `valor-cheio-no-lugar-do-saldo` volta a somar a conta da lista (o defeito); `duvida-conta-pedido-que-nao-mudou` conta
 * como dúvida o pedido cujo número não mudou. Nome desconhecido é ERRO.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… \
 *        node tests/banco/rodar-isolado.cjs tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs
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

const TITULO = "Prova viva: o Início desconta o que pode já ter saído (rpc-ci)";
const PAINEL = "public.painel_inicio()";
const NOME_NOVA =
  "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql";
const NOME_ANTERIOR =
  "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql";
const HASH_VIGENTE = "b4c3665bd806ae8fe8960e5f6d9dde29"; // corpo da 20261402000000
const HASH_NOVO = "e48683f152d1e166a0bc34e258131e04"; // corpo da 20261688000000

const U_ADMIN = "d0d16880-0000-4000-8000-0000000000a1";
const U_CLIENTE = "d0d16880-0000-4000-8000-0000000000b1";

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
const CENARIOS_JSON = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "dinheiro-a-devolver-cenarios.json"),
    "utf8",
  ),
).cenarios;

const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");

/** O corpo (prosrc) que uma migration instala em painel_inicio: do `AS $$` ao `$$;` da função. */
function corpoDe(sql) {
  const ini = sql.indexOf("CREATE OR REPLACE FUNCTION public.painel_inicio()");
  assert.ok(ini >= 0, "a migration não define painel_inicio");
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  return sql.slice(abre, sql.indexOf("\n$$;", abre) + 1);
}
const CORPO_NOVO = corpoDe(MIGRATION);
const CORPO_ANTERIOR = corpoDe(ANTERIOR);

// ---------------------------------------------------------------- cenários próprios
// `esperado` escrito à MÃO (centavos inteiros), nunca calculado pelo SQL. `duvida` = quanto pedidos_em_duvida sobe.
// Linha sem `criada_sob_autorizacao` nasce com o default da tabela (true desde a 20261201000000): fora da regra do legado.
const PROPRIOS = [
  {
    id: "falhou-parcial-que-pode-ter-saido",
    descricao:
      "100 pago e cancelado, estorno de 40 FALHOU sem diagnóstico (pode ter saído): o Início diz 60, como a ficha",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [{ status: "falhou", amount: 40, tentativas: 1 }],
    esperado: { pedidos: 1, centavos: 6000, duvida: 1 },
  },
  {
    id: "falhou-total-que-pode-ter-saido",
    descricao:
      "estorno de TUDO falhou e pode ter saído: nada a devolver com certeza, o pedido fica só em pedidos_em_duvida",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [{ status: "falhou", amount: 100, tentativas: 1 }],
    esperado: { pedidos: 0, centavos: 0, duvida: 1 },
  },
  {
    id: "recusado-depois-do-envio",
    descricao:
      "recusado DEPOIS de um envio autorizado (post_autorizado_em): pode ter saído, 30 sai da conta",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [
      {
        status: "recusado",
        amount: 30,
        tentativas: 1,
        post_autorizado_em: "2026-10-02T10:00:00-03:00",
      },
    ],
    esperado: { pedidos: 1, centavos: 7000, duvida: 1 },
  },
  {
    id: "recusado-legado-com-varias-tentativas",
    descricao:
      "linha antiga (nasceu antes da autorização) recusada com 2 tentativas: a regra do legado diz que pode ter saído",
    pedido: { total: 80, payment_status: "pago" },
    reembolsos: [
      {
        status: "recusado",
        amount: 50,
        tentativas: 2,
        criada_sob_autorizacao: false,
      },
    ],
    esperado: { pedidos: 1, centavos: 3000, duvida: 1 },
  },
  {
    id: "por-fora-parcial-em-linha-falhou",
    descricao:
      "linha falhou de 40 liberada POR FORA (a lojista já pagou 40 por fora, só parte): o Início diz 60",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [
      {
        status: "falhou",
        amount: 40,
        tentativas: 1,
        prova: { por_fora_liberado_em: "2026-10-09T10:00:00-03:00" },
      },
    ],
    esperado: { pedidos: 1, centavos: 6000, duvida: 1 },
  },
  {
    id: "por-fora-parcial-em-linha-em-processamento",
    descricao:
      "linha em processamento de 40 liberada por fora: a ficha prende 40 no Mercado Pago E 40 por fora até ele responder; o Início diz 20",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [
      {
        status: "em_processamento",
        amount: 40,
        tentativas: 3,
        prova: { por_fora_liberado_em: "2026-10-09T10:00:00-03:00" },
      },
    ],
    esperado: { pedidos: 1, centavos: 2000, duvida: 1 },
  },
  {
    id: "varias-linhas-com-uma-em-duvida",
    descricao:
      "200 - manual 10 - estornado 50 (concluído) - 30 em curso = 110 na lista; menos 20 falhou que pode ter saído = 90",
    pedido: { total: 200, payment_status: "pago", valor_estornado: 50 },
    devolucoes: [
      { status: "concluida", reembolso_manual: true, valor_reembolso: 10 },
    ],
    reembolsos: [
      { status: "concluido", amount: 50, tentativas: 1 },
      { status: "solicitado", amount: 30, tentativas: 0 },
      { status: "falhou", amount: 20, tentativas: 1 },
    ],
    esperado: { pedidos: 1, centavos: 9000, duvida: 1 },
  },
  // ---- controles: NÃO é dúvida (o número é o de sempre, pedidos_em_duvida não sobe)
  {
    id: "controle-recusado-sem-envio",
    descricao:
      "recusado SEM envio autorizado: nada saiu, o total continua a devolver e não é dúvida",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [{ status: "recusado", amount: 100, tentativas: 1 }],
    esperado: { pedidos: 1, centavos: 10000, duvida: 0 },
  },
  {
    id: "controle-falhou-nada-saiu",
    descricao:
      "falhou com código do Mercado Pago da lista 'nada saiu' (sem saldo na conta) e sem envio incerto: não é dúvida",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [
      {
        status: "falhou",
        amount: 100,
        tentativas: 1,
        diagnostico: { mp_codigo: "insufficient_money_for_refund" },
      },
    ],
    esperado: { pedidos: 1, centavos: 10000, duvida: 0 },
  },
  {
    id: "controle-linha-substituida-por-manual",
    descricao:
      "linha falhou SUBSTITUÍDA por reembolso manual (marca da ficha): sai da dúvida, o número é o da lista",
    pedido: { total: 100, payment_status: "pago" },
    reembolsos: [
      {
        status: "falhou",
        amount: 100,
        tentativas: 1,
        prova: { substituida_por_manual_em: "2026-10-09T10:00:00-03:00" },
      },
    ],
    esperado: { pedidos: 1, centavos: 10000, duvida: 0 },
  },
];
const IDS_DUVIDA = PROPRIOS.filter((x) => x.esperado.duvida > 0).map(
  (x) => `D-${x.id}`,
);
const IDS_CONTROLE = PROPRIOS.filter((x) => x.esperado.duvida === 0).map(
  (x) => `D-${x.id}`,
);

// Cenários da 1402 com linha PARADA (falhou/recusado): a única mudança de número desta migration. O esperado novo é escrito à mão.
const ALTERADOS = {
  // falhou de 100 (sem diagnóstico: pode ter saído) + recusado de 100 sem envio (nada saiu): saldo 0, o pedido fica só na dúvida.
  "linha-morta-do-ledger": { pedidos: 0, centavos: 0, duvida: 1 },
};
const temLinhaParada = (cen) =>
  (cen.reembolsos ?? []).some((r) => ["falhou", "recusado"].includes(r.status));
for (const cen of CENARIOS_JSON)
  assert.strictEqual(
    temLinhaParada(cen),
    Object.hasOwn(ALTERADOS, cen.id),
    `cenário ${cen.id} da 1402: linha parada sem esperado novo escrito à mão (ou esperado novo sem linha parada)`,
  );
const esperadoDoJson = (cen) =>
  ALTERADOS[cen.id] ?? { ...cen.esperado, duvida: 0 };

// ---------------------------------------------------------------- mutantes
const TODOS_OS_D = [
  ...PROPRIOS.map((x) => `D-${x.id}`),
  ...CENARIOS_JSON.map((x) => `D-json-${x.id}`),
  "D-soma-de-todos",
];
const MUTANTES = {
  "corpo-anterior": {
    instalar: "rollback",
    vermelho: TODOS_OS_D,
    verde: [],
  },
  "valor-cheio-no-lugar-do-saldo": {
    trocas: [
      [
        "LEAST(d.resto_da_lista, GREATEST(COALESCE(d.saldo, 0), 0)) AS resto",
        "d.resto_da_lista AS resto",
      ],
    ],
    vermelho: [
      ...IDS_DUVIDA,
      "D-json-linha-morta-do-ledger",
      "D-soma-de-todos",
    ],
    verde: [...IDS_CONTROLE, "D-json-pago-cancelado-sem-devolucao"],
  },
  "duvida-conta-pedido-que-nao-mudou": {
    trocas: [
      [
        "'pedidos_em_duvida', (SELECT count(*) FROM a_devolver WHERE resto < resto_da_lista)",
        "'pedidos_em_duvida', (SELECT count(*) FROM a_devolver WHERE resto <= resto_da_lista)",
      ],
    ],
    vermelho: [...IDS_CONTROLE, "D-json-pago-cancelado-sem-devolucao"],
    verde: ["D-falhou-parcial-que-pode-ter-saido"],
  },
};

// ---------------------------------------------------------------- ajudantes
async function logar(c, id) {
  await c.query("SELECT set_config('app.rpc.user_id', $1, true)", [id]);
}
const painel = async (c) => (await c.query(`SELECT ${PAINEL} AS r`)).rows[0].r;
const hashVivo = async (c) =>
  (
    await c.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = $1::regprocedure",
      [PAINEL],
    )
  ).rows[0].h;
const prosrc = async (c) =>
  (
    await c.query(
      "SELECT replace(prosrc, chr(13), '') AS s FROM pg_proc WHERE oid = $1::regprocedure",
      [PAINEL],
    )
  ).rows[0].s;
const atributos = async (c) =>
  (
    await c.query(
      "SELECT (to_jsonb(p) - 'prosrc') AS a FROM pg_proc p WHERE oid = $1::regprocedure",
      [PAINEL],
    )
  ).rows[0].a;
const centavosDe = (valor) => Math.round(Number(valor) * 100);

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

/** {valor, pedidos, pedidos_em_duvida}: sem o campo novo o cenário fica VERMELHO (asserção), não quebrado. */
function lerDevolver(json) {
  const d = json?.dinheiro_a_devolver;
  assert.ok(
    d && typeof d === "object",
    "o painel não devolve 'dinheiro_a_devolver'",
  );
  for (const k of ["valor", "pedidos", "pedidos_em_duvida"])
    assert.ok(Object.hasOwn(d, k), `dinheiro_a_devolver sem ${k}`);
  return {
    pedidos: Number(d.pedidos),
    centavos: centavosDe(d.valor),
    duvida: Number(d.pedidos_em_duvida),
  };
}
const devolverAgora = async (c) => lerDevolver(await painel(c));
const diferenca = (depois, antes) => ({
  pedidos: depois.pedidos - antes.pedidos,
  centavos: depois.centavos - antes.centavos,
  duvida: depois.duvida - antes.duvida,
});

/** Semeia UM cenário: o pedido (cancelado por padrão), as devoluções, as linhas do ledger e as marcas do servidor. */
async function semear(c, cen, ordem) {
  const p = cen.pedido;
  const pedido = (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method, payment_status,
          cancelled_after_shipping, returned_to_seller_at, valor_estornado, created_at, updated_at)
       VALUES ($1, $2, '{}'::jsonb, $3, $3, $4, 'online', 'online', $5, $6, $7, $8, $9::timestamptz, $9::timestamptz)
       RETURNING id`,
      [
        U_CLIENTE,
        `Cliente 1688 ${ordem}`,
        p.total,
        p.status ?? "cancelled",
        p.payment_status,
        p.cancelled_after_shipping === true,
        p.voltou_ao_vendedor === true ? "2026-10-03T12:00:00-03:00" : null,
        p.valor_estornado ?? 0,
        p.criado_em ?? "2026-10-01T12:00:00-03:00",
      ],
    )
  ).rows[0].id;
  let n = 0;
  for (const d of cen.devolucoes ?? []) {
    n += 1;
    await c.query(
      `INSERT INTO public.devolucoes
         (protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno, valor_itens, prazo_ate,
          politica, status, valor_reembolso, reembolso_manual)
       VALUES ($1, $2, $3, 'arrependimento', 'desisti', 'reembolso', 'local', 'entrega_na_loja', 0, DATE '2026-12-31',
               '{}'::jsonb, $4, $5, $6)`,
      [
        `P1688-${ordem}-${n}`,
        pedido,
        U_CLIENTE,
        d.status,
        d.valor_reembolso,
        d.reembolso_manual,
      ],
    );
  }
  for (const r of cen.reembolsos ?? []) {
    const linha = (
      await c.query(
        `INSERT INTO public.order_refunds
           (order_id, amount, status, solicitado_por, tentativas, concluido_em, post_autorizado_em, criada_sob_autorizacao)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $3 = 'concluido' THEN now() ELSE NULL END, $6::timestamptz, COALESCE($7::boolean, true))
         RETURNING id`,
        [
          pedido,
          r.amount,
          r.status,
          r.solicitado_por ?? "lojista",
          r.tentativas ?? 0,
          r.post_autorizado_em ?? null,
          r.criada_sob_autorizacao ?? null,
        ],
      )
    ).rows[0].id;
    if (r.diagnostico)
      await c.query(
        "INSERT INTO public.order_refund_diagnostico (refund_id, mp_codigo) VALUES ($1, $2)",
        [linha, r.diagnostico.mp_codigo],
      );
    if (r.prova)
      await c.query(
        `INSERT INTO public.order_refund_prova (refund_id, substituida_por_manual_em, por_fora_liberado_em)
         VALUES ($1, $2::timestamptz, $3::timestamptz)`,
        [
          linha,
          r.prova.substituida_por_manual_em ?? null,
          r.prova.por_fora_liberado_em ?? null,
        ],
      );
  }
  return pedido;
}

// ---------------------------------------------------------------- cenários
const CENARIOS = [];
const cenario = (id, nome, corpo) => CENARIOS.push({ id, nome, corpo });

for (const cen of PROPRIOS) {
  cenario(`D-${cen.id}`, `${cen.id}: ${cen.descricao}`, async (c) => {
    await logar(c, U_ADMIN);
    const antes = await devolverAgora(c);
    await semear(c, cen, cen.id);
    assert.deepStrictEqual(
      diferenca(await devolverAgora(c), antes),
      cen.esperado,
      `[${cen.id}] o que o Início acrescenta a "dinheiro a devolver"`,
    );
  });
}

for (const cen of CENARIOS_JSON) {
  cenario(`D-json-${cen.id}`, `1402/${cen.id}: ${cen.descricao}`, async (c) => {
    await logar(c, U_ADMIN);
    const antes = await devolverAgora(c);
    await semear(c, cen, `json-${cen.id}`);
    assert.deepStrictEqual(
      diferenca(await devolverAgora(c), antes),
      esperadoDoJson(cen),
      `[json ${cen.id}] o que o Início acrescenta a "dinheiro a devolver"`,
    );
  });
}

cenario(
  "D-soma-de-todos",
  "todos os cenários de uma vez: a soma bate e um pedido não mascara o outro",
  async (c) => {
    await logar(c, U_ADMIN);
    const antes = await devolverAgora(c);
    const esperado = { pedidos: 0, centavos: 0, duvida: 0 };
    let ordem = 0;
    for (const [cen, esp] of [
      ...PROPRIOS.map((x) => [x, x.esperado]),
      ...CENARIOS_JSON.map((x) => [x, esperadoDoJson(x)]),
    ]) {
      await semear(c, cen, `junto-${(ordem += 1)}`);
      for (const k of Object.keys(esperado)) esperado[k] += esp[k];
    }
    assert.deepStrictEqual(diferenca(await devolverAgora(c), antes), esperado);
  },
);

cenario(
  "J-caso-normal",
  "caso normal (cenários da 1402 sem linha parada): o JSON inteiro, menos pedidos_em_duvida, é IDÊNTICO ao do corpo anterior",
  async (c) => {
    await logar(c, U_ADMIN);
    /** O painel com o corpo ANTERIOR (o rollback), dentro de um savepoint desfeito: o corpo novo volta logo depois. */
    const comCorpoAnterior = async () => {
      await c.query("SAVEPOINT corpo_anterior");
      try {
        await c.query(ROLLBACK);
        assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
        return await painel(c);
      } finally {
        await c.query("ROLLBACK TO SAVEPOINT corpo_anterior");
        await c.query("RELEASE SAVEPOINT corpo_anterior");
      }
    };
    const soDevolver = (json) => ({
      pedidos: Number(json.dinheiro_a_devolver.pedidos),
      centavos: centavosDe(json.dinheiro_a_devolver.valor),
    });
    const semDevolver = ({ dinheiro_a_devolver: _d, ...resto }) => resto;
    // Antes e depois de semear, nos DOIS corpos: a comparação é por diferença (o banco base pode ter pedidos seus).
    const novoAntes = await painel(c);
    const antigoAntes = await comCorpoAnterior();
    let ordem = 0;
    for (const cen of CENARIOS_JSON.filter((x) => !temLinhaParada(x)))
      await semear(c, cen, `normal-${(ordem += 1)}`);
    assert.strictEqual(await hashVivo(c), HASH_NOVO);
    const novo = await painel(c);
    const antigo = await comCorpoAnterior();
    assert.ok(
      !Object.hasOwn(antigo.dinheiro_a_devolver, "pedidos_em_duvida"),
      "o corpo anterior não tem o campo novo (controle)",
    );
    assert.deepStrictEqual(
      semDevolver(novo),
      semDevolver(antigo),
      "fora do dinheiro a devolver, o JSON é o mesmo nos dois corpos",
    );
    const delta = (depois, antes) => ({
      pedidos: soDevolver(depois).pedidos - soDevolver(antes).pedidos,
      centavos: soDevolver(depois).centavos - soDevolver(antes).centavos,
    });
    assert.deepStrictEqual(
      delta(novo, novoAntes),
      delta(antigo, antigoAntes),
      "no caso normal o dinheiro a devolver é o de antes",
    );
    assert.strictEqual(
      lerDevolver(novo).duvida - lerDevolver(novoAntes).duvida,
      0,
      "nenhum pedido do caso normal entra em pedidos_em_duvida",
    );
  },
);

cenario(
  "S-admin",
  "cliente comum recebe 42501; anon e PUBLIC não executam; authenticated e service_role sim",
  async (c) => {
    await logar(c, U_CLIENTE);
    const erro = await recusa(c, () => painel(c));
    assert.ok(erro, "cliente comum chamou painel_inicio sem erro");
    assert.strictEqual(erro.code, "42501");
    const acl = (
      await c.query(
        `SELECT has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS auth,
              has_function_privilege('service_role', $1::regprocedure, 'EXECUTE') AS servico,
              EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                       WHERE p.oid = $1::regprocedure AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) AS publico`,
        [PAINEL],
      )
    ).rows[0];
    assert.deepStrictEqual(acl, {
      anon: false,
      auth: true,
      servico: true,
      publico: false,
    });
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
  "o rollback devolve o corpo da 20261402000000 byte a byte; repetir recusa; reaplicar volta ao novo",
  async (c) => {
    const atrAntes = await atributos(c);
    await c.query(ROLLBACK);
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);
    assert.strictEqual(
      await prosrc(c),
      CORPO_ANTERIOR,
      "o corpo restaurado não é o texto da 20261402000000, byte a byte",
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
  "corpo desconhecido, atributo trocado, ACL aberta e saldo da ficha ausente são recusados antes de escrever",
  async (c) => {
    await c.query(ROLLBACK);
    const comentado = (
      await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
        PAINEL,
      ])
    ).rows[0].d.replace("RETURN v_res;", "RETURN v_res; -- adulterado");
    await c.query(comentado);
    assert.notStrictEqual(await hashVivo(c), HASH_VIGENTE);
    let erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*corpo vivo/.test(erro.message),
      `corpo desconhecido: ${erro?.message}`,
    );
    await c.query(comentado.replace(" -- adulterado", ""));
    assert.strictEqual(await hashVivo(c), HASH_VIGENTE);

    await c.query("ALTER FUNCTION public.painel_inicio() SECURITY INVOKER");
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*atributos/.test(erro.message),
      `atributo trocado: ${erro?.message}`,
    );
    await c.query("ALTER FUNCTION public.painel_inicio() SECURITY DEFINER");

    await c.query("GRANT EXECUTE ON FUNCTION public.painel_inicio() TO anon");
    erro = await recusa(c, () => c.query(MIGRATION));
    assert.ok(
      erro && /B1_BASELINE_DIVERGENT.*ACL/.test(erro.message),
      `ACL aberta: ${erro?.message}`,
    );
    await c.query(
      "REVOKE EXECUTE ON FUNCTION public.painel_inicio() FROM anon",
    );

    // O saldo da ficha sumiu (renomeado DENTRO da recusa, desfeito junto): o corpo novo o chamaria e quebraria na hora de rodar.
    erro = await recusa(c, async () => {
      await c.query(
        "ALTER FUNCTION public.pedido__saldo_a_estornar(uuid) RENAME TO pedido__saldo_a_estornar_sumiu",
      );
      await c.query(MIGRATION);
    });
    assert.ok(
      erro &&
        /B1_BASELINE_DIVERGENT.*pedido__saldo_a_estornar/.test(erro.message),
      `saldo da ficha ausente: ${erro?.message}`,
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
      erro && /conferencia 20261688/.test(erro.message),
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
  "241a/241b leem o estado certo e as vizinhas (154a, 116a, 97a, 17a, 30a, 8e, 119a) aceitam o corpo novo e reprovam corpo estranho",
  async (c) => {
    const { ROL_FECHADO_POR_CONSULTA } = require(
      path.join(raiz, "scripts", "publicacao", "conferir-banco.cjs"),
    );
    const A241 =
      "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado";
    const B241 =
      "241b-antes-o-inicio-desconta-o-que-pode-ja-ter-saido-base-vigente";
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
    const soPainel = (rows) =>
      rows.filter((r) => /^painel_inicio:/.test(r.item));
    const LINHA_CORPO = "painel_inicio: corpo exato (md5)";
    const VIZINHAS = [
      "154a-conferir-o-inicio-mostra-o-dinheiro-a-devolver-aplicado",
      "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado",
      "97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado",
      "17a-conferir-estoque-do-painel-aplicado",
      "30a-conferir-numeros-do-painel-aplicado",
      "8e-conferir-92-a-202-aplicado",
    ];
    const C119A =
      "119a-conferir-a-busca-por-palavras-e-o-estorno-fora-do-vencido-aplicado";

    // Corpo novo no ar: a 241a fecha, a 241b reprova SO a linha do corpo; o rol é fechado nas duas.
    const a = await rodarConsulta(A241);
    const b = await rodarConsulta(B241);
    for (const [nome, rows] of [
      [A241, a],
      [B241, b],
    ])
      assert.deepStrictEqual(
        rows.map((r) => r.item).sort(),
        [...ROL_FECHADO_POR_CONSULTA[nome]].sort(),
        `${nome}: rol fechado`,
      );
    assert.deepStrictEqual(reprovadas(a), [], "241a com o corpo novo");
    assert.deepStrictEqual(
      reprovadas(b),
      [LINHA_CORPO],
      "241b com o corpo novo",
    );
    assert.match(
      b.find((r) => /estorno falhou ou recusado/.test(r.item)).vivo,
      /^\d+$/,
      "241b: a contagem agregada é um número (visibilidade completa)",
    );
    for (const nome of [...VIZINHAS, C119A])
      assert.deepStrictEqual(
        reprovadas(
          nome === C119A
            ? soPainel(await rodarConsulta(nome))
            : await rodarConsulta(nome),
        ),
        [],
        `${nome} com o corpo novo`,
      );

    // Corpo anterior (o rollback): a 241b fecha e a 241a reprova SO a linha do corpo; as vizinhas seguem aceitando.
    await c.query("SAVEPOINT anterior");
    await c.query(ROLLBACK);
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(A241)),
      [LINHA_CORPO],
      "241a com o corpo anterior",
    );
    assert.deepStrictEqual(
      reprovadas(await rodarConsulta(B241)),
      [],
      "241b com o corpo anterior",
    );
    for (const nome of VIZINHAS)
      assert.deepStrictEqual(
        reprovadas(await rodarConsulta(nome)),
        [],
        `${nome} com o corpo anterior`,
      );
    await c.query("ROLLBACK TO SAVEPOINT anterior");
    await c.query("RELEASE SAVEPOINT anterior");

    // Corpo estranho: reprova a linha do corpo na 241a, na 241b, na 154a e na 119a, e os portões que leem a função.
    const estranho = (
      await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [
        PAINEL,
      ])
    ).rows[0].d.replace("RETURN v_res;", "RETURN v_res; -- estranho");
    await c.query(estranho);
    for (const nome of [A241, B241, VIZINHAS[0], C119A])
      assert.ok(
        reprovadas(soPainel(await rodarConsulta(nome))).includes(LINHA_CORPO),
        `${nome}: aceitou painel_inicio estranho`,
      );
    for (const nome of VIZINHAS)
      assert.ok(
        reprovadas(await rodarConsulta(nome)).length > 0,
        `${nome}: aceitou painel_inicio estranho`,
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
    await c.query("SELECT pg_get_functiondef($1::regprocedure) AS d", [PAINEL])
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
       VALUES ($1::uuid, 'admin@desconta1688.fixture.invalid', '{"role":"admin"}'::jsonb),
              ($2::uuid, 'cliente@desconta1688.fixture.invalid', '{}'::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [U_ADMIN, U_CLIENTE],
    );
    await c.query(
      `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin 1688', 'admin'), ($2, 'Cliente 1688', 'customer')
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role`,
      [U_ADMIN, U_CLIENTE],
    );
    const resultado = { mutante: null, passou: [], falhou: [] };
    if (!nomeMutante)
      assert.strictEqual(
        await hashVivo(c),
        HASH_NOVO,
        "o painel_inicio vivo não é o corpo da 20261688000000",
      );
    // Com mutante só rodam os cenários de VALOR (D-): J, S, M e C testam a migration e o rollback, que o mutante deixa de ser.
    const doRodada = nomeMutante
      ? CENARIOS.filter((x) => /^D-/.test(x.id))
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
  const pedido = process.env.MUTANTE_R1688 || "";
  if (pedido && pedido !== "todos" && !MUTANTES[pedido]) {
    falhar(
      "ERRO",
      `MUTANTE_R1688='${pedido}' desconhecido. Nomes: todos, ${Object.keys(MUTANTES).join(", ")}`,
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
    "o HASH_VIGENTE não é o do arquivo da 1402",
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
        `\n[o-inicio-desconta-o-que-pode-ja-ter-saido] ${pegos}/${nomes.length} mutantes pegos como prometido.`,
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
        "O dinheiro a devolver do Início saiu diferente do esperado — ver acima qual cenário.",
      );
    }
    console.log(
      `\n[o-inicio-desconta-o-que-pode-ja-ter-saido] ${CENARIOS.length}/${CENARIOS.length} cenários passaram.`,
    );
    // A rodada padrão TAMBÉM prova que cada mutante é pego (um passo só no CI: o job do dinheiro cobra uma execução por prova).
    const nomesDosMutantes = Object.keys(MUTANTES);
    const pegos = await rodarMutantes(cliente, nomesDosMutantes);
    console.log(
      `[o-inicio-desconta-o-que-pode-ja-ter-saido] ${pegos}/${nomesDosMutantes.length} mutantes pegos como prometido.`,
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
