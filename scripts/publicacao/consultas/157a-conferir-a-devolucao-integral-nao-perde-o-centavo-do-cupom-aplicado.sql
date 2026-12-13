-- 157a-conferir-a-devolucao-integral-nao-perde-o-centavo-do-cupom-aplicado: DEPOIS da 20261405400000.
-- SO LEITURA, so catalogo: rol fechado de 3 linhas (controle, corpo exato e atributos/ACL).
-- Nao le pedidos ou devolucoes, nao chama solicitar_devolucao e nao muda privilegios.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    (l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND p.provolatile = 'v'
     AND NOT p.proisstrict AND NOT p.proretset AND p.pronargs = 7 AND p.prorettype = 'jsonb'::regtype
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'solicitar_devolucao') = 1
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS ok
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  -- aceita os corpos EXATOS desta migration e das sucessoras 20261658000000, 20261676000000 e 20261684000000.
  SELECT 'solicitar_devolucao: corpo exato (md5)', '94ecd75ba32dd0a8ce7d433f4b6f7961',
    COALESCE((SELECT CASE WHEN h IN ('94ecd75ba32dd0a8ce7d433f4b6f7961', 'e3f83a07f0a4909fb879ac653c115871', '9a86881fe8aebc93e6373e278f2b528b', 'c7909c6b766ba20c6ed681d46072e8c8', '2419b89c75e56b081d99c5ed943a8aef', '5d2bf472c263e66721da6d1078a26899') THEN '94ecd75ba32dd0a8ce7d433f4b6f7961' ELSE h END FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'solicitar_devolucao: uma so, atributos conhecidos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, retorno jsonb) e EXECUTE de authenticated, sem PUBLIC nem anon', 'sim',
    CASE WHEN COALESCE((SELECT ok FROM fn), false) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
