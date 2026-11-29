-- Executar só onde a ficha 236b provou que service_role não tinha SELECT antes.
-- Se a loja já tinha a leitura herdada dos privilégios padrão da criação da
-- tabela, não executar este rollback: ele tiraria uma permissão anterior.
-- Reverter a publicação do reaviso do cron antes de remover a leitura.
REVOKE SELECT ON TABLE public.avisos_ao_lojista FROM service_role;
