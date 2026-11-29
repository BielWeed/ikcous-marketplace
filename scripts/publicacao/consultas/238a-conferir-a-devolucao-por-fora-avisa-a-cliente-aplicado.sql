-- 238a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado
-- Só catálogo; não lê pedido, cliente ou aviso.
WITH base AS (
  SELECT to_regprocedure('public.registrar_estorno_manual(uuid)') IS NOT NULL
    AND to_regclass('public.notificacoes') IS NOT NULL
    AND (SELECT count(*) FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.marketplace_orders')
            AND a.attname IN ('payment_status', 'estorno_manual_registrado_em', 'canal', 'user_id')
            AND NOT a.attisdropped) = 4 AS pronta
), funcao AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS hash,
    (p.oid = to_regprocedure('public.estorno_manual_avisa_cliente()')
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
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'estorno_manual_avisa_cliente'
), gatilho AS (
  SELECT t.tgtype = 17 AND t.tgenabled = 'O' AND NOT t.tgisinternal
    AND t.tgnargs = 0 AND NOT t.tgdeferrable AND t.tgconstraint = 0
    AND t.tgfoid = to_regprocedure('public.estorno_manual_avisa_cliente()')
    AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
           FROM pg_attribute a
          WHERE a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr::int2[]))
        = ARRAY['estorno_manual_registrado_em', 'payment_status']
    AND regexp_replace(
      substring(pg_get_triggerdef(t.oid) FROM ' WHEN (.*) EXECUTE FUNCTION '),
      '[[:space:]()]', '', 'g'
    ) = 'new.payment_status=''estornado''::textANDold.payment_statusISDISTINCTFROM''estornado''::textANDold.estorno_manual_registrado_emISNULLANDnew.estorno_manual_registrado_emISNOTNULL'
      AS correto
    FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.marketplace_orders')
     AND t.tgname = 'tr_marketplace_orders_avisa_estorno_manual'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'base: devolucao por fora, colunas do pedido e sininho', 'sim',
    CASE WHEN pronta THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'estorno_manual_avisa_cliente: corpo e acesso privado', 'f42359a356a53943bf7a7f903426b2f9',
    CASE WHEN (SELECT count(*) FROM funcao) = 0 THEN 'ausente'
         WHEN (SELECT count(*) FROM funcao) = 1 AND (SELECT bool_and(privada) FROM funcao)
           THEN (SELECT hash FROM funcao) ELSE 'divergente' END
  UNION ALL SELECT 'marketplace_orders: gatilho na primeira marca de devolucao por fora', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
