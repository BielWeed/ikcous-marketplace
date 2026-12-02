-- ============================================================================
-- Migration 20261693000000 - o aparelho da lojista (e da equipe) nao conta como cliente no "Avisar clientes"
-- (aviso em massa por push; so LEITURA; dado de cliente: quem recebe a campanha)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- O "Ligar avisos neste aparelho" do painel (aviso de pedido novo, supabase/functions/_shared/aviso-ao-lojista.ts) grava a inscricao
-- da LOJISTA na mesma public.push_subscriptions das clientes. get_segmented_push_targets (quem recebe a campanha) e
-- get_segmented_push_count (o numero do botao), corpos vigentes da 20261199000000, nao olham o papel de ninguem: numa loja nova sem
-- cliente inscrita a campanha chegava SO no celular da lojista; em "Inativos ha 30 dias" ela recebia o proprio "Sentimos sua falta"
-- (a conta dela e' antiga e nunca comprou), e a contagem do publico somava o aparelho dela.
--
-- 2. A REGRA NOVA, SO ISTO (as duas funcoes, o MESMO filtro nas duas: o numero do botao continua igual ao que o envio alcanca)
--
--   * Nos quatro publicos de campanha (vip, inactive, new e all/ELSE), a inscricao de quem e' da EQUIPE da loja fica de fora:
--     profiles.role IN ('admin', 'gerente', 'vendedor') OU o papel de auth.users (raw_app_meta_data ->> 'role') num desses tres.
--     E' a regua da lista de clientes do CRM (crm__nunca_comprou, 20261399993000: COALESCE(p.role, 'customer') = 'customer' AND
--     COALESCE(u.raw_app_meta_data ->> 'role', 'customer') NOT IN ('admin', 'gerente', 'vendedor')), negada; o CHECK
--     profiles_role_check so aceita admin, gerente, vendedor e customer, entao "IN (os tres)" e' o mesmo que "<> 'customer'". As DUAS
--     fontes, como is_admin_atual(): papel contraditorio (equipe so numa delas) tambem tira o aparelho da campanha.
--   * Visitante sem conta (user_id nulo) continua em 'all' (NOT EXISTS com user_id nulo e' verdadeiro), como antes.
--   * O segmento 'inactive' ganha parenteses em volta do "OU" de sempre, para o filtro valer para os dois ramos.
--
-- 3. O QUE NAO MUDA (de proposito)
--
--   * O UUID (Mensagem para Cliente Especifico: UMA pessoa escolhida de proposito) devolve os aparelhos daquela conta, seja quem for.
--   * Assinatura, retorno, VOLATILE, SECURITY DEFINER, search_path, as duas travas de admin (is_admin e is_admin_atual), dono e
--     permissoes (nenhum GRANT/REVOKE). O aviso de pedido novo da lojista (aviso-ao-lojista.ts) le push_subscriptions direto e nao muda.
--   * A tela: no MESMO lote (parte b, commit de front), o total de "Todos os clientes" (rotulo do publico, botao de enviar e a
--     pergunta "Push para N aparelhos inscritos") deixa a contagem DIRETA da tabela e passa a ler get_segmented_push_count('all')
--     (AdminPushView.fetchSubscribers), a mesma regra do envio; os outros tres publicos e a previa ja liam estas funcoes.
--
-- 4. DADOS EXISTENTES E QUEM LE
--
-- Nenhuma linha e escrita nem apagada: so o corpo de DUAS funcoes muda (CREATE OR REPLACE). A inscricao da lojista que ja existe
-- continua em push_subscriptions (o aviso de pedido novo segue chegando nela); ela so deixa de entrar na campanha a partir do apply.
-- Quem le: src/views/admin/AdminPushView.tsx (o total de "Todos os clientes", a contagem dos publicos, a previa de alcance e o
-- envio). Front novo com banco velho: igual a hoje ('all' da funcao velha conta a tabela inteira). Front velho com banco novo: os
-- grupos encolhem onde havia aparelho da equipe, mas o total de "Todos os clientes" do front velho ainda e' a contagem da tabela
-- (inclui a lojista) e o envio para todos avisa que o numero mudou; por isso o front da parte b sai na MESMA release.
--
-- 5. PRE-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo de cada uma (md5 de replace(prosrc, E'\r', '')) nao for o vigente (o da 20261199000000) nem o que esta
-- migration deixa; se os atributos, o dono ou a ACL nao forem os conhecidos; se houver sobrecarga em public; se faltar funcao, tabela
-- ou coluna que o corpo le; se o dono das funcoes nao puder ler profiles e auth.users. Fotografa o registro de pg_proc de cada uma
-- (menos o texto) e a conferencia final exige que seja igual.
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita o corpo desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado, entao rodar duas vezes e
-- inofensivo. Sem BEGIN/COMMIT de nivel superior (regra da casa, AGENTS.md: com eles o ROLLBACK da prova viraria no-op): o aplicador
-- fornece a transacao inteira; pre-voo, as duas trocas de corpo e a conferencia caem juntos ou nao caem. Aditiva e sem DROP.
--
-- 7. ORDEM E ROLLBACK
--
-- Depois da 20261199000000 (corpos), da 20261090500000 (EXECUTE de targets fechado a PUBLIC/anon) e da 20261218000000 (o mesmo na
-- contagem): o pre-voo recusa uma loja fora desse estado. Sem dependencia de front. ROLLBACK MANUAL:
-- rollback-manual-20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql devolve os dois corpos da 20261199000000 byte a byte; vem ANTES de
-- qualquer rollback da 20261199000000 ou da 20261218000000 (os pre-voos deles so aceitam o corpo da 99).
--
-- 8. FICHA DE VERIFICACAO
--
--   246b (ANTES): os corpos vivos sao os da 20261199000000; 246a (DEPOIS): os corpos vivos sao os desta.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.get_segmented_push_targets(text,numeric,integer)');
--      -- esperado: fe7d2420b79c03c2ee67bcd80cb6bd09.
--   2. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.get_segmented_push_count(text,numeric,integer)');
--      -- esperado: d2c2b6da8d3e760119ee59fc3b4a2b0b.
--   PROVA VIVA: tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261693$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
  v_public boolean;
  v_anon boolean;
  v_auth boolean;
  v_servico boolean;
  v_dono text;
  v_falta text;
BEGIN
  -- Corpo identificado pelo CONTEUDO, funcao por funcao: o vigente (aplica) ou o desta migration (reaplicar e no-op).
  FOR r IN
    SELECT esperado.assinatura, esperado.hash_vigente, esperado.hash_desta, split_part(substr(esperado.assinatura, 8), '(', 1) AS nome
      FROM (VALUES
        ('public.get_segmented_push_targets(text,numeric,integer)', '404f93b98fdc97b3dde45ac30fa799eb', 'fe7d2420b79c03c2ee67bcd80cb6bd09'),
        ('public.get_segmented_push_count(text,numeric,integer)', 'e5f6b76afd6ec75df32f168d9942e209', 'd2c2b6da8d3e760119ee59fc3b4a2b0b')
      ) AS esperado(assinatura, hash_vigente, hash_desta)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % nao existe.', r.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem sobrecarga em public - meca a loja e revise antes de aplicar.', r.nome;
    END IF;
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
      FROM pg_proc p
     WHERE p.oid = v_oid;
    IF v_hash IS NULL OR v_hash NOT IN (r.hash_vigente, r.hash_desta) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o vigente antes desta migration nem o que ela deixa - capture o corpo vivo e revise antes de aplicar.', r.nome, COALESCE(v_hash, 'ausente');
    END IF;

    -- Atributos que o CREATE OR REPLACE reescreve: tem de ser os de sempre.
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
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de % (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos, retorno ou dono) nao sao os conhecidos - meca a loja e revise antes de aplicar.', r.nome;
    END IF;

    -- ACL: ninguem de PUBLIC nem anon; o admin logado (authenticated) e o service_role executam.
    v_public := EXISTS (SELECT 1 FROM pg_proc p
                          CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                         WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0);
    v_anon := has_function_privilege('anon', v_oid, 'EXECUTE');
    v_auth := has_function_privilege('authenticated', v_oid, 'EXECUTE');
    v_servico := has_function_privilege('service_role', v_oid, 'EXECUTE');
    IF NOT (NOT v_public AND NOT v_anon AND v_auth AND v_servico) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % nao e a conhecida (PUBLIC=%, anon=%, authenticated=%, service_role=%) - meca a loja e revise.', r.nome, v_public, v_anon, v_auth, v_servico;
    END IF;

    -- O corpo novo le profiles.role e auth.users DENTRO do SECURITY DEFINER: o dono tem de poder ler as duas.
    v_dono := (SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = v_oid);
    IF to_regclass('auth.users') IS NULL
       OR NOT has_table_privilege(v_dono, 'public.profiles', 'SELECT')
       OR NOT has_table_privilege(v_dono, 'auth.users', 'SELECT') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: o dono de % nao le public.profiles ou auth.users - meca a loja e revise.', r.nome;
    END IF;

    -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
    PERFORM set_config('ikcous.push16930_' || r.nome, v_atributos::text, true);
  END LOOP;

  -- O PL/pgSQL so acusa objeto ausente na hora de EXECUTAR, nao ao criar: confere antes.
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.is_admin()', 'public.is_admin_atual()']) AS d(item)
   WHERE to_regprocedure(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: funcoes que o corpo novo chama nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.push_subscriptions', 'public.marketplace_orders', 'public.profiles', 'auth.users']) AS d(item)
   WHERE to_regclass(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: tabelas que o corpo novo le nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.push_subscriptions.user_id', 'public.push_subscriptions.endpoint', 'public.push_subscriptions.p256dh',
                      'public.push_subscriptions.auth', 'public.profiles.id', 'public.profiles.role', 'public.profiles.created_at',
                      'public.marketplace_orders.id', 'public.marketplace_orders.user_id', 'public.marketplace_orders.status',
                      'public.marketplace_orders.payment_status', 'public.marketplace_orders.total', 'public.marketplace_orders.created_at',
                      'auth.users.id', 'auth.users.raw_app_meta_data']) AS d(item)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = to_regclass(split_part(d.item, '.', 1) || '.' || split_part(d.item, '.', 2))
                        AND a.attname = split_part(d.item, '.', 3) AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
END $preflight_20261693$;

-- get_segmented_push_targets: corpo vigente da 20261199000000_portas_do_painel_exigem_admin_atual.sql, com o aparelho da equipe da loja
-- fora dos quatro publicos de campanha.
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

    -- Publico de campanha (vip, inactive, new, all) e' CLIENTE (20261693000000): o aparelho da EQUIPE da loja (dona, gerente,
    -- vendedor) fica de fora. O aviso de pedido novo grava a inscricao da lojista nesta mesma tabela, e ela contava como cliente
    -- ("Todos os clientes 1") e recebia a propria campanha. A regua e' a da lista de clientes do CRM, nas DUAS fontes do papel
    -- (profiles.role e o papel de auth.users); visitante sem conta (user_id nulo) continua dentro. O UUID (uma pessoa escolhida de
    -- proposito) nao muda. A contagem do botao e o envio usam o MESMO filtro.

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
        )
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'));

    -- Case 3: Inactive Segment (Inactive for >= p_days_inactive)
    ELSIF p_segment = 'inactive' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE (s.user_id IN (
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
        ))
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'));

    -- Case 4: New Clients Segment (Created within the last 7 days)
    ELSIF p_segment = 'new' THEN
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT p.id
            FROM public.profiles p
            WHERE p.created_at >= NOW() - INTERVAL '7 days'
        )
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'));

    -- Case 5: All (Default fallback)
    ELSE
        RETURN QUERY
        SELECT s.auth, s.endpoint, s.p256dh, s.user_id
        FROM public.push_subscriptions s
        WHERE NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'));
    END IF;
END;
$$;

-- get_segmented_push_count: corpo vigente da 20261199000000_portas_do_painel_exigem_admin_atual.sql, com o MESMO filtro.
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

    -- Publico de campanha (vip, inactive, new, all) e' CLIENTE (20261693000000): o aparelho da EQUIPE da loja (dona, gerente,
    -- vendedor) fica de fora. O aviso de pedido novo grava a inscricao da lojista nesta mesma tabela, e ela contava como cliente
    -- ("Todos os clientes 1") e recebia a propria campanha. A regua e' a da lista de clientes do CRM, nas DUAS fontes do papel
    -- (profiles.role e o papel de auth.users); visitante sem conta (user_id nulo) continua dentro. O UUID (uma pessoa escolhida de
    -- proposito) nao muda. A contagem do botao e o envio usam o MESMO filtro.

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
        )
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor')));

    -- Case 3: Inactive Segment (Inactive for >= p_days_inactive)
    ELSIF p_segment = 'inactive' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE (s.user_id IN (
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
        ))
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor')));

    -- Case 4: New Clients Segment (Created within the last 7 days)
    ELSIF p_segment = 'new' THEN
        RETURN (SELECT COUNT(*)
        FROM public.push_subscriptions s
        WHERE s.user_id IN (
            SELECT p.id
            FROM public.profiles p
            WHERE p.created_at >= NOW() - INTERVAL '7 days'
        )
          AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor')));

    -- Case 5: All (Default fallback)
    ELSE
        RETURN (SELECT COUNT(*) FROM public.push_subscriptions s
        WHERE NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))
          AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor')));
    END IF;
END;
$$;

-- CONFERENCIA no instante do apply: aborta se o corpo vivo de alguma nao e o novo, se algum atributo mudou, ou se a ACL abriu para PUBLIC
-- ou anon ou o authenticated perdeu o EXECUTE.
DO $conferencia_20261693$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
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
      RAISE EXCEPTION 'conferencia 20261693: % sumiu', r.nome;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'conferencia 20261693: % ficou com sobrecarga', r.nome;
    END IF;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_desta THEN
      RAISE EXCEPTION 'conferencia 20261693: corpo vivo de % (hash %) nao e o desta migration', r.nome, COALESCE(v_hash, 'ausente');
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM pg_proc p
          WHERE p.oid = v_oid
            AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.push16930_' || r.nome)::jsonb
       ) THEN
      RAISE EXCEPTION 'conferencia 20261693: atributos de % mudaram (so o texto podia mudar)', r.nome;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p
                 CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
      RAISE EXCEPTION 'conferencia 20261693: % alcancavel por PUBLIC', r.nome;
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261693: anon executa %', r.nome;
    END IF;
    IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261693: authenticated perdeu EXECUTE em %', r.nome;
    END IF;
  END LOOP;
END $conferencia_20261693$;
