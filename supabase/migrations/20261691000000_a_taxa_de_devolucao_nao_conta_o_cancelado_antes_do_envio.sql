-- ============================================================================
-- Migration 20261691000000 - a taxa de devolucao nao conta o pedido cancelado antes do envio
-- (Relatorios / CRM; numero que a lojista le; so LEITURA)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- O cartao "Taxa de devolucao" dos Relatorios (public.crm_visao -> kpis.taxa_devolucao, corpo da 20261232000000) conta na turma toda
-- venda paga no periodo, INCLUSIVE a que foi cancelada antes de sair para o cliente (PIX pago e cancelado, venda do balcao anulada). O
-- pedido cancelado devolve o dinheiro inteiro (pedido 'estornado' = total devolvido), entao entra como DEVOLUCAO: 10 vendas de R$ 100
-- com 2 canceladas antes do envio davam 20% de devolucao numa loja em que nenhum produto voltou. A taxa existe para mostrar problema de
-- produto, tamanho ou foto; cancelamento nao e isso.
--
-- 2. A REGRA NOVA (decisao do socio de 29/11/2026; so crm_visao muda)
--
--   * No bloco `turma` (a base da taxa), o pedido com status 'cancelled' que NAO foi cancelado depois de enviado
--     (NOT COALESCE(cancelled_after_shipping, false)) sai: nem na base, nem no devolvido.
--   * A venda do balcao anulada (anular_venda_presencial, 20261204000000: status cancelled + estornado) cai nessa regra.
--   * O cancelado DEPOIS de enviado (o produto foi e voltou) continua contando, na base e no devolvido.
--   * O calculo do devolvido NAO muda.
--
-- 3. O QUE MUDA NO CORPO (uma condicao no WHERE da turma, com o comentario dela; o resto nao muda um byte)
--
-- A assinatura, SECURITY DEFINER, STABLE, search_path (public), o retorno (jsonb), as duas travas de admin, as outras chaves do JSON
-- (receita, pedidos, segmentos, canais, funil...) e a ACL NAO mudam: CREATE OR REPLACE preserva dono e privilegios; nenhum GRANT/REVOKE.
--
-- 4. DADOS EXISTENTES E QUEM LE
--
-- Nenhuma linha e escrita nem reescrita: so o corpo de UMA funcao muda. A taxa muda na proxima leitura em toda loja com pedido pago e
-- cancelado antes do envio no periodo. Quem le: src/lib/crm.ts (mapeamento de crm_visao) -> VisaoGeralDoCrm (cartao "Taxa de
-- devolucao"). O formato e IDENTICO.
--
-- 5. PRE-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de replace(prosrc, E'\r', '')) nao for o vigente (o da 20261232000000, md5 0dfda3ea5129c6f8aabfcf0052fd2936) nem o que esta
-- migration deixa (md5 03f22ccab2125d9618948f3a7b0dff51); se os atributos ou a ACL nao forem os conhecidos; se houver sobrecarga; ou se faltar coluna ou funcao que
-- o corpo le. Fotografa o registro de pg_proc (menos o texto) e a conferencia final exige que seja igual.
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita o corpo desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado. Sem BEGIN/COMMIT de nivel superior
-- (regra da casa): quem abre a transacao e o aplicador; pre-voo, troca do corpo e conferencia caem juntos ou nao caem. Aditiva e sem DROP.
--
-- 7. ORDEM E ROLLBACK
--
-- Depois da 20261232000000. A 20261689000000 e de outro lote (LOTE-782) e nao toca crm_visao. ROLLBACK MANUAL:
-- rollback-manual-20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql devolve o corpo da 20261232000000 byte a
-- byte. Este rollback vem ANTES do da 20261232000000 (o dele so aceita o corpo dele).
--
-- 8. FICHA DE VERIFICACAO
--
--   244b (ANTES): o corpo vivo e o da 20261232000000, e quantos pedidos e meses a regra nova tira da taxa (contagem agregada);
--   244a (DEPOIS): o corpo vivo e o desta.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.crm_visao(date,date)');
--      -- esperado: 03f22ccab2125d9618948f3a7b0dff51.
--   2. proacl, prosecdef e proconfig iguais antes e depois.
--   PROVA VIVA: tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261691$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
  v_public boolean;
  v_anon boolean;
  v_auth boolean;
  v_servico boolean;
  v_falta text;
  v_hash_vigente text;
  v_hash_desta text;
BEGIN
  v_oid := to_regprocedure('public.crm_visao(date,date)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.crm_visao(date,date) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'crm_visao') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: crm_visao tem sobrecarga em public - meca a loja e revise antes de aplicar.';
  END IF;

  -- Corpo identificado pelo CONTEUDO: o vigente (aplica) ou o desta migration (reaplicar e no-op).
  SELECT esperado.hash_vigente, esperado.hash_desta INTO v_hash_vigente, v_hash_desta
    FROM (VALUES ('public.crm_visao(date,date)', '0dfda3ea5129c6f8aabfcf0052fd2936', '03f22ccab2125d9618948f3a7b0dff51')) AS esperado(assinatura, hash_vigente, hash_desta);
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos
    FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN (v_hash_vigente, v_hash_desta) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de crm_visao (hash %) nao e o vigente antes desta migration nem o que ela deixa - capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
  END IF;

  -- Atributos que o CREATE OR REPLACE reescreve: tem de ser os de sempre.
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND p.provolatile = 's'
          AND NOT p.proisstrict
          AND NOT p.proretset
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
          AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de crm_visao (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou retorno) nao sao os conhecidos - meca a loja e revise antes de aplicar.';
  END IF;

  -- ACL exatamente a de hoje: PUBLIC nao, anon nao, authenticated sim, service_role sim.
  v_public := EXISTS (SELECT 1 FROM pg_proc p
                        CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                       WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0);
  v_anon := has_function_privilege('anon', v_oid, 'EXECUTE');
  v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
  v_servico := has_function_privilege('service_role', v_oid, 'EXECUTE');
  IF NOT (NOT v_public AND NOT v_anon AND v_auth AND v_servico) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de crm_visao nao e a conhecida (PUBLIC=%, anon=%, authenticated=%, service_role=%) - meca a loja e revise.', v_public, v_anon, v_auth, v_servico;
  END IF;

  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.crm_visao16910_atributos', v_atributos::text, true);

  -- O PL/pgSQL so acusa coluna ou funcao ausente na hora de EXECUTAR, nao ao criar: confere antes.
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['marketplace_orders.id', 'marketplace_orders.total', 'marketplace_orders.status', 'marketplace_orders.payment_status',
                      'marketplace_orders.cancelled_after_shipping', 'marketplace_orders.pagamento_recebido_em', 'marketplace_orders.paid_at',
                      'order_refunds.order_id', 'order_refunds.amount', 'order_refunds.status', 'devolucoes.order_id',
                      'devolucoes.valor_reembolso', 'devolucoes.status', 'devolucoes.reembolso_manual']) AS d(item)
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.' || split_part(d.item, '.', 1))
              AND a.attname = split_part(d.item, '.', 2)
              AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.crm__vendas(timestamptz)', 'public.crm__clientes_rfm(timestamptz)', 'public.crm__pedidos_nao_pagos(timestamptz)', 'public.crm__nunca_comprou(timestamptz)', 'public.fin__dia(timestamptz)', 'public.fin__hoje()', 'public.is_admin()', 'public.is_admin_atual()']) AS d(item)
   WHERE to_regprocedure(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: funcoes que o corpo novo chama nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
END $preflight_20261691$;

-- crm_visao: o corpo vigente da 20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql, com SO a troca do item 3.
CREATE OR REPLACE FUNCTION public.crm_visao(p_inicio date, p_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_dias integer;
  v_ant_inicio date;
  v_ant_fim date;
  v_fim_ts timestamptz;
  v_hoje date := public.fin__hoje();
  v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio OR p_fim - p_inicio > 400 THEN
    RAISE EXCEPTION 'Período inválido (até 400 dias).' USING ERRCODE = '22023';
  END IF;
  v_dias := p_fim - p_inicio + 1;
  v_ant_fim := p_inicio - 1;
  v_ant_inicio := v_ant_fim - v_dias + 1;
  v_fim_ts := LEAST(((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), now());

  WITH v AS (
    SELECT * FROM public.crm__vendas(v_fim_ts)
  ), atual AS (
    SELECT * FROM v WHERE v.dia BETWEEN p_inicio AND p_fim
  ), anterior AS (
    -- Período que termina HOJE: hoje só vai até agora, então o último dia do anterior
    -- também só vale até a MESMA hora (20261227000000). Fora disso, dias inteiros.
    SELECT * FROM v WHERE v.dia BETWEEN v_ant_inicio AND v_ant_fim
       AND (p_fim <> v_hoje OR v.dia < v_ant_fim
            OR (v.pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)
  ), primeira AS (
    SELECT v.chave, min(v.pago_em) AS primeira FROM v WHERE v.chave IS NOT NULL GROUP BY v.chave
  ), rfm AS (
    SELECT * FROM public.crm__clientes_rfm(v_fim_ts)
  ), turma AS (
    -- A turma da taxa de devolução: as vendas PAGAS no período, inclusive as que depois
    -- foram estornadas ou canceladas (a mesma régua de venda do Financeiro, fin__movimentos).
    -- Em cima só as devoluções DESSAS vendas: a taxa nunca passa de 100%.
    SELECT o.id, o.total::numeric AS total, o.payment_status
      FROM public.marketplace_orders o
     WHERE o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
       AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
       AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) BETWEEN p_inicio AND p_fim
       -- 20261691000000: o pedido cancelado ANTES de sair para o cliente nao entra na taxa (nem na base nem no devolvido); a venda do
       -- balcao anulada (cancelled + estornado) e cancelamento. O cancelado DEPOIS de enviado continua: o produto foi e voltou.
       AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))
  ), devolvido AS (
    -- Pedido estornado: o total voltou ao cliente (pelo app, fora dele ou no balcão). Senão, o
    -- que o ledger concluiu + o reembolso manual de devolução, nunca mais que o total do pedido.
    SELECT t.total,
           CASE WHEN t.payment_status = 'estornado' THEN t.total
                ELSE LEAST(t.total,
                           COALESCE((SELECT sum(r.amount) FROM public.order_refunds r
                                      WHERE r.order_id = t.id AND r.status = 'concluido'), 0)
                         + COALESCE((SELECT sum(d.valor_reembolso) FROM public.devolucoes d
                                      WHERE d.order_id = t.id AND d.status = 'concluida' AND d.reembolso_manual), 0))
           END AS valor
      FROM turma t
  ), nao_pagos AS (
    SELECT * FROM public.crm__pedidos_nao_pagos(v_fim_ts)
  ), nunca AS (
    SELECT * FROM public.crm__nunca_comprou(v_fim_ts)
  )
  SELECT jsonb_build_object(
    'kpis', jsonb_build_object(
      'receita', (SELECT COALESCE(sum(total), 0) FROM atual),
      'receita_anterior', (SELECT COALESCE(sum(total), 0) FROM anterior),
      'pedidos', (SELECT count(*) FROM atual),
      'pedidos_anterior', (SELECT count(*) FROM anterior),
      'ticket_medio', (SELECT COALESCE(round(avg(total), 2), 0) FROM atual),
      'ticket_medio_anterior', (SELECT COALESCE(round(avg(total), 2), 0) FROM anterior),
      'clientes_compradores', (SELECT count(DISTINCT chave) FROM atual WHERE chave IS NOT NULL),
      'clientes_novos', (SELECT count(*) FROM primeira p WHERE public.fin__dia(p.primeira) BETWEEN p_inicio AND p_fim),
      'taxa_recompra', (SELECT CASE WHEN count(*) = 0 THEN 0
                                    ELSE round(count(*) FILTER (WHERE pedidos_total >= 2)::numeric / count(*), 4) END
                          FROM rfm),
      'receita_recorrente_pct', (SELECT CASE WHEN COALESCE(sum(a.total), 0) = 0 THEN 0
                                   ELSE round(COALESCE(sum(a.total) FILTER (WHERE a.pago_em > p.primeira), 0) / sum(a.total), 4) END
                                   FROM atual a JOIN primeira p ON p.chave = a.chave),
      'ltv_medio', (SELECT COALESCE(round(avg(receita_total), 2), 0) FROM rfm),
      'receita_em_risco', (SELECT COALESCE(sum(receita), 0) FROM rfm WHERE segmento IN ('em_risco', 'nao_pode_perder')),
      'taxa_devolucao', (SELECT CASE WHEN COALESCE(sum(total), 0) = 0 THEN 0
                                     ELSE round(sum(valor) / sum(total), 4) END
                           FROM devolvido)
    ),
    'canais', COALESCE((SELECT jsonb_agg(jsonb_build_object('canal', canal, 'receita', receita, 'pedidos', pedidos,
                                                            'ticket_medio', ticket) ORDER BY receita DESC)
                          FROM (SELECT canal, sum(total) AS receita, count(*) AS pedidos, round(avg(total), 2) AS ticket
                                  FROM atual GROUP BY canal) c), '[]'::jsonb),
    'formas', COALESCE((SELECT jsonb_agg(jsonb_build_object('forma', forma, 'receita', receita, 'pedidos', pedidos)
                                         ORDER BY receita DESC)
                          FROM (SELECT forma, sum(total) AS receita, count(*) AS pedidos FROM atual GROUP BY forma) f), '[]'::jsonb),
    'funil', jsonb_build_object(
      'visitas', NULL,
      'produtos_vistos', NULL,
      'carrinhos', (SELECT count(DISTINCT u) FROM (
                      SELECT ci.user_id AS u FROM public.cart_items ci
                       WHERE public.fin__dia(ci.created_at) BETWEEN p_inicio AND p_fim
                      UNION
                      SELECT o.user_id FROM public.marketplace_orders o
                       WHERE o.canal = 'online' AND o.user_id IS NOT NULL
                         AND public.fin__dia(o.created_at) BETWEEN p_inicio AND p_fim) x WHERE u IS NOT NULL),
      'pedidos_criados', (SELECT count(*) FROM public.marketplace_orders o
                           WHERE o.canal = 'online' AND public.fin__dia(o.created_at) BETWEEN p_inicio AND p_fim),
      'pedidos_pagos', (SELECT count(*) FROM atual WHERE canal = 'online')
    ),
    'pipeline', COALESCE((SELECT jsonb_agg(jsonb_build_object('status', status, 'quantidade', qtd, 'mais_antigo_em', antigo)
                                           ORDER BY ordem)
                            FROM (SELECT o.status, count(*) AS qtd, min(o.created_at) AS antigo,
                                         CASE o.status WHEN 'new' THEN 0 WHEN 'pending' THEN 1 WHEN 'processing' THEN 2
                                                       ELSE 3 END AS ordem
                                    FROM public.marketplace_orders o
                                   WHERE o.status IN ('new', 'pending', 'processing', 'shipping')
                                     AND COALESCE(o.payment_status, '') NOT IN ('aguardando', 'expirado', 'recusado')
                                   GROUP BY o.status) p), '[]'::jsonb),
    'segmentos', COALESCE((SELECT jsonb_agg(jsonb_build_object('segmento', segmento, 'clientes', clientes, 'receita', receita)
                                            ORDER BY receita DESC)
                             FROM (
                               SELECT segmento, count(*) AS clientes, sum(receita) AS receita FROM rfm GROUP BY segmento
                               UNION ALL
                               SELECT 'pediu_nao_pagou', count(*), COALESCE(sum(valor_em_aberto), 0) FROM nao_pagos
                               UNION ALL
                               SELECT 'nunca_comprou', count(*), 0 FROM nunca
                             ) s),
                          '[]'::jsonb)
  ) INTO v_res;
  RETURN v_res;
END;
$$;

-- CONFERENCIA no instante do apply: aborta se o corpo vivo nao e o novo, se algum atributo mudou, ou se a ACL abriu para PUBLIC ou anon ou o
-- authenticated ou o service_role perderam o EXECUTE.
DO $conferencia_20261691$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.crm_visao(date,date)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'conferencia 20261691: crm_visao sumiu';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'crm_visao') <> 1 THEN
    RAISE EXCEPTION 'conferencia 20261691: crm_visao ficou com sobrecarga';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '03f22ccab2125d9618948f3a7b0dff51' THEN
    RAISE EXCEPTION 'conferencia 20261691: corpo vivo de crm_visao (hash %) nao e o desta migration', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.crm_visao16910_atributos')::jsonb
     ) THEN
    RAISE EXCEPTION 'conferencia 20261691: atributos de crm_visao mudaram (so o texto podia mudar)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'conferencia 20261691: crm_visao alcancavel por PUBLIC';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261691: anon executa crm_visao';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261691: authenticated perdeu EXECUTE em crm_visao';
  END IF;
  IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261691: service_role perdeu EXECUTE em crm_visao';
  END IF;
END $conferencia_20261691$;
