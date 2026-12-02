-- A SAUDE DA LOJA DIZ HA QUANTOS DIAS O PEDIDO DE PRIVACIDADE ESPERA (02/12/2026; decisao do socio "construa ja", L4-12 = L4-17: relogio central da LGPD da cliente final)
-- ADITIVA pelos criterios da carta branca: nao apaga tabela, coluna nem dado e nao muda dado existente. UMA funcao RECRIADA (CREATE OR REPLACE, mesma assinatura,
-- mesmos atributos, mesmo dono, mesma ACL) com o corpo vivo inteiro mais UMA chave nova no JSON; nenhuma tabela, politica, gatilho ou grant e' criado ou removido.
--
-- O DEFEITO: a cliente que pede a exclusao da conta (ou a correcao do e-mail) cria uma linha em public.pedidos_de_privacidade, e a lei da 15 dias para atender
-- (LGPD art. 19, II; a tela da loja promete 15 dias). Esse pedido so aparece se a lojista abrir o painel; o dono, com 150-300 lojas, nao ve prazo nenhum. Um pedido
-- esquecido vira reclamacao contra a lojista, e ela cancela. saude_da_loja() e' o que o vigia do app de gestao ja pergunta a cada loja de hora em hora; ela nao
-- diz nada sobre privacidade.
--
-- O QUE ENTRA (1 objeto recriado):
--   public.saude_da_loja() RETURNS jsonb, STABLE, SECURITY DEFINER, search_path = public, pg_temp: o corpo da 20261695000000 INTEIRO (as 8 chaves: medidor,
--   ultima_rodada_em, idade_rodada_s, ultima_saudavel_em, idade_saudavel_s, degradado, rodadas_degradadas_seguidas, inscricoes_push_do_admin, cada uma com a mesma
--   expressao) mais a chave privacidade_dias: a IDADE, em dias completos, do pedido de privacidade ABERTO mais antigo (pedidos_de_privacidade.situacao = 'aberto';
--   atendido e recusado nao contam; os dois tipos, excluir_conta e corrigir_email, contam). Sem pedido aberto = NULL (JSON null), nunca 0: 0 seria "pedido de hoje".
--   Pedido de 3 dias e 23 horas = 3. Relogio adiantado (criado_em no futuro) = 0, nunca negativo. A idade e' calculada aqui, com o now() do banco da loja.
--
-- EXPOSICAO (olho do revisor): saude_da_loja() e' PUBLICA (EXECUTE de anon e authenticated, o app de gestao chama com a chave publica da loja). A chave nova e' UM
--   inteiro (ou null): sem id, sem user_id, sem nome, sem e-mail, sem telefone, sem tipo do pedido e SEM CONTAGEM de pedidos (so a idade do mais antigo). Quem ler passa
--   a saber "esta loja tem algum pedido de privacidade aberto ha N dias" - nao identifica ninguem. A decisao do socio aceitou isso e deixou a saida: se a advogada achar
--   que nao, troca-se por sim/nao ou sai do canal publico (rollback abaixo). O custo por chamada e' um min() em idx_pedidos_de_privacidade_situacao_criado (situacao,
--   criado_em): a tabela nasce vazia e so cresce com pedido de cliente.
--
-- DADOS EXISTENTES: nenhuma linha de tabela alguma e' escrita, reescrita ou apagada pelo apply; a funcao so le. As 8 chaves de antes saem IDENTICAS (mesmas expressoes,
-- mesmos tipos); so ganha uma chave. Quem le o JSON por chave (scripts/frota/nova-loja.mjs e segredos-da-loja.mjs; o vigia da gestao ignora chave que nao conhece) nao
-- muda: chave nova e' aditiva. Loja SEM esta migration nao devolve a chave: o consumidor tem de tratar "chave ausente" como "nao sei" e NUNCA como alarme. A ACL e o OID
-- da funcao sobrevivem (CREATE OR REPLACE nao os troca); o REVOKE/GRANT abaixo so reafirma.
--
-- ORDEM E ATOMICIDADE: tudo roda na transacao do aplicador (aplicar-migrations.yml / db-apply.cjs abrem BEGIN, aplicam o arquivo e fazem COMMIT; qualquer erro, inclusive
-- o pre-voo e o pos-voo daqui, desfaz o arquivo inteiro). Sem BEGIN/COMMIT aqui: com eles o ROLLBACK do script de prova viraria no-op e a mudanca ficaria gravada (regra
-- da casa, AGENTS.md; tests/migration_*_test.ts barra transacao de nivel superior). IDEMPOTENTE: rodar duas vezes da o mesmo estado (o pre-voo aceita o corpo da
-- 20261695000000 OU o desta migration; CREATE OR REPLACE e REVOKE/GRANT explicitos). DEPENDE da 20261695000000 (a funcao com a chave inscricoes_push_do_admin) e da
-- 20261238000000 (a tabela pedidos_de_privacidade); a loja que ainda esta no corpo da 20261500000000 e RECUSADA (B1): aplicar esta por cima faria a loja ganhar a chave
-- dos aparelhos sem a 20261695000000 no ledger, e a 20261695000000 depois recusaria o proprio pre-voo. Aplique na ordem. Nao depende de edge nem de front. ORDEM DE
-- PUBLICACAO: so o banco; o app de gestao e quem passa a ler a chave (outro repositorio), atras de "chave ausente = ignora", depois que a loja tiver esta migration.
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem escrever se faltarem os papeis anon/authenticated/service_role; se public.profiles(id, role),
-- public.push_subscriptions(user_id) ou public.pedidos_de_privacidade(situacao, criado_em) nao existirem; se saude_da_reconciliacao nao existir; se saude_da_loja tiver
-- sobrecarga, nao existir, ou tiver corpo que nao seja o da 20261695000000 nem o desta migration (alguem a redefiniu sem revisao: capture o corpo vivo e revise).
-- POS-VOO (B2_POSVOO_DIVERGENTE): confere o corpo (md5), SECURITY DEFINER, STABLE, search_path, argumentos, retorno, o EXECUTE por papel (anon e authenticated sim;
-- PUBLIC e service_role nao), que o dono alcanca as quatro tabelas que a funcao le (passa a RLS), e RODA a funcao (ela so le): tem de devolver as 8 chaves de antes e a
-- chave nova, esta nula ou inteiro >= 0, e nenhuma outra. Erro em runtime desfaz o arquivo inteiro antes do COMMIT.
--
-- ONDE ESTA A ANTECESSORA: o corpo vivo que esta migration substitui e' o da supabase/migrations/20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql
-- (md5 8b09844077bd5ff91a9c822065adf743), registrada na ficha 248a (scripts/publicacao/consultas/248a-...), no canal scripts/frota/canais-de-backend.json (versao
-- 20261695000000), em scripts/db-apply.cjs (VERIFICACOES) e provada por tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs, que a partir desta
-- migration desfaz a 20261703000000 no clone antes de medir (tests/banco/a-saude-da-loja-privacidade-posterior.cjs). Ela, por sua vez, sucede a
-- 20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql (md5 511a9587f5d94666b8639e89a0128624). Nenhuma outra branch aberta redefine saude_da_loja (conferido em
-- 02/12/2026 em refs/heads/claude e refs/remotes/origin/claude; o maior numero de migration em qualquer lugar era 20261700000000).
--
-- ROLLBACK: rollback-manual-20261703000000_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera.sql devolve o corpo da 20261695000000 BYTE A BYTE (md5
-- 8b09844077bd5ff91a9c822065adf743) e o COMMENT dela; nao apaga nada. Quem ja lia a chave nova (so o app de gestao, depois) deve parar antes.
-- MD5 do corpo desta migration: f606379a070efd4ec8e242a7490680f5 (conferido pelo teste estatico tests/migration_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera_test.ts e pela prova viva).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo =====

DO $preflight_20261703000000$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.';
  END IF;

  IF to_regclass('public.saude_da_reconciliacao') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_reconciliacao nao existe - falta a 20261500000000, que a 20261695000000 sucede.';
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

  IF (SELECT count(*) FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.pedidos_de_privacidade') AND a.attnum > 0 AND NOT a.attisdropped
         AND ((a.attname = 'situacao' AND a.atttypid = 'text'::regtype) OR (a.attname = 'criado_em' AND a.atttypid = 'timestamptz'::regtype))) <> 2 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.pedidos_de_privacidade nao tem as colunas situacao (text) e criado_em (timestamptz) que a idade le - falta a 20261238000000.';
  END IF;

  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'saude_da_loja') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: saude_da_loja tem sobrecarga em public - revise antes de aplicar.';
  END IF;
  v_oid := to_regprocedure('public.saude_da_loja()');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() nao existe - falta a 20261500000000 e a 20261695000000, que esta migration sucede.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash NOT IN ('8b09844077bd5ff91a9c822065adf743', 'f606379a070efd4ec8e242a7490680f5') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() ja existe com corpo desconhecido (hash %) - se for o da 20261500000000, aplique a 20261695000000 antes; se nao, ninguem revisou essa redefinicao: capture o corpo vivo e revise antes de aplicar.', v_hash;
  END IF;
END $preflight_20261703000000$;

-- ===== a leitura de quem confere (anon e authenticated): o corpo da 20261695000000 + a chave nova =====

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
  -- privacidade_dias: a idade, em dias completos, do pedido de privacidade ABERTO mais antigo (relogio da LGPD: 15 dias para atender). Nulo = nenhum aberto.
  -- So a idade do mais antigo: nenhuma contagem, id, nome, e-mail, telefone ou tipo sai daqui. Relogio adiantado nunca da negativo.
  SELECT * INTO v FROM public.saude_da_reconciliacao s WHERE s.id = 1;
  RETURN jsonb_build_object(
    'medidor', 1,
    'ultima_rodada_em', v.ultima_rodada_em,
    'idade_rodada_s', floor(extract(epoch FROM (now() - v.ultima_rodada_em)))::bigint,
    'ultima_saudavel_em', v.ultima_saudavel_em,
    'idade_saudavel_s', floor(extract(epoch FROM (now() - v.ultima_saudavel_em)))::bigint,
    'degradado', v.degradado,
    'rodadas_degradadas_seguidas', v.rodadas_degradadas_seguidas,
    'inscricoes_push_do_admin', (SELECT count(*)::integer FROM public.push_subscriptions ps WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')),
    'privacidade_dias', (SELECT greatest(0, floor(extract(epoch FROM (now() - m.criado_em)) / 86400))::integer FROM (SELECT min(pp.criado_em) AS criado_em FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto') m WHERE m.criado_em IS NOT NULL));
END;
$function$;

REVOKE ALL ON FUNCTION public.saude_da_loja() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;
COMMENT ON FUNCTION public.saude_da_loja() IS 'Saude desta loja, para quem confere de fora com a chave publica: quando foi a ultima rodada da reconciliacao de pagamentos e a ultima saudavel (com a idade em segundos calculada aqui), se degradou e ha quantas rodadas seguidas, quantas inscricoes de push de admin a loja tem (inscricoes_push_do_admin; 0 = ninguem recebe o aviso de pedido novo) e ha quantos dias o pedido de privacidade aberto mais antigo espera (privacidade_dias, inteiro; nulo = nenhum aberto; so a idade, nunca contagem nem dado da cliente). Nunca QUAIS etapas falharam nem contagem de pagamento ou de pedido. As chaves da rodada todas nulas (menos medidor) = a reconciliacao nunca registrou.';

-- ===== pos-voo =====

DO $posvoo_20261703000000$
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
  IF v_hash IS DISTINCT FROM 'f606379a070efd4ec8e242a7490680f5' THEN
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

  -- O dono da funcao (SECURITY DEFINER) le as quatro tabelas: ou e' dono delas sem FORCE RLS, ou passa a RLS (superusuario / BYPASSRLS).
  SELECT p.proowner INTO v_dono FROM pg_proc p WHERE p.oid = v_oid;
  FOREACH v_tabela IN ARRAY ARRAY['public.saude_da_reconciliacao', 'public.profiles', 'public.push_subscriptions', 'public.pedidos_de_privacidade'] LOOP
    IF NOT has_table_privilege(v_dono, to_regclass(v_tabela), 'SELECT') THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de saude_da_loja nao tem SELECT em %.', v_tabela;
    END IF;
    IF NOT (EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = v_dono AND (r.rolsuper OR r.rolbypassrls))
            OR EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass(v_tabela) AND c.relowner = v_dono AND NOT c.relforcerowsecurity)) THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de saude_da_loja nao passa a RLS de %.', v_tabela;
    END IF;
  END LOOP;

  -- A funcao so le: roda de verdade, para um erro de runtime desfazer o arquivo antes do COMMIT. As 8 chaves de antes e a nova, e nenhuma outra.
  v_j := public.saude_da_loja();
  IF jsonb_typeof(v_j) IS DISTINCT FROM 'object'
     OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v_j) AS k)
        IS DISTINCT FROM ARRAY['degradado', 'idade_rodada_s', 'idade_saudavel_s', 'inscricoes_push_do_admin', 'medidor', 'privacidade_dias', 'rodadas_degradadas_seguidas', 'ultima_rodada_em', 'ultima_saudavel_em']::text[]
     OR jsonb_typeof(v_j -> 'inscricoes_push_do_admin') IS DISTINCT FROM 'number'
     OR (v_j ->> 'inscricoes_push_do_admin') !~ '^[0-9]+$'
     OR jsonb_typeof(v_j -> 'privacidade_dias') NOT IN ('null', 'number')
     OR COALESCE(v_j ->> 'privacidade_dias', '0') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: a resposta de saude_da_loja nao tem as 8 chaves de antes mais privacidade_dias (nulo ou inteiro >= 0): %.', v_j;
  END IF;
END $posvoo_20261703000000$;

NOTIFY pgrst, 'reload schema';
