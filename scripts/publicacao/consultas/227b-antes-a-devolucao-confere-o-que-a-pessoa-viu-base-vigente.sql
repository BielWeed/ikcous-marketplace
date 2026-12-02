-- ANTES da 20261674000000. Só catálogo: não lê pedido nem devolução.
-- Rol fechado de duas linhas: a RPC antiga continua única e a nova está ausente ou é a desta migration.
WITH fn AS (
  SELECT q.nome,
         (SELECT count(*) FROM pg_catalog.pg_proc x
           WHERE x.pronamespace = 'public'::regnamespace AND x.proname = q.nome) AS n,
         md5(replace(p.prosrc, chr(13), '')) AS hash,
         p.prosecdef
          AND p.provolatile = 'v'
          AND p.prokind = 'f' AND NOT p.proretset AND NOT p.proisstrict
          AND p.prorettype = 'jsonb'::regtype
          AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND p.proargnames = ARRAY['p_order_id','p_amount','p_motivo','p_chave','p_quantidade_vista']::text[]
          AND p.pronargdefaults = 0
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
          AND NOT EXISTS (
            SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
             WHERE a.privilege_type = 'EXECUTE'
               AND a.grantee NOT IN (p.proowner, to_regrole('authenticated')::oid)
          ) AS atributos
  FROM (VALUES
          ('solicitar_estorno_com_chave', 'public.solicitar_estorno_com_chave(uuid, numeric, text, uuid)'),
          ('solicitar_estorno_com_estado_visto', 'public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer)')
       ) q(nome, assinatura)
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(q.assinatura)
), itens(item, esperado, vivo, ok) AS (
  SELECT 'solicitar_estorno_com_chave: corpo e assinatura originais',
         '2021a69d46d49d227e4f1f206eb8df02',
         COALESCE(hash, 'AUSENTE') || CASE WHEN n > 1 THEN ' (sobrecarga)' ELSE '' END,
         COALESCE(n = 1 AND hash = '2021a69d46d49d227e4f1f206eb8df02', false)
    FROM fn WHERE nome = 'solicitar_estorno_com_chave'
  UNION ALL
  SELECT 'solicitar_estorno_com_estado_visto: corpo, assinatura e EXECUTE so de authenticated',
         'AUSENTE ou 6ce512f45f0018cf3673615ca78b5698',
         COALESCE(hash, 'AUSENTE') || CASE WHEN n > 1 THEN ' (sobrecarga)'
                                         WHEN hash IS NOT NULL AND NOT atributos THEN ' (atributos ou ACL)'
                                         ELSE '' END,
         COALESCE(n = 0 OR (n = 1 AND hash = '6ce512f45f0018cf3673615ca78b5698' AND atributos), false)
    FROM fn WHERE nome = 'solicitar_estorno_com_estado_visto'
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
