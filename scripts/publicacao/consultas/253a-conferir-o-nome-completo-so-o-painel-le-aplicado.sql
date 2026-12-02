-- 253a-conferir-o-nome-completo-so-o-painel-le-aplicado: DEPOIS da 20261702000000 (anon e authenticated sem full_name nem SELECT de tabela; SELECT so das 5 colunas publicas).
-- SO LEITURA, so catalogo; o MESMO rol fechado de 9 linhas da 253b. Nao le nenhum perfil e nao muda privilegio.
-- Comportamento provado por tests/banco/o-nome-completo-so-o-painel-le-viva.cjs no CI.
WITH tb AS (
  SELECT c.oid, c.relrowsecurity AS rls, c.relacl, c.relowner FROM pg_class c WHERE c.oid = to_regclass('public.public_profiles')
), cols AS (
  SELECT a.attname::text AS nome, a.attacl FROM pg_attribute a
   WHERE a.attrelid = (SELECT oid FROM tb) AND a.attnum > 0 AND NOT a.attisdropped
), itens(item, esperado, vivo) AS (
  SELECT 'controle: tabelas de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r') > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'public_profiles: RLS ligada e as 6 colunas conhecidas', 'sim',
    CASE WHEN COALESCE((SELECT rls FROM tb), false)
          AND (SELECT array_agg(nome ORDER BY nome COLLATE "C") FROM cols)
              = ARRAY['avatar_url', 'cover_url', 'created_at', 'full_name', 'id', 'nome_publico']
         THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'public_profiles: authenticated le full_name', 'nao',
    COALESCE((SELECT CASE WHEN has_column_privilege('authenticated', (SELECT oid FROM tb), 'full_name', 'SELECT') THEN 'sim' ELSE 'nao' END
                FROM cols WHERE nome = 'full_name'), 'AUSENTE')
  UNION ALL
  SELECT 'public_profiles: anon le full_name', 'nao',
    COALESCE((SELECT CASE WHEN has_column_privilege('anon', (SELECT oid FROM tb), 'full_name', 'SELECT') THEN 'sim' ELSE 'nao' END
                FROM cols WHERE nome = 'full_name'), 'AUSENTE')
  UNION ALL
  SELECT 'public_profiles: SELECT da tabela inteira para anon e authenticated', 'nao',
    CASE WHEN NOT EXISTS (SELECT 1 FROM tb) THEN 'AUSENTE'
         WHEN has_table_privilege('anon', (SELECT oid FROM tb), 'SELECT')
          AND has_table_privilege('authenticated', (SELECT oid FROM tb), 'SELECT') THEN 'sim'
         WHEN NOT has_table_privilege('anon', (SELECT oid FROM tb), 'SELECT')
          AND NOT has_table_privilege('authenticated', (SELECT oid FROM tb), 'SELECT') THEN 'nao'
         ELSE 'parcial' END
  UNION ALL
  SELECT 'public_profiles: anon e authenticated leem id, avatar_url, created_at, cover_url e nome_publico', 'sim',
    CASE WHEN (SELECT count(*) FROM cols, (VALUES ('anon'), ('authenticated')) AS p(papel)
                WHERE cols.nome IN ('id', 'avatar_url', 'created_at', 'cover_url', 'nome_publico')
                  AND has_column_privilege(p.papel::name, (SELECT oid FROM tb), cols.nome, 'SELECT')) = 10
         THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'public_profiles: grants por coluna (quantos)', '10',
    COALESCE((SELECT count(*)::text FROM cols CROSS JOIN LATERAL aclexplode(cols.attacl) g WHERE cols.attacl IS NOT NULL), 'AUSENTE')
  UNION ALL
  SELECT 'public_profiles: service_role le a tabela inteira', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM tb) AND has_table_privilege('service_role', (SELECT oid FROM tb), 'SELECT') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'public_profiles: PUBLIC sem privilegio e anon/authenticated fora de pg_read_all_data', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM tb)
          AND NOT EXISTS (SELECT 1 FROM tb CROSS JOIN LATERAL aclexplode(COALESCE(tb.relacl, acldefault('r', tb.relowner))) x WHERE x.grantee = 0)
          AND NOT EXISTS (SELECT 1 FROM cols CROSS JOIN LATERAL aclexplode(cols.attacl) x WHERE cols.attacl IS NOT NULL AND x.grantee = 0)
          AND NOT pg_has_role('anon', 'pg_read_all_data', 'MEMBER')
          AND NOT pg_has_role('authenticated', 'pg_read_all_data', 'MEMBER')
         THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
