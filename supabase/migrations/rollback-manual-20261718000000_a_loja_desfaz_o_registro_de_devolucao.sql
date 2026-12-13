-- Rollback manual - a loja desfaz o registro de devolucao (20261718000000).
--
-- Retira as duas funcoes novas. Nenhuma outra funcao foi recriada, entao nada mais a devolver. Nenhum dado e' tocado: o que a
-- loja ja desfez CONTINUA cancelado, com o evento e o aviso. A tela volta a nao ter como desfazer (o botao responde que a funcao
-- nao esta liberada) e as listas mostram o desfeito como "Cancelada".
--
-- Pre-voo: recusa (B1_BASELINE_DIVERGENT) se o corpo vivo nao for o desta migration. Sem funcao nenhuma, nao faz nada (rodar duas
-- vezes e' seguro). Sem BEGIN/COMMIT de nivel superior (transacao de quem aplica).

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
      ('admin_devolucao_desfazer_registro', 'public.admin_devolucao_desfazer_registro(uuid)', 'fb4ce3fbe9a4e9af0c34c3cf04845c45'),
      ('devolucoes_desfeitas_pela_loja', 'public.devolucoes_desfeitas_pela_loja(uuid[])', 'e3c59c55f0908a1759d5388f102ad5ff')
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

DROP FUNCTION IF EXISTS public.admin_devolucao_desfazer_registro(uuid);
DROP FUNCTION IF EXISTS public.devolucoes_desfeitas_pela_loja(uuid[]);

NOTIFY pgrst, 'reload schema';
