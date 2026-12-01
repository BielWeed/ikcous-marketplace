-- 244b-antes-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-base-vigente: ANTES da 20261691000000 (o corpo vigente de crm_visao: md5 0dfda3ea5129c6f8aabfcf0052fd2936, o da 20261232000000).
-- SO LEITURA; rol fechado de 6 linhas: as 4 do catalogo da 244a (controle; crm_visao corpo, atributos e ACL) e DUAS contagens agregadas por loja, sem devolver dado de
-- pedido: quantos pedidos pagos e cancelados ANTES do envio saem da taxa de devolucao quando a 20261691000000 entrar, e em quantos meses (do pagamento) eles caem.
-- Nao chama nenhuma funcao. Comportamento provado por tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs no CI.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 's' AND NOT p.proretset AND NOT p.proisstrict
     AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
     AND pg_get_function_result(p.oid) = 'jsonb'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'crm_visao') = 1, false) AS atributos,
    COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM (SELECT 1) um
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.crm_visao(date,date)')
  LEFT JOIN pg_language l ON l.oid = p.prolang
), visibilidade AS (
  -- O papel de leitura tem SELECT/BYPASSRLS: com RLS ativa para ele a contagem seria parcial e a linha reprova (nunca um zero falso).
  SELECT NOT row_security_active('public.marketplace_orders'::regclass) AS completa
), saem AS (
  -- A turma de hoje (venda paga com o dia do dinheiro) menos o que a regra nova tira: cancelado que nao foi cancelado depois de enviado.
  SELECT date_trunc('month', COALESCE(o.pagamento_recebido_em, o.paid_at) AT TIME ZONE 'America/Sao_Paulo') AS mes
    FROM public.marketplace_orders o
   WHERE (SELECT completa FROM visibilidade)
     AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
     AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
     AND o.status = 'cancelled'
     AND NOT COALESCE(o.cancelled_after_shipping, false)
), impacto AS (
  SELECT count(*) AS pedidos, count(DISTINCT mes) AS meses FROM saem
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END, NULL::boolean
  UNION ALL
  SELECT 'crm_visao: corpo exato (md5)', '0dfda3ea5129c6f8aabfcf0052fd2936', COALESCE((SELECT h FROM fn), 'AUSENTE'), NULL
  UNION ALL
  SELECT 'crm_visao: assinatura e atributos conhecidos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, uma so)', 'sim',
    CASE WHEN (SELECT atributos FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'crm_visao: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN (SELECT acl FROM fn) THEN 'sim' ELSE 'nao' END, NULL
  UNION ALL
  SELECT 'pedidos pagos e cancelados antes do envio que saem da taxa de devolucao nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT pedidos FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
  UNION ALL
  SELECT 'meses da taxa de devolucao que mudam nesta loja', 'contagem completa',
    CASE WHEN (SELECT completa FROM visibilidade) THEN (SELECT meses FROM impacto)::text ELSE 'VISIBILIDADE_INCOMPLETA' END,
    (SELECT completa FROM visibilidade)
)
SELECT item, esperado, vivo, COALESCE(ok, vivo = esperado) AS ok FROM itens ORDER BY 4, item;
