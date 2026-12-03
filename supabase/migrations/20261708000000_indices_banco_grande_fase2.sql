-- ============================================================================
-- Migration 20261708000000 — indices aditivos puros para banco grande (Fase 2)
-- (Escala 300 — T48-04 + apoio a 20261682000000_so_avalia_quem_recebeu)
-- ============================================================================
--
-- 1. O DEFEITO QUE ESTA MIGRATION FECHA
--
-- Em lojas com 15.000 a 50.000 pedidos e milhares de perguntas no catalogo
-- (escala 150-300 assinantes), duas consultas recorrentes caem em varredura
-- desnecessaria de heap ou sort global em marketplace_orders e questions:
--   - apoio a 20261682000000 (reviews_insert_policy) e selo is_verified em
--     get_admin_questions_paged / useQuestions: a subconsulta
--     EXISTS (SELECT 1 FROM marketplace_orders o JOIN marketplace_order_items oi
--             ON oi.order_id = o.id WHERE o.user_id = ... AND o.status = 'delivered'
--             AND oi.product_id = ...) lia o indice amplo por user_id (todos os
--     status) e ia ao heap conferir status = 'delivered' e id; o indice parcial
--     covering (user_id, id) WHERE status = 'delivered' permite Index-Only Scan
--     sem tocar pedidos pendentes/cancelados/em andamento;
--   - T48-04 (paginacao de perguntas no painel em get_admin_questions_paged):
--     public.questions possuia apenas PK (id), idx_questions_product_id e
--     idx_questions_user_id; listar perguntas por ORDER BY q.created_at DESC
--     LIMIT p_page_size exigia seq-scan + Sort de toda a tabela questions.
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM (EXCLUSIVAMENTE 2 INDICES ADITIVOS PUROS)
--
--   (1) idx_marketplace_orders_user_delivered
--       ON public.marketplace_orders (user_id, id)
--       WHERE status = 'delivered'
--   (2) idx_questions_created_at_desc
--       ON public.questions (created_at DESC)
--
-- 3. ORDEM CONSISTENTE DE LOCKS E SEGURANCA EM PRODUCAO
--
-- Tudo roda dentro da transacao unica aberta pelo aplicador
-- (aplicar-migrations.yml / scripts/db-apply.cjs: BEGIN -> arquivo -> COMMIT,
-- com ROLLBACK automatico se qualquer passo falhar). Sem CONCURRENTLY (o
-- Postgres recusa CONCURRENTLY dentro de transacao): cada CREATE INDEX pega
-- SHARE na tabela alvo ate o COMMIT (leituras seguem livres; escritas esperam
-- a construcao).
-- Ordem fixa de locks na migration:
--   1o public.marketplace_orders (idx_marketplace_orders_user_delivered)
--   2o public.questions (idx_questions_created_at_desc)
-- SET LOCAL lock_timeout = '5s' faz a migration desistir rapido em vez de
-- enfileirar o checkout atras de uma transacao longa; SET LOCAL
-- statement_timeout = '30s' limita o tempo de construcao de cada comando.
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha de tabela e lida para fora, escrita, reescrita ou apagada.
-- Nenhuma tabela, coluna, constraint, trigger, policy ou funcao e alterada.
-- Os 2 indices passam a indexar as linhas ja existentes (e as futuras) em cada
-- tabela alvo; dados pre-existentes permanecem intactos byte a byte.
--
-- 5. IDEMPOTENCIA E PRE-VOO / POS-VOO FAIL-CLOSED
--
-- Cada indice usa CREATE INDEX IF NOT EXISTS. Como IF NOT EXISTS casa apenas
-- pelo nome, o bloco de pre-voo ($preflight_20261708000000$) falha fechado
-- (B1_BASELINE_DIVERGENT) ANTES de criar qualquer indice se:
--   - faltar qualquer tabela/coluna/tipo esperada nas 2 tabelas; ou
--   - algum dos 2 nomes ja existir em public com definicao diferente da
--     definicao canonica PG 17 (pg_get_indexdef, tabela, nao unico, valido,
--     indnatts, indnkeyatts, parcial, sem expressao).
-- Se reaplicada sobre o mesmo banco (inclusive apos LF/CRLF), ambos os nomes
-- ja casam a definicao exata e os CREATE INDEX IF NOT EXISTS viram no-op.
-- O pos-voo ($posvoo_20261708000000$) falha fechado (B2_POSVOO_DIVERGENTE) se
-- qualquer um dos 2 indices nao ficar valido, pronto, vivo e com a definicao
-- canonica exata do PostgreSQL 17.
--
-- 6. FORA DO ESCOPO (DELIBERADAMENTE NAO FEITO AQUI)
--
--   - Nenhuma alteracao de corpo de RPC (get_admin_questions_paged permanece
--     intacta) nem de policy (reviews_insert_policy da 20261682000000 permanece
--     intacta);
--   - Nenhuma mudanca em tabelas, colunas, constraints, triggers, GRANTs ou dados.
--
-- 7. COMO APLICAR E CONFERIR
--
-- Aplicar via aplicar-migrations.yml (ou node scripts/db-apply.cjs
-- 20261708000000_indices_banco_grande_fase2.sql).
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa: com eles o
-- ROLLBACK do script de prova viraria no-op e a mudanca ficaria gravada).
-- Conferencia de publicacao (somente catalogo, rol fechado):
--   - ANTES: scripts/publicacao/consultas/261b-antes-indices-banco-grande-fase2-ausente.sql
--   - DEPOIS: scripts/publicacao/consultas/261a-conferir-indices-banco-grande-fase2-aplicado.sql
-- PROVA VIVA: tests/banco/indices-banco-grande-fase2-viva.cjs (rpc-ci).
--
-- 8. ROLLBACK
--
-- rollback-manual-20261708000000_indices_banco_grande_fase2.sql derruba os 2
-- indices na ordem inversa da criacao (questions -> marketplace_orders;
-- nenhuma transacao de escrita nem FK trava marketplace_orders e questions
-- juntas) com pre-voo/pos-voo fail-closed e sem CASCADE.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo fail-closed =====

DO $preflight_20261708000000$
DECLARE
  v_coluna record;
  v_indice record;
  v_def text;
BEGIN
  FOR v_coluna IN
    SELECT * FROM (VALUES
      ('public.marketplace_orders', 'id', 'uuid'),
      ('public.marketplace_orders', 'user_id', 'uuid'),
      ('public.marketplace_orders', 'status', 'text'),
      ('public.questions', 'created_at', 'timestamp with time zone')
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
        'public.idx_marketplace_orders_user_delivered',
        'public.marketplace_orders',
        2, 2, true,
        'btree (user_id, id) WHERE (status = ''delivered''::text)'
      ),
      (
        'public.idx_questions_created_at_desc',
        'public.questions',
        1, 1, false,
        'btree (created_at DESC)'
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
END $preflight_20261708000000$;

-- ===== 1o tabela: public.marketplace_orders (apoio a 20261682 e is_verified) =====

CREATE INDEX IF NOT EXISTS idx_marketplace_orders_user_delivered
  ON public.marketplace_orders (user_id, id)
  WHERE status = 'delivered';

-- ===== 2o tabela: public.questions (T48-04: paginacao por created_at DESC) =====

CREATE INDEX IF NOT EXISTS idx_questions_created_at_desc
  ON public.questions (created_at DESC);

-- ===== pos-voo fail-closed =====

DO $posvoo_20261708000000$
DECLARE
  v_indice record;
  v_def text;
BEGIN
  FOR v_indice IN
    SELECT * FROM (VALUES
      (
        'public.idx_marketplace_orders_user_delivered',
        'public.marketplace_orders',
        2, 2, true,
        'btree (user_id, id) WHERE (status = ''delivered''::text)'
      ),
      (
        'public.idx_questions_created_at_desc',
        'public.questions',
        1, 1, false,
        'btree (created_at DESC)'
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
END $posvoo_20261708000000$;
