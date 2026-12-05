-- 263b-antes-rpcs-paginadas-painel-escala-base-vigente: ANTES da 20261710000000 (ou depois do rollback-manual dela).
-- SO LEITURA, somente catalogo, rol fechado de 13 linhas. Exige os 4 corpos vigentes anteriores a 20261710000000.
WITH alvo(nome, assinatura, argumentos, resultado, retset, config, hash_esperado) AS (VALUES
  ('get_admin_orders_paged', 'public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)',
   'p_search text DEFAULT ''''::text, p_status text DEFAULT ''all''::text, p_start_date text DEFAULT ''''::text, p_end_date text DEFAULT ''''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_payment_status text DEFAULT ''all''::text, p_canal text DEFAULT ''all''::text',
   'jsonb', false, ARRAY['search_path=public, extensions']::text[], 'bfef98c2eeeaf9014d92d3e4cd97764d'),
  ('get_admin_questions_paged', 'public.get_admin_questions_paged(text,text,integer,integer)',
   'p_search text DEFAULT ''''::text, p_filter text DEFAULT ''all''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10',
   'jsonb', false, ARRAY['search_path=public, extensions']::text[], 'b81c0e320713adacfb5bf60ff1a8f100'),
  ('get_admin_reviews_paged', 'public.get_admin_reviews_paged(text,text,integer,integer,text)',
   'p_search text DEFAULT ''''::text, p_rating text DEFAULT ''all''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_status text DEFAULT ''todas''::text',
   'jsonb', false, ARRAY['search_path=public, extensions']::text[], '21ba271d66edd776cab2443d32800db7'),
  ('get_reviews_metrics', 'public.get_reviews_metrics(text,integer)',
   'p_search text DEFAULT NULL::text, p_rating integer DEFAULT NULL::integer',
   'TABLE(average_rating numeric, total_verified bigint, total_replied bigint)', true, ARRAY['search_path=public']::text[], '971268999fce410628356d65b99fbca5')
), fn AS (
  SELECT a.nome,
         a.hash_esperado,
         md5(replace(p.prosrc, chr(13), '')) AS h,
         COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = a.config
           AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
           AND NOT p.proisstrict AND NOT p.proleakproof AND p.proparallel = 'u' AND p.procost = 100
           AND p.proretset = a.retset
           AND pg_get_function_arguments(p.oid) = a.argumentos
           AND pg_get_function_result(p.oid) = a.resultado
           AND (SELECT count(*) FROM pg_catalog.pg_proc q
                 WHERE q.pronamespace = 'public'::regnamespace AND q.proname = a.nome) = 1, false) AS atributos,
         COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND has_function_privilege('service_role', p.oid, 'EXECUTE')
           AND NOT EXISTS (
             SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
             WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE'
           ), false) AS acl
  FROM alvo a
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(a.assinatura)
  LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
              THEN 'sim' ELSE 'nao' END,
         EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT f.nome || ': corpo exato (md5)', f.hash_esperado,
         COALESCE(f.h, 'AUSENTE'),
         COALESCE(f.h = f.hash_esperado, false)
  FROM fn f
  UNION ALL
  SELECT f.nome || ': assinatura e atributos conhecidos', 'sim',
         CASE WHEN f.atributos THEN 'sim' ELSE 'nao' END,
         f.atributos
  FROM fn f
  UNION ALL
  SELECT f.nome || ': EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon', 'sim',
         CASE WHEN f.acl THEN 'sim' ELSE 'nao' END,
         f.acl
  FROM fn f
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
