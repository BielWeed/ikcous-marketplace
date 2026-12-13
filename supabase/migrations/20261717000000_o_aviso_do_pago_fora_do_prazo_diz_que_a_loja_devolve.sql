-- Migration 20261717000000 — o aviso do pagamento fora do prazo diz que a loja devolve.
--
-- 1. O QUE MUDA (uma frase do sino da CLIENTE; nenhum dinheiro, status, estoque ou estorno)
--
--   O sino de quem pagou um pedido já cancelado ou expirado ('pago_apos_expirar', gatilho tr_pagamento_avisa_o_cliente,
--   função notifica_cliente_de_mudanca_de_pagamento, corpo vivo da 20261692000000) prometia "reenvio, se ainda houver
--   estoque, ou devolução do valor pago". Não existe reenvio pelo app (o painel não reabre pedido cancelado) e a decisão
--   de 13/12/2026 deixou um caminho só: o pedido não segue e a loja devolve. A frase nova diz isso e que quem ainda quer
--   a peça pode pedir de novo sem esperar o dinheiro. CREATE OR REPLACE com o corpo vivo e só essa frase trocada: título,
--   tipo, guardas, o ramo 'pago' e o tratamento de erro ficam iguais; assinatura, dono, OID e ACL também (fotografia no
--   pré-voo). O e-mail do mesmo caso (htmlDoAvisoDePagamentoAtrasado) muda junto, na publicação das functions.
--
-- 2. DADOS EXISTENTES
--
--   Nenhuma linha é lida, reescrita ou apagada. Avisos já gravados ficam com o texto antigo; pedidos que já estão
--   'pago_apos_expirar' não ganham aviso novo (o gatilho só dispara quando o pagamento MUDA).
--
-- 3. TRANSAÇÃO, TRAVA E IDEMPOTÊNCIA
--
--   Sem BEGIN/COMMIT de nível superior (regra da casa): quem abre a transação é o aplicador
--   (aplicar-migrations.yml / scripts/db-apply.cjs); pré-voo, troca e conferência caem juntos ou não caem.
--   lock_timeout 5s e statement_timeout 30s. Reaplicável: o pré-voo aceita o corpo da 20261692000000 OU o desta.
--
-- 4. ORDEM E QUEM QUEBRA
--
--   Depois da 20261692000000. Nenhum código lê o texto do aviso. O front novo declara o nível 20261717000000: o banco
--   vem antes. O rollback da 20261692000000 só roda depois do rollback desta (o pré-voo dele recusa este corpo).
--
-- 5. CONFERÊNCIA: 269b antes, 269a depois (scripts/publicacao/consultas/). PROVA VIVA:
--   tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs (Postgres efêmero do rpc-ci).
--
-- 6. ROLLBACK: rollback-manual-20261717000000_o_aviso_do_pago_fora_do_prazo_diz_que_a_loja_devolve.sql devolve o corpo da
--   20261692000000 byte a byte. Nenhuma linha muda; o histórico do sino fica.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_migration_1717$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
  v_hash text;
BEGIN
  IF v_fn IS NULL
     OR (SELECT count(*) FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'notifica_cliente_de_mudanca_de_pagamento') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.notifica_cliente_de_mudanca_de_pagamento() ausente, com outra assinatura ou com sobrecarga — aplique a 20261692000000 antes e meça a loja (consulta 269b).';
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash IS NULL OR v_hash NOT IN ('1f25c460b13ff80a9065dbd5916fe2ee', '5f2b4874eb94e7400cc62113dbcd2215') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de notifica_cliente_de_mudanca_de_pagamento (hash %) não é o da 20261692000000 nem o da 20261717000000 — capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid = v_fn
          AND p.prokind = 'f' AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 'v'
          AND NOT p.proretset AND p.prorettype = 'trigger'::regtype AND p.pronargs = 0
          AND p.proconfig = ARRAY['search_path=public']::text[]
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de notifica_cliente_de_mudanca_de_pagamento (linguagem, SECURITY DEFINER, volatilidade, retorno, argumentos ou search_path) não são os conhecidos.';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = to_regclass('public.marketplace_orders')
          AND t.tgname = 'tr_pagamento_avisa_o_cliente'
          AND NOT t.tgisinternal
          AND t.tgenabled = 'O'
          AND t.tgfoid = v_fn
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: o gatilho tr_pagamento_avisa_o_cliente não existe, está desligado ou aponta para outra função.';
  END IF;

  -- Fotografia de TUDO que a função é no catálogo (OID, dono, ACL, atributos): só o corpo pode mudar.
  PERFORM set_config('ikcous.aviso1717_pagamento',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn), true);
END $preflight_migration_1717$;

CREATE OR REPLACE FUNCTION public.notifica_cliente_de_mudanca_de_pagamento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Convidado não tem conta, logo não tem sino: sem usuário, sem aviso.
    IF NEW.user_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Só mudança REAL do pagamento: escritas que gravam o mesmo valor não
    -- acendem o sino.
    IF OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status THEN
        RETURN NEW;
    END IF;

    BEGIN
        CASE NEW.payment_status
            WHEN 'pago' THEN
                INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
                VALUES (NEW.user_id, 'pagamento', 'Pagamento confirmado',
                        'Recebemos seu pagamento. Obrigado!',
                        jsonb_build_object('order_id', NEW.id));
            WHEN 'pago_apos_expirar' THEN
                INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
                VALUES (NEW.user_id, 'warning', 'Pagamento recebido após o cancelamento',
                        'Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado, por isso ele não vai seguir. A loja vai entrar em contato para devolver o valor pago. Se ainda quiser a peça, pode fazer um pedido novo sem esperar: este valor volta para você do mesmo jeito.',
                        jsonb_build_object('order_id', NEW.id));
            ELSE
                -- 'expirado' (a varredura avisa? não — é decisão de produto),
                -- 'estornado', 'aguardando' e valores futuros: sem frase
                -- desenhada, sem aviso inventado.
                NULL;
        END CASE;
    EXCEPTION WHEN OTHERS THEN
        -- O sino é best-effort: falha de aviso NUNCA reverte a mudança do
        -- pagamento. O UPDATE segue; a falha fica LOGADA no servidor para
        -- os logs do banco, não engolida em silêncio.
        RAISE WARNING
            'notifica_cliente_de_mudanca_de_pagamento: aviso do pedido % nao nasceu (%).',
            NEW.id, SQLERRM;
        NULL;
    END;

    RETURN NEW;
END;
$$;

-- CONFERÊNCIA no instante do apply: aborta a migration inteira se algo não ficou como desenhado.
DO $postflight_migration_1717$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = v_fn)
       IS DISTINCT FROM '5f2b4874eb94e7400cc62113dbcd2215' THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: o corpo vivo de notifica_cliente_de_mudanca_de_pagamento não é o desta migration.';
  END IF;
  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn)
       IS DISTINCT FROM current_setting('ikcous.aviso1717_pagamento') THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: OID, dono, ACL ou atributo de notifica_cliente_de_mudanca_de_pagamento mudou.';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = to_regclass('public.marketplace_orders')
          AND t.tgname = 'tr_pagamento_avisa_o_cliente'
          AND NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgfoid = v_fn
     ) THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: o gatilho tr_pagamento_avisa_o_cliente não está ligado à função.';
  END IF;
END $postflight_migration_1717$;
