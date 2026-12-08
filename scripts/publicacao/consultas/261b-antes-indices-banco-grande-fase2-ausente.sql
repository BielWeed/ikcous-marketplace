-- 261b-antes-indices-banco-grande-fase2-ausente: ANTES da 20261708000000 (ou depois do rollback-manual dela).
-- SO LEITURA, somente catalogo, rol fechado de 4 linhas. Nao le nenhuma linha de tabela de usuario e nao chama funcao alguma.
-- Confere que nenhuma relacao em public ocupa qualquer um dos 2 nomes de indice e que as 2 tabelas e 4 colunas/tipos
-- exigidas pelo pre-voo da migration estao presentes. Tudo ok = pronto para aplicar; qualquer false = PARE.
WITH col AS (
  SELECT v.tabela, v.coluna, v.tipo,
         EXISTS (
           SELECT 1
             FROM pg_attribute a
             JOIN pg_class c ON c.oid = a.attrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = v.tabela
              AND c.relkind = 'r'
              AND a.attname = v.coluna
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND format_type(a.atttypid, a.atttypmod) = v.tipo
         ) AS existe
  FROM (VALUES
    ('marketplace_orders', 'id', 'uuid'),
    ('marketplace_orders', 'user_id', 'uuid'),
    ('marketplace_orders', 'status', 'text'),
    ('questions', 'created_at', 'timestamp with time zone')
  ) AS v(tabela, coluna, tipo)
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_user_delivered: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_marketplace_orders_user_delivered') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_questions_created_at_desc: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_questions_created_at_desc') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'a base que o pre-voo exige: marketplace_orders e questions com as colunas e tipos lidos', 'sim',
    CASE WHEN (SELECT bool_and(existe) FROM col) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
