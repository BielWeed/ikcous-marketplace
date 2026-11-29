-- 239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado
-- Só catálogo; não lê pedido, cliente nem aviso. DEPOIS da 20261686000000: as duas portas
-- que estornam o pedido marcam a transação (corpos desta), a porta com origem segue a da
-- 20261675000000, o aviso é privado e o gatilho olha a primeira virada para 'estornado'.
WITH base AS (
  SELECT to_regclass('public.notificacoes') IS NOT NULL
    AND (SELECT count(*) FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.marketplace_orders')
            AND a.attname IN ('payment_status', 'estorno_manual_registrado_em', 'canal', 'user_id')
            AND a.attnum > 0 AND NOT a.attisdropped) = 4 AS pronta
), portas AS (
  SELECT t.chave, p.oid, md5(replace(p.prosrc, chr(13), '')) AS hash,
    (SELECT count(*) FROM pg_proc q
      WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) AS assinaturas,
    (p.prosecdef AND p.provolatile = 'v' AND NOT p.proretset
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
                      WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE')) AS do_lojista
    FROM (VALUES ('manual', 'registrar_estorno_manual', 'public.registrar_estorno_manual(uuid)'),
                 ('espera', 'registrar_estorno_manual_apos_espera', 'public.registrar_estorno_manual_apos_espera(uuid,uuid,text)'),
                 ('origem', 'registrar_estorno_manual_com_origem', 'public.registrar_estorno_manual_com_origem(uuid,text)'))
      AS t(chave, nome, assinatura)
    JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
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
  UNION ALL SELECT 'base: colunas do pedido e sininho', 'sim',
    CASE WHEN pronta THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'registrar_estorno_manual: corpo (md5)', '1f31f65a725c789fe55185c8081b6a0b',
    COALESCE((SELECT CASE WHEN assinaturas = 1 THEN hash ELSE 'sobrecarga' END FROM portas WHERE chave = 'manual'), 'ausente')
  UNION ALL SELECT 'registrar_estorno_manual_apos_espera: corpo (md5)', '39eecea38e84fbc3d75a580bdc5217d0',
    COALESCE((SELECT CASE WHEN assinaturas = 1 THEN hash ELSE 'sobrecarga' END FROM portas WHERE chave = 'espera'), 'ausente')
  UNION ALL SELECT 'registrar_estorno_manual_com_origem: estorna pela porta de sempre (md5)', '9ac7d0981c2767e25bc54256d368f185',
    COALESCE((SELECT CASE WHEN assinaturas = 1 THEN hash ELSE 'sobrecarga' END FROM portas WHERE chave = 'origem'), 'ausente')
  UNION ALL SELECT 'as tres portas: atributos e EXECUTE so do lojista', 'sim',
    CASE WHEN (SELECT count(*) FROM portas) < 3 THEN 'ausente'
         WHEN (SELECT bool_and(do_lojista) FROM portas) THEN 'sim' ELSE 'divergente' END
  UNION ALL SELECT 'estorno_manual_avisa_cliente: corpo e acesso privado', 'cf3523485fc968ab0c31c0825b5d52dc',
    CASE WHEN (SELECT count(*) FROM funcao) = 0 THEN 'ausente'
         WHEN (SELECT count(*) FROM funcao) = 1 AND (SELECT bool_and(privada) FROM funcao)
           THEN (SELECT hash FROM funcao) ELSE 'divergente' END
  UNION ALL SELECT 'marketplace_orders: gatilho do aviso da devolucao por fora', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
