-- ============================================================================
-- Migration 20261712000000 - os numeros do CRM e do painel fecham com a lista de clientes
-- (Relatorios, Clientes e Analise por categoria; numeros que a lojista le; so LEITURA)
-- ============================================================================
--
-- 1. OS TRES DEFEITOS (medidos pelo cetico Opus da caca de 09/12/2026, so no codigo e nas fichas)
--
--   (3) "Pediu e nao pagou" repete quem ja comprou. crm__pedidos_nao_pagos (corpo da 20261183000000) monta a chave de quem nao tem conta com o
--       numero CRU do pedido ('wa:' || t.wa, as vezes com o 55 do DDI); crm__vendas (desde 20261399990000) corta o 55 ('wa:' || wa_chave). A
--       cliente que PAGOU com (34) 96666-0000 e deixou outro pedido sem pagar digitado com +55 34 96666-0000 virava DUAS pessoas: a compradora e
--       "pediu e nao pagou", com o botao de cobranca no WhatsApp para quem ja pagou. Dois pedidos sem pagar do mesmo numero (um com 55, outro
--       sem) viravam dois cartoes.
--   (2) O topo da tela Clientes e a Analise por categoria contam o pedido DEVOLVIDO a mao. A devolucao concluida com reembolso manual que cobre o
--       total deixa o pedido 'delivered' e pago; crm__vendas (20261412000000) o exclui por um NOT EXISTS, mas get_admin_analytics_v2 (corpo da
--       20261683000000) e get_category_analytics (corpo da 20261706000000) nao. Resultado: o topo da tela Clientes mostrava 1 pedido e ticket R$ 200
--       enquanto a lista da mesma tela mostrava R$ 0 e 0 pedidos; "Vendas por categoria" somava R$ 200 enquanto o topo dos Relatorios mostrava R$ 0.
--   (4) "Pedidos em aberto agora" (crm_visao -> pipeline, corpo da 20261691000000) exclui 'aguardando', 'expirado' e 'recusado' mas esquece
--       'estornado': o pedido pago e estornado por inteiro que segue 'processing' continuava contando como aberto (e, depois de 2 dias, como
--       "parado"), enquanto o Inicio (painel_inicio, 20261688000000) ja o tira. As duas telas discordavam do mesmo pedido.
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM (quatro CREATE OR REPLACE FUNCTION; nenhuma tabela, coluna, indice, GRANT ou REVOKE)
--
--   1) SET LOCAL lock_timeout = '5s' e statement_timeout = '30s'.
--   2) Pre-voo ($preflight_20261712$): para cada uma das quatro funcoes exige que exista sem sobrecarga, com o corpo vigente de antes (md5 abaixo)
--      ou ja o desta migration, os atributos de sempre (linguagem, SECURITY DEFINER ou nao, volatilidade, search_path, argumentos, retorno) e a
--      ACL conhecida (PUBLIC e anon sem EXECUTE; authenticated com, exceto no ajudante crm__pedidos_nao_pagos, fechado a ele desde a 20261183000000);
--      exige as colunas e funcoes que os corpos leem; fotografa to_jsonb(p) - 'prosrc' de cada uma.
--   3) crm__pedidos_nao_pagos: UMA troca. A chave de quem nao tem conta passa de 'wa:' || t.wa para 'wa:' || t.wa_chave (o numero SEM o 55, a mesma
--      regra de crm__vendas e de crm__nunca_comprou). `whatsapp` (o que se exibe e se cobra) continua o numero original do pedido.
--   4) get_admin_analytics_v2: o NOT EXISTS de crm__vendas (20261412000000) entra, caractere a caractere, nas TRES contas que alimentam o topo de
--      Clientes: o mes (ultimos 30 dias) e o mes anterior (receita, pedidos e as tendencias deles) e o total de todo o periodo (receita, pedidos
--      e ticket medio). `executive.activeCustomers`, a conta de HOJE e de ONTEM, o historico por dia, o ranking, o estoque e as demais chaves
--      NAO mudam um byte.
--   5) get_category_analytics: o mesmo NOT EXISTS no CTE `pedidos` (o pedido devolvido a mao sai do faturamento, do numero de pedidos e do ticket
--      de cada categoria; o rateio, o maior resto no centavo e a ordenacao nao mudam).
--   6) crm_visao: UMA troca no pipeline, 'estornado' entra no NOT IN (os mesmos quatro de painel_inicio). O resto do corpo nao muda um byte.
--   7) Conferencia ($conferencia_20261712$): os quatro corpos sao os desta migration, os atributos sao os da fotografia e a ACL e a de antes.
--   8) NOTIFY pgrst, 'reload schema'.
--
--   md5 dos corpos (md5(replace(prosrc, E'\r', '')), como o pre-voo de cada migration vizinha):
--     crm__pedidos_nao_pagos  antes cb48ff1b4cae231cf79a965f06578f82  depois 858e73fe39aaf382c13b0816641c40ed
--     get_admin_analytics_v2  antes 9627425f2817d46914f5e74d1fdb0a4f  depois 81e6e0845cef1b706a005a2296babc25
--     get_category_analytics  antes 5dc6dc21398fa35958d1e663e7acbcf7  depois 4c0e86661d91df7a36d1c91c58eb96bd
--     crm_visao               antes 03f22ccab2125d9618948f3a7b0dff51  depois 7aaafe7aa1ebbba4ae80e7af2c0cfb76
--
-- 3. DADOS EXISTENTES
--
-- Nenhuma linha e escrita nem reescrita: so o texto de quatro funcoes de leitura muda. Pedido, devolucao e estorno que ja existem nao sao tocados.
-- O que muda e o que a lojista le na proxima chamada: (3) a compradora some de "Pediu e nao pagou" (e o cartao dela passa a ser um so, com os
-- pedidos somados); (2) o pedido ja devolvido por inteiro a mao sai dos numeros do topo de Clientes e da Analise por categoria; (4) o pedido pago e
-- estornado por inteiro sai de "Pedidos em aberto agora". Nada disso apaga o pedido: ele segue na lista de pedidos e no Financeiro.
--
-- 4. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita tanto o corpo de antes quanto o desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado (reaplicar nao
-- muda hash, atributo nem ACL). Sem BEGIN/COMMIT de nivel superior (regra da casa, AGENTS.md): quem abre a transacao e o aplicador
-- (scripts/db-apply.cjs ou aplicar-migrations.yml); pre-voo, as quatro trocas de corpo e a conferencia caem juntos ou nao caem. Se qualquer
-- passo falhar, NENHUMA das quatro funcoes fica trocada. Aditiva e sem DROP: nao apaga tabela, coluna nem dado.
--
-- 5. FORA DO ESCOPO (deliberado)
--
--   - A conta de HOJE e de ONTEM de get_admin_analytics_v2, executive.activeCustomers e o historico por dia seguem contando o pedido devolvido a
--     mao (nao estavam no defeito medido; mudar e decisao a parte).
--   - Os achados 1 (CSV do contador) e 5 (receita dos grupos em 24 meses) da mesma caca nao entram aqui.
--   - Plumbing de release (fichas 264a/264b, canais-de-backend, nivel-exigido, db-apply) fica para o passo de publicar.
--   - Aplicar em banco nenhum: este arquivo so entra no repositorio.
--
-- 6. COMO APLICAR
--
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa). Local/dev: `node scripts/db-apply.cjs <este arquivo>`. Em loja: so pelo
-- workflow aplicar-migrations.yml (prova BEGIN/ROLLBACK antes do apply). Depois da 20261711000000.
--
-- 7. FICHA DE VERIFICACAO
--
--   1. SELECT proname, md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--        AND proname IN ('crm__pedidos_nao_pagos', 'get_admin_analytics_v2', 'get_category_analytics', 'crm_visao') ORDER BY 1;
--      -- esperado: os quatro "depois" da lista acima.
--   2. proacl, prosecdef e proconfig das quatro iguais antes e depois.
--   PROVA VIVA: tests/banco/os-numeros-do-crm-e-do-painel-fecham-com-a-lista-viva.cjs (rpc-ci).
--
-- 8. ROLLBACK
--
-- rollback-manual-20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql devolve os quatro corpos de antes BYTE A BYTE (os "antes" da
-- lista acima, copiados da ultima migration que define cada um: 20261183000000, 20261683000000, 20261706000000 e 20261691000000), sem tocar em
-- dados. Roda ANTES de qualquer rollback dessas quatro migrations.
-- ============================================================================


SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261712$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_nome text;
  v_atributos jsonb := '{}'::jsonb;
  v_falta text;
BEGIN
  FOR r IN
    SELECT h.assinatura, h.hash_antes, h.hash_depois, a.lang, a.secdef, a.vol, a.retset, a.args, a.res, a.authenticated_executa
      FROM (VALUES
           ('public.crm__pedidos_nao_pagos(timestamp with time zone)', 'cb48ff1b4cae231cf79a965f06578f82', '858e73fe39aaf382c13b0816641c40ed'),
           ('public.get_admin_analytics_v2(integer)', '9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25'),
           ('public.get_category_analytics(timestamp with time zone,timestamp with time zone)', '5dc6dc21398fa35958d1e663e7acbcf7', '4c0e86661d91df7a36d1c91c58eb96bd'),
           ('public.crm_visao(date,date)', '03f22ccab2125d9618948f3a7b0dff51', '7aaafe7aa1ebbba4ae80e7af2c0cfb76')
           ) AS h(assinatura, hash_antes, hash_depois)
      JOIN (VALUES
           ('public.crm__pedidos_nao_pagos(timestamp with time zone)', 'sql', false, 's', true, 'p_ate timestamp with time zone', 'TABLE(chave text, user_id uuid, nome text, whatsapp text, email text, pedidos integer, valor_em_aberto numeric, canal_preferido text, ultimo_pedido timestamp with time zone)', false),
           ('public.get_admin_analytics_v2(integer)', 'plpgsql', true, 'v', false, 'p_limit_days integer DEFAULT 90', 'json', true),
           ('public.get_category_analytics(timestamp with time zone,timestamp with time zone)', 'plpgsql', true, 'v', true, 'start_date timestamp with time zone, end_date timestamp with time zone', 'TABLE(name text, value numeric, orders bigint, avg_ticket numeric)', true),
           ('public.crm_visao(date,date)', 'plpgsql', true, 's', false, 'p_inicio date, p_fim date', 'jsonb', true)
           ) AS a(assinatura, lang, secdef, vol, retset, args, res, authenticated_executa)
        ON a.assinatura = h.assinatura
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    v_nome := split_part(split_part(r.assinatura, '(', 1), '.', 2);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % nao existe.', r.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = v_nome) <> 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem sobrecarga em public - meca a loja e revise antes de aplicar.', v_nome;
    END IF;

    -- Corpo identificado pelo CONTEUDO (md5 sem CR): o de antes (aplica) ou o de depois (reaplicar e no-op).
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_oid;
    IF v_hash IS NULL OR v_hash NOT IN (r.hash_antes, r.hash_depois) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o de antes (%) nem o de depois (%) - capture o corpo vivo e revise antes de aplicar.', v_nome, COALESCE(v_hash, 'ausente'), r.hash_antes, r.hash_depois;
    END IF;

    -- Atributos que o CREATE OR REPLACE reescreve: tem de ser os de sempre.
    IF NOT EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
          WHERE p.oid = v_oid
            AND l.lanname = r.lang
            AND p.prokind = 'f'
            AND p.prosecdef = r.secdef
            AND p.provolatile = r.vol
            AND NOT p.proisstrict
            AND p.proretset = r.retset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_arguments(p.oid) = r.args
            AND pg_get_function_result(p.oid) = r.res
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de % (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou retorno) nao sao os conhecidos - meca a loja e revise antes de aplicar.', v_nome;
    END IF;

    -- ACL: PUBLIC e anon nunca; authenticated so nas tres RPCs do painel (o ajudante crm__pedidos_nao_pagos e fechado a ele).
    IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
       OR has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('authenticated', v_oid, 'EXECUTE') IS DISTINCT FROM r.authenticated_executa THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de % nao e a conhecida (PUBLIC e anon sem EXECUTE; authenticated %) - meca a loja e revise.', v_nome, CASE WHEN r.authenticated_executa THEN 'com' ELSE 'sem' END;
    END IF;

    -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
    SELECT v_atributos || jsonb_build_object(r.assinatura, to_jsonb(p) - 'prosrc') INTO v_atributos FROM pg_proc p WHERE p.oid = v_oid;
  END LOOP;
  PERFORM set_config('ikcous.r0912_20261712_atributos', v_atributos::text, true);

  -- O PL/pgSQL e o SQL so acusam coluna ausente na hora de EXECUTAR, nao ao criar: confere antes.
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['marketplace_orders.id', 'marketplace_orders.total', 'marketplace_orders.status', 'marketplace_orders.payment_status',
                      'marketplace_orders.customer_data', 'marketplace_orders.expires_at', 'marketplace_orders.created_at',
                      'order_refunds.order_id', 'order_refunds.amount', 'order_refunds.status',
                      'devolucoes.order_id', 'devolucoes.valor_reembolso', 'devolucoes.status', 'devolucoes.reembolso_manual']) AS d(item)
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.' || split_part(d.item, '.', 1))
              AND a.attname = split_part(d.item, '.', 2)
              AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que os corpos leem nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['public.crm__vendas(timestamptz)', 'public.crm__clientes_rfm(timestamptz)', 'public.crm__nunca_comprou(timestamptz)',
                      'public.fin__dia(timestamptz)', 'public.fin__hoje()', 'public.is_admin()', 'public.is_admin_atual()']) AS d(item)
   WHERE to_regprocedure(d.item) IS NULL;
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: funcoes que os corpos chamam nao existem: % - aplique as migrations anteriores antes.', v_falta;
  END IF;
END $preflight_20261712$;

-- crm__pedidos_nao_pagos: o corpo vigente de antes, com SO a troca declarada no cabecalho.
CREATE OR REPLACE FUNCTION public.crm__pedidos_nao_pagos(p_ate timestamptz)
RETURNS TABLE (
  chave text, user_id uuid, nome text, whatsapp text, email text,
  pedidos integer, valor_em_aberto numeric, canal_preferido text, ultimo_pedido timestamptz
)
LANGUAGE sql STABLE SET search_path = public
AS $$
  WITH vendas AS (
    SELECT * FROM public.crm__vendas(p_ate)
  ), pagas AS (
    SELECT DISTINCT chave FROM vendas WHERE chave IS NOT NULL
  ), wa_da_conta_paga AS (
    -- N4 (re-revisão de risco): `wa_chave` compara SEM o "55" quando o
    -- número tem DDI (12-13 dígitos) — o MESMO WhatsApp gravado uma vez com
    -- conta (sem DDI) e outra num balcão (com "+55", ou vice-versa) não pode
    -- virar duas pessoas. `wa` (exibido) continua o valor ORIGINAL captado.
    SELECT DISTINCT ON (wa_chave)
           CASE WHEN length(v.whatsapp) IN (12, 13) AND left(v.whatsapp, 2) = '55'
                THEN substring(v.whatsapp FROM 3) ELSE v.whatsapp END AS wa_chave,
           v.user_id
      FROM vendas v
     WHERE v.whatsapp IS NOT NULL AND v.user_id IS NOT NULL
     ORDER BY wa_chave, v.pago_em DESC
  ), todos AS (
    SELECT o.id, o.total::numeric AS total, o.canal, o.user_id, o.created_at,
           o.payment_status, o.status, o.expires_at,
           NULLIF(btrim(o.customer_name), '') AS nome,
           w.wa,
           CASE WHEN length(w.wa) IN (12, 13) AND left(w.wa, 2) = '55'
                THEN substring(w.wa FROM 3) ELSE w.wa END AS wa_chave,
           NULLIF(btrim(COALESCE(o.customer_data ->> 'email', '')), '') AS email
      FROM public.marketplace_orders o
      CROSS JOIN LATERAL (
        SELECT NULLIF(regexp_replace(COALESCE(o.customer_data ->> 'whatsapp', ''), '\D', '', 'g'), '') AS wa
      ) w
     WHERE o.created_at <= p_ate
  ), wa_de_qualquer_pedido AS (
    -- Achado 7 (revisão de risco): sem NENHUM pedido pago, a fusão de
    -- `vendas` (só paga) fica vazia para este grupo inteiro — sem este
    -- ajudante, a MESMA pessoa que pediu uma vez com conta e outra só pelo
    -- WhatsApp do balcão (nenhuma das duas paga) virava DOIS registros.
    -- Só entra quando `wa_da_conta_paga` não resolveu aquele número.
    SELECT DISTINCT ON (t.wa_chave) t.wa_chave, t.user_id
      FROM todos t
     WHERE t.wa_chave IS NOT NULL AND t.user_id IS NOT NULL
     ORDER BY t.wa_chave, t.created_at DESC
  ), identificados AS (
    SELECT t.*,
           -- 20261712000000: a chave do WhatsApp sem conta sai SEM o 55 (wa_chave), a mesma de crm__vendas (20261399990000):
           -- quem pagou com o numero sem DDI e deixou outro pedido sem pagar digitado com +55 e UMA pessoa, nao duas.
           -- `whatsapp` (o que se exibe e se cobra) continua o numero original do pedido.
           COALESCE(t.user_id::text, wp.user_id::text, wq.user_id::text,
                    CASE WHEN t.wa_chave IS NOT NULL THEN 'wa:' || t.wa_chave END) AS chave_calc,
           COALESCE(t.user_id, wp.user_id, wq.user_id) AS uid
      FROM todos t
      LEFT JOIN wa_da_conta_paga wp ON wp.wa_chave = t.wa_chave AND t.user_id IS NULL
      LEFT JOIN wa_de_qualquer_pedido wq
             ON wq.wa_chave = t.wa_chave AND t.user_id IS NULL AND wp.user_id IS NULL
  ), agregados AS (
    SELECT i.chave_calc AS chave,
           (array_agg(i.uid ORDER BY i.created_at DESC) FILTER (WHERE i.uid IS NOT NULL))[1] AS user_id,
           (array_agg(i.nome ORDER BY i.created_at DESC) FILTER (WHERE i.nome IS NOT NULL))[1] AS nome,
           (array_agg(i.wa ORDER BY i.created_at DESC) FILTER (WHERE i.wa IS NOT NULL))[1] AS whatsapp,
           (array_agg(i.email ORDER BY i.created_at DESC) FILTER (WHERE i.email IS NOT NULL))[1] AS email,
           count(*)::integer AS pedidos,
           -- Achado 2 (revisão de risco): cancelar NÃO muda payment_status
           -- (fica 'aguardando' para sempre — update_order_status_atomic só
           -- mexe em status/estoque) e a varredura de expiração só varre
           -- status='pending'; sem os dois filtros extras, um pedido morto
           -- (cancelado, ou uma reserva online já vencida que o cron ainda
           -- não varreu) inflava "valor em aberto" com dinheiro que não tem
           -- mais chance nenhuma de virar pagamento.
           COALESCE(sum(i.total) FILTER (
             WHERE i.payment_status = 'aguardando'
               AND i.status NOT IN ('cancelled', 'returned')
               AND (i.expires_at IS NULL OR i.expires_at > now())
           ), 0) AS valor_em_aberto,
           mode() WITHIN GROUP (ORDER BY i.canal) AS canal_preferido,
           max(i.created_at) AS ultimo_pedido
      FROM identificados i
     WHERE i.chave_calc IS NOT NULL
       AND i.chave_calc NOT IN (SELECT chave FROM pagas)
     GROUP BY i.chave_calc
    -- Re-revisão de risco (N1, 27/09/2026): regressão da própria correção do
    -- achado 7. `pagas` só sabe excluir pela chave que crm__vendas calculou
    -- (sem a fusão NOVA desta migration) — quando a fusão wa→conta junta um
    -- pedido NÃO pago (ex.: app) com um pedido QUE crm__vendas RECONHECE
    -- como pago (ex.: balcão avulso, mesmo WhatsApp), a chave fundida (o
    -- user_id) não bate com a chave estreita ('wa:...') que está em `pagas`
    -- — a identidade "vazava" para pediu_nao_pagou mesmo já sendo compradora.
    -- `HAVING`: se QUALQUER pedido do grupo fundido é um dos pedidos que
    -- `vendas` (crm__vendas) reconhece como pago, o grupo inteiro sai daqui
    -- — a pessoa já é comprador, não é "quem pediu e não pagou".
    HAVING bool_and(i.id NOT IN (SELECT v.order_id FROM vendas v))
  )
  -- Achado 8 (revisão de risco): equipe/admin também não pode aparecer
  -- aqui — mesma dupla checagem de crm__nunca_comprou (profiles.role E
  -- auth.users.raw_app_meta_data->>'role', o que is_admin() lê de fato).
  SELECT a.chave, a.user_id, a.nome, a.whatsapp, a.email, a.pedidos,
         a.valor_em_aberto, a.canal_preferido, a.ultimo_pedido
    FROM agregados a
    LEFT JOIN public.profiles pr ON pr.id = a.user_id
    LEFT JOIN auth.users au ON au.id = a.user_id
   WHERE COALESCE(pr.role, 'customer') = 'customer'
     AND COALESCE(au.raw_app_meta_data ->> 'role', 'customer') NOT IN ('admin', 'gerente', 'vendedor')
$$;

-- get_admin_analytics_v2: o corpo vigente de antes, com SO a troca declarada no cabecalho.
CREATE OR REPLACE FUNCTION public.get_admin_analytics_v2(p_limit_days integer DEFAULT 90)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
    result json;
    active_users_count int;
    low_stock_count int;

    -- Today stats
    today_revenue numeric;
    today_count bigint;
    today_pending bigint;
    yesterday_revenue numeric;
    yesterday_count bigint;
    today_rev_trend numeric;
    today_count_trend numeric;

    -- month stats (rolling 30 days)
    month_revenue numeric;
    month_count bigint;
    prev_month_revenue numeric;
    prev_month_count bigint;
    month_rev_trend numeric;
    month_count_trend numeric;

    -- executive stats (all-time)
    total_rev numeric;
    total_ord bigint;

    -- avg ticket (all-time)
    avg_ticket numeric;

    -- active customers (all-time)
    active_customers bigint;

    -- inventory values
    inv_cost_total numeric;
    inv_value_total numeric;
    inv_revenue_total numeric;
    inv_revenue_without_cost numeric;
    inv_products_without_cost bigint;
    inv_products_with_cost bigint;

    -- lists
    rev_history json;
    top_prods json;

    -- dinheiro reconhecido: pedido concluído e cobrança paga fora do prazo,
    -- mesmo com o pedido cancelado (achados 2 e 3, 22/08/2026)
    delivered_total bigint;
    paid_on_cancelled bigint;

    -- produtos vendidos SEM custo cadastrado: ficam fora do lucro e do top 5 (20261234000000)
    products_without_cost bigint;
BEGIN
    -- 0. Security Check
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- 1. Today vs Yesterday (Same period)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO today_revenue, today_count
    FROM public.marketplace_orders
    WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO yesterday_revenue, yesterday_count
    FROM public.marketplace_orders
    WHERE created_at >= date_trunc('day', (now() - interval '1 day') AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
    AND created_at < now() - interval '1 day'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    today_rev_trend := CASE WHEN yesterday_revenue > 0 THEN ((today_revenue - yesterday_revenue) / yesterday_revenue) * 100 ELSE (CASE WHEN today_revenue > 0 THEN 100 ELSE 0 END) END;
    today_count_trend := CASE WHEN yesterday_count > 0 THEN ((today_count::numeric - yesterday_count::numeric) / yesterday_count::numeric) * 100 ELSE (CASE WHEN today_count > 0 THEN 100 ELSE 0 END) END;

    SELECT COUNT(*) INTO today_pending
    FROM public.marketplace_orders
    WHERE status in ('pending', 'new', 'processing');

    -- 2. month vs Previous Month (Rolling 30 Days)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO month_revenue, month_count
    FROM public.marketplace_orders
    WHERE created_at >= now() - interval '30 days'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    -- 20261712000000: o pedido DEVOLVIDO a mao por inteiro (devolucao concluida com reembolso manual cobrindo o total) sai da conta, como em
    -- crm__vendas (20261412000000): o pedido segue entregue e pago, mas o dinheiro voltou. Mesmo NOT EXISTS, caractere a caractere.
    AND NOT EXISTS (
      SELECT 1
        FROM public.devolucoes d
       WHERE d.order_id = marketplace_orders.id AND d.status = 'concluida' AND d.reembolso_manual
       GROUP BY d.order_id
      HAVING sum(d.valor_reembolso) > 0
         AND sum(d.valor_reembolso) + COALESCE((
               SELECT sum(r.amount) FROM public.order_refunds r
                WHERE r.order_id = marketplace_orders.id AND r.status = 'concluido'
             ), 0) >= marketplace_orders.total::numeric
    );

    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO prev_month_revenue, prev_month_count
    FROM public.marketplace_orders
    WHERE created_at >= now() - interval '60 days'
    AND created_at < now() - interval '30 days'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    AND NOT EXISTS (
      SELECT 1
        FROM public.devolucoes d
       WHERE d.order_id = marketplace_orders.id AND d.status = 'concluida' AND d.reembolso_manual
       GROUP BY d.order_id
      HAVING sum(d.valor_reembolso) > 0
         AND sum(d.valor_reembolso) + COALESCE((
               SELECT sum(r.amount) FROM public.order_refunds r
                WHERE r.order_id = marketplace_orders.id AND r.status = 'concluido'
             ), 0) >= marketplace_orders.total::numeric
    );

    month_rev_trend := CASE WHEN prev_month_revenue > 0 THEN ((month_revenue - prev_month_revenue) / prev_month_revenue) * 100 ELSE (CASE WHEN month_revenue > 0 THEN 100 ELSE 0 END) END;
    month_count_trend := CASE WHEN prev_month_count > 0 THEN ((month_count::numeric - prev_month_count::numeric) / prev_month_count::numeric) * 100 ELSE (CASE WHEN month_count > 0 THEN 100 ELSE 0 END) END;

    -- 3. Executive Metrics (All-time total metrics)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO total_rev, total_ord
    FROM public.marketplace_orders
    WHERE status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    AND NOT EXISTS (
      SELECT 1
        FROM public.devolucoes d
       WHERE d.order_id = marketplace_orders.id AND d.status = 'concluida' AND d.reembolso_manual
       GROUP BY d.order_id
      HAVING sum(d.valor_reembolso) > 0
         AND sum(d.valor_reembolso) + COALESCE((
               SELECT sum(r.amount) FROM public.order_refunds r
                WHERE r.order_id = marketplace_orders.id AND r.status = 'concluido'
             ), 0) >= marketplace_orders.total::numeric
    );

    avg_ticket := CASE WHEN total_ord > 0 THEN total_rev / total_ord ELSE 0 END;

    SELECT COUNT(DISTINCT COALESCE(user_id::text, customer_data->>'email', customer_data->>'whatsapp'))
    INTO active_customers
    FROM public.marketplace_orders
    WHERE status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    SELECT COUNT(*) INTO active_users_count FROM public.profiles;

    -- Estoque efetivo: soma dos `stock_increment` das variantes ATIVAS
    -- quando existe ao menos uma variante ativa; senão a coluna
    -- `produtos.estoque` crua. É a MESMA regra de src/lib/mappers.ts:98-107
    -- (mapProductFromDB), que o cartão do produto, o formulário e a loja já
    -- usam — antes esta função lia a coluna crua e divergia (achado 13,
    -- 20/08/2026). Calculada uma única vez e usada nos dois agregados
    -- abaixo (estoque baixo, custo/valor de estoque).
    WITH estoque_efetivo AS (
        SELECT
            p.custo,
            p.preco_venda,
            p.estoque_minimo,
            CASE
                WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_ativas, 0)
                ELSE p.estoque
            END AS estoque,
            CASE
                WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_venda, 0)
                ELSE p.preco_venda * p.estoque
            END AS faturamento
        FROM public.produtos p
        LEFT JOIN LATERAL (
            SELECT
                COUNT(*) FILTER (WHERE pv.active) AS qtd_ativas,
                SUM(COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_ativas,
                SUM(COALESCE(pv.price_override, p.preco_venda) * COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_venda
            FROM public.product_variants pv
            WHERE pv.product_id = p.id
        ) v ON true
        WHERE p.deleted_at IS NULL AND p.ativo = true
    )
    SELECT
        COUNT(*) FILTER (WHERE estoque <= COALESCE(estoque_minimo, 5)),
        COALESCE(SUM(custo * estoque), 0),
        -- Só produto COM custo: sem custo, a venda inteira contava como lucro em "Lucro se vender tudo" (20261214000000).
        COALESCE(SUM(faturamento) FILTER (WHERE custo IS NOT NULL), 0),
        COALESCE(SUM(faturamento), 0),
        COALESCE(SUM(faturamento) FILTER (WHERE custo IS NULL), 0),
        COUNT(*) FILTER (WHERE custo IS NULL AND estoque > 0),
        COUNT(*) FILTER (WHERE custo IS NOT NULL AND estoque > 0)
    INTO low_stock_count, inv_cost_total, inv_value_total, inv_revenue_total, inv_revenue_without_cost, inv_products_without_cost, inv_products_with_cost
    FROM estoque_efetivo;

    -- 4. Revenue, Orders, Profit & Cost History (Filtered by p_limit_days for performance)
    -- This scans only within the required range using the created_at index or created_at::date expression index
    SELECT json_agg(h)
    INTO rev_history
    FROM (
        WITH days AS (
            SELECT generate_series(
                ((now() AT TIME ZONE 'America/Sao_Paulo')
                - (p_limit_days || ' days')::interval)::date,
                (now() AT TIME ZONE 'America/Sao_Paulo')::date,
                interval '1 day'
            )::date AS day
        ),
        daily_orders AS (
            SELECT
                (o.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day,
                COALESCE(SUM(o.total), 0) AS revenue,
                COUNT(o.id)::int as orders
            FROM public.marketplace_orders o
            WHERE o.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day'
              AND o.status NOT IN ('cancelled', 'returned')
              AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
            GROUP BY ((o.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
        ),
        devs AS MATERIALIZED (
            -- DINHEIRO de cada devolucao CONCLUIDA com reembolso ou vale (troca NAO conta: a peca sai de novo), em reais de PRODUTO (sem o frete de ida) (20261399995000).
            -- vv = valor das pecas que voltaram (toda condicao menos 'ausente'); va = valor das pecas 'Nao veio' (ficaram com a cliente).
            -- pm = o dinheiro devolvido: reembolso = valor_reembolso menos a parte dele que foi o frete de ida (devolucao de reembolso SEM valor gravado = o das pecas que voltaram, como era antes);
            -- o frete de ida sai so ate o que o reembolso pagou ALEM das pecas da devolucao, nunca acima do frete gravado (20261662000000): o reembolso
            -- sem o frete (a peca 'Nao veio', a lojista que corrigiu o valor) nao desconta frete nenhum; o que passa das pecas e do frete segue como excesso.
            -- So conta o reembolso que SAIU (20261662000000), como o Financeiro: a linha ligada (refund_id) 'concluido' ou a devolucao manual (a loja
            -- devolveu fora do app); pendente, em processamento, falhou ou recusado = 0 (as pecas seguem na quantidade devolvida e no custo que volta).
            -- vale = 0 (20261659000000): o vale-troca e' credito na loja, nao dinheiro que saiu; como no Financeiro, a venda da peca fica no lucro
            -- e as pecas do vale seguem na quantidade devolvida e no custo que volta (reestocadas). Antes era o valor das pecas que voltaram.
            -- fv / fa = a fracao do valor de cada peca que esse dinheiro cobriu: primeiro as pecas que voltaram, so depois as 'Nao veio'.
            -- excesso = o que passou do valor de todas as pecas da devolucao: vai para o rateio do pedido (como o estorno sem devolucao).
            SELECT dv.id AS devolucao_id,
                   dv.order_id,
                   CASE WHEN x.vv > 0 THEN LEAST(m.pm, x.vv) / x.vv ELSE 0 END AS fv,
                   CASE WHEN x.va > 0 THEN LEAST(GREATEST(m.pm - x.vv, 0), x.va) / x.va ELSE 0 END AS fa,
                   GREATEST(0, m.pm - x.vv - x.va) AS excesso
              FROM public.devolucoes dv
              CROSS JOIN LATERAL (SELECT COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao IS DISTINCT FROM 'ausente'), 0) AS vv,
                                         COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao = 'ausente'), 0) AS va
                                    FROM public.devolucao_itens dx
                                   WHERE dx.devolucao_id = dv.id) x
              CROSS JOIN LATERAL (SELECT CASE WHEN dv.resolucao_final = 'vale' THEN 0
                                              WHEN dv.resolucao_final = 'troca' THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                                   AND NOT (dv.reembolso_manual
                                                            OR EXISTS (SELECT 1 FROM public.order_refunds rq WHERE rq.id = dv.refund_id AND rq.status = 'concluido'))
                                              THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                              THEN GREATEST(0, dv.valor_reembolso - LEAST(COALESCE(dv.valor_frete_ida, 0), GREATEST(dv.valor_reembolso - x.vv - x.va, 0)))
                                              ELSE x.vv END AS pm) m
             WHERE dv.status = 'concluida'
               -- A troca COM a peca entregue gravada (20261683000000) entra como o vale: dinheiro devolvido 0, e a peca que voltou segue na
               -- quantidade devolvida e no custo que volta (reestocada); a peca entregue entra pelo CTE entregues, abaixo. A troca SEM peca
               -- gravada (concluida antes da 20261683000000) continua fora, como antes.
               AND (dv.resolucao_final = 'troca' AND EXISTS (SELECT 1 FROM public.devolucao_itens_entregues de WHERE de.devolucao_id = dv.id)
                    OR dv.resolucao_final IN ('reembolso', 'vale'))
               AND EXISTS (SELECT 1 FROM public.marketplace_orders dj
                            WHERE dj.id = dv.order_id
                              AND dj.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day')
        ),
        dev_item AS (
            -- O que as devolucoes concluidas fizeram com CADA item vendido, numa passada so (agrupado por item):
            -- pecas devolvidas que voltaram (sem as 'Nao veio'), as que voltaram a PRATELEIRA (reestocado_em preenchido: so o custo delas e' devolvido ao lucro)
            -- e o dinheiro que as devolucoes devolveram POR este item (fv/fa de cada devolucao).
            SELECT di.order_item_id,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.condicao IS DISTINCT FROM 'ausente'), 0) AS devolvidas,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.reestocado_em IS NOT NULL AND di.condicao IS DISTINCT FROM 'ausente'), 0) AS reestocadas,
                   COALESCE(SUM(di.quantidade * di.valor_unitario * CASE WHEN di.condicao = 'ausente' THEN d.fa ELSE d.fv END), 0) AS dinheiro
              FROM public.devolucao_itens di
              JOIN devs d ON d.devolucao_id = di.devolucao_id
             GROUP BY di.order_item_id
        ),
        pecas AS MATERIALIZED (
            -- Uma linha por item vendido: pago = o que a cliente pagou por UMA peca (preco menos o rateio do cupom);
            -- dinheiro_dev = o dinheiro devolvido por este item pelas devolucoes, nunca acima do que o item pagou.
            -- A consulta de baixo sai DAQUI (produto, dia e status do pedido vem junto): juntar de novo pelo item_id deixava o planejador sem estatistica da CTE e ele refazia a conta por linha.
            SELECT oi.id AS item_id,
                   oi.order_id,
                   oi.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   oi.quantity AS q,
                   pg.pago,
                   LEAST(oi.quantity, COALESCE(dv.devolvidas, 0))::int AS devolvidas,
                   LEAST(oi.quantity, COALESCE(dv.reestocadas, 0))::int AS reestocadas,
                   LEAST(oi.quantity * pg.pago, COALESCE(dv.dinheiro, 0)) AS dinheiro_dev,
                   -- 20261683000000: so a peca entregue na troca (CTE entregues) traz custo proprio; a venda usa o do dia da venda.
                   NULL::numeric AS custo_entregue
              FROM public.marketplace_order_items oi
              JOIN public.marketplace_orders o ON o.id = oi.order_id
              CROSS JOIN LATERAL (SELECT oi.price - CASE
                        WHEN COALESCE(o.discount, 0) <= 0 THEN 0
                        ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(
                            (SELECT SUM(desconto_item.quantity * desconto_item.price)
                               FROM public.marketplace_order_items desconto_item
                              WHERE desconto_item.order_id = o.id), 0))
                    END AS pago) pg
              LEFT JOIN dev_item dv ON dv.order_item_id = oi.id
             WHERE o.status NOT IN ('cancelled', 'returned')
               AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
               AND o.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day'
        ),
        sobra AS MATERIALIZED (
            -- Dinheiro devolvido que NAO tem peca por tras, por pedido, e quanto dele cai em cada item (taxa de 0 a 1 do que o item ainda pagou).
            -- residual = ESTORNO SEM devolucao ("cortesia"): o que o Mercado Pago confirmou devolvido (valor_estornado) menos o que foi devolvido POR uma devolucao
            -- concluida (a linha de order_refunds ligada em devolucoes.refund_id: esse dinheiro ja entra pelo dinheiro_dev). Nunca abaixo de zero.
            -- excesso = o que uma devolucao devolveu alem do valor das pecas dela. folga = o que os itens do pedido ainda pagaram depois do dinheiro das devolucoes:
            -- e' entre eles que o residual e o excesso se repartem (proporcional), sem passar do que cada um pagou. Dinheiro que sobrar sem item para receber nao e' lucro de produto
            -- (o frete devolvido, por exemplo). Pedido 'estornado' (devolvido por inteiro) fica com a folga toda: o Financeiro o conta como pago e devolvido.
            SELECT t.order_id,
                   CASE WHEN t.estornado THEN 1
                        ELSE LEAST(1, COALESCE((t.residual + t.excesso) / NULLIF(t.folga, 0), 0)) END AS taxa
              FROM (
            SELECT so.id AS order_id,
                   so.payment_status = 'estornado' AS estornado,
                   GREATEST(0, COALESCE(so.valor_estornado, 0) - COALESCE((
                       SELECT SUM(rf.amount)
                         FROM public.order_refunds rf
                        WHERE rf.order_id = so.id
                          AND rf.status = 'concluido'
                          AND EXISTS (SELECT 1 FROM public.devolucoes dv_lig
                                       WHERE dv_lig.refund_id = rf.id
                                         AND dv_lig.order_id = so.id)), 0)
                       -- Devolvido pelo painel do Mercado Pago: a lojista marcou "ja devolvi por fora" (que solta o refund_id) e o webhook
                       -- gravou OUTRA linha 'sistema' concluida depois da conclusao (o mesmo criterio de reemitir_reembolso_da_devolucao).
                       -- valor_estornado ja soma essa linha, mas o dinheiro saiu POR uma devolucao manual (que conta no devs): sai do lucro
                       -- pelas pecas devolvidas, nao de novo como cortesia. Limitado ao que o painel de fato devolveu (soma das linhas 'sistema').
                       -- A devolucao cuja linha ligada falhou ou foi recusada NAO entra mais aqui (20261662000000): o reembolso dela nao saiu e
                       -- ela nao tira dinheiro no devs, entao o que o painel devolveu por ela fica no residual (o Financeiro conta a linha 'sistema').
                       - COALESCE((
                       SELECT LEAST(g.valor, COALESCE((
                                  SELECT SUM(sp.amount)
                                    FROM public.order_refunds sp
                                   WHERE sp.order_id = so.id
                                     AND sp.solicitado_por = 'sistema'
                                     AND sp.status = 'concluido'
                                     AND sp.mp_chargeback_id IS NULL
                                     AND sp.created_at >= g.desde), 0))
                         FROM (SELECT SUM(dvp.valor_reembolso) AS valor,
                                      MIN(COALESCE(dvp.concluida_em, dvp.updated_at)) AS desde
                                 FROM public.devolucoes dvp
                                WHERE dvp.order_id = so.id
                                  AND dvp.status = 'concluida'
                                  AND dvp.resolucao_final = 'reembolso'
                                  AND dvp.valor_reembolso > 0
                                  AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g
                        WHERE g.valor IS NOT NULL), 0)) AS residual,
                   COALESCE(ex.excesso, 0) AS excesso,
                   COALESCE(pf.folga, 0) AS folga
              FROM public.marketplace_orders so
              LEFT JOIN (SELECT dd.order_id, SUM(dd.excesso) AS excesso FROM devs dd GROUP BY dd.order_id) ex ON ex.order_id = so.id
              LEFT JOIN (SELECT px.order_id, SUM(px.q * px.pago - px.dinheiro_dev) AS folga FROM pecas px GROUP BY px.order_id) pf ON pf.order_id = so.id
             WHERE (COALESCE(so.valor_estornado, 0) > 0
                    OR so.payment_status = 'estornado'
                    OR ex.order_id IS NOT NULL)
               AND so.status NOT IN ('cancelled', 'returned')
               AND (so.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
                   AND so.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day') t
        ),
        entregues AS (
            -- A peca ENTREGUE na troca (20261683000000), no formato de pecas: no pedido da devolucao (so pedido que esta em pecas: o dia, o
            -- status e o pagamento decidem como nas pecas), receita 0, dinheiro 0, e o custo GRAVADO na hora da troca (custo_entregue; sem
            -- custo gravado, o de hoje do produto, como a venda sem custo do dia). Soma a quantidade e o custo no produto dela.
            SELECT NULL::uuid AS item_id,
                   dv.order_id,
                   de.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   de.quantidade AS q,
                   0::numeric AS pago,
                   0 AS devolvidas,
                   0 AS reestocadas,
                   0::numeric AS dinheiro_dev,
                   de.custo_unitario AS custo_entregue
              FROM public.devolucao_itens_entregues de
              JOIN public.devolucoes dv ON dv.id = de.devolucao_id
              JOIN public.marketplace_orders o ON o.id = dv.order_id
             WHERE dv.status = 'concluida'
               AND dv.resolucao_final = 'troca'
               AND dv.order_id IN (SELECT px.order_id FROM pecas px)
        ),
        daily_items AS (
            SELECT
                (pc.criado_em AT TIME ZONE 'America/Sao_Paulo')::date AS day,
                -- Lucro só dos itens com custo conhecido (custo IS NOT NULL; custo 0 é zero medido e conta): sem custo, a venda inteira virava lucro (20261234000000).
                -- O custo de cada item é o do DIA da venda (marketplace_order_item_custo, 20261242000000); venda sem registro usa o custo de hoje do produto.
                -- Lucro do produto no dia da VENDA, a mesma conta do ranking "Produtos que mais dão lucro" e do Financeiro, pedido a pedido (20261399995000):
                -- o que a cliente pagou pela peça (já com o cupom) - TODO o dinheiro devolvido (devolução, estorno ou Mercado Pago) - o custo das peças que saíram e NÃO voltaram à prateleira. Sem frete.
                -- Pedido 'estornado' (devolvido por inteiro) entra com -custo das peças que não voltaram; só o cancelado continua fora. A linha de faturamento, os pedidos e o custo vendido seguem como eram.
                COALESCE(SUM(pc.q * (pc.pago - COALESCE(oic.custo, p.custo)) + COALESCE(oic.custo, p.custo) * pc.reestocadas - pc.dinheiro_dev
                    - (pc.q * pc.pago - pc.dinheiro_dev) * COALESCE(s.taxa, 0)) FILTER (WHERE COALESCE(oic.custo, p.custo) IS NOT NULL), 0) AS profit,
                COALESCE(SUM(pc.q * COALESCE(oic.custo, p.custo, 0)) FILTER (WHERE pc.pst <> 'estornado'), 0) AS cost_sold
            FROM (SELECT * FROM pecas UNION ALL SELECT * FROM entregues) pc
            JOIN public.produtos p ON pc.product_id = p.id
            -- 20261683000000: as pecas vendidas e as entregues na troca; o custo de cada uma e' o do dia da venda (oic_venda) ou o gravado na troca.
            LEFT JOIN public.marketplace_order_item_custo oic_venda ON oic_venda.item_id = pc.item_id
            CROSS JOIN LATERAL (SELECT COALESCE(pc.custo_entregue, oic_venda.custo) AS custo) oic
            LEFT JOIN sobra s ON s.order_id = pc.order_id
            GROUP BY ((pc.criado_em AT TIME ZONE 'America/Sao_Paulo')::date)
        )
        SELECT
            TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
            TO_CHAR(d.day, 'DD/MM') AS full_date,
            COALESCE(dor.revenue, 0) AS revenue,
            COALESCE(dor.orders, 0) AS orders,
            COALESCE(dit.profit, 0) AS profit,
            COALESCE(dit.cost_sold, 0) AS cost_sold
        FROM days d
        LEFT JOIN daily_orders dor ON d.day = dor.day
        LEFT JOIN daily_items dit ON d.day = dit.day
        ORDER BY d.day ASC
    ) h;

    -- 5. Top Products (All time)
    -- Lucro do produto, pedido a pedido como o Financeiro (20261399995000): o que a cliente pagou pela peça (já com o cupom) - TODO o dinheiro devolvido
    -- (devolução, estorno ou Mercado Pago, só de produto, sem frete) - o custo das peças que saíram e NÃO voltaram à prateleira. A quantidade do ranking é vendidas - devolvidas.
    -- Pedido 'estornado' (devolvido por inteiro) entra; só o cancelado (sem a venda) continua fora.
    SELECT json_agg(p)
    INTO top_prods
    FROM (
        WITH
        devs AS MATERIALIZED (
            -- DINHEIRO de cada devolucao CONCLUIDA com reembolso ou vale (troca NAO conta: a peca sai de novo), em reais de PRODUTO (sem o frete de ida) (20261399995000).
            -- vv = valor das pecas que voltaram (toda condicao menos 'ausente'); va = valor das pecas 'Nao veio' (ficaram com a cliente).
            -- pm = o dinheiro devolvido: reembolso = valor_reembolso menos a parte dele que foi o frete de ida (devolucao de reembolso SEM valor gravado = o das pecas que voltaram, como era antes);
            -- o frete de ida sai so ate o que o reembolso pagou ALEM das pecas da devolucao, nunca acima do frete gravado (20261662000000): o reembolso
            -- sem o frete (a peca 'Nao veio', a lojista que corrigiu o valor) nao desconta frete nenhum; o que passa das pecas e do frete segue como excesso.
            -- So conta o reembolso que SAIU (20261662000000), como o Financeiro: a linha ligada (refund_id) 'concluido' ou a devolucao manual (a loja
            -- devolveu fora do app); pendente, em processamento, falhou ou recusado = 0 (as pecas seguem na quantidade devolvida e no custo que volta).
            -- vale = 0 (20261659000000): o vale-troca e' credito na loja, nao dinheiro que saiu; como no Financeiro, a venda da peca fica no lucro
            -- e as pecas do vale seguem na quantidade devolvida e no custo que volta (reestocadas). Antes era o valor das pecas que voltaram.
            -- fv / fa = a fracao do valor de cada peca que esse dinheiro cobriu: primeiro as pecas que voltaram, so depois as 'Nao veio'.
            -- excesso = o que passou do valor de todas as pecas da devolucao: vai para o rateio do pedido (como o estorno sem devolucao).
            SELECT dv.id AS devolucao_id,
                   dv.order_id,
                   CASE WHEN x.vv > 0 THEN LEAST(m.pm, x.vv) / x.vv ELSE 0 END AS fv,
                   CASE WHEN x.va > 0 THEN LEAST(GREATEST(m.pm - x.vv, 0), x.va) / x.va ELSE 0 END AS fa,
                   GREATEST(0, m.pm - x.vv - x.va) AS excesso
              FROM public.devolucoes dv
              CROSS JOIN LATERAL (SELECT COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao IS DISTINCT FROM 'ausente'), 0) AS vv,
                                         COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao = 'ausente'), 0) AS va
                                    FROM public.devolucao_itens dx
                                   WHERE dx.devolucao_id = dv.id) x
              CROSS JOIN LATERAL (SELECT CASE WHEN dv.resolucao_final = 'vale' THEN 0
                                              WHEN dv.resolucao_final = 'troca' THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                                   AND NOT (dv.reembolso_manual
                                                            OR EXISTS (SELECT 1 FROM public.order_refunds rq WHERE rq.id = dv.refund_id AND rq.status = 'concluido'))
                                              THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                              THEN GREATEST(0, dv.valor_reembolso - LEAST(COALESCE(dv.valor_frete_ida, 0), GREATEST(dv.valor_reembolso - x.vv - x.va, 0)))
                                              ELSE x.vv END AS pm) m
             WHERE dv.status = 'concluida'
               -- A troca COM a peca entregue gravada (20261683000000) entra como o vale: dinheiro devolvido 0, e a peca que voltou segue na
               -- quantidade devolvida e no custo que volta (reestocada); a peca entregue entra pelo CTE entregues, abaixo. A troca SEM peca
               -- gravada (concluida antes da 20261683000000) continua fora, como antes.
               AND (dv.resolucao_final = 'troca' AND EXISTS (SELECT 1 FROM public.devolucao_itens_entregues de WHERE de.devolucao_id = dv.id)
                    OR dv.resolucao_final IN ('reembolso', 'vale'))
        ),
        dev_item AS (
            -- O que as devolucoes concluidas fizeram com CADA item vendido, numa passada so (agrupado por item):
            -- pecas devolvidas que voltaram (sem as 'Nao veio'), as que voltaram a PRATELEIRA (reestocado_em preenchido: so o custo delas e' devolvido ao lucro)
            -- e o dinheiro que as devolucoes devolveram POR este item (fv/fa de cada devolucao).
            SELECT di.order_item_id,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.condicao IS DISTINCT FROM 'ausente'), 0) AS devolvidas,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.reestocado_em IS NOT NULL AND di.condicao IS DISTINCT FROM 'ausente'), 0) AS reestocadas,
                   COALESCE(SUM(di.quantidade * di.valor_unitario * CASE WHEN di.condicao = 'ausente' THEN d.fa ELSE d.fv END), 0) AS dinheiro
              FROM public.devolucao_itens di
              JOIN devs d ON d.devolucao_id = di.devolucao_id
             GROUP BY di.order_item_id
        ),
        pecas AS MATERIALIZED (
            -- Uma linha por item vendido: pago = o que a cliente pagou por UMA peca (preco menos o rateio do cupom);
            -- dinheiro_dev = o dinheiro devolvido por este item pelas devolucoes, nunca acima do que o item pagou.
            -- A consulta de baixo sai DAQUI (produto, dia e status do pedido vem junto): juntar de novo pelo item_id deixava o planejador sem estatistica da CTE e ele refazia a conta por linha.
            SELECT oi.id AS item_id,
                   oi.order_id,
                   oi.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   oi.quantity AS q,
                   pg.pago,
                   LEAST(oi.quantity, COALESCE(dv.devolvidas, 0))::int AS devolvidas,
                   LEAST(oi.quantity, COALESCE(dv.reestocadas, 0))::int AS reestocadas,
                   LEAST(oi.quantity * pg.pago, COALESCE(dv.dinheiro, 0)) AS dinheiro_dev,
                   -- 20261683000000: so a peca entregue na troca (CTE entregues) traz custo proprio; a venda usa o do dia da venda.
                   NULL::numeric AS custo_entregue
              FROM public.marketplace_order_items oi
              JOIN public.marketplace_orders o ON o.id = oi.order_id
              CROSS JOIN LATERAL (SELECT oi.price - CASE
                        WHEN COALESCE(o.discount, 0) <= 0 THEN 0
                        ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(
                            (SELECT SUM(desconto_item.quantity * desconto_item.price)
                               FROM public.marketplace_order_items desconto_item
                              WHERE desconto_item.order_id = o.id), 0))
                    END AS pago) pg
              LEFT JOIN dev_item dv ON dv.order_item_id = oi.id
             WHERE o.status NOT IN ('cancelled', 'returned')
               AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
        ),
        sobra AS MATERIALIZED (
            -- Dinheiro devolvido que NAO tem peca por tras, por pedido, e quanto dele cai em cada item (taxa de 0 a 1 do que o item ainda pagou).
            -- residual = ESTORNO SEM devolucao ("cortesia"): o que o Mercado Pago confirmou devolvido (valor_estornado) menos o que foi devolvido POR uma devolucao
            -- concluida (a linha de order_refunds ligada em devolucoes.refund_id: esse dinheiro ja entra pelo dinheiro_dev). Nunca abaixo de zero.
            -- excesso = o que uma devolucao devolveu alem do valor das pecas dela. folga = o que os itens do pedido ainda pagaram depois do dinheiro das devolucoes:
            -- e' entre eles que o residual e o excesso se repartem (proporcional), sem passar do que cada um pagou. Dinheiro que sobrar sem item para receber nao e' lucro de produto
            -- (o frete devolvido, por exemplo). Pedido 'estornado' (devolvido por inteiro) fica com a folga toda: o Financeiro o conta como pago e devolvido.
            SELECT t.order_id,
                   CASE WHEN t.estornado THEN 1
                        ELSE LEAST(1, COALESCE((t.residual + t.excesso) / NULLIF(t.folga, 0), 0)) END AS taxa
              FROM (
            SELECT so.id AS order_id,
                   so.payment_status = 'estornado' AS estornado,
                   GREATEST(0, COALESCE(so.valor_estornado, 0) - COALESCE((
                       SELECT SUM(rf.amount)
                         FROM public.order_refunds rf
                        WHERE rf.order_id = so.id
                          AND rf.status = 'concluido'
                          AND EXISTS (SELECT 1 FROM public.devolucoes dv_lig
                                       WHERE dv_lig.refund_id = rf.id
                                         AND dv_lig.order_id = so.id)), 0)
                       -- Devolvido pelo painel do Mercado Pago: a lojista marcou "ja devolvi por fora" (que solta o refund_id) e o webhook
                       -- gravou OUTRA linha 'sistema' concluida depois da conclusao (o mesmo criterio de reemitir_reembolso_da_devolucao).
                       -- valor_estornado ja soma essa linha, mas o dinheiro saiu POR uma devolucao manual (que conta no devs): sai do lucro
                       -- pelas pecas devolvidas, nao de novo como cortesia. Limitado ao que o painel de fato devolveu (soma das linhas 'sistema').
                       -- A devolucao cuja linha ligada falhou ou foi recusada NAO entra mais aqui (20261662000000): o reembolso dela nao saiu e
                       -- ela nao tira dinheiro no devs, entao o que o painel devolveu por ela fica no residual (o Financeiro conta a linha 'sistema').
                       - COALESCE((
                       SELECT LEAST(g.valor, COALESCE((
                                  SELECT SUM(sp.amount)
                                    FROM public.order_refunds sp
                                   WHERE sp.order_id = so.id
                                     AND sp.solicitado_por = 'sistema'
                                     AND sp.status = 'concluido'
                                     AND sp.mp_chargeback_id IS NULL
                                     AND sp.created_at >= g.desde), 0))
                         FROM (SELECT SUM(dvp.valor_reembolso) AS valor,
                                      MIN(COALESCE(dvp.concluida_em, dvp.updated_at)) AS desde
                                 FROM public.devolucoes dvp
                                WHERE dvp.order_id = so.id
                                  AND dvp.status = 'concluida'
                                  AND dvp.resolucao_final = 'reembolso'
                                  AND dvp.valor_reembolso > 0
                                  AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g
                        WHERE g.valor IS NOT NULL), 0)) AS residual,
                   COALESCE(ex.excesso, 0) AS excesso,
                   COALESCE(pf.folga, 0) AS folga
              FROM public.marketplace_orders so
              LEFT JOIN (SELECT dd.order_id, SUM(dd.excesso) AS excesso FROM devs dd GROUP BY dd.order_id) ex ON ex.order_id = so.id
              LEFT JOIN (SELECT px.order_id, SUM(px.q * px.pago - px.dinheiro_dev) AS folga FROM pecas px GROUP BY px.order_id) pf ON pf.order_id = so.id
             WHERE (COALESCE(so.valor_estornado, 0) > 0
                    OR so.payment_status = 'estornado'
                    OR ex.order_id IS NOT NULL)
               AND so.status NOT IN ('cancelled', 'returned')
               AND (so.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))) t
        ),
        entregues AS (
            -- A peca ENTREGUE na troca (20261683000000), no formato de pecas: no pedido da devolucao (so pedido que esta em pecas: o dia, o
            -- status e o pagamento decidem como nas pecas), receita 0, dinheiro 0, e o custo GRAVADO na hora da troca (custo_entregue; sem
            -- custo gravado, o de hoje do produto, como a venda sem custo do dia). Soma a quantidade e o custo no produto dela.
            SELECT NULL::uuid AS item_id,
                   dv.order_id,
                   de.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   de.quantidade AS q,
                   0::numeric AS pago,
                   0 AS devolvidas,
                   0 AS reestocadas,
                   0::numeric AS dinheiro_dev,
                   de.custo_unitario AS custo_entregue
              FROM public.devolucao_itens_entregues de
              JOIN public.devolucoes dv ON dv.id = de.devolucao_id
              JOIN public.marketplace_orders o ON o.id = dv.order_id
             WHERE dv.status = 'concluida'
               AND dv.resolucao_final = 'troca'
               AND dv.order_id IN (SELECT px.order_id FROM pecas px)
        )
        SELECT
            p.id as id,
            p.nome AS name,
            SUM(pc.q - pc.devolvidas)::int as quantity,
            SUM(pc.q * (pc.pago - COALESCE(oic.custo, p.custo)) + COALESCE(oic.custo, p.custo) * pc.reestocadas - pc.dinheiro_dev
                    - (pc.q * pc.pago - pc.dinheiro_dev) * COALESCE(s.taxa, 0)) as total,
            COALESCE(p.imagem_url, '') as image
        FROM (SELECT * FROM pecas UNION ALL SELECT * FROM entregues) pc
        JOIN public.produtos p ON p.id = pc.product_id
        -- 20261683000000: as pecas vendidas e as entregues na troca; o custo de cada uma e' o do dia da venda (oic_venda) ou o gravado na troca.
        LEFT JOIN public.marketplace_order_item_custo oic_venda ON oic_venda.item_id = pc.item_id
        CROSS JOIN LATERAL (SELECT COALESCE(pc.custo_entregue, oic_venda.custo) AS custo) oic
        LEFT JOIN sobra s ON s.order_id = pc.order_id
        WHERE p.deleted_at IS NULL
        -- Só item com custo conhecido (o do dia da venda, ou o de hoje do produto): sem custo o ranking de LUCRO empatava com a receita (20261234000000, 20261242000000).
        AND COALESCE(oic.custo, p.custo) IS NOT NULL
        GROUP BY p.id, p.nome, p.imagem_url
        ORDER BY total DESC
        LIMIT 5
    ) p;

    -- 5b. Produtos vendidos (mesma regra de venda do top 5) que ficaram FORA do lucro por não terem custo (20261234000000): venda sem custo do dia e produto sem custo hoje (20261242000000).
    SELECT COUNT(DISTINCT p.id)
    INTO products_without_cost
    FROM public.produtos p
    JOIN public.marketplace_order_items oi ON p.id = oi.product_id
    JOIN public.marketplace_orders o ON oi.order_id = o.id
    LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
    WHERE o.status NOT IN ('cancelled', 'returned')
    AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    AND p.deleted_at IS NULL
    AND COALESCE(oic.custo, p.custo) IS NULL;

    -- 6. Dinheiro reconhecido fora da regra de status (achados 2 e 3)
    SELECT COUNT(*) INTO delivered_total
    FROM public.marketplace_orders
    WHERE status = 'delivered';

    SELECT COUNT(*) INTO paid_on_cancelled
    FROM public.marketplace_orders
    WHERE payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') AND status = 'cancelled';

    -- BUILD FINAL OBJECT (Matching DashboardStats interface 100%)
    result := json_build_object(
        'today', json_build_object(
            'revenue', today_revenue,
            'count', today_count,
            'pending', today_pending,
            'revenueTrend', round(today_rev_trend, 1),
            'countTrend', round(today_count_trend, 1)
        ),
        'month', json_build_object(
            'revenue', month_revenue,
            'count', month_count,
            'revenueTrend', round(month_rev_trend, 1),
            'countTrend', round(month_count_trend, 1)
        ),
        'executive', json_build_object(
            'totalRevenue', total_rev,
            'totalOrders', total_ord,
            'revenueTrend', 0,
            'ordersTrend', 0,
            'avgTicket', round(avg_ticket, 2),
            'avgTicketTrend', 0,
            'activeCustomers', active_customers,
            'activeCustomersTrend', 0
        ),
        'revenueHistory', COALESCE(rev_history, '[]'::json),
        'topProducts', COALESCE(top_prods, '[]'::json),
        'inventoryAlerts', low_stock_count,
        'growth', round(month_rev_trend, 1),
        'inventory', json_build_object(
            'totalCost', inv_cost_total,
            'totalValue', inv_value_total,
            'totalRevenue', inv_revenue_total,
            'revenueWithoutCost', inv_revenue_without_cost,
            'productsWithoutCost', inv_products_without_cost,
            'productsWithCost', inv_products_with_cost
        ),
        'averageTicket', round(avg_ticket, 2),
        'deliveredTotal', delivered_total,
        'paidOnCancelled', paid_on_cancelled,
        'productsWithoutCost', products_without_cost
    );

    RETURN result;
END;
$$;

-- get_category_analytics: o corpo vigente de antes, com SO a troca declarada no cabecalho.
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
          -- 20261712000000: o pedido DEVOLVIDO a mao por inteiro (devolucao concluida com reembolso manual cobrindo o total) sai da conta, como em
          -- crm__vendas (20261412000000): o pedido segue entregue e pago, mas o dinheiro voltou. Mesmo NOT EXISTS, caractere a caractere.
          AND NOT EXISTS (
            SELECT 1
              FROM public.devolucoes d
             WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual
             GROUP BY d.order_id
            HAVING sum(d.valor_reembolso) > 0
               AND sum(d.valor_reembolso) + COALESCE((
                     SELECT sum(r.amount) FROM public.order_refunds r
                      WHERE r.order_id = o.id AND r.status = 'concluido'
                   ), 0) >= o.total::numeric
          )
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

-- crm_visao: o corpo vigente de antes, com SO a troca declarada no cabecalho.
CREATE OR REPLACE FUNCTION public.crm_visao(p_inicio date, p_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_dias integer;
  v_ant_inicio date;
  v_ant_fim date;
  v_fim_ts timestamptz;
  v_hoje date := public.fin__hoje();
  v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;
  v_res jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio OR p_fim - p_inicio > 400 THEN
    RAISE EXCEPTION 'Período inválido (até 400 dias).' USING ERRCODE = '22023';
  END IF;
  v_dias := p_fim - p_inicio + 1;
  v_ant_fim := p_inicio - 1;
  v_ant_inicio := v_ant_fim - v_dias + 1;
  v_fim_ts := LEAST(((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), now());

  WITH v AS (
    SELECT * FROM public.crm__vendas(v_fim_ts)
  ), atual AS (
    SELECT * FROM v WHERE v.dia BETWEEN p_inicio AND p_fim
  ), anterior AS (
    -- Período que termina HOJE: hoje só vai até agora, então o último dia do anterior
    -- também só vale até a MESMA hora (20261227000000). Fora disso, dias inteiros.
    SELECT * FROM v WHERE v.dia BETWEEN v_ant_inicio AND v_ant_fim
       AND (p_fim <> v_hoje OR v.dia < v_ant_fim
            OR (v.pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)
  ), primeira AS (
    SELECT v.chave, min(v.pago_em) AS primeira FROM v WHERE v.chave IS NOT NULL GROUP BY v.chave
  ), rfm AS (
    SELECT * FROM public.crm__clientes_rfm(v_fim_ts)
  ), turma AS (
    -- A turma da taxa de devolução: as vendas PAGAS no período, inclusive as que depois
    -- foram estornadas ou canceladas (a mesma régua de venda do Financeiro, fin__movimentos).
    -- Em cima só as devoluções DESSAS vendas: a taxa nunca passa de 100%.
    SELECT o.id, o.total::numeric AS total, o.payment_status
      FROM public.marketplace_orders o
     WHERE o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
       AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL
       AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) BETWEEN p_inicio AND p_fim
       -- 20261691000000: o pedido cancelado ANTES de sair para o cliente nao entra na taxa (nem na base nem no devolvido); a venda do
       -- balcao anulada (cancelled + estornado) e cancelamento. O cancelado DEPOIS de enviado continua: o produto foi e voltou.
       AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))
  ), devolvido AS (
    -- Pedido estornado: o total voltou ao cliente (pelo app, fora dele ou no balcão). Senão, o
    -- que o ledger concluiu + o reembolso manual de devolução, nunca mais que o total do pedido.
    SELECT t.total,
           CASE WHEN t.payment_status = 'estornado' THEN t.total
                ELSE LEAST(t.total,
                           COALESCE((SELECT sum(r.amount) FROM public.order_refunds r
                                      WHERE r.order_id = t.id AND r.status = 'concluido'), 0)
                         + COALESCE((SELECT sum(d.valor_reembolso) FROM public.devolucoes d
                                      WHERE d.order_id = t.id AND d.status = 'concluida' AND d.reembolso_manual), 0))
           END AS valor
      FROM turma t
  ), nao_pagos AS (
    SELECT * FROM public.crm__pedidos_nao_pagos(v_fim_ts)
  ), nunca AS (
    SELECT * FROM public.crm__nunca_comprou(v_fim_ts)
  )
  SELECT jsonb_build_object(
    'kpis', jsonb_build_object(
      'receita', (SELECT COALESCE(sum(total), 0) FROM atual),
      'receita_anterior', (SELECT COALESCE(sum(total), 0) FROM anterior),
      'pedidos', (SELECT count(*) FROM atual),
      'pedidos_anterior', (SELECT count(*) FROM anterior),
      'ticket_medio', (SELECT COALESCE(round(avg(total), 2), 0) FROM atual),
      'ticket_medio_anterior', (SELECT COALESCE(round(avg(total), 2), 0) FROM anterior),
      'clientes_compradores', (SELECT count(DISTINCT chave) FROM atual WHERE chave IS NOT NULL),
      'clientes_novos', (SELECT count(*) FROM primeira p WHERE public.fin__dia(p.primeira) BETWEEN p_inicio AND p_fim),
      'taxa_recompra', (SELECT CASE WHEN count(*) = 0 THEN 0
                                    ELSE round(count(*) FILTER (WHERE pedidos_total >= 2)::numeric / count(*), 4) END
                          FROM rfm),
      'receita_recorrente_pct', (SELECT CASE WHEN COALESCE(sum(a.total), 0) = 0 THEN 0
                                   ELSE round(COALESCE(sum(a.total) FILTER (WHERE a.pago_em > p.primeira), 0) / sum(a.total), 4) END
                                   FROM atual a JOIN primeira p ON p.chave = a.chave),
      'ltv_medio', (SELECT COALESCE(round(avg(receita_total), 2), 0) FROM rfm),
      'receita_em_risco', (SELECT COALESCE(sum(receita), 0) FROM rfm WHERE segmento IN ('em_risco', 'nao_pode_perder')),
      'taxa_devolucao', (SELECT CASE WHEN COALESCE(sum(total), 0) = 0 THEN 0
                                     ELSE round(sum(valor) / sum(total), 4) END
                           FROM devolvido)
    ),
    'canais', COALESCE((SELECT jsonb_agg(jsonb_build_object('canal', canal, 'receita', receita, 'pedidos', pedidos,
                                                            'ticket_medio', ticket) ORDER BY receita DESC)
                          FROM (SELECT canal, sum(total) AS receita, count(*) AS pedidos, round(avg(total), 2) AS ticket
                                  FROM atual GROUP BY canal) c), '[]'::jsonb),
    'formas', COALESCE((SELECT jsonb_agg(jsonb_build_object('forma', forma, 'receita', receita, 'pedidos', pedidos)
                                         ORDER BY receita DESC)
                          FROM (SELECT forma, sum(total) AS receita, count(*) AS pedidos FROM atual GROUP BY forma) f), '[]'::jsonb),
    'funil', jsonb_build_object(
      'visitas', NULL,
      'produtos_vistos', NULL,
      'carrinhos', (SELECT count(DISTINCT u) FROM (
                      SELECT ci.user_id AS u FROM public.cart_items ci
                       WHERE public.fin__dia(ci.created_at) BETWEEN p_inicio AND p_fim
                      UNION
                      SELECT o.user_id FROM public.marketplace_orders o
                       WHERE o.canal = 'online' AND o.user_id IS NOT NULL
                         AND public.fin__dia(o.created_at) BETWEEN p_inicio AND p_fim) x WHERE u IS NOT NULL),
      'pedidos_criados', (SELECT count(*) FROM public.marketplace_orders o
                           WHERE o.canal = 'online' AND public.fin__dia(o.created_at) BETWEEN p_inicio AND p_fim),
      'pedidos_pagos', (SELECT count(*) FROM atual WHERE canal = 'online')
    ),
    'pipeline', COALESCE((SELECT jsonb_agg(jsonb_build_object('status', status, 'quantidade', qtd, 'mais_antigo_em', antigo)
                                           ORDER BY ordem)
                            FROM (SELECT o.status, count(*) AS qtd, min(o.created_at) AS antigo,
                                         CASE o.status WHEN 'new' THEN 0 WHEN 'pending' THEN 1 WHEN 'processing' THEN 2
                                                       ELSE 3 END AS ordem
                                    FROM public.marketplace_orders o
                                   WHERE o.status IN ('new', 'pending', 'processing', 'shipping')
                                     -- 20261712000000: 'estornado' tambem nao esta em aberto (pago e devolvido por inteiro sem cancelar o pedido); o Inicio
                                     -- (painel_inicio, 20261688000000) ja exclui os mesmos quatro.
                                     AND COALESCE(o.payment_status, '') NOT IN ('aguardando', 'expirado', 'recusado', 'estornado')
                                   GROUP BY o.status) p), '[]'::jsonb),
    'segmentos', COALESCE((SELECT jsonb_agg(jsonb_build_object('segmento', segmento, 'clientes', clientes, 'receita', receita)
                                            ORDER BY receita DESC)
                             FROM (
                               SELECT segmento, count(*) AS clientes, sum(receita) AS receita FROM rfm GROUP BY segmento
                               UNION ALL
                               SELECT 'pediu_nao_pagou', count(*), COALESCE(sum(valor_em_aberto), 0) FROM nao_pagos
                               UNION ALL
                               SELECT 'nunca_comprou', count(*), 0 FROM nunca
                             ) s),
                          '[]'::jsonb)
  ) INTO v_res;
  RETURN v_res;
END;
$$;

-- CONFERENCIA no instante do apply: aborta se algum corpo vivo nao e o novo, se algum atributo mudou, ou se a ACL abriu para PUBLIC ou anon.
DO $conferencia_20261712$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_antes jsonb := current_setting('ikcous.r0912_20261712_atributos')::jsonb;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
        ('public.crm__pedidos_nao_pagos(timestamp with time zone)', 'sql', false, 's', true, 'p_ate timestamp with time zone', 'TABLE(chave text, user_id uuid, nome text, whatsapp text, email text, pedidos integer, valor_em_aberto numeric, canal_preferido text, ultimo_pedido timestamp with time zone)', 'cb48ff1b4cae231cf79a965f06578f82', '858e73fe39aaf382c13b0816641c40ed', false),
        ('public.get_admin_analytics_v2(integer)', 'plpgsql', true, 'v', false, 'p_limit_days integer DEFAULT 90', 'json', '9627425f2817d46914f5e74d1fdb0a4f', '81e6e0845cef1b706a005a2296babc25', true),
        ('public.get_category_analytics(timestamp with time zone,timestamp with time zone)', 'plpgsql', true, 'v', true, 'start_date timestamp with time zone, end_date timestamp with time zone', 'TABLE(name text, value numeric, orders bigint, avg_ticket numeric)', '5dc6dc21398fa35958d1e663e7acbcf7', '4c0e86661d91df7a36d1c91c58eb96bd', true),
        ('public.crm_visao(date,date)', 'plpgsql', true, 's', false, 'p_inicio date, p_fim date', 'jsonb', '03f22ccab2125d9618948f3a7b0dff51', '7aaafe7aa1ebbba4ae80e7af2c0cfb76', true)
    ) AS e(assinatura, lang, secdef, vol, retset, args, res, hash_antes, hash_depois, authenticated_executa)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'conferencia 20261712: % sumiu', r.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname = split_part(split_part(r.assinatura, '(', 1), '.', 2)) <> 1 THEN
      RAISE EXCEPTION 'conferencia 20261712: % ficou com sobrecarga', r.assinatura;
    END IF;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_depois THEN
      RAISE EXCEPTION 'conferencia 20261712: corpo vivo de % (hash %) nao e o esperado (%)', r.assinatura, COALESCE(v_hash, 'ausente'), r.hash_depois;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_oid AND (to_jsonb(p) - 'prosrc') = (v_antes -> r.assinatura)) THEN
      RAISE EXCEPTION 'conferencia 20261712: atributos de % mudaram (so o texto podia mudar)', r.assinatura;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0) THEN
      RAISE EXCEPTION 'conferencia 20261712: % alcancavel por PUBLIC', r.assinatura;
    END IF;
    IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261712: anon executa %', r.assinatura;
    END IF;
    IF has_function_privilege('authenticated', v_oid, 'EXECUTE') IS DISTINCT FROM r.authenticated_executa THEN
      RAISE EXCEPTION 'conferencia 20261712: o EXECUTE de authenticated em % mudou', r.assinatura;
    END IF;
  END LOOP;
END $conferencia_20261712$;

NOTIFY pgrst, 'reload schema';
