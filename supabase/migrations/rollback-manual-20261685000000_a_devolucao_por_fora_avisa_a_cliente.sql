-- Desliga só os avisos futuros; preserva o histórico do sino e os estornos.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER IF EXISTS tr_marketplace_orders_avisa_estorno_manual ON public.marketplace_orders;
DROP FUNCTION IF EXISTS public.estorno_manual_avisa_cliente();
