"use strict";

/**
 * Prova VIVA do SQL do leitor de trava da frota
 * (scripts/frota/orquestrador/job/leitor-de-trava.mjs, `SQL_DA_TRAVA`), num
 * Postgres EFÊMERO de verdade. Até esta prova, o SQL só tinha sido conferido
 * contra a documentação e por testes de TEXTO (tests/frota_job_leitor_de_trava_test.ts).
 *
 * POR QUE ESTA PROVA EXISTE: o leitor decide "livre" (= pode refazer a
 * migration que ficou incerta) olhando o pg_locks. Um "livre" errado libera
 * migration repetida em banco de cliente. As duas formas de errar para o lado
 * perigoso são ler ZERO onde havia trava (filtro que não casa com o que o
 * Postgres de fato mostra: objsubid, modo, nome da tabela) e ler zero porque o
 * papel que consulta não enxerga as sessões dos outros.
 *
 * O QUE O APPLY SEGURA (scripts/publicacao/aplicar-migrations.cjs): as duas
 * constantes são LIDAS do arquivo do apply, não copiadas aqui — se alguém
 * trocar a chave ou o texto da tranca lá, esta prova vê a mudança:
 *   - a TRANCA: `LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW
 *     EXCLUSIVE MODE NOWAIT;` (1ª instrução da transação);
 *   - a ADVISORY: `pg_try_advisory_xact_lock(20261201, 1)` (chave de DUAS
 *     partes int4; no pg_locks: classid 20261201, objid 1, objsubid 2).
 *
 * QUEM LÊ: conexão SEPARADA (outro backend), com papel SEM pg_monitor, sem
 * pg_read_all_stats, sem superusuário e sem SELECT no ledger — o pior caso do
 * endpoint só-leitura. Um segundo papel imita o `supabase_read_only_user`
 * (pg_read_all_data) lendo dentro de `BEGIN READ ONLY`. Os dois têm de ver
 * exatamente a mesma coisa.
 *
 * AS PROVAS:
 *  (a) a chave do apply e a do leitor são a mesma; o papel é de fato restrito
 *      (nem pg_stat_activity ele lê: `<insufficient privilege>`), e ainda assim
 *      VÊ os locks de outra sessão no pg_locks;
 *  (b) banco livre: advisory 0, ledger 0, ledger_existe 1, enxerga >= 1,
 *      replica 0; a forma da resposta (uma linha, as 5 colunas, inteiros);
 *  (c) apply segurando tranca + advisory: advisory 1 e ledger 1; ROLLBACK,
 *      COMMIT e queda da conexão voltam a 0; o pg_locks mostra exatamente
 *      classid/objid/objsubid e o modo que o SQL espera;
 *  (d) controles de uma trava só: só a advisory (ledger 0), só a tranca
 *      (advisory 0); uma segunda aplicação recusada (NOWAIT 55P03 / try_
 *      false) não muda a leitura;
 *  (e) CONTROLES NEGATIVOS da advisory: chave bigint, chave bigint que decodifica
 *      para (20261201, 1) mas com objsubid 1, (20261201, 2), (20261202, 1) e a
 *      MESMA chave em OUTRO banco do cluster NÃO contam;
 *  (f) a matriz dos modos de lock no ledger: RowExclusive, Share,
 *      ShareRowExclusive, Exclusive e AccessExclusive contam; AccessShare,
 *      RowShare e ShareUpdateExclusive não; e lock de escrita em OUTRA tabela
 *      (de outro schema, ou do mesmo nome em outro schema, ou irmã no mesmo
 *      schema) não conta como ledger.
 *
 * LIMITE DECLARADO: `replica = 1` (réplica de leitura) não se prova aqui, o
 * cluster é um primário só; e o transporte real (Management API) não entra, só
 * o SQL contra o pg_locks.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@127.0.0.1:<porta>/<qualquer> \
 *        node tests/banco/rodar-isolado.cjs tests/banco/leitor-de-trava-viva.cjs
 *      (ou direto com node tests/banco/leitor-de-trava-viva.cjs). Cria o SEU
 *      banco e dois papéis, e remove os três no fim.
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * Os caminhos vêm do próprio repositório (o apply e o módulo do leitor),
 * nunca de entrada de rede. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera } = require("./efemero.cjs");

const REPO = path.resolve(__dirname, "..", "..");
const APPLY = path.join(
  REPO,
  "scripts",
  "publicacao",
  "aplicar-migrations.cjs",
);
const LEITOR = path.join(
  REPO,
  "scripts",
  "frota",
  "orquestrador",
  "job",
  "leitor-de-trava.mjs",
);

const BANCO = "lt_prova_do_leitor_de_trava";
const PAPEL_SEM_MONITOR = "lt_sem_monitor";
const PAPEL_DA_API = "lt_leitura_api";
// Senha descartável dos dois papéis: sorteada a cada execução, só vive neste processo.
const SENHA = crypto.randomBytes(16).toString("hex");

const urlBase = lerDatabaseUrlEfemera();
function urlDe(db, papel) {
  const u = new URL(urlBase);
  u.pathname = `/${db}`;
  if (papel) {
    u.username = papel;
    u.password = SENHA;
  }
  return u.toString();
}

const abertos = [];
async function conectar(db, papel) {
  const c = new Client({ connectionString: urlDe(db, papel) });
  await c.connect();
  abertos.push(c);
  return c;
}

let resultados = 0;
function ok(msg) {
  resultados += 1;
  console.log(`  ok ${resultados}. ${msg}`);
}

/** Espera uma condição vir a ser verdadeira (só para a queda de conexão, que o servidor limpa em ms). */
async function esperarAte(condicao, rotulo) {
  const limite = Date.now() + 10_000;
  for (;;) {
    if (await condicao()) return;
    if (Date.now() > limite) assert.fail(`tempo esgotado esperando: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** O texto de uma constante do apply: tem de existir UMA vez, senão a prova não sabe o que o apply segura. */
function constanteDoApply(fonte, nome) {
  const partes = fonte.split(`const ${nome} = '`);
  assert.equal(
    partes.length - 1,
    1,
    `aplicar-migrations.cjs: esperava UMA declaração de ${nome}, achei ${partes.length - 1}`,
  );
  const fim = partes[1].indexOf("';");
  assert.ok(fim > 0, `aplicar-migrations.cjs: ${nome} sem o fecho esperado`);
  return partes[1].slice(0, fim);
}

async function main() {
  const modulo = await import(pathToFileURL(LEITOR).href);
  const { SQL_DA_TRAVA, CHAVE_DA_TRAVA, COLUNAS_DA_TRAVA } = modulo;
  assert.equal(
    typeof SQL_DA_TRAVA,
    "string",
    "o módulo não exporta SQL_DA_TRAVA",
  );

  const fonteDoApply = fs.readFileSync(APPLY, "utf8");
  const CHAVE_DO_APPLY = constanteDoApply(fonteDoApply, "CHAVE_DA_TRAVA");
  const TRANCA_DO_APPLY = constanteDoApply(fonteDoApply, "TRANCA_O_LEDGER");

  // ---- o banco da prova e os dois papéis -----------------------------------
  const admin = await conectar("template1");
  await admin.query(`DROP DATABASE IF EXISTS "${BANCO}" WITH (FORCE)`);
  await admin.query(
    `DROP ROLE IF EXISTS ${PAPEL_SEM_MONITOR}, ${PAPEL_DA_API}`,
  );
  await admin.query(`CREATE DATABASE "${BANCO}" TEMPLATE template0`);
  const comum =
    "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS";
  await admin.query(
    `CREATE ROLE ${PAPEL_SEM_MONITOR} ${comum} PASSWORD '${SENHA}'`,
  );
  await admin.query(`CREATE ROLE ${PAPEL_DA_API} ${comum} PASSWORD '${SENHA}'`);

  const dono = await conectar(BANCO);
  await dono.query(`
    CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
    CREATE TABLE supabase_migrations.lt_irma (id int);
    CREATE TABLE public.schema_migrations (version text);
    CREATE TABLE public.lt_outra (id int);
    GRANT CONNECT ON DATABASE "${BANCO}" TO ${PAPEL_SEM_MONITOR}, ${PAPEL_DA_API};
    GRANT USAGE ON SCHEMA supabase_migrations TO ${PAPEL_SEM_MONITOR};
    GRANT pg_read_all_data TO ${PAPEL_DA_API};
  `);

  const semMonitor = await conectar(BANCO, PAPEL_SEM_MONITOR);
  const daApi = await conectar(BANCO, PAPEL_DA_API);
  const leitores = [
    { nome: PAPEL_SEM_MONITOR, cliente: semMonitor, somenteLeitura: false },
    { nome: PAPEL_DA_API, cliente: daApi, somenteLeitura: true },
  ];

  // ---- leitura pelo SQL do módulo, como cada papel --------------------------
  async function ler(leitor) {
    if (leitor.somenteLeitura) await leitor.cliente.query("BEGIN READ ONLY");
    try {
      const r = await leitor.cliente.query(SQL_DA_TRAVA);
      assert.equal(
        r.rows.length,
        1,
        `${leitor.nome}: a consulta tem de devolver UMA linha`,
      );
      return r.rows[0];
    } finally {
      if (leitor.somenteLeitura) await leitor.cliente.query("ROLLBACK");
    }
  }

  /**
   * Lê com os DOIS papéis e confere o que não muda nunca (a forma, os canários)
   * mais o par (advisory, ledger) esperado. Devolve a linha do papel restrito.
   */
  async function ver(rotulo, { advisory, ledger }) {
    const linhas = [];
    for (const leitor of leitores) {
      const linha = await ler(leitor);
      const onde = `${rotulo} [${leitor.nome}]`;
      assert.deepEqual(
        Object.keys(linha),
        [...COLUNAS_DA_TRAVA],
        `${onde}: colunas fora do contrato`,
      );
      for (const coluna of COLUNAS_DA_TRAVA) {
        // eslint-disable-next-line security/detect-object-injection -- coluna vem de COLUNAS_DA_TRAVA (fixa)
        const valor = linha[coluna];
        assert.ok(
          Number.isInteger(valor) && valor >= 0,
          `${onde}: ${coluna} não é contagem inteira (${String(valor)})`,
        );
      }
      assert.equal(linha.advisory, advisory, `${onde}: advisory`);
      assert.equal(linha.ledger, ledger, `${onde}: ledger`);
      assert.equal(linha.ledger_existe, 1, `${onde}: ledger_existe`);
      assert.ok(
        linha.enxerga >= 1,
        `${onde}: enxerga = ${linha.enxerga} (a vista cega nunca vira livre)`,
      );
      assert.equal(linha.replica, 0, `${onde}: replica`);
      linhas.push(linha);
    }
    assert.deepEqual(
      linhas[0],
      linhas[1],
      `${rotulo}: os dois papéis leram coisas diferentes`,
    );
    return linhas[0];
  }

  // Uma sessão "apply": transação aberta, sem fechar.
  async function abrirSessao(db = BANCO) {
    const c = await conectar(db);
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const { rows } = await c.query("SELECT pg_backend_pid() AS pid");
    return { c, pid: rows[0].pid };
  }
  async function encerrar(sessao, como = "ROLLBACK") {
    await sessao.c.query(como);
    await sessao.c.end();
  }
  const tomarTranca = (s) => s.c.query(TRANCA_DO_APPLY);
  async function tomarAdvisoryDoApply(s) {
    const r = await s.c.query(
      `SELECT pg_catalog.pg_try_advisory_xact_lock(${CHAVE_DO_APPLY}) AS ok`,
    );
    assert.equal(
      r.rows[0].ok,
      true,
      "a sessão que segura tinha de conseguir a advisory",
    );
  }
  /** O que o papel RESTRITO vê no pg_locks de OUTRA sessão. */
  async function locksDe(pid, filtro = "TRUE") {
    const r = await semMonitor.query(
      `SELECT locktype, mode, granted, classid::text AS classid, objid::text AS objid,
              objsubid, relation::regclass::text AS tabela
         FROM pg_catalog.pg_locks WHERE pid = $1 AND ${filtro}
        ORDER BY locktype, mode`,
      [pid],
    );
    return r.rows;
  }

  // =========================================================================
  // (a) a chave, o papel restrito e a visibilidade
  // =========================================================================
  assert.equal(
    CHAVE_DO_APPLY,
    `${CHAVE_DA_TRAVA.classid}, ${CHAVE_DA_TRAVA.objid}`,
    "a chave que o apply toma não é a que o leitor procura",
  );
  assert.match(
    TRANCA_DO_APPLY,
    /^LOCK TABLE supabase_migrations\.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;$/,
    "a tranca do apply mudou: o leitor precisa ser revisto",
  );
  ok(
    `a chave do apply (${CHAVE_DO_APPLY}) e a do leitor são a mesma; a tranca do apply é a esperada`,
  );

  const quem = await semMonitor.query(`
    SELECT current_user AS papel, r.rolsuper, r.rolbypassrls,
           pg_catalog.pg_has_role(current_user, 'pg_monitor', 'MEMBER') AS monitor,
           pg_catalog.pg_has_role(current_user, 'pg_read_all_stats', 'MEMBER') AS stats,
           pg_catalog.pg_has_role(current_user, 'pg_read_all_data', 'MEMBER') AS dados,
           pg_catalog.has_table_privilege(current_user, 'supabase_migrations.schema_migrations', 'SELECT') AS le_ledger
      FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`);
  assert.deepEqual(
    quem.rows[0],
    {
      papel: PAPEL_SEM_MONITOR,
      rolsuper: false,
      rolbypassrls: false,
      monitor: false,
      stats: false,
      dados: false,
      le_ledger: false,
    },
    "o leitor da prova tem de ser o papel RESTRITO (sem pg_monitor, sem superusuário, sem SELECT no ledger)",
  );
  const quemApi = await daApi.query(
    `SELECT current_user AS papel,
            pg_catalog.pg_has_role(current_user, 'pg_monitor', 'MEMBER') AS monitor,
            pg_catalog.pg_has_role(current_user, 'pg_read_all_data', 'MEMBER') AS dados`,
  );
  assert.deepEqual(quemApi.rows[0], {
    papel: PAPEL_DA_API,
    monitor: false,
    dados: true,
  });

  // (b) o banco LIVRE, antes de qualquer sessão segurar coisa alguma
  const livre = await ver("banco livre", { advisory: 0, ledger: 0 });
  ok(
    `banco livre: advisory=0, ledger=0, ledger_existe=1, enxerga=${livre.enxerga} (>=1), replica=0; uma linha, as 5 colunas, todas inteiras`,
  );

  const alvo = await abrirSessao();
  await tomarTranca(alvo);
  await tomarAdvisoryDoApply(alvo);
  // O papel restrito de fato NÃO enxerga o que um monitor enxerga (o texto da consulta de outra sessão)...
  const textoParaMonitor = await dono.query(
    "SELECT query FROM pg_catalog.pg_stat_activity WHERE pid = $1",
    [alvo.pid],
  );
  const textoParaRestrito = await semMonitor.query(
    "SELECT query FROM pg_catalog.pg_stat_activity WHERE pid = $1",
    [alvo.pid],
  );
  assert.notEqual(
    textoParaMonitor.rows[0].query,
    "<insufficient privilege>",
    "controle: o dono do banco lê o texto",
  );
  assert.equal(
    textoParaRestrito.rows[0].query,
    "<insufficient privilege>",
    "o papel restrito não pode ler o texto da consulta de outra sessão (senão não é restrito)",
  );
  // ...e MESMO ASSIM vê os locks dela no pg_locks (é o que o leitor precisa).
  const vistos = await locksDe(alvo.pid);
  assert.ok(
    vistos.length >= 3,
    `o papel restrito vê só ${vistos.length} locks da outra sessão`,
  );
  const advisoryVista = vistos.filter((l) => l.locktype === "advisory");
  assert.equal(advisoryVista.length, 1);
  assert.deepEqual(
    {
      classid: advisoryVista[0].classid,
      objid: advisoryVista[0].objid,
      objsubid: advisoryVista[0].objsubid,
      granted: advisoryVista[0].granted,
    },
    {
      classid: String(CHAVE_DA_TRAVA.classid),
      objid: String(CHAVE_DA_TRAVA.objid),
      objsubid: CHAVE_DA_TRAVA.objsubid,
      granted: true,
    },
    "a advisory de duas partes aparece no pg_locks como classid 20261201, objid 1, objsubid 2",
  );
  const ledgerVisto = vistos.filter(
    (l) =>
      l.locktype === "relation" &&
      l.tabela === "supabase_migrations.schema_migrations",
  );
  assert.deepEqual(
    ledgerVisto.map((l) => l.mode),
    ["ShareRowExclusiveLock"],
    "a tranca aparece como ShareRowExclusiveLock no ledger",
  );
  ok(
    `o papel restrito (sem pg_monitor; pg_stat_activity devolve '<insufficient privilege>') VÊ os ${vistos.length} locks de outra sessão no pg_locks: advisory (classid ${advisoryVista[0].classid}, objid ${advisoryVista[0].objid}, objsubid ${advisoryVista[0].objsubid}) e ShareRowExclusiveLock no ledger`,
  );

  // =========================================================================
  // (c) o apply segurando as duas: ocupado; ao soltar: livre
  // =========================================================================
  const forma = await ver("apply segurando tranca + advisory", {
    advisory: 1,
    ledger: 1,
  });
  ok(
    `apply segurando tranca + advisory: advisory=${forma.advisory}, ledger=${forma.ledger}, enxerga=${forma.enxerga}, replica=${forma.replica}, ledger_existe=${forma.ledger_existe} (os dois papéis leem igual)`,
  );
  await encerrar(alvo, "ROLLBACK");
  await ver("depois do ROLLBACK", { advisory: 0, ledger: 0 });
  ok("depois do ROLLBACK do apply: advisory=0 e ledger=0");

  const comCommit = await abrirSessao();
  await tomarTranca(comCommit);
  await tomarAdvisoryDoApply(comCommit);
  await ver("segurando de novo", { advisory: 1, ledger: 1 });
  await encerrar(comCommit, "COMMIT");
  await ver("depois do COMMIT", { advisory: 0, ledger: 0 });
  ok(
    "depois do COMMIT do apply: advisory=0 e ledger=0 (as duas travas somem no fim da transação)",
  );

  const queda = await abrirSessao();
  await tomarTranca(queda);
  await tomarAdvisoryDoApply(queda);
  await ver("segurando antes da queda", { advisory: 1, ledger: 1 });
  await queda.c.end();
  await esperarAte(async () => {
    const l = await ler(leitores[0]);
    return l.advisory === 0 && l.ledger === 0;
  }, "as travas sumirem depois da queda da conexão");
  await ver("depois da queda da conexão", { advisory: 0, ledger: 0 });
  ok(
    "depois da QUEDA da conexão do apply (sem COMMIT nem ROLLBACK): advisory=0 e ledger=0",
  );

  // =========================================================================
  // (d) controles de uma trava só, e a segunda aplicação recusada
  // =========================================================================
  const soAdvisory = await abrirSessao();
  await tomarAdvisoryDoApply(soAdvisory);
  await ver("só a advisory", { advisory: 1, ledger: 0 });
  await encerrar(soAdvisory);
  ok("controle: SÓ a advisory (sem a tranca) → advisory=1, ledger=0");

  const soTranca = await abrirSessao();
  await tomarTranca(soTranca);
  await ver("só a tranca", { advisory: 0, ledger: 1 });
  await encerrar(soTranca);
  ok("controle: SÓ a tranca do ledger (sem a advisory) → advisory=0, ledger=1");

  const primeira = await abrirSessao();
  await tomarTranca(primeira);
  await tomarAdvisoryDoApply(primeira);
  const segunda = await abrirSessao();
  await assert.rejects(
    () => tomarTranca(segunda),
    (erro) => erro.code === "55P03",
    "a segunda aplicação tem de ser recusada na tranca (55P03)",
  );
  await segunda.c.query("ROLLBACK");
  await segunda.c.query("BEGIN");
  const tentativa = await segunda.c.query(
    `SELECT pg_catalog.pg_try_advisory_xact_lock(${CHAVE_DO_APPLY}) AS ok`,
  );
  assert.equal(
    tentativa.rows[0].ok,
    false,
    "a segunda aplicação não pode pegar a advisory",
  );
  await ver("com uma segunda aplicação recusada", { advisory: 1, ledger: 1 });
  await encerrar(segunda);
  await ver("depois de a segunda sair", { advisory: 1, ledger: 1 });
  await encerrar(primeira);
  await ver("depois das duas saírem", { advisory: 0, ledger: 0 });
  ok(
    "segunda aplicação recusada (55P03 / try_ false): a leitura segue 1/1 só com a primeira e volta a 0/0 quando as duas saem",
  );

  // =========================================================================
  // (e) controles negativos da advisory: o que NÃO é a nossa trava
  // =========================================================================
  const outrasChaves = [
    {
      nome: "chave bigint 20261201",
      sql: "SELECT pg_catalog.pg_advisory_xact_lock(20261201::bigint)",
      esperaNoPgLocks: { classid: "0", objid: "20261201", objsubid: 1 },
    },
    {
      nome: "chave bigint (20261201 << 32) | 1 (decodifica para classid 20261201, objid 1, mas objsubid 1)",
      sql: "SELECT pg_catalog.pg_advisory_xact_lock((20261201::bigint << 32) | 1)",
      esperaNoPgLocks: { classid: "20261201", objid: "1", objsubid: 1 },
    },
    {
      nome: "duas partes (20261201, 2)",
      sql: "SELECT pg_catalog.pg_advisory_xact_lock(20261201, 2)",
      esperaNoPgLocks: { classid: "20261201", objid: "2", objsubid: 2 },
    },
    {
      nome: "duas partes (20261202, 1)",
      sql: "SELECT pg_catalog.pg_advisory_xact_lock(20261202, 1)",
      esperaNoPgLocks: { classid: "20261202", objid: "1", objsubid: 2 },
    },
  ];
  for (const chave of outrasChaves) {
    const s = await abrirSessao();
    await s.c.query(chave.sql);
    // vacuidade: a trava ESTÁ no pg_locks, com a forma que o caso diz
    const vista = await locksDe(s.pid, "locktype = 'advisory'");
    assert.equal(
      vista.length,
      1,
      `${chave.nome}: a trava de controle não apareceu no pg_locks`,
    );
    assert.deepEqual(
      {
        classid: vista[0].classid,
        objid: vista[0].objid,
        objsubid: vista[0].objsubid,
      },
      chave.esperaNoPgLocks,
      `${chave.nome}: forma no pg_locks`,
    );
    await ver(chave.nome, { advisory: 0, ledger: 0 });
    await encerrar(s);
    ok(
      `controle negativo: ${chave.nome} → advisory=0 (no pg_locks: classid ${chave.esperaNoPgLocks.classid}, objid ${chave.esperaNoPgLocks.objid}, objsubid ${chave.esperaNoPgLocks.objsubid})`,
    );
  }

  const outroBanco = await abrirSessao("template1");
  await outroBanco.c.query(
    `SELECT pg_catalog.pg_advisory_xact_lock(${CHAVE_DO_APPLY})`,
  );
  const noOutro = await semMonitor.query(
    `SELECT count(*)::int AS n FROM pg_catalog.pg_locks l JOIN pg_catalog.pg_database d ON d.oid = l.database
      WHERE l.pid = $1 AND l.locktype = 'advisory' AND d.datname = 'template1'
        AND l.classid = ${CHAVE_DA_TRAVA.classid} AND l.objid = ${CHAVE_DA_TRAVA.objid} AND l.objsubid = ${CHAVE_DA_TRAVA.objsubid}`,
    [outroBanco.pid],
  );
  assert.equal(
    noOutro.rows[0].n,
    1,
    "a trava de controle no outro banco não apareceu no pg_locks",
  );
  await ver("a mesma chave em outro banco", { advisory: 0, ledger: 0 });
  await encerrar(outroBanco);
  ok(
    "controle negativo: a MESMA chave (20261201, 1) segurada em OUTRO banco do cluster → advisory=0 (a trava é do banco consultado)",
  );

  // =========================================================================
  // (f) a matriz dos modos de lock no ledger, e o que NÃO é o ledger
  // =========================================================================
  const modos = [
    ["ACCESS SHARE", "AccessShareLock", 0],
    ["ROW SHARE", "RowShareLock", 0],
    ["ROW EXCLUSIVE", "RowExclusiveLock", 1],
    ["SHARE UPDATE EXCLUSIVE", "ShareUpdateExclusiveLock", 0],
    ["SHARE", "ShareLock", 1],
    ["SHARE ROW EXCLUSIVE", "ShareRowExclusiveLock", 1],
    ["EXCLUSIVE", "ExclusiveLock", 1],
    ["ACCESS EXCLUSIVE", "AccessExclusiveLock", 1],
  ];
  for (const [comando, modoNoPgLocks, contaComoLedger] of modos) {
    const s = await abrirSessao();
    await s.c.query(
      `LOCK TABLE supabase_migrations.schema_migrations IN ${comando} MODE`,
    );
    const vistos2 = await locksDe(
      s.pid,
      "locktype = 'relation' AND relation = 'supabase_migrations.schema_migrations'::regclass",
    );
    assert.deepEqual(
      vistos2.map((l) => l.mode),
      [modoNoPgLocks],
      `${comando}: o modo que o pg_locks mostra`,
    );
    await ver(`ledger em ${comando}`, { advisory: 0, ledger: contaComoLedger });
    await encerrar(s);
    ok(
      `ledger em ${modoNoPgLocks} → ledger=${contaComoLedger} (${contaComoLedger ? "conta como gravação" : "não é apply"})`,
    );
  }
  const insere = await abrirSessao();
  await insere.c.query(
    "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('99990101000000')",
  );
  await ver("INSERT no ledger", { advisory: 0, ledger: 1 });
  await encerrar(insere);
  const lerSo = await abrirSessao();
  await lerSo.c.query(
    "SELECT * FROM supabase_migrations.schema_migrations FOR UPDATE",
  );
  await ver("SELECT FOR UPDATE no ledger", { advisory: 0, ledger: 0 });
  await encerrar(lerSo);
  ok(
    "INSERT no ledger (um db push, uma versão antiga do apply) → ledger=1; SELECT ... FOR UPDATE (RowShare) → ledger=0",
  );

  const outrasTabelas = [
    [
      "public.lt_outra (outro schema, outro nome)",
      "INSERT INTO public.lt_outra VALUES (1)",
    ],
    [
      "public.schema_migrations (MESMO nome, outro schema)",
      "LOCK TABLE public.schema_migrations IN SHARE ROW EXCLUSIVE MODE",
    ],
    [
      "supabase_migrations.lt_irma (MESMO schema, outro nome)",
      "LOCK TABLE supabase_migrations.lt_irma IN ACCESS EXCLUSIVE MODE",
    ],
  ];
  for (const [nome, comando] of outrasTabelas) {
    const s = await abrirSessao();
    await s.c.query(comando);
    const real = await semMonitor.query(
      `SELECT count(*)::int AS n FROM pg_catalog.pg_locks l
        WHERE l.pid = $1 AND l.locktype = 'relation'
          AND l.mode IN ('RowExclusiveLock', 'ShareRowExclusiveLock', 'AccessExclusiveLock')
          AND l.relation IN ('public.lt_outra'::regclass, 'public.schema_migrations'::regclass, 'supabase_migrations.lt_irma'::regclass)`,
      [s.pid],
    );
    assert.equal(
      real.rows[0].n,
      1,
      `${nome}: o lock de controle de escrita não apareceu no pg_locks`,
    );
    await ver(`lock de escrita em ${nome}`, { advisory: 0, ledger: 0 });
    await encerrar(s);
    ok(
      `controle negativo: lock de ESCRITA em ${nome} → ledger=0 (só o schema_migrations do schema supabase_migrations é o ledger)`,
    );
  }

  await ver("tudo solto no fim", { advisory: 0, ledger: 0 });
  ok("no fim, nada mais aberto: advisory=0 e ledger=0");

  console.log(`\n[leitor-de-trava-viva] ${resultados} provas OK.`);
}

main()
  .catch((erro) => {
    console.error("\n[FALHOU]", erro?.stack ? erro.stack : erro);
    process.exitCode = 1;
  })
  .finally(async () => {
    // Fecha tudo o que a prova abriu (inclusive sessões de apply largadas por uma falha) e remove o que criou.
    for (const c of abertos) await c.end().catch(() => {});
    const limpeza = new Client({ connectionString: urlDe("template1") });
    try {
      await limpeza.connect();
      await limpeza.query(`DROP DATABASE IF EXISTS "${BANCO}" WITH (FORCE)`);
      await limpeza.query(
        `DROP ROLE IF EXISTS ${PAPEL_SEM_MONITOR}, ${PAPEL_DA_API}`,
      );
    } catch (erro) {
      console.error(
        "[limpeza] não removi o banco/papéis da prova:",
        erro.message,
      );
      process.exitCode = process.exitCode || 1;
    } finally {
      await limpeza.end().catch(() => {});
    }
  });
