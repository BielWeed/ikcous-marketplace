-- 262a-conferir-order-refunds-rls-initplan-aplicado: DEPOIS da 20261709000000. SO LEITURA, somente catalogo,
-- rol fechado de 5 linhas. POR OBJETO, nunca por schema_migrations: nao le nenhuma linha de tabela de usuario
-- nem do ledger e nao chama funcao alguma; roda por papel sem privilegio de tabela.
-- Confere que public.order_refunds tem RLS ligada (sem FORCE), que order_refunds_cliente_le segue como SELECT
-- permissiva para authenticated com WITH CHECK nulo, que USING encapsula (SELECT auth.uid()) (InitPlan PG 17)
-- e que ZERO policies RLS vivas em todo o schema public ainda possuem auth.uid() nu fora de subselect.
WITH pol_refunds AS (
  SELECT p.polname,
         p.polcmd::text AS cmd,
         p.polpermissive AS perm,
         p.polroles AS roles,
         p.polwithcheck IS NULL AS chk_nulo,
         regexp_replace(
           replace(COALESCE(pg_get_expr(p.polqual, p.polrelid), ''), 'public.', ''),
           '[[:space:]]',
           '',
           'g'
         ) AS qual_compacto
    FROM pg_policy p
   WHERE p.polrelid = to_regclass('public.order_refunds')
), public_auth_uid_nu AS (
  SELECT count(*)::int AS total
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND (
       regexp_replace(
         COALESCE(pg_get_expr(p.polqual, p.polrelid), ''),
         '\(\s*SELECT\s+auth\.uid\(\)\s*(AS\s+uid)?\s*\)',
         '',
         'gi'
       ) ~* 'auth\.uid\s*\('
       OR regexp_replace(
         COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), ''),
         '\(\s*SELECT\s+auth\.uid\(\)\s*(AS\s+uid)?\s*\)',
         '',
         'gi'
       ) ~* 'auth\.uid\s*\('
     )
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'public.order_refunds: tabela com RLS ligada e sem FORCE', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pg_class c
            WHERE c.oid = to_regclass('public.order_refunds')
              AND c.relkind = 'r'
              AND c.relrowsecurity
              AND NOT c.relforcerowsecurity
         ) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'order_refunds_cliente_le: SELECT permissiva para authenticated com WITH CHECK nulo', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pol_refunds
            WHERE polname = 'order_refunds_cliente_le'
              AND cmd = 'r'
              AND perm
              AND roles = ARRAY['authenticated'::regrole::oid]
              AND chk_nulo
         ) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'order_refunds_cliente_le: USING encapsula (SELECT auth.uid()) (InitPlan da 20261709000000)', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pol_refunds
            WHERE polname = 'order_refunds_cliente_le'
              AND qual_compacto = '(order_idIN(SELECTmarketplace_orders.idFROMmarketplace_ordersWHERE(marketplace_orders.user_id=(SELECTauth.uid()ASuid))))'
         ) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'schema public: zero policies RLS vivas com auth.uid() nu fora de subselect', 'sim',
    CASE WHEN (SELECT total FROM public_auth_uid_nu) = 0 THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
