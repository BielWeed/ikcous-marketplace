-- 241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado: DEPOIS da 20261688000000 (o corpo desta migration, painel_inicio md5 e48683f152d1e166a0bc34e258131e04).
-- SO LEITURA, so catalogo; rol fechado de 6 linhas (controle; para painel_inicio, corpo exato (md5), atributos e ACL; o fin_dre vivo, que o corpo le e tem de devolver
-- lucro_liquido e receita_liquida; e pedido__saldo_a_estornar, o saldo da ficha que o corpo novo chama). Nao le pedido, devolucao, estorno nem lancamento e nao chama
-- nenhuma funcao. Comportamento (o valor nunca passa do saldo da ficha, pedidos_em_duvida, caso normal identico ao de antes, mutantes, rollback byte a byte) provado por
-- tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset
     AND pg_get_function_arguments(p.oid) = ''
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'painel_inicio') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl,
    p.proowner AS dono
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.painel_inicio()')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), dre AS (
  SELECT COALESCE(position('''lucro_liquido''' IN p.prosrc) > 0 AND position('''receita_liquida''' IN p.prosrc) > 0, false) AS chaves
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin_dre(date,date)')
), saldo AS (
  SELECT COALESCE(p.prokind = 'f' AND NOT p.proretset
     AND pg_get_function_result(p.oid) = 'numeric'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'pedido__saldo_a_estornar') = 1
     AND has_function_privilege((SELECT dono FROM fn), p.oid, 'EXECUTE'), false) AS ok
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.pedido__saldo_a_estornar(uuid)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'painel_inicio: corpo exato (md5)', 'e48683f152d1e166a0bc34e258131e04', COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'painel_inicio: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'fin_dre: devolve lucro_liquido e receita_liquida', 'sim',
    CASE WHEN (SELECT chaves FROM dre) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'pedido__saldo_a_estornar: uma so, devolve numeric e o dono de painel_inicio executa', 'sim',
    CASE WHEN (SELECT ok FROM saldo) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
