-- Rollback manual da 20261689000000. Devolve concluir_estorno ao corpo da 20261270000000, byte a byte (LF), mantendo OID, dono,
-- atributos, ACL e COMMENT; nao toca em dados.
-- ATENCAO: a conclusao de estorno volta a ignorar o por fora parcial registrado: o pedido devolvido parte por fora (saida dos 7 dias)
-- e parte pelo Mercado Pago volta a ficar 'pago' com saldo zero, "para conferir" para sempre. Pedido que ja virou 'estornado' pela
-- regra da 20261689000000 continua estornado (o rollback nao reescreve dado). O front nao precisa voltar.
-- O pre-voo aceita o corpo DESTA migration (concluir_estorno md5 ff42082a1fafa3fbaa7cb618530f5c55) ou o da 20261270000000
-- (md5 1738457c2b95c5c3709beed42e656394, rollback ja feito: rodar de novo reescreve o mesmo texto); outro corpo recusa e nada e
-- gravado. Depois dele o corpo e o da 20261270000000, o que o rollback da 20261270000000 exige.
-- Sem controle de transacao: o aplicador fornece a transacao inteira.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261689$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  v_oid := to_regprocedure('public.concluir_estorno(uuid,text,text,text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.concluir_estorno(uuid,text,text,text) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'concluir_estorno') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: concluir_estorno tem sobrecarga em public - revise antes de desfazer.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN ('ff42082a1fafa3fbaa7cb618530f5c55', '1738457c2b95c5c3709beed42e656394') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: concluir_estorno (hash %) nao e o corpo desta migration nem o da 20261270000000; revise antes de desfazer.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND NOT p.proretset
          AND NOT p.proisstrict
          AND p.pronargs = 4
          AND p.pronargdefaults = 3
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND has_function_privilege('service_role', p.oid, 'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos, dono ou permissoes de concluir_estorno diferentes dos esperados.';
  END IF;
  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.concluir_estorno16890_atributos', v_atributos::text, true);
END $preflight_rollback_20261689$;

-- concluir_estorno: o corpo da 20261270000000_pagamento_adiantado_e_estorno_antes_da_confirmacao.sql, byte a byte.
CREATE OR REPLACE FUNCTION public.concluir_estorno(
    p_refund_id uuid,
    p_mp_refund_id text DEFAULT NULL,
    p_mp_status text DEFAULT NULL,
    p_mp_status_detail text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_amount numeric(12,2);
    v_order_id uuid;
    v_valor_estornado numeric(12,2);
    v_payment_status text;
    v_pedido record;
BEGIN
    -- Linha que nao existe e' erro de PROGRAMACAO (quem chama carregou a
    -- linha antes): falha alto, nao devolve "ja concluida" disfarcada.
    IF NOT EXISTS (SELECT 1 FROM public.order_refunds WHERE id = p_refund_id) THEN
        RAISE EXCEPTION 'Linha de devolução não encontrada: %.', p_refund_id;
    END IF;

    -- A conclusao da linha + o carimbo, SO' na primeira passagem (P13).
    -- COALESCE nos campos do MP: quem ja' gravou diagnostico melhor (a
    -- consulta do cron) nao e' sobrescrito por quem chegou depois.
    UPDATE public.order_refunds
       SET status = 'concluido',
           mp_refund_id = COALESCE(p_mp_refund_id, mp_refund_id),
           mp_status = COALESCE(p_mp_status, mp_status),
           mp_status_detail = COALESCE(p_mp_status_detail, mp_status_detail),
           concluido_em = now(),
           updated_at = now()
     WHERE id = p_refund_id
       AND (status <> 'concluido' OR concluido_em IS NULL)
    RETURNING amount, order_id INTO v_amount, v_order_id;

    IF v_order_id IS NULL THEN
        -- Ja' concluida antes (P13a): devolve o estado SEM somar de novo.
        -- E' o contrato que faz webhook/cron/edge poderem completar o mesmo
        -- estorno sem cuidado de coordenacao entre eles.
        SELECT o.valor_estornado, o.payment_status
          INTO v_valor_estornado, v_payment_status
          FROM public.marketplace_orders o
          JOIN public.order_refunds r ON r.order_id = o.id
         WHERE r.id = p_refund_id;
        RETURN jsonb_build_object(
            'concluido', true,
            'ja_concluida', true,
            'valor_estornado', v_valor_estornado,
            'payment_status', v_payment_status
        );
    END IF;

    -- Ordem global preservada: linha do refund (UPDATE acima), depois pedido.
    -- A fotografia sob a trava decide se ainda existe uma reserva nunca paga.
    SELECT status, payment_status, paid_at, stock_returned_at, cancelled_after_shipping
      INTO v_pedido
      FROM public.marketplace_orders
     WHERE id = v_order_id
     FOR UPDATE;

    -- A soma e' AQUI e so' aqui: valor_estornado so' anda com confirmacao
    -- do Mercado Pago (o chamador atestou). payment_status vira 'estornado'
    -- apenas quando o acumulado alcanca o total — parcial mantem o que era
    -- (o CASE le o valor ANTIGO da linha, regra do UPDATE do Postgres).
    -- A condicao valor_estornado + v_amount <= total e' a M3 do laudo do
    -- PR #439: a RPC e' o UNICO ponto por onde a soma passa (a Task 5 vai
    -- inserir linhas 'sistema' de estorno feito FORA do app) — o acumulado
    -- NUNCA passa do total do pedido.
    UPDATE public.marketplace_orders
       SET valor_estornado = valor_estornado + v_amount,
           payment_status = CASE
               WHEN valor_estornado + v_amount >= total THEN 'estornado'
               ELSE payment_status
           END,
           -- O MP confirmou dinheiro devolvido: houve entrada mesmo que o
           -- evento de aprovação não tenha chegado. Sem data de aprovação
           -- persistida, usa o instante desta conclusão do estorno.
           paid_at = CASE WHEN valor_estornado + v_amount >= total
                          THEN COALESCE(paid_at, now()) ELSE paid_at END,
           updated_at = now()
     WHERE id = v_order_id
       AND valor_estornado + v_amount <= total
    RETURNING valor_estornado, payment_status INTO v_valor_estornado, v_payment_status;

    IF v_valor_estornado IS NULL THEN
        -- Soma que passaria do total: RECUSA com erro nomeado (a Task 5
        -- decide o que fazer com estorno externo maior que o pago). A
        -- excecao desfaz tambem a conclusao da linha acima — mesma
        -- transacao, nada fica meio-concluido. Prova: P14b.
        RAISE EXCEPTION 'estorno_acima_do_total: a linha % somaria % e o acumulado passaria do total do pedido %.',
            p_refund_id, v_amount, v_order_id;
    END IF;

    -- Só a reserva pending NUNCA confirmada pode voltar automaticamente.
    -- Parcial, pedido já pago/adiantado ou com envio anterior não reestocam.
    -- devolver_estoque vigente já é idempotente por stock_returned_at.
    -- Mantém o carimbo explícito; tudo é desfeito junto se esta transação falhar.
    IF v_payment_status = 'estornado'
       AND v_pedido.paid_at IS NULL
       AND v_pedido.payment_status = 'aguardando'
       AND v_pedido.status = 'pending'
       AND NOT COALESCE(v_pedido.cancelled_after_shipping, false) THEN
        IF v_pedido.stock_returned_at IS NULL THEN
            PERFORM public.devolver_estoque(v_order_id);
            UPDATE public.marketplace_orders
               SET stock_returned_at = COALESCE(stock_returned_at, now())
             WHERE id = v_order_id;
        END IF;
        UPDATE public.marketplace_orders
           SET status = 'cancelled', updated_at = now()
         WHERE id = v_order_id;
    END IF;

    RETURN jsonb_build_object(
        'concluido', true,
        'ja_concluida', false,
        'valor_estornado', v_valor_estornado,
        'payment_status', v_payment_status
    );
END;
$$;

DO $conferencia_rollback_20261689$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.concluir_estorno(uuid,text,text,text)');
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '1738457c2b95c5c3709beed42e656394'
     OR NOT EXISTS (SELECT 1 FROM pg_proc p
                     WHERE p.oid = v_oid
                       AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.concluir_estorno16890_atributos')::jsonb) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: conferencia do rollback 20261689 falhou em concluir_estorno (corpo ou atributos alterados).';
  END IF;
END $conferencia_rollback_20261689$;
