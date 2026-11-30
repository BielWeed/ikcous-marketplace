-- Rollback manual da 20261690000000. Devolve fin_dre ao corpo da 20261683000000, byte a byte (LF), mantendo OID, dono, atributos e ACL;
-- nao toca em dados.
-- ATENCAO: o Resultado e o lucro do Inicio voltam a descontar o pedido pago e cancelado so quando a loja devolve (o dinheiro a devolver
-- volta a aparecer como lucro); a chave 'cancelamentos' e a linha "Pedidos cancelados" somem (o front novo cai no comportamento antigo sem
-- erro: sem a chave, a aba Impostos soma so os estornos e devolucoes, como antes). O front nao precisa voltar.
-- O pre-voo exige o corpo DESTA migration (fin_dre md5 b0baa14bdf61cb66fd2c51ddd8090b61): segundo rollback ou sucessora desconhecida recusa, e nada e gravado.
-- Depois dele o corpo e o vigente (md5 d450c4da8b767f39d5204f6dfe9e8345, o que o rollback da 20261683000000 exige).
-- Sem controle de transacao: o aplicador fornece a transacao inteira.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261690$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  v_oid := to_regprocedure('public.fin_dre(date,date)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.fin_dre(date,date) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fin_dre') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: fin_dre tem sobrecarga em public - revise antes de desfazer.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS DISTINCT FROM 'b0baa14bdf61cb66fd2c51ddd8090b61' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: fin_dre (hash %) nao e o corpo desta migration; revise antes de desfazer.', COALESCE(v_hash, 'ausente');
  END IF;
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
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos, dono ou permissoes de fin_dre diferentes dos esperados.';
  END IF;
  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.fin_dre16900_atributos', v_atributos::text, true);
END $preflight_rollback_20261690$;

-- fin_dre: o corpo da 20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql, byte a byte.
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
  WITH mov AS (
    SELECT * FROM public.fin__movimentos(NULL, NULL) m
     WHERE m.data_competencia BETWEEN p_inicio AND p_fim
       AND (m.status = 'realizado' OR (m.status = 'previsto' AND m.origem <> 'estorno'))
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
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem IN ('estorno', 'estorno_externo', 'devolucao')),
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
    INTO v_online, v_balcao, v_ded_derivadas, v_outras_receitas, v_ded_manuais,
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
  v_deducoes := v_ded_derivadas + v_ded_manuais;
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
      (SELECT COALESCE(jsonb_agg(l - 'ordem' ORDER BY (l ->> 'ordem')::int), '[]'::jsonb) FROM (
         SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas pelo app', 'valor', v_online, 'ordem', 1) AS l
          WHERE v_online > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas na loja física', 'valor', v_balcao, 'ordem', 1)
          WHERE v_balcao > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'deducao', 'categoria', 'Estornos e devoluções', 'valor', v_ded_derivadas, 'ordem', 2)
          WHERE v_ded_derivadas > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'cmv', 'categoria', 'Custo das mercadorias vendidas', 'valor', v_cmv, 'ordem', 3)
          WHERE v_cmv <> 0
       ) x) || v_linhas_manuais
  );
END;
$$;

DO $conferencia_rollback_20261690$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.fin_dre(date,date)');
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM 'd450c4da8b767f39d5204f6dfe9e8345'
     OR NOT EXISTS (SELECT 1 FROM pg_proc p
                     WHERE p.oid = v_oid
                       AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.fin_dre16900_atributos')::jsonb) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: conferencia do rollback 20261690 falhou em fin_dre (corpo ou atributos alterados).';
  END IF;
END $conferencia_rollback_20261690$;
