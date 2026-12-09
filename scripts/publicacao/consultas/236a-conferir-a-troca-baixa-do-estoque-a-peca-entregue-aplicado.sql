-- 236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado
-- DEPOIS da 20261683000000. Só catálogo: não chama função nem lê devolução, pedido ou produto.
-- O objeto novo existe com a assinatura nova (admin_devolucao_concluir e a porta com origem com p_entregues, sem a assinatura antiga),
-- os quatro corpos são os desta migration e a tabela devolucao_itens_entregues só se lê pelo admin atual (RLS, sem escrita aberta).
WITH concluir AS (
  SELECT p.oid,
         md5(replace(p.prosrc, chr(13), '')) = 'e375104ef378c7271050b3626086215f'
           AND p.prosecdef AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset
           AND l.lanname = 'plpgsql' AND p.proconfig = ARRAY['search_path=""']::text[]
           AND pg_get_function_result(p.oid) = 'jsonb'
           AND pg_get_function_arguments(p.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb'
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND has_function_privilege('service_role', p.oid, 'EXECUTE') AS certa
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'admin_devolucao_concluir'
), origem AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) = 'c8be66ff367668773cfcf776bfb4593e'
           AND p.prosecdef AND p.provolatile = 'v' AND l.lanname = 'plpgsql'
           AND p.proconfig = ARRAY['search_path=""']::text[]
           AND pg_get_function_arguments(p.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_origem_saida text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb'
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AS certa
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'admin_devolucao_concluir_com_origem'
), leituras AS (
  SELECT COALESCE(
           (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.fin_dre(date,date)')) IN ('d450c4da8b767f39d5204f6dfe9e8345', '66302bf72340d1b309b70bc35400cbc3')
       AND (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.get_admin_analytics_v2(integer)')) IN ('9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25'),
         false) AS certas
), tabela AS (
  SELECT c.relrowsecurity
           AND (SELECT count(*) FROM pg_catalog.pg_policy pol WHERE pol.polrelid = c.oid) = 1
           AND EXISTS (SELECT 1 FROM pg_catalog.pg_policy pol
                        WHERE pol.polrelid = c.oid AND pol.polname = 'devolucao_itens_entregues_so_admin' AND pol.polcmd = 'r'
                          AND pg_get_expr(pol.polqual, pol.polrelid) LIKE '%rls_admin_atual()%')
           AND NOT has_table_privilege('anon', c.oid, 'SELECT')
           AND has_table_privilege('authenticated', c.oid, 'SELECT')
           AND NOT has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
           AND NOT has_table_privilege('anon', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') AS certa
    FROM pg_catalog.pg_class c
   WHERE c.oid = to_regclass('public.devolucao_itens_entregues')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'admin_devolucao_concluir: uma assinatura so, com p_entregues, corpo desta e EXECUTE de sempre', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM concluir) THEN 'AUSENTE'
         WHEN (SELECT count(*) FROM concluir) = 1 AND (SELECT bool_and(certa) FROM concluir) THEN 'sim'
         ELSE 'divergente' END
  UNION ALL SELECT 'admin_devolucao_concluir_com_origem: uma assinatura so, repassa p_entregues, EXECUTE so do painel', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM origem) THEN 'AUSENTE'
         WHEN (SELECT count(*) FROM origem) = 1 AND (SELECT bool_and(certa) FROM origem) THEN 'sim'
         ELSE 'divergente' END
  UNION ALL SELECT 'fin_dre e get_admin_analytics_v2: corpos que contam a peca entregue', 'sim',
    CASE WHEN certas THEN 'sim' ELSE 'divergente' END FROM leituras
  UNION ALL SELECT 'devolucao_itens_entregues: RLS, so leitura do admin atual, sem escrita', 'sim',
    COALESCE((SELECT CASE WHEN certa THEN 'sim' ELSE 'divergente' END FROM tabela), 'AUSENTE')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
