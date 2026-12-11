-- ============================================================================
-- Migration: desfazer recebimento em dinheiro de caixa fechado recusa (20261713000000)
-- ============================================================================
-- DEFEITO (confirmado):
--   "Desfazer recebimento" (`public.registrar_pagamento_recebido(p_order_id, false)`)
--   de um pedido pago em dinheiro (`payment_method = 'cash'`) cujo recebimento
--   (`pagamento_recebido_em`) entrou em uma SESSÃO DE CAIXA JÁ FECHADA apagava
--   `payment_status` e `pagamento_recebido_em` do pedido mesmo depois de o
--   fechamento já ter contado aquela venda em `fin__caixa_calculo`. Como o
--   fechamento (e seu ajuste de caixa) não é recalculado nem cancelado, a soma
--   do caixa passava a divergir e nascia quebra de caixa fantasma / prejuízo
--   no resultado.
--
-- CONSERTO:
--   No ramo de desfazer (`p_recebido = false` quando `payment_status = 'recebido_na_entrega'`),
--   logo após a recusa por devolução viva (20261243000000) e antes do UPDATE que zera o
--   recebimento, quando `v_payment_method = 'cash'` e `v_recebido_em IS NOT NULL`:
--     1. trava em `FOR SHARE OF s` eventual sessão de caixa ABERTA da conta de
--        sistema da gaveta (`f1000000-0000-4000-8000-000000000001`) com
--        `v_recebido_em >= s.aberto_em`, serializando com `fin_caixa_fechar_sessao`
--        (que trava a sessão em `FOR UPDATE` antes de chamar `fin__caixa_calculo`),
--        sem ciclo de deadlock (nenhuma rotina do caixa trava `marketplace_orders`);
--     2. se existir sessão `fechado` dessa mesma conta cuja janela inclusiva
--        `[aberto_em, fechado_em]` contém `v_recebido_em` (exatamente a mesma conta e
--        a mesma janela usadas por `fin__caixa_calculo`), RECUSA com `ERRCODE = '22023'`
--        e frase clara em português para a lojista.
--   Todo o resto do comportamento (autorização, `is_admin_atual`, `NULL` 22004,
--   pedido inexistente/cancelado/online, devolução viva, `ja_estava = true`, formas
--   `pix`/`card`, caixa aberto, fora de janela ou outra conta, histórico e retorno)
--   permanece igual byte a byte.
--
-- DADOS EXISTENTES:
--   Nenhuma linha existente é lida, alterada ou apagada por esta migration.
--   Recebimentos em dinheiro já desfeitos antes dela permanecem como fatos;
--   a partir dela, novos desfazimentos sobre caixa fechado são barrados.
--
-- IDEMPOTENCIA E TRANSACAO:
--   Sem BEGIN/COMMIT de nível superior — o aplicador (`aplicar-migrations.yml` /
--   `scripts/db-apply.cjs`) envolve o arquivo em transação própria e a prova
--   (`scripts/db-prove-rollback.cjs`) recusa transação explícita.
--   Pré-voo aceita o corpo vigente (20261243000000) ou o corpo desta migration,
--   tornando a reaplicação idempotente e recusando (`B1_BASELINE_DIVERGENT`) qualquer
--   divergência ou redefinição posterior antes de escrever.
--   Hash md5(replace(prosrc, E'\r', '')):
--     public.registrar_pagamento_recebido(uuid, boolean):
--       antes  88270bb1e228c90be73acca03a3cee4e  depois 88d1d64e41c646549b541683008c7439
--
-- FORA DO ESCOPO:
--   Não mexe em ACL (GRANT/REVOKE), assinatura, retorno, SECURITY DEFINER,
--   `search_path`, tabelas, colunas, índices, triggers, `fin__caixa_calculo` nem
--   em outras funções.
--
-- FICHA DE VERIFICACAO:
--   Antes:  scripts/publicacao/consultas/265b-antes-desfazer-recebimento-de-caixa-fechado-base-vigente.sql
--   Depois: scripts/publicacao/consultas/265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado.sql
--   Prova viva: tests/banco/desfazer-recebimento-de-caixa-fechado-viva.cjs
--
-- ROLLBACK:
--   supabase/migrations/rollback-manual-20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql
--   (devolve byte a byte o corpo da 20261243000000, hash 88270bb1e228c90be73acca03a3cee4e).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261713$
DECLARE
  v_fn CONSTANT text := 'public.registrar_pagamento_recebido(uuid, boolean)';
  v_oid oid := to_regprocedure('public.registrar_pagamento_recebido(uuid, boolean)');
  v_hash text;
  v_meta jsonb;
  r record;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % não existe — aplique as migrations anteriores (até 20261243000000) antes desta.', v_fn;
  END IF;

  IF (SELECT count(*) FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'registrar_pagamento_recebido') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: registrar_pagamento_recebido tem sobrecarga em public — revise antes de aplicar.';
  END IF;

  -- O corpo vivo tem de ser o vigente (20261243000000) ou o desta migration (reaplicação idempotente).
  FOR r IN
    SELECT *
      FROM (VALUES
        ('public.registrar_pagamento_recebido(uuid, boolean)', '88270bb1e228c90be73acca03a3cee4e', '88d1d64e41c646549b541683008c7439')
      ) AS esperado(assinatura, hash_vigente, hash_desta)
  LOOP
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
      FROM pg_proc
     WHERE oid = to_regprocedure(r.assinatura);

    IF v_hash IS NULL OR v_hash NOT IN (r.hash_vigente, r.hash_desta) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) não é o vigente (20261243000000) nem o desta migration — revise antes de sobrescrever.', r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
  END LOOP;

  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND NOT p.proisstrict
          AND NOT p.proretset
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
          AND p.pronargs = 2
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de % (linguagem, SECURITY DEFINER, volatilidade, STRICT, search_path, retorno ou argumentos) divergem do esperado.', v_fn;
  END IF;

  -- ACL exatamente a de hoje: EXECUTE para authenticated e service_role; PUBLIC (grantee = 0) e anon sem.
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p
                  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                 WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % não é a conhecida (EXECUTE só para authenticated e service_role) — revise antes de aplicar.', v_fn;
  END IF;

  SELECT to_jsonb(p) - 'prosrc' INTO v_meta FROM pg_proc p WHERE p.oid = v_oid;
  PERFORM set_config('ikcous.desfazer1713_meta', v_meta::text, true);

  -- Funções chamadas pelo corpo.
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.is_admin() não existe.';
  END IF;
  IF to_regprocedure('public.is_admin_atual()') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.is_admin_atual() não existe (aplique a 20261197000000 antes).';
  END IF;

  -- Tabelas e colunas lidas ou gravadas pelo corpo.
  IF to_regclass('public.marketplace_orders') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabela public.marketplace_orders não existe.';
  END IF;
  IF to_regclass('public.marketplace_order_payment_history') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabela public.marketplace_order_payment_history não existe.';
  END IF;
  IF to_regclass('public.devolucoes') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabela public.devolucoes não existe.';
  END IF;
  IF to_regclass('public.fin_caixa_sessoes') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabela public.fin_caixa_sessoes não existe (aplique o Financeiro 20261177000000 antes).';
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('marketplace_orders', 'id'),
      ('marketplace_orders', 'status'),
      ('marketplace_orders', 'payment_status'),
      ('marketplace_orders', 'payment_method'),
      ('marketplace_orders', 'pagamento_recebido_em'),
      ('marketplace_orders', 'pagamento_recebido_por'),
      ('marketplace_orders', 'updated_at'),
      ('marketplace_order_payment_history', 'order_id'),
      ('marketplace_order_payment_history', 'acao'),
      ('marketplace_order_payment_history', 'payment_status_antes'),
      ('marketplace_order_payment_history', 'payment_status_depois'),
      ('marketplace_order_payment_history', 'created_by'),
      ('devolucoes', 'order_id'),
      ('devolucoes', 'status'),
      ('fin_caixa_sessoes', 'conta_id'),
      ('fin_caixa_sessoes', 'status'),
      ('fin_caixa_sessoes', 'aberto_em'),
      ('fin_caixa_sessoes', 'fechado_em')
    ) AS cols(tabela, coluna)
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.' || r.tabela)
         AND a.attname = r.coluna
         AND a.attnum > 0
         AND NOT a.attisdropped
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta a coluna public.%.% — aplique as migrations anteriores antes desta.', r.tabela, r.coluna;
    END IF;
  END LOOP;
END $preflight_20261713$;

CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(
    p_order_id uuid,
    p_recebido boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status          TEXT;
    v_payment_status  TEXT;
    v_payment_method  TEXT;
    v_caller          UUID := auth.uid();
    v_antes           TEXT;
    v_depois          TEXT;
    v_ja_estava       BOOLEAN := FALSE;
    v_recebido_em     TIMESTAMPTZ;
    v_recebido_por    UUID;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Não autorizado: só a loja registra pagamento recebido.';
    END IF;

    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261197000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Não autorizado: só a loja registra pagamento recebido.';
    END IF;

    -- NULL nao e nem "recebi" nem "desfiz": sem esta recusa o ELSE de
    -- `IF p_recebido` o tratava como DESFAZER (20261195000000). Vem DEPOIS da
    -- autorizacao (quem nao e admin nao aprende nada) e ANTES do SELECT ... FOR
    -- UPDATE, para recusar sem esperar a linha de quem esta gravando.
    IF p_recebido IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22004',
            MESSAGE = 'Informe se o pagamento foi recebido (true) ou desfeito (false).';
    END IF;

    SELECT status, payment_status, payment_method,
           pagamento_recebido_em, pagamento_recebido_por
      INTO v_status, v_payment_status, v_payment_method,
           v_recebido_em, v_recebido_por
      FROM public.marketplace_orders
     WHERE id = p_order_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;

    IF v_status = 'cancelled' THEN
        RAISE EXCEPTION 'Pedido cancelado não recebe pagamento.';
    END IF;

    IF v_payment_method = 'online' THEN
        RAISE EXCEPTION 'Este pedido é pago pelo site: quem confirma o pagamento é o gateway, não a loja.';
    END IF;

    v_antes := v_payment_status;

    IF p_recebido THEN
        IF v_payment_status = 'recebido_na_entrega' THEN
            v_ja_estava := TRUE;
            v_depois := v_payment_status;
        ELSIF v_payment_status IS NOT NULL THEN
            RAISE EXCEPTION 'Este pedido já tem pagamento registrado como "%": não dá para marcar recebimento na entrega por cima.', v_payment_status;
        ELSE
            v_depois := 'recebido_na_entrega';
            UPDATE public.marketplace_orders
               SET payment_status = v_depois,
                   pagamento_recebido_em = now(),
                   pagamento_recebido_por = v_caller,
                   updated_at = now()
             WHERE id = p_order_id
             RETURNING pagamento_recebido_em, pagamento_recebido_por
                  INTO v_recebido_em, v_recebido_por;
        END IF;
    ELSE
        IF v_payment_status IS DISTINCT FROM 'recebido_na_entrega' THEN
            v_ja_estava := TRUE;
            v_depois := v_payment_status;
        ELSE
            -- Devolução viva (20261243000000): desfazer o recebimento apagaria a venda do
            -- Financeiro (pagamento + data) mas deixaria a saída do reembolso, e a devolução
            -- aberta ficaria sem pagamento para devolver. O critério é o da anulação do balcão
            -- (20261204000000, item 8) e o de solicitar_devolucao: tudo que NÃO é recusada,
            -- cancelada nem reprovada. O pedido já está travado (FOR UPDATE acima) e
            -- solicitar_devolucao trava o MESMO pedido antes de inserir: a devolução nova ou
            -- já está commitada e aparece aqui, ou espera esta transação e vê o pagamento vazio.
            IF EXISTS (
                SELECT 1 FROM public.devolucoes d
                 WHERE d.order_id = p_order_id
                   AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')
            ) THEN
                RAISE EXCEPTION 'Este pedido tem devolução em andamento ou concluída. O recebimento só pode ser desfeito se a devolução for recusada, cancelada ou reprovada na inspeção; devolução concluída não permite desfazer.';
            END IF;

            -- >>> desfazer recebimento de caixa fechado recusa (20261713000000)
            -- Dinheiro recebido numa sessão de caixa já fechada já entrou no fechamento
            -- (mesma conta de sistema da gaveta e mesma janela inclusiva de fin__caixa_calculo):
            -- desfazer geraria quebra fantasma no resultado. O FOR SHARE na sessão aberta
            -- serializa com fin_caixa_fechar_sessao (que trava a sessão FOR UPDATE) sem
            -- ciclo de deadlock (nenhuma rotina do caixa trava marketplace_orders).
            IF v_payment_method = 'cash' AND v_recebido_em IS NOT NULL THEN
                PERFORM 1
                   FROM public.fin_caixa_sessoes s
                  WHERE s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid
                    AND s.status = 'aberto'
                    AND v_recebido_em >= s.aberto_em
                  FOR SHARE OF s;

                IF EXISTS (
                    SELECT 1
                      FROM public.fin_caixa_sessoes s
                     WHERE s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid
                       AND s.status = 'fechado'
                       AND v_recebido_em >= s.aberto_em
                       AND v_recebido_em <= s.fechado_em
                ) THEN
                    RAISE EXCEPTION 'Este recebimento em dinheiro já entrou em um caixa fechado e não pode ser desfeito. Para acertar o valor, registre uma devolução ou um lançamento de ajuste no Financeiro.'
                        USING ERRCODE = '22023';
                END IF;
            END IF;
            -- <<< desfazer recebimento de caixa fechado recusa (20261713000000)

            v_depois := NULL;
            UPDATE public.marketplace_orders
               SET payment_status = NULL,
                   pagamento_recebido_em = NULL,
                   pagamento_recebido_por = NULL,
                   updated_at = now()
             WHERE id = p_order_id;
            v_recebido_em := NULL;
            v_recebido_por := NULL;
        END IF;
    END IF;

    IF NOT v_ja_estava THEN
        INSERT INTO public.marketplace_order_payment_history
            (order_id, acao, payment_status_antes, payment_status_depois, created_by)
        VALUES
            (p_order_id,
             CASE WHEN p_recebido THEN 'recebido' ELSE 'desfeito' END,
             v_antes, v_depois, v_caller);
    END IF;

    RETURN jsonb_build_object(
        'order_id', p_order_id,
        'payment_status', v_depois,
        'pagamento_recebido_em', v_recebido_em,
        'pagamento_recebido_por', v_recebido_por,
        'ja_estava', v_ja_estava
    );
END;
$$;

-- Conferência final: corpo, atributos e ACL conferidos; senão a transação inteira cai.
DO $conferencia_20261713$
DECLARE
  v_fn CONSTANT text := 'public.registrar_pagamento_recebido(uuid, boolean)';
  v_oid oid := to_regprocedure('public.registrar_pagamento_recebido(uuid, boolean)');
  v_hash text;
BEGIN
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
    FROM pg_proc
   WHERE oid = v_oid;

  IF v_hash IS DISTINCT FROM '88d1d64e41c646549b541683008c7439' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: depois do apply o corpo vivo de % tem hash % e devia ter 88d1d64e41c646549b541683008c7439 — a migration não vale.', v_fn, COALESCE(v_hash, 'ausente');
  END IF;

  IF v_oid IS NULL OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.desfazer1713_meta')::jsonb
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: OID, dono, ACL, comentário ou atributos de % mudaram após o apply — a migration não vale.', v_fn;
  END IF;

  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p
                  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                 WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % não é a conhecida (EXECUTE só para authenticated e service_role) — a migration não vale.', v_fn;
  END IF;
END $conferencia_20261713$;

NOTIFY pgrst, 'reload schema';
