-- A confirmação de cada estorno (inclusive parcial) pode acender o sino do pedido
-- cancelado. O carimbo do ledger distingue dinheiro confirmado de pedido de estorno
-- ou de 'concluido' provisório no INSERT, antes de concluir_estorno somar o valor.
-- Se uma migration concluir estorno e alterar order_refunds na mesma transação,
-- rode SET CONSTRAINTS public.tr_order_refunds_avisa_estorno_cancelado IMMEDIATE antes do DDL.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.estorno_cancelado_avisa_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '250ms'
AS $avisa_estorno$
DECLARE
  v_usuario_id uuid;
  v_metodo text;
  v_valor numeric(12,2);
  v_mensagem text;
BEGIN
  -- Mesma transação do estorno; o aviso é acessório, inclusive se a escrita
  -- esperar uma trava em notificacoes. O bloco também protege as leituras.
  BEGIN
    SELECT o.user_id, o.metodo_online, r.amount
      INTO v_usuario_id, v_metodo, v_valor
      FROM public.order_refunds r
      JOIN public.marketplace_orders o ON o.id = r.order_id
     WHERE r.id = NEW.id
       AND r.status = 'concluido'
       AND r.concluido_em IS NOT NULL
       AND o.status = 'cancelled'
       AND o.user_id IS NOT NULL;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    -- O fluxo da devolução é dono do aviso dessa parcela, não do pedido
    -- inteiro. A 1675 pode gravar refund_id DEPOIS de concluir_estorno.
    IF EXISTS (
      SELECT 1 FROM public.devolucoes d
       WHERE d.order_id = NEW.order_id AND d.refund_id = NEW.id
    ) OR EXISTS (
      SELECT 1 FROM public.notificacoes n
       WHERE n.usuario_id = v_usuario_id
         AND n.dados ->> 'evento' = 'estorno_cancelado_concluido'
         AND n.dados ->> 'refund_id' = NEW.id::text
    ) THEN
      RETURN NEW;
    END IF;

    -- Separadores literais: troque milhar e decimal sem depender de lc_numeric.
    v_mensagem := 'Seu dinheiro voltou: R$ '
      || translate(to_char(v_valor, 'FM9,999,999,990.00'), ',.', '.,') || '.'
      || CASE v_metodo
           WHEN 'pix' THEN ' No Pix, cai na conta de origem.'
           WHEN 'credito' THEN ' No cartão de crédito, o estorno aparece na fatura.'
           WHEN 'debito' THEN ' No débito, o valor volta para a conta do cartão.'
           ELSE ''
         END;

    INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
    VALUES (v_usuario_id, 'success', 'Estorno confirmado', v_mensagem,
            jsonb_build_object('order_id', NEW.order_id, 'refund_id', NEW.id,
                               'evento', 'estorno_cancelado_concluido'));
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    RAISE WARNING 'estorno_cancelado_avisa_cliente: aviso da parcela % falhou (SQLSTATE %).', NEW.id, SQLSTATE;
  END;
  RETURN NEW;
END;
$avisa_estorno$;

REVOKE ALL ON FUNCTION public.estorno_cancelado_avisa_cliente() FROM PUBLIC, anon, authenticated, service_role;

-- O estado definitivo só existe no fim da transação: concluir_estorno pode
-- cancelar o pedido depois de carimbar a parcela, e o conciliador da 1675 pode
-- vincular uma devolução depois do carimbo. Sem travar pedido ou devolução aqui.
CREATE CONSTRAINT TRIGGER tr_order_refunds_avisa_estorno_cancelado
AFTER UPDATE OF concluido_em ON public.order_refunds
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (OLD.concluido_em IS NULL AND NEW.concluido_em IS NOT NULL AND NEW.status = 'concluido')
EXECUTE FUNCTION public.estorno_cancelado_avisa_cliente();
