-- 243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado: DEPOIS da 20261690000000 (o corpo desta migration, fin_dre md5 b0baa14bdf61cb66fd2c51ddd8090b61).
-- SO LEITURA, so catalogo; rol fechado de 5 linhas (controle; para fin_dre, corpo exato (md5), atributos e ACL; e fin__movimentos, que o corpo novo le e tem de devolver
-- pedido_id, origem, status, valor e data_competencia). Nao le pedido, historico, devolucao, estorno nem lancamento e nao chama nenhuma funcao. Comportamento (a
-- deducao do cancelamento no dia do cancelamento, a saida posterior que nao desconta duas vezes, a soma de todos os meses zero, mutantes, rollback byte a byte) provado por
-- tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'fin_dre') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin_dre(date,date)')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), mov AS (
  SELECT COALESCE((SELECT count(*) FROM unnest(p.proargnames, p.proargmodes) AS a(nome, modo)
                    WHERE a.modo = 't' AND a.nome IN ('pedido_id', 'origem', 'status', 'valor', 'data_competencia')) = 5, false) AS colunas
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin__movimentos(date,date)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'fin_dre: corpo exato (md5)', 'b0baa14bdf61cb66fd2c51ddd8090b61', COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'fin_dre: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'fin_dre: EXECUTE authenticated, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'fin__movimentos: devolve pedido_id, origem, status, valor e data_competencia', 'sim',
    CASE WHEN (SELECT colunas FROM mov) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
