-- O DINHEIRO SEM REGISTRO FICA ANOTADO (02/12/2026; Lote 1 do plano "dinheiro pago no Mercado Pago que o app nao conhece", Fase A: o banco)
-- ADITIVA pelos criterios da carta branca: nao apaga tabela, coluna nem dado e nao muda dado existente. Cria 1 tabela e 1 funcao NOVAS; nenhuma funcao, politica,
-- gatilho, grant ou tabela que ja existia e' redefinido ou removido.
--
-- O DEFEITO: quando o banco volta de uma copia de seguranca, a venda paga DEPOIS da copia some, e o Mercado Pago ja recebeu "ok" do webhook e nao avisa de novo: o
-- dinheiro esta la e o app nao tem pedido nenhum. Em outros casos o pedido existe, mas sem a cobranca gravada, ou nao foi confirmado, e o pedido vence (o estoque volta
-- para a vitrine) com o dinheiro no Mercado Pago. Hoje tudo isso so vai para o LOG da edge, que ninguem le. A lojista so descobre pela cliente.
--
-- O QUE ESTA MIGRATION DA: um REGISTRO que fica. As edges webhook-mercadopago e reconciliar-pagamentos (e a varredura horaria dentro dela; PR #2428,
-- supabase/functions/_shared/pagamento-sem-registro.ts) passam a ANOTAR o dinheiro aprovado ou devolvido que o app nao conhece, e a lojista e' avisada uma vez por cobranca.
-- Esta migration so cria onde anotar. NUNCA confirma, cria, cancela ou devolve pedido: so anota (decisao do #2391 e do D18).
--
-- O QUE ENTRA (2 objetos novos, na ordem):
--   (1) public.pagamentos_sem_registro: UMA linha por cobranca do Mercado Pago (a chave e' so mp_id: o id da cobranca/order como texto; o TIPO se atualiza, nunca vira
--       outra linha para a mesma cobranca, e e' isso que impede o aviso em dobro entre o webhook e a varredura). Colunas: mp_id, tipo (CHECK entre aprovado_sem_pedido,
--       aprovado_sem_cobranca_gravada, aprovado_nao_confirmado, aprovado_em_pedido_encerrado e estorno_sem_registro: a lista do codigo da edge), pedido_id uuid NULL SEM chave
--       estrangeira de proposito (o pedido pode nao existir, que e' justamente o caso), valor numeric(12,2) NULL (dinheiro nunca em ponto flutuante; 0 a 9999999999.99; NaN e
--       infinito recusados), origem (CHECK entre webhook, varredura e reconciliacao: quem VIU a cobranca primeiro), primeira_vez_em, ultima_vez_em, vezes (>= 1) e resolvida_em
--       (nasce nula; quem preenche e' a tela da lojista, de outro lote). SEM dado de cliente: nem e-mail, nem CPF, nem nome, nem corpo da order.
--       RLS ligada SEM politica e REVOKE ALL de PUBLIC, anon, authenticated e service_role: ninguem de aplicacao le nem escreve a tabela; so a funcao abaixo (SECURITY DEFINER,
--       do dono da tabela) passa. O Supabase concede tudo a objeto novo por padrao e as lojas clonadas tem ACL de fabrica diferente: o fechamento e' explicito.
--   (2) public.anotar_pagamento_sem_registro(p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text) RETURNS text: a porta da EDGE. EXECUTE SO do
--       service_role (a edge chama com a chave de servico da loja; anon, authenticated e PUBLIC nao). Recusa com 'valor_invalido' (22023, nome do campo no DETAIL) e SEM gravar:
--       tipo ou origem fora da lista, mp_id nulo, vazio ou com mais de 100 caracteres (o espaco nas pontas e' aparado), valor negativo, maior que 9999999999.99, NaN ou infinito.
--       GRAVA por UM comando atomico (INSERT ... ON CONFLICT (mp_id) DO UPDATE): a 1a vez devolve 'nova'; as seguintes devolvem 'repetida', somam 1 em vezes, andam a
--       ultima_vez_em, ATUALIZAM o tipo e guardam o que ja se sabia quando o novo vem nulo (valor e pedido_id). NUNCA mexem em origem (quem viu primeiro), primeira_vez_em
--       nem resolvida_em (cobranca resolvida que reaparece continua resolvida; decidir reabrir e' da tela da lojista).
--
-- DADOS EXISTENTES: nenhuma linha de tabela alguma e' lida, reescrita ou apagada pelo apply. A tabela nasce VAZIA. Reaplicar nao apaga o que ja foi anotado: CREATE TABLE IF NOT
-- EXISTS nao toca a tabela que ja existe e a funcao e' recriada com o mesmo corpo. O pos-voo roda a funcao UMA vez (duas chamadas) dentro de um bloco que se DESFAZ por inteiro
-- (excecao propria PZ701): nenhuma linha de prova fica no banco.
--
-- ORDEM E ATOMICIDADE: tudo roda na transacao do aplicador (aplicar-migrations.yml / db-apply.cjs abrem BEGIN, aplicam o arquivo e fazem COMMIT; qualquer erro, inclusive o
-- pre-voo e o pos-voo daqui, desfaz o arquivo inteiro). Sem BEGIN/COMMIT aqui (com eles o ROLLBACK da prova viraria no-op e a mudanca ficaria gravada; regra da casa, AGENTS.md).
-- Idempotente: IF NOT EXISTS na tabela, CREATE OR REPLACE na funcao e REVOKE/GRANT de ACL explicita; rodar duas vezes nao erra e nao muda as linhas guardadas.
-- Independe de qualquer migration anterior (so cria objetos novos): a regra "rollback = corpo vivo byte a byte" NAO se aplica, porque nao ha corpo anterior para devolver; o
-- rollback so tira o que esta migration criou. ORDEM DE PUBLICACAO: esta migration ANTES das edges que chamam a porta. Ao contrario, nada quebra: a edge que chama a porta ausente
-- recebe erro PGRST202, so loga o CODIGO e responde EXATAMENTE como antes; so a anotacao fica sem gravar (o aviso a lojista sai do mesmo jeito).
--
-- PRE-VOO fail-closed (B1_BASELINE_DIVERGENT): recusa sem escrever se faltarem os papeis anon/authenticated/service_role; se pagamentos_sem_registro existir com outra forma
-- (colunas, tipos, NOT NULL); ou se a porta existir com corpo desconhecido, outra assinatura ou sobrecarga (so se aceita ausente ou igual ao desta migration).
-- POS-VOO (B2_POSVOO_DIVERGENTE): confere a tabela (comum, RLS ligada sem FORCE, zero politica, nenhum privilegio de PUBLIC/anon/authenticated/service_role nem de coluna, colunas,
-- sem default, chave e os 4 CHECKs) e, na porta, o corpo (md5), SECURITY DEFINER, volatilidade, search_path, argumentos, retorno, o EXECUTE por papel e que o dono alcanca a tabela;
-- depois RODA a porta (nova, repetida, o que o upsert guarda) num bloco que se desfaz.
--
-- ROLLBACK: rollback-manual-20261701000000_o_dinheiro_sem_registro_fica_anotado.sql tira SO a funcao e MANTEM a tabela e as linhas (a edge que chamar a porta passa a receber 404 PGRST202 e so
-- loga o codigo). rollback-manual-destrutivo-20261701000000_... apaga a tabela (so depois do comum, com SET app.confirmo_apagar_pagamentos_sem_registro = 'APAGAR', e RECUSA se
-- houver linha com resolvida_em nulo: pendencia aberta e' dinheiro que a lojista ainda nao conferiu). Os dois levam o dono (o destrutivo apaga anotacao de dinheiro).
-- TIPOS: src/types/database.types.ts ganha a tabela e a funcao.
-- FICHA DE VERIFICACAO: consultas 252b (antes) e 252a (depois); prova viva tests/banco/o-dinheiro-sem-registro-fica-anotado-viva.cjs (rpc-ci). O md5 do corpo:
--   anotar_pagamento_sem_registro(text, uuid, text, numeric, text) = '9c135636094fc222040c4ee806bf4667'

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo =====

DO $preflight_20261701000000$
DECLARE
  v_forma text;
  v_hash text;
  v_oid oid;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.';
  END IF;

  IF to_regclass('public.pagamentos_sem_registro') IS NOT NULL THEN
    SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
      INTO v_forma
      FROM pg_attribute a
     WHERE a.attrelid = to_regclass('public.pagamentos_sem_registro') AND a.attnum > 0 AND NOT a.attisdropped;
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.pagamentos_sem_registro') AND relkind = 'r')
       OR v_forma IS DISTINCT FROM 'mp_id:text:true,origem:text:true,pedido_id:uuid:false,primeira_vez_em:timestamp with time zone:true,resolvida_em:timestamp with time zone:false,tipo:text:true,ultima_vez_em:timestamp with time zone:true,valor:numeric(12,2):false,vezes:integer:true' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.pagamentos_sem_registro existe e nao tem a forma desta migration (%).', v_forma;
    END IF;
  END IF;

  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anotar_pagamento_sem_registro tem sobrecarga em public - revise antes de aplicar.';
  END IF;
  v_oid := to_regprocedure('public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text)');
  IF v_oid IS NOT NULL THEN
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM '9c135636094fc222040c4ee806bf4667' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anotar_pagamento_sem_registro ja existe com corpo desconhecido (hash %) - ninguem revisou essa redefinicao; capture o corpo vivo e revise antes de aplicar.', COALESCE(v_hash, 'ausente');
    END IF;
  ELSIF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anotar_pagamento_sem_registro existe em public com outra assinatura - revise antes de aplicar.';
  END IF;
END $preflight_20261701000000$;

-- ===== (1) a tabela do registro: fechada a todo papel de aplicacao =====

CREATE TABLE IF NOT EXISTS public.pagamentos_sem_registro (
  mp_id text NOT NULL,
  tipo text NOT NULL,
  pedido_id uuid,
  valor numeric(12,2),
  origem text NOT NULL,
  primeira_vez_em timestamptz NOT NULL,
  ultima_vez_em timestamptz NOT NULL,
  vezes integer NOT NULL,
  resolvida_em timestamptz,
  CONSTRAINT pagamentos_sem_registro_pkey PRIMARY KEY (mp_id),
  CONSTRAINT pagamentos_sem_registro_mp_id_check CHECK (mp_id = btrim(mp_id) AND char_length(mp_id) BETWEEN 1 AND 100),
  CONSTRAINT pagamentos_sem_registro_tipo_check CHECK (tipo IN ('aprovado_sem_pedido', 'aprovado_sem_cobranca_gravada', 'aprovado_nao_confirmado', 'aprovado_em_pedido_encerrado', 'estorno_sem_registro')),
  CONSTRAINT pagamentos_sem_registro_origem_check CHECK (origem IN ('webhook', 'varredura', 'reconciliacao')),
  CONSTRAINT pagamentos_sem_registro_valor_check CHECK (valor IS NULL OR (valor >= 0 AND valor <= 9999999999.99)),
  CONSTRAINT pagamentos_sem_registro_vezes_check CHECK (vezes >= 1)
);

COMMENT ON TABLE public.pagamentos_sem_registro IS 'Dinheiro aprovado ou devolvido no Mercado Pago que o app nao conhece (uma linha por cobranca, chave mp_id). Grava so as edges webhook-mercadopago e reconciliar-pagamentos, por anotar_pagamento_sem_registro; ninguem de aplicacao le nem escreve direto. Sem dado de cliente. resolvida_em nasce nula (a tela da lojista preenche).';

ALTER TABLE public.pagamentos_sem_registro ENABLE ROW LEVEL SECURITY;
-- As lojas clonadas tem ACL de fabrica diferente: o REVOKE e' explicito, nunca depende do default.
REVOKE ALL ON TABLE public.pagamentos_sem_registro FROM PUBLIC, anon, authenticated, service_role;

-- ===== (2) a porta da edge: anotar o dinheiro sem registro (so service_role) =====

CREATE OR REPLACE FUNCTION public.anotar_pagamento_sem_registro(p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text)
 RETURNS text
 LANGUAGE plpgsql
 VOLATILE
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  v_mp_id text;
  v_nova boolean;
BEGIN
  -- Recusas ANTES de gravar (22023, o campo no DETAIL). O que a edge ja filtra a funcao confere de novo: a porta nao confia em quem chama.
  IF p_tipo IS NULL OR p_tipo <> ALL (ARRAY['aprovado_sem_pedido', 'aprovado_sem_cobranca_gravada', 'aprovado_nao_confirmado', 'aprovado_em_pedido_encerrado', 'estorno_sem_registro']) THEN
    RAISE EXCEPTION 'valor_invalido' USING ERRCODE = '22023', DETAIL = 'campo: p_tipo';
  END IF;
  IF p_origem IS NULL OR p_origem <> ALL (ARRAY['webhook', 'varredura', 'reconciliacao']) THEN
    RAISE EXCEPTION 'valor_invalido' USING ERRCODE = '22023', DETAIL = 'campo: p_origem';
  END IF;
  v_mp_id := btrim(p_mp_id);
  IF v_mp_id IS NULL OR v_mp_id = '' OR char_length(v_mp_id) > 100 THEN
    RAISE EXCEPTION 'valor_invalido' USING ERRCODE = '22023', DETAIL = 'campo: p_mp_id';
  END IF;
  -- NaN e infinito positivo ordenam ACIMA de qualquer numero e o infinito negativo abaixo de zero: os dois lados do intervalo os pegam.
  IF p_valor IS NOT NULL AND (p_valor < 0 OR p_valor > 9999999999.99) THEN
    RAISE EXCEPTION 'valor_invalido' USING ERRCODE = '22023', DETAIL = 'campo: p_valor';
  END IF;

  -- UM comando atomico: na corrida entre o webhook e a varredura, a segunda espera a linha da primeira e soma em cima dela (uma 'nova', uma 'repetida').
  -- xmax = 0 so na linha recem-inserida; na linha atualizada pelo ON CONFLICT o xmax e' o de quem a travou.
  INSERT INTO public.pagamentos_sem_registro AS t (mp_id, tipo, pedido_id, valor, origem, primeira_vez_em, ultima_vez_em, vezes, resolvida_em)
  VALUES (v_mp_id, p_tipo, p_pedido_id, p_valor, p_origem, now(), now(), 1, NULL)
  ON CONFLICT (mp_id) DO UPDATE SET
    tipo = EXCLUDED.tipo,
    pedido_id = COALESCE(EXCLUDED.pedido_id, t.pedido_id),
    valor = COALESCE(EXCLUDED.valor, t.valor),
    ultima_vez_em = GREATEST(t.ultima_vez_em, EXCLUDED.ultima_vez_em),
    vezes = t.vezes + 1
  RETURNING (xmax = 0) INTO v_nova;

  RETURN CASE WHEN v_nova THEN 'nova' ELSE 'repetida' END;
END;
$function$;

REVOKE ALL ON FUNCTION public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text) TO service_role;
COMMENT ON FUNCTION public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text) IS 'Porta das edges webhook-mercadopago e reconciliar-pagamentos: anota o dinheiro aprovado ou devolvido que o app nao conhece (uma linha por cobranca, chave mp_id). Devolve nova na 1a vez e repetida nas seguintes (soma vezes, atualiza o tipo, guarda valor e pedido quando o novo vem nulo). Nunca confirma, cria, cancela ou devolve pedido. So service_role executa.';

-- ===== pos-voo =====

DO $posvoo_20261701000000$
DECLARE
  v_tab oid := to_regclass('public.pagamentos_sem_registro');
  v_papel text;
  v_privilegio text;
  v_oid oid;
  v_hash text;
  v_dono oid;
  v_primeira text;
  v_segunda text;
  v_linha record;
BEGIN
  IF v_tab IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = v_tab AND relkind = 'r' AND relrowsecurity AND NOT relforcerowsecurity) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: pagamentos_sem_registro tem de ser tabela comum com a RLS ligada (sem FORCE).';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = v_tab) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: pagamentos_sem_registro nao pode ter politica: a RLS sem politica e a segunda fechadura.';
  END IF;
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    FOREACH v_privilegio IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] LOOP
      IF has_table_privilege(v_papel, v_tab, v_privilegio) THEN
        RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: % tem % em pagamentos_sem_registro.', v_papel, v_privilegio;
      END IF;
    END LOOP;
    IF has_any_column_privilege(v_papel, v_tab, 'SELECT, INSERT, UPDATE, REFERENCES') THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: % tem privilegio de coluna em pagamentos_sem_registro.', v_papel;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
              WHERE c.oid = v_tab AND a.grantee = 0) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: PUBLIC tem privilegio em pagamentos_sem_registro.';
  END IF;

  IF (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
        FROM pg_attribute a WHERE a.attrelid = v_tab AND a.attnum > 0 AND NOT a.attisdropped)
       IS DISTINCT FROM 'mp_id:text:true,origem:text:true,pedido_id:uuid:false,primeira_vez_em:timestamp with time zone:true,resolvida_em:timestamp with time zone:false,tipo:text:true,ultima_vez_em:timestamp with time zone:true,valor:numeric(12,2):false,vezes:integer:true'
     OR EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = v_tab)
     OR (SELECT string_agg(k.contype::text || ':' || replace(pg_get_constraintdef(k.oid), ' ', ''), '|' ORDER BY k.contype, replace(pg_get_constraintdef(k.oid), ' ', '') COLLATE "C")
           FROM pg_constraint k WHERE k.conrelid = v_tab)
        IS DISTINCT FROM 'c:CHECK(((mp_id=btrim(mp_id))AND((char_length(mp_id)>=1)AND(char_length(mp_id)<=100))))|c:CHECK(((valorISNULL)OR((valor>=(0)::numeric)AND(valor<=9999999999.99))))|c:CHECK((origem=ANY(ARRAY[''webhook''::text,''varredura''::text,''reconciliacao''::text])))|c:CHECK((tipo=ANY(ARRAY[''aprovado_sem_pedido''::text,''aprovado_sem_cobranca_gravada''::text,''aprovado_nao_confirmado''::text,''aprovado_em_pedido_encerrado''::text,''estorno_sem_registro''::text])))|c:CHECK((vezes>=1))|p:PRIMARYKEY(mp_id)' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: as colunas, a chave ou os CHECKs de pagamentos_sem_registro nao sao os desta migration.';
  END IF;

  v_oid := to_regprocedure('public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text)');
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: anotar_pagamento_sem_registro sumiu.';
  END IF;
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') <> 1 THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: anotar_pagamento_sem_registro ficou com sobrecarga.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
  IF v_hash IS DISTINCT FROM '9c135636094fc222040c4ee806bf4667' THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: corpo vivo de anotar_pagamento_sem_registro (hash %) nao e o desta migration.', COALESCE(v_hash, 'ausente');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_oid AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 'v'
                    AND NOT p.proretset AND NOT p.proisstrict
                    AND pg_get_function_identity_arguments(p.oid) = 'p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text'
                    AND pg_get_function_result(p.oid) = 'text'
                    AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: os atributos de anotar_pagamento_sem_registro mudaram (SECURITY DEFINER, volatilidade, search_path, argumentos, retorno).';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              WHERE p.oid = v_oid AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: anotar_pagamento_sem_registro alcancavel por PUBLIC.';
  END IF;
  IF has_function_privilege('service_role', v_oid, 'EXECUTE') IS DISTINCT FROM true
     OR has_function_privilege('anon', v_oid, 'EXECUTE') IS DISTINCT FROM false
     OR has_function_privilege('authenticated', v_oid, 'EXECUTE') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o EXECUTE de anotar_pagamento_sem_registro esta errado (so service_role).';
  END IF;
  -- O dono da funcao e' quem le/escreve a tabela (SECURITY DEFINER): ou e' dono dela, ou passa a RLS (superusuario / BYPASSRLS).
  SELECT p.proowner INTO v_dono FROM pg_proc p WHERE p.oid = v_oid;
  IF NOT (EXISTS (SELECT 1 FROM pg_roles r WHERE r.oid = v_dono AND (r.rolsuper OR r.rolbypassrls))
          OR v_dono = (SELECT relowner FROM pg_class WHERE oid = v_tab)) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de anotar_pagamento_sem_registro nao passa a RLS de pagamentos_sem_registro.';
  END IF;
  -- has_table_privilege com lista devolve verdadeiro se tiver QUALQUER uma: um a um.
  FOREACH v_privilegio IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
    IF NOT has_table_privilege(v_dono, v_tab, v_privilegio) THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: o dono de anotar_pagamento_sem_registro nao tem % em pagamentos_sem_registro.', v_privilegio;
    END IF;
  END LOOP;

  -- RODA a porta (duas chamadas) num bloco que se desfaz: a 1a e' 'nova', a 2a 'repetida'; o tipo se atualiza, o valor e a origem ficam os da 1a.
  -- A excecao PZ701 desfaz a subtransacao inteira (nenhuma linha de prova fica); qualquer outra excecao sobe e reprova o apply.
  BEGIN
    v_primeira := public.anotar_pagamento_sem_registro('aprovado_sem_pedido', NULL, 'posvoo-20261701000000', 12.50, 'webhook');
    v_segunda := public.anotar_pagamento_sem_registro('aprovado_nao_confirmado', NULL, 'posvoo-20261701000000', NULL, 'varredura');
    SELECT t.tipo, t.valor, t.origem, t.vezes, t.resolvida_em INTO v_linha FROM public.pagamentos_sem_registro t WHERE t.mp_id = 'posvoo-20261701000000';
    IF v_primeira IS DISTINCT FROM 'nova' OR v_segunda IS DISTINCT FROM 'repetida'
       OR v_linha.tipo IS DISTINCT FROM 'aprovado_nao_confirmado' OR v_linha.valor IS DISTINCT FROM 12.50
       OR v_linha.origem IS DISTINCT FROM 'webhook' OR v_linha.vezes IS DISTINCT FROM 2 OR v_linha.resolvida_em IS NOT NULL THEN
      RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: anotar_pagamento_sem_registro nao se comportou (1a=%, 2a=%, linha=%).', v_primeira, v_segunda, v_linha;
    END IF;
    RAISE EXCEPTION 'posvoo_ok_desfaz' USING ERRCODE = 'PZ701';
  EXCEPTION WHEN SQLSTATE 'PZ701' THEN
    NULL;
  END;
END $posvoo_20261701000000$;

NOTIFY pgrst, 'reload schema';
