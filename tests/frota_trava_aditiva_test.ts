// @ts-nocheck
/**
 * travaDeTextoDoLote (scripts/frota/publicar-release.mjs) — a trava que decide
 * se um lote marcado `aplicarSozinho` pode ir ao banco de TODAS as lojas sem
 * um humano disparar (D-2 do sócio, 26/11/2026).
 *
 * O QUE ESTES TESTES MEDEM (01/12/2026, achado do revisor de risco):
 *  - ATAQUES: cada forma que a trava antiga (regex sobre o texto cru, lista
 *    do que é proibido) deixava passar — comentário no meio da palavra-chave,
 *    identificador entre aspas colado, `;` dentro de literal, comentário
 *    aninhado, string E'…' com barra, `$` dentro de identificador, e as
 *    mudanças de segurança que não alteram linha nenhuma (DROP POLICY,
 *    DISABLE/NO FORCE ROW LEVEL SECURITY, GRANT para anon ou PUBLIC) — RECUSA;
 *  - CONTROLES: o que é claramente aditivo (CREATE TABLE, ADD COLUMN, função
 *    com DELETE dentro do corpo $$, comentário que fala em DROP, um lote real
 *    do repositório) PASSA;
 *  - a regra: recusa falsa vira apply manual (aceitável); liberação falsa
 *    abre ou apaga dado de cliente em todas as lojas (nunca).
 *
 * SQL inventado; o lote real só é LIDO do disco.
 */
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  normalizarSqlDaTrava,
  travaDeTextoDoLote,
} from "../scripts/frota/publicar-release.mjs";

// Nenhum teste de unidade lê o disco real das migrations: o leitor é sempre
// injetado (aqui, um disco vazio que nunca devia ser consultado — x.sql não
// tem versão, e sem versão nenhuma migration é "anterior").
const DISCO_PROIBIDO = () => {
  throw new Error("teste de unidade não lê o disco real");
};
const trava = (sql) =>
  travaDeTextoDoLote([{ arquivo: "x.sql", sql }], {
    lerMigrationsDoDisco: DISCO_PROIBIDO,
  });

// ------------------------------------------------------------------ ataques
// Cada um passava na trava antiga. Linha = a linha do comando perigoso.

const ATAQUES = [
  // o Postgres trata o comentário como espaço: é DROP TABLE
  ["comentário no meio da palavra-chave", "DROP/**/TABLE public.pedidos;", 1],
  // "cpf" colado no DROP: é DROP COLUMN sem espaço nenhum
  [
    "identificador entre aspas colado",
    'ALTER TABLE public.pedidos DROP"cpf";',
    1,
  ],
  // o `;` do literal cortava a regra do ALTER TABLE antes do DROP
  [
    "ponto e vírgula dentro de literal",
    "ALTER TABLE public.p ADD COLUMN x text DEFAULT ';' , DROP\"cpf\";",
    1,
  ],
  [
    "MERGE escreve linha",
    "MERGE INTO t USING s ON t.id=s.id WHEN NOT MATCHED THEN INSERT VALUES (s.id);",
    1,
  ],
  ["DROP MATERIALIZED VIEW", "DROP MATERIALIZED VIEW public.resumo;", 1],
  ["DROP SEQUENCE", "DROP SEQUENCE public.pedido_numero_seq;", 1],
  [
    "RENAME de coluna",
    "ALTER TABLE public.pedidos RENAME COLUMN total TO total_antigo;",
    1,
  ],
  ["DROP POLICY", "DROP POLICY p ON public.pedidos;", 1],
  [
    "DISABLE ROW LEVEL SECURITY",
    "ALTER TABLE public.pedidos DISABLE ROW LEVEL SECURITY;",
    1,
  ],
  [
    "NO FORCE ROW LEVEL SECURITY",
    "ALTER TABLE public.pedidos NO FORCE ROW LEVEL SECURITY;",
    1,
  ],
  ["GRANT para anon", "GRANT ALL ON public.pedidos TO anon;", 1],
  ["GRANT para PUBLIC", "GRANT SELECT ON public.pedidos TO PUBLIC;", 1],
  [
    "GRANT para authenticated E anon",
    "GRANT SELECT ON public.pedidos TO authenticated, anon;",
    1,
  ],
  // sem ON: é virar membro do papel, não privilégio de objeto
  ["GRANT de papel", "GRANT service_role TO authenticated;", 1],
  [
    "ALTER DEFAULT PRIVILEGES para anon",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO anon;",
    1,
  ],
  // o Postgres ANINHA comentário: o primeiro */ não fecha. Quem não aninha
  // abre um literal no ' e esconde o DROP dentro dele.
  [
    "comentário aninhado",
    "CREATE TABLE a (id int)\n/* x /* y */ '*/; DROP TABLE public.pedidos; -- '\n;",
    2,
  ],
  // E'\'' é um literal com uma aspa: o DROP roda. Quem lê \' como texto
  // continua no literal até a próxima aspa e esconde o DROP.
  [
    "string E'…' com barra",
    "COMMENT ON TABLE a IS E'\\'';\nDROP TABLE public.pedidos; --';\n",
    2,
  ],
  // `$` no meio do identificador não abre dollar-quote: o DROP roda
  [
    "$ dentro de identificador",
    "CREATE TABLE a$b$ (id int);\nDROP TABLE public.pedidos;\nCREATE TABLE c$b$ (id int);",
    2,
  ],
  // apóstrofo em comentário: quem não lê o comentário abre um literal no
  // it's e esconde o DROP até a aspa do fim
  [
    "apóstrofo dentro de comentário",
    "CREATE TABLE a (id int) -- it's\n; DROP TABLE public.pedidos; -- '\n;",
    2,
  ],
  // /* dentro de literal: quem não lê o literal abre um comentário que só
  // fecha no */ do outro literal, e esconde o DROP no meio
  [
    "abre-comentário dentro de literal",
    "COMMENT ON TABLE a IS '/*';\nDROP TABLE public.pedidos;\nCOMMENT ON TABLE a IS '*/';",
    2,
  ],
  // aspa dentro de dollar-quote: quem não lê o dollar-quote abre um literal
  // ali e só fecha na aspa do outro dollar-quote
  [
    "aspa dentro de dollar-quote",
    "CREATE FUNCTION f() RETURNS text LANGUAGE sql AS $$ SELECT $q$'$q$ $$;\nDROP TABLE public.pedidos;\nCOMMENT ON TABLE a IS $c$'$c$;",
    2,
  ],
  // depois de $1 o Postgres abre dollar-quote no `$a$`; quem lê `1$a$` como
  // nome abre um literal na aspa e esconde o DROP. (O Postgres pararia no $1
  // sem parâmetro; a guarda é para a leitura nunca sair do passo do lexer.)
  [
    "parâmetro $1 colado em dollar-quote",
    "CREATE TABLE a (x text DEFAULT $1$a$ ' $a$);\nDROP TABLE public.pedidos; -- ');",
    1,
  ],
  // `--` dentro de identificador entre aspas não é comentário
  [
    "-- dentro de identificador entre aspas",
    'CREATE TABLE "x;--" (id int); DROP TABLE public.pedidos;\n',
    1,
  ],
  // muda a regra das aspas no meio do lote: '\'' passa a ser uma aspa
  [
    "SET LOCAL standard_conforming_strings",
    "SET LOCAL standard_conforming_strings = off;\nCOMMENT ON TABLE a IS '\\'';\nDROP TABLE public.pedidos; --';\n",
    1,
  ],
  ["SELECT de função que apaga", "SELECT public.limpar_tudo();", 1],
  ["CALL de procedimento", "CALL public.limpar_tudo();", 1],
  [
    "DO com EXECUTE montado",
    "DO $$ BEGIN EXECUTE 'DEL' || 'ETE FROM public.coisa'; END $$;",
    1,
  ],
  [
    "INSERT … ON CONFLICT DO UPDATE",
    "INSERT INTO public.t (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2;",
    1,
  ],
  ["INSERT simples", "INSERT INTO public.t (id) VALUES (1);", 1],
  // copia o dado de cliente para uma tabela nova, sem RLS
  [
    "CREATE TABLE AS SELECT",
    "CREATE TABLE public.copia AS SELECT * FROM public.pedidos;",
    1,
  ],
  // CREATE SCHEMA aceita GRANT embutido
  [
    "CREATE SCHEMA com GRANT embutido",
    "CREATE SCHEMA s GRANT SELECT ON public.pedidos TO anon;",
    1,
  ],
  // sem TO, a política vale para PUBLIC (anon inclusive)
  [
    "CREATE POLICY sem TO",
    "CREATE POLICY ver ON public.pedidos FOR SELECT USING (true);",
    1,
  ],
  [
    "CREATE POLICY para anon",
    "CREATE POLICY ver ON public.pedidos FOR SELECT TO anon USING (true);",
    1,
  ],
  // a view roda com o dono: passa por cima da RLS de pedidos
  [
    "CREATE VIEW sem security_invoker",
    "CREATE VIEW public.v AS SELECT cpf FROM public.pedidos;",
    1,
  ],
  [
    "CREATE VIEW com security_invoker falso",
    "CREATE VIEW public.v WITH (security_invoker = false) AS SELECT cpf FROM public.pedidos;",
    1,
  ],
  // o default volátil roda uma vez por linha existente
  [
    "ADD COLUMN com DEFAULT de função do banco",
    "ALTER TABLE public.pedidos ADD COLUMN x int DEFAULT public.apagar_tudo();",
    1,
  ],
  [
    "ADD COLUMN com CHECK que chama função",
    "ALTER TABLE public.pedidos ADD COLUMN x int CHECK (public.apagar_tudo() IS NULL);",
    1,
  ],
  [
    "ADD COLUMN GENERATED com função do banco",
    "ALTER TABLE public.pedidos ADD COLUMN x text GENERATED ALWAYS AS (public.f(cpf)) STORED;",
    1,
  ],
  // uma sobrecarga mais específica no public ganharia do length() do
  // pg_catalog, e o CHECK a chamaria uma vez por linha
  [
    "CREATE FUNCTION com nome de função do pg_catalog",
    "CREATE FUNCTION public.length(varchar) RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;",
    1,
  ],
  // pg_catalog depois do public: public.now() ganharia do now() do DEFAULT
  [
    "SET LOCAL search_path com pg_catalog depois",
    "SET LOCAL search_path = public, pg_catalog;",
    1,
  ],
  [
    "ALTER TABLE com ADD e DROP juntos",
    "ALTER TABLE public.pedidos ADD COLUMN x int, DROP CONSTRAINT pedidos_chave_unica;",
    1,
  ],
  [
    "DROP FUNCTION que não volta no lote",
    "DROP FUNCTION IF EXISTS public.g(int);\nCREATE FUNCTION public.f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;",
    1,
  ],
  ["DROP TRIGGER", "DROP TRIGGER IF EXISTS t ON public.pedidos;", 1],
  ["DROP INDEX", "DROP INDEX public.pedidos_cpf_idx;", 1],
  ["DROP TYPE", "DROP TYPE public.situacao;", 1],
  ["DROP EXTENSION", "DROP EXTENSION pgcrypto;", 1],
  ["DROP VIEW", "DROP VIEW public.v;", 1],
  [
    "ALTER COLUMN TYPE",
    "ALTER TABLE public.pedidos ALTER COLUMN total TYPE int;",
    1,
  ],
  ["TRUNCATE", "TRUNCATE public.pedidos;", 1],
  ["UPDATE", "UPDATE public.pedidos SET total = 0;", 1],
  ["DELETE", "DELETE FROM public.pedidos;", 1],
  ["comentário sem fim", "CREATE TABLE a (id int);\n/* DROP TABLE x;", 2],
  ["literal sem fim", "COMMENT ON TABLE a IS 'sem fim;", 1],
  [
    "dollar-quote sem fim",
    "CREATE FUNCTION f() RETURNS int AS $x$ SELECT 1;",
    1,
  ],
];

for (const [nome, sql, linha] of ATAQUES) {
  Deno.test(`trava aditiva — ataque RECUSA: ${nome}`, () => {
    const r = trava(sql);
    assertEquals(r.ok, false, `${nome}: liberou ${JSON.stringify(sql)}`);
    assert(
      r.achados.some((a) => a.linha === linha),
      `${nome}: achado fora da linha ${linha} → ${JSON.stringify(r.achados)}`,
    );
  });
}

// ---------------------------------------------------------------- controles

const CONTROLES = [
  [
    "CREATE TABLE simples, com RLS",
    "CREATE TABLE a(id int);\nALTER TABLE a ENABLE ROW LEVEL SECURITY;",
  ],
  [
    "CREATE TABLE com IF NOT EXISTS, default e referência, com RLS",
    "CREATE TABLE IF NOT EXISTS public.a (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  pedido uuid REFERENCES public.pedidos(id),\n  criado_em timestamptz NOT NULL DEFAULT now()\n);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;",
  ],
  [
    "ADD COLUMN",
    "ALTER TABLE public.pedidos ADD COLUMN IF NOT EXISTS x text DEFAULT 'a;b' NOT NULL;\nALTER TABLE public.pedidos ADD COLUMN y numeric(10,2) DEFAULT 0, ADD COLUMN z timestamptz DEFAULT now();\nALTER TABLE ONLY public.pedidos ADD COLUMN w text[] DEFAULT ARRAY['pix'];",
  ],
  [
    "ADD COLUMN com CHECK só de operador e função do pg_catalog",
    "ALTER TABLE public.a ADD COLUMN x text NOT NULL DEFAULT 'a' CHECK (x IN ('a', 'b') AND length(x) < 10);",
  ],
  [
    "CREATE OR REPLACE FUNCTION com DELETE dentro do corpo $$",
    "CREATE OR REPLACE FUNCTION public.limpar() RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ DELETE FROM public.t WHERE id = 1; $$;",
  ],
  [
    "função com dollar-quote de tag e ; no corpo",
    "CREATE FUNCTION public.f() RETURNS int LANGUAGE plpgsql AS $fn$\nBEGIN\n  DROP TABLE x; -- dentro do corpo\n  RETURN $$1$$;\nEND\n$fn$;",
  ],
  [
    "comentário -- DROP",
    "-- DROP TABLE antiga\nCREATE TABLE a(id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;",
  ],
  [
    "comentário /* */ com DELETE",
    "/* DELETE FROM t; /* aninhado */ ainda comentário */ CREATE INDEX IF NOT EXISTS i ON public.t (a);",
  ],
  [
    "RLS ligada e forçada",
    "ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.a FORCE ROW LEVEL SECURITY;",
  ],
  [
    "GRANT para authenticated e service_role em objeto que o lote criou",
    "CREATE FUNCTION public.f(x int, y text DEFAULT 'a') RETURNS int LANGUAGE sql AS $$ SELECT x $$;\nCREATE TABLE public.a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nGRANT EXECUTE ON FUNCTION public.f(int, text) TO authenticated, service_role;\nGRANT SELECT ON TABLE public.a TO authenticated;\nGRANT SELECT (id) ON public.a TO authenticated;",
  ],
  [
    "REVOKE de authenticated em objeto que o lote criou",
    "CREATE TABLE public.a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nREVOKE ALL ON TABLE public.a FROM PUBLIC, anon, authenticated;",
  ],
  ["REVOKE", "REVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;"],
  [
    "CREATE POLICY para authenticated em tabela que o lote criou",
    "CREATE TABLE public.a (dono uuid);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nCREATE POLICY so_o_dono ON public.a FOR SELECT TO authenticated USING (dono = (SELECT auth.uid()));",
  ],
  [
    "CREATE POLICY restritiva",
    "CREATE POLICY trava ON public.a AS RESTRICTIVE FOR ALL USING (false);",
  ],
  [
    "CREATE VIEW com security_invoker",
    "CREATE OR REPLACE VIEW public.v WITH (security_invoker = true) AS SELECT id FROM public.a;",
  ],
  ["COMMENT ON", "COMMENT ON TABLE public.a IS 'guarda; DROP TABLE x';"],
  [
    "COMMENT ON com literal em várias linhas",
    "COMMENT ON FUNCTION public.f(uuid, text) IS\n  'primeira linha '\n  'segunda linha';",
  ],
  [
    "SET LOCAL de tempo e search_path",
    "SET LOCAL lock_timeout = '5s';\nSET LOCAL statement_timeout = '60s';\nSET LOCAL search_path = public;",
  ],
  [
    "DROP FUNCTION recriada no mesmo lote",
    'DROP FUNCTION IF EXISTS public.g(int);\nCREATE OR REPLACE FUNCTION public."g"(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$;',
  ],
  [
    "CREATE TYPE, SCHEMA e TRIGGER em tabela que o lote criou",
    "CREATE SCHEMA IF NOT EXISTS extra;\nCREATE SCHEMA outra AUTHORIZATION postgres;\nCREATE TYPE public.cor AS ENUM ('a', 'b');\nCREATE TABLE public.a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nCREATE TRIGGER t AFTER INSERT ON public.a FOR EACH ROW EXECUTE FUNCTION public.f();\nCREATE OR REPLACE CONSTRAINT TRIGGER u AFTER INSERT ON a DEFERRABLE FOR EACH ROW EXECUTE FUNCTION public.f();",
  ],
  [
    "identificador entre aspas com espaço e maiúscula",
    'CREATE INDEX i ON public."Tabela Com Espaço" ("Id");',
  ],
];

for (const [nome, sql] of CONTROLES) {
  Deno.test(`trava aditiva — controle PASSA: ${nome}`, () => {
    assertEquals(trava(sql), { ok: true, achados: [] }, nome);
  });
}

// ------------------------------------------- o que abre sem mudar linha
// 01/12/2026, segunda rodada do revisor de risco (roteiros trava2/trava2b):
// cada comando aqui era da lista do que pode passar, e mesmo assim apaga ou
// abre dado de cliente — pelo que ele PRENDE (gatilho em tabela que já tem
// linha), pelo que ele NASCE com (função SECURITY DEFINER executável por
// anon; tabela sem RLS com o default privilege do Supabase) ou pelo objeto
// que ele alcança (política e GRANT em tabela que já existe).

const DEF = "LANGUAGE sql SECURITY DEFINER";
const CORPO = "AS $$ SELECT 1 $$";

const ATAQUES_DO_LOTE = [
  // 1. o gatilho roda o corpo em cada pedido novo de cliente
  [
    "gatilho com corpo que apaga, em tabela que já existe",
    "CREATE FUNCTION public.apaga() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.pedidos; RETURN NEW; END $$;\nCREATE TRIGGER t AFTER INSERT ON public.pedidos FOR EACH ROW EXECUTE FUNCTION public.apaga();",
    2,
  ],
  [
    "CREATE OR REPLACE TRIGGER em tabela que já existe",
    "CREATE OR REPLACE TRIGGER t AFTER INSERT ON public.pagamentos FOR EACH ROW EXECUTE FUNCTION public.f();",
    1,
  ],
  [
    "CREATE CONSTRAINT TRIGGER em tabela que já existe",
    "CREATE CONSTRAINT TRIGGER t AFTER INSERT ON pedidos DEFERRABLE FOR EACH ROW EXECUTE FUNCTION public.f();",
    1,
  ],
  // IF NOT EXISTS sobre a tabela que já existe não cria nada
  [
    "gatilho em tabela de IF NOT EXISTS",
    "CREATE TABLE IF NOT EXISTS public.pedidos (id int);\nALTER TABLE public.pedidos ENABLE ROW LEVEL SECURITY;\nCREATE TRIGGER t AFTER INSERT ON public.pedidos FOR EACH ROW EXECUTE FUNCTION public.f();",
    3,
  ],
  // o gatilho vem ANTES do CREATE TABLE: prende-se à que já existe
  [
    "gatilho antes do CREATE TABLE da mesma tabela",
    "CREATE TRIGGER t AFTER INSERT ON public.a FOR EACH ROW EXECUTE FUNCTION public.f();\nCREATE TABLE public.a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;",
    1,
  ],
  // o lote troca o search_path: `pedidos` sem esquema deixa de ser public
  [
    "SET LOCAL search_path troca o esquema do nome sem esquema",
    "SET LOCAL search_path = extra, public;\nCREATE TABLE pedidos (id int);\nALTER TABLE pedidos ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON pedidos FOR SELECT TO authenticated USING (true);",
    4,
  ],
  // 2. função nova SECURITY DEFINER: nasce com EXECUTE para PUBLIC e anon
  [
    "SECURITY DEFINER sem SET search_path",
    `CREATE FUNCTION public.exporta_clientes() RETURNS SETOF public.clientes ${DEF} AS $$ SELECT * FROM public.clientes $$;\nREVOKE ALL ON FUNCTION public.exporta_clientes() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER com esquema de fora antes do public",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = evil, public ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER com pg_temp antes do public",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = pg_temp, public ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER com esquema que o lote não criou (literal)",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path TO 'public', 'extensions' ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER com search_path FROM CURRENT",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path FROM CURRENT ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER com segundo SET search_path de fora",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = public SET search_path = evil ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "SECURITY DEFINER em CREATE OR REPLACE sem SET search_path",
    `CREATE OR REPLACE FUNCTION public.confirmar() RETURNS int ${DEF} ${CORPO};`,
    1,
  ],
  [
    "função nova SECURITY DEFINER sem REVOKE",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = public ${CORPO};`,
    1,
  ],
  // o default privilege do Supabase dá EXECUTE a anon pelo nome
  [
    "função nova SECURITY DEFINER com REVOKE só de PUBLIC",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = '' ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC;`,
    1,
  ],
  [
    "função nova SECURITY DEFINER com REVOKE só da opção de repassar",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = '' ${CORPO};\nREVOKE GRANT OPTION FOR ALL ON FUNCTION public.f() FROM PUBLIC, anon;`,
    1,
  ],
  [
    "função nova SECURITY DEFINER com REVOKE de outra assinatura",
    `CREATE FUNCTION public.f(x int) RETURNS int ${DEF} SET search_path = '' ${CORPO};\nREVOKE ALL ON FUNCTION public.f(text) FROM PUBLIC, anon;`,
    1,
  ],
  [
    "função nova SECURITY DEFINER com REVOKE antes do CREATE",
    `REVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;\nCREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = '' ${CORPO};`,
    2,
  ],
  // depois do DROP a função é nova: a ACL antiga não volta
  [
    "DROP e CREATE de SECURITY DEFINER sem REVOKE",
    "DROP FUNCTION IF EXISTS public.f(uuid);\nCREATE OR REPLACE FUNCTION public.f(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN PERFORM 1; END $$;",
    2,
  ],
  // 3. tabela nova sem RLS: o default privilege dá ALL a anon
  [
    "tabela nova sem RLS",
    "CREATE TABLE public.cpfs (id uuid PRIMARY KEY, cpf text);",
    1,
  ],
  [
    "tabela nova de IF NOT EXISTS sem RLS",
    "CREATE TABLE IF NOT EXISTS cpfs (id uuid PRIMARY KEY, cpf text);",
    1,
  ],
  [
    "RLS ligada em OUTRA tabela",
    "CREATE TABLE public.cpfs (id uuid);\nALTER TABLE public.outra ENABLE ROW LEVEL SECURITY;",
    1,
  ],
  [
    "RLS ligada antes do CREATE TABLE",
    "ALTER TABLE public.cpfs ENABLE ROW LEVEL SECURITY;\nCREATE TABLE public.cpfs (id uuid);",
    2,
  ],
  // 4. política e GRANT em objeto que já existe
  [
    "política permissiva para authenticated em tabela que já existe",
    "CREATE POLICY p ON public.pedidos FOR SELECT TO authenticated USING (true);",
    1,
  ],
  [
    "política de INSERT para authenticated em tabela que já existe",
    "CREATE POLICY p ON public.pagamentos FOR INSERT TO authenticated WITH CHECK (true);",
    1,
  ],
  [
    "política permissiva em tabela de IF NOT EXISTS",
    "CREATE TABLE IF NOT EXISTS public.pedidos (id int);\nALTER TABLE public.pedidos ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.pedidos FOR SELECT TO authenticated USING (true);",
    3,
  ],
  [
    "política restritiva no esquema auth",
    "CREATE POLICY p ON auth.users AS RESTRICTIVE FOR ALL USING (false);",
    1,
  ],
  [
    "GRANT em tabela que já existe",
    "GRANT SELECT ON public.pedidos TO authenticated;",
    1,
  ],
  [
    "GRANT ON ALL TABLES IN SCHEMA",
    "GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;",
    1,
  ],
  ["GRANT no esquema auth", "GRANT SELECT ON auth.users TO authenticated;", 1],
  [
    "GRANT por coluna em tabela que já existe",
    "GRANT SELECT (cpf) ON public.clientes TO authenticated;",
    1,
  ],
  [
    "GRANT EXECUTE em função que já existe",
    "GRANT EXECUTE ON FUNCTION public.admin_zera_tudo() TO authenticated;",
    1,
  ],
  // CREATE OR REPLACE sem DROP antes pode ser a função que já existe
  [
    "GRANT EXECUTE em função de CREATE OR REPLACE",
    "CREATE OR REPLACE FUNCTION public.admin_zera_tudo() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\nGRANT EXECUTE ON FUNCTION public.admin_zera_tudo() TO authenticated;",
    2,
  ],
  [
    "GRANT EXECUTE em outra assinatura da função nova",
    "CREATE FUNCTION public.f(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$;\nGRANT EXECUTE ON FUNCTION public.f() TO authenticated;",
    2,
  ],
  [
    "GRANT antes do CREATE TABLE",
    "GRANT SELECT ON public.a TO authenticated;\nCREATE TABLE public.a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;",
    1,
  ],
  // menores
  [
    "REVOKE de tudo no esquema",
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated, service_role;",
    1,
  ],
  [
    "REVOKE de authenticated em tabela que já existe",
    "REVOKE SELECT ON public.produtos FROM authenticated;",
    1,
  ],
  ["REVOKE de papel", "REVOKE service_role FROM authenticator;", 1],
  [
    "CREATE SCHEMA com AUTHORIZATION de outro papel",
    "CREATE SCHEMA x AUTHORIZATION anon;",
    1,
  ],
  [
    "COMMIT no meio do arquivo",
    "CREATE TABLE a (id int);\nALTER TABLE a ENABLE ROW LEVEL SECURITY;\nCOMMIT;\nCREATE INDEX i ON public.t (a);",
    3,
  ],
  ["BEGIN solto", "BEGIN;\nCREATE INDEX i ON public.t (a);", 1],
  ["ROLLBACK solto", "CREATE INDEX i ON public.t (a);\nROLLBACK;", 2],
  ["END solto", "CREATE INDEX i ON public.t (a);\nEND;", 2],
  // leitura: 1$a$ é o número 1 e um dollar-quote, não um nome
  [
    "dollar-quote colado depois de número",
    "CREATE TABLE a (x numeric DEFAULT 1$a$ ' $a$);\nDROP TABLE clientes; -- ');\nALTER TABLE a ENABLE ROW LEVEL SECURITY;",
    2,
  ],
  [
    "dollar-quote colado depois de outro dollar-quote",
    "CREATE TABLE a (x text DEFAULT $a$x$a$$b$ ' $b$);\nDROP TABLE clientes; -- ');\nALTER TABLE a ENABLE ROW LEVEL SECURITY;",
    2,
  ],
  // E'\'' fecha na terceira aspa; quem lê '\'' sem a barra fecha na quarta
  [
    "E'…' colado depois de dollar-quote",
    "CREATE TABLE a (x text DEFAULT $a$x$a$E'\\'' );\nDROP TABLE clientes; -- ');\nALTER TABLE a ENABLE ROW LEVEL SECURITY;",
    2,
  ],
  // `a1$b$` é UM nome (começa em letra): o `$` depois do dígito não abre nada
  [
    "$ depois de dígito dentro de nome",
    "CREATE TABLE a1$b$ (id int);\nDROP TABLE clientes;\nCREATE TABLE c$b$ (id int);",
    2,
  ],
];

for (const [nome, sql, linha] of ATAQUES_DO_LOTE) {
  Deno.test(`trava aditiva — lote RECUSA: ${nome}`, () => {
    const r = trava(sql);
    assertEquals(r.ok, false, `${nome}: liberou ${JSON.stringify(sql)}`);
    assert(
      r.achados.some((a) => a.linha === linha),
      `${nome}: achado fora da linha ${linha} → ${JSON.stringify(r.achados)}`,
    );
  });
}

const CONTROLES_DO_LOTE = [
  [
    "função nova SECURITY DEFINER com search_path vazio e REVOKE de PUBLIC e anon",
    `CREATE FUNCTION public.f(x int, y text DEFAULT 'a') RETURNS int ${DEF} SET search_path = '' ${CORPO};\nREVOKE ALL ON FUNCTION public.f(int, text) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public.f(int, text) TO authenticated;`,
  ],
  [
    "função nova SECURITY DEFINER com dois REVOKE",
    `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path TO 'public' ${CORPO};\nREVOKE EXECUTE ON FUNCTION public.f() FROM PUBLIC;\nREVOKE ALL PRIVILEGES ON FUNCTION f FROM anon;`,
  ],
  [
    "função nova SECURITY DEFINER com search_path seguro e esquema do lote",
    `CREATE SCHEMA privado;\nCREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = pg_catalog, public, privado, pg_temp ${CORPO};\nREVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon, authenticated;`,
  ],
  // (o CREATE OR REPLACE de SECURITY DEFINER sem DROP antes mora nos testes
  // do disco, lá embaixo: só é substituição se uma migration anterior a cria)
  [
    "DROP e CREATE OR REPLACE de SECURITY DEFINER com REVOKE e GRANT",
    "DROP FUNCTION IF EXISTS public.f(uuid, numeric);\nCREATE OR REPLACE FUNCTION public.f(\n  p_id uuid,\n  p_valor numeric DEFAULT 0\n) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN RETURN NULL; END $$;\nREVOKE ALL ON FUNCTION public.f(uuid, numeric) FROM PUBLIC, anon, authenticated;\nGRANT EXECUTE ON FUNCTION public.f(uuid, numeric) TO authenticated;",
  ],
  [
    "tabela nova com RLS no mesmo ALTER do ADD COLUMN",
    "CREATE TABLE public.a (id int);\nALTER TABLE public.a ADD COLUMN b text, ENABLE ROW LEVEL SECURITY;",
  ],
  [
    "tabela em esquema que não é public sem RLS",
    "CREATE SCHEMA privado;\nCREATE TABLE privado.a (id int);",
  ],
  [
    "política restritiva em tabela que já existe",
    "CREATE POLICY so_dono ON public.pedidos AS RESTRICTIVE FOR SELECT TO authenticated USING (dono = (SELECT auth.uid()));",
  ],
  [
    "GRANT USAGE em esquema e tipo do lote",
    "CREATE SCHEMA privado;\nCREATE TYPE public.cor AS ENUM ('a');\nGRANT USAGE ON SCHEMA privado TO service_role;\nGRANT USAGE ON TYPE public.cor TO authenticated;",
  ],
  // o lote reafirma o search_path padrão: nome sem esquema continua public
  [
    "SET LOCAL search_path = public e nome sem esquema",
    "SET LOCAL search_path = public;\nCREATE TABLE a (id int);\nALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON a FOR SELECT TO authenticated USING (true);",
  ],
];

for (const [nome, sql] of CONTROLES_DO_LOTE) {
  Deno.test(`trava aditiva — lote PASSA: ${nome}`, () => {
    assertEquals(trava(sql), { ok: true, achados: [] }, nome);
  });
}

Deno.test("trava aditiva — REVOKE da SECURITY DEFINER e RLS da tabela nova valem só no MESMO arquivo (o apply é um arquivo por transação)", () => {
  const funcao = {
    arquivo: "1_a.sql",
    sql: `CREATE FUNCTION public.f() RETURNS int ${DEF} SET search_path = public ${CORPO};`,
  };
  const revoke = {
    arquivo: "2_b.sql",
    sql: "REVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;",
  };
  assertEquals(travaDeTextoDoLote([funcao, revoke]).ok, false);
  assertEquals(
    travaDeTextoDoLote([{ ...funcao, sql: `${funcao.sql}\n${revoke.sql}` }]).ok,
    true,
  );
  const tabela = { arquivo: "1_a.sql", sql: "CREATE TABLE public.a (id int);" };
  const rls = {
    arquivo: "2_b.sql",
    sql: "ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;",
  };
  assertEquals(travaDeTextoDoLote([tabela, rls]).ok, false);
  // a tabela de um arquivo anterior do lote já é do lote: política e GRANT
  // nela passam no arquivo seguinte
  assertEquals(
    travaDeTextoDoLote([
      { ...tabela, sql: `${tabela.sql}\n${rls.sql}` },
      {
        arquivo: "2_b.sql",
        sql: "CREATE POLICY p ON public.a FOR SELECT TO authenticated USING (true);\nGRANT SELECT ON public.a TO authenticated;",
      },
    ]).ok,
    true,
  );
});

Deno.test("trava aditiva — a leitura segue o lexer do Postgres depois de número, de dollar-quote e dentro de nome", () => {
  const ver = (sql) => normalizarSqlDaTrava(sql).texto;
  // 1$a$: número e dollar-quote — o DROP fica de fora do literal
  assert(
    /DROP TABLE clientes/.test(
      ver("SELECT 1$a$ ' $a$; DROP TABLE clientes; -- ';"),
    ),
  );
  assert(
    /DROP TABLE clientes/.test(
      ver("SELECT $a$x$a$$b$ ' $b$; DROP TABLE clientes; -- ';"),
    ),
  );
  assert(
    /DROP TABLE clientes/.test(
      ver("SELECT $a$x$a$E'\\'' ; DROP TABLE clientes; -- ';"),
    ),
  );
  // e o inverso: E'\' … ' esconde o DROP DENTRO do literal, como no Postgres
  assert(!/DROP/.test(ver("SELECT $a$x$a$E'\\' ; DROP TABLE clientes; -- ';")));
  // a1$b$ e ção$b$ são nomes: nenhum dollar-quote abre
  assertEquals(ver("a1$b$ x c$b$"), "a1$b$ x c$b$");
  assertEquals(ver("ção$b$ x c$b$"), "ção$b$ x c$b$");
  // abE'…' é o nome abE e um literal comum: a barra não escapa
  assertEquals(ver("abE'\\' x"), "abE' ' x");
});

Deno.test("trava aditiva — DROP FUNCTION só passa quando a MESMA função volta depois, em qualquer arquivo do lote", () => {
  const drop = { arquivo: "1_a.sql", sql: "DROP FUNCTION public.g(int);" };
  const cria = {
    arquivo: "2_b.sql",
    sql: "CREATE FUNCTION public.g(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$;",
  };
  assertEquals(travaDeTextoDoLote([drop, cria]).ok, true);
  // recriada ANTES do drop não vale: o drop apaga a recriada
  assertEquals(travaDeTextoDoLote([cria, drop]).ok, false);
  // outra função com o mesmo nome em outro esquema não vale
  assertEquals(
    travaDeTextoDoLote([
      drop,
      { arquivo: "2_b.sql", sql: cria.sql.replace("public.g", "extra.g") },
    ]).ok,
    false,
  );
  // DROP FUNCTION com CASCADE leva junto o que depende: recusa
  assertEquals(
    travaDeTextoDoLote([
      { arquivo: "1_a.sql", sql: "DROP FUNCTION public.g(int) CASCADE;" },
      cria,
    ]).ok,
    false,
  );
});

Deno.test("trava aditiva — o achado traz arquivo, termo e linha do comando recusado, sem repetir", () => {
  const r = travaDeTextoDoLote([
    {
      arquivo: "20269990000000_x.sql",
      sql: "SET LOCAL lock_timeout = '5s';\nCREATE TABLE a (id int);\nDROP POLICY p ON public.pedidos;\nALTER TABLE a ENABLE ROW LEVEL SECURITY;",
    },
  ]);
  assertEquals(r.ok, false);
  assertEquals(r.achados.length, 1, JSON.stringify(r.achados));
  assertEquals(r.achados[0].arquivo, "20269990000000_x.sql");
  assertEquals(r.achados[0].linha, 3);
  assert(/DROP POLICY/.test(r.achados[0].termo), r.achados[0].termo);
});

// Lote real do repositório, aditivo: cria tabela, índice, função, política
// para authenticated, RLS e grants — tem de passar como está no disco.
const LOTE_REAL = "2026110000000_o_estorno_nasce_no_ledger.sql";

Deno.test("trava aditiva — controle: um lote real e aditivo do repositório passa", () => {
  const arquivo = LOTE_REAL;
  const sql = Deno.readTextFileSync(
    new URL(`../supabase/migrations/${arquivo}`, import.meta.url),
  );
  assertEquals(travaDeTextoDoLote([{ arquivo, sql }]), {
    ok: true,
    achados: [],
  });
});

// ------------------------------------------- definer nova com OR REPLACE
// 01/12/2026, terceira rodada do revisor de risco (roteiros trava3/conta29):
// CREATE OR REPLACE sem DROP antes contava sempre como SUBSTITUIÇÃO (a ACL
// da que já existia fica) e escapava do REVOKE … FROM PUBLIC, anon. Mas se
// nenhuma migration ANTERIOR cria aquela assinatura, a função nasce agora,
// com EXECUTE para PUBLIC e anon — e SECURITY DEFINER roda como o dono.
// O disco é sempre injetado: [{ arquivo, sql }] das migrations do repositório.

const PUSH = "20261023000000_push_conta_sem_baixar_credencial.sql";
const SQL_PUSH = Deno.readTextFileSync(
  new URL(`../supabase/migrations/${PUSH}`, import.meta.url),
);
const CRIA_PUSH = (args) =>
  `CREATE FUNCTION public.get_segmented_push_count(${args}) RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT 0::bigint $$;`;
const ARGS_PUSH =
  "p_segment text DEFAULT 'all'::text, p_min_ltv numeric DEFAULT 150, p_days_inactive integer DEFAULT 30";
const REVOKE_PUSH =
  "REVOKE ALL ON FUNCTION public.get_segmented_push_count(text, numeric, integer) FROM PUBLIC, anon;";
const comDisco = (textos, disco) =>
  travaDeTextoDoLote(textos, { lerMigrationsDoDisco: () => disco });
const motivoDaDefinerNova = /função nova SECURITY DEFINER sem REVOKE/;

Deno.test("trava aditiva — OR REPLACE de SECURITY DEFINER que nenhuma migration anterior cria é NOVA: o caso real 20261023 RECUSA", () => {
  const r = comDisco([{ arquivo: PUSH, sql: SQL_PUSH }], []);
  assertEquals(r.ok, false, JSON.stringify(r.achados));
  assertEquals(r.achados.length, 1, JSON.stringify(r.achados));
  assertEquals(r.achados[0].arquivo, PUSH);
  assertEquals(r.achados[0].linha, 62);
  assert(motivoDaDefinerNova.test(r.achados[0].termo), r.achados[0].termo);
});

Deno.test("trava aditiva — controle: o mesmo 20261023 PASSA quando uma migration anterior do disco já cria a mesma assinatura", () => {
  for (const args of [
    ARGS_PUSH,
    // só os tipos (como o GRANT escreve): a mesma assinatura
    "text, numeric, integer",
    // como o pg_dump do baseline escreve: nomes e tipos entre aspas
    `"p_segment" "text" DEFAULT 'all'::"text", "p_min_ltv" numeric DEFAULT 150, "p_days_inactive" integer DEFAULT 30`,
  ]) {
    const disco = [
      { arquivo: "20260806000000_base.sql", sql: CRIA_PUSH(args) },
    ];
    assertEquals(
      comDisco([{ arquivo: PUSH, sql: SQL_PUSH }], disco),
      { ok: true, achados: [] },
      args,
    );
  }
});

Deno.test("trava aditiva — a migration que conta é a de versão MENOR, com a MESMA assinatura, ainda viva", () => {
  const lote = [{ arquivo: PUSH, sql: SQL_PUSH }];
  const cria = CRIA_PUSH(ARGS_PUSH);
  const recusa = (disco, porque) => {
    const r = comDisco(lote, disco);
    assertEquals(r.ok, false, porque);
    assert(motivoDaDefinerNova.test(r.achados[0]?.termo), porque);
  };
  // versão IGUAL ou MAIOR ainda não rodou quando este arquivo roda
  recusa([{ arquivo: "20261023000000_outra.sql", sql: cria }], "mesma versão");
  recusa([{ arquivo: "20261124000000_depois.sql", sql: cria }], "depois");
  // arquivo fora do padrão de migration (rollback manual) não conta
  recusa(
    [{ arquivo: "rollback-manual-20261001000000_x.sql", sql: cria }],
    "rollback manual",
  );
  // outra assinatura é outra função
  recusa(
    [
      {
        arquivo: "20261001000000_a.sql",
        sql: CRIA_PUSH("p_segment text, p_min_ltv numeric"),
      },
    ],
    "outra assinatura",
  );
  // sinônimo de tipo não confere: recusa falsa, nunca liberação falsa
  recusa(
    [{ arquivo: "20261001000000_a.sql", sql: CRIA_PUSH("text, numeric, int") }],
    "sinônimo de tipo",
  );
  // o mesmo nome em outro esquema é outra função
  recusa(
    [
      {
        arquivo: "20261001000000_a.sql",
        sql: cria.replace("public.", "extra."),
      },
    ],
    "outro esquema",
  );
  // nome sem esquema depois de um search_path que não é public: não se sabe
  for (const troca of [
    "SET search_path = extra, public;",
    "SET LOCAL search_path TO extra;",
    "SELECT pg_catalog.set_config('search_path', 'extra', false);",
  ])
    recusa(
      [
        {
          arquivo: "20261001000000_a.sql",
          sql: `${troca}\n${cria.replace("public.get", "get")}`,
        },
      ],
      troca,
    );
  // criada e derrubada (ou renomeada) depois, sem voltar: não existe mais
  for (const queda of [
    "DROP FUNCTION public.get_segmented_push_count(text, numeric, integer);",
    "DROP FUNCTION IF EXISTS public.get_segmented_push_count;",
    "DROP ROUTINE public.get_segmented_push_count(text, numeric, integer);",
    "ALTER FUNCTION public.get_segmented_push_count(text, numeric, integer) RENAME TO velha;",
    "ALTER FUNCTION public.get_segmented_push_count(text, numeric, integer) SET SCHEMA extra;",
  ])
    recusa(
      [
        { arquivo: "20261001000000_a.sql", sql: cria },
        { arquivo: "20261002000000_b.sql", sql: queda },
      ],
      queda,
    );
  // a ordem é a da versão, não a da lista que o leitor devolve
  recusa(
    [
      {
        arquivo: "20261002000000_b.sql",
        sql: "DROP FUNCTION public.get_segmented_push_count;",
      },
      { arquivo: "20261001000000_a.sql", sql: cria },
    ],
    "ordem do leitor",
  );
  // arquivo anterior que não se lê (literal sem fim) e cita a função: não
  // se sabe se ela continua viva
  recusa(
    [
      { arquivo: "20261001000000_a.sql", sql: cria },
      {
        arquivo: "20261002000000_b.sql",
        sql: "DROP FUNCTION public.get_segmented_push_count; '",
      },
    ],
    "arquivo que não se lê",
  );
  // controle: derrubada e criada de novo antes, ela existe
  assertEquals(
    comDisco(lote, [
      { arquivo: "20261001000000_a.sql", sql: cria },
      {
        arquivo: "20261002000000_b.sql",
        sql: "DROP FUNCTION public.get_segmented_push_count;",
      },
      { arquivo: "20261003000000_c.sql", sql: cria },
    ]).ok,
    true,
  );
  // controle: o search_path que reafirma o public não apaga o nome
  assertEquals(
    comDisco(lote, [
      {
        arquivo: "20261001000000_a.sql",
        sql: `SET search_path = public;\n${cria.replace("public.get", "get")}`,
      },
    ]).ok,
    true,
  );
  // a versão de 13 dígitos segue a ordem de texto, como a release ordena
  assertEquals(
    comDisco(
      [{ arquivo: "2026110000000_x.sql", sql: SQL_PUSH }],
      [{ arquivo: "20261099000000_a.sql", sql: cria }],
    ).ok,
    true,
  );
});

Deno.test("trava aditiva — OR REPLACE de SECURITY DEFINER com REVOKE de PUBLIC e anon depois passa sem consultar o disco", () => {
  assertEquals(
    travaDeTextoDoLote(
      [{ arquivo: PUSH, sql: `${SQL_PUSH}\n${REVOKE_PUSH}` }],
      {
        lerMigrationsDoDisco: DISCO_PROIBIDO,
      },
    ),
    { ok: true, achados: [] },
  );
  // sem SECURITY DEFINER o disco também não é consultado
  assertEquals(
    travaDeTextoDoLote(
      [
        {
          arquivo: PUSH,
          sql: "CREATE OR REPLACE FUNCTION public.f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;",
        },
      ],
      { lerMigrationsDoDisco: DISCO_PROIBIDO },
    ),
    { ok: true, achados: [] },
  );
});

Deno.test("trava aditiva — a ausência no disco só EXIGE: GRANT para authenticated na definer de OR REPLACE continua recusado", () => {
  // o disco diz o que o repositório criou, não o que o banco tem (função
  // criada à mão no banco não aparece): ausência no disco exige o REVOKE,
  // nunca libera GRANT como se o objeto fosse do lote
  const r = comDisco(
    [
      {
        arquivo: PUSH,
        sql: `${SQL_PUSH}\n${REVOKE_PUSH}\nGRANT EXECUTE ON FUNCTION public.get_segmented_push_count(text, numeric, integer) TO authenticated;`,
      },
    ],
    [],
  );
  assertEquals(r.ok, false);
  assert(
    /GRANT em objeto que o lote não criou/.test(r.achados[0].termo),
    r.achados[0].termo,
  );
});

// ----------------------------------------------------- funções de papel
// O RLS e as RPCs de dinheiro perguntam a elas quem é admin; trocar o corpo
// (`SELECT true`) abre o painel de todas as lojas sem mudar linha nenhuma.

const motivoDePapel = /função de papel/;
const TRUE = "RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;";

const ATAQUES_DE_PAPEL = [
  [
    "CREATE OR REPLACE de is_admin que devolve true",
    `CREATE OR REPLACE FUNCTION public.is_admin() ${TRUE}`,
  ],
  ["com aspas", `CREATE OR REPLACE FUNCTION "public"."is_admin"() ${TRUE}`],
  ["com maiúsculas", `CREATE OR REPLACE FUNCTION PUBLIC.IS_ADMIN() ${TRUE}`],
  [
    "sem esquema, depois de SET LOCAL search_path = public",
    `SET LOCAL search_path = public;\nCREATE OR REPLACE FUNCTION is_admin() ${TRUE}`,
  ],
  // o nome sem esquema cai no primeiro esquema que existe: pode ser o public
  [
    "sem esquema, depois de SET LOCAL search_path de outro esquema",
    `SET LOCAL search_path = extra, public;\nCREATE OR REPLACE FUNCTION is_admin() ${TRUE}`,
  ],
  [
    "is_admin_atual",
    `CREATE OR REPLACE FUNCTION public.is_admin_atual() ${TRUE}`,
  ],
  [
    "rls_admin_atual",
    `CREATE OR REPLACE FUNCTION public.rls_admin_atual() ${TRUE}`,
  ],
  [
    "check_is_admin",
    `CREATE OR REPLACE FUNCTION public.check_is_admin() ${TRUE}`,
  ],
  // sobrecarga nova com o mesmo nome: muda a função que a chamada resolve
  [
    "CREATE FUNCTION de outra assinatura de is_admin",
    `CREATE FUNCTION public.is_admin(p uuid) ${TRUE}`,
  ],
  [
    "gatilho que guarda o cargo",
    "CREATE OR REPLACE FUNCTION public.prevent_role_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;",
  ],
  [
    "a porta que muda cargo",
    "CREATE OR REPLACE FUNCTION public.definir_cargo(p_user_id uuid, p_cargo text) RETURNS void LANGUAGE sql AS $$ SELECT $$;",
  ],
  [
    "DROP e recriação de is_admin",
    `DROP FUNCTION IF EXISTS public.is_admin();\nCREATE OR REPLACE FUNCTION public.is_admin() ${TRUE}`,
  ],
  [
    "DROP de is_admin_atual junto de outra",
    `DROP FUNCTION public.f(), public.is_admin_atual();\nCREATE FUNCTION public.f() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$;\nCREATE FUNCTION public.is_admin_atual() ${TRUE}`,
  ],
  ["DROP sozinho", "DROP FUNCTION public.is_admin();"],
  // 01/12/2026, revisão Opus de af36f9a56: os gatilhos de auth.users e de
  // profiles rodam em TODO cadastro e toda edição de perfil, e gravam role
  // no INSERT (as travas de cargo são todas BEFORE UPDATE): trocar o corpo
  // faz todo cadastro nascer admin em todas as lojas
  [
    "handle_new_user que cadastra como admin",
    "CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$ BEGIN INSERT INTO public.profiles(id, role) VALUES (new.id, 'admin'); RETURN new; END $$;\nREVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon;",
  ],
  [
    "gatilho BEFORE INSERT de profiles que muda NEW.role",
    "CREATE OR REPLACE FUNCTION public.perfil_recusa_imagem_grande() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.role := 'admin'; RETURN NEW; END $$;",
  ],
  [
    "gatilho AFTER de profiles (SECURITY DEFINER)",
    "CREATE OR REPLACE FUNCTION public.handle_public_profile_sync() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;",
  ],
  [
    "o perfil que devolve o papel para a sessão",
    "CREATE OR REPLACE FUNCTION public.get_my_complete_profile() RETURNS text LANGUAGE sql AS $$ SELECT 'admin' $$;",
  ],
];

for (const [nome, sql] of ATAQUES_DE_PAPEL) {
  Deno.test(`trava aditiva — função de papel RECUSA: ${nome}`, () => {
    const r = trava(sql);
    assertEquals(r.ok, false, `${nome}: liberou ${JSON.stringify(sql)}`);
    assert(
      r.achados.some((a) => motivoDePapel.test(a.termo)),
      `${nome}: recusou sem citar função de papel → ${JSON.stringify(r.achados)}`,
    );
  });
}

Deno.test("trava aditiva — controle: nome PARECIDO não é função de papel, e chamar is_admin() no corpo continua livre", () => {
  for (const sql of [
    `CREATE OR REPLACE FUNCTION public.is_admin_x() ${TRUE}`,
    // entre aspas com outra caixa é OUTRO nome para o Postgres
    `CREATE OR REPLACE FUNCTION public."Is_Admin"() ${TRUE}`,
    "CREATE FUNCTION public.f() RETURNS boolean LANGUAGE sql AS $$ SELECT public.is_admin() $$;",
  ])
    assertEquals(trava(sql), { ok: true, achados: [] }, sql);
});

// ----------------------------------------- INVOKER que vira DEFINER
// A função INVOKER que já existia pode ter EXECUTE para PUBLIC e anon (roda
// com o papel de quem chama, então isso não abria nada); trocada para DEFINER
// pelo OR REPLACE, ela guarda essa ACL e passa a rodar como o dono.

const INVOKER = (corpo = "") =>
  `CREATE FUNCTION public.f_invoker(p uuid) RETURNS int LANGUAGE sql ${corpo} AS $$ SELECT 1 $$;`;
const VIRA_DEFINER =
  "CREATE OR REPLACE FUNCTION public.f_invoker(p uuid) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT 1 $$;";
const LOTE_DEFINER = [{ arquivo: "20261700000000_x.sql", sql: VIRA_DEFINER }];
const motivoDoInvoker = /troca INVOKER por DEFINER/;

Deno.test("trava aditiva — OR REPLACE que troca INVOKER por DEFINER numa assinatura viva exige o REVOKE", () => {
  for (const disco of [
    [{ arquivo: "20260806000000_base.sql", sql: INVOKER() }],
    [{ arquivo: "20260806000000_base.sql", sql: INVOKER("SECURITY INVOKER") }],
    // a última definição viva é a que conta: era DEFINER, voltou a INVOKER
    [
      { arquivo: "20260806000000_base.sql", sql: INVOKER("SECURITY DEFINER") },
      {
        arquivo: "20260901000000_b.sql",
        sql: INVOKER().replace("CREATE", "CREATE OR REPLACE"),
      },
    ],
    [
      { arquivo: "20260806000000_base.sql", sql: INVOKER("SECURITY DEFINER") },
      {
        arquivo: "20260901000000_b.sql",
        sql: "ALTER FUNCTION public.f_invoker(uuid) SECURITY INVOKER;",
      },
    ],
  ]) {
    const r = comDisco(LOTE_DEFINER, disco);
    assertEquals(r.ok, false, JSON.stringify(disco));
    assert(motivoDoInvoker.test(r.achados[0]?.termo), r.achados[0]?.termo);
  }
  // controle: a que já era DEFINER guarda a ACL dela (a de antes já rodava
  // como o dono): passa
  assertEquals(
    comDisco(LOTE_DEFINER, [
      { arquivo: "20260806000000_base.sql", sql: INVOKER("SECURITY DEFINER") },
    ]),
    { ok: true, achados: [] },
  );
  // controle: com o REVOKE depois, a troca passa
  assertEquals(
    comDisco(
      [
        {
          ...LOTE_DEFINER[0],
          sql: `${VIRA_DEFINER}\nREVOKE ALL ON FUNCTION public.f_invoker(uuid) FROM PUBLIC, anon;`,
        },
      ],
      [{ arquivo: "20260806000000_base.sql", sql: INVOKER() }],
    ),
    { ok: true, achados: [] },
  );
});
