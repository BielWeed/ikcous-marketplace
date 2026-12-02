-- Restaura o WITH CHECK da 20261031000000; não mexe em nenhuma avaliação.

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
  );
