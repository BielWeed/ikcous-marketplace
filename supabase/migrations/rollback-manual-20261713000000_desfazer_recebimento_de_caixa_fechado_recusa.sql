-- ============================================================================
-- Rollback manual — desfazer recebimento em dinheiro de caixa fechado recusa (20261713000000)
-- ============================================================================
-- Restaura `public.registrar_pagamento_recebido(uuid, boolean)` ao corpo VIGENTE
-- anterior (20261243000000_desfazer_recebimento_recusa_com_devolucao.sql, byte a byte:
-- md5(replace(prosrc, E'\r', '')) = 88270bb1e228c90be73acca03a3cee4e).
-- Assinatura, retorno, SECURITY DEFINER, VOLATILE, search_path = public, dono,
-- comentário e ACL permanecem idênticos (nenhum GRANT, REVOKE, DROP ou DML).
--
-- COM ELE VOLTA O DEFEITO: "Desfazer recebimento" volta a aceitar pedido em
-- dinheiro que já entrou em sessão de caixa fechada, podendo gerar quebra fantasma.
--
-- DADOS: nenhuma linha foi alterada pela migration nem é tocada aqui.
--
-- PRÉ-VOO: recusa (`B1_BASELINE_DIVERGENT`) se a função não existir, tiver sobrecarga,
-- se o corpo vivo não for o desta migration (`88d1d64e41c646549b541683008c7439`) nem o
-- vigente (`88270bb1e228c90be73acca03a3cee4e` — idempotência), ou se atributos/ACL
-- divergirem. Uma redefinição POSTERIOR no ar também recusa.
--
-- Executar pelo `aplicar-migrations.yml` (que apaga a linha do ledger na mesma
-- transação). Sem BEGIN/COMMIT de nível superior — regra da casa.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261713$
DECLARE
  v_fn CONSTANT text := 'public.registrar_pagamento_recebido(uuid, boolean)';
  v_oid oid := to_regprocedure('public.registrar_pagamento_recebido(uuid, boolean)');
  v_hash text;
  v_meta jsonb;
  r record;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % não existe — nada a devolver.', v_fn;
  END IF;

  IF (SELECT count(*) FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'registrar_pagamento_recebido') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: registrar_pagamento_recebido tem sobrecarga em public — revise antes de devolver o corpo vigente.';
  END IF;

  -- O corpo vivo tem de ser o desta migration (desfaz) ou o vigente (já desfeito: idempotente).
  FOR r IN
    SELECT *
      FROM (VALUES
        ('public.registrar_pagamento_recebido(uuid, boolean)', '88270bb1e228c90be73acca03a3cee4e', '88d1d64e41c646549b541683008c7439')
      ) AS esperado(assinatura, hash_vigente, hash_desta)
  LOOP
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
      FROM pg_proc
     WHERE oid = to_regprocedure(r.assinatura);

    IF v_hash IS NULL OR v_hash NOT IN (r.hash_vigente, r.hash_desta) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) não é o desta migration nem o vigente — uma redefinição posterior está no ar; revise antes de sobrescrever.', r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
  END LOOP;

  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND NOT p.proisstrict
          AND NOT p.proretset
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
          AND p.pronargs = 2
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de % (linguagem, SECURITY DEFINER, volatilidade, STRICT, search_path, retorno ou argumentos) não são os conhecidos — revise antes de devolver o corpo vigente.', v_fn;
  END IF;

  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p
                  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                 WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % não é a conhecida (EXECUTE só para authenticated e service_role) — revise antes de devolver o corpo vigente.', v_fn;
  END IF;

  SELECT to_jsonb(p) - 'prosrc' INTO v_meta FROM pg_proc p WHERE p.oid = v_oid;
  PERFORM set_config('ikcous.desfazer1713rb_meta', v_meta::text, true);
END $preflight_rollback_20261713$;

-- registrar_pagamento_recebido: corpo vigente da 20261243000000_desfazer_recebimento_recusa_com_devolucao.sql,
-- SEM a recusa de dinheiro em sessão de caixa já fechada.
CREATE OR REPLACE FUNCTION public.registrar_pagamento_recebido(
    p_order_id uuid,
    p_recebido boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status          TEXT;
    v_payment_status  TEXT;
    v_payment_method  TEXT;
    v_caller          UUID := auth.uid();
    v_antes           TEXT;
    v_depois          TEXT;
    v_ja_estava       BOOLEAN := FALSE;
    v_recebido_em     TIMESTAMPTZ;
    v_recebido_por    UUID;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Não autorizado: só a loja registra pagamento recebido.';
    END IF;

    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261197000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Não autorizado: só a loja registra pagamento recebido.';
    END IF;

    -- NULL nao e nem "recebi" nem "desfiz": sem esta recusa o ELSE de
    -- `IF p_recebido` o tratava como DESFAZER (20261195000000). Vem DEPOIS da
    -- autorizacao (quem nao e admin nao aprende nada) e ANTES do SELECT ... FOR
    -- UPDATE, para recusar sem esperar a linha de quem esta gravando.
    IF p_recebido IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = '22004',
            MESSAGE = 'Informe se o pagamento foi recebido (true) ou desfeito (false).';
    END IF;

    SELECT status, payment_status, payment_method,
           pagamento_recebido_em, pagamento_recebido_por
      INTO v_status, v_payment_status, v_payment_method,
           v_recebido_em, v_recebido_por
      FROM public.marketplace_orders
     WHERE id = p_order_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;

    IF v_status = 'cancelled' THEN
        RAISE EXCEPTION 'Pedido cancelado não recebe pagamento.';
    END IF;

    IF v_payment_method = 'online' THEN
        RAISE EXCEPTION 'Este pedido é pago pelo site: quem confirma o pagamento é o gateway, não a loja.';
    END IF;

    v_antes := v_payment_status;

    IF p_recebido THEN
        IF v_payment_status = 'recebido_na_entrega' THEN
            v_ja_estava := TRUE;
            v_depois := v_payment_status;
        ELSIF v_payment_status IS NOT NULL THEN
            RAISE EXCEPTION 'Este pedido já tem pagamento registrado como "%": não dá para marcar recebimento na entrega por cima.', v_payment_status;
        ELSE
            v_depois := 'recebido_na_entrega';
            UPDATE public.marketplace_orders
               SET payment_status = v_depois,
                   pagamento_recebido_em = now(),
                   pagamento_recebido_por = v_caller,
                   updated_at = now()
             WHERE id = p_order_id
             RETURNING pagamento_recebido_em, pagamento_recebido_por
                  INTO v_recebido_em, v_recebido_por;
        END IF;
    ELSE
        IF v_payment_status IS DISTINCT FROM 'recebido_na_entrega' THEN
            v_ja_estava := TRUE;
            v_depois := v_payment_status;
        ELSE
            -- Devolução viva (20261243000000): desfazer o recebimento apagaria a venda do
            -- Financeiro (pagamento + data) mas deixaria a saída do reembolso, e a devolução
            -- aberta ficaria sem pagamento para devolver. O critério é o da anulação do balcão
            -- (20261204000000, item 8) e o de solicitar_devolucao: tudo que NÃO é recusada,
            -- cancelada nem reprovada. O pedido já está travado (FOR UPDATE acima) e
            -- solicitar_devolucao trava o MESMO pedido antes de inserir: a devolução nova ou
            -- já está commitada e aparece aqui, ou espera esta transação e vê o pagamento vazio.
            IF EXISTS (
                SELECT 1 FROM public.devolucoes d
                 WHERE d.order_id = p_order_id
                   AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')
            ) THEN
                RAISE EXCEPTION 'Este pedido tem devolução em andamento ou concluída. O recebimento só pode ser desfeito se a devolução for recusada, cancelada ou reprovada na inspeção; devolução concluída não permite desfazer.';
            END IF;

            v_depois := NULL;
            UPDATE public.marketplace_orders
               SET payment_status = NULL,
                   pagamento_recebido_em = NULL,
                   pagamento_recebido_por = NULL,
                   updated_at = now()
             WHERE id = p_order_id;
            v_recebido_em := NULL;
            v_recebido_por := NULL;
        END IF;
    END IF;

    IF NOT v_ja_estava THEN
        INSERT INTO public.marketplace_order_payment_history
            (order_id, acao, payment_status_antes, payment_status_depois, created_by)
        VALUES
            (p_order_id,
             CASE WHEN p_recebido THEN 'recebido' ELSE 'desfeito' END,
             v_antes, v_depois, v_caller);
    END IF;

    RETURN jsonb_build_object(
        'order_id', p_order_id,
        'payment_status', v_depois,
        'pagamento_recebido_em', v_recebido_em,
        'pagamento_recebido_por', v_recebido_por,
        'ja_estava', v_ja_estava
    );
END;
$$;

-- Conferência final: o corpo voltou ao vigente (20261243000000, md5 sem CR); senão a transação inteira cai.
DO $conferencia_rollback_20261713$
DECLARE
  v_fn CONSTANT text := 'public.registrar_pagamento_recebido(uuid, boolean)';
  v_oid oid := to_regprocedure('public.registrar_pagamento_recebido(uuid, boolean)');
  v_hash text;
BEGIN
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
    FROM pg_proc
   WHERE oid = v_oid;

  IF v_hash IS DISTINCT FROM '88270bb1e228c90be73acca03a3cee4e' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: depois do rollback o corpo vivo de % tem hash % e devia ter 88270bb1e228c90be73acca03a3cee4e — o rollback não vale.', v_fn, COALESCE(v_hash, 'ausente');
  END IF;

  IF v_oid IS NULL OR NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.desfazer1713rb_meta')::jsonb
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: OID, dono, ACL, comentário ou atributos de % mudaram após o rollback — o rollback não vale.', v_fn;
  END IF;

  IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p
                  CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                 WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % não é a conhecida (EXECUTE só para authenticated e service_role) — o rollback não vale.', v_fn;
  END IF;
END $conferencia_rollback_20261713$;

NOTIFY pgrst, 'reload schema';
