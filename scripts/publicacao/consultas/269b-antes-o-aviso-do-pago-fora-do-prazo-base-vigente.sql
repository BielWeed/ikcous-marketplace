-- 269b-antes-o-aviso-do-pago-fora-do-prazo-base-vigente
-- SÓ LEITURA, só catálogo. ANTES da 20261717000000: o sino do pagamento depois do cancelamento está no corpo da
-- 20261692000000 (md5 1f25c460b13ff80a9065dbd5916fe2ee), com os atributos e o gatilho de sempre. Comportamento provado
-- por tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs no CI.
WITH pagamento AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS hash,
    (SELECT count(*) FROM pg_proc q
      WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'notifica_cliente_de_mudanca_de_pagamento') AS assinaturas,
    (p.prokind = 'f' AND p.prosecdef AND p.provolatile = 'v' AND NOT p.proretset
     AND p.prorettype = 'trigger'::regtype AND p.pronargs = 0
     AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = to_regclass('public.marketplace_orders')
                    AND t.tgname = 'tr_pagamento_avisa_o_cliente'
                    AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgfoid = p.oid)) AS ligado
    FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: corpo (md5)', '1f25c460b13ff80a9065dbd5916fe2ee',
    COALESCE((SELECT CASE WHEN assinaturas = 1 THEN hash ELSE 'sobrecarga' END FROM pagamento), 'ausente')
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado', 'sim',
    COALESCE((SELECT CASE WHEN ligado THEN 'sim' ELSE 'divergente' END FROM pagamento), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
