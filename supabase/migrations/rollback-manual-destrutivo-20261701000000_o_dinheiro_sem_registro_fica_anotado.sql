-- ROLLBACK DESTRUTIVO 20261701000000 - SO COM O DONO.
-- Apaga public.pagamentos_sem_registro (o registro do dinheiro aprovado ou devolvido no Mercado Pago que o app nao conhecia). O rollback comum preserva a tabela.
-- O que se perde: TODAS as anotacoes (cobranca, tipo, valor, quantas vezes foi vista, se foi resolvida). Nao e' dado de cliente, mas e' o UNICO registro de dinheiro que a lojista ainda
-- pode nao ter conferido no painel do Mercado Pago: depois de reaplicar a 20261701000000 a tabela renasce VAZIA, e o que ja foi visto so volta se a varredura ou o webhook ainda o enxergarem.
-- RECUSA, sem apagar nada, se houver linha com resolvida_em nulo (pendencia aberta): primeiro a lojista confere e a tela do lote 1b marca resolvida, ou o dono decide por escrito.
-- So depois do rollback comum (rollback-manual-20261701000000_o_dinheiro_sem_registro_fica_anotado.sql), numa transacao do caller, com confirmacao explicita:
--   SET app.confirmo_apagar_pagamentos_sem_registro = 'APAGAR';
-- Recusa (sem apagar nada) se a tabela existir com outra forma: ela nao seria a desta migration. Rodar duas vezes deixa o mesmo estado.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $destrutivo_20261701000000$
BEGIN
  IF COALESCE(current_setting('app.confirmo_apagar_pagamentos_sem_registro', true), '') <> 'APAGAR' THEN
    RAISE EXCEPTION 'PAGAMENTOS_SEM_REGISTRO_SO_COM_O_DONO: confirme antes de apagar pagamentos_sem_registro.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') THEN
    RAISE EXCEPTION 'PAGAMENTOS_SEM_REGISTRO_ROLLBACK_COMUM_PRIMEIRO: tire a funcao (rollback comum) antes de apagar a tabela.';
  END IF;
  IF to_regclass('public.pagamentos_sem_registro') IS NOT NULL
     AND (NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.pagamentos_sem_registro') AND relkind = 'r')
          OR (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
                FROM pg_attribute a
               WHERE a.attrelid = to_regclass('public.pagamentos_sem_registro') AND a.attnum > 0 AND NOT a.attisdropped)
             IS DISTINCT FROM 'mp_id:text:true,origem:text:true,pedido_id:uuid:false,primeira_vez_em:timestamp with time zone:true,resolvida_em:timestamp with time zone:false,tipo:text:true,ultima_vez_em:timestamp with time zone:true,valor:numeric(12,2):false,vezes:integer:true') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.pagamentos_sem_registro nao tem a forma da 20261701000000 - revise antes de apagar.';
  END IF;
  -- IF aninhado de proposito: o plpgsql planeja a expressao INTEIRA de um IF, e a leitura da tabela falharia ("nao existe") na 2a execucao, com a tabela ja apagada.
  IF to_regclass('public.pagamentos_sem_registro') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.pagamentos_sem_registro WHERE resolvida_em IS NULL) THEN
      RAISE EXCEPTION 'PAGAMENTOS_SEM_REGISTRO_COM_PENDENCIA_ABERTA: ha cobranca anotada que a lojista ainda nao resolveu; nao apague antes de conferir.';
    END IF;
  END IF;
END $destrutivo_20261701000000$;

-- Sem CASCADE: dependente que escapou faz o Postgres recusar em vez de apagar o objeto junto.
DROP TABLE IF EXISTS public.pagamentos_sem_registro;

NOTIFY pgrst, 'reload schema';
