-- Rollback manual da 20261693000000. Devolve get_segmented_push_targets e get_segmented_push_count aos corpos da 20261199000000, byte
-- a byte (LF), mantendo OID, dono, atributos e ACL; nao toca em dados.
-- ATENCAO: a inscricao da lojista (e da equipe) volta a contar como cliente nos publicos do "Avisar clientes" e volta a receber a
-- campanha (o defeito que a 20261693000000 corrige). O front nao precisa voltar.
-- O pre-voo exige o corpo DESTA migration nas DUAS funcoes (targets md5 fe7d2420b79c03c2ee67bcd80cb6bd09, count md5 d2c2b6da8d3e760119ee59fc3b4a2b0b): segundo
-- rollback, estado misto ou sucessora desconhecida recusa, e nada e gravado. Depois dele os corpos sao os vigentes (targets md5
-- 404f93b98fdc97b3dde45ac30fa799eb, count md5 e5f6b76afd6ec75df32f168d9942e209), os que os rollbacks da 20261199000000 e da 20261218000000 exigem.
-- Sem controle de transacao: o aplicador fornece a transacao inteira.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261693$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN
    SELECT x.assinatura, x.hash_desta, split_part(substr(x.assinatura, 8), '(', 1) AS nome
      FROM (VALUES
        ('public.get_segmented_push_targets(text,numeric,integer)', 'fe7d2420b79c03c2ee67bcd80cb6bd09'),
        ('public.get_segmented_push_count(text,numeric,integer)', 'd2c2b6da8d3e760119ee59fc3b4a2b0b')
      ) AS x(assinatura, hash_desta)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % nao existe.', r.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem sobrecarga em public - revise antes de desfazer.', r.nome;
    END IF;
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos FROM pg_proc p
     WHERE p.oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_desta THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % (hash %) nao e o corpo desta migration; revise antes de desfazer.', r.nome, COALESCE(v_hash, 'ausente');
    END IF;
    IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND p.pronargdefaults = 3
          AND pg_get_function_identity_arguments(p.oid) = 'p_segment text, p_min_ltv numeric, p_days_inactive integer'
          AND p.proowner = (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.is_admin_atual()'))
          AND CASE r.nome
                WHEN 'get_segmented_push_targets' THEN p.proretset AND pg_get_function_result(p.oid) = 'TABLE(auth text, endpoint text, p256dh text, user_id uuid)'
                ELSE NOT p.proretset AND pg_get_function_result(p.oid) = 'bigint'
              END
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos, dono ou permissoes de % diferentes dos esperados.', r.nome;
    END IF;
    -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
    PERFORM set_config('ikcous.push16930_' || r.nome, v_atributos::text, true);
  END LOOP;
END $preflight_rollback_20261693$;

-- get_segmented_push_targets: o corpo da 20261199000000_portas_do_painel_exigem_admin_atual.sql, byte a byte.
CREATE OR REPLACE FUNCTION public.get_segmented_push_targets(p_segment text DEFAULT 'all'::text, p_min_ltv numeric DEFAULT 150, p_days_inactive integer DEFAULT 30)
 RETURNS TABLE(auth text, endpoint text, p256dh text, user_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
    -- Authorization check
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- Case 1: Specific User (UUID format)
    IF p_segment ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE s.user_id = p_segment::uuid;

    -- Case 2: VIP Segment (Users with recognized-money LTV >= p_min_ltv)
    ELSIF p_segment = 'vip' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT o.user_id
            FROM public.marketplace_orders o
            WHERE o.status NOT IN ('cancelled', 'returned')
            AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
            GROUP BY o.user_id
            HAVING SUM(o.total::numeric) >= p_min_ltv
        );

    -- Case 3: Inactive Segment (Inactive for >= p_days_inactive)
    ELSIF p_segment = 'inactive' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            -- Users whose last order was more than X days ago
            SELECT o.user_id
            FROM public.marketplace_orders o
            GROUP BY o.user_id
            HAVING MAX(o.created_at) < NOW() - (p_days_inactive || ' days')::interval
        ) OR s.user_id IN (
            -- Users who registered more than X days ago and have never ordered
            SELECT p.id
            FROM public.profiles p
            LEFT JOIN public.marketplace_orders o ON o.user_id = p.id
            WHERE p.created_at < NOW() - (p_days_inactive || ' days')::interval
              AND o.id IS NULL
        );

    -- Case 4: New Clients Segment (Created within the last 7 days)
    ELSIF p_segment = 'new' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT p.id
            FROM public.profiles p
            WHERE p.created_at >= NOW() - INTERVAL '7 days'
        );

    -- Case 5: All (Default fallback)
    ELSE
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s;
    END IF;
END;
$$;

-- get_segmented_push_count: o corpo da 20261199000000_portas_do_painel_exigem_admin_atual.sql, byte a byte.
CREATE OR REPLACE FUNCTION public.get_segmented_push_count(p_segment text DEFAULT 'all'::text, p_min_ltv numeric DEFAULT 150, p_days_inactive integer DEFAULT 30)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
    -- Authorization check (igual à original)
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- Case 1: Specific User (UUID format)
    IF p_segment ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE s.user_id = p_segment::uuid);

    -- Case 2: VIP Segment (Users with recognized-money LTV >= p_min_ltv)
    ELSIF p_segment = 'vip' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT o.user_id
            FROM public.marketplace_orders o
            WHERE o.status NOT IN ('cancelled', 'returned')
            AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
            GROUP BY o.user_id
            HAVING SUM(o.total::numeric) >= p_min_ltv
        ));

    -- Case 3: Inactive Segment (Inactive for >= p_days_inactive)
    ELSIF p_segment = 'inactive' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            -- Users whose last order was more than X days ago
            SELECT o.user_id
            FROM public.marketplace_orders o
            GROUP BY o.user_id
            HAVING MAX(o.created_at) < NOW() - (p_days_inactive || ' days')::interval
        ) OR s.user_id IN (
            -- Users who registered more than X days ago and have never ordered
            SELECT p.id
            FROM public.profiles p
            LEFT JOIN public.marketplace_orders o ON o.user_id = p.id
            WHERE p.created_at < NOW() - (p_days_inactive || ' days')::interval
              AND o.id IS NULL
        ));

    -- Case 4: New Clients Segment (Created within the last 7 days)
    ELSIF p_segment = 'new' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT p.id
            FROM public.profiles p
            WHERE p.created_at >= NOW() - INTERVAL '7 days'
        ));

    -- Case 5: All (Default fallback)
    ELSE
        RETURN (SELECT COUNT(*) FROM public.push_subscriptions s);
    END IF;
END;
$$;

DO $conferencia_rollback_20261693$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
BEGIN
  FOR r IN
    SELECT x.assinatura, x.hash_vigente, split_part(substr(x.assinatura, 8), '(', 1) AS nome
      FROM (VALUES
        ('public.get_segmented_push_targets(text,numeric,integer)', '404f93b98fdc97b3dde45ac30fa799eb'),
        ('public.get_segmented_push_count(text,numeric,integer)', 'e5f6b76afd6ec75df32f168d9942e209')
      ) AS x(assinatura, hash_vigente)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_vigente
       OR NOT EXISTS (SELECT 1 FROM pg_proc p
                       WHERE p.oid = v_oid
                         AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.push16930_' || r.nome)::jsonb) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: conferencia do rollback 20261693 falhou em % (corpo ou atributos alterados).', r.nome;
    END IF;
  END LOOP;
END $conferencia_rollback_20261693$;
