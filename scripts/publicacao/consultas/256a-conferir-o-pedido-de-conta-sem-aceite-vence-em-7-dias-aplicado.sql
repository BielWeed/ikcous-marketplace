-- 256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado: DEPOIS da 20261703000000 (expirar_pedidos_vencidos md5 6673e97b1a8d9ac0face0c0c92fbb037,
-- pedido__mudar_status_com_etapa md5 89d849b2ad61bc0faaa21402931bdb4e).
-- SO LEITURA, so catalogo; rol fechado de 4 linhas (o mesmo da 256b). Nao le pedido e nao chama nenhuma funcao (chamar a varredura CANCELARIA pedido).
-- Comportamento (conta vence com mais de 7 dias e so se criada depois do corte; visitante igual; aceito, pago, online e com cobranca na vaga nao vencem; estoque e
-- cupom voltam uma vez; rollback byte a byte; corrida de duas varreduras) provado por tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs no CI.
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
  SELECT 'expirar_pedidos_vencidos: corpo exato (md5)', '6673e97b1a8d9ac0face0c0c92fbb037',
    COALESCE((SELECT h FROM fn WHERE nome = 'expirar_pedidos_vencidos'), 'AUSENTE')
  UNION ALL
  SELECT 'pedido__mudar_status_com_etapa: corpo exato (md5)', '89d849b2ad61bc0faaa21402931bdb4e',
    COALESCE((SELECT h FROM fn WHERE nome = 'pedido__mudar_status_com_etapa'), 'AUSENTE')
  UNION ALL
  SELECT 'as duas funcoes: uma so cada, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE sem anon, authenticated nem PUBLIC (a pedido__mudar_status_com_etapa tambem sem service_role)', 'sim',
    CASE WHEN (SELECT bool_and(n = 1 AND atributos AND acl) FROM fn) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
