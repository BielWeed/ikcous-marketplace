-- 246b-antes-o-aviso-em-massa-nao-conta-a-equipe-base-vigente: ANTES da 20261693000000 (os corpos vigentes, os da 20261199000000:
-- get_segmented_push_targets md5 404f93b98fdc97b3dde45ac30fa799eb, get_segmented_push_count md5 e5f6b76afd6ec75df32f168d9942e209).
-- SO LEITURA; rol fechado de 8 linhas: as 7 do catalogo da 246a (controle; para cada funcao, corpo, atributos e ACL) e UMA contagem agregada
-- por loja, sem devolver dado de ninguem: quantas inscricoes push sao de contas com papel de equipe em profiles (admin, gerente, vendedor),
-- as que SAEM das campanhas quando a 20261693000000 entrar (as so-auth.users nao entram na conta: esta consulta nao le auth.users). Nao chama
-- nenhuma funcao. Comportamento provado por tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs no CI.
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
), visibilidade AS (
  -- O papel de leitura tem SELECT/BYPASSRLS: com RLS ativa para ele a contagem seria parcial e a linha reprova (nunca um zero falso).
  SELECT NOT row_security_active('public.push_subscriptions'::regclass)
     AND NOT row_security_active('public.profiles'::regclass) AS completa
), impacto AS (
  SELECT count(*) AS total
    FROM public.push_subscriptions s
   WHERE (SELECT completa FROM visibilidade)
     AND EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END, NULL::boolean
  UNION ALL
  SELECT 'get_segmented_push_targets: corpo exato (md5)', '404f93b98fdc97b3dde45ac30fa799eb',
    COALESCE((SELECT h FROM fn WHERE nome = 'get_segmented_push_targets'), 'AUSENTE'), NULL
  UNION ALL
  SELECT 'get_segmented_push_targets: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn WHERE nome = 'get_segmented_push_targets') THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'get_segmented_push_targets: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn WHERE nome = 'get_segmented_push_targets') THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'get_segmented_push_count: corpo exato (md5)', 'e5f6b76afd6ec75df32f168d9942e209',
    COALESCE((SELECT h FROM fn WHERE nome = 'get_segmented_push_count'), 'AUSENTE'), NULL
  UNION ALL
  SELECT 'get_segmented_push_count: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn WHERE nome = 'get_segmented_push_count') THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'get_segmented_push_count: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn WHERE nome = 'get_segmented_push_count') THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'inscricoes push de contas com papel de equipe em profiles nesta loja (saem das campanhas)', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT total FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
)
SELECT item, esperado, vivo, COALESCE(ok, vivo = esperado) AS ok FROM itens ORDER BY 4, item;
