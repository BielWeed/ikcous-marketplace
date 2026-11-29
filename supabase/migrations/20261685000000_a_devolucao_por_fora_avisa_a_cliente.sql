-- Quando a lojista registra que já devolveu o dinheiro por fora ("Já estornei":
-- registrar_estorno_manual, _com_origem e _apos_espera), a cliente ganha um aviso
-- no sino. As três portas gravam payment_status = 'estornado' e o primeiro carimbo
-- de estorno_manual_registrado_em no mesmo UPDATE; o gatilho olha só essa virada,
-- sem tocar nas funções de dinheiro. O estorno pelo Mercado Pago não carimba a
-- marca manual e segue com o aviso da 1677. A venda do balcão anulada também
-- carimba a marca, mas a cliente estava na loja: canal 'presencial' fica de fora.
-- Conferência: 238b antes, 238a depois. Rollback desliga só os avisos futuros.
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.estorno_manual_avisa_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '250ms'
AS $avisa_estorno_manual$
BEGIN
  -- Convidado não tem sino; no balcão a cliente recebeu a devolução na hora.
  IF NEW.user_id IS NULL OR NEW.canal IS NOT DISTINCT FROM 'presencial' THEN
    RETURN NEW;
  END IF;

  -- Mesma transação do registro; o aviso é acessório, inclusive se a escrita
  -- esperar uma trava em notificacoes. O bloco também protege a leitura.
  BEGIN
    IF EXISTS (
      SELECT 1 FROM public.notificacoes n
       WHERE n.usuario_id = NEW.user_id
         AND n.dados ->> 'evento' = 'estorno_manual_registrado'
         AND n.dados ->> 'order_id' = NEW.id::text
    ) THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
    VALUES (NEW.user_id, 'info', 'A loja informou a devolução',
            'A loja informou que já devolveu o dinheiro deste pedido. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer. Se não recebeu, fale com a loja informando o número do pedido.',
            jsonb_build_object('order_id', NEW.id, 'evento', 'estorno_manual_registrado'));
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    RAISE WARNING 'estorno_manual_avisa_cliente: aviso do pedido % falhou (SQLSTATE %).', NEW.id, SQLSTATE;
  END;
  RETURN NEW;
END;
$avisa_estorno_manual$;

REVOKE ALL ON FUNCTION public.estorno_manual_avisa_cliente() FROM PUBLIC, anon, authenticated, service_role;

-- Só a primeira marca: repetir o "Já estornei" encontra o pedido já estornado
-- e carimbado, e a condição abaixo deixa de valer.
CREATE TRIGGER tr_marketplace_orders_avisa_estorno_manual
AFTER UPDATE OF payment_status, estorno_manual_registrado_em ON public.marketplace_orders
FOR EACH ROW
WHEN (NEW.payment_status = 'estornado'
      AND OLD.payment_status IS DISTINCT FROM 'estornado'
      AND OLD.estorno_manual_registrado_em IS NULL
      AND NEW.estorno_manual_registrado_em IS NOT NULL)
EXECUTE FUNCTION public.estorno_manual_avisa_cliente();
