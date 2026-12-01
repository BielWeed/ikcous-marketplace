-- Migration 20261692000000 — os avisos da cliente não afirmam o que não se sabe.
--
-- 1. O QUE MUDA (dois avisos do sino da CLIENTE; nenhum dinheiro, status ou estorno)
--
--   (a) Pagamento que chega DEPOIS do cancelamento ('pago_apos_expirar', gatilho tr_pagamento_avisa_o_cliente,
--       função notifica_cliente_de_mudanca_de_pagamento, corpo VIVO da 20261027000000): o sino dizia "A loja já
--       foi avisada e vai resolver isso com você". Nada garante isso nesse instante (o push à lojista pode ter
--       entregue a ninguém; o e-mail do mesmo caso já não afirma, ver htmlDoAvisoDePagamentoAtrasado em
--       supabase/functions/_shared/efeitos-do-pagamento.ts). A frase passa a ter a MESMA promessa do e-mail:
--       "A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago)."
--       CREATE OR REPLACE com o corpo vivo e só essa frase trocada: título, tipo, guardas, o ramo 'pago' e o
--       tratamento de erro ficam iguais; assinatura, dono, OID e ACL também (fotografia no pré-voo).
--   (b) Reembolso de devolução que FALHA: a cliente lia "Devolução X concluída. A loja está confirmando sua
--       devolução com o Mercado Pago." (devolucao_avisa_o_cliente, corpo da 20261645000000) e, quando o Mercado
--       Pago recusava de vez (a linha de order_refunds vira 'falhou'), não recebia aviso nenhum. Nasce um gatilho
--       NOVO em order_refunds (tr_order_refunds_avisa_reembolso_com_problema, AFTER UPDATE OF status, só na virada
--       para 'falhou') e a função dele (devolucao_avisa_reembolso_com_problema): a cliente da devolução concluída
--       com reembolso pelo Mercado Pago que aponta para a linha recebe "Houve um problema no reembolso da sua
--       devolução. A loja vai entrar em contato." (sem valor, sem culpar ninguém). UMA vez por devolução: não
--       repete se a falha for reprocessada (reemissão que falha de novo), nem se a conclusão já disse que o
--       reembolso "ainda não foi liberado" (evento reembolso_nao_liberado). 'recusado' fica de fora DE PROPÓSITO:
--       é também o estado da linha que a loja substituiu por uma devolução feita por fora (o "Já estornei"), e a
--       cliente leria "problema" sobre um dinheiro que já recebeu. Nenhuma função de dinheiro muda: quem grava
--       'falhou' (a edge estornar-pagamento e o cron) segue igual; o gatilho só lê e avisa, e é best-effort
--       (EXCEPTION -> WARNING): um aviso que falha NUNCA desfaz a gravação do estado do estorno.
--
-- 2. DADOS EXISTENTES
--
--   Nenhuma linha é lida para reescrita, reescrita ou apagada. Avisos já gravados ficam como estão; reembolsos que
--   já falharam antes do apply NÃO ganham aviso retroativo (a 245b conta quantas devoluções estão hoje com o
--   reembolso em andamento: são as que passam a ser avisadas se falharem).
--
-- 3. TRANSAÇÃO, TRAVA E IDEMPOTÊNCIA
--
--   Sem BEGIN/COMMIT de nível superior (regra da casa): quem abre a transação é o aplicador
--   (aplicar-migrations.yml / scripts/db-apply.cjs); pré-voo, trocas e conferência caem juntos ou não caem.
--   lock_timeout 5s: loja em uso falha limpo, repetir depois. Reaplicável: o pré-voo aceita o corpo vigente OU o
--   desta, e a função nova ausente OU com o corpo desta; o gatilho entra por CREATE OR REPLACE TRIGGER.
--
-- 4. ORDEM E QUEM QUEBRA
--
--   Depois da 20261027000000, da 20261225000000 (devolucao__avisar_reembolso, que esta chama) e da 20261645000000.
--   Banco antes ou depois do front dá no mesmo: o front só exibe o texto gravado. Ninguém quebra: nenhum código lê o
--   texto destes avisos.
--
-- 5. CONFERÊNCIA: 245b antes, 245a depois (scripts/publicacao/consultas/). PROVA VIVA:
--   tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs (Postgres efêmero do rpc-ci).
--
-- 6. ROLLBACK: rollback-manual-20261692000000_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql devolve o corpo
--   da 20261027000000 byte a byte e tira o gatilho e a função novos. Nenhuma linha muda; o histórico do sino fica.
SET LOCAL lock_timeout = '5s';

DO $preflight_migration_1692$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
  v_aux oid := to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)');
  v_hash text;
  v_falta text;
BEGIN
  IF v_fn IS NULL
     OR (SELECT count(*) FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'notifica_cliente_de_mudanca_de_pagamento') <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.notifica_cliente_de_mudanca_de_pagamento() ausente, com outra assinatura ou com sobrecarga — aplique a 20261027000000 antes e meça a loja (consulta 245b).';
  END IF;
  SELECT md5(replace(p.prosrc, chr(13), '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash IS NULL OR v_hash NOT IN ('65f6740a2e0e115b6be2c184bab73d0f', '1f25c460b13ff80a9065dbd5916fe2ee') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de notifica_cliente_de_mudanca_de_pagamento (hash %) não é o da 20261027000000 nem o desta migration — capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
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

  -- O auxiliar do sino da devolução (20261225000000): o corpo conhecido, interno (nem service_role executa).
  IF v_aux IS NULL
     OR (SELECT md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p WHERE p.oid = v_aux)
          IS DISTINCT FROM '769267b826e4629b91da056c28b393da' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucao__avisar_reembolso ausente ou com corpo desconhecido — aplique a 20261225000000 antes.';
  END IF;

  -- A função nova: ausente, ou já com o corpo desta migration (reaplicação). Sem sobrecarga.
  IF (SELECT count(*) FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'devolucao_avisa_reembolso_com_problema') > 1
     OR EXISTS (SELECT 1 FROM pg_proc p
                 WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'devolucao_avisa_reembolso_com_problema'
                   AND md5(replace(p.prosrc, chr(13), '')) <> '1d059e67410b54fc0d1d410bf20030ff') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucao_avisa_reembolso_com_problema já existe com outro corpo ou com sobrecarga — revise antes de aplicar.';
  END IF;

  -- O PL/pgSQL só acusa coluna ausente na hora de EXECUTAR, não ao criar: confere antes.
  SELECT string_agg(d.tabela || '.' || d.coluna, ', ' ORDER BY d.tabela, d.coluna) INTO v_falta
    FROM (VALUES
            ('notificacoes', 'usuario_id'), ('notificacoes', 'dados'),
            ('devolucoes', 'id'), ('devolucoes', 'user_id'), ('devolucoes', 'status'),
            ('devolucoes', 'resolucao_final'), ('devolucoes', 'refund_id'), ('devolucoes', 'reembolso_manual'),
            ('devolucoes', 'created_at'), ('order_refunds', 'id'), ('order_refunds', 'status')
         ) AS d(tabela, coluna)
   WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = to_regclass('public.' || d.tabela)
                        AND a.attname = d.coluna AND NOT a.attisdropped AND a.attnum > 0);
  IF v_falta IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas que os corpos leem não existem: % — aplique as migrations anteriores antes.', v_falta;
  END IF;

  -- Fotografia de TUDO que a função do pagamento é no catálogo (OID, dono, ACL, atributos): só o corpo pode mudar.
  PERFORM set_config('ikcous.aviso1692_pagamento',
    (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn), true);
END $preflight_migration_1692$;

-- ---------------------------------------------------------------------------
-- (a) O pagamento depois do cancelamento: a frase do sino tem a promessa do e-mail (corpo da 20261027000000)
-- ---------------------------------------------------------------------------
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
                        'Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago).',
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

-- ---------------------------------------------------------------------------
-- (b) O reembolso da devolução que falha avisa a cliente, uma vez (função e gatilho NOVOS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.devolucao_avisa_reembolso_com_problema()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '250ms'
AS $avisa_com_problema$
DECLARE
  v_devolucao uuid;
  v_usuario uuid;
BEGIN
  -- Roda DENTRO da gravação do estado do estorno (edge ou cron): só lê e avisa. O bloco protege as
  -- leituras e a escrita; o que falhar aqui (inclusive esperar trava em notificacoes) nunca desfaz o estorno.
  BEGIN
    SELECT d.id, d.user_id INTO v_devolucao, v_usuario
      FROM public.devolucoes d
     WHERE d.refund_id = NEW.id
       AND d.status = 'concluida'
       AND d.resolucao_final = 'reembolso'
       AND NOT d.reembolso_manual
     ORDER BY d.created_at DESC
     LIMIT 1;
    IF v_devolucao IS NULL THEN
      RETURN NEW;
    END IF;

    -- A cliente já sabe que há um problema: a conclusão disse "ainda não foi liberado", ou este aviso já saiu
    -- (a reemissão que falha de novo não repete).
    IF EXISTS (
      SELECT 1 FROM public.notificacoes n
       WHERE n.usuario_id = v_usuario
         AND n.dados ->> 'devolucao_id' = v_devolucao::text
         AND n.dados ->> 'evento' IN ('reembolso_nao_liberado', 'reembolso_com_problema')
    ) THEN
      RETURN NEW;
    END IF;

    PERFORM public.devolucao__avisar_reembolso(
      v_devolucao, 'reembolso_com_problema', 'warning', 'Problema no reembolso',
      'Houve um problema no reembolso da sua devolução. A loja vai entrar em contato.');
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    RAISE WARNING 'devolucao_avisa_reembolso_com_problema: aviso da linha % falhou (SQLSTATE %).', NEW.id, SQLSTATE;
  END;
  RETURN NEW;
END;
$avisa_com_problema$;

REVOKE ALL ON FUNCTION public.devolucao_avisa_reembolso_com_problema() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE TRIGGER tr_order_refunds_avisa_reembolso_com_problema
AFTER UPDATE OF status ON public.order_refunds
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'falhou')
EXECUTE FUNCTION public.devolucao_avisa_reembolso_com_problema();

-- CONFERÊNCIA no instante do apply: aborta a migration inteira se algo não ficou como desenhado.
DO $postflight_migration_1692$
DECLARE
  v_fn oid := to_regprocedure('public.notifica_cliente_de_mudanca_de_pagamento()');
  v_novo oid := to_regprocedure('public.devolucao_avisa_reembolso_com_problema()');
BEGIN
  IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = v_fn)
       IS DISTINCT FROM '1f25c460b13ff80a9065dbd5916fe2ee' THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: o corpo vivo de notifica_cliente_de_mudanca_de_pagamento não é o desta migration.';
  END IF;
  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_fn)
       IS DISTINCT FROM current_setting('ikcous.aviso1692_pagamento') THEN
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
  IF NOT EXISTS (
       SELECT 1 FROM pg_proc p
        WHERE p.oid = v_novo
          AND md5(replace(p.prosrc, chr(13), '')) = '1d059e67410b54fc0d1d410bf20030ff'
          AND p.prosecdef AND p.prorettype = 'trigger'::regtype
          AND p.proconfig = ARRAY['search_path=""', 'lock_timeout=250ms']::text[]
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
          AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                           WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = to_regclass('public.order_refunds')
          AND t.tgname = 'tr_order_refunds_avisa_reembolso_com_problema'
          AND t.tgfoid = v_novo
          AND t.tgenabled = 'O' AND t.tgtype = 17 AND NOT t.tgisinternal
     ) THEN
    RAISE EXCEPTION 'B1_RESULTADO_DIVERGENT: aviso ou gatilho do reembolso com problema divergentes.';
  END IF;
END $postflight_migration_1692$;
