"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * Toda chave indexada vem de constante do próprio teste; os únicos caminhos de arquivo são os da migration 20261695000000, do rollback dela,
 * da 20261500000000 (a antecessora) e da consulta 187a dentro do repositório. */
/**
 * PROVA VIVA da migration 20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql contra o Postgres EFÊMERO com as migrations
 * aplicadas do zero (rodar-isolado.cjs, clone exclusivo; nunca banco real).
 *
 * O DEFEITO: o aviso de pedido novo só chega a quem tem aparelho de ADMIN inscrito; sem nenhum, o servidor só faz console.warn e saude_da_loja()
 * (a única coisa que o vigia do dono lê) dizia "saudável". Agora ela devolve também inscricoes_push_do_admin (0 = ninguém recebe o aviso).
 *
 * O QUE SE PROVA:
 *   (a) comportamento: 0 sem inscrição; cliente, gerente, vendedor e visitante NÃO contam; N aparelhos de admin = N (a conta é de aparelho, não de
 *       conta); admin sem aparelho = 0; as 8 chaves exatas e nenhum dado vazado (endpoint, id, chave); anon e authenticated leem, service_role não;
 *   (b) as 7 chaves de antes saem IDÊNTICAS às do corpo da 20261500000000 (a mesma transação, o mesmo now()), com a tabela vazia e com linha;
 *   (c) dado que já existia + reaplicar 2x (LF e CRLF): corpo, OID, ACL, dono, comentário e linhas das tabelas não mudam;
 *   (d) rollback (2x) devolve o corpo da 20261500000000 byte a byte, o COMMENT dela e a ACL, sem apagar nada; reaplicar volta; o rollback da
 *       20261500000000 recusa com o corpo novo no ar (a ordem certa é este primeiro);
 *   (e) pré-voo recusa estado divergente (corpo desconhecido, sobrecarga, tabela da saúde ausente, coluna lida renomeada, função ausente) sem escrever;
 *   (f) duas conexões reais: a leitura enxerga só o que a outra CONFIRMOU;
 *   (g) as fichas 187a (que agora aceita os dois corpos) e 248a/248b EXECUTADAS no catálogo real nos dois estados, e reprovam corpo estranho;
 *   (h) MUTANTES (sem a contagem, conta toda inscrição, conta gerente e vendedor, conta conta em vez de aparelho, devolve texto, EXECUTE ao
 *       service_role): o comportamento cai pelo motivo certo, e o pós-voo de cada um recusa sozinho.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");
const CONF = require("../../scripts/publicacao/conferir-banco.cjs");
const {
  SAUDE_COM_APARELHOS,
  hashVivo,
} = require("./a-saude-da-loja-aparelhos-posterior.cjs");
const {
  desfazerSaudeComPrivacidadeNaTransacao,
} = require("./a-saude-da-loja-privacidade-posterior.cjs");

const NOME = SAUDE_COM_APARELHOS.nome;
const NOME_1500 = "20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql";
const ler = (n) =>
  fs
    .readFileSync(path.join(__dirname, "../../supabase/migrations", n), "utf8")
    .replace(/\r/g, "");
const MIGRATION = ler(NOME);
const ROLLBACK = ler(`rollback-manual-${NOME}`);
const MIGRATION_1500 = ler(NOME_1500);
const ROLLBACK_1500 = ler(`rollback-manual-${NOME_1500}`);
const CONSULTAS = path.join(__dirname, "../../scripts/publicacao/consultas");
const A187 = "187a-conferir-a-saude-da-reconciliacao-aplicado";
const A248 =
  "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado";
const B248 =
  "248b-antes-a-saude-da-loja-conta-os-aparelhos-do-aviso-base-vigente";

const SAUDE = "public.saude_da_loja()";
const SQL_SAUDE = "SELECT public.saude_da_loja() AS s";
const CHAVES_DE_ANTES = [
  "degradado",
  "idade_rodada_s",
  "idade_saudavel_s",
  "medidor",
  "rodadas_degradadas_seguidas",
  "ultima_rodada_em",
  "ultima_saudavel_em",
];
const CHAVE_NOVA = "inscricoes_push_do_admin";
const CHAVES = [...CHAVES_DE_ANTES, CHAVE_NOVA].sort();
const COMENTARIO_1500 =
  /COMMENT ON FUNCTION public\.saude_da_loja\(\) IS '([^']*)';/.exec(
    MIGRATION_1500,
  )[1];

// ---------------------------------------------------------------------------
// apoio
// ---------------------------------------------------------------------------
let contaSavepoint = 0;
/** Roda `fn` num SAVEPOINT sempre desfeito; devolve o erro (ou null). */
async function tentar(c, fn) {
  const sp = `sp_1695_${++contaSavepoint}`;
  await c.query(`SAVEPOINT ${sp}`);
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  } finally {
    await c.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    await c.query(`RELEASE SAVEPOINT ${sp}`);
  }
}
/** Roda `fn` numa transação SEMPRE desfeita. */
async function desfeita(c, fn) {
  await c.query("BEGIN");
  try {
    return await fn();
  } finally {
    await c.query("ROLLBACK");
  }
}
/** Tenta `sql` como `papel` (num savepoint desfeito); devolve o código do erro ("ok" se passou) e as linhas. */
async function como(c, papel, sql) {
  let linhas = null;
  const e = await tentar(c, async () => {
    await c.query(`SET LOCAL ROLE ${papel}`);
    linhas = (await c.query(sql)).rows;
  });
  return { codigo: e ? e.code : "ok", linhas, erro: e };
}
/** A leitura pública, como `papel`, dentro da transação aberta (o papel volta ao normal). */
async function ler_(c, papel) {
  await c.query(`SET LOCAL ROLE ${papel}`);
  try {
    return (await c.query(SQL_SAUDE)).rows[0].s;
  } finally {
    await c.query("RESET ROLE");
  }
}

const idConta = (n) =>
  `00000000-0000-4000-8000-0000169500${String(n).padStart(2, "0")}`;
/** Uma conta com `perfil` (profiles.role) e `aparelhos` inscrições de push. Devolve o id. */
async function conta(c, n, perfil, aparelhos) {
  const id = idConta(n);
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, '{}'::jsonb)`,
    [id, `conta${n}@aparelhos1695.fixture.invalid`],
  );
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, $2, $3)",
    [id, `Fixture ${perfil} ${n}`, perfil],
  );
  for (let i = 0; i < aparelhos; i++) await aparelho(c, id, `${n}-${i}`);
  return id;
}
async function aparelho(c, userId, rotulo) {
  await c.query(
    `INSERT INTO public.push_subscriptions (endpoint, p256dh, auth, user_id)
     VALUES ($1, 'p256dh-fixture-1695', 'auth-fixture-1695', $2)`,
    [`https://push.aparelhos1695.fixture.invalid/${rotulo}`, userId],
  );
}
/** Retrato das duas tabelas que a função lê (para "nenhum dado mudou"). */
async function retrato(c) {
  return (
    await c.query(
      `SELECT (SELECT count(*)::int FROM public.push_subscriptions) AS subs,
              (SELECT md5(coalesce(string_agg(to_jsonb(s)::text, '|' ORDER BY s.endpoint), '')) FROM public.push_subscriptions s) AS h_subs,
              (SELECT count(*)::int FROM public.profiles) AS perfis,
              (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, '|' ORDER BY p.id), '')) FROM public.profiles p) AS h_perfis`,
    )
  ).rows[0];
}
async function foto(c) {
  return (
    await c.query(
      `SELECT p.oid::int AS oid, md5(replace(p.prosrc, E'\\r', '')) AS h, p.proacl::text AS acl, p.proowner::int AS dono,
              p.prosecdef, p.provolatile, p.proconfig::text AS config, obj_description(p.oid, 'pg_proc') AS comentario,
              (SELECT count(*)::int FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'saude_da_loja') AS quantas
         FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
      [SAUDE],
    )
  ).rows[0];
}

// ---------------------------------------------------------------------------
// (a) comportamento (o MESMO que os mutantes têm de derrubar); roda DENTRO de uma transação que o chamador desfaz
// ---------------------------------------------------------------------------
async function comportamento(c) {
  // Quem executa o quê.
  for (const papel of ["anon", "authenticated"]) {
    const s = await como(c, papel, SQL_SAUDE);
    assert.equal(s.codigo, "ok", `${papel} lê a saúde: ${s.erro?.message}`);
  }
  assert.equal(
    (await como(c, "service_role", SQL_SAUDE)).codigo,
    "42501",
    "service_role não executa a leitura pública",
  );

  // Sem nenhuma inscrição: 0, as 8 chaves exatas.
  await c.query("DELETE FROM public.push_subscriptions");
  for (const papel of ["anon", "authenticated"]) {
    const s = await ler_(c, papel);
    assert.deepEqual(
      Object.keys(s).sort(),
      CHAVES,
      `${papel}: as 8 chaves da saúde (as 7 de antes e ${CHAVE_NOVA})`,
    );
    assert.equal(
      typeof s[CHAVE_NOVA],
      "number",
      `${papel}: ${CHAVE_NOVA} é número`,
    );
    assert.equal(s[CHAVE_NOVA], 0, `${papel}: sem inscrição nenhuma, 0`);
  }

  // Quem NÃO recebe o aviso de pedido novo não conta: cliente (2 contas, 2 aparelhos cada), gerente, vendedor e visitante sem conta.
  await conta(c, 1, "customer", 2);
  await conta(c, 2, "customer", 2);
  await conta(c, 3, "gerente", 1);
  await conta(c, 4, "vendedor", 1);
  await c.query(
    `INSERT INTO public.push_subscriptions (endpoint, p256dh, auth, user_id)
     VALUES ('https://push.aparelhos1695.fixture.invalid/visitante', 'p256dh-fixture-1695', 'auth-fixture-1695', NULL)`,
  );
  assert.equal(
    (await c.query("SELECT count(*)::int AS n FROM public.push_subscriptions"))
      .rows[0].n,
    7,
    "semente: 7 inscrições na tabela (4 de cliente, 1 de gerente, 1 de vendedor, 1 de visitante; nenhuma de admin)",
  );
  for (const papel of ["anon", "authenticated"])
    assert.equal(
      (await ler_(c, papel))[CHAVE_NOVA],
      0,
      `${papel}: cliente, gerente, vendedor e visitante inscritos NÃO contam (o aviso de pedido novo vai só a admin): 0`,
    );

  // Admin: a conta é de APARELHO (inscrição), não de conta; admin sem aparelho não soma nada.
  const adminA = await conta(c, 5, "admin", 2);
  const adminB = await conta(c, 6, "admin", 1);
  await conta(c, 7, "admin", 0);
  for (const papel of ["anon", "authenticated"])
    assert.equal(
      (await ler_(c, papel))[CHAVE_NOVA],
      3,
      `${papel}: admin A (2 aparelhos) + admin B (1) + admin C (0) = 3 aparelhos`,
    );
  // Não vaza: o JSON não carrega endpoint, chave, id nem nome.
  const texto = JSON.stringify(await ler_(c, "anon"));
  for (const proibido of [
    "push.aparelhos1695",
    "p256dh-fixture",
    "auth-fixture",
    adminA,
    adminB,
    "Fixture",
  ])
    assert(
      !texto.includes(proibido),
      `a leitura pública não vaza "${proibido}": ${texto}`,
    );
  // Um aparelho morto que sai da tabela baixa a conta; o admin de volta sem aparelho zera.
  await c.query("DELETE FROM public.push_subscriptions WHERE user_id = $1", [
    adminB,
  ]);
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    2,
    "o aparelho do admin B saiu: 2",
  );
  await c.query("DELETE FROM public.push_subscriptions WHERE user_id = $1", [
    adminA,
  ]);
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    0,
    "os aparelhos de admin saíram, os de cliente ficaram: 0",
  );
}

// ---------------------------------------------------------------------------
// (b) as 7 chaves de antes saem idênticas às do corpo da 20261500000000
// ---------------------------------------------------------------------------
async function chavesDeAntes(c) {
  const rodar = async (linha) => {
    await c.query("DELETE FROM public.saude_da_reconciliacao");
    if (linha)
      await c.query(
        `INSERT INTO public.saude_da_reconciliacao (id, ultima_rodada_em, ultima_saudavel_em, degradado, etapas_com_falha, rodadas_degradadas_seguidas)
         VALUES (1, now() - interval '7 minutes 13 seconds', now() - interval '3 hours', true, '{estornos}', 4)`,
      );
    await conta(c, 20, "admin", 2); // a chave nova tem de ser ignorada por quem lê as 7
    const nova = await ler_(c, "anon");
    await c.query(ROLLBACK);
    assert.equal(
      await hashVivo(c),
      SAUDE_COM_APARELHOS.hashVigente,
      "o rollback devolveu o corpo da 20261500000000",
    );
    const antiga = await ler_(c, "anon");
    assert.deepEqual(
      Object.keys(antiga).sort(),
      CHAVES_DE_ANTES,
      "o corpo antigo tem só as 7 chaves",
    );
    const { [CHAVE_NOVA]: n, ...resto } = nova;
    assert.equal(n, 2, "a chave nova viu os 2 aparelhos do admin");
    assert.deepEqual(
      resto,
      antiga,
      `as 7 chaves de antes (${linha ? "com" : "sem"} linha da saúde) saem IDÊNTICAS às do corpo antigo`,
    );
    return antiga;
  };
  const vazia = await desfeita(c, () => rodar(false));
  assert.equal(vazia.medidor, 1);
  assert.equal(vazia.ultima_rodada_em, null, "sem linha: tudo nulo");
  const cheia = await desfeita(c, () => rodar(true));
  assert.equal(cheia.degradado, true);
  assert.equal(cheia.rodadas_degradadas_seguidas, 4);
  assert.equal(
    cheia.idade_rodada_s,
    7 * 60 + 13,
    "a idade é calculada no banco",
  );
  assert.equal(cheia.idade_saudavel_s, 3 * 3600);
}

// ---------------------------------------------------------------------------
// (c) dado que já existia + reaplicar 2x (LF e CRLF)
// ---------------------------------------------------------------------------
async function reaplicar(c) {
  await desfeita(c, async () => {
    await conta(c, 30, "admin", 2);
    await conta(c, 31, "customer", 1);
    const antesFoto = await foto(c);
    const antesDados = await retrato(c);
    assert.equal(
      antesFoto.h,
      SAUDE_COM_APARELHOS.hashDesta,
      "estado de partida",
    );
    for (const sql of [
      MIGRATION,
      MIGRATION.replace(/\n/g, "\r\n"),
      MIGRATION,
    ]) {
      await c.query(sql);
      assert.deepEqual(
        await foto(c),
        antesFoto,
        "reaplicar: corpo, OID, ACL, dono, atributos e comentário não mudam",
      );
      assert.deepEqual(
        await retrato(c),
        antesDados,
        "reaplicar: nenhuma linha lida/reescrita",
      );
    }
    assert.equal((await ler_(c, "anon"))[CHAVE_NOVA] >= 2, true);
  });
}

// ---------------------------------------------------------------------------
// (d) rollback
// ---------------------------------------------------------------------------
async function rollbacks(c) {
  await desfeita(c, async () => {
    await conta(c, 40, "admin", 2);
    const antes = await foto(c);
    const dados = await retrato(c);
    // O rollback da 20261500000000 recusa com o corpo novo no ar: a ordem certa é este primeiro.
    const e = await tentar(c, () => c.query(ROLLBACK_1500));
    assert.match(
      e?.message ?? "(aplicou)",
      /B1_BASELINE_DIVERGENT.*redefinicao posterior/,
      "o rollback da 20261500000000 recusa com o corpo desta migration no ar",
    );
    assert.deepEqual(await foto(c), antes, "a recusa não escreveu nada");
    for (let vez = 1; vez <= 2; vez++) {
      await c.query(ROLLBACK);
      const f = await foto(c);
      assert.equal(
        f.h,
        SAUDE_COM_APARELHOS.hashVigente,
        `rollback (${vez}ª vez): corpo da 20261500000000 byte a byte`,
      );
      assert.equal(
        f.comentario,
        COMENTARIO_1500,
        "o COMMENT da 20261500000000 volta",
      );
      assert.deepEqual(
        {
          oid: f.oid,
          acl: f.acl,
          dono: f.dono,
          config: f.config,
          quantas: f.quantas,
        },
        {
          oid: antes.oid,
          acl: antes.acl,
          dono: antes.dono,
          config: antes.config,
          quantas: 1,
        },
        "o rollback mantém OID, ACL, dono e atributos",
      );
      assert.deepEqual(await retrato(c), dados, "o rollback não apagou nada");
      assert.deepEqual(
        Object.keys(await ler_(c, "anon")).sort(),
        CHAVES_DE_ANTES,
        "depois do rollback, só as 7 chaves",
      );
    }
    await c.query(MIGRATION);
    assert.deepEqual(
      await foto(c),
      antes,
      "reaplicar depois do rollback volta ao estado exato",
    );
  });
}

// ---------------------------------------------------------------------------
// (e) pré-voo recusa estado divergente sem escrever
// ---------------------------------------------------------------------------
async function preVoo(c) {
  const CORPO_ESTRANHO = `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{"estranho": 1}'::jsonb; END; $f$`;
  const casos = [
    [
      "corpo desconhecido",
      [CORPO_ESTRANHO],
      /B1_BASELINE_DIVERGENT.*corpo desconhecido/,
    ],
    [
      "sobrecarga",
      [
        "CREATE FUNCTION public.saude_da_loja(p int) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ],
      /B1_BASELINE_DIVERGENT.*sobrecarga/,
    ],
    [
      "tabela da saúde ausente",
      ["DROP TABLE public.saude_da_reconciliacao"],
      /B1_BASELINE_DIVERGENT.*saude_da_reconciliacao nao existe/,
    ],
    [
      "coluna lida renomeada (push_subscriptions.user_id)",
      ["ALTER TABLE public.push_subscriptions RENAME COLUMN user_id TO uid_x"],
      /B1_BASELINE_DIVERGENT.*push_subscriptions nao tem a coluna user_id/,
    ],
    [
      "função ausente",
      ["DROP FUNCTION public.saude_da_loja()"],
      /B1_BASELINE_DIVERGENT.*nao existe/,
    ],
  ];
  let recusas = 0;
  for (const [nome, plantio, erro] of casos) {
    await desfeita(c, async () => {
      for (const s of plantio) await c.query(s);
      const antes = await c.query(
        "SELECT md5(coalesce(string_agg(p.prosrc, '|' ORDER BY p.oid), '')) AS h FROM pg_proc p WHERE p.proname = 'saude_da_loja'",
      );
      const e = await tentar(c, () => c.query(MIGRATION));
      assert.match(
        e?.message ?? "(aplicou)",
        erro,
        `pré-voo deveria recusar: ${nome}`,
      );
      const depois = await c.query(
        "SELECT md5(coalesce(string_agg(p.prosrc, '|' ORDER BY p.oid), '')) AS h FROM pg_proc p WHERE p.proname = 'saude_da_loja'",
      );
      assert.deepEqual(depois.rows, antes.rows, `recusa sem escrever: ${nome}`);
    });
    recusas++;
  }
  // O rollback também recusa corpo desconhecido (devolver o corpo antigo apagaria uma redefinição que ninguém revisou).
  await desfeita(c, async () => {
    await c.query(CORPO_ESTRANHO);
    const e = await tentar(c, () => c.query(ROLLBACK));
    assert.match(
      e?.message ?? "(aplicou)",
      /B1_BASELINE_DIVERGENT.*redefinicao posterior/,
    );
    recusas++;
  });
  return recusas;
}

// ---------------------------------------------------------------------------
// (f) duas conexões reais: a leitura enxerga só o que a outra CONFIRMOU
// ---------------------------------------------------------------------------
async function concorrencia(c, url) {
  const outra = new Client({ connectionString: url });
  await outra.connect();
  const lerN = async () => {
    await c.query("BEGIN");
    try {
      return (await ler_(c, "anon"))[CHAVE_NOVA];
    } finally {
      await c.query("ROLLBACK");
    }
  };
  let admin = null;
  try {
    const n0 = await lerN();
    await outra.query("BEGIN");
    admin = await conta(outra, 50, "admin", 2); // aberta, não confirmada
    assert.equal(
      await lerN(),
      n0,
      "a leitura não vê o aparelho que ninguém confirmou",
    );
    await outra.query("COMMIT");
    assert.equal(
      await lerN(),
      n0 + 2,
      "confirmado, a próxima leitura vê os 2 aparelhos (sem cache)",
    );
    await outra.query(
      "DELETE FROM public.push_subscriptions WHERE user_id = $1",
      [admin],
    );
    assert.equal(await lerN(), n0, "o aparelho apagado baixa a conta na hora");
  } finally {
    await outra.query("ROLLBACK").catch(() => {});
    if (admin) {
      // Limpeza de melhor esforço (o clone some no fim): nunca mascara o erro da prova.
      for (const sql of [
        "DELETE FROM public.push_subscriptions WHERE user_id = $1",
        "DELETE FROM public.profiles WHERE id = $1",
        "DELETE FROM auth.users WHERE id = $1",
      ])
        await outra.query(sql, [admin]).catch(() => {});
    }
    await outra.end();
  }
}

// ---------------------------------------------------------------------------
// (g) a ficha 187a executada no catálogo real, nos dois estados
// ---------------------------------------------------------------------------
async function consulta(c, nome) {
  const sql = fs.readFileSync(path.join(CONSULTAS, `${nome}.sql`), "utf8");
  assert.equal(CONF.contarStatements(sql), 1);
  await c.query("SAVEPOINT leitura_catalogo");
  try {
    await c.query("SET LOCAL ROLE authenticated");
    const rows = (await c.query(sql)).rows;
    assert.equal(
      CONF.estruturaDoRolFechado(rows, CONF.ROL_FECHADO_POR_CONSULTA[nome]),
      null,
      `${nome}: rol fechado`,
    );
    return rows
      .filter((r) => r.ok !== true)
      .map((r) => r.item)
      .sort();
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT leitura_catalogo");
  }
}
async function portao(c) {
  const SAU_CORPO = CONF.ROL_FECHADO_POR_CONSULTA[A187].filter((i) =>
    i.startsWith("saude_da_loja: uma so"),
  );
  assert.equal(SAU_CORPO.length, 1);
  const CORPO_248 = CONF.ROL_FECHADO_POR_CONSULTA[A248].filter((i) =>
    i.startsWith("saude_da_loja: corpo exato"),
  );
  assert.equal(CORPO_248.length, 1);
  assert.deepEqual(
    CONF.ROL_FECHADO_POR_CONSULTA[A248],
    CONF.ROL_FECHADO_POR_CONSULTA[B248],
    "248a e 248b tem o mesmo rol",
  );
  await desfeita(c, async () => {
    assert.deepEqual(
      await consulta(c, A187),
      [],
      "187a positiva com o corpo desta migration no ar",
    );
    assert.deepEqual(await consulta(c, A248), [], "248a positiva DEPOIS");
    assert.deepEqual(
      await consulta(c, B248),
      CORPO_248,
      "248b reprova SO o corpo DEPOIS (a base vigente ja nao esta no ar)",
    );
    await c.query(ROLLBACK);
    assert.deepEqual(
      await consulta(c, A187),
      [],
      "187a positiva com o corpo da 20261500000000 (a antecessora) no ar",
    );
    assert.deepEqual(await consulta(c, B248), [], "248b positiva ANTES");
    assert.deepEqual(
      await consulta(c, A248),
      CORPO_248,
      "248a reprova SO o corpo ANTES",
    );
    await c.query(
      `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{}'::jsonb; END; $f$`,
    );
    assert.deepEqual(
      await consulta(c, A187),
      SAU_CORPO,
      "187a reprova exatamente o item do corpo quando o corpo é estranho",
    );
    for (const f of [A248, B248])
      assert.deepEqual(
        await consulta(c, f),
        CORPO_248,
        `${f} reprova exatamente o item do corpo quando o corpo é estranho`,
      );
  });
}

// ---------------------------------------------------------------------------
// (h) MUTANTES: a MESMA prova de comportamento tem de cair com cada defeito; e o pós-voo de cada um recusa sozinho.
// ---------------------------------------------------------------------------
const SEM_CONFERENCIA = (sql) =>
  sql
    .replace(
      /DO \$preflight_20261695000000\$[\s\S]*?END \$preflight_20261695000000\$;\n?/,
      "",
    )
    .replace(
      /DO \$posvoo_20261695000000\$[\s\S]*?END \$posvoo_20261695000000\$;\n?/,
      "",
    );
const trocar = (sql, de, para) => {
  assert.equal(
    sql.split(de).length,
    2,
    `mutante: o trecho tem de aparecer UMA vez: ${de.slice(0, 70)}`,
  );
  return sql.replace(de, () => para);
};
const CONTAGEM =
  "'inscricoes_push_do_admin', (SELECT count(*)::integer FROM public.push_subscriptions ps WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')));";
const MUTANTES = [
  [
    "sem a contagem (volta às 7 chaves)",
    (s) => trocar(s, `,\n    ${CONTAGEM}`, ");"),
    "as 8 chaves da saúde",
  ],
  [
    "conta toda inscrição (cliente, gerente, vendedor e visitante também)",
    (s) =>
      trocar(
        s,
        " WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')",
        "",
      ),
    "NÃO contam",
  ],
  [
    "conta gerente e vendedor como se fossem admin",
    (s) =>
      trocar(
        s,
        "pr.role = 'admin'",
        "pr.role IN ('admin', 'gerente', 'vendedor')",
      ),
    "NÃO contam",
  ],
  [
    "conta contas em vez de aparelhos",
    (s) =>
      trocar(s, "count(*)::integer", "count(DISTINCT ps.user_id)::integer"),
    "= 3 aparelhos",
  ],
  [
    "devolve texto em vez de número",
    (s) => trocar(s, "count(*)::integer", "count(*)::text"),
    "é número",
  ],
  [
    "EXECUTE ao service_role",
    (s) =>
      trocar(
        s,
        "GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;",
        "GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated, service_role;",
      ),
    "service_role não executa a leitura pública",
  ],
];
async function mutantes(c) {
  const rodar = (sql) =>
    desfeita(c, async () => {
      await c.query(ROLLBACK);
      await c.query(sql);
      await comportamento(c);
    });
  await rodar(SEM_CONFERENCIA(MIGRATION)); // controle: verde
  let mortos = 0;
  for (const [nome, muta, fragmento] of MUTANTES) {
    const alterada = SEM_CONFERENCIA(muta(MIGRATION));
    assert.notEqual(
      alterada,
      SEM_CONFERENCIA(MIGRATION),
      `mutante "${nome}" não mudou nada`,
    );
    let motivo = null;
    try {
      await rodar(alterada);
    } catch (e) {
      motivo = e;
    }
    assert(motivo, `MUTANTE SOBREVIVEU: ${nome}`);
    assert.equal(
      motivo.code,
      "ERR_ASSERTION",
      `mutante "${nome}" morreu por erro inesperado (e não por asserção): ${motivo.message}`,
    );
    assert(
      motivo.message.includes(fragmento),
      `mutante "${nome}" morreu pelo motivo errado: ${motivo.message.split("\n")[0]}`,
    );
    // O mesmo defeito COM as conferências: o pós-voo recusa sem deixar nada.
    await desfeita(c, async () => {
      await c.query(ROLLBACK);
      const e = await tentar(c, () => c.query(muta(MIGRATION)));
      assert.match(
        e?.message ?? "(aplicou)",
        /B2_POSVOO_DIVERGENTE/,
        `pós-voo deveria recusar: ${nome}`,
      );
    });
    mortos++;
    console.log(
      `    mutante morto: ${nome}: ${motivo.message.split("\n")[0].slice(0, 150)}`,
    );
  }
  return mortos;
}

async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  await c.connect();
  let provas = 0;
  const provar = async (nome, fn) => {
    const r = await fn();
    provas++;
    console.log(`  ok ${provas}: ${nome}`);
    return r;
  };
  try {
    // A 20262000000000 (privacidade_dias) sucede o corpo de saude_da_loja() (mesmo corpo + uma chave): o rollback e o pré-voo desta migration
    // recusam com o corpo novo no ar, e as 8 chaves exatas daqui são as de ANTES dela. O clone é exclusivo (rodar-isolado.cjs): desfaz-se a
    // sucessora aqui, em transação própria, e a prova dela mora em a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs.
    await c.query("BEGIN");
    try {
      await desfazerSaudeComPrivacidadeNaTransacao(c);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }
    assert.equal(
      await hashVivo(c),
      SAUDE_COM_APARELHOS.hashDesta,
      "o clone deve estar com a migration aplicada (corpo vivo = o desta migration)",
    );
    await provar(
      "comportamento: 0 sem inscrição; cliente, gerente, vendedor e visitante não contam; N aparelhos de admin = N; não vaza; papéis",
      () => desfeita(c, () => comportamento(c)),
    );
    await provar(
      "as 7 chaves de antes saem idênticas às do corpo da 20261500000000 (tabela vazia e com linha)",
      () => chavesDeAntes(c),
    );
    await provar(
      "dado que já existia + reaplicar 3x (LF, CRLF, LF): nada muda",
      () => reaplicar(c),
    );
    await provar(
      "rollback (2x) devolve o corpo, o COMMENT e a ACL da 20261500000000 sem apagar nada; o rollback dela recusa antes",
      () => rollbacks(c),
    );
    const recusas = await provar(
      "pré-voo recusa estado divergente sem escrever; o rollback também",
      () => preVoo(c),
    );
    await provar(
      "duas conexões reais: a leitura vê só o que a outra confirmou",
      () => concorrencia(c, url),
    );
    await provar(
      "ficha 187a executada nos dois estados e com corpo estranho",
      () => portao(c),
    );
    const mortos = await provar("mutantes da migration", () => mutantes(c));
    console.log(
      `\na-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva: ${provas} provas ok; ${recusas} recusas do pré-voo; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Saúde da loja conta os aparelhos do aviso de pedido (PG17)",
      `${provas} provas, ${recusas} recusas do pré-voo, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end();
  }
}
main().catch((e) =>
  falhar("A_SAUDE_DA_LOJA_CONTA_OS_APARELHOS", e.stack || e.message),
);
