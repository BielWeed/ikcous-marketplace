-- 230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado
-- Só catálogo; não lê pedido, cliente ou aviso.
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
  SELECT md5(replace(p.prosrc, chr(13), '')) AS hash,
    (p.oid = to_regprocedure('public.estorno_cancelado_avisa_cliente()')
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
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'estorno_cancelado_avisa_cliente'
), gatilho AS (
  SELECT t.tgtype = 17 AND t.tgenabled = 'O' AND NOT t.tgisinternal
    AND t.tgnargs = 0 AND t.tgdeferrable AND t.tginitdeferred AND t.tgconstraint <> 0
    AND t.tgfoid = to_regprocedure('public.estorno_cancelado_avisa_cliente()')
    AND t.tgattr::text = a.attnum::text
    AND regexp_replace(
      substring(pg_get_triggerdef(t.oid) FROM ' WHEN (.*) EXECUTE FUNCTION '),
      '[[:space:]()]', '', 'g'
    ) = 'old.concluido_emISNULLANDnew.concluido_emISNOTNULLANDnew.status=''concluido''::text'
      AS correto
    FROM pg_trigger t
    JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attname = 'concluido_em' AND NOT a.attisdropped
   WHERE t.tgrelid = to_regclass('public.order_refunds')
     AND t.tgname = 'tr_order_refunds_avisa_estorno_cancelado'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'base: confirmacao por parcela e aviso da devolucao de produto', 'sim',
    CASE WHEN pronta THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'estorno_cancelado_avisa_cliente: corpo e acesso privado', 'f0a8d411d6e0fe031f9a461e9a8b24b1',
    CASE WHEN (SELECT count(*) FROM funcao) = 0 THEN 'ausente'
         WHEN (SELECT count(*) FROM funcao) = 1 AND (SELECT bool_and(privada) FROM funcao)
           THEN (SELECT hash FROM funcao) ELSE 'divergente' END
  UNION ALL SELECT 'order_refunds: gatilho adiado no carimbo da parcela', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
