-- Rollback manual — a desistencia continua visivel no painel (20261714000000).
--
-- Retira as duas funcoes de leitura. Nenhum dado, tabela ou outra funcao e'
-- tocado. A tela volta a funcionar como antes (sem a lista de conferidas e sem
-- o aviso no pedido). Rodar ANTES do rollback da 20261711000000.
--
-- Pre-voo: recusa (B1_BASELINE_DIVERGENT) se o corpo vivo nao for o desta
-- migration. Sem funcao nenhuma, nao faz nada (rodar duas vezes e' seguro).
-- Sem BEGIN/COMMIT de nivel superior (transacao de quem aplica).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback$
DECLARE
  r record;
  v_quantidade bigint;
  v_hash text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('admin_desistencias_conferidas', 'public.admin_desistencias_conferidas(boolean,integer)', '7bed30ae2c91775b01307de850ff817e'),
      ('admin_desistencias_dos_pedidos', 'public.admin_desistencias_dos_pedidos(uuid[])', '03b44261989710d5f602c153f824badd')
    ) AS esperado(nome, assinatura, hash)
  LOOP
    SELECT count(*) INTO v_quantidade FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND proname = r.nome;
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc
    WHERE oid = to_regprocedure(r.assinatura);
    IF v_quantidade > 1 OR (v_quantidade = 1 AND v_hash IS DISTINCT FROM r.hash) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: porta inesperada (%), revise antes de apagar', r.nome;
    END IF;
  END LOOP;
END;
$preflight_rollback$;

DROP FUNCTION IF EXISTS public.admin_desistencias_conferidas(boolean, integer);
DROP FUNCTION IF EXISTS public.admin_desistencias_dos_pedidos(uuid[]);

NOTIFY pgrst, 'reload schema';
