-- 241b-antes-o-inicio-desconta-o-que-pode-ja-ter-saido-base-vigente: ANTES da 20261688000000 (o corpo vigente de painel_inicio: md5 b4c3665bd806ae8fe8960e5f6d9dde29, o da 20261402000000).
-- SO LEITURA; rol fechado de 7 linhas: as 6 do catalogo da 241a (controle; painel_inicio corpo, atributos e ACL; fin_dre; pedido__saldo_a_estornar) e UMA contagem agregada
-- por loja, sem devolver dado de pedido: quantos pedidos cancelados e pagos do "Dinheiro a devolver" tem linha de estorno falhou ou recusado (os CANDIDATOS a ficar em
-- duvida: o numero deles pode cair quando a 20261688000000 entrar; o por fora parcial mora em order_refund_prova, fechada a todo papel, e nao entra na conta). Nao chama
-- nenhuma funcao. Comportamento provado por tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset
     AND pg_get_function_arguments(p.oid) = ''
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'painel_inicio') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl,
    p.proowner AS dono
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.painel_inicio()')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), dre AS (
  SELECT COALESCE(position('''lucro_liquido''' IN p.prosrc) > 0 AND position('''receita_liquida''' IN p.prosrc) > 0, false) AS chaves
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin_dre(date,date)')
), saldo AS (
  SELECT COALESCE(p.prokind = 'f' AND NOT p.proretset
     AND pg_get_function_result(p.oid) = 'numeric'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'pedido__saldo_a_estornar') = 1
     AND has_function_privilege((SELECT dono FROM fn), p.oid, 'EXECUTE'), false) AS ok
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.pedido__saldo_a_estornar(uuid)')
), visibilidade AS (
  -- O papel de leitura tem SELECT/BYPASSRLS: com RLS ativa para ele a contagem seria parcial e a linha reprova (nunca um zero falso).
  SELECT NOT row_security_active('public.order_refunds'::regclass)
     AND NOT row_security_active('public.marketplace_orders'::regclass) AS completa
), impacto AS (
  -- O mesmo balde do cartao (cancelado cujo pagamento entrou, fora o que espera o produto voltar) com ALGUMA linha falhou/recusado.
  SELECT count(*) AS total
    FROM public.marketplace_orders o
   WHERE (SELECT completa FROM visibilidade)
     AND o.status = 'cancelled'
     AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
     AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)
     AND EXISTS (SELECT 1 FROM public.order_refunds r WHERE r.order_id = o.id AND r.status IN ('falhou', 'recusado'))
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END, NULL::boolean
  UNION ALL
  SELECT 'painel_inicio: corpo exato (md5)', 'b4c3665bd806ae8fe8960e5f6d9dde29', COALESCE((SELECT h FROM fn), 'AUSENTE'), NULL
  UNION ALL
  SELECT 'painel_inicio: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'painel_inicio: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'fin_dre: devolve lucro_liquido e receita_liquida', 'sim',
    CASE WHEN (SELECT chaves FROM dre) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'pedido__saldo_a_estornar: uma so, devolve numeric e o dono de painel_inicio executa', 'sim',
    CASE WHEN (SELECT ok FROM saldo) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'pedidos do dinheiro a devolver com estorno falhou ou recusado nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT total FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
)
SELECT item, esperado, vivo, COALESCE(ok, vivo = esperado) AS ok FROM itens ORDER BY 4, item;
