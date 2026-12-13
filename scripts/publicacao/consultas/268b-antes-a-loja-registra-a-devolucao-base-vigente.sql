-- 268b - ANTES de aplicar a migration 20261716000000 (a loja registra a devolucao do pedido pago na mao): confirma, POR
-- OBJETO, a base de antes: solicitar_devolucao com o corpo VIGENTE (md5 da 20261698000000) e o EXECUTE de sempre, as duas
-- funcoes novas ausentes e as portas que a loja reaproveita presentes. NAO exige a 20261715000000 (as duas podem estar
-- pendentes juntas; a ordem e' cobrada pelo pre-voo da propria 20261716000000, que recusa sem ela).
-- E' a consulta de AUSENCIA (`ausenciaConfirmadaPor`) do lote.
-- SO LEITURA, um unico SELECT, so catalogo: nenhuma linha de dado e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 6 linhas. Tudo `true` = a loja
-- esta na base de antes; uma loja que JA tem a migration reprova aqui de proposito.
WITH fn AS (
  SELECT e.chave,
         md5(replace(p.prosrc, chr(13), '')) AS m,
         p.prosecdef AS definer,
         l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
           AND p.proconfig = ARRAY['search_path=public']::text[]
           AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = p.proname) = 1 AS forma,
         pg_get_function_result(p.oid) AS retorno,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
         CASE WHEN to_regrole('anon') IS NULL THEN false ELSE has_function_privilege('anon', p.oid, 'EXECUTE') END AS anon_exec,
         CASE WHEN to_regrole('authenticated') IS NULL THEN false ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') END AS auth_exec,
         CASE WHEN to_regrole('service_role') IS NULL THEN false ELSE has_function_privilege('service_role', p.oid, 'EXECUTE') END AS svc_exec
    FROM (VALUES
      ('solic', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])')
    ) AS e(chave, assinatura)
    JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
    JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'solicitar_devolucao: corpo vigente da 20261698000000 (md5)',
         '2419b89c75e56b081d99c5ed943a8aef',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'solic'), 'AUSENTE')
  UNION ALL
  SELECT 'solicitar_devolucao: EXECUTE como hoje (authenticated e service_role; PUBLIC e anon nao)',
         'PUBLIC=nao anon=nao authenticated=sim service_role=sim',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'solic'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucao__abrir: ausente (nenhuma assinatura)',
         '0',
         (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'devolucao__abrir')
  UNION ALL
  SELECT 'admin_devolucao_registrar_na_loja: ausente (nenhuma assinatura)',
         '0',
         (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'admin_devolucao_registrar_na_loja')
  UNION ALL
  SELECT 'as portas que a loja usa existem (decidir, registrar, historico, is_admin, is_admin_atual)',
         'sim',
         CASE WHEN to_regprocedure('public.admin_devolucao_decidir(uuid,boolean,text,timestamptz)') IS NOT NULL
               AND to_regprocedure('public.admin_devolucao_registrar(uuid,text,text,text)') IS NOT NULL
               AND to_regprocedure('public.devolucao__registrar_evento(uuid,text,text,text,text)') IS NOT NULL
               AND to_regprocedure('public.is_admin()') IS NOT NULL
               AND to_regprocedure('public.is_admin_atual()') IS NOT NULL THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
