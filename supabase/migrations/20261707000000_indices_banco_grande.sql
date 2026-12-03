-- ============================================================================
-- Migration 20261707000000 — indices aditivos puros para banco grande
-- (Grupo 1 — Escala 300 / lojas de 15k-50k pedidos; parecer cetico 03/12/2026)
-- ============================================================================
--
-- 1. O DEFEITO QUE ESTA MIGRATION FECHA
--
-- Em lojas com 15.000 a 50.000 pedidos (escala 150-300 assinantes), sete
-- consultas recorrentes do painel, do sino de avisos, do cron de reconciliacao
-- (a cada 10 min) e das RPCs financeiras caem em seq-scan ou varredura larga
-- em marketplace_orders, marketplace_order_history, devolucoes e reviews:
--   - sino de avisos: pedidos entregues sem payment_status (delivered + NULL);
--   - cancelados pagos / estorno pendente: pedidos cancelled com pagamento
--     confirmado (pago, pago_apos_expirar ou recebido_na_entrega);
--   - cron pagamentos_a_reconciliar (10 min): pedidos com cobranca criada,
--     paid_at nulo e payment_status aguardando/expirado ordenados por
--     expires_at DESC;
--   - filtro por payment_status em get_admin_orders_paged (a tabela nao tinha
--     nenhum indice B-tree em payment_status);
--   - data do cancelamento por pedido em marketplace_order_history
--     (order_id + created_at DESC NULLS LAST, ja que created_at e anulavel);
--   - soma de reembolso manual concluido por pedido em devolucoes (6 RPCs
--     financeiras e get_admin_orders_cancelados_recentes, via Index-Only Scan);
--   - moderacao de avaliacoes no sino: reviews com status = 'pendente'
--     (reativa idx_reviews_resposta_pendente via BitmapOr).
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM (EXCLUSIVAMENTE 7 INDICES ADITIVOS PUROS)
--
--   (1) idx_marketplace_orders_entregues_sem_pagamento
--       ON public.marketplace_orders (updated_at DESC, id)
--       WHERE status = 'delivered' AND payment_status IS NULL
--   (2) idx_marketplace_orders_cancelados_pagos
--       ON public.marketplace_orders (payment_status, paid_at)
--       WHERE status = 'cancelled'
--         AND payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
--   (3) idx_marketplace_orders_reconciliacao_pendente
--       ON public.marketplace_orders (expires_at DESC)
--       WHERE gateway_payment_id IS NOT NULL
--         AND paid_at IS NULL
--         AND payment_status IN ('aguardando', 'expirado')
--   (4) idx_marketplace_orders_payment_status_created_id
--       ON public.marketplace_orders (payment_status, created_at DESC, id ASC)
--   (5) idx_order_history_cancelado_por_pedido
--       ON public.marketplace_order_history (order_id, created_at DESC NULLS LAST)
--       WHERE new_status = 'cancelled'
--   (6) idx_devolucoes_reembolso_manual_concluida
--       ON public.devolucoes (order_id) INCLUDE (valor_reembolso)
--       WHERE status = 'concluida' AND reembolso_manual
--   (7) idx_reviews_status_pendente
--       ON public.reviews (created_at DESC)
--       WHERE status = 'pendente'
--
-- 3. ORDEM CONSISTENTE DE LOCKS E SEGURANCA EM PRODUCAO
--
-- Tudo roda dentro da transacao unica aberta pelo aplicador
-- (aplicar-migrations.yml / scripts/db-apply.cjs: BEGIN -> arquivo -> COMMIT,
-- com ROLLBACK automatico se qualquer passo falhar). Sem CONCURRENTLY (o
-- Postgres recusa CONCURRENTLY dentro de transacao): cada CREATE INDEX pega
-- SHARE na tabela alvo ate o COMMIT (leituras seguem livres; escritas esperam
-- a construcao).
-- Os indices estao agrupados por tabela na ordem segura de locks entre tabelas
-- (mesma disciplina da 20261530000000):
--   1o public.marketplace_orders (indices 1 a 4 juntos)
--   2o public.marketplace_order_history (indice 5)
--   3o public.devolucoes (indice 6)
--   4o public.reviews (indice 7)
-- O checkout, o PDV, a mudanca de status, a expiracao e solicitar_devolucao
-- travam marketplace_orders ANTES de marketplace_order_history e devolucoes;
-- seguir a mesma ordem evita deadlock com o caminho critico de vendas.
-- SET LOCAL lock_timeout = '5s' faz a migration desistir rapido em vez de
-- enfileirar o checkout atras de uma transacao longa; SET LOCAL
-- statement_timeout = '30s' limita o tempo de construcao de cada comando.
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha de tabela e lida para fora, escrita, reescrita ou apagada.
-- Nenhuma tabela, coluna, constraint, trigger, policy ou funcao e alterada.
-- Os 7 indices passam a indexar as linhas ja existentes (e as futuras) em cada
-- tabela alvo; dados pre-existentes permanecem intactos byte a byte.
--
-- 5. IDEMPOTENCIA E PRE-VOO / POS-VOO FAIL-CLOSED
--
-- Cada indice usa CREATE INDEX IF NOT EXISTS. Como IF NOT EXISTS casa apenas
-- pelo nome, o bloco de pre-voo ($preflight_20261707000000$) falha fechado
-- (B1_BASELINE_DIVERGENT) ANTES de criar qualquer indice se:
--   - faltar qualquer tabela/coluna/tipo esperada nas 4 tabelas; ou
--   - algum dos 7 nomes ja existir em public com definicao diferente da
--     definicao canonica PG 17 (pg_get_indexdef, tabela, nao unico, valido,
--     indnatts, indnkeyatts, parcial, sem expressao).
-- Se reaplicada sobre o mesmo banco (inclusive apos LF/CRLF), todos os 7 nomes
-- ja casam a definicao exata e os CREATE INDEX IF NOT EXISTS viram no-op.
-- O pos-voo ($posvoo_20261707000000$) falha fechado (B2_POSVOO_DIVERGENTE) se
-- qualquer um dos 7 indices nao ficar valido, pronto, vivo e com a definicao
-- canonica exata do PostgreSQL 17.
--
-- 6. FORA DO ESCOPO (DELIBERADAMENTE NAO FEITO AQUI)
--
--   - Nenhuma alteracao de corpo de RPC (get_category_analytics e
--     get_admin_orders_paged ficam para o Grupo 2);
--   - Os 2 indices descartados pelo parecer cetico (reviews (rating, verified)
--     WHERE status = 'publicada' e marketplace_orders (created_at DESC, id ASC))
--     NAO sao criados;
--   - Nenhuma mudanca em sucessoras-da-99.cjs, RLS, GRANTs ou dados.
--
-- 7. COMO APLICAR E CONFERIR
--
-- Aplicar via aplicar-migrations.yml (ou node scripts/db-apply.cjs
-- supabase/migrations/20261707000000_indices_banco_grande.sql).
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa: com eles o
-- ROLLBACK do script de prova viraria no-op e a mudanca ficaria gravada).
-- Conferencia de publicacao (somente catalogo, rol fechado):
--   - ANTES: scripts/publicacao/consultas/260b-antes-indices-banco-grande-ausente.sql
--   - DEPOIS: scripts/publicacao/consultas/260a-conferir-indices-banco-grande-aplicado.sql
-- PROVA VIVA: tests/banco/indices-banco-grande-viva.cjs (rpc-ci).
--
-- 8. ROLLBACK
--
-- rollback-manual-20261707000000_indices_banco_grande.sql derruba os 7 indices
-- na MESMA ordem segura de locks entre tabelas da migration
-- (marketplace_orders -> marketplace_order_history -> devolucoes -> reviews,
-- como rollback-manual-20261530000000, evitando deadlock 40P01 com o checkout)
-- com pre-voo/pos-voo fail-closed e sem CASCADE.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo fail-closed =====

DO $preflight_20261707000000$
DECLARE
  v_coluna record;
  v_indice record;
  v_def text;
BEGIN
  FOR v_coluna IN
    SELECT * FROM (VALUES
      ('public.marketplace_orders', 'id', 'uuid'),
      ('public.marketplace_orders', 'status', 'text'),
      ('public.marketplace_orders', 'payment_status', 'text'),
      ('public.marketplace_orders', 'created_at', 'timestamp with time zone'),
      ('public.marketplace_orders', 'updated_at', 'timestamp with time zone'),
      ('public.marketplace_orders', 'paid_at', 'timestamp with time zone'),
      ('public.marketplace_orders', 'expires_at', 'timestamp with time zone'),
      ('public.marketplace_orders', 'gateway_payment_id', 'text'),
      ('public.marketplace_order_history', 'order_id', 'uuid'),
      ('public.marketplace_order_history', 'new_status', 'text'),
      ('public.marketplace_order_history', 'created_at', 'timestamp with time zone'),
      ('public.devolucoes', 'order_id', 'uuid'),
      ('public.devolucoes', 'status', 'text'),
      ('public.devolucoes', 'valor_reembolso', 'numeric(12,2)'),
      ('public.devolucoes', 'reembolso_manual', 'boolean'),
      ('public.reviews', 'created_at', 'timestamp with time zone'),
      ('public.reviews', 'status', 'text')
    ) AS t(tabela, coluna, tipo)
  LOOP
    IF to_regclass(v_coluna.tabela) IS NULL
       OR NOT EXISTS (
         SELECT 1
           FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = to_regclass(v_coluna.tabela)
            AND a.attname = v_coluna.coluna
            AND a.attnum > 0
            AND NOT a.attisdropped
            AND format_type(a.atttypid, a.atttypmod) = v_coluna.tipo
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta %.% (%).', v_coluna.tabela, v_coluna.coluna, v_coluna.tipo;
    END IF;
  END LOOP;

  -- Nome de indice ja ocupado so passa se for EXATAMENTE o indice desta migration, valido e vivo.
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
         AND i.indisvalid
         AND i.indisready
         AND i.indislive
         AND i.indnatts = v_indice.indnatts
         AND i.indnkeyatts = v_indice.indnkeyatts
         AND (i.indpred IS NOT NULL) = v_indice.parcial
         AND i.indexprs IS NULL;
      IF v_def IS DISTINCT FROM v_indice.definicao THEN
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % ja existe e nao e o indice desta migration (%).',
          v_indice.indice, COALESCE(v_def, 'outra tabela, outro tipo ou invalido');
      END IF;
    END IF;
  END LOOP;
END $preflight_20261707000000$;

-- ===== 1o tabela: public.marketplace_orders (indices 1 a 4 agrupados) =====

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_entregues_sem_pagamento
  ON public.marketplace_orders (updated_at DESC, id)
  WHERE status = 'delivered' AND payment_status IS NULL;

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_cancelados_pagos
  ON public.marketplace_orders (payment_status, paid_at)
  WHERE status = 'cancelled' AND payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega');

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_reconciliacao_pendente
  ON public.marketplace_orders (expires_at DESC)
  WHERE gateway_payment_id IS NOT NULL AND paid_at IS NULL AND payment_status IN ('aguardando', 'expirado');

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_payment_status_created_id
  ON public.marketplace_orders (payment_status, created_at DESC, id ASC);

-- ===== 2o tabela: public.marketplace_order_history (indice 5; depois de marketplace_orders como no checkout) =====

CREATE INDEX IF NOT EXISTS idx_order_history_cancelado_por_pedido
  ON public.marketplace_order_history (order_id, created_at DESC NULLS LAST)
  WHERE new_status = 'cancelled';

-- ===== 3o tabela: public.devolucoes (indice 6; covering parcial com INCLUDE) =====

CREATE INDEX IF NOT EXISTS idx_devolucoes_reembolso_manual_concluida
  ON public.devolucoes (order_id) INCLUDE (valor_reembolso)
  WHERE status = 'concluida' AND reembolso_manual;

-- ===== 4o tabela: public.reviews (indice 7; reativa BitmapOr com idx_reviews_resposta_pendente) =====

CREATE INDEX IF NOT EXISTS idx_reviews_status_pendente
  ON public.reviews (created_at DESC)
  WHERE status = 'pendente';

-- ===== pos-voo fail-closed =====

DO $posvoo_20261707000000$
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
    v_def := NULL;
    SELECT substr(pg_get_indexdef(i.indexrelid), strpos(pg_get_indexdef(i.indexrelid), ' USING ') + 7)
      INTO v_def
      FROM pg_catalog.pg_index i
     WHERE i.indexrelid = to_regclass(v_indice.indice)
       AND i.indrelid = to_regclass(v_indice.tabela)
       AND NOT i.indisunique
       AND i.indisvalid
       AND i.indisready
       AND i.indislive
       AND i.indnatts = v_indice.indnatts
       AND i.indnkeyatts = v_indice.indnkeyatts
       AND (i.indpred IS NOT NULL) = v_indice.parcial
       AND i.indexprs IS NULL;
    IF v_def IS DISTINCT FROM v_indice.definicao THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: % nao ficou com a definicao desta migration (%).',
        v_indice.indice, COALESCE(v_def, 'ausente ou invalido');
    END IF;
  END LOOP;
END $posvoo_20261707000000$;
