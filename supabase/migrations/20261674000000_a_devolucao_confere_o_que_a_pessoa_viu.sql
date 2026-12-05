-- Nova RPC; a que o app em cache chama continua intacta e sem sobrecarga.
-- A lista que a loja viu vem junto com a chave. Sob a trava do pedido, uma
-- nova intenção só pode gravar se a lista ainda tiver a mesma quantidade.
SET LOCAL lock_timeout = '5s';

DO $preflight_20261674000000$
DECLARE
  v_n bigint := (SELECT count(*) FROM pg_catalog.pg_proc
      WHERE pronamespace = 'public'::regnamespace AND proname = 'solicitar_estorno_com_estado_visto');
BEGIN
  IF (SELECT md5(replace(p.prosrc, chr(13), ''))
        FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('public.solicitar_estorno_com_chave(uuid, numeric, text, uuid)'))
       IS DISTINCT FROM '2021a69d46d49d227e4f1f206eb8df02'
     OR (SELECT count(*) FROM pg_catalog.pg_proc
          WHERE pronamespace = 'public'::regnamespace AND proname = 'solicitar_estorno_com_chave') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a RPC com chave não é a da 20261640000000.';
  END IF;

  IF v_n <> 0 AND (v_n <> 1 OR
       (SELECT md5(replace(p.prosrc, chr(13), ''))
          FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer)'))
       IS DISTINCT FROM '6ce512f45f0018cf3673615ca78b5698') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a RPC com estado visto já existe com assinatura ou corpo desconhecido.';
  END IF;
END $preflight_20261674000000$;

CREATE OR REPLACE FUNCTION public.solicitar_estorno_com_estado_visto(
    p_order_id uuid,
    p_amount numeric,
    p_motivo text,
    p_chave uuid,
    p_quantidade_vista integer
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_quantidade_atual bigint;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Somente a loja pede a devolução pelo painel.'
            USING ERRCODE = '42501';
    END IF;

    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Somente a loja pede a devolução pelo painel.'
            USING ERRCODE = '42501';
    END IF;

    IF p_chave IS NULL THEN
        RAISE EXCEPTION 'Informe a chave desta devolução.'
            USING ERRCODE = 'P0001';
    END IF;

    -- A mesma trava da RPC antiga: serializa a conferência e a gravação do pedido.
    PERFORM 1 FROM public.marketplace_orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;

    -- Retentativa da mesma intenção não vira conflito de lista. A RPC antiga
    -- devolve a linha registrada ou recusa o uso da chave em outro pedido/valor.
    IF EXISTS (SELECT 1 FROM public.order_refunds WHERE chave_da_solicitacao = p_chave) THEN
        RETURN public.solicitar_estorno_com_chave(p_order_id, p_amount, p_motivo, p_chave);
    END IF;

    SELECT count(*) INTO v_quantidade_atual
      FROM public.order_refunds WHERE order_id = p_order_id;
    IF v_quantidade_atual IS DISTINCT FROM p_quantidade_vista THEN
        RAISE EXCEPTION 'devolucao_mudou' USING ERRCODE = 'PDR01';
    END IF;

    -- Ainda sob a trava, a mesma regra de saldo e a mesma gravação da RPC antiga.
    RETURN public.solicitar_estorno_com_chave(p_order_id, p_amount, p_motivo, p_chave);
END;
$function$;

REVOKE ALL ON FUNCTION public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer) TO authenticated;

COMMENT ON FUNCTION public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer) IS
  'Pede devolução com a chave da intenção. Chave nova exige a quantidade de linhas da lista vista antes de confirmar; sob a trava do pedido, PDR01 (devolucao_mudou) recusa lista velha sem gravar. A mesma chave devolve a linha já registrada.';

DO $conferencia_20261674000000$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_proc
      WHERE pronamespace = 'public'::regnamespace AND proname = 'solicitar_estorno_com_estado_visto') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure('public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer)')
          AND md5(replace(p.prosrc, chr(13), '')) = '6ce512f45f0018cf3673615ca78b5698'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND p.prokind = 'f' AND NOT p.proretset AND NOT p.proisstrict
          AND p.prorettype = 'jsonb'::regtype
          AND p.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND p.proargnames = ARRAY['p_order_id','p_amount','p_motivo','p_chave','p_quantidade_vista']::text[]
          AND p.pronargdefaults = 0
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
          AND NOT EXISTS (
            SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
             WHERE a.privilege_type = 'EXECUTE'
               AND a.grantee NOT IN (p.proowner, to_regrole('authenticated')::oid)
          )
     ) THEN
    RAISE EXCEPTION 'conferencia 20261674000000: corpo, assinatura ou permissões da RPC com estado visto divergiram.';
  END IF;
END $conferencia_20261674000000$;
