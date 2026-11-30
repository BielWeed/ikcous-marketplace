-- ============================================================================
-- Migration 20261690000000 - o lucro tira o dinheiro do pedido cancelado no dia do cancelamento
-- (Resultado do Financeiro e lucro do Inicio; DINHEIRO que a lojista le; so LEITURA)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- O Resultado (public.fin_dre, corpo da 20261683000000) so desconta o dinheiro de um pedido pago e depois cancelado quando a loja DEVOLVE
-- (a linha de estorno, de estorno por fora ou de devolucao). Ate la, a venda continua inteira no lucro: a mesma tela mostrava Vendas 0
-- (pedido cancelado), "Dinheiro a devolver" 150 e Lucro +150 com margem 100%. A lojista via como lucro o dinheiro que ja era do comprador.
-- O Inicio le o lucro e a receita liquida do mesmo fin_dre (painel_inicio), entao mostrava o mesmo numero errado.
--
-- 2. A REGRA NOVA (decisao do socio de 29/11/2026; so fin_dre muda)
--
--   * Pedido com status 'cancelled' e pagamento recebido (payment_status pago, pago_apos_expirar, recebido_na_entrega ou estornado, com
--     o dia do dinheiro gravado): UMA deducao "Pedidos cancelados" = o total do pedido MENOS o que as linhas de estorno, estorno por fora
--     e devolucao DESSE pedido ja descontaram ANTES do dia do cancelamento (nunca abaixo de zero).
--   * O dia do cancelamento e o MAIOR entre: o dia do pagamento; o dia do ULTIMO registro de ENTRADA em 'cancelled' de
--     marketplace_order_history (new_status 'cancelled' vindo de outro status: o pedido reativado e cancelado de novo vale o ULTIMO
--     cancelamento; sem registro, o dia do pagamento); e, se o pedido foi cancelado DEPOIS de enviado (cancelled_after_shipping), o dia em que o produto
--     voltou (returned_to_seller_at). Cancelado depois de enviado cujo produto ainda nao voltou fica FORA da regra: nada muda ate voltar
--     (o mesmo corte do "Dinheiro a devolver" do Inicio).
--   * As linhas de estorno, estorno por fora e devolucao desse pedido com data NO dia do cancelamento ou DEPOIS saem de "Estornos e
--     devolucoes" (ja estao na deducao do cancelamento: sem isto o dinheiro sairia duas vezes). Elas CONTINUAM no Extrato
--     (fin__movimentos nao muda).
--   * O CMV nao muda.
--   INVARIANTE (provada na prova viva): somando todos os meses, o pedido cancelado da ZERO no resultado (venda - estornos de antes -
--   deducao do cancelamento); e os meses DEPOIS do cancelamento nao mudam quando a loja devolve.
--
-- 3. O QUE MUDA NO CORPO (so isto; o resto nao muda um byte, e a prova de texto desfaz cada troca e volta ao vigente)
--
--   * DECLARE ganha v_cancelamentos; a leitura de fin__movimentos vira o CTE `todos` (lido uma vez; `mov` e o mesmo filtro de antes).
--   * CTEs novos `cancelados` (o pedido e o dia do cancelamento) e `cancelamentos` (a deducao de cada pedido no periodo).
--   * "Estornos e devolucoes" (v_ded_derivadas) deixa de somar a linha do pedido cancelado com data >= dia do cancelamento.
--   * deducoes = estornos e devolucoes + cancelamentos + deducoes manuais; a chave NOVA 'cancelamentos' e a linha NOVA
--     {grupo 'deducao', categoria 'Pedidos cancelados'} (so quando > 0), logo depois de "Estornos e devolucoes" (ordem 2.5; a ordem das
--     linhas passa a ser comparada como numero, e as de antes, inteiras, ficam onde estavam).
--   * A assinatura, o retorno jsonb, STABLE, SECURITY DEFINER, o search_path, as duas travas de admin, o dono e as permissoes (nenhum
--     GRANT/REVOKE) NAO mudam. Nenhuma chave existente muda de forma.
--
-- 4. DADOS EXISTENTES E QUEM LE
--
-- Nenhuma linha e escrita nem reescrita: so o corpo de UMA funcao muda (CREATE OR REPLACE). O que ja esta no banco passa a ser LIDO pela
-- regra nova na hora: o lucro e a margem CAEM no mes em que houver pedido cancelado com dinheiro a devolver; um pedido cancelado em
-- outubro e devolvido em novembro passa a pesar em outubro (o mes passado muda); pedido sem registro de cancelamento cai no mes do
-- pagamento. Quem le: src/lib/financeiro.ts (parseDre: Resultado, aba Impostos), painel_inicio (lucro e margem do Inicio). Front velho
-- ignora a chave nova e mostra a linha nova como qualquer linha de deducao.
--
-- 5. PRE-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de replace(prosrc, E'\r', '')) nao for o vigente (o da 20261683000000, md5 d450c4da8b767f39d5204f6dfe9e8345) nem o que esta
-- migration deixa (md5 66302bf72340d1b309b70bc35400cbc3); se os atributos ou a ACL nao forem os conhecidos; se houver sobrecarga em public; se faltar funcao,
-- tabela ou coluna que o corpo le. Fotografa o registro de pg_proc (menos o texto) e a conferencia final exige que seja igual.
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita o corpo desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado, entao rodar duas vezes e inofensivo.
-- Sem BEGIN/COMMIT de nivel superior (regra da casa, AGENTS.md: com eles o ROLLBACK da prova viraria no-op): o aplicador fornece a
-- transacao inteira; pre-voo, troca de corpo e conferencia caem juntos ou nao caem. Aditiva e sem DROP.
--
-- 7. ORDEM E ROLLBACK
--
-- Depois da 20261683000000 (o pre-voo recusa uma loja em outro corpo). Banco ANTES do front. A 20261689000000 e de outro lote (LOTE-782) e
-- nao toca fin_dre. ROLLBACK MANUAL: rollback-manual-20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql devolve o corpo da
-- 20261683000000 byte a byte. Este rollback vem ANTES do da 20261683000000 (o dele so aceita o corpo dele).
--
-- 8. FICHA DE VERIFICACAO
--
--   243b (ANTES): o corpo vivo e o da 20261683000000, e quantos pedidos e meses a regra nova muda (contagem agregada, so leitura);
--   243a (DEPOIS): o corpo vivo e o desta.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.fin_dre(date,date)');
--      -- esperado: 66302bf72340d1b309b70bc35400cbc3.
--   2. proacl, prosecdef e proconfig iguais antes e depois.
--   PROVA VIVA: tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261690$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
  v_public boolean;
  v_anon boolean;
  v_auth boolean;
  v_falta text;
  v_hash_vigente text;
  v_hash_desta text;
BEGIN
  v_oid := to_regprocedure('public.fin_dre(date,date)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.fin_dre(date,date) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fin_dre') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: fin_dre tem sobrecarga em public - meca a loja e revise antes de aplicar.';
  END IF;

  -- Corpo identificado pelo CONTEUDO: o vigente (aplica) ou o desta migration (reaplicar e no-op).
  SELECT esperado.hash_vigente, esperado.hash_desta INTO v_hash_vigente, v_hash_desta
    FROM (VALUES ('public.fin_dre(date,date)', 'd450c4da8b767f39d5204f6dfe9e8345', '66302bf72340d1b309b70bc35400cbc3')) AS esperado(assinatura, hash_vigente, hash_desta);
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos
    FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN (v_hash_vigente, v_hash_desta) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de fin_dre (hash %) nao e o vigente antes desta migration nem o que ela deixa - capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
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
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de fin_dre (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou retorno) nao sao os conhecidos - meca a loja e revise antes de aplicar.';
  END IF;

  -- ACL: ninguem de PUBLIC nem anon; o admin logado (authenticated) executa.
  v_public := EXISTS (SELECT 1 FROM pg_proc p
                        CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                       WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0);
  v_anon := has_function_privilege('anon', v_oid, 'EXECUTE');
  v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
  IF NOT (NOT v_public AND NOT v_anon AND v_auth) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de fin_dre nao e a conhecida (PUBLIC=%, anon=%, authenticated=%) - meca a loja e revise.', v_public, v_anon, v_auth;
  END IF;

  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.fin_dre16900_atributos', v_atributos::text, true);

  -- O PL/pgSQL so acusa funcao, tabela ou coluna ausente na hora de EXECUTAR, nao ao criar: confere antes.
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.fin__movimentos(date,date)', 'public.fin__dia(timestamptz)', 'public.is_admin()', 'public.is_admin_atual()']) AS d(item)
   WHERE to_regprocedure(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: funcoes que o corpo novo chama nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.marketplace_orders', 'public.marketplace_order_history', 'public.marketplace_order_items', 'public.devolucoes',
                      'public.devolucao_itens', 'public.devolucao_itens_entregues', 'public.fin_categorias', 'public.produtos',
                      'public.marketplace_order_item_custo']) AS d(item)
   WHERE to_regclass(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabelas que o corpo novo le nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['marketplace_orders.id', 'marketplace_orders.status', 'marketplace_orders.payment_status', 'marketplace_orders.total',
                      'marketplace_orders.pagamento_recebido_em', 'marketplace_orders.paid_at',
                      'marketplace_orders.cancelled_after_shipping', 'marketplace_orders.returned_to_seller_at',
                      'marketplace_order_history.order_id', 'marketplace_order_history.old_status', 'marketplace_order_history.new_status',
                      'marketplace_order_history.created_at']) AS d(item)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = to_regclass('public.' || split_part(d.item, '.', 1))
                        AND a.attname = split_part(d.item, '.', 2) AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;

  -- O corpo novo le de fin__movimentos as colunas pedido_id, origem, status, valor e data_competencia (o resto ja lia).
  IF (SELECT count(*) FROM pg_proc p CROSS JOIN LATERAL unnest(p.proargnames, p.proargmodes) AS a(nome, modo)
       WHERE p.oid = to_regprocedure('public.fin__movimentos(date,date)') AND a.modo = 't'
         AND a.nome IN ('pedido_id', 'origem', 'status', 'valor', 'data_competencia')) <> 5 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: fin__movimentos nao devolve pedido_id, origem, status, valor e data_competencia - o corpo novo depende delas.';
  END IF;
END $preflight_20261690$;

-- fin_dre: o corpo vigente da 20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql, com SO as trocas do item 3 do cabecalho.
CREATE OR REPLACE FUNCTION public.fin_dre(p_inicio date, p_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_online numeric;
  v_balcao numeric;
  v_outras_receitas numeric;
  v_ded_derivadas numeric;
  v_ded_manuais numeric;
  -- 20261690000000: o dinheiro do pedido pago e depois cancelado (UMA deducao por pedido, no dia do cancelamento).
  v_cancelamentos numeric;
  v_deducoes numeric;
  v_cmv numeric;
  v_cmv_volta numeric;
  -- 20261683000000: o custo da peca entregue na troca (saiu do estoque no dia da entrega).
  v_cmv_troca numeric;
  v_cmv_estimado boolean;
  v_variaveis numeric;
  v_fixas numeric;
  v_financeiro numeric;
  v_bruta numeric;
  v_liquida numeric;
  v_lucro_bruto numeric;
  v_margem numeric;
  v_operacional numeric;
  v_linhas_manuais jsonb;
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

  -- Competência: derivados pela data do dinheiro; manuais pela competência,
  -- previstos inclusive (a despesa do mês pesa no mês, paga ou não). Estorno
  -- pendente ainda não é dedução. Uma consulta só (sem tabela temporária: a
  -- função roda também em transação só-leitura).
  WITH todos AS (
    SELECT * FROM public.fin__movimentos(NULL, NULL)
  ), mov AS (
    SELECT * FROM todos m
     WHERE m.data_competencia BETWEEN p_inicio AND p_fim
       AND (m.status = 'realizado' OR (m.status = 'previsto' AND m.origem <> 'estorno'))
  ), cancelados AS (
    -- 20261690000000: pedido PAGO (o dinheiro entrou) e depois cancelado. O dinheiro sai do resultado no DIA DO CANCELAMENTO, nao no
    -- dia em que a loja devolve: o maior entre o dia do pagamento, o ULTIMO registro de ENTRADA em 'cancelled' do historico do pedido
    -- (pedido reativado e cancelado de novo vale o ultimo cancelamento; sem registro, o dia do pagamento) e, no cancelado DEPOIS de
    -- enviado, o dia em que o produto voltou. Cancelado depois de enviado cujo produto ainda nao voltou fica de fora (nada muda ate
    -- voltar, como no Para fazer do Inicio). O CUSTO nao segue este dia: o credito do estoque que voltou fica no stock_returned_at,
    -- gravado UMA vez no primeiro cancelamento (20261198000000); so o dinheiro usa o ultimo.
    SELECT o.id, o.total::numeric AS total,
           GREATEST(public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)),
                    COALESCE((SELECT public.fin__dia(max(h.created_at)) FROM public.marketplace_order_history h
                               WHERE h.order_id = o.id AND h.new_status = 'cancelled'
                                 AND h.old_status IS DISTINCT FROM 'cancelled'),
                             public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at))),
                    CASE WHEN COALESCE(o.cancelled_after_shipping, false) THEN public.fin__dia(o.returned_to_seller_at) END) AS dia
      FROM public.marketplace_orders o
     WHERE o.status = 'cancelled'
       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
       AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
       AND NOT (COALESCE(o.cancelled_after_shipping, false) AND o.returned_to_seller_at IS NULL)
  ), cancelamentos AS (
    -- O total do pedido MENOS o que estorno, estorno por fora e devolucao dele ja descontaram ANTES do dia do cancelamento. O que sai
    -- no dia do cancelamento ou depois continua no Extrato, mas nao desconta de novo (fica fora de "Estornos e devolucoes", abaixo).
    SELECT GREATEST(0, c.total - COALESCE((SELECT sum(t.valor) FROM todos t
                                            WHERE t.pedido_id = c.id
                                              AND t.origem IN ('estorno', 'estorno_externo', 'devolucao')
                                              AND t.status = 'realizado'
                                              AND t.data_competencia < c.dia), 0)) AS valor
      FROM cancelados c
     WHERE c.dia BETWEEN p_inicio AND p_fim
  ), manuais AS (
    SELECT m.tipo, m.valor, c.grupo_dre, c.nome
      FROM mov m JOIN public.fin_categorias c ON c.id = m.categoria_id
     WHERE m.origem IN ('manual', 'ajuste_caixa') AND m.tipo <> 'transferencia'
  ), vendas_cmv AS (
    -- Mesmo dia (ou estoque devolvido antes do pagamento tardio): custo líquido zero.
    -- Se voltou em outro dia, a venda conserva seu custo; o crédito tem data própria.
    SELECT oi.quantity * COALESCE(oic.custo, p.custo, 0) AS valor,
           oic.item_id IS NULL AS estimado
      FROM mov m
      JOIN public.marketplace_orders o ON o.id = m.pedido_id
      JOIN public.marketplace_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.produtos p ON p.id = oi.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
     WHERE m.origem IN ('venda_online', 'venda_balcao', 'venda_entrega')
       AND NOT (o.status = 'cancelled' AND o.stock_returned_at IS NOT NULL
                AND public.fin__dia(o.stock_returned_at) <= m.data_competencia)
  ), creditos_cmv AS (
    -- A parcela que já voltou por devolução continua creditada no dia em que voltou.
    SELECT di.quantidade * COALESCE(oic.custo, p.custo, 0) AS valor,
           oic.item_id IS NULL AS estimado
      FROM public.devolucao_itens di
      JOIN public.devolucoes d ON d.id = di.devolucao_id
      JOIN public.marketplace_orders o ON o.id = d.order_id
      LEFT JOIN public.produtos p ON p.id = di.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = di.order_item_id
     WHERE public.fin__dia(di.reestocado_em) BETWEEN p_inicio AND p_fim
       AND (NOT (o.status = 'cancelled' AND o.stock_returned_at IS NOT NULL)
            OR (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
                AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) < public.fin__dia(o.stock_returned_at)
                AND di.reestocado_em <= o.stock_returned_at))
    UNION ALL
    -- Cancelamento: devolver_estoque só repõe as unidades ainda não reestocadas.
    -- O custo dessas unidades volta na data do estoque, não na data do estorno.
    SELECT restante.quantidade * COALESCE(oic.custo, p.custo, 0),
           oic.item_id IS NULL
      FROM public.marketplace_orders o
      JOIN public.marketplace_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.produtos p ON p.id = oi.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
      CROSS JOIN LATERAL (
        SELECT oi.quantity - COALESCE(sum(di.quantidade), 0) AS quantidade
          FROM public.devolucao_itens di
         WHERE di.order_item_id = oi.id AND di.reestocado_em <= o.stock_returned_at
      ) restante
     WHERE o.status = 'cancelled'
       AND public.fin__dia(o.stock_returned_at) BETWEEN p_inicio AND p_fim
       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
       AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) < public.fin__dia(o.stock_returned_at)
       AND restante.quantidade > 0
  )
  SELECT
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem IN ('venda_online', 'venda_entrega')),
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem = 'venda_balcao'),
    (SELECT COALESCE(sum(m.valor), 0) FROM mov m
      WHERE m.origem IN ('estorno', 'estorno_externo', 'devolucao')
        -- 20261690000000: a saida do pedido cancelado no dia do cancelamento ou depois ja esta na deducao do cancelamento.
        AND NOT EXISTS (SELECT 1 FROM cancelados c WHERE c.id = m.pedido_id AND m.data_competencia >= c.dia)),
    (SELECT COALESCE(sum(valor), 0) FROM cancelamentos),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'entrada' AND grupo_dre = 'receita'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'deducao'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'custo_variavel'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'despesa_fixa'),
    (SELECT COALESCE(sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END), 0)
       FROM manuais WHERE grupo_dre = 'financeiro'),
    (SELECT COALESCE(sum(valor), 0) FROM vendas_cmv),
    (SELECT COALESCE(sum(valor), 0) FROM creditos_cmv),
    (EXISTS (SELECT 1 FROM vendas_cmv WHERE estimado)
      OR EXISTS (SELECT 1 FROM creditos_cmv WHERE estimado)),
    -- As categorias do grupo 'financeiro' abrem por baixo de "(+/-) Resultado financeiro", que e
    -- ENTRADA menos SAIDA (v_financeiro, acima). Por isso a linha de cada categoria sai com o mesmo
    -- sinal: tarifa, juros pagos e quebra de caixa (saida) negativos; rendimento e sobra (entrada)
    -- positivos, e a soma das linhas fecha com resultado_financeiro. Antes, 'valor' era sempre a
    -- soma sem sinal e a tela mostrava a tarifa como ganho (20261382000000). Os outros grupos nao
    -- mudam: ali o sinal e do grupo (a tela subtrai) e a categoria so combina com um tipo.
    -- 'total' (sem sinal) continua mandando na ordem das linhas, como antes.
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('grupo', g.grupo_dre, 'categoria', g.nome, 'valor', g.valor_dre)
                               ORDER BY g.ordem, g.total DESC), '[]'::jsonb)
       FROM (SELECT grupo_dre, nome, sum(valor) AS total,
                    CASE WHEN grupo_dre = 'financeiro'
                         THEN sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END)
                         ELSE sum(valor) END AS valor_dre,
                    CASE grupo_dre WHEN 'receita' THEN 1 WHEN 'deducao' THEN 2 WHEN 'custo_variavel' THEN 4
                                   WHEN 'despesa_fixa' THEN 5 ELSE 6 END AS ordem
               FROM manuais WHERE grupo_dre <> 'fora_dre'
              GROUP BY grupo_dre, nome) g)
    INTO v_online, v_balcao, v_ded_derivadas, v_cancelamentos, v_outras_receitas, v_ded_manuais,
         v_variaveis, v_fixas, v_financeiro, v_cmv, v_cmv_volta, v_cmv_estimado, v_linhas_manuais;

  -- >>> a peca entregue na troca (20261683000000)
  -- A peca que a loja ENTREGA na troca saiu do estoque no dia da entrega (fuso da loja, fin__dia, como o resto): o custo dela entra no
  -- CMV do periodo pelo custo GRAVADO na hora (sem custo gravado, o de hoje do produto, e o CMV vira estimado, como a venda sem custo do
  -- dia). A receita nao muda (a troca nao recebe nem devolve dinheiro); a peca que voltou ja credita o custo dela em creditos_cmv, no dia
  -- em que voltou ao estoque.
  SELECT COALESCE(sum(e.quantidade * COALESCE(e.custo_unitario, p.custo, 0)), 0),
         v_cmv_estimado OR COALESCE(bool_or(e.custo_unitario IS NULL), false)
    INTO v_cmv_troca, v_cmv_estimado
    FROM public.devolucao_itens_entregues e
    LEFT JOIN public.produtos p ON p.id = e.product_id
   WHERE public.fin__dia(e.entregue_em) BETWEEN p_inicio AND p_fim;
  -- <<< a peca entregue na troca (20261683000000)

  -- CMV do periodo = custo das vendas MENOS o custo que voltou por devolucao no periodo, SEM piso (20261399600000).
  -- Pode dar NEGATIVO: vendeu em outubro, devolveu em novembro, e o custo que volta em novembro e' maior que o das
  -- vendas de novembro. E' um CREDITO de custo, no mesmo mes em que a receita devolvida sai como deducao ("Estornos e
  -- devolucoes"). Antes, GREATEST(..., 0) cortava o credito em zero: o lucro desse mes saia menor que o real e a soma
  -- dos meses nao fechava com o periodo inteiro. A tela ja mostra o CMV negativo como credito (src/lib/financeiro.ts).
  v_cmv := v_cmv - v_cmv_volta;
  v_cmv := v_cmv + v_cmv_troca;
  v_deducoes := v_ded_derivadas + v_cancelamentos + v_ded_manuais;
  v_bruta := v_online + v_balcao + v_outras_receitas;
  v_liquida := v_bruta - v_deducoes;
  v_lucro_bruto := v_liquida - v_cmv;
  v_margem := v_lucro_bruto - v_variaveis;
  v_operacional := v_margem - v_fixas;

  RETURN jsonb_build_object(
    'receita_bruta', v_bruta,
    'receita_online', v_online,
    'receita_balcao', v_balcao,
    'deducoes', v_deducoes,
    'estornos_e_devolucoes_reais', v_ded_derivadas,
    'cancelamentos', v_cancelamentos,
    'receita_liquida', v_liquida,
    'cmv', v_cmv,
    'cmv_estimado', v_cmv_estimado,
    'lucro_bruto', v_lucro_bruto,
    'custos_variaveis', v_variaveis,
    'margem_contribuicao', v_margem,
    'despesas_fixas', v_fixas,
    'resultado_operacional', v_operacional,
    'resultado_financeiro', v_financeiro,
    'lucro_liquido', v_operacional + v_financeiro,
    'linhas',
      (SELECT COALESCE(jsonb_agg(l - 'ordem' ORDER BY (l ->> 'ordem')::numeric), '[]'::jsonb) FROM (
         SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas pelo app', 'valor', v_online, 'ordem', 1) AS l
          WHERE v_online > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas na loja física', 'valor', v_balcao, 'ordem', 1)
          WHERE v_balcao > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'deducao', 'categoria', 'Estornos e devoluções', 'valor', v_ded_derivadas, 'ordem', 2)
          WHERE v_ded_derivadas > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'deducao', 'categoria', 'Pedidos cancelados', 'valor', v_cancelamentos, 'ordem', 2.5)
          WHERE v_cancelamentos > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'cmv', 'categoria', 'Custo das mercadorias vendidas', 'valor', v_cmv, 'ordem', 3)
          WHERE v_cmv <> 0
       ) x) || v_linhas_manuais
  );
END;
$$;

-- CONFERENCIA no instante do apply: aborta se o corpo vivo nao e o novo, se algum atributo mudou, ou se a ACL abriu para PUBLIC ou anon ou o
-- authenticated perdeu o EXECUTE.
DO $conferencia_20261690$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.fin_dre(date,date)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'conferencia 20261690: fin_dre sumiu';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fin_dre') <> 1 THEN
    RAISE EXCEPTION 'conferencia 20261690: fin_dre ficou com sobrecarga';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '66302bf72340d1b309b70bc35400cbc3' THEN
    RAISE EXCEPTION 'conferencia 20261690: corpo vivo de fin_dre (hash %) nao e o desta migration', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.fin_dre16900_atributos')::jsonb
     ) THEN
    RAISE EXCEPTION 'conferencia 20261690: atributos de fin_dre mudaram (so o texto podia mudar)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'conferencia 20261690: fin_dre alcancavel por PUBLIC';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261690: anon executa fin_dre';
  END IF;
  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261690: authenticated perdeu EXECUTE em fin_dre';
  END IF;
END $conferencia_20261690$;
