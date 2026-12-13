-- 270b - ANTES de aplicar a migration 20261718000000 (ou depois do rollback): as duas funcoes novas NAO existem e as portas que
-- elas usam (20261715000000 e 20261716000000) estao no ar. So leitura, um unico SELECT, so catalogo.
--
-- Saida: item | esperado | vivo | ok. Rol FECHADO de 4 linhas. Tudo `true` = pode aplicar.
WITH itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'admin_devolucao_desfazer_registro: ausente (nenhuma assinatura)',
         'AUSENTE',
         COALESCE((SELECT string_agg(md5(replace(p.prosrc, chr(13), '')), ',') FROM pg_proc p
                    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'admin_devolucao_desfazer_registro'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes_desfeitas_pela_loja: ausente (nenhuma assinatura)',
         'AUSENTE',
         COALESCE((SELECT string_agg(md5(replace(p.prosrc, chr(13), '')), ',') FROM pg_proc p
                    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'devolucoes_desfeitas_pela_loja'), 'AUSENTE')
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
