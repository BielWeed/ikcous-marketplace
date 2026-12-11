"use strict";

/**
 * PROVA VIVA da migration 20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql
 * (dinheiro): "Desfazer recebimento" (`public.registrar_pagamento_recebido(id, false)`) RECUSA
 * com ERRCODE = '22023' e frase clara em português quando o pedido é em dinheiro
 * (`payment_method = 'cash'`), está `recebido_na_entrega`, e `pagamento_recebido_em` cai dentro
 * de uma SESSÃO DE CAIXA JÁ FECHADA (mesma conta de sistema da gaveta e mesma janela inclusiva
 * `[aberto_em, fechado_em]` usadas por `fin__caixa_calculo`) — contra o Postgres EFÊMERO com as
 * migrations aplicadas do zero.
 *
 *   (0) fixtures: admin atual, admin rebaixado, cliente, produto e contas com saldo inicial antigo.
 *   (1) catálogo, ACL e consultas de publicação: hash desta migration, atributos, ACL intacta;
 *       265a POSITIVA (6 linhas, rol=ok), 265b NEGATIVA só no corpo, 46a e 8e POSITIVAS com esta no ar.
 *   (2) CAMINHO FELIZ com caixa fechado (recusa): venda em dinheiro no meio da janela, na borda
 *       exata `= aberto_em` e na borda exata `= fechado_em` -> recusa 22023 com a frase exata, e
 *       NADA muda (pedido, histórico, Financeiro, fin__caixa_calculo).
 *   (3) FORA DA SESSÃO FECHADA (permite): antes de `aberto_em`, depois de `fechado_em`, entre duas
 *       sessões fechadas, dentro de sessão ABERTA, sem nenhuma sessão e dado legado com
 *       `pagamento_recebido_em IS NULL` -> permite desfazer e re-marcar.
 *   (4) OUTRAS FORMAS E OUTRA CONTA (permite): `pix` e `card` na entrega dentro de sessão fechada
 *       da gaveta permitem desfazer; sessão fechada em outra conta (Banco) não bloqueia `cash`.
 *   (5) O QUE NÃO MUDA: `p_recebido = true` já recebido e `p_recebido = false` quando
 *       `payment_status IS NULL` dentro de caixa fechado devolvem `ja_estava = true` (não recusam);
 *       precedência das recusas preservada (anon, cliente, rebaixado, NULL 22004, inexistente,
 *       cancelado, online, e devolução viva ANTES de caixa fechado).
 *   (6) CONCORRÊNCIA REAL com duas conexões e COMMIT, nos DOIS sentidos com `fin_caixa_fechar_sessao`:
 *       (a) fechamento pega `FOR UPDATE` primeiro -> desfazer espera no `FOR SHARE` e RECUSA 22023;
 *       (b) desfazer pega `FOR SHARE` primeiro -> fechamento espera no `FOR UPDATE`, não conta a venda
 *           e fecha com diferença 0. Nunca quebra fantasma nem divergência com `fin__caixa_calculo`.
 *   (7) MIGRATION: reaplicar 2x e CRLF idempotente; pré-voo recusa divergência sem escrever;
 *       rollback devolve o corpo da 20261243000000 byte a byte (hash 88270bb1e228c90be73acca03a3cee4e),
 *       é idempotente, recusa redefinição posterior, 265b POSITIVA / 265a NEGATIVA, aplicar -> desfazer
 *       -> aplicar volta idêntico; CONTROLE no corpo da 20261243000000 prova que o defeito existe
 *       (desfazer passa e faz `fin__caixa_calculo` divergir do fechamento).
 *   (8) MUTANTES: cada peça da checagem/trava tirada ou trocada mata a prova certa.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/desfazer-recebimento-de-caixa-fechado-viva.cjs
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * Os únicos arquivos lidos são migrations e consultas deste repositório, por nome fixo. */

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
const CONF = require("../../scripts/publicacao/conferir-banco.cjs");

const RAIZ = path.join(__dirname, "..", "..");
const PASTA = path.join(RAIZ, "supabase", "migrations");
const CONSULTAS = path.join(RAIZ, "scripts", "publicacao", "consultas");

const NOME = "20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql";
const NOME_43 = "20261243000000_desfazer_recebimento_recusa_com_devolucao.sql";
const ler = (caminho) => fs.readFileSync(caminho, "utf8").replace(/\r/g, "");

const SQL_MIGRATION = ler(path.join(PASTA, NOME));
const SQL_ROLLBACK = ler(path.join(PASTA, `rollback-manual-${NOME}`));
const SQL_43 = ler(path.join(PASTA, NOME_43));
const SQL_RB_43 = ler(path.join(PASTA, `rollback-manual-${NOME_43}`));

const C265A = "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado";
const C265B = "265b-antes-desfazer-recebimento-de-caixa-fechado-base-vigente";
const C46A = "46a-conferir-desfazer-recebimento-aplicado";
const C8E = "8e-conferir-92-a-202-aplicado";
const SQL_265A = ler(path.join(CONSULTAS, `${C265A}.sql`));
const SQL_265B = ler(path.join(CONSULTAS, `${C265B}.sql`));
const SQL_46A = ler(path.join(CONSULTAS, `${C46A}.sql`));
const SQL_8E = ler(path.join(CONSULTAS, `${C8E}.sql`));

const FN = "public.registrar_pagamento_recebido(uuid, boolean)";
const HASH_43 = "88270bb1e228c90be73acca03a3cee4e";
const MSG_CAIXA_FECHADO =
  "Este recebimento em dinheiro já entrou em um caixa fechado e não pode ser desfeito. Para acertar o valor, registre uma devolução ou um lançamento de ajuste no Financeiro.";
const MSG_DEVOLUCAO =
  "Este pedido tem devolução em andamento ou concluída. O recebimento só pode ser desfeito se a devolução for recusada, cancelada ou reprovada na inspeção; devolução concluída não permite desfazer.";

const CAIXA = "f1000000-0000-4000-8000-000000000001";
const BANCO = "f1000000-0000-4000-8000-000000000002";

const md5 = (s) => crypto.createHash("md5").update(s, "utf8").digest("hex");

const CAB_FN =
  "CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(";
const INI_FN = SQL_MIGRATION.indexOf(CAB_FN);
const FIM_FN = SQL_MIGRATION.indexOf("$$;", INI_FN) + "$$;".length;
const SQL_FUNCAO = SQL_MIGRATION.slice(INI_FN, FIM_FN);
assert.ok(INI_FN > 0 && FIM_FN > INI_FN, "bloco da função não achado");
const HASH_DESTA = md5(
  SQL_FUNCAO.slice(
    SQL_FUNCAO.indexOf("AS $$") + "AS $$".length,
    SQL_FUNCAO.lastIndexOf("$$;"),
  ),
);

const U_ADMIN = "d7130000-0000-4000-8000-000000000001";
const U_REB = "d7130000-0000-4000-8000-000000000002";
const U_CLIENTE = "d7130000-0000-4000-8000-000000000003";
const P_SIMPLES = "d713aaaa-0000-4000-8000-000000000001";

const claims = (uid, papel) =>
  JSON.stringify({
    sub: uid,
    role: "authenticated",
    app_metadata: papel ? { role: papel } : {},
  });

const QUEM = new Map(
  Object.entries({
    anon: { papel: "anon", uid: "", jwt: "" },
    cliente: {
      papel: "authenticated",
      uid: U_CLIENTE,
      jwt: claims(U_CLIENTE, null),
    },
    reb: { papel: "authenticated", uid: U_REB, jwt: claims(U_REB, "admin") },
    admin: {
      papel: "authenticated",
      uid: U_ADMIN,
      jwt: claims(U_ADMIN, "admin"),
    },
  }),
);

// ---------------------------------------------------------------- utilitários

const num = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);

async function como(c, quem, sql, params = []) {
  const q = QUEM.get(quem);
  await c.query("SAVEPOINT sp_como");
  try {
    await c.query(`SET LOCAL ROLE ${q.papel}`);
    await c.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [q.uid, q.jwt],
    );
    const r = await c.query(sql, params);
    await c.query("RESET ROLE");
    await c.query("RELEASE SAVEPOINT sp_como");
    return { ok: true, rows: r.rows };
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT sp_como");
    await c.query("RESET ROLE");
    await c.query("RELEASE SAVEPOINT sp_como");
    return { ok: false, code: e.code, message: e.message };
  }
}

async function emTx(c, corpo, { commit = false } = {}) {
  await c.query("BEGIN");
  try {
    const r = await corpo();
    await c.query(commit ? "COMMIT" : "ROLLBACK");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  }
}

const registrar = (c, quem, id, recebido) =>
  como(
    c,
    quem,
    "SELECT public.registrar_pagamento_recebido($1::uuid, $2::boolean) AS r",
    [id, recebido],
  );

async function abrirCaixa(c, valor = 100, contaId = CAIXA) {
  await c.query(
    "UPDATE public.fin_contas SET saldo_inicial = $2 WHERE id = $1",
    [contaId, valor],
  );
  const r = await como(
    c,
    "admin",
    "SELECT public.fin_caixa_abrir($1::numeric, $2::uuid) AS r",
    [valor, contaId],
  );
  assert.ok(r.ok, `fin_caixa_abrir falhou: ${r.message}`);
  return r.rows[0].r.id;
}

async function fecharCaixa(c, sessaoId, valorContado) {
  const r = await como(
    c,
    "admin",
    "SELECT public.fin_caixa_fechar_sessao($1::uuid, $2::numeric, NULL) AS r",
    [sessaoId, valorContado],
  );
  assert.ok(r.ok, `fin_caixa_fechar_sessao falhou: ${r.message}`);
  return r.rows[0].r;
}

async function calculoCaixa(c, sessaoId) {
  const r = await c.query("SELECT public.fin__caixa_calculo($1::uuid) AS r", [
    sessaoId,
  ]);
  return r.rows[0].r;
}

async function vender(c, o = {}) {
  const r = await como(
    c,
    "admin",
    "SELECT public.registrar_venda_presencial($1::jsonb, $2, $3::uuid, NULL, NULL, 0::numeric, NULL, NULL) AS r",
    [
      JSON.stringify([
        { product_id: P_SIMPLES, variant_id: null, quantity: o.qtd || 2 },
      ]),
      o.pagamento || "cash",
      o.cliente === undefined ? U_CLIENTE : o.cliente,
    ],
  );
  assert.ok(r.ok, `registrar_venda_presencial falhou: ${r.message}`);
  return r.rows[0].r.order.id;
}

async function foto(c, id) {
  return (
    await c.query(
      `SELECT md5(concat_ws('|',
         (SELECT o::text FROM public.marketplace_orders o WHERE o.id = $1),
         (SELECT COALESCE(string_agg(h::text, ';' ORDER BY h.id), '') FROM public.marketplace_order_payment_history h WHERE h.order_id = $1),
         (SELECT COALESCE(string_agg(s::text, ';' ORDER BY s.id), '') FROM public.fin_caixa_sessoes s),
         (SELECT COALESCE(string_agg(l::text, ';' ORDER BY l.id), '') FROM public.fin_lancamentos l))) AS h`,
      [id],
    )
  ).rows[0].h;
}

const pedido = async (c, id) =>
  (await c.query("SELECT * FROM public.marketplace_orders WHERE id = $1", [id]))
    .rows[0];

async function devolucao(c, id, status) {
  const item = (
    await c.query(
      "SELECT id FROM public.marketplace_order_items WHERE order_id = $1 LIMIT 1",
      [id],
    )
  ).rows[0].id;
  const d = crypto.randomUUID();
  await c.query(
    `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade,
        metodo_retorno, status, valor_itens, prazo_ate, politica)
     VALUES ($1, $2, $3, $4, 'arrependimento', 'desisti', 'reembolso', 'local',
             'entrega_na_loja', $5, 30, current_date + 7, '{}'::jsonb)`,
    [d, `CXF-${d.slice(0, 8)}`, id, U_CLIENTE, status],
  );
  await c.query(
    `INSERT INTO public.devolucao_itens (devolucao_id, order_item_id, product_id, product_name, quantidade, valor_unitario)
     VALUES ($1, $2, $3, 'Item', 1, 15)`,
    [d, item, P_SIMPLES],
  );
  return d;
}

async function defDaFuncao(c) {
  const r = await c.query(
    `SELECT replace(pg_get_functiondef(oid), E'\\r', '') AS def, proacl::text AS acl,
            obj_description(oid, 'pg_proc') AS comentario, prosecdef, proconfig::text AS cfg,
            md5(replace(prosrc, E'\\r', '')) AS hash
       FROM pg_proc WHERE oid = to_regprocedure($1)`,
    [FN],
  );
  return r.rows[0] || null;
}

async function impressaoOutrasFuncoes(c) {
  return (
    await c.query(
      `SELECT count(*)::int AS n,
              md5(string_agg(p.oid::regprocedure::text || '|' || md5(pg_get_functiondef(p.oid))
                  || '|' || coalesce(p.proacl::text, '') || '|' || coalesce(obj_description(p.oid, 'pg_proc'), ''),
                  E'\\n' ORDER BY p.oid::regprocedure::text)) AS h
         FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'registrar_pagamento_recebido'`,
    )
  ).rows[0];
}

async function tentarSql(c, sql) {
  await c.query("SAVEPOINT sp_sql");
  try {
    await c.query(sql);
    await c.query("RELEASE SAVEPOINT sp_sql");
    return { ok: true };
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT sp_sql");
    await c.query("RELEASE SAVEPOINT sp_sql");
    return { ok: false, code: e.code, message: e.message };
  }
}

async function novoCliente() {
  const cl = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await cl.connect();
  return cl;
}

async function esperarEspera(monitor, pid, ms = 15000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    const r = await monitor.query(
      "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
      [pid],
    );
    if (r.rows[0]?.wait_event_type === "Lock") return;
    await new Promise((res) => setTimeout(res, 50));
  }
  // AssertionError, não Error: no mutante sem a trava é ESTA a falha esperada.
  assert.fail(`a conexão ${pid} não ficou parada numa trava (Lock)`);
}

async function checarConsulta(c, nome, sql, positivaEsperada) {
  assert.equal(CONF.contarStatements(sql), 1, `${nome}: 1 statement`);
  const rows = (await c.query(sql)).rows;
  const rol = new Map(Object.entries(CONF.ROL_FECHADO_POR_CONSULTA)).get(nome);
  assert.ok(rol, `${nome}: rol fechado ausente em conferir-banco.cjs`);
  assert.equal(
    CONF.estruturaDoRolFechado(rows, rol),
    null,
    `${nome}: rol fechado divergente`,
  );
  const reprovadas = rows.filter((r) => r.ok !== true).map((r) => r.item);
  if (positivaEsperada) {
    assert.deepEqual(reprovadas, [], `${nome}: esperava positiva`);
  } else {
    assert.ok(reprovadas.length > 0, `${nome}: esperava negativa`);
  }
  return reprovadas;
}

// ---------------------------------------------------------------- as provas

const PROVAS = [];
const prova = (nome, corpo) => PROVAS.push({ nome, corpo });

prova("(0) fixtures", async (c) => {
  await c.query(
    "GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role",
  );
  await c.query(
    "GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role",
  );
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
       ($1::uuid, 'admin@caixafechado.teste', '{"role":"admin"}'::jsonb),
       ($2::uuid, 'reb@caixafechado.teste', '{"role":"admin"}'::jsonb),
       ($3::uuid, 'cliente@caixafechado.teste', '{}'::jsonb)`,
    [U_ADMIN, U_REB, U_CLIENTE],
  );
  await c.query(
    `INSERT INTO public.profiles (id, full_name, role) VALUES
       ($1, 'Admin Caixa Fechado', 'admin'),
       ($2, 'Reb Caixa Fechado', 'admin'),
       ($3, 'Cliente Caixa Fechado', 'customer')`,
    [U_ADMIN, U_REB, U_CLIENTE],
  );
  await c.query(
    `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo)
     VALUES ($1, 'Produto caixa fechado', 15, 1000, true, 5)`,
    [P_SIMPLES],
  );
  await c.query(
    `UPDATE public.fin_contas
        SET saldo_inicial = CASE WHEN id = $2 THEN 1000 ELSE 0 END,
            saldo_inicial_em = public.fin__hoje() - 30
      WHERE id = ANY ($1::uuid[])`,
    [[CAIXA, BANCO], BANCO],
  );
  await c.query("BEGIN");
  await c.query(
    "SELECT set_config('request.jwt.claims', $1, true), set_config('app.rpc.user_id', $2, true)",
    [claims(U_ADMIN, "admin"), U_ADMIN],
  );
  await c.query("UPDATE public.profiles SET role = 'customer' WHERE id = $1", [
    U_REB,
  ]);
  await c.query("COMMIT");
});

prova(
  "(1) catálogo, ACL e consultas 265a/265b/46a/8e: corpo desta migration no ar",
  async (c) => {
    const d = await defDaFuncao(c);
    assert.ok(d, "a função não existe");
    assert.equal(
      d.hash,
      HASH_DESTA,
      "o corpo vivo não é o do arquivo da migration 20261713000000",
    );
    assert.equal(d.prosecdef, true);
    assert.equal(d.cfg, "{search_path=public}");
    const r = await c.query(
      `SELECT has_function_privilege('anon', oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', oid, 'EXECUTE') AS auth,
              has_function_privilege('service_role', oid, 'EXECUTE') AS service,
              EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                       WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS publico,
              pg_get_function_result(oid) AS ret
         FROM pg_proc WHERE oid = to_regprocedure($1)`,
      [FN],
    );
    assert.deepEqual(r.rows[0], {
      anon: false,
      auth: true,
      service: true,
      publico: false,
      ret: "jsonb",
    });

    await checarConsulta(c, C265A, SQL_265A, true);
    const repB = await checarConsulta(c, C265B, SQL_265B, false);
    assert.deepEqual(repB, [
      "registrar_pagamento_recebido: corpo e o vigente da 20261243000000, sem a recusa de caixa fechado (md5)",
    ]);
    await checarConsulta(c, C46A, SQL_46A, true);
    await checarConsulta(c, C8E, SQL_8E, true);
  },
);

async function recusaDentroDoCaixaFechado(c) {
  await emTx(c, async () => {
    const s = await abrirCaixa(c, 100);
    const idMeio = await vender(c, { pagamento: "cash" });
    const idInicio = await vender(c, { pagamento: "cash" });
    const idFim = await vender(c, { pagamento: "cash" });

    // Fecha o caixa com as 3 vendas (100 + 3 * 30 = 190).
    const fech = await fecharCaixa(c, s, 190);
    assert.equal(num(fech.diferenca), 0, "fechamento inicial sem diferença");

    // Ajusta a janela fechada para [t0, t2] e posiciona as 3 vendas no início exato, meio e fim exato.
    await c.query(
      `UPDATE public.fin_caixa_sessoes
          SET aberto_em = now() - interval '2 hours',
              fechado_em = now() - interval '1 hour'
        WHERE id = $1`,
      [s],
    );
    await c.query(
      `UPDATE public.marketplace_orders
          SET pagamento_recebido_em = CASE id
                WHEN $1 THEN (SELECT aberto_em FROM public.fin_caixa_sessoes WHERE id = $4)
                WHEN $2 THEN (SELECT aberto_em + interval '30 minutes' FROM public.fin_caixa_sessoes WHERE id = $4)
                WHEN $3 THEN (SELECT fechado_em FROM public.fin_caixa_sessoes WHERE id = $4)
              END
        WHERE id IN ($1, $2, $3)`,
      [idInicio, idMeio, idFim, s],
    );

    const calcAntes = await calculoCaixa(c, s);
    assert.equal(
      num(calcAntes.vendas_dinheiro),
      90,
      "as 3 vendas entram em fin__caixa_calculo",
    );
    assert.equal(num(calcAntes.esperado), 190);

    for (const [rotulo, id] of [
      ["borda exata aberto_em", idInicio],
      ["meio da sessão fechada", idMeio],
      ["borda exata fechado_em", idFim],
    ]) {
      const f0 = await foto(c, id);
      const r = await registrar(c, "admin", id, false);
      assert.equal(r.ok, false, `${rotulo}: devia recusar`);
      assert.equal(
        r.code,
        "22023",
        `${rotulo}: ERRCODE devia ser 22023 (veio ${r.code})`,
      );
      assert.equal(
        r.message,
        MSG_CAIXA_FECHADO,
        `${rotulo}: mensagem divergente`,
      );
      assert.equal(
        await foto(c, id),
        f0,
        `${rotulo}: alterou dados ao recusar`,
      );
      assert.equal((await pedido(c, id)).payment_status, "recebido_na_entrega");
    }

    assert.deepEqual(
      await calculoCaixa(c, s),
      calcAntes,
      "fin__caixa_calculo não mudou após recusas",
    );
  });
}
prova(
  "(2) dinheiro dentro de sessão de caixa fechada (meio e bordas aberto_em/fechado_em): recusa 22023 sem tocar dados",
  recusaDentroDoCaixaFechado,
);

async function permiteForaDaSessaoFechada(c) {
  await emTx(c, async () => {
    // (a) sem nenhuma sessão de caixa
    const idSemSessao = await vender(c, { pagamento: "cash" });
    let r = await registrar(c, "admin", idSemSessao, false);
    assert.ok(r.ok, `sem sessão falhou: ${r.message}`);
    assert.equal(r.rows[0].r.payment_status, null);
    assert.equal(r.rows[0].r.ja_estava, false);

    // (b) duas sessões fechadas: [t-5h, t-4h] e [t-2h, t-1h]
    const s1 = await abrirCaixa(c, 100);
    await fecharCaixa(c, s1, 100);
    await c.query(
      "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '5 hours', fechado_em = now() - interval '4 hours' WHERE id = $1",
      [s1],
    );
    const s2 = await abrirCaixa(c, 100);
    await fecharCaixa(c, s2, 100);
    await c.query(
      "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '2 hours', fechado_em = now() - interval '1 hour' WHERE id = $1",
      [s2],
    );

    // Antes da primeira, entre as duas, depois da última
    for (const [rotulo, desloc] of [
      ["1 segundo antes de aberto_em", "5 hours 1 second"],
      ["entre duas sessões fechadas", "3 hours"],
      ["1 segundo depois de fechado_em", "59 minutes 59 seconds"],
    ]) {
      const id = await vender(c, { pagamento: "cash" });
      await c.query(
        `UPDATE public.marketplace_orders
            SET pagamento_recebido_em = now() - $2::interval
          WHERE id = $1`,
        [id, desloc],
      );
      r = await registrar(c, "admin", id, false);
      assert.ok(r.ok, `${rotulo}: devia permitir desfazer (${r.message})`);
      assert.equal(r.rows[0].r.payment_status, null);
      assert.equal(r.rows[0].r.ja_estava, false);
    }

    // (c) dentro de sessão ABERTA
    const sAberta = await abrirCaixa(c, 100);
    await c.query(
      "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '10 minutes' WHERE id = $1",
      [sAberta],
    );
    const idAberta = await vender(c, { pagamento: "cash" });
    assert.equal(num((await calculoCaixa(c, sAberta)).vendas_dinheiro), 30);
    r = await registrar(c, "admin", idAberta, false);
    assert.ok(r.ok, `sessão aberta devia permitir desfazer: ${r.message}`);
    assert.equal(r.rows[0].r.payment_status, null);
    assert.equal(num((await calculoCaixa(c, sAberta)).vendas_dinheiro), 0);

    // Re-marcar recebido na sessão aberta continua funcionando
    r = await registrar(c, "admin", idAberta, true);
    assert.ok(r.ok, `re-marcar falhou: ${r.message}`);
    assert.equal(r.rows[0].r.payment_status, "recebido_na_entrega");

    // (d) dado legado com payment_status = 'recebido_na_entrega' e pagamento_recebido_em IS NULL
    const idLegado = await vender(c, { pagamento: "cash" });
    await c.query(
      "UPDATE public.marketplace_orders SET pagamento_recebido_em = NULL WHERE id = $1",
      [idLegado],
    );
    r = await registrar(c, "admin", idLegado, false);
    assert.ok(r.ok, `legado sem data devia permitir desfazer: ${r.message}`);
    assert.equal(r.rows[0].r.payment_status, null);
  });
}
prova(
  "(3) dinheiro fora de sessão fechada (antes, depois, entre duas, em sessão aberta, sem sessão, sem data): permite desfazer",
  permiteForaDaSessaoFechada,
);

async function permiteOutrasFormasEOutraConta(c) {
  await emTx(c, async () => {
    const sCaixa = await abrirCaixa(c, 100, CAIXA);
    const idPix = await vender(c, { pagamento: "pix" });
    const idCard = await vender(c, { pagamento: "card" });
    await fecharCaixa(c, sCaixa, 100);
    await c.query(
      "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '2 hours', fechado_em = now() - interval '1 hour' WHERE id = $1",
      [sCaixa],
    );
    await c.query(
      "UPDATE public.marketplace_orders SET pagamento_recebido_em = now() - interval '90 minutes' WHERE id IN ($1, $2)",
      [idPix, idCard],
    );

    for (const [forma, id] of [
      ["pix", idPix],
      ["card", idCard],
    ]) {
      const r = await registrar(c, "admin", id, false);
      assert.ok(
        r.ok,
        `${forma} em caixa fechado devia permitir desfazer: ${r.message}`,
      );
      assert.equal(r.rows[0].r.payment_status, null);
    }

    // Sessão fechada em OUTRA conta (Banco) não bloqueia venda em dinheiro fora da gaveta
    const idCash = await vender(c, { pagamento: "cash" });
    await c.query(
      "UPDATE public.marketplace_orders SET pagamento_recebido_em = now() - interval '30 minutes' WHERE id = $1",
      [idCash],
    );
    await c.query(
      `INSERT INTO public.fin_caixa_sessoes
         (conta_id, status, aberto_em, fechado_em, valor_abertura, valor_esperado, valor_contado, diferenca)
       VALUES ($1, 'fechado', now() - interval '45 minutes', now() - interval '15 minutes', 0, 0, 0, 0)`,
      [BANCO],
    );
    const rCash = await registrar(c, "admin", idCash, false);
    assert.ok(
      rCash.ok,
      `sessão fechada em outra conta não devia bloquear cash: ${rCash.message}`,
    );
    assert.equal(rCash.rows[0].r.payment_status, null);
  });
}
prova(
  "(4) pix/card na entrega em caixa fechado e sessão fechada em outra conta: permitem desfazer",
  permiteOutrasFormasEOutraConta,
);

async function oQueNaoMuda(c) {
  await emTx(c, async () => {
    const s = await abrirCaixa(c, 100);
    const id = await vender(c, { pagamento: "cash" });
    await fecharCaixa(c, s, 130);
    await c.query(
      "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '2 hours', fechado_em = now() - interval '1 hour' WHERE id = $1",
      [s],
    );
    await c.query(
      "UPDATE public.marketplace_orders SET pagamento_recebido_em = now() - interval '90 minutes' WHERE id = $1",
      [id],
    );

    // "Recebi" em pedido já recebido dentro do caixa fechado -> ja_estava = true (não recusa)
    let r = await registrar(c, "admin", id, true);
    assert.ok(r.ok, `recebi repetido falhou: ${r.message}`);
    assert.equal(r.rows[0].r.ja_estava, true);

    // Desfazer em pedido que NÃO está recebido_na_entrega (mesmo com pagamento_recebido_em dentro de caixa fechado) -> ja_estava = true
    const idSemPg = await vender(c, { pagamento: "cash" });
    await c.query(
      "UPDATE public.marketplace_orders SET payment_status = NULL, pagamento_recebido_em = now() - interval '90 minutes' WHERE id = $1",
      [idSemPg],
    );
    r = await registrar(c, "admin", idSemPg, false);
    assert.ok(r.ok, `desfazer no-op falhou: ${r.message}`);
    assert.equal(r.rows[0].r.ja_estava, true);

    // Precedência de recusas: quem não é admin ou passa NULL nunca chega no erro de caixa fechado
    for (const quem of ["anon", "cliente", "reb"]) {
      r = await registrar(c, quem, id, false);
      assert.equal(r.ok, false, `${quem} devia ser recusado`);
      assert.notEqual(
        r.code,
        "22023",
        `${quem} não deve aprender do caixa fechado`,
      );
    }
    r = await registrar(c, "admin", id, null);
    assert.equal(r.ok, false);
    assert.equal(r.code, "22004");

    // Devolução viva continua tendo precedência sobre caixa fechado
    await devolucao(c, id, "solicitada");
    r = await registrar(c, "admin", id, false);
    assert.equal(r.ok, false);
    assert.equal(r.code, "P0001");
    assert.equal(r.message, MSG_DEVOLUCAO);
  });
}
prova(
  "(5) no-ops (ja_estava) e precedência das recusas (não-admin, NULL 22004, devolução viva antes de caixa fechado) intactos",
  oQueNaoMuda,
);

async function corrida(c) {
  // Sentido A: fechamento trava a sessão (FOR UPDATE) e conta a venda; desfazer chega em paralelo ->
  // desfazer ESPERA o commit do fechamento e RECUSA com 22023.
  const montarAbertoComVenda = async () => {
    const idSessao = await emTx(
      c,
      async () => {
        const s = await abrirCaixa(c, 100);
        await c.query(
          "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '5 minutes' WHERE id = $1",
          [s],
        );
        return s;
      },
      { commit: true },
    );
    const idPedido = await emTx(c, () => vender(c, { pagamento: "cash" }), {
      commit: true,
    });
    return { idSessao, idPedido };
  };

  const limparCorrida = async (idSessao, idPedido) => {
    await c.query(
      "DELETE FROM public.fin_lancamentos WHERE caixa_sessao_id = $1",
      [idSessao],
    );
    await c.query("DELETE FROM public.fin_caixa_sessoes WHERE id = $1", [
      idSessao,
    ]);
    await c.query(
      "DELETE FROM public.marketplace_order_payment_history WHERE order_id = $1",
      [idPedido],
    );
    await c.query(
      "DELETE FROM public.marketplace_order_history WHERE order_id = $1",
      [idPedido],
    );
    await c.query(
      "DELETE FROM public.marketplace_order_items WHERE order_id = $1",
      [idPedido],
    );
    await c.query("DELETE FROM public.marketplace_orders WHERE id = $1", [
      idPedido,
    ]);
  };

  // --- Sentido A ---
  {
    const { idSessao, idPedido } = await montarAbertoComVenda();
    const a = await novoCliente();
    const b = await novoCliente();
    try {
      const pidB = (await b.query("SELECT pg_backend_pid() AS p")).rows[0].p;
      await a.query("BEGIN");
      await a.query("SET LOCAL ROLE authenticated");
      await a.query(
        "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
        [U_ADMIN, claims(U_ADMIN, "admin")],
      );
      const fech = (
        await a.query(
          "SELECT public.fin_caixa_fechar_sessao($1::uuid, 130::numeric, NULL) AS r",
          [idSessao],
        )
      ).rows[0].r;
      assert.equal(num(fech.esperado), 130);
      assert.equal(num(fech.diferenca), 0);

      await b.query("BEGIN");
      await b.query("SET LOCAL ROLE authenticated");
      await b.query(
        "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
        [U_ADMIN, claims(U_ADMIN, "admin")],
      );
      const promessaB = b
        .query(
          "SELECT public.registrar_pagamento_recebido($1::uuid, false) AS r",
          [idPedido],
        )
        .then(
          (res) => ({ ok: true, rows: res.rows }),
          (e) => ({ ok: false, code: e.code, message: e.message }),
        );

      await esperarEspera(c, pidB);
      await a.query("COMMIT");

      const resB = await promessaB;
      await b.query("ROLLBACK").catch(() => {});

      assert.equal(
        resB.ok,
        false,
        "Sentido A: desfazer devia recusar após fechamento",
      );
      assert.equal(
        resB.code,
        "22023",
        `Sentido A: esperava 22023, veio ${resB.code}`,
      );
      assert.equal(resB.message, MSG_CAIXA_FECHADO);
      assert.equal(
        (await pedido(c, idPedido)).payment_status,
        "recebido_na_entrega",
      );
      assert.equal(num((await calculoCaixa(c, idSessao)).esperado), 130);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      await b.query("ROLLBACK").catch(() => {});
      await a.end().catch(() => {});
      await b.end().catch(() => {});
      await limparCorrida(idSessao, idPedido);
    }
  }

  // --- Sentido B: desfazer pega FOR SHARE primeiro; fechamento espera, não conta a venda e fecha sem quebra ---
  {
    const { idSessao, idPedido } = await montarAbertoComVenda();
    const a = await novoCliente();
    const b = await novoCliente();
    try {
      const pidA = (await a.query("SELECT pg_backend_pid() AS p")).rows[0].p;
      await b.query("BEGIN");
      await b.query("SET LOCAL ROLE authenticated");
      await b.query(
        "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
        [U_ADMIN, claims(U_ADMIN, "admin")],
      );
      const resB = await b.query(
        "SELECT public.registrar_pagamento_recebido($1::uuid, false) AS r",
        [idPedido],
      );
      assert.equal(resB.rows[0].r.payment_status, null);

      await a.query("BEGIN");
      await a.query("SET LOCAL ROLE authenticated");
      await a.query(
        "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
        [U_ADMIN, claims(U_ADMIN, "admin")],
      );
      const promessaA = a
        .query(
          "SELECT public.fin_caixa_fechar_sessao($1::uuid, 100::numeric, NULL) AS r",
          [idSessao],
        )
        .then(
          (res) => ({ ok: true, r: res.rows[0].r }),
          (e) => ({ ok: false, code: e.code, message: e.message }),
        );

      await esperarEspera(c, pidA);
      await b.query("COMMIT");

      const resA = await promessaA;
      await a.query("COMMIT");

      assert.ok(resA.ok, `Sentido B: fechamento falhou: ${resA.message}`);
      assert.equal(
        num(resA.r.esperado),
        100,
        "Sentido B: fechamento não pode contar a venda desfeita",
      );
      assert.equal(num(resA.r.diferenca), 0, "Sentido B: zero quebra fantasma");
      assert.equal(num((await calculoCaixa(c, idSessao)).esperado), 100);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      await b.query("ROLLBACK").catch(() => {});
      await a.end().catch(() => {});
      await b.end().catch(() => {});
      await limparCorrida(idSessao, idPedido);
    }
  }
}
prova(
  "(6) concorrência real nos DOIS sentidos com fin_caixa_fechar_sessao: nunca quebra fantasma",
  corrida,
);

prova(
  "(7a) reaplicar 2x e CRLF é idempotente; pré-voo recusa divergências sem escrever",
  async (c) => {
    const antes = await defDaFuncao(c);
    assert.ok(antes);
    await emTx(c, async () => {
      await c.query(SQL_MIGRATION);
      await c.query(SQL_MIGRATION.replace(/\n/g, "\r\n"));
      assert.deepEqual(await defDaFuncao(c), antes);
    });

    const quebras = [
      [
        "função ausente",
        `ALTER FUNCTION ${FN} RENAME TO registrar_pagamento_recebido_x`,
        /não existe/,
      ],
      [
        "tabela fin_caixa_sessoes",
        "ALTER TABLE public.fin_caixa_sessoes RENAME TO fin_caixa_sessoes_x",
        /fin_caixa_sessoes/,
      ],
      [
        "coluna fin_caixa_sessoes.fechado_em",
        "ALTER TABLE public.fin_caixa_sessoes RENAME COLUMN fechado_em TO f_x",
        /fin_caixa_sessoes\.fechado_em/,
      ],
      [
        "SECURITY INVOKER",
        `ALTER FUNCTION ${FN} SECURITY INVOKER`,
        /atributos de/,
      ],
      [
        "ACL aberta a anon",
        `GRANT EXECUTE ON FUNCTION ${FN} TO anon`,
        /ACL de/,
      ],
      [
        "sobrecarga",
        "CREATE FUNCTION public.registrar_pagamento_recebido(p_a uuid) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$",
        /sobrecarga/,
      ],
    ];
    for (const [rotulo, quebra, esperado] of quebras) {
      await emTx(c, async () => {
        const d0 = await defDaFuncao(c);
        await c.query(quebra);
        const r = await tentarSql(c, SQL_MIGRATION);
        assert.equal(r.ok, false, `${rotulo}: devia recusar`);
        assert.match(r.message, /B1_BASELINE_DIVERGENT/, rotulo);
        assert.match(r.message, esperado, rotulo);
        const vivos = await c.query(
          `SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc
            WHERE pronamespace = 'public'::regnamespace
              AND proname IN ('registrar_pagamento_recebido', 'registrar_pagamento_recebido_x')
              AND pronargs = 2`,
        );
        assert.deepEqual(
          vivos.rows.map((l) => l.h),
          [d0.hash],
          `${rotulo}: reescreveu o corpo`,
        );
      });
    }

    // Corpo estranho/posterior: pré-voo recusa sem sobrescrever
    await emTx(c, async () => {
      await c.query(
        `CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(p_order_id uuid, p_recebido boolean)
         RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
         AS $$ BEGIN RETURN '{"posterior":true}'::jsonb; END; $$`,
      );
      const r = await tentarSql(c, SQL_MIGRATION);
      assert.equal(r.ok, false);
      assert.match(r.message, /B1_BASELINE_DIVERGENT: corpo vivo de/);
      const rb = await tentarSql(c, SQL_ROLLBACK);
      assert.equal(rb.ok, false);
      assert.match(rb.message, /B1_BASELINE_DIVERGENT.*redefinição posterior/);
    });

    // O rollback da 20261243000000 recusa por baixo desta
    await emTx(c, async () => {
      const r = await tentarSql(c, SQL_RB_43);
      assert.equal(r.ok, false);
      assert.match(r.message, /B1_BASELINE_DIVERGENT/);
    });
  },
);

prova(
  "(7b) rollback devolve 20261243000000 byte a byte, é idempotente, 265b/265a invertem e CONTROLE confirma o defeito sem a migration",
  async (c) => {
    await emTx(c, async () => {
      const def0 = await defDaFuncao(c);
      const outras0 = await impressaoOutrasFuncoes(c);

      await c.query(SQL_ROLLBACK);
      const dRb = await defDaFuncao(c);
      assert.equal(
        dRb.hash,
        HASH_43,
        "rollback não devolveu o hash da 20261243000000",
      );
      assert.equal(dRb.acl, def0.acl);
      assert.equal(dRb.comentario, def0.comentario);
      assert.equal(dRb.cfg, def0.cfg);
      assert.deepEqual(await impressaoOutrasFuncoes(c), outras0);

      // Byte a byte igual ao arquivo 20261243000000
      const ini43 = SQL_43.indexOf(CAB_FN);
      const corpo43 = SQL_43.slice(
        SQL_43.indexOf("AS $$", ini43) + "AS $$".length,
        SQL_43.indexOf("$$;", ini43),
      );
      const prosrc = (
        await c.query(
          "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)",
          [FN],
        )
      ).rows[0].prosrc;
      assert.equal(prosrc, corpo43);

      // Consultas 265b POSITIVA e 265a NEGATIVA (corpo e marcadores)
      await checarConsulta(c, C265B, SQL_265B, true);
      const repA = await checarConsulta(c, C265A, SQL_265A, false);
      assert.equal(
        repA.length,
        3,
        `esperava 3 falhas na 265a sem migration, veio ${JSON.stringify(repA)}`,
      );

      // Rollback repetido é idempotente
      await c.query(SQL_ROLLBACK);
      assert.equal((await defDaFuncao(c)).hash, HASH_43);

      // CONTROLE: no corpo da 20261243000000 o defeito acontece — desfazer em caixa fechado passa e gera quebra fantasma!
      const s = await abrirCaixa(c, 100);
      const id = await vender(c, { pagamento: "cash" });
      await fecharCaixa(c, s, 130);
      await c.query(
        "UPDATE public.fin_caixa_sessoes SET aberto_em = now() - interval '2 hours', fechado_em = now() - interval '1 hour' WHERE id = $1",
        [s],
      );
      await c.query(
        "UPDATE public.marketplace_orders SET pagamento_recebido_em = now() - interval '90 minutes' WHERE id = $1",
        [id],
      );
      assert.equal(num((await calculoCaixa(c, s)).esperado), 130);
      const rControle = await registrar(c, "admin", id, false);
      assert.ok(rControle.ok, "controle: corpo antigo devia deixar desfazer");
      assert.equal(
        num((await calculoCaixa(c, s)).esperado),
        100,
        "controle: esperado recalculado caiu de 130 para 100 em caixa já fechado",
      );

      // Reaplicar volta ao estado idêntico
      await c.query(SQL_MIGRATION);
      assert.deepEqual(await defDaFuncao(c), def0);
      assert.deepEqual(await impressaoOutrasFuncoes(c), outras0);
    });
  },
);

// ------------------------------------------------------------------- mutantes

async function mutar(c, rotulo, buscar, trocar, proveCom) {
  let mutada;
  if (typeof buscar === "function") {
    mutada = buscar(SQL_FUNCAO);
  } else {
    assert.equal(
      SQL_FUNCAO.split(buscar).length - 1,
      1,
      `mutante "${rotulo}": o trecho a trocar tem de aparecer 1x`,
    );
    mutada = SQL_FUNCAO.replace(buscar, () => trocar);
  }
  assert.notEqual(mutada, SQL_FUNCAO);
  await c.query(mutada);
  let sobreviveu = false;
  let morreuCom = null;
  try {
    for (const p of proveCom) {
      try {
        await p(c);
      } catch (e) {
        if (e instanceof assert.AssertionError || e.code === "ERR_ASSERTION") {
          morreuCom = e.message.split("\n")[0].slice(0, 110);
          break;
        }
        throw e;
      }
    }
    if (morreuCom === null) sobreviveu = true;
  } finally {
    await c.query(SQL_FUNCAO);
  }
  assert.equal(sobreviveu, false, `MUTANTE SOBREVIVEU: ${rotulo}`);
  console.log(`      mutante morto: ${rotulo}  <-  ${morreuCom}`);
}

const MARCA_INI =
  "            -- >>> desfazer recebimento de caixa fechado recusa (20261713000000)\n";
const MARCA_FIM =
  "            -- <<< desfazer recebimento de caixa fechado recusa (20261713000000)\n";
const BLOCO_NOVO = SQL_FUNCAO.slice(
  SQL_FUNCAO.indexOf(MARCA_INI),
  SQL_FUNCAO.indexOf(MARCA_FIM) + MARCA_FIM.length,
);
assert.ok(BLOCO_NOVO.startsWith(MARCA_INI) && BLOCO_NOVO.endsWith(MARCA_FIM));

prova(
  "(8) mutantes: cada peça da checagem/trava tirada ou trocada mata a prova certa",
  async (c) => {
    const antes = (await defDaFuncao(c)).def;
    await mutar(c, "sem o bloco de caixa fechado", BLOCO_NOVO, "", [
      recusaDentroDoCaixaFechado,
    ]);
    await mutar(
      c,
      "borda inferior estrita (> aberto_em em vez de >=)",
      "                       AND v_recebido_em >= s.aberto_em\n                       AND v_recebido_em <= s.fechado_em",
      "                       AND v_recebido_em > s.aberto_em\n                       AND v_recebido_em <= s.fechado_em",
      [recusaDentroDoCaixaFechado],
    );
    await mutar(
      c,
      "borda superior estrita (< fechado_em em vez de <=)",
      "                       AND v_recebido_em <= s.fechado_em",
      "                       AND v_recebido_em < s.fechado_em",
      [recusaDentroDoCaixaFechado],
    );
    await mutar(
      c,
      "sem filtro de payment_method = 'cash' (bloqueia pix/card)",
      "IF v_payment_method = 'cash' AND v_recebido_em IS NOT NULL THEN",
      "IF v_recebido_em IS NOT NULL THEN",
      [permiteOutrasFormasEOutraConta],
    );
    await mutar(
      c,
      "sem filtro da conta da gaveta (outra conta bloqueia)",
      "                     WHERE s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid\n                       AND s.status = 'fechado'",
      "                     WHERE s.status = 'fechado'",
      [permiteOutrasFormasEOutraConta],
    );
    // Tirar só o status = "fechado" não muda nada: sessão aberta tem fechado_em
    // NULL e a janela já a exclui. O mutante que conta desfaz as duas defesas.
    await mutar(
      c,
      "bloqueia também sessão aberta (sem status e sem exigir fechamento)",
      (fn) => {
        const trocas = [
          ["AND s.status = 'fechado'", "AND s.status IN ('aberto', 'fechado')"],
          [
            "AND v_recebido_em <= s.fechado_em",
            "AND v_recebido_em <= COALESCE(s.fechado_em, 'infinity')",
          ],
        ];
        return trocas.reduce((sql, [de, para]) => {
          assert.equal(sql.split(de).length - 1, 1, `trecho 1x: ${de}`);
          return sql.replace(de, () => para);
        }, fn);
      },
      null,
      [permiteForaDaSessaoFechada],
    );
    await mutar(
      c,
      "ERRCODE P0001 em vez de 22023",
      "USING ERRCODE = '22023';",
      "USING ERRCODE = 'P0001';",
      [recusaDentroDoCaixaFechado],
    );
    await mutar(
      c,
      "sem FOR SHARE OF s (corrida com fechamento volta)",
      "                  FOR SHARE OF s;",
      ";",
      [corrida],
    );
    const NO_RAMO_DO_NOOP =
      "        IF v_payment_status IS DISTINCT FROM 'recebido_na_entrega' THEN";
    await mutar(
      c,
      "checagem movida para fora do ramo que escreve (quebra no-op)",
      (fn) => {
        assert.equal(fn.split(NO_RAMO_DO_NOOP).length - 1, 1);
        return fn
          .replace(BLOCO_NOVO, "")
          .replace(NO_RAMO_DO_NOOP, () => BLOCO_NOVO + NO_RAMO_DO_NOOP);
      },
      null,
      [oQueNaoMuda],
    );
    assert.equal((await defDaFuncao(c)).def, antes, "função não restaurada");
  },
);

// -------------------------------------------------------------------- runner

async function main() {
  const c = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await c.connect();
  const resultados = [];
  try {
    const existe = await c.query("SELECT to_regprocedure($1) AS f", [FN]);
    if (!existe.rows[0].f) {
      falhar("FALHOU", `${FN} não existe: as migrations não foram aplicadas.`);
    }
    for (const { nome, corpo } of PROVAS) {
      const t0 = Date.now();
      try {
        await corpo(c);
        resultados.push({ nome, ok: true });
        console.log(`  ok   ${nome} (${Date.now() - t0} ms)`);
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        await c.query("RESET ROLE").catch(() => {});
        resultados.push({ nome, ok: false, erro: e.stack || String(e) });
        console.log(`  FAIL ${nome}\n${e.stack || e}`);
      }
    }
  } finally {
    await c.end();
  }
  const falhas = resultados.filter((r) => !r.ok);
  const resumo = `${resultados.length - falhas.length}/${resultados.length} provas do desfazer-recebimento-de-caixa-fechado verdes.`;
  console.log(`\n[desfazer-recebimento-de-caixa-fechado] ${resumo}`);
  anexarAoSummary(
    "Prova viva: desfazer recebimento em dinheiro de caixa fechado recusa (20261713000000)",
    falhas.length
      ? `**${falhas.length} falha(s)**:\n\n${falhas.map((f) => `- ${f.nome}`).join("\n")}`
      : `**${resumo}**`,
  );
  if (falhas.length) process.exit(1);
}

main().catch((e) => falhar("INDETERMINADO", e.stack || e.message));
