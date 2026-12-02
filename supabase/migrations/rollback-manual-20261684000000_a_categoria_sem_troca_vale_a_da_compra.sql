-- Rollback manual da 20261684000000: devolve solicitar_devolucao e
-- renomear_categoria aos corpos da 20261676000000 (byte a byte) e PARA de
-- gravar: tira o gatilho tr_produto_historico_de_categoria, a função dele e a
-- função interna devolucao__produto_sem_troca. Contratos, donos e grants das
-- duas RPCs ficam.
-- DADOS: public.produto_historico_categoria FICA, com as linhas, selada (RLS
-- ligada, nenhuma política, nenhum grant). Apagá-la é o
-- rollback-manual-destrutivo-20261684000000 (só depois deste, com confirmação,
-- e com cópia antes: não há PITR). Reaplicar a 20261684000000 depois deste
-- rollback é seguro: quem mudou de categoria no intervalo ganha a categoria de
-- hoje com a hora do novo apply (a mudança do intervalo em si não fica).
-- LOCK: o DROP TRIGGER pega ACCESS EXCLUSIVE em produtos até o COMMIT; o
-- lock_timeout de 5s faz falhar em vez de enfileirar a loja. Repetir recusa
-- (o pré-voo exige o corpo desta). A transação e o ledger são do aplicador.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261684000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_atributos jsonb := '{}'::jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', '9a86881fe8aebc93e6373e278f2b528b', 'c7909c6b766ba20c6ed681d46072e8c8'),
    ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'e2cc9517f780b372243ccefe4474ed79', 'cf1279acf3354bfa8019d1bfbbc3547c')
  ) AS esperado(nome, assinatura, anterior, nova)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_oid;
    IF v_hash IS DISTINCT FROM r.nova OR NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
       WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prokind = 'f'
         AND p.prosecdef AND NOT p.proisstrict AND NOT p.proretset AND p.prorettype = 'jsonb'::regtype
         AND p.proconfig = ARRAY['search_path=public']::text[]
         AND p.provolatile = 'v'
         AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = r.nome) = 1
         AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT EXISTS (
           SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
            WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE'
         )
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: assinatura, corpo ou atributos inesperados em % (md5 %).', r.assinatura, v_hash;
    END IF;
    v_atributos := v_atributos || jsonb_build_object(r.nome, (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid));
  END LOOP;
  PERFORM set_config('ikcous.categoria_da_compra_atributos', v_atributos::text, true);
END $preflight_20261684000000$;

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
  v_categoria text;
  -- Achado A: o cupom mora em marketplace_orders.discount, não no item — o
  -- snapshot precisa ratear o desconto, senão o reembolso default devolve o
  -- preço CHEIO de um item pago com desconto.
  v_fator_desconto numeric := 1;
  v_valor_unit numeric(12, 2);
  -- 20261405400000: o MESMO cupom como fração exata (numerador e denominador, nos mesmos limites de v_fator_desconto): o valor da LINHA
  -- sai de uma conta só, arredondada uma vez, e não do preço de uma unidade arredondado e multiplicado depois.
  v_cupom_num numeric := 1;
  v_cupom_den numeric := 1;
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

    IF v_tipo = 'troca' AND cardinality(v_pol.categorias_sem_troca) > 0 THEN
      SELECT p.categoria INTO v_categoria FROM public.produtos p WHERE p.id = v_oi.product_id;
      IF v_categoria IS NOT NULL AND lower(v_categoria) = ANY (
           SELECT lower(c) FROM unnest(v_pol.categorias_sem_troca) c) THEN
        RAISE EXCEPTION 'O produto % não aceita troca pela política da loja.', COALESCE(v_oi.product_name, '')
          USING ERRCODE = '22023';
      END IF;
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

CREATE OR REPLACE FUNCTION public.renomear_categoria(p_id uuid, p_novo_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_cat public.categorias%ROWTYPE;
  v_novo text;
  v_slug text;
  v_antigo text;
  v_existente text;
  v_n integer;
  v_produtos integer := 0;
  v_banners integer := 0;
  v_regra integer := 0;
  v_lista text[];
  v_nova_lista text[];
  r record;
  v_partes text[];
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui.
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  IF p_id IS NULL THEN
    RAISE EXCEPTION 'Categoria inválida.' USING ERRCODE = '22023';
  END IF;

  -- O nome como a lojista o vê: sem espaço nas pontas e com um espaço só entre as palavras.
  v_novo := regexp_replace(
              regexp_replace(COALESCE(p_novo_nome, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'),
              '[[:space:]]+', ' ', 'g');
  IF v_novo = '' THEN
    RAISE EXCEPTION 'Escreva o novo nome da categoria.' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_novo) > 80 THEN
    RAISE EXCEPTION 'O nome da categoria pode ter no máximo 80 letras.' USING ERRCODE = '22023';
  END IF;
  v_slug := public.categoria__slug(v_novo);
  IF v_slug = '' THEN
    RAISE EXCEPTION 'O nome da categoria precisa ter pelo menos uma letra ou um número.' USING ERRCODE = '22023';
  END IF;
  -- "Todas" é o filtro que a vitrine mostra antes de todas as categorias (e "all" é o valor dele no painel): uma
  -- categoria com esse nome colidiria com ele e não conseguiria ser filtrada.
  IF public.categoria__chave(v_novo) IN ('todas', 'all') THEN
    RAISE EXCEPTION 'O nome "%" já é do filtro que mostra todos os produtos da loja. Escolha outro nome.', v_novo
      USING ERRCODE = '22023';
  END IF;

  -- Uma gestão de categoria por vez (renomear e apagar não se atropelam).
  PERFORM pg_advisory_xact_lock(hashtext('categorias:gestao'));

  SELECT * INTO v_cat FROM public.categorias WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Categoria não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  v_antigo := v_cat.nome;

  IF v_antigo = v_novo THEN
    RETURN jsonb_build_object(
      'id', p_id, 'nome_antigo', v_antigo, 'nome', v_antigo, 'slug', v_cat.slug, 'mudou', false,
      'produtos', 0, 'banners', 0, 'regra_devolucao', 0);
  END IF;

  -- Nome repetido: sem diferenciar maiúscula, acento nem pontuação (a regra do slug) e, por segurança, também a
  -- chave da vitrine. Só OUTRAS categorias contam: "brinquedo" -> "Brinquedo" é a mesma linha e pode.
  SELECT o.nome INTO v_existente
    FROM public.categorias o
   WHERE o.id <> p_id
     AND (public.categoria__slug(o.nome) = v_slug
          OR o.slug = v_slug
          OR public.categoria__chave(o.nome) = public.categoria__chave(v_novo))
   ORDER BY o.nome
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Já existe uma categoria chamada "%". Escolha outro nome.', v_existente
      USING ERRCODE = '23505';
  END IF;

  -- Outra linha quase igual à ANTIGA (só maiúscula/espaço): a troca não saberia de qual das duas é cada produto.
  SELECT o.nome INTO v_existente
    FROM public.categorias o
   WHERE o.id <> p_id AND public.categoria__chave(o.nome) = public.categoria__chave(v_antigo)
   ORDER BY o.nome
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Existe outra categoria com quase o mesmo nome ("%"). Mude os produtos de uma para a outra e apague a repetida antes de renomear.', v_existente
      USING ERRCODE = '55006';
  END IF;

  -- O nome NOVO não pode já ser o de outra coisa que a regra de devolução enxerga, senão os produtos desta categoria
  -- passariam a casar com a lista (ou os de lá com eles) sem a lojista ver. Compara pela chave da vitrine, que também
  -- cobre a comparação exata da regra de devolução (texto igual sem diferenciar caixa é igual também pela chave).
  -- A lista é lida já travada (a mesma trava que a troca do item usa mais abaixo).
  PERFORM 1 FROM public.politica_devolucao d WHERE d.id = 1 FOR UPDATE;

  -- (1) um item solto da lista de devolução (fora os que SÃO esta categoria, que vão ser trocados)
  SELECT e.item INTO v_existente
    FROM public.politica_devolucao d
   CROSS JOIN LATERAL unnest(d.categorias_sem_troca) AS e(item)
   WHERE d.id = 1
     AND NOT public.categoria__mesma(e.item, v_antigo, false)
     AND public.categoria__chave(e.item) = public.categoria__chave(v_novo)
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'O nome "%" já está na lista de produtos que não aceitam troca da política de devolução. Renomear faria os produtos desta categoria deixarem de aceitar troca. Tire "%" dessa lista ou escolha outro nome.', v_novo, v_existente
      USING ERRCODE = '23505';
  END IF;

  -- (2) produtos que NÃO são desta categoria mas já têm o nome novo (órfãos: sem linha em categorias), pausados e
  -- excluídos também
  SELECT p.categoria INTO v_existente
    FROM public.produtos p
   WHERE NOT public.categoria__mesma(p.categoria, v_antigo, false)
     AND public.categoria__chave(p.categoria) = public.categoria__chave(v_novo)
   ORDER BY p.categoria
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Já existem produtos com a categoria "%" que não são desta categoria. Renomear os misturaria e poderia mudar a regra de troca deles. Mude esses produtos de categoria ou escolha outro nome.', v_existente
      USING ERRCODE = '23505';
  END IF;

  -- (a) a própria linha
  BEGIN
    UPDATE public.categorias SET nome = v_novo, slug = v_slug WHERE id = p_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'Já existe uma categoria com esse nome. Escolha outro nome.' USING ERRCODE = '23505';
  END;

  -- (b) os produtos. O espaço que o produto já trazia nas pontas FICA: a regra de devolução compara lower() sem tirar
  -- espaço, e um produto " Brinquedo" não casa com o item "Brinquedo" da lista. Trocar o texto inteiro por "Jogos"
  -- o faria casar com o item (já trocado para "Jogos") e a lojista, sem ver, passaria a negar a troca dele.
  UPDATE public.produtos
     SET categoria = substring(categoria from '^[[:space:]]*')
                     || v_novo
                     || substring(regexp_replace(categoria, '^[[:space:]]+', '') from '[[:space:]]*$')
   WHERE public.categoria__mesma(categoria, v_antigo, false);
  GET DIAGNOSTICS v_produtos = ROW_COUNT;

  -- (c) os links de banner que abrem a categoria (nos dois formatos), preservando os outros parâmetros do link
  FOR r IN
    SELECT b.id, b.link
      FROM public.banners b
     WHERE b.link ~ '^/\?category='
     ORDER BY b.id
       FOR UPDATE
  LOOP
    IF public.categoria__mesma(public.categoria__nome_do_link(r.link), v_antigo, false) THEN
      v_partes := public.categoria__partes_do_link(r.link);
      UPDATE public.banners
         SET link = '/?category=' || public.categoria__url_codifica(v_novo)
                    || CASE WHEN v_partes[2] <> '' THEN '&' || v_partes[2] ELSE '' END
       WHERE id = r.id;
      v_banners := v_banners + 1;
    END IF;
  END LOOP;

  -- Renomear não muda a regra: atualiza também o nome em TODAS as versões,
  -- sob a mesma trava da linha vigente. Mantém o mesmo casamento por nome,
  -- os espaços nas pontas, a ordem e a deduplicação usada na lista vigente.
  UPDATE public.politica_devolucao_versoes h
     SET categorias_sem_troca = (
       WITH n AS (
         SELECT e.ord,
                public.categoria__mesma(e.item, v_antigo, false) AS trocado,
                CASE WHEN public.categoria__mesma(e.item, v_antigo, false)
                     THEN substring(e.item from '^[[:space:]]*')
                          || v_novo
                          || substring(regexp_replace(e.item, '^[[:space:]]+', '') from '[[:space:]]*$')
                     ELSE e.item
                END AS x
           FROM unnest(h.categorias_sem_troca) WITH ORDINALITY AS e(item, ord)
       ), q AS (
         SELECT n.x, n.ord,
                row_number() OVER (PARTITION BY n.x ORDER BY n.ord) AS rn,
                EXISTS (SELECT 1 FROM n AS t WHERE t.trocado AND t.x = n.x) AS e_texto_novo
           FROM n
       )
       SELECT COALESCE(array_agg(q.x ORDER BY q.ord), ARRAY[]::text[])
         FROM q WHERE NOT (q.e_texto_novo AND q.rn > 1)
     )
   WHERE EXISTS (
     SELECT 1 FROM unnest(h.categorias_sem_troca) AS e(item)
      WHERE public.categoria__mesma(e.item, v_antigo, false)
   );

  -- (d) a lista "sem troca por gosto" da política de devolução. Só o item que É a categoria troca de texto (com o
  -- espaço das pontas que ele já tinha, pelo mesmo motivo do produto); os outros ficam como estão, na mesma ordem e
  -- com as repetições que tinham. Única exceção: o texto novo (o mesmo nome em mais de um item trocado, ou já escrito
  -- ao lado) não se repete; vale o primeiro.
  SELECT d.categorias_sem_troca INTO v_lista FROM public.politica_devolucao d WHERE d.id = 1 FOR UPDATE;
  IF FOUND AND v_lista IS NOT NULL THEN
    SELECT count(*)::integer INTO v_n
      FROM unnest(v_lista) AS e(item)
     WHERE public.categoria__mesma(e.item, v_antigo, false);
    IF v_n > 0 THEN
      SELECT COALESCE(array_agg(q.x ORDER BY q.ord), ARRAY[]::text[]) INTO v_nova_lista
        FROM (
          WITH n AS (
            SELECT e.ord,
                   public.categoria__mesma(e.item, v_antigo, false) AS trocado,
                   CASE WHEN public.categoria__mesma(e.item, v_antigo, false)
                        THEN substring(e.item from '^[[:space:]]*')
                             || v_novo
                             || substring(regexp_replace(e.item, '^[[:space:]]+', '') from '[[:space:]]*$')
                        ELSE e.item
                   END AS x
              FROM unnest(v_lista) WITH ORDINALITY AS e(item, ord)
          )
          SELECT n.x, n.ord,
                 row_number() OVER (PARTITION BY n.x ORDER BY n.ord) AS rn,
                 EXISTS (SELECT 1 FROM n AS t WHERE t.trocado AND t.x = n.x) AS e_texto_novo
            FROM n
        ) q
       WHERE NOT (q.e_texto_novo AND q.rn > 1);
      UPDATE public.politica_devolucao
         SET categorias_sem_troca = v_nova_lista,
             updated_at = now(),
             updated_by = auth.uid()
       WHERE id = 1;
      v_regra := v_n;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', p_id,
    'nome_antigo', v_antigo,
    'nome', v_novo,
    'slug', v_slug,
    'mudou', true,
    'produtos', v_produtos,
    'banners', v_banners,
    'regra_devolucao', v_regra
  );
END;
$$;

-- Primeiro o gatilho (depende da função dele), depois as funções. Sem CASCADE:
-- dependente que escapou faz o Postgres recusar em vez de apagar junto.
DROP TRIGGER IF EXISTS tr_produto_historico_de_categoria ON public.produtos;
DROP FUNCTION IF EXISTS public.registrar_historico_de_categoria();
DROP FUNCTION IF EXISTS public.devolucao__produto_sem_troca(uuid, timestamptz);

DO $posvoo_20261684000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', '9a86881fe8aebc93e6373e278f2b528b'),
    ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'e2cc9517f780b372243ccefe4474ed79')
  ) AS esperado(nome, assinatura, hash)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(p.prosrc, chr(13), '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos FROM pg_proc p WHERE p.oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash
       OR v_atributos IS DISTINCT FROM (current_setting('ikcous.categoria_da_compra_atributos')::jsonb -> r.nome) THEN
      RAISE EXCEPTION 'POSVOO_20261684000000: corpo ou atributos divergentes em %.', r.assinatura;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
               AND proname IN ('devolucao__produto_sem_troca', 'registrar_historico_de_categoria'))
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.produtos'::regclass
                  AND tgname = 'tr_produto_historico_de_categoria' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: sobrou função ou gatilho do histórico de categoria.';
  END IF;
END $posvoo_20261684000000$;
