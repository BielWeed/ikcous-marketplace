-- A devolução feita por fora passa a registrar a conta que pagou a saída.
-- NULL mantém a regra da venda. Não reescreve nenhuma linha histórica.
-- A confirmação única do painel do MP torna o ledger a fonte da saída; sem
-- prova única, o aviso fica visível só ao admin e nenhuma saída é descartada.
-- As RPCs com origem têm nome próprio: PostgREST não precisa escolher entre
-- duas assinaturas com default, e um app em cache usa as RPCs de antes.
-- Fichas: 228b (antes) e 228a (depois). Rollback manual no arquivo homônimo.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261675000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
BEGIN
  FOR r IN SELECT esperado.*,
    CASE WHEN left(assinatura, 12) = 'public.fin__' THEN NULL
         WHEN assinatura = 'public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)' THEN 'service_role'
         ELSE 'authenticated' END AS papel
    FROM (VALUES
    ('public.fin__conta_da_saida(text,text)', NULL::text, '918d9c9179dcd974912f280208012deb'),
    ('public.fin__caixa_calculo(uuid)', '5c07e33346e674148a51548ebf9a6fae', '4477e23f0bd10b672486a1847b5b1508'),
    ('public.fin__movimentos(date,date)', '26473edd94ad6547d95de43433088304', '4facb25c7f90c172e5094b35e9428667'),
    ('public.fin_dre(date,date)', 'a27c9649621b3ac1502f458576120259', 'a104bfab477480c3d2fd5bf94e70d550'),
    ('public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)', 'ce8d4089aa20c71c7dc9ffb1566e6dac', '8c63b7c4cf53b737b7abd9bd5e39f602'),
    ('public.admin_devolucao_reembolso_por_fora_com_origem(uuid,uuid,text)', NULL::text, '942cb177197c60e23fdd505035c58273'),
    ('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)', NULL::text, '477abc9a5051c592e8ca5121881730ef'),
    ('public.registrar_estorno_manual_com_origem(uuid,text)', NULL::text, '9ac7d0981c2767e25bc54256d368f185'),
    ('public.registrar_estorno_manual(uuid)', '6901cdc521dfae408836a150a5752ad0', NULL::text),
    ('public.admin_devolucao_reembolso_por_fora(uuid,uuid)', '76eaffb4f9438f7fe557961e1bdaad81', NULL::text),
    ('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)', '9ec7a021b965b7abdc77bc4b2b900c35', NULL::text)
  ) AS esperado(assinatura, hash_anterior, hash_depois)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF (v_oid IS NULL AND r.hash_anterior IS NOT NULL)
       OR (v_oid IS NOT NULL AND v_hash IS DISTINCT FROM r.hash_anterior AND v_hash IS DISTINCT FROM r.hash_depois) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % (hash %)', r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
    IF v_oid IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.proconfig = ARRAY['search_path=public']
        AND p.prosecdef = (r.papel IS NOT NULL)
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (r.papel IS NOT DISTINCT FROM 'authenticated')
        -- As portas antigas podem ter a concessão de service_role do catálogo
        -- original (projetos Supabase criados em épocas diferentes).
        AND (r.assinatura IN ('public.fin__caixa_calculo(uuid)', 'public.fin__movimentos(date,date)',
                              'public.fin_dre(date,date)', 'public.registrar_estorno_manual(uuid)',
                              'public.admin_devolucao_reembolso_por_fora(uuid,uuid)',
                              'public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)')
             OR has_function_privilege('service_role', p.oid, 'EXECUTE') = (r.papel IS NOT DISTINCT FROM 'service_role'))
        AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos ou portas de %', r.assinatura;
    END IF;
  END LOOP;
END;
$preflight_20261675000000$;

ALTER TABLE public.devolucoes
  ADD COLUMN IF NOT EXISTS origem_saida text
    CONSTRAINT devolucoes_origem_saida_valida CHECK (origem_saida IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel')),
  ADD COLUMN IF NOT EXISTS saida_registrada_em timestamptz;

ALTER TABLE public.marketplace_orders
  ADD COLUMN IF NOT EXISTS estorno_manual_origem_saida text
    CONSTRAINT marketplace_orders_origem_do_estorno_valida
    CHECK (estorno_manual_origem_saida IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel'));

-- Somente vínculos introduzidos por esta frente participam: vínculos antigos
-- não são revalidados, regravados nem usados como prova de unicidade.
CREATE UNIQUE INDEX IF NOT EXISTS uq_devolucoes_refund_da_origem_mp
  ON public.devolucoes (refund_id) WHERE origem_saida = 'mp_painel' AND refund_id IS NOT NULL;

-- Dado operacional da loja, não acessível à cliente dona da devolução.
CREATE TABLE IF NOT EXISTS public.devolucao_conferencia_mp (
  devolucao_id uuid PRIMARY KEY REFERENCES public.devolucoes(id) ON DELETE CASCADE,
  aviso text NOT NULL CHECK (aviso IN ('mp_nao_conferido', 'possivel_pagamento_em_dobro'))
);
ALTER TABLE public.devolucao_conferencia_mp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.devolucao_conferencia_mp FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.devolucao_conferencia_mp TO authenticated;
DO $politica_228$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                  WHERE polrelid = 'public.devolucao_conferencia_mp'::regclass
                    AND polname = 'conferir_devolucao_mp_so_admin') THEN
    CREATE POLICY conferir_devolucao_mp_so_admin ON public.devolucao_conferencia_mp
      FOR SELECT TO authenticated USING ((SELECT public.rls_admin_atual()));
  END IF;
END;
$politica_228$;

CREATE OR REPLACE FUNCTION public.fin__conta_da_saida(p_origem text, p_forma_venda text)
RETURNS uuid
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $func$
SELECT CASE p_origem
    WHEN 'gaveta' THEN public.fin__conta_da_forma('cash')
    WHEN 'banco_pix' THEN public.fin__conta_da_forma('pix')
    WHEN 'maquininha' THEN public.fin__conta_da_forma('card')
    WHEN 'mp_painel' THEN public.fin__conta_da_forma('online')
    ELSE public.fin__conta_da_forma(p_forma_venda)
  END
$func$;

CREATE OR REPLACE FUNCTION public.fin__caixa_calculo(p_sessao_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v_s public.fin_caixa_sessoes%ROWTYPE;
  v_fim timestamptz;
  v_vendas numeric := 0;
  v_devolucoes numeric := 0;
  v_estornos_externos numeric := 0;
  v_entradas numeric := 0;
  v_saidas numeric := 0;
BEGIN
  SELECT * INTO v_s FROM public.fin_caixa_sessoes WHERE id = p_sessao_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_fim := COALESCE(v_s.fechado_em, now());

  -- Só a conta de sistema recebe as vendas em dinheiro derivadas.
  IF v_s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid THEN
    -- 'estornado' continua contado aqui, de propósito: o dinheiro ENTROU na
    -- gaveta quando a venda foi recebida — é isso que 'recebido_na_entrega'
    -- registrou, e o status mudar depois não desfaz o fato. O que faltava
    -- (achado D) era descontar a SAÍDA desse mesmo dinheiro quando a loja
    -- devolve na mão (registrar_estorno_manual): sem isto, vendas contava
    -- os 100 que entraram, ninguém descontava os 100 que saíram de volta, e
    -- o esperado ficava 100 acima da gaveta de verdade.
    SELECT COALESCE(sum(o.total), 0) INTO v_vendas
      FROM public.marketplace_orders o
     WHERE o.payment_method = 'cash'
       AND o.payment_status IN ('recebido_na_entrega', 'estornado')
       AND o.pagamento_recebido_em >= v_s.aberto_em AND o.pagamento_recebido_em <= v_fim;
    SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_devolucoes
      FROM public.devolucoes d JOIN public.marketplace_orders o ON o.id = d.order_id
     WHERE d.status = 'concluida' AND d.reembolso_manual
       AND (d.origem_saida = 'gaveta' OR (d.origem_saida IS NULL AND o.payment_method = 'cash'))
       AND COALESCE(d.saida_registrada_em, d.concluida_em) >= v_s.aberto_em
       AND COALESCE(d.saida_registrada_em, d.concluida_em) <= v_fim;
    -- Achado D+F: a SAÍDA do estorno feito fora do app (registrar_estorno_
    -- manual), pela mesma conta e a mesma data real que fin__saldos já usa
    -- (77:335-343) — a mesma que a venda usou ENTRA acima, a devolução dela
    -- SAI aqui. Dinheiro que entrou e voltou na mesma sessão (ou numa
    -- sessão anterior já fechada, e volta nesta) some do esperado nos dois
    -- casos — nunca conta como sobra de dinheiro que já saiu da loja.
    -- Achado 1 (rodada 2): desconta reembolso manual de devolução CONCLUÍDA
    -- do mesmo pedido — mesma razão do fin__movimentos acima. Achado 8: só
    -- conta pedido que teve dinheiro DE VERDADE na gaveta (pagamento_
    -- recebido_em IS NOT NULL — mesma guarda que o extrato já usa em :317);
    -- sem isto, um pedido em dinheiro cancelado ANTES de ser recebido (nunca
    -- 'recebido_na_entrega') que alguém estornasse por engano tirava dinheiro
    -- do esperado que nunca esteve lá.
    SELECT COALESCE(sum(o.total - COALESCE(o.valor_estornado, 0) - COALESCE(dm.valor, 0)), 0) INTO v_estornos_externos
      FROM public.marketplace_orders o
      LEFT JOIN LATERAL (
        SELECT sum(d.valor_reembolso) AS valor FROM public.devolucoes d
         WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual
      ) dm ON true
     WHERE o.payment_status = 'estornado'
       AND (o.estorno_manual_origem_saida = 'gaveta'
         OR (o.estorno_manual_origem_saida IS NULL
             AND o.payment_method = 'cash' AND o.pagamento_recebido_em IS NOT NULL))
       AND o.total - COALESCE(o.valor_estornado, 0) - COALESCE(dm.valor, 0) > 0
       AND COALESCE(o.estorno_manual_registrado_em, o.updated_at) >= v_s.aberto_em
       AND COALESCE(o.estorno_manual_registrado_em, o.updated_at) <= v_fim;
  END IF;

  SELECT COALESCE(sum(CASE
           WHEN l.tipo = 'entrada' AND l.conta_id = v_s.conta_id THEN l.valor
           WHEN l.tipo = 'transferencia' AND l.conta_destino_id = v_s.conta_id THEN l.valor
           ELSE 0 END), 0),
         COALESCE(sum(CASE
           WHEN l.tipo = 'saida' AND l.conta_id = v_s.conta_id THEN l.valor
           WHEN l.tipo = 'transferencia' AND l.conta_id = v_s.conta_id THEN l.valor
           ELSE 0 END), 0)
    INTO v_entradas, v_saidas
    FROM public.fin_lancamentos l
   WHERE l.caixa_sessao_id = v_s.id AND l.status = 'realizado' AND l.origem <> 'ajuste_caixa';

  RETURN jsonb_build_object(
    'vendas_dinheiro', v_vendas,
    'devolucoes_dinheiro', v_devolucoes,
    'estornos_externos_dinheiro', v_estornos_externos,
    'entradas_manuais', v_entradas,
    'saidas_manuais', v_saidas,
    'esperado', v_s.valor_abertura + v_vendas - v_devolucoes - v_estornos_externos + v_entradas - v_saidas
  );
END;
$$;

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
           CASE WHEN r.status = 'concluido' THEN public.fin__dia(r.concluido_em) ELSE public.fin__dia(r.created_at) END,
           CASE WHEN EXISTS (
                  SELECT 1 FROM public.devolucoes dm
                   WHERE dm.refund_id = r.id AND dm.origem_saida = 'mp_painel'
                ) THEN public.fin__conta_da_saida('mp_painel', o.payment_method)
                ELSE public.fin__conta_da_forma(o.payment_method) END, NULL::uuid,
           'f2000000-0000-4000-8000-000000000010'::uuid,
           'Estorno do pedido #' || upper(right(o.id::text, 6)) || COALESCE(' · ' || NULLIF(btrim(r.motivo), ''), ''),
           public.fin__forma_do_pedido(o.payment_method, o.metodo_online),
           o.id,
           CASE WHEN r.status = 'concluido' THEN NULL ELSE public.fin__dia(r.created_at) END,
           CASE WHEN r.status = 'concluido' THEN public.fin__dia(r.concluido_em) ELSE public.fin__dia(r.created_at) END,
           false, o.canal, NULL::uuid, NULL::smallint, NULL::smallint
      FROM public.order_refunds r
      JOIN public.marketplace_orders o ON o.id = r.order_id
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

  -- CMV do periodo = custo das vendas MENOS o custo que voltou por devolucao no periodo, SEM piso (20261399600000).
  -- Pode dar NEGATIVO: vendeu em outubro, devolveu em novembro, e o custo que volta em novembro e' maior que o das
  -- vendas de novembro. E' um CREDITO de custo, no mesmo mes em que a receita devolvida sai como deducao ("Estornos e
  -- devolucoes"). Antes, GREATEST(..., 0) cortava o credito em zero: o lucro desse mes saia menor que o real e a soma
  -- dos meses nao fechava com o periodo inteiro. A tela ja mostra o CMV negativo como credito (src/lib/financeiro.ts).
  v_cmv := v_cmv - v_cmv_volta;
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

CREATE OR REPLACE FUNCTION public.registrar_estorno_externo_do_mp(
  p_order_id uuid,
  p_mp_refund_id text,
  p_valor numeric,
  p_mp_status text,
  p_mp_status_detail text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_total numeric(12,2);
  v_estornado numeric(12,2);
  v_payment_status text;
  v_existente public.order_refunds%ROWTYPE;
  v_em_voo numeric(12,2);
  v_disponivel numeric(12,2);
  v_id uuid;
  v_resultado text;
  v_aviso text := NULL;
  v_dev uuid;
  v_candidatas bigint;
BEGIN
  IF p_order_id IS NULL OR p_mp_refund_id IS NULL OR btrim(p_mp_refund_id) = '' THEN
    RAISE EXCEPTION 'estorno_externo_entrada_invalida: pedido e id do refund são obrigatórios.';
  END IF;
  IF p_valor IS NULL OR p_valor <= 0 THEN
    RAISE EXCEPTION 'estorno_externo_entrada_invalida: valor não positivo.';
  END IF;

  -- A devolução decide primeiro, na mesma ordem da conclusão e do "por fora".
  -- Inclui as ainda não concluídas: o outro caminho pode concluir enquanto esperamos.
  PERFORM 1 FROM public.devolucoes d
   WHERE d.order_id = p_order_id
   ORDER BY d.id FOR NO KEY UPDATE OF d;

  -- ORDEM GLOBAL (cabeçalho): LINHAS antes do PEDIDO — as do sistema (esta
  -- função conclui a órfã) e a que já carrega este refund (relida abaixo).
  PERFORM 1
     FROM public.order_refunds linha_tocada
    WHERE linha_tocada.order_id = p_order_id
      AND (linha_tocada.solicitado_por = 'sistema' OR linha_tocada.mp_refund_id = p_mp_refund_id)
    ORDER BY linha_tocada.id
      FOR UPDATE OF linha_tocada;

  SELECT total, COALESCE(valor_estornado, 0), payment_status
    INTO v_total, v_estornado, v_payment_status
    FROM public.marketplace_orders
   WHERE id = p_order_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'pedido_inexistente', 'aviso', NULL);
  END IF;

  <<decidir>>
  BEGIN
    SELECT * INTO v_existente
      FROM public.order_refunds
     WHERE order_id = p_order_id AND mp_refund_id = p_mp_refund_id
       FOR UPDATE;
    IF FOUND THEN
      -- Já é de uma linha (do app ou de outra entrega): um refund credita UMA
      -- linha. Linha sistema órfã da janela de falha: conclui ela.
      IF v_existente.solicitado_por = 'sistema' AND v_existente.status = 'concluido'
         AND v_existente.concluido_em IS NULL THEN
        PERFORM public.concluir_estorno(v_existente.id, NULL, NULL, NULL);
      END IF;
      v_resultado := 'ja_registrado';
      EXIT decidir;
    END IF;

    -- Dinheiro REAL: o que já saiu (valor_estornado) e a reserva de
    -- contestação em voo (linhas 'sistema' — o valor que o MP segura na
    -- disputa). A linha do APP ainda sem confirmação do MP é intenção: não
    -- reduz um refund que o MP já processou (quando o saldo acabar, o
    -- executor dela não manda POST: recusa a linha nova, segura a incerta).
    SELECT COALESCE(sum(amount), 0) INTO v_em_voo
      FROM public.order_refunds
     WHERE order_id = p_order_id AND status IN ('solicitado', 'em_processamento')
       AND solicitado_por = 'sistema';
    v_disponivel := v_total - v_estornado - v_em_voo;
    IF p_valor > v_disponivel THEN
      -- O MP diz que devolveu mais do que o ledger explica (sobreposição com
      -- a contestação, ou ledger divergente): não registra, não recorta, não
      -- consome a identidade — o admin reconcilia.
      v_resultado := 'nao_cabe';
      v_aviso := 'saldo';
      EXIT decidir;
    END IF;

    INSERT INTO public.order_refunds
      (order_id, amount, solicitado_por, status, motivo, mp_refund_id, mp_status, mp_status_detail)
    VALUES
      (p_order_id, p_valor, 'sistema', 'concluido', 'estorno feito fora do app (Mercado Pago)',
       p_mp_refund_id, p_mp_status, p_mp_status_detail)
    RETURNING id INTO v_id;
    PERFORM public.concluir_estorno(v_id, p_mp_refund_id, p_mp_status, p_mp_status_detail);
    v_resultado := 'inserido';

    -- Só uma devolução manual pelo painel pode ser a confirmação desta linha.
    -- Não fazemos um novo pagamento: a linha confirmada vira a fonte contábil
    -- e a devolução deixa de ser uma segunda saída sem prova no ledger.
    SELECT count(*), (array_agg(d.id))[1]
      INTO v_candidatas, v_dev
      FROM public.devolucoes d
     WHERE d.order_id = p_order_id AND d.status = 'concluida'
       AND d.resolucao_final = 'reembolso' AND d.reembolso_manual
       AND d.origem_saida = 'mp_painel' AND d.refund_id IS NULL
       AND d.valor_reembolso = p_valor
       AND (SELECT count(*) FROM public.order_refunds r
             WHERE r.order_id = p_order_id AND r.status = 'concluido'
               AND r.solicitado_por = 'sistema' AND r.mp_chargeback_id IS NULL
               -- A linha desta chamada foi gravada depois da trava; seu now()
               -- pode ser anterior à conclusão se a transação ficou esperando.
               AND (r.id = v_id OR r.created_at >= COALESCE(d.concluida_em, d.saida_registrada_em, d.updated_at))) = 1;
    IF v_candidatas = 1 THEN
      UPDATE public.devolucoes SET refund_id = v_id, reembolso_manual = false, updated_at = now()
       WHERE id = v_dev;
      DELETE FROM public.devolucao_conferencia_mp
       WHERE devolucao_id = v_dev AND aviso = 'mp_nao_conferido';
    END IF;

    -- A linha do MP acabou de entrar. Se a devolução ainda está manual, ela
    -- não foi vinculada com segurança: mantemos as saídas e avisamos do risco.
    INSERT INTO public.devolucao_conferencia_mp (devolucao_id, aviso)
    SELECT d.id, 'possivel_pagamento_em_dobro'
      FROM public.devolucoes d
     WHERE d.order_id = p_order_id AND d.status = 'concluida'
       AND d.resolucao_final = 'reembolso' AND d.reembolso_manual
       AND (d.origem_saida IN ('gaveta', 'banco_pix', 'maquininha')
            OR (d.origem_saida = 'mp_painel' AND d.refund_id IS NULL))
    ON CONFLICT (devolucao_id) DO UPDATE SET aviso = EXCLUDED.aviso;
  END decidir;

  SELECT COALESCE(valor_estornado, 0), payment_status
    INTO v_estornado, v_payment_status
    FROM public.marketplace_orders WHERE id = p_order_id;
  SELECT COALESCE(sum(amount), 0) INTO v_em_voo
    FROM public.order_refunds
   WHERE order_id = p_order_id AND status IN ('solicitado', 'em_processamento');

  RETURN jsonb_build_object(
    'resultado', v_resultado,
    'aviso', v_aviso,
    'valor_estornado', v_estornado,
    'em_voo', v_em_voo,
    'disponivel', v_total - v_estornado - v_em_voo,
    'payment_status', v_payment_status
  );
END;
$fn$;

CREATE OR REPLACE FUNCTION public.admin_devolucao_reembolso_por_fora_com_origem(
  p_devolucao_id uuid, p_refund_esperado uuid, p_origem_saida text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
  v_d public.devolucoes%ROWTYPE;
  v_resultado jsonb;
  v_id uuid;
  v_candidatas bigint;
  v_valor numeric;
  v_concluido boolean;
  v_aviso text;
BEGIN
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_origem_saida IS NOT NULL AND p_origem_saida NOT IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel') THEN
    RAISE EXCEPTION 'Escolha de onde saiu o dinheiro do reembolso.' USING ERRCODE = '22023';
  END IF;
  IF p_origem_saida IS NOT NULL THEN
    SELECT * INTO v_d FROM public.devolucoes WHERE id = p_devolucao_id FOR UPDATE;
  END IF;
  v_resultado := public.admin_devolucao_reembolso_por_fora(p_devolucao_id, p_refund_esperado);
  IF p_origem_saida IS NULL OR v_resultado->>'resultado' IS DISTINCT FROM 'combinado' THEN
    RETURN v_resultado;
  END IF;

  -- A RPC anterior já trancou devolução, ledger e pedido. A candidata é
  -- contada ANTES do teste do valor e da identidade: não escolhemos pela
  -- quantia entre duas operações possíveis, mesmo se só uma tiver esse valor.
  SELECT count(*), (array_agg(r.id))[1], min(r.amount), bool_and(r.concluido_em IS NOT NULL)
    INTO v_candidatas, v_id, v_valor, v_concluido
    FROM public.order_refunds r
   WHERE r.order_id = v_d.order_id
     AND r.solicitado_por = 'sistema' AND r.status = 'concluido' AND r.mp_chargeback_id IS NULL
     AND r.created_at >= COALESCE(v_d.concluida_em, v_d.updated_at);
  IF p_origem_saida = 'mp_painel' THEN
    IF v_candidatas = 1 AND v_valor = v_d.valor_reembolso AND v_concluido
       AND NOT EXISTS (SELECT 1 FROM public.devolucoes d WHERE d.refund_id = v_id) THEN
      UPDATE public.devolucoes
         SET origem_saida = p_origem_saida, refund_id = v_id, reembolso_manual = false
       WHERE id = p_devolucao_id;
    ELSE
      UPDATE public.devolucoes SET origem_saida = p_origem_saida, saida_registrada_em = now()
       WHERE id = p_devolucao_id;
      -- Sem candidata esperamos o MP; com candidata sem vínculo, há risco de dobro.
      v_aviso := CASE WHEN v_candidatas = 0 THEN 'mp_nao_conferido'
                      ELSE 'possivel_pagamento_em_dobro' END;
    END IF;
  ELSE
    UPDATE public.devolucoes SET origem_saida = p_origem_saida, saida_registrada_em = now()
     WHERE id = p_devolucao_id;
    IF v_candidatas > 0 THEN
      v_aviso := 'possivel_pagamento_em_dobro';
    END IF;
  END IF;
  IF v_aviso IS NOT NULL THEN
    INSERT INTO public.devolucao_conferencia_mp (devolucao_id, aviso) VALUES (p_devolucao_id, v_aviso)
    ON CONFLICT (devolucao_id) DO UPDATE SET aviso = EXCLUDED.aviso;
  END IF;
  RETURN v_resultado || jsonb_build_object('aviso_origem_saida', v_aviso);
END;
$func$;

CREATE OR REPLACE FUNCTION public.admin_devolucao_concluir_com_origem(
  p_id uuid, p_resolucao text, p_itens jsonb,
  p_valor_reembolso numeric DEFAULT NULL, p_observacao text DEFAULT NULL, p_origem_saida text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
  v_resultado jsonb;
BEGIN
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_origem_saida IS NOT NULL AND p_origem_saida NOT IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel') THEN
    RAISE EXCEPTION 'Escolha de onde saiu o dinheiro do reembolso.' USING ERRCODE = '22023';
  END IF;
  v_resultado := public.admin_devolucao_concluir(p_id, p_resolucao, p_itens, p_valor_reembolso, p_observacao);
  IF p_origem_saida IS NULL THEN
    RETURN v_resultado;
  END IF;
  IF v_resultado->>'reembolso_manual' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'A origem do dinheiro só se aplica ao reembolso feito por fora.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.devolucoes SET origem_saida = p_origem_saida, saida_registrada_em = now()
   WHERE id = p_id;
  IF p_origem_saida = 'mp_painel' THEN
    INSERT INTO public.devolucao_conferencia_mp (devolucao_id, aviso) VALUES (p_id, 'mp_nao_conferido');
    RETURN v_resultado || jsonb_build_object('aviso_origem_saida', 'mp_nao_conferido');
  END IF;
  RETURN v_resultado;
END;
$func$;

CREATE OR REPLACE FUNCTION public.registrar_estorno_manual_com_origem(
  p_order_id uuid, p_origem_saida text DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $func$
DECLARE
  v_status text;
  v_resultado json;
BEGIN
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_origem_saida IS NOT NULL AND p_origem_saida NOT IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel') THEN
    RAISE EXCEPTION 'Escolha de onde saiu o dinheiro do reembolso.' USING ERRCODE = '22023';
  END IF;
  IF p_origem_saida IS NULL THEN
    RETURN public.registrar_estorno_manual(p_order_id);
  END IF;

  -- Mesma ordem da antiga: reembolsos vivos ANTES da trava do pedido.
  PERFORM 1 FROM public.order_refunds r
   WHERE r.order_id = p_order_id AND r.status IN ('solicitado', 'em_processamento')
   ORDER BY r.id FOR UPDATE OF r;
  SELECT payment_status INTO v_status FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  v_resultado := public.registrar_estorno_manual(p_order_id);
  -- Repetição nunca troca a origem; estorno antigo continua sem origem.
  IF v_status IS DISTINCT FROM 'estornado' THEN
    UPDATE public.marketplace_orders SET estorno_manual_origem_saida = p_origem_saida WHERE id = p_order_id;
  END IF;
  RETURN v_resultado;
END;
$func$;

REVOKE ALL ON FUNCTION public.fin__conta_da_saida(text,text) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_devolucao_reembolso_por_fora_com_origem(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_reembolso_por_fora_com_origem(uuid,uuid,text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text) TO authenticated;

REVOKE ALL ON FUNCTION public.registrar_estorno_manual_com_origem(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_estorno_manual_com_origem(uuid,text) TO authenticated;

DO $conferencia_20261675000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
BEGIN
  FOR r IN SELECT esperado.*,
    CASE WHEN left(assinatura, 12) = 'public.fin__' THEN NULL
         WHEN assinatura = 'public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)' THEN 'service_role'
         ELSE 'authenticated' END AS papel
    FROM (VALUES
    ('public.fin__conta_da_saida(text,text)', NULL::text, '918d9c9179dcd974912f280208012deb'),
    ('public.fin__caixa_calculo(uuid)', NULL::text, '4477e23f0bd10b672486a1847b5b1508'),
    ('public.fin__movimentos(date,date)', NULL::text, '4facb25c7f90c172e5094b35e9428667'),
    ('public.fin_dre(date,date)', NULL::text, 'a104bfab477480c3d2fd5bf94e70d550'),
    ('public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)', NULL::text, '8c63b7c4cf53b737b7abd9bd5e39f602'),
    ('public.admin_devolucao_reembolso_por_fora_com_origem(uuid,uuid,text)', NULL::text, '942cb177197c60e23fdd505035c58273'),
    ('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)', NULL::text, '477abc9a5051c592e8ca5121881730ef'),
    ('public.registrar_estorno_manual_com_origem(uuid,text)', NULL::text, '9ac7d0981c2767e25bc54256d368f185'),
    ('public.registrar_estorno_manual(uuid)', NULL::text, '6901cdc521dfae408836a150a5752ad0'),
    ('public.admin_devolucao_reembolso_por_fora(uuid,uuid)', NULL::text, '76eaffb4f9438f7fe557961e1bdaad81'),
    ('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)', NULL::text, '9ec7a021b965b7abdc77bc4b2b900c35')
  ) AS esperado(assinatura, hash_anterior, hash_depois)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_depois THEN
      RAISE EXCEPTION '20261675000000: conferência falhou: % (hash %)', r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
    IF v_oid IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND p.proconfig = ARRAY['search_path=public']
        AND p.prosecdef = (r.papel IS NOT NULL)
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (r.papel IS NOT DISTINCT FROM 'authenticated')
        -- As portas antigas podem ter a concessão de service_role do catálogo
        -- original (projetos Supabase criados em épocas diferentes).
        AND (r.assinatura IN ('public.fin__caixa_calculo(uuid)', 'public.fin__movimentos(date,date)',
                              'public.fin_dre(date,date)', 'public.registrar_estorno_manual(uuid)',
                              'public.admin_devolucao_reembolso_por_fora(uuid,uuid)',
                              'public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)')
             OR has_function_privilege('service_role', p.oid, 'EXECUTE') = (r.papel IS NOT DISTINCT FROM 'service_role'))
        AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION '20261675000000: conferência falhou: atributos ou portas de %', r.assinatura;
    END IF;
  END LOOP;
END;
$conferencia_20261675000000$;

NOTIFY pgrst, 'reload schema';
