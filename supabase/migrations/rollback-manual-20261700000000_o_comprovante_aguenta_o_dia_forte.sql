-- Rollback manual da 20261700000000 (o comprovante aguenta o dia forte): devolve os dois corpos da
-- 20261672000000 byte a byte (o teto da loja volta a ser 40 escrito nas duas RPCs) e DEPOIS tira as duas funcoes novas.
-- Nao apaga nem move nenhuma reserva ja feita: os contadores ficam como estao (o que a loja gastou nas ultimas 24 h
-- passa a contar contra 40 outra vez). Rodar na transacao do aplicador.
-- Vem ANTES de qualquer rollback da 20261672000000 (o pre-voo dela recusa o corpo desta migration no ar).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261700000000$
DECLARE
  r record;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', '24763229a7c050b33f8728ab96a56132', '12bfa64191112bb162471e4f00a980aa'),
    ('reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', '4a5dce466475568c912d11a9a1af39a8', 'beaa9cec97f28ca863f00d6618230755')
  ) AS esperado(nome, assinatura, hash_anterior, hash_novo)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NULL OR v_hash NOT IN (r.hash_anterior, r.hash_novo) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem corpo inesperado (%).', r.assinatura, coalesce(v_hash, 'ausente');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
       WHERE p.oid = to_regprocedure(r.assinatura)
         AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
         AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset AND p.prokind = 'f'
         AND l.lanname = 'plpgsql' AND p.prorettype = 'boolean'::regtype
         AND pg_get_function_arguments(p.oid) = 'p_order_id uuid'
         AND (SELECT count(*) FROM pg_catalog.pg_proc q
               WHERE q.pronamespace = 'public'::regnamespace AND q.proname = r.nome) = 1
         AND has_function_privilege('service_role', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem assinatura, atributos ou EXECUTE inesperado.', r.assinatura;
    END IF;

    PERFORM set_config('ikcous.teto1700_' || r.nome, v_atributos::text, true);
  END LOOP;
END $preflight_rollback_20261700000000$;

CREATE OR REPLACE FUNCTION public.reivindicar_email_de_confirmacao(
    p_order_id uuid
) RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public'
AS $$
DECLARE
    -- Tetos dos comprovantes (janela de 24 h que anda; ajuste aqui). As duas
    -- cotas sao compartilhadas com o comprovante da visitante, nao com o
    -- codigo de acesso. A cota real da conta de Gmail e
    -- desconhecida (pode ser ~100 por dia): 40 do comprovante + 40 do codigo =
    -- 80 < 100; o pedido PAGO fura este teto e so conta. Subir = migration nova.
    v_teto_por_destinatario CONSTANT integer := 10;
    v_teto_do_comprovante_na_loja CONSTANT integer := 40;
    v_reservado boolean;
    v_dados jsonb;
    v_user_id uuid;
    v_pago boolean;
BEGIN
    -- Teto diario (20261217000000), so para pedido que ainda nao foi avisado:
    -- repetir a chamada de um pedido ja reservado nao gasta vaga. Pedido pago
    -- conta mas nunca e' recusado (so a passagem para pago dispara o
    -- comprovante, uma vez). Sem vaga: false, como "ja enviado" -- quem chama
    -- nao envia e o pedido segue normal. Falha do CONTADOR (nao do teto) nao
    -- segura o comprovante: fica so no log do banco.
    SELECT o.customer_data, o.user_id,
           coalesce(o.payment_status, '') IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
      INTO v_dados, v_user_id, v_pago
      FROM public.marketplace_orders o
     WHERE o.id = p_order_id
       AND o.confirmation_email_sent_at IS NULL
       FOR UPDATE;

    IF FOUND THEN
        BEGIN
            IF NOT public.reservar_vaga_de_email(
                'comprovante_dest:' || public.chave_do_destinatario(coalesce(
                    nullif(trim(v_dados ->> 'email'), ''),
                    (SELECT trim(u.email) FROM auth.users u WHERE u.id = v_user_id),
                    ''
                )),
                CASE WHEN v_pago THEN NULL ELSE v_teto_por_destinatario END
            ) THEN
                RAISE EXCEPTION USING ERRCODE = 'IKE01';
            END IF;
            IF NOT public.reservar_vaga_de_email(
                'comprovante:loja',
                CASE WHEN v_pago THEN NULL ELSE v_teto_do_comprovante_na_loja END
            ) THEN
                RAISE EXCEPTION USING ERRCODE = 'IKE01';
            END IF;
        EXCEPTION
            WHEN SQLSTATE 'IKE01' THEN
                -- o bloco desfaz a vaga que ja tinha sido reservada no outro contador
                RAISE LOG 'reivindicar_email_de_confirmacao: teto diario atingido, comprovante nao enviado';
                RETURN false;
            WHEN OTHERS THEN
                RAISE LOG 'reivindicar_email_de_confirmacao: contador indisponivel (%), o comprovante segue', SQLSTATE;
        END;
    END IF;

    UPDATE public.marketplace_orders
       SET confirmation_email_sent_at = NOW()
     WHERE id = p_order_id
       AND confirmation_email_sent_at IS NULL
    RETURNING true INTO v_reservado;

    -- Pedido inexistente e pedido ja reservado devolvem a MESMA resposta, de
    -- proposito: quem chama nao tem o que fazer de diferente nos dois casos, e
    -- distinguir contaria a quem estivesse adivinhando id se o pedido existe.
    RETURN coalesce(v_reservado, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.reivindicar_comprovante_da_visitante(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $reivindicar_visitante$
DECLARE
  -- Os mesmos tetos de reivindicar_email_de_confirmacao, em cotas proprias do comprovante.
  -- Aqui SEM a passagem do pedido pago: o e-mail que a visitante deixou depois da compra nunca fura o teto.
  v_teto_por_destinatario CONSTANT integer := 10;
  v_teto_do_comprovante_na_loja CONSTANT integer := 40;
  v_email text;
  v_reservado boolean;
BEGIN
  SELECT trim(coalesce(o.customer_data ->> 'email', ''))
    INTO v_email
    FROM public.marketplace_orders o
   WHERE o.id = p_order_id
     AND o.user_id IS NULL
     AND o.canal = 'online'
     AND o.confirmation_email_sent_at IS NULL
     FOR UPDATE;

  -- Pedido que nao e' de visitante, ja avisado ou sem e-mail: nada a reservar.
  IF NOT FOUND OR v_email = '' THEN
    RETURN false;
  END IF;

  BEGIN
    IF NOT public.reservar_vaga_de_email(
      'comprovante_dest:' || public.chave_do_destinatario(v_email),
      v_teto_por_destinatario
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'IKE01';
    END IF;
    IF NOT public.reservar_vaga_de_email('comprovante:loja', v_teto_do_comprovante_na_loja) THEN
      RAISE EXCEPTION USING ERRCODE = 'IKE01';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'IKE01' THEN
      -- o bloco desfaz a vaga que ja tinha sido reservada no outro contador
      RETURN false;
  END;

  UPDATE public.marketplace_orders
     SET confirmation_email_sent_at = now()
   WHERE id = p_order_id
     AND confirmation_email_sent_at IS NULL
  RETURNING true INTO v_reservado;

  RETURN coalesce(v_reservado, false);
END;
$reivindicar_visitante$;

-- As duas funcoes novas saem DEPOIS de as RPCs que as chamavam voltarem ao corpo antigo (a mesma transacao).
DROP FUNCTION IF EXISTS public.o_teto_do_comprovante_da_loja_foi_atingido();
DROP FUNCTION IF EXISTS public.teto_diario_do_comprovante_na_loja();

DO $posvoo_rollback_20261700000000$
DECLARE
  r record;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', '24763229a7c050b33f8728ab96a56132'),
    ('reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', '4a5dce466475568c912d11a9a1af39a8')
  ) AS esperado(nome, assinatura, hash)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS DISTINCT FROM r.hash
       OR v_atributos IS DISTINCT FROM current_setting('ikcous.teto1700_' || r.nome, true)::jsonb THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao voltou ao corpo da 20261672000000 com o mesmo contrato.', r.assinatura;
    END IF;
  END LOOP;

  IF to_regprocedure('public.teto_diario_do_comprovante_na_loja()') IS NOT NULL
     OR to_regprocedure('public.o_teto_do_comprovante_da_loja_foi_atingido()') IS NOT NULL THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: as funcoes novas da 20261700000000 continuam no ar.';
  END IF;
END $posvoo_rollback_20261700000000$;

NOTIFY pgrst, 'reload schema';
