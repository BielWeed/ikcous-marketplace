-- ============================================================================
-- Rollback manual da 20261708000000 (indices aditivos puros para banco grande
-- — Fase 2: T48-04 + apoio a 20261682000000).
-- Derruba os DOIS indices que a migration criou, na ordem inversa da criacao
-- (questions -> marketplace_orders), e nada mais. Nenhuma tabela, coluna,
-- funcao, policy ou dado e tocado.
--
-- DADOS: nenhuma linha e lida para fora, escrita ou apagada. Indice nao guarda
-- dado proprio (e reconstruido do zero se a migration for reaplicada).
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem derrubar nada se
-- qualquer um dos 2 nomes existir em public com definicao diferente da
-- definicao canonica PG 17 da 20261708000000 (outra tabela, outras colunas,
-- outro predicado ou indice unico). Indice ja ausente passa (reaplicar o
-- rollback ja desfeito e no-op idempotente).
--
-- LOCK: DROP INDEX pega ACCESS EXCLUSIVE na tabela alvo ate o COMMIT.
-- PRIMEIRO public.questions e DEPOIS public.marketplace_orders (ordem inversa
-- da criacao; nenhuma transacao de escrita nem FK trava marketplace_orders e
-- questions juntas, e a leitura get_admin_questions_paged tambem acessa
-- questions antes de marketplace_orders). SET LOCAL lock_timeout = '5s' faz o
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

DO $preflight_rollback_20261708000000$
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
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % existe e nao e o indice da 20261708000000 (%); nada foi derrubado.',
          v_indice.indice, COALESCE(v_def, 'outra tabela ou outro tipo');
      END IF;
    END IF;
  END LOOP;
END $preflight_rollback_20261708000000$;

-- Sem CASCADE: qualquer dependente inesperado faz o Postgres recusar em vez de levar outro objeto junto.
-- Ordem inversa da criacao: 1o questions -> 2o marketplace_orders.
DROP INDEX IF EXISTS public.idx_questions_created_at_desc;
DROP INDEX IF EXISTS public.idx_marketplace_orders_user_delivered;

-- ===== pos-voo fail-closed do rollback =====

DO $posvoo_rollback_20261708000000$
BEGIN
  IF to_regclass('public.idx_questions_created_at_desc') IS NOT NULL
     OR to_regclass('public.idx_marketplace_orders_user_delivered') IS NOT NULL THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o rollback da 20261708000000 deixou indice para tras.';
  END IF;
END $posvoo_rollback_20261708000000$;
