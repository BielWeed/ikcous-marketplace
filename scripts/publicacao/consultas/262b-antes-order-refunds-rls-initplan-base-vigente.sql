-- 262b-antes-order-refunds-rls-initplan-base-vigente: ANTES da 20261709000000 (ou depois do rollback-manual dela).
-- SO LEITURA, somente catalogo, rol fechado de 5 linhas. POR OBJETO, nunca por schema_migrations: nao le nenhuma
-- linha de tabela de usuario nem do ledger e nao chama funcao alguma; roda por papel sem privilegio de tabela.
-- Confere que public.order_refunds tem RLS ligada (sem FORCE), que as colunas exigidas pelo pre-voo existem,
-- que order_refunds_cliente_le existe no estado vigente anterior a 20261709000000 (auth.uid() nu, ainda nao
-- aplicada) e que public.order_refunds possui exatamente as duas policies conhecidas. Tudo ok = pronto para aplicar.
WITH col AS (
  SELECT v.tabela, v.coluna, v.tipo,
         EXISTS (
           SELECT 1
             FROM pg_attribute a
             JOIN pg_class c ON c.oid = a.attrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = v.tabela
              AND c.relkind = 'r'
              AND a.attname = v.coluna
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND format_type(a.atttypid, a.atttypmod) = v.tipo
         ) AS existe
  FROM (VALUES
    ('order_refunds', 'order_id', 'uuid'),
    ('marketplace_orders', 'id', 'uuid'),
    ('marketplace_orders', 'user_id', 'uuid')
  ) AS v(tabela, coluna, tipo)
), pol AS (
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
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'public.order_refunds: tabela com RLS ligada, sem FORCE e colunas do pre-voo', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pg_class c
            WHERE c.oid = to_regclass('public.order_refunds')
              AND c.relkind = 'r'
              AND c.relrowsecurity
              AND NOT c.relforcerowsecurity
         ) AND (SELECT bool_and(existe) FROM col)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'order_refunds_cliente_le: existe como SELECT permissiva para authenticated e WITH CHECK nulo', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pol
            WHERE polname = 'order_refunds_cliente_le'
              AND cmd = 'r'
              AND perm
              AND roles = ARRAY['authenticated'::regrole::oid]
              AND chk_nulo
         ) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'order_refunds_cliente_le: USING no estado vigente anterior a 20261709000000 (auth.uid() nu, ainda nao aplicada)', 'sim',
    CASE WHEN EXISTS (
           SELECT 1 FROM pol
            WHERE polname = 'order_refunds_cliente_le'
              AND qual_compacto = '(order_idIN(SELECTmarketplace_orders.idFROMmarketplace_ordersWHERE(marketplace_orders.user_id=auth.uid())))'
         ) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'order_refunds: exatamente as duas policies conhecidas (order_refunds_admin_all e order_refunds_cliente_le)', 'sim',
    CASE WHEN (SELECT count(*) FROM pol) = 2
          AND EXISTS (SELECT 1 FROM pol WHERE polname = 'order_refunds_admin_all')
          AND EXISTS (SELECT 1 FROM pol WHERE polname = 'order_refunds_cliente_le')
         THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
