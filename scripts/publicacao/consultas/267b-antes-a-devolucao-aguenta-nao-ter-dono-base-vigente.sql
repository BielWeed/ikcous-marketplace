-- 267b - ANTES de aplicar a migration 20261715000000 (a devolucao aguenta nao ter dono): confirma, POR OBJETO, a base de
-- antes: devolucoes.user_id obrigatorio, as duas funcoes de aviso com o corpo VIGENTE (md5 da 20261645000000 e da
-- 20261225000000) e o gatilho ligado. A coluna origem pode existir no formato desta migration (sobra de um rollback, que
-- nao apaga coluna). E' a consulta de AUSENCIA (`ausenciaConfirmadaPor`) do lote.
-- SO LEITURA, um unico SELECT, so catalogo: nenhuma linha de dado e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 7 linhas. Tudo `true` = a loja
-- esta na base de antes; uma loja que JA tem a migration reprova aqui de proposito, nas linhas dos corpos.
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
  SELECT 'devolucoes.user_id e obrigatorio (NOT NULL), como antes',
         'sim',
         COALESCE((SELECT CASE WHEN a.attnotnull THEN 'sim' ELSE 'nao' END FROM pg_attribute a
                    WHERE a.attrelid = to_regclass('public.devolucoes') AND a.attname = 'user_id' AND NOT a.attisdropped), 'AUSENTE')
  UNION ALL
  SELECT 'devolucoes.origem: ausente, ou ja no formato desta migration (text NOT NULL DEFAULT cliente, sobra de rollback)',
         'sim',
         CASE WHEN to_regclass('public.devolucoes') IS NULL THEN 'AUSENTE'
              WHEN COALESCE((SELECT a.atttypid = 'text'::regtype AND a.attnotnull
                   AND COALESCE(pg_get_expr(d.adbin, d.adrelid), '') = '''cliente''::text'
              FROM pg_attribute a
              LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
             WHERE a.attrelid = to_regclass('public.devolucoes') AND a.attname = 'origem' AND NOT a.attisdropped), true) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'devolucao_avisa_o_cliente: corpo vigente da 20261645000000 (md5)',
         '68792e520aa47e6e62330718430d82a8',
         COALESCE((SELECT f.m FROM fn f WHERE f.chave = 'avisa'), 'AUSENTE')
  UNION ALL
  SELECT 'devolucao__avisar_reembolso: corpo vigente da 20261225000000 (md5)',
         '769267b826e4629b91da056c28b393da',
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
