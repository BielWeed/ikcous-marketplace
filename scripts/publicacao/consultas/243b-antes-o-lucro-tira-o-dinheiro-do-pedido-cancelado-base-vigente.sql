-- 243b-antes-o-lucro-tira-o-dinheiro-do-pedido-cancelado-base-vigente: ANTES da 20261690000000 (o corpo vigente de fin_dre: md5 d450c4da8b767f39d5204f6dfe9e8345, o da 20261683000000).
-- SO LEITURA; rol fechado de 7 linhas: as 5 do catalogo da 243a (controle; fin_dre corpo, atributos e ACL; fin__movimentos) e DUAS contagens agregadas por loja, sem
-- devolver dado de pedido: quantos pedidos pagos e cancelados passam a descontar no dia do cancelamento quando a 20261690000000 entrar, e em quantos meses do Resultado
-- cai esse desconto (o mes do cancelamento: o maior entre o dia do pagamento, o ULTIMO registro de entrada em 'cancelled' do historico e, no cancelado depois de enviado, o dia em que o
-- produto voltou). Nao chama nenhuma funcao. Comportamento provado por tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'fin_dre') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin_dre(date,date)')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), mov AS (
  SELECT COALESCE((SELECT count(*) FROM unnest(p.proargnames, p.proargmodes) AS a(nome, modo)
                    WHERE a.modo = 't' AND a.nome IN ('pedido_id', 'origem', 'status', 'valor', 'data_competencia')) = 5, false) AS colunas
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.fin__movimentos(date,date)')
), visibilidade AS (
  -- O papel de leitura tem SELECT/BYPASSRLS: com RLS ativa para ele a contagem seria parcial e a linha reprova (nunca um zero falso).
  SELECT NOT row_security_active('public.marketplace_orders'::regclass)
     AND NOT row_security_active('public.marketplace_order_history'::regclass) AS completa
), cancelados AS (
  -- O mesmo balde do corpo novo: cancelado com o dinheiro recebido, fora o cancelado depois de enviado que espera o produto voltar.
  SELECT GREATEST((COALESCE(o.pagamento_recebido_em, o.paid_at) AT TIME ZONE 'America/Sao_Paulo')::date,
                  COALESCE((SELECT (max(h.created_at) AT TIME ZONE 'America/Sao_Paulo')::date FROM public.marketplace_order_history h
                             WHERE h.order_id = o.id AND h.new_status = 'cancelled'
                               AND h.old_status IS DISTINCT FROM 'cancelled'),
                           (COALESCE(o.pagamento_recebido_em, o.paid_at) AT TIME ZONE 'America/Sao_Paulo')::date),
                  CASE WHEN COALESCE(o.cancelled_after_shipping, false)
                       THEN (o.returned_to_seller_at AT TIME ZONE 'America/Sao_Paulo')::date END) AS dia
    FROM public.marketplace_orders o
   WHERE (SELECT completa FROM visibilidade)
     AND o.status = 'cancelled'
     AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
     AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
     AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)
), impacto AS (
  SELECT count(*) AS pedidos, count(DISTINCT date_trunc('month', dia)) AS meses FROM cancelados
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END, NULL::boolean
  UNION ALL
  SELECT 'fin_dre: corpo exato (md5)', 'd450c4da8b767f39d5204f6dfe9e8345', COALESCE((SELECT h FROM fn), 'AUSENTE'), NULL
  UNION ALL
  SELECT 'fin_dre: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'fin_dre: EXECUTE authenticated, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'fin__movimentos: devolve pedido_id, origem, status, valor e data_competencia', 'sim',
    CASE WHEN (SELECT colunas FROM mov) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'pedidos pagos e cancelados que passam a descontar no dia do cancelamento nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT pedidos FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
  UNION ALL
  SELECT 'meses do resultado em que o desconto do cancelamento cai nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT meses FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
)
SELECT item, esperado, vivo, COALESCE(ok, vivo = esperado) AS ok FROM itens ORDER BY 4, item;
