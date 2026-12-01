-- 242b-antes-a-devolucao-em-duas-partes-fecha-o-pedido-base-vigente: ANTES da 20261689000000 (o corpo vigente de concluir_estorno: md5 1738457c2b95c5c3709beed42e656394, o da 20261270000000).
-- SO LEITURA, so catalogo; rol fechado de 5 linhas, as MESMAS da 242a com o corpo vigente no lugar do desta (controle; concluir_estorno corpo, atributos e ACL;
-- order_refund_prova). Sem contagem de pedidos: o por fora parcial mora em order_refund_prova, fechada a todo papel, e quantos pedidos ja ficaram presos so o dono
-- mede (consulta no relatorio do PR). Nao chama nenhuma funcao. Comportamento provado por tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
     AND p.pronargs = 4 AND p.pronargdefaults = 3
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'concluir_estorno') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl,
    p.proowner AS dono
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.concluir_estorno(uuid,text,text,text)')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), marcas AS (
  SELECT COALESCE(to_regclass('public.order_refund_prova') IS NOT NULL
     AND (SELECT count(*) FROM pg_attribute a
           WHERE a.attrelid = to_regclass('public.order_refund_prova')
             AND a.attname IN ('refund_id', 'por_fora_liberado_em', 'substituida_por_manual_em')
             AND a.attnum > 0 AND NOT a.attisdropped) = 3
     AND has_table_privilege((SELECT dono FROM fn), to_regclass('public.order_refund_prova'), 'SELECT'), false) AS ok
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'concluir_estorno: corpo exato (md5)', '1738457c2b95c5c3709beed42e656394', COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'concluir_estorno: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'concluir_estorno: EXECUTE so do service_role, sem PUBLIC, anon ou authenticated', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'order_refund_prova: as marcas que o corpo le existem e o dono de concluir_estorno as le', 'sim',
    CASE WHEN (SELECT ok FROM marcas) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
