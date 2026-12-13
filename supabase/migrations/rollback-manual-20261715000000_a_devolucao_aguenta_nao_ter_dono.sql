-- Rollback manual da 20261715000000. Devolve devolucao_avisa_o_cliente (corpo da 20261645000000) e devolucao__avisar_reembolso
-- (corpo da 20261225000000) byte a byte (LF) e repoe devolucoes.user_id NOT NULL. A coluna origem e os dois CHECKs FICAM
-- (apagar coluna seria destrutivo); nenhum dado e' mudado nem apagado.
-- RECUSA, sem escrever nada, se houver devolucao sem dono (venda de balcao sem conta registrada pela loja): sem dono ela nao
-- cabe no NOT NULL, e as guardas de aviso precisam continuar no ar. Rode antes o rollback da 20261716000000.
-- Sem controle de transacao: o aplicador fornece a transacao inteira.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261715$
DECLARE
  r record;
  v_hash text;
  v_sem_dono bigint;
BEGIN
  IF to_regprocedure('public.devolucao__abrir(text,uuid,jsonb,text,text,text,text,text[])') IS NOT NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: rode antes o rollback da 20261716000000 (devolucao__abrir ainda existe).';
  END IF;
  FOR r IN
    SELECT * FROM (VALUES
      ('public.devolucao_avisa_o_cliente()', ARRAY['68792e520aa47e6e62330718430d82a8', 'c3e6740e595295169607e93655f3803f']),
      ('public.devolucao__avisar_reembolso(uuid,text,text,text,text)', ARRAY['769267b826e4629b91da056c28b393da', '3c2a517eb01f098afa59739fb9de28c1'])
    ) AS e(assinatura, hashes)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NULL OR NOT (v_hash = ANY (r.hashes)) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o conhecido - revise antes de desfazer.',
        r.assinatura, COALESCE(v_hash, 'ausente');
    END IF;
  END LOOP;
  SELECT count(*) INTO v_sem_dono FROM public.devolucoes WHERE user_id IS NULL;
  IF v_sem_dono > 0 THEN
    RAISE EXCEPTION 'B1_ROLLBACK_RECUSADO: ha % devolucao(oes) sem dono (balcao sem conta); o rollback nao apaga dado.', v_sem_dono;
  END IF;
END $preflight_rollback_20261715$;

ALTER TABLE public.devolucoes ALTER COLUMN user_id SET NOT NULL;

-- devolucao_avisa_o_cliente: o corpo da 20261645000000, byte a byte.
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

-- devolucao__avisar_reembolso: o corpo da 20261225000000, byte a byte.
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

NOTIFY pgrst, 'reload schema';
