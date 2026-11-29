-- A busca do cron de pagamentos lê chave e filtra enviado por PostgREST.
-- A escrita continua só nas RPCs da 20261191000000; não depende de grant
-- direto à tabela. Aplicar antes de publicar o reaviso do cron.
GRANT SELECT ON TABLE public.avisos_ao_lojista TO service_role;
