-- 247b-antes-o-banco-diz-o-seu-nivel-ausente: ANTES da 20261694000000. SO LEITURA, so catalogo; rol fechado de 5 linhas (o mesmo da
-- 247a). Confere as premissas do pre-voo: o ledger supabase_migrations.schema_migrations com a coluna version em texto e a funcao
-- public.nivel_do_banco() AUSENTE (ou uma so, com o corpo desta migration, md5 b1cf02500925da0fcc8b859a85b91b33, para uma reaplicacao
-- idempotente). NAO le nenhuma linha do ledger e NAO chama a funcao. Tudo ok = pode aplicar; qualquer false = PARE (o pre-voo da
-- migration recusaria).
WITH fn AS (
  SELECT (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'nivel_do_banco') AS n,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=""']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proisstrict AND NOT p.proretset
     AND pg_get_function_identity_arguments(p.oid) = ''
     AND pg_get_function_result(p.oid) = 'bigint', false) AS atributos,
    COALESCE(has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT to_regprocedure('public.nivel_do_banco()') AS oid) t
  LEFT JOIN pg_proc p ON p.oid = t.oid
  LEFT JOIN pg_language l ON l.oid = p.prolang
), ledger AS (
  SELECT EXISTS (SELECT 1 FROM pg_attribute a
                  WHERE a.attrelid = to_regclass('supabase_migrations.schema_migrations')
                    AND a.attname = 'version' AND a.attnum > 0 AND NOT a.attisdropped
                    AND format_type(a.atttypid, a.atttypmod) = 'text') AS certo
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END,
    (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0
  UNION ALL
  SELECT 'nivel_do_banco: corpo exato (md5)', 'AUSENTE ou b1cf02500925da0fcc8b859a85b91b33',
    COALESCE((SELECT h FROM fn), 'AUSENTE'),
    COALESCE((SELECT n = 0 OR (n = 1 AND h = 'b1cf02500925da0fcc8b859a85b91b33') FROM fn), false)
  UNION ALL
  SELECT 'nivel_do_banco: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path vazio, bigint, uma so)',
    'AUSENTE ou sim',
    CASE WHEN (SELECT n FROM fn) = 0 THEN 'AUSENTE' WHEN (SELECT n = 1 AND atributos FROM fn) THEN 'sim' ELSE 'nao' END,
    COALESCE((SELECT n = 0 OR (n = 1 AND atributos) FROM fn), false)
  UNION ALL
  SELECT 'nivel_do_banco: EXECUTE anon e authenticated, sem PUBLIC nem service_role', 'AUSENTE ou sim',
    CASE WHEN (SELECT n FROM fn) = 0 THEN 'AUSENTE' WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END,
    COALESCE((SELECT n = 0 OR acl FROM fn), false)
  UNION ALL
  SELECT 'o ledger supabase_migrations.schema_migrations tem a coluna version em texto', 'sim',
    CASE WHEN (SELECT certo FROM ledger) THEN 'sim' ELSE 'nao' END,
    (SELECT certo FROM ledger)
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
