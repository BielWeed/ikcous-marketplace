-- 20261684000000 — a categoria "sem troca" vale pela data da COMPRA.
-- Até aqui a troca por gosto olhava a categoria em que o produto está HOJE:
-- mover a Blusa para "Promoção" depois da compra tirava a troca que a regra da
-- compra permitia. Agora a recusa exige as duas coisas (a mais favorável à
-- compradora, LOTE-689): o produto estava numa categoria sem troca na data do
-- pedido (pela lista daquela data) E está numa categoria sem troca hoje (pela
-- lista de hoje). A mensagem de recusa não muda.
--
-- O que entra: o histórico privado produto_historico_categoria (no molde do
-- histórico de preço da 20261386000000, mas sem leitura para ninguém de
-- aplicação: nenhuma tela lê), o gatilho que grava SÓ quando a categoria muda,
-- e a função interna devolucao__produto_sem_troca. Muda o corpo de
-- solicitar_devolucao (só o bloco da categoria) e o de renomear_categoria
-- (renomeia também no histórico, como já faz nas versões da política).
-- Contratos, atributos, donos e grants das duas RPCs ficam.
--
-- Dados que já existem: nenhuma linha de tabela existente é regravada. O
-- backfill cria UMA linha por produto, com a categoria atual valendo "desde
-- sempre" (-infinity): todo pedido anterior a este apply decide como hoje,
-- até o produto mudar de categoria depois dele. Reaplicar não duplica; depois
-- de um rollback comum (a tabela fica), reaplicar grava a categoria atual de
-- quem mudou no intervalo, com a data do apply.
--
-- Ordem e travas: a FK e o gatilho pegam SHARE ROW EXCLUSIVE em produtos antes
-- do backfill e seguram até o COMMIT; nenhum salvamento passa entre "li os
-- produtos" e "o gatilho existe". lock_timeout de 5s: falha em vez de enfileirar
-- a loja. Fichas: 237b antes, 237a depois. Sem transação própria.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261684000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_ja_aplicada boolean;
  v_atributos jsonb := '{}'::jsonb;
  v_forma text;
BEGIN
  IF to_regclass('public.produtos') IS NULL
     OR to_regclass('public.politica_devolucao') IS NULL
     OR to_regclass('public.politica_devolucao_versoes') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam produtos, politica_devolucao ou o histórico da política da 20261676000000.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.produtos'::regclass AND attname = 'id'
                    AND atttypid = 'uuid'::regtype AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.produtos'::regclass AND attname = 'categoria'
                    AND atttypid = 'text'::regtype AND NOT attisdropped) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: produtos.id (uuid) ou produtos.categoria (text) não tem a forma esperada.';
  END IF;

  FOR r IN SELECT * FROM (VALUES
    ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', '9a86881fe8aebc93e6373e278f2b528b', 'c7909c6b766ba20c6ed681d46072e8c8'),
    ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'e2cc9517f780b372243ccefe4474ed79', 'cf1279acf3354bfa8019d1bfbbc3547c')
  ) AS esperado(nome, assinatura, anterior, nova)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_oid;
    IF (v_hash IS DISTINCT FROM r.anterior AND v_hash IS DISTINCT FROM r.nova)
       OR (v_ja_aplicada IS NOT NULL AND v_ja_aplicada <> (v_hash = r.nova))
       OR NOT EXISTS (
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
    v_ja_aplicada := v_hash = r.nova;
    v_atributos := v_atributos || jsonb_build_object(r.nome, (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid));
  END LOOP;

  IF v_ja_aplicada THEN
    IF to_regclass('public.produto_historico_categoria') IS NULL
       OR (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
            WHERE oid = to_regprocedure('public.devolucao__produto_sem_troca(uuid,timestamptz)'))
          IS DISTINCT FROM '34a5258bc2769b9ac442ae235139562b'
       OR (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
            WHERE oid = to_regprocedure('public.registrar_historico_de_categoria()'))
          IS DISTINCT FROM '8716dadc35cb8603dd43a5a0a14d30d4'
       OR NOT EXISTS (
         SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.produtos'::regclass
           AND tgname = 'tr_produto_historico_de_categoria' AND NOT tgisinternal
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: as RPCs já estão nesta versão, mas o histórico de categoria está incompleto ou divergente.';
    END IF;
  ELSIF EXISTS (
          SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
            AND proname IN ('devolucao__produto_sem_troca', 'registrar_historico_de_categoria')
        )
     OR EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.produtos'::regclass
            AND tgname = 'tr_produto_historico_de_categoria' AND NOT tgisinternal
        ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a base anterior já tem a função ou o gatilho do histórico de categoria.';
  END IF;

  -- A tabela sobrevive ao rollback comum: reaplicar só aceita a forma desta migration.
  IF to_regclass('public.produto_historico_categoria') IS NOT NULL THEN
    SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
      INTO v_forma
      FROM pg_attribute a
     WHERE a.attrelid = 'public.produto_historico_categoria'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.produto_historico_categoria'::regclass AND relkind = 'r')
       OR v_forma IS DISTINCT FROM 'categoria:text:false,id:bigint:true,mudado_por:uuid:false,origem:text:true,produto_id:uuid:true,vigente_desde:timestamp with time zone:true' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.produto_historico_categoria existe e não tem a forma desta migration (%).', v_forma;
    END IF;
  END IF;

  PERFORM set_config('ikcous.categoria_da_compra_atributos', v_atributos::text, true);
END $preflight_20261684000000$;

-- ===== o histórico =====

CREATE TABLE IF NOT EXISTS public.produto_historico_categoria (
  id bigint GENERATED ALWAYS AS IDENTITY,
  produto_id uuid NOT NULL,
  categoria text,
  vigente_desde timestamptz NOT NULL,
  mudado_por uuid,
  origem text NOT NULL,
  CONSTRAINT produto_historico_categoria_pkey PRIMARY KEY (id),
  CONSTRAINT produto_historico_categoria_produto_fkey FOREIGN KEY (produto_id) REFERENCES public.produtos (id) ON DELETE CASCADE,
  CONSTRAINT produto_historico_categoria_origem_check CHECK (origem IN ('cadastro', 'mudanca', 'migracao'))
);

COMMENT ON TABLE public.produto_historico_categoria IS 'Uma linha por mudança de produtos.categoria: categoria = a que passou a valer em vigente_desde. A primeira linha de quem já existia vale desde sempre (-infinity). Escrita só pelo gatilho tr_produto_historico_de_categoria e por renomear_categoria (o mesmo nome novo); leitura só pela troca (devolucao__produto_sem_troca).';

-- Privado como as versões da política: RLS ligada, nenhuma política, nenhum
-- grant. Quem lê e escreve são funções SECURITY DEFINER do mesmo dono.
ALTER TABLE public.produto_historico_categoria ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.produto_historico_categoria FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.produto_historico_categoria_id_seq FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS produto_historico_categoria_vigencia_idx
  ON public.produto_historico_categoria (produto_id, vigente_desde DESC, id DESC);

CREATE OR REPLACE FUNCTION public.registrar_historico_de_categoria()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.categoria IS NOT DISTINCT FROM OLD.categoria THEN
      RETURN NULL;
    END IF;

    -- renomear_categoria troca o nome no histórico ANTES de trocar o do
    -- produto. Se a última linha já tem o texto novo, foi só o nome da
    -- categoria que mudou, não a categoria do produto.
    IF EXISTS (
      SELECT 1 FROM (
        SELECT h.categoria FROM public.produto_historico_categoria h
         WHERE h.produto_id = NEW.id
         ORDER BY h.vigente_desde DESC, h.id DESC
         LIMIT 1
      ) u
      WHERE u.categoria IS NOT DISTINCT FROM NEW.categoria
    ) THEN
      RETURN NULL;
    END IF;
  END IF;

  INSERT INTO public.produto_historico_categoria (produto_id, categoria, vigente_desde, mudado_por, origem)
  VALUES (NEW.id, NEW.categoria, clock_timestamp(), auth.uid(),
          CASE TG_OP WHEN 'INSERT' THEN 'cadastro' ELSE 'mudanca' END);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_historico_de_categoria() FROM PUBLIC, anon, authenticated, service_role;

-- O gatilho ANTES do backfill: o lock dele fecha a janela até o COMMIT.
-- CREATE OR REPLACE TRIGGER pega SHARE ROW EXCLUSIVE (bloqueia escrita, não a vitrine).
CREATE OR REPLACE TRIGGER tr_produto_historico_de_categoria
AFTER INSERT OR UPDATE OF categoria ON public.produtos
FOR EACH ROW EXECUTE FUNCTION public.registrar_historico_de_categoria();

-- Quem ainda não tem linha: a categoria de hoje, desde sempre.
INSERT INTO public.produto_historico_categoria (produto_id, categoria, vigente_desde, mudado_por, origem)
SELECT p.id, p.categoria, '-infinity'::timestamptz, NULL, 'migracao'
  FROM public.produtos p
 WHERE NOT EXISTS (SELECT 1 FROM public.produto_historico_categoria h WHERE h.produto_id = p.id);

-- Reaplicar depois do rollback comum: quem mudou no intervalo (sem gatilho)
-- ganha a categoria de hoje com a hora deste apply.
INSERT INTO public.produto_historico_categoria (produto_id, categoria, vigente_desde, mudado_por, origem)
SELECT p.id, p.categoria, clock_timestamp(), NULL, 'migracao'
  FROM public.produtos p
 WHERE (SELECT h.categoria FROM public.produto_historico_categoria h
         WHERE h.produto_id = p.id
         ORDER BY h.vigente_desde DESC, h.id DESC
         LIMIT 1) IS DISTINCT FROM p.categoria;

CREATE OR REPLACE FUNCTION public.devolucao__produto_sem_troca(p_produto_id uuid, p_criado_em timestamptz)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_hoje text;
  v_lista_hoje text[];
  v_compra text;
  v_lista_compra text[];
BEGIN
  -- Hoje: a categoria atual contra a lista atual. Sem restrição hoje, troca.
  SELECT p.categoria INTO v_hoje FROM public.produtos p WHERE p.id = p_produto_id;
  SELECT d.categorias_sem_troca INTO v_lista_hoje FROM public.politica_devolucao d WHERE d.id = 1;
  IF v_hoje IS NULL
     OR NOT EXISTS (SELECT 1 FROM unnest(v_lista_hoje) AS c(nome) WHERE lower(c.nome) = lower(v_hoje)) THEN
    RETURN false;
  END IF;

  -- Pedido legado sem data: só a regra de hoje, como devolucao__politica_do_pedido.
  IF p_criado_em IS NULL THEN
    RETURN true;
  END IF;

  -- Na compra: a categoria vigente na data do pedido. Pedido anterior à
  -- primeira linha do produto (cadastro posterior, dado importado) fica com a
  -- primeira categoria conhecida; sem nenhuma linha, a de hoje.
  SELECT h.categoria INTO v_compra
    FROM public.produto_historico_categoria h
   WHERE h.produto_id = p_produto_id AND h.vigente_desde <= p_criado_em
   ORDER BY h.vigente_desde DESC, h.id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    SELECT h.categoria INTO v_compra
      FROM public.produto_historico_categoria h
     WHERE h.produto_id = p_produto_id
     ORDER BY h.vigente_desde, h.id
     LIMIT 1;
    IF NOT FOUND THEN
      v_compra := v_hoje;
    END IF;
  END IF;

  -- ...contra a lista que valia na data do pedido (a mesma versão da política
  -- que devolucao__politica_do_pedido escolhe; sem versão, a de hoje).
  SELECT v.categorias_sem_troca INTO v_lista_compra
    FROM public.politica_devolucao_versoes v
   WHERE v.vigente_desde <= p_criado_em
   ORDER BY v.vigente_desde DESC, v.id DESC
   LIMIT 1;
  IF NOT FOUND THEN
    v_lista_compra := v_lista_hoje;
  END IF;

  RETURN v_compra IS NOT NULL
     AND EXISTS (SELECT 1 FROM unnest(v_lista_compra) AS c(nome) WHERE lower(c.nome) = lower(v_compra));
END;
$$;

REVOKE ALL ON FUNCTION public.devolucao__produto_sem_troca(uuid, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- solicitar_devolucao: o corpo vigente da 20261676000000 com a categoria da compra.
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

-- renomear_categoria: o corpo vigente da 20261676000000 renomeando também no histórico de categoria.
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

  -- 20261684000000: o histórico de categoria dos produtos troca de nome ANTES dos produtos (renomear não é mudar o
  -- produto de categoria: com a última linha já no nome novo, o gatilho do produto não abre linha). Mesmo casamento e
  -- mesmo espaço nas pontas que os produtos logo abaixo, para a categoria da compra continuar casando com a lista.
  UPDATE public.produto_historico_categoria h
     SET categoria = substring(h.categoria from '^[[:space:]]*')
                     || v_novo
                     || substring(regexp_replace(h.categoria, '^[[:space:]]+', '') from '[[:space:]]*$')
   WHERE public.categoria__mesma(h.categoria, v_antigo, false);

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

DO $posvoo_20261684000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
  v_dono oid := (SELECT relowner FROM pg_class WHERE oid = 'public.produto_historico_categoria'::regclass);
  v_papel text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', 'c7909c6b766ba20c6ed681d46072e8c8'),
    ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'cf1279acf3354bfa8019d1bfbbc3547c')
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

  -- renomear_categoria escreve no histórico: precisa ser do dono dele.
  IF (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.renomear_categoria(uuid,text)')) IS DISTINCT FROM v_dono THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: renomear_categoria precisa ser do dono do histórico de categoria.';
  END IF;
  IF NOT has_function_privilege(
    (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])')),
    'public.devolucao__produto_sem_troca(uuid,timestamptz)'::regprocedure,
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: o dono de solicitar_devolucao não executa a regra interna.';
  END IF;

  FOR r IN SELECT * FROM (VALUES
    ('public.devolucao__produto_sem_troca(uuid,timestamptz)', '34a5258bc2769b9ac442ae235139562b', 's', 'boolean'),
    ('public.registrar_historico_de_categoria()', '8716dadc35cb8603dd43a5a0a14d30d4', 'v', 'trigger')
  ) AS esperado(assinatura, hash, volatilidade, retorno)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
       WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prokind = 'f'
         AND md5(replace(p.prosrc, chr(13), '')) = r.hash
         AND p.prosecdef AND NOT p.proisstrict AND NOT p.proretset
         AND p.prorettype = r.retorno::regtype AND p.provolatile::text = r.volatilidade
         AND p.proconfig = ARRAY['search_path=""']::text[]
         AND p.proowner = v_dono
         AND NOT EXISTS (
           SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
            WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE'
         )
    ) THEN
      RAISE EXCEPTION 'POSVOO_20261684000000: % divergente (corpo, atributos ou dono).', r.assinatura;
    END IF;
    FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF has_function_privilege(v_papel, v_oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'POSVOO_20261684000000: % executa %.', v_papel, r.assinatura;
      END IF;
    END LOOP;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.produto_historico_categoria'::regclass AND relrowsecurity)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.produto_historico_categoria'::regclass) THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: o histórico de categoria tem de ter RLS ligada e nenhuma política.';
  END IF;
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF has_table_privilege(v_papel, 'public.produto_historico_categoria', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_sequence_privilege(v_papel, 'public.produto_historico_categoria_id_seq', 'SELECT, USAGE, UPDATE') THEN
      RAISE EXCEPTION 'POSVOO_20261684000000: % alcança o histórico de categoria.', v_papel;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
     WHERE t.tgrelid = 'public.produtos'::regclass AND t.tgname = 'tr_produto_historico_de_categoria'
       AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgtype = 21
       AND t.tgfoid = to_regprocedure('public.registrar_historico_de_categoria()')
       AND t.tgattr::text = (SELECT a.attnum::text FROM pg_attribute a
                              WHERE a.attrelid = 'public.produtos'::regclass AND a.attname = 'categoria' AND NOT a.attisdropped)
  ) THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: o gatilho tr_produto_historico_de_categoria não está ligado como esperado.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.produtos p
     WHERE (SELECT h.categoria FROM public.produto_historico_categoria h
             WHERE h.produto_id = p.id
             ORDER BY h.vigente_desde DESC, h.id DESC
             LIMIT 1) IS DISTINCT FROM p.categoria
        OR NOT EXISTS (SELECT 1 FROM public.produto_historico_categoria h WHERE h.produto_id = p.id)
  ) THEN
    RAISE EXCEPTION 'POSVOO_20261684000000: ficou produto sem a categoria atual como última linha do histórico.';
  END IF;
END $posvoo_20261684000000$;
