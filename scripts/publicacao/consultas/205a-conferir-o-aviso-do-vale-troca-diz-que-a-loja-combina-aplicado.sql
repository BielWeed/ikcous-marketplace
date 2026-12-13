-- 205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado: DEPOIS da 20261645000000. SO LEITURA, somente catalogo, rol
-- fechado de 3 linhas (o mesmo da 205b). Confirma que devolucao_avisa_o_cliente tem o corpo desta migration (md5 68792e520aa47e6e62330718430d82a8: o
-- aviso do vale-troca diz que a loja combina o vale, nao que ele foi emitido), os atributos e a ACL de sempre e o gatilho ligado.
-- NAO le nenhuma devolucao nem aviso. Tudo true = aplicado; qualquer false = PARE e leia a linha. Depois do rollback-manual, a
-- linha do corpo reprova (volta o 56502b960dcf3e136c1d0d5c41091c20 da 20261241000000).
WITH fn AS (
  -- A 20261715000000 só acrescenta a guarda de devolução sem dono: o corpo dela vale como o desta (267a o confere).
  SELECT CASE md5(replace(p.prosrc, chr(13), '')) WHEN 'c3e6740e595295169607e93655f3803f' THEN '68792e520aa47e6e62330718430d82a8' ELSE md5(replace(p.prosrc, chr(13), '')) END AS h,
         p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
           AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.provolatile = 'v' AND NOT p.proretset
           AND pg_get_function_result(p.oid) = 'trigger' AND p.pronargs = 0
           AND (SELECT count(*) FROM pg_catalog.pg_proc q
                WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'devolucao_avisa_o_cliente') = 1
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AS atributos
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.devolucao_avisa_o_cliente()')
), gat AS (
  SELECT count(*) AS n,
         COALESCE(bool_and(t.tgrelid = to_regclass('public.devolucoes')
           AND t.tgfoid = to_regprocedure('public.devolucao_avisa_o_cliente()') AND t.tgenabled = 'O'), false) AS certo
  FROM pg_catalog.pg_trigger t
  WHERE NOT t.tgisinternal AND t.tgname = 'tr_devolucao_avisa_o_cliente'
), itens(item, esperado, vivo, ok) AS (
  SELECT 'devolucao_avisa_o_cliente: corpo exato (md5), o aviso do vale diz que a loja combina',
         '68792e520aa47e6e62330718430d82a8',
         COALESCE((SELECT h FROM fn), 'AUSENTE'),
         COALESCE((SELECT h FROM fn) = '68792e520aa47e6e62330718430d82a8', false)
  UNION ALL
  SELECT 'devolucao_avisa_o_cliente: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated',
         'sim',
         COALESCE((SELECT CASE WHEN atributos THEN 'sim' ELSE 'nao' END FROM fn), 'AUSENTE'),
         COALESCE((SELECT atributos FROM fn), false)
  UNION ALL
  SELECT 'tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao',
         'sim',
         CASE WHEN gat.n = 0 THEN 'ausente' WHEN gat.n = 1 AND gat.certo THEN 'sim' ELSE 'nao' END,
         gat.n = 1 AND gat.certo
  FROM gat
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
