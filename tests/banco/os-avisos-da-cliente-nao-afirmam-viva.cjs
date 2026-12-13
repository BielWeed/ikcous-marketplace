"use strict";
/* eslint-disable security/detect-object-injection --
 * As chaves indexadas são os nomes constantes dos cenários e dos mutantes desta prova. */

/**
 * PROVA VIVA da 20261692000000 (os avisos da cliente não afirmam o que não se sabe). Só o clone efêmero do
 * rodar-isolado.cjs (o banco nasce de TODAS as migrations, esta inclusa); cada caso numa transação sempre desfeita.
 *
 * CENÁRIOS (o comportamento prometido; cada um levanta se falhar):
 *   S1-pagamento-tardio      'pago_apos_expirar' acende UM sino com a promessa do e-mail, sem "a loja já foi avisada";
 *                            'pago' segue com a frase de sempre.
 *   S2-falhou-avisa-uma-vez  a linha do reembolso da devolução concluída vira 'falhou' (como service_role, igual à edge):
 *                            UM aviso exato; repetir a falha na mesma linha e na linha da reemissão não repete.
 *   S3-nao-liberado          a conclusão que já disse "ainda não foi liberado" não ganha o segundo aviso de problema.
 *   S4a-recusado             'recusado' (inclusive o da devolução por fora) não avisa.
 *   S4b-combinado            reembolso combinado com a loja (reembolso_manual) não avisa.
 *   S4c-sem-devolucao        estorno de cancelamento (sem devolução) que falha: nenhum aviso, nenhum erro.
 *   S4d-nao-concluida        devolução ainda não concluída: nenhum aviso.
 *   S4e-concluido            o reembolso que sai avisa "liberado" e nunca "problema".
 *   S5-falha-do-aviso        o aviso que falha (CHECK em notificacoes; auxiliar ausente) NUNCA desfaz o 'falhou' gravado.
 *
 * MUTANTES (rodada padrão: os cenários limpos e DEPOIS cada mutante; MUTANTE_R1692=<nome> roda só um): cada um TEM de deixar
 * vermelhos EXATAMENTE os cenários prometidos e verdes os outros. `corpo-anterior` é o controle (o rollback: frase antiga,
 * nenhum aviso na falha).
 *
 * MIGRATION: rollback byte a byte (corpo da 20261027000000) e só os objetos desta saem; reaplicar (LF e CRLF) é idempotente;
 * pré-voo recusa corpo, atributo, gatilho e auxiliar desconhecidos sem escrever; conferência sabotada derruba tudo; fichas
 * 245a/245b leem o estado certo (e a 245b conta).
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… node tests/banco/rodar-isolado.cjs tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs
 */

const P = require("./prova-de-objeto-novo.cjs");
const { assert, prova } = P;

const NOME =
  "20261692000000_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql";
const MIGRATION = P.lerMigration(NOME);
const ROLLBACK = P.lerMigration(`rollback-manual-${NOME}`);
const M1027 = P.lerMigration("20261027000000_o_pagamento_avisa_o_cliente.sql");
const A = "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado";
const B = "245b-antes-os-avisos-da-cliente-nao-afirmam-base-vigente";

const PAGAMENTO = "public.notifica_cliente_de_mudanca_de_pagamento()";
const AVISO = "public.devolucao_avisa_reembolso_com_problema()";
const AUX = "public.devolucao__avisar_reembolso(uuid,text,text,text,text)";
const GATILHO = "tr_order_refunds_avisa_reembolso_com_problema";
const H_VIGENTE = "65f6740a2e0e115b6be2c184bab73d0f";
const H_NOVO = "1f25c460b13ff80a9065dbd5916fe2ee";
const H_AVISO = "1d059e67410b54fc0d1d410bf20030ff";

const FRASE_NOVA =
  "Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago).";
const FRASE_ANTIGA =
  "Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. A loja já foi avisada e vai resolver isso com você.";
const MSG_PROBLEMA =
  "Houve um problema no reembolso da sua devolução. A loja vai entrar em contato.";
const EVENTO = "reembolso_com_problema";

const CLIENTE = "d1692000-0000-4000-8000-0000000000c1";
let SEQ = 0;
const novoId = () =>
  `d1692000-0000-4000-8000-${String(++SEQ).padStart(12, "0")}`;

/** O prosrc que um arquivo instala numa função: do `AS $tag$` ao fechamento da ÚLTIMA definição. */
function corpoNoArquivo(sql, fn) {
  const i = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  assert.ok(i >= 0, `${fn}: sem definição`);
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)\n/.exec(sql.slice(i));
  const ini = i + abre.index + abre[0].length - 1;
  return sql.slice(ini, sql.indexOf(`\n${abre[1]};`, ini) + 1);
}
/** A instrução CREATE inteira da função, como está no arquivo. */
function createNoArquivo(sql, fn) {
  const i = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)\n/.exec(sql.slice(i));
  const fim = sql.indexOf(`\n${abre[1]};`, i + abre.index + abre[0].length);
  return sql.slice(i, fim + abre[1].length + 2);
}
const CORPO_1027 = corpoNoArquivo(
  M1027,
  "notifica_cliente_de_mudanca_de_pagamento",
);
assert.equal(
  P.md5(CORPO_1027),
  H_VIGENTE,
  "o corpo da 20261027000000 mudou no arquivo",
);
assert.equal(
  P.md5(corpoNoArquivo(MIGRATION, "notifica_cliente_de_mudanca_de_pagamento")),
  H_NOVO,
);
assert.equal(
  P.md5(corpoNoArquivo(MIGRATION, "devolucao_avisa_reembolso_com_problema")),
  H_AVISO,
);

const c = () => P.conexao();
const q = async (sql, params = []) => (await c().query(sql, params)).rows;
const hashDe = async (sig) =>
  (
    await q(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [sig],
    )
  )[0]?.h ?? null;

// ------------------------------------------------------------------ fixtures
async function semear() {
  await q(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@1692.fixture.invalid', '{}')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENTE],
  );
  await q(
    `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Cliente ficticia 1692', 'customer')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENTE],
  );
}

/** Pedido entregue e pago pelo app (o da devolução). */
async function pedidoPago() {
  const id = novoId();
  await q(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, shipping, status, canal,
        payment_method, payment_status, paid_at, pagamento_recebido_em, gateway_payment_id, valor_estornado)
     VALUES ($1::uuid, $2, 'Cliente ficticia 1692', '{}'::jsonb, 300, 300, 0, 'delivered', 'online',
             'online', 'pago', now() - interval '3 days', now() - interval '3 days', 'ORD1692-' || $1::text, 0)`,
    [id, CLIENTE],
  );
  return id;
}

async function linhaDoEstorno(orderId, status = "solicitado") {
  return (
    await q(
      `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status)
       VALUES ($1, 100, 'lojista', $2) RETURNING id`,
      [orderId, status],
    )
  )[0].id;
}

async function devolucaoRecebida(orderId) {
  const id = novoId();
  await q(
    `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno,
        status, valor_itens, valor_frete_ida, prazo_ate, politica)
     VALUES ($1::uuid, 'DEV-1692-' || substr($1::text, 25), $2::uuid, $3::uuid, 'arrependimento', 'desisti', 'reembolso',
             'nacional', 'envio_proprio', 'recebida', 100, 0, current_date + 7, '{}'::jsonb)`,
    [id, orderId, CLIENTE],
  );
  return id;
}

/** A lojista conclui com reembolso apontando para a linha (o gatilho da conclusão avisa o estado real). */
async function concluir(devId, refundId, { manual = false } = {}) {
  await q(
    `UPDATE public.devolucoes
        SET status = 'concluida', resolucao_final = 'reembolso', valor_reembolso = 100, refund_id = $2,
            reembolso_manual = $3
      WHERE id = $1`,
    [devId, refundId, manual],
  );
}

/** Devolução concluída com a linha do reembolso já 'em_processamento' (o Mercado Pago está tentando). */
async function devolucaoEmProcessamento({ manual = false } = {}) {
  const orderId = await pedidoPago();
  const devId = await devolucaoRecebida(orderId);
  const refund = await linhaDoEstorno(orderId);
  await concluir(devId, refund, { manual });
  await q(
    "UPDATE public.order_refunds SET status = 'em_processamento' WHERE id = $1",
    [refund],
  );
  return { orderId, devId, refund };
}

/**
 * O desfecho gravado como a edge grava: UPDATE direto (PostgREST) como o service_role do Supabase, que tem BYPASSRLS e NÃO
 * executa nem este gatilho nem o auxiliar (os dois fechados a ele). No efêmero o service_role não tem BYPASSRLS: um papel
 * da transação (some no ROLLBACK) herda os grants dele e ganha só isso. Condicional ao 'em_processamento', como a edge.
 * Devolve o status lido depois.
 */
async function desfechoDaEdge(refund, status) {
  await q(`DO $papel$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p1692_edge') THEN
      CREATE ROLE p1692_edge NOLOGIN BYPASSRLS;
      GRANT service_role TO p1692_edge;
    END IF;
  END $papel$`);
  assert.equal(
    (
      await q(
        "SELECT has_function_privilege('p1692_edge', to_regprocedure($1), 'EXECUTE') AS x",
        [AVISO],
      )
    )[0]?.x ?? false,
    false,
    "o papel da edge não executa o aviso: o gatilho dispara assim mesmo",
  );
  const linhas = await P.como(
    "p1692_edge",
    `UPDATE public.order_refunds SET status = $2, ultimo_erro = 'motivo de teste', updated_at = now()
      WHERE id = $1 AND status = 'em_processamento' RETURNING status`,
    [refund, status],
  );
  assert.equal(linhas.length, 1, `a edge não gravou '${status}'`);
  return (
    await q("SELECT status FROM public.order_refunds WHERE id = $1", [refund])
  )[0].status;
}

const avisosDaDevolucao = (devId, evento) =>
  q(
    `SELECT tipo, titulo, mensagem, dados, usuario_id FROM public.notificacoes
      WHERE dados ->> 'devolucao_id' = $1 ${evento ? "AND dados ->> 'evento' = $2" : ""}
      ORDER BY created_at, id`,
    evento ? [devId, evento] : [devId],
  );
const problemas = async (devId) =>
  (await avisosDaDevolucao(devId, EVENTO)).length;

// ------------------------------------------------------------------ cenários
const CENARIOS = {
  async "S1-pagamento-tardio"() {
    await semear();
    for (const [status, titulo, mensagem] of [
      [
        "pago_apos_expirar",
        "Pagamento recebido após o cancelamento",
        FRASE_NOVA,
      ],
      ["pago", "Pagamento confirmado", "Recebemos seu pagamento. Obrigado!"],
    ]) {
      const id = novoId();
      await q(
        `INSERT INTO public.marketplace_orders
           (id, user_id, customer_name, customer_data, total, subtotal, status, payment_method, payment_status)
         VALUES ($1, $2, 'Cliente ficticia 1692', '{}', 10, 10, 'pending', 'online', 'aguardando')`,
        [id, CLIENTE],
      );
      await q(
        "UPDATE public.marketplace_orders SET payment_status = $2 WHERE id = $1",
        [id, status],
      );
      const sino = await q(
        "SELECT titulo, mensagem FROM public.notificacoes WHERE dados ->> 'order_id' = $1 AND usuario_id = $2",
        [id, CLIENTE],
      );
      assert.deepEqual(
        sino,
        [{ titulo, mensagem }],
        `${status}: um sino com a frase certa`,
      );
      assert.ok(
        !/avisada/.test(sino[0].mensagem),
        "o sino não afirma que a loja foi avisada",
      );
    }
  },

  async "S2-falhou-avisa-uma-vez"() {
    await semear();
    const { orderId, devId, refund } = await devolucaoEmProcessamento();
    // A conclusão avisou "em processamento" (o texto vivo da 1645), uma vez.
    assert.equal(
      (await avisosDaDevolucao(devId, "reembolso_em_processamento")).length,
      1,
    );
    assert.equal(
      await desfechoDaEdge(refund, "falhou"),
      "falhou",
      "o 'falhou' ficou gravado",
    );
    const a = await avisosDaDevolucao(devId, EVENTO);
    assert.equal(a.length, 1, "um aviso de problema");
    assert.equal(a[0].usuario_id, CLIENTE);
    assert.equal(a[0].tipo, "warning");
    assert.equal(a[0].titulo, "Problema no reembolso");
    assert.equal(a[0].mensagem, MSG_PROBLEMA);
    assert.deepEqual(a[0].dados, {
      order_id: orderId,
      devolucao_id: devId,
      evento: EVENTO,
    });
    // A mesma linha falha de novo (o cron repassou): não repete.
    await q(
      "UPDATE public.order_refunds SET status = 'em_processamento' WHERE id = $1",
      [refund],
    );
    await desfechoDaEdge(refund, "falhou");
    assert.equal(
      await problemas(devId),
      1,
      "repetir a falha na mesma linha não repete o aviso",
    );
    // A reemissão (linha nova, a devolução aponta para ela) falha também: não repete.
    const nova = await linhaDoEstorno(orderId, "em_processamento");
    await q("UPDATE public.devolucoes SET refund_id = $2 WHERE id = $1", [
      devId,
      nova,
    ]);
    await desfechoDaEdge(nova, "falhou");
    assert.equal(
      await problemas(devId),
      1,
      "a reemissão que falha não repete o aviso",
    );
    // Nenhum outro aviso nasceu (nem "liberado", nem um segundo de qualquer tipo).
    assert.equal((await avisosDaDevolucao(devId)).length, 2);
  },

  async "S3-nao-liberado"() {
    await semear();
    const orderId = await pedidoPago();
    const devId = await devolucaoRecebida(orderId);
    const refund = await linhaDoEstorno(orderId);
    await q("UPDATE public.order_refunds SET status = 'falhou' WHERE id = $1", [
      refund,
    ]);
    await concluir(devId, refund);
    assert.equal(
      (await avisosDaDevolucao(devId, "reembolso_nao_liberado")).length,
      1,
    );
    const nova = await linhaDoEstorno(orderId, "em_processamento");
    await q("UPDATE public.devolucoes SET refund_id = $2 WHERE id = $1", [
      devId,
      nova,
    ]);
    await desfechoDaEdge(nova, "falhou");
    assert.equal(
      await problemas(devId),
      0,
      "a cliente já leu que o reembolso não foi liberado",
    );
  },

  async "S4a-recusado"() {
    await semear();
    const { devId, refund } = await devolucaoEmProcessamento();
    assert.equal(await desfechoDaEdge(refund, "recusado"), "recusado");
    assert.equal(await problemas(devId), 0);
  },

  async "S4b-combinado"() {
    await semear();
    const { devId, refund } = await devolucaoEmProcessamento({ manual: true });
    await desfechoDaEdge(refund, "falhou");
    assert.equal(
      await problemas(devId),
      0,
      "reembolso combinado com a loja não avisa problema",
    );
  },

  async "S4c-sem-devolucao"() {
    await semear();
    const orderId = await pedidoPago();
    const refund = await linhaDoEstorno(orderId, "em_processamento");
    assert.equal(await desfechoDaEdge(refund, "falhou"), "falhou");
    assert.equal(
      (
        await q(
          "SELECT count(*)::int AS n FROM public.notificacoes WHERE dados ->> 'order_id' = $1 AND usuario_id = $2",
          [orderId, CLIENTE],
        )
      )[0].n,
      0,
    );
  },

  async "S4d-nao-concluida"() {
    await semear();
    const orderId = await pedidoPago();
    const devId = await devolucaoRecebida(orderId);
    const refund = await linhaDoEstorno(orderId, "em_processamento");
    await q(
      "UPDATE public.devolucoes SET resolucao_final = 'reembolso', refund_id = $2 WHERE id = $1",
      [devId, refund],
    );
    await desfechoDaEdge(refund, "falhou");
    assert.equal(
      await problemas(devId),
      0,
      "devolução ainda não concluída não avisa",
    );
  },

  async "S4e-concluido"() {
    await semear();
    const { devId, refund } = await devolucaoEmProcessamento();
    await P.como(
      "service_role",
      "SELECT public.concluir_estorno($1::uuid, 'REF-1692', 'refunded', NULL) AS r",
      [refund],
    );
    assert.equal(
      (await avisosDaDevolucao(devId, "reembolso_liberado")).length,
      1,
    );
    assert.equal(await problemas(devId), 0);
  },

  async "S5-falha-do-aviso"() {
    await semear();
    // (i) o INSERT do aviso falha de verdade: o auxiliar engole, o 'falhou' fica.
    await q(`ALTER TABLE public.notificacoes ADD CONSTRAINT falha_de_aviso_1692
      CHECK (dados ->> 'evento' IS DISTINCT FROM 'reembolso_com_problema') NOT VALID`);
    const um = await devolucaoEmProcessamento();
    assert.equal(await desfechoDaEdge(um.refund, "falhou"), "falhou");
    assert.equal(await problemas(um.devId), 0);
    await q(
      "ALTER TABLE public.notificacoes DROP CONSTRAINT falha_de_aviso_1692",
    );
    // (ii) o auxiliar sumiu: o erro nasce NESTE gatilho, que o engole; o 'falhou' fica. (A devolução nasce antes: o aviso
    // da conclusão chama o mesmo auxiliar sem proteção.)
    const dois = await devolucaoEmProcessamento();
    await q(
      `ALTER FUNCTION ${AUX} RENAME TO devolucao__avisar_reembolso_sumiu`,
    );
    assert.equal(await desfechoDaEdge(dois.refund, "falhou"), "falhou");
    assert.equal(await problemas(dois.devId), 0);
  },
};

// ------------------------------------------------------------------ mutantes
async function trocarNoCorpo(sig, trecho, substituto) {
  const def = (
    await q("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [sig])
  )[0].d.replace(/\r/g, "");
  assert.equal(
    def.split(trecho).length - 1,
    1,
    `mutante: "${trecho.slice(0, 50)}" tem de ocorrer uma vez`,
  );
  await q(def.replace(trecho, substituto));
  assert.notEqual(await hashDe(sig), null);
}

const MUTANTES = {
  "corpo-anterior": {
    vermelhos: ["S1-pagamento-tardio", "S2-falhou-avisa-uma-vez"],
    instalar: () => q(ROLLBACK),
  },
  "frase-antiga": {
    vermelhos: ["S1-pagamento-tardio"],
    instalar: () =>
      q(createNoArquivo(M1027, "notifica_cliente_de_mudanca_de_pagamento")),
  },
  "sem-gatilho": {
    vermelhos: ["S2-falhou-avisa-uma-vez"],
    instalar: () => q(`DROP TRIGGER ${GATILHO} ON public.order_refunds`),
  },
  "avisa-recusado": {
    vermelhos: ["S4a-recusado"],
    instalar: async () => {
      await q(`DROP TRIGGER ${GATILHO} ON public.order_refunds`);
      await q(`CREATE TRIGGER ${GATILHO} AFTER UPDATE OF status ON public.order_refunds FOR EACH ROW
               WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status IN ('falhou', 'recusado'))
               EXECUTE FUNCTION ${AVISO}`);
    },
  },
  "ignora-o-nao-liberado": {
    vermelhos: ["S3-nao-liberado"],
    instalar: () =>
      trocarNoCorpo(
        AVISO,
        "IN ('reembolso_nao_liberado', 'reembolso_com_problema')",
        "IN ('reembolso_com_problema')",
      ),
  },
  "combinado-avisa": {
    vermelhos: ["S4b-combinado"],
    instalar: () =>
      trocarNoCorpo(AVISO, "\n       AND NOT d.reembolso_manual", ""),
  },
  "devolucao-nao-concluida": {
    vermelhos: ["S4d-nao-concluida"],
    instalar: () =>
      trocarNoCorpo(AVISO, "\n       AND d.status = 'concluida'", ""),
  },
  "sem-protecao": {
    vermelhos: ["S5-falha-do-aviso"],
    instalar: () =>
      trocarNoCorpo(
        AVISO,
        "EXCEPTION WHEN query_canceled OR OTHERS THEN",
        "EXCEPTION WHEN division_by_zero THEN",
      ),
  },
};

/** Roda um cenário numa transação desfeita (com o mutante instalado antes, se houver). Devolve null ou a mensagem do erro. */
async function rodarCenario(nome, mutante) {
  try {
    await P.emTransacao(
      CENARIOS[nome],
      mutante ? () => MUTANTES[mutante].instalar() : undefined,
    );
    return null;
  } catch (e) {
    return e.message || String(e);
  }
}

for (const nome of Object.keys(CENARIOS))
  prova(`${nome} (corpos vivos)`, async () => {
    const erro = await rodarCenario(nome, null);
    assert.equal(erro, null, `${nome}: ${erro}`);
  });

const escolhido = process.env.MUTANTE_R1692;
if (escolhido && !(escolhido in MUTANTES) && escolhido !== "todos")
  throw new Error(`MUTANTE_R1692 desconhecido: ${escolhido}`);
for (const [mutante, { vermelhos }] of Object.entries(MUTANTES)) {
  if (escolhido && escolhido !== "todos" && escolhido !== mutante) continue;
  prova(
    `MUTANTE ${mutante}: vermelho exatamente em ${vermelhos.join(", ")}`,
    async () => {
      const caidos = [];
      for (const nome of Object.keys(CENARIOS))
        if (await rodarCenario(nome, mutante)) caidos.push(nome);
      assert.deepEqual(
        caidos.sort(),
        [...vermelhos].sort(),
        `${mutante}: cenários vermelhos`,
      );
    },
  );
}

// ------------------------------------------------------------------ a migration
const SEM = {
  funcoes: [
    "notifica_cliente_de_mudanca_de_pagamento",
    "devolucao_avisa_reembolso_com_problema",
  ],
  gatilhos: [GATILHO],
};

prova(
  "M-rollback: devolve o corpo da 20261027000000 byte a byte, tira só os objetos desta, é reaplicável; reaplicar a migration volta",
  () =>
    P.emTransacao(async () => {
      assert.equal(
        await hashDe(PAGAMENTO),
        H_NOVO,
        "o banco do CI nasce com esta migration",
      );
      const aclAntes = (
        await q(
          "SELECT proacl::text AS a, oid FROM pg_proc WHERE oid = to_regprocedure($1)",
          [PAGAMENTO],
        )
      )[0];
      const depois = await P.retrato(SEM);
      assert.equal(await P.aplicar(ROLLBACK), null);
      const prosrc = (
        await q("SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)", [
          PAGAMENTO,
        ])
      )[0].prosrc;
      assert.equal(prosrc.replace(/\r/g, ""), CORPO_1027, "byte a byte");
      assert.equal(await hashDe(AVISO), null);
      assert.equal(
        (
          await q(
            "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = $1",
            [GATILHO],
          )
        )[0].n,
        0,
      );
      const aclDepois = (
        await q(
          "SELECT proacl::text AS a, oid FROM pg_proc WHERE oid = to_regprocedure($1)",
          [PAGAMENTO],
        )
      )[0];
      assert.deepEqual(
        aclDepois,
        aclAntes,
        "OID e ACL do sino do pagamento não mudam",
      );
      const antes = await P.retrato(SEM);
      assert.deepEqual(antes, depois, "o rollback não toca mais nada");
      // Controle: com o corpo de antes, a cliente volta a ler a frase antiga (o defeito que esta migration corrige).
      await semear();
      const tardio = novoId();
      await q(
        `INSERT INTO public.marketplace_orders
           (id, user_id, customer_name, customer_data, total, subtotal, status, payment_method, payment_status)
         VALUES ($1, $2, 'Cliente ficticia 1692', '{}', 10, 10, 'pending', 'online', 'aguardando')`,
        [tardio, CLIENTE],
      );
      await q(
        "UPDATE public.marketplace_orders SET payment_status = 'pago_apos_expirar' WHERE id = $1",
        [tardio],
      );
      assert.deepEqual(
        (
          await q(
            "SELECT mensagem FROM public.notificacoes WHERE dados ->> 'order_id' = $1 AND usuario_id = $2",
            [tardio, CLIENTE],
          )
        ).map((r) => r.mensagem),
        [FRASE_ANTIGA],
        "controle: o corpo de antes diz que a loja já foi avisada",
      );
      assert.equal(await P.aplicar(ROLLBACK), null, "rollback reaplicável");
      assert.equal(await hashDe(PAGAMENTO), H_VIGENTE);
      assert.equal(await P.aplicar(MIGRATION), null);
      assert.equal(await hashDe(PAGAMENTO), H_NOVO);
      assert.equal(await hashDe(AVISO), H_AVISO);
      assert.deepEqual(
        await P.retrato(SEM),
        depois,
        "a ida e volta termina igual",
      );
    }),
);

prova(
  "M-reaplicar: a migration reaplicada (LF e CRLF) deixa os mesmos corpos, atributos e ACL",
  () =>
    P.emTransacao(async () => {
      const foto = async () =>
        q(
          `SELECT p.oid::regprocedure::text AS f, md5(replace(p.prosrc, chr(13), '')) AS h, p.proacl::text AS acl,
                p.proconfig::text AS cfg, p.prosecdef
           FROM pg_proc p WHERE p.oid IN (to_regprocedure($1), to_regprocedure($2)) ORDER BY 1`,
          [PAGAMENTO, AVISO],
        );
      const gat = async () =>
        q(
          "SELECT tgname, tgtype, tgenabled, pg_get_triggerdef(oid) AS d FROM pg_trigger WHERE tgname = $1",
          [GATILHO],
        );
      const f0 = await foto();
      const g0 = await gat();
      assert.equal(f0.length, 2);
      assert.equal(g0.length, 1);
      for (const sql of [MIGRATION, P.emCRLF(MIGRATION)]) {
        assert.equal(await P.aplicar(sql), null);
        assert.deepEqual(await foto(), f0);
        assert.deepEqual(await gat(), g0);
      }
    }),
);

prova(
  "M-preflight: corpo, atributo, gatilho e auxiliar desconhecidos são recusados antes de escrever",
  () =>
    P.emTransacao(async () => {
      const casos = [
        [
          "corpo estranho do sino do pagamento",
          null,
          async () => {
            const d = (
              await q("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
                PAGAMENTO,
              ])
            )[0].d;
            await q(
              d.replace("RETURN NEW;\nEND;", "RETURN NEW;\nEND; -- estranho"),
            );
          },
        ],
        [
          "sino do pagamento SECURITY INVOKER",
          `ALTER FUNCTION ${PAGAMENTO} SECURITY INVOKER`,
        ],
        [
          "gatilho do pagamento desligado",
          "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_pagamento_avisa_o_cliente",
        ],
        [
          "auxiliar com outro corpo",
          null,
          async () => {
            const d = (
              await q("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
                AUX,
              ])
            )[0].d;
            await q(d.replace("RETURN true;", "RETURN true; -- estranho"));
          },
        ],
        [
          "aviso novo com outro corpo",
          null,
          () => trocarNoCorpo(AVISO, "LIMIT 1;", "LIMIT 1; -- estranho"),
        ],
      ];
      for (const [rotulo, sql, fn] of casos) {
        await q("SAVEPOINT estrago");
        if (sql) await q(sql);
        if (fn) await fn();
        const h = await hashDe(PAGAMENTO);
        await P.recusa(MIGRATION, /B1_BASELINE_DIVERGENT/);
        assert.equal(await hashDe(PAGAMENTO), h, `${rotulo}: nada escrito`);
        await q("ROLLBACK TO SAVEPOINT estrago");
        await q("RELEASE SAVEPOINT estrago");
      }
      // Sem os estragos, aplica limpa.
      assert.equal(await P.aplicar(MIGRATION), null);
    }),
);

prova(
  "M-atomica: a conferência final sabotada derruba a migration inteira",
  () =>
    P.emTransacao(async () => {
      assert.equal(await P.aplicar(ROLLBACK), null);
      const sabotada = MIGRATION.replace(
        `IS DISTINCT FROM '${H_NOVO}' THEN\n    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT`,
        `IS DISTINCT FROM '00000000000000000000000000000000' THEN\n    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT`,
      );
      assert.notEqual(sabotada, MIGRATION, "a sabotagem não achou o trecho");
      await P.recusa(sabotada, /B1_RESULTADO_DIVERGENT/);
      assert.equal(
        await hashDe(PAGAMENTO),
        H_VIGENTE,
        "nada ficou do sino novo",
      );
      assert.equal(await hashDe(AVISO), null, "nada ficou do aviso novo");
      assert.equal(
        (
          await q(
            "SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = $1",
            [GATILHO],
          )
        )[0].n,
        0,
      );
    }),
);

prova(
  "C-consultas: 245a e 245b leem o estado certo (depois, antes e estragado) e a 245b conta",
  () =>
    P.emTransacao(async () => {
      const TRES = [
        "devolucao_avisa_reembolso_com_problema: corpo e acesso privado",
        "notifica_cliente_de_mudanca_de_pagamento: corpo (md5)",
        "order_refunds: gatilho do aviso de reembolso com problema",
      ];
      assert.deepEqual(await P.consulta(A), []);
      assert.deepEqual(await P.consulta(B), TRES);
      const conta = (await q(P.lerConsulta(B))).find((r) =>
        /em andamento nesta loja/.test(r.item),
      );
      assert.match(conta.vivo, /^\d+$/);
      assert.equal(conta.ok, true);
      // A contagem enxerga a devolução concluída com a linha em andamento (e só ela).
      await semear();
      const n0 = Number(conta.vivo);
      const um = await devolucaoEmProcessamento();
      await devolucaoEmProcessamento({ manual: true });
      const lerConta = async () =>
        Number(
          (await q(P.lerConsulta(B))).find((r) =>
            /em andamento nesta loja/.test(r.item),
          ).vivo,
        );
      assert.equal(await lerConta(), n0 + 1);
      await desfechoDaEdge(um.refund, "falhou");
      assert.equal(await lerConta(), n0);
      // Estragos: cada um reprova só a sua linha na 245a.
      for (const [sql, item] of [
        [
          `ALTER TABLE public.order_refunds DISABLE TRIGGER ${GATILHO}`,
          TRES[2],
        ],
        [`GRANT EXECUTE ON FUNCTION ${AVISO} TO authenticated`, TRES[0]],
        [
          "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_pagamento_avisa_o_cliente",
          "notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado",
        ],
      ]) {
        await q("SAVEPOINT estrago");
        await q(sql);
        assert.deepEqual(await P.consulta(A), [item], sql);
        await q("ROLLBACK TO SAVEPOINT estrago");
        await q("RELEASE SAVEPOINT estrago");
      }
      // Antes (o rollback): a 245b fecha, a 245a reprova as três linhas desta.
      assert.equal(await P.aplicar(ROLLBACK), null);
      assert.deepEqual(await P.consulta(B), []);
      assert.deepEqual(await P.consulta(A), TRES);
    }),
);

(async () => {
  await P.conectar();
  await P.conexao().query("GRANT USAGE ON SCHEMA auth TO authenticated, anon");
  try {
    // A 20261717000000 sucede o sino do pagamento que esta prova mede: no clone, ela sai pelo rollback-manual.
    await require("./o-aviso-do-pago-fora-do-prazo-posterior.cjs").desfazerOAvisoDoPagoForaDoPrazo(
      P.conexao(),
    );
    // A 20261715000000 sucede o devolucao__avisar_reembolso que esta prova mede: no clone, ela (e a 1716, antes) sai pelo rollback-manual.
    await require("./a-devolucao-aguenta-nao-ter-dono-posterior.cjs").desfazerADevolucaoSemDonoNaTransacao(
      P.conexao(),
    );
    await P.executar(
      "Prova viva: os avisos da cliente não afirmam o que não se sabe (20261692000000)",
    );
  } finally {
    await P.conexao().end();
  }
})().catch((e) => P.falhar("INDETERMINADO", e.stack || String(e)));
