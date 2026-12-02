-- ============================================================================
-- Migration 20261698000000 - a devolucao inteira devolve o que foi pago
-- (DINHEIRO; ADITIVA: um CREATE OR REPLACE de funcao, nenhum dado lido nem reescrito)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- O banco reparte o cupom por LINHA do pedido, arredondando cada linha uma vez (20261405400000), e a soma das linhas pode ficar um centavo
-- abaixo do que o pedido cobrou pelos itens (a propria 20261405400000 admite o resto no cabecalho). Cliente que compra 3 camisetas de R$ 59,90
-- em 3 linhas com cupom de R$ 20,00 paga R$ 159,70; cada linha vale R$ 53,23 e a devolucao do pedido INTEIRO grava R$ 159,69. Outro caso:
-- 3 linhas de R$ 10,00 com cupom de R$ 2,00 pagam R$ 28,00 e a devolucao inteira grava R$ 27,99. Medido num Postgres 17: 159,69 de 159,70 e
-- 27,99 de 28,00; com UMA linha (3 x R$ 50,00) fecha. Consequencia: a lojista confirma o valor que a ficha ja traz preenchido (R$ 159,69), o
-- Mercado Pago devolve R$ 159,69, o pedido fica 'pago' com R$ 0,01 de saldo (concluir_estorno so vira 'estornado' quando o devolvido alcanca
-- o total) e o CRM continua contando a venda inteira de um pedido que voltou todo. A cliente recebe R$ 0,01 a menos do que pagou.
--
-- 2. A REGRA NOVA, SO ISTO (solicitar_devolucao)
--
--   * Depois do laco que soma o valor de cada linha e antes da trava de arredondamento, a funcao confere se ESTA devolucao leva todas as
--     unidades que ainda restam de TODAS as linhas do pedido: para cada linha, quantidade <= soma das unidades das devolucoes que valem
--     (nao recusada, cancelada nem reprovada; o item que a lojista marcou "Nao veio" nao conta: o mesmo criterio de v_ja) incluindo esta.
--   * Se leva, o valor ganha a diferenca entre o que o pedido cobrou pelos itens depois do cupom (v_cupom_num, a fracao exata que o laco ja
--     usa) e a soma das linhas INTEIRAS (a mesma conta do laco, com a quantidade toda, arredondada uma vez por linha). Como as devolucoes
--     de uma linha telescopam (acumulado depois menos acumulado antes), a soma de todas as devolucoes do pedido passa a fechar no total.
--     A diferenca fica em quem completa o pedido (a ultima devolucao), seja ele devolvido de uma vez ou em partes.
--   * So fecha quando os itens somam o subtotal do pedido (round(sum(price x quantity), 2) = round(subtotal, 2)); dado que nao bate
--     (legado) fica como era. Sem cupom a diferenca e zero: nada muda. Cupom maior que o subtotal: a fracao e zero e a diferenca tambem.
--   * Devolucao PARCIAL (falta alguma unidade de alguma linha) nao entra: fica com o proporcional de cada linha, sem fechar o centavo.
--   * A trava LEAST que ja existe (nunca passar do subtotal menos o desconto) continua DEPOIS e nao muda.
--   * O ajuste entra UMA vez so: a funcao recusa nova devolucao do pedido enquanto outra esta em andamento (solicitada a recebida), e a ja
--     concluida so sai da conta se foi recusada, cancelada ou reprovada. Se um dia duas puderem andar juntas no mesmo pedido, o ajuste poderia
--     contar em dobro no valor_itens (nunca no dinheiro: o reembolso segue limitado ao saldo do pedido).
--
-- 3. O QUE NAO MUDA (de proposito)
--
--   * Assinatura, retorno jsonb, VOLATILE, SECURITY DEFINER, search_path, dono, ACL (authenticated executa, anon e PUBLIC nao) e o COMMENT;
--     o preco por unidade gravado em devolucao_itens.valor_unitario (quem le quantidade x valor_unitario continua vendo o mesmo); o frete
--     de ida (conta propria, mais abaixo); as validacoes, os erros e as mensagens. O painel ja usa o valor_itens do SERVIDOR (e reparte pelo
--     maior resto), entao nenhum codigo do app muda. O reembolso real continua limitado ao saldo do pedido em admin_devolucao_concluir
--     (LEAST(valor_itens + frete, saldo)): o ajuste nunca consegue pagar a mais do que foi cobrado.
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha e escrita nem reescrita aqui: so o corpo de UMA funcao muda. Devolucao ja pedida (qualquer estado) mantem o valor_itens que
-- gravou (so e escrito na solicitacao). Pedido que ja ficou 'pago' com R$ 0,01 de saldo NAO e consertado por esta migration: a regra vale
-- da PROXIMA solicitacao em diante. Estado ja existente, fora do escopo: a lojista pode digitar o valor certo na conclusao.
--
-- 5. PRE-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de replace(prosrc, E'\r', '')) nao for o da 20261684000000 (c7909c6b766ba20c6ed681d46072e8c8) nem o desta (2419b89c75e56b081d99c5ed943a8aef); se houver
-- sobrecarga; se atributos ou ACL nao forem os conhecidos. Fotografa o registro de pg_proc (menos o texto) e a conferencia final exige que
-- seja igual.
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita o corpo desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado, entao rodar duas vezes e inofensivo.
-- Sem BEGIN/COMMIT de nivel superior (regra da casa, AGENTS.md: o aplicador - scripts/db-apply.cjs ou o workflow aplicar-migrations - abre
-- a transacao inteira); pre-voo, troca de corpo e conferencia caem juntos ou nao caem. Duas solicitacoes ao mesmo tempo no mesmo pedido se
-- enfileiram no FOR UPDATE do pedido que a funcao ja faz no inicio, entao a conta de cobertura le sempre o estado ja gravado. Aditiva e sem DROP.
--
-- 7. ORDEM E ROLLBACK
--
-- Depois da 20261684000000 (o pre-voo recusa outro corpo). So banco; o front nao depende dela. ROLLBACK MANUAL:
-- rollback-manual-20261698000000_a_devolucao_inteira_devolve_o_que_foi_pago.sql devolve o corpo da
-- 20261684000000 byte a byte; ele vem ANTES de qualquer rollback da 20261684000000 (o dela so aceita o corpo dela). Devolucao que ja
-- gravou o centavo a mais continua como esta (o rollback nao toca em dado).
--
-- 8. FICHA DE VERIFICACAO
--
--   248b (ANTES): o corpo vivo e o da 20261684000000; 248a (DEPOIS): o corpo vivo e o desta.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])');
--      -- esperado depois: 2419b89c75e56b081d99c5ed943a8aef.
--   2. proacl, prosecdef e proconfig iguais antes e depois.
--   PROVA VIVA: tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261698$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  v_oid := to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[]) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'solicitar_devolucao') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: solicitar_devolucao tem sobrecarga em public - meca a loja e revise antes de aplicar.';
  END IF;

  -- Corpo identificado pelo CONTEUDO (md5 de replace(prosrc, E'\r', '')): o da 20261684000000 (aplica) ou o desta migration (reaplicar e no-op).
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos
    FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN ('c7909c6b766ba20c6ed681d46072e8c8', '2419b89c75e56b081d99c5ed943a8aef') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de solicitar_devolucao (hash %) nao e o da 20261684000000 nem o da 20261698000000 - capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
  END IF;

  -- Atributos que o CREATE OR REPLACE reescreve: tem de ser os de sempre.
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND NOT p.proisstrict
          AND NOT p.proretset
          AND p.prorettype = 'jsonb'::regtype
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND p.provolatile = 'v'
          AND p.pronargs = 7
          AND p.pronargdefaults = 1
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de solicitar_devolucao (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou retorno) nao sao os conhecidos - meca a loja e revise.';
  END IF;

  -- ACL: quem esta logado executa (authenticated), nenhum PUBLIC nem anon.
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de solicitar_devolucao nao e a conhecida (authenticated executa; PUBLIC e anon nao) - meca a loja e revise.';
  END IF;

  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.solicitar_devolucao16980_atributos', v_atributos::text, true);
END $preflight_20261698$;

-- solicitar_devolucao: o corpo vigente da 20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql, com a devolucao que leva todas as
-- unidades que restam do pedido fechando no que foi pago pelos itens.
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
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Entre na sua conta para pedir uma devolução.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR v_o.user_id IS DISTINCT FROM v_uid THEN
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
  IF p_metodo IS NULL OR NOT (p_metodo = ANY (v_metodos)) THEN
    RAISE EXCEPTION 'Escolha uma forma de devolver o produto disponível para este pedido.' USING ERRCODE = '22023';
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
  IF v_vicio AND v_pol.exige_fotos_vicio AND cardinality(v_fotos) = 0 THEN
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
    modalidade, metodo_retorno, valor_itens, fotos, entregue_em, prazo_ate, politica
  ) VALUES (
    v_id, v_protocolo, v_o.id, v_uid, v_tipo, p_motivo, NULLIF(btrim(COALESCE(p_detalhe, '')), ''),
    p_resolucao, v_modalidade, p_metodo, 0, v_fotos, v_entregue, v_prazo,
    to_jsonb(v_pol) - 'updated_by'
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
  PERFORM public.devolucao__registrar_evento(v_id, NULL, 'solicitada', 'cliente', NULL);

  RETURN jsonb_build_object('id', v_id, 'protocolo', v_protocolo, 'tipo', v_tipo, 'status', 'solicitada');
END;
$$;

-- CONFERENCIA no instante do apply: aborta se o corpo vivo nao e o desta migration, se algum atributo mudou, ou se a ACL abriu.
DO $conferencia_20261698$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'conferencia 20261698: solicitar_devolucao sumiu';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'solicitar_devolucao') <> 1 THEN
    RAISE EXCEPTION 'conferencia 20261698: solicitar_devolucao ficou com sobrecarga';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '2419b89c75e56b081d99c5ed943a8aef' THEN
    RAISE EXCEPTION 'conferencia 20261698: corpo vivo de solicitar_devolucao (hash %) nao e o desta migration', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.solicitar_devolucao16980_atributos')::jsonb
     ) THEN
    RAISE EXCEPTION 'conferencia 20261698: atributos de solicitar_devolucao mudaram (so o texto podia mudar)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261698: a ACL de solicitar_devolucao mudou (authenticated executa; PUBLIC e anon nao)';
  END IF;
END $conferencia_20261698$;
