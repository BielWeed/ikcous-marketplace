-- Rollback manual da 20261702000000 (o cupom secreto tem limite de tentativas): devolve o corpo de
-- validate_coupon_secure_v2 da 20261405800000 byte a byte (md5 sem CR 98ccd81ae2e6440dd0c5378910736d0b) e DEPOIS tira as duas
-- funcoes novas (cupom_secreto_reservar_tentativa e cupom_secreto_devolver_tentativa). Com ele VOLTA O DEFEITO: o cupom
-- secreto fica sem limite de tentativas e as frases de "vencido" e "esgotado" voltam a confirmar que o codigo existe.
-- A tabela public.cupom_tentativas_contadores FICA (inerte; sem as funcoes ninguem a le nem escreve), com as tentativas que
-- ja tinha. Quem a apaga e o rollback-manual-destrutivo-20261702000000_o_cupom_secreto_tem_limite_de_tentativas.sql, so com o
-- dono e so depois deste. Reaplicar a migration volta ao mesmo estado.
-- Nenhum cupom, pedido nem cliente e' lido ou escrito. Vem ANTES de qualquer rollback da 20261405800000 (o pre-voo dela recusa
-- o corpo desta migration no ar). Rodar duas vezes deixa o mesmo estado (corpo ja anterior = no-op).
-- O aplicador controla a transacao e o ledger; sem BEGIN/COMMIT de nivel superior (regra da casa).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $prevoo_20261702_rb$
DECLARE
  v_hash text;
  v_foto jsonb;
  v_src text;
  r record;
BEGIN
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_foto
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.oid = to_regprocedure('public.validate_coupon_secure_v2(text,numeric)')
     AND (SELECT count(*) FROM pg_catalog.pg_proc q
           WHERE q.pronamespace = 'public'::regnamespace
             AND q.proname = 'validate_coupon_secure_v2') = 1
     AND p.prokind = 'f'
     AND p.prosecdef
     AND p.provolatile = 'v'
     AND NOT p.proisstrict
     AND NOT p.proretset
     AND l.lanname = 'plpgsql'
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND pg_get_function_arguments(p.oid) = 'p_code text, p_subtotal numeric'
     AND p.prorettype = 'jsonb'::regtype
     AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (
       SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
     );
  IF v_hash IS NULL OR v_hash NOT IN ('98ccd81ae2e6440dd0c5378910736d0b', '9b04d9adc385f197b58269411a9db345') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes (hash %) - uma redefinicao posterior esta no ar; revise antes de desfazer.',
      COALESCE(v_hash, 'ausente ou incompativel');
  END IF;
  PERFORM set_config('ikcous.foto_20261702000000_rb', v_foto::text, true);

  -- As duas funcoes novas: ausentes (rodar de novo) ou com o corpo desta migration; outro corpo = alguem as redefiniu.
  FOR r IN SELECT * FROM (VALUES
    ('public.cupom_secreto_reservar_tentativa(uuid)', 'cupom_secreto_reservar_tentativa', 'd3ef68cce49f31fbc50fa8b31c15e806'),
    ('public.cupom_secreto_devolver_tentativa(uuid)', 'cupom_secreto_devolver_tentativa', 'bc3dc8ed9eebf0ed903dbacfe2188140')
  ) AS nova(assinatura, nome, hash_novo)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NOT NULL AND v_hash <> r.hash_novo THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % existe com outro corpo (%) - nao e a desta migration; revise antes de apagar.', r.assinatura, v_hash;
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_proc q
         WHERE q.pronamespace = 'public'::regnamespace AND q.proname = r.nome) > 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem sobrecarga em public - revise antes de apagar.', r.nome;
    END IF;
  END LOOP;

  -- Nenhuma OUTRA funcao pode citar as duas novas (apagar quebraria essa funcao em silencio).
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_src
    FROM pg_catalog.pg_proc p
   WHERE p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
     AND p.proname NOT IN ('validate_coupon_secure_v2', 'cupom_secreto_reservar_tentativa', 'cupom_secreto_devolver_tentativa')
     AND (p.prosrc LIKE '%cupom_secreto_reservar_tentativa%' OR p.prosrc LIKE '%cupom_secreto_devolver_tentativa%');
  IF v_src IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % cita as funcoes desta migration - revise antes de apagar.', v_src;
  END IF;
END $prevoo_20261702_rb$;

-- Corpo da 20261405800000, copiado byte a byte (os espacos finais herdados fazem parte do hash).
CREATE OR REPLACE FUNCTION public.validate_coupon_secure_v2(p_code text, p_subtotal numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
    v_coupon RECORD;
    v_discount NUMERIC := 0;
    v_is_valid BOOLEAN := FALSE;
    v_error TEXT := '';
    v_uid uuid := auth.uid();
BEGIN
    -- CUPONS DESLIGADOS (issue #645, decisao do dono em 08/10/2026): com a
    -- chave store_config.enable_coupons em FALSO a validacao recusa antes de
    -- olhar o cupom -- nenhum codigo vale, nem o de quem aplicou antes de o
    -- lojista desligar. So `IS FALSE` recusa: linha ausente ou NULL = default
    -- da coluna (true), o cupom continua valendo como sempre.
    IF EXISTS (SELECT 1 FROM public.store_config WHERE id = 1 AND enable_coupons IS FALSE) THEN
        RETURN jsonb_build_object(
            'is_valid', FALSE,
            'discount_value', 0,
            'error_message', 'Os cupons estão desativados nesta loja.'
        );
    END IF;

    -- Fix: Standardize case-insensitive matching
    SELECT * INTO v_coupon FROM public.coupons 
    WHERE UPPER(code) = UPPER(p_code) AND active = true;

    -- CUPOM EXCLUSIVO (20261208000000): o exclusivo de OUTRA conta (ou de quem nao
    -- tem conta) responde exatamente como "nao existe", ANTES de qualquer outro
    -- motivo -- nem "expirou" nem "faltam R$" revelam que o codigo existe para outra
    -- pessoa. Exclusivo com a lista vazia vale para ninguem (falha fechada).
    IF v_coupon.id IS NULL
       OR (v_coupon.alcance = 'exclusivo' AND (
             v_uid IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM public.cupom_clientes cc
                WHERE cc.coupon_id = v_coupon.id AND cc.user_id = v_uid
             )
          )) THEN
        v_error := 'Cupom inválido ou expirado.';
    ELSIF v_coupon.valid_until IS NOT NULL AND v_coupon.valid_until <= NOW() THEN
        v_error := 'Este cupom expirou.';
    ELSIF (v_coupon.usage_limit IS NOT NULL AND v_coupon.usage_limit > 0) AND v_coupon.usage_count >= v_coupon.usage_limit THEN
        v_error := 'Cupom atingiu o limite de uso.';
    ELSIF v_coupon.min_purchase IS NOT NULL AND p_subtotal < v_coupon.min_purchase THEN
        v_error := 'Faltam R$ '
          || translate(to_char(v_coupon.min_purchase - p_subtotal, 'FM999999999990.00'), '.', ',')
          || ' em produtos para usar este cupom (mínimo de R$ '
          || translate(to_char(v_coupon.min_purchase, 'FM999999999990.00'), '.', ',')
          || ').';
    ELSE
        v_is_valid := TRUE;
        IF v_coupon.type = 'percentage' THEN
            v_discount := round((p_subtotal * v_coupon.value) / 100, 2);
        ELSE
            v_discount := v_coupon.value;
        END IF;
        
        -- Cap discount at subtotal
        IF v_discount > p_subtotal THEN v_discount := p_subtotal; END IF;
        IF v_discount <= 0 THEN
            v_is_valid := FALSE;
            v_discount := 0;
            v_error := 'Este cupom não dá desconto em uma compra deste valor.';
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'is_valid', v_is_valid,
        'discount_value', v_discount,
        'error_message', v_error
    );
END;
$$;

DROP FUNCTION IF EXISTS public.cupom_secreto_reservar_tentativa(uuid);
DROP FUNCTION IF EXISTS public.cupom_secreto_devolver_tentativa(uuid);

DO $conferencia_20261702_rb$
DECLARE
  v_hash text;
  v_foto jsonb;
BEGIN
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_foto
    FROM pg_catalog.pg_proc p
   WHERE p.oid = to_regprocedure('public.validate_coupon_secure_v2(text,numeric)');
  IF v_hash IS DISTINCT FROM '98ccd81ae2e6440dd0c5378910736d0b'
     OR v_foto IS DISTINCT FROM NULLIF(current_setting('ikcous.foto_20261702000000_rb', true), '')::jsonb THEN
    RAISE EXCEPTION 'conferencia rollback 20261702000000: validate_coupon_secure_v2 nao voltou ao corpo da 20261405800000 com o mesmo contrato.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname IN ('cupom_secreto_reservar_tentativa', 'cupom_secreto_devolver_tentativa')) THEN
    RAISE EXCEPTION 'conferencia rollback 20261702000000: uma das funcoes novas ainda existe.';
  END IF;
END $conferencia_20261702_rb$;

NOTIFY pgrst, 'reload schema';
