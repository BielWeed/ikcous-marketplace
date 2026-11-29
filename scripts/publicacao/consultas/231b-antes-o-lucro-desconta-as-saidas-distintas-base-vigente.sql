-- 231b-antes-o-lucro-desconta-as-saidas-distintas-base-vigente
-- Só leitura de catálogo: a função não é chamada, nem se lê pedido ou devolução.
-- Base 1662 ou esta migration para reaplicar.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
         p.oid = to_regprocedure('public.get_admin_analytics_v2(integer)')
           AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
           AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.provolatile = 'v'
           AND NOT p.proretset AND NOT p.proisstrict
           AND pg_get_function_result(p.oid) = 'json'
           AND pg_get_function_arguments(p.oid) = 'p_limit_days integer DEFAULT 90'
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND has_function_privilege('service_role', p.oid, 'EXECUTE') AS comum
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'get_admin_analytics_v2'
), provas AS (
  SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace) AS visivel,
         (SELECT count(*) = 1 AND COALESCE(bool_and(comum), false) FROM fn) AS atributos,
         (SELECT h FROM fn LIMIT 1) AS hash,
         EXISTS (
           SELECT 1 FROM pg_catalog.pg_attribute
            WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'origem_saida'
              AND attnum > 0 AND NOT attisdropped AND atttypid = 'text'::regtype
         ) AS origem
)
SELECT item, esperado, vivo, ok
  FROM provas p
 CROSS JOIN LATERAL (VALUES
   ('controle: catalogo publico visivel', 'sim', CASE WHEN p.visivel THEN 'sim' ELSE 'nao' END, p.visivel),
   ('get_admin_analytics_v2: corpo esperado (md5)', 'b6cb9b487fdc4b603ce9313b46184897 ou f15c05d4a4009eb7115e66880bfb97aa',
      COALESCE(p.hash, 'AUSENTE'), COALESCE(p.hash IN ('b6cb9b487fdc4b603ce9313b46184897', 'f15c05d4a4009eb7115e66880bfb97aa'), false)),
   ('get_admin_analytics_v2: assinatura, atributos e EXECUTE de sempre', 'sim', CASE WHEN p.atributos THEN 'sim' ELSE 'nao' END, p.atributos),
   ('devolucoes.origem_saida: coluna text existente', 'sim', CASE WHEN p.origem THEN 'sim' ELSE 'nao' END, p.origem)
 ) AS v(item, esperado, vivo, ok)
 ORDER BY ok, item;
