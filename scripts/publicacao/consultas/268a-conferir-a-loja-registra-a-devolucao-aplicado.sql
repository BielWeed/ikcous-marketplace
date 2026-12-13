-- 268a - DEPOIS de aplicar a migration 20261716000000 (a loja registra a devolucao do pedido pago na mao): confirma, POR
-- OBJETO, que o corpo comum devolucao__abrir existe (md5) e nao e' alcancavel pela API, que solicitar_devolucao virou a
-- chamada a ele com os atributos e o EXECUTE de sempre, que admin_devolucao_registrar_na_loja existe (md5) so para
-- authenticated (o corpo exige admin atual) e que as guardas de aviso sem dono da 20261715000000 estao no ar. E' a
-- consulta do lote em `provasDeObjetos` de scripts/frota/canais-de-backend.json; a de ausencia e' a 268b.
-- SO LEITURA, um unico SELECT, so catalogo: nenhuma linha de devolucao, de pedido ou de aviso e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 9 linhas em qualquer estado do
-- banco. Tudo `true` = o lote esta aplicado; qualquer `false` = PARE e leia a linha.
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
      ('avisa', 'public.devolucao_avisa_o_cliente()'),
      ('reemb', 'public.devolucao__avisar_reembolso(uuid,text,text,text,text)'),
      ('solic', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])'),
      ('abrir', 'public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])'),
      ('loja', 'public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)')
    ) AS e(chave, assinatura)
    JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
    JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'devolucao__abrir: corpo exato (md5), a mesma conta para a cliente e para a loja',
         '3e5ea9144aca97bd9597e9db0d82e075',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'abrir'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucao__abrir: uma so, plpgsql SECURITY INVOKER VOLATILE, retorno jsonb, search_path=public',
         'sim',
         COALESCE((SELECT CASE WHEN NOT f.definer AND f.forma AND f.retorno = 'jsonb' THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'abrir'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucao__abrir: ninguem da API executa',
         'PUBLIC=nao anon=nao authenticated=nao service_role=nao',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'abrir'), 'AUSENTE')
  UNION ALL
  SELECT 'solicitar_devolucao: o corpo e a chamada a devolucao__abrir (md5)',
         '5d2bf472c263e66721da6d1078a26899',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'solic'), 'AUSENTE')
  UNION ALL
  SELECT 'solicitar_devolucao: EXECUTE como antes (authenticated e service_role; PUBLIC e anon nao)',
         'PUBLIC=nao anon=nao authenticated=sim service_role=sim',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'solic'), 'AUSENTE')
  UNION ALL
  SELECT 'admin_devolucao_registrar_na_loja: corpo exato (md5), so admin atual',
         'fe8f2a9fe9ce48832863dad8d3658a8f',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'loja'), 'AUSENTE')
  UNION ALL
  SELECT 'admin_devolucao_registrar_na_loja: EXECUTE so de authenticated',
         'PUBLIC=nao anon=nao authenticated=sim service_role=nao',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'loja'), 'AUSENTE')
  UNION ALL
  SELECT 'as guardas de aviso sem dono (20261715000000) estao no ar',
         'sim',
         CASE WHEN (SELECT count(*) FROM fn f WHERE (f.chave = 'avisa' AND f.m = 'c3e6740e595295169607e93655f3803f') OR (f.chave = 'reemb' AND f.m = '3c2a517eb01f098afa59739fb9de28c1')) = 2
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
