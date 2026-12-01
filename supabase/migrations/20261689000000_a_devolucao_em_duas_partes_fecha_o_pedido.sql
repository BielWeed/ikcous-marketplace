-- ============================================================================
-- Migration 20261689000000 - a devolucao em duas partes fecha o pedido
-- (DINHEIRO; ADITIVA: um CREATE OR REPLACE de funcao, nenhum dado lido nem reescrito)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- Pedido de R$ 100 cancelado e pago. A devolucao de R$ 40 pelo Mercado Pago falhou mas pode ter saido; passados 7 dias a lojista
-- usa a saida "devolvi por fora" (registrar_estorno_manual_apos_espera, 20261241000000). Como R$ 40 nao cobre o saldo, a saida e
-- PARCIAL: marca a linha (order_refund_prova.por_fora_liberado_em, sem a marca de substituida) e o pedido continua 'pago'. Ela
-- devolve os R$ 60 que faltam pelo botao da ficha e o Mercado Pago conclui: concluir_estorno (corpo da 20261270000000) so vira o
-- pedido para 'estornado' quando valor_estornado alcanca o total, e valor_estornado so tem os R$ 60 do Mercado Pago. Resultado: o
-- pedido fica 'pago' com saldo zero (pedido__saldo_a_estornar ja desconta o por fora parcial), e o Inicio, a lista e a ficha dizem
-- "para conferir" PARA SEMPRE, sem acao nenhuma que feche o caso. O Financeiro tambem nunca lanca os R$ 40 que sairam por fora.
--
-- 2. A REGRA NOVA, SO ISTO (concluir_estorno)
--
--   * A virada para 'estornado' (e o paid_at que a acompanha) passa a somar ao acumulado do Mercado Pago o POR FORA PARCIAL ja
--     registrado do pedido: soma de order_refunds.amount das linhas com por_fora_liberado_em e SEM substituida_por_manual_em, a MESMA
--     parcela que pedido__saldo_a_estornar e a saida dos 7 dias ja descontam. valor_estornado continua somando SO o que o Mercado
--     Pago confirmou, e o teto M3 (valor_estornado + linha <= total) nao muda.
--   * Reembolso manual de DEVOLUCAO (devolucoes.reembolso_manual) fica FORA de proposito: ele so existe em pedido ENTREGUE, e conta-lo
--     aqui mudaria o status do pedido entregue devolvido parte por fora e parte pelo Mercado Pago (fora deste defeito). O por fora
--     parcial so nasce na saida dos 7 dias do pedido CANCELADO e pago.
--   * Caso normal (nenhuma marca de por fora no pedido): o por fora soma 0 e a funcao decide EXATAMENTE como antes.
--   * Corrida com a saida dos 7 dias: ela trava TODAS as linhas do pedido antes de marcar, e esta funcao ja segura a sua linha pelo
--     UPDATE do inicio; as duas se enfileiram, e a leitura do por fora (depois da trava do pedido) ve a marca ja gravada.
--
-- 3. O QUE NAO MUDA (de proposito)
--
--   * Assinatura, retorno jsonb, VOLATILE, SECURITY DEFINER, search_path, dono, ACL (so o servidor executa) e o COMMENT; o contrato
--     do retorno (concluido, ja_concluida, valor_estornado, payment_status); a idempotencia (reentrega nao soma de novo); o erro
--     estorno_acima_do_total; o fechamento da reserva nunca paga (so pedido 'aguardando', onde nao existe por fora).
--
-- 4. DADOS EXISTENTES E QUEM LE
--
-- Nenhuma linha e escrita nem reescrita aqui: so o corpo de UMA funcao muda. Pedido que JA ficou preso ('pago', saldo zero, Mercado
-- Pago + por fora cobrindo o total) NAO e consertado por esta migration: a regra nova vale na PROXIMA conclusao de estorno, e esses
-- pedidos nao tem mais nenhuma. Quem le o resultado: as edges webhook-mercadopago, reconciliar-pagamentos e estornar-pagamento (usam
-- so valor_estornado e ja_concluida do retorno) e as funcoes SQL que a chamam (contestacao, estorno externo do Mercado Pago,
-- reemissao). Pedido 'estornado' sai do balde "Devolver agora" e do Dinheiro a devolver do Inicio, e o Financeiro passa a lancar o
-- "Estorno registrado fora do app" pela diferenca (total - valor_estornado), que e exatamente o por fora.
--
-- 5. PRE-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de replace(prosrc, E'\r', '')) nao for o da 20261270000000 (1738457c2b95c5c3709beed42e656394) nem o
-- desta (ff42082a1fafa3fbaa7cb618530f5c55); se houver sobrecarga; se atributos ou ACL nao forem os conhecidos; se faltar
-- order_refund_prova, uma coluna que o corpo novo le, ou o SELECT dela para o dono de concluir_estorno. Fotografa o registro de
-- pg_proc (menos o texto) e a conferencia final exige que seja igual.
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- O pre-voo aceita o corpo desta migration; CREATE OR REPLACE com o mesmo texto deixa o mesmo estado, entao rodar duas vezes e
-- inofensivo. Sem BEGIN/COMMIT de nivel superior (regra da casa: o aplicador fornece a transacao inteira); pre-voo, troca de corpo
-- e conferencia caem juntos ou nao caem. Aditiva e sem DROP.
--
-- 7. ORDEM E ROLLBACK
--
-- Depois da 20261270000000 (o pre-voo recusa outro corpo) e da 20261241000000 (order_refund_prova). So banco; o front deste lote
-- nao depende dela. ROLLBACK MANUAL: rollback-manual-20261689000000_a_devolucao_em_duas_partes_fecha_o_pedido.sql devolve o corpo
-- da 20261270000000 byte a byte; ele vem ANTES do rollback da 20261270000000 (o dele so aceita o corpo dele). Pedido que ja virou
-- 'estornado' pela regra nova continua estornado (o rollback nao toca em dado).
--
-- 8. FICHA DE VERIFICACAO
--
--   242b (ANTES): o corpo vivo e o da 20261270000000; 242a (DEPOIS): o corpo vivo e o desta.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.concluir_estorno(uuid,text,text,text)');
--      -- esperado: ff42082a1fafa3fbaa7cb618530f5c55.
--   2. proacl, prosecdef e proconfig iguais antes e depois.
--   PROVA VIVA: tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261689$
DECLARE
  v_oid oid;
  v_hash text;
  v_atributos jsonb;
  v_falta text;
BEGIN
  v_oid := to_regprocedure('public.concluir_estorno(uuid,text,text,text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.concluir_estorno(uuid,text,text,text) nao existe.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'concluir_estorno') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: concluir_estorno tem sobrecarga em public - meca a loja e revise antes de aplicar.';
  END IF;

  -- Corpo identificado pelo CONTEUDO: o da 20261270000000 (aplica) ou o desta migration (reaplicar e no-op).
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_atributos
    FROM pg_proc p
   WHERE p.oid = v_oid;
  IF v_hash IS NULL OR v_hash NOT IN ('1738457c2b95c5c3709beed42e656394', 'ff42082a1fafa3fbaa7cb618530f5c55') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de concluir_estorno (hash %) nao e o da 20261270000000 nem o desta migration - capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
  END IF;

  -- Atributos que o CREATE OR REPLACE reescreve: tem de ser os de sempre.
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_oid
          AND l.lanname = 'plpgsql'
          AND p.prokind = 'f'
          AND p.prosecdef
          AND p.provolatile = 'v'
          AND NOT p.proretset
          AND NOT p.proisstrict
          AND p.pronargs = 4
          AND p.pronargdefaults = 3
          AND p.proconfig = ARRAY['search_path=public']::text[]
          AND pg_get_function_result(p.oid) = 'jsonb'
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de concluir_estorno (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou retorno) nao sao os conhecidos - meca a loja e revise antes de aplicar.';
  END IF;

  -- ACL: so o servidor executa (nenhum PUBLIC, anon ou authenticated; service_role sim).
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ACL de concluir_estorno nao e a conhecida (so o servidor executa) - meca a loja e revise.';
  END IF;

  -- Fotografia de OID, dono, ACL e TODOS os atributos: o CREATE OR REPLACE so pode trocar prosrc.
  PERFORM set_config('ikcous.concluir_estorno16890_atributos', v_atributos::text, true);

  -- O PL/pgSQL so acusa tabela ou coluna ausente na hora de EXECUTAR, nao ao criar: confere antes.
  SELECT string_agg(d.item, ', ' ORDER BY d.item) INTO v_falta
    FROM unnest(ARRAY['order_refunds.id', 'order_refunds.order_id', 'order_refunds.amount',
                      'order_refund_prova.refund_id', 'order_refund_prova.por_fora_liberado_em',
                      'order_refund_prova.substituida_por_manual_em']) AS d(item)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = to_regclass('public.' || split_part(d.item, '.', 1))
                        AND a.attname = split_part(d.item, '.', 2) AND a.attnum > 0 AND NOT a.attisdropped);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que o corpo novo le nao existem: % - aplique a 20261241000000 antes.', v_falta;
  END IF;

  -- order_refund_prova e fechada a todo papel de aplicacao (20261241000000); quem a le aqui e o DONO de concluir_estorno.
  IF NOT has_table_privilege((SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.oid = v_oid),
                             'public.order_refund_prova', 'SELECT') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: o dono de concluir_estorno nao le order_refund_prova - meca a loja e revise.';
  END IF;
END $preflight_20261689$;

-- concluir_estorno: corpo vigente da 20261270000000_pagamento_adiantado_e_estorno_antes_da_confirmacao.sql, com o por fora parcial
-- registrado somado so na virada para 'estornado' (e no paid_at que a acompanha).
CREATE OR REPLACE FUNCTION public.concluir_estorno(
    p_refund_id uuid,
    p_mp_refund_id text DEFAULT NULL,
    p_mp_status text DEFAULT NULL,
    p_mp_status_detail text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_amount numeric(12,2);
    v_order_id uuid;
    v_valor_estornado numeric(12,2);
    v_payment_status text;
    v_pedido record;
    v_por_fora numeric(12,2);
BEGIN
    -- Linha que nao existe e' erro de PROGRAMACAO (quem chama carregou a
    -- linha antes): falha alto, nao devolve "ja concluida" disfarcada.
    IF NOT EXISTS (SELECT 1 FROM public.order_refunds WHERE id = p_refund_id) THEN
        RAISE EXCEPTION 'Linha de devolução não encontrada: %.', p_refund_id;
    END IF;

    -- A conclusao da linha + o carimbo, SO' na primeira passagem (P13).
    -- COALESCE nos campos do MP: quem ja' gravou diagnostico melhor (a
    -- consulta do cron) nao e' sobrescrito por quem chegou depois.
    UPDATE public.order_refunds
       SET status = 'concluido',
           mp_refund_id = COALESCE(p_mp_refund_id, mp_refund_id),
           mp_status = COALESCE(p_mp_status, mp_status),
           mp_status_detail = COALESCE(p_mp_status_detail, mp_status_detail),
           concluido_em = now(),
           updated_at = now()
     WHERE id = p_refund_id
       AND (status <> 'concluido' OR concluido_em IS NULL)
    RETURNING amount, order_id INTO v_amount, v_order_id;

    IF v_order_id IS NULL THEN
        -- Ja' concluida antes (P13a): devolve o estado SEM somar de novo.
        -- E' o contrato que faz webhook/cron/edge poderem completar o mesmo
        -- estorno sem cuidado de coordenacao entre eles.
        SELECT o.valor_estornado, o.payment_status
          INTO v_valor_estornado, v_payment_status
          FROM public.marketplace_orders o
          JOIN public.order_refunds r ON r.order_id = o.id
         WHERE r.id = p_refund_id;
        RETURN jsonb_build_object(
            'concluido', true,
            'ja_concluida', true,
            'valor_estornado', v_valor_estornado,
            'payment_status', v_payment_status
        );
    END IF;

    -- Ordem global preservada: linha do refund (UPDATE acima), depois pedido.
    -- A fotografia sob a trava decide se ainda existe uma reserva nunca paga.
    SELECT status, payment_status, paid_at, stock_returned_at, cancelled_after_shipping
      INTO v_pedido
      FROM public.marketplace_orders
     WHERE id = v_order_id
     FOR UPDATE;

    -- O que JÁ saiu por fora deste pedido e está registrado (20261689000000): a
    -- saída dos 7 dias PARCIAL (linha com por_fora_liberado_em SEM a marca de
    -- substituída; registrar_estorno_manual_apos_espera, 20261241000000), a MESMA
    -- parcela que pedido__saldo_a_estornar desconta. Conta só para FECHAR o pedido:
    -- sem ela, o resto devolvido pelo Mercado Pago deixava o pedido 'pago' com saldo
    -- zero, "para conferir" para sempre. NÃO entra em valor_estornado (que segue só
    -- o que o MP confirmou) nem no teto M3 abaixo. A saída dos 7 dias trava TODAS
    -- as linhas do pedido antes de marcar, e esta conclusão já segura a sua linha
    -- (o UPDATE acima): as duas se enfileiram e esta leitura vê a marca gravada.
    SELECT COALESCE(sum(x.amount), 0)
      INTO v_por_fora
      FROM public.order_refunds x
      JOIN public.order_refund_prova pf ON pf.refund_id = x.id
     WHERE x.order_id = v_order_id
       AND pf.por_fora_liberado_em IS NOT NULL
       AND pf.substituida_por_manual_em IS NULL;

    -- A soma e' AQUI e so' aqui: valor_estornado so' anda com confirmacao
    -- do Mercado Pago (o chamador atestou). payment_status vira 'estornado'
    -- apenas quando o acumulado alcanca o total (somado ao por fora registrado,
    -- v_por_fora, 20261689000000) — parcial mantem o que era
    -- (o CASE le o valor ANTIGO da linha, regra do UPDATE do Postgres).
    -- A condicao valor_estornado + v_amount <= total e' a M3 do laudo do
    -- PR #439: a RPC e' o UNICO ponto por onde a soma passa (a Task 5 vai
    -- inserir linhas 'sistema' de estorno feito FORA do app) — o acumulado
    -- NUNCA passa do total do pedido.
    UPDATE public.marketplace_orders
       SET valor_estornado = valor_estornado + v_amount,
           payment_status = CASE
               WHEN valor_estornado + v_amount + v_por_fora >= total THEN 'estornado'
               ELSE payment_status
           END,
           -- O MP confirmou dinheiro devolvido: houve entrada mesmo que o
           -- evento de aprovação não tenha chegado. Sem data de aprovação
           -- persistida, usa o instante desta conclusão do estorno.
           paid_at = CASE WHEN valor_estornado + v_amount + v_por_fora >= total
                          THEN COALESCE(paid_at, now()) ELSE paid_at END,
           updated_at = now()
     WHERE id = v_order_id
       AND valor_estornado + v_amount <= total
    RETURNING valor_estornado, payment_status INTO v_valor_estornado, v_payment_status;

    IF v_valor_estornado IS NULL THEN
        -- Soma que passaria do total: RECUSA com erro nomeado (a Task 5
        -- decide o que fazer com estorno externo maior que o pago). A
        -- excecao desfaz tambem a conclusao da linha acima — mesma
        -- transacao, nada fica meio-concluido. Prova: P14b.
        RAISE EXCEPTION 'estorno_acima_do_total: a linha % somaria % e o acumulado passaria do total do pedido %.',
            p_refund_id, v_amount, v_order_id;
    END IF;

    -- Só a reserva pending NUNCA confirmada pode voltar automaticamente.
    -- Parcial, pedido já pago/adiantado ou com envio anterior não reestocam.
    -- devolver_estoque vigente já é idempotente por stock_returned_at.
    -- Mantém o carimbo explícito; tudo é desfeito junto se esta transação falhar.
    IF v_payment_status = 'estornado'
       AND v_pedido.paid_at IS NULL
       AND v_pedido.payment_status = 'aguardando'
       AND v_pedido.status = 'pending'
       AND NOT COALESCE(v_pedido.cancelled_after_shipping, false) THEN
        IF v_pedido.stock_returned_at IS NULL THEN
            PERFORM public.devolver_estoque(v_order_id);
            UPDATE public.marketplace_orders
               SET stock_returned_at = COALESCE(stock_returned_at, now())
             WHERE id = v_order_id;
        END IF;
        UPDATE public.marketplace_orders
           SET status = 'cancelled', updated_at = now()
         WHERE id = v_order_id;
    END IF;

    RETURN jsonb_build_object(
        'concluido', true,
        'ja_concluida', false,
        'valor_estornado', v_valor_estornado,
        'payment_status', v_payment_status
    );
END;
$$;

-- CONFERENCIA no instante do apply: aborta se o corpo vivo nao e o novo, se algum atributo mudou, ou se a ACL abriu.
DO $conferencia_20261689$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  v_oid := to_regprocedure('public.concluir_estorno(uuid,text,text,text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'conferencia 20261689: concluir_estorno sumiu';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'concluir_estorno') <> 1 THEN
    RAISE EXCEPTION 'conferencia 20261689: concluir_estorno ficou com sobrecarga';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM 'ff42082a1fafa3fbaa7cb618530f5c55' THEN
    RAISE EXCEPTION 'conferencia 20261689: corpo vivo de concluir_estorno (hash %) nao e o desta migration', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_oid
          AND (to_jsonb(p) - 'prosrc') = current_setting('ikcous.concluir_estorno16890_atributos')::jsonb
     ) THEN
    RAISE EXCEPTION 'conferencia 20261689: atributos de concluir_estorno mudaram (so o texto podia mudar)';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_oid, 'EXECUTE')
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia 20261689: a ACL de concluir_estorno mudou (so o servidor executa)';
  END IF;
END $conferencia_20261689$;
