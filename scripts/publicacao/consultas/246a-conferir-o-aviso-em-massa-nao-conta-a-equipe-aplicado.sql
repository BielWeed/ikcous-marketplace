-- 246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado: DEPOIS da 20261693000000 (os corpos desta migration: get_segmented_push_targets
-- md5 fe7d2420b79c03c2ee67bcd80cb6bd09, get_segmented_push_count md5 d2c2b6da8d3e760119ee59fc3b4a2b0b).
-- SO LEITURA, so catalogo; rol fechado de 7 linhas (controle; para cada uma das duas funcoes, corpo exato (md5), atributos e ACL). Nao le
-- inscricao, perfil, conta nem pedido e nao chama nenhuma funcao. Comportamento (o aparelho da equipe fora dos quatro publicos, contagem =
-- envio, visitante sem conta dentro, UUID igual, mutantes, rollback byte a byte) provado por
-- tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs no CI.
WITH fn AS (
  SELECT t.nome,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
     AND p.pronargdefaults = 3
     AND pg_get_function_identity_arguments(p.oid) = 'p_segment text, p_min_ltv numeric, p_days_inactive integer'
     AND CASE t.nome
           WHEN 'get_segmented_push_targets' THEN p.proretset
             AND pg_get_function_result(p.oid) = 'TABLE(auth text, endpoint text, p256dh text, user_id uuid)'
           ELSE NOT p.proretset AND pg_get_function_result(p.oid) = 'bigint'
         END
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = t.nome) = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (VALUES ('get_segmented_push_targets', 'public.get_segmented_push_targets(text,numeric,integer)'),
               ('get_segmented_push_count', 'public.get_segmented_push_count(text,numeric,integer)')) AS t(nome, assinatura)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_segmented_push_targets: corpo exato (md5)', 'fe7d2420b79c03c2ee67bcd80cb6bd09',
    COALESCE((SELECT h FROM fn WHERE nome = 'get_segmented_push_targets'), 'AUSENTE')
  UNION ALL
  SELECT 'get_segmented_push_targets: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn WHERE nome = 'get_segmented_push_targets') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_segmented_push_targets: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn WHERE nome = 'get_segmented_push_targets') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_segmented_push_count: corpo exato (md5)', 'd2c2b6da8d3e760119ee59fc3b4a2b0b',
    COALESCE((SELECT h FROM fn WHERE nome = 'get_segmented_push_count'), 'AUSENTE')
  UNION ALL
  SELECT 'get_segmented_push_count: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn WHERE nome = 'get_segmented_push_count') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_segmented_push_count: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn WHERE nome = 'get_segmented_push_count') THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
