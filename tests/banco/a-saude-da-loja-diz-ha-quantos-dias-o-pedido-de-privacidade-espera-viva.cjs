"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * Toda chave indexada vem de constante do próprio teste; os únicos caminhos de arquivo são os da migration 20261703000000, do rollback dela,
 * da 20261695000000 e da 20261500000000 (as antecessoras) e das consultas 187a, 248a, 254a e 254b dentro do repositório. */
/**
 * PROVA VIVA da migration 20261703000000_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera.sql contra o Postgres EFÊMERO com as
 * migrations aplicadas do zero (rodar-isolado.cjs, clone exclusivo; nunca banco real). Toda pessoa, e-mail e pedido daqui é FIXTURE inventada
 * (@privacidade2000.fixture.invalid); nenhum dado real de cliente.
 *
 * O DEFEITO: o pedido de privacidade da cliente final (excluir a conta, corrigir o e-mail) tem 15 dias de prazo e só aparecia se a lojista abrisse o painel;
 * o dono, com 150-300 lojas, não via prazo nenhum. Agora saude_da_loja() (a única coisa que o vigia do dono lê) devolve também privacidade_dias: a IDADE,
 * em dias, do pedido ABERTO mais antigo (nulo = nenhum aberto). Só a idade: nenhuma contagem, nenhum dado da cliente.
 *
 * O QUE SE PROVA:
 *   (a) comportamento: nulo sem pedido (nunca 0); pedido de 3 dias = 3; 3 dias e 23 h = 3 (dias completos); vários = o MAIS ANTIGO; pedido já atendido ou
 *       recusado NÃO conta (nem o que acabou de ser atendido pelo gatilho real); só decididos = nulo; os dois tipos contam; relógio adiantado = 0; pedido de
 *       hoje = 0 (e não nulo); as 9 chaves exatas e nenhum dado vazado; anon e authenticated leem (sem privilégio de tabela: a função é a única porta),
 *       service_role não; o anon não lê a tabela;
 *   (b) as 8 chaves de antes saem IDÊNTICAS às do corpo da 20261695000000 (a mesma transação, o mesmo now()), com a tabela vazia e com pedido;
 *   (c) dado que já existia (pedido aberto e decidido, conta, aparelho) + reaplicar 3x (LF e CRLF): corpo, OID, ACL, dono, comentário e linhas não mudam;
 *   (d) rollback (2x) devolve o corpo da 20261695000000 byte a byte, o COMMENT dela e a ACL, sem apagar nada; reaplicar volta; o rollback da 20261695000000
 *       recusa com o corpo novo no ar (a ordem certa é este primeiro);
 *   (e) pré-voo recusa estado divergente (corpo desconhecido, loja que ainda está no corpo da 20261500000000, sobrecarga, tabela da saúde ausente, coluna
 *       lida renomeada, tabela de pedidos de privacidade ausente ou com coluna renomeada, função ausente) sem escrever;
 *   (f) duas conexões reais: a leitura enxerga só o que a outra CONFIRMOU (o pedido novo e o pedido atendido);
 *   (g) as fichas 187a, 248a (que agora aceitam o corpo desta migration) e 254a/254b EXECUTADAS no catálogo real nos três estados, e reprovam corpo estranho;
 *   (h) MUTANTES (sem a chave, sem o filtro de pendente, o mais novo em vez do mais antigo, arredonda, 0 em vez de nulo, sem o piso em 0, conta em vez de
 *       idade, horas em vez de dias, texto em vez de número, perde uma chave de antes, EXECUTE ao service_role): o comportamento cai pelo motivo certo, e
 *       o pós-voo dos que quebram a lista de chaves ou a ACL recusa sozinho (o valor da chave nova, com a tabela vazia no apply, é nulo: o pós-voo não
 *       enxerga idade nem tipo do número; quem os prova é o comportamento).
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs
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
  SAUDE_COM_PRIVACIDADE,
  hashVivo,
} = require("./a-saude-da-loja-privacidade-posterior.cjs");

const NOME = SAUDE_COM_PRIVACIDADE.nome;
const NOME_1695 =
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql";
const ler = (n) =>
  fs
    .readFileSync(path.join(__dirname, "../../supabase/migrations", n), "utf8")
    .replace(/\r/g, "");
const MIGRATION = ler(NOME);
const ROLLBACK = ler(`rollback-manual-${NOME}`);
const MIGRATION_1695 = ler(NOME_1695);
const ROLLBACK_1695 = ler(`rollback-manual-${NOME_1695}`);
const CONSULTAS = path.join(__dirname, "../../scripts/publicacao/consultas");
const A187 = "187a-conferir-a-saude-da-reconciliacao-aplicado";
const A248 =
  "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado";
const A252 =
  "254a-conferir-a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado";
const B252 =
  "254b-antes-a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-base-vigente";

const SAUDE = "public.saude_da_loja()";
const SQL_SAUDE = "SELECT public.saude_da_loja() AS s";
const CHAVES_DE_ANTES = [
  "degradado",
  "idade_rodada_s",
  "idade_saudavel_s",
  "inscricoes_push_do_admin",
  "medidor",
  "rodadas_degradadas_seguidas",
  "ultima_rodada_em",
  "ultima_saudavel_em",
];
const CHAVE_NOVA = "privacidade_dias";
const CHAVES = [...CHAVES_DE_ANTES, CHAVE_NOVA].sort();
const COMENTARIO_1695 =
  /COMMENT ON FUNCTION public\.saude_da_loja\(\) IS '([^']*)';/.exec(
    MIGRATION_1695,
  )[1];

// ---------------------------------------------------------------------------
// apoio
// ---------------------------------------------------------------------------
let contaSavepoint = 0;
/** Roda `fn` num SAVEPOINT sempre desfeito; devolve o erro (ou null). */
async function tentar(c, fn) {
  const sp = `sp_2000_${++contaSavepoint}`;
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
  `00000000-0000-4000-8000-0000200000${String(n).padStart(2, "0")}`;
/** Uma conta de fixture (a tabela de pedidos de privacidade referencia auth.users). Devolve o id. */
async function conta(c, n) {
  const id = idConta(n);
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, '{}'::jsonb)`,
    [id, `cliente${n}@privacidade2000.fixture.invalid`],
  );
  return id;
}
/**
 * Um pedido de privacidade de fixture, criado há `idade` (um interval em texto; negativo = no futuro) e levado a `situacao` pelo gatilho REAL
 * (UPDATE: quem decide é carimbado pelo servidor). Devolve { id, user }.
 */
async function pedido(
  c,
  n,
  { tipo = "excluir_conta", idade = "3 days", situacao = "aberto" } = {},
) {
  const user = await conta(c, n);
  const email =
    tipo === "corrigir_email"
      ? `novo${n}@privacidade2000.fixture.invalid`
      : null;
  const id = (
    await c.query(
      `INSERT INTO public.pedidos_de_privacidade (user_id, tipo, email_novo, criado_em)
       VALUES ($1, $2, $3, now() - $4::interval) RETURNING id`,
      [user, tipo, email, idade],
    )
  ).rows[0].id;
  if (situacao !== "aberto")
    await c.query(
      "UPDATE public.pedidos_de_privacidade SET situacao = $2 WHERE id = $1",
      [id, situacao],
    );
  return { id, user };
}
/** Uma conta de admin com `aparelhos` inscrições de push (para a chave de antes sair com número diferente de zero). */
async function admin(c, n, aparelhos) {
  const id = await conta(c, n);
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, $2, 'admin')",
    [id, `Fixture admin ${n}`],
  );
  for (let i = 0; i < aparelhos; i++)
    await c.query(
      `INSERT INTO public.push_subscriptions (endpoint, p256dh, auth, user_id)
       VALUES ($1, 'p256dh-fixture-2000', 'auth-fixture-2000', $2)`,
      [`https://push.privacidade2000.fixture.invalid/${n}-${i}`, id],
    );
  return id;
}
const limparPedidos = (c) =>
  c.query("DELETE FROM public.pedidos_de_privacidade");
/** Retrato das tabelas que a função lê (para "nenhum dado mudou"). */
async function retrato(c) {
  return (
    await c.query(
      `SELECT (SELECT count(*)::int FROM public.pedidos_de_privacidade) AS pedidos,
              (SELECT md5(coalesce(string_agg(to_jsonb(s)::text, '|' ORDER BY s.id), '')) FROM public.pedidos_de_privacidade s) AS h_pedidos,
              (SELECT count(*)::int FROM public.push_subscriptions) AS subs,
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
  // A função é a única porta: o anon (a chave pública da loja) não lê a tabela por conta própria.
  assert.equal(
    (
      await como(
        c,
        "anon",
        "SELECT count(*) FROM public.pedidos_de_privacidade",
      )
    ).codigo,
    "42501",
    "o anon não lê pedidos_de_privacidade diretamente (a chave nova é só a idade)",
  );

  // Sem pedido nenhum: nulo (nunca 0), as 9 chaves exatas.
  await limparPedidos(c);
  for (const papel of ["anon", "authenticated"]) {
    const s = await ler_(c, papel);
    assert.deepEqual(
      Object.keys(s).sort(),
      CHAVES,
      `${papel}: as 9 chaves da saúde (as 8 de antes e ${CHAVE_NOVA})`,
    );
    assert.equal(
      s[CHAVE_NOVA],
      null,
      `${papel}: sem pedido aberto, ${CHAVE_NOVA} é nulo (nunca 0: 0 seria "pedido de hoje")`,
    );
  }

  // Um pedido aberto de 3 dias.
  const tres = await pedido(c, 1, { idade: "3 days" });
  for (const papel of ["anon", "authenticated"]) {
    const s = await ler_(c, papel);
    assert.equal(
      typeof s[CHAVE_NOVA],
      "number",
      `${papel}: ${CHAVE_NOVA} é número`,
    );
    assert.equal(s[CHAVE_NOVA], 3, `${papel}: pedido aberto de 3 dias = 3`);
  }
  // Não vaza: o JSON não carrega id, e-mail, nome, tipo nem situação.
  const texto = JSON.stringify(await ler_(c, "anon"));
  for (const proibido of [
    tres.id,
    tres.user,
    "privacidade2000",
    "fixture",
    "excluir_conta",
    "corrigir_email",
    "aberto",
    "email",
    "@",
  ])
    assert(
      !texto.includes(proibido),
      `a leitura pública não vaza "${proibido}": ${texto}`,
    );

  // Dias COMPLETOS: 3 dias e 23 h 59 min ainda é 3 (arredondar daria 4).
  await limparPedidos(c);
  await pedido(c, 2, { idade: "3 days 23 hours 59 minutes" });
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    3,
    "dias completos (3 dias e 23 horas = 3)",
  );
  // Os marcos do prazo: 7 dias (metade, onde o vigia passa a alarmar) e 15 (o limite da lei).
  for (const [i, [idade, dias]] of [
    ["7 days", 7],
    ["15 days", 15],
    ["15 days 1 hour", 15],
    ["16 days", 16],
  ].entries()) {
    await limparPedidos(c);
    await pedido(c, 3 + i, { idade });
    assert.equal(
      (await ler_(c, "authenticated"))[CHAVE_NOVA],
      dias,
      `pedido aberto há ${idade} = ${dias}`,
    );
  }

  // Vários, os dois tipos: vale o MAIS ANTIGO (9 dias), não o mais novo nem a soma.
  await limparPedidos(c);
  await pedido(c, 10, { tipo: "corrigir_email", idade: "1 day" });
  const nove = await pedido(c, 11, { tipo: "excluir_conta", idade: "9 days" });
  await pedido(c, 12, { tipo: "excluir_conta", idade: "4 days" });
  for (const papel of ["anon", "authenticated"])
    assert.equal(
      (await ler_(c, papel))[CHAVE_NOVA],
      9,
      `${papel}: vários pedidos abertos (1, 9 e 4 dias; os dois tipos): o mais antigo (9)`,
    );

  // Pedido já decidido NÃO conta, mesmo muito antigo: atendido (40 dias) e recusado (30 dias) ao lado dos abertos.
  await pedido(c, 13, { idade: "40 days", situacao: "atendido" });
  await pedido(c, 14, { idade: "30 days", situacao: "recusado" });
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    9,
    "atendido e recusado não contam (40 e 30 dias ao lado dos abertos: segue 9)",
  );
  // O pedido mais antigo é atendido pelo gatilho REAL (UPDATE): o relógio passa para o aberto seguinte (4 dias).
  await c.query(
    "UPDATE public.pedidos_de_privacidade SET situacao = 'atendido' WHERE id = $1",
    [nove.id],
  );
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    4,
    "atendido o mais antigo (o gatilho carimba), o relógio passa para o próximo aberto (4): atendido não conta",
  );
  // Só decididos: nulo (não 0).
  await c.query(
    "UPDATE public.pedidos_de_privacidade SET situacao = 'recusado' WHERE situacao = 'aberto'",
  );
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    null,
    "só pedidos decididos (atendido e recusado não contam): nulo",
  );

  // Pedido de hoje = 0 (não nulo); relógio adiantado (criado_em no futuro) nunca dá negativo.
  await limparPedidos(c);
  await pedido(c, 20, { idade: "0 seconds" });
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    0,
    "pedido de hoje = 0 (e não nulo)",
  );
  await limparPedidos(c);
  await pedido(c, 21, { idade: "-2 days" });
  assert.equal(
    (await ler_(c, "anon"))[CHAVE_NOVA],
    0,
    "criado_em no futuro (relógio adiantado) = 0, nunca negativo",
  );
}

// ---------------------------------------------------------------------------
// (b) as 8 chaves de antes saem idênticas às do corpo da 20261695000000
// ---------------------------------------------------------------------------
async function chavesDeAntes(c) {
  const rodar = async (linha) => {
    await c.query("DELETE FROM public.saude_da_reconciliacao");
    await c.query("DELETE FROM public.push_subscriptions");
    await limparPedidos(c);
    if (linha)
      await c.query(
        `INSERT INTO public.saude_da_reconciliacao (id, ultima_rodada_em, ultima_saudavel_em, degradado, etapas_com_falha, rodadas_degradadas_seguidas)
         VALUES (1, now() - interval '7 minutes 13 seconds', now() - interval '3 hours', true, '{estornos}', 4)`,
      );
    await admin(c, 30, 2); // a chave de antes que vem da 1695 tem de seguir igual
    if (linha) await pedido(c, 31, { idade: "5 days" }); // a chave nova tem de ser ignorada por quem lê as 8
    const nova = await ler_(c, "anon");
    await c.query(ROLLBACK);
    assert.equal(
      await hashVivo(c),
      SAUDE_COM_PRIVACIDADE.hashVigente,
      "o rollback devolveu o corpo da 20261695000000",
    );
    const antiga = await ler_(c, "anon");
    assert.deepEqual(
      Object.keys(antiga).sort(),
      CHAVES_DE_ANTES,
      "o corpo antigo tem só as 8 chaves",
    );
    const { [CHAVE_NOVA]: dias, ...resto } = nova;
    assert.equal(
      dias,
      linha ? 5 : null,
      `a chave nova viu ${linha ? "o pedido de 5 dias" : "nenhum pedido (nulo)"}`,
    );
    assert.equal(resto.inscricoes_push_do_admin, 2);
    assert.deepEqual(
      resto,
      antiga,
      `as 8 chaves de antes (${linha ? "com" : "sem"} linha da saúde e pedido) saem IDÊNTICAS às do corpo antigo`,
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
// (c) dado que já existia + reaplicar 3x (LF e CRLF)
// ---------------------------------------------------------------------------
async function reaplicar(c) {
  await desfeita(c, async () => {
    await admin(c, 40, 2);
    await pedido(c, 41, { idade: "6 days" });
    await pedido(c, 42, { tipo: "corrigir_email", idade: "20 days" });
    await pedido(c, 43, { idade: "50 days", situacao: "atendido" });
    const antesFoto = await foto(c);
    const antesDados = await retrato(c);
    assert.equal(
      antesFoto.h,
      SAUDE_COM_PRIVACIDADE.hashDesta,
      "estado de partida",
    );
    const antesLeitura = (await ler_(c, "anon"))[CHAVE_NOVA];
    assert.equal(antesLeitura, 20, "o pedido mais antigo que já existia vale");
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
        "reaplicar: nenhuma linha lida/reescrita (pedidos, aparelhos, perfis)",
      );
      assert.equal((await ler_(c, "anon"))[CHAVE_NOVA], antesLeitura);
    }
  });
}

// ---------------------------------------------------------------------------
// (d) rollback
// ---------------------------------------------------------------------------
async function rollbacks(c) {
  await desfeita(c, async () => {
    await admin(c, 50, 1);
    await pedido(c, 51, { idade: "11 days" });
    await pedido(c, 52, { idade: "2 days", situacao: "recusado" });
    const antes = await foto(c);
    const dados = await retrato(c);
    // O rollback da 20261695000000 recusa com o corpo novo no ar: a ordem certa é este primeiro.
    const e = await tentar(c, () => c.query(ROLLBACK_1695));
    assert.match(
      e?.message ?? "(aplicou)",
      /B1_BASELINE_DIVERGENT.*redefinicao posterior/,
      "o rollback da 20261695000000 recusa com o corpo desta migration no ar",
    );
    assert.deepEqual(await foto(c), antes, "a recusa não escreveu nada");
    for (let vez = 1; vez <= 2; vez++) {
      await c.query(ROLLBACK);
      const f = await foto(c);
      assert.equal(
        f.h,
        SAUDE_COM_PRIVACIDADE.hashVigente,
        `rollback (${vez}ª vez): corpo da 20261695000000 byte a byte`,
      );
      assert.equal(
        f.comentario,
        COMENTARIO_1695,
        "o COMMENT da 20261695000000 volta",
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
        "depois do rollback, só as 8 chaves",
      );
    }
    await c.query(MIGRATION);
    assert.deepEqual(
      await foto(c),
      antes,
      "reaplicar depois do rollback volta ao estado exato",
    );
    assert.equal((await ler_(c, "anon"))[CHAVE_NOVA], 11);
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
      "loja que ainda esta no corpo da 20261500000000 (sem a 20261695000000)",
      [ROLLBACK, ROLLBACK_1695],
      /B1_BASELINE_DIVERGENT.*corpo desconhecido.*aplique a 20261695000000 antes/,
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
      "coluna lida renomeada (pedidos_de_privacidade.criado_em)",
      [
        "ALTER TABLE public.pedidos_de_privacidade RENAME COLUMN criado_em TO quando_x",
      ],
      /B1_BASELINE_DIVERGENT.*pedidos_de_privacidade nao tem as colunas situacao \(text\) e criado_em/,
    ],
    [
      "coluna lida renomeada (pedidos_de_privacidade.situacao)",
      [
        "ALTER TABLE public.pedidos_de_privacidade RENAME COLUMN situacao TO estado_x",
      ],
      /B1_BASELINE_DIVERGENT.*pedidos_de_privacidade nao tem as colunas situacao \(text\) e criado_em/,
    ],
    [
      "tabela de pedidos de privacidade ausente (falta a 20261238000000)",
      ["DROP TABLE public.pedidos_de_privacidade"],
      /B1_BASELINE_DIVERGENT.*pedidos_de_privacidade nao tem as colunas.*20261238000000/,
    ],
    [
      "função ausente",
      ["DROP FUNCTION public.saude_da_loja()"],
      /B1_BASELINE_DIVERGENT.*nao existe/,
    ],
  ];
  const fonte = () =>
    "SELECT md5(coalesce(string_agg(p.prosrc, '|' ORDER BY p.oid), '')) AS h FROM pg_proc p WHERE p.proname = 'saude_da_loja'";
  let recusas = 0;
  for (const [nome, plantio, erro] of casos) {
    await desfeita(c, async () => {
      for (const s of plantio) await c.query(s);
      const antes = await c.query(fonte());
      const e = await tentar(c, () => c.query(MIGRATION));
      assert.match(
        e?.message ?? "(aplicou)",
        erro,
        `pré-voo deveria recusar: ${nome}`,
      );
      const depois = await c.query(fonte());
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
  let p = null;
  try {
    const n0 = await lerN();
    assert.equal(n0, null, "o clone começa sem pedido aberto");
    await outra.query("BEGIN");
    p = await pedido(outra, 60, { idade: "3 days" }); // aberto, não confirmado
    assert.equal(
      await lerN(),
      null,
      "a leitura não vê o pedido que ninguém confirmou",
    );
    await outra.query("COMMIT");
    assert.equal(
      await lerN(),
      3,
      "confirmado, a próxima leitura vê o pedido de 3 dias (sem cache)",
    );
    await outra.query("BEGIN");
    await outra.query(
      "UPDATE public.pedidos_de_privacidade SET situacao = 'atendido' WHERE id = $1",
      [p.id],
    );
    assert.equal(
      await lerN(),
      3,
      "o atendimento que ninguém confirmou ainda não tira o pedido do relógio",
    );
    await outra.query("COMMIT");
    assert.equal(
      await lerN(),
      null,
      "confirmado o atendimento, o pedido sai do relógio na hora",
    );
  } finally {
    await outra.query("ROLLBACK").catch(() => {});
    if (p) {
      // Limpeza de melhor esforço (o clone some no fim): nunca mascara o erro da prova.
      for (const sql of [
        "DELETE FROM public.pedidos_de_privacidade WHERE user_id = $1",
        "DELETE FROM auth.users WHERE id = $1",
      ])
        await outra.query(sql, [p.user]).catch(() => {});
    }
    await outra.end();
  }
}

// ---------------------------------------------------------------------------
// (g) as fichas executadas no catálogo real, nos três estados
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
  const CORPO_252 = CONF.ROL_FECHADO_POR_CONSULTA[A252].filter((i) =>
    i.startsWith("saude_da_loja: corpo exato"),
  );
  assert.equal(CORPO_252.length, 1);
  assert.deepEqual(
    CONF.ROL_FECHADO_POR_CONSULTA[A252],
    CONF.ROL_FECHADO_POR_CONSULTA[B252],
    "254a e 254b tem o mesmo rol",
  );
  assert.deepEqual(
    CONF.ROL_FECHADO_POR_CONSULTA[A252],
    CONF.ROL_FECHADO_POR_CONSULTA[A248],
    "254a e 248a tem o mesmo rol (so o hash do corpo muda)",
  );
  await desfeita(c, async () => {
    // Estado 1: o corpo desta migration (a árvore).
    assert.deepEqual(
      await consulta(c, A187),
      [],
      "187a positiva com o corpo desta migration no ar",
    );
    assert.deepEqual(
      await consulta(c, A248),
      [],
      "248a positiva com o corpo desta migration no ar (aceita a sucessora)",
    );
    assert.deepEqual(await consulta(c, A252), [], "254a positiva DEPOIS");
    assert.deepEqual(
      await consulta(c, B252),
      CORPO_252,
      "254b reprova SO o corpo DEPOIS (a base vigente ja nao esta no ar)",
    );
    // Estado 2: o corpo da 20261695000000 (a base vigente).
    await c.query(ROLLBACK);
    assert.deepEqual(
      await consulta(c, A187),
      [],
      "187a positiva com o corpo da 20261695000000 no ar",
    );
    assert.deepEqual(
      await consulta(c, A248),
      [],
      "248a positiva com o corpo da 20261695000000 no ar",
    );
    assert.deepEqual(await consulta(c, B252), [], "254b positiva ANTES");
    assert.deepEqual(
      await consulta(c, A252),
      CORPO_252,
      "254a reprova SO o corpo ANTES",
    );
    // Estado 3: o corpo da 20261500000000 (nenhuma das duas sucessoras): a 187a ainda aceita; 248a e 254a/b reprovam o corpo.
    await c.query(ROLLBACK_1695);
    assert.deepEqual(
      await consulta(c, A187),
      [],
      "187a positiva com o corpo da 20261500000000 no ar",
    );
    for (const f of [A248, A252, B252])
      assert.deepEqual(
        await consulta(c, f),
        CORPO_252,
        `${f} reprova SO o corpo no estado da 20261500000000`,
      );
    // Corpo estranho.
    await c.query(
      `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{}'::jsonb; END; $f$`,
    );
    assert.deepEqual(
      await consulta(c, A187),
      SAU_CORPO,
      "187a reprova exatamente o item do corpo quando o corpo é estranho",
    );
    for (const f of [A248, A252, B252])
      assert.deepEqual(
        await consulta(c, f),
        CORPO_252,
        `${f} reprova exatamente o item do corpo quando o corpo é estranho`,
      );
  });
}

// ---------------------------------------------------------------------------
// (h) MUTANTES: a MESMA prova de comportamento tem de cair com cada defeito; e o pós-voo dos que quebram a forma recusa sozinho.
// ---------------------------------------------------------------------------
const SEM_CONFERENCIA = (sql) =>
  sql
    .replace(
      /DO \$preflight_20261703000000\$[\s\S]*?END \$preflight_20261703000000\$;\n?/,
      "",
    )
    .replace(
      /DO \$posvoo_20261703000000\$[\s\S]*?END \$posvoo_20261703000000\$;\n?/,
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
const IDADE =
  "greatest(0, floor(extract(epoch FROM (now() - m.criado_em)) / 86400))";
const CHAVE_SQL = `'privacidade_dias', (SELECT ${IDADE}::integer FROM (SELECT min(pp.criado_em) AS criado_em FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto') m WHERE m.criado_em IS NOT NULL));`;
// [nome, mutação, fragmento da asserção que o derruba, o pós-voo (com as conferências) também recusa?]
const MUTANTES = [
  [
    "sem a chave (volta às 8 chaves)",
    (s) => trocar(s, `,\n    ${CHAVE_SQL}`, ");"),
    "as 9 chaves",
    true,
  ],
  [
    "sem o filtro de pendente (conta atendido e recusado também)",
    (s) => trocar(s, " WHERE pp.situacao = 'aberto'", ""),
    "não contam",
    false,
  ],
  [
    "pega o pedido mais novo (max em vez de min)",
    (s) => trocar(s, "min(pp.criado_em)", "max(pp.criado_em)"),
    "o mais antigo",
    false,
  ],
  [
    "arredonda em vez de contar dias completos",
    (s) =>
      trocar(
        s,
        "floor(extract(epoch FROM (now() - m.criado_em)) / 86400)",
        "round(extract(epoch FROM (now() - m.criado_em)) / 86400)",
      ),
    "dias completos",
    false,
  ],
  [
    "devolve 0 em vez de nulo quando não há pedido aberto",
    (s) => trocar(s, " WHERE m.criado_em IS NOT NULL", ""),
    "é nulo",
    false,
  ],
  [
    "sem o piso em 0 (relógio adiantado dá negativo)",
    (s) =>
      trocar(
        s,
        IDADE,
        "floor(extract(epoch FROM (now() - m.criado_em)) / 86400)",
      ),
    "nunca negativo",
    false,
  ],
  [
    "conta pedidos em vez de dar a idade",
    (s) =>
      trocar(
        s,
        "floor(extract(epoch FROM (now() - m.criado_em)) / 86400)",
        "(SELECT count(*) FROM public.pedidos_de_privacidade)",
      ),
    "de 3 dias",
    false,
  ],
  [
    "idade em horas em vez de dias",
    (s) => trocar(s, "/ 86400", "/ 3600"),
    "de 3 dias",
    false,
  ],
  [
    "devolve texto em vez de número",
    (s) =>
      trocar(
        s,
        "::integer FROM (SELECT min(pp.criado_em)",
        "::text FROM (SELECT min(pp.criado_em)",
      ),
    "é número",
    false,
  ],
  [
    "perde uma das chaves de antes (medidor)",
    (s) => trocar(s, "    'medidor', 1,\n", ""),
    "as 9 chaves",
    true,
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
    true,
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
  for (const [nome, muta, fragmento, posvooRecusa] of MUTANTES) {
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
    if (posvooRecusa)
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
    assert.equal(
      await hashVivo(c),
      SAUDE_COM_PRIVACIDADE.hashDesta,
      "o clone deve estar com a migration aplicada (corpo vivo = o desta migration)",
    );
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM public.pedidos_de_privacidade",
        )
      ).rows[0].n,
      0,
      "a tabela de pedidos de privacidade nasce vazia no clone (a prova só escreve em transação desfeita ou limpa o que criou)",
    );
    await provar(
      "comportamento: nulo sem pedido; 3 dias = 3; dias completos; marcos 7/15; o mais antigo; atendido e recusado não contam; hoje = 0; futuro = 0; não vaza; papéis",
      () => desfeita(c, () => comportamento(c)),
    );
    await provar(
      "as 8 chaves de antes saem idênticas às do corpo da 20261695000000 (tabela vazia e com pedido)",
      () => chavesDeAntes(c),
    );
    await provar(
      "dado que já existia + reaplicar 3x (LF, CRLF, LF): nada muda",
      () => reaplicar(c),
    );
    await provar(
      "rollback (2x) devolve o corpo, o COMMENT e a ACL da 20261695000000 sem apagar nada; o rollback dela recusa antes",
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
      "fichas 187a, 248a, 254a e 254b executadas nos três estados e com corpo estranho",
      () => portao(c),
    );
    const mortos = await provar("mutantes da migration", () => mutantes(c));
    console.log(
      `\na-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva: ${provas} provas ok; ${recusas} recusas do pré-voo; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Saúde da loja diz há quantos dias o pedido de privacidade espera (PG17)",
      `${provas} provas, ${recusas} recusas do pré-voo, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end();
  }
}
main().catch((e) =>
  falhar(
    "A_SAUDE_DA_LOJA_DIZ_HA_QUANTOS_DIAS_O_PEDIDO_DE_PRIVACIDADE_ESPERA",
    e.stack || e.message,
  ),
);
