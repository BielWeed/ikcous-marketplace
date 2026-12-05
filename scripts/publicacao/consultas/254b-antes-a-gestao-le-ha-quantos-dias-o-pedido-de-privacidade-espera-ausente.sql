-- 254b-antes-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-ausente: ANTES da 20261705000000 (ou depois do rollback-manual dela). SO LEITURA, so catalogo; rol fechado de 6 linhas (o mesmo da 254a).
-- Confere as premissas do pre-voo: a funcao public.privacidade_da_loja_para_a_gestao(text) AUSENTE (ou uma so, com o corpo desta migration, md5 6f41942b5eb856698c41088a9fe78aad, para uma reaplicacao
-- idempotente); a tabela do hash da chave (20261399998000) e a de pedidos de privacidade (20261238000000) com a forma que a funcao le; e saude_da_loja() com o corpo VIGENTE, o da 20261695000000
-- (md5 8b09844077bd5ff91a9c822065adf743, sem privacidade_dias): a leitura publica nunca teve o numero e esta migration nao o poe la. Nao le linha do hash nem pedido e NAO chama nenhuma funcao.
-- Tudo ok = pode aplicar; qualquer false = PARE (o pre-voo da migration recusaria).
WITH fn AS (
  SELECT (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'privacidade_da_loja_para_a_gestao') AS n,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_identity_arguments(p.oid) = 'p_chave text' AND pg_get_function_result(p.oid) = 'jsonb', false) AS atributos,
    COALESCE(has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT to_regprocedure('public.privacidade_da_loja_para_a_gestao(text)') AS oid) t
  LEFT JOIN pg_proc p ON p.oid = t.oid
  LEFT JOIN pg_language l ON l.oid = p.prolang
), premissas AS (
  SELECT (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
            FROM pg_attribute a
           WHERE a.attrelid = to_regclass('public.assinatura_da_loja_chave') AND a.attnum > 0 AND NOT a.attisdropped)
         = 'chave_hash:text:true,criada_em:timestamp with time zone:true,id:smallint:true'
     AND (SELECT count(*) FROM pg_attribute a
           WHERE a.attrelid = to_regclass('public.pedidos_de_privacidade') AND a.attnum > 0 AND NOT a.attisdropped
             AND ((a.attname = 'situacao' AND a.atttypid = 'text'::regtype)
               OR (a.attname = 'criado_em' AND a.atttypid = 'timestamptz'::regtype))) = 2 AS certo
), saude AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h
  FROM pg_proc p WHERE p.oid = to_regprocedure('public.saude_da_loja()')
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END,
    (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: corpo exato (md5)', 'AUSENTE ou 6f41942b5eb856698c41088a9fe78aad',
    COALESCE((SELECT h FROM fn), 'AUSENTE'),
    COALESCE((SELECT n = 0 OR (n = 1 AND h = '6f41942b5eb856698c41088a9fe78aad') FROM fn), false)
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, pg_temp, p_chave text, jsonb, uma so)',
    'AUSENTE ou sim',
    CASE WHEN (SELECT n FROM fn) = 0 THEN 'AUSENTE' WHEN (SELECT n = 1 AND atributos FROM fn) THEN 'sim' ELSE 'nao' END,
    COALESCE((SELECT n = 0 OR (n = 1 AND atributos) FROM fn), false)
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: EXECUTE anon e authenticated, sem PUBLIC nem service_role', 'AUSENTE ou sim',
    CASE WHEN (SELECT n FROM fn) = 0 THEN 'AUSENTE' WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END,
    COALESCE((SELECT n = 0 OR acl FROM fn), false)
  UNION ALL
  SELECT 'as tabelas que ela le: assinatura_da_loja_chave (forma da 20261399998000) e pedidos_de_privacidade (situacao, criado_em)', 'sim',
    CASE WHEN (SELECT certo FROM premissas) THEN 'sim' ELSE 'nao' END,
    COALESCE((SELECT certo FROM premissas), false)
  UNION ALL
  SELECT 'saude_da_loja: a leitura publica nao expoe privacidade_dias (corpo da 20261695000000 antes; sem a palavra depois)', '8b09844077bd5ff91a9c822065adf743',
    COALESCE((SELECT h FROM saude), 'AUSENTE'),
    COALESCE((SELECT h = '8b09844077bd5ff91a9c822065adf743' FROM saude), false)
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
