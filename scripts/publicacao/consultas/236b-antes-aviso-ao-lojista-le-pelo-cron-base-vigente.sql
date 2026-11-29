-- 236b-antes-aviso-ao-lojista-le-pelo-cron-base-vigente
-- Só catálogo: não lê dados de pedido nem de aviso.
WITH tabela AS (
  SELECT oid, relacl, relowner, relrowsecurity
    FROM pg_class
   WHERE oid = to_regclass('public.avisos_ao_lojista') AND relkind = 'r'
), itens(item, esperado, vivo) AS (
  SELECT 'avisos_ao_lojista: tabela com RLS', 'sim',
    COALESCE((SELECT CASE WHEN relrowsecurity THEN 'sim' ELSE 'nao' END FROM tabela), 'ausente')
  UNION ALL SELECT 'avisos_ao_lojista: sem leitura publica ou do cliente', 'sim',
    COALESCE((
      SELECT CASE WHEN NOT has_any_column_privilege('anon', oid, 'SELECT')
                    AND NOT has_any_column_privilege('authenticated', oid, 'SELECT')
                    AND NOT EXISTS (
                      SELECT 1 FROM aclexplode(COALESCE(relacl, acldefault('r', relowner))) a
                       WHERE a.grantee = 0 AND a.privilege_type = 'SELECT'
                    )
                  THEN 'sim' ELSE 'nao' END FROM tabela
    ), 'ausente')
  UNION ALL SELECT 'service_role: ignora RLS', 'sim',
    COALESCE((SELECT CASE WHEN rolbypassrls THEN 'sim' ELSE 'nao' END
                FROM pg_roles WHERE rolname = 'service_role'), 'ausente')
  UNION ALL SELECT 'service_role: leitura de avisos_ao_lojista', 'nao',
    COALESCE((
      SELECT CASE WHEN has_table_privilege('service_role', oid, 'SELECT')
                  THEN 'sim' ELSE 'nao' END FROM tabela
    ), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
