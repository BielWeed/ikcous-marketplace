"use strict";

// Prova viva da 20261689000000 (só Postgres efêmero, pela bancada comum): o pedido cancelado e pago devolvido em DUAS
// partes, uma por fora (a saída dos 7 dias PARCIAL, registrar_estorno_manual_apos_espera) e o resto pelo Mercado Pago
// (concluir_estorno), vira 'estornado' quando as duas juntas cobrem o total. Antes ele ficava 'pago' com saldo zero e o
// Início dizia "1 pedido para conferir na ficha" para sempre.
//
// O que ela mede (cada caso numa transação desfeita, salvo a corrida e o rollback):
//   controle   na base vigente o cenário do defeito deixa o pedido 'pago', o Início com 1 pedido em dúvida e o Financeiro
//              sem os R$ 40 que saíram por fora; 242b positiva e 242a negativa só no corpo;
//   dado velho o pedido que JÁ ficou preso continua como está depois da migration (ela não grava dado);
//   pré-voo    corpo desconhecido e ACL aberta: migration e rollback recusam sem escrever;
//   migration  aplicada duas vezes: corpo exato (md5), mesmos atributos, dono e ACL; 242a/242b e sabotagens; a 57a (a
//              ficha da 270) diz o mesmo antes e depois;
//   cenários   o defeito (por fora 40 + MP 60 = estornado, saldo 0, Início sem pendência, Financeiro com os 40 por fora);
//              a ordem inversa; o caso normal (sem por fora, decide como antes); por fora que NÃO cobre o total; marca de
//              substituída não conta; o teto M3 continua recusando; reentrega idempotente;
//   mutantes   sem o por fora (o defeito volta) e sem a exclusão da substituída (fecharia o pedido errado) morrem;
//   corrida    duas conexões reais, nas duas ordens (saída dos 7 dias primeiro e conclusão primeiro): o pedido termina
//              estornado nas duas;
//   rollback   duas vezes: corpo da 20261270000000 byte a byte, mesmos atributos, o defeito volta, 57a e 242b positivas;
//   atômica    conferência sabotada derruba a migration inteira; reaplicar depois do rollback volta ao aplicado.

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos do repositório (migration, rollback e fichas), nunca entrada externa. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const ARQUIVO = "20261689000000_a_devolucao_em_duas_partes_fecha_o_pedido.sql";
const ARQUIVO_270 =
  "20261270000000_pagamento_adiantado_e_estorno_antes_da_confirmacao.sql";
const A = "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado";
const B = "242b-antes-a-devolucao-em-duas-partes-fecha-o-pedido-base-vigente";
const F57A = "57a-conferir-pagamento-adiantado-e-estorno-aplicado";
const CONCLUIR = "public.concluir_estorno(uuid,text,text,text)";
const HASH_VIGENTE = "1738457c2b95c5c3709beed42e656394";
const HASH_NOVO = "ff42082a1fafa3fbaa7cb618530f5c55";
const CLIENTE = "d2420000-0000-4000-8000-000000000001";
const ADMIN = "d2420000-0000-4000-8000-000000000002";
const FRASE = "DEVOLVI POR FORA";
const CORPO_MD5 = "concluir_estorno: corpo exato (md5)";

const { rodarProva } = criarBancada({
  prefixo: "p242",
  arquivo: ARQUIVO,
  a: A,
  b: B,
  titulo: "A devolução em duas partes fecha o pedido (242a/242b)",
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
const md5 = (t) => crypto.createHash("md5").update(t).digest("hex");

/** A definição inteira de concluir_estorno num texto (do CREATE ao `$$;`), a última que ele traz. */
function definicao(texto) {
  const ini = texto.lastIndexOf(
    "CREATE OR REPLACE FUNCTION public.concluir_estorno(",
  );
  assert.ok(ini >= 0, "o texto não define concluir_estorno");
  const abre = texto.indexOf("AS $$", ini) + "AS $$".length;
  const fecha = texto.indexOf("$$;", abre);
  return { def: texto.slice(ini, fecha + 3), corpo: texto.slice(abre, fecha) };
}
const NOVA = definicao(lerMigration(ARQUIVO));
const VIGENTE = definicao(lerMigration(ARQUIVO_270));
assert.equal(md5(NOVA.corpo), HASH_NOVO, "o arquivo da 1689 mudou de corpo");
assert.equal(md5(VIGENTE.corpo), HASH_VIGENTE, "o arquivo da 270 mudou");
assert.equal(definicao(ROLLBACK).corpo, VIGENTE.corpo);

// Os mutantes: cada um troca UMA linha do corpo novo (a troca tem de existir exatamente uma vez).
function mutante(de, para) {
  assert.equal(NOVA.def.split(de).length - 1, 1, `mutante sem alvo: ${de}`);
  return NOVA.def.replace(de, para);
}
const MUTANTE_SEM_POR_FORA = mutante(
  "WHEN valor_estornado + v_amount + v_por_fora >= total THEN 'estornado'",
  "WHEN valor_estornado + v_amount >= total THEN 'estornado'",
);
const MUTANTE_CONTA_SUBSTITUIDA = mutante(
  "       AND pf.substituida_por_manual_em IS NULL;",
  "       AND true;",
);

/** Pedido do site, cancelado e pago por PIX: o caso da saída dos 7 dias. */
async function pedido(c, total = "100.00") {
  return (
    await c.query(
      `INSERT INTO public.marketplace_orders
         (user_id, customer_name, customer_data, total, subtotal, shipping, status,
          canal, payment_method, payment_status, metodo_online, paid_at, valor_estornado)
       VALUES ($1, 'Cliente de teste', '{}', $2, $2, 0, 'cancelled', 'online', 'online',
               'pago', 'pix', now(), 0)
       RETURNING id`,
      [CLIENTE, total],
    )
  ).rows[0].id;
}

/** Linha que falhou mas PODE ter saído no Mercado Pago, enviada há 8 dias: libera a saída dos 7 dias. */
async function linhaEmDuvida(c, pedidoId, valor) {
  return (
    await c.query(
      `INSERT INTO public.order_refunds
         (order_id, amount, solicitado_por, status, tentativas, criada_sob_autorizacao,
          post_autorizado_em, ultimo_erro)
       VALUES ($1, $2, 'lojista', 'falhou', 1, true, now() - interval '8 days',
               'sem resposta do Mercado Pago')
       RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

/** A devolução pedida pelo botão da ficha (linha 'solicitado'), que o Mercado Pago ainda vai concluir. */
async function linhaPedida(c, pedidoId, valor) {
  return (
    await c.query(
      `INSERT INTO public.order_refunds (order_id, amount, solicitado_por)
       VALUES ($1, $2, 'lojista') RETURNING id`,
      [pedidoId, valor],
    )
  ).rows[0].id;
}

/** A lojista logada, admin nas duas fontes (is_admin e is_admin_atual). */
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

const porForaAposEspera = (c, pedidoId, refund) =>
  comoAdmin(
    c,
    "SELECT public.registrar_estorno_manual_apos_espera($1, $2, $3) AS r",
    [pedidoId, refund, FRASE],
  );
const painel = async (c) =>
  (await comoAdmin(c, "SELECT public.painel_inicio() AS r", []))
    .dinheiro_a_devolver;

/** O Mercado Pago confirma a linha (como o webhook: service_role, sem a sessão da lojista). */
async function concluirPeloMp(c, refund) {
  await c.query(
    "SELECT set_config('app.rpc.user_id', '', true), set_config('request.jwt.claims', $1, true)",
    [JSON.stringify({ role: "service_role" })],
  );
  await c.query("SET LOCAL ROLE service_role");
  const { rows } = await c.query(
    "SELECT public.concluir_estorno($1, $1::uuid::text, 'approved', 'accredited') AS r",
    [refund],
  );
  await c.query("RESET ROLE");
  return rows[0].r;
}

async function estado(c, id) {
  const { rows } = await c.query(
    `SELECT payment_status, valor_estornado::numeric(12,2)::text AS valor_estornado, paid_at IS NOT NULL AS tem_paid_at,
            public.pedido__saldo_a_estornar(id)::numeric(12,2)::text AS saldo
       FROM public.marketplace_orders WHERE id = $1`,
    [id],
  );
  return rows[0];
}

/** O que o Financeiro lança para o pedido, por origem (só as saídas). */
async function saidasNoFinanceiro(c, id) {
  const { rows } = await c.query(
    `SELECT origem, sum(valor)::numeric(12,2)::text AS valor
       FROM public.fin__movimentos(NULL, NULL)
      WHERE pedido_id = $1 AND tipo = 'saida'
      GROUP BY origem ORDER BY origem`,
    [id],
  );
  return Object.fromEntries(rows.map((r) => [r.origem, r.valor]));
}

const resumoDoInicio = (d) => ({
  valor: Number(d.valor),
  pedidos: Number(d.pedidos),
  pedidos_em_duvida: Number(d.pedidos_em_duvida),
});

/** O cenário do defeito: R$ 40 por fora (saída parcial dos 7 dias) e os R$ 60 que faltam pelo Mercado Pago. */
async function devolucaoEmDuasPartes(c) {
  const id = await pedido(c);
  const emDuvida = await linhaEmDuvida(c, id, "40.00");
  const saida = await porForaAposEspera(c, id, emDuvida);
  assert.equal(saida.resultado, "registrado");
  assert.equal(saida.detalhe, "parcial", JSON.stringify(saida));
  assert.equal(Number(saida.ainda_a_devolver), 60);
  assert.equal((await estado(c, id)).saldo, "60.00");
  const resto = await linhaPedida(c, id, "60.00");
  const conclusao = await concluirPeloMp(c, resto);
  return { id, resto, conclusao };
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

const prosrc = async (c) =>
  (
    await c.query(
      "SELECT prosrc AS r FROM pg_proc WHERE oid = to_regprocedure($1)",
      [CONCLUIR],
    )
  ).rows[0]?.r;
const atributos = async (c) =>
  (
    await c.query(
      "SELECT (to_jsonb(p) - 'prosrc')::text AS r FROM pg_proc p WHERE p.oid = to_regprocedure($1)",
      [CONCLUIR],
    )
  ).rows[0]?.r;
const ficha57a = async (c) => (await c.query(lerConsulta(F57A))).rows;

/** Espera, por uma TERCEIRA conexão (fora de transação), até alguém do banco estar parado numa trava. */
async function esperarTrava(e) {
  for (let i = 0; i < 100; i++) {
    const { rows } = await e.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (rows[0].n > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail("a segunda conexão não chegou a esperar a trava");
}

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
          "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@estorno242.teste', $2)",
          [id, meta],
        );
      }
      await c.query(
        "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Admin de teste', 'admin') ON CONFLICT (id) DO UPDATE SET role = 'admin'",
        [ADMIN],
      );

      // ---- ANTES: a base vigente (o corpo da 20261270000000) --------------------------------------
      assert.equal(await prosrc(c), VIGENTE.corpo);
      const atributosAntes = await atributos(c);
      const f57Antes = await ficha57a(c);
      assert.ok(
        f57Antes.every((l) => l.ok === true),
        JSON.stringify(f57Antes),
      );
      await emTransacao(c, async () => {
        await consulta(c, B);
        await consulta(c, A, [CORPO_MD5]);
        const { id, conclusao } = await devolucaoEmDuasPartes(c);
        assert.equal(conclusao.payment_status, "pago");
        assert.deepEqual(await estado(c, id), {
          payment_status: "pago",
          valor_estornado: "60.00",
          tem_paid_at: true,
          saldo: "0.00",
        });
        assert.deepEqual(resumoDoInicio(await painel(c)), {
          valor: 0,
          pedidos: 0,
          pedidos_em_duvida: 1,
        });
        assert.deepEqual(await saidasNoFinanceiro(c, id), { estorno: "60.00" });
      });
      marcar(
        "controle anterior: por fora 40 + MP 60 deixa o pedido 'pago', saldo 0, 1 pedido para conferir e o Financeiro sem os 40",
      );

      // O pedido que JÁ ficou preso não é consertado pela migration (ela não grava dado).
      await emTransacao(c, async () => {
        const { id } = await devolucaoEmDuasPartes(c);
        await c.query(MIGRATION);
        assert.equal(await prosrc(c), NOVA.corpo);
        assert.equal((await estado(c, id)).payment_status, "pago");
        assert.equal(
          resumoDoInicio(await painel(c)).pedidos_em_duvida,
          1,
          "o pedido antigo continua para conferir",
        );
      });
      marcar(
        "dado existente: o pedido que já estava preso continua 'pago' depois da migration (sem backfill)",
      );

      // ---- PRÉ-VOO: recusa sem escrever ------------------------------------------------------------
      await emTransacao(c, async () => {
        await trocarCorpo(c, CONCLUIR);
        const alheio = await prosrc(c);
        for (const sql of [MIGRATION, ROLLBACK]) {
          await isolado(c, () =>
            assert.rejects(
              c.query(sql),
              /B1_BASELINE_DIVERGENT: (corpo vivo de concluir_estorno|concluir_estorno \(hash)/,
            ),
          );
          assert.equal(await prosrc(c), alheio);
        }
      });
      await emTransacao(c, async () => {
        await c.query(`GRANT EXECUTE ON FUNCTION ${CONCLUIR} TO authenticated`);
        await isolado(c, () =>
          assert.rejects(
            c.query(MIGRATION),
            /B1_BASELINE_DIVERGENT: ACL de concluir_estorno/,
          ),
        );
        assert.equal(await prosrc(c), VIGENTE.corpo);
      });
      marcar(
        "pré-voo: corpo desconhecido (migration e rollback) e ACL aberta recusam sem escrever",
      );

      // ---- A MIGRATION, duas vezes (reaplicável) ---------------------------------------------------
      await gravar(c, () => c.query(MIGRATION));
      assert.equal(await prosrc(c), NOVA.corpo);
      await gravar(c, () => c.query(MIGRATION));
      assert.equal(await prosrc(c), NOVA.corpo);
      assert.equal(
        (
          await c.query(
            "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
            [CONCLUIR],
          )
        ).rows[0].h,
        HASH_NOVO,
      );
      assert.equal(await atributos(c), atributosAntes);
      marcar(
        "migration reaplicada: corpo exato (md5), mesmo OID, dono, atributos e ACL",
      );

      await emTransacao(c, async () => {
        await consulta(c, A);
        await consulta(c, B, [CORPO_MD5]);
        await sabotar(
          c,
          "concluir_estorno aberto ao logado não passa por aplicado",
          A,
          `GRANT EXECUTE ON FUNCTION ${CONCLUIR} TO authenticated`,
          [item(A, "concluir_estorno: EXECUTE")],
        );
        await sabotar(
          c,
          "concluir_estorno com outro corpo não passa por aplicado",
          A,
          (x) => trocarCorpo(x, CONCLUIR),
          [CORPO_MD5],
        );
        await sabotar(
          c,
          "marca de por fora ausente não passa por aplicado",
          A,
          "ALTER TABLE public.order_refund_prova RENAME COLUMN por_fora_liberado_em TO por_fora_sabotada",
          [item(A, "order_refund_prova:")],
        );
      });
      assert.deepEqual(await ficha57a(c), f57Antes);
      marcar(
        "242a positiva, 242b negativa só no corpo; sabotagens; a 57a diz o mesmo antes e depois",
      );

      // ---- CENÁRIOS ------------------------------------------------------------------------------
      await emTransacao(c, async () => {
        const { id, conclusao } = await devolucaoEmDuasPartes(c);
        assert.equal(conclusao.payment_status, "estornado");
        assert.equal(Number(conclusao.valor_estornado), 60);
        assert.equal(conclusao.ja_concluida, false);
        assert.deepEqual(await estado(c, id), {
          payment_status: "estornado",
          valor_estornado: "60.00",
          tem_paid_at: true,
          saldo: "0.00",
        });
        assert.deepEqual(resumoDoInicio(await painel(c)), {
          valor: 0,
          pedidos: 0,
          pedidos_em_duvida: 0,
        });
        assert.deepEqual(await saidasNoFinanceiro(c, id), {
          estorno: "60.00",
          estorno_externo: "40.00",
        });
      });
      marcar(
        "o defeito: por fora 40 + MP 60 fecha o pedido (estornado, saldo 0, Início sem pendência, Financeiro com os 40 por fora)",
      );

      await emTransacao(c, async () => {
        const id = await pedido(c);
        const emDuvida = await linhaEmDuvida(c, id, "40.00");
        const resto = await linhaPedida(c, id, "60.00");
        assert.equal(
          (await concluirPeloMp(c, resto)).payment_status,
          "pago",
          "sem por fora, 60 de 100 é parcial",
        );
        const saida = await porForaAposEspera(c, id, emDuvida);
        assert.equal(saida.detalhe, "apos_espera", JSON.stringify(saida));
        assert.equal((await estado(c, id)).payment_status, "estornado");
      });
      marcar(
        "ordem inversa (MP 60 primeiro, por fora 40 depois): também termina estornado",
      );

      await emTransacao(c, async () => {
        const id = await pedido(c);
        const primeira = await linhaPedida(c, id, "60.00");
        assert.equal(
          (await concluirPeloMp(c, primeira)).payment_status,
          "pago",
        );
        const segunda = await linhaPedida(c, id, "40.00");
        const r = await concluirPeloMp(c, segunda);
        assert.equal(r.payment_status, "estornado");
        assert.equal(Number(r.valor_estornado), 100);
      });
      marcar(
        "caso normal sem por fora: 60 de 100 fica 'pago', 60 + 40 vira estornado (como antes)",
      );

      await emTransacao(c, async () => {
        const id = await pedido(c);
        const emDuvida = await linhaEmDuvida(c, id, "40.00");
        assert.equal(
          (await porForaAposEspera(c, id, emDuvida)).detalhe,
          "parcial",
        );
        const parte = await linhaPedida(c, id, "30.00");
        assert.equal((await concluirPeloMp(c, parte)).payment_status, "pago");
        assert.deepEqual(await estado(c, id), {
          payment_status: "pago",
          valor_estornado: "30.00",
          tem_paid_at: true,
          saldo: "30.00",
        });
      });
      marcar(
        "por fora 40 + MP 30 não cobre 100: o pedido continua 'pago' com R$ 30 a devolver",
      );

      await emTransacao(c, async () => {
        const id = await pedido(c);
        const substituida = await linhaEmDuvida(c, id, "40.00");
        await c.query(
          `INSERT INTO public.order_refund_prova (refund_id, substituida_por_manual_em, por_fora_liberado_em)
           VALUES ($1, now(), now())`,
          [substituida],
        );
        const resto = await linhaPedida(c, id, "60.00");
        assert.equal((await concluirPeloMp(c, resto)).payment_status, "pago");
      });
      marcar(
        "linha com a marca de substituída não conta como por fora (a do saldo também não)",
      );

      await emTransacao(c, async () => {
        const { id, resto } = await devolucaoEmDuasPartes(c);
        const de_novo = await concluirPeloMp(c, resto);
        assert.equal(de_novo.ja_concluida, true);
        assert.equal(de_novo.payment_status, "estornado");
        assert.equal((await estado(c, id)).valor_estornado, "60.00");
        const alem = await linhaPedida(c, id, "60.00");
        await isolado(c, () =>
          assert.rejects(concluirPeloMp(c, alem), /estorno_acima_do_total/),
        );
        assert.equal((await estado(c, id)).valor_estornado, "60.00");
      });
      marcar(
        "reentrega não soma de novo, e o teto M3 segue recusando o que passaria do total",
      );

      // ---- MUTANTES (o corpo novo com UMA linha trocada; desfeito no fim do caso) --------------------
      await emTransacao(c, async () => {
        await c.query(MUTANTE_SEM_POR_FORA);
        const { id } = await devolucaoEmDuasPartes(c);
        assert.equal(
          (await estado(c, id)).payment_status,
          "pago",
          "o mutante sem o por fora tinha de devolver o defeito",
        );
      });
      marcar(
        "mutante sem o por fora: o pedido volta a ficar 'pago' (o cenário do defeito o mata)",
      );
      await emTransacao(c, async () => {
        await c.query(MUTANTE_CONTA_SUBSTITUIDA);
        const id = await pedido(c);
        const substituida = await linhaEmDuvida(c, id, "40.00");
        await c.query(
          `INSERT INTO public.order_refund_prova (refund_id, substituida_por_manual_em, por_fora_liberado_em)
           VALUES ($1, now(), now())`,
          [substituida],
        );
        const resto = await linhaPedida(c, id, "60.00");
        assert.equal(
          (await concluirPeloMp(c, resto)).payment_status,
          "estornado",
          "o mutante que conta a substituída tinha de fechar o pedido",
        );
      });
      marcar(
        "mutante que conta a linha substituída: fecharia o pedido com R$ 40 em aberto (o cenário da marca o mata)",
      );

      // ---- CORRIDA: duas conexões reais, nas duas ordens --------------------------------------------
      await usar(base, async (d) => {
        await usar(base, async (e) => {
          // (1) A saída dos 7 dias segura as linhas; a conclusão do MP espera e lê a marca gravada.
          const um = await gravar(c, async () => {
            const id = await pedido(c);
            return {
              id,
              emDuvida: await linhaEmDuvida(c, id, "40.00"),
              resto: await linhaPedida(c, id, "60.00"),
            };
          });
          await d.query("BEGIN");
          const saida = await porForaAposEspera(d, um.id, um.emDuvida);
          assert.equal(saida.detalhe, "parcial");
          const conclusao = gravar(c, () => concluirPeloMp(c, um.resto));
          await esperarTrava(e);
          await d.query("COMMIT");
          assert.equal((await conclusao).payment_status, "estornado");
          assert.equal((await estado(c, um.id)).payment_status, "estornado");

          // (2) A conclusão do MP segura a linha; a saída dos 7 dias espera e vê o que o MP já devolveu.
          const dois = await gravar(c, async () => {
            const id = await pedido(c);
            return {
              id,
              emDuvida: await linhaEmDuvida(c, id, "40.00"),
              resto: await linhaPedida(c, id, "60.00"),
            };
          });
          await c.query("BEGIN");
          assert.equal(
            (await concluirPeloMp(c, dois.resto)).payment_status,
            "pago",
          );
          const saidaDepois = gravar(d, () =>
            porForaAposEspera(d, dois.id, dois.emDuvida),
          );
          await esperarTrava(e);
          await c.query("COMMIT");
          assert.equal((await saidaDepois).detalhe, "apos_espera");
          assert.equal((await estado(c, dois.id)).payment_status, "estornado");
        });
      });
      marcar(
        "corrida (duas conexões, nas duas ordens): saída dos 7 dias e conclusão do MP se enfileiram e o pedido termina estornado",
      );

      // ---- ROLLBACK, duas vezes ---------------------------------------------------------------------
      await gravar(c, () => c.query(ROLLBACK));
      await gravar(c, () => c.query(ROLLBACK));
      assert.equal(await prosrc(c), VIGENTE.corpo);
      assert.equal(await atributos(c), atributosAntes);
      await emTransacao(c, async () => {
        await consulta(c, B);
        await consulta(c, A, [CORPO_MD5]);
        const { id } = await devolucaoEmDuasPartes(c);
        assert.equal((await estado(c, id)).payment_status, "pago");
      });
      assert.deepEqual(await ficha57a(c), f57Antes);
      marcar(
        "rollback (2x): corpo da 20261270000000 byte a byte, mesmos atributos, o defeito volta, 242b e 57a positivas",
      );

      // ---- ATÔMICA: conferência sabotada derruba a migration inteira ---------------------------------
      const conferencia =
        "IF v_hash IS DISTINCT FROM 'ff42082a1fafa3fbaa7cb618530f5c55' THEN";
      assert.equal(MIGRATION.split(conferencia).length - 1, 1);
      await emTransacao(c, async () => {
        await isolado(c, () =>
          assert.rejects(
            c.query(
              MIGRATION.replace(
                conferencia,
                "IF v_hash IS DISTINCT FROM 'sabotada' THEN",
              ),
            ),
            /conferencia 20261689: corpo vivo de concluir_estorno/,
          ),
        );
        assert.equal(await prosrc(c), VIGENTE.corpo);
      });
      marcar(
        "conferência sabotada: a migration inteira cai e o corpo fica o vigente",
      );

      // Reaplicar depois do rollback volta ao estado aplicado.
      await gravar(c, () => c.query(MIGRATION));
      assert.equal(await prosrc(c), NOVA.corpo);
      await emTransacao(c, () => consulta(c, A));
      marcar("reaplicar depois do rollback: 242a positiva de novo");
    });
  },
);
