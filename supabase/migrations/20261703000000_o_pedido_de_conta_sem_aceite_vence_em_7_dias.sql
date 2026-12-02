-- ============================================================================
-- Migration 20261703000000 — o pedido de conta que a loja não aceitou em 7 dias vence
-- ============================================================================
--
-- 1. O QUE ESTA MIGRATION CORRIGE
--
-- O estoque sai na criação do pedido. Para o pedido "pagar na entrega/retirada"
-- da VISITANTE existe um prazo (20261681000000): 72 h sem a loja aceitar nem
-- marcar pagamento e o pedido é cancelado, o estoque e o cupom voltam. Para o
-- pedido de quem TEM CONTA nada vencia: ele ficava `pending` sem prazo, e uma
-- conta grátis, chamando a compra direto, podia segurar o estoque inteiro da
-- loja para sempre (a vitrine mostrava tudo "Esgotado"); só voltava se a lojista
-- cancelasse pedido por pedido (caça de 02/12/2026, achado 1).
-- DECISÃO DO SÓCIO (02/12/2026, princípio do dono de 27/10: quem tem conta ganha
-- MAIS confiança que o visitante, nunca menos): o pedido de CONTA vence em 7 DIAS
-- (a etiqueta âmbar "esperando há 7+ dias" que a lojista já vê); o VISITANTE
-- continua EXATAMENTE como hoje (72 h, sem data de corte).
--
-- 2. O QUE MUDA (só corpo de função; nenhuma tabela, coluna, ACL ou assinatura)
--
--   a. `expirar_pedidos_vencidos` (CREATE OR REPLACE, corpo da 20261681000000):
--      o 2º laço (entrega/retirada sem pagamento marcado, `pending`) passa a ter
--      DOIS prazos: visitante (`user_id IS NULL`) com mais de 72 h, como sempre;
--      conta (`user_id` preenchido) com mais de `v_dias_para_vencer_pedido_de_conta`
--      (7) dias E criada a partir de `v_inicio_da_regra_de_7_dias_para_conta`
--      (2026-12-03 18:00:00+00, o apply previsto): pedido de conta criado ANTES
--      do início nunca é cancelado de surpresa por esta regra.
--   b. `pedido__mudar_status_com_etapa` (CREATE OR REPLACE, corpo da
--      20261681000000): a reconferência sob a trava da linha, que devolvia NULL
--      para qualquer pedido com `user_id`, passa a devolver NULL para a conta
--      criada antes do início da regra ou com menos de 7 dias; para o visitante
--      continua o prazo de 72 h. O resto não muda (pedido aceito, com pagamento
--      marcado, online ou com cobrança na vaga continua recusado ali).
--   Mesma nota no histórico ('visitante_sem_confirmacao_72h', created_by NULL):
--   o aviso à lojista e o e-mail à cliente reaproveitam os textos que já existem.
--
-- 3. O QUE NÃO MUDA
--
--   - O prazo, a data e o comportamento do VISITANTE (72 h; o criado antes do
--     início da regra de conta continua vencendo).
--   - Pedido ACEITO pela lojista (`processing`, `shipping`...), pedido com
--     pagamento marcado (`payment_status` preenchido: pago, recebido_na_entrega...)
--     e pedido pago pelo app (`payment_method = 'online'`): fora, como já eram.
--   - O teto de 10 pedidos pendentes de visitante (v23/v24) continua contando SÓ
--     visitante: esta migration não toca nas duas.
--   - O cancelamento usa a rotina interna do painel: o estoque volta por
--     `devolver_estoque` (uma vez, pelo fato `stock_returned_at`) e a vaga do cupom
--     pela varredura `devolver_cupons_de_pedidos_mortos` (que não olha `user_id`).
--
-- 4. DADOS EXISTENTES E O QUE ACONTECE AO APLICAR
--
-- Nenhuma linha é escrita nem apagada ao aplicar (só corpo de função). Uma única
-- leitura, só de contagem (o pré-voo B3, abaixo), recusa o apply se a primeira varredura
-- cancelaria pedido de conta de surpresa. A varredura (pg_cron) é quem avalia os pedidos, depois: pedido de conta criado
-- antes de 2026-12-03 18:00 UTC NUNCA entra (fica como está, e continua
-- prendendo estoque até a lojista agir: o dono escolheu não cancelar pedido antigo
-- de surpresa); o primeiro pedido de conta que a regra pode cancelar é o criado
-- depois do corte e com mais de 7 dias, ou seja, a partir de 2026-12-10 18:00 UTC.
-- ATENÇÃO: se o apply passar de 2026-12-10 18:00 UTC, o pedido de conta criado entre
-- o corte e o apply, já com mais de 7 dias, venceria na primeira varredura depois
-- dele. O pré-voo B3 (abaixo) RECUSA o apply nesse caso, sem escrever nada (só quando
-- existe esse pedido): troque a data (nas DUAS funções e na edge) ANTES de aplicar.
-- Visitante: a primeira varredura depois do apply se comporta como a de hoje.
--
-- 5. PRÉ-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de `replace(prosrc, E'\r', '')`) de cada função não
-- for o da 20261681000000 nem o desta migration, ou se os atributos, o dono ou o
-- EXECUTE forem outros que os conhecidos. O pós-voo confere o corpo novo, as duas
-- constantes uma vez em cada função, e que atributos, dono, OID e ACL ficaram
-- exatamente como o pré-voo viu. O pré-voo B3 (B3_PEDIDO_DE_CONTA_VENCERIA_NA_1A_VARREDURA)
-- só roda quando esta migration vai trocar o corpo e só recusa se HÁ pedido de conta
-- criado depois do corte, sem aceite, pagamento nem cobrança, com mais de 7 dias.
--
-- 6. IDEMPOTÊNCIA E TRANSAÇÃO
--
-- `CREATE OR REPLACE FUNCTION`: reaplicar deixa o mesmo estado (o pré-voo aceita o
-- corpo novo). Sem BEGIN/COMMIT de nível superior (regra da casa: o aplicador,
-- scripts/db-apply.cjs, abre a transação do arquivo, e um COMMIT aqui gravaria
-- metade): pré-voo, as duas funções e o pós-voo caem juntos ou não caem.
--
-- 7. ORDEM E ROLLBACK
--
-- BANCO PRIMEIRO, EM TODA LOJA: a edge `reconciliar-pagamentos` (aviso "falta 1
-- dia") passa a avisar o pedido de conta no 6º dia; com a edge nova antes do banco
-- ela avisaria um cancelamento que ainda não existe. ROLLBACK MANUAL:
-- rollback-manual-20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql
-- devolve os dois corpos da 20261681000000 byte a byte. Não reativa pedido já
-- cancelado nem tira de novo o estoque que já voltou. Fichas 256a/256b (só catálogo).
--
-- PROVA VIVA: tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261703000000$
DECLARE
  r record;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('expirar_pedidos_vencidos', 'public.expirar_pedidos_vencidos()', 'integer', 'c7d572c30eff71ac9c17725a4f48275a', '6673e97b1a8d9ac0face0c0c92fbb037'),
    ('pedido__mudar_status_com_etapa', 'public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', 'jsonb', '85c89bcdaa332d00ddcb26bceb93f6ca', '89d849b2ad61bc0faaa21402931bdb4e')
  ) AS esperado(nome, assinatura, retorno, hash_anterior, hash_novo)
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
         AND l.lanname = 'plpgsql' AND pg_get_function_result(p.oid) = r.retorno
         AND (SELECT count(*) FROM pg_catalog.pg_proc q
               WHERE q.pronamespace = 'public'::regnamespace AND q.proname = r.nome) = 1
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND (r.nome <> 'pedido__mudar_status_com_etapa' OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
         AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem atributos ou EXECUTE inesperado.', r.assinatura;
    END IF;

    PERFORM set_config('ikcous.foto1703_' || r.nome, v_atributos::text, true);
  END LOOP;
END $preflight_20261703000000$;

-- PRÉ-VOO DE DADO (B3): o que a PRIMEIRA varredura depois do apply cancelaria SEM a loja ter tido os 7 dias.
-- Se o apply passa de 2026-12-10 18:00 UTC, o pedido de conta criado entre o corte e o apply, já com mais de 7 dias,
-- sem aceite, sem pagamento marcado e sem cobrança na vaga, venceria de surpresa. Isso muda dado existente: PARA aqui
-- (nada foi escrito) e a decisão volta ao dono; a saída é trocar a data (as duas funções e a edge) e reaplicar.
-- Só olha quando ESTA migration vai trocar o corpo (reaplicar com o corpo novo já no ar não relê nada). Loja nova e
-- banco efêmero não têm esse pedido: passam. Só conta; nunca mostra id, nome nem e-mail (só o número de pedidos).
DO $guarda_20261703000000$
DECLARE
  v_corpo_vivo text;
  v_quantos bigint;
BEGIN
  SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_corpo_vivo
    FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure('public.expirar_pedidos_vencidos()');
  IF v_corpo_vivo = '6673e97b1a8d9ac0face0c0c92fbb037' THEN
    RETURN;
  END IF;
  SELECT count(*) INTO v_quantos
    FROM public.marketplace_orders o
   WHERE o.user_id IS NOT NULL
     AND o.created_at >= timestamptz '2026-12-03 18:00:00+00'
     AND o.created_at < now() - interval '7 days'
     AND o.payment_method IS DISTINCT FROM 'online'
     AND o.status = 'pending'
     AND o.payment_status IS NULL
     AND o.gateway_payment_id IS NULL;
  IF v_quantos > 0 THEN
    RAISE EXCEPTION 'B3_PEDIDO_DE_CONTA_VENCERIA_NA_1A_VARREDURA: % pedido(s) de conta criados depois do corte, sem aceite e com mais de 7 dias seriam cancelados de surpresa. Troque a data do inicio da regra (as duas funcoes desta migration e INICIO_DA_REGRA_DE_CONTA_ISO da edge) e reaplique; ou decida com o dono.', v_quantos;
  END IF;
END $guarda_20261703000000$;

-- a. A reconferência sob a trava (corpo da 20261681000000; muda a condição do user_id/prazo e acrescenta as constantes).
CREATE OR REPLACE FUNCTION public.pedido__mudar_status_com_etapa(
    p_order_id uuid,
    p_new_status text,
    p_notes text,
    p_ator uuid,
    p_ator_admin boolean,
    p_pela_edge boolean,
    p_status_esperado text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old_status TEXT;
    v_user_id UUID;
    -- 20261198: quem age chega por parâmetro (a casca update_order_status_
    -- atomic passa auth.uid() e o admin ATUAL; a RPC da edge, o ator
    -- autenticado — as duas leem o papel em auth.users E profiles).
    v_caller_id UUID := p_ator;
    v_is_admin BOOLEAN := COALESCE(p_ator_admin, false);
    -- Só a varredura privada chama este ramo. As portas públicas não passam
    -- admin=true sem um ator autenticado. Não forjamos a identidade da loja.
    v_expira_visitante CONSTANT boolean := p_ator IS NULL
        AND p_ator_admin IS TRUE AND p_pela_edge IS FALSE
        AND p_new_status IS NOT DISTINCT FROM 'cancelled'
        AND p_status_esperado IS NOT DISTINCT FROM 'pending'
        AND p_notes IS NOT DISTINCT FROM 'visitante_sem_confirmacao_72h';
    -- 20261703000000: o pedido de CONTA (user_id preenchido) tambem vence sem aceite,
    -- mas so depois de `v_dias_para_vencer_pedido_de_conta` dias e SO se foi criado a
    -- partir do inicio abaixo (UTC; as mesmas constantes, com os mesmos valores, de
    -- expirar_pedidos_vencidos). O VISITANTE nao muda: 72 h, sem data. Antes do
    -- inicio nada vence de surpresa. Mudar = migration nova.
    v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '2026-12-03 18:00:00+00';
    v_dias_para_vencer_pedido_de_conta CONSTANT integer := 7;
    v_payment_method text;
    v_created_at timestamptz;
    v_cancelled_after_shipping BOOLEAN;
    v_retirada BOOLEAN;
    v_payment_status TEXT;
    v_paid_at TIMESTAMPTZ;
    v_metodo_online TEXT;
    v_gateway_payment_id TEXT;
    v_canal TEXT;
    v_total NUMERIC;
    v_saldo NUMERIC;
    v_item RECORD;
    v_result jsonb;
BEGIN
    -- Antes de qualquer leitura: sem sessão, nem existência de pedido se revela.
    IF v_caller_id IS NULL AND NOT v_expira_visitante THEN
        RAISE EXCEPTION 'Não autorizado: é preciso estar autenticado para alterar um pedido.';
    END IF;

    -- 20261198: ORDEM GLOBAL DE TRAVAS (ver o cabeçalho) — o cancelamento lê
    -- e escreve o ledger do estorno, então trava PRIMEIRO as linhas de
    -- order_refunds do pedido (por id) e SÓ DEPOIS o pedido, como
    -- concluir_estorno e registrar_estorno_manual. Os outros status não
    -- tocam no ledger e não pegam esta trava.
    IF p_new_status = 'cancelled' THEN
        PERFORM 1
           FROM public.order_refunds r
          WHERE r.order_id = p_order_id
          ORDER BY r.id
            FOR UPDATE;
    END IF;

    -- Get current status and lock row
    SELECT status, user_id, cancelled_after_shipping, payment_status, paid_at, total,
           metodo_online, gateway_payment_id, canal,
           COALESCE(customer_data ->> 'shipping_option_id', '') = 'store-pickup',
           payment_method, created_at
      INTO v_old_status, v_user_id, v_cancelled_after_shipping, v_payment_status, v_paid_at, v_total,
           v_metodo_online, v_gateway_payment_id, v_canal, v_retirada, v_payment_method, v_created_at
    FROM public.marketplace_orders
    WHERE id = p_order_id
    FOR UPDATE;

    -- Reconfere a elegibilidade com a linha travada: a loja pode ter aceitado
    -- o pedido ou registrado o recebimento entre a seleção e a trava.
    -- 20261703000000: visitante, 72 h; conta, so a criada a partir do inicio da regra
    -- e com mais de v_dias_para_vencer_pedido_de_conta dias.
    IF v_expira_visitante AND (
        v_old_status IS DISTINCT FROM 'pending'
        OR v_payment_method IS NOT DISTINCT FROM 'online'
        OR v_payment_status IS NOT NULL
        OR v_created_at IS NULL
        OR (v_user_id IS NULL AND v_created_at >= now() - interval '72 hours')
        OR (v_user_id IS NOT NULL
            AND (v_created_at < v_inicio_da_regra_de_7_dias_para_conta
                 OR v_created_at >= now() - make_interval(days => v_dias_para_vencer_pedido_de_conta)))
        OR v_gateway_payment_id IS NOT NULL
    ) THEN
        RETURN NULL;
    END IF;

    IF v_old_status IS NULL THEN
        RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;

    -- Security checks
    -- IS DISTINCT FROM, não `!=`: pedido de convidado tem user_id NULL, e
    -- `NULL != <uuid>` avalia para NULL — o IF não dispararia.
    IF v_user_id IS DISTINCT FROM v_caller_id AND NOT v_is_admin THEN
        RAISE EXCEPTION 'Não autorizado: Você não tem permissão para alterar este pedido.';
    END IF;

    -- Conferência da etapa e gravação sob a mesma trava. NULL só chega
    -- pelas portas antigas, que preservam o comportamento anterior.
    IF p_status_esperado IS NOT NULL
       AND v_old_status IS DISTINCT FROM p_status_esperado THEN
        RAISE EXCEPTION 'pedido_status_mudou: O pedido mudou de situação enquanto você olhava. Atualize e tente de novo.';
    END IF;

    IF NOT v_is_admin THEN
        IF p_new_status IS DISTINCT FROM 'cancelled' THEN
            RAISE EXCEPTION 'Operação não permitida: Usuários só podem cancelar seus próprios pedidos.';
        END IF;
        -- Regra do Gabriel (24/08/2026): o divisor e' se o produto SAIU, nao
        -- foi pago. Nao enviado e enviado podem ser cancelados; entregue nao —
        -- produto entregue e' devolucao, que e' outro assunto e outra decisao.
        IF v_old_status NOT IN ('pending', 'processing', 'shipping') THEN
            RAISE EXCEPTION 'Este pedido não pode mais ser cancelado por você.';
        END IF;

        -- Guarda da 20261180000000 (cliente com cartão vivo), mesma condição
        -- e mesmo texto. 20261198: não vale quando a edge já PROVOU, no
        -- Mercado Pago, que a cobrança da vaga foi anulada (`p_pela_edge`) —
        -- aí não há mais cartão que o banco possa aprovar.
        IF v_payment_status = 'aguardando'
           AND (
                v_metodo_online IN ('credito', 'debito')
                OR v_gateway_payment_id LIKE 'verificando:%'
           )
           AND NOT p_pela_edge
        THEN
            RAISE EXCEPTION 'Este pedido tem uma cobrança no cartão em confirmação com o banco. Aguarde a confirmação ou fale com a loja antes de cancelar.';
        END IF;
    END IF;

    -- 20261198 (S1, o BYPASS): pedido aguardando pagamento com a vaga ocupada
    -- (PIX aberto, cartão, ou o sentinela `verificando:`) só se cancela pela
    -- edge, que anula a cobrança no MP ANTES. Vale para cliente E admin.
    -- `payment_status` NULL com a vaga ocupada é TRANSITÓRIO (a cobrança
    -- existe e ninguém gravou o desfecho ainda) — mesmo tratamento de
    -- 'aguardando': exige a prova da edge (o princípio que a 20261195 aplicou
    -- ao recusado com NULL). Pedido sem vaga (não online, ou online sem
    -- cobrança) e pedido com desfecho gravado (pago etc.) não caem aqui.
    -- Re-cancelar um pedido já cancelado também não (não há efeito novo:
    -- estoque e estorno são idempotentes). "não pode ser cancelado": a frase
    -- que a fila offline do painel trata como terminal.
    IF p_new_status = 'cancelled'
       AND v_old_status IS DISTINCT FROM 'cancelled'
       AND (v_payment_status IS NULL OR v_payment_status = 'aguardando')
       AND v_gateway_payment_id IS NOT NULL
       AND NOT p_pela_edge
    THEN
        RAISE EXCEPTION 'Este pedido tem uma cobrança aberta no Mercado Pago e não pode ser cancelado por aqui. Use o botão Cancelar do pedido: ele anula a cobrança antes de cancelar.';
    END IF;

    -- Grava o que o app hoje ESQUECE ao cancelar: se o produto ja tinha saido.
    -- Sem isto, depois do cancelamento nao ha como saber se o estorno espera a
    -- mercadoria voltar. Nao existe tabela de historico de status neste banco.
    -- (v_old_status = 'shipping' e p_new_status = 'cancelled' ja garantem que
    -- os dois sao distintos -- sem clausula extra sobre isso.)
    -- 20261198: ENTREGUE também é "o produto saiu" — e com mais certeza. O
    -- carimbo é o FATO HISTÓRICO e nada o apaga (reativar não mexe nele): sem
    -- ele, entregue -> cancelar -> reativar (processing) -> cancelar perdia a
    -- memória da entrega e o 2º cancelamento creditava o estoque e abria o
    -- estorno sem a peça voltar. Com ele, o estoque só volta pelo retorno
    -- físico explícito (confirmar_retorno_do_produto, idempotente) e o
    -- estorno espera o lojista, como no 'shipping'. Fora: a venda de BALCÃO
    -- (`canal = 'presencial'`), que NASCE 'delivered' e cujo cancelamento
    -- devolve o estoque na hora (ver o bloco do estoque abaixo).
    IF p_new_status = 'cancelled'
       AND (
            (v_old_status = 'shipping' AND NOT (v_retirada AND v_is_admin))
            OR (v_old_status = 'delivered' AND v_canal IS DISTINCT FROM 'presencial')
       ) THEN
        UPDATE public.marketplace_orders
           SET cancelled_after_shipping = true
         WHERE id = p_order_id;
    END IF;

    -- LEDGER DO ESTORNO (2026110000000, regra do Gabriel 24/08/2026):
    -- pedido PAGO cancelado SEM ter saido -> o pedido de devolucao NASCE
    -- AQUI, na MESMA transacao do cancelamento. Ou as duas coisas acontecem
    -- juntas, ou nenhuma (ROLLBACK). Shipping só entra para retirada cancelada
    -- pelo admin; o cliente pode já ter levado a peça. NOT v_cancelled_after_shipping (laudo C2
    -- do PR #436); payment_status pago E paid_at (dado legado sem paid_at
    -- não gera linha).
    -- 20261198 (R11): o valor é o REMANESCENTE (`pedido__saldo_a_estornar`,
    -- a conta de solicitar_estorno): total − já confirmado − em voo −
    -- reembolso manual de devolução. Substitui o "NOT EXISTS (solicitado/
    -- em_processamento/concluido)" + "total − manual": aquela regra não abria
    -- os 70 restantes de um pago 100 com 30 já devolvidos. O ciclo
    -- reativar->cancelar continua abrindo UMA linha só: a primeira reserva o
    -- saldo inteiro (em voo) e a segunda vê saldo zero.
    --   solicitado_por: quem cancelou — lojista pelo painel, cliente no app.
    IF p_new_status = 'cancelled'
       AND (v_old_status IN ('pending', 'processing') OR (v_old_status = 'shipping' AND v_retirada AND v_is_admin))
       AND v_payment_status IN ('pago', 'pago_apos_expirar')
       AND v_paid_at IS NOT NULL
       AND NOT v_cancelled_after_shipping
    THEN
        v_saldo := public.pedido__saldo_a_estornar(p_order_id);

        IF v_saldo > 0 THEN
            INSERT INTO public.order_refunds (order_id, amount, motivo, solicitado_por)
            VALUES (p_order_id, v_saldo, 'cancelamento antes do envio',
                    CASE WHEN v_is_admin THEN 'lojista' ELSE 'cliente' END);
        END IF;
    END IF;

    -- STOCK RESTORATION LOGIC
    -- Em 'shipping', só o admin pode liberar estoque de retirada de imediato.
    -- Para o cliente permanece o retorno físico confirmado pela loja.
    -- 20261198: `delivered` é o mesmo caso, com mais certeza ainda — a peça
    -- foi ENTREGUE. Cancelar não a traz de volta; o estoque só volta pelo
    -- fluxo de devolução. EXCEÇÃO: a venda de BALCÃO (`canal =
    -- 'presencial'`) nasce 'delivered' e o cancelamento dela sempre devolveu
    -- o estoque (invariante (d)(j) de tests/banco/invariantes-dinheiro.cjs:
    -- "entra no MESMO caminho de cancelamento do resto do app") — fica como
    -- estava; o plano S1 não decidiu sobre ela.
    --
    -- `NOT v_cancelled_after_shipping` (laudo 0109, A8): pedido cancelado
    -- apos o envio que a loja REATIVA e re-cancela a partir de 'processing'
    -- e' o mesmo envio — a peca continua com o cliente, e creditar aqui era
    -- phantom.
    IF p_new_status = 'cancelled'
       AND v_old_status IS DISTINCT FROM 'cancelled'
       AND (v_old_status IS DISTINCT FROM 'shipping' OR (v_retirada AND v_is_admin))
       AND (v_old_status IS DISTINCT FROM 'delivered' OR v_canal = 'presencial')
       AND NOT v_cancelled_after_shipping THEN
        -- Mesmo laco de public.devolver_estoque(uuid); idempotente pelo fato
        -- (stock_returned_at): a oscilacao cancelled -> processing ->
        -- cancelled credita UMA vez, na primeira.
        PERFORM public.devolver_estoque(p_order_id);

        -- A vaga do cupom NAO volta aqui (Rodada 4): so' na varredura
        -- devolver_cupons_de_pedidos_mortos(), depois que o PIX ja nao pode
        -- mais ser pago.
    END IF;

    -- Update status
    UPDATE public.marketplace_orders
    SET status = p_new_status, updated_at = NOW()
    WHERE id = p_order_id
    RETURNING to_jsonb(public.marketplace_orders.*) INTO v_result;

    -- Log history
    INSERT INTO public.marketplace_order_history (order_id, old_status, new_status, notes, created_by)
    VALUES (p_order_id, v_old_status, p_new_status, p_notes, v_caller_id);

    RETURN v_result;
END;
$$;

-- b. A varredura (corpo da 20261681000000; muda a condição do 2º laço e acrescenta as constantes).
CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $expirar$
DECLARE
    v_pedido   RECORD;
    v_expirados integer := 0;
    -- 20261703000000: o pedido de CONTA (user_id preenchido) na entrega/retirada que
    -- a loja nao aceitou tambem vence, mas so depois de v_dias_para_vencer_pedido_de_conta
    -- dias e SO se criado a partir do inicio abaixo (UTC), para nenhum pedido antigo
    -- ser cancelado de surpresa. O VISITANTE nao muda: 72 h, sem data (como desde
    -- 20261681000000). Os mesmos valores moram em pedido__mudar_status_com_etapa e em
    -- supabase/functions/_shared/aviso-visitante-vence.ts (o teste de paridade reprova
    -- se divergirem). Mudar = migration nova que troca os tres.
    v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '2026-12-03 18:00:00+00';
    v_dias_para_vencer_pedido_de_conta CONSTANT integer := 7;
BEGIN
    -- FOR UPDATE SKIP LOCKED protege contra OUTRA varredura: se dois ciclos do
    -- pg_cron se sobrepuserem, o segundo pula a linha travada em vez de creditar
    -- estoque duas vezes. NAO resolve a corrida com o webhook da Fase 3: se a
    -- varredura pegar a trava primeiro, o UPDATE do webhook espera, reavalia o
    -- WHERE por id (que continua valendo) e sobrescreve — sai pedido 'pago' com
    -- status 'cancelled' e estoque ja devolvido. Tratar esse estado e' obrigacao
    -- de quem escrever o webhook; a CHECK ja reserva 'pago_apos_expirar' para
    -- ele. Este comentario e' o que a Fase 3 vai ler: nao prometa aqui garantia
    -- que o codigo nao da.
    --
    -- status = 'pending' e' o filtro que impede credito em dobro: quando o
    -- cliente cancela pelo app, a update_order_status_atomic JA devolve o
    -- estoque e NAO escreve payment_status. Sem este AND, o pedido cancelado as
    -- 10:05 seria varrido as 10:30 e creditado uma segunda vez. Vale tambem para
    -- o pedido que o admin adiantou para 'processing' dentro dos 30 minutos:
    -- venda fechada por fora nao pode ser cancelada por varredura.
    FOR v_pedido IN
        SELECT id
        FROM public.marketplace_orders
        WHERE payment_status = 'aguardando'
          AND status = 'pending'
          AND expires_at IS NOT NULL
          AND expires_at < now()
          -- Cartao possivelmente vivo NAO expira enquanto a reconciliacao ainda
          -- o enxerga (mesma janela de 24 h de pagamentos_a_reconciliar,
          -- 20261010000000): um cartao em analise antifraude nao estende
          -- expires_at, e cancelar aqui devolveria o estoque de um pedido que o
          -- banco ainda pode aprovar. O COALESCE embrulha o teste inteiro: com
          -- metodo_online NULL, NOT (NULL) seria NULL e a linha sumiria da
          -- varredura. PIX, sem vaga e vaga liberada nunca sao "cartao vivo".
          AND (
                expires_at <= now() - interval '24 hours'
                OR NOT COALESCE(
                     gateway_payment_id LIKE 'verificando:%'
                     OR (
                          gateway_payment_id IS NOT NULL
                          AND metodo_online IN ('credito', 'debito')
                        ),
                     false
                   )
              )
          -- PIX com cobranca na vaga ganha 10 minutos de folga depois do vencimento
          -- do QR (20261393000000). O QR vale ate o expires_at, mas o aviso do
          -- Mercado Pago de um PIX pago nos ultimos segundos pode chegar minutos
          -- depois (atraso medido de ~90 s em 16/08/2026): cancelar aqui devolveria o
          -- estoque de um pedido que acabou de ser pago (o aviso viraria
          -- pago_apos_expirar e a mercadoria poderia ser vendida a outra pessoa).
          -- PIX com cobranca na vaga := gateway_payment_id de verdade (o sentinela
          -- 'verificando:%' e' do cartao e ja tem o teto de 24 h acima) E
          -- metodo_online = 'pix'. Os 10 minutos cobrem uma passada inteira da
          -- reconciliacao (a cada 10 min, 20261010000000), que confirma o pagamento
          -- como 'pago' enquanto o pedido ainda e' aguardando/pending. PIX sem
          -- cobranca na vaga (NULL/NULL, vaga liberada, metodo NULL) expira no
          -- horario de sempre. O COALESCE embrulha o teste inteiro: com
          -- metodo_online NULL, NOT (NULL) seria NULL e a linha sumiria da varredura.
          AND (
                expires_at <= now() - interval '10 minutes'
                OR NOT COALESCE(
                     gateway_payment_id IS NOT NULL
                     AND gateway_payment_id NOT LIKE 'verificando:%'
                     AND metodo_online = 'pix',
                     false
                   )
              )
        FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM public.devolver_estoque(v_pedido.id);

        UPDATE public.marketplace_orders
           SET payment_status = 'expirado',
               status         = 'cancelled',
               updated_at     = now()
         WHERE id = v_pedido.id;

        v_expirados := v_expirados + 1;
    END LOOP;

    -- Reservas na entrega/retirada (visitante ou conta) não têm expires_at do
    -- Pix. O painel e o estorno travam primeiro o ledger, depois o pedido. A
    -- seleção de candidatos é sem trava justamente para preservar essa ordem.
    -- 20261703000000: visitante, mais de 72 h (sempre); conta, mais de
    -- v_dias_para_vencer_pedido_de_conta dias e criada a partir do inicio da regra.
    FOR v_pedido IN
        SELECT o.id
          FROM public.marketplace_orders o
         WHERE (
                (o.user_id IS NULL AND o.created_at < now() - interval '72 hours')
                OR (o.user_id IS NOT NULL
                    AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta
                    AND o.created_at < now() - make_interval(days => v_dias_para_vencer_pedido_de_conta))
               )
           AND o.payment_method IS DISTINCT FROM 'online'
           AND o.status = 'pending'
           AND o.payment_status IS NULL
         ORDER BY o.created_at, o.id
    LOOP
        BEGIN
            PERFORM 1 FROM public.order_refunds r
             WHERE r.order_id = v_pedido.id
             ORDER BY r.id
             FOR UPDATE NOWAIT;
            PERFORM 1 FROM public.marketplace_orders o
             WHERE o.id = v_pedido.id
             FOR UPDATE SKIP LOCKED;
            IF FOUND THEN
                IF public.pedido__mudar_status_com_etapa(
                    v_pedido.id, 'cancelled', 'visitante_sem_confirmacao_72h',
                    NULL::uuid, true, false, 'pending'
                ) IS NOT NULL THEN
                    v_expirados := v_expirados + 1;
                END IF;
            END IF;
        EXCEPTION WHEN lock_not_available THEN
            -- Alguém já está tratando este pedido; o próximo ciclo reavalia.
            CONTINUE;
        END;
    END LOOP;

    RETURN v_expirados;
END;
$expirar$;

DO $posvoo_20261703000000$
DECLARE
  r record;
  c text;
  v_hash text;
  v_atributos jsonb;
  v_prosrc text;
  v_constantes CONSTANT text[] := ARRAY[
    'v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := ''2026-12-03 18:00:00+00'';',
    'v_dias_para_vencer_pedido_de_conta CONSTANT integer := 7;'
  ];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('expirar_pedidos_vencidos', 'public.expirar_pedidos_vencidos()', '6673e97b1a8d9ac0face0c0c92fbb037'),
    ('pedido__mudar_status_com_etapa', 'public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', '89d849b2ad61bc0faaa21402931bdb4e')
  ) AS esperado(nome, assinatura, hash)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc', p.prosrc
      INTO v_hash, v_atributos, v_prosrc
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS DISTINCT FROM r.hash
       OR v_atributos IS DISTINCT FROM current_setting('ikcous.foto1703_' || r.nome, true)::jsonb THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo esperado e o mesmo contrato (dono, OID, atributos, ACL).', r.assinatura;
    END IF;
    -- Data do inicio e prazo da conta: UMA vez em cada funcao, e os mesmos nas duas.
    FOREACH c IN ARRAY v_constantes LOOP
      IF (length(v_prosrc) - length(replace(v_prosrc, c, ''))) / length(c) <> 1 THEN
        RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao tem a constante (%) exatamente uma vez.', r.assinatura, c;
      END IF;
    END LOOP;
  END LOOP;
END $posvoo_20261703000000$;
