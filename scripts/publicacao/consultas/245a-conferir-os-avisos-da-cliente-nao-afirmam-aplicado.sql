-- 245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado
-- Só catálogo; não lê pedido, cliente, devolução nem aviso. DEPOIS da 20261692000000: o sino do pagamento depois do
-- cancelamento tem o corpo desta (a frase com a promessa do e-mail), com os atributos e o gatilho de sempre; o
-- auxiliar do sino da devolução é o da 20261225000000; o aviso do reembolso com problema existe, é privado, e o
-- gatilho dele olha só a virada da linha de order_refunds para 'falhou'.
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
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: corpo (md5)', '1f25c460b13ff80a9065dbd5916fe2ee',
    -- A 20261717000000 só troca a frase do pagamento fora do prazo (269a).
    COALESCE((SELECT CASE WHEN assinaturas <> 1 THEN 'sobrecarga'
                          WHEN hash = '5f2b4874eb94e7400cc62113dbcd2215' THEN '1f25c460b13ff80a9065dbd5916fe2ee' ELSE hash END FROM pagamento), 'ausente')
  UNION ALL SELECT 'notifica_cliente_de_mudanca_de_pagamento: atributos e gatilho do pedido ligado', 'sim',
    COALESCE((SELECT CASE WHEN ligado THEN 'sim' ELSE 'divergente' END FROM pagamento), 'ausente')
  UNION ALL SELECT 'devolucao__avisar_reembolso: auxiliar do sino da devolucao (md5)', '769267b826e4629b91da056c28b393da',
    -- A 20261715000000 só acrescenta a guarda de devolução sem dono (267a).
    COALESCE((SELECT CASE WHEN hash = '3c2a517eb01f098afa59739fb9de28c1' THEN '769267b826e4629b91da056c28b393da' ELSE hash END FROM auxiliar), 'ausente')
  UNION ALL SELECT 'devolucao_avisa_reembolso_com_problema: corpo e acesso privado', '1d059e67410b54fc0d1d410bf20030ff',
    CASE WHEN (SELECT count(*) FROM funcao) = 0 THEN 'ausente'
         WHEN (SELECT count(*) FROM funcao) = 1 AND (SELECT bool_and(privada) FROM funcao)
           THEN (SELECT hash FROM funcao) ELSE 'divergente' END
  UNION ALL SELECT 'order_refunds: gatilho do aviso de reembolso com problema', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
