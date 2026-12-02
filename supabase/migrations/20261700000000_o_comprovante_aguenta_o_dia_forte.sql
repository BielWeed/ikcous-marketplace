-- ============================================================================
-- Migration 20261700000000 — o comprovante por e-mail aguenta o dia forte
-- ============================================================================
--
-- 1. O QUE ESTA MIGRATION CORRIGE
--
-- O comprovante por e-mail de pedido NÃO pago (pagamento na entrega, retirada,
-- balcão, visitante) tinha o teto de 40 por loja a cada 24 h. Depois do 40º
-- comprovante do dia (o do pedido PAGO também gasta uma vaga desse número,
-- mesmo sem nunca ser recusado), o comprovante do pedido não pago seguinte
-- ficava sem e-mail: a cliente lia "a loja atingiu o limite de e-mails de
-- hoje" e a lojista não sabia de nada (só ia para o log da função). O 40 nasceu
-- de uma cota "desconhecida, pode ser ~100 por dia" que ninguém mediu.
--
-- O limite de verdade é o do Gmail da loja (a conta que a lojista cadastrou no
-- painel): até 500 mensagens por dia, janela de 24 h que anda, somando todo uso
-- da conta (Google, conferido em 02/12/2026):
--   https://developers.google.com/workspace/gmail/imap/imap-smtp
--   https://support.google.com/mail/answer/22839
-- (Workspace pago: 2.000; https://knowledge.workspace.google.com/admin/gmail/
-- gmail-sending-limits-in-google-workspace, atualizada em 10/11/2026.)
--
-- 2. O QUE MUDA (só no banco; nenhuma edge function precisa estar no ar antes)
--
--   a. `teto_diario_do_comprovante_na_loja()` (função NOVA, só leitura): o
--      ÚNICO lugar do número, com o comentário de onde ele vem. Devolve 150.
--   b. `reivindicar_email_de_confirmacao` e `reivindicar_comprovante_da_visitante`
--      (CREATE OR REPLACE, corpo da 20261672000000): a constante do teto da loja
--      deixa de ser `40` escrito nas duas e passa a ser o que a função (a)
--      devolve. Mais nada muda: assinatura, atributos, EXECUTE, o teto de 10 por
--      destinatário, o pedido pago que fura o teto e só conta, o IKE01.
--   c. `o_teto_do_comprovante_da_loja_foi_atingido()` (função NOVA, só leitura):
--      diz se a soma das últimas 24 h do contador `comprovante:loja` já bateu o
--      teto. A edge `send-order-confirmation` pergunta isto DEPOIS de um
--      comprovante recusado, para só avisar a lojista quando o motivo é o teto
--      da loja (e não o teto de 10 do e-mail daquela cliente).
--
-- 3. OS NÚMEROS (janela de 24 h que anda)
--
--   comprovante, da loja inteira, pedido não pago ... 150  (era 40)
--   código de acompanhar pedido, da loja inteira .... 40   (não muda)
--   por destinatário (código + comprovante) ......... 10   (não muda)
--   Por que 150: 150 + 40 = 190, 38% dos 500 do Gmail. Os outros 310 ficam para
--   o que NÃO tem teto: o comprovante de pedido PAGO (conta mas nunca é
--   recusado), o e-mail de cadastro e de recuperação de senha, o aviso de
--   cancelamento de 72 h e o uso manual que a lojista fizer da conta. 150 é
--   uma folga, não uma previsão: ninguém mediu quantos comprovantes por dia uma
--   loja real manda (o contador `email_da_loja_contadores` de cada loja
--   responde isso). Um relato isolado (SMTP2GO,
--   nov/2026, conta nova bloqueada perto de 100 por SMTP) não confirma o limite
--   do Google e a página oficial do próprio Google diz 500 por SMTP; se algum
--   dia uma loja real bater 5.4.5 antes disso, baixar é trocar UM número (a).
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha é lida nem reescrita. Os contadores (`email_da_loja_contadores`)
-- ficam como estão: o que a loja já gastou nas últimas 24 h continua contando,
-- agora contra 150. Pedido que foi recusado ANTES do apply continua sem
-- e-mail e sem marca (`confirmation_email_sent_at` nulo): a lojista pode
-- reenviar pela ficha do pedido, e a visitante pode tentar de novo na tela.
--
-- 5. PRÉ-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo (md5 de `replace(prosrc, E'\r', '')`) de cada RPC não
-- for o da 20261672000000 nem o desta migration, se os atributos ou o EXECUTE
-- delas não forem os conhecidos, se a tabela dos contadores ou a
-- `reservar_vaga_de_email` não existirem como na 20261217000000, ou se uma das
-- duas funções novas já existir com outro corpo.
--
-- 6. IDEMPOTÊNCIA E TRANSAÇÃO
--
-- `CREATE OR REPLACE FUNCTION`, GRANT e REVOKE: reaplicar deixa o mesmo estado.
-- Sem BEGIN/COMMIT de nível superior (regra da casa): quem abre a transação é o
-- aplicador; o pré-voo, os corpos e a conferência final caem juntos ou não
-- caem. As funções novas nascem ANTES das RPCs que as chamam.
--
-- 7. ORDEM E ROLLBACK
--
-- Banco antes da edge (a edge nova pergunta a função (c); sem ela, a edge só
-- não avisa a lojista e o comprovante segue). Site velho funciona com a
-- migration nova: as RPCs têm a mesma assinatura e a mesma resposta.
-- ROLLBACK MANUAL: rollback-manual-20261700000000_o_comprovante_aguenta_o_dia_forte.sql
-- devolve os dois corpos da 20261672000000 byte a byte e depois tira as duas
-- funções novas. Fichas 251a/251b (só catálogo).
--
-- PROVA VIVA: tests/banco/o-comprovante-aguenta-o-dia-forte-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261700000000$
DECLARE
  r record;
  v_hash text;
  v_atributos jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', '24763229a7c050b33f8728ab96a56132', '12bfa64191112bb162471e4f00a980aa'),
    ('reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', '4a5dce466475568c912d11a9a1af39a8', 'beaa9cec97f28ca863f00d6618230755')
  ) AS esperado(nome, assinatura, hash_anterior, hash_novo)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NULL OR v_hash NOT IN (r.hash_anterior, r.hash_novo) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem corpo inesperado (%).', r.assinatura, coalesce(v_hash, 'ausente');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
       WHERE p.oid = to_regprocedure(r.assinatura)
         AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
         AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset AND p.prokind = 'f'
         AND l.lanname = 'plpgsql' AND p.prorettype = 'boolean'::regtype
         AND pg_get_function_arguments(p.oid) = 'p_order_id uuid'
         AND (SELECT count(*) FROM pg_catalog.pg_proc q
               WHERE q.pronamespace = 'public'::regnamespace AND q.proname = r.nome) = 1
         AND has_function_privilege('service_role', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem assinatura, atributos ou EXECUTE inesperado.', r.assinatura;
    END IF;

    PERFORM set_config('ikcous.teto1700_' || r.nome, v_atributos::text, true);
  END LOOP;

  -- O que as RPCs usam tem de existir como a 20261217000000 deixou.
  IF to_regclass('public.email_da_loja_contadores') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.email_da_loja_contadores nao existe.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash
    FROM pg_catalog.pg_proc p
   WHERE p.oid = to_regprocedure('public.reservar_vaga_de_email(text,integer)');
  IF v_hash IS DISTINCT FROM '373815e668edf9480d2dce94fb59d467' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.reservar_vaga_de_email(text,integer) tem corpo inesperado (%).', coalesce(v_hash, 'ausente');
  END IF;

  -- As duas funcoes novas: ausentes, ou ja com o corpo desta migration (reaplicar).
  FOR r IN SELECT * FROM (VALUES
    ('public.teto_diario_do_comprovante_na_loja()', 'ae0e9cee38127e31dbaf4d166e7a202b'),
    ('public.o_teto_do_comprovante_da_loja_foi_atingido()', '11e463e72b5b2a314a2d301edab7a0ca')
  ) AS nova(assinatura, hash_novo)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NOT NULL AND v_hash <> r.hash_novo THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % ja existe com outro corpo (%).', r.assinatura, v_hash;
    END IF;
  END LOOP;
END $preflight_20261700000000$;

-- a. O numero do teto, num lugar so.
CREATE OR REPLACE FUNCTION public.teto_diario_do_comprovante_na_loja()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $teto$
DECLARE
    -- O LIMITE e' o do Gmail, nao o nosso: a conta de Gmail da loja (a que a
    -- lojista cadastrou no painel) manda ate 500 mensagens por 24 h (janela que
    -- anda), somando TODO uso da conta (Google, 02/12/2026:
    -- developers.google.com/workspace/gmail/imap/imap-smtp e
    -- support.google.com/mail/answer/22839). Passou disso, o Google trava a
    -- conta por ate 24 h e o codigo de login para junto.
    -- Este numero e' so o do comprovante de pedido NAO pago: 150 do comprovante
    -- + 40 do codigo (generate_order_otp_v2) = 190, 38% dos 500. Os outros 310
    -- ficam para o que nao tem teto: o comprovante de pedido PAGO (conta e
    -- nunca e' recusado), o e-mail de cadastro e de recuperacao de senha, o
    -- aviso de cancelamento de 72 h e o uso manual que a lojista fizer da conta.
    -- Era 40 (de uma cota "de ~100" que ninguem mediu): depois do 40o comprovante
    -- do dia (o do pedido pago tambem gasta vaga), o pedido nao pago seguinte
    -- ficava sem e-mail. Subir ou baixar = migration nova que troca SO este numero.
    v_teto_do_comprovante_na_loja CONSTANT integer := 150;
BEGIN
    RETURN v_teto_do_comprovante_na_loja;
END;
$teto$;

COMMENT ON FUNCTION public.teto_diario_do_comprovante_na_loja() IS
'Quantos comprovantes por e-mail (pedido nao pago) a loja manda em 24 h que andam: o UNICO lugar do numero (migration 20261700000000). O limite de verdade e o do Gmail da loja (500 por dia, somando todo uso da conta); o corpo diz a conta. Quem usa: reivindicar_email_de_confirmacao, reivindicar_comprovante_da_visitante e o_teto_do_comprovante_da_loja_foi_atingido. So o servidor executa.';

-- b. As duas RPCs: corpo da 20261672000000, so a constante do teto da loja muda.
CREATE OR REPLACE FUNCTION public.reivindicar_email_de_confirmacao(
    p_order_id uuid
) RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public'
AS $$
DECLARE
    -- Tetos dos comprovantes (janela de 24 h que anda). O da loja nao mora
    -- aqui: e' um numero so, em public.teto_diario_do_comprovante_na_loja()
    -- (de onde vem e por que: la; o limite e' o do Gmail). As duas cotas sao
    -- compartilhadas com o comprovante da visitante, nao com o codigo de
    -- acesso; o pedido PAGO fura este teto e so conta. Subir = migration nova.
    v_teto_por_destinatario CONSTANT integer := 10;
    v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();
    v_reservado boolean;
    v_dados jsonb;
    v_user_id uuid;
    v_pago boolean;
BEGIN
    -- Teto diario (20261217000000), so para pedido que ainda nao foi avisado:
    -- repetir a chamada de um pedido ja reservado nao gasta vaga. Pedido pago
    -- conta mas nunca e' recusado (so a passagem para pago dispara o
    -- comprovante, uma vez). Sem vaga: false, como "ja enviado" -- quem chama
    -- nao envia e o pedido segue normal. Falha do CONTADOR (nao do teto) nao
    -- segura o comprovante: fica so no log do banco.
    SELECT o.customer_data, o.user_id,
           coalesce(o.payment_status, '') IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
      INTO v_dados, v_user_id, v_pago
      FROM public.marketplace_orders o
     WHERE o.id = p_order_id
       AND o.confirmation_email_sent_at IS NULL
       FOR UPDATE;

    IF FOUND THEN
        BEGIN
            IF NOT public.reservar_vaga_de_email(
                'comprovante_dest:' || public.chave_do_destinatario(coalesce(
                    nullif(trim(v_dados ->> 'email'), ''),
                    (SELECT trim(u.email) FROM auth.users u WHERE u.id = v_user_id),
                    ''
                )),
                CASE WHEN v_pago THEN NULL ELSE v_teto_por_destinatario END
            ) THEN
                RAISE EXCEPTION USING ERRCODE = 'IKE01';
            END IF;
            IF NOT public.reservar_vaga_de_email(
                'comprovante:loja',
                CASE WHEN v_pago THEN NULL ELSE v_teto_do_comprovante_na_loja END
            ) THEN
                RAISE EXCEPTION USING ERRCODE = 'IKE01';
            END IF;
        EXCEPTION
            WHEN SQLSTATE 'IKE01' THEN
                -- o bloco desfaz a vaga que ja tinha sido reservada no outro contador
                RAISE LOG 'reivindicar_email_de_confirmacao: teto diario atingido, comprovante nao enviado';
                RETURN false;
            WHEN OTHERS THEN
                RAISE LOG 'reivindicar_email_de_confirmacao: contador indisponivel (%), o comprovante segue', SQLSTATE;
        END;
    END IF;

    UPDATE public.marketplace_orders
       SET confirmation_email_sent_at = NOW()
     WHERE id = p_order_id
       AND confirmation_email_sent_at IS NULL
    RETURNING true INTO v_reservado;

    -- Pedido inexistente e pedido ja reservado devolvem a MESMA resposta, de
    -- proposito: quem chama nao tem o que fazer de diferente nos dois casos, e
    -- distinguir contaria a quem estivesse adivinhando id se o pedido existe.
    RETURN coalesce(v_reservado, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.reivindicar_comprovante_da_visitante(p_order_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public'
AS $reivindicar_visitante$
DECLARE
  -- Os mesmos tetos de reivindicar_email_de_confirmacao, em cotas proprias do comprovante (o da loja e' o numero unico de
  -- public.teto_diario_do_comprovante_na_loja()). Aqui SEM a passagem do pedido pago: o e-mail que a visitante deixou depois
  -- da compra nunca fura o teto.
  v_teto_por_destinatario CONSTANT integer := 10;
  v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();
  v_email text;
  v_reservado boolean;
BEGIN
  SELECT trim(coalesce(o.customer_data ->> 'email', ''))
    INTO v_email
    FROM public.marketplace_orders o
   WHERE o.id = p_order_id
     AND o.user_id IS NULL
     AND o.canal = 'online'
     AND o.confirmation_email_sent_at IS NULL
     FOR UPDATE;

  -- Pedido que nao e' de visitante, ja avisado ou sem e-mail: nada a reservar.
  IF NOT FOUND OR v_email = '' THEN
    RETURN false;
  END IF;

  BEGIN
    IF NOT public.reservar_vaga_de_email(
      'comprovante_dest:' || public.chave_do_destinatario(v_email),
      v_teto_por_destinatario
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'IKE01';
    END IF;
    IF NOT public.reservar_vaga_de_email('comprovante:loja', v_teto_do_comprovante_na_loja) THEN
      RAISE EXCEPTION USING ERRCODE = 'IKE01';
    END IF;
  EXCEPTION
    WHEN SQLSTATE 'IKE01' THEN
      -- o bloco desfaz a vaga que ja tinha sido reservada no outro contador
      RETURN false;
  END;

  UPDATE public.marketplace_orders
     SET confirmation_email_sent_at = now()
   WHERE id = p_order_id
     AND confirmation_email_sent_at IS NULL
  RETURNING true INTO v_reservado;

  RETURN coalesce(v_reservado, false);
END;
$reivindicar_visitante$;

-- c. "O teto da loja foi o motivo?" -- a pergunta que a edge faz depois de um comprovante recusado.
CREATE OR REPLACE FUNCTION public.o_teto_do_comprovante_da_loja_foi_atingido()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $atingido$
DECLARE
    v_hora timestamptz := date_trunc('hour', now());
    v_soma bigint;
BEGIN
    -- A MESMA conta de reservar_vaga_de_email: a soma dos baldes das ultimas 24 h
    -- (o da hora de agora inclusive) do contador SO do comprovante. Pedido pago
    -- conta; por isso a pergunta vale para quem foi recusado e nao para quem passou.
    SELECT coalesce(sum(c.n), 0) INTO v_soma
      FROM public.email_da_loja_contadores c
     WHERE c.chave = 'comprovante:loja'
       AND c.hora > v_hora - INTERVAL '24 hours';

    RETURN v_soma >= public.teto_diario_do_comprovante_na_loja();
END;
$atingido$;

COMMENT ON FUNCTION public.o_teto_do_comprovante_da_loja_foi_atingido() IS
'true quando a soma das ultimas 24 h do contador comprovante:loja ja bateu public.teto_diario_do_comprovante_na_loja() (a mesma conta de reservar_vaga_de_email). So leitura; a edge send-order-confirmation pergunta depois de um comprovante recusado, para avisar a lojista so quando o motivo e o teto da loja (migration 20261700000000). So o servidor executa.';

REVOKE ALL ON FUNCTION public.teto_diario_do_comprovante_na_loja() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.teto_diario_do_comprovante_na_loja() TO service_role;
REVOKE ALL ON FUNCTION public.o_teto_do_comprovante_da_loja_foi_atingido() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.o_teto_do_comprovante_da_loja_foi_atingido() TO service_role;

DO $posvoo_20261700000000$
DECLARE
  r record;
  v_hash text;
  v_atributos jsonb;
BEGIN
  -- As duas RPCs: corpo novo e o MESMO contrato (atributos, dono, ACL) de antes.
  FOR r IN SELECT * FROM (VALUES
    ('reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', '12bfa64191112bb162471e4f00a980aa'),
    ('reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', 'beaa9cec97f28ca863f00d6618230755')
  ) AS esperado(nome, assinatura, hash)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
      INTO v_hash, v_atributos
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS DISTINCT FROM r.hash
       OR v_atributos IS DISTINCT FROM current_setting('ikcous.teto1700_' || r.nome, true)::jsonb THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo esperado e o mesmo contrato.', r.assinatura;
    END IF;
  END LOOP;

  -- As duas funcoes novas: corpo, atributos e ACL (so o service_role executa).
  FOR r IN SELECT * FROM (VALUES
    ('public.teto_diario_do_comprovante_na_loja()', 'ae0e9cee38127e31dbaf4d166e7a202b', 'integer', false),
    ('public.o_teto_do_comprovante_da_loja_foi_atingido()', '11e463e72b5b2a314a2d301edab7a0ca', 'boolean', true)
  ) AS nova(assinatura, hash, retorno, definer)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
       WHERE p.oid = to_regprocedure(r.assinatura)
         AND md5(replace(p.prosrc, E'\r', '')) = r.hash
         AND p.prosecdef = r.definer AND p.proconfig = ARRAY['search_path=public']::text[]
         AND p.provolatile = 's' AND NOT p.proisstrict AND NOT p.proretset AND p.prokind = 'f'
         AND l.lanname = 'plpgsql' AND pg_get_function_result(p.oid) = r.retorno
         AND pg_get_function_arguments(p.oid) = ''
         AND has_function_privilege('service_role', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo, os atributos e o EXECUTE esperados.', r.assinatura;
    END IF;
  END LOOP;

  -- RODA as duas: o numero e a pergunta respondem sem erro (so leitura, nada gravado).
  IF public.teto_diario_do_comprovante_na_loja() IS DISTINCT FROM 150 THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: o teto do comprovante nao e 150.';
  END IF;
  IF public.o_teto_do_comprovante_da_loja_foi_atingido() IS NULL THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: a pergunta do teto atingido nao respondeu.';
  END IF;
END $posvoo_20261700000000$;

NOTIFY pgrst, 'reload schema';
