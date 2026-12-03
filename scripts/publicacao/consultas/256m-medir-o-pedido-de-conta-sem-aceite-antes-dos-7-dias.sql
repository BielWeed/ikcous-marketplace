-- 256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias: SO LEITURA, ANTES da migration 20261703000000.
-- Uma linha, so CONTAGENS, DATAS (sem hora) e PERCENTIS EM DIAS. Nenhum id, nome, e-mail, telefone ou valor sai para o log publico.
-- Rol ABERTO (sem coluna de veredito, nunca portao): quem le decide. Rodar pelo workflow conferir-banco-da-loja
-- (PROJETO = savy ou ikcous-publicada, CONSULTA = esta). Nao autoriza apply nem registra prova de pos-aplicacao.
--
-- REGRA DE PARADA (uma frase): se `entregues_apos_mais_de_7_dias_em_novo` for MAIOR QUE ZERO na Savy, PARE e volte ao socio
-- (a regra de 7 dias teria cancelado venda que a lojista fechou e entregou; a saida e a opcao C, so aviso e lista, sem cancelar).
--
-- Quem e "pedido de conta na entrega/retirada": user_id preenchido e payment_method diferente de 'online' (o mesmo filtro do laco de
-- `expirar_pedidos_vencidos` na 1703). "Sem aceite" = status 'pending' E payment_status vazio E sem cobranca na vaga (gateway vazio).
-- (i) PARADOS HOJE: os que estao em Novo agora, por idade. Pedido criado antes de 2026-12-03 18:00 UTC NUNCA vence pela regra
--     (`parados_criados_antes_do_corte`): continua parado ate a lojista agir.
-- (ii) ACEITOS (processing, shipping, delivered) e quanto esperaram em Novo: a espera = primeira mudanca de 'pending' para algo que nao e
--     cancelamento (marketplace_order_history) menos created_at. `aceitos_sem_historico` e pedido antigo sem linha de historico: NAO da
--     para medir (fora de todos os percentis). APROXIMACAO rotulada: o historico nao guarda payment_status, entao
--     `..._sem_pagamento_marcado_hoje` usa o payment_status DE HOJE (pedido marcado pago depois de entregue sai dessa coluna, mas entra
--     em `entregues_apos_mais_de_7_dias_em_novo`, que e a coluna da PARADA e a mais larga: erra para o lado de parar).
-- `rls_visivel_*` = 'true' significa que a seguranca por linha pode esconder linhas deste papel: o resultado NAO vale (conferir no SQL Editor).
-- Percentis: percentile_cont, em dias, 1 casa; vazio = NULL (nao e zero).
WITH conta AS (
  SELECT o.created_at, o.status, o.payment_status, o.gateway_payment_id,
         (SELECT min(h.created_at) FROM public.marketplace_order_history h
           WHERE h.order_id = o.id AND h.old_status = 'pending' AND h.new_status <> 'cancelled') AS aceito_em
    FROM public.marketplace_orders o
   WHERE o.user_id IS NOT NULL AND o.payment_method IS DISTINCT FROM 'online'
), parado AS (
  SELECT created_at, extract(epoch FROM (now() - created_at))::numeric / 86400 AS idade_dias
    FROM conta
   WHERE status = 'pending' AND payment_status IS NULL AND gateway_payment_id IS NULL
), aceito AS (
  SELECT status, payment_status, created_at, aceito_em,
         extract(epoch FROM (aceito_em - created_at))::numeric / 86400 AS espera_dias
    FROM conta
   WHERE status IN ('processing', 'shipping', 'delivered')
), p AS (
  SELECT count(*) AS pendentes_de_conta_hoje,
         count(*) FILTER (WHERE idade_dias > 3) AS parados_ha_mais_de_3_dias,
         count(*) FILTER (WHERE idade_dias > 6) AS parados_ha_mais_de_6_dias,
         count(*) FILTER (WHERE idade_dias > 7) AS parados_ha_mais_de_7_dias,
         count(*) FILTER (WHERE created_at < timestamptz '2026-12-03 18:00:00+00') AS parados_criados_antes_do_corte,
         min(created_at)::date AS parado_mais_antigo_criado_em,
         (min(created_at) FILTER (WHERE idade_dias > 7))::date AS parados_mais_de_7_dias_primeiro_criado_em,
         (max(created_at) FILTER (WHERE idade_dias > 7))::date AS parados_mais_de_7_dias_ultimo_criado_em,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY idade_dias))::numeric, 1) AS parados_idade_p50_dias,
         round((percentile_cont(0.9) WITHIN GROUP (ORDER BY idade_dias))::numeric, 1) AS parados_idade_p90_dias,
         round(max(idade_dias), 1) AS parados_idade_maxima_dias
    FROM parado
), a AS (
  SELECT count(*) AS aceitos_de_conta_no_total,
         count(*) FILTER (WHERE aceito_em IS NULL) AS aceitos_sem_historico,
         count(*) FILTER (WHERE espera_dias > 3) AS aceitos_apos_mais_de_3_dias_em_novo,
         count(*) FILTER (WHERE espera_dias > 6) AS aceitos_apos_mais_de_6_dias_em_novo,
         count(*) FILTER (WHERE espera_dias > 7) AS aceitos_apos_mais_de_7_dias_em_novo,
         count(*) FILTER (WHERE status = 'delivered' AND espera_dias > 7) AS entregues_apos_mais_de_7_dias_em_novo,
         count(*) FILTER (WHERE status = 'delivered' AND espera_dias > 7 AND payment_status IS NULL)
           AS entregues_apos_mais_de_7_dias_sem_pagamento_marcado_hoje,
         (min(created_at) FILTER (WHERE status = 'delivered' AND espera_dias > 7))::date AS entregues_apos_7_dias_primeiro_criado_em,
         (max(created_at) FILTER (WHERE status = 'delivered' AND espera_dias > 7))::date AS entregues_apos_7_dias_ultimo_criado_em,
         count(*) FILTER (WHERE status = 'delivered' AND aceito_em IS NOT NULL) AS entregues_com_historico,
         round((percentile_cont(0.5) WITHIN GROUP (ORDER BY espera_dias) FILTER (WHERE status = 'delivered'))::numeric, 1)
           AS entregues_espera_p50_dias,
         round((percentile_cont(0.9) WITHIN GROUP (ORDER BY espera_dias) FILTER (WHERE status = 'delivered'))::numeric, 1)
           AS entregues_espera_p90_dias,
         round(max(espera_dias) FILTER (WHERE status = 'delivered'), 1) AS entregues_espera_maxima_dias
    FROM aceito
)
SELECT row_security_active('public.marketplace_orders')::text AS rls_visivel_pedidos,
       row_security_active('public.marketplace_order_history')::text AS rls_visivel_historico,
       p.*, a.*
  FROM p CROSS JOIN a;
