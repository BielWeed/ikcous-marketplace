"use strict";
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada aqui vem de constante do proprio teste (MUTANTES, CENARIOS) ou das linhas devolvidas pelo Postgres efemero;
 * nunca de entrada de rede nem de terceiro. */

/**
 * PROVA VIVA da migration 20261694000000_o_banco_diz_o_seu_nivel.sql (public.nivel_do_banco()), contra o Postgres EFEMERO com as
 * migrations aplicadas do zero (rpc-ci). A funcao devolve o MAIOR numero de migration (14 digitos, bigint) do ledger
 * supabase_migrations.schema_migrations; e' lida pelo porteiro com a chave publica (anon), por isso so leitura e so UM numero.
 *
 * CENARIOS DE COMPORTAMENTO (cada um numa transacao DESFEITA; o ledger do clone e' esvaziado e semeado dentro dela):
 *   S1 catalogo     uma so, plpgsql SECURITY DEFINER STABLE, search_path vazio, bigint, sem argumento, corpo = o da migration (md5),
 *                   EXECUTE de anon e authenticated e de mais ninguem (nem PUBLIC nem service_role).
 *   S2 maximo       40 versoes inseridas fora de ordem (e uma bem antiga, a do baseline): devolve a maior, como numero.
 *   S3 vazio        ledger sem linha (ou so com linha torta): NULL, nunca zero.
 *   S4 linha torta  texto, 13 e 15 digitos, espaco, quebra de linha no fim, digito largo, vazio: tudo ignorado, nada de erro de conversao.
 *   S5 papel fraco  com o schema supabase_migrations FECHADO para anon, authenticated e service_role (leitura e escrita diretas dao 42501),
 *                   anon e authenticated ainda recebem o numero (SECURITY DEFINER); depois, com a transacao SO DE LEITURA, a chamada
 *                   continua valendo e o ledger fica igual (nenhum efeito colateral).
 *   S6 quem nao       service_role e um papel sem nenhuma concessao (o que PUBLIC daria) recebem 42501.
 *   S7 search_path  caller com search_path hostil (schema com operador ~ que casa tudo, na frente do pg_catalog): o numero sai certo
 *                   (o corpo nao depende do search_path de quem chama); controle: o operador hostil FUNCIONA na sessao do caller.
 * CENARIOS DE MIGRATION (so na rodada normal):
 *   M1 reaplicar    2x (LF e CRLF) = mesmo OID, mesma ACL, mesmo corpo e atributos.
 *   M2 rollback     remove; repetir e' no-op; reaplicar volta; recusa corpo alheio e sobrecarga.
 *   M3 pre-voo      recusa ledger sem version em texto, ledger ausente, sobrecarga e corpo alheio, sem escrever nada.
 *   M4 pos-voo      o bloco de conferencia recusa cada estrago (PUBLIC, service_role, anon/authenticated fora, search_path, volatilidade,
 *                   corpo, sobrecarga, ledger ausente) e aceita o estado de sempre.
 *   M5 so o novo    retrato de public (funcoes, ACL, politicas, gatilhos, restricoes) igual antes e depois, e o ledger intacto.
 *   M6 fichas       247a/247b leem o estado certo (depois, antes, estragado, ledger torto); rol fechado do conferir-banco.
 *   M7 concorrencia um apply que ainda nao deu COMMIT (a linha nova do ledger gravada e nao confirmada) nao trava a chamada nem muda o
 *                   numero ate o COMMIT; depois do COMMIT o numero sobe.
 *
 * MUTANTES: MUTANTE_NIVEL=<nome> recria a funcao (dentro de cada transacao desfeita) com UM defeito e roda os cenarios de
 * comportamento; a execucao TEM de ficar vermelha (exit 1), e vermelha nos cenarios que o nome promete. Sem MUTANTE_NIVEL a rodada
 * normal roda os cenarios, os de migration e TODOS os mutantes (cada um tem de morrer onde promete). Nome desconhecido e' ERRO.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://... \
 *        node tests/banco/rodar-isolado.cjs tests/banco/o-banco-diz-o-seu-nivel-viva.cjs
 */

const { Client } = require("pg");
const P = require("./prova-de-objeto-novo.cjs");
const { assert } = P;
const { lerDatabaseUrlEfemera, anexarAoSummary } = require("./efemero.cjs");

const TITULO = "Prova viva: o banco diz o seu nivel (rpc-ci)";
const NOME = "20261694000000_o_banco_diz_o_seu_nivel.sql";
const FICHA_A = "247a-conferir-o-banco-diz-o-seu-nivel-aplicado";
const FICHA_B = "247b-antes-o-banco-diz-o-seu-nivel-ausente";
const FN = "public.nivel_do_banco()";
const LEDGER = "supabase_migrations.schema_migrations";
const SQL = P.lerMigration(NOME);
const ROLLBACK = P.lerMigration(`rollback-manual-${NOME}`);

/** Do CREATE da funcao ate o GRANT: a funcao, o comentario e os privilegios (o que os mutantes alteram). */
const DDL = (() => {
  // no comeco da linha: o cabecalho da migration (comentario) tambem cita o nome
  const ini =
    SQL.indexOf("\nCREATE OR REPLACE FUNCTION public.nivel_do_banco()") + 1;
  const marca =
    "GRANT EXECUTE ON FUNCTION public.nivel_do_banco() TO anon, authenticated;";
  const fim = SQL.indexOf(marca);
  assert.ok(
    ini > 0 && fim > ini,
    "o DDL da funcao nao foi achado na migration",
  );
  return SQL.slice(ini, fim + marca.length);
})();
const CORPO = (() => {
  const m = /\bAS (\$\w*\$)/.exec(DDL);
  const abre = m.index + m[0].length;
  return DDL.slice(abre, DDL.indexOf(m[1], abre));
})();
const MD5_CORPO = P.md5(CORPO);

// ---------------------------------------------------------------- mutantes
// `muta` recebe o DDL real e devolve o DDL com UM defeito; `espera` = cenario(s) onde a prova TEM de ficar vermelha.
const troca = (de, para) => (ddl) => {
  assert.ok(ddl.includes(de), `o mutante nao achou o trecho: ${de}`);
  // funcao como substituto: "$'" do texto (a regex '^[0-9]{14}$') nao pode virar padrao especial do replace
  return ddl.replace(de, () => para);
};
const MUTANTES = {
  "sem-o-revoke": {
    espera: ["S1", "S6"],
    muta: troca(
      "REVOKE ALL ON FUNCTION public.nivel_do_banco() FROM PUBLIC, anon, authenticated, service_role;",
      "",
    ),
  },
  "grant-a-public": {
    espera: ["S1", "S6"],
    muta: troca("TO anon, authenticated;", "TO PUBLIC, anon, authenticated;"),
  },
  "grant-ao-service-role": {
    espera: ["S1", "S6"],
    muta: troca(
      "TO anon, authenticated;",
      "TO anon, authenticated, service_role;",
    ),
  },
  "sem-search-path": {
    espera: ["S1", "S7"],
    muta: troca("SET search_path TO ''\n", ""),
  },
  "sem-security-definer": {
    espera: ["S1", "S5"],
    muta: troca("SECURITY DEFINER\n", ""),
  },
  "devolve-o-menor": {
    espera: ["S1", "S2"],
    muta: troca("max(m.version)::bigint", "min(m.version)::bigint"),
  },
  "sem-o-filtro-de-14-digitos": {
    espera: ["S1", "S4"],
    muta: troca("\n     WHERE m.version ~ '^[0-9]{14}$'", ""),
  },
  "zero-no-lugar-de-null": {
    espera: ["S1", "S3"],
    muta: (ddl) =>
      troca(
        "'^[0-9]{14}$'\n  );",
        "'^[0-9]{14}$'\n  ), 0);",
      )(
        troca(
          "RETURN (\n    SELECT max(m.version)::bigint",
          "RETURN COALESCE((\n    SELECT max(m.version)::bigint",
        )(ddl),
      ),
  },
  "volatil-e-com-efeito-colateral": {
    espera: ["S1", "S2", "S5"],
    muta: (ddl) =>
      troca(
        "STABLE\n",
        "VOLATILE\n",
      )(
        troca(
          "BEGIN\n",
          "BEGIN\n  INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('99999999999999') ON CONFLICT DO NOTHING;\n",
        )(ddl),
      ),
  },
};
const ATIVO = process.env.MUTANTE_NIVEL || "";
if (ATIVO && !MUTANTES[ATIVO]) {
  P.falhar(
    "ERRO",
    `MUTANTE_NIVEL desconhecido: ${ATIVO}. Validos: ${Object.keys(MUTANTES).join(", ")}`,
  );
}
let mutanteLigado = ATIVO;

// ---------------------------------------------------------------- ajudantes
const C = () => P.conexao();
const q = async (sql, params) => (await C().query(sql, params)).rows;
const um = async (sql, params) => (await q(sql, params))[0];

/** Instala o mutante ligado (se houver) no lugar da funcao real, dentro da transacao do cenario. */
async function instalar() {
  if (!mutanteLigado) return;
  await C().query("DROP FUNCTION public.nivel_do_banco()");
  await C().query(MUTANTES[mutanteLigado].muta(DDL));
}

async function semear(versoes) {
  await C().query(`DELETE FROM ${LEDGER}`);
  for (const v of versoes) {
    await C().query(`INSERT INTO ${LEDGER} (version) VALUES ($1)`, [v]);
  }
}
const nivel = async (papel = null, id = {}) => {
  const r = await P.tentar(
    papel,
    "SELECT public.nivel_do_banco() AS n",
    [],
    id,
  );
  return r;
};
const nivelDireto = async () =>
  (await um("SELECT public.nivel_do_banco() AS n")).n;

/** 40 versoes fora de ordem: a do baseline (20260806000000) e 39 de 20261100000000 a 20261670000000, de 15 em 15 mil. */
function versoesEmbaralhadas() {
  const todas = ["20260806000000"];
  for (let i = 0; i < 39; i++) todas.push(`2026${1100 + i * 15}000000`);
  const maior = "20261670000000";
  assert.equal(
    todas.reduce((a, b) => (a > b ? a : b)),
    maior,
  );
  // ordem embaralhada de forma deterministica (passo coprimo com 40)
  const fora = todas.map((_, i) => todas[(i * 17 + 3) % todas.length]);
  assert.equal(new Set(fora).size, todas.length, "o embaralhado perdeu versao");
  return { fora, maior };
}

// ---------------------------------------------------------------- cenarios de comportamento
const CENARIOS = [];
const cenario = (id, nome, corpo) => CENARIOS.push({ id, nome, corpo });

cenario(
  "S1",
  "catalogo: uma so, atributos, corpo e ACL desenhados",
  async () => {
    const fns = await q(
      `SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco'`,
    );
    assert.deepEqual(
      fns.map((r) => r.f),
      ["nivel_do_banco()"],
      "uma so funcao nivel_do_banco",
    );
    const r = await um(
      `SELECT p.prosecdef, p.provolatile, p.proisstrict, p.proretset, p.prokind, l.lanname, p.proconfig = ARRAY['search_path=""']::text[] AS cfg_vazio,
            pg_get_function_result(p.oid) AS ret, pg_get_function_arguments(p.oid) AS args,
            md5(replace(p.prosrc, chr(13), '')) AS h
       FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.oid = to_regprocedure('${FN}')`,
    );
    assert.equal(r.lanname, "plpgsql");
    assert.equal(r.prokind, "f");
    assert.equal(r.prosecdef, true, "SECURITY DEFINER");
    assert.equal(r.provolatile, "s", "STABLE");
    assert.equal(r.proisstrict, false);
    assert.equal(r.proretset, false);
    assert.equal(r.cfg_vazio, true, "search_path vazio");
    assert.equal(r.ret, "bigint");
    assert.equal(r.args, "");
    assert.equal(r.h, MD5_CORPO, "corpo = o da migration");
    const acl = await q(
      `SELECT g.grantee, g.privilege_type FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
      WHERE p.oid = to_regprocedure('${FN}') AND g.privilege_type = 'EXECUTE'`,
    );
    assert.ok(
      !acl.some((a) => Number(a.grantee) === 0),
      "PUBLIC nao pode ter EXECUTE",
    );
    const exec = await um(
      `SELECT has_function_privilege('anon', '${FN}', 'EXECUTE') AS anon,
            has_function_privilege('authenticated', '${FN}', 'EXECUTE') AS auth,
            has_function_privilege('service_role', '${FN}', 'EXECUTE') AS servico`,
    );
    assert.deepEqual(exec, { anon: true, auth: true, servico: false });
  },
);

cenario(
  "S2",
  "maximo: 40 versoes fora de ordem, devolve a maior como numero",
  async () => {
    const { fora, maior } = versoesEmbaralhadas();
    await semear(fora);
    const n = await um(
      "SELECT public.nivel_do_banco() AS n, pg_typeof(public.nivel_do_banco())::text AS tipo",
    );
    assert.equal(n.tipo, "bigint");
    assert.equal(n.n, maior, "a maior versao do ledger");
    // uma versao nova no ledger sobe o numero; outra, mais antiga, nao o move
    await C().query(
      `INSERT INTO ${LEDGER} (version) VALUES ('20261694000000')`,
    );
    assert.equal(await nivelDireto(), "20261694000000");
    await C().query(
      `INSERT INTO ${LEDGER} (version) VALUES ('20260101000000')`,
    );
    assert.equal(
      await nivelDireto(),
      "20261694000000",
      "migration antiga nao rebaixa o nivel",
    );
    // rollback-manual apaga a linha: o nivel volta para o maior que sobrou
    await C().query(`DELETE FROM ${LEDGER} WHERE version = '20261694000000'`);
    assert.equal(await nivelDireto(), maior);
  },
);

cenario(
  "S3",
  "vazio: ledger sem linha (ou so com linha torta) devolve NULL, nunca zero",
  async () => {
    await semear([]);
    assert.equal(await nivelDireto(), null, "ledger vazio");
    await semear(["lixo", "2026169", ""]);
    assert.equal(await nivelDireto(), null, "so linha torta");
  },
);

cenario("S4", "linha torta: ignorada, sem erro de conversao", async () => {
  const tortas = [
    "lixo",
    "2026169", // 7 digitos
    "2026169400000", // 13
    "202616940000000", // 15
    "20269999000000 ", // espaco no fim
    " 20269999000000", // espaco no comeco
    "20269999000000\n", // quebra de linha no fim
    "x20269999000000",
    "99999999999999999999", // 20 digitos: estouraria o bigint se entrasse
    "2026-1694-000000",
    "２０２６９９９９００００００", // 14 digitos LARGOS, nao ASCII
    "",
  ];
  await semear(["20261690000000", "20261691000000", ...tortas]);
  assert.equal(
    await nivelDireto(),
    "20261691000000",
    "so os de 14 digitos ASCII contam",
  );
});

cenario(
  "S5",
  "papel fraco: sem acesso ao ledger, anon e authenticated ainda recebem o numero, e a chamada nao escreve",
  async () => {
    await semear(["20261690000000", "20261693000000"]);
    // o schema do ledger FECHADO para quem vem de fora (no Supabase real ele ja e), para o teste nao depender do efemero
    await C().query(
      `REVOKE ALL ON SCHEMA supabase_migrations FROM PUBLIC, anon, authenticated, service_role;
     REVOKE ALL ON ALL TABLES IN SCHEMA supabase_migrations FROM PUBLIC, anon, authenticated, service_role`,
    );
    for (const papel of ["anon", "authenticated"]) {
      const lerDireto = await P.tentar(papel, `SELECT version FROM ${LEDGER}`);
      assert.equal(
        lerDireto.codigo,
        "42501",
        `${papel} nao le o ledger direto`,
      );
      const escrever = await P.tentar(
        papel,
        `INSERT INTO ${LEDGER} (version) VALUES ('20269999000000')`,
      );
      assert.equal(escrever.codigo, "42501", `${papel} nao escreve no ledger`);
      const r = await nivel(papel);
      assert.equal(r.erro, undefined, `${papel} tem de executar: ${r.erro}`);
      assert.equal(r.linhas[0].n, "20261693000000", `${papel} recebe o numero`);
    }
    // so leitura: com a transacao em modo leitura a chamada vale e nada muda
    const antes = await q(`SELECT version FROM ${LEDGER} ORDER BY 1`);
    await C().query("SET LOCAL transaction_read_only = on");
    for (const papel of ["anon", "authenticated"]) {
      const r = await nivel(papel);
      assert.equal(
        r.erro,
        undefined,
        `${papel} em transacao so de leitura: ${r.erro}`,
      );
      assert.equal(r.linhas[0].n, "20261693000000");
    }
    assert.deepEqual(
      await q(`SELECT version FROM ${LEDGER} ORDER BY 1`),
      antes,
      "o ledger ficou igual",
    );
  },
);

cenario(
  "S6",
  "quem nao pode: service_role e o papel sem concessao (o que PUBLIC daria) recebem 42501",
  async () => {
    await semear(["20261693000000"]);
    const servico = await nivel("service_role");
    assert.equal(
      servico.codigo,
      "42501",
      `service_role: ${servico.erro ?? "executou"}`,
    );
    await C().query("CREATE ROLE intruso_nivel_q6 NOLOGIN");
    const intruso = await nivel("intruso_nivel_q6");
    assert.equal(
      intruso.codigo,
      "42501",
      `papel sem concessao: ${intruso.erro ?? "executou"}`,
    );
  },
);

cenario(
  "S7",
  "search_path hostil do caller: o numero sai certo (o corpo nao depende do search_path de quem chama)",
  async () => {
    await semear(["20261690000000", "lixo"]);
    await C().query(`
    CREATE SCHEMA evil_nivel_q6;
    CREATE FUNCTION evil_nivel_q6.casa_sempre(text, text) RETURNS boolean LANGUAGE sql IMMUTABLE AS 'SELECT true';
    CREATE OPERATOR evil_nivel_q6.~ (LEFTARG = text, RIGHTARG = text, FUNCTION = evil_nivel_q6.casa_sempre);
    SET LOCAL search_path = evil_nivel_q6, pg_catalog, public;
  `);
    // controle: o operador hostil ESTA armado na sessao de quem chama (senao a prova nao provava nada)
    const controle = await um("SELECT ('lixo'::text ~ '^[0-9]{14}$') AS casa");
    assert.equal(controle.casa, true, "o operador hostil nao esta armado");
    assert.equal(
      await nivelDireto(),
      "20261690000000",
      "o search_path do caller desviou a funcao",
    );
  },
);

// ---------------------------------------------------------------- rodada de cenarios (real ou mutante)
async function rodarCenarios(lista = CENARIOS) {
  const falhas = [];
  for (const c of lista) {
    await C().query("BEGIN");
    try {
      await C().query("SET LOCAL TIME ZONE 'UTC'");
      await instalar();
      await c.corpo();
    } catch (e) {
      falhas.push({
        id: c.id,
        nome: c.nome,
        erro: String(e?.message ?? e).split("\n")[0],
      });
    } finally {
      await C().query("ROLLBACK");
    }
  }
  return falhas;
}

// ---------------------------------------------------------------- cenarios de migration (so na rodada normal)
const emTx = (fn) => P.emTransacao(fn);
const fotoDaFuncao = () =>
  um(
    `SELECT p.oid::text AS oid, p.proacl::text AS acl, md5(replace(p.prosrc, chr(13), '')) AS corpo, p.prosecdef, p.provolatile,
            p.proconfig::text AS cfg, p.proowner::regrole::text AS dono
       FROM pg_proc p WHERE p.oid = to_regprocedure('${FN}')`,
  );
const existe = async () =>
  (await um(`SELECT to_regprocedure('${FN}') IS NOT NULL AS e`)).e;
const ALHEIA = `CREATE OR REPLACE FUNCTION public.nivel_do_banco() RETURNS bigint LANGUAGE sql STABLE AS 'SELECT 1::bigint'`;

function provasDaMigration() {
  P.prova("M1 reaplicar 2x (LF e CRLF) deixa o mesmo estado", () =>
    emTx(async () => {
      await semear(["20261690000000"]);
      const antes = await fotoDaFuncao();
      assert.equal(await P.aplicar(SQL), null, "1a aplicacao");
      assert.equal(await P.aplicar(SQL), null, "2a aplicacao");
      assert.deepEqual(await fotoDaFuncao(), antes, "LF 2x");
      assert.equal(await P.aplicar(P.emCRLF(SQL)), null, "CRLF");
      assert.deepEqual(await fotoDaFuncao(), antes, "CRLF");
      assert.equal(await nivelDireto(), "20261690000000");
    }),
  );

  P.prova(
    "M2 rollback remove, repetir e' no-op, reaplicar volta; recusa corpo alheio e sobrecarga",
    () =>
      emTx(async () => {
        await semear(["20261690000000", "20261694000000"]);
        assert.equal(await P.aplicar(ROLLBACK), null);
        assert.equal(await existe(), false, "o rollback deixou a funcao");
        assert.equal(await P.aplicar(ROLLBACK), null, "rollback repetido");
        const ledger = await q(`SELECT version FROM ${LEDGER} ORDER BY 1`);
        assert.deepEqual(
          ledger.map((r) => r.version),
          ["20261690000000", "20261694000000"],
          "o rollback nao mexe no ledger (quem apaga e o aplicador)",
        );
        assert.equal(await P.aplicar(SQL), null);
        assert.equal(
          await existe(),
          true,
          "reaplicar nao trouxe a funcao de volta",
        );
        assert.equal(await nivelDireto(), "20261694000000");
        // corpo alheio: o rollback recusa e nao derruba
        await C().query(ALHEIA);
        await P.recusa(
          ROLLBACK,
          /B1_BASELINE_DIVERGENT: public\.nivel_do_banco\(\) \(hash/,
        );
        assert.equal(
          await existe(),
          true,
          "o rollback derrubou funcao que nao e desta",
        );
        // sobrecarga: recusa e nao derruba nenhuma
        await C().query(DDL.slice(0, DDL.indexOf("COMMENT ON FUNCTION")));
        await C().query(
          "CREATE FUNCTION public.nivel_do_banco(integer) RETURNS bigint LANGUAGE sql AS 'SELECT 2::bigint'",
        );
        await P.recusa(
          ROLLBACK,
          /B1_BASELINE_DIVERGENT: nivel_do_banco existe com outra assinatura ou com sobrecarga/,
        );
        assert.equal(await existe(), true);
      }),
  );

  P.prova(
    "M3 pre-voo recusa ledger torto, ledger ausente, sobrecarga e corpo alheio, sem escrever nada",
    () =>
      emTx(async () => {
        // ledger com version que nao e texto
        await C().query(
          `ALTER TABLE ${LEDGER} ALTER COLUMN version TYPE varchar(20)`,
        );
        await P.recusa(
          SQL,
          /B1_BASELINE_DIVERGENT: supabase_migrations\.schema_migrations ausente ou sem a coluna version em texto/,
        );
        await C().query(`ALTER TABLE ${LEDGER} ALTER COLUMN version TYPE text`);
        // ledger ausente
        await C().query(
          `ALTER TABLE ${LEDGER} RENAME TO schema_migrations_fora`,
        );
        await P.recusa(
          SQL,
          /B1_BASELINE_DIVERGENT: supabase_migrations\.schema_migrations ausente/,
        );
        await C().query(
          "ALTER TABLE supabase_migrations.schema_migrations_fora RENAME TO schema_migrations",
        );
        // sobrecarga (a real continua la)
        await C().query(
          "CREATE FUNCTION public.nivel_do_banco(integer) RETURNS bigint LANGUAGE sql AS 'SELECT 2::bigint'",
        );
        await P.recusa(
          SQL,
          /B1_BASELINE_DIVERGENT: nivel_do_banco ja existe com outra assinatura ou com sobrecarga/,
        );
        await C().query("DROP FUNCTION public.nivel_do_banco(integer)");
        // corpo alheio: recusa e o corpo alheio continua (nada foi escrito)
        await C().query(ALHEIA);
        const alheio = (await fotoDaFuncao()).corpo;
        await P.recusa(
          SQL,
          /B1_BASELINE_DIVERGENT: public\.nivel_do_banco\(\) ja existe com outro corpo \(hash/,
        );
        assert.equal(
          (await fotoDaFuncao()).corpo,
          alheio,
          "a migration recusada escreveu mesmo assim",
        );
      }),
  );

  P.prova("M4 pos-voo aceita o estado de sempre e recusa cada estrago", () =>
    emTx(async () => {
      const bloco = P.blocoDe(SQL, "posvoo_20261694");
      assert.equal(
        await P.aplicar(bloco),
        null,
        "o pos-voo recusou o estado de sempre",
      );
      const estragos = {
        "EXECUTE a PUBLIC": `GRANT EXECUTE ON FUNCTION ${FN} TO PUBLIC`,
        "EXECUTE ao service_role": `GRANT EXECUTE ON FUNCTION ${FN} TO service_role`,
        "anon sem EXECUTE": `REVOKE EXECUTE ON FUNCTION ${FN} FROM anon`,
        "authenticated sem EXECUTE": `REVOKE EXECUTE ON FUNCTION ${FN} FROM authenticated`,
        "search_path de volta a public": `ALTER FUNCTION ${FN} SET search_path = public`,
        volatil: `ALTER FUNCTION ${FN} VOLATILE`,
        "sem SECURITY DEFINER": `ALTER FUNCTION ${FN} SECURITY INVOKER`,
        "corpo alheio": ALHEIA,
        sobrecarga:
          "CREATE FUNCTION public.nivel_do_banco(integer) RETURNS bigint LANGUAGE sql AS 'SELECT 2::bigint'",
      };
      for (const [nome, sql] of Object.entries(estragos)) {
        await C().query("SAVEPOINT estrago");
        await C().query(sql);
        await P.recusa(bloco, /B2_POSTFLIGHT_FAILED/);
        await C().query("ROLLBACK TO SAVEPOINT estrago");
        assert.equal(
          await P.aplicar(bloco),
          null,
          `depois de desfazer "${nome}" o pos-voo volta a aceitar`,
        );
      }
      // o dono nao enxerga o ledger: a chamada do pos-voo falha (a funcao nao roda) e o bloco inteiro cai
      await C().query(`ALTER TABLE ${LEDGER} RENAME TO schema_migrations_fora`);
      await P.recusa(bloco, /schema_migrations/);
    }),
  );

  P.prova(
    "M5 so objeto novo: o retrato de public fica igual e o ledger nao e tocado",
    () =>
      emTx(async () => {
        await semear(["20261690000000", "20261693000000"]);
        assert.equal(await P.aplicar(ROLLBACK), null);
        const antes = await P.retrato({ funcoes: ["nivel_do_banco"] });
        const ledgerAntes = await q(
          `SELECT version, name FROM ${LEDGER} ORDER BY 1`,
        );
        assert.equal(await P.aplicar(SQL), null);
        assert.deepEqual(
          await P.retrato({ funcoes: ["nivel_do_banco"] }),
          antes,
          "a migration mexeu em algo que nao e a funcao nova",
        );
        assert.deepEqual(
          await q(`SELECT version, name FROM ${LEDGER} ORDER BY 1`),
          ledgerAntes,
          "a migration tocou o ledger",
        );
      }),
  );

  P.prova(
    "M6 fichas 247a/247b leem o estado certo (rol fechado do conferir-banco)",
    () =>
      emTx(async () => {
        const LEDGER_ITEM =
          "o ledger supabase_migrations.schema_migrations tem a coluna version em texto";
        const CORPO_ITEM = "nivel_do_banco: corpo exato (md5)";
        const ATRIB_ITEM =
          "nivel_do_banco: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path vazio, bigint, uma so)";
        const ACL_ITEM =
          "nivel_do_banco: EXECUTE anon e authenticated, sem PUBLIC nem service_role";
        // depois
        assert.deepEqual(await P.consulta(FICHA_A), [], "247a DEPOIS");
        assert.deepEqual(
          await P.consulta(FICHA_B),
          [],
          "247b aceita o corpo desta (reaplicacao)",
        );
        // estrago de ACL: so a linha da ACL
        await C().query("SAVEPOINT e");
        await C().query(`GRANT EXECUTE ON FUNCTION ${FN} TO PUBLIC`);
        assert.deepEqual(await P.consulta(FICHA_A), [ACL_ITEM]);
        assert.deepEqual(await P.consulta(FICHA_B), [ACL_ITEM]);
        await C().query("ROLLBACK TO SAVEPOINT e");
        // estrago de atributo: so a linha dos atributos
        await C().query(`ALTER FUNCTION ${FN} SET search_path = public`);
        assert.deepEqual(await P.consulta(FICHA_A), [ATRIB_ITEM]);
        assert.deepEqual(await P.consulta(FICHA_B), [ATRIB_ITEM]);
        await C().query("ROLLBACK TO SAVEPOINT e");
        // corpo alheio: a linha do corpo (e a dos atributos, que a funcao alheia nao tem)
        await C().query(ALHEIA);
        const alheia = await P.consulta(FICHA_A);
        assert.ok(alheia.includes(CORPO_ITEM));
        assert.ok((await P.consulta(FICHA_B)).includes(CORPO_ITEM));
        await C().query("ROLLBACK TO SAVEPOINT e");
        // ledger torto: so a linha do ledger, nas duas
        await C().query(
          `ALTER TABLE ${LEDGER} ALTER COLUMN version TYPE varchar(20)`,
        );
        assert.deepEqual(await P.consulta(FICHA_A), [LEDGER_ITEM]);
        assert.deepEqual(await P.consulta(FICHA_B), [LEDGER_ITEM]);
        await C().query("ROLLBACK TO SAVEPOINT e");
        // antes (depois do rollback da migration): a 247b fecha; a 247a reprova as tres linhas da funcao
        assert.equal(await P.aplicar(ROLLBACK), null);
        assert.deepEqual(await P.consulta(FICHA_B), [], "247b ANTES");
        assert.deepEqual(
          await P.consulta(FICHA_A),
          [ACL_ITEM, ATRIB_ITEM, CORPO_ITEM].sort(),
          "247a sem a funcao",
        );
      }),
  );
}

// ---------------------------------------------------------------- concorrencia (duas conexoes REAIS, nada desfeito por BEGIN/ROLLBACK)
async function concorrencia() {
  const url = lerDatabaseUrlEfemera();
  const c1 = new Client({ connectionString: url });
  const c2 = new Client({ connectionString: url });
  await c1.connect();
  await c2.connect();
  const base = ["20261690000000", "20261693000000"];
  const nova = "20269998000000";
  try {
    await c1.query(`DELETE FROM ${LEDGER}`);
    for (const v of base)
      await c1.query(`INSERT INTO ${LEDGER} (version) VALUES ($1)`, [v]);
    // um apply em voo: a linha do ledger gravada e AINDA NAO confirmada
    await c2.query("BEGIN");
    await c2.query(`INSERT INTO ${LEDGER} (version) VALUES ($1)`, [nova]);
    await c1.query("SET statement_timeout = 3000");
    const t0 = Date.now();
    const durante = (await c1.query("SELECT public.nivel_do_banco() AS n"))
      .rows[0].n;
    const espera = Date.now() - t0;
    assert.equal(
      durante,
      "20261693000000",
      "a chamada viu uma linha que nao foi confirmada",
    );
    assert.ok(
      espera < 2500,
      `a chamada ficou presa ${espera} ms atras do apply em voo`,
    );
    await c2.query("COMMIT");
    assert.equal(
      (await c1.query("SELECT public.nivel_do_banco() AS n")).rows[0].n,
      nova,
      "depois do COMMIT o numero sobe",
    );
    // e se o apply desiste (ROLLBACK), o numero nao sobe
    await c2.query("BEGIN");
    await c2.query(`INSERT INTO ${LEDGER} (version) VALUES ('20269999000000')`);
    await c2.query("ROLLBACK");
    assert.equal(
      (await c1.query("SELECT public.nivel_do_banco() AS n")).rows[0].n,
      nova,
      "apply desfeito nao pode subir o nivel",
    );
  } finally {
    await c2.query("ROLLBACK").catch(() => {});
    await c1.query("RESET statement_timeout").catch(() => {});
    await c1.query(`DELETE FROM ${LEDGER}`).catch(() => {});
    await c1.end().catch(() => {});
    await c2.end().catch(() => {});
  }
}

// ---------------------------------------------------------------- principal
async function main() {
  await P.conectar();

  if (ATIVO) {
    // So um mutante: os cenarios de comportamento com ele instalado. VERMELHO e' o resultado esperado.
    const falhas = await rodarCenarios();
    const ids = falhas.map((f) => f.id);
    for (const f of falhas)
      console.error(`  FALHOU ${f.id} (${f.nome}): ${f.erro}`);
    const prometidos = MUTANTES[ATIVO].espera;
    const faltou = prometidos.filter((id) => !ids.includes(id));
    if (falhas.length === 0)
      P.falhar("SOBREVIVEU", `o mutante ${ATIVO} passou em todos os cenarios`);
    if (faltou.length > 0)
      P.falhar(
        "FALHOU-ONDE-NAO-DEVIA",
        `o mutante ${ATIVO} devia cair em ${prometidos.join(", ")}; nao caiu em ${faltou.join(", ")}`,
      );
    P.falhar(
      "VERMELHO",
      `o mutante ${ATIVO} caiu em ${ids.join(", ")} (como prometido)`,
    );
  }

  // 1) comportamento com a funcao REAL
  for (const c of CENARIOS)
    P.prova(`${c.id} ${c.nome}`, async () => {
      await C().query("BEGIN");
      try {
        await C().query("SET LOCAL TIME ZONE 'UTC'");
        await c.corpo();
      } finally {
        await C().query("ROLLBACK");
      }
    });
  // 2) migration
  provasDaMigration();
  // 3) concorrencia
  P.prova(
    "M7 concorrencia: apply em voo nao trava a chamada nem muda o numero ate o COMMIT",
    concorrencia,
  );
  // 4) controle e mutantes
  P.prova("MUTANTES: cada um tem de ficar vermelho onde promete", async () => {
    const sobreviventes = [];
    for (const [nome, m] of Object.entries(MUTANTES)) {
      mutanteLigado = nome;
      try {
        const falhas = await rodarCenarios();
        const ids = falhas.map((f) => f.id);
        const faltou = m.espera.filter((id) => !ids.includes(id));
        console.log(
          `    mutante ${nome}: vermelho em ${ids.join(", ") || "NENHUM"}`,
        );
        if (ids.length === 0 || faltou.length > 0)
          sobreviventes.push(
            `${nome} (devia cair em ${m.espera.join(", ")}; caiu em ${ids.join(", ") || "nenhum"})`,
          );
      } finally {
        mutanteLigado = "";
      }
    }
    assert.deepEqual(sobreviventes, [], "mutantes que sobreviveram");
  });

  await P.executar(TITULO);
  await C().end();
  anexarAoSummary(
    TITULO,
    `${CENARIOS.length} cenarios de comportamento, 6 de migration, 1 de concorrencia e ${Object.keys(MUTANTES).length} mutantes mortos.`,
  );
}

main().catch((e) => P.falhar("ERRO", e.stack || String(e)));
