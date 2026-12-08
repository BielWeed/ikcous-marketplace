-- ============================================================================
-- Migration 20261710000000 — hardening e otimizacao das 4 RPCs paginadas e
-- metricas do painel (Escala 300 Banco Fase 3: T48-02, T48-03, T48-04;
-- parecer cetico 57e09041)
-- ============================================================================
--
-- 1. O DEFEITO QUE ESTA MIGRATION FECHA
--
-- Em bancos grandes (15k-50k pedidos, milhares de avaliacoes e perguntas),
-- quatro RPCs administrativas sofriam dois grupos de defeitos de escala e
-- limite de entrada:
--   a) Paginacao sem clamp (get_admin_orders_paged, get_admin_reviews_paged,
--      get_admin_questions_paged): p_page negativo gerava erro 2201X,
--      p_page_size <= 0 gerava erro 2201W, p_page_size nulo ou gigante
--      despejava a tabela inteira em JSONB e p_page * p_page_size em int4
--      causava overflow 22003.
--   b) Planos custosos e duplicacao de trabalho:
--      - get_admin_orders_paged (T48-02): ORDER BY CASE mesmo com busca vazia
--        impedia o planejador de usar idx_marketplace_orders_payment_status_created_id
--        (20261707) / created_at com parada em LIMIT; e com busca, rodava toda a
--        cadeia de f_unaccent/ILIKE/EXISTS duas vezes (contagem + pagina).
--      - get_admin_reviews_paged (T48-03): fazia LEFT JOIN profiles/produtos e
--        subselects duplicados mesmo com busca vazia, alem de duas passadas na
--        tabela para metricas filtradas e globais.
--      - get_reviews_metrics (T48-03): materializava dois array_agg(id) sem
--        LIMIT sobre public_profiles e produtos inteiros antes de filtrar.
--      - get_admin_questions_paged (T48-04): fazia LEFT JOIN profiles/produtos
--        e subselects duplicados mesmo sem busca (incluindo o sino/sidebar com
--        p_page_size = 1), impedindo parada imediata em idx_questions_created_at_desc
--        (20261708).
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM
--
--   1) Aplica SET LOCAL lock_timeout = '5s' e statement_timeout = '30s'.
--   2) Pre-voo ($preflight_20261710000000$): exige public.f_unaccent(text),
--      public.f_digitos(text) e as 4 RPCs sem sobrecarga, cada uma no corpo
--      vigente anterior (20261410 / 20261381 / 20261641) ou ja no desta
--      migration, com assinatura, search_path, SECURITY DEFINER, atributos e
--      ACL (authenticated + service_role, sem anon nem PUBLIC) exatos.
--      Fotografa to_jsonb(p) - 'prosrc' de cada uma na transacao.
--   3) Redefine via CREATE OR REPLACE (sem DROP, sem GRANT/REVOKE):
--      - public.get_admin_orders_paged (md5 bfef98c2eeeaf9014d92d3e4cd97764d -> fd18e1ac8141196bebf8caffb2c68a38):
--        clamp v_page >= 0, v_page_size em 1..100 (suporta CSV PAGE_SIZE=100),
--        v_offset BIGINT limitado a 2147483647; ramo v_clean_search = '' com
--        contagem limpa e ORDER BY o.created_at DESC, o.id puro; ramo ELSE com
--        CTE filtrados AS MATERIALIZED (sem COUNT(*) OVER(), preservando
--        total_count em pagina vazia) e montagem de items/address so na pagina.
--        Preserva variacao_nome_na_compra/variacao_valor_na_compra (20261410),
--        corte do +55 (20261399900000), regra de telefone (20261387000000) e
--        guardas is_admin() + is_admin_atual().
--      - public.get_admin_reviews_paged (md5 21ba271d66edd776cab2443d32800db7 -> 16d2dc9ca78a2cade31931cc1bd383dc):
--        clamp v_page >= 0, v_page_size em 1..100, v_offset BIGINT protegido;
--        sem busca faz 1 unica passada em public.reviews (4 agregados filtrados
--        + 4 globais FILTER WHERE status = 'publicada', sem joins) e pagina
--        direto em reviews antes de juntar profiles/produtos; com busca usa CTE
--        filtradas AS MATERIALIZED preservando os 8 agregados inclusive em
--        pagina vazia (sem COUNT(*) OVER()).
--      - public.get_reviews_metrics (md5 971268999fce410628356d65b99fbca5 -> 51d4b6decc4fd3e9d420525c0086a1ee):
--        troca os dois array_agg(id) sem LIMIT por EXISTS semi-join em
--        public.public_profiles (pp.full_name) e public.produtos (pr.nome),
--        mantendo is_admin_atual() antes de IF p_search IS NOT NULL, status =
--        'publicada' e SET search_path TO 'public'.
--      - public.get_admin_questions_paged (md5 b81c0e320713adacfb5bf60ff1a8f100 -> ff294685f31d3cf44f91d44263a5e979):
--        clamp v_page >= 0, v_page_size em 1..100, v_offset BIGINT protegido;
--        sem busca remove LEFT JOIN profiles/produtos da contagem e da pagina
--        (usa idx_questions_created_at_desc e idx_marketplace_orders_user_delivered
--        da 20261708) e elimina subselects duplicados; com busca usa CTE
--        filtradas AS MATERIALIZED preservando total_count em pagina vazia.
--   4) Pos-voo ($posvoo_20261710000000$): confirma os 4 hashes novos e
--      igualdade byte a byte de to_jsonb(p) - 'prosrc' contra a fotografia.
--   5) NOTIFY pgrst, 'reload schema'.
--
-- 3. DADOS EXISTENTES
--
-- Nenhuma tabela, coluna, indice, policy ou linha de dado e lida para
-- reescrita nem alterada. Todas as 4 RPCs sao somente leitura e devolvem o
-- mesmo contrato JSON/TABLE para todo dado ja existente (incluindo nome antigo
-- da opcao em pedidos, avaliacoes pendentes vs publicadas e perguntas).
--
-- 4. IDEMPOTENCIA
--
-- Reaplicar deixa exatamente o mesmo estado: o pre-voo aceita tanto o corpo
-- vigente anterior quanto o corpo desta migration em cada uma das 4 funcoes,
-- e CREATE OR REPLACE preserva OID, dono, assinatura e ACL.
--
-- 5. FORA DO ESCOPO
--
--   - Nenhum indice novo (indices ja criados em 20261707 e 20261708).
--   - Nenhuma mudanca em RLS, GRANT/REVOKE, tabelas, colunas, frontend ou tipos.
--   - Nenhum backfill ou escrita de dado.
--
-- 6. COMO APLICAR
--
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa): quem abre
-- a transacao e o aplicador (workflow aplicar-migrations.yml ou
-- `node scripts/db-apply.cjs supabase/migrations/20261710000000_rpcs_paginadas_painel_escala.sql`).
--
-- 7. FICHA DE VERIFICACAO POS-APLICACAO
--
--   - Antes: scripts/publicacao/consultas/263b-antes-rpcs-paginadas-painel-escala-base-vigente.sql
--   - Depois: scripts/publicacao/consultas/263a-conferir-rpcs-paginadas-painel-escala-aplicado.sql
--   - Manual:
--     SELECT proname, md5(replace(prosrc, chr(13), ''))
--       FROM pg_catalog.pg_proc
--      WHERE oid IN (
--        to_regprocedure('public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)'),
--        to_regprocedure('public.get_admin_questions_paged(text,text,integer,integer)'),
--        to_regprocedure('public.get_admin_reviews_paged(text,text,integer,integer,text)'),
--        to_regprocedure('public.get_reviews_metrics(text,integer)')
--      ) ORDER BY proname;
--     -- esperado:
--     --   get_admin_orders_paged    | fd18e1ac8141196bebf8caffb2c68a38
--     --   get_admin_questions_paged | ff294685f31d3cf44f91d44263a5e979
--     --   get_admin_reviews_paged   | 16d2dc9ca78a2cade31931cc1bd383dc
--     --   get_reviews_metrics       | 51d4b6decc4fd3e9d420525c0086a1ee
--
-- 8. ROLLBACK
--
-- rollback-manual-20261710000000_rpcs_paginadas_painel_escala.sql devolve os
-- 4 corpos vigentes anteriores byte a byte (20261410, 20261381 e 20261641),
-- sem tocar em dados, assinatura ou ACL; deve rodar ANTES de qualquer rollback
-- das migrations 20261410000000, 20261641000000 ou 20261381000000.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261710000000$
DECLARE
    v_item record;
    v_oid oid;
    v_hash text;
    v_atributos jsonb;
BEGIN
    IF to_regprocedure('public.f_unaccent(text)') IS NULL
       OR to_regprocedure('public.f_digitos(text)') IS NULL THEN
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: funcoes auxiliares public.f_unaccent(text) ou public.f_digitos(text) ausentes.';
    END IF;

    FOR v_item IN
        SELECT h.assinatura, h.hash_vigente, h.hash_desta,
               m.chave, m.nome, m.argumentos, m.resultado, m.retset, m.config
        FROM (VALUES
            ('public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)', 'bfef98c2eeeaf9014d92d3e4cd97764d', 'fd18e1ac8141196bebf8caffb2c68a38'),
            ('public.get_admin_questions_paged(text,text,integer,integer)', 'b81c0e320713adacfb5bf60ff1a8f100', 'ff294685f31d3cf44f91d44263a5e979'),
            ('public.get_admin_reviews_paged(text,text,integer,integer,text)', '21ba271d66edd776cab2443d32800db7', '16d2dc9ca78a2cade31931cc1bd383dc'),
            ('public.get_reviews_metrics(text,integer)', '971268999fce410628356d65b99fbca5', '51d4b6decc4fd3e9d420525c0086a1ee')
        ) AS h(assinatura, hash_vigente, hash_desta)
        JOIN (VALUES
            ('public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)', 'orders', 'get_admin_orders_paged',
             'p_search text DEFAULT ''''::text, p_status text DEFAULT ''all''::text, p_start_date text DEFAULT ''''::text, p_end_date text DEFAULT ''''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_payment_status text DEFAULT ''all''::text, p_canal text DEFAULT ''all''::text',
             'jsonb', false, ARRAY['search_path=public, extensions']::text[]),
            ('public.get_admin_questions_paged(text,text,integer,integer)', 'questions', 'get_admin_questions_paged',
             'p_search text DEFAULT ''''::text, p_filter text DEFAULT ''all''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10',
             'jsonb', false, ARRAY['search_path=public, extensions']::text[]),
            ('public.get_admin_reviews_paged(text,text,integer,integer,text)', 'reviews', 'get_admin_reviews_paged',
             'p_search text DEFAULT ''''::text, p_rating text DEFAULT ''all''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_status text DEFAULT ''todas''::text',
             'jsonb', false, ARRAY['search_path=public, extensions']::text[]),
            ('public.get_reviews_metrics(text,integer)', 'metrics', 'get_reviews_metrics',
             'p_search text DEFAULT NULL::text, p_rating integer DEFAULT NULL::integer',
             'TABLE(average_rating numeric, total_verified bigint, total_replied bigint)', true, ARRAY['search_path=public']::text[])
        ) AS m(assinatura, chave, nome, argumentos, resultado, retset, config)
          ON m.assinatura = h.assinatura
    LOOP
        SELECT p.oid,
               md5(replace(p.prosrc, chr(13), '')),
               to_jsonb(p) - 'prosrc'
          INTO v_oid, v_hash, v_atributos
        FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure(v_item.assinatura);

        IF v_oid IS NULL OR v_hash IS NULL OR v_hash NOT IN (v_item.hash_vigente, v_item.hash_desta) THEN
            RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo de % ausente ou diferente das versoes esperadas (%).',
                v_item.nome, COALESCE(v_hash, 'AUSENTE');
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_proc p
            JOIN pg_catalog.pg_language l ON l.oid = p.prolang
            WHERE p.oid = v_oid
              AND p.prosecdef
              AND p.proconfig = v_item.config
              AND l.lanname = 'plpgsql'
              AND p.prokind = 'f'
              AND p.provolatile = 'v'
              AND NOT p.proisstrict
              AND NOT p.proleakproof
              AND p.proparallel = 'u'
              AND p.procost = 100
              AND p.proretset = v_item.retset
              AND pg_get_function_arguments(p.oid) = v_item.argumentos
              AND pg_get_function_result(p.oid) = v_item.resultado
              AND (SELECT count(*) FROM pg_catalog.pg_proc q
                    WHERE q.pronamespace = 'public'::regnamespace
                      AND q.proname = v_item.nome) = 1
              AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
              AND has_function_privilege('service_role', p.oid, 'EXECUTE')
              AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
              AND NOT EXISTS (
                  SELECT 1
                  FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
              )
        ) THEN
            RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: assinatura, atributos ou ACL de % divergem do esperado.', v_item.nome;
        END IF;

        PERFORM set_config('ikcous.rpcs1710_' || v_item.chave, v_atributos::text, true);
    END LOOP;
END;
$preflight_20261710000000$;

CREATE OR REPLACE FUNCTION public.get_admin_orders_paged(p_search text DEFAULT ''::text, p_status text DEFAULT 'all'::text, p_start_date text DEFAULT ''::text, p_end_date text DEFAULT ''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_payment_status text DEFAULT 'all'::text, p_canal text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $$
DECLARE
    v_total_count BIGINT;
    v_data JSONB;
    v_page INTEGER;
    v_page_size INTEGER;
    v_offset BIGINT;
    v_clean_search TEXT;
    v_search_digitos TEXT;
    v_parece_telefone BOOLEAN;
    v_start_ts TIMESTAMPTZ;
    v_end_ts TIMESTAMPTZ;
    v_unaccent_pattern TEXT;
BEGIN
    -- Authorization check
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- Hardening de paginacao (20261710000000): impede OFFSET negativo, p_page_size <= 0 ou
    -- ilimitado (teto 100 preserva exportacao CSV PAGE_SIZE = 100) e overflow int4 (22003).
    v_page := GREATEST(COALESCE(p_page, 0), 0);
    v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);
    v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);
    v_clean_search := TRIM(COALESCE(p_search, ''));
    v_start_ts := CASE WHEN COALESCE(p_start_date, '') <> '' THEN p_start_date::TIMESTAMPTZ ELSE NULL END;
    v_end_ts := CASE WHEN COALESCE(p_end_date, '') <> '' THEN p_end_date::TIMESTAMPTZ ELSE NULL END;

    IF v_clean_search = '' THEN
        -- Ramo sem busca: contagem e pagina sem joins/trigram e ORDER BY puro (sem CASE),
        -- liberando idx_marketplace_orders_payment_status_created_id (20261707) / created_at com parada em LIMIT.
        SELECT COUNT(o.id) INTO v_total_count
        FROM public.marketplace_orders o
        WHERE (
            p_status = 'all'
            OR (p_status = 'open' AND o.status NOT IN ('cancelled', 'delivered'))
            OR o.status = p_status
          )
          AND (
            p_payment_status = 'all'
            OR (p_payment_status = 'sem_cobranca' AND o.payment_status IS NULL)
            OR (p_payment_status <> 'sem_cobranca' AND o.payment_status = p_payment_status)
          )
          AND (p_canal = 'all' OR o.canal = p_canal)
          AND (v_start_ts IS NULL OR o.created_at >= v_start_ts)
          AND (v_end_ts IS NULL OR o.created_at <= v_end_ts);

        IF v_total_count = 0 OR v_offset >= v_total_count THEN
            v_data := '[]'::JSONB;
        ELSE
            SELECT COALESCE(
                jsonb_agg(
                    to_jsonb(o.*)
                    || jsonb_build_object(
                        'items', (
                            SELECT COALESCE(
                                jsonb_agg(
                                    jsonb_build_object(
                                        'id', oi.id,
                                        'order_id', oi.order_id,
                                        'product_id', oi.product_id,
                                        'variant_id', oi.variant_id,
                                        'variacao_nome_na_compra', oi.variacao_nome_na_compra,
                                        'variacao_valor_na_compra', oi.variacao_valor_na_compra,
                                        'quantity', oi.quantity,
                                        'price', oi.price,
                                        'product_name', oi.product_name,
                                        'image_url', oi.image_url,
                                        'product', (
                                            SELECT jsonb_build_object(
                                                'imagem_url', p.imagem_url,
                                                'imagem_urls', p.imagem_urls
                                            )
                                            FROM public.produtos p
                                            WHERE p.id = oi.product_id
                                        )
                                    )
                                ),
                                '[]'::JSONB
                            )
                            FROM public.marketplace_order_items oi
                            WHERE oi.order_id = o.id
                        ),
                        'address', (
                            SELECT to_jsonb(addr.*)
                            FROM public.user_addresses addr
                            WHERE addr.id = o.address_id
                        )
                    )
                    ORDER BY o.created_at DESC, o.id
                ),
                '[]'::JSONB
            ) INTO v_data
            FROM (
                SELECT o.*
                FROM public.marketplace_orders o
                WHERE (
                    p_status = 'all'
                    OR (p_status = 'open' AND o.status NOT IN ('cancelled', 'delivered'))
                    OR o.status = p_status
                  )
                  AND (
                    p_payment_status = 'all'
                    OR (p_payment_status = 'sem_cobranca' AND o.payment_status IS NULL)
                    OR (p_payment_status <> 'sem_cobranca' AND o.payment_status = p_payment_status)
                  )
                  AND (p_canal = 'all' OR o.canal = p_canal)
                  AND (v_start_ts IS NULL OR o.created_at >= v_start_ts)
                  AND (v_end_ts IS NULL OR o.created_at <= v_end_ts)
                ORDER BY o.created_at DESC, o.id
                LIMIT v_page_size
                OFFSET v_offset
            ) o;
        END IF;
    ELSE
        -- So os digitos do que a pessoa digitou. Serve para casar telefone independente de mascara.
        v_search_digitos := regexp_replace(v_clean_search, '[^0-9]', '', 'g');
        -- Com 12 ou 13 digitos que comecam por 55 (o +55 do Brasil colado do WhatsApp), o 55 sai antes de
        -- comparar; o DDD 55 com 11 digitos nao entra neste corte (20261399900000).
        IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN
            v_search_digitos := substr(v_search_digitos, 3);
        END IF;
        -- A busca so e de TELEFONE quando o texto parece telefone (digitos e enfeites, sem letra; 20261387000000).
        v_parece_telefone := v_clean_search ~ '^[+]?[0-9() .-]+$';
        v_unaccent_pattern := public.f_unaccent('%' || v_clean_search || '%');

        -- Ramo com busca: CTE materializada avalia ILIKE/trigram/EXISTS uma unica vez, preserva total_count
        -- inclusive em pagina vazia (sem COUNT(*) OVER()) e monta items/address so para a pagina.
        WITH filtrados AS MATERIALIZED (
            SELECT o.id, o.created_at
            FROM public.marketplace_orders o
            WHERE (
                p_status = 'all'
                OR (p_status = 'open' AND o.status NOT IN ('cancelled', 'delivered'))
                OR o.status = p_status
              )
              AND (
                p_payment_status = 'all'
                OR (p_payment_status = 'sem_cobranca' AND o.payment_status IS NULL)
                OR (p_payment_status <> 'sem_cobranca' AND o.payment_status = p_payment_status)
              )
              AND (p_canal = 'all' OR o.canal = p_canal)
              AND (v_start_ts IS NULL OR o.created_at >= v_start_ts)
              AND (v_end_ts IS NULL OR o.created_at <= v_end_ts)
              AND (
                public.f_unaccent(o.customer_name) ILIKE v_unaccent_pattern OR
                o.id::TEXT ILIKE '%' || v_clean_search || '%' OR
                (
                  v_parece_telefone AND length(v_search_digitos) >= 4
                  AND public.f_digitos(
                        coalesce(o.customer_phone, o.customer_data->>'whatsapp', '')
                      ) LIKE '%' || v_search_digitos || '%'
                ) OR
                public.f_unaccent(o.coupon_code) ILIKE v_unaccent_pattern OR
                public.f_unaccent(o.tracking_code) ILIKE v_unaccent_pattern OR
                EXISTS (
                    SELECT 1 FROM public.marketplace_order_items oi
                    WHERE oi.order_id = o.id
                      AND public.f_unaccent(oi.product_name) ILIKE v_unaccent_pattern
                )
              )
        ),
        pagina AS (
            SELECT
                f.id,
                CASE
                    WHEN upper(right(f.id::TEXT, 6)) = upper(v_clean_search)
                    THEN 0
                    ELSE 1
                END AS prio,
                f.created_at
            FROM filtrados f
            ORDER BY
                CASE
                    WHEN upper(right(f.id::TEXT, 6)) = upper(v_clean_search)
                    THEN 0
                    ELSE 1
                END,
                f.created_at DESC,
                f.id
            LIMIT v_page_size
            OFFSET v_offset
        )
        SELECT
            (SELECT COUNT(*) FROM filtrados),
            COALESCE(
                (
                    SELECT jsonb_agg(
                        to_jsonb(o.*)
                        || jsonb_build_object(
                            'items', (
                                SELECT COALESCE(
                                    jsonb_agg(
                                        jsonb_build_object(
                                            'id', oi.id,
                                            'order_id', oi.order_id,
                                            'product_id', oi.product_id,
                                            'variant_id', oi.variant_id,
                                            'variacao_nome_na_compra', oi.variacao_nome_na_compra,
                                            'variacao_valor_na_compra', oi.variacao_valor_na_compra,
                                            'quantity', oi.quantity,
                                            'price', oi.price,
                                            'product_name', oi.product_name,
                                            'image_url', oi.image_url,
                                            'product', (
                                                SELECT jsonb_build_object(
                                                    'imagem_url', p.imagem_url,
                                                    'imagem_urls', p.imagem_urls
                                                )
                                                FROM public.produtos p
                                                WHERE p.id = oi.product_id
                                            )
                                        )
                                    ),
                                    '[]'::JSONB
                                )
                                FROM public.marketplace_order_items oi
                                WHERE oi.order_id = o.id
                            ),
                            'address', (
                                SELECT to_jsonb(addr.*)
                                FROM public.user_addresses addr
                                WHERE addr.id = o.address_id
                            )
                        )
                        ORDER BY pg.prio, pg.created_at DESC, pg.id
                    )
                    FROM pagina pg
                    JOIN public.marketplace_orders o ON o.id = pg.id
                ),
                '[]'::JSONB
            )
        INTO v_total_count, v_data;
    END IF;

    RETURN jsonb_build_object(
        'data', v_data,
        'total_count', v_total_count
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_admin_reviews_paged(p_search text DEFAULT ''::text, p_rating text DEFAULT 'all'::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_status text DEFAULT 'todas'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
    v_total_count BIGINT;
    v_data JSONB;
    v_page INTEGER;
    v_page_size INTEGER;
    v_offset BIGINT;
    v_clean_search TEXT;
    v_unaccent_pattern TEXT;
    v_rating_val INTEGER;
    v_so_pendentes BOOLEAN;
    v_so_sem_resposta BOOLEAN;

    -- Metrics
    v_average_rating NUMERIC;
    v_total_verified BIGINT;
    v_total_replied BIGINT;
    -- Globais de verdade (achado 5 da auditoria): mesmas metricas SEM o
    -- WHERE do filtro, contando SO as publicadas (20261641000000).
    v_global_total_count BIGINT;
    v_global_average_rating NUMERIC;
    v_global_total_verified BIGINT;
    v_global_total_replied BIGINT;
BEGIN
    -- Authorization check
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- Hardening de paginacao (20261710000000): impede OFFSET negativo, p_page_size <= 0 ou > 100 e overflow int4.
    v_page := GREATEST(COALESCE(p_page, 0), 0);
    v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);
    v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);
    v_clean_search := TRIM(COALESCE(p_search, ''));
    -- Filtro de moderacao (20261399700000): so o texto 'pendente' liga o filtro.
    v_so_pendentes := COALESCE(p_status = 'pendente', false);
    -- Filtro de resposta (20261399996000): so o texto 'sem_resposta' liga este filtro (merchant_reply IS NULL).
    v_so_sem_resposta := COALESCE(p_status = 'sem_resposta', false);

    IF p_rating = 'all' OR p_rating IS NULL THEN
        v_rating_val := NULL;
    ELSE
        v_rating_val := p_rating::INTEGER;
    END IF;

    IF v_clean_search = '' THEN
        -- Sem busca: elimina LEFT JOIN profiles/produtos e calcula os 4 agregados filtrados + 4 globais
        -- (so publicadas) em 1 unica passada sobre public.reviews.
        IF v_rating_val IS NULL AND NOT v_so_pendentes AND NOT v_so_sem_resposta THEN
            SELECT
                COUNT(r.id),
                COALESCE(AVG(r.rating), 0.0),
                COUNT(CASE WHEN r.verified = true THEN 1 END),
                COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END),
                COUNT(r.id) FILTER (WHERE r.status = 'publicada'),
                COALESCE(AVG(r.rating) FILTER (WHERE r.status = 'publicada'), 0.0),
                COUNT(CASE WHEN r.verified = true THEN 1 END) FILTER (WHERE r.status = 'publicada'),
                COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END) FILTER (WHERE r.status = 'publicada')
            INTO
                v_total_count,
                v_average_rating,
                v_total_verified,
                v_total_replied,
                v_global_total_count,
                v_global_average_rating,
                v_global_total_verified,
                v_global_total_replied
            FROM public.reviews r;
        ELSE
            SELECT
                COUNT(r.id) FILTER (
                    WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
                      AND (NOT v_so_pendentes OR r.status = 'pendente')
                      AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
                ),
                COALESCE(AVG(r.rating) FILTER (
                    WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
                      AND (NOT v_so_pendentes OR r.status = 'pendente')
                      AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
                ), 0.0),
                COUNT(CASE WHEN r.verified = true THEN 1 END) FILTER (
                    WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
                      AND (NOT v_so_pendentes OR r.status = 'pendente')
                      AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
                ),
                COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END) FILTER (
                    WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
                      AND (NOT v_so_pendentes OR r.status = 'pendente')
                      AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
                ),
                COUNT(r.id) FILTER (WHERE r.status = 'publicada'),
                COALESCE(AVG(r.rating) FILTER (WHERE r.status = 'publicada'), 0.0),
                COUNT(CASE WHEN r.verified = true THEN 1 END) FILTER (WHERE r.status = 'publicada'),
                COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END) FILTER (WHERE r.status = 'publicada')
            INTO
                v_total_count,
                v_average_rating,
                v_total_verified,
                v_total_replied,
                v_global_total_count,
                v_global_average_rating,
                v_global_total_verified,
                v_global_total_replied
            FROM public.reviews r;
        END IF;

        IF v_total_count = 0 OR v_offset >= v_total_count THEN
            v_data := '[]'::JSONB;
        ELSE
            WITH pagina AS (
                SELECT r.*
                FROM public.reviews r
                WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
                  AND (NOT v_so_pendentes OR r.status = 'pendente')
                  AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
                ORDER BY r.created_at DESC
                LIMIT v_page_size
                OFFSET v_offset
            )
            SELECT COALESCE(
                jsonb_agg(
                    to_jsonb(pg.*)
                    || jsonb_build_object(
                        'user', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('full_name', p.full_name) ELSE NULL END,
                        'product', CASE WHEN prod.id IS NOT NULL THEN jsonb_build_object('nome', prod.nome) ELSE NULL END
                    )
                    ORDER BY pg.created_at DESC
                ),
                '[]'::JSONB
            ) INTO v_data
            FROM pagina pg
            LEFT JOIN public.profiles p ON p.id = pg.user_id
            LEFT JOIN public.produtos prod ON prod.id = pg.product_id;
        END IF;
    ELSE
        -- Metricas GLOBAIS (sem filtro, so publicadas) direto em public.reviews sem joins.
        SELECT
            COUNT(r.id),
            COALESCE(AVG(r.rating), 0.0),
            COUNT(CASE WHEN r.verified = true THEN 1 END),
            COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)
        INTO
            v_global_total_count,
            v_global_average_rating,
            v_global_total_verified,
            v_global_total_replied
        FROM public.reviews r
        WHERE r.status = 'publicada';

        v_unaccent_pattern := unaccent('%' || v_clean_search || '%');

        -- Com busca: CTE materializada evita repetir LEFT JOIN profiles/produtos + unaccent ILIKE
        -- e preserva os 4 agregados filtrados inclusive em pagina vazia (sem COUNT(*) OVER()).
        WITH filtradas AS MATERIALIZED (
            SELECT
                r.id,
                r.rating,
                r.verified,
                r.merchant_reply,
                r.created_at,
                (p.id IS NOT NULL) AS tem_user,
                p.full_name AS user_full_name,
                (prod.id IS NOT NULL) AS tem_product,
                prod.nome AS product_nome
            FROM public.reviews r
            LEFT JOIN public.profiles p ON p.id = r.user_id
            LEFT JOIN public.produtos prod ON prod.id = r.product_id
            WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
              AND (NOT v_so_pendentes OR r.status = 'pendente')
              AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
              AND (
                unaccent(r.comment) ILIKE v_unaccent_pattern OR
                unaccent(p.full_name) ILIKE v_unaccent_pattern OR
                unaccent(prod.nome) ILIKE v_unaccent_pattern
              )
        ),
        metricas AS (
            SELECT
                COUNT(f.id) AS total_count,
                COALESCE(AVG(f.rating), 0.0) AS average_rating,
                COUNT(CASE WHEN f.verified = true THEN 1 END) AS total_verified,
                COUNT(CASE WHEN f.merchant_reply IS NOT NULL AND TRIM(f.merchant_reply) <> '' THEN 1 END) AS total_replied
            FROM filtradas f
        ),
        pagina AS (
            SELECT f.*
            FROM filtradas f
            ORDER BY f.created_at DESC
            LIMIT v_page_size
            OFFSET v_offset
        )
        SELECT
            m.total_count,
            m.average_rating,
            m.total_verified,
            m.total_replied,
            COALESCE(
                (
                    SELECT jsonb_agg(
                        to_jsonb(r.*)
                        || jsonb_build_object(
                            'user', CASE WHEN pg.tem_user THEN jsonb_build_object('full_name', pg.user_full_name) ELSE NULL END,
                            'product', CASE WHEN pg.tem_product THEN jsonb_build_object('nome', pg.product_nome) ELSE NULL END
                        )
                        ORDER BY pg.created_at DESC
                    )
                    FROM pagina pg
                    JOIN public.reviews r ON r.id = pg.id
                ),
                '[]'::JSONB
            )
        INTO
            v_total_count,
            v_average_rating,
            v_total_verified,
            v_total_replied,
            v_data
        FROM metricas m;
    END IF;

    RETURN jsonb_build_object(
        'data', v_data,
        'total_count', v_total_count,
        'average_rating', v_average_rating,
        'total_verified', v_total_verified,
        'total_replied', v_total_replied,
        'global_total_count', v_global_total_count,
        'global_average_rating', v_global_average_rating,
        'global_total_verified', v_global_total_verified,
        'global_total_replied', v_global_total_replied
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_reviews_metrics(p_search text DEFAULT NULL::text, p_rating integer DEFAULT NULL::integer)
 RETURNS TABLE(average_rating numeric, total_verified bigint, total_replied bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_search_pattern text;
BEGIN
  -- Só o administrador lê a média e as contagens. Mesma guarda da irmã get_admin_reviews_paged.
  -- So as PUBLICADAS entram na conta (20261641000000), o mesmo que a vitrine mostra.
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
  END IF;

  IF p_search IS NOT NULL AND p_search <> '' THEN
    v_search_pattern := '%' || p_search || '%';

    -- Troca os dois array_agg(id) sem LIMIT por EXISTS semi-join (20261710000000).
    RETURN QUERY
    SELECT
      COALESCE(AVG(r.rating), 0.0)::numeric AS average_rating,
      COUNT(CASE WHEN r.verified = true THEN 1 END)::bigint AS total_verified,
      COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)::bigint AS total_replied
    FROM public.reviews r
    WHERE
      r.status = 'publicada'
      AND (p_rating IS NULL OR r.rating = p_rating)
      AND (
        r.comment ILIKE v_search_pattern
        OR EXISTS (
          SELECT 1
          FROM public.public_profiles pp
          WHERE pp.id = r.user_id
            AND pp.full_name ILIKE v_search_pattern
        )
        OR EXISTS (
          SELECT 1
          FROM public.produtos pr
          WHERE pr.id = r.product_id
            AND pr.nome ILIKE v_search_pattern
        )
      );
  ELSE
    RETURN QUERY
    SELECT
      COALESCE(AVG(r.rating), 0.0)::numeric AS average_rating,
      COUNT(CASE WHEN r.verified = true THEN 1 END)::bigint AS total_verified,
      COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)::bigint AS total_replied
    FROM public.reviews r
    WHERE
      r.status = 'publicada'
      AND (p_rating IS NULL OR r.rating = p_rating);
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_questions_paged(p_search text DEFAULT ''::text, p_filter text DEFAULT 'all'::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
    v_total_count BIGINT;
    v_data JSONB;
    v_page INTEGER;
    v_page_size INTEGER;
    v_offset BIGINT;
    v_clean_search TEXT;
    v_unaccent_pattern TEXT;
BEGIN
    -- Authorization check
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- Hardening de paginacao (20261710000000): impede OFFSET negativo, p_page_size <= 0 ou > 100 e overflow int4.
    v_page := GREATEST(COALESCE(p_page, 0), 0);
    v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);
    v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);
    v_clean_search := TRIM(COALESCE(p_search, ''));

    IF v_clean_search = '' THEN
        -- Sem busca: elimina LEFT JOIN profiles/produtos na contagem e na pagina (acelera sino/sidebar p_page_size = 1
        -- usando idx_questions_created_at_desc da 20261708000000) e evita subselects duplicados.
        SELECT COUNT(q.id) INTO v_total_count
        FROM public.questions q
        WHERE (p_filter = 'all' OR NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id));

        IF v_total_count = 0 OR v_offset >= v_total_count THEN
            v_data := '[]'::JSONB;
        ELSE
            WITH pagina AS (
                SELECT q.*
                FROM public.questions q
                WHERE (p_filter = 'all' OR NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id))
                ORDER BY q.created_at DESC
                LIMIT v_page_size
                OFFSET v_offset
            )
            SELECT COALESCE(
                jsonb_agg(
                    to_jsonb(pg.*)
                    || jsonb_build_object(
                        'user', CASE WHEN p.id IS NOT NULL THEN jsonb_build_object('full_name', p.full_name, 'avatar_url', p.avatar_url) ELSE NULL END,
                        'product', CASE WHEN prod.id IS NOT NULL THEN jsonb_build_object('nome', prod.nome, 'imagem_url', prod.imagem_url) ELSE NULL END,
                        'answers', (
                            SELECT COALESCE(
                                jsonb_agg(to_jsonb(a.*) ORDER BY a.created_at ASC),
                                '[]'::JSONB
                            )
                            FROM public.answers a
                            WHERE a.question_id = pg.id
                        ),
                        'is_verified', EXISTS (
                            SELECT 1
                            FROM public.marketplace_orders o
                            JOIN public.marketplace_order_items oi ON oi.order_id = o.id
                            WHERE o.user_id = pg.user_id
                              AND o.status = 'delivered'
                              AND oi.product_id = pg.product_id
                        )
                    )
                    ORDER BY pg.created_at DESC
                ),
                '[]'::JSONB
            ) INTO v_data
            FROM pagina pg
            LEFT JOIN public.profiles p ON p.id = pg.user_id
            LEFT JOIN public.produtos prod ON prod.id = pg.product_id;
        END IF;
    ELSE
        v_unaccent_pattern := unaccent('%' || v_clean_search || '%');

        -- Com busca: CTE materializada avalia LEFT JOIN profiles/produtos + unaccent ILIKE uma unica vez,
        -- preserva total_count em pagina vazia (sem COUNT(*) OVER()) e busca answers/is_verified so para a pagina.
        WITH filtradas AS MATERIALIZED (
            SELECT
                q.id,
                q.created_at,
                (p.id IS NOT NULL) AS tem_user,
                p.full_name AS user_full_name,
                p.avatar_url AS user_avatar_url,
                (prod.id IS NOT NULL) AS tem_product,
                prod.nome AS product_nome,
                prod.imagem_url AS product_imagem_url
            FROM public.questions q
            LEFT JOIN public.profiles p ON p.id = q.user_id
            LEFT JOIN public.produtos prod ON prod.id = q.product_id
            WHERE (p_filter = 'all' OR NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id))
              AND (
                unaccent(q.question) ILIKE v_unaccent_pattern OR
                unaccent(p.full_name) ILIKE v_unaccent_pattern OR
                unaccent(prod.nome) ILIKE v_unaccent_pattern
              )
        ),
        pagina AS (
            SELECT f.*
            FROM filtradas f
            ORDER BY f.created_at DESC
            LIMIT v_page_size
            OFFSET v_offset
        )
        SELECT
            (SELECT COUNT(*) FROM filtradas),
            COALESCE(
                (
                    SELECT jsonb_agg(
                        to_jsonb(q.*)
                        || jsonb_build_object(
                            'user', CASE WHEN pg.tem_user THEN jsonb_build_object('full_name', pg.user_full_name, 'avatar_url', pg.user_avatar_url) ELSE NULL END,
                            'product', CASE WHEN pg.tem_product THEN jsonb_build_object('nome', pg.product_nome, 'imagem_url', pg.product_imagem_url) ELSE NULL END,
                            'answers', (
                                SELECT COALESCE(
                                    jsonb_agg(to_jsonb(a.*) ORDER BY a.created_at ASC),
                                    '[]'::JSONB
                                )
                                FROM public.answers a
                                WHERE a.question_id = q.id
                            ),
                            'is_verified', EXISTS (
                                SELECT 1
                                FROM public.marketplace_orders o
                                JOIN public.marketplace_order_items oi ON oi.order_id = o.id
                                WHERE o.user_id = q.user_id
                                  AND o.status = 'delivered'
                                  AND oi.product_id = q.product_id
                            )
                        )
                        ORDER BY pg.created_at DESC
                    )
                    FROM pagina pg
                    JOIN public.questions q ON q.id = pg.id
                ),
                '[]'::JSONB
            )
        INTO v_total_count, v_data;
    END IF;

    RETURN jsonb_build_object(
        'data', v_data,
        'total_count', v_total_count
    );
END;
$function$;

DO $posvoo_20261710000000$
DECLARE
    v_item record;
    v_hash text;
    v_atributos jsonb;
BEGIN
    FOR v_item IN
        SELECT * FROM (VALUES
            ('orders', 'public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)', 'fd18e1ac8141196bebf8caffb2c68a38'),
            ('questions', 'public.get_admin_questions_paged(text,text,integer,integer)', 'ff294685f31d3cf44f91d44263a5e979'),
            ('reviews', 'public.get_admin_reviews_paged(text,text,integer,integer,text)', '16d2dc9ca78a2cade31931cc1bd383dc'),
            ('metrics', 'public.get_reviews_metrics(text,integer)', '51d4b6decc4fd3e9d420525c0086a1ee')
        ) AS e(chave, assinatura, hash_esperado)
    LOOP
        SELECT md5(replace(p.prosrc, chr(13), '')),
               to_jsonb(p) - 'prosrc'
          INTO v_hash, v_atributos
        FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure(v_item.assinatura);

        IF v_hash IS DISTINCT FROM v_item.hash_esperado
           OR v_atributos IS DISTINCT FROM current_setting('ikcous.rpcs1710_' || v_item.chave, true)::jsonb THEN
            RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo esperado e o mesmo contrato.', v_item.assinatura;
        END IF;
    END LOOP;
END;
$posvoo_20261710000000$;

NOTIFY pgrst, 'reload schema';
