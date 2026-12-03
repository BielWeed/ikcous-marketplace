-- 254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado: DEPOIS da 20261705000000 (a funcao NOVA public.privacidade_da_loja_para_a_gestao(p_chave text),
-- md5 6f41942b5eb856698c41088a9fe78aad; saude_da_loja() NAO muda e segue sem privacidade_dias).
-- SO LEITURA, so catalogo; rol fechado de 6 linhas (o mesmo da 254b): controle; o corpo exato (md5), os atributos e a ACL da funcao nova; as premissas das duas tabelas que ela le; e que a leitura
-- PUBLICA (saude_da_loja) nao diz privacidade_dias. Nao le linha do hash da chave nem pedido de privacidade e NAO chama a funcao (ela pede a chave da loja, que a ficha nao tem).
-- Comportamento (anon sem chave recusado, chave certa le, nulo sem pedido, a idade do aberto mais antigo, atendido e recusado nao contam, -infinity e futuro sem erro, nada vaza, mutantes,
-- rollback) provado por tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs no CI. Tudo ok = aplicado; qualquer false = PARE e leia a linha.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_identity_arguments(p.oid) = 'p_chave text' AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'privacidade_da_loja_para_a_gestao') = 1, false) AS atributos,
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
  SELECT p.prosrc, md5(replace(p.prosrc, chr(13), '')) AS h
  FROM pg_proc p WHERE p.oid = to_regprocedure('public.saude_da_loja()')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: corpo exato (md5)', '6f41942b5eb856698c41088a9fe78aad',
    COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, pg_temp, p_chave text, jsonb, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'privacidade_da_loja_para_a_gestao: EXECUTE anon e authenticated, sem PUBLIC nem service_role', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'as tabelas que ela le: assinatura_da_loja_chave (forma da 20261399998000) e pedidos_de_privacidade (situacao, criado_em)', 'sim',
    CASE WHEN (SELECT certo FROM premissas) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'saude_da_loja: a leitura publica nao expoe privacidade_dias (corpo da 20261695000000 antes; sem a palavra depois)', 'sem privacidade_dias',
    CASE WHEN NOT EXISTS (SELECT 1 FROM saude) THEN 'saude_da_loja AUSENTE'
         WHEN position('privacidade_dias' IN (SELECT prosrc FROM saude)) = 0 THEN 'sem privacidade_dias'
         ELSE 'COM privacidade_dias' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
