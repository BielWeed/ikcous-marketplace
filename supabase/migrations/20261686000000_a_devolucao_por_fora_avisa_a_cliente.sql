-- Migration 20261686000000 — a devolução por fora avisa a cliente.
-- Quando a lojista registra que já devolveu o dinheiro por fora do app, a cliente
-- recebe no sino "A loja informou a devolução" (sem valor), uma vez por pedido.
-- As três portas do "Já estornei": registrar_estorno_manual,
-- registrar_estorno_manual_com_origem (que estorna chamando a primeira; por isso
-- não muda) e registrar_estorno_manual_apos_espera. As duas que fazem o UPDATE
-- ganham UMA linha: marcam a transação com o id do pedido (set_config local) logo
-- antes de estorná-lo. O gatilho só avisa com essa marca: o carimbo
-- estorno_manual_registrado_em sozinho não serve, porque
-- tr_marca_estorno_direto_do_pedido o preenche em TODA virada para 'estornado'
-- (estorno do MP, contestação, balcão). A marca some no fim da transação e só
-- vale para o pedido marcado. Balcão (canal 'presencial') e convidado ficam de fora.
-- Não grava dado existente: pedido já estornado não ganha aviso retroativo.
-- Sem BEGIN/COMMIT de nível superior: scripts/db-apply.cjs controla a transação.
-- Reaplicável: o pré-voo aceita o corpo vigente ou o desta.
-- Conferência: 239b antes, 239a depois. Rollback devolve os dois corpos byte a byte.
SET LOCAL lock_timeout = '5s';

DO $preflight_migration_1686$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.registrar_estorno_manual(uuid)', '6901cdc521dfae408836a150a5752ad0', '1f31f65a725c789fe55185c8081b6a0b'),
    ('public.registrar_estorno_manual_apos_espera(uuid,uuid,text)', '7b1403e418b2d80d02db287444f8a0ef', '39eecea38e84fbc3d75a580bdc5217d0')
  ) AS esperado(assinatura, hash_vigente, hash_desta)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS NULL OR v_hash NOT IN (r.hash_vigente, r.hash_desta) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo desconhecido de % (%).', r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
    IF (SELECT count(*) FROM pg_proc
         WHERE pronamespace = 'public'::regnamespace
           AND proname = split_part(substr(r.assinatura, 8), '(', 1)) <> 1
       OR NOT EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
          WHERE p.oid = v_oid AND p.prokind = 'f' AND l.lanname = 'plpgsql'
            AND p.prosecdef AND p.provolatile = 'v' AND NOT p.proretset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
            AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
            AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                             WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: sobrecarga, atributos ou EXECUTE de % divergentes.', r.assinatura;
    END IF;
  END LOOP;

  PERFORM set_config('ikcous.aviso1686_manual',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.registrar_estorno_manual(uuid)')), true);
  PERFORM set_config('ikcous.aviso1686_espera',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p
      WHERE p.oid = to_regprocedure('public.registrar_estorno_manual_apos_espera(uuid,uuid,text)')), true);

  -- A porta com origem estorna pela porta de sempre: é o corpo da 1675.
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
       WHERE oid = to_regprocedure('public.registrar_estorno_manual_com_origem(uuid,text)'))
     IS DISTINCT FROM '9ac7d0981c2767e25bc54256d368f185' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: registrar_estorno_manual_com_origem não é o corpo da 20261675000000.';
  END IF;

  -- O sininho e as colunas que o gatilho lê.
  IF to_regclass('public.notificacoes') IS NULL
     OR (SELECT count(*) FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.notificacoes')
            AND a.attname IN ('usuario_id', 'tipo', 'titulo', 'mensagem', 'dados')
            AND a.attnum > 0 AND NOT a.attisdropped) <> 5
     OR (SELECT count(*) FROM pg_attribute a
          WHERE a.attrelid = to_regclass('public.marketplace_orders')
            AND a.attname IN ('payment_status', 'estorno_manual_registrado_em', 'canal', 'user_id')
            AND a.attnum > 0 AND NOT a.attisdropped) <> 4 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta o sininho ou uma coluna do pedido.';
  END IF;

  -- Reaplicar só reconhece o próprio aviso.
  IF EXISTS (SELECT 1 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'estorno_manual_avisa_cliente'
                AND (p.oid IS DISTINCT FROM to_regprocedure('public.estorno_manual_avisa_cliente()')
                     OR md5(replace(p.prosrc, chr(13), '')) <> 'cf3523485fc968ab0c31c0825b5d52dc')) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: estorno_manual_avisa_cliente existe com outro corpo.';
  END IF;
END $preflight_migration_1686$;

CREATE OR REPLACE FUNCTION public.registrar_estorno_manual(p_order_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_existe boolean;
    v_ja_estornado boolean;
    v_total numeric;
    v_valor_estornado numeric;
    v_ja_manual numeric;
    v_em_processamento boolean;
    v_disputa_em_curso boolean;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'somente a loja registra o estorno'
            USING ERRCODE = '42501';
    END IF;

    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261197000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'somente a loja registra o estorno'
            USING ERRCODE = '42501';
    END IF;

    -- 1. Trava as linhas VIVAS do ledger antes do pedido: a mesma ordem
    --    (linha -> pedido) de concluir_estorno, para as duas nunca se
    --    esperarem em cruz.
    PERFORM 1
       FROM public.order_refunds viva
      WHERE viva.order_id = p_order_id
        AND viva.status IN ('solicitado', 'em_processamento')
      ORDER BY viva.id
        FOR UPDATE OF viva;

    -- 2. Trava o pedido; o estado lido aqui já é o da linha travada.
    SELECT COALESCE(o.payment_status = 'estornado', false),
           o.total,
           COALESCE(o.valor_estornado, 0)
      INTO v_ja_estornado, v_total, v_valor_estornado
      FROM public.marketplace_orders o
     WHERE o.id = p_order_id
       FOR UPDATE OF o;

    v_existe := FOUND;

    IF NOT v_existe THEN
        RAISE EXCEPTION 'pedido nao encontrado' USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_ja_estornado THEN
        -- Dinheiro que não entrou não se devolve (20261194). Pedido
        -- `aguardando` (PIX aberto, cartão em análise) marcado como estornado
        -- faz o pagamento que chega DEPOIS cair em 'ignorado' no
        -- confirmar_pagamento e sumir sem alerta. `recebido_na_entrega` passa:
        -- é a devolução do dinheiro em espécie (balcão e entrega). NOT EXISTS
        -- sobre a linha (já travada acima) para payment_status NULL também
        -- recusar. Antes da releitura do ledger e de qualquer escrita.
        IF NOT EXISTS (
            SELECT 1
              FROM public.marketplace_orders pedido
             WHERE pedido.id = p_order_id
               AND pedido.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
        ) THEN
            RAISE EXCEPTION 'Este pedido não tem pagamento confirmado: não há dinheiro a devolver. Registrar o estorno agora esconderia um pagamento que ainda pode chegar.'
                USING ERRCODE = '22023';
        END IF;

        -- 3. Relê e TRAVA as linhas vivas com o pedido já travado. A linha
        --    que nasceu (cancelamento, solicitar_estorno) enquanto a trava do
        --    pedido era esperada fica travada ANTES da checagem abaixo: sem
        --    isto a marca do cron/edge cai entre a checagem e o UPDATE e o
        --    POST sai (cenário iv). O UPDATE final sozinho NÃO cobre isso.
        PERFORM 1
           FROM public.order_refunds releitura
          WHERE releitura.order_id = p_order_id
            AND releitura.status IN ('solicitado', 'em_processamento')
          ORDER BY releitura.id
            FOR UPDATE OF releitura;

        SELECT COALESCE(bool_or(r.solicitado_por IS DISTINCT FROM 'sistema'), false),
               COALESCE(bool_or(r.solicitado_por = 'sistema'), false)
          INTO v_em_processamento, v_disputa_em_curso
          FROM public.order_refunds r
         WHERE r.order_id = p_order_id
           AND r.status = 'em_processamento';

        -- O POST já saiu com a chave da linha: registrar uma devolução por
        -- fora agora é o caminho do cliente receber duas vezes.
        IF v_em_processamento THEN
            RAISE EXCEPTION 'O Mercado Pago já está devolvendo este dinheiro ao cliente (o app já pediu a devolução). Não registre nem faça outra devolução: se ela não aparecer no painel do Mercado Pago, faça-a pelo painel do Mercado Pago, nunca por outro caminho.'
                USING ERRCODE = '22023';
        END IF;

        -- Linha do SISTEMA (contestação/disputa no MP): o app não pediu nada,
        -- mas há dinheiro em movimento pelo MP — mesma recusa, texto próprio.
        IF v_disputa_em_curso THEN
            RAISE EXCEPTION 'Há uma disputa ou devolução do Mercado Pago em andamento para este pedido. Acompanhe pelo painel do Mercado Pago; não devolva por outro meio.'
                USING ERRCODE = '22023';
        END IF;

        SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_ja_manual
          FROM public.devolucoes d
         WHERE d.order_id = p_order_id AND d.status = 'concluida' AND d.reembolso_manual;

        IF v_total - v_valor_estornado - v_ja_manual <= 0 THEN
            RAISE EXCEPTION 'Este pedido não tem mais nada a devolver: o valor já saiu por outro caminho (devolução ou estorno).'
                USING ERRCODE = '22023';
        END IF;

        -- Ninguém pediu ao MP ainda: a linha sai da fila (as marcas do cron e
        -- da edge são condicionais por status e passam a achar 0 linhas).
        UPDATE public.order_refunds r
           SET status = 'recusado',
               ultimo_erro = 'A loja registrou a devolução feita fora do app',
               updated_at = now()
         WHERE r.order_id = p_order_id
           AND r.status = 'solicitado';

        PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);
        UPDATE public.marketplace_orders
           SET payment_status = 'estornado',
               estorno_manual_registrado_em = COALESCE(estorno_manual_registrado_em, now())
         WHERE id = p_order_id;
    END IF;

    RETURN json_build_object('ok'::text, true, 'payment_status'::text, 'estornado');
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_estorno_manual_apos_espera(
  p_order_id uuid,
  p_refund_esperado uuid,
  p_confirmacao text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $manual_apos_espera$
DECLARE
  v_o public.marketplace_orders%ROWTYPE;
  v_r public.order_refunds%ROWTYPE;
  v_desde timestamptz;
  v_ja_manual numeric;
  v_resta numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui.
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_refund_esperado IS NULL THEN
    RAISE EXCEPTION 'Informe a linha de reembolso que a tela mostrava (p_refund_esperado).' USING ERRCODE = '22023';
  END IF;
  IF upper(btrim(COALESCE(p_confirmacao, ''))) <> 'DEVOLVI POR FORA' THEN
    RAISE EXCEPTION 'Para confirmar, digite DEVOLVI POR FORA.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
     FROM public.order_refunds r
    WHERE r.order_id = p_order_id
    ORDER BY r.id
      FOR UPDATE;
  SELECT * INTO v_o FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002';
  END IF;
  -- RELÊ e TRAVA as linhas com o pedido já travado (o passo 3 de registrar_estorno_manual, 20261197000000):
  -- a linha que nasceu enquanto a trava do pedido era esperada fica travada ANTES das checagens abaixo; sem
  -- isto a marca da edge (solicitado -> em_processamento) cai entre a checagem e o UPDATE e o POST sai.
  PERFORM 1 FROM public.order_refunds releitura WHERE releitura.order_id = p_order_id ORDER BY releitura.id FOR UPDATE;

  -- Lida DEPOIS da trava da linha: um POST autorizado no meio já está carimbado aqui.
  SELECT * INTO v_r FROM public.order_refunds WHERE id = p_refund_esperado;
  IF NOT FOUND OR v_r.order_id IS DISTINCT FROM p_order_id THEN
    RETURN jsonb_build_object('resultado', 'reembolso_mudou', 'detalhe', 'linha_nao_e_do_pedido');
  END IF;
  IF v_o.payment_status = 'estornado' THEN
    RETURN jsonb_build_object('resultado', 'ja_concluido', 'detalhe', 'pedido_ja_estornado', 'refund_id', v_r.id);
  END IF;
  IF v_o.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'Esta saída é do pedido cancelado. Para a devolução de um produto, use a saída da devolução.'
      USING ERRCODE = '22023';
  END IF;
  IF v_o.payment_status IS NULL
     OR v_o.payment_status NOT IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') THEN
    RAISE EXCEPTION 'Este pedido não tem pagamento confirmado: não há dinheiro a devolver. Registrar o estorno agora esconderia um pagamento que ainda pode chegar.'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.devolucoes d WHERE d.refund_id = v_r.id) THEN
    RETURN jsonb_build_object('resultado', 'sem_espera', 'detalhe', 'use_a_devolucao', 'refund_id', v_r.id);
  END IF;
  IF v_r.solicitado_por = 'sistema' THEN
    RETURN jsonb_build_object('resultado', 'em_andamento', 'detalhe', 'disputa_no_mp', 'refund_id', v_r.id);
  END IF;
  IF v_r.status = 'concluido' THEN
    RETURN jsonb_build_object('resultado', 'ja_concluido', 'detalhe', 'dinheiro_ja_saiu', 'refund_id', v_r.id);
  END IF;
  IF v_r.status IN ('solicitado', 'recusado')
     OR (v_r.status = 'falhou' AND NOT public.order_refund__pode_ter_saido(v_r.id)) THEN
    -- Nada saiu desta linha: não precisa esperar — é o "Já estornei" de sempre.
    RETURN jsonb_build_object('resultado', 'sem_espera', 'detalhe', 'use_ja_estornei', 'refund_id', v_r.id);
  END IF;
  -- OUTRA linha com dinheiro em movimento no MP: a espera desta linha não a cobre.
  IF EXISTS (SELECT 1 FROM public.order_refunds x
              WHERE x.order_id = p_order_id AND x.id <> v_r.id
                AND x.status = 'em_processamento' AND x.solicitado_por = 'sistema') THEN
    RETURN jsonb_build_object('resultado', 'em_andamento', 'detalhe', 'disputa_no_mp', 'refund_id', v_r.id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_refunds x
              WHERE x.order_id = p_order_id AND x.id <> v_r.id
                AND x.status = 'em_processamento') THEN
    RETURN jsonb_build_object('resultado', 'em_andamento', 'detalhe', 'outra_linha_em_processamento', 'refund_id', v_r.id);
  END IF;

  -- A linha já foi resolvida por fora (marca posta): a saída não se usa duas vezes.
  IF EXISTS (SELECT 1 FROM public.order_refund_prova pv
              WHERE pv.refund_id = v_r.id
                AND (pv.substituida_por_manual_em IS NOT NULL OR pv.por_fora_liberado_em IS NOT NULL)) THEN
    RETURN jsonb_build_object('resultado', 'ja_concluido', 'detalhe', 'ja_resolvido_por_fora', 'refund_id', v_r.id);
  END IF;
  -- em_processamento, ou falhou que pode ter saído: só depois de 7 dias do último envio (relógio do banco).
  -- A espera é a MESMA regra que o painel mostra (order_refund__liberavel_apos_espera).
  v_desde := COALESCE(v_r.post_autorizado_em, v_r.created_at);
  IF NOT public.order_refund__liberavel_apos_espera(v_r.id) THEN
    RETURN jsonb_build_object('resultado', 'aguarde', 'detalhe', 'antes_de_7_dias', 'refund_id', v_r.id,
                              'liberado_a_partir_de', v_desde + interval '7 days');
  END IF;

  -- O que já saiu por fora deste pedido: devolução manual concluída + linhas liberadas por fora numa saída
  -- PARCIAL anterior (por_fora_liberado_em sem a marca de substituída; a mesma parcela do saldo).
  SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_ja_manual
    FROM public.devolucoes d
   WHERE d.order_id = p_order_id AND d.status = 'concluida' AND d.reembolso_manual;
  v_ja_manual := v_ja_manual + COALESCE((SELECT sum(x.amount)
                                           FROM public.order_refunds x
                                           JOIN public.order_refund_prova pf ON pf.refund_id = x.id
                                          WHERE x.order_id = p_order_id
                                            AND pf.por_fora_liberado_em IS NOT NULL
                                            AND pf.substituida_por_manual_em IS NULL), 0);
  v_resta := v_o.total - COALESCE(v_o.valor_estornado, 0) - v_ja_manual;
  IF v_resta <= 0 THEN
    RAISE EXCEPTION 'Este pedido não tem mais nada a devolver: o valor já saiu por outro caminho (devolução ou estorno).'
      USING ERRCODE = '22023';
  END IF;

  -- PARCIAL: a linha NÃO cobre todo o saldo ainda a devolver (centavos exatos, numeric). O pedido NÃO vira
  -- 'estornado' (esconderia o resto, e o financeiro leria reembolso total): só a marca por fora (A3, nenhum
  -- POST desta linha sai mais). SEM a marca de substituída: o valor desta linha passa a contar no saldo como
  -- POR FORA em qualquer status (pedido__saldo_a_estornar) — é o único registro do dinheiro que saiu por
  -- fora. As outras linhas 'solicitado' seguem como estão.
  IF round(v_r.amount, 2) < round(v_resta, 2) THEN
    INSERT INTO public.order_refund_prova AS pv (refund_id, por_fora_liberado_em)
    VALUES (v_r.id, now())
    ON CONFLICT (refund_id) DO UPDATE
       SET por_fora_liberado_em = COALESCE(pv.por_fora_liberado_em, EXCLUDED.por_fora_liberado_em);

    RETURN jsonb_build_object('resultado', 'registrado', 'detalhe', 'parcial',
                              'risco_de_dobro', true, 'payment_status', v_o.payment_status, 'refund_id', v_r.id,
                              'ainda_a_devolver', v_resta - v_r.amount);
  END IF;

  -- TOTAL: a linha cobre todo o saldo ainda a devolver. A3 + A4: nenhum POST desta linha sai mais, e ela sai
  -- da conta "em dúvida" (o pedido estornado fecha a conta).
  INSERT INTO public.order_refund_prova AS pv (refund_id, substituida_por_manual_em, por_fora_liberado_em)
  VALUES (v_r.id, now(), now())
  ON CONFLICT (refund_id) DO UPDATE
     SET substituida_por_manual_em = COALESCE(pv.substituida_por_manual_em, EXCLUDED.substituida_por_manual_em),
         por_fora_liberado_em = COALESCE(pv.por_fora_liberado_em, EXCLUDED.por_fora_liberado_em);

  -- Como registrar_estorno_manual: o que ninguém pediu ao MP ainda sai da fila.
  UPDATE public.order_refunds x
     SET status = 'recusado',
         ultimo_erro = 'A loja registrou a devolução feita fora do app',
         updated_at = now()
   WHERE x.order_id = p_order_id
     AND x.status = 'solicitado';

  PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);
  UPDATE public.marketplace_orders
     SET payment_status = 'estornado',
         estorno_manual_registrado_em = COALESCE(estorno_manual_registrado_em, now())
   WHERE id = p_order_id;

  RETURN jsonb_build_object('resultado', 'registrado', 'detalhe', 'apos_espera',
                            'risco_de_dobro', true, 'payment_status', 'estornado', 'refund_id', v_r.id);
END;
$manual_apos_espera$;

CREATE OR REPLACE FUNCTION public.estorno_manual_avisa_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '250ms'
AS $avisa_estorno_manual$
BEGIN
  -- Só as portas do "Já estornei" marcam a transação com o id do pedido logo
  -- antes de estorná-lo. Estorno do MP, contestação e balcão não marcam.
  IF current_setting('app.estorno_por_fora', true) IS DISTINCT FROM NEW.id::text THEN
    RETURN NEW;
  END IF;

  -- Convidado não tem sino; no balcão a cliente recebeu a devolução na hora.
  IF NEW.user_id IS NULL OR NEW.canal IS NOT DISTINCT FROM 'presencial' THEN
    RETURN NEW;
  END IF;

  -- Mesma transação do registro; o aviso é acessório, inclusive se a escrita
  -- esperar uma trava em notificacoes. O bloco também protege a leitura.
  BEGIN
    IF EXISTS (
      SELECT 1 FROM public.notificacoes n
       WHERE n.usuario_id = NEW.user_id
         AND n.dados ->> 'evento' = 'estorno_manual_registrado'
         AND n.dados ->> 'order_id' = NEW.id::text
    ) THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
    VALUES (NEW.user_id, 'info', 'A loja informou a devolução',
            'A loja informou que já devolveu o dinheiro deste pedido. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer. Se não recebeu, fale com a loja informando o número do pedido.',
            jsonb_build_object('order_id', NEW.id, 'evento', 'estorno_manual_registrado'));
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    RAISE WARNING 'estorno_manual_avisa_cliente: aviso do pedido % falhou (SQLSTATE %).', NEW.id, SQLSTATE;
  END;
  RETURN NEW;
END;
$avisa_estorno_manual$;

REVOKE ALL ON FUNCTION public.estorno_manual_avisa_cliente() FROM PUBLIC, anon, authenticated, service_role;

-- Só a primeira virada para 'estornado' com o primeiro carimbo: repetir o
-- "Já estornei" encontra o pedido já estornado e a condição deixa de valer.
CREATE OR REPLACE TRIGGER tr_marketplace_orders_avisa_estorno_manual
AFTER UPDATE OF payment_status, estorno_manual_registrado_em ON public.marketplace_orders
FOR EACH ROW
WHEN (NEW.payment_status = 'estornado'
      AND OLD.payment_status IS DISTINCT FROM 'estornado'
      AND OLD.estorno_manual_registrado_em IS NULL
      AND NEW.estorno_manual_registrado_em IS NOT NULL)
EXECUTE FUNCTION public.estorno_manual_avisa_cliente();

DO $postflight_migration_1686$
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
       WHERE oid = to_regprocedure('public.registrar_estorno_manual(uuid)'))
       IS DISTINCT FROM '1f31f65a725c789fe55185c8081b6a0b'
     OR (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
          WHERE oid = to_regprocedure('public.registrar_estorno_manual_apos_espera(uuid,uuid,text)'))
          IS DISTINCT FROM '39eecea38e84fbc3d75a580bdc5217d0' THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: corpo incorreto de uma das portas.';
  END IF;
  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p
       WHERE p.oid = to_regprocedure('public.registrar_estorno_manual(uuid)'))
       IS DISTINCT FROM current_setting('ikcous.aviso1686_manual')
     OR (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p
          WHERE p.oid = to_regprocedure('public.registrar_estorno_manual_apos_espera(uuid,uuid,text)'))
          IS DISTINCT FROM current_setting('ikcous.aviso1686_espera') THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: assinatura, atributos, dono ou grants das portas mudaram.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
     WHERE p.oid = to_regprocedure('public.estorno_manual_avisa_cliente()')
       AND md5(replace(p.prosrc, chr(13), '')) = 'cf3523485fc968ab0c31c0825b5d52dc'
       AND p.prosecdef AND p.prorettype = 'trigger'::regtype
       AND p.proconfig = ARRAY['search_path=""', 'lock_timeout=250ms']::text[]
       AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
       AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_trigger t
     WHERE t.tgrelid = to_regclass('public.marketplace_orders')
       AND t.tgname = 'tr_marketplace_orders_avisa_estorno_manual'
       AND t.tgfoid = to_regprocedure('public.estorno_manual_avisa_cliente()')
       AND t.tgenabled = 'O' AND t.tgtype = 17
  ) THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: aviso ou gatilho da devolução por fora divergentes.';
  END IF;
END $postflight_migration_1686$;
