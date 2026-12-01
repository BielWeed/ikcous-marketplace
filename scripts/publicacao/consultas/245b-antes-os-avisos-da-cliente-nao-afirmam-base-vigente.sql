-- 245b-antes-os-avisos-da-cliente-nao-afirmam-base-vigente
-- SÓ LEITURA. ANTES da 20261692000000: o sino do pagamento depois do cancelamento está no corpo da 20261027000000
-- (md5 65f6740a2e0e115b6be2c184bab73d0f), com os atributos e o gatilho de sempre; o auxiliar do sino da devolução é
-- o da 20261225000000; o aviso do reembolso com problema e o gatilho dele ainda não existem. Rol fechado de 7 linhas:
-- as 6 de catálogo da 245a e UMA contagem agregada por loja, sem devolver dado de devolução nem de cliente: quantas
-- devoluções concluídas com reembolso pelo Mercado Pago estão com a linha do estorno ainda em andamento ('solicitado'
-- ou 'em_processamento') — são as que passam a avisar a cliente se o reembolso falhar depois do apply (o que já
-- falhou antes não ganha aviso retroativo). Não chama nenhuma função. Comportamento provado por
-- tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs no CI.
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
), auxiliar AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS hash
    FROM pg_proc p
   WHERE p.oid = to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)')
), funcao AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS hash,
    (p.oid = to_regprocedure('public.devolucao_avisa_reembolso_com_problema()')
     AND p.prosecdef AND NOT p.proretset AND p.provolatile = 'v'
     AND p.prokind = 'f' AND p.prorettype = 'trigger'::regtype
     AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
     AND p.proconfig = ARRAY['search_path=""', 'lock_timeout=250ms']
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (
       SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
        WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
     )) AS privada
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'devolucao_avisa_reembolso_com_problema'
), gatilho AS (
  SELECT t.tgtype = 17 AND t.tgenabled = 'O' AND NOT t.tgisinternal
    AND t.tgnargs = 0 AND NOT t.tgdeferrable AND t.tgconstraint = 0
    AND t.tgfoid = to_regprocedure('public.devolucao_avisa_reembolso_com_problema()')
    AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
           FROM pg_attribute a
          WHERE a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr::int2[])) = ARRAY['status']
    AND regexp_replace(
      substring(pg_get_triggerdef(t.oid) FROM ' WHEN (.*) EXECUTE FUNCTION '),
      '[[:space:]()]', '', 'g'
    ) = 'old.statusISDISTINCTFROMnew.statusANDnew.status=''falhou''::text'
      AS correto
    FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.order_refunds')
     AND t.tgname = 'tr_order_refunds_avisa_reembolso_com_problema'
), visibilidade AS (
  -- O papel de leitura tem SELECT/BYPASSRLS: com RLS ativa para ele a contagem seria parcial e a linha reprova (nunca um zero falso).
  SELECT NOT row_security_active('public.devolucoes'::regclass)
     AND NOT row_security_active('public.order_refunds'::regclass) AS completa
), impacto AS (
  -- Devoluções concluídas com reembolso pelo Mercado Pago (não o combinado com a loja) com a linha ainda em andamento.
  SELECT count(*) AS total
    FROM public.devolucoes d
   WHERE (SELECT completa FROM visibilidade)
     AND d.status = 'concluida'
     AND d.resolucao_final = 'reembolso'
     AND NOT d.reembolso_manual
     AND EXISTS (SELECT 1 FROM public.order_refunds r
                  WHERE r.id = d.refund_id AND r.status IN ('solicitado', 'em_processamento'))
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END, NULL::boolean
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: corpo (md5)', '65f6740a2e0e115b6be2c184bab73d0f',
    COALESCE((SELECT CASE WHEN assinaturas = 1 THEN hash ELSE 'sobrecarga' END FROM pagamento), 'ausente'), NULL
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado', 'sim',
    COALESCE((SELECT CASE WHEN ligado THEN 'sim' ELSE 'divergente' END FROM pagamento), 'ausente'), NULL
  UNION ALL SELECT 'devolucao__avisar_reembolso: auxiliar do sino da devolucao (md5)', '769267b826e4629b91da056c28b393da',
    COALESCE((SELECT hash FROM auxiliar), 'ausente'), NULL
  UNION ALL SELECT 'devolucao_avisa_reembolso_com_problema: corpo e acesso privado', 'ausente',
    CASE WHEN (SELECT count(*) FROM funcao) = 0 THEN 'ausente'
         WHEN (SELECT count(*) FROM funcao) = 1 AND (SELECT bool_and(privada) FROM funcao)
           THEN (SELECT hash FROM funcao) ELSE 'divergente' END, NULL
  UNION ALL SELECT 'order_refunds: gatilho do aviso de reembolso com problema', 'ausente',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente'), NULL
  UNION ALL SELECT 'devolucoes com reembolso pelo Mercado Pago em andamento nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT total FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
)
SELECT item, esperado, vivo, COALESCE(ok, vivo = esperado) AS ok FROM itens ORDER BY 4, item;
