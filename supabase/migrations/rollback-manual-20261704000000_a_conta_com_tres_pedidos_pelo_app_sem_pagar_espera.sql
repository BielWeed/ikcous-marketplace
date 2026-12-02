-- Rollback manual da 20261704000000 (a conta com 3 pedidos pelo app sem pagar espera 24 h): tira o gatilho e a funcao novos
-- DESTA migration e nada mais. Nenhuma linha e lida nem escrita; create_marketplace_order_v23/_v24 nunca foram tocadas pela ida,
-- entao nada precisa voltar nelas. Depois do rollback a conta volta a poder abrir pedido pelo app sem limite (o comportamento de
-- antes). Idempotente: repetir nao falha (DROP IF EXISTS). Rodar na transacao do aplicador.
-- O DROP TRIGGER pede ACCESS EXCLUSIVE em marketplace_orders: o lock_timeout de 5 s faz o arquivo FALHAR LIMPO (55P03) se houver
-- pedido em voo, em vez de enfileirar o checkout; o aplicador repete.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261704000000$
DECLARE
  v_hash text;
BEGIN
  -- So desfaz o que e desta migration: a funcao ausente, ou com o corpo dela.
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
    FROM pg_proc WHERE oid = to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()');
  IF v_hash IS NOT NULL AND v_hash <> 'b6a47640c4fe4e27ed3231443e948b2e' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a_conta_nao_acumula_pedido_pelo_app_sem_pagar() existe com corpo desconhecido (%) -- nao e o desta migration, nada removido.', v_hash;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite'
               AND (t.tgrelid IS DISTINCT FROM 'public.marketplace_orders'::regclass
                    OR t.tgfoid IS DISTINCT FROM to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()'))) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tr_pedido_pelo_app_sem_pagar_tem_limite aponta para outra funcao ou tabela -- nao e o desta migration, nada removido.';
  END IF;
END $preflight_rollback_20261704000000$;

DROP TRIGGER IF EXISTS tr_pedido_pelo_app_sem_pagar_tem_limite ON public.marketplace_orders;
DROP FUNCTION IF EXISTS public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar();

DO $posvoo_rollback_20261704000000$
BEGIN
  IF to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: a funcao ou o gatilho da 20261704000000 continuam no ar.';
  END IF;
END $posvoo_rollback_20261704000000$;

NOTIFY pgrst, 'reload schema';
