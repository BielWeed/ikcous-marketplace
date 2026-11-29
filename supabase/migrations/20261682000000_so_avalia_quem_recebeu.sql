-- A política de INSERT espelha OrderDetailsView.tsx: só pedido próprio com
-- status 'delivered' e com o produto avaliado. Mudar uma regra exige mudar a outra.
-- Devolução (total ou parcial) e estorno não bloqueiam nova avaliação; selo,
-- moderação e avaliações antigas continuam como estão. Sem BEGIN/COMMIT.
-- Conferência: fichas 235b (antes) e 235a (depois), somente catálogo.

-- Não espere indefinidamente pela trava exclusiva de reviews.
SET LOCAL lock_timeout = '5s';

ALTER POLICY reviews_insert_policy ON public.reviews
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND verified = false
    AND status = 'pendente'
    AND COALESCE(
      (SELECT sc.enable_reviews FROM public.store_config sc WHERE sc.id = 1),
      true
    )
    AND EXISTS (
      SELECT 1
      FROM public.marketplace_orders o
      JOIN public.marketplace_order_items oi ON oi.order_id = o.id
      WHERE o.user_id = reviews.user_id
        AND o.status = 'delivered'
        AND oi.product_id = reviews.product_id
    )
  );
