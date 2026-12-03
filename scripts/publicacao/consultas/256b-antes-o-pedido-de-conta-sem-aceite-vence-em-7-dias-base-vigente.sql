-- 256b-antes-o-pedido-de-conta-sem-aceite-vence-em-7-dias-base-vigente: ANTES da 20261703000000 (as duas funcoes com o corpo da 20261681000000, md5
-- c7d572c30eff71ac9c17725a4f48275a e 85c89bcdaa332d00ddcb26bceb93f6ca: so o visitante vence).
-- SO LEITURA, so catalogo; rol fechado de 4 linhas (o mesmo da 256a). Confere as premissas do pre-voo e nao chama nenhuma funcao. Tudo ok = pode aplicar;
-- qualquer false = PARE (o pre-voo da migration recusaria, ou a migration ja esta no ar e a 256a e que vale).
WITH alvo(nome, assinatura, argumentos, retorno, sem_service_role) AS (
  VALUES
    ('expirar_pedidos_vencidos', 'public.expirar_pedidos_vencidos()', '', 'integer', false),
    ('pedido__mudar_status_com_etapa', 'public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', 'p_order_id uuid, p_new_status text, p_notes text, p_ator uuid, p_ator_admin boolean, p_pela_edge boolean, p_status_esperado text', 'jsonb', true)
), fn AS (
  SELECT t.nome,
    (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) AS n,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset
     AND pg_get_function_arguments(p.oid) = t.argumentos AND pg_get_function_result(p.oid) = t.retorno, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND (NOT t.sem_service_role OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM alvo t
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'expirar_pedidos_vencidos: corpo exato (md5)', 'c7d572c30eff71ac9c17725a4f48275a',
    COALESCE((SELECT h FROM fn WHERE nome = 'expirar_pedidos_vencidos'), 'AUSENTE')
  UNION ALL
  SELECT 'pedido__mudar_status_com_etapa: corpo exato (md5)', '85c89bcdaa332d00ddcb26bceb93f6ca',
    COALESCE((SELECT h FROM fn WHERE nome = 'pedido__mudar_status_com_etapa'), 'AUSENTE')
  UNION ALL
  SELECT 'as duas funcoes: uma so cada, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE sem anon, authenticated nem PUBLIC (a pedido__mudar_status_com_etapa tambem sem service_role)', 'sim',
    CASE WHEN (SELECT bool_and(n = 1 AND atributos AND acl) FROM fn) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
