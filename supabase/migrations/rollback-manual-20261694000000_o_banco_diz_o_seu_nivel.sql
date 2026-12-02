-- ============================================================================
-- Rollback manual - o banco diz o seu nivel (20261694000000)
-- ============================================================================
-- Tira a UNICA funcao que a 20261694000000 criou (DROP FUNCTION IF EXISTS so dela): public.nivel_do_banco() (md5
-- b1cf02500925da0fcc8b859a85b91b33). Nenhuma funcao existente foi mudada por ela, entao nao ha corpo antigo a devolver.
--
-- NAO APAGA NENHUMA LINHA e nao toca o ledger supabase_migrations.schema_migrations (quem apaga a linha da versao e' o aplicador, na
-- mesma transacao; ver abaixo).
--
-- COM ELE A LEITURA SOME: quem chamar nivel_do_banco() recebe PGRST202/42883. Hoje ninguem chama (nem o front, nem as edges, nem outra
-- funcao SQL). Quando o porteiro da valvula de nivel (lote Q) existir, DESLIGUE a valvula ANTES deste rollback: com ela ligada e a
-- funcao ausente o porteiro trata a falha como "como hoje" (nada quebra), mas a protecao some sem aviso.
--
-- PRE-VOO: recusa (B1_BASELINE_DIVERGENT) se nivel_do_banco existir com outro corpo ou com sobrecarga (nao e desta). Repetir o
-- rollback e no-op. O pos-voo recusa se a funcao ficou.
--
-- Executar pelo aplicar-migrations.yml (apaga o registro do ledger na mesma transacao). Sem BEGIN/COMMIT de nivel superior neste
-- arquivo - regra da casa.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261694$
DECLARE
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco') > 1
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco') = 1
        AND to_regprocedure('public.nivel_do_banco()') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: nivel_do_banco existe com outra assinatura ou com sobrecarga (nao e desta); revise antes de desfazer.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = to_regprocedure('public.nivel_do_banco()');
  IF v_hash IS NOT NULL AND v_hash IS DISTINCT FROM 'b1cf02500925da0fcc8b859a85b91b33' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.nivel_do_banco() (hash %) nao e o corpo da 20261694000000; revise antes de desfazer.', v_hash;
  END IF;
END $preflight_rollback_20261694$;

DROP FUNCTION IF EXISTS public.nivel_do_banco();

DO $posvoo_rollback_20261694$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname = 'nivel_do_banco') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: nivel_do_banco ficou depois do rollback da 20261694000000.';
  END IF;
END $posvoo_rollback_20261694$;

NOTIFY pgrst, 'reload schema';
