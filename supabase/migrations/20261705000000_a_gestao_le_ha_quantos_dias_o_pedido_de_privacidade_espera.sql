-- A GESTAO LE HA QUANTOS DIAS O PEDIDO DE PRIVACIDADE ESPERA (02/12/2026; decisao do socio "construa ja", L4-12 = L4-17: relogio central da LGPD da cliente final; REFEITA no mesmo dia pela decisao do socio de que a leitura NAO e publica)
-- ADITIVA pelos criterios da carta branca: cria UMA funcao NOVA; nao apaga tabela, coluna nem dado, nao muda dado existente e NAO redefine, concede nem revoga nada que ja existia
-- (saude_da_loja() NAO e tocada: continua com o corpo da 20261695000000, md5 8b09844077bd5ff91a9c822065adf743, sem a palavra "privacidade").
--
-- O DEFEITO: a cliente que pede a exclusao da conta (ou a correcao do e-mail) cria uma linha em public.pedidos_de_privacidade, e a loja promete 15 dias para responder (a tela da
-- cliente diz "a loja responde em ate 15 dias"; src/config/textos-de-privacidade.ts, PRAZO_DE_RESPOSTA_EM_DIAS). Esse pedido so aparece se a lojista abrir o painel; o dono, com 150-300
-- lojas, nao ve prazo nenhum. Um pedido esquecido vira reclamacao contra a lojista, e ela cancela. O app de gestao ja olha cada loja de hora em hora; nao ve nada de privacidade.
--
-- O PRAZO, DITO COM CUIDADO (sem inventar prazo legal): a LGPD fixa 15 dias para a declaracao completa sobre os dados do titular (art. 19, II: confirmacao de existencia e acesso). Para
-- EXCLUIR ou CORRIGIR dado (art. 18) a lei remete o prazo a regulamento (art. 18, par. 5) e esta migration NAO afirma nenhum prazo legal de exclusao. O que vale na pratica, e e' o que esta
-- funcao ajuda a cumprir, e' a PROMESSA de 15 dias que a tela da loja faz a cliente. O numero devolvido e' so a idade do pedido; quem decide o que e' "atrasado" e' o consumidor.
--
-- A DECISAO DO SOCIO (02/12/2026): este numero NAO sai por saude_da_loja(). Aquela leitura e' PUBLICA (EXECUTE de anon e authenticated, a chave publica vai dentro do site de toda loja): quem
-- tivesse a chave publica poderia listar as lojas atrasadas com a LGPD. A gestao le o numero 1x por dia com a CHAVE DA PORTA UNICA da loja (a mesma chave secreta, guardada so como hash em
-- public.assinatura_da_loja_chave, com que ela ja manda o plano de assinatura: 20261399998000, assinatura_da_loja_gravar).
--
-- O QUE ENTRA (1 objeto novo):
--   public.privacidade_da_loja_para_a_gestao(p_chave text) RETURNS jsonb, STABLE, SECURITY DEFINER, search_path = public, pg_temp. A PORTA, na ordem em que o corpo decide:
--   a) AUTENTICA ANTES DE LER QUALQUER PEDIDO, igual a assinatura_da_loja_gravar: SHA-256 de p_chave (builtin sha256(convert_to(...)), sem extensao) comparado com o hash guardado. Sem chave
--      definida, chave NULL, vazia ou diferente: a MESMA excecao 'nao_autorizado' (42501), sem dizer qual dos casos; o hash e' calculado sempre (mesmo trabalho nos quatro casos). Quem tem so o
--      hash guardado NAO abre a porta (o hash enviado como chave e' hasheado de novo e nao bate).
--   b) le o pedido de privacidade ABERTO (situacao = 'aberto') mais antigo: min(criado_em). Atendido e recusado nao contam; os dois tipos (excluir_conta, corrigir_email) contam.
--   c) devolve {"dias_do_mais_antigo": N}: N = a idade, em dias COMPLETOS (3 dias e 23 horas = 3), inteiro; NULL (JSON null) sem pedido aberto, nunca 0 (0 seria "pedido de hoje").
--      Pedido com data no futuro (relogio adiantado) ou infinita (+infinity) = 0, nunca negativo e nunca erro. Pedido com data -infinity (lixo gravado por quem tem a chave de servico: a cliente so
--      insere user_id, tipo e email_novo, o criado_em e' sempre o now() do banco) = 2147483647 (o maior inteiro: "velho demais para contar", acende o alarme em vez de sumir). A conta e' feita com
--      o now() do banco da loja.
--   O que a porta NAO devolve: contagem de pedidos, id, user_id, nome, e-mail, telefone, tipo do pedido, situacao. Um inteiro (ou null) e nada mais.
--
-- EXPOSICAO (olho do revisor): a funcao e' executavel por anon e authenticated, como assinatura_da_loja_gravar: a gestao chama com a chave PUBLICA da loja (papel anon) e a chave PROPRIA da loja em
-- p_chave. Quem e' anon SEM a chave da loja recebe 'nao_autorizado' e nenhum dado: o EXECUTE de anon e' so o caminho de chegada, a fechadura e' o hash (a lista
-- tests/banco/portas-do-visitante-permitidas.json registra a porta, com o porque). PUBLIC e service_role NAO executam (a chave de servico e' justamente o poder que a porta unica dispensa). Uma chave
-- fraca nao se protege daqui: o banco so ve o hash, a chave tem de ser aleatoria (>= 128 bits), como a do plano. CHAMADA: so por POST, a chave no CORPO (um GET poria a chave na URL e nos logs);
-- convencao do chamador, nao protecao do banco (o contrato esta em docs/runbooks/assinatura-da-loja.md). O custo por chamada: um hash, uma leitura de uma linha e um min() em
-- idx_pedidos_de_privacidade_situacao_criado (situacao, criado_em); a tabela nasce vazia e so cresce com pedido de cliente.
--
-- DADOS EXISTENTES: nenhuma linha de tabela alguma e' escrita, reescrita ou apagada pelo apply; a funcao so le (e so DEPOIS de autenticar). public.assinatura_da_loja_chave (o hash, se ja instalado)
-- e public.pedidos_de_privacidade ficam como estao. Loja SEM chave instalada: a porta responde 'nao_autorizado' a todos (fechada por padrao) e a gestao trata isso como "nao sei", nunca como alarme.
-- Loja SEM esta migration: a funcao nao existe (PGRST202/404) e a gestao trata igual: "nao sei". saude_da_loja() nao muda: quem a le (nova-loja.mjs, segredos-da-loja.mjs, o vigia) nao nota.
--
-- ORDEM E ATOMICIDADE: tudo roda na transacao do aplicador (aplicar-migrations.yml / db-apply.cjs abrem BEGIN, aplicam o arquivo e fazem COMMIT; qualquer erro, inclusive o pre-voo e o pos-voo daqui, desfaz o
-- arquivo inteiro). Sem BEGIN/COMMIT aqui: com eles o ROLLBACK do script de prova viraria no-op e a mudanca ficaria gravada (regra da casa, AGENTS.md; tests/migration_*_test.ts barra transacao de nivel
-- superior). IDEMPOTENTE: rodar duas vezes da o mesmo estado (o pre-voo aceita funcao ausente ou com o corpo desta; CREATE OR REPLACE e REVOKE/GRANT explicitos). DEPENDE da 20261399998000 (a tabela
-- do hash da chave) e da 20261238000000 (a tabela pedidos_de_privacidade); nao depende de edge nem de front. ORDEM DE PUBLICACAO: so o banco; o app de gestao e quem passa a chamar a porta (outro repositorio),
-- depois que a loja tiver esta migration e a chave instalada, atras de "funcao ausente ou nao autorizado = nao sei".
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem escrever se faltarem os papeis anon/authenticated/service_role; se public.assinatura_da_loja_chave nao tiver a forma da 20261399998000;
-- se public.pedidos_de_privacidade(situacao, criado_em) nao existir; se a funcao nova existir com outra assinatura, sobrecarga ou corpo desconhecido; ou se saude_da_loja() ja disser privacidade_dias
-- (o rascunho antigo, que punha o numero na leitura PUBLICA, esta no ar: restaure o corpo da 20261695000000 antes, nao deixe a exposicao).
-- POS-VOO (B2_POSVOO_DIVERGENTE): confere o corpo (md5), SECURITY DEFINER, STABLE, search_path, argumento, retorno, o EXECUTE por papel (anon e authenticated sim; PUBLIC e service_role nao), que o dono
-- alcanca as duas tabelas que a funcao le (passa a RLS), que saude_da_loja() segue sem privacidade_dias, e CHAMA a porta com chave nula, vazia e errada: as tres tem de dar 'nao_autorizado' (42501). O pos-voo
-- nao tem chave valida (so o hash existe), entao nao exercita a leitura do pedido: quem a prova e' tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs.
--
-- ROLLBACK: rollback-manual-20261705000000_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera.sql tira a UNICA funcao que esta criou (DROP FUNCTION IF EXISTS so dela; recusa corpo desconhecido).
-- Nao apaga linha nem toca a chave. Quem ja chamava a porta (so a gestao, depois) passa a ve-la ausente e deve parar antes.
-- FICHAS: consultas 254a (depois) e 254b (antes); prova viva tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs (rpc-ci).
-- MD5 do corpo desta migration: 6f41942b5eb856698c41088a9fe78aad (conferido pelo teste estatico tests/migration_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera_test.ts e pela prova viva).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo =====

DO $preflight_20261705000000$
DECLARE
  v_forma text;
  v_hash text;
  v_oid oid;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.';
  END IF;

  -- A tabela do hash da chave (20261399998000): e' ela que a porta le para autenticar.
  SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
    INTO v_forma
    FROM pg_attribute a
   WHERE a.attrelid = to_regclass('public.assinatura_da_loja_chave') AND a.attnum > 0 AND NOT a.attisdropped;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.assinatura_da_loja_chave') AND relkind = 'r')
     OR v_forma IS DISTINCT FROM 'chave_hash:text:true,criada_em:timestamp with time zone:true,id:smallint:true' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.assinatura_da_loja_chave nao existe ou nao tem a forma da 20261399998000 (%) - aplique a 20261399998000 antes.', COALESCE(v_forma, 'ausente');
  END IF;

  IF (SELECT count(*) FROM pg_attribute a
       WHERE a.attrelid = to_regclass('public.pedidos_de_privacidade') AND a.attnum > 0 AND NOT a.attisdropped
         AND ((a.attname = 'situacao' AND a.atttypid = 'text'::regtype) OR (a.attname = 'criado_em' AND a.atttypid = 'timestamptz'::regtype))) <> 2 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.pedidos_de_privacidade nao tem as colunas situacao (text) e criado_em (timestamptz) que a idade le - falta a 20261238000000.';
  END IF;

  -- A funcao nova: ausente (primeiro apply) ou uma so, com o corpo desta (reaplicacao).
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: privacidade_da_loja_para_a_gestao tem sobrecarga em public - revise antes de aplicar.';
  END IF;
  v_oid := to_regprocedure('public.privacidade_da_loja_para_a_gestao(text)');
  IF v_oid IS NULL THEN
    IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: privacidade_da_loja_para_a_gestao existe em public com outra assinatura - revise antes de aplicar.';
    END IF;
  ELSE
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM '6f41942b5eb856698c41088a9fe78aad' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.privacidade_da_loja_para_a_gestao(text) ja existe com corpo desconhecido (hash %) - ninguem revisou essa redefinicao: capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
    END IF;
  END IF;

  -- A leitura PUBLICA nao pode estar dizendo privacidade_dias (o rascunho antigo desta frente a punha la): fail-closed, nao se aplica por cima da exposicao.
  v_oid := to_regprocedure('public.saude_da_loja()');
  IF v_oid IS NOT NULL AND (SELECT position('privacidade_dias' IN p.prosrc) FROM pg_proc p WHERE p.oid = v_oid) > 0 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.saude_da_loja() (leitura PUBLICA) ja diz privacidade_dias - o rascunho antigo desta frente esta no ar; restaure o corpo da 20261695000000 (md5 8b09844077bd5ff91a9c822065adf743) antes de aplicar.';
  END IF;
END $preflight_20261705000000$;

-- ===== a porta: a gestao le a idade do pedido de privacidade mais antigo com a chave da loja =====

CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(p_chave text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_guardado text;
  v_enviado text;
  v_mais_antigo timestamptz;
  v_dias integer;
BEGIN
  -- a) Autentica ANTES de ler qualquer pedido: o mesmo teste de assinatura_da_loja_gravar (hash da chave enviada contra o hash guardado).
  -- Mesma excecao para "sem chave definida", chave nula, vazia ou errada; o hash e' calculado sempre (mesmo trabalho nos quatro casos).
  SELECT k.chave_hash INTO v_guardado FROM public.assinatura_da_loja_chave k WHERE k.id = 1;
  v_enviado := encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex');
  IF v_guardado IS NULL OR p_chave IS NULL OR p_chave = '' OR v_enviado <> v_guardado THEN
    RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';
  END IF;

  -- b) So o pedido ABERTO mais antigo (atendido e recusado nao contam). Le so duas colunas (situacao e criado_em): nenhum dado da cliente entra aqui.
  SELECT min(pp.criado_em) INTO v_mais_antigo FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto';

  -- c) A idade em dias COMPLETOS. Sem pedido aberto fica NULL (nunca 0). Data infinita ou no futuro nunca da erro nem negativo: -infinity (velho demais) = o maior inteiro;
  -- +infinity e futuro = 0. A conta so roda no ramo de data finita no passado.
  IF v_mais_antigo IS NOT NULL THEN
    IF v_mais_antigo = '-infinity'::timestamptz THEN
      v_dias := 2147483647;
    ELSIF v_mais_antigo >= now() THEN
      v_dias := 0;
    ELSE
      v_dias := floor(extract(epoch FROM (now() - v_mais_antigo)) / 86400)::integer;
    END IF;
  END IF;

  -- So a idade: nenhuma contagem, id, user_id, nome, e-mail, telefone, tipo ou situacao sai daqui.
  RETURN jsonb_build_object('dias_do_mais_antigo', v_dias);
END;
$function$;

REVOKE ALL ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) TO anon, authenticated;
COMMENT ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) IS 'Porta do app de gestao: com a chave PROPRIA da loja (p_chave, a mesma da porta unica do plano; senao nao_autorizado, sem dizer o motivo) devolve {"dias_do_mais_antigo": N}, a idade em dias completos do pedido de privacidade aberto mais antigo (nulo = nenhum aberto; data no futuro = 0). So a idade: nunca contagem nem dado da cliente. Chamar por POST (a chave nao pode ir na URL).';

-- ===== pos-voo =====

DO $posvoo_20261705000000$
DECLARE
  v_oid oid := to_regprocedure('public.privacidade_da_loja_para_a_gestao(text)');
  v_saude oid := to_regprocedure('public.saude_da_loja()');
  v_hash text;
  v_dono oid;
  v_tabela text;
  v_chave text;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: public.privacidade_da_loja_para_a_gestao(text) sumiu.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'privacidade_da_loja_para_a_gestao') <> 1 THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: privacidade_da_loja_para_a_gestao ficou com sobrecarga.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '6f41942b5eb856698c41088a9fe78aad' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: corpo vivo de privacidade_da_loja_para_a_gestao (hash %) nao e o desta migration.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND p.provolatile = 's'
                    AND NOT p.proretset AND NOT p.proisstrict
                    AND pg_get_function_identity_arguments(p.oid) = 'p_chave text'
                    AND pg_get_function_result(p.oid) = 'jsonb'
                    AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: os atributos de privacidade_da_loja_para_a_gestao mudaram (SECURITY DEFINER, STABLE, search_path, argumento, retorno).';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: privacidade_da_loja_para_a_gestao alcancavel por PUBLIC.';
  END IF;
  IF NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o EXECUTE de privacidade_da_loja_para_a_gestao esta errado (so anon e authenticated; a fechadura e o hash da chave).';
  END IF;

  -- O dono da funcao (SECURITY DEFINER) le as duas tabelas: ou e' dono delas sem FORCE RLS, ou passa a RLS (superusuario / BYPASSRLS).
  SELECT p.proowner INTO v_dono FROM pg_proc p WHERE p.oid = v_oid;
  FOREACH v_tabela IN ARRAY ARRAY['public.assinatura_da_loja_chave', 'public.pedidos_de_privacidade'] LOOP
    IF NOT has_table_privilege(v_dono, to_regclass(v_tabela), 'SELECT') THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de privacidade_da_loja_para_a_gestao nao tem SELECT em %.', v_tabela;
    END IF;
    IF NOT (EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = v_dono AND (r.rolsuper OR r.rolbypassrls))
            OR EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass(v_tabela) AND c.relowner = v_dono AND NOT c.relforcerowsecurity)) THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de privacidade_da_loja_para_a_gestao nao passa a RLS de %.', v_tabela;
    END IF;
  END LOOP;

  -- A leitura PUBLICA segue sem o numero.
  IF v_saude IS NOT NULL AND (SELECT position('privacidade_dias' IN p.prosrc) FROM pg_proc p WHERE p.oid = v_saude) > 0 THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: saude_da_loja() (leitura PUBLICA) diz privacidade_dias.';
  END IF;

  -- A porta RODA: sem chave valida (so o hash existe) nao da para ler pedido; chave nula, vazia e errada tem de dar a MESMA recusa 42501 (e nada vazar).
  FOREACH v_chave IN ARRAY ARRAY['(nula)', '', 'chave-que-ninguem-tem'] LOOP
    BEGIN
      PERFORM public.privacidade_da_loja_para_a_gestao(CASE WHEN v_chave = '(nula)' THEN NULL ELSE v_chave END);
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: a porta aceitou a chave "%" (nula, vazia ou errada).', v_chave;
    EXCEPTION WHEN SQLSTATE '42501' THEN
      NULL;
    END;
  END LOOP;
END $posvoo_20261705000000$;

NOTIFY pgrst, 'reload schema';
