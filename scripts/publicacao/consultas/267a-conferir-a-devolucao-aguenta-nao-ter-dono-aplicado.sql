-- 267a - DEPOIS de aplicar a migration 20261715000000 (a devolucao aguenta nao ter dono): confirma, POR OBJETO, que
-- devolucoes.user_id aceita nulo, que a coluna origem existe com os dois CHECKs validados e que as DUAS funcoes de aviso
-- (devolucao_avisa_o_cliente e devolucao__avisar_reembolso) tem o corpo que cala quando nao ha dono (md5) - sem isso, o
-- aviso com usuario_id nulo seria lido como campanha por toda cliente. E' a consulta do lote em `provasDeObjetos` de
-- scripts/frota/canais-de-backend.json; a de ausencia e' a 267b.
-- SO LEITURA, um unico SELECT, so catalogo: nenhuma linha de devolucao, de pedido ou de aviso e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 7 linhas em qualquer estado do
-- banco. Tudo `true` = o lote esta aplicado; qualquer `false` = PARE e leia a linha. Continua positiva depois da
-- 20261716000000.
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
      ('reemb', 'public.devolucao__avisar_reembolso(uuid,text,text,text,text)')
    ) AS e(chave, assinatura)
    JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
    JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'devolucoes.user_id aceita nulo (venda de balcao sem conta)',
         'nao',
         COALESCE((SELECT CASE WHEN a.attnotnull THEN 'sim' ELSE 'nao' END FROM pg_attribute a
                    WHERE a.attrelid = to_regclass('public.devolucoes') AND a.attname = 'user_id' AND NOT a.attisdropped), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes.origem: text NOT NULL, DEFAULT cliente, com os CHECKs de origem e de dono validados',
         'sim',
         CASE WHEN COALESCE((SELECT a.atttypid = 'text'::regtype AND a.attnotnull
                   AND COALESCE(pg_get_expr(d.adbin, d.adrelid), '') = '''cliente''::text'
              FROM pg_attribute a
              LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
             WHERE a.attrelid = to_regclass('public.devolucoes') AND a.attname = 'origem' AND NOT a.attisdropped), false)
                   AND (SELECT count(*) FROM pg_constraint c
                         WHERE c.conrelid = to_regclass('public.devolucoes') AND c.contype = 'c' AND c.convalidated
                           AND c.conname IN ('devolucoes_origem_check', 'devolucoes_sem_dono_so_pela_loja')) = 2
              THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'devolucao_avisa_o_cliente: corpo exato (md5), cala quando a devolucao nao tem dono',
         '95d891af3a284a60850f7092636c2acf',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'avisa'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucao__avisar_reembolso: corpo exato (md5), cala quando a devolucao nao tem dono',
         '3c2a517eb01f098afa59739fb9de28c1',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'reemb'), 'AUSENTE')
  UNION ALL
  SELECT 'as duas funcoes de aviso: uma assinatura cada, plpgsql SECURITY DEFINER, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated',
         'sim',
         CASE WHEN (SELECT count(*) FROM fn f WHERE f.chave IN ('avisa', 'reemb')) < 2 THEN 'AUSENTE'
              WHEN (SELECT bool_and(f.definer AND f.forma AND NOT f.public_exec AND NOT f.anon_exec AND NOT f.auth_exec)
                      FROM fn f WHERE f.chave IN ('avisa', 'reemb')) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao',
         'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_trigger t
                            WHERE NOT t.tgisinternal AND t.tgname = 'tr_devolucao_avisa_o_cliente'
                              AND t.tgrelid = to_regclass('public.devolucoes') AND t.tgenabled = 'O'
                              AND t.tgfoid = to_regprocedure('public.devolucao_avisa_o_cliente()'))
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
