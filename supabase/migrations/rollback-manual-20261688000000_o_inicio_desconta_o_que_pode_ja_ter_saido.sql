-- Rollback manual da 20261688000000. Devolve painel_inicio ao corpo da 20261402000000, byte a byte (LF), mantendo OID, dono, atributos e
-- ACL; nao toca em dados.
-- ATENCAO: o Inicio volta a somar o valor da lista "Devolver agora" sem limitar ao saldo da ficha (o pedido com devolucao que PODE ja ter
-- saido volta a aparecer pelo valor cheio) e o campo dinheiro_a_devolver.pedidos_em_duvida some (o front novo cai no comportamento antigo
-- sem erro). O front nao precisa voltar.
-- O pre-voo exige o corpo DESTA migration (painel_inicio md5 e48683f152d1e166a0bc34e258131e04): segundo rollback ou sucessora desconhecida
-- recusa, e nada e gravado. Depois dele o corpo e o vigente (md5 b4c3665bd806ae8fe8960e5f6d9dde29, o que o rollback da 20261402000000 exige).
-- Sem controle de transacao: o aplicador fornece a transacao inteira.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261688$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  v_oid := to_regprocedure('public.painel_inicio()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.painel_inicio() nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'painel_inicio') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: painel_inicio tem sobrecarga em public - revise antes de desfazer.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS DISTINCT FROM 'e48683f152d1e166a0bc34e258131e04' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: painel_inicio (hash %) nao e o corpo desta migration; revise antes de desfazer.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND p.provolatile = 's'
          AND NOT p.proretset
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
          AND p.proowner = (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.is_admin_atual()'))
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     )
     OR pg_get_function_arguments(v_oid) IS DISTINCT FROM '' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos, dono ou permissoes de painel_inicio diferentes dos esperados.';
  END IF;
  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.painel_inicio16880_atributos', v_atributos::text, true);
END $preflight_rollback_20261688$;

-- painel_inicio: o corpo da 20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql, byte a byte.
CREATE OR REPLACE FUNCTION public.painel_inicio()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_hoje date := public.fin__hoje();
  v_mes_inicio date := date_trunc('month', public.fin__hoje())::date;
  v_mes_ant_inicio date := (date_trunc('month', public.fin__hoje()) - interval '1 month')::date;
  v_mes_ant_fim date;
  v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;
  v_mes_fim date;
  v_mes_ant_tem_o_dia boolean;
  v_lucro numeric;
  v_receita_liquida numeric;
  v_dre jsonb;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Mesmos dias do mês anterior (dia 1 até o mesmo dia do mês, ou o fim dele).
  v_mes_ant_fim := LEAST(v_mes_ant_inicio + (v_hoje - v_mes_inicio), v_mes_inicio - 1);
  -- O dia de hoje existe no mês anterior? Dia 31 contra um mês de 28, 29 ou 30 dias: não existe, e o mês
  -- anterior vale inteiro (o último dia dele, sem corte de hora), como sempre valeu.
  v_mes_ant_tem_o_dia := v_mes_ant_inicio + (v_hoje - v_mes_inicio) <= v_mes_inicio - 1;
  -- O lucro estimado conta o MÊS INTEIRO (dia 1 até o último dia), previstos inclusos: a conta do "Mês atual"
  -- do Financeiro (20261390000000). Os demais números do mês seguem até hoje. Aritmética de DATA (sem fuso):
  -- primeiro dia + 1 mês - 1 dia = 28/29 em fevereiro, 30 ou 31 nos outros meses.
  v_mes_fim := (v_mes_inicio + interval '1 month')::date - 1;
  -- Uma leitura so do resultado do mes (fin_dre): o lucro e a receita LIQUIDA do MESMO periodo. A margem do Inicio e' o lucro dividido
  -- pela receita liquida, como a "Margem liquida" do Financeiro (20261402000000).
  v_dre := public.fin_dre(v_mes_inicio, v_mes_fim);
  v_lucro := (v_dre ->> 'lucro_liquido')::numeric;
  v_receita_liquida := (v_dre ->> 'receita_liquida')::numeric;

  WITH v AS (
    SELECT * FROM public.crm__vendas(now()) WHERE dia >= v_mes_ant_inicio - 14
  ), prev AS (
    SELECT m.*, COALESCE(m.vencimento, m.data) AS venc
      FROM public.fin__movimentos(NULL, NULL) m WHERE m.status = 'previsto'
  ), a_devolver AS (
    -- Dinheiro a devolver: a MESMA conta da lista "Devolver agora" da tela de Pedidos (baldeDeEstorno, valorDevolverAgora e
    -- valorDevolverAgoraDescontandoLedger em src/), em centavos inteiros (20261402000000).
    --   * balde: pedido CANCELADO cujo pagamento ENTROU (pago, pago_apos_expirar, recebido_na_entrega), fora o que saiu para a entrega e o
    --     produto ainda nao voltou (esse espera o produto); sobra total - reembolso manual de devolucao concluida - valor_estornado > 0;
    --   * menos o que o Mercado Pago ja esta devolvendo (order_refunds solicitado/em_processamento) e o que concluiu alem do retrato do pedido
    --     (concluido - valor_estornado, nunca negativo). Pedido sem nada a fazer pela lojista (resto 0) fica FORA.
    SELECT GREATEST(b.centavos - COALESCE(l.em_curso, 0) - GREATEST(COALESCE(l.concluido, 0) - b.estornado, 0), 0) AS resto
      FROM (
        SELECT o.id,
               GREATEST(round(COALESCE(o.total, 0) * 100) - round(COALESCE(dm.valor, 0) * 100) - round(COALESCE(o.valor_estornado, 0) * 100), 0) AS centavos,
               round(COALESCE(o.valor_estornado, 0) * 100) AS estornado
          FROM public.marketplace_orders o
          LEFT JOIN LATERAL (
            SELECT sum(dv.valor_reembolso) AS valor
              FROM public.devolucoes dv
             WHERE dv.order_id = o.id AND dv.status = 'concluida' AND dv.reembolso_manual
          ) dm ON true
         WHERE o.status = 'cancelled'
           AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
           AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)
      ) b
      LEFT JOIN LATERAL (
        SELECT sum(round(r.amount * 100)) FILTER (WHERE r.status IN ('solicitado', 'em_processamento')) AS em_curso,
               sum(round(r.amount * 100)) FILTER (WHERE r.status = 'concluido') AS concluido
          FROM public.order_refunds r
         WHERE r.order_id = b.id
           AND r.status IN ('solicitado', 'em_processamento', 'concluido')
           AND round(r.amount * 100) > 0
      ) l ON true
     WHERE b.centavos > 0
  )
  SELECT jsonb_build_object(
    'hoje', jsonb_build_object(
      'receita', (SELECT COALESCE(sum(total), 0) FROM v WHERE dia = v_hoje),
      'online', (SELECT COALESCE(sum(total), 0) FROM v WHERE dia = v_hoje AND canal = 'online'),
      'presencial', (SELECT COALESCE(sum(total), 0) FROM v WHERE dia = v_hoje AND canal = 'presencial'),
      'pedidos', (SELECT count(*) FROM v WHERE dia = v_hoje),
      -- Hoje só vai até agora: a semana passada também, até a MESMA hora (20261228000000).
      'receita_semana_passada', (SELECT COALESCE(sum(total), 0) FROM v
                                  WHERE dia = v_hoje - 7
                                    AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)
    ),
    'mes', jsonb_build_object(
      'receita', (SELECT COALESCE(sum(total), 0) FROM v WHERE dia BETWEEN v_mes_inicio AND v_hoje),
      -- O mês de hoje só vai até agora: o último dia dos mesmos dias do mês anterior também, até a MESMA hora
      -- (20261398000000), como a semana passada (20261228000000) e o período do CRM (20261232000000).
      'receita_mes_anterior', (SELECT COALESCE(sum(total), 0) FROM v
                                WHERE dia BETWEEN v_mes_ant_inicio AND v_mes_ant_fim
                                  AND (dia < v_mes_ant_fim OR NOT v_mes_ant_tem_o_dia
                                       OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)),
      'pedidos', (SELECT count(*) FROM v WHERE dia BETWEEN v_mes_inicio AND v_hoje),
      'ticket_medio', (SELECT COALESCE(round(avg(total), 2), 0) FROM v WHERE dia BETWEEN v_mes_inicio AND v_hoje),
      'lucro_estimado', v_lucro,
      'receita_liquida', v_receita_liquida
    ),
    'saldo_total', (SELECT COALESCE(round(sum(s.saldo), 2), 0)
                      FROM public.fin__saldos() s JOIN public.fin_contas c ON c.id = s.conta_id WHERE c.ativa),
    'a_receber_7d', (SELECT COALESCE(sum(valor), 0) FROM prev WHERE tipo = 'entrada' AND venc <= v_hoje + 7),
    'a_pagar_7d', (SELECT COALESCE(sum(valor), 0) FROM prev WHERE tipo = 'saida' AND venc <= v_hoje + 7),
    -- Estorno em andamento (origem 'estorno': o reembolso que o Mercado Pago ainda esta concluindo) nao e conta a pagar e sai da
    -- conta sozinho: nao conta como conta vencida (20261399300000). A conta que a lojista lancou segue contando.
    'contas_vencidas', (SELECT count(*) FROM prev WHERE tipo = 'saida' AND venc < v_hoje AND origem <> 'estorno'),
    -- Dinheiro a devolver (20261402000000): valor em reais e quantidade de pedidos cancelados que ainda dependem da lojista.
    'dinheiro_a_devolver', jsonb_build_object(
      'valor', (SELECT COALESCE(round(sum(resto) / 100, 2), 0) FROM a_devolver WHERE resto > 0),
      'pedidos', (SELECT count(*) FROM a_devolver WHERE resto > 0)
    ),
    'pendencias', jsonb_build_object(
      'pedidos_para_preparar', (SELECT count(*) FROM public.marketplace_orders o
                                 WHERE o.status IN ('new', 'pending', 'processing')
                                   AND COALESCE(o.payment_status, '') NOT IN ('aguardando', 'expirado', 'recusado', 'estornado')),
      'devolucoes_abertas', (SELECT count(*) FROM public.devolucoes d
                              WHERE d.status IN ('solicitada', 'aprovada', 'em_transito', 'recebida')),
      'caixa_aberto', EXISTS (SELECT 1 FROM public.fin_caixa_sessoes s WHERE s.status = 'aberto'),
      'estoque_baixo', (SELECT count(*)
                          FROM public.produtos p
                          LEFT JOIN LATERAL (
                            SELECT count(*) FILTER (WHERE pv.active) AS qtd_ativas,
                                   sum(COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_ativas
                              FROM public.product_variants pv
                             WHERE pv.product_id = p.id
                          ) v ON true
                         WHERE p.deleted_at IS NULL AND p.ativo = true
                           AND CASE WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_ativas, 0)
                                    ELSE p.estoque END
                               <= COALESCE(p.estoque_minimo, 5))
    ),
    'serie_14d', (SELECT jsonb_agg(jsonb_build_object(
                     'dia', d.dia::date,
                     'receita', COALESCE((SELECT sum(total) FROM v WHERE v.dia = d.dia::date), 0)
                   ) ORDER BY d.dia)
                    FROM generate_series((v_hoje - 13)::timestamp, v_hoje::timestamp, interval '1 day') AS d(dia))
  ) INTO v_res;
  RETURN v_res;
END;
$$;

DO $conferencia_rollback_20261688$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.painel_inicio()');
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM 'b4c3665bd806ae8fe8960e5f6d9dde29'
     OR NOT EXISTS (SELECT 1 FROM pg_proc p
                     WHERE p.oid = v_oid
                       AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.painel_inicio16880_atributos')::jsonb) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: conferencia do rollback 20261688 falhou em painel_inicio (corpo ou atributos alterados).';
  END IF;
END $conferencia_rollback_20261688$;
