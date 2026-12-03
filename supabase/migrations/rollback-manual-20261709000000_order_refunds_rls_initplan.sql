-- ============================================================================
-- Rollback manual da 20261709000000 (encapsula auth.uid() em (SELECT auth.uid())
-- na policy RLS order_refunds_cliente_le — T48-01).
-- Restaura exatamente a expressao viva anterior da 2026110000000
-- (`user_id = auth.uid()`) via `ALTER POLICY` (sem `DROP POLICY`, preservando
-- nome, comando SELECT, permissividade e papel `authenticated`), e nada mais.
--
-- DADOS: nenhuma linha e lida para fora, escrita ou apagada.
-- `order_refunds_admin_all`, privilegios e demais objetos permanecem intactos.
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): aceita apenas a expressao final
-- da 20261709000000 (para desfazer) OU a expressao anterior da 2026110000000
-- (rollback 2x idempotente). Qualquer outro estado aborta sem alterar nada.
--
-- LOCK: `ALTER POLICY` pega `ACCESS EXCLUSIVE` instantaneo apenas no catalogo
-- `pg_policy` de `public.order_refunds`; `SET LOCAL lock_timeout = '5s'` faz o
-- rollback desistir rapido (`55P03`) e `SET LOCAL statement_timeout = '30s'`
-- limita o tempo total.
--
-- Executar pelo aplicar-migrations.yml (apaga o registro `20261709000000` do
-- ledger `supabase_migrations.schema_migrations` na mesma transacao).
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo fail-closed do rollback =====

DO $preflight_rollback_20261709000000$
DECLARE
  v_caminho text;
  v_qual text;
  v_check text;
  v_cmd text;
  v_perm boolean;
  v_roles oid[];
  v_qual_antes text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = auth.uid())))$q$, chr(13), '');
  v_qual_depois text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = ( SELECT auth.uid() AS uid))))$q$, chr(13), '');
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_class c
     WHERE c.oid = to_regclass('public.order_refunds')
       AND c.relkind = 'r'
       AND c.relrowsecurity
       AND NOT c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.order_refunds ausente ou sem RLS ativa (sem FORCE); nada foi alterado.';
  END IF;

  v_caminho := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog', true);

  SELECT pg_get_expr(p.polqual, p.polrelid),
         pg_get_expr(p.polwithcheck, p.polrelid),
         p.polcmd::text,
         p.polpermissive,
         p.polroles
    INTO v_qual, v_check, v_cmd, v_perm, v_roles
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = to_regclass('public.order_refunds')
     AND p.polname = 'order_refunds_cliente_le';

  PERFORM set_config('search_path', v_caminho, true);

  IF NOT FOUND
     OR v_cmd IS DISTINCT FROM 'r'
     OR v_perm IS DISTINCT FROM true
     OR v_roles IS DISTINCT FROM ARRAY['authenticated'::regrole::oid]
     OR v_check IS NOT NULL
     OR (v_qual IS DISTINCT FROM v_qual_depois AND v_qual IS DISTINCT FROM v_qual_antes) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: policy order_refunds_cliente_le divergente da 20261709000000 e da base anterior (cmd=%, perm=%, USING=%, CHECK=%); nada foi alterado.',
      COALESCE(v_cmd, 'AUSENTE'), v_perm, COALESCE(v_qual, 'NULL'), COALESCE(v_check, 'NULL');
  END IF;
END $preflight_rollback_20261709000000$;

-- Restaura a expressao viva da 2026110000000 sem DROP POLICY.
ALTER POLICY order_refunds_cliente_le ON public.order_refunds
  USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = auth.uid()));

-- ===== pos-voo fail-closed do rollback =====

DO $posvoo_rollback_20261709000000$
DECLARE
  v_caminho text;
  v_qual text;
  v_check text;
  v_cmd text;
  v_perm boolean;
  v_roles oid[];
  v_qual_antes text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = auth.uid())))$q$, chr(13), '');
BEGIN
  v_caminho := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog', true);

  SELECT pg_get_expr(p.polqual, p.polrelid),
         pg_get_expr(p.polwithcheck, p.polrelid),
         p.polcmd::text,
         p.polpermissive,
         p.polroles
    INTO v_qual, v_check, v_cmd, v_perm, v_roles
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = to_regclass('public.order_refunds')
     AND p.polname = 'order_refunds_cliente_le';

  PERFORM set_config('search_path', v_caminho, true);

  IF NOT FOUND
     OR v_cmd IS DISTINCT FROM 'r'
     OR v_perm IS DISTINCT FROM true
     OR v_roles IS DISTINCT FROM ARRAY['authenticated'::regrole::oid]
     OR v_check IS NOT NULL
     OR v_qual IS DISTINCT FROM v_qual_antes THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: rollback da 20261709000000 nao restaurou order_refunds_cliente_le ao estado anterior (cmd=%, perm=%, USING=%, CHECK=%).',
      COALESCE(v_cmd, 'AUSENTE'), v_perm, COALESCE(v_qual, 'NULL'), COALESCE(v_check, 'NULL');
  END IF;
END $posvoo_rollback_20261709000000$;
