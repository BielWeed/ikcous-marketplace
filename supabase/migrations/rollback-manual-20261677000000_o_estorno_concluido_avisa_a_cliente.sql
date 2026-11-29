-- Desliga só os avisos futuros; preserva o histórico do sino e os estornos.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS tr_order_refunds_avisa_estorno_cancelado ON public.order_refunds;
DROP FUNCTION IF EXISTS public.estorno_cancelado_avisa_cliente();
