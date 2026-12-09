-- 54a-conferir-lucro-do-estoque-aplicado: DEPOIS da 251. SO LEITURA, catalogo, rol fechado de 4 linhas.
-- Corpo exato (md5 sem CR), assinatura/atributos e ACL iguais aos pre/pos-voos.
-- Comportamento e fail-closed provados por tests/banco/lucro-do-estoque-viva.cjs no CI.
-- SUCESSORA: a 20261659000000 (o vale-troca nao e dinheiro no ranking de lucro) troca so o pm do vale nas duas copias do CTE devs;
-- o corpo dela conta como o desta (a 215a confere qual).
-- SUCESSORA: a 20261662000000 (o frete de ida so sai do lucro quando foi devolvido) troca so o dinheiro devolvido (o reembolso que nao saiu vale 0, o frete de ida so quando foi devolvido) nas duas
-- copias do CTE devs; o corpo dela conta como o desta (a 218a confere qual).
WITH fn AS (
  SELECT p.oid,
         md5(replace(p.prosrc, chr(13), '')) AS m,
         COALESCE(p.prosecdef AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
            AND p.pronargs = 1
            AND pg_get_function_arguments(p.oid) = 'p_limit_days integer DEFAULT 90'
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = 'json'
            AND (SELECT count(*) FROM pg_proc q
                  WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'get_admin_analytics_v2') = 1, false) AS atributos_ok,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
         CASE WHEN to_regrole('anon') IS NULL THEN false ELSE has_function_privilege('anon', p.oid, 'EXECUTE') END AS anon_exec,
         CASE WHEN to_regrole('authenticated') IS NULL THEN false ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') END AS auth_exec,
         CASE WHEN to_regrole('service_role') IS NULL THEN false ELSE has_function_privilege('service_role', p.oid, 'EXECUTE') END AS svc_exec
    FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
   WHERE p.oid = to_regprocedure('public.get_admin_analytics_v2(integer)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'get_admin_analytics_v2: corpo e o da 20261251000000, com o lucro do estoque por variante (md5)',
         '060c9ab5b1505dc375b41e4436e9d3a8',
         -- A 20261399970000 (o ranking de lucro desconta a devolucao) sucede a 251 e so troca o lucro das vendas com devolucao ou estorno, e a 20261399994000 (o item "Nao veio" fica com a cliente) sucede a 3997:
         -- aceita os dois corpos EXATOS; normaliza ao esperado historico do rol.
         COALESCE((SELECT CASE WHEN f.m IN ('060c9ab5b1505dc375b41e4436e9d3a8', '0ea0841208f326971e4f92241929e088', 'de8648a7783c12f1be7abd7986c8a2fc', '4f8fb94f6cb0018e10d0ef71541f1cbf', '1624212a7096b6f49a80370b30191a15', 'b6cb9b487fdc4b603ce9313b46184897', 'f15c05d4a4009eb7115e66880bfb97aa', '9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25')
                               THEN '060c9ab5b1505dc375b41e4436e9d3a8' ELSE f.m END FROM fn f), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_analytics_v2: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno json, um argumento)',
         'atributos de sempre',
         CASE WHEN NOT EXISTS (SELECT 1 FROM fn) THEN 'AUSENTE'
              WHEN (SELECT f.atributos_ok FROM fn f) THEN 'atributos de sempre'
              ELSE 'DIFERENTE' END
  UNION ALL
  SELECT 'get_admin_analytics_v2: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)',
         'PUBLIC=nao anon=nao authenticated=sim service_role=sim',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f), 'AUSENTE')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
