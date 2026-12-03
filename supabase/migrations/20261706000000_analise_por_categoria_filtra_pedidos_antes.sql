-- ============================================================================
-- Migration 20261706000000 — analise por categoria filtra pedidos antes
-- ============================================================================
--
-- 1. O DEFEITO QUE ESTA MIGRATION FECHA
--
-- Em bancos grandes (15k-50k pedidos), public.get_category_analytics lia 100%
-- da tabela public.marketplace_order_items e executava GROUP BY + window
-- function (SUM(...) OVER (PARTITION BY i.order_id)) no CTE `fatia` ANTES de
-- juntar com o CTE `pedidos` (que restringe periodo, status e payment_status).
-- Por causa da window function em `fatia`, o planejador do PostgreSQL nao faz
-- pushdown do join com `pedidos` para dentro de `itens`, varrendo dezenas ou
-- centenas de milhares de itens fora do periodo para descartar >95% no final.
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM
--
--   1) Aplica SET LOCAL lock_timeout = '5s' e statement_timeout = '30s'.
--   2) Pre-voo ($preflight_20261706000000$): exige que a funcao exista sem
--      sobrecarga em public, com o corpo vigente da 20261620000000 (md5
--      a332d6b7c4ab58425c60343883d873d6) ou ja o desta migration (md5
--      5dc6dc21398fa35958d1e663e7acbcf7), atributos conhecidos (SECURITY
--      DEFINER, search_path=public, plpgsql, VOLATILE, retorno TABLE) e ACL
--      conhecida (EXECUTE para authenticated e service_role, sem PUBLIC ou
--      anon). Fotografa to_jsonb(p) - 'prosrc' na transacao.
--   3) Redefine public.get_category_analytics(timestamptz, timestamptz) via
--      CREATE OR REPLACE: move o CTE `pedidos` para ANTES de `itens` e faz
--      `itens` ler `FROM pedidos pe JOIN public.marketplace_order_items oi ON
--      oi.order_id = pe.id LEFT JOIN public.produtos p ON oi.product_id = p.id`
--      (usando idx_marketplace_order_items_order_id ja existente na baseline).
--      Assinatura, colunas, SECURITY DEFINER, search_path, guardas is_admin()
--      e is_admin_atual(), expressao de rateio, maior resto no centavo, media
--      por pedido, ordenacao, OID, dono e ACL ficam 100% inalterados.
--   4) Pos-voo ($posvoo_20261706000000$): confirma o md5 novo e igualdade
--      byte a byte de to_jsonb(p) - 'prosrc' contra a fotografia do pre-voo.
--   5) Recarrega o cache de schema do PostgREST (NOTIFY pgrst).
--
-- 3. DADOS EXISTENTES
--
-- Nenhuma linha de pedido, item ou produto e lida para reescrita nem alterada.
-- Como marketplace_orders.id e chave primaria unica e a window function em
-- `fatia` particiona exclusivamente por i.order_id, filtrar `pedidos` antes
-- de `itens` produz exatamente o mesmo conjunto de linhas e o mesmo valor no
-- centavo para todo pedido existente (inclusive subtotal zero e item sem
-- produto vinculado).
--
-- 4. IDEMPOTENCIA
--
-- Reaplicar deixa exatamente o mesmo estado: o pre-voo aceita tanto o corpo
-- vigente da 20261620000000 quanto o corpo desta migration, e CREATE OR
-- REPLACE substitui somente o prosrc sem tocar em grants, dono ou OID.
--
-- 5. FORA DO ESCOPO
--
--   - Nenhum indice novo e criado aqui (os indices aditivos ficam na 20261705).
--   - Nenhuma alteracao em get_admin_orders_paged, frontend, tipos ou ACL.
--   - Nenhum backfill ou escrita de dado.
--
-- 6. COMO APLICAR
--
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa): quem abre
-- a transacao e o aplicador (workflow aplicar-migrations.yml ou
-- `node scripts/db-apply.cjs 20261706000000_analise_por_categoria_filtra_pedidos_antes.sql`).
--
-- 7. FICHA DE VERIFICACAO POS-APLICACAO
--
--   - Antes: scripts/publicacao/consultas/256b-antes-analise-por-categoria-filtra-pedidos-antes-base-vigente.sql
--   - Depois: scripts/publicacao/consultas/256a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado.sql
--   - Manual: SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
--             WHERE oid = to_regprocedure('public.get_category_analytics(timestamp with time zone,timestamp with time zone)');
--             -- esperado: 5dc6dc21398fa35958d1e663e7acbcf7
--
-- 8. ROLLBACK
--
-- rollback-manual-20261706000000_analise_por_categoria_filtra_pedidos_antes.sql
-- devolve o corpo de get_category_analytics da 20261620000000 byte a byte
-- (md5 a332d6b7c4ab58425c60343883d873d6), sem tocar em dados; deve rodar ANTES
-- de qualquer rollback da 20261620000000.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261706000000$
DECLARE
    v_oid oid;
    v_corpo_conhecido boolean;
    v_atributos jsonb;
BEGIN
    SELECT p.oid,
           COALESCE(md5(replace(p.prosrc, chr(13), '')) IN (e.hash_vigente, e.hash_desta), false),
           to_jsonb(p) - 'prosrc'
      INTO v_oid, v_corpo_conhecido, v_atributos
    FROM (VALUES
        ('public.get_category_analytics(timestamp with time zone,timestamp with time zone)', 'a332d6b7c4ab58425c60343883d873d6', '5dc6dc21398fa35958d1e663e7acbcf7')
    ) AS e(assinatura, hash_vigente, hash_desta)
    LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(e.assinatura);

    IF NOT v_corpo_conhecido OR v_oid IS NULL THEN
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo de get_category_analytics ausente ou diferente das versoes esperadas.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc p
        JOIN pg_catalog.pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND p.prosecdef
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.provolatile = 'v'
          AND NOT p.proisstrict
          AND p.proretset
          AND pg_get_function_arguments(p.oid) =
              'start_date timestamp with time zone, end_date timestamp with time zone'
          AND pg_get_function_result(p.oid) =
              'TABLE(name text, value numeric, orders bigint, avg_ticket numeric)'
          AND (SELECT count(*) FROM pg_catalog.pg_proc q
                WHERE q.pronamespace = 'public'::regnamespace
                  AND q.proname = 'get_category_analytics') = 1
          AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND has_function_privilege('service_role', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT EXISTS (
              SELECT 1
              FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
              WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
          )
    ) THEN
        RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: assinatura, atributos ou ACL de get_category_analytics divergem do esperado.';
    END IF;

    PERFORM set_config('ikcous.cat_analytics_1706', v_atributos::text, true);
END;
$preflight_20261706000000$;

CREATE OR REPLACE FUNCTION public.get_category_analytics(start_date timestamp with time zone, end_date timestamp with time zone)
 RETURNS TABLE(name text, value numeric, orders bigint, avg_ticket numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
BEGIN
    -- Guarda de autorização: SECURITY DEFINER ignora o RLS das três tabelas
    -- abaixo, então quem autoriza é esta linha.
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    RETURN QUERY
    WITH pedidos AS (
        SELECT o.id, o.total
        FROM public.marketplace_orders o
        WHERE o.created_at >= start_date AND o.created_at <= end_date
          AND o.status NOT IN ('cancelled', 'returned')
          -- Mesmo critério de dinheiro reconhecido de
          -- get_admin_analytics_v2 (as três portas, sem IS NULL —
          -- caractere a caractere com a 20261022).
          AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    ),
    itens AS (
        SELECT
            oi.order_id,
            CASE WHEN p.id IS NULL THEN 'Sem produto vinculado'
                 ELSE COALESCE(p.categoria, 'Geral')
            END::text AS nome_categoria,
            oi.price * oi.quantity AS valor_item
        FROM pedidos pe
        JOIN public.marketplace_order_items oi ON oi.order_id = pe.id
        LEFT JOIN public.produtos p ON oi.product_id = p.id
    ),
    fatia AS (
        -- Subtotal da categoria no pedido e subtotal de TODOS os itens do
        -- pedido — a fração entre os dois é a fatia do `total` que cabe à
        -- categoria (o rateio reparte cupom e frete na proporção do que
        -- foi vendido).
        SELECT
            i.order_id,
            i.nome_categoria,
            SUM(i.valor_item) AS subtotal_categoria,
            SUM(SUM(i.valor_item)) OVER (PARTITION BY i.order_id)
                AS subtotal_pedido
        FROM itens i
        GROUP BY i.order_id, i.nome_categoria
    ),
    exato AS (
        -- O valor de cada categoria sem arredondar (a soma das fatias dela).
        -- Pedido de subtotal zero dá fatia NULL: conta no número de pedidos e
        -- não inventa dinheiro.
        SELECT
            f.nome_categoria,
            SUM(p.total * f.subtotal_categoria
                / NULLIF(f.subtotal_pedido, 0)) AS valor_exato,
            COUNT(DISTINCT f.order_id)::bigint AS num_pedidos
        FROM fatia f
        JOIN pedidos p ON p.id = f.order_id
        GROUP BY f.nome_categoria
    ),
    centavos AS (
        -- Maior resto (20261620000000): o piso de cada categoria em centavos,
        -- quantos centavos faltam para fechar o total arredondado e a fila de
        -- quem recebe cada um (maior resto primeiro; empate: maior valor,
        -- depois o nome, para o resultado não mudar entre duas leituras).
        SELECT
            e.nome_categoria,
            e.num_pedidos,
            e.valor_exato,
            FLOOR(e.valor_exato * 100) AS piso,
            ROUND(SUM(e.valor_exato) OVER () * 100)
                - SUM(FLOOR(e.valor_exato * 100)) OVER () AS faltam,
            ROW_NUMBER() OVER (
                ORDER BY e.valor_exato * 100 - FLOOR(e.valor_exato * 100) DESC NULLS LAST,
                         e.valor_exato DESC NULLS LAST,
                         e.nome_categoria
            ) AS fila_do_resto
        FROM exato e
    ),
    rateado AS (
        SELECT
            c.nome_categoria,
            ROUND((c.piso + CASE WHEN c.fila_do_resto <= c.faltam THEN 1 ELSE 0 END) / 100, 2)
                AS valor_total,
            c.num_pedidos
        FROM centavos c
    )
    SELECT
        r.nome_categoria,
        r.valor_total,
        r.num_pedidos,
        ROUND(r.valor_total / r.num_pedidos, 2) AS ticket_medio
    FROM rateado r
    ORDER BY 2 DESC;
END;
$$;

DO $posvoo_20261706000000$
DECLARE
    v_hash text;
    v_atributos jsonb;
BEGIN
    SELECT md5(replace(p.prosrc, chr(13), '')),
           to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
    FROM pg_catalog.pg_proc p
    WHERE p.oid = to_regprocedure('public.get_category_analytics(timestamp with time zone,timestamp with time zone)');

    IF v_hash IS DISTINCT FROM '5dc6dc21398fa35958d1e663e7acbcf7'
       OR v_atributos IS DISTINCT FROM current_setting('ikcous.cat_analytics_1706', true)::jsonb THEN
        RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: get_category_analytics nao ficou com o corpo esperado e o mesmo contrato.';
    END IF;
END;
$posvoo_20261706000000$;

NOTIFY pgrst, 'reload schema';
