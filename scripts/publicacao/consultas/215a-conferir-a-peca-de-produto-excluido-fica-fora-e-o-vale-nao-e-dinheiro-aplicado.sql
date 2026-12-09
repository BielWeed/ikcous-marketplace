-- 215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado: DEPOIS da 20261659000000. SO LEITURA, somente catalogo,
-- rol fechado de 7 linhas (o mesmo da 215b). Confirma que as quatro funcoes tem o corpo desta migration: devolver_estoque
-- (md5 e42582a472fd79ba987c11f161ad9a7a) e admin_devolucao_concluir (md5 9ec7a021b965b7abdc77bc4b2b900c35) deixam a peca de produto EXCLUIDO fora
-- do estoque e do cantinho (a conclusao a conta em 'fora_do_estoque'), resolver_peca_sem_tamanho (md5 115378a67cd4f89b73129aeec4c46a7f) recusa
-- o tamanho de produto excluido e get_admin_analytics_v2 (md5 1624212a7096b6f49a80370b30191a15) nao conta o vale-troca como dinheiro devolvido;
-- os atributos e a ACL de sempre; e as colunas que a regra nova le. NAO le nenhuma linha de pedido, devolucao, produto nem peca e
-- NAO chama funcao nenhuma. Tudo true = aplicado; qualquer false = PARE e leia a linha. Depois do rollback-manual as linhas dos corpos
-- reprovam (voltam os da 20261657000000, da 20261642000000 e da 20261399995000).
-- SUCESSORA: a 20261662000000 (o frete de ida so sai do lucro quando foi devolvido) troca so o dinheiro devolvido (o reembolso que nao saiu vale 0, o frete de ida so quando foi devolvido) nas duas copias do
-- CTE devs de get_admin_analytics_v2; o corpo dela conta como o desta (a 218a confere qual).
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
    AND p.proname IN ('devolver_estoque', 'admin_devolucao_concluir', 'resolver_peca_sem_tamanho', 'get_admin_analytics_v2')
), atributos AS (
  SELECT count(*) = 4
         AND count(DISTINCT f.nome) = 4
         AND bool_and(f.comum)
         AND bool_and(CASE f.nome
               WHEN 'devolver_estoque' THEN pg_get_function_result(f.oid) = 'integer'
                 AND pg_get_function_arguments(f.oid) = 'p_order_id uuid'
                 AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
               WHEN 'admin_devolucao_concluir' THEN pg_get_function_result(f.oid) = 'jsonb'
                 AND (pg_get_function_arguments(f.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text'
                      OR (f.h = 'e375104ef378c7271050b3626086215f' AND pg_get_function_arguments(f.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb'))
                 AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
                 AND has_function_privilege('service_role', f.oid, 'EXECUTE')
               WHEN 'resolver_peca_sem_tamanho' THEN pg_get_function_result(f.oid) = 'jsonb'
                 AND pg_get_function_arguments(f.oid) = 'p_peca_id uuid, p_variant_id uuid'
                 AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
                 AND NOT has_function_privilege('service_role', f.oid, 'EXECUTE')
               ELSE pg_get_function_result(f.oid) = 'json'
                 AND pg_get_function_arguments(f.oid) = 'p_limit_days integer DEFAULT 90'
                 AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
                 AND has_function_privilege('service_role', f.oid, 'EXECUTE')
             END) AS certos
  FROM fn f
), colunas AS (
  SELECT count(*) = 4 AS certo
    FROM pg_catalog.pg_attribute a
   WHERE NOT a.attisdropped AND a.attnum > 0
     AND ((a.attrelid = to_regclass('public.produtos') AND a.attname IN ('id', 'deleted_at'))
       OR (a.attrelid = to_regclass('public.product_variants') AND a.attname IN ('id', 'product_id')))
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END,
         EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT 'devolver_estoque: corpo esperado (md5)', 'e42582a472fd79ba987c11f161ad9a7a',
         COALESCE((SELECT h FROM fn WHERE nome = 'devolver_estoque' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'devolver_estoque' LIMIT 1) = 'e42582a472fd79ba987c11f161ad9a7a', false)
  UNION ALL
  SELECT 'admin_devolucao_concluir: corpo esperado (md5)', '9ec7a021b965b7abdc77bc4b2b900c35',
         COALESCE((SELECT CASE WHEN h = 'e375104ef378c7271050b3626086215f' THEN '9ec7a021b965b7abdc77bc4b2b900c35' ELSE h END FROM fn WHERE nome = 'admin_devolucao_concluir' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'admin_devolucao_concluir' LIMIT 1) IN ('9ec7a021b965b7abdc77bc4b2b900c35', 'e375104ef378c7271050b3626086215f'), false)
  UNION ALL
  SELECT 'resolver_peca_sem_tamanho: corpo esperado (md5)', '115378a67cd4f89b73129aeec4c46a7f',
         COALESCE((SELECT h FROM fn WHERE nome = 'resolver_peca_sem_tamanho' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'resolver_peca_sem_tamanho' LIMIT 1) = '115378a67cd4f89b73129aeec4c46a7f', false)
  UNION ALL
  SELECT 'get_admin_analytics_v2: corpo esperado (md5)', '1624212a7096b6f49a80370b30191a15',
         COALESCE((SELECT CASE WHEN h IN ('b6cb9b487fdc4b603ce9313b46184897', 'f15c05d4a4009eb7115e66880bfb97aa', '9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25') THEN '1624212a7096b6f49a80370b30191a15' ELSE h END FROM fn WHERE nome = 'get_admin_analytics_v2' LIMIT 1), 'AUSENTE'),
         COALESCE((SELECT h FROM fn WHERE nome = 'get_admin_analytics_v2' LIMIT 1) IN ('1624212a7096b6f49a80370b30191a15', 'b6cb9b487fdc4b603ce9313b46184897', 'f15c05d4a4009eb7115e66880bfb97aa', '9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25'), false)
  UNION ALL
  SELECT 'as quatro funcoes: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, assinatura e EXECUTE de sempre',
         'sim',
         CASE WHEN atributos.certos THEN 'sim' ELSE 'nao' END,
         COALESCE(atributos.certos, false)
  FROM atributos
  UNION ALL
  SELECT 'produtos (id, deleted_at) e product_variants (id, product_id): as colunas que a regra nova le',
         'sim',
         CASE WHEN colunas.certo THEN 'sim' ELSE 'nao' END,
         colunas.certo
  FROM colunas
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
