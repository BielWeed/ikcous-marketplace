-- ============================================================================
-- Rollback manual — hardening e otimizacao das 4 RPCs paginadas e metricas do
-- painel (20261710000000)
-- ============================================================================
-- Devolve as 4 RPCs aos corpos vigentes anteriores byte a byte:
--   - public.get_admin_orders_paged    -> 20261410000000 (md5 bfef98c2eeeaf9014d92d3e4cd97764d)
--   - public.get_admin_questions_paged -> 20261381000000 (md5 b81c0e320713adacfb5bf60ff1a8f100)
--   - public.get_admin_reviews_paged   -> 20261641000000 (md5 21ba271d66edd776cab2443d32800db7)
--   - public.get_reviews_metrics       -> 20261641000000 (md5 971268999fce410628356d65b99fbca5)
-- Nenhum dado e lido para reescrita ou alterado. Assinatura, SECURITY DEFINER,
-- search_path, retorno, OID, dono e ACL nao mudam (CREATE OR REPLACE). Sem
-- BEGIN/COMMIT de nivel superior (regra da casa): a transacao e do aplicador.
--
-- PRE-VOO CONDICIONAL: recusa (B1_BASELINE_DIVERGENT) se qualquer uma das 4
-- estiver ausente, com sobrecarga, com corpo estranho (diferente da 1710 e da
-- vigente anterior) ou com atributos/ACL inesperados. Idempotente (2x igual).
-- Deve rodar ANTES de qualquer rollback da 20261410, 20261641 ou 20261381.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rb_20261710000000$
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

        PERFORM set_config('ikcous.rpcs1710_rb_' || v_item.chave, v_atributos::text, true);
    END LOOP;
END;
$preflight_rb_20261710000000$;

CREATE OR REPLACE FUNCTION public.get_admin_orders_paged(p_search text DEFAULT ''::text, p_status text DEFAULT 'all'::text, p_start_date text DEFAULT ''::text, p_end_date text DEFAULT ''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_payment_status text DEFAULT 'all'::text, p_canal text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $$
DECLARE
    v_total_count BIGINT;
    v_data JSONB;
    v_offset INTEGER;
    v_clean_search TEXT;
    v_search_digitos TEXT;
    v_parece_telefone BOOLEAN;
BEGIN
    -- Authorization check
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    v_offset := p_page * p_page_size;
    v_clean_search := TRIM(p_search);
    -- So os digitos do que a pessoa digitou. Serve para casar telefone
    -- independente de mascara -- ver a clausula do telefone abaixo.
    v_search_digitos := regexp_replace(v_clean_search, '[^0-9]', '', 'g');
    -- Com 12 ou 13 digitos que comecam por 55 (o +55 do Brasil colado do WhatsApp), o 55 sai antes de
    -- comparar: o checkout e o balcao guardam o telefone sem o 55 ("(34) 98888-7777"), a mesma regra da busca
    -- de clientes (20261230000000) e da do CRM (20261392100000). Um telefone guardado COM o 55 continua casando
    -- (a comparacao e 'contem'). O DDD 55 (Santa Maria/RS) com 11 digitos nao perde o 55: nao entra neste corte.
    IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN
        v_search_digitos := substr(v_search_digitos, 3);
    END IF;
    -- A busca so e' de TELEFONE quando o que foi digitado parece um telefone:
    -- digitos e os enfeites de um numero ("+", "(", ")", espaco, "-", "."),
    -- nada de letra. O numero do pedido que a loja mostra ("#3884BE": os 6
    -- ultimos caracteres do id) mistura letra e digito; extrair so os digitos
    -- dele ("3884") mandava a busca para o telefone de OUTRA pessoa. Um nome
    -- com numero junto ("Maria 3884") tambem nao e' telefone.
    v_parece_telefone := v_clean_search ~ '^[+]?[0-9() .-]+$';

    -- Compute total count with filters (before pagination)
    SELECT COUNT(o.id) INTO v_total_count
    FROM public.marketplace_orders o
    WHERE (
        p_status = 'all'
        OR (p_status = 'open' AND o.status NOT IN ('cancelled', 'delivered')) -- "Em Aberto": exclui cancelado e entregue
        OR o.status = p_status
      )
      -- Achado 10 do laudo (29/08): o filtro de pagamento existia so na
      -- tela — o painel buscava a pagina inteira e cortava em memoria,
      -- entao dormia enquanto o resultado cabia numa pagina. Filtra no
      -- banco, na contagem E nos dados; 'sem_cobranca' cobre o NULL
      -- (mesma regra de paymentStatusKey no front).
      AND (
        p_payment_status = 'all'
        OR (p_payment_status = 'sem_cobranca' AND o.payment_status IS NULL)
        OR o.payment_status = p_payment_status
      )
      -- Chip "Balcão" da lista do painel (seção 5.2 do plano): filtra pelo
      -- canal da venda; 'all' é o comportamento de sempre (nada filtrado).
      AND (p_canal = 'all' OR o.canal = p_canal)
      AND (p_start_date = '' OR o.created_at >= p_start_date::TIMESTAMPTZ)
      AND (p_end_date = '' OR o.created_at <= p_end_date::TIMESTAMPTZ)
      AND (
        v_clean_search = '' OR (
          public.f_unaccent(o.customer_name) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
          o.id::TEXT ILIKE '%' || v_clean_search || '%' OR
          (
            -- TELEFONE: compara SO DIGITO com SO DIGITO, dos dois lados.
            -- O checkout grava mascarado -- `formatWhatsApp` em
            -- CheckoutView.tsx monta "(34) 98888-7777" -- entao a
            -- comparacao crua nunca casava o numero inteiro colado do
            -- WhatsApp. Normalizando os dois lados com o MESMO
            -- regexp_replace que o OTP ja usa, mascara deixa de importar.
            --
            -- 🔴 A GUARDA POR QUANTIDADE DE DIGITO NAO E DETALHE. Com
            -- `<> ''`, um termo de POUCOS digitos casava quase toda a
            -- base pela clausula do telefone -- MEDIDO em 23/08/2026 com
            -- o catalogo real: "3d" ia de 15 para 60 resultados, "caneta
            -- 3d" de 7 para 59, e "kit de adesivos 3d de microcenas" de 0
            -- para 59 -- porque o digito "3" sozinho aparece em 59 dos 84
            -- telefones deste banco (e "9" aparece em 84).
            --
            -- O LIMIAR E 4, NAO 6: com 6 a busca perde o caso de lembrar
            -- so os 4 ultimos digitos do telefone (ex.: "7777"), que e
            -- como se lembra um numero de cabeca -- MEDIDO acima. E 4 ja
            -- e a convencao deste schema: `get_orders_by_whatsapp_v3` em
            -- 20260323000002_repair_missing_rpcs_v25.sql:147 exige "pelo
            -- menos 4 dígitos" pelo mesmo motivo.
            --
            -- E A GUARDA CONTINUA NECESSARIA, so' com outro limiar: sem
            -- NENHUMA guarda, um termo sem digito (um NOME) reduz o termo
            -- a '' e `LIKE '%%'` casaria TODOS os pedidos por esta
            -- clausula -- o painel passaria a mostrar a lista inteira
            -- para qualquer texto. E' o defeito que o conserto ingenuo
            -- introduz.
            --
            -- O `coalesce` com o jsonb e o MESMO de
            -- `generate_order_otp_v1`/`v2`: pedido gravado pela RPC legada
            -- (que nunca preencheu a coluna) tambem passa a ser achavel.
            --
            -- E SO' QUANDO A BUSCA PARECE TELEFONE (v_parece_telefone, acima):
            -- com letra no termo, os digitos que sobram dele nao sao um
            -- telefone -- ver o numero do pedido ("3884BE") no comeco.
            v_parece_telefone AND length(v_search_digitos) >= 4
            AND regexp_replace(
                  coalesce(o.customer_phone, o.customer_data->>'whatsapp', ''),
                  '[^0-9]', '', 'g'
                ) LIKE '%' || v_search_digitos || '%'
          ) OR
          public.f_unaccent(o.coupon_code) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
          public.f_unaccent(o.tracking_code) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
          EXISTS (
              SELECT 1 FROM public.marketplace_order_items oi
              WHERE oi.order_id = o.id
                AND public.f_unaccent(oi.product_name) ILIKE public.f_unaccent('%' || v_clean_search || '%')
          )
        )
      );

    -- Fetch paginated data
    SELECT COALESCE(
        jsonb_agg(t),
        '[]'::JSONB
    ) INTO v_data
    FROM (
        SELECT
            o.*,
            (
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
            ) AS items,
            (
                SELECT to_jsonb(addr.*)
                FROM public.user_addresses addr
                WHERE addr.id = o.address_id
            ) AS address
        FROM public.marketplace_orders o
        WHERE (
            p_status = 'all'
            OR (p_status = 'open' AND o.status NOT IN ('cancelled', 'delivered')) -- "Em Aberto": exclui cancelado e entregue
            OR o.status = p_status
          )
          -- Achado 10 do laudo (29/08): o filtro de pagamento existia so na
          -- tela — o painel buscava a pagina inteira e cortava em memoria,
          -- entao dormia enquanto o resultado cabia numa pagina. Filtra no
          -- banco, na contagem E nos dados; 'sem_cobranca' cobre o NULL
          -- (mesma regra de paymentStatusKey no front).
      AND (
        p_payment_status = 'all'
        OR (p_payment_status = 'sem_cobranca' AND o.payment_status IS NULL)
        OR o.payment_status = p_payment_status
      )
      -- Chip "Balcão" da lista do painel (seção 5.2 do plano): filtra pelo
      -- canal da venda; 'all' é o comportamento de sempre (nada filtrado).
      AND (p_canal = 'all' OR o.canal = p_canal)
      AND (p_start_date = '' OR o.created_at >= p_start_date::TIMESTAMPTZ)
          AND (p_end_date = '' OR o.created_at <= p_end_date::TIMESTAMPTZ)
          AND (
            v_clean_search = '' OR (
              public.f_unaccent(o.customer_name) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
              o.id::TEXT ILIKE '%' || v_clean_search || '%' OR
              (
            -- TELEFONE: compara SO DIGITO com SO DIGITO, dos dois lados.
            -- O checkout grava mascarado -- `formatWhatsApp` em
            -- CheckoutView.tsx monta "(34) 98888-7777" -- entao a
            -- comparacao crua nunca casava o numero inteiro colado do
            -- WhatsApp. Normalizando os dois lados com o MESMO
            -- regexp_replace que o OTP ja usa, mascara deixa de importar.
            --
            -- 🔴 A GUARDA POR QUANTIDADE DE DIGITO NAO E DETALHE. Com
            -- `<> ''`, um termo de POUCOS digitos casava quase toda a
            -- base pela clausula do telefone -- MEDIDO em 23/08/2026 com
            -- o catalogo real: "3d" ia de 15 para 60 resultados, "caneta
            -- 3d" de 7 para 59, e "kit de adesivos 3d de microcenas" de 0
            -- para 59 -- porque o digito "3" sozinho aparece em 59 dos 84
            -- telefones deste banco (e "9" aparece em 84).
            --
            -- O LIMIAR E 4, NAO 6: com 6 a busca perde o caso de lembrar
            -- so os 4 ultimos digitos do telefone (ex.: "7777"), que e
            -- como se lembra um numero de cabeca -- MEDIDO acima. E 4 ja
            -- e a convencao deste schema: `get_orders_by_whatsapp_v3` em
            -- 20260323000002_repair_missing_rpcs_v25.sql:147 exige "pelo
            -- menos 4 dígitos" pelo mesmo motivo.
            --
            -- E A GUARDA CONTINUA NECESSARIA, so' com outro limiar: sem
            -- NENHUMA guarda, um termo sem digito (um NOME) reduz o termo
            -- a '' e `LIKE '%%'` casaria TODOS os pedidos por esta
            -- clausula -- o painel passaria a mostrar a lista inteira
            -- para qualquer texto. E' o defeito que o conserto ingenuo
            -- introduz.
            --
            -- O `coalesce` com o jsonb e o MESMO de
            -- `generate_order_otp_v1`/`v2`: pedido gravado pela RPC legada
            -- (que nunca preencheu a coluna) tambem passa a ser achavel.
            --
            -- E SO' QUANDO A BUSCA PARECE TELEFONE (v_parece_telefone, acima):
            -- com letra no termo, os digitos que sobram dele nao sao um
            -- telefone -- ver o numero do pedido ("3884BE") no comeco.
            v_parece_telefone AND length(v_search_digitos) >= 4
            AND regexp_replace(
                  coalesce(o.customer_phone, o.customer_data->>'whatsapp', ''),
                  '[^0-9]', '', 'g'
                ) LIKE '%' || v_search_digitos || '%'
          ) OR
              public.f_unaccent(o.coupon_code) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
              public.f_unaccent(o.tracking_code) ILIKE public.f_unaccent('%' || v_clean_search || '%') OR
              EXISTS (
                  SELECT 1 FROM public.marketplace_order_items oi
                  WHERE oi.order_id = o.id
                    AND public.f_unaccent(oi.product_name) ILIKE public.f_unaccent('%' || v_clean_search || '%')
              )
            )
          )
        -- O pedido que o NUMERO digitado nomeia vem primeiro: os 6 ultimos
        -- caracteres do id, sem caixa (o "#3884BE" do painel, de
        -- numeroDoPedido). Um numero que e' so' digito (um em cada 17
        -- pedidos) tambem casa telefone, e o telefone nao pode empurrar o
        -- pedido para fora da primeira pagina. Sem busca, a ordem e' a de
        -- sempre (o CASE e' 1 para todos).
        ORDER BY
            CASE
                WHEN v_clean_search <> ''
                     AND upper(right(o.id::TEXT, 6)) = upper(v_clean_search)
                THEN 0
                ELSE 1
            END,
            o.created_at DESC,
            -- Desempate pelo id (unico): pedidos do mesmo instante (importacao, balcao, lote) saiam numa ordem que podia
            -- mudar de uma pagina para outra, e a paginacao por OFFSET repetia um e escondia outro (20261399980000).
            -- O pedido do numero digitado continua primeiro e a data continua mandando.
            o.id
        LIMIT p_page_size
        OFFSET v_offset
    ) t;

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
    v_offset INTEGER;
    v_clean_search TEXT;
    v_rating_val INTEGER;
    v_so_pendentes BOOLEAN;
    v_so_sem_resposta BOOLEAN;
    
    -- Metrics
    v_average_rating NUMERIC;
    v_total_verified BIGINT;
    v_total_replied BIGINT;
    -- Globais de verdade (achado 5 da auditoria): mesmas metricas SEM o
    -- WHERE do filtro - os cartoes "Global/no total" param de seguir o filtro.
    v_global_total_count BIGINT;
    v_global_average_rating NUMERIC;
    v_global_total_verified BIGINT;
    v_global_total_replied BIGINT;
BEGIN
    -- Authorization check
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    v_offset := p_page * p_page_size;
    v_clean_search := TRIM(p_search);
    -- Filtro de moderacao (20261399700000): so o texto 'pendente' liga o filtro. NULL, 'todas' e qualquer
    -- outro texto valem 'todas' (o mesmo de antes): nunca erro, e o texto nunca entra em SQL montado.
    v_so_pendentes := COALESCE(p_status = 'pendente', false);
    -- Filtro de resposta (20261399996000): so o texto 'sem_resposta' liga este filtro, pela MESMA regra do sino do painel
    -- (src/lib/avaliacoes-para-atender.ts): sem resposta = merchant_reply IS NULL. Resposta em branco NAO conta como sem resposta.
    v_so_sem_resposta := COALESCE(p_status = 'sem_resposta', false);
    
    IF p_rating = 'all' THEN
        v_rating_val := NULL;
    ELSE
        v_rating_val := p_rating::INTEGER;
    END IF;

    -- Compute total count and metrics in a single query block
    SELECT 
        COUNT(r.id),
        COALESCE(AVG(r.rating), 0.0),
        COUNT(CASE WHEN r.verified = true THEN 1 END),
        COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)
    INTO 
        v_total_count,
        v_average_rating,
        v_total_verified,
        v_total_replied
    FROM public.reviews r
    LEFT JOIN public.profiles p ON p.id = r.user_id
    LEFT JOIN public.produtos prod ON prod.id = r.product_id
    WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
      AND (NOT v_so_pendentes OR r.status = 'pendente')
      AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
      AND (
        v_clean_search = '' OR (
          unaccent(r.comment) ILIKE unaccent('%' || v_clean_search || '%') OR
          unaccent(p.full_name) ILIKE unaccent('%' || v_clean_search || '%') OR
          unaccent(prod.nome) ILIKE unaccent('%' || v_clean_search || '%')
        )
      );

    -- Metricas GLOBAIS (sem filtro) - irmas das filtradas acima
    -- So as PUBLICADAS (20261641000000): a media, o total e as taxas do topo do painel contam o mesmo que a vitrine
    -- mostra. As pendentes (a fila) o painel conta a parte. A lista e o total_count (o paginador) seguem com todas.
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

    -- Fetch paginated data
    SELECT COALESCE(
        jsonb_agg(t),
        '[]'::JSONB
    ) INTO v_data
    FROM (
        SELECT 
            r.*,
            (
                SELECT jsonb_build_object('full_name', p.full_name)
                FROM public.profiles p
                WHERE p.id = r.user_id
            ) AS "user",
            (
                SELECT jsonb_build_object('nome', prod.nome)
                FROM public.produtos prod
                WHERE prod.id = r.product_id
            ) AS "product"
        FROM public.reviews r
        LEFT JOIN public.profiles p ON p.id = r.user_id
        LEFT JOIN public.produtos prod ON prod.id = r.product_id
        WHERE (v_rating_val IS NULL OR r.rating = v_rating_val)
          AND (NOT v_so_pendentes OR r.status = 'pendente')
          AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)
          AND (
            v_clean_search = '' OR (
              unaccent(r.comment) ILIKE unaccent('%' || v_clean_search || '%') OR
              unaccent(p.full_name) ILIKE unaccent('%' || v_clean_search || '%') OR
              unaccent(prod.nome) ILIKE unaccent('%' || v_clean_search || '%')
            )
          )
        ORDER BY r.created_at DESC
        LIMIT p_page_size
        OFFSET v_offset
    ) t;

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
  v_profile_ids uuid[];
  v_product_ids uuid[];
BEGIN
  -- Só o administrador lê a média e as contagens. Mesma guarda da irmã get_admin_reviews_paged.
  -- So as PUBLICADAS entram na conta (20261641000000), o mesmo que a vitrine mostra.
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
  END IF;

  IF p_search IS NOT NULL AND p_search <> '' THEN
    v_search_pattern := '%' || p_search || '%';
    
    SELECT COALESCE(array_agg(id), '{}') INTO v_profile_ids 
    FROM public_profiles 
    WHERE full_name ILIKE v_search_pattern;
    
    SELECT COALESCE(array_agg(id), '{}') INTO v_product_ids 
    FROM produtos 
    WHERE nome ILIKE v_search_pattern;
  END IF;

  RETURN QUERY
  SELECT 
    COALESCE(AVG(r.rating), 0.0)::numeric as average_rating,
    COUNT(CASE WHEN r.verified = true THEN 1 END)::bigint as total_verified,
    COUNT(CASE WHEN r.merchant_reply IS NOT NULL AND TRIM(r.merchant_reply) <> '' THEN 1 END)::bigint as total_replied
  FROM reviews r
  WHERE 
    r.status = 'publicada'
    AND (p_rating IS NULL OR r.rating = p_rating)
    AND (
      p_search IS NULL OR p_search = '' 
      OR r.comment ILIKE v_search_pattern
      OR (v_profile_ids IS NOT NULL AND r.user_id = ANY(v_profile_ids))
      OR (v_product_ids IS NOT NULL AND r.product_id = ANY(v_product_ids))
    );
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
    v_offset INTEGER;
    v_clean_search TEXT;
BEGIN
    -- Authorization check
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    v_offset := p_page * p_page_size;
    v_clean_search := TRIM(p_search);

    -- Compute total count with filters (before pagination)
    SELECT COUNT(q.id) INTO v_total_count
    FROM public.questions q
    LEFT JOIN public.profiles p ON p.id = q.user_id
    LEFT JOIN public.produtos prod ON prod.id = q.product_id
    WHERE (p_filter = 'all' OR NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id))
      AND (
        v_clean_search = '' OR (
          unaccent(q.question) ILIKE unaccent('%' || v_clean_search || '%') OR
          unaccent(p.full_name) ILIKE unaccent('%' || v_clean_search || '%') OR
          unaccent(prod.nome) ILIKE unaccent('%' || v_clean_search || '%')
        )
      );

    -- Fetch paginated data
    SELECT COALESCE(
        jsonb_agg(t),
        '[]'::JSONB
    ) INTO v_data
    FROM (
        SELECT 
            q.*,
            (
                SELECT jsonb_build_object('full_name', p.full_name, 'avatar_url', p.avatar_url)
                FROM public.profiles p
                WHERE p.id = q.user_id
            ) AS "user",
            (
                SELECT jsonb_build_object('nome', prod.nome, 'imagem_url', prod.imagem_url)
                FROM public.produtos prod
                WHERE prod.id = q.product_id
            ) AS "product",
            (
                SELECT COALESCE(
                    jsonb_agg(to_jsonb(a.*) ORDER BY a.created_at ASC),
                    '[]'::JSONB
                )
                FROM public.answers a
                WHERE a.question_id = q.id
            ) AS answers,
            EXISTS (
                SELECT 1 
                FROM public.marketplace_orders o
                JOIN public.marketplace_order_items oi ON oi.order_id = o.id
                WHERE o.user_id = q.user_id
                  AND o.status = 'delivered'
                  AND oi.product_id = q.product_id
            ) AS is_verified
        FROM public.questions q
        LEFT JOIN public.profiles p ON p.id = q.user_id
        LEFT JOIN public.produtos prod ON prod.id = q.product_id
        WHERE (p_filter = 'all' OR NOT EXISTS (SELECT 1 FROM public.answers a WHERE a.question_id = q.id))
          AND (
            v_clean_search = '' OR (
              unaccent(q.question) ILIKE unaccent('%' || v_clean_search || '%') OR
              unaccent(p.full_name) ILIKE unaccent('%' || v_clean_search || '%') OR
              unaccent(prod.nome) ILIKE unaccent('%' || v_clean_search || '%')
            )
          )
        ORDER BY q.created_at DESC
        LIMIT p_page_size
        OFFSET v_offset
    ) t;

    RETURN jsonb_build_object(
        'data', v_data,
        'total_count', v_total_count
    );
END;
$function$;

DO $posvoo_rb_20261710000000$
DECLARE
    v_item record;
    v_hash text;
    v_atributos jsonb;
BEGIN
    FOR v_item IN
        SELECT * FROM (VALUES
            ('orders', 'public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)', 'bfef98c2eeeaf9014d92d3e4cd97764d'),
            ('questions', 'public.get_admin_questions_paged(text,text,integer,integer)', 'b81c0e320713adacfb5bf60ff1a8f100'),
            ('reviews', 'public.get_admin_reviews_paged(text,text,integer,integer,text)', '21ba271d66edd776cab2443d32800db7'),
            ('metrics', 'public.get_reviews_metrics(text,integer)', '971268999fce410628356d65b99fbca5')
        ) AS e(chave, assinatura, hash_esperado)
    LOOP
        SELECT md5(replace(p.prosrc, chr(13), '')),
               to_jsonb(p) - 'prosrc'
          INTO v_hash, v_atributos
        FROM pg_catalog.pg_proc p
        WHERE p.oid = to_regprocedure(v_item.assinatura);

        IF v_hash IS DISTINCT FROM v_item.hash_esperado
           OR v_atributos IS DISTINCT FROM current_setting('ikcous.rpcs1710_rb_' || v_item.chave, true)::jsonb THEN
            RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo esperado e o mesmo contrato.', v_item.assinatura;
        END IF;
    END LOOP;
END;
$posvoo_rb_20261710000000$;

NOTIFY pgrst, 'reload schema';
