-- Rollback manual da 20261705000000 (a gestao le ha quantos dias o pedido de privacidade espera).
-- Tira a UNICA funcao que a 20261705000000 criou (DROP FUNCTION IF EXISTS so dela): public.privacidade_da_loja_para_a_gestao(text) (md5 6f41942b5eb856698c41088a9fe78aad).
-- Nenhuma funcao existente foi mudada por ela (saude_da_loja() nem foi tocada), entao nao ha corpo antigo a devolver.
-- NAO APAGA NENHUMA LINHA, nao toca a chave guardada (public.assinatura_da_loja_chave) nem os pedidos de privacidade (public.pedidos_de_privacidade).
-- COM ELE A PORTA SOME: quem a chamar (so o app de gestao, depois) recebe PGRST202/404 e deve tratar como "nao sei"; pare de chamar ANTES. Hoje ninguem chama (nem o front, nem as edges, nem outra funcao SQL).
-- PRE-VOO: recusa (B1_BASELINE_DIVERGENT) sem escrever se a funcao existir com outro corpo, outra assinatura ou sobrecarga (nao e desta). Repetir o rollback e no-op (a funcao ja ausente passa).
-- POS-VOO: recusa se a funcao ficou. Executar pelo aplicar-migrations.yml (apaga o registro do ledger na mesma transacao). Sem BEGIN/COMMIT de nivel superior neste arquivo - regra da casa.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261705000000$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: privacidade_da_loja_para_a_gestao tem sobrecarga em public (nao e desta) - revise antes de reverter.';
  END IF;
  v_oid := to_regprocedure('public.privacidade_da_loja_para_a_gestao(text)');
  IF v_oid IS NULL THEN
    IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: privacidade_da_loja_para_a_gestao existe com outra assinatura (nao e desta) - revise antes de reverter.';
    END IF;
  ELSE
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM '6f41942b5eb856698c41088a9fe78aad' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.privacidade_da_loja_para_a_gestao(text) (hash %) nao e o corpo da 20261705000000 - uma redefinicao esta no ar; revise antes de reverter.', COALESCE(v_hash, 'ausente');
    END IF;
  END IF;
END $preflight_rollback_20261705000000$;

DROP FUNCTION IF EXISTS public.privacidade_da_loja_para_a_gestao(text);

DO $posvoo_rollback_20261705000000$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: privacidade_da_loja_para_a_gestao ficou depois do rollback da 20261705000000.';
  END IF;
END $posvoo_rollback_20261705000000$;

NOTIFY pgrst, 'reload schema';
