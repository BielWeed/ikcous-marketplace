-- 244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado: DEPOIS da 20261691000000 (o corpo desta migration, crm_visao md5 03f22ccab2125d9618948f3a7b0dff51).
-- SO LEITURA, so catalogo; rol fechado de 4 linhas (controle; para crm_visao, corpo exato (md5), atributos e ACL). Nao le pedido, devolucao nem estorno e nao chama
-- nenhuma funcao. Comportamento (o cancelado antes do envio fora da base e do devolvido, a anulacao do balcao, o cancelado depois de enviado que continua, rollback byte
-- a byte) provado por tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'crm_visao') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.crm_visao(date,date)')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'crm_visao: corpo exato (md5)', '03f22ccab2125d9618948f3a7b0dff51',
    -- A 20261712000000 ('estornado' fora do pipeline) sucede este corpo: normaliza ao esperado daqui.
    COALESCE((SELECT CASE WHEN h = '7aaafe7aa1ebbba4ae80e7af2c0cfb76' THEN '03f22ccab2125d9618948f3a7b0dff51' ELSE h END FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'crm_visao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'crm_visao: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
