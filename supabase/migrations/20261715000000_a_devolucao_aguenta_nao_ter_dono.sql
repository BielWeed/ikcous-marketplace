-- ============================================================================
-- Migration 20261715000000 - a devolucao aguenta nao ter dono
-- (DADO DE CLIENTE; ADITIVA: uma coluna nova, dois CHECKs, um DROP NOT NULL e o corpo de duas funcoes de aviso)
-- ============================================================================
--
-- 1. PARA QUE
--
-- A loja vai registrar a devolucao de pedido pago na mao (20261716000000), e a venda de balcao muitas vezes nao tem conta:
-- devolucoes.user_id passa a aceitar NULO, so em devolucao registrada pela loja.
--
-- 2. O PERIGO QUE ESTA MIGRATION FECHA ANTES DE EXISTIR LINHA SEM DONO
--
-- Aviso com notificacoes.usuario_id NULO e' campanha: TODA cliente le (NotificationContext.tsx e a politica
-- notificacoes_select_policy). devolucao_avisa_o_cliente (20261645000000) e devolucao__avisar_reembolso (20261225000000)
-- gravavam NEW.user_id / v_d.user_id: sem dono, publicariam a devolucao de uma pessoa para todas. As duas calam sem dono.
--
-- 3. O QUE MUDA
--
--   * devolucoes.origem text NOT NULL DEFAULT 'cliente', CHECK ('cliente' | 'loja').
--   * CHECK devolucoes_sem_dono_so_pela_loja: user_id IS NOT NULL OR origem = 'loja'.
--   * devolucoes.user_id aceita NULO.
--   * Os dois corpos de aviso ganham a guarda de dono nulo.
--   * devolucao_avisa_o_cliente tambem cala o "aprovada, veja as instrucoes" quando origem = 'loja' (a peca ja esta na
--     loja). Os avisos de recebida e de reembolso seguem; a devolucao pedida pela cliente nao muda.
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha e' apagada nem tem valor mudado. Toda devolucao que ja existe fica com origem = 'cliente' (o DEFAULT), que e'
-- verdade: so a cliente abria devolucao. Todas tem user_id, entao o CHECK novo passa. authenticated NAO ganha leitura direta
-- da coluna nova (o GRANT por coluna da 20261404000000 nao muda); as RPCs devolvem a linha inteira como sempre.
--
-- 5. PRE-VOO, IDEMPOTENCIA E TRANSACAO
--
-- Recusa (B1_BASELINE_DIVERGENT, antes de escrever) se o corpo vivo das duas funcoes nao e' o conhecido (o de antes ou o
-- desta) ou se existir coluna origem diferente. Reaplicar e' no-op. Sem BEGIN/COMMIT (regra da casa: o aplicador abre a
-- transacao inteira); tudo cai junto ou nada cai.
--
-- 6. ROLLBACK
--
-- rollback-manual-20261715000000_a_devolucao_aguenta_nao_ter_dono.sql: recusa se houver devolucao sem dono; repoe o NOT NULL
-- e os dois corpos byte a byte. A coluna origem e os CHECKs ficam (apagar coluna seria destrutivo). Antes dele, o rollback
-- da 20261716000000.
--
-- FICHAS: 267b (antes) / 267a (depois). PROVA VIVA: tests/banco/a-devolucao-aguenta-nao-ter-dono-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261715$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
BEGIN
  IF to_regclass('public.devolucoes') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucoes nao existe.';
  END IF;
  FOR r IN
    SELECT * FROM (VALUES
      ('devolucao_avisa_o_cliente', 'public.devolucao_avisa_o_cliente()',
       ARRAY['68792e520aa47e6e62330718430d82a8', '95d891af3a284a60850f7092636c2acf']),
      ('devolucao__avisar_reembolso', 'public.devolucao__avisar_reembolso(uuid,text,text,text,text)',
       ARRAY['769267b826e4629b91da056c28b393da', '3c2a517eb01f098afa59739fb9de28c1'])
    ) AS e(nome, assinatura, hashes)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF v_oid IS NULL
       OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % ausente, com outra assinatura ou com sobrecarga.', r.nome;
    END IF;
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_oid;
    IF v_hash IS NULL OR NOT (v_hash = ANY (r.hashes)) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o conhecido - capture o corpo vivo e revise antes de aplicar.',
        r.nome, COALESCE(v_hash, 'ausente');
    END IF;
  END LOOP;
  IF NOT EXISTS (
       SELECT 1 FROM pg_trigger t
        WHERE t.tgrelid = 'public.devolucoes'::regclass AND t.tgname = 'tr_devolucao_avisa_o_cliente'
          AND NOT t.tgisinternal AND t.tgenabled = 'O'
          AND t.tgfoid = to_regprocedure('public.devolucao_avisa_o_cliente()')
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: o gatilho tr_devolucao_avisa_o_cliente nao existe, esta desligado ou aponta para outra funcao.';
  END IF;
  IF EXISTS (
       SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = 'public.devolucoes'::regclass AND a.attname = 'origem' AND NOT a.attisdropped
          AND (a.atttypid <> 'text'::regtype OR NOT a.attnotnull)
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucoes.origem ja existe com outra forma.';
  END IF;
  -- Fotografia de OID, dono, ACL e TODOS os atributos das duas funcoes: o CREATE OR REPLACE so pode trocar o corpo.
  PERFORM set_config('ikcous.devolucao_sem_dono_17150', (
    SELECT jsonb_agg(to_jsonb(p) - 'prosrc' ORDER BY p.oid)::text FROM pg_proc p
     WHERE p.oid IN (to_regprocedure('public.devolucao_avisa_o_cliente()'),
                     to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)'))
  ), true);
END $preflight_20261715$;

ALTER TABLE public.devolucoes ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'cliente';

DO $checks_20261715$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.devolucoes'::regclass AND conname = 'devolucoes_origem_check') THEN
    ALTER TABLE public.devolucoes
      ADD CONSTRAINT devolucoes_origem_check CHECK (origem IN ('cliente', 'loja'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.devolucoes'::regclass AND conname = 'devolucoes_sem_dono_so_pela_loja') THEN
    ALTER TABLE public.devolucoes
      ADD CONSTRAINT devolucoes_sem_dono_so_pela_loja CHECK (user_id IS NOT NULL OR origem = 'loja') NOT VALID;
  END IF;
END $checks_20261715$;

ALTER TABLE public.devolucoes VALIDATE CONSTRAINT devolucoes_sem_dono_so_pela_loja;

-- devolucao_avisa_o_cliente: o corpo da 20261645000000 mais a guarda de dono nulo.
CREATE OR REPLACE FUNCTION public.devolucao_avisa_o_cliente()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $avisa_o_cliente$
DECLARE
  v_titulo text;
  v_msg text;
  v_tipo text := 'info';
  v_evento text;
  v_estado text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;
  -- 20261715000000: devolução que a loja registra num pedido sem conta não tem dono. Aviso com usuario_id NULO é lido como
  -- campanha por TODA cliente (src/contexts/NotificationContext.tsx): sem dono, nenhum aviso.
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- 20261715000000: devolução que a loja registra já nasce com a peça no balcão: "aprovada, veja as instruções" não vale para
  -- ela. Os avisos de recebida e de reembolso seguem; a pedida pela cliente continua avisando a aprovação.
  IF NEW.origem = 'loja' AND NEW.status = 'aprovada' THEN
    RETURN NEW;
  END IF;
  CASE NEW.status
    WHEN 'aprovada' THEN
      v_titulo := 'Devolução aprovada';
      v_msg := 'A loja aprovou a devolução ' || NEW.protocolo || '. Veja as instruções no pedido.';
    WHEN 'recusada' THEN
      v_tipo := 'warning';
      v_titulo := 'Devolução não aprovada';
      v_msg := 'A loja respondeu a devolução ' || NEW.protocolo || '. Veja o motivo no pedido.';
    WHEN 'recebida' THEN
      v_titulo := 'Produto recebido pela loja';
      v_msg := 'A loja recebeu o produto da devolução ' || NEW.protocolo || '.';
    WHEN 'concluida' THEN
      v_tipo := 'success';
      v_titulo := 'Devolução concluída';
      IF NEW.resolucao_final = 'reembolso' THEN
        -- O estado REAL do dinheiro, lido AGORA: nunca "liberado" por antecipação. O
        -- "liberado" de verdade nasce no gatilho de order_refunds, quando o MP confirma.
        IF NEW.reembolso_manual THEN
          v_estado := 'manual';
        ELSE
          SELECT r.status INTO v_estado FROM public.order_refunds r WHERE r.id = NEW.refund_id;
        END IF;
        CASE COALESCE(v_estado, 'sem_linha')
          WHEN 'manual' THEN
            v_evento := 'reembolso_combinado';
            v_msg := 'O reembolso da devolução ' || NEW.protocolo || ' foi combinado com a loja (em mãos ou por PIX). Se tiver dúvida, fale com a loja.';
          WHEN 'concluido' THEN
            v_evento := 'reembolso_liberado';
            v_msg := 'O reembolso da devolução ' || NEW.protocolo || ' foi liberado pelo Mercado Pago.';
          WHEN 'solicitado', 'em_processamento' THEN
            v_evento := 'reembolso_em_processamento';
            v_tipo := 'info';
            v_msg := 'Devolução ' || NEW.protocolo || ' concluída. A loja está confirmando sua devolução com o Mercado Pago.';
          ELSE
            v_evento := 'reembolso_nao_liberado';
            v_tipo := 'warning';
            v_msg := 'A loja concluiu a devolução ' || NEW.protocolo || ', mas o reembolso ainda não foi liberado. A loja está resolvendo e vai falar com você.';
        END CASE;
      ELSE
        -- 20261645000000: o app NÃO emite vale-troca (a loja o cria por conta própria, ex.: um cupom, e o painel
        -- avisa a lojista disso). O aviso diz o que acontece de fato, com as palavras da ficha do pedido.
        v_msg := CASE NEW.resolucao_final
          WHEN 'troca' THEN 'A troca da devolução ' || NEW.protocolo || ' foi confirmada.'
          ELSE 'A devolução ' || NEW.protocolo || ' foi resolvida com vale-troca. A loja combina com você o valor e como usar. Se não tiver notícia, fale com a loja.'
        END;
      END IF;
    WHEN 'reprovada' THEN
      v_tipo := 'warning';
      v_titulo := 'Produto não aceito na inspeção';
      v_msg := 'Veja no pedido o retorno da loja sobre a devolução ' || NEW.protocolo || '.';
    ELSE
      RETURN NEW;
  END CASE;

  IF v_evento IS NOT NULL THEN
    PERFORM public.devolucao__avisar_reembolso(NEW.id, v_evento, v_tipo, v_titulo, v_msg);
    RETURN NEW;
  END IF;

  BEGIN
    INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
    VALUES (NEW.user_id, v_tipo, v_titulo, v_msg,
            jsonb_build_object('order_id', NEW.order_id, 'devolucao_id', NEW.id));
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'devolucao_avisa_o_cliente: aviso da devolução % não nasceu (%).', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$avisa_o_cliente$;

-- devolucao__avisar_reembolso: o corpo da 20261225000000 mais a guarda de dono nulo.
CREATE OR REPLACE FUNCTION public.devolucao__avisar_reembolso(
  p_devolucao_id uuid,
  p_evento text,
  p_tipo text,
  p_titulo text,
  p_mensagem text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $avisar_reembolso$
DECLARE
  v_d public.devolucoes%ROWTYPE;
BEGIN
  BEGIN
    SELECT * INTO v_d FROM public.devolucoes WHERE id = p_devolucao_id;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    -- 20261715000000: sem dono não há aviso (usuario_id NULO seria lido como campanha por TODA cliente).
    IF v_d.user_id IS NULL THEN
      RETURN false;
    END IF;
    PERFORM pg_advisory_xact_lock(
      hashtextextended('devolucao_aviso:' || p_devolucao_id::text || ':' || p_evento, 0));
    IF EXISTS (
      SELECT 1 FROM public.notificacoes n
       WHERE n.usuario_id = v_d.user_id
         AND n.dados ->> 'devolucao_id' = p_devolucao_id::text
         AND n.dados ->> 'evento' = p_evento
    ) THEN
      RETURN false;
    END IF;
    INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados)
    VALUES (v_d.user_id, p_tipo, p_titulo, p_mensagem,
            jsonb_build_object('order_id', v_d.order_id, 'devolucao_id', v_d.id, 'evento', p_evento));
    RETURN true;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'devolucao__avisar_reembolso: aviso % da devolução % não nasceu (%).', p_evento, p_devolucao_id, SQLERRM;
    RETURN false;
  END;
END;
$avisar_reembolso$;

-- So depois das guardas no ar a coluna passa a aceitar dono nulo (tudo na mesma transacao).
ALTER TABLE public.devolucoes ALTER COLUMN user_id DROP NOT NULL;

COMMENT ON COLUMN public.devolucoes.origem IS
  'Quem abriu a devolucao: cliente (solicitar_devolucao) ou loja (admin_devolucao_registrar_na_loja).';

DO $conferencia_20261715$
BEGIN
  IF (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.devolucao_avisa_o_cliente()'))
       IS DISTINCT FROM '95d891af3a284a60850f7092636c2acf'
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc
          WHERE oid = to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)'))
       IS DISTINCT FROM '3c2a517eb01f098afa59739fb9de28c1' THEN
    RAISE EXCEPTION 'conferencia 20261715: o corpo vivo das funcoes de aviso nao e o desta migration';
  END IF;
  IF (SELECT jsonb_agg(to_jsonb(p) - 'prosrc' ORDER BY p.oid) FROM pg_proc p
       WHERE p.oid IN (to_regprocedure('public.devolucao_avisa_o_cliente()'),
                       to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)')))
       IS DISTINCT FROM current_setting('ikcous.devolucao_sem_dono_17150')::jsonb THEN
    RAISE EXCEPTION 'conferencia 20261715: OID, dono, ACL ou atributo das funcoes de aviso mudou';
  END IF;
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.devolucoes'::regclass AND attname = 'user_id') THEN
    RAISE EXCEPTION 'conferencia 20261715: devolucoes.user_id continua NOT NULL';
  END IF;
  IF (SELECT count(*) FROM pg_constraint
       WHERE conrelid = 'public.devolucoes'::regclass AND convalidated
         AND conname IN ('devolucoes_origem_check', 'devolucoes_sem_dono_so_pela_loja')) <> 2 THEN
    RAISE EXCEPTION 'conferencia 20261715: os CHECKs de origem nao estao validados';
  END IF;
END $conferencia_20261715$;

NOTIFY pgrst, 'reload schema';
