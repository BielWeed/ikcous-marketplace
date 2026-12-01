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
import { travaDeTextoDoLote } from "../scripts/frota/publicar-release.mjs";

const trava = (sql) => travaDeTextoDoLote([{ arquivo: "x.sql", sql }]);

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
  ["CREATE TABLE simples", "CREATE TABLE a(id int);"],
  [
    "CREATE TABLE com IF NOT EXISTS, default e referência",
    "CREATE TABLE IF NOT EXISTS public.a (\n  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),\n  pedido uuid REFERENCES public.pedidos(id),\n  criado_em timestamptz NOT NULL DEFAULT now()\n);",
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
  ["comentário -- DROP", "-- DROP TABLE antiga\nCREATE TABLE a(id int);"],
  [
    "comentário /* */ com DELETE",
    "/* DELETE FROM t; /* aninhado */ ainda comentário */ CREATE INDEX IF NOT EXISTS i ON public.t (a);",
  ],
  [
    "RLS ligada e forçada",
    "ALTER TABLE public.a ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.a FORCE ROW LEVEL SECURITY;",
  ],
  [
    "GRANT para authenticated e service_role",
    "GRANT EXECUTE ON FUNCTION public.f(int, text) TO authenticated, service_role;\nGRANT SELECT ON TABLE public.a TO authenticated;",
  ],
  ["REVOKE", "REVOKE ALL ON FUNCTION public.f() FROM PUBLIC, anon;"],
  [
    "CREATE POLICY para authenticated",
    "CREATE POLICY so_o_dono ON public.a FOR SELECT TO authenticated USING (dono = (SELECT auth.uid()));",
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
    "SET LOCAL de tempo e search_path, BEGIN e COMMIT",
    "BEGIN;\nSET LOCAL lock_timeout = '5s';\nSET LOCAL statement_timeout = '60s';\nSET LOCAL search_path = public;\nCOMMIT;",
  ],
  [
    "DROP FUNCTION recriada no mesmo lote",
    'DROP FUNCTION IF EXISTS public.g(int);\nCREATE OR REPLACE FUNCTION public."g"(x int) RETURNS int LANGUAGE sql AS $$ SELECT x $$;',
  ],
  [
    "CREATE TYPE, SCHEMA e TRIGGER",
    "CREATE SCHEMA IF NOT EXISTS extra;\nCREATE TYPE public.cor AS ENUM ('a', 'b');\nCREATE TRIGGER t AFTER INSERT ON public.a FOR EACH ROW EXECUTE FUNCTION public.f();",
  ],
  [
    "identificador entre aspas com espaço e maiúscula",
    'CREATE TABLE public."Tabela Com Espaço" ("Id" int);',
  ],
];

for (const [nome, sql] of CONTROLES) {
  Deno.test(`trava aditiva — controle PASSA: ${nome}`, () => {
    assertEquals(trava(sql), { ok: true, achados: [] }, nome);
  });
}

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
      sql: "BEGIN;\nCREATE TABLE a (id int);\nDROP POLICY p ON public.pedidos;\nCOMMIT;",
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
