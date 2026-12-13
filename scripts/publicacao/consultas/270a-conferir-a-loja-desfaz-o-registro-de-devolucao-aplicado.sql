-- 270a - DEPOIS de aplicar a migration 20261718000000 (a loja desfaz o registro de devolucao): confirma, POR OBJETO, que as
-- duas funcoes novas existem com o corpo (md5), os atributos e o EXECUTE so de authenticated (os corpos exigem admin atual ou a
-- dona do pedido), e que as portas que elas usam estao no ar. E' a consulta do lote em `provasDeObjetos` de
-- scripts/frota/canais-de-backend.json; a de ausencia e' a 270b.
-- SO LEITURA, um unico SELECT, so catalogo: nenhuma linha de devolucao, de pedido ou de aviso e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 8 linhas em qualquer estado do
-- banco. Tudo `true` = o lote esta aplicado; qualquer `false` = PARE e leia a linha.
WITH fn AS (
  SELECT e.chave,
         md5(replace(p.prosrc, chr(13), '')) AS m,
         p.prosecdef AS definer,
         p.provolatile::text AS volatilidade,
         l.lanname = 'plpgsql' AND p.prokind = 'f' AND NOT p.proretset AND NOT p.proisstrict
           AND p.proconfig = ARRAY['search_path=public']::text[]
           AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = p.proname) = 1 AS forma,
         pg_get_function_result(p.oid) AS retorno,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
         CASE WHEN to_regrole('anon') IS NULL THEN false ELSE has_function_privilege('anon', p.oid, 'EXECUTE') END AS anon_exec,
         CASE WHEN to_regrole('authenticated') IS NULL THEN false ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') END AS auth_exec,
         CASE WHEN to_regrole('service_role') IS NULL THEN false ELSE has_function_privilege('service_role', p.oid, 'EXECUTE') END AS svc_exec
    FROM (VALUES
      ('desfazer', 'public.admin_devolucao_desfazer_registro(uuid)'),
      ('lista', 'public.devolucoes_desfeitas_pela_loja(uuid[])')
    ) AS e(chave, assinatura)
    JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
    JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'admin_devolucao_desfazer_registro: corpo exato (md5)',
         'fb4ce3fbe9a4e9af0c34c3cf04845c45',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'desfazer'), 'AUSENTE')
  UNION ALL
  SELECT 'admin_devolucao_desfazer_registro: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno jsonb, search_path=public',
         'sim',
         COALESCE((SELECT CASE WHEN f.definer AND f.forma AND f.volatilidade = 'v' AND f.retorno = 'jsonb' THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'desfazer'), 'AUSENTE')
  UNION ALL
  SELECT 'admin_devolucao_desfazer_registro: EXECUTE so de authenticated',
         'PUBLIC=nao anon=nao authenticated=sim service_role=nao',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'desfazer'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes_desfeitas_pela_loja: corpo exato (md5)',
         'e3c59c55f0908a1759d5388f102ad5ff',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'lista'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes_desfeitas_pela_loja: uma so, plpgsql SECURITY DEFINER STABLE, retorno jsonb, search_path=public',
         'sim',
         COALESCE((SELECT CASE WHEN f.definer AND f.forma AND f.volatilidade = 's' AND f.retorno = 'jsonb' THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'lista'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes_desfeitas_pela_loja: EXECUTE so de authenticated',
         'PUBLIC=nao anon=nao authenticated=sim service_role=nao',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f WHERE f.chave = 'lista'), 'AUSENTE')
  UNION ALL
  SELECT 'as portas que o desfazer usa estao no ar (aviso sem dono, registro da loja, historico, is_admin, is_admin_atual)',
         'sim',
         CASE WHEN (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
                     WHERE oid = to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)')) = '3c2a517eb01f098afa59739fb9de28c1'
                AND to_regprocedure('public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)') IS NOT NULL
                AND to_regprocedure('public.devolucao__registrar_evento(uuid,text,text,text,text)') IS NOT NULL
                AND to_regprocedure('public.is_admin()') IS NOT NULL
                AND to_regprocedure('public.is_admin_atual()') IS NOT NULL
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
