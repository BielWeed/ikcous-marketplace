-- 253a-conferir-o-cupom-secreto-tem-limite-de-tentativas-aplicado: DEPOIS da 20261702000000 (validate_coupon_secure_v2 md5 9b04d9adc385f197b58269411a9db345, e as
-- duas funcoes novas: cupom_secreto_reservar_tentativa md5 d3ef68cce49f31fbc50fa8b31c15e806 e cupom_secreto_devolver_tentativa md5 bc3dc8ed9eebf0ed903dbacfe2188140,
-- e a tabela cupom_tentativas_contadores com RLS ligada e sem privilegio para anon nem authenticated).
-- SO LEITURA, so catalogo; rol fechado de 7 linhas (o mesmo da 253b). Nao le cupom, pedido nem contador e nao chama nenhuma funcao. Comportamento (o teto de tentativas
-- por conta e por loja, a mesma frase para codigo inexistente, vencido e esgotado, vitrine e exclusivo da propria conta intactos, a tentativa que acerta nao gasta o teto,
-- o bloqueio que expira, mutantes, rollback byte a byte, corrida de duas conexoes) provado por tests/banco/o-cupom-secreto-tem-limite-de-tentativas-viva.cjs no CI.
WITH alvo(nome, assinatura, argumentos, retorno) AS (
  VALUES
    ('validate_coupon_secure_v2', 'public.validate_coupon_secure_v2(text,numeric)', 'p_code text, p_subtotal numeric', 'jsonb'),
    ('cupom_secreto_reservar_tentativa', 'public.cupom_secreto_reservar_tentativa(uuid)', 'p_uid uuid', 'boolean'),
    ('cupom_secreto_devolver_tentativa', 'public.cupom_secreto_devolver_tentativa(uuid)', 'p_uid uuid', 'void')
), fn AS (
  SELECT t.nome,
    (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) AS n,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset
     AND pg_get_function_arguments(p.oid) = t.argumentos AND pg_get_function_result(p.oid) = t.retorno, false) AS atributos,
    CASE WHEN t.nome = 'validate_coupon_secure_v2'
      THEN COALESCE(has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                           WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false)
      ELSE COALESCE(has_function_privilege('service_role', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                           WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false)
    END AS acl
  FROM alvo t
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), tabela AS (
  SELECT COALESCE(
    (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attnum)
       FROM pg_attribute a
      WHERE a.attrelid = to_regclass('public.cupom_tentativas_contadores') AND a.attnum > 0 AND NOT a.attisdropped)
      = 'chave:text:true,janela:timestamp with time zone:true,n:integer:true'
    AND (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.cupom_tentativas_contadores'))
    AND NOT has_table_privilege('anon', to_regclass('public.cupom_tentativas_contadores'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT has_table_privilege('authenticated', to_regclass('public.cupom_tentativas_contadores'), 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT EXISTS (SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) x
                     WHERE c.oid = to_regclass('public.cupom_tentativas_contadores') AND x.grantee = 0), false) AS certa
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'validate_coupon_secure_v2: corpo exato (md5)', '9b04d9adc385f197b58269411a9db345',
    COALESCE((SELECT h FROM fn WHERE nome = 'validate_coupon_secure_v2'), 'AUSENTE')
  UNION ALL
  SELECT 'validate_coupon_secure_v2: uma so, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public, jsonb) e EXECUTE de anon e authenticated, sem PUBLIC', 'sim',
    CASE WHEN (SELECT n = 1 AND atributos AND acl FROM fn WHERE nome = 'validate_coupon_secure_v2') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'cupom_secreto_reservar_tentativa: corpo exato (md5)', 'd3ef68cce49f31fbc50fa8b31c15e806',
    COALESCE((SELECT h FROM fn WHERE nome = 'cupom_secreto_reservar_tentativa'), 'AUSENTE')
  UNION ALL
  SELECT 'cupom_secreto_devolver_tentativa: corpo exato (md5)', 'bc3dc8ed9eebf0ed903dbacfe2188140',
    COALESCE((SELECT h FROM fn WHERE nome = 'cupom_secreto_devolver_tentativa'), 'AUSENTE')
  UNION ALL
  SELECT 'as duas funcoes do contador: uma so cada, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE so do service_role', 'sim',
    CASE WHEN (SELECT bool_and(n = 1 AND atributos AND acl) FROM fn WHERE nome IN ('cupom_secreto_reservar_tentativa', 'cupom_secreto_devolver_tentativa')) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'cupom_tentativas_contadores: tabela como a migration a cria, RLS ligada e nenhum privilegio para PUBLIC, anon nem authenticated', 'sim',
    CASE WHEN (SELECT certa FROM tabela) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
