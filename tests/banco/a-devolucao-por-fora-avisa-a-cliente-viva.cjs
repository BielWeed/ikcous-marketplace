"use strict";

// Prova viva da 20261686000000 (só Postgres efêmero, pela bancada comum): a cliente recebe
// "A loja informou a devolução" SÓ quando a lojista registra a devolução por fora (as três
// portas do "Já estornei"). O carimbo estorno_manual_registrado_em sozinho não serve: o
// gatilho da 1176 o preenche em toda virada para 'estornado' (MP, contestação, balcão).

/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection --
 * Caminhos fixos do repositório; as chaves são as assinaturas e as fichas constantes desta prova. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql";
const A = "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado";
const B = "239b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente";
const CLIENTE = "d2390000-0000-4000-8000-000000000001";
const ADMIN = "d2390000-0000-4000-8000-000000000002";
const EVENTO = "estorno_manual_registrado";
const TITULO = "A loja informou a devolução";
const MENSAGEM =
  "A loja informou que já devolveu o dinheiro deste pedido. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer. Se não recebeu, fale com a loja informando o número do pedido.";
const FRASE = "DEVOLVI POR FORA";
const MANUAL = "public.registrar_estorno_manual(uuid)";
const ESPERA = "public.registrar_estorno_manual_apos_espera(uuid,uuid,text)";
const { rodarProva } = criarBancada({
  prefixo: "p239",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "A devolução registrada por fora avisa a cliente (239a/239b)",
});

const MIGRATIONS = path.join(__dirname, "..", "..", "supabase", "migrations");
const lerMigration = (n) =>
  fs.readFileSync(path.join(MIGRATIONS, n), "utf8").replace(/\r\n/g, "\n");
const lerConsulta = (n) =>
  fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "..",
      "scripts",
      "publicacao",
      "consultas",
      `${n}.sql`,
    ),
    "utf8",
  );
const ROLLBACK = lerMigration(`rollback-manual-${ARQUIVO}`);

/** O corpo (prosrc) da definição de `cabeca` num arquivo de migration. */
function corpoNoArquivo(arquivo, cabeca) {
  const t = lerMigration(arquivo);
  const resto = t.slice(t.indexOf(cabeca));
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)/.exec(resto);
  const ini = abre.index + abre[0].length;
  return resto.slice(ini, resto.indexOf(abre[1], ini));
}
const CORPO_VIVO = {
  [MANUAL]: corpoNoArquivo(
    "20261197000000_dinheiro_exige_admin_atual.sql",
    "CREATE OR REPLACE FUNCTION public.registrar_estorno_manual(p_order_id uuid)",
  ),
  [ESPERA]: corpoNoArquivo(
    "20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql",
    "CREATE OR REPLACE FUNCTION public.registrar_estorno_manual_apos_espera(",
  ),
};

// As fichas que já conferem as duas portas: com a 1686 elas dizem o mesmo que antes.
const ANCESTRAIS = [
  ["8e-conferir-92-a-202-aplicado", "corpo final registrar_estorno_manual"],
  [
    "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
    "registrar_estorno_manual: corpo conhecido e porta esperada",
  ],
  [
    "43a-conferir-reembolso-em-duvida-aplicado",
    "registrar_estorno_manual_apos_espera: corpo e o da 20261241000000 (md5)",
  ],
];

/** Pedido do site, cancelado e pago: o caso do "Já estornei". */
async function pedido(
  c,
  { usuario = CLIENTE, total = "89.90", gateway = null } = {},
) {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status,
          canal, payment_method, payment_status, metodo_online, paid_at, gateway_payment_id)
       VALUES ($1, 'Cliente de teste', '{}', $2, $2, 0, 'cancelled', 'online', 'online',
               'pago', 'pix', now(), $3)
       RETURNING id`,
      [usuario, total, gateway],
    )
  ).rows[0].id;
}

/** Venda do balcão recebida na hora, com a cliente identificada. `canal` só muda no controle. */
async function vendaDoBalcao(
  c,
  { status = "delivered", canal = "presencial" } = {},
) {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, status, canal,
          payment_method, payment_status, pagamento_recebido_em, pagamento_recebido_por,
          valor_estornado)
       VALUES ($1, 'Venda direta', '{}', 30, 30, $3, $4, 'cash',
               'recebido_na_entrega', now(), $2, 0)
       RETURNING id`,
      [CLIENTE, ADMIN, status, canal],
    )
  ).rows[0].id;
}

/** A lojista logada, com o papel de admin nas duas fontes (is_admin e is_admin_atual). */
async function comoAdmin(c, sql, params) {
  await c.query("SET LOCAL ROLE authenticated");
  await c.query(
    "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
    [
      ADMIN,
      JSON.stringify({
        sub: ADMIN,
        role: "authenticated",
        app_metadata: { role: "admin" },
      }),
    ],
  );
  const { rows } = await c.query(sql, params);
  await c.query("RESET ROLE");
  return rows[0].r;
}

const jaEstornei = (c, id) =>
  comoAdmin(c, "SELECT public.registrar_estorno_manual($1) AS r", [id]);
const jaEstorneiComOrigem = (c, id, origem) =>
  comoAdmin(
    c,
    "SELECT public.registrar_estorno_manual_com_origem($1, $2) AS r",
    [id, origem],
  );
const aposEspera = (c, id, refund) =>
  comoAdmin(
    c,
    "SELECT public.registrar_estorno_manual_apos_espera($1, $2, $3) AS r",
    [id, refund, FRASE],
  );

/** Parcela que o MP nunca respondeu, enviada há 8 dias: libera a saída dos 7 dias. */
async function parcelaSemResposta(c, pedidoId, valor = "89.90") {
  return (
    await c.query(
      `INSERT INTO public.order_refunds
         (order_id, amount, solicitado_por, status, tentativas, criada_sob_autorizacao,
          post_autorizado_em)
       VALUES ($1, $2, 'lojista', 'em_processamento', 1, true, now() - interval '8 days')
       RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

async function parcela(c, pedidoId, valor = "89.90") {
  return (
    await c.query(
      `INSERT INTO public.order_refunds (order_id, amount, solicitado_por)
       VALUES ($1, $2, 'lojista') RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

/** O estorno que o Mercado Pago confirma (concluir_estorno, como o webhook). */
async function concluirPeloMp(c, pedidoId) {
  const refund = await parcela(c, pedidoId);
  // Como o webhook: sem a sessão da lojista, mesmo depois de um "Já estornei" na mesma transação.
  await c.query(
    "SELECT set_config('app.rpc.user_id', '', true), set_config('request.jwt.claims', $1, true)",
    [JSON.stringify({ role: "service_role" })],
  );
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.concluir_estorno($1, $1::uuid::text, 'refunded', 'refunded') AS r",
    [refund],
  );
  await c.query("RESET ROLE");
  return rows[0].r;
}

/** A contestação/estorno avisado pelo gateway direto no pedido (confirmar_pagamento 'estornado'). */
async function contestacao(c, pedidoId, gateway) {
  return (
    await c.query(
      "SELECT public.confirmar_pagamento($1::uuid, $2::text, 'estornado') AS r",
      [pedidoId, gateway],
    )
  ).rows[0].r;
}

async function avisos(c, pedidoId, evento = EVENTO) {
  return (
    await c.query(
      `SELECT usuario_id, tipo, titulo, mensagem, dados
         FROM public.notificacoes
        WHERE dados->>'order_id' = $1 AND dados->>'evento' = $2
        ORDER BY created_at, id`,
      [pedidoId, evento],
    )
  ).rows;
}

const UM_AVISO = (id) => [
  {
    usuario_id: CLIENTE,
    tipo: "info",
    titulo: TITULO,
    mensagem: MENSAGEM,
    dados: { order_id: id, evento: EVENTO },
  },
];

async function estado(c, id) {
  return (
    await c.query(
      `SELECT status, payment_status, estorno_manual_registrado_em IS NOT NULL AS marcado
         FROM public.marketplace_orders WHERE id = $1`,
      [id],
    )
  ).rows[0];
}

async function gravar(c, fn) {
  await c.query("BEGIN");
  try {
    const valor = await fn();
    await c.query("COMMIT");
    return valor;
  } catch (erro) {
    await c.query("ROLLBACK");
    throw erro;
  }
}

const prosrc = async (c, assinatura) =>
  (
    await c.query(
      "SELECT prosrc AS r FROM pg_proc WHERE oid = to_regprocedure($1)",
      [assinatura],
    )
  ).rows[0]?.r;
const atributos = async (c) =>
  (
    await c.query(
      `SELECT (to_jsonb(p) - 'prosrc')::text AS r FROM pg_proc p
        WHERE p.oid IN (to_regprocedure($1), to_regprocedure($2)) ORDER BY p.proname`,
      [MANUAL, ESPERA],
    )
  ).rows.map((r) => r.r);

/** As linhas de uma ficha anterior, como superusuário (só catálogo). */
async function ficha(c, nome) {
  return (await c.query(lerConsulta(nome))).rows;
}

async function ancestrais(c) {
  const resultado = {};
  for (const [nome, linha] of ANCESTRAIS) {
    const rows = await ficha(c, nome);
    const alvo = rows.find((r) => r.item === linha);
    assert.ok(alvo, `${nome}: sem a linha ${linha}`);
    assert.equal(alvo.ok, true, `${nome}: ${linha} reprovou (${alvo.vivo})`);
    resultado[nome] = rows;
  }
  return resultado;
}

// O que muda entre a base vigente e a 1686: cada ficha reprova exatamente isto no estado da outra.
const MUDA_COM_A_1686 = [
  "registrar_estorno_manual: corpo (md5)",
  "registrar_estorno_manual_apos_espera: corpo (md5)",
  "estorno_manual_avisa_cliente: corpo e acesso privado",
  "marketplace_orders: gatilho do aviso da devolucao por fora",
];

rodarProva(
  async ({
    MIGRATION,
    usar,
    montarBase,
    emTransacao,
    isolado,
    consulta,
    marcar,
    item,
    sabotar,
    trocarCorpo,
  }) => {
    const base = await montarBase();
    await usar(base, async (c) => {
      for (const [id, meta] of [
        [CLIENTE, "{}"],
        [ADMIN, '{"role":"admin"}'],
      ]) {
        await c.query(
          "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@estorno239.teste', $2)",
          [id, meta],
        );
      }
      await c.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin de teste', 'admin') ON CONFLICT (id) DO NOTHING",
        [ADMIN],
      );

      // ---- ANTES: a base vigente -------------------------------------------------------------
      assert.equal(await prosrc(c, MANUAL), CORPO_VIVO[MANUAL]);
      assert.equal(await prosrc(c, ESPERA), CORPO_VIVO[ESPERA]);
      const atributosAntes = await atributos(c);
      const fichasAntes = await ancestrais(c);
      await emTransacao(c, async () => {
        await consulta(c, B);
        await consulta(c, A, MUDA_COM_A_1686);
        const id = await pedido(c);
        await jaEstornei(c, id);
        assert.deepEqual(await estado(c, id), {
          status: "cancelled",
          payment_status: "estornado",
          marcado: true,
        });
        assert.deepEqual(await avisos(c, id), []);
      });
      marcar(
        "controle anterior: 239b positiva, 239a negativa e a devolução por fora sem aviso",
      );

      // Um corpo que não é o vigente nem o desta: a migration e o rollback recusam sem escrever.
      await emTransacao(c, async () => {
        await trocarCorpo(c, MANUAL);
        const alheio = await prosrc(c, MANUAL);
        for (const sql of [MIGRATION, ROLLBACK]) {
          await isolado(c, () =>
            assert.rejects(
              c.query(sql),
              /B1_BASELINE_DIVERGENT: corpo desconhecido de public\.registrar_estorno_manual\(uuid\)/,
            ),
          );
          assert.equal(await prosrc(c, MANUAL), alheio);
        }
      });
      marcar("corpo desconhecido: migration e rollback recusam sem escrever");

      // ---- A MIGRATION, duas vezes (reaplicável) -----------------------------------------------
      await gravar(c, () => c.query(MIGRATION));
      const corpoDesta = await prosrc(c, MANUAL);
      await gravar(c, () => c.query(MIGRATION));
      assert.equal(await prosrc(c, MANUAL), corpoDesta);
      assert.deepEqual(await atributos(c), atributosAntes);
      for (const assinatura of [MANUAL, ESPERA]) {
        const novo = (await prosrc(c, assinatura)).split("\n");
        const vivo = CORPO_VIVO[assinatura].split("\n");
        assert.equal(
          novo.length,
          vivo.length + 1,
          `${assinatura}: uma linha a mais`,
        );
        const extra = novo.findIndex((l, i) => l !== vivo[i]);
        assert.equal(
          novo[extra].trim(),
          "PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);",
        );
        assert.deepEqual(
          [...novo.slice(0, extra), ...novo.slice(extra + 1)],
          vivo,
        );
        assert.match(novo[extra + 1], /^\s*UPDATE public\.marketplace_orders$/);
      }
      marcar(
        "migration reaplicada: as duas portas são o corpo vivo + a marca antes do UPDATE; dono, ACL e atributos iguais",
      );

      await emTransacao(c, async () => {
        await consulta(c, A);
        await consulta(c, B, MUDA_COM_A_1686);
        await sabotar(
          c,
          "gatilho desligado não passa por aplicado",
          A,
          "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_marketplace_orders_avisa_estorno_manual",
          [item(A, "marketplace_orders:")],
        );
        await sabotar(
          c,
          "função do aviso aberta à cliente não passa por aplicado",
          A,
          "GRANT EXECUTE ON FUNCTION public.estorno_manual_avisa_cliente() TO authenticated",
          [item(A, "estorno_manual_avisa_cliente:")],
        );
        await sabotar(
          c,
          "porta do Já estornei com outro corpo não passa por aplicado",
          A,
          (x) => trocarCorpo(x, MANUAL),
          [item(A, "registrar_estorno_manual: corpo")],
        );
        await sabotar(
          c,
          "saída dos 7 dias com outro corpo não passa por aplicado",
          A,
          (x) => trocarCorpo(x, ESPERA),
          [item(A, "registrar_estorno_manual_apos_espera:")],
        );
        await sabotar(
          c,
          "porta fechada ao lojista não passa por aplicado",
          A,
          `REVOKE EXECUTE ON FUNCTION ${MANUAL} FROM authenticated`,
          [item(A, "as tres portas:")],
        );
      });

      // As fichas que já conferiam as portas seguem dizendo o mesmo (o corpo desta conta como sucessor).
      assert.deepEqual(await ancestrais(c), fichasAntes);
      marcar("8e, 228a e 43a: as mesmas linhas antes e depois da 1686");

      // ---- AS TRÊS PORTAS ----------------------------------------------------------------------
      // Porta 1: "Já estornei" de sempre. Repetir encontra o pedido estornado e não avisa de novo.
      const simples = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        return id;
      });
      await gravar(c, () => jaEstornei(c, simples));
      assert.deepEqual(await avisos(c, simples), UM_AVISO(simples));
      marcar("registrar_estorno_manual: um aviso, e repetir não duplica");

      // Porta 2: com a origem do dinheiro (estorna pela porta 1). A segunda origem não troca nada nem avisa.
      const comOrigem = await gravar(c, async () => {
        const id = await pedido(c);
        await jaEstorneiComOrigem(c, id, "gaveta");
        await jaEstorneiComOrigem(c, id, "banco_pix");
        return id;
      });
      await gravar(c, () => jaEstorneiComOrigem(c, comOrigem, "maquininha"));
      assert.deepEqual(await avisos(c, comOrigem), UM_AVISO(comOrigem));
      assert.equal(
        (
          await c.query(
            "SELECT estorno_manual_origem_saida AS o FROM public.marketplace_orders WHERE id = $1",
            [comOrigem],
          )
        ).rows[0].o,
        "gaveta",
      );
      marcar(
        "registrar_estorno_manual_com_origem: um aviso, e repetir não duplica",
      );

      // Porta 3: a saída dos 7 dias para a parcela que o MP nunca respondeu.
      const espera = await gravar(c, async () => {
        const id = await pedido(c);
        const refund = await parcelaSemResposta(c, id);
        const r = await aposEspera(c, id, refund);
        assert.equal(r.resultado, "registrado");
        assert.equal(r.payment_status, "estornado");
        return { id, refund };
      });
      assert.equal(
        (await gravar(c, () => aposEspera(c, espera.id, espera.refund)))
          .resultado,
        "ja_concluido",
      );
      assert.deepEqual(await avisos(c, espera.id), UM_AVISO(espera.id));
      marcar(
        "registrar_estorno_manual_apos_espera: um aviso, e repetir não duplica",
      );

      // Saída PARCIAL dos 7 dias: o pedido não vira estornado, então ainda não há aviso.
      const parcial = await gravar(c, async () => {
        const id = await pedido(c, { total: "179.80" });
        const refund = await parcelaSemResposta(c, id, "89.90");
        const r = await aposEspera(c, id, refund);
        assert.equal(r.detalhe, "parcial");
        return id;
      });
      assert.equal((await estado(c, parcial)).payment_status, "pago");
      assert.deepEqual(await avisos(c, parcial), []);
      marcar("saída parcial não estorna o pedido e não avisa");

      // Aviso que já existe (ex.: antes de um rollback e reaplicação) não se repete.
      const jaAvisado = await gravar(c, async () => {
        const id = await pedido(c);
        await c.query(
          `INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
           VALUES ($1, 'info', $2, $3, jsonb_build_object('order_id', $4::uuid, 'evento', $5::text))`,
          [CLIENTE, TITULO, MENSAGEM, id, EVENTO],
        );
        await jaEstornei(c, id);
        return id;
      });
      assert.equal((await avisos(c, jaAvisado)).length, 1);
      marcar("aviso anterior do mesmo pedido impede o repetido");

      // ---- OS CAMINHOS QUE CARIMBAM E NÃO SÃO "POR FORA" ---------------------------------------
      const porMp = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal((await concluirPeloMp(c, id)).payment_status, "estornado");
        return id;
      });
      assert.equal(
        (await estado(c, porMp)).marcado,
        true,
        "o carimbo da 1176 existe",
      );
      assert.equal(
        (await avisos(c, porMp, "estorno_cancelado_concluido")).length,
        1,
      );
      assert.deepEqual(await avisos(c, porMp), []);
      marcar(
        "estorno pelo MP: carimbado, segue com o aviso da 1677 e não ganha este",
      );

      const contestado = await gravar(c, async () => {
        const id = await pedido(c, { gateway: "MP-CONTESTACAO-239" });
        assert.equal(
          await contestacao(c, id, "MP-CONTESTACAO-239"),
          "estornado",
        );
        return id;
      });
      assert.deepEqual(await estado(c, contestado), {
        status: "cancelled",
        payment_status: "estornado",
        marcado: true,
      });
      assert.deepEqual(await avisos(c, contestado), []);
      marcar(
        "contestação (confirmar_pagamento 'estornado'): carimbada e sem aviso",
      );

      const balcao = await gravar(c, async () => {
        const id = await vendaDoBalcao(c);
        const r = await comoAdmin(
          c,
          "SELECT public.anular_venda_presencial($1, 'forma de pagamento errada') AS r",
          [id],
        );
        assert.equal(r.payment_status, "estornado");
        return id;
      });
      assert.deepEqual(await estado(c, balcao), {
        status: "cancelled",
        payment_status: "estornado",
        marcado: true,
      });
      assert.deepEqual(await avisos(c, balcao), []);
      marcar("venda do balcão anulada: carimbada e sem aviso");

      // Balcão pelo "Já estornei" (não pela anulação): a porta MARCA a transação com este
      // pedido, a cliente está identificada, e mesmo assim não há aviso — a 1686 exclui o
      // canal 'presencial' (a cliente recebeu a devolução na hora).
      const balcaoPorFora = await gravar(c, async () => {
        const semOrigem = await vendaDoBalcao(c, { status: "cancelled" });
        assert.equal(
          (await jaEstornei(c, semOrigem)).payment_status,
          "estornado",
        );
        const comGaveta = await vendaDoBalcao(c, { status: "cancelled" });
        await jaEstorneiComOrigem(c, comGaveta, "gaveta");
        return [semOrigem, comGaveta];
      });
      for (const id of balcaoPorFora) {
        assert.deepEqual(await estado(c, id), {
          status: "cancelled",
          payment_status: "estornado",
          marcado: true,
        });
        assert.deepEqual(await avisos(c, id), []);
      }
      marcar(
        "venda do balcão paga e cancelada, Já estornei (com e sem origem): estornada e sem aviso",
      );

      // Controle: a MESMA venda (dinheiro recebido na entrega, cliente identificada, cancelada)
      // fora do balcão avisa — o que separa os dois casos é só o canal.
      const naEntrega = await gravar(c, async () => {
        const id = await vendaDoBalcao(c, {
          status: "cancelled",
          canal: "online",
        });
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        return id;
      });
      assert.deepEqual(await avisos(c, naEntrega), UM_AVISO(naEntrega));
      marcar(
        "controle do balcão: a mesma venda com canal online avisa (só o canal separa)",
      );

      const convidado = await gravar(c, async () => {
        const id = await pedido(c, { usuario: null });
        await jaEstornei(c, id);
        return id;
      });
      assert.equal((await estado(c, convidado)).payment_status, "estornado");
      assert.deepEqual(await avisos(c, convidado), []);
      marcar("pedido de convidado não tem sino");

      // ---- A MARCA: só do pedido marcado, só nesta transação ------------------------------------
      // Na MESMA transação, o "Já estornei" de um pedido não faz o estorno do MP de outro avisar.
      const [marcado, vizinho] = await gravar(c, async () => {
        const um = await pedido(c);
        const outro = await pedido(c);
        await jaEstornei(c, um);
        assert.equal(
          (await concluirPeloMp(c, outro)).payment_status,
          "estornado",
        );
        return [um, outro];
      });
      assert.deepEqual(await avisos(c, marcado), UM_AVISO(marcado));
      assert.deepEqual(await avisos(c, vizinho), []);
      marcar("a marca vale só para o pedido marcado, mesmo na mesma transação");

      // A marca não vaza: a transação seguinte não a enxerga, nem para o MESMO pedido.
      const seguinte = await pedido(c, { gateway: "MP-VAZAMENTO-239" });
      await gravar(c, () =>
        c.query("SELECT set_config('app.estorno_por_fora', $1, true)", [
          seguinte,
        ]),
      );
      const sobra = (
        await c.query(
          "SELECT current_setting('app.estorno_por_fora', true) AS r",
        )
      ).rows[0].r;
      assert.notEqual(sobra, seguinte, "a marca local sobreviveu ao COMMIT");
      await gravar(c, async () => {
        assert.equal(
          await contestacao(c, seguinte, "MP-VAZAMENTO-239"),
          "estornado",
        );
      });
      assert.deepEqual(await avisos(c, seguinte), []);
      marcar(
        "a marca some no fim da transação: a seguinte não avisa, nem o mesmo pedido",
      );

      // Controle da guarda: sem ela, o estorno do MP passaria a avisar (o defeito da tentativa anterior).
      await emTransacao(c, async () => {
        const def = MIGRATION.slice(
          MIGRATION.indexOf(
            "CREATE OR REPLACE FUNCTION public.estorno_manual_avisa_cliente()",
          ),
          MIGRATION.indexOf("$avisa_estorno_manual$;") +
            "$avisa_estorno_manual$;".length,
        );
        const guarda =
          "IF current_setting('app.estorno_por_fora', true) IS DISTINCT FROM NEW.id::text THEN";
        assert.ok(def.includes(guarda));
        await c.query(def.replace(guarda, "IF false THEN"));
        const id = await pedido(c);
        await concluirPeloMp(c, id);
        assert.deepEqual(await avisos(c, id), UM_AVISO(id));
      });
      marcar(
        "mutante sem a guarda da marca: o estorno do MP avisaria (a guarda é o que separa)",
      );

      // Mutante da exclusão do balcão (cópia do gatilho, desfeita no fim do caso): sem a
      // cláusula do canal, o "Já estornei" do balcão avisaria.
      await emTransacao(c, async () => {
        const def = MIGRATION.slice(
          MIGRATION.indexOf(
            "CREATE OR REPLACE FUNCTION public.estorno_manual_avisa_cliente()",
          ),
          MIGRATION.indexOf("$avisa_estorno_manual$;") +
            "$avisa_estorno_manual$;".length,
        );
        const foraDoBalcao =
          "IF NEW.user_id IS NULL OR NEW.canal IS NOT DISTINCT FROM 'presencial' THEN";
        assert.ok(def.includes(foraDoBalcao));
        await c.query(def.replace(foraDoBalcao, "IF NEW.user_id IS NULL THEN"));
        const id = await vendaDoBalcao(c, { status: "cancelled" });
        await jaEstornei(c, id);
        assert.deepEqual(await avisos(c, id), UM_AVISO(id));
      });
      marcar(
        "mutante sem a exclusão do canal: o Já estornei do balcão avisaria (a cláusula é o que separa)",
      );

      // A falha do aviso não derruba a devolução registrada.
      await c.query(`ALTER TABLE public.notificacoes ADD CONSTRAINT falha_de_aviso_239
      CHECK (dados->>'evento' IS DISTINCT FROM '${EVENTO}') NOT VALID`);
      const falhou = await gravar(c, async () => {
        const id = await pedido(c);
        assert.equal((await jaEstornei(c, id)).payment_status, "estornado");
        return id;
      });
      assert.deepEqual(await estado(c, falhou), {
        status: "cancelled",
        payment_status: "estornado",
        marcado: true,
      });
      assert.deepEqual(await avisos(c, falhou), []);
      await c.query(
        "ALTER TABLE public.notificacoes DROP CONSTRAINT falha_de_aviso_239",
      );
      marcar(
        "falha de verdade ao inserir o aviso; a devolução registrada sobrevive",
      );

      // ---- ROLLBACK -------------------------------------------------------------------------------
      await gravar(c, () => c.query(ROLLBACK));
      await gravar(c, () => c.query(ROLLBACK));
      assert.equal(await prosrc(c, MANUAL), CORPO_VIVO[MANUAL]);
      assert.equal(await prosrc(c, ESPERA), CORPO_VIVO[ESPERA]);
      assert.deepEqual(await atributos(c), atributosAntes);
      await emTransacao(c, () => consulta(c, B));
      assert.deepEqual(await ancestrais(c), fichasAntes);
      assert.deepEqual(await avisos(c, simples), UM_AVISO(simples));
      const aposRollback = await gravar(c, async () => {
        const id = await pedido(c);
        await jaEstornei(c, id);
        return id;
      });
      assert.deepEqual(await avisos(c, aposRollback), []);
      marcar(
        "rollback (2x): corpos vivos byte a byte, mesmos atributos, histórico mantido e sem avisos novos",
      );

      // Reaplicar depois do rollback volta ao estado aplicado.
      await gravar(c, () => c.query(MIGRATION));
      assert.equal(await prosrc(c, MANUAL), corpoDesta);
      await emTransacao(c, () => consulta(c, A));
      marcar("reaplicar depois do rollback: 239a positiva de novo");
    });
  },
);
