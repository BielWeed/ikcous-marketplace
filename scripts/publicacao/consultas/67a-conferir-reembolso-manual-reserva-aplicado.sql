-- Somente catalogo, rol fechado de quatro linhas. Nenhum pedido ou dado de cliente.
-- SUCESSORA: a 20261659000000 (a peca de produto excluido fica fora do estoque) mantem os corpos e so acrescenta o bloco do produto
-- excluido; os corpos dela contam como os desta (a 215a confere qual).
-- SUCESSORA: a 20261683000000 (a troca baixa do estoque a peca entregue) acrescenta p_entregues (DEFAULT NULL) e fixa search_path
-- vazio; o corpo dela conta como o desta, na assinatura e no search_path dela (a 236a confere qual).
WITH f AS (
  SELECT p.*, l.lanname FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang
  -- A 20261683000000 troca a assinatura (+ p_entregues): sem a de 5 parametros, vale a dela.
  WHERE p.oid=COALESCE(to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)'),
                       to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)'))
), itens(item, esperado, vivo) AS (
  SELECT 'admin_devolucao_concluir: unica assinatura conhecida', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace
      AND proname='admin_devolucao_concluir')=1 AND EXISTS(SELECT 1 FROM f) THEN 'sim' ELSE 'nao' END
  UNION ALL
  -- O corpo da 343 OU o da sucessora dela, a 20261395200000 (so acrescenta o bloco das travas antes do laco): a sucessora conta como o da 343.
  SELECT 'admin_devolucao_concluir: corpo exato (md5)', 'ea651d52157521c0fe7ffccc948b4b1a',
    COALESCE((SELECT CASE WHEN md5(replace(prosrc,chr(13),'')) IN ('a152c8dcd7cf6d1e05e5aff128d6c45e', '1a548896acb8248f1b1771d765c92fcb', 'd146dc7aefb07a0bf580ed7265d9453e', 'b55bf2488a1d5165afddaa4d103d3e18', '9ec7a021b965b7abdc77bc4b2b900c35', 'e375104ef378c7271050b3626086215f')
                         THEN 'ea651d52157521c0fe7ffccc948b4b1a' ELSE md5(replace(prosrc,chr(13),'')) END FROM f),'AUSENTE')
  UNION ALL
  SELECT 'admin_devolucao_concluir: atributos preservados', 'sim',
    CASE WHEN COALESCE((SELECT prosecdef AND prorettype='jsonb'::regtype AND NOT proretset
      AND lanname='plpgsql' AND provolatile='v'
      AND (proconfig=ARRAY['search_path=public']
           OR (md5(replace(prosrc,chr(13),''))='e375104ef378c7271050b3626086215f' AND proconfig=ARRAY['search_path=""'])) FROM f),false)
      THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'admin_devolucao_concluir: authenticated permitido, PUBLIC e anon sem', 'sim',
    CASE WHEN COALESCE((SELECT has_function_privilege('authenticated',oid,'EXECUTE')
      AND NOT has_function_privilege('anon',oid,'EXECUTE') AND NOT EXISTS (
        SELECT 1 FROM aclexplode(COALESCE(proacl,acldefault('f',proowner))) a
        WHERE a.grantee=0 AND a.privilege_type='EXECUTE') FROM f),false)
      THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo=esperado AS ok FROM itens ORDER BY ok,item;
