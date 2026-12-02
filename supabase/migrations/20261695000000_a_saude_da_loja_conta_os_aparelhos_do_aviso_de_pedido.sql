-- A SAUDE DA LOJA CONTA OS APARELHOS QUE RECEBEM O AVISO DE PEDIDO NOVO (02/12/2026; caca "o pedido chegou, a lojista sabe?", achado A1)
-- ADITIVA pelos criterios da carta branca: nao apaga tabela, coluna nem dado e nao muda dado existente. UMA funcao RECRIADA (CREATE OR REPLACE, mesma assinatura,
-- mesmos atributos, mesmo dono, mesma ACL) com o corpo vivo inteiro mais UMA chave nova no JSON; nenhuma tabela, politica, gatilho ou grant e' criado ou removido.
--
-- O DEFEITO: o aviso de pedido novo (push no aparelho da lojista) so chega a quem tem aparelho inscrito. Quando a lojista troca de celular ou limpa o app, o aparelho
-- antigo morre (a edge apaga a inscricao no 404/410) e o novo nunca foi ligado. Cada pedido novo roda o aviso, acha ZERO inscricoes e so faz console.warn("nenhum admin
-- inscrito para push") no log da function (supabase/functions/_shared/aviso-ao-lojista.ts); o cron de 10 em 10 min repete o nada. saude_da_loja() so olha o batimento
-- da reconciliacao, entao a loja aparece "saudavel": ninguem, nem o dono com 300 lojas, ve a lista de lojas onde o aviso nao chega a ninguem.
--
-- O QUE ENTRA (1 objeto recriado):
--   public.saude_da_loja() RETURNS jsonb, STABLE, SECURITY DEFINER, search_path = public, pg_temp: o corpo da 20261500000000 INTEIRO (as 7 chaves: medidor,
--   ultima_rodada_em, idade_rodada_s, ultima_saudavel_em, idade_saudavel_s, degradado, rodadas_degradadas_seguidas, com a mesma expressao de cada uma) mais a chave
--   inscricoes_push_do_admin (inteiro >= 0): quantas inscricoes de push de ADMIN a loja tem. E' a mesma regra do envio: o aviso de pedido novo vai a
--   push_subscriptions cujo user_id e' de profiles.role = 'admin' (aviso-ao-lojista.ts: admins por profiles.role, depois as inscricoes deles). Inscricao de cliente
--   (visitante ou conta comum) e de gerente/vendedor NAO conta: ela nao recebe pedido novo, e contar seria mentir "tem aparelho" para a loja sem nenhum. 0 = ninguem
--   recebe o aviso de pedido novo (sem admin cadastrado tambem da 0, e e' o mesmo alarme). N > 0 = N inscricoes; e' um teto, nao uma garantia de entrega: a inscricao
--   morta so sai da tabela no proximo envio que o push service recusar com 404/410. O que o numero PROVA e' o zero.
--
-- O QUE FICOU DE FORA (por que, e o que nao se mede aqui): a segunda contagem pedida na caca ("pedidos sem aviso entregue por falta de inscricao") NAO sai de forma fiel
--   das tabelas. O aviso que nao chega a ninguem e' LIBERADO (liberar_aviso_ao_lojista apaga a reserva nao enviada em avisos_ao_lojista): nao fica linha nenhuma de
--   "aviso que falhou"; falha e' a AUSENCIA da linha. Medir "pedido pendente ha mais de 30 min sem linha pedido_novo:<id> enviada" obrigaria a ler a tabela de pedidos e a
--   repetir aqui o criterio do cron (so pedido pendente, fora do caminho online, janela de 24 h), alem de abrir ao publico uma contagem de PEDIDOS, que a 20261500000000
--   proibiu de proposito ("nenhuma contagem de pagamento, pedido, valor ou cliente"). Fica para quem decidir isso com o dono; o zero de aparelho ja aponta a loja que importa.
--
-- EXPOSICAO (olho do revisor): saude_da_loja() e' PUBLICA (EXECUTE de anon e authenticated, o app de gestao chama com a chave publica da loja). A chave nova e' o numero de
--   aparelhos de admin inscritos: so um inteiro, sem endpoint, sem chave, sem user_id, sem nome. Nao e' contagem de pedido, pagamento, valor nem cliente. Quem ler passa a
--   saber "esta loja tem N aparelhos de lojista inscritos" (e se e' 0). O custo por chamada e' uma varredura de push_subscriptions (sem indice em user_id) com semi-join
--   em profiles; a tabela e' de centenas a poucos milhares de linhas por loja.
--
-- DADOS EXISTENTES: nenhuma linha de tabela alguma e' escrita, reescrita ou apagada pelo apply; a funcao so le. As 7 chaves de antes saem IDENTICAS (mesmas expressoes,
-- mesmos tipos); so ganha uma chave. Quem le o JSON por chave (scripts/frota/nova-loja.mjs e segredos-da-loja.mjs leem idade_rodada_s, degradado e
-- rodadas_degradadas_seguidas) nao muda: chave nova e' aditiva. A ACL e o OID da funcao sobrevivem (CREATE OR REPLACE nao os troca); o REVOKE/GRANT abaixo so reafirma.
--
-- ORDEM E ATOMICIDADE: tudo roda na transacao do aplicador (aplicar-migrations.yml / db-apply.cjs abrem BEGIN, aplicam o arquivo e fazem COMMIT; qualquer erro, inclusive
-- o pre-voo e o pos-voo daqui, desfaz o arquivo inteiro). Sem BEGIN/COMMIT aqui. IDEMPOTENTE: rodar duas vezes da o mesmo estado (o pre-voo aceita o corpo da
-- 20261500000000 OU o desta migration; CREATE OR REPLACE e REVOKE/GRANT explicitos). DEPENDE da 20261500000000 (a funcao e a tabela saude_da_reconciliacao tem de existir
-- com o corpo dela); sem ela o pre-voo recusa sem escrever. Nao depende de edge nem de front: a function e o front nao leem a chave nova. ORDEM DE PUBLICACAO: so o banco;
-- o app de gestao e quem passa a ler a chave (outro repositorio), depois.
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem escrever se faltarem os papeis anon/authenticated/service_role; se public.profiles(id, role) ou
-- public.push_subscriptions(user_id) nao existirem; se saude_da_reconciliacao nao existir; se saude_da_loja tiver sobrecarga, nao existir, ou tiver corpo que nao seja o
-- da 20261500000000 nem o desta migration (alguem a redefiniu sem revisao: capture o corpo vivo e revise).
-- POS-VOO (B2_POSVOO_DIVERGENTE): confere o corpo (md5), SECURITY DEFINER, STABLE, search_path, argumentos, retorno, o EXECUTE por papel (anon e authenticated sim;
-- PUBLIC e service_role nao), que o dono alcanca as tres tabelas que a funcao le (passa a RLS), e RODA a funcao (ela so le): tem de devolver as 7 chaves de antes e a
-- chave nova, esta como inteiro >= 0, e nenhuma outra. Erro em runtime desfaz o arquivo inteiro antes do COMMIT.
--
-- ONDE ESTA A ANTECESSORA: o corpo vivo que esta migration substitui e' o da supabase/migrations/20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql
-- (md5 511a9587f5d94666b8639e89a0128624), unica migration que define saude_da_loja(); registrada na ficha 187a (scripts/publicacao/consultas/187a-...), no canal
-- scripts/frota/canais-de-backend.json (versao 20261500000000), e provada por tests/banco/a-loja-registra-a-saude-da-reconciliacao-viva.cjs, que a partir desta migration
-- desfaz a 20261695000000 no clone antes de medir (tests/banco/a-saude-da-loja-aparelhos-posterior.cjs). Nenhuma outra branch aberta redefine saude_da_loja (conferido em
-- 02/12/2026; a #2359 / 20261694000000 so cria nivel_do_banco()).
--
-- ROLLBACK: rollback-manual-20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql devolve o corpo da 20261500000000 BYTE A BYTE (md5
-- 511a9587f5d94666b8639e89a0128624) e o COMMENT dela; nao apaga nada. Quem ja lia as 7 chaves nao nota; quem lia a chave nova (so o app de gestao, depois) deve parar antes.
-- MD5 do corpo desta migration: 8b09844077bd5ff91a9c822065adf743 (conferido pelo teste estatico tests/migration_a_saude_da_loja_conta_os_aparelhos_test.ts e pela prova viva).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo =====

DO $preflight_20261695000000$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.';
  END IF;

  IF to_regclass('public.saude_da_reconciliacao') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_reconciliacao nao existe - falta a 20261500000000, que esta migration sucede.';
  END IF;

  IF (SELECT count(*) FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.profiles') AND a.attnum > 0 AND NOT a.attisdropped
         AND ((a.attname = 'id' AND a.atttypid = 'uuid'::regtype) OR (a.attname = 'role' AND a.atttypid = 'text'::regtype))) <> 2 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.profiles nao tem as colunas id (uuid) e role (text) que a contagem le.';
  END IF;

  IF (SELECT count(*) FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.push_subscriptions') AND a.attnum > 0 AND NOT a.attisdropped
         AND a.attname = 'user_id' AND a.atttypid = 'uuid'::regtype) <> 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.push_subscriptions nao tem a coluna user_id (uuid) que a contagem le.';
  END IF;

  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'saude_da_loja') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: saude_da_loja tem sobrecarga em public - revise antes de aplicar.';
  END IF;
  v_oid := to_regprocedure('public.saude_da_loja()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() nao existe - falta a 20261500000000, que esta migration sucede.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash NOT IN ('511a9587f5d94666b8639e89a0128624', '8b09844077bd5ff91a9c822065adf743') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() ja existe com corpo desconhecido (hash %) - ninguem revisou essa redefinicao; capture o corpo vivo e revise antes de aplicar.', v_hash;
  END IF;
END $preflight_20261695000000$;

-- ===== a leitura de quem confere (anon e authenticated): o corpo da 20261500000000 + a chave nova =====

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
  -- inscricoes_push_do_admin: quantos aparelhos de ADMIN recebem o aviso de pedido novo (a regra do envio: push_subscriptions de profiles.role = 'admin').
  -- So o numero: nenhum endpoint, chave, user_id ou nome sai daqui. 0 = ninguem recebe o aviso; o aviso que nao chega a ninguem so deixa rastro em log.
  SELECT * INTO v FROM public.saude_da_reconciliacao s WHERE s.id = 1;
  RETURN jsonb_build_object(
    'medidor', 1,
    'ultima_rodada_em', v.ultima_rodada_em,
    'idade_rodada_s', floor(extract(epoch FROM (now() - v.ultima_rodada_em)))::bigint,
    'ultima_saudavel_em', v.ultima_saudavel_em,
    'idade_saudavel_s', floor(extract(epoch FROM (now() - v.ultima_saudavel_em)))::bigint,
    'degradado', v.degradado,
    'rodadas_degradadas_seguidas', v.rodadas_degradadas_seguidas,
    'inscricoes_push_do_admin', (SELECT count(*)::integer FROM public.push_subscriptions ps WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')));
END;
$function$;

REVOKE ALL ON FUNCTION public.saude_da_loja() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;
COMMENT ON FUNCTION public.saude_da_loja() IS 'Saude desta loja, para quem confere de fora com a chave publica: quando foi a ultima rodada da reconciliacao de pagamentos e a ultima saudavel (com a idade em segundos calculada aqui), se degradou e ha quantas rodadas seguidas, e quantas inscricoes de push de admin a loja tem (inscricoes_push_do_admin; 0 = ninguem recebe o aviso de pedido novo). Nunca QUAIS etapas falharam nem contagem de pagamento ou de pedido. As chaves da rodada todas nulas (menos medidor) = a reconciliacao nunca registrou.';

-- ===== pos-voo =====

DO $posvoo_20261695000000$
DECLARE
  v_oid oid := to_regprocedure('public.saude_da_loja()');
  v_hash text;
  v_dono oid;
  v_tabela text;
  v_j jsonb;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: public.saude_da_loja() sumiu.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'saude_da_loja') <> 1 THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: saude_da_loja ficou com sobrecarga.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '8b09844077bd5ff91a9c822065adf743' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: corpo vivo de saude_da_loja (hash %) nao e o desta migration.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 's'
                    AND NOT p.proretset AND NOT p.proisstrict
                    AND pg_get_function_identity_arguments(p.oid) = ''
                    AND pg_get_function_result(p.oid) = 'jsonb'
                    AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: os atributos de saude_da_loja mudaram (SECURITY DEFINER, STABLE, search_path, argumentos, retorno).';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: saude_da_loja alcancavel por PUBLIC.';
  END IF;
  IF NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o EXECUTE de saude_da_loja esta errado (so anon e authenticated).';
  END IF;

  -- O dono da funcao (SECURITY DEFINER) le as tres tabelas: ou e' dono delas sem FORCE RLS, ou passa a RLS (superusuario / BYPASSRLS).
  SELECT p.proowner INTO v_dono FROM pg_proc p WHERE p.oid = v_oid;
  FOREACH v_tabela IN ARRAY ARRAY['public.saude_da_reconciliacao', 'public.profiles', 'public.push_subscriptions'] LOOP
    IF NOT has_table_privilege(v_dono, to_regclass(v_tabela), 'SELECT') THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de saude_da_loja nao tem SELECT em %.', v_tabela;
    END IF;
    IF NOT (EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = v_dono AND (r.rolsuper OR r.rolbypassrls))
            OR EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass(v_tabela) AND c.relowner = v_dono AND NOT c.relforcerowsecurity)) THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de saude_da_loja nao passa a RLS de %.', v_tabela;
    END IF;
  END LOOP;

  -- A funcao so le: roda de verdade, para um erro de runtime desfazer o arquivo antes do COMMIT. As 7 chaves de antes e a nova, e nenhuma outra.
  v_j := public.saude_da_loja();
  IF jsonb_typeof(v_j) IS DISTINCT FROM 'object'
     OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_j) AS k)
        IS DISTINCT FROM ARRAY['degradado', 'idade_rodada_s', 'idade_saudavel_s', 'inscricoes_push_do_admin', 'medidor', 'rodadas_degradadas_seguidas', 'ultima_rodada_em', 'ultima_saudavel_em']::text[]
     OR jsonb_typeof(v_j -> 'inscricoes_push_do_admin') IS DISTINCT FROM 'number'
     OR (v_j ->> 'inscricoes_push_do_admin') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: a resposta de saude_da_loja nao tem as 7 chaves de antes mais inscricoes_push_do_admin (inteiro >= 0): %.', v_j;
  END IF;
END $posvoo_20261695000000$;

NOTIFY pgrst, 'reload schema';
