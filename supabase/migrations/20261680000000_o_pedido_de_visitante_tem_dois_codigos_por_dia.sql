-- Pedido sem conta: até dois envios de código em 24 h. Com conta, seguem cinco.
-- O teto do destinatário e o da loja não mudam. O aplicador abre a transação.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
DECLARE
  v_corpo text := (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
       WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)'));
BEGIN
  IF v_corpo IS NULL OR v_corpo NOT IN ('ffffa7d9794e09fda54444abc48a6584', 'e6fb069c5504ed13ae444a785984165c') THEN
    RAISE EXCEPTION '20261680000000: corpo anterior de emissão do OTP desconhecido.';
  END IF;
END $preflight$;

CREATE OR REPLACE FUNCTION public.generate_order_otp_v2(
    p_email text,
    p_whatsapp text,
    p_order_fragment text
) RETURNS jsonb
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public'
AS $$
DECLARE
    -- Tetos dos e-mails de codigo (janela de 24 h que anda; ajuste aqui).
    -- O de destinatario e' o MESMO contador do comprovante
    -- (reivindicar_email_de_confirmacao) e precisa do mesmo numero la.
    -- O da loja: a cota real da conta de Gmail e desconhecida (pode ser ~100
    -- por dia); 40 do codigo + 40 do comprovante = 80 < 100, com folga para o
    -- comprovante de pedido PAGO, que fura o teto e so conta. Subir = migration nova.
    v_teto_por_pedido CONSTANT integer := 5;
    v_teto_por_pedido_visitante CONSTANT integer := 2;
    v_teto_por_destinatario CONSTANT integer := 10;
    v_teto_do_codigo_na_loja CONSTANT integer := 40;
    v_max_tentativas CONSTANT integer := 5;
    v_otp text;
    v_expira timestamptz;
    v_order_id uuid;
    v_chave_do_pedido text;
    v_hora_do_contador timestamptz;
    v_primeiro_codigo boolean;
    v_candidato uuid;
    v_usuario_do_pedido uuid;
    v_rec public.otp_verifications%ROWTYPE;
    v_agora timestamptz;
    v_recusa CONSTANT jsonb := jsonb_build_object('ok', false, 'motivo', 'nao_confere');
    v_fragmento text := trim(coalesce(p_order_fragment, ''));
BEGIN
    -- Os dois canais sao obrigatorios. Era um OR aqui que deixava o WhatsApp
    -- sozinho abrir o fluxo com o e-mail de quem estivesse pedindo (AUTH-010,
    -- #118). Copiado da v1 de proposito: a v2 nao afrouxa nada.
    IF coalesce(trim(p_email), '') = '' OR coalesce(trim(p_whatsapp), '') = '' THEN
        RETURN v_recusa;
    END IF;

    -- Fragmento com no minimo 6 caracteres e so' o alfabeto de um UUID. O
    -- comprimento tira o `ILIKE '%'`; a restricao de alfabeto impede que um `%`
    -- ou `_` digitado no campo volte a funcionar como curinga.
    IF v_fragmento !~ '^[0-9a-fA-F-]{6,}$' THEN
        RETURN v_recusa;
    END IF;

    -- A mesma trava e a mesma identidade na emissão e na verificação. Só o
    -- pedido é travado, não a linha de auth.users. Um trio ambíguo não serve.
    FOR v_candidato, v_usuario_do_pedido IN
        SELECT o.id, o.user_id
          FROM public.marketplace_orders o
          LEFT JOIN auth.users u ON u.id = o.user_id
         WHERE regexp_replace(
                   coalesce(o.customer_phone, o.customer_data->>'whatsapp', ''),
                   '[^0-9]', '', 'g'
               ) = regexp_replace(p_whatsapp, '[^0-9]', '', 'g')
           AND (
                 LOWER(coalesce(o.customer_data->>'email', '')) = LOWER(trim(p_email))
              OR LOWER(coalesce(u.email, ''))                   = LOWER(trim(p_email))
           )
           AND o.id::text ILIKE '%' || v_fragmento
         ORDER BY o.id
         LIMIT 2
         FOR NO KEY UPDATE OF o
    LOOP
        IF v_order_id IS NOT NULL THEN
            RETURN v_recusa;
        END IF;
        v_order_id := v_candidato;
    END LOOP;
    IF v_order_id IS NULL THEN
        RETURN v_recusa;
    END IF;

    -- Não cair para um código anterior se o mais recente já venceu ou foi usado.
    SELECT v.* INTO v_rec
      FROM public.otp_verifications v
     WHERE v.order_id = v_order_id
     ORDER BY v.created_at DESC NULLS LAST, v.id DESC
     LIMIT 1
     FOR UPDATE;
    v_agora := clock_timestamp();

    -- Um código bloqueado ainda ocupa a janela original, mas não pode mais
    -- ser enviado: devolve o motivo antes de reservar qualquer vaga de e-mail.
    IF v_rec.verified = false AND v_rec.expires_at > v_agora
       AND v_rec.attempts >= v_max_tentativas THEN
        RETURN jsonb_build_object('ok', false, 'motivo', 'bloqueado_ate_expirar');
    END IF;

    -- created_at registra o último envio para manter o mesmo freio de 60 s,
    -- mesmo se o código expirar logo depois do reenvio.
    IF v_rec.created_at > v_agora - INTERVAL '60 seconds' THEN
        RETURN jsonb_build_object(
            'ok', false,
            'motivo', 'muito_recente',
            'espere_segundos',
            CEIL(EXTRACT(EPOCH FROM (v_rec.created_at + INTERVAL '60 seconds' - v_agora)))::int
        );
    END IF;

    -- Tetos diarios de envio (20261217000000). So depois de o trio conferir:
    -- pedido que nao confere nao gasta vaga nenhuma. Sem vaga, ou se o
    -- contador falhar, ERRO generico -- a edge responde "envio_falhou" (a tela
    -- manda tentar de novo mais tarde) e nada desta chamada fica gravado.
    -- Nunca um motivo novo: a edge trocaria motivo desconhecido por
    -- "nao_confere". A mensagem nao leva e-mail nem pedido.
    -- O contador do pedido sobrevive à faxina dos OTPs. A trava do pedido
    -- serializa esta leitura e a reserva. Use os mesmos baldes da reserva.
    v_chave_do_pedido := 'codigo:pedido:' || v_order_id::text;
    v_hora_do_contador := date_trunc('hour', now());
    SELECT NOT EXISTS (
        SELECT 1
          FROM public.email_da_loja_contadores c
         WHERE c.chave = v_chave_do_pedido
           AND c.hora > v_hora_do_contador - INTERVAL '24 hours'
           AND c.hora <= v_hora_do_contador
           AND c.n > 0
    ) INTO v_primeiro_codigo;

    IF NOT public.reservar_vaga_de_email(
        v_chave_do_pedido,
        CASE WHEN v_usuario_do_pedido IS NULL THEN v_teto_por_pedido_visitante ELSE v_teto_por_pedido END
    ) THEN
        RAISE EXCEPTION 'teto de envio de codigo atingido (pedido)';
    END IF;
    IF NOT public.reservar_vaga_de_email(
        'destinatario:' || public.chave_do_destinatario(p_email),
        CASE WHEN v_primeiro_codigo THEN NULL ELSE v_teto_por_destinatario END
    ) THEN
        RAISE EXCEPTION 'teto de envio de codigo atingido (destinatario)';
    END IF;
    IF NOT public.reservar_vaga_de_email('codigo:loja', v_teto_do_codigo_na_loja) THEN
        RAISE EXCEPTION 'teto de envio de codigo atingido (loja)';
    END IF;

    IF v_rec.verified = false AND v_rec.expires_at > v_agora THEN
        -- Reenviar não cria outra chance de acertar, não zera tentativas e
        -- não estende a validade, mesmo quando o primeiro SMTP falhou.
        v_otp := v_rec.otp_code;
        v_expira := v_rec.expires_at;
        UPDATE public.otp_verifications SET created_at = v_agora WHERE id = v_rec.id;
    ELSE
        v_otp := LPAD(FLOOR(RANDOM() * 1000000)::text, 6, '0');
        v_expira := v_agora + INTERVAL '15 minutes';
        INSERT INTO public.otp_verifications
            (email, whatsapp, otp_code, expires_at, order_id, created_at)
        VALUES (trim(p_email), p_whatsapp, v_otp, v_expira, v_order_id, v_agora);
    END IF;

    -- Faxina por último: pula linhas travadas por outro pedido e nunca apaga
    -- um envio que ainda conta para o intervalo de 60 s.
    WITH vencidos AS (
        SELECT id
          FROM public.otp_verifications
         WHERE expires_at < v_agora
           AND (created_at IS NULL OR created_at <= v_agora - INTERVAL '60 seconds')
         FOR UPDATE SKIP LOCKED
    )
    DELETE FROM public.otp_verifications v USING vencidos
     WHERE v.id = vencidos.id;

    RETURN jsonb_build_object(
        'ok', true,
        'email', trim(p_email),
        'otp_code', v_otp,
        'expira_em', v_expira::text
    );
END;
$$;

DO $conferencia$
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
       WHERE oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')) IS DISTINCT FROM 'e6fb069c5504ed13ae444a785984165c' THEN
    RAISE EXCEPTION '20261680000000: corpo de emissão do OTP inesperado após apply.';
  END IF;
END $conferencia$;
