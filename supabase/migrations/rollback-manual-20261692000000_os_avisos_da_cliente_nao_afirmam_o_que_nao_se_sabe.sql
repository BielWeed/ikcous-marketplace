-- Rollback manual da 20261692000000 (os avisos da cliente não afirmam o que não se sabe).
-- Devolve, byte a byte, o corpo de notifica_cliente_de_mudanca_de_pagamento da 20261027000000 (a frase antiga do
-- pagamento depois do cancelamento) e desliga só os avisos FUTUROS do reembolso com problema: tira o gatilho
-- tr_order_refunds_avisa_reembolso_com_problema e a função dele. Preserva o histórico do sino e todo estorno; nenhuma
-- linha muda. Dono, OID, ACL e atributos da função do pagamento não mudam (CREATE OR REPLACE os preserva; o pós-voo
-- compara com a fotografia). Não execute sob uma sucessora: o pré-voo recusa corpo desconhecido. Reaplicável.
SET LOCAL lock_timeout = '5s';

DO $preflight_rollback_1692$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
  v_hash text;
BEGIN
  IF v_fn IS NULL
     OR (SELECT count(*) FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'notifica_cliente_de_mudanca_de_pagamento') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.notifica_cliente_de_mudanca_de_pagamento() ausente, com outra assinatura ou com sobrecarga.';
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash IS NULL OR v_hash NOT IN ('65f6740a2e0e115b6be2c184bab73d0f', '1f25c460b13ff80a9065dbd5916fe2ee') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de notifica_cliente_de_mudanca_de_pagamento (hash %) não é o da 20261027000000 nem o da 20261692000000 — uma sucessora está no ar; desfaça-a antes.', COALESCE(v_hash, 'ausente');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'devolucao_avisa_reembolso_com_problema'
                AND md5(replace(p.prosrc, chr(13), '')) <> '1d059e67410b54fc0d1d410bf20030ff') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucao_avisa_reembolso_com_problema tem um corpo que não é o da 20261692000000 — revise antes de desfazer.';
  END IF;
  PERFORM set_config('ikcous.aviso1692_pagamento',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn), true);
END $preflight_rollback_1692$;

DROP TRIGGER IF EXISTS tr_order_refunds_avisa_reembolso_com_problema ON public.order_refunds;
DROP FUNCTION IF EXISTS public.devolucao_avisa_reembolso_com_problema();

CREATE OR REPLACE FUNCTION public.notifica_cliente_de_mudanca_de_pagamento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Convidado não tem conta, logo não tem sino: sem usuário, sem aviso.
    IF NEW.user_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Só mudança REAL do pagamento: escritas que gravam o mesmo valor não
    -- acendem o sino.
    IF OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status THEN
        RETURN NEW;
    END IF;

    BEGIN
        CASE NEW.payment_status
            WHEN 'pago' THEN
                INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
                VALUES (NEW.user_id, 'pagamento', 'Pagamento confirmado',
                        'Recebemos seu pagamento. Obrigado!',
                        jsonb_build_object('order_id', NEW.id));
            WHEN 'pago_apos_expirar' THEN
                INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
                VALUES (NEW.user_id, 'warning', 'Pagamento recebido após o cancelamento',
                        'Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. A loja já foi avisada e vai resolver isso com você.',
                        jsonb_build_object('order_id', NEW.id));
            ELSE
                -- 'expirado' (a varredura avisa? não — é decisão de produto),
                -- 'estornado', 'aguardando' e valores futuros: sem frase
                -- desenhada, sem aviso inventado.
                NULL;
        END CASE;
    EXCEPTION WHEN OTHERS THEN
        -- O sino é best-effort: falha de aviso NUNCA reverte a mudança do
        -- pagamento. O UPDATE segue; a falha fica LOGADA no servidor para
        -- os logs do banco, não engolida em silêncio.
        RAISE WARNING
            'notifica_cliente_de_mudanca_de_pagamento: aviso do pedido % nao nasceu (%).',
            NEW.id, SQLERRM;
        NULL;
    END;

    RETURN NEW;
END;
$$;

DO $postflight_rollback_1692$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = v_fn)
       IS DISTINCT FROM '65f6740a2e0e115b6be2c184bab73d0f' THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: o corpo de notifica_cliente_de_mudanca_de_pagamento não voltou ao da 20261027000000.';
  END IF;
  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn)
       IS DISTINCT FROM current_setting('ikcous.aviso1692_pagamento') THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: OID, dono, ACL ou atributo de notifica_cliente_de_mudanca_de_pagamento mudou.';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = to_regclass('public.marketplace_orders')
          AND t.tgname = 'tr_pagamento_avisa_o_cliente'
          AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgfoid = v_fn
     ) THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: o gatilho tr_pagamento_avisa_o_cliente não está ligado à função.';
  END IF;
  IF to_regprocedure('public.devolucao_avisa_reembolso_com_problema()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger t
                 WHERE t.tgrelid = to_regclass('public.order_refunds')
                   AND t.tgname = 'tr_order_refunds_avisa_reembolso_com_problema') THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: sobrou o aviso ou o gatilho do reembolso com problema.';
  END IF;
END $postflight_rollback_1692$;
