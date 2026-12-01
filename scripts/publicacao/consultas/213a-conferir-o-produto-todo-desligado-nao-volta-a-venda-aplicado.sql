-- 213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado: DEPOIS da 20261657000000. SO LEITURA, somente catalogo, rol
-- fechado de 3 linhas (o mesmo da 213b). Confirma que devolver_estoque (md5 c98a1d49d63e0174f4bdd95dcffc54f4) e admin_devolucao_concluir
-- (md5 b55bf2488a1d5165afddaa4d103d3e18) tem o corpo desta migration (a peca da variacao desligada de um produto SEM nenhuma variacao
-- ligada fica na propria variacao e nao credita o pai) e os atributos e a ACL de sempre. NAO le nenhuma linha de pedido, devolucao,
-- produto nem peca e NAO chama funcao nenhuma. Tudo true = aplicado; qualquer false = PARE e leia a linha. Depois do rollback-manual as
-- linhas dos corpos reprovam (voltam os da 20261653000000).
-- SUCESSORA: a 20261659000000 (a peca de produto excluido fica fora do estoque) so acrescenta o bloco do produto excluido aos corpos
-- da 20261657000000; os corpos dela contam como os da 1657 (a 215a confere qual).
-- SUCESSORA: a 20261683000000 (a troca baixa do estoque a peca entregue) mantem os corpos e acrescenta a peca entregue na troca,
-- com p_entregues (DEFAULT NULL) e search_path vazio na conclusao; o corpo dela conta como o desta, com a assinatura e o search_path
-- dela (a 236a confere qual).
WITH fn AS (
  SELECT p.proname::text AS nome, md5(replace(p.prosrc, chr(13), '')) AS h, p.oid,
         p.prosecdef AND (p.proconfig = ARRAY['search_path=public']::text[]
                          OR (p.proname = 'admin_devolucao_concluir' AND md5(replace(p.prosrc, chr(13), '')) = 'e375104ef378c7271050b3626086215f'
                              AND p.proconfig = ARRAY['search_path=""']::text[]))
           AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE') AS comum
  FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('devolver_estoque', 'admin_devolucao_concluir')
), atributos AS (
  SELECT count(*) = 2
         AND bool_and(f.comum)
         AND bool_and(CASE f.nome
               WHEN 'devolver_estoque' THEN pg_get_function_result(f.oid) = 'integer'
                 AND pg_get_function_arguments(f.oid) = 'p_order_id uuid'
                 AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
               ELSE pg_get_function_result(f.oid) = 'jsonb'
                 AND (pg_get_function_arguments(f.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text'
                      OR (f.h = 'e375104ef378c7271050b3626086215f' AND pg_get_function_arguments(f.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb'))
                 AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
                 AND has_function_privilege('service_role', f.oid, 'EXECUTE')
             END) AS certos
  FROM fn f
), itens(item, esperado, vivo, ok) AS (
  SELECT 'devolver_estoque: corpo esperado (md5)', 'c98a1d49d63e0174f4bdd95dcffc54f4',
         COALESCE((SELECT CASE WHEN h = 'e42582a472fd79ba987c11f161ad9a7a' THEN 'c98a1d49d63e0174f4bdd95dcffc54f4' ELSE h END FROM fn WHERE nome = 'devolver_estoque' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'devolver_estoque' LIMIT 1) IN ('c98a1d49d63e0174f4bdd95dcffc54f4', 'e42582a472fd79ba987c11f161ad9a7a'), false)
  UNION ALL
  SELECT 'admin_devolucao_concluir: corpo esperado (md5)', 'b55bf2488a1d5165afddaa4d103d3e18',
         COALESCE((SELECT CASE WHEN h IN ('9ec7a021b965b7abdc77bc4b2b900c35', 'e375104ef378c7271050b3626086215f') THEN 'b55bf2488a1d5165afddaa4d103d3e18' ELSE h END FROM fn WHERE nome = 'admin_devolucao_concluir' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'admin_devolucao_concluir' LIMIT 1) IN ('b55bf2488a1d5165afddaa4d103d3e18', '9ec7a021b965b7abdc77bc4b2b900c35', 'e375104ef378c7271050b3626086215f'), false)
  UNION ALL
  SELECT 'devolver_estoque e admin_devolucao_concluir: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, devolver_estoque sem EXECUTE de aplicacao, admin_devolucao_concluir so de authenticated e service_role',
         'sim',
         CASE WHEN atributos.certos THEN 'sim' ELSE 'nao' END,
         COALESCE(atributos.certos, false)
  FROM atributos
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
