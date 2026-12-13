-- ============================================================================
-- Migration 20261716000000 - a loja registra a devolucao do pedido pago na mao
-- (DINHEIRO; ADITIVA: duas funcoes novas e o corpo de solicitar_devolucao movido; nenhum dado lido nem reescrito)
-- ============================================================================
--
-- 1. PARA QUE
--
-- A cliente volta a loja com uma peca de um pedido ja finalizado e pago na mao (dinheiro, Pix direto, maquininha, balcao, com
-- ou sem conta). Ate aqui so a propria cliente logada abria devolucao (solicitar_devolucao exige posse).
--
-- 2. SEM COPIAR REGRA DE DINHEIRO
--
-- O corpo de solicitar_devolucao (20261698000000) MUDA DE LUGAR para devolucao__abrir(p_origem, ...), que so o dono das funcoes
-- executa. solicitar_devolucao passa a chamar devolucao__abrir('cliente', ...). Rateio do cupom, ajuste do centavo, teto e frete
-- de ida sao o mesmo texto. Os unicos desvios sao por p_origem = 'loja':
--   1. quem pode: o admin atual (em vez da dona logada);
--   2. recusa pedido do Mercado Pago (payment_method 'online' ou gateway_payment_id preenchido);
--   3. forma de devolver fixa em entrega_na_loja (mesmo em pedido despachado);
--   4. sem foto, e sem exigir foto no defeito;
--   5. o dono gravado e' o do pedido (NULO no balcao sem conta); origem = 'loja';
--   6. o historico registra 'loja'.
--
-- 3. A PORTA DA LOJA
--
-- admin_devolucao_registrar_na_loja(p_order_id, p_itens, p_motivo, p_detalhe, p_resolucao): exige is_admin() e is_admin_atual(),
-- abre a devolucao e a leva sozinha a 'recebida' pelas portas que ja existem (admin_devolucao_decidir e
-- admin_devolucao_registrar), na mesma transacao. Dai em diante e' o caminho de sempre (concluir, reprovar). Prazo e politica da
-- loja valem igual aos da cliente. Segunda chamada no mesmo pedido enquanto a primeira esta aberta: 23505 (a mesma trava do
-- pedido e o indice unico de uma devolucao aberta por pedido).
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha e' escrita nem reescrita aqui.
--
-- 5. PRE-VOO, IDEMPOTENCIA E TRANSACAO
--
-- Exige a 20261715000000 (coluna origem, dono nulo aceito e as DUAS guardas de aviso no ar: sem elas, devolucao sem dono viraria
-- aviso para todas as clientes), solicitar_devolucao com o corpo da 20261698000000 (ou o desta) e nenhuma funcao alheia com os
-- nomes novos. Reaplicar e' no-op. Sem BEGIN/COMMIT (o aplicador abre a transacao inteira).
--
-- 6. ORDEM E ROLLBACK
--
-- Depois da 20261715000000; banco antes da tela. ROLLBACK: rollback-manual-20261716000000_..._pago_na_mao.sql devolve
-- solicitar_devolucao ao corpo da 20261698000000 byte a byte e retira as duas funcoes novas; devolucoes ja registradas pela loja
-- FICAM e seguem concluiveis. Vem ANTES do rollback da 20261715000000 e do da 20261698000000.
--
-- FICHAS: 268b (antes) / 268a (depois). PROVA VIVA: tests/banco/a-loja-registra-a-devolucao-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261716$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_quantas bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'origem' AND NOT attisdropped)
     OR (SELECT attnotnull FROM pg_attribute WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'user_id')
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.devolucao_avisa_o_cliente()'))
          IS DISTINCT FROM '95d891af3a284a60850f7092636c2acf'
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc
          WHERE oid = to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)'))
          IS DISTINCT FROM '3c2a517eb01f098afa59739fb9de28c1' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: aplique a 20261715000000 antes (coluna origem, dono nulo e as guardas de aviso).';
  END IF;

  IF to_regprocedure('public.is_admin()') IS NULL
     OR to_regprocedure('public.is_admin_atual()') IS NULL
     OR to_regprocedure('public.admin_devolucao_decidir(uuid,boolean,text,timestamptz)') IS NULL
     OR to_regprocedure('public.admin_devolucao_registrar(uuid,text,text,text)') IS NULL
     OR to_regprocedure('public.devolucao__registrar_evento(uuid,text,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta uma das portas que a devolucao da loja usa.';
  END IF;

  v_oid := to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])');
  IF v_oid IS NULL
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'solicitar_devolucao') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: solicitar_devolucao ausente ou com sobrecarga.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN ('2419b89c75e56b081d99c5ed943a8aef', '5d2bf472c263e66721da6d1078a26899') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de solicitar_devolucao (hash %) nao e o da 20261698000000 nem o desta migration.',
      COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND NOT p.proisstrict
          AND NOT p.proretset AND p.prorettype = 'jsonb'::regtype AND p.proconfig = ARRAY['search_path=public']::text[]
          AND p.provolatile = 'v' AND p.pronargs = 7 AND p.pronargdefaults = 1
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de solicitar_devolucao nao sao os conhecidos.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de solicitar_devolucao nao e a conhecida (authenticated executa; PUBLIC e anon nao).';
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('devolucao__abrir', 'public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])', '3e5ea9144aca97bd9597e9db0d82e075'),
      ('admin_devolucao_registrar_na_loja', 'public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)', 'fe8f2a9fe9ce48832863dad8d3658a8f')
    ) AS e(nome, assinatura, hash)
  LOOP
    SELECT count(*) INTO v_quantas FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = r.nome;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = to_regprocedure(r.assinatura);
    IF v_quantas > 1 OR (v_quantas = 1 AND v_hash IS DISTINCT FROM r.hash) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: porta inesperada (%).', r.nome;
    END IF;
  END LOOP;

  PERFORM set_config('ikcous.solicitar_devolucao_17160', (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_oid), true);
END $preflight_20261716$;

-- devolucao__abrir: o corpo de solicitar_devolucao (20261698000000) com os desvios por origem. SECURITY INVOKER de proposito:
-- so e' chamada de dentro das duas portas SECURITY DEFINER do mesmo dono; um GRANT por engano nao daria privilegio a ninguem.
CREATE OR REPLACE FUNCTION public.devolucao__abrir(
  p_origem text,
  p_order_id uuid,
  p_itens jsonb,
  p_motivo text,
  p_detalhe text,
  p_resolucao text,
  p_metodo text,
  p_fotos text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_o public.marketplace_orders%ROWTYPE;
  v_pol public.politica_devolucao%ROWTYPE;
  v_hoje date := public.devolucao__hoje();
  v_entregue timestamptz;
  v_entregue_dia date;
  v_dias integer;
  v_opcao text;
  v_modalidade text;
  v_metodos text[];
  v_vicio boolean;
  v_tipo text;
  v_prazo date;
  v_fotos text[] := COALESCE(p_fotos, '{}');
  v_foto text;
  v_item jsonb;
  v_oi public.marketplace_order_items%ROWTYPE;
  v_qtd integer;
  v_ja integer;
  v_valor numeric(12, 2) := 0;
  v_frete numeric(12, 2) := 0;
  v_total_pedido integer;
  v_total_coberto integer;
  v_id uuid := gen_random_uuid();
  v_protocolo text;
  v_tentativa integer := 0;
  -- Achado A: o cupom mora em marketplace_orders.discount, não no item — o
  -- snapshot precisa ratear o desconto, senão o reembolso default devolve o
  -- preço CHEIO de um item pago com desconto.
  v_fator_desconto numeric := 1;
  v_valor_unit numeric(12, 2);
  -- 20261405400000: o MESMO cupom como fração exata (numerador e denominador, nos mesmos limites de v_fator_desconto): o valor da LINHA
  -- sai de uma conta só, arredondada uma vez, e não do preço de uma unidade arredondado e multiplicado depois.
  v_cupom_num numeric := 1;
  v_cupom_den numeric := 1;
  -- 20261698000000: a devolução que leva TODAS as unidades que ainda restam do pedido fecha no que foi pago pelos itens (ver o ajuste abaixo).
  v_fecha_o_pedido boolean;
  v_ajuste numeric(12, 2) := 0;
  v_soma_dos_itens numeric;
BEGIN
  -- 20261716000000: este é o corpo de solicitar_devolucao (20261698000000), movido. Os desvios por p_origem são só os marcados
  -- com "origem:"; a conta do dinheiro é a mesma para as duas portas. Qualquer origem diferente de 'loja' vale como cliente.
  -- origem: quem pode (a dona do pedido, ou o admin atual quando é a loja).
  IF p_origem = 'loja' THEN
    IF public.is_admin_atual() IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
    END IF;
  ELSIF v_uid IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para pedir uma devolução.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR (p_origem IS DISTINCT FROM 'loja' AND v_o.user_id IS DISTINCT FROM v_uid) THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  IF v_o.status IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'A devolução fica disponível depois que o pedido for entregue.' USING ERRCODE = '22023';
  END IF;
  -- Achado B: mesma lista de PERMISSÃO da devolucao_elegibilidade (NULL IN
  -- (...) é NULL, nunca verdadeiro — bloqueio por lista negativa não pegava).
  IF v_o.payment_status IS NULL
     OR v_o.payment_status NOT IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') THEN
    RAISE EXCEPTION 'Este pedido não tem pagamento a devolver.' USING ERRCODE = '22023';
  END IF;
  -- origem: a loja só registra pedido pago direto a ela; o do Mercado Pago fica de fora (o dinheiro volta por lá).
  IF p_origem = 'loja' AND (v_o.payment_method = 'online' OR v_o.gateway_payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Este pedido foi pago pelo app (Mercado Pago). Aqui só dá para registrar devolução de pedido pago direto na loja.'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.devolucoes d WHERE d.order_id = v_o.id
              AND d.status IN ('solicitada', 'aprovada', 'em_transito', 'recebida')) THEN
    RAISE EXCEPTION 'Já existe uma devolução em andamento para este pedido.' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_pol FROM public.devolucao__politica_do_pedido(v_o.created_at);
  v_entregue := public.devolucao__entregue_em(v_o.id);
  IF v_entregue IS NULL THEN
    RAISE EXCEPTION 'Não encontramos a data de entrega deste pedido. Fale com a loja.' USING ERRCODE = '22023';
  END IF;
  -- Achado A: fração do que sobrou do preço depois do cupom (subtotal >
  -- discount, sempre — só protegendo contra subtotal 0/negativo de dado
  -- legado). GREATEST/LEAST prende em [0, 1]: nunca amplia o preço.
  IF v_o.subtotal > 0 THEN
    v_fator_desconto := GREATEST(LEAST((v_o.subtotal - COALESCE(v_o.discount, 0)) / v_o.subtotal, 1), 0);
    v_cupom_num := GREATEST(LEAST(v_o.subtotal - COALESCE(v_o.discount, 0), v_o.subtotal), 0);
    v_cupom_den := v_o.subtotal;
  END IF;
  v_entregue_dia := (v_entregue AT TIME ZONE 'America/Sao_Paulo')::date;
  v_dias := v_hoje - v_entregue_dia;

  -- Tipo decidido pelo motivo e pelo prazo — nunca pelo cliente.
  v_vicio := p_motivo IN ('defeito', 'avariado_no_transporte', 'produto_errado', 'faltando_peca', 'diferente_do_anuncio');
  IF p_motivo IS NULL OR p_motivo NOT IN (
    'tamanho_pequeno', 'tamanho_grande', 'nao_gostei', 'desisti', 'cor_diferente',
    'defeito', 'avariado_no_transporte', 'produto_errado', 'faltando_peca',
    'diferente_do_anuncio', 'outro'
  ) THEN
    RAISE EXCEPTION 'Escolha o motivo da devolução.' USING ERRCODE = '22023';
  END IF;

  IF v_vicio THEN
    IF v_dias > v_pol.prazo_vicio_dias THEN
      RAISE EXCEPTION 'O prazo para reclamar de problema no produto terminou (% dias após a entrega).',
        v_pol.prazo_vicio_dias USING ERRCODE = '22023';
    END IF;
    v_tipo := 'vicio';
    v_prazo := v_entregue_dia + v_pol.prazo_vicio_dias;
  ELSIF v_o.canal = 'online' AND v_dias <= v_pol.prazo_arrependimento_dias THEN
    v_tipo := 'arrependimento';
    v_prazo := v_entregue_dia + v_pol.prazo_arrependimento_dias;
  ELSIF v_pol.aceita_troca AND v_pol.prazo_troca_dias > 0 AND v_dias <= v_pol.prazo_troca_dias THEN
    v_tipo := 'troca';
    v_prazo := v_entregue_dia + v_pol.prazo_troca_dias;
  ELSE
    RAISE EXCEPTION 'O prazo para devolução ou troca deste pedido terminou.' USING ERRCODE = '22023';
  END IF;

  IF p_resolucao IS NULL OR p_resolucao NOT IN ('reembolso', 'troca', 'vale') THEN
    RAISE EXCEPTION 'Escolha como prefere resolver: reembolso, troca ou vale-troca.' USING ERRCODE = '22023';
  END IF;
  IF v_tipo = 'troca' AND p_resolucao = 'reembolso' THEN
    RAISE EXCEPTION 'Fora do prazo de arrependimento a loja aceita troca ou vale-troca.' USING ERRCODE = '22023';
  END IF;
  IF p_resolucao = 'vale' AND NOT v_pol.aceita_vale THEN
    RAISE EXCEPTION 'Esta loja não trabalha com vale-troca.' USING ERRCODE = '22023';
  END IF;
  -- Defeito dá direito à substituição (art. 18); fora dele, troca é política da loja.
  IF p_resolucao = 'troca' AND NOT v_vicio AND NOT v_pol.aceita_troca THEN
    RAISE EXCEPTION 'Esta loja não faz troca por tamanho ou gosto.' USING ERRCODE = '22023';
  END IF;

  v_opcao := v_o.customer_data ->> 'shipping_option_id';
  v_modalidade := public.devolucao__modalidade(v_o.canal, v_opcao);
  v_metodos := public.devolucao__metodos(v_modalidade, v_opcao, v_o.shipping_label_id IS NOT NULL,
                                          v_pol.metodos_locais, v_pol.metodos_nacionais);
  -- origem: na porta da loja a peça já está no balcão (entrega_na_loja), mesmo em pedido que foi despachado.
  IF p_origem = 'loja' THEN
    p_metodo := 'entrega_na_loja';
  ELSIF p_metodo IS NULL OR NOT (p_metodo = ANY (v_metodos)) THEN
    RAISE EXCEPTION 'Escolha uma forma de devolver o produto disponível para este pedido.' USING ERRCODE = '22023';
  END IF;

  -- origem: a porta da loja não leva foto (quem vê a peça é a própria loja).
  IF p_origem = 'loja' THEN
    v_fotos := '{}';
  END IF;
  -- Fotos: só da própria pasta do cliente no bucket privado.
  IF cardinality(v_fotos) > 6 THEN
    RAISE EXCEPTION 'Envie no máximo 6 fotos.' USING ERRCODE = '22023';
  END IF;
  FOREACH v_foto IN ARRAY v_fotos LOOP
    IF v_foto IS NULL
       OR split_part(v_foto, '/', 1) <> v_uid::text
       OR v_foto !~ '^[0-9a-f-]{36}/[A-Za-z0-9._/-]{1,200}$'
       OR v_foto LIKE '%..%' THEN
      RAISE EXCEPTION 'Foto inválida. Envie as fotos de novo.' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF p_origem IS DISTINCT FROM 'loja' AND v_vicio AND v_pol.exige_fotos_vicio AND cardinality(v_fotos) = 0 THEN
    RAISE EXCEPTION 'Envie ao menos uma foto do problema no produto.' USING ERRCODE = '22023';
  END IF;

  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    RAISE EXCEPTION 'Escolha ao menos um item para devolver.' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(p_itens) e) <>
     (SELECT count(DISTINCT e ->> 'order_item_id') FROM jsonb_array_elements(p_itens) e) THEN
    RAISE EXCEPTION 'Item repetido na devolução.' USING ERRCODE = '22023';
  END IF;

  LOOP
    v_protocolo := 'DV' || to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYMMDD') || '-'
                   || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 5));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.devolucoes WHERE protocolo = v_protocolo);
    v_tentativa := v_tentativa + 1;
    IF v_tentativa > 8 THEN
      RAISE EXCEPTION 'Não foi possível gerar o protocolo. Tente de novo.' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  INSERT INTO public.devolucoes (
    id, protocolo, order_id, user_id, tipo, motivo, detalhe, resolucao_desejada,
    modalidade, metodo_retorno, valor_itens, fotos, entregue_em, prazo_ate, politica, origem
  ) VALUES (
    -- origem: o dono é o do pedido (na porta da cliente, a própria sessão, conferida acima); no balcão sem conta é NULO.
    v_id, v_protocolo, v_o.id, v_o.user_id, v_tipo, p_motivo, NULLIF(btrim(COALESCE(p_detalhe, '')), ''),
    p_resolucao, v_modalidade, p_metodo, 0, v_fotos, v_entregue, v_prazo,
    to_jsonb(v_pol) - 'updated_by', CASE WHEN p_origem = 'loja' THEN 'loja' ELSE 'cliente' END
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens) LOOP
    BEGIN
      v_qtd := (v_item ->> 'quantidade')::integer;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Quantidade inválida.' USING ERRCODE = '22023';
    END;
    SELECT * INTO v_oi FROM public.marketplace_order_items
     WHERE id = NULLIF(v_item ->> 'order_item_id', '')::uuid AND order_id = v_o.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item não pertence a este pedido.' USING ERRCODE = '22023';
    END IF;
    SELECT COALESCE(sum(di.quantidade), 0) INTO v_ja
      FROM public.devolucao_itens di JOIN public.devolucoes d ON d.id = di.devolucao_id
     WHERE di.order_item_id = v_oi.id AND d.id <> v_id
       AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')
       -- 20261399992000: o item que a lojista marcou "Não veio" não conta como já devolvido.
       AND di.condicao IS DISTINCT FROM 'ausente';
    IF v_qtd IS NULL OR v_qtd < 1 OR v_qtd > v_oi.quantity - v_ja THEN
      RAISE EXCEPTION 'Quantidade indisponível para devolução do item %.', COALESCE(v_oi.product_name, '')
        USING ERRCODE = '22023';
    END IF;

    -- 20261684000000: a categoria sem troca vale pela data da compra. Recusa só se o produto estava numa categoria sem
    -- troca no dia do pedido (pela lista daquele dia) E está numa categoria sem troca hoje (pela lista de hoje).
    IF v_tipo = 'troca' AND public.devolucao__produto_sem_troca(v_oi.product_id, v_o.created_at) THEN
      RAISE EXCEPTION 'O produto % não aceita troca pela política da loja.', COALESCE(v_oi.product_name, '')
        USING ERRCODE = '22023';
    END IF;

    -- Achado A: snapshot rateado pelo cupom, não o preço cheio do item.
    v_valor_unit := round(v_oi.price * v_fator_desconto, 2);
    INSERT INTO public.devolucao_itens (
      devolucao_id, order_item_id, product_id, variant_id, product_name, image_url, quantidade, valor_unitario
    ) VALUES (
      v_id, v_oi.id, v_oi.product_id, v_oi.variant_id, v_oi.product_name, v_oi.image_url, v_qtd, v_valor_unit
    );
    -- 20261405400000: o valor desta devolução para a linha é o proporcional ACUMULADO depois dela menos o de antes (v_ja = o que as outras
    -- devoluções que valem já levaram): a soma de todas as devoluções da linha, juntas ou separadas, fecha o total da linha com o cupom,
    -- sem perder o centavo que o arredondamento por unidade perdia. Sem cupom (fração 1/1) é preço x quantidade, igual a antes.
    v_valor := v_valor
      + round(v_oi.price * v_cupom_num * (v_ja + v_qtd) / v_cupom_den, 2)
      - round(v_oi.price * v_cupom_num * v_ja / v_cupom_den, 2);
  END LOOP;

  -- 20261698000000: o rateio do cupom é por LINHA, cada uma arredondada uma vez, e a soma das linhas pode ficar um centavo (ou poucos)
  -- longe do que o pedido cobrou pelos itens: devolver o pedido INTEIRO devolvia R$ 159,69 de R$ 159,70 pagos. Quando esta devolução leva
  -- TODAS as unidades que ainda restam de TODAS as linhas (as outras devoluções que valem, mais esta, cobrem o pedido; o que a lojista
  -- marcou "Não veio" não conta, igual a v_ja lá em cima), a diferença entre o pago pelos itens depois do cupom (v_cupom_num) e a soma das
  -- linhas inteiras (a mesma conta do laço, com a quantidade toda) entra no valor, e a soma de todas as devoluções do pedido fecha no total.
  -- Só fecha quando os itens somam o subtotal do pedido (dado que não bate fica como era). Devolução parcial não passa por aqui.
  SELECT NOT EXISTS (
           SELECT 1 FROM public.marketplace_order_items oi
            WHERE oi.order_id = v_o.id
              AND oi.quantity > COALESCE((
                    SELECT sum(di.quantidade)
                      FROM public.devolucao_itens di JOIN public.devolucoes d ON d.id = di.devolucao_id
                     WHERE di.order_item_id = oi.id
                       AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')
                       AND di.condicao IS DISTINCT FROM 'ausente'), 0)
         )
    INTO v_fecha_o_pedido;
  IF v_fecha_o_pedido AND v_o.subtotal > 0 THEN
    SELECT round(v_cupom_num, 2) - COALESCE(sum(round(oi.price * v_cupom_num * oi.quantity / v_cupom_den, 2)), 0),
           COALESCE(sum(oi.price * oi.quantity), 0)
      INTO v_ajuste, v_soma_dos_itens
      FROM public.marketplace_order_items oi
     WHERE oi.order_id = v_o.id;
    IF round(v_soma_dos_itens, 2) = round(v_o.subtotal, 2) THEN
      v_valor := GREATEST(v_valor + v_ajuste, 0);
    END IF;
  END IF;

  -- Trava de arredondamento (achado A): a soma dos itens desta devolução
  -- nunca passa do que o pedido cobrou pelos itens depois do cupom — mesmo
  -- que o rateio por unidade, arredondado, feche um centavo acima.
  v_valor := LEAST(v_valor, GREATEST(round(v_o.subtotal - COALESCE(v_o.discount, 0), 2), 0));

  -- Arrependimento/defeito devolvem também o frete de ida quando o pedido
  -- volta inteiro (CDC art. 49, parágrafo único: "a qualquer título").
  IF v_tipo IN ('arrependimento', 'vicio') THEN
    SELECT COALESCE(sum(oi.quantity), 0) INTO v_total_pedido
      FROM public.marketplace_order_items oi WHERE oi.order_id = v_o.id;
    SELECT COALESCE(sum(di.quantidade), 0) INTO v_total_coberto
      FROM public.devolucao_itens di JOIN public.devolucoes d ON d.id = di.devolucao_id
     WHERE d.order_id = v_o.id
       -- 20261658000000: para o frete de ida só conta o que devolveu DINHEIRO: esta devolução e as anteriores concluídas com
       -- reembolso. Troca e vale-troca não devolvem o dinheiro da peça, então não fazem o pedido "voltar inteiro". NÃO unificar
       -- com v_ja (acima): para a QUANTIDADE que ainda pode ser devolvida a troca conta, porque a peça trocada já saiu do pedido.
       AND (d.id = v_id OR (d.status = 'concluida' AND d.resolucao_final = 'reembolso'))
       -- 20261399992000: o frete de ida só volta quando o pedido volta INTEIRO; o que "Não veio" não voltou.
       AND di.condicao IS DISTINCT FROM 'ausente';
    IF v_total_coberto >= v_total_pedido THEN
      v_frete := COALESCE(v_o.shipping, 0);
    END IF;
  END IF;

  UPDATE public.devolucoes SET valor_itens = v_valor, valor_frete_ida = v_frete WHERE id = v_id;
  -- origem: o histórico diz quem registrou.
  PERFORM public.devolucao__registrar_evento(v_id, NULL, 'solicitada',
    CASE WHEN p_origem = 'loja' THEN 'loja' ELSE 'cliente' END, NULL);

  RETURN jsonb_build_object('id', v_id, 'protocolo', v_protocolo, 'tipo', v_tipo, 'status', 'solicitada');
END;
$$;

REVOKE ALL ON FUNCTION public.devolucao__abrir(text, uuid, jsonb, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated, service_role;

-- solicitar_devolucao: mesma assinatura, atributos, dono e ACL; so o corpo vira a chamada.
CREATE OR REPLACE FUNCTION public.solicitar_devolucao(
  p_order_id uuid,
  p_itens jsonb,
  p_motivo text,
  p_detalhe text,
  p_resolucao text,
  p_metodo text,
  p_fotos text[] DEFAULT '{}'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- 20261716000000: o corpo (conta do dinheiro inclusive) mora em devolucao__abrir, a mesma para a cliente e para a loja.
  RETURN public.devolucao__abrir('cliente', p_order_id, p_itens, p_motivo, p_detalhe, p_resolucao, p_metodo, p_fotos);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_devolucao_registrar_na_loja(
  p_order_id uuid,
  p_itens jsonb,
  p_motivo text,
  p_detalhe text,
  p_resolucao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $registrar_na_loja$
DECLARE
  v_r jsonb;
  v_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui.
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  -- A devolução nasce pela mesma conta da cliente (origem 'loja') e segue pelas portas que já existem, na mesma transação:
  -- qualquer recusa no caminho desfaz tudo.
  v_r := public.devolucao__abrir('loja', p_order_id, p_itens, p_motivo, p_detalhe, p_resolucao, 'entrega_na_loja', '{}'::text[]);
  v_id := (v_r ->> 'id')::uuid;
  PERFORM public.admin_devolucao_decidir(v_id, true);
  PERFORM public.admin_devolucao_registrar(v_id, 'recebida');

  RETURN v_r || jsonb_build_object('status', 'recebida');
END;
$registrar_na_loja$;

REVOKE ALL ON FUNCTION public.admin_devolucao_registrar_na_loja(uuid, jsonb, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_registrar_na_loja(uuid, jsonb, text, text, text) TO authenticated;

DO $conferencia_20261716$
DECLARE
  r record;
  v_oid oid;
  v_dono oid;
  v_abrir oid := to_regprocedure('public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])');
  v_solic oid := to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])');
  v_loja oid := to_regprocedure('public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)');
BEGIN
  FOR r IN
    SELECT * FROM (VALUES (v_abrir, '3e5ea9144aca97bd9597e9db0d82e075'), (v_solic, '5d2bf472c263e66721da6d1078a26899'), (v_loja, 'fe8f2a9fe9ce48832863dad8d3658a8f')) AS e(oid, hash)
  LOOP
    IF r.oid IS NULL OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = r.oid) IS DISTINCT FROM r.hash THEN
      RAISE EXCEPTION 'conferencia 20261716: corpo vivo diferente do desta migration (%)', r.oid::regprocedure;
    END IF;
  END LOOP;
  IF (SELECT (to_jsonb(p) - 'prosrc') FROM pg_proc p WHERE p.oid = v_solic)
       IS DISTINCT FROM current_setting('ikcous.solicitar_devolucao_17160')::jsonb THEN
    RAISE EXCEPTION 'conferencia 20261716: OID, dono, ACL ou atributo de solicitar_devolucao mudou';
  END IF;
  FOREACH v_oid IN ARRAY ARRAY[v_abrir] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc p
                 CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
                WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
       OR has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261716: devolucao__abrir ficou alcancavel pela API';
    END IF;
  END LOOP;
  -- As duas portas rodam como o dono delas: ele precisa executar o corpo comum.
  FOREACH v_oid IN ARRAY ARRAY[v_solic, v_loja] LOOP
    SELECT proowner INTO v_dono FROM pg_proc WHERE oid = v_oid;
    IF NOT has_function_privilege(v_dono, v_abrir, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261716: o dono de % nao executa devolucao__abrir', v_oid::regprocedure;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_loja AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_loja, 'EXECUTE')
     OR has_function_privilege('service_role', v_loja, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_loja, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261716: ACL da porta da loja nao e a desta migration';
  END IF;
END $conferencia_20261716$;

NOTIFY pgrst, 'reload schema';
