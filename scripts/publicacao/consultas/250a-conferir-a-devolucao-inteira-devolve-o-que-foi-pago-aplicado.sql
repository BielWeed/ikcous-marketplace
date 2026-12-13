-- 250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado: DEPOIS da 20261698000000 (o corpo desta migration, solicitar_devolucao md5 2419b89c75e56b081d99c5ed943a8aef).
-- SO LEITURA, so catalogo; rol fechado de 4 linhas (controle; para solicitar_devolucao, corpo exato (md5), atributos e ACL). Nao le pedido, devolucao nem item e nao
-- chama nenhuma funcao. Comportamento (a devolucao do pedido INTEIRO com cupom e varias linhas devolve o que foi pago, a parcial nao fecha o centavo, em partes a ultima
-- fecha, mutantes, rollback byte a byte, corrida) provado por tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
     AND p.pronargs = 7 AND p.pronargdefaults = 1
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'solicitar_devolucao') = 1, false) AS atributos,
    COALESCE(has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  -- A 20261716000000 move o corpo para devolucao__abrir (a mesma conta) e a chamada vale como o desta (268a confere os dois).
  SELECT 'solicitar_devolucao: corpo exato (md5)', '2419b89c75e56b081d99c5ed943a8aef', COALESCE((SELECT CASE WHEN h = '5d2bf472c263e66721da6d1078a26899' THEN '2419b89c75e56b081d99c5ed943a8aef' ELSE h END FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'solicitar_devolucao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'solicitar_devolucao: EXECUTE de authenticated, sem PUBLIC nem anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
