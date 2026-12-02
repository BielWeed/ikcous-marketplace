-- 230b-antes-o-estorno-concluido-avisa-a-cliente-base-vigente
-- Só catálogo; a base é a porta de confirmação e o aviso de devolução já existentes.
WITH base AS (
  SELECT to_regprocedure('public.concluir_estorno(uuid,text,text,text)') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = to_regclass('public.order_refunds')
         AND t.tgname = 'tr_order_refunds_avisa_reembolso_liberado'
         AND t.tgfoid = to_regprocedure('public.devolucao_avisa_reembolso_liberado()')
         AND t.tgenabled = 'O' AND NOT t.tgisinternal
    ) AS pronta
), funcao AS (
  SELECT 1
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'estorno_cancelado_avisa_cliente'
), gatilho AS (
  SELECT 1 FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.order_refunds')
     AND t.tgname = 'tr_order_refunds_avisa_estorno_cancelado'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'base: confirmacao por parcela e aviso da devolucao de produto', 'sim',
    CASE WHEN pronta THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'estorno_cancelado_avisa_cliente: corpo e acesso privado', 'ausente',
    CASE WHEN EXISTS (SELECT 1 FROM funcao) THEN 'presente' ELSE 'ausente' END
  UNION ALL SELECT 'order_refunds: gatilho adiado no carimbo da parcela', 'ausente',
    CASE WHEN EXISTS (SELECT 1 FROM gatilho) THEN 'presente' ELSE 'ausente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
