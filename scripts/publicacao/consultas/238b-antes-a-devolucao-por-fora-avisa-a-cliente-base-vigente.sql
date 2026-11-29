-- 238b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente
-- Só catálogo; a base é a porta "Já estornei", as colunas do pedido e o sininho.
WITH base AS (
  SELECT to_regprocedure('public.registrar_estorno_manual(uuid)') IS NOT NULL
    AND to_regclass('public.notificacoes') IS NOT NULL
    AND (SELECT count(*) FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.marketplace_orders')
            AND a.attname IN ('payment_status', 'estorno_manual_registrado_em', 'canal', 'user_id')
            AND NOT a.attisdropped) = 4 AS pronta
), funcao AS (
  SELECT 1
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'estorno_manual_avisa_cliente'
), gatilho AS (
  SELECT 1 FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.marketplace_orders')
     AND t.tgname = 'tr_marketplace_orders_avisa_estorno_manual'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'base: devolucao por fora, colunas do pedido e sininho', 'sim',
    CASE WHEN pronta THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'estorno_manual_avisa_cliente: corpo e acesso privado', 'ausente',
    CASE WHEN EXISTS (SELECT 1 FROM funcao) THEN 'presente' ELSE 'ausente' END
  UNION ALL SELECT 'marketplace_orders: gatilho na primeira marca de devolucao por fora', 'ausente',
    CASE WHEN EXISTS (SELECT 1 FROM gatilho) THEN 'presente' ELSE 'ausente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
