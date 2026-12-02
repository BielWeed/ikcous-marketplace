-- Rollback manual da 20261695000000 (a saude da loja conta os aparelhos do aviso de pedido novo).
-- Devolve public.saude_da_loja() ao corpo da 20261500000000 BYTE A BYTE (md5 511a9587f5d94666b8639e89a0128624): as 7 chaves de antes, sem inscricoes_push_do_admin, e o
-- COMMENT dela. NAO apaga nada: nenhuma tabela, linha, grant ou outra funcao e' tocada; so o corpo e o comentario desta UMA funcao voltam. Mesmo OID e mesma ACL (CREATE OR
-- REPLACE preserva); o REVOKE/GRANT abaixo so reafirma anon e authenticated (PUBLIC e service_role nao).
-- COM ELE: quem ja lia a chave nova (so o app de gestao, depois) passa a ve-la ausente e deve parar de le-la ANTES. Quem lia as 7 chaves de antes nao nota.
-- ORDEM: este vem ANTES de qualquer rollback da 20261500000000 (o rollback dela recusa, B1_BASELINE_DIVERGENT, com o corpo desta migration no ar - e e' o comportamento certo).
-- PRE-VOO: recusa (B1_BASELINE_DIVERGENT) sem escrever se saude_da_loja nao existir, tiver sobrecarga ou tiver corpo que nao seja o da 20261695000000 nem o da 20261500000000
-- (alguem a redefiniu depois: devolver o corpo antigo apagaria uma redefinicao que ninguem revisou). Estados aceitos: o corpo desta migration (desfaz) ou o da 20261500000000 (no-op).
-- POS-VOO: confere o md5 do corpo e a ACL. Executar pelo aplicar-migrations.yml (apaga o registro do ledger na mesma transacao). Sem BEGIN/COMMIT de nivel superior neste
-- arquivo - regra da casa. Rodar duas vezes deixa o mesmo estado.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261695000000$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'saude_da_loja') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: saude_da_loja tem sobrecarga em public - revise antes de reverter.';
  END IF;
  v_oid := to_regprocedure('public.saude_da_loja()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() nao existe - nada a devolver; revise antes de reverter.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash NOT IN ('8b09844077bd5ff91a9c822065adf743', '511a9587f5d94666b8639e89a0128624') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de public.saude_da_loja() (hash %) nao e o da 20261695000000 nem o da 20261500000000 - uma redefinicao posterior esta no ar; revise antes de reverter.', v_hash;
  END IF;
END $preflight_rollback_20261695000000$;

-- O corpo e o COMMENT abaixo sao copia literal da 20261500000000 (linhas do CREATE OR REPLACE ate o COMMENT ON FUNCTION).
CREATE OR REPLACE FUNCTION public.saude_da_loja()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v public.saude_da_reconciliacao%ROWTYPE;
BEGIN
  -- Sem linha: v fica toda nula e a resposta diz "nunca registrou" (o mesmo alarme de reconciliacao parada).
  -- A coluna das etapas com falha fica FORA de proposito: a leitura e publica, e dizer qual etapa falha (estorno, contestacao) contaria a qualquer um
  -- que a loja tem problema de dinheiro. Quem precisa do detalhe olha a tabela como dono ou os logs da function.
  SELECT * INTO v FROM public.saude_da_reconciliacao s WHERE s.id = 1;
  RETURN jsonb_build_object(
    'medidor', 1,
    'ultima_rodada_em', v.ultima_rodada_em,
    'idade_rodada_s', floor(extract(epoch FROM (now() - v.ultima_rodada_em)))::bigint,
    'ultima_saudavel_em', v.ultima_saudavel_em,
    'idade_saudavel_s', floor(extract(epoch FROM (now() - v.ultima_saudavel_em)))::bigint,
    'degradado', v.degradado,
    'rodadas_degradadas_seguidas', v.rodadas_degradadas_seguidas);
END;
$function$;

REVOKE ALL ON FUNCTION public.saude_da_loja() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;
COMMENT ON FUNCTION public.saude_da_loja() IS 'Saude da reconciliacao de pagamentos desta loja, para quem confere de fora com a chave publica: quando foi a ultima rodada e a ultima saudavel (com a idade em segundos calculada aqui), se degradou e ha quantas rodadas seguidas. Nunca QUAIS etapas falharam nem contagem de pagamento. Tudo nulo (menos medidor) = nunca registrou.';

DO $posvoo_rollback_20261695000000$
DECLARE
  v_oid oid := to_regprocedure('public.saude_da_loja()');
  v_hash text;
BEGIN
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_oid IS NULL OR v_hash IS DISTINCT FROM '511a9587f5d94666b8639e89a0128624' THEN
    RAISE EXCEPTION 'conferencia rollback 20261695000000: o corpo de saude_da_loja nao e o da 20261500000000 (hash %)', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE')
     OR EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'conferencia rollback 20261695000000: o EXECUTE de saude_da_loja nao e so de anon e authenticated';
  END IF;
END $posvoo_rollback_20261695000000$;

NOTIFY pgrst, 'reload schema';
