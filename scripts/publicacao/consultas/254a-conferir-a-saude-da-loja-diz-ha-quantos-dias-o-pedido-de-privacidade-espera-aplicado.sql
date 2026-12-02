-- 254a-conferir-a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado: DEPOIS da 20261703000000 (o corpo desta migration: saude_da_loja()
-- md5 f606379a070efd4ec8e242a7490680f5, as 8 chaves de antes mais privacidade_dias).
-- SO LEITURA, so catalogo; rol fechado de 4 linhas (controle; corpo exato (md5), atributos e ACL de saude_da_loja). Nao le pedido de privacidade, inscricao, perfil, conta
-- nem pedido e nao chama a funcao. Comportamento (nulo sem pedido, a idade do aberto mais antigo, atendido e recusado nao contam, as 8 chaves de antes identicas, mutantes,
-- rollback byte a byte) provado por tests/banco/a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_identity_arguments(p.oid) = '' AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'saude_da_loja') = 1, false) AS atributos,
    COALESCE(has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT to_regprocedure('public.saude_da_loja()') AS oid) t
  LEFT JOIN pg_proc p ON p.oid = t.oid
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'saude_da_loja: corpo exato (md5)', 'f606379a070efd4ec8e242a7490680f5',
    COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'saude_da_loja: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, pg_temp, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'saude_da_loja: EXECUTE anon e authenticated, sem PUBLIC ou service_role', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
