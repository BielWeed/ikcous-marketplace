-- ============================================================================
-- Rollback manual da 20261707000000 (indices aditivos puros para banco grande).
-- Derruba os SETE indices que a migration criou, na MESMA ordem segura de
-- locks entre tabelas da migration (marketplace_orders ->
-- marketplace_order_history -> devolucoes -> reviews, como na
-- rollback-manual-20261530000000), e nada mais. Nenhuma tabela, coluna,
-- funcao, policy ou dado e tocado.
--
-- DADOS: nenhuma linha e lida para fora, escrita ou apagada. Indice nao guarda
-- dado proprio (e reconstruido do zero se a migration for reaplicada).
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem derrubar nada se
-- qualquer um dos 7 nomes existir em public com definicao diferente da
-- definicao canonica PG 17 da 20261707000000 (outra tabela, outras colunas,
-- outro predicado ou indice unico). Indice ja ausente passa (reaplicar o
-- rollback ja desfeito e no-op idempotente).
--
-- LOCK: DROP INDEX pega ACCESS EXCLUSIVE na tabela alvo ate o COMMIT.
-- PRIMEIRO public.marketplace_orders (os 4 indices juntos), DEPOIS
-- public.marketplace_order_history, DEPOIS public.devolucoes e POR ULTIMO
-- public.reviews: a MESMA hierarquia de locks do checkout, do cancelamento e
-- de solicitar_devolucao (na ordem inversa o rollback e uma venda poderiam
-- entrar em ciclo de deadlock 40P01). SET LOCAL lock_timeout = '5s' faz o
-- rollback desistir rapido em vez de enfileirar a loja; SET LOCAL
-- statement_timeout = '30s' limita o tempo total. Rode fora do horario de pico.
--
-- Executar pelo aplicar-migrations.yml (apaga o registro do ledger
-- supabase_migrations.schema_migrations na mesma transacao).
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo fail-closed do rollback =====

DO $preflight_rollback_20261707000000$
DECLARE
  v_indice record;
  v_def text;
BEGIN
  FOR v_indice IN
    SELECT * FROM (VALUES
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
    ) AS t(indice, tabela, indnatts, indnkeyatts, parcial, definicao)
  LOOP
    IF to_regclass(v_indice.indice) IS NOT NULL THEN
      v_def := NULL;
      SELECT substr(pg_get_indexdef(i.indexrelid), strpos(pg_get_indexdef(i.indexrelid), ' USING ') + 7)
        INTO v_def
        FROM pg_catalog.pg_index i
       WHERE i.indexrelid = to_regclass(v_indice.indice)
         AND i.indrelid = to_regclass(v_indice.tabela)
         AND NOT i.indisunique
         AND i.indnatts = v_indice.indnatts
         AND i.indnkeyatts = v_indice.indnkeyatts
         AND (i.indpred IS NOT NULL) = v_indice.parcial
         AND i.indexprs IS NULL;
      IF v_def IS DISTINCT FROM v_indice.definicao THEN
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % existe e nao e o indice da 20261707000000 (%); nada foi derrubado.',
          v_indice.indice, COALESCE(v_def, 'outra tabela ou outro tipo');
      END IF;
    END IF;
  END LOOP;
END $preflight_rollback_20261707000000$;

-- Sem CASCADE: qualquer dependente inesperado faz o Postgres recusar em vez de levar outro objeto junto.
-- MESMA ordem segura de locks entre tabelas da migration (evita deadlock 40P01 com checkout/cancelamento/devolucao):
-- 1o marketplace_orders (4 indices) -> 2o marketplace_order_history -> 3o devolucoes -> 4o reviews.
DROP INDEX IF EXISTS public.idx_marketplace_orders_entregues_sem_pagamento;
DROP INDEX IF EXISTS public.idx_marketplace_orders_cancelados_pagos;
DROP INDEX IF EXISTS public.idx_marketplace_orders_reconciliacao_pendente;
DROP INDEX IF EXISTS public.idx_marketplace_orders_payment_status_created_id;
DROP INDEX IF EXISTS public.idx_order_history_cancelado_por_pedido;
DROP INDEX IF EXISTS public.idx_devolucoes_reembolso_manual_concluida;
DROP INDEX IF EXISTS public.idx_reviews_status_pendente;

-- ===== pos-voo fail-closed do rollback =====

DO $posvoo_rollback_20261707000000$
BEGIN
  IF to_regclass('public.idx_marketplace_orders_entregues_sem_pagamento') IS NOT NULL
     OR to_regclass('public.idx_marketplace_orders_cancelados_pagos') IS NOT NULL
     OR to_regclass('public.idx_marketplace_orders_reconciliacao_pendente') IS NOT NULL
     OR to_regclass('public.idx_marketplace_orders_payment_status_created_id') IS NOT NULL
     OR to_regclass('public.idx_order_history_cancelado_por_pedido') IS NOT NULL
     OR to_regclass('public.idx_devolucoes_reembolso_manual_concluida') IS NOT NULL
     OR to_regclass('public.idx_reviews_status_pendente') IS NOT NULL THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o rollback da 20261707000000 deixou indice para tras.';
  END IF;
END $posvoo_rollback_20261707000000$;
