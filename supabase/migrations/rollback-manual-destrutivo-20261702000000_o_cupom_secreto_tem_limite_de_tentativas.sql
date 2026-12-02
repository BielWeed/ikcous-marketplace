-- ROLLBACK DESTRUTIVO 20261702000000 - SO COM O DONO.
-- Apaga o indice public.idx_cupom_tentativas_contadores_janela e a tabela public.cupom_tentativas_contadores (as tentativas
-- erradas de cupom secreto das ultimas horas, por loja e por conta). O rollback comum PRESERVA a tabela. O dado e' so
-- contador descartavel (baldes de 10 minutos, limpos a cada tentativa depois de 1 h): apagar nao perde cliente, pedido nem
-- cupom, so zera a conta do teto. Nenhuma outra tabela, coluna ou linha e' tocada.
-- So depois do rollback comum (rollback-manual-20261702000000_o_cupom_secreto_tem_limite_de_tentativas.sql), numa
-- transacao do caller, com confirmacao explicita (SET LOCAL vale so ate o fim da transacao; um SET sem LOCAL ficaria na
-- sessao inteira e confirmaria o apagamento de uma chamada futura que ninguem pediu):
--   SET LOCAL app.confirmo_apagar_cupom_tentativas = 'APAGAR';
-- PRE-VOO: recusa sem apagar nada se faltar a confirmacao; se alguma das duas funcoes da migration ainda existir
-- (CUPOM_TENTATIVAS_ROLLBACK_COMUM_PRIMEIRO); se a tabela existir com outra forma; ou se QUALQUER funcao fora dos esquemas do
-- sistema ainda citar cupom_tentativas_contadores no corpo (o plpgsql nao registra dependencia: apagar quebraria essa funcao
-- em silencio). Uma visao ou chave estrangeira que dependa da tabela faz o proprio Postgres recusar (sem CASCADE).
-- Idempotente: DROP ... IF EXISTS; rodar duas vezes nao erra. Sem BEGIN/COMMIT: quem roda abre a transacao.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $destrutivo_20261702$
DECLARE
  v_forma text;
  v_funcoes text;
BEGIN
  IF COALESCE(current_setting('app.confirmo_apagar_cupom_tentativas', true), '') <> 'APAGAR' THEN
    RAISE EXCEPTION 'CUPOM_TENTATIVAS_SO_COM_O_DONO: confirme antes de apagar a tabela cupom_tentativas_contadores (SET LOCAL app.confirmo_apagar_cupom_tentativas = ''APAGAR'').';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname IN ('cupom_secreto_reservar_tentativa', 'cupom_secreto_devolver_tentativa')) THEN
    RAISE EXCEPTION 'CUPOM_TENTATIVAS_ROLLBACK_COMUM_PRIMEIRO: as funcoes do contador ainda existem - rode o rollback comum antes de apagar a tabela.';
  END IF;
  IF to_regclass('public.cupom_tentativas_contadores') IS NOT NULL THEN
    SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text,
                      ',' ORDER BY a.attnum)
      INTO v_forma
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = 'public.cupom_tentativas_contadores'::regclass
       AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_forma IS DISTINCT FROM 'chave:text:true,janela:timestamp with time zone:true,n:integer:true' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.cupom_tentativas_contadores existe com outra forma (%) - nao e a tabela desta migration; revise antes de apagar.', v_forma;
    END IF;
  END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.oid::regprocedure::text) INTO v_funcoes
    FROM pg_catalog.pg_proc p
   WHERE p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
     AND p.prosrc LIKE '%cupom_tentativas_contadores%';
  IF v_funcoes IS NOT NULL THEN
    RAISE EXCEPTION 'CUPOM_TENTATIVAS_AINDA_CITADA: % ainda cita cupom_tentativas_contadores - apagar a tabela quebraria a funcao em silencio; revise antes.', v_funcoes;
  END IF;
END $destrutivo_20261702$;

DROP INDEX IF EXISTS public.idx_cupom_tentativas_contadores_janela;

DROP TABLE IF EXISTS public.cupom_tentativas_contadores;

DO $conferencia_destrutivo_20261702$
BEGIN
  IF to_regclass('public.cupom_tentativas_contadores') IS NOT NULL THEN
    RAISE EXCEPTION 'conferencia destrutivo 20261702000000: a tabela ainda existe';
  END IF;
  IF to_regclass('public.idx_cupom_tentativas_contadores_janela') IS NOT NULL THEN
    RAISE EXCEPTION 'conferencia destrutivo 20261702000000: o indice ainda existe';
  END IF;
END $conferencia_destrutivo_20261702$;
