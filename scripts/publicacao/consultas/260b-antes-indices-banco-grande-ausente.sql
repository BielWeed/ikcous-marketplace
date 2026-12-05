-- 260b-antes-indices-banco-grande-ausente: ANTES da 20261707000000 (ou depois do rollback-manual dela).
-- SO LEITURA, somente catalogo, rol fechado de 9 linhas. Nao le nenhuma linha de tabela de usuario e nao chama funcao alguma.
-- Confere que nenhuma relacao em public ocupa qualquer um dos 7 nomes de indice e que as 4 tabelas e 17 colunas/tipos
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
    ('marketplace_orders', 'status', 'text'),
    ('marketplace_orders', 'payment_status', 'text'),
    ('marketplace_orders', 'created_at', 'timestamp with time zone'),
    ('marketplace_orders', 'updated_at', 'timestamp with time zone'),
    ('marketplace_orders', 'paid_at', 'timestamp with time zone'),
    ('marketplace_orders', 'expires_at', 'timestamp with time zone'),
    ('marketplace_orders', 'gateway_payment_id', 'text'),
    ('marketplace_order_history', 'order_id', 'uuid'),
    ('marketplace_order_history', 'new_status', 'text'),
    ('marketplace_order_history', 'created_at', 'timestamp with time zone'),
    ('devolucoes', 'order_id', 'uuid'),
    ('devolucoes', 'status', 'text'),
    ('devolucoes', 'valor_reembolso', 'numeric(12,2)'),
    ('devolucoes', 'reembolso_manual', 'boolean'),
    ('reviews', 'created_at', 'timestamp with time zone'),
    ('reviews', 'status', 'text')
  ) AS v(tabela, coluna, tipo)
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_entregues_sem_pagamento: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_marketplace_orders_entregues_sem_pagamento') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_cancelados_pagos: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_marketplace_orders_cancelados_pagos') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_reconciliacao_pendente: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_marketplace_orders_reconciliacao_pendente') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_payment_status_created_id: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_marketplace_orders_payment_status_created_id') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_order_history_cancelado_por_pedido: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_order_history_cancelado_por_pedido') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_devolucoes_reembolso_manual_concluida: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_devolucoes_reembolso_manual_concluida') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_reviews_status_pendente: ainda NAO existe (nenhuma relacao com esse nome em public)', 'sim',
    CASE WHEN NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = 'idx_reviews_status_pendente') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'a base que o pre-voo exige: marketplace_orders, marketplace_order_history, devolucoes e reviews com as colunas e tipos lidos', 'sim',
    CASE WHEN (SELECT bool_and(existe) FROM col) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
