"use strict";
/* eslint-disable security/detect-object-injection, security/detect-non-literal-fs-filename --
 * Toda chave indexada vem de constante do próprio teste; os únicos caminhos de arquivo são os da migration 20261705000000, do rollback dela,
 * da 20261695000000 (a saude_da_loja que NÃO muda) e das consultas 254a e 254b dentro do repositório. */
/**
 * PROVA VIVA da migration 20261705000000_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera.sql contra o Postgres EFÊMERO com as
 * migrations aplicadas do zero (rodar-isolado.cjs, clone exclusivo; nunca banco real). Toda pessoa, e-mail, pedido e chave daqui é FIXTURE
 * inventada (@privacidade1703.fixture.invalid; a chave é de mentira e só vive numa transação desfeita); nenhum dado real de cliente.
 *
 * O DEFEITO: o pedido de privacidade da cliente final (excluir a conta, corrigir o e-mail) tem 15 dias de prazo (a promessa da tela da loja) e só aparecia
 * se a lojista abrisse o painel; o dono, com 150-300 lojas, não via prazo nenhum. Agora o app de gestão lê, 1x por dia, privacidade_da_loja_para_a_gestao(p_chave)
 * com a CHAVE PRÓPRIA da loja (o hash da porta única do plano): {"dias_do_mais_antigo": N}. A leitura PÚBLICA (saude_da_loja) NÃO ganha o número (decisão do sócio).
 *
 * O QUE SE PROVA:
 *   (a) comportamento: loja SEM chave instalada = porta fechada (mesmo com pedido aberto); anon e authenticated SEM a chave (nula, vazia, errada, com espaço, a
 *       chave em outra caixa, o próprio HASH guardado) = a MESMA recusa 'nao_autorizado' (42501), sem detalhe; hash da chave vazia instalado NÃO deixa a chave
 *       nula/vazia entrar; com a chave certa anon e authenticated leem, service_role não executa (permission denied) e a ACL não tem PUBLIC; o anon não lê as
 *       tabelas por conta própria; nulo sem pedido (nunca 0); 3 dias = 3; dias completos; marcos 7/15; o MAIS ANTIGO; atendido e recusado NÃO contam (nem o que o
 *       gatilho real acabou de atender); só decididos = nulo; hoje = 0; futuro = 0; +infinity = 0; -infinity = o maior inteiro, e NENHUM dá erro; a resposta tem SÓ a
 *       chave dias_do_mais_antigo e nada da cliente vaza; saude_da_loja() segue com 8 chaves e sem a palavra "privacidade";
 *   (b) saude_da_loja() NÃO mudou: o corpo vivo é byte a byte o da 20261695000000 (hash e texto), com o mesmo COMMENT e a mesma ACL, antes, depois de reaplicar,
 *       depois do rollback e depois de reaplicar de novo;
 *   (c) dado que já existia (pedido aberto e decidido, conta, aparelho, a chave instalada) + reaplicar 3x (LF e CRLF): corpo, ACL, dono, comentário e linhas não mudam;
 *   (d) rollback (2x) tira só a função nova (a porta some: 42883), sem apagar nada (nem a chave, nem os pedidos); reaplicar volta ao estado exato; o rollback recusa
 *       corpo desconhecido e sobrecarga;
 *   (e) pré-voo recusa estado divergente sem escrever (corpo desconhecido, sobrecarga, outra assinatura, tabela da chave ausente ou torta, tabela de pedidos ausente
 *       ou com coluna renomeada, saude_da_loja dizendo privacidade_dias);
 *   (f) duas conexões reais: a leitura enxerga só o que a outra CONFIRMOU (o pedido novo e o pedido atendido);
 *   (g) as fichas 254a/254b EXECUTADAS no catálogo real em vários estados (aplicado, rollback, corpo estranho, ACL aberta, saude_da_loja com o número, chave torta);
 *   (h) MUTANTES (sem a fechadura, sem a recusa de chave nula/vazia, sem o SHA-256, sem o REVOKE, EXECUTE ao service_role, devolve identificador, mensagem que
 *       diferencia o motivo, sem SECURITY DEFINER, sem o filtro de pendente, o mais novo, arredonda, 0 em vez de nulo, sem o piso do futuro, sem tratar -infinity,
 *       -infinity some, conta em vez de idade, horas em vez de dias, texto em vez de número): o comportamento cai pelo motivo certo; e o pós-voo recusa sozinho os
 *       que quebram a fechadura, a ACL ou os atributos (VOLATILE e sem search_path só o pós-voo vê).
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs
 */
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

const NOME =
  "20261705000000_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera.sql";
const NOME_1695 =
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql";
const ler = (n) =>
  fs
    .readFileSync(path.join(__dirname, "../../supabase/migrations", n), "utf8")
    .replace(/\r/g, "");
const MIGRATION = ler(NOME);
const ROLLBACK = ler(`rollback-manual-${NOME}`);
const MIGRATION_1695 = ler(NOME_1695);
const CONSULTAS = path.join(__dirname, "../../scripts/publicacao/consultas");
const A254 =
  "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado";
const B254 =
  "254b-antes-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-ausente";

const md5 = (t) => crypto.createHash("md5").update(t, "utf8").digest("hex");
const sha256 = (t) =>
  crypto.createHash("sha256").update(t, "utf8").digest("hex");
/** O corpo (entre $function$ e $function$;) da função `nome` na migration `sql`. */
function corpoDe(sql, nome) {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert(i >= 0, `${nome} não encontrada`);
  const abre = sql.indexOf("AS $function$", i) + "AS $function$".length;
  return sql.slice(abre, sql.indexOf("$function$;", abre));
}
const CORPO_PORTA = corpoDe(MIGRATION, "privacidade_da_loja_para_a_gestao");
const H_PORTA = md5(CORPO_PORTA);
const CORPO_SAUDE = corpoDe(MIGRATION_1695, "saude_da_loja");
const H_SAUDE = md5(CORPO_SAUDE);
const COMENTARIO_SAUDE =
  /COMMENT ON FUNCTION public\.saude_da_loja\(\) IS '([^']*)';/.exec(
    MIGRATION_1695,
  )[1];

const PORTA = "public.privacidade_da_loja_para_a_gestao(text)";
const SAUDE = "public.saude_da_loja()";
const SQL_PORTA =
  "SELECT public.privacidade_da_loja_para_a_gestao($1::text) AS s";
const SQL_SAUDE = "SELECT public.saude_da_loja() AS s";
const CHAVES_DA_SAUDE = [
  "degradado",
  "idade_rodada_s",
  "idade_saudavel_s",
  "inscricoes_push_do_admin",
  "medidor",
  "rodadas_degradadas_seguidas",
  "ultima_rodada_em",
  "ultima_saudavel_em",
];
const CHAVE_DA_PORTA = "dias_do_mais_antigo";
// A chave da loja (FIXTURE: só vive numa transação desfeita) e o hash que o app de gestão mandaria instalar.
const CHAVE = "chave-de-prova-1703-9f3b6c1e8a7d4c2b5e0a";
const HASH = sha256(CHAVE);
const MAIOR_INTEIRO = 2147483647;

// ---------------------------------------------------------------------------
// apoio
// ---------------------------------------------------------------------------
let contaSavepoint = 0;
/** Roda `fn` num SAVEPOINT sempre desfeito; devolve o erro (ou null). */
async function tentar(c, fn) {
  const sp = `sp_1703_${++contaSavepoint}`;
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
/** Tenta `sql` como `papel` (num savepoint desfeito); devolve o código do erro ("ok" se passou), as linhas e o erro. */
async function como(c, papel, sql, params = []) {
  let linhas = null;
  const e = await tentar(c, async () => {
    await c.query(`SET LOCAL ROLE ${papel}`);
    linhas = (await c.query(sql, params)).rows;
  });
  return { codigo: e ? e.code : "ok", linhas, erro: e };
}
/** A porta, como `papel`, com a chave `chave` (num savepoint desfeito). */
const porta = (c, papel, chave) => como(c, papel, SQL_PORTA, [chave]);
/** A leitura da porta com a chave certa; exige que passe. Devolve o JSON. */
async function ler_(c, papel = "anon", chave = CHAVE) {
  const r = await porta(c, papel, chave);
  assert.equal(
    r.codigo,
    "ok",
    `${papel} com a chave certa lê a porta (sem erro, mesmo com data estranha): ${r.erro?.message}`,
  );
  return r.linhas[0].s;
}
const dias = async (c, papel = "anon") =>
  (await ler_(c, papel))[CHAVE_DA_PORTA];
/** Instala o hash da chave como o app de gestão faz: definir_chave, só service_role (dentro da transação do chamador). */
async function instalarChave(c, hash = HASH) {
  await c.query("SET LOCAL ROLE service_role");
  try {
    await c.query(
      "SELECT public.assinatura_da_loja_definir_chave($1::text, true)",
      [hash],
    );
  } finally {
    await c.query("RESET ROLE");
  }
}
/** A leitura PÚBLICA, como `papel`. */
async function saudePublica(c, papel = "anon") {
  const r = await como(c, papel, SQL_SAUDE);
  assert.equal(
    r.codigo,
    "ok",
    `${papel} lê a saúde pública: ${r.erro?.message}`,
  );
  return r.linhas[0].s;
}

const idConta = (n) =>
  `00000000-0000-4000-8000-0000170300${String(n).padStart(2, "0")}`;
/** Uma conta de fixture (a tabela de pedidos de privacidade referencia auth.users). Devolve o id. */
async function conta(c, n) {
  const id = idConta(n);
  await c.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, '{}'::jsonb)`,
    [id, `cliente${n}@privacidade1703.fixture.invalid`],
  );
  return id;
}
/**
 * Um pedido de privacidade de fixture, criado há `idade` (um interval em texto; negativo = no futuro) ou em `criado` (um timestamptz em texto, p.ex.
 * '-infinity'), e levado a `situacao` pelo gatilho REAL (UPDATE: quem decide é carimbado pelo servidor). Devolve { id, user }.
 */
async function pedido(
  c,
  n,
  {
    tipo = "excluir_conta",
    idade = "3 days",
    criado = null,
    situacao = "aberto",
  } = {},
) {
  const user = await conta(c, n);
  const email =
    tipo === "corrigir_email"
      ? `novo${n}@privacidade1703.fixture.invalid`
      : null;
  const id = (
    criado
      ? await c.query(
          `INSERT INTO public.pedidos_de_privacidade (user_id, tipo, email_novo, criado_em)
           VALUES ($1, $2, $3, $4::timestamptz) RETURNING id`,
          [user, tipo, email, criado],
        )
      : await c.query(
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
/** Uma conta de admin com `aparelhos` inscrições de push (dado que já existia, para a saúde pública e o retrato). */
async function admin(c, n, aparelhos) {
  const id = await conta(c, n);
  await c.query(
    "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, $2, 'admin')",
    [id, `Fixture admin ${n}`],
  );
  for (let i = 0; i < aparelhos; i++)
    await c.query(
      `INSERT INTO public.push_subscriptions (endpoint, p256dh, auth, user_id)
       VALUES ($1, 'p256dh-fixture-1703', 'auth-fixture-1703', $2)`,
      [`https://push.privacidade1703.fixture.invalid/${n}-${i}`, id],
    );
  return id;
}
const limparPedidos = (c) =>
  c.query("DELETE FROM public.pedidos_de_privacidade");
/** Retrato das tabelas que a porta lê (para "nenhum dado mudou"): pedidos, o hash da chave, aparelhos, perfis. */
async function retrato(c) {
  return (
    await c.query(
      `SELECT (SELECT count(*)::int FROM public.pedidos_de_privacidade) AS pedidos,
              (SELECT md5(coalesce(string_agg(to_jsonb(s)::text, '|' ORDER BY s.id), '')) FROM public.pedidos_de_privacidade s) AS h_pedidos,
              (SELECT count(*)::int FROM public.assinatura_da_loja_chave) AS chaves,
              (SELECT md5(coalesce(string_agg(to_jsonb(k)::text, '|' ORDER BY k.id), '')) FROM public.assinatura_da_loja_chave k) AS h_chaves,
              (SELECT count(*)::int FROM public.push_subscriptions) AS subs,
              (SELECT md5(coalesce(string_agg(to_jsonb(s)::text, '|' ORDER BY s.endpoint), '')) FROM public.push_subscriptions s) AS h_subs,
              (SELECT count(*)::int FROM public.profiles) AS perfis,
              (SELECT md5(coalesce(string_agg(to_jsonb(p)::text, '|' ORDER BY p.id), '')) FROM public.profiles p) AS h_perfis`,
    )
  ).rows[0];
}
/** A "foto" de uma função: corpo (md5 e texto), ACL, dono, atributos, comentário e quantas com esse nome. Sem o OID (a função nova ganha OID novo depois do rollback). */
async function foto(c, assinatura, nome) {
  return (
    await c.query(
      `SELECT md5(replace(p.prosrc, E'\\r', '')) AS h, replace(p.prosrc, E'\\r', '') AS texto, p.proacl::text AS acl, p.proowner::int AS dono,
              p.prosecdef, p.provolatile, p.proconfig::text AS config, obj_description(p.oid, 'pg_proc') AS comentario,
              (SELECT count(*)::int FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = $2) AS quantas
         FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
      [assinatura, nome],
    )
  ).rows[0];
}
const fotoPorta = (c) => foto(c, PORTA, "privacidade_da_loja_para_a_gestao");
const fotoSaude = (c) => foto(c, SAUDE, "saude_da_loja");
async function portaExiste(c) {
  return (
    await c.query("SELECT to_regprocedure($1) IS NOT NULL AS ok", [PORTA])
  ).rows[0].ok;
}

// ---------------------------------------------------------------------------
// (b) saude_da_loja() NÃO mudou: byte a byte o corpo da 20261695000000
// ---------------------------------------------------------------------------
async function saudeNaoMudou(c, onde) {
  const f = await fotoSaude(c);
  assert.equal(
    f.h,
    H_SAUDE,
    `${onde}: o corpo vivo de saude_da_loja é o da 20261695000000 (md5)`,
  );
  assert.equal(
    f.texto,
    CORPO_SAUDE,
    `${onde}: e é igual byte a byte ao texto da 20261695000000`,
  );
  assert.equal(
    f.comentario,
    COMENTARIO_SAUDE,
    `${onde}: o COMMENT de saude_da_loja é o da 20261695000000`,
  );
  assert.equal(f.quantas, 1, `${onde}: saude_da_loja segue uma só`);
  assert(
    !f.texto.includes("privacidade"),
    `${onde}: a palavra "privacidade" não aparece em saude_da_loja`,
  );
  const acl = (
    await c.query(
      `SELECT has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS srv,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS publico
         FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
      [SAUDE],
    )
  ).rows[0];
  assert.deepEqual(
    acl,
    { anon: true, auth: true, srv: false, publico: false },
    `${onde}: a ACL de saude_da_loja é a de sempre (anon e authenticated)`,
  );
  for (const papel of ["anon", "authenticated"]) {
    const s = await saudePublica(c, papel);
    assert.deepEqual(
      Object.keys(s).sort(),
      CHAVES_DA_SAUDE,
      `${onde}: ${papel} lê as 8 chaves de sempre na leitura pública, nenhuma de privacidade`,
    );
  }
}

// ---------------------------------------------------------------------------
// (a) comportamento (o MESMO que os mutantes têm de derrubar); roda DENTRO de uma transação que o chamador desfaz
// ---------------------------------------------------------------------------
async function comportamento(c) {
  await limparPedidos(c);

  // Loja SEM chave instalada (a tabela da chave nasce vazia): a porta é FECHADA por padrão, mesmo com pedido aberto e mesmo com "qualquer" chave.
  assert.equal(
    (
      await c.query(
        "SELECT count(*)::int AS n FROM public.assinatura_da_loja_chave",
      )
    ).rows[0].n,
    0,
    "controle: a loja da prova começa sem chave instalada",
  );
  await pedido(c, 1, { idade: "30 days" });
  for (const papel of ["anon", "authenticated"])
    for (const chave of [CHAVE, "", null, HASH]) {
      const r = await porta(c, papel, chave);
      assert.equal(
        r.codigo,
        "42501",
        `${papel}: sem chave definida na loja a porta é fechada (42501), mesmo com pedido aberto e chave ${JSON.stringify(chave)}`,
      );
      assert.equal(
        r.erro.message,
        "nao_autorizado",
        `${papel}: sem chave definida a recusa é a mesma (nao_autorizado), sem dizer o motivo`,
      );
    }

  // A loja instala o hash da chave (o app de gestão manda o SHA-256; a chave nunca chega ao banco).
  await instalarChave(c);

  // Sem a chave certa: a MESMA recusa para todos os casos, sem detalhe, para anon e authenticated.
  for (const papel of ["anon", "authenticated"])
    for (const [nome, chave] of [
      ["nula", null],
      ["vazia", ""],
      ["errada", "outra-chave-qualquer-1703"],
      ["a certa com um espaço no fim", `${CHAVE} `],
      ["a certa em outra caixa", CHAVE.toUpperCase()],
      ["o HASH guardado enviado como chave", HASH],
    ]) {
      const r = await porta(c, papel, chave);
      assert.equal(
        r.codigo,
        "42501",
        `${papel}: chave ${nome} é recusada (42501) e nada vaza`,
      );
      assert.equal(
        r.erro.message,
        "nao_autorizado",
        `${papel}: chave ${nome}: a mesma mensagem nao_autorizado, sem dizer o motivo`,
      );
      assert(
        !r.erro.detail && !r.erro.hint,
        `${papel}: chave ${nome}: a recusa não traz detalhe nem dica`,
      );
    }

  // Hash da chave VAZIA instalado (alguém mandou o SHA-256 de ""): a chave nula e a vazia NÃO podem entrar.
  await instalarChave(c, sha256(""));
  for (const papel of ["anon", "authenticated"])
    for (const [nome, chave] of [
      ["nula", null],
      ["vazia", ""],
    ]) {
      const r = await porta(c, papel, chave);
      assert.equal(
        r.codigo,
        "42501",
        `${papel}: com o hash da chave vazia instalado, a chave ${nome} continua recusada (nula e vazia nunca autenticam)`,
      );
    }
  await instalarChave(c);

  // Com a chave certa: anon e authenticated leem; service_role não executa; PUBLIC não tem EXECUTE.
  for (const papel of ["anon", "authenticated"]) {
    const r = await porta(c, papel, CHAVE);
    assert.equal(
      r.codigo,
      "ok",
      `${papel} com a chave certa lê a porta: ${r.erro?.message}`,
    );
  }
  const srv = await porta(c, "service_role", CHAVE);
  assert.equal(
    srv.codigo,
    "42501",
    "service_role não executa a porta (a chave de serviço é o poder que a porta única dispensa)",
  );
  assert.match(
    srv.erro.message,
    /permission denied/,
    "service_role: recusado por falta de EXECUTE, não pela chave",
  );
  assert.equal(
    (
      await c.query(
        `SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                         WHERE p.oid = to_regprocedure($1) AND x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS publico`,
        [PORTA],
      )
    ).rows[0].publico,
    false,
    "PUBLIC não tem EXECUTE na porta",
  );
  // A porta é a única fechadura: o anon (a chave pública da loja) não lê as tabelas por conta própria.
  for (const tabela of [
    "public.pedidos_de_privacidade",
    "public.assinatura_da_loja_chave",
  ])
    assert.equal(
      (await como(c, "anon", `SELECT count(*) FROM ${tabela}`)).codigo,
      "42501",
      `o anon não lê ${tabela} diretamente`,
    );

  // Sem pedido nenhum: nulo (nunca 0), UMA chave só.
  await limparPedidos(c);
  for (const papel of ["anon", "authenticated"]) {
    const s = await ler_(c, papel);
    assert.deepEqual(
      Object.keys(s),
      [CHAVE_DA_PORTA],
      `${papel}: a resposta tem SÓ a chave ${CHAVE_DA_PORTA}`,
    );
    assert.equal(
      s[CHAVE_DA_PORTA],
      null,
      `${papel}: sem pedido aberto, ${CHAVE_DA_PORTA} é nulo (nunca 0: 0 seria "pedido de hoje")`,
    );
  }

  // Um pedido aberto de 3 dias.
  const tres = await pedido(c, 2, { idade: "3 days" });
  for (const papel of ["anon", "authenticated"]) {
    const s = await ler_(c, papel);
    assert.equal(
      typeof s[CHAVE_DA_PORTA],
      "number",
      `${papel}: ${CHAVE_DA_PORTA} é número`,
    );
    assert.equal(s[CHAVE_DA_PORTA], 3, `${papel}: pedido aberto de 3 dias = 3`);
  }
  // Não vaza: a resposta tem uma chave só e não carrega id, e-mail, nome, tipo nem situação.
  const resposta = await ler_(c, "anon");
  assert.deepEqual(
    Object.keys(resposta),
    [CHAVE_DA_PORTA],
    "a resposta tem só a chave da idade (nada de id, contagem ou tipo)",
  );
  const texto = JSON.stringify(resposta);
  for (const proibido of [
    tres.id,
    tres.user,
    "privacidade1703",
    "fixture",
    "excluir_conta",
    "corrigir_email",
    "aberto",
    "email",
    "@",
  ])
    assert(
      !texto.includes(proibido),
      `a porta não vaza "${proibido}": ${texto}`,
    );

  // Dias COMPLETOS: 3 dias e 23 h 59 min ainda é 3 (arredondar daria 4).
  await limparPedidos(c);
  await pedido(c, 3, { idade: "3 days 23 hours 59 minutes" });
  assert.equal(await dias(c), 3, "dias completos (3 dias e 23 horas = 3)");
  // Os marcos do prazo: 7 dias (metade, onde o vigia passa a alarmar) e 15 (a promessa da tela da loja).
  for (const [i, [idade, esperado]] of [
    ["7 days", 7],
    ["15 days", 15],
    ["15 days 1 hour", 15],
    ["16 days", 16],
  ].entries()) {
    await limparPedidos(c);
    await pedido(c, 4 + i, { idade });
    assert.equal(
      await dias(c, "authenticated"),
      esperado,
      `pedido aberto há ${idade} = ${esperado}`,
    );
  }

  // Vários, os dois tipos: vale o MAIS ANTIGO (9 dias), não o mais novo nem a soma.
  await limparPedidos(c);
  await pedido(c, 10, { tipo: "corrigir_email", idade: "1 day" });
  const nove = await pedido(c, 11, { tipo: "excluir_conta", idade: "9 days" });
  await pedido(c, 12, { tipo: "excluir_conta", idade: "4 days" });
  for (const papel of ["anon", "authenticated"])
    assert.equal(
      await dias(c, papel),
      9,
      `${papel}: vários pedidos abertos (1, 9 e 4 dias; os dois tipos): o mais antigo (9)`,
    );

  // Pedido já decidido NÃO conta, mesmo muito antigo: atendido (40 dias) e recusado (30 dias) ao lado dos abertos.
  await pedido(c, 13, { idade: "40 days", situacao: "atendido" });
  await pedido(c, 14, { idade: "30 days", situacao: "recusado" });
  assert.equal(
    await dias(c),
    9,
    "atendido e recusado não contam (40 e 30 dias ao lado dos abertos: segue 9)",
  );
  // O pedido mais antigo é atendido pelo gatilho REAL (UPDATE): o relógio passa para o aberto seguinte (4 dias).
  await c.query(
    "UPDATE public.pedidos_de_privacidade SET situacao = 'atendido' WHERE id = $1",
    [nove.id],
  );
  assert.equal(
    await dias(c),
    4,
    "atendido o mais antigo (o gatilho carimba), o relógio passa para o próximo aberto (4): atendido não conta",
  );
  // Só decididos: nulo (não 0).
  await c.query(
    "UPDATE public.pedidos_de_privacidade SET situacao = 'recusado' WHERE situacao = 'aberto'",
  );
  assert.equal(
    await dias(c),
    null,
    "só pedidos decididos (atendido e recusado não contam): nulo",
  );

  // Pedido de hoje = 0 (não nulo); relógio adiantado (criado_em no futuro) nunca dá negativo.
  await limparPedidos(c);
  await pedido(c, 20, { idade: "0 seconds" });
  assert.equal(await dias(c), 0, "pedido de hoje = 0 (e não nulo)");
  await limparPedidos(c);
  await pedido(c, 21, { idade: "-2 days" });
  assert.equal(
    await dias(c),
    0,
    "criado_em no futuro (relógio adiantado) = 0, nunca negativo",
  );

  // Data infinita: NENHUMA derruba a porta. +infinity = 0 (como o futuro); -infinity = o maior inteiro ("velho demais", acende o alarme em vez de sumir).
  await limparPedidos(c);
  await pedido(c, 22, { criado: "infinity" });
  assert.equal(await dias(c), 0, "criado_em +infinity = 0, sem erro");
  await limparPedidos(c);
  await pedido(c, 23, { criado: "-infinity" });
  assert.equal(
    await dias(c),
    MAIOR_INTEIRO,
    "criado_em -infinity = o maior inteiro (velho demais para contar), sem erro",
  );
  await limparPedidos(c);
  await pedido(c, 24, { criado: "-infinity" });
  await pedido(c, 25, { idade: "3 days" });
  assert.equal(
    await dias(c, "authenticated"),
    MAIOR_INTEIRO,
    "-infinity ao lado de um pedido normal: o mais antigo (o lixo) manda, sem erro",
  );
  await limparPedidos(c);
  await pedido(c, 26, { criado: "infinity" });
  await pedido(c, 27, { idade: "3 days" });
  assert.equal(
    await dias(c),
    3,
    "+infinity ao lado de um pedido normal não esconde o pedido de 3 dias",
  );
  // Dado muito antigo (mas finito) não estoura o inteiro.
  await limparPedidos(c);
  await pedido(c, 28, { criado: "0001-01-01 00:00:00+00" });
  const velho = await dias(c);
  assert(
    Number.isInteger(velho) && velho > 700000 && velho <= MAIOR_INTEIRO,
    `data finita muito antiga vira um inteiro grande: ${velho}`,
  );

  // A leitura PÚBLICA segue sem o número (a decisão do sócio).
  await saudeNaoMudou(c, "durante o comportamento");
}

// ---------------------------------------------------------------------------
// (c) dado que já existia + reaplicar 3x (LF e CRLF)
// ---------------------------------------------------------------------------
async function reaplicar(c) {
  await desfeita(c, async () => {
    await instalarChave(c);
    await admin(c, 40, 2);
    await pedido(c, 41, { idade: "6 days" });
    await pedido(c, 42, { tipo: "corrigir_email", idade: "20 days" });
    await pedido(c, 43, { idade: "50 days", situacao: "atendido" });
    const antesPorta = await fotoPorta(c);
    const antesSaude = await fotoSaude(c);
    const antesDados = await retrato(c);
    assert.equal(
      antesPorta.h,
      H_PORTA,
      "estado de partida: o corpo da porta é o desta migration",
    );
    const antesLeitura = await dias(c);
    assert.equal(antesLeitura, 20, "o pedido mais antigo que já existia vale");
    for (const sql of [
      MIGRATION,
      MIGRATION.replace(/\n/g, "\r\n"),
      MIGRATION,
    ]) {
      await c.query(sql);
      assert.deepEqual(
        await fotoPorta(c),
        antesPorta,
        "reaplicar: corpo, ACL, dono, atributos e comentário da porta não mudam",
      );
      assert.deepEqual(
        await fotoSaude(c),
        antesSaude,
        "reaplicar: saude_da_loja não muda (nem corpo, nem ACL, nem comentário)",
      );
      assert.deepEqual(
        await retrato(c),
        antesDados,
        "reaplicar: nenhuma linha lida/reescrita (pedidos, chave, aparelhos, perfis)",
      );
      assert.equal(await dias(c), antesLeitura);
      const r = await porta(c, "anon", "chave-errada");
      assert.equal(r.codigo, "42501", "reaplicar: a fechadura segue no lugar");
    }
    await saudeNaoMudou(c, "depois de reaplicar 3x");
  });
}

// ---------------------------------------------------------------------------
// (d) rollback
// ---------------------------------------------------------------------------
async function rollbacks(c) {
  await desfeita(c, async () => {
    await instalarChave(c);
    await admin(c, 50, 1);
    await pedido(c, 51, { idade: "11 days" });
    await pedido(c, 52, { idade: "2 days", situacao: "recusado" });
    const antes = await fotoPorta(c);
    const dados = await retrato(c);
    const saudeAntes = await fotoSaude(c);
    for (let vez = 1; vez <= 2; vez++) {
      await c.query(ROLLBACK);
      assert.equal(
        await portaExiste(c),
        false,
        `rollback (${vez}ª vez): a função nova sumiu`,
      );
      assert.equal(
        (
          await c.query(
            "SELECT count(*)::int AS n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'privacidade_da_loja_para_a_gestao'",
          )
        ).rows[0].n,
        0,
        `rollback (${vez}ª vez): nenhuma função com o nome ficou`,
      );
      assert.deepEqual(
        await retrato(c),
        dados,
        "o rollback não apagou nada (nem pedido, nem a chave guardada)",
      );
      assert.deepEqual(
        await fotoSaude(c),
        saudeAntes,
        "o rollback não tocou saude_da_loja",
      );
      const r = await porta(c, "anon", CHAVE);
      assert.equal(
        r.codigo,
        "42883",
        `rollback (${vez}ª vez): a porta some (função inexistente), a gestão trata como "não sei"`,
      );
    }
    await c.query(MIGRATION);
    const depois = await fotoPorta(c);
    assert.deepEqual(
      depois,
      antes,
      "reaplicar depois do rollback volta ao estado exato da porta",
    );
    assert.equal(await dias(c), 11);
    assert.deepEqual(await retrato(c), dados);
    await saudeNaoMudou(c, "depois do rollback e de reaplicar");
  });
  // O rollback recusa corpo desconhecido, sobrecarga e outra assinatura (não apaga o que não é desta migration).
  const casos = [
    [
      "corpo desconhecido",
      [
        `CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(p_chave text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{}'::jsonb; END; $f$`,
      ],
      /B1_BASELINE_DIVERGENT.*nao e o corpo da 20261705000000/,
    ],
    [
      "sobrecarga",
      [
        "CREATE FUNCTION public.privacidade_da_loja_para_a_gestao(p_a int, p_b int) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ],
      /B1_BASELINE_DIVERGENT.*sobrecarga/,
    ],
    [
      "outra assinatura (a nossa já não existe)",
      [
        "DROP FUNCTION public.privacidade_da_loja_para_a_gestao(text)",
        "CREATE FUNCTION public.privacidade_da_loja_para_a_gestao(p_a int) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ],
      /B1_BASELINE_DIVERGENT.*outra assinatura/,
    ],
  ];
  for (const [nome, plantio, erro] of casos)
    await desfeita(c, async () => {
      for (const s of plantio) await c.query(s);
      const e = await tentar(c, () => c.query(ROLLBACK));
      assert.match(
        e?.message ?? "(aplicou)",
        erro,
        `o rollback deveria recusar: ${nome}`,
      );
    });
}

// ---------------------------------------------------------------------------
// (e) pré-voo recusa estado divergente sem escrever
// ---------------------------------------------------------------------------
async function preVoo(c) {
  const CORPO_ESTRANHO = `CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(p_chave text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{"estranho": 1}'::jsonb; END; $f$`;
  // O rascunho antigo desta frente punha o número na leitura PÚBLICA: o pré-voo não aplica por cima dessa exposição.
  const SAUDE_COM_O_NUMERO = `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN jsonb_build_object('medidor', 1, 'privacidade_dias', 3); END; $f$`;
  const casos = [
    [
      "corpo desconhecido da função nova",
      [CORPO_ESTRANHO],
      /B1_BASELINE_DIVERGENT.*corpo desconhecido/,
    ],
    [
      "sobrecarga da função nova",
      [
        "CREATE FUNCTION public.privacidade_da_loja_para_a_gestao(p_a int, p_b int) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ],
      /B1_BASELINE_DIVERGENT.*sobrecarga/,
    ],
    [
      "o nome da função nova existe com outra assinatura",
      [
        "DROP FUNCTION public.privacidade_da_loja_para_a_gestao(text)",
        "CREATE FUNCTION public.privacidade_da_loja_para_a_gestao(p_a int) RETURNS int LANGUAGE sql AS 'SELECT 1'",
      ],
      /B1_BASELINE_DIVERGENT.*outra assinatura/,
    ],
    [
      "tabela da chave ausente (falta a 20261399998000)",
      ["DROP TABLE public.assinatura_da_loja_chave"],
      /B1_BASELINE_DIVERGENT.*assinatura_da_loja_chave nao existe.*20261399998000/,
    ],
    [
      "tabela da chave com coluna renomeada",
      [
        "ALTER TABLE public.assinatura_da_loja_chave RENAME COLUMN chave_hash TO hash_x",
      ],
      /B1_BASELINE_DIVERGENT.*assinatura_da_loja_chave nao existe ou nao tem a forma/,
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
      "saude_da_loja (PUBLICA) ja diz privacidade_dias",
      [SAUDE_COM_O_NUMERO],
      /B1_BASELINE_DIVERGENT.*saude_da_loja\(\).*privacidade_dias/,
    ],
  ];
  const fonte = () =>
    `SELECT md5(coalesce(string_agg(p.proname || ':' || p.prosrc || ':' || coalesce(p.proacl::text, ''), '|' ORDER BY p.proname, p.oid), '')) AS h
       FROM pg_proc p WHERE p.proname IN ('privacidade_da_loja_para_a_gestao', 'saude_da_loja')`;
  let recusas = 0;
  for (const [nome, plantio, erro] of casos) {
    // Em cada caso a função nova existe com o corpo certo (exceto os que a trocam), para o pré-voo olhar o estado plantado.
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
  // Controle: sem nenhum defeito plantado, o mesmo apply passa (a função ausente é o caminho normal do primeiro apply).
  await desfeita(c, async () => {
    await c.query(ROLLBACK);
    await c.query(MIGRATION);
    assert.equal(await portaExiste(c), true);
  });
  return recusas;
}

// ---------------------------------------------------------------------------
// (f) duas conexões reais: a leitura enxerga só o que a outra CONFIRMOU
// ---------------------------------------------------------------------------
async function concorrencia(c, url) {
  const outra = new Client({ connectionString: url });
  await outra.connect();
  let p = null;
  // Cada leitura é uma transação NOVA de `c` (now() fresco, como cada chamada da gestão); a chave é instalada só dentro dela (nada confirmado) e some no ROLLBACK.
  const lerN = () =>
    desfeita(c, async () => {
      await instalarChave(c);
      return dias(c);
    });
  try {
    assert.equal(await lerN(), null, "o clone começa sem pedido aberto");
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
// (g) as fichas executadas no catálogo real, em vários estados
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
  const ROL = CONF.ROL_FECHADO_POR_CONSULTA[A254];
  assert.equal(ROL.length, 6, "o rol fechado da 254 tem 6 linhas");
  assert.deepEqual(
    CONF.ROL_FECHADO_POR_CONSULTA[B254],
    ROL,
    "254a e 254b têm o mesmo rol",
  );
  const item = (inicio) => {
    const achados = ROL.filter((i) => i.startsWith(inicio));
    assert.equal(achados.length, 1, `uma linha do rol começa com "${inicio}"`);
    return achados[0];
  };
  const CORPO = item("privacidade_da_loja_para_a_gestao: corpo exato");
  const ATRIBUTOS = item(
    "privacidade_da_loja_para_a_gestao: assinatura e atributos",
  );
  const ACL = item("privacidade_da_loja_para_a_gestao: EXECUTE");
  const TABELAS = item("as tabelas que ela le");
  const SAUDE_ITEM = item("saude_da_loja: a leitura publica");
  await desfeita(c, async () => {
    // Estado 1: aplicado (a árvore). As duas fichas passam (a 254b aceita a função ausente OU a desta migration).
    assert.deepEqual(await consulta(c, A254), [], "254a positiva DEPOIS");
    assert.deepEqual(
      await consulta(c, B254),
      [],
      "254b positiva com a função desta migration (reaplicação idempotente)",
    );
    // Estado 2: depois do rollback (função ausente): a 254a reprova corpo, atributos e ACL; a 254b passa.
    await c.query(ROLLBACK);
    assert.deepEqual(
      await consulta(c, B254),
      [],
      "254b positiva ANTES (função ausente, saude_da_loja no corpo da 20261695000000)",
    );
    assert.deepEqual(
      await consulta(c, A254),
      [ACL, ATRIBUTOS, CORPO].sort(),
      "254a reprova SÓ o corpo, os atributos e a ACL da função que sumiu",
    );
    await c.query(MIGRATION);
    // Estado 3: corpo estranho da função nova.
    await c.query(
      `CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(p_chave text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN '{}'::jsonb; END; $f$`,
    );
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [CORPO],
        `${f} reprova exatamente o item do corpo quando o corpo é estranho`,
      );
    // (a migration e o rollback recusam o corpo estranho: para voltar, tira-se a função à mão)
    await c.query(`DROP FUNCTION ${PORTA}`);
    await c.query(MIGRATION);
    assert.deepEqual(
      await consulta(c, A254),
      [],
      "voltou ao corpo desta migration",
    );
    // Estado 4: ACL aberta (service_role, depois PUBLIC) e atributo trocado.
    await c.query(`GRANT EXECUTE ON FUNCTION ${PORTA} TO service_role`);
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [ACL],
        `${f} reprova a ACL com EXECUTE ao service_role`,
      );
    await c.query(`REVOKE EXECUTE ON FUNCTION ${PORTA} FROM service_role`);
    await c.query(`GRANT EXECUTE ON FUNCTION ${PORTA} TO PUBLIC`);
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [ACL],
        `${f} reprova a ACL com EXECUTE a PUBLIC`,
      );
    await c.query(`REVOKE EXECUTE ON FUNCTION ${PORTA} FROM PUBLIC`);
    await c.query(`REVOKE EXECUTE ON FUNCTION ${PORTA} FROM anon`);
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [ACL],
        `${f} reprova a ACL sem EXECUTE ao anon (a gestão não chegaria)`,
      );
    await c.query(`GRANT EXECUTE ON FUNCTION ${PORTA} TO anon`);
    await c.query(`ALTER FUNCTION ${PORTA} VOLATILE`);
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [ATRIBUTOS],
        `${f} reprova o atributo trocado (VOLATILE)`,
      );
    await c.query(`ALTER FUNCTION ${PORTA} STABLE`);
    assert.deepEqual(
      await consulta(c, A254),
      [],
      "voltou ao estado desta migration",
    );
    // Estado 5: saude_da_loja (PÚBLICA) com o número (o rascunho antigo) e a base vigente trocada por um corpo estranho.
    await c.query(
      `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN jsonb_build_object('medidor', 1, 'privacidade_dias', 3); END; $f$`,
    );
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [SAUDE_ITEM],
        `${f} reprova saude_da_loja dizendo privacidade_dias`,
      );
    await c.query(
      `CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $f$ BEGIN RETURN jsonb_build_object('medidor', 1); END; $f$`,
    );
    assert.deepEqual(
      await consulta(c, A254),
      [],
      "254a aceita saude_da_loja sem a palavra (mesmo que outra migration a redefina depois)",
    );
    assert.deepEqual(
      await consulta(c, B254),
      [SAUDE_ITEM],
      "254b exige o corpo vigente da 20261695000000 (ANTES)",
    );
    // Estado 6: a tabela da chave torta.
    await c.query(CORPO_SAUDE_RECRIAR());
    await c.query(
      "ALTER TABLE public.assinatura_da_loja_chave RENAME COLUMN chave_hash TO hash_x",
    );
    for (const f of [A254, B254])
      assert.deepEqual(
        await consulta(c, f),
        [TABELAS],
        `${f} reprova a tabela da chave torta`,
      );
  });
}
/** Recria saude_da_loja() com o corpo EXATO da 20261695000000 (para o estado 6 da ficha voltar à base). */
function CORPO_SAUDE_RECRIAR() {
  return `CREATE OR REPLACE FUNCTION public.saude_da_loja()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$${CORPO_SAUDE}$function$`;
}

// ---------------------------------------------------------------------------
// (h) MUTANTES: a MESMA prova de comportamento tem de cair com cada defeito; e o pós-voo dos que quebram a forma recusa sozinho.
// ---------------------------------------------------------------------------
const SEM_CONFERENCIA = (sql) =>
  sql
    .replace(
      /DO \$preflight_20261705000000\$[\s\S]*?END \$preflight_20261705000000\$;\n?/,
      "",
    )
    .replace(
      /DO \$posvoo_20261705000000\$[\s\S]*?END \$posvoo_20261705000000\$;\n?/,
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
const LINHA_FECHADURA =
  "IF v_guardado IS NULL OR p_chave IS NULL OR p_chave = '' OR v_enviado <> v_guardado THEN";
const LINHA_SHA =
  "v_enviado := encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex');";
const LINHA_REVOKE =
  "REVOKE ALL ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) FROM PUBLIC, anon, authenticated, service_role;";
const LINHA_GRANT =
  "GRANT EXECUTE ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) TO anon, authenticated;";
const LINHA_RETORNO =
  "RETURN jsonb_build_object('dias_do_mais_antigo', v_dias);";
const LINHA_IDADE =
  "floor(extract(epoch FROM (now() - v_mais_antigo)) / 86400)";
const CAB_DEFINER =
  " SECURITY DEFINER\n SET search_path = public, pg_temp\nAS $function$\nDECLARE\n  v_guardado text;";
// [nome, mutação, fragmento da asserção que o derruba, o pós-voo (com as conferências) também recusa?]
const MUTANTES = [
  [
    "sem a fechadura (aceita qualquer chave)",
    (s) => trocar(s, LINHA_FECHADURA, "IF false THEN"),
    "sem chave definida na loja a porta é fechada",
    true,
  ],
  [
    "sem a recusa de chave nula/vazia (só o hash decide)",
    (s) =>
      trocar(
        s,
        LINHA_FECHADURA,
        "IF v_guardado IS NULL OR v_enviado <> v_guardado THEN",
      ),
    "nula e vazia nunca autenticam",
    false,
  ],
  [
    "sem o SHA-256 (compara a chave pura com o hash)",
    (s) => trocar(s, LINHA_SHA, "v_enviado := COALESCE(p_chave, '');"),
    "o HASH guardado enviado como chave",
    false,
  ],
  [
    "sem o REVOKE (PUBLIC e o service_role executam)",
    (s) => trocar(s, LINHA_REVOKE, ""),
    "service_role não executa a porta",
    true,
  ],
  [
    "EXECUTE ao service_role",
    (s) =>
      trocar(
        s,
        LINHA_GRANT,
        "GRANT EXECUTE ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) TO anon, authenticated, service_role;",
      ),
    "service_role não executa a porta",
    true,
  ],
  [
    "devolve o identificador do pedido",
    (s) =>
      trocar(
        s,
        LINHA_RETORNO,
        "RETURN jsonb_build_object('dias_do_mais_antigo', v_dias, 'pedido', (SELECT pp.id FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto' ORDER BY pp.criado_em LIMIT 1));",
      ),
    "a resposta tem SÓ a chave",
    false,
  ],
  [
    "mensagem que diz o motivo (sem chave definida)",
    (s) =>
      trocar(
        s,
        LINHA_FECHADURA,
        `IF v_guardado IS NULL THEN RAISE EXCEPTION 'sem_chave_definida' USING ERRCODE = '42501'; END IF;\n  ${LINHA_FECHADURA}`,
      ),
    "sem chave definida a recusa é a mesma",
    false,
  ],
  [
    "sem SECURITY DEFINER (roda com os direitos de quem chama)",
    (s) =>
      trocar(
        s,
        CAB_DEFINER,
        " SET search_path = public, pg_temp\nAS $function$\nDECLARE\n  v_guardado text;",
      ),
    "sem chave definida a recusa é a mesma",
    true,
  ],
  [
    "sem o filtro de pendente (conta atendido e recusado também)",
    (s) =>
      trocar(
        s,
        "FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto';",
        "FROM public.pedidos_de_privacidade pp;",
      ),
    "não contam",
    false,
  ],
  [
    "pega o pedido mais novo (max em vez de min)",
    (s) =>
      trocar(
        s,
        "SELECT min(pp.criado_em) INTO",
        "SELECT max(pp.criado_em) INTO",
      ),
    "o mais antigo",
    false,
  ],
  [
    "arredonda em vez de contar dias completos",
    (s) =>
      trocar(
        s,
        LINHA_IDADE,
        "round(extract(epoch FROM (now() - v_mais_antigo)) / 86400)",
      ),
    "dias completos",
    false,
  ],
  [
    "devolve 0 em vez de nulo quando não há pedido aberto",
    (s) =>
      trocar(
        s,
        "  IF v_mais_antigo IS NOT NULL THEN",
        "  v_dias := 0;\n  IF v_mais_antigo IS NOT NULL THEN",
      ),
    "é nulo",
    false,
  ],
  [
    "sem o piso do futuro (relógio adiantado dá negativo)",
    (s) =>
      trocar(
        s,
        "    ELSIF v_mais_antigo >= now() THEN\n      v_dias := 0;\n",
        "",
      ),
    "nunca negativo",
    false,
  ],
  [
    "sem tratar -infinity (derruba a porta)",
    (s) =>
      trocar(
        s,
        "    IF v_mais_antigo = '-infinity'::timestamptz THEN\n      v_dias := 2147483647;\n    ELSIF v_mais_antigo >= now() THEN",
        "    IF v_mais_antigo >= now() THEN",
      ),
    "sem erro, mesmo com data estranha",
    false,
  ],
  [
    "-infinity some (vira 0 em vez de acender o alarme)",
    (s) => trocar(s, "v_dias := 2147483647;", "v_dias := 0;"),
    "o maior inteiro",
    false,
  ],
  [
    "conta pedidos em vez de dar a idade",
    (s) =>
      trocar(
        s,
        `${LINHA_IDADE}::integer`,
        "(SELECT count(*) FROM public.pedidos_de_privacidade)::integer",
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
    (s) => trocar(s, "  v_dias integer;", "  v_dias text;"),
    "é número",
    false,
  ],
];
// Defeitos que o comportamento não vê (a resposta é a mesma) e só o pós-voo recusa: atributo trocado.
const SO_POSVOO = [
  [
    "VOLATILE em vez de STABLE",
    (s) =>
      trocar(
        s,
        " STABLE\n SECURITY DEFINER\n SET search_path = public, pg_temp\nAS $function$\nDECLARE\n  v_guardado",
        " VOLATILE\n SECURITY DEFINER\n SET search_path = public, pg_temp\nAS $function$\nDECLARE\n  v_guardado",
      ),
  ],
  [
    "sem o search_path fixo",
    (s) =>
      trocar(
        s,
        " SET search_path = public, pg_temp\nAS $function$\nDECLARE\n  v_guardado",
        "AS $function$\nDECLARE\n  v_guardado",
      ),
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
  for (const [nome, muta] of SO_POSVOO) {
    await desfeita(c, async () => {
      await c.query(ROLLBACK);
      const e = await tentar(c, () => c.query(muta(MIGRATION)));
      assert.match(
        e?.message ?? "(aplicou)",
        /B2_POSVOO_DIVERGENTE.*atributos/,
        `pós-voo deveria recusar: ${nome}`,
      );
    });
    mortos++;
    console.log(`    mutante morto (só o pós-voo vê): ${nome}`);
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
      (await fotoPorta(c))?.h,
      H_PORTA,
      "o clone deve estar com a migration aplicada (corpo vivo da porta = o desta migration)",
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
      "saude_da_loja() não mudou: byte a byte o corpo da 20261695000000, mesma ACL e mesmo COMMENT",
      () => desfeita(c, () => saudeNaoMudou(c, "no clone recém-migrado")),
    );
    await provar(
      "comportamento: fechada sem chave instalada; anon/authenticated sem a chave certa recusados igual; chave certa lê; service_role e PUBLIC não executam; nulo sem pedido; 3 dias = 3; o mais antigo; atendido não conta; futuro e infinito sem erro; nada vaza",
      () => desfeita(c, () => comportamento(c)),
    );
    await provar(
      "dado que já existia + reaplicar 3x (LF, CRLF, LF): nada muda; saude_da_loja intacta",
      () => reaplicar(c),
    );
    await provar(
      "rollback (2x) tira só a função nova sem apagar nada; reaplicar volta ao estado exato; o rollback recusa o que não é desta",
      () => rollbacks(c),
    );
    const recusas = await provar(
      "pré-voo recusa estado divergente sem escrever",
      () => preVoo(c),
    );
    await provar(
      "duas conexões reais: a leitura vê só o que a outra confirmou",
      () => concorrencia(c, url),
    );
    await provar(
      "fichas 254a e 254b executadas em vários estados e reprovam o que está errado",
      () => portao(c),
    );
    const mortos = await provar("mutantes da migration", () => mutantes(c));
    console.log(
      `\na-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva: ${provas} provas ok; ${recusas} recusas do pré-voo; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Gestão lê há quantos dias o pedido de privacidade espera (PG17)",
      `${provas} provas, ${recusas} recusas do pré-voo, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end();
  }
}
main().catch((e) =>
  falhar(
    "A_GESTAO_LE_HA_QUANTOS_DIAS_O_PEDIDO_DE_PRIVACIDADE_ESPERA",
    e.stack || e.message,
  ),
);
