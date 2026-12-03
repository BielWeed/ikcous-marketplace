-- 260a-conferir-indices-banco-grande-aplicado: DEPOIS da 20261707000000. SO LEITURA, somente catalogo, rol fechado de 8 linhas.
-- Nao le nenhuma linha de tabela de usuario e nao chama funcao alguma: roda por papel sem privilegio de tabela.
-- Confere os 7 indices aditivos puros do Grupo 1 (escala 300 / banco grande): cada um valido, pronto, vivo, nao unico,
-- na tabela certa, com indnatts/indnkeyatts/parcial corretos e definicao canonica exata de pg_get_indexdef(...) apos ' USING '.
WITH ix AS (
  SELECT v.nome, v.definicao,
         (SELECT substr(pg_get_indexdef(i.indexrelid), strpos(pg_get_indexdef(i.indexrelid), ' USING ') + 7)
            FROM pg_index i
           WHERE i.indexrelid = to_regclass(v.nome)
             AND i.indrelid = to_regclass(v.tabela)
             AND NOT i.indisunique
             AND i.indisvalid
             AND i.indisready
             AND i.indislive
             AND i.indnatts = v.indnatts
             AND i.indnkeyatts = v.indnkeyatts
             AND (i.indpred IS NOT NULL) = v.parcial
             AND i.indexprs IS NULL) AS vivo
  FROM (VALUES
    (
      'public.idx_marketplace_orders_entregues_sem_pagamento',
      'public.marketplace_orders',
      2, 2, true,
      'btree (updated_at DESC, id) WHERE ((status = ''delivered''::text) AND (payment_status IS NULL))'
    ),
    (
      'public.idx_marketplace_orders_cancelados_pagos',
      'public.marketplace_orders',
      2, 2, true,
      'btree (payment_status, paid_at) WHERE ((status = ''cancelled''::text) AND (payment_status = ANY (ARRAY[''pago''::text, ''pago_apos_expirar''::text, ''recebido_na_entrega''::text])))'
    ),
    (
      'public.idx_marketplace_orders_reconciliacao_pendente',
      'public.marketplace_orders',
      1, 1, true,
      'btree (expires_at DESC) WHERE ((gateway_payment_id IS NOT NULL) AND (paid_at IS NULL) AND (payment_status = ANY (ARRAY[''aguardando''::text, ''expirado''::text])))'
    ),
    (
      'public.idx_marketplace_orders_payment_status_created_id',
      'public.marketplace_orders',
      3, 3, false,
      'btree (payment_status, created_at DESC, id)'
    ),
    (
      'public.idx_order_history_cancelado_por_pedido',
      'public.marketplace_order_history',
      2, 2, true,
      'btree (order_id, created_at DESC NULLS LAST) WHERE (new_status = ''cancelled''::text)'
    ),
    (
      'public.idx_devolucoes_reembolso_manual_concluida',
      'public.devolucoes',
      2, 1, true,
      'btree (order_id) INCLUDE (valor_reembolso) WHERE ((status = ''concluida''::text) AND reembolso_manual)'
    ),
    (
      'public.idx_reviews_status_pendente',
      'public.reviews',
      1, 1, true,
      'btree (created_at DESC) WHERE (status = ''pendente''::text)'
    )
  ) AS v(nome, tabela, indnatts, indnkeyatts, parcial, definicao)
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_entregues_sem_pagamento: indice parcial valido em marketplace_orders (updated_at DESC, id) WHERE status delivered e payment_status nulo', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_marketplace_orders_entregues_sem_pagamento') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_cancelados_pagos: indice parcial valido em marketplace_orders (payment_status, paid_at) WHERE status cancelled e payment_status pago', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_marketplace_orders_cancelados_pagos') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_reconciliacao_pendente: indice parcial valido em marketplace_orders (expires_at DESC) WHERE gateway_payment_id nao nulo, paid_at nulo e payment_status aguardando ou expirado', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_marketplace_orders_reconciliacao_pendente') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_payment_status_created_id: indice valido em marketplace_orders (payment_status, created_at DESC, id)', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_marketplace_orders_payment_status_created_id') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_order_history_cancelado_por_pedido: indice parcial valido em marketplace_order_history (order_id, created_at DESC NULLS LAST) WHERE new_status cancelled', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_order_history_cancelado_por_pedido') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_devolucoes_reembolso_manual_concluida: indice parcial covering valido em devolucoes (order_id) INCLUDE (valor_reembolso) WHERE status concluida e reembolso_manual', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_devolucoes_reembolso_manual_concluida') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_reviews_status_pendente: indice parcial valido em reviews (created_at DESC) WHERE status pendente', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_reviews_status_pendente') THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
