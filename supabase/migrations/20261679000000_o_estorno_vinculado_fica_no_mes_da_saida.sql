-- Migration 20261679000000 — o estorno vinculado fica no mês da saída.
-- No Extrato e no Resultado, a saída do MP vinculada à devolução usa o dia em
-- que a loja a registrou. Estorno direto, sem carimbo ou previsto segue igual.
-- Só recria a função; não grava dados nem troca assinatura ou privilégios.
-- Sem BEGIN/COMMIT de nível superior: scripts/db-apply.cjs controla a transação.
-- Conferência: 232b antes, 232a depois. Rollback restaura o corpo da 1675.

DO $preflight_migration_1679$
DECLARE
  v_fn oid := to_regprocedure('public.fin__movimentos(date,date)');
  v_hash text;
BEGIN
  IF v_fn IS NULL
     OR (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'fin__movimentos') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: fin__movimentos ausente ou com sobrecarga.';
  END IF;

  SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc WHERE oid = v_fn;
  IF NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('public.fin__movimentos(date,date)', '4facb25c7f90c172e5094b35e9428667', '60d73a1ec282c9b779480b1c93e409e6')
    ) AS esperado(assinatura, hash_anterior, hash_desta)
    WHERE to_regprocedure(esperado.assinatura) = v_fn
      AND v_hash IN (esperado.hash_anterior, esperado.hash_desta)
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo desconhecido de fin__movimentos (%).', COALESCE(v_hash, 'ausente');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid = v_fn AND p.prokind = 'f' AND l.lanname = 'sql'
       AND NOT p.prosecdef AND p.provolatile = 's' AND NOT p.proisstrict AND p.proretset
       AND p.proconfig = ARRAY['search_path=public']::text[]
       AND pg_get_function_result(p.oid) = 'TABLE(id text, origem text, tipo text, status text, valor numeric, data date, conta_id uuid, conta_destino_id uuid, categoria_id uuid, descricao text, forma_pagamento text, pedido_id uuid, vencimento date, data_competencia date, editavel boolean, canal text, caixa_sessao_id uuid, parcela smallint, parcelas smallint)'
       AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
       AND NOT EXISTS (
         SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
          WHERE g.privilege_type = 'EXECUTE' AND g.grantee = 0
       )
       AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: assinatura, atributos ou EXECUTE de fin__movimentos divergentes.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
        WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'saida_registrada_em'
          AND attnum > 0 AND NOT attisdropped AND atttypid = 'timestamptz'::regtype
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
         JOIN pg_catalog.pg_attribute k ON k.attrelid = i.indrelid AND k.attnum = i.indkey[0]
        WHERE i.indexrelid = to_regclass('public.uq_devolucoes_refund_da_origem_mp')
          AND i.indrelid = to_regclass('public.devolucoes') AND k.attname = 'refund_id'
          AND i.indisunique AND i.indisvalid AND i.indimmediate AND i.indnkeyatts = 1
          AND pg_get_expr(i.indpred, i.indrelid) = '((origem_saida = ''mp_painel''::text) AND (refund_id IS NOT NULL))'
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta a data ou o índice único do vínculo da devolução com o estorno do MP.';
  END IF;

  PERFORM set_config('ikcous.estorno1679_movimentos',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn), true);
END $preflight_migration_1679$;

CREATE OR REPLACE FUNCTION public.fin__movimentos(p_inicio date, p_fim date)
RETURNS TABLE (
  id text, origem text, tipo text, status text, valor numeric, data date,
  conta_id uuid, conta_destino_id uuid, categoria_id uuid, descricao text,
  forma_pagamento text, pedido_id uuid, vencimento date, data_competencia date,
  editavel boolean, canal text, caixa_sessao_id uuid, parcela smallint, parcelas smallint
)
LANGUAGE sql STABLE SET search_path = public
AS $$
  WITH vendas AS (
    SELECT o.*, public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) AS dia
      FROM public.marketplace_orders o
     WHERE COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
  ), manuais AS (
    SELECT l.*,
           CASE WHEN l.status = 'realizado' THEN l.data_realizacao
                ELSE COALESCE(l.data_vencimento, l.data_competencia) END AS dia
      FROM public.fin_lancamentos l
     WHERE l.status <> 'cancelado'
  )
  SELECT * FROM (
    SELECT 'pedido:' || v.id::text,
           CASE WHEN v.canal = 'presencial' THEN 'venda_balcao'
                WHEN v.payment_method = 'online' THEN 'venda_online'
                ELSE 'venda_entrega' END,
           'entrada', 'realizado', v.total::numeric, v.dia,
           public.fin__conta_da_forma(v.payment_method), NULL::uuid,
           'f2000000-0000-4000-8000-000000000001'::uuid,
           -- O número é o que o app mostra: os 6 ÚLTIMOS caracteres do id, em maiúsculas
           -- (src/lib/numero-do-pedido.ts). A venda do balcão sem cliente nasce com
           -- customer_name = 'Venda no balcão' e não repete o nome (20261391200000).
           CASE WHEN v.canal = 'presencial'
                THEN 'Venda no balcão #' || upper(right(v.id::text, 6))
                     || COALESCE(' · ' || NULLIF(NULLIF(btrim(v.customer_name), ''), 'Venda no balcão'), '')
                ELSE 'Pedido #' || upper(right(v.id::text, 6))
                     || COALESCE(' · ' || NULLIF(btrim(v.customer_name), ''), '') END,
           public.fin__forma_do_pedido(v.payment_method, v.metodo_online),
           v.id, NULL::date, v.dia, false, v.canal, NULL::uuid, NULL::smallint, NULL::smallint
      FROM vendas v
    UNION ALL
    SELECT 'estorno:' || r.id::text, 'estorno', 'saida',
           CASE WHEN r.status = 'concluido' THEN 'realizado' ELSE 'previsto' END,
           r.amount::numeric,
           CASE WHEN r.status = 'concluido'
                THEN public.fin__dia(COALESCE(dm.saida_registrada_em, r.concluido_em))
                ELSE public.fin__dia(r.created_at) END,
           CASE WHEN dm.refund_id IS NOT NULL THEN public.fin__conta_da_saida('mp_painel', o.payment_method)
                ELSE public.fin__conta_da_forma(o.payment_method) END, NULL::uuid,
           'f2000000-0000-4000-8000-000000000010'::uuid,
           'Estorno do pedido #' || upper(right(o.id::text, 6)) || COALESCE(' · ' || NULLIF(btrim(r.motivo), ''), ''),
           public.fin__forma_do_pedido(o.payment_method, o.metodo_online),
           o.id,
           CASE WHEN r.status = 'concluido' THEN NULL ELSE public.fin__dia(r.created_at) END,
           CASE WHEN r.status = 'concluido'
                THEN public.fin__dia(COALESCE(dm.saida_registrada_em, r.concluido_em))
                ELSE public.fin__dia(r.created_at) END,
           false, o.canal, NULL::uuid, NULL::smallint, NULL::smallint
      FROM public.order_refunds r
      JOIN public.marketplace_orders o ON o.id = r.order_id
      -- A origem MP tem vínculo único por refund_id (1675); não duplica a saída.
      LEFT JOIN public.devolucoes dm ON dm.refund_id = r.id AND dm.origem_saida = 'mp_painel'
     WHERE (r.status = 'concluido' AND r.concluido_em IS NOT NULL)
        OR r.status IN ('solicitado', 'em_processamento')
    UNION ALL
    -- Estornado fora do app (registrar_estorno_manual / MP direto): o que o
    -- ledger não cobriu saiu por fora. Achado F: NÃO usa updated_at — QUALQUER
    -- update posterior do pedido empurraria a data do estorno para a frente.
    -- estorno_manual_registrado_em (20261176000000) é o carimbo do instante
    -- real; pedido estornado manualmente ANTES daquela migration cai para o
    -- updated_at (degradação documentada, sem fonte melhor disponível).
    -- Achado 1 (revisão 26/09/2026, rodada 2): desconta o que uma devolução
    -- CONCLUÍDA com reembolso manual do MESMO pedido já tirou da loja — sem
    -- isto, "devolução concluída (100) + cancela + Já devolvi" contava 100
    -- de saída duas vezes (uma pela devolução, outra pelo estorno externo).
    SELECT 'estorno_externo:' || v.id::text, 'estorno_externo', 'saida', 'realizado',
           (v.total - COALESCE(v.valor_estornado, 0) - COALESCE(dm.valor, 0))::numeric,
           public.fin__dia(COALESCE(v.estorno_manual_registrado_em, v.updated_at)),
           public.fin__conta_da_saida(v.estorno_manual_origem_saida, v.payment_method), NULL::uuid,
           'f2000000-0000-4000-8000-000000000010'::uuid,
           -- A venda do balcão anulada PELO APP (anular_venda_presencial, 20261204000000) deixa
           -- no histórico do pagamento a marca 'desfeito' de recebido_na_entrega para estornado:
           -- não é estorno feito fora do app. Só o texto muda (20261391200000).
           CASE WHEN v.canal = 'presencial' AND EXISTS (
                  SELECT 1 FROM public.marketplace_order_payment_history h
                   WHERE h.order_id = v.id AND h.acao = 'desfeito'
                     AND h.payment_status_antes = 'recebido_na_entrega'
                     AND h.payment_status_depois = 'estornado')
                THEN 'Venda do balcão anulada · #' || upper(right(v.id::text, 6))
                ELSE 'Estorno registrado fora do app · pedido #' || upper(right(v.id::text, 6)) END,
           public.fin__forma_do_pedido(v.payment_method, v.metodo_online),
           v.id, NULL::date, public.fin__dia(COALESCE(v.estorno_manual_registrado_em, v.updated_at)),
           false, v.canal, NULL::uuid, NULL::smallint, NULL::smallint
      FROM vendas v
      LEFT JOIN LATERAL (
        SELECT sum(d.valor_reembolso) AS valor FROM public.devolucoes d
         WHERE d.order_id = v.id AND d.status = 'concluida' AND d.reembolso_manual
      ) dm ON true
     WHERE v.payment_status = 'estornado'
       AND v.total - COALESCE(v.valor_estornado, 0) - COALESCE(dm.valor, 0) > 0
    UNION ALL
    SELECT 'devolucao:' || d.id::text, 'devolucao', 'saida', 'realizado', d.valor_reembolso::numeric,
           public.fin__dia(COALESCE(d.saida_registrada_em, d.concluida_em)),
           public.fin__conta_da_saida(d.origem_saida, o.payment_method), NULL::uuid,
           'f2000000-0000-4000-8000-000000000010'::uuid,
           'Reembolso da devolução ' || d.protocolo,
           public.fin__forma_do_pedido(o.payment_method, o.metodo_online),
           o.id, NULL::date, public.fin__dia(COALESCE(d.saida_registrada_em, d.concluida_em)),
           false, o.canal, NULL::uuid, NULL::smallint, NULL::smallint
      FROM public.devolucoes d
      JOIN public.marketplace_orders o ON o.id = d.order_id
     WHERE d.status = 'concluida' AND d.reembolso_manual AND d.valor_reembolso > 0
    UNION ALL
    SELECT m.id::text, m.origem, m.tipo, m.status, m.valor::numeric, m.dia,
           m.conta_id, m.conta_destino_id, m.categoria_id, m.descricao, m.forma_pagamento,
           NULL::uuid, m.data_vencimento, m.data_competencia,
           (m.caixa_sessao_id IS NULL OR EXISTS (
              SELECT 1 FROM public.fin_caixa_sessoes s WHERE s.id = m.caixa_sessao_id AND s.status = 'aberto')),
           NULL::text, m.caixa_sessao_id, m.parcela, m.parcelas
      FROM manuais m
  ) t (id, origem, tipo, status, valor, data, conta_id, conta_destino_id, categoria_id, descricao,
       forma_pagamento, pedido_id, vencimento, data_competencia, editavel, canal, caixa_sessao_id, parcela, parcelas)
  WHERE (p_inicio IS NULL OR t.data >= p_inicio)
    AND (p_fim IS NULL OR t.data <= p_fim)
$$;

DO $postflight_migration_1679$
DECLARE
  v_fn oid := to_regprocedure('public.fin__movimentos(date,date)');
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = v_fn)
       IS DISTINCT FROM '60d73a1ec282c9b779480b1c93e409e6' THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: corpo incorreto de fin__movimentos.';
  END IF;
  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn)
       IS DISTINCT FROM current_setting('ikcous.estorno1679_movimentos') THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: assinatura, atributos, dono ou grants de fin__movimentos mudaram.';
  END IF;
END $postflight_migration_1679$;
