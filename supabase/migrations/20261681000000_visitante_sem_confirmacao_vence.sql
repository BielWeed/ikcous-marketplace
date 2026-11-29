-- LOTE-732: pedido pendente de visitante fora do pagamento online tem 72 horas
-- se não houver pagamento registrado. Aplicar só troca corpos, não cancela pedidos.
-- A próxima varredura pode alcançar pedidos antigos. O cancelamento usa a
-- rotina interna do painel; o cron de cupons continua responsável pela vaga.
-- Bases: 20261393000000 (cron), 20261405700000 (painel), 20261665000000 (OTP).
-- Consultas somente leitura: 234b antes, 234a depois.

DO $prevoo_1681$
DECLARE
  v_ok boolean;
  v_foto text;
BEGIN
  WITH esperadas(assinatura, retorno, aberta_no_otp, anterior, nova) AS (
    VALUES
      ('public.expirar_pedidos_vencidos()', 'integer', false,
       '463086667b8d20b327c37faac9a9b16f', 'c7d572c30eff71ac9c17725a4f48275a'),
      ('public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', 'jsonb', false,
       '85468e44910e8ebda435577587256f1f', '85c89bcdaa332d00ddcb26bceb93f6ca'),
      ('public.get_orders_by_otp_v2(text,text,text,text)', 'jsonb', true,
       '95d6957283869602683047a97d608074', 'd1cd252b7d296d826d32d50a0b8dacfa')
  ), estado AS (
    SELECT e.*, p.oid, p.proowner, p.proacl, md5(replace(p.prosrc, chr(13), '')) AS corpo,
           (p.prokind = 'f' AND p.prosecdef AND p.provolatile = 'v'
            AND NOT p.proisstrict AND NOT p.proretset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = e.retorno AND l.lanname = 'plpgsql'
            AND (SELECT count(*) FROM pg_proc q
                  WHERE q.pronamespace = p.pronamespace AND q.proname = p.proname) = 1
            AND has_function_privilege('anon', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND NOT EXISTS (
                SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                 WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
            )
            AND (NOT e.aberta_no_otp OR has_function_privilege('service_role', p.oid, 'EXECUTE'))
            AND (e.assinatura NOT LIKE 'public.pedido__mudar_status_com_etapa(%'
                 OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))) AS atributos
      FROM esperadas e LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
      LEFT JOIN pg_language l ON p.prolang = l.oid
  )
  SELECT (bool_and((corpo = anterior AND atributos) IS TRUE) OR
          bool_and((corpo = nova AND atributos) IS TRUE)),
         jsonb_agg(jsonb_build_array(oid, proowner, proacl) ORDER BY assinatura)::text
    INTO v_ok, v_foto FROM estado;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT 20261681000000: corpos ou permissões inesperados (prevoo)';
  END IF;
  PERFORM set_config('ikcous.foto_20261681000000', v_foto, true);
END $prevoo_1681$;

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
    IF v_expira_visitante AND (
        v_old_status IS DISTINCT FROM 'pending'
        OR v_user_id IS NOT NULL
        OR v_payment_method IS NOT DISTINCT FROM 'online'
        OR v_payment_status IS NOT NULL
        OR v_created_at IS NULL
        OR v_created_at >= now() - interval '72 hours'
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

CREATE OR REPLACE FUNCTION public.get_orders_by_otp_v2("p_email" "text", "p_whatsapp" "text", "p_fragmento" "text", "p_otp" "text") RETURNS "jsonb"
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_rec public.otp_verifications%ROWTYPE;
    v_order_id uuid;
    v_candidato uuid;
    v_agora timestamptz;
    v_max_tentativas CONSTANT integer := 5;
    v_recusa CONSTANT jsonb := jsonb_build_object('ok', false, 'error', 'Código inválido ou expirado.');
    v_bloqueado CONSTANT jsonb := jsonb_build_object(
        'ok', false,
        'motivo', 'bloqueado_ate_expirar',
        'error', 'Código bloqueado por excesso de tentativas. Aguarde o código vencer antes de pedir outro.'
    );
    v_fragmento text := trim(coalesce(p_fragmento, ''));
BEGIN
    -- O trio, com as MESMAS regras da generate_order_otp_v2 (20260820000000):
    -- os dois canais obrigatorios e o fragmento so com o alfabeto de um UUID.
    IF coalesce(trim(p_email), '') = '' OR coalesce(trim(p_whatsapp), '') = ''
       OR v_fragmento !~ '^[0-9a-fA-F-]{6,}$' THEN
        RETURN v_recusa;
    END IF;

    -- A mesma trava e a mesma identidade na emissão e na verificação. Só o
    -- pedido é travado, não a linha de auth.users. Um trio ambíguo não serve.
    FOR v_candidato IN
        SELECT o.id
          FROM public.marketplace_orders o
          LEFT JOIN auth.users u ON u.id = o.user_id
         WHERE regexp_replace(
                   coalesce(o.customer_phone, o.customer_data->>'whatsapp', ''),
                   '[^0-9]', '', 'g'
               ) = regexp_replace(p_whatsapp, '[^0-9]', '', 'g')
           AND (
                 LOWER(coalesce(o.customer_data->>'email', '')) = LOWER(trim(p_email))
              OR LOWER(coalesce(u.email, ''))                   = LOWER(trim(p_email))
           )
           AND o.id::text ILIKE '%' || v_fragmento
         ORDER BY o.id
         LIMIT 2
         FOR NO KEY UPDATE OF o
    LOOP
        IF v_order_id IS NOT NULL THEN
            RETURN v_recusa;
        END IF;
        v_order_id := v_candidato;
    END LOOP;
    IF v_order_id IS NULL THEN
        RETURN v_recusa;
    END IF;

    -- Não cair para um código anterior se o mais recente já venceu ou foi usado.
    SELECT v.* INTO v_rec
      FROM public.otp_verifications v
     WHERE v.order_id = v_order_id
     ORDER BY v.created_at DESC NULLS LAST, v.id DESC
     LIMIT 1
     FOR UPDATE;
    v_agora := clock_timestamp();

    IF v_rec.verified IS DISTINCT FROM false OR v_rec.expires_at <= v_agora THEN
        RETURN v_recusa;
    END IF;

    IF v_rec.attempts >= v_max_tentativas THEN
        RETURN v_bloqueado;
    END IF;

    IF v_rec.otp_code IS DISTINCT FROM p_otp THEN
        UPDATE public.otp_verifications
           SET attempts = attempts + 1
         WHERE id = v_rec.id;
        IF v_rec.attempts + 1 = v_max_tentativas THEN
            RETURN v_bloqueado || jsonb_build_object('restantes', 0);
        END IF;
        RETURN v_recusa || jsonb_build_object('restantes', v_max_tentativas - (v_rec.attempts + 1));
    END IF;

    -- Consome o código uma única vez e invalida também qualquer registro
    -- pendente legado que tenha sobrado antes desta migration.
    UPDATE public.otp_verifications SET verified = TRUE
     WHERE order_id = v_order_id AND verified = false AND expires_at > v_agora;

    -- 20261342: a coluna notes NAO sai mais daqui. Ela guarda a observacao da cliente MISTURADA com a
    -- anotacao interna que a loja gravava ali antes de 17/10/2026 (20261247); a tela do convidado nao a usa.
    -- Um pedido, o que o código comprou. Nunca a lista por e-mail ou WhatsApp.
    RETURN jsonb_build_object(
        'ok', true,
        'orders', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', o.id,
                'user_id', o.user_id,
                'total', o.total,
                'subtotal', o.subtotal,
                'shipping', o.shipping,
                'discount', o.discount,
                'payment_method', o.payment_method,
                'status', o.status,
                -- Só um booleano do último cancelamento do pedido provado.
                -- Nem o histórico nem as anotações internas saem pelo OTP.
                'cancelado_por_falta_de_confirmacao', o.status = 'cancelled' AND COALESCE((
                    SELECT h.created_by IS NULL AND h.notes IS NOT DISTINCT FROM 'visitante_sem_confirmacao_72h'
                      FROM public.marketplace_order_history h
                     WHERE h.order_id = o.id AND h.new_status = 'cancelled'
                     ORDER BY h.created_at DESC NULLS LAST, h.id DESC
                     LIMIT 1
                ), false),
                'payment_status', o.payment_status,
                'coupon_code', o.coupon_code,
                'tracking_code', o.tracking_code,
                'created_at', o.created_at,
                'updated_at', o.updated_at,
                'customer_name', o.customer_name,
                'customer_data', (
                    -- LGPD (migration 20261181000000, achado alto): o CPF do
                    -- destinatário nunca sai desta RPC — nem em
                    -- `customer_data.cpf` (migration 20261172) nem dentro de
                    -- `customer_data.address` (janela 23-26/09, antes de o
                    -- INSERT do pedido aprender a tirar a chave do endereço).
                    -- Quem chega até aqui só provou o OTP do PRÓPRIO pedido —
                    -- não precisa do CPF para nada nesta tela: o front já
                    -- descarta a chave antes de guardar o pedido no cache do
                    -- localStorage (src/lib/mappers.ts, semCpf()), e é o
                    -- servidor (melhor-envio-etiqueta) quem usa o CPF para
                    -- emitir a etiqueta, nunca o navegador de quem digitou o
                    -- código.
                    --
                    -- RODADA 2 (revisão de risco):
                    --   * achado 4 — `customer_data` ESCALAR (não objeto) não
                    --     tem chave para `jsonb - text` tirar; sem este
                    --     primeiro WHEN, `o.customer_data - 'cpf'` explode com
                    --     "cannot delete from scalar" e derruba a verificação
                    --     de OTP inteira para aquele pedido. Devolve o valor
                    --     cru: não há CPF para vazar dentro de um escalar.
                    --   * achado 5 — quando `address` era só `{"cpf":"..."}`,
                    --     tirar a chave deixava `{}` (TRUTHY em JS, vencia
                    --     `row.address` — o endereço de verdade do JOIN — na
                    --     cadeia `||` de `src/lib/mappers.ts`). Vira JSON
                    --     `null` (mesma régua da `20261172`,
                    --     `v_address_data_sem_cpf`): `null` também é
                    --     `typeof === "object"` em JS, mas é FALSY, então a
                    --     cadeia cai para a próxima fonte.
                    --   * achado 6 (informativo, sem código) — `address` como
                    --     ARRAY não entra no segundo WHEN (`jsonb_typeof` diz
                    --     'array', não 'object') e mantém qualquer `cpf`
                    --     aninhado. O front nunca manda array em `address`
                    --     (só objeto ou string); se um dia mandar, este
                    --     ponto precisa ser revisto.
                    CASE
                        WHEN jsonb_typeof(o.customer_data) <> 'object' THEN o.customer_data
                        WHEN jsonb_typeof(o.customer_data -> 'address') = 'object' THEN
                            (o.customer_data - 'cpf')
                                || jsonb_build_object(
                                     'address',
                                     CASE
                                         WHEN ((o.customer_data -> 'address') - 'cpf') = '{}'::jsonb THEN NULL
                                         ELSE (o.customer_data -> 'address') - 'cpf'
                                     END
                                   )
                        ELSE
                            o.customer_data - 'cpf'
                    END
                ),
                'items', (
                    SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'id', oi.id,
                        'order_id', oi.order_id,
                        'product_id', oi.product_id,
                        'variant_id', oi.variant_id,
                        'variacao_nome_na_compra', oi.variacao_nome_na_compra,
                        'variacao_valor_na_compra', oi.variacao_valor_na_compra,
                        'quantity', oi.quantity,
                        'price', oi.price,
                        'product_name', oi.product_name,
                        'image_url', oi.image_url
                    )), '[]'::jsonb)
                      FROM public.marketplace_order_items oi
                     WHERE oi.order_id = o.id
                ),
                'address', (
                    SELECT to_jsonb(addr.*)
                      FROM public.user_addresses addr
                     WHERE addr.id = o.address_id
                )
            )), '[]'::jsonb)
              FROM public.marketplace_orders o
             WHERE o.id = v_rec.order_id
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $expirar$
DECLARE
    v_pedido   RECORD;
    v_expirados integer := 0;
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

    -- Reservas da visitante na entrega/retirada não têm expires_at do Pix.
    -- O painel e o estorno travam primeiro o ledger, depois o pedido. A
    -- seleção de candidatos é sem trava justamente para preservar essa ordem.
    FOR v_pedido IN
        SELECT o.id
          FROM public.marketplace_orders o
         WHERE o.user_id IS NULL
           AND o.payment_method IS DISTINCT FROM 'online'
           AND o.status = 'pending'
           AND o.payment_status IS NULL
           AND o.created_at < now() - interval '72 hours'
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

DO $posvoo_1681$
DECLARE
  v_ok boolean;
  v_foto text;
BEGIN
  WITH esperadas(assinatura, retorno, aberta_no_otp, anterior, nova) AS (
    VALUES
      ('public.expirar_pedidos_vencidos()', 'integer', false,
       '463086667b8d20b327c37faac9a9b16f', 'c7d572c30eff71ac9c17725a4f48275a'),
      ('public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', 'jsonb', false,
       '85468e44910e8ebda435577587256f1f', '85c89bcdaa332d00ddcb26bceb93f6ca'),
      ('public.get_orders_by_otp_v2(text,text,text,text)', 'jsonb', true,
       '95d6957283869602683047a97d608074', 'd1cd252b7d296d826d32d50a0b8dacfa')
  ), estado AS (
    SELECT e.*, p.oid, p.proowner, p.proacl, md5(replace(p.prosrc, chr(13), '')) AS corpo,
           (p.prokind = 'f' AND p.prosecdef AND p.provolatile = 'v'
            AND NOT p.proisstrict AND NOT p.proretset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = e.retorno AND l.lanname = 'plpgsql'
            AND (SELECT count(*) FROM pg_proc q
                  WHERE q.pronamespace = p.pronamespace AND q.proname = p.proname) = 1
            AND has_function_privilege('anon', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND NOT EXISTS (
                SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                 WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
            )
            AND (NOT e.aberta_no_otp OR has_function_privilege('service_role', p.oid, 'EXECUTE'))
            AND (e.assinatura NOT LIKE 'public.pedido__mudar_status_com_etapa(%'
                 OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))) AS atributos
      FROM esperadas e LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
      LEFT JOIN pg_language l ON p.prolang = l.oid
  )
  SELECT bool_and((corpo = nova AND atributos) IS TRUE),
         jsonb_agg(jsonb_build_array(oid, proowner, proacl) ORDER BY assinatura)::text
    INTO v_ok, v_foto FROM estado;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT 20261681000000: corpos ou permissões inesperados (posvoo)';
  END IF;
  IF current_setting('ikcous.foto_20261681000000', true) IS DISTINCT FROM v_foto THEN
    RAISE EXCEPTION '20261681000000: dono, OID ou permissões mudaram';
  END IF;
END $posvoo_1681$;
