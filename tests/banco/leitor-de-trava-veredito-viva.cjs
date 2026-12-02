"use strict";

/**
 * Prova VIVA do VEREDITO do leitor de trava da frota
 * (scripts/frota/orquestrador/job/leitor-de-trava.mjs, `criarLeitorDeTrava`)
 * contra um Postgres EFÊMERO de verdade.
 *
 * O QUE JÁ EXISTIA, E O QUE FALTAVA: tests/banco/leitor-de-trava-viva.cjs prova
 * o SQL (`SQL_DA_TRAVA`): as 5 colunas que o pg_locks devolve com uma sessão
 * "apply" segurando a tranca e a advisory. Mas o que decide a vida do banco da
 * loja não é a coluna, é o VEREDITO de `lerTrava`: só `{ lida: true, livre: true }`
 * libera o refazer de uma migration que ficou incerta; `{ lida: true, livre:
 * false }` segura; `{ lida: false }` (a dúvida) também segura. Aquele teste não
 * passa pelo leitor, então não vê: a decisão sobre as colunas, as duas leituras,
 * o que acontece quando a conexão CAI, o prazo, nem se o leitor deixa alguma
 * trava dele no banco depois de ler. Os testes do leitor
 * (tests/frota_job_leitor_de_trava_test.ts) cobrem a decisão, mas com um DUBLÊ no
 * lugar do banco. Esta prova junta as duas pontas: o `lerTrava` REAL, com um
 * `consultar` que executa o SQL REAL numa sessão de verdade, com o papel do
 * endpoint só-leitura da Management API (pg_read_all_data HERDADO, ou seja,
 * com SELECT em todas as tabelas, ledger incluído, dentro de BEGIN READ ONLY,
 * sem pg_monitor). O papel AINDA MAIS restrito (sem SELECT no ledger) é o caso
 * do leitor-de-trava-viva.cjs.
 *
 * Na linguagem do leitor: SEGURA = { lida: true, livre: true }; OCUPADA =
 * { lida: true, livre: false }; INCERTO = { lida: false }. Errar para SEGURA é
 * o único erro caro (migration repetida em banco de cliente), então o banco
 * é deixado de fato LIVRE em todo caso de falha: se um erro virasse "livre", o
 * veredito sairia SEGURA e a prova cairia.
 *
 * AS PROVAS:
 *  (a) banco livre -> SEGURA (nas 2 leituras); a tranca e a advisory do apply,
 *      juntas ou cada uma sozinha -> OCUPADA; a matriz 2x2 inteira;
 *  (b) o leitor NÃO deixa nada para trás: depois de cada veredito a sessão
 *      dele não tem lock advisory, nem de relação, está `idle` (fora de
 *      transação), e um apply que chega logo depois TOMA a tranca (NOWAIT) e a
 *      advisory sem ser recusado;
 *  (c) o apply que aparece ENTRE as duas leituras vira OCUPADA (a 1ª leitura
 *      sozinha diria SEGURA: "livre" exige todas);
 *  (d) lock de escrita no ledger por outra conexão: ACCESS EXCLUSIVE e
 *      ROW EXCLUSIVE contam (OCUPADA); ACCESS SHARE, ROW SHARE e SHARE UPDATE
 *      EXCLUSIVE não (SEGURA). Com o ledger em ACCESS EXCLUSIVE e lock_timeout
 *      curto no leitor, ele AINDA responde (o SQL não toma lock no ledger:
 *      controle: um SELECT na tabela estoura 55P03 nas mesmas condições);
 *  (e) a conexão CAI -> INCERTO, nunca SEGURA: socket destruído com a consulta
 *      em voo, backend morto por pg_terminate_backend (na 1ª leitura e entre
 *      a 1ª e a 2ª), statement_timeout do servidor; e a próxima leitura volta
 *      a funcionar numa conexão nova;
 *  (f) o prazo do leitor (`timeoutMs`) corta uma consulta lenta -> INCERTO, o
 *      `signal` aborta e a sessão fica livre (sem consulta ativa);
 *  (g) banco sem o ledger (não é banco de loja) -> INCERTO, nunca SEGURA;
 *  (h) leituras ao mesmo tempo (uma conexão por leitura) não se misturam.
 *
 * O QUE NÃO SE PROVA AQUI: o transporte real (Management API: HTTP, token,
 * papel `supabase_read_only_user` do Supabase) nem uma réplica de leitura
 * (`replica = 1`); o cluster é um primário só, o papel é o que imita o
 * endpoint. E o limite que o próprio leitor declara: uma requisição de apply
 * ainda em trânsito até o banco não deixa lock nenhum para ver.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@127.0.0.1:<porta>/<qualquer> \
 *        node tests/banco/rodar-isolado.cjs tests/banco/leitor-de-trava-veredito-viva.cjs
 *      (ou direto com node). Cria os SEUS dois bancos e um papel, e remove os três no fim.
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

const BANCO = "lt_prova_do_veredito";
const BANCO_SEM_LEDGER = "lt_prova_do_veredito_sem_ledger";
const PAPEL_DA_API = "lt_veredito_api";
// Senha descartável do papel: sorteada a cada execução, só vive neste processo.
const SENHA = crypto.randomBytes(16).toString("hex");

// A loja de mentira do pedido: o ref e o projeto do cadastro, só para o leitor aceitar o pedido.
const REF = "abcdefghijklmnopqrst";
const PROJETO = "loja-do-veredito";
const resolverRef = (projeto) => (projeto === PROJETO ? REF : undefined);

const SEGURA = Object.freeze({ lida: true, livre: true });
const OCUPADA = Object.freeze({ lida: true, livre: false });
const INCERTO = Object.freeze({ lida: false });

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
  // sessão encerrada de fora (pg_terminate_backend) emite 'error' no cliente ocioso
  c.on("error", () => {});
  await c.connect();
  abertos.push(c);
  return c;
}

let resultados = 0;
function ok(msg) {
  resultados += 1;
  console.log(`  ok ${resultados}. ${msg}`);
}

const dormirMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** Espera uma condição vir a ser verdadeira (o servidor limpa sessão e cancela consulta em ms). */
async function esperarAte(condicao, rotulo) {
  const limite = Date.now() + 10_000;
  for (;;) {
    if (await condicao()) return;
    if (Date.now() > limite) assert.fail(`tempo esgotado esperando: ${rotulo}`);
    await dormirMs(50);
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
  const { SQL_DA_TRAVA, criarLeitorDeTrava } = modulo;
  assert.equal(
    typeof SQL_DA_TRAVA,
    "string",
    "o módulo não exporta SQL_DA_TRAVA",
  );
  assert.equal(
    typeof criarLeitorDeTrava,
    "function",
    "o módulo não exporta criarLeitorDeTrava",
  );

  const fonteDoApply = fs.readFileSync(APPLY, "utf8");
  const CHAVE_DO_APPLY = constanteDoApply(fonteDoApply, "CHAVE_DA_TRAVA");
  const TRANCA_DO_APPLY = constanteDoApply(fonteDoApply, "TRANCA_O_LEDGER");

  // ---- os bancos da prova e o papel do endpoint só-leitura -----------------
  const admin = await conectar("template1");
  await admin.query(`DROP DATABASE IF EXISTS "${BANCO}" WITH (FORCE)`);
  await admin.query(
    `DROP DATABASE IF EXISTS "${BANCO_SEM_LEDGER}" WITH (FORCE)`,
  );
  await admin.query(`DROP ROLE IF EXISTS ${PAPEL_DA_API}`);
  await admin.query(`CREATE DATABASE "${BANCO}" TEMPLATE template0`);
  await admin.query(`CREATE DATABASE "${BANCO_SEM_LEDGER}" TEMPLATE template0`);
  await admin.query(
    `CREATE ROLE ${PAPEL_DA_API} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOREPLICATION NOBYPASSRLS PASSWORD '${SENHA}'`,
  );
  await admin.query(
    `GRANT CONNECT ON DATABASE "${BANCO}", "${BANCO_SEM_LEDGER}" TO ${PAPEL_DA_API}`,
  );
  const dono = await conectar(BANCO);
  await dono.query(`
    CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
    GRANT pg_read_all_data TO ${PAPEL_DA_API};
  `);

  // ---- o "apply": uma sessão com transação aberta, que toma o que o apply toma
  async function abrirApply({ tranca = true, advisory = true } = {}) {
    const c = await conectar(BANCO);
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    if (tranca) await c.query(TRANCA_DO_APPLY);
    if (advisory) {
      const r = await c.query(
        `SELECT pg_catalog.pg_try_advisory_xact_lock(${CHAVE_DO_APPLY}) AS ok`,
      );
      assert.equal(
        r.rows[0].ok,
        true,
        "o apply de controle tinha de conseguir a advisory",
      );
    }
    return {
      c,
      async soltar(como = "ROLLBACK") {
        await c.query(como);
        await c.end();
      },
    };
  }
  /** Uma sessão que só toma UM lock de tabela no ledger, no modo dado (para a matriz dos modos). */
  async function abrirLockNoLedger(modo) {
    const c = await conectar(BANCO);
    await c.query("BEGIN");
    await c.query(
      `LOCK TABLE supabase_migrations.schema_migrations IN ${modo} MODE`,
    );
    return {
      c,
      async soltar() {
        await c.query("ROLLBACK");
        await c.end();
      },
    };
  }
  /** O apply que chega LOGO DEPOIS da leitura: toma a tranca (NOWAIT) e a advisory, sem ser recusado. */
  async function oApplyConsegueDepois(rotulo) {
    const apply = await abrirApply();
    await apply.soltar("ROLLBACK");
    ok(
      `${rotulo}: um apply que chega logo depois TOMA a tranca (NOWAIT) e a advisory (o leitor não segura nada)`,
    );
  }

  // ---- a PONTE: o `consultar` do leitor, com o SQL REAL numa sessão REAL ----
  /**
   * Imita o endpoint só-leitura da Management API: papel restrito
   * (pg_read_all_data), `BEGIN READ ONLY`, o SQL do leitor, `ROLLBACK`. A
   * conexão é PERSISTENTE (como a de um pooler) para que um lock de SESSÃO
   * deixado pela consulta apareça (se a conexão fechasse a cada leitura, o
   * Postgres soltaria tudo e esconderia o defeito). `falha` arma UM defeito
   * para a próxima chamada.
   */
  function criarPonte({ db = BANCO, persistente = true } = {}) {
    const ponte = {
      cliente: null,
      pid: null,
      chamadas: 0,
      abortados: 0,
      falha: null,
      sessao: [],
      emVoo: new Set(),
    };
    async function abrir() {
      const c = await conectar(db, PAPEL_DA_API);
      const r = await c.query("SELECT pg_backend_pid() AS pid");
      const solta = () => {
        if (ponte.cliente === c) {
          ponte.cliente = null;
          ponte.pid = null;
        }
      };
      c.on("end", solta);
      c.on("error", solta);
      if (persistente) {
        ponte.cliente = c;
        ponte.pid = r.rows[0].pid;
      }
      return { c, pid: r.rows[0].pid };
    }
    async function executar(pedido) {
      ponte.chamadas += 1;
      const falha = ponte.falha;
      ponte.falha = null;
      const atual =
        persistente && ponte.cliente
          ? { c: ponte.cliente, pid: ponte.pid }
          : await abrir();
      const { c, pid } = atual;
      const aoAbortar = () => {
        ponte.abortados += 1;
        admin.query("SELECT pg_cancel_backend($1)", [pid]).catch(() => {});
      };
      pedido.signal.addEventListener("abort", aoAbortar, { once: true });
      try {
        assert.equal(
          pedido.query,
          SQL_DA_TRAVA,
          "o leitor tem de pedir o SQL fixo dele",
        );
        if (falha?.tipo === "backend-morto") {
          await admin.query("SELECT pg_terminate_backend($1)", [pid]);
        }
        await c.query("BEGIN READ ONLY");
        try {
          for (const comando of ponte.sessao) await c.query(comando);
          if (falha?.tipo === "lento") {
            await c.query("SELECT pg_sleep($1)", [falha.segundos]);
          }
          if (falha?.tipo === "socket") {
            const consulta = c.query(pedido.query);
            c.connection.stream.destroy();
            await consulta;
          }
          const r = await c.query(pedido.query);
          return { ref: pedido.ref, projeto: pedido.projeto, linhas: r.rows };
        } finally {
          await c.query("ROLLBACK").catch(() => {});
        }
      } finally {
        pedido.signal.removeEventListener("abort", aoAbortar);
        if (!persistente) await c.end().catch(() => {});
      }
    }
    ponte.consultar = (pedido) => {
      const voo = executar(pedido);
      ponte.emVoo.add(voo);
      const sai = () => ponte.emVoo.delete(voo);
      voo.then(sai, sai);
      return voo;
    };
    /** Espera as consultas que o leitor largou para trás (prazo estourado) terminarem de limpar. */
    ponte.drenar = () => Promise.allSettled([...ponte.emVoo]);
    ponte.fechar = async () => {
      if (ponte.cliente) await ponte.cliente.end().catch(() => {});
    };
    return ponte;
  }

  /** O leitor REAL em cima da ponte. `aoDormir` roda entre uma leitura e a seguinte. */
  function novoLeitor(ponte, { timeoutMs = 5000, aoDormir } = {}) {
    const motivos = [];
    const lerTrava = criarLeitorDeTrava({
      consultar: ponte.consultar,
      resolverRef,
      dormir: async () => {
        if (aoDormir) await aoDormir();
      },
      leituras: 2,
      esperaEntreLeiturasMs: 0,
      timeoutMs,
      diagnostico: (info) => motivos.push(info.motivo),
    });
    return {
      motivos,
      ler: () =>
        lerTrava({ ref: REF, projeto: PROJETO, disparo: "prova-viva" }),
    };
  }

  /** O que a sessão do leitor segura no banco, vista de outra conexão. */
  async function oQueOLeitorSegura(pid) {
    const r = await admin.query(
      `SELECT (SELECT count(*)::int FROM pg_catalog.pg_locks WHERE pid = $1 AND locktype = 'advisory') AS advisory,
              (SELECT count(*)::int FROM pg_catalog.pg_locks WHERE pid = $1 AND locktype = 'relation') AS relacoes,
              (SELECT state FROM pg_catalog.pg_stat_activity WHERE pid = $1) AS estado,
              (SELECT xact_start IS NOT NULL FROM pg_catalog.pg_stat_activity WHERE pid = $1) AS em_transacao`,
      [pid],
    );
    return r.rows[0];
  }
  async function leitorNaoSegura(ponte, rotulo) {
    assert.ok(ponte.pid, `${rotulo}: a sessão do leitor tem de estar de pé`);
    await esperarAte(
      async () => (await oQueOLeitorSegura(ponte.pid)).estado === "idle",
      `${rotulo}: a sessão do leitor ficar idle`,
    );
    assert.deepEqual(
      await oQueOLeitorSegura(ponte.pid),
      { advisory: 0, relacoes: 0, estado: "idle", em_transacao: false },
      `${rotulo}: o leitor deixou trava, lock ou transação para trás`,
    );
  }

  const ponte = criarPonte();

  // =========================================================================
  // (a) a matriz 2x2 (tranca x advisory) e o veredito
  // =========================================================================
  assert.equal(
    CHAVE_DO_APPLY,
    "20261201, 1",
    "a chave do apply mudou: o leitor precisa ser revisto",
  );
  {
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(await leitor.ler(), SEGURA, "banco livre");
    assert.deepStrictEqual(
      leitor.motivos,
      ["LIVRE"],
      "o leitor tem de dizer que viu livre",
    );
    assert.equal(
      ponte.chamadas,
      2,
      "livre exige as DUAS leituras (2 consultas)",
    );
    ok(
      "banco livre -> SEGURA ({ lida: true, livre: true }), depois de 2 consultas reais ao pg_locks",
    );
    await leitorNaoSegura(ponte, "depois do veredito livre");
    ok(
      "depois do SEGURA: a sessão do leitor não tem advisory nem lock de relação, está idle e fora de transação",
    );
    await oApplyConsegueDepois("depois do SEGURA");
  }

  const casos = [
    {
      nome: "tranca + advisory (o apply inteiro)",
      tranca: true,
      advisory: true,
    },
    {
      nome: "SÓ a advisory (apply sem a tranca)",
      tranca: false,
      advisory: true,
    },
    {
      nome: "SÓ a tranca (apply sem a advisory)",
      tranca: true,
      advisory: false,
    },
  ];
  for (const caso of casos) {
    const apply = await abrirApply(caso);
    const leitor = novoLeitor(ponte);
    const antes = ponte.chamadas;
    assert.deepStrictEqual(await leitor.ler(), OCUPADA, caso.nome);
    assert.deepStrictEqual(leitor.motivos, ["TRAVA_PRESENTE"], caso.nome);
    assert.equal(
      ponte.chamadas - antes,
      1,
      `${caso.nome}: achou trava na 1ª leitura, não precisa da 2ª`,
    );
    await leitorNaoSegura(ponte, `com o apply (${caso.nome}) segurando`);
    await apply.soltar();
    ok(
      `${caso.nome} -> OCUPADA ({ lida: true, livre: false }) numa leitura só`,
    );
  }
  {
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(
      await leitor.ler(),
      SEGURA,
      "depois que o apply solta, volta a ser livre",
    );
    await leitorNaoSegura(ponte, "depois de o apply soltar");
    await oApplyConsegueDepois(
      "depois de o apply soltar e a leitura voltar SEGURA",
    );
  }
  {
    const apply = await abrirApply();
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(await leitor.ler(), OCUPADA);
    await apply.soltar("COMMIT");
    assert.deepStrictEqual(
      await novoLeitor(ponte).ler(),
      SEGURA,
      "depois do COMMIT do apply",
    );
    const queda = await abrirApply();
    assert.deepStrictEqual(await novoLeitor(ponte).ler(), OCUPADA);
    await queda.c.end(); // o apply morre sem COMMIT nem ROLLBACK
    await esperarAte(
      async () => (await novoLeitor(ponte).ler()).livre === true,
      "o apply que caiu deixar de aparecer",
    );
    ok(
      "o apply que termina em COMMIT, e o que MORRE sem fechar a transação, voltam a SEGURA assim que o banco solta as travas",
    );
  }

  // =========================================================================
  // (c) o apply que chega ENTRE as duas leituras
  // =========================================================================
  {
    let apply = null;
    const leitor = novoLeitor(ponte, {
      aoDormir: async () => {
        apply = await abrirApply();
      },
    });
    const antes = ponte.chamadas;
    assert.deepStrictEqual(
      await leitor.ler(),
      OCUPADA,
      "o apply apareceu entre as leituras",
    );
    assert.deepStrictEqual(leitor.motivos, ["TRAVA_PRESENTE"]);
    assert.equal(
      ponte.chamadas - antes,
      2,
      "foram 2 leituras: a 1ª livre, a 2ª ocupada",
    );
    await apply.soltar();
    ok(
      "o apply que aparece ENTRE a 1ª leitura (livre) e a 2ª -> OCUPADA: 'livre' exige todas as leituras livres",
    );
  }

  // =========================================================================
  // (d) lock de escrita no ledger por outra conexão (o que o contrato diz)
  // =========================================================================
  const modos = [
    ["ACCESS SHARE", SEGURA],
    ["ROW SHARE", SEGURA],
    ["SHARE UPDATE EXCLUSIVE", SEGURA],
    ["ROW EXCLUSIVE", OCUPADA],
    ["SHARE ROW EXCLUSIVE", OCUPADA],
    ["ACCESS EXCLUSIVE", OCUPADA],
  ];
  for (const [modo, esperado] of modos) {
    const lock = await abrirLockNoLedger(modo);
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(await leitor.ler(), esperado, `ledger em ${modo}`);
    await lock.soltar();
    ok(
      `LOCK TABLE do ledger em ${modo} por outra conexão -> ${esperado.livre ? "SEGURA (não é apply)" : "OCUPADA (alguém grava migrations)"}`,
    );
  }
  {
    const lock = await abrirLockNoLedger("ACCESS EXCLUSIVE");
    // controle: com ACCESS EXCLUSIVE, tocar a TABELA espera lock; o lock_timeout curto estoura
    const tocador = await conectar(BANCO);
    await tocador.query("SET lock_timeout = '150ms'");
    await assert.rejects(
      () =>
        tocador.query("SELECT 1 FROM supabase_migrations.schema_migrations"),
      (erro) => erro.code === "55P03",
      "controle: ler a tabela do ledger tem de bloquear enquanto outro segura ACCESS EXCLUSIVE",
    );
    // o leitor, com o MESMO lock_timeout, não toca a tabela: responde, e responde OCUPADA
    ponte.sessao = [
      "SET LOCAL lock_timeout = '150ms'",
      "SET LOCAL statement_timeout = '3s'",
    ];
    const leitor = novoLeitor(ponte);
    const inicio = Date.now();
    assert.deepStrictEqual(
      await leitor.ler(),
      OCUPADA,
      "o leitor não pode ficar bloqueado nem virar dúvida por causa do ACCESS EXCLUSIVE no ledger",
    );
    assert.deepStrictEqual(leitor.motivos, ["TRAVA_PRESENTE"]);
    assert.ok(Date.now() - inicio < 2500, "o leitor demorou (esperou lock?)");
    ponte.sessao = [];
    await lock.soltar();
    ok(
      "ledger em ACCESS EXCLUSIVE + lock_timeout de 150 ms no leitor: o leitor NÃO espera lock (o SELECT na tabela, no controle, estoura 55P03) e responde OCUPADA",
    );
  }

  // =========================================================================
  // (e) a conexão cai -> INCERTO, nunca SEGURA (o banco está LIVRE em todos)
  // =========================================================================
  {
    ponte.falha = { tipo: "socket" };
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "socket destruído com a consulta em voo",
    );
    assert.deepStrictEqual(leitor.motivos, ["CONSULTA_FALHOU"]);
    await ponte.drenar();
    assert.equal(
      ponte.cliente,
      null,
      "a conexão caída tem de ter saído de cena",
    );
    ok(
      "socket DESTRUÍDO com a consulta em voo (banco livre) -> INCERTO ({ lida: false }), nunca SEGURA",
    );
  }
  {
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(
      await leitor.ler(),
      SEGURA,
      "depois da queda, a leitura numa conexão nova volta a funcionar",
    );
    await leitorNaoSegura(ponte, "na conexão nova");
    ok(
      "depois da queda, a próxima leitura numa conexão NOVA responde SEGURA (nada ficou preso)",
    );
  }
  {
    ponte.falha = { tipo: "backend-morto" };
    const leitor = novoLeitor(ponte);
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "backend morto por pg_terminate_backend na 1ª leitura",
    );
    assert.deepStrictEqual(leitor.motivos, ["CONSULTA_FALHOU"]);
    await ponte.drenar();
    await esperarAte(
      () => ponte.cliente === null,
      "a conexão morta sair de cena",
    );
    ok(
      "backend MORTO (pg_terminate_backend) antes da 1ª leitura, banco livre -> INCERTO, nunca SEGURA",
    );
  }
  {
    // a 1ª leitura vê livre; a conexão morre antes da 2ª: nada de "livre pela metade"
    const leitor = novoLeitor(ponte, {
      aoDormir: async () => {
        ponte.falha = { tipo: "backend-morto" };
      },
    });
    const antes = ponte.chamadas;
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "a 1ª leitura foi livre e a conexão da 2ª caiu",
    );
    assert.deepStrictEqual(leitor.motivos, ["CONSULTA_FALHOU"]);
    assert.equal(
      ponte.chamadas - antes,
      2,
      "a 1ª leitura aconteceu e a 2ª caiu",
    );
    await ponte.drenar();
    ok(
      "1ª leitura LIVRE e a conexão MORRE antes da 2ª -> INCERTO: uma leitura livre só não vale, nunca vira SEGURA",
    );
  }
  {
    ponte.falha = { tipo: "lento", segundos: 2 };
    ponte.sessao = ["SET LOCAL statement_timeout = '150ms'"];
    const leitor = novoLeitor(ponte, { timeoutMs: 8000 });
    const inicio = Date.now();
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "statement_timeout do servidor estourou",
    );
    assert.deepStrictEqual(leitor.motivos, ["CONSULTA_FALHOU"]);
    assert.ok(
      Date.now() - inicio < 1800,
      "o statement_timeout de 150 ms tinha de cortar bem antes dos 2 s de espera",
    );
    ponte.sessao = [];
    await ponte.drenar();
    ok(
      "statement_timeout do SERVIDOR (150 ms) corta a consulta lenta -> INCERTO (o erro 57014 não vira livre)",
    );
  }

  // =========================================================================
  // (f) o prazo do leitor corta a consulta lenta e o signal cancela no servidor
  // =========================================================================
  {
    ponte.falha = { tipo: "lento", segundos: 4 };
    const abortadosAntes = ponte.abortados;
    const leitor = novoLeitor(ponte, { timeoutMs: 300 });
    const inicio = Date.now();
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "consulta mais lenta que o prazo do leitor",
    );
    const gasto = Date.now() - inicio;
    assert.deepStrictEqual(leitor.motivos, ["PRAZO"]);
    assert.ok(gasto >= 250, `o leitor desistiu cedo demais (${gasto} ms)`);
    assert.ok(
      gasto < 2500,
      `o leitor não respeitou o prazo de 300 ms (${gasto} ms)`,
    );
    await ponte.drenar();
    // Sem o `controle.abort()` do leitor, o `pg_sleep` de 4 s terminaria sozinho e a
    // checagem de "nada ativo" abaixo passaria por acaso: o que prova o cancelamento
    // é o signal ter disparado UMA vez e a consulta ter acabado bem antes dos 4 s.
    assert.equal(
      ponte.abortados - abortadosAntes,
      1,
      "o leitor tem de abortar o `signal` UMA vez quando o prazo estoura",
    );
    const ate = Date.now() - inicio;
    assert.ok(
      ate < 3000,
      `a consulta lenta (4 s) não foi cancelada pelo signal: só acabou em ${ate} ms`,
    );
    const ativo = await admin.query(
      "SELECT count(*)::int AS n FROM pg_catalog.pg_stat_activity WHERE state = 'active' AND query LIKE '%pg_sleep%' AND pid <> pg_backend_pid()",
    );
    assert.equal(
      ativo.rows[0].n,
      0,
      "o `signal` do prazo tem de cancelar a consulta no servidor (sobrou pg_sleep ativo)",
    );
    ok(
      `prazo do leitor (timeoutMs 300) com a consulta lenta (4 s) -> INCERTO em ${gasto} ms; o signal abortou uma vez e a consulta acabou em ${ate} ms (< 3 s; sem o cancelamento seriam 4 s)`,
    );
    await leitorNaoSegura(ponte, "depois do prazo estourado");
    ok(
      "depois do prazo estourado e da consulta cancelada, a sessão do leitor está idle e sem locks",
    );
  }

  // =========================================================================
  // (g) banco sem o ledger: não é banco de loja
  // =========================================================================
  {
    const semLedger = criarPonte({ db: BANCO_SEM_LEDGER });
    const leitor = novoLeitor(semLedger);
    assert.deepStrictEqual(
      await leitor.ler(),
      INCERTO,
      "banco sem supabase_migrations.schema_migrations",
    );
    assert.deepStrictEqual(leitor.motivos, ["BANCO_FORA_DO_ESPERADO"]);
    await semLedger.fechar();
    ok(
      "banco SEM o ledger (livre de qualquer trava, mas não é banco de loja) -> INCERTO (BANCO_FORA_DO_ESPERADO), nunca SEGURA",
    );
  }

  // =========================================================================
  // (h) leituras ao mesmo tempo: uma conexão por leitura, sem se misturar
  // =========================================================================
  {
    const paralela = criarPonte({ persistente: false });
    const apply = await abrirApply();
    const ocupadas = await Promise.all(
      Array.from({ length: 4 }, () => novoLeitor(paralela).ler()),
    );
    assert.deepStrictEqual(ocupadas, [OCUPADA, OCUPADA, OCUPADA, OCUPADA]);
    await apply.soltar();
    const livres = await Promise.all(
      Array.from({ length: 4 }, () => novoLeitor(paralela).ler()),
    );
    assert.deepStrictEqual(livres, [SEGURA, SEGURA, SEGURA, SEGURA]);
    await paralela.drenar();
    ok(
      "4 leituras ao mesmo tempo (uma conexão cada): 4x OCUPADA com o apply segurando, 4x SEGURA depois de soltar",
    );
  }

  // no fim: a sessão persistente leu dezenas de vezes e continua sem segurar nada
  await leitorNaoSegura(ponte, "no fim da prova");
  const restos = await admin.query(
    `SELECT count(*)::int AS n FROM pg_catalog.pg_locks l
      WHERE l.locktype = 'advisory' AND l.classid = 20261201 AND l.objid = 1 AND l.objsubid = 2`,
  );
  assert.equal(
    restos.rows[0].n,
    0,
    "sobrou a trava advisory do apply no cluster",
  );
  ok(
    "no fim: depois de dezenas de leituras, a sessão persistente do leitor não segura NADA e não sobrou a advisory no cluster",
  );

  await ponte.fechar();
  console.log(`\n[leitor-de-trava-veredito-viva] ${resultados} provas OK.`);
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
        `DROP DATABASE IF EXISTS "${BANCO_SEM_LEDGER}" WITH (FORCE)`,
      );
      await limpeza.query(`DROP ROLE IF EXISTS ${PAPEL_DA_API}`);
    } catch (erro) {
      console.error(
        "[limpeza] não removi os bancos/papel da prova:",
        erro.message,
      );
      process.exitCode = process.exitCode || 1;
    } finally {
      await limpeza.end().catch(() => {});
    }
  });
