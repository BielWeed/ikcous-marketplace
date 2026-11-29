-- ROLLBACK DESTRUTIVO 20261684000000 - SO COM O DONO.
-- Apaga public.produto_historico_categoria (a categoria de cada produto ao longo do tempo). O rollback comum preserva a tabela.
-- Faca copia antes: SELECT * FROM public.produto_historico_categoria;
-- Nao ha PITR e o historico nao se reconstroi: sem ele, reaplicar a 20261684000000 recomeca com a categoria de hoje valendo
-- desde sempre, e a troca de quem comprou antes de uma mudanca de categoria volta a ser decidida pela categoria de hoje.
-- So depois do rollback comum (rollback-manual-20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql), numa transacao do
-- caller, com confirmacao explicita:
--   SET app.confirmo_apagar_historico_de_categoria = 'APAGAR';
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $destrutivo_20261684000000$
BEGIN
  IF COALESCE(current_setting('app.confirmo_apagar_historico_de_categoria', true), '') <> 'APAGAR' THEN
    RAISE EXCEPTION 'HISTORICO_DE_CATEGORIA_SO_COM_O_DONO: confirme antes de apagar produto_historico_categoria.';
  END IF;
  IF to_regprocedure('public.registrar_historico_de_categoria()') IS NOT NULL
     OR to_regprocedure('public.devolucao__produto_sem_troca(uuid,timestamptz)') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.produtos') AND tgname = 'tr_produto_historico_de_categoria'
                  AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'HISTORICO_DE_CATEGORIA_ROLLBACK_COMUM_PRIMEIRO: tire o gatilho e as funcoes (rollback comum) antes de apagar a tabela.';
  END IF;
END $destrutivo_20261684000000$;

-- Sem CASCADE: dependente que escapou faz o Postgres recusar em vez de apagar o objeto junto.
DROP TABLE IF EXISTS public.produto_historico_categoria;
