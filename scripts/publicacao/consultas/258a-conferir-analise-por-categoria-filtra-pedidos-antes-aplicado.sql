-- DEPOIS da 20261706000000. Só catálogo; não chama a função nem lê dados de pedidos.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
         p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
           AND l.lanname = 'plpgsql' AND p.prokind = 'f'
           AND p.provolatile = 'v' AND NOT p.proisstrict AND p.proretset
           AND pg_get_function_arguments(p.oid) =
               'start_date timestamp with time zone, end_date timestamp with time zone'
           AND pg_get_function_result(p.oid) =
               'TABLE(name text, value numeric, orders bigint, avg_ticket numeric)'
           AND (SELECT count(*) FROM pg_catalog.pg_proc q
                WHERE q.pronamespace = 'public'::regnamespace
                  AND q.proname = 'get_category_analytics') = 1 AS atributos,
         COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND has_function_privilege('service_role', p.oid, 'EXECUTE')
           AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
                           WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE'), false) AS acl
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.get_category_analytics(timestamp with time zone,timestamp with time zone)')
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
              THEN 'sim' ELSE 'nao' END,
         EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT 'get_category_analytics: corpo exato (md5)',
         '5dc6dc21398fa35958d1e663e7acbcf7',
         -- A 20261712000000 (reembolso manual integral fora da conta) sucede este corpo: aceita os dois EXATOS; normaliza ao esperado do rol.
         CASE WHEN fn.h = '4c0e86661d91df7a36d1c91c58eb96bd' THEN '5dc6dc21398fa35958d1e663e7acbcf7' ELSE COALESCE(fn.h, 'AUSENTE') END,
         COALESCE(fn.h IN ('5dc6dc21398fa35958d1e663e7acbcf7', '4c0e86661d91df7a36d1c91c58eb96bd'), false)
  FROM (VALUES (1)) AS controle(n) LEFT JOIN fn ON true
  UNION ALL
  SELECT 'get_category_analytics: assinatura e atributos conhecidos', 'sim',
         CASE WHEN fn.atributos THEN 'sim' ELSE 'nao' END,
         COALESCE(fn.atributos, false)
  FROM (VALUES (1)) AS controle(n) LEFT JOIN fn ON true
  UNION ALL
  SELECT 'get_category_analytics: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon', 'sim',
         CASE WHEN fn.acl THEN 'sim' ELSE 'nao' END,
         COALESCE(fn.acl, false)
  FROM (VALUES (1)) AS controle(n) LEFT JOIN fn ON true
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
