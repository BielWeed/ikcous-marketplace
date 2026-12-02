-- ============================================================================
-- Migration 20261702000000 — o cupom secreto tem limite de tentativas
-- (caça de segurança de 02/12/2026, achado 2; dinheiro: cupom é desconto)
-- ============================================================================
--
-- 1. O QUE ESTA MIGRATION CORRIGE
--
-- O cupom de alcance 'codigo' (o padrão) não aparece na vitrine: o segredo é o
-- próprio código. A função que o checkout usa para conferir o cupom,
-- public.validate_coupon_secure_v2(text, numeric), é executável pelo visitante
-- sem conta e não tinha limite nenhum de tentativas. Um laço com uma lista de
-- palavras descobria os códigos, e a resposta ainda ajudava: "inválido",
-- "expirou" e "atingiu o limite de uso" eram frases diferentes, então até o
-- código vencido ou esgotado era confirmado como existente.
--
-- 2. O QUE MUDA (só o banco; nenhum arquivo do app muda)
--
--   a. Tabela NOVA public.cupom_tentativas_contadores (chave, janela, n): um
--      balde por janela FIXA de 10 minutos e por chave. RLS ligada, nenhum
--      privilégio para PUBLIC, anon nem authenticated (só as funções abaixo, que
--      rodam como dono, a leem e escrevem).
--   b. public.cupom_secreto_reservar_tentativa(uuid) (NOVA, só o servidor
--      executa): conta UMA tentativa e diz se ainda cabe. A conta é atômica
--      (INSERT ... ON CONFLICT DO UPDATE na linha do balde, que enfileira as
--      chamadas simultâneas), então 100 chamadas ao mesmo tempo não furam o teto.
--   c. public.cupom_secreto_devolver_tentativa(uuid) (NOVA, só o servidor
--      executa): desfaz a conta de uma tentativa que ACERTOU. Só a tentativa que
--      erra no escuro fica gastando o teto; cliente de verdade, que acerta o
--      código, nunca gasta nada.
--   d. validate_coupon_secure_v2 (CREATE OR REPLACE, mesma assinatura, mesmos
--      atributos, mesma ACL): o corpo vigente da 20261405800000 com DUAS
--      mudanças, e o cálculo do desconto intocado.
--        (i)  QUEM CONTA. O que é "secreto para quem chama": código que não
--             existe (ou está desligado), cupom 'codigo' e cupom 'exclusivo' de
--             outra conta. Só essas tentativas passam pelo teto. O cupom da
--             vitrine (público) e o exclusivo da PRÓPRIA conta nunca contam e
--             nunca são travados: a cliente que VÊ o cupom na tela precisa
--             saber por que ele não vale, e ninguém descobre nada adivinhando
--             um código que já está exposto.
--        (ii) A MESMA FRASE. Para o cupom 'codigo', "não existe", "vencido" e
--             "esgotado" respondem todos "Cupom inválido ou expirado." (a frase
--             que o app já usa para "não existe", inclusive no ramo que tenta
--             a outra grafia do código). Cupom da vitrine e exclusivo da própria
--             conta mantêm as frases de antes ("Este cupom expirou.", "Cupom
--             atingiu o limite de uso.").
--        Uma exceção, de propósito: o cupom 'codigo' ESGOTADO continua dizendo
--        "Cupom atingiu o limite de uso." quando quem pergunta está logada e já
--        fez um pedido COM esse cupom. Quem já usou o código já o conhece (nada
--        a esconder dela), e é essa frase que faz o app perguntar se a vaga está
--        presa num pedido cancelado da própria cliente
--        (vaga_do_cupom_presa, 20261205000000). Sem a exceção essa ajuda sumia.
--   e. Acima do teto, a resposta é {is_valid:false, error_message: "Muitas
--      tentativas de cupom. Aguarde alguns minutos e tente de novo."}, a MESMA
--      para código que existe e que não existe: o bloqueio vem ANTES de olhar a
--      resposta, senão ele próprio viraria a confirmação.
--
-- 3. OS NÚMEROS (constantes no topo da função (b), um lugar só)
--
--   por conta logada, tentativas erradas ..... 10 em 10 min (auth.uid(), vem do
--                                              JWT: ninguém finge ser outra conta)
--   da loja inteira, tentativas erradas ...... 60 em 10 min (todos os que chamam)
--   Por que 10 e 60: quem digita errado o cupom 'codigo' faz 1 a 3 tentativas
--   (o app ainda tenta uma segunda grafia, o que conta 2); 10 em 10 min são
--   três a cinco pessoas inteiras errando de seguida e 60 na loja é a conta de
--   uma loja grande num dia de promoção com folga. Um laço de adivinhação a
--   toda velocidade bate nos 60 em segundos e passa a conseguir, no máximo,
--   360 tentativas por hora (8.640 por dia) em vez de milhares por segundo.
--   Para mudar os números, uma migration nova que troque só a função (b).
--
-- 4. A LIMITAÇÃO QUE FICA (dita em voz alta)
--
-- O Postgres do Supabase não recebe um IP confiável de quem chama: o cabeçalho
-- X-Forwarded-For é escrito pelo próprio cliente (relatos da comunidade
-- confirmam que o valor falso volta para dentro da função), e nenhuma
-- migration da casa o usa como chave. Por isso, para quem chama SEM conta, a
-- única chave honesta é a da LOJA: um contador só, com teto folgado. O custo:
-- quem quiser atrapalhar pode gastar os 60 da loja (uma tentativa errada a
-- cada 10 s o mantém travado) e, enquanto isso, o cupom 'codigo' digitado à mão
-- por QUALQUER cliente recebe a frase de "muitas tentativas". O que NÃO trava:
-- cupom da vitrine, cupom exclusivo da própria conta, o pedido (a criação do
-- pedido tem a própria conferência de cupom e não passa por este teto) e o
-- resto da loja. Quem tem conta ganha a chave própria (10 por conta), o que
-- impede UMA conta de esgotar a cota da loja sozinha. Um limite por origem de
-- verdade pede o IP real, que só uma edge function na frente do banco pode
-- dar; isso é decisão de arquitetura e fica fora desta migration.
--
-- 5. DADOS EXISTENTES
--
-- Nenhuma linha existente é lida para decidir nem reescrita ao aplicar: nenhum
-- cupom, pedido, cliente ou contador de outra tabela é tocado. O contador nasce
-- vazio (as tentativas de antes do apply não contam). Cupom ativo continua
-- valendo igual; só a frase da recusa do cupom 'codigo' esgotado/vencido muda.
--
-- 6. PRÉ-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se o corpo vivo de validate_coupon_secure_v2 (md5 de
-- replace(prosrc, E'\r', '')) não for o da 20261405800000 nem o desta, se os
-- atributos ou a ACL (anon e authenticated executam, PUBLIC não) forem outros,
-- se faltar o que o corpo lê (coupons.alcance, cupom_clientes, store_config,
-- marketplace_orders.coupon_id), se a tabela do contador existir com outra
-- forma ou se uma das duas funções novas já existir com outro corpo.
--
-- 7. IDEMPOTÊNCIA E TRANSAÇÃO
--
-- CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION, REVOKE e GRANT:
-- reaplicar deixa o mesmo estado. Sem BEGIN/COMMIT de nível superior (regra da
-- casa): quem abre a transação é o aplicador; o pré-voo, os corpos e o pós-voo
-- caem juntos ou não caem. As funções novas nascem ANTES da validação que as
-- chama. O pós-voo confere o corpo, a fotografia do catálogo (a função tem o
-- mesmo OID, os mesmos atributos e a mesma ACL de antes) e as permissões.
--
-- 8. ORDEM E ROLLBACK
--
-- Banco primeiro ou depois do site: o app não muda e a assinatura é a mesma.
-- O app mostra a frase nova de "muitas tentativas" no mesmo lugar em que já
-- mostra qualquer recusa de cupom. ROLLBACK MANUAL:
-- rollback-manual-20261702000000_o_cupom_secreto_tem_limite_de_tentativas.sql
-- devolve o corpo da 20261405800000 byte a byte e tira as duas funções novas; a
-- tabela do contador fica (inerte). Quem a apaga é o
-- rollback-manual-destrutivo-20261702000000_o_cupom_secreto_tem_limite_de_tentativas.sql,
-- só com o dono. Fichas 253a/253b (só catálogo).
--
-- PROVA VIVA: tests/banco/o-cupom-secreto-tem-limite-de-tentativas-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261702$
DECLARE
  v_hash text;
  v_foto jsonb;
  v_forma text;
  r record;
BEGIN
  -- (1) A validação: uma só, com o corpo vigente (ou o desta), atributos e ACL conhecidos.
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc'
    INTO v_hash, v_foto
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.oid = to_regprocedure('public.validate_coupon_secure_v2(text,numeric)')
     AND (SELECT count(*) FROM pg_catalog.pg_proc q
           WHERE q.pronamespace = 'public'::regnamespace
             AND q.proname = 'validate_coupon_secure_v2') = 1
     AND p.prokind = 'f'
     AND p.prosecdef
     AND p.provolatile = 'v'
     AND NOT p.proisstrict
     AND NOT p.proretset
     AND l.lanname = 'plpgsql'
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND pg_get_function_arguments(p.oid) = 'p_code text, p_subtotal numeric'
     AND p.prorettype = 'jsonb'::regtype
     AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (
       SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
     );
  IF v_hash IS NULL OR v_hash NOT IN ('98ccd81ae2e6440dd0c5378910736d0b', '9b04d9adc385f197b58269411a9db345') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo, atributos ou ACL de validate_coupon_secure_v2 divergentes (hash %).',
      COALESCE(v_hash, 'ausente ou incompatível');
  END IF;
  PERFORM set_config('ikcous.foto_20261702000000', v_foto::text, true);

  -- (2) O que o corpo novo lê precisa existir como a 20261208000000 deixou.
  IF to_regclass('public.cupom_clientes') IS NULL
     OR to_regclass('public.store_config') IS NULL
     OR to_regclass('public.coupons') IS NULL
     OR to_regclass('public.marketplace_orders') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam cupom_clientes, store_config, coupons ou marketplace_orders.';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('public.coupons', 'alcance'),
    ('public.coupons', 'id'),
    ('public.coupons', 'code'),
    ('public.marketplace_orders', 'coupon_id'),
    ('public.marketplace_orders', 'user_id'),
    ('public.cupom_clientes', 'coupon_id'),
    ('public.cupom_clientes', 'user_id')
  ) AS c(tabela, coluna)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a
                    WHERE a.attrelid = to_regclass(r.tabela) AND a.attname = r.coluna
                      AND a.attnum > 0 AND NOT a.attisdropped) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta a coluna %.%.', r.tabela, r.coluna;
    END IF;
  END LOOP;

  -- (3) A tabela do contador: ausente, ou EXATAMENTE como esta migration a cria.
  IF to_regclass('public.cupom_tentativas_contadores') IS NOT NULL THEN
    SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text,
                      ',' ORDER BY a.attnum)
      INTO v_forma
      FROM pg_catalog.pg_attribute a
     WHERE a.attrelid = 'public.cupom_tentativas_contadores'::regclass
       AND a.attnum > 0 AND NOT a.attisdropped;
    IF v_forma IS DISTINCT FROM 'chave:text:true,janela:timestamp with time zone:true,n:integer:true' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.cupom_tentativas_contadores existe com outra forma (%).', v_forma;
    END IF;
  END IF;

  -- (4) As duas funções novas: ausentes, ou já com o corpo desta migration (reaplicar).
  FOR r IN SELECT * FROM (VALUES
    ('public.cupom_secreto_reservar_tentativa(uuid)', 'd3ef68cce49f31fbc50fa8b31c15e806'),
    ('public.cupom_secreto_devolver_tentativa(uuid)', 'bc3dc8ed9eebf0ed903dbacfe2188140')
  ) AS nova(assinatura, hash_novo)
  LOOP
    SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash
      FROM pg_catalog.pg_proc p
     WHERE p.oid = to_regprocedure(r.assinatura);
    IF v_hash IS NOT NULL AND v_hash <> r.hash_novo THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % já existe com outro corpo (%).', r.assinatura, v_hash;
    END IF;
  END LOOP;
END $preflight_20261702$;

-- a. O contador: um balde por janela fixa de 10 minutos e por chave. A chave é
-- 'loja' (todos os que chamam) ou 'conta:<uuid>' (a conta logada); nunca guarda
-- código de cupom, e-mail nem IP.
CREATE TABLE IF NOT EXISTS public.cupom_tentativas_contadores (
    chave text NOT NULL,
    janela timestamptz NOT NULL,
    n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
    PRIMARY KEY (chave, janela)
);

CREATE INDEX IF NOT EXISTS idx_cupom_tentativas_contadores_janela
    ON public.cupom_tentativas_contadores (janela);

COMMENT ON TABLE public.cupom_tentativas_contadores IS
'Tentativas erradas de cupom secreto (alcance codigo, codigo inexistente, exclusivo de outra conta), um balde por janela fixa de 10 min e por chave (loja, conta:<uuid>) (migration 20261702000000). Nao guarda codigo, e-mail nem IP. So as funcoes do servidor leem e escrevem; limpeza de baldes com mais de 1 h a cada tentativa.';

ALTER TABLE public.cupom_tentativas_contadores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.cupom_tentativas_contadores FROM PUBLIC;
REVOKE ALL ON TABLE public.cupom_tentativas_contadores FROM anon;
REVOKE ALL ON TABLE public.cupom_tentativas_contadores FROM authenticated;

-- b. Conta UMA tentativa e diz se ainda cabe (true) ou se o teto estourou (false).
CREATE OR REPLACE FUNCTION public.cupom_secreto_reservar_tentativa(p_uid uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $reservar$
DECLARE
    -- Os numeros do teto (janela FIXA de 10 minutos; ajuste aqui, um lugar so).
    -- Por conta logada: 10 erros em 10 min. Da loja inteira: 60 erros em 10 min.
    -- A janela e' fixa: no limite da fronteira cabem ate 2x o teto em segundos
    -- seguidos, o que nao muda a ordem de grandeza (e' mais simples e mais
    -- barato que somar baldes).
    v_teto_por_conta CONSTANT integer := 10;
    v_teto_da_loja CONSTANT integer := 60;
    v_janela timestamptz := date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00');
    v_n integer;
BEGIN
    -- Limpeza barata: balde com mais de 1 h nao serve para conta nenhuma.
    DELETE FROM public.cupom_tentativas_contadores WHERE janela < v_janela - INTERVAL '1 hour';

    -- A conta primeiro: quem estoura o proprio teto nao gasta a cota da loja.
    -- Ordem fixa (conta, depois loja) em toda chamada: sem deadlock entre elas.
    IF p_uid IS NOT NULL THEN
        INSERT INTO public.cupom_tentativas_contadores AS c (chave, janela, n)
        VALUES ('conta:' || p_uid::text, v_janela, 1)
        ON CONFLICT (chave, janela) DO UPDATE SET n = c.n + 1
        RETURNING c.n INTO v_n;
        IF v_n > v_teto_por_conta THEN
            RETURN false;
        END IF;
    END IF;

    -- Atomico: duas chamadas ao mesmo tempo no mesmo balde se enfileiram na
    -- linha, e a segunda soma em cima do valor que a primeira gravou.
    INSERT INTO public.cupom_tentativas_contadores AS c (chave, janela, n)
    VALUES ('loja', v_janela, 1)
    ON CONFLICT (chave, janela) DO UPDATE SET n = c.n + 1
    RETURNING c.n INTO v_n;

    RETURN v_n <= v_teto_da_loja;
END;
$reservar$;

COMMENT ON FUNCTION public.cupom_secreto_reservar_tentativa(uuid) IS
'Conta uma tentativa de cupom secreto no balde da loja e no da conta (janela fixa de 10 min). true = ainda cabe; false = teto estourado (10 por conta, 60 na loja). Chamada so por validate_coupon_secure_v2 (migration 20261702000000). So o servidor executa.';

-- c. Desfaz a conta de uma tentativa que ACERTOU (cliente de verdade nao gasta o teto).
CREATE OR REPLACE FUNCTION public.cupom_secreto_devolver_tentativa(p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $devolver$
DECLARE
    -- now() e' o inicio da transacao: a mesma janela da reserva feita na mesma chamada.
    v_janela timestamptz := date_bin(INTERVAL '10 minutes', now(), TIMESTAMPTZ '2000-01-01 00:00:00+00');
BEGIN
    UPDATE public.cupom_tentativas_contadores c
       SET n = c.n - 1
     WHERE c.janela = v_janela
       AND c.n > 0
       AND (c.chave = 'loja' OR (p_uid IS NOT NULL AND c.chave = 'conta:' || p_uid::text));
END;
$devolver$;

COMMENT ON FUNCTION public.cupom_secreto_devolver_tentativa(uuid) IS
'Tira a tentativa que acertou do balde da loja e do da conta, na mesma janela da reserva. Chamada so por validate_coupon_secure_v2 (migration 20261702000000). So o servidor executa.';

REVOKE EXECUTE ON FUNCTION public.cupom_secreto_reservar_tentativa(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cupom_secreto_reservar_tentativa(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cupom_secreto_reservar_tentativa(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cupom_secreto_reservar_tentativa(uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public.cupom_secreto_devolver_tentativa(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.cupom_secreto_devolver_tentativa(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.cupom_secreto_devolver_tentativa(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.cupom_secreto_devolver_tentativa(uuid) TO service_role;

-- d. A validacao: corpo vigente da 20261405800000, com o teto e a frase unica.
-- Preserve os espaços finais herdados no corpo: fazem parte do hash.
CREATE OR REPLACE FUNCTION public.validate_coupon_secure_v2(p_code text, p_subtotal numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
    v_coupon RECORD;
    v_discount NUMERIC := 0;
    v_is_valid BOOLEAN := FALSE;
    v_error TEXT := '';
    v_uid uuid := auth.uid();
    -- CUPOM SECRETO: o que e' segredo para QUEM CHAMA.
    -- v_inexistente = nao existe (ou desligado) ou e' exclusivo de outra conta;
    -- v_secreto = isso OU o cupom de alcance 'codigo' (o segredo e' o codigo).
    -- So o secreto passa pelo teto de tentativas e perde as frases que
    -- confirmam que o codigo existe. Vitrine e exclusivo da propria conta ficam
    -- como sempre foram.
    v_inexistente boolean;
    v_secreto boolean;
    v_errou_no_escuro boolean := FALSE;
BEGIN
    -- CUPONS DESLIGADOS (issue #645, decisao do dono em 08/10/2026): com a
    -- chave store_config.enable_coupons em FALSO a validacao recusa antes de
    -- olhar o cupom -- nenhum codigo vale, nem o de quem aplicou antes de o
    -- lojista desligar. So `IS FALSE` recusa: linha ausente ou NULL = default
    -- da coluna (true), o cupom continua valendo como sempre.
    IF EXISTS (SELECT 1 FROM public.store_config WHERE id = 1 AND enable_coupons IS FALSE) THEN
        RETURN jsonb_build_object(
            'is_valid', FALSE,
            'discount_value', 0,
            'error_message', 'Os cupons estão desativados nesta loja.'
        );
    END IF;

    -- Fix: Standardize case-insensitive matching
    SELECT * INTO v_coupon FROM public.coupons
    WHERE UPPER(code) = UPPER(p_code) AND active = true;

    -- CUPOM EXCLUSIVO (20261208000000): o exclusivo de OUTRA conta (ou de quem nao
    -- tem conta) responde exatamente como "nao existe", ANTES de qualquer outro
    -- motivo -- nem "expirou" nem "faltam R$" revelam que o codigo existe para outra
    -- pessoa. Exclusivo com a lista vazia vale para ninguem (falha fechada).
    v_inexistente := v_coupon.id IS NULL
       OR (v_coupon.alcance = 'exclusivo' AND (
             v_uid IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM public.cupom_clientes cc
                WHERE cc.coupon_id = v_coupon.id AND cc.user_id = v_uid
             )
          ));
    v_secreto := v_inexistente OR COALESCE(v_coupon.alcance = 'codigo', FALSE);

    -- TETO DE TENTATIVAS: ANTES de olhar a resposta, senao o
    -- proprio bloqueio confirmaria que o codigo existe. Acima do teto, a mesma
    -- frase para quem acertaria e para quem erraria.
    IF v_secreto THEN
        IF NOT public.cupom_secreto_reservar_tentativa(v_uid) THEN
            RETURN jsonb_build_object(
                'is_valid', FALSE,
                'discount_value', 0,
                'error_message', 'Muitas tentativas de cupom. Aguarde alguns minutos e tente de novo.'
            );
        END IF;
    END IF;

    IF v_inexistente THEN
        v_error := 'Cupom inválido ou expirado.';
        v_errou_no_escuro := TRUE;
    ELSIF v_coupon.valid_until IS NOT NULL AND v_coupon.valid_until <= NOW() THEN
        IF v_coupon.alcance = 'codigo' THEN
            -- Mesma frase de "nao existe": vencido nao confirma que o codigo existe.
            v_error := 'Cupom inválido ou expirado.';
            v_errou_no_escuro := TRUE;
        ELSE
            v_error := 'Este cupom expirou.';
        END IF;
    ELSIF (v_coupon.usage_limit IS NOT NULL AND v_coupon.usage_limit > 0) AND v_coupon.usage_count >= v_coupon.usage_limit THEN
        IF v_coupon.alcance = 'codigo'
           AND NOT (v_uid IS NOT NULL AND EXISTS (
                 SELECT 1 FROM public.marketplace_orders o
                  WHERE o.user_id = v_uid AND o.coupon_id = v_coupon.id
               )) THEN
            -- Esgotado nao confirma que o codigo existe. Quem ja fez pedido com
            -- ele (logada) conhece o codigo e segue com a frase do limite, que
            -- e' a que faz o app perguntar pela vaga presa (20261205000000).
            v_error := 'Cupom inválido ou expirado.';
            v_errou_no_escuro := TRUE;
        ELSE
            v_error := 'Cupom atingiu o limite de uso.';
        END IF;
    ELSIF v_coupon.min_purchase IS NOT NULL AND p_subtotal < v_coupon.min_purchase THEN
        v_error := 'Faltam R$ '
          || translate(to_char(v_coupon.min_purchase - p_subtotal, 'FM999999999990.00'), '.', ',')
          || ' em produtos para usar este cupom (mínimo de R$ '
          || translate(to_char(v_coupon.min_purchase, 'FM999999999990.00'), '.', ',')
          || ').';
    ELSE
        v_is_valid := TRUE;
        IF v_coupon.type = 'percentage' THEN
            v_discount := round((p_subtotal * v_coupon.value) / 100, 2);
        ELSE
            v_discount := v_coupon.value;
        END IF;

        -- Cap discount at subtotal
        IF v_discount > p_subtotal THEN v_discount := p_subtotal; END IF;
        IF v_discount <= 0 THEN
            v_is_valid := FALSE;
            v_discount := 0;
            v_error := 'Este cupom não dá desconto em uma compra deste valor.';
        END IF;
    END IF;

    -- Quem ACERTOU o codigo (valido, faltou minimo, sem desconto, limite de quem
    -- ja usou) nao gasta o teto: so o erro no escuro fica contado.
    IF v_secreto AND NOT v_errou_no_escuro THEN
        PERFORM public.cupom_secreto_devolver_tentativa(v_uid);
    END IF;

    RETURN jsonb_build_object(
        'is_valid', v_is_valid,
        'discount_value', v_discount,
        'error_message', v_error
    );
END;
$$;

DO $posvoo_20261702$
DECLARE
  r record;
  v_hash text;
  v_foto jsonb;
  v_marca constant text := 'v_secreto';
  v_src text;
BEGIN
  -- A validacao: corpo novo e o MESMO contrato (OID, atributos, dono, ACL) de antes.
  SELECT md5(replace(p.prosrc, E'\r', '')), to_jsonb(p) - 'prosrc', p.prosrc
    INTO v_hash, v_foto, v_src
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.oid = to_regprocedure('public.validate_coupon_secure_v2(text,numeric)')
     AND (SELECT count(*) FROM pg_catalog.pg_proc q
           WHERE q.pronamespace = 'public'::regnamespace
             AND q.proname = 'validate_coupon_secure_v2') = 1
     AND p.prokind = 'f'
     AND p.prosecdef
     AND p.provolatile = 'v'
     AND NOT p.proisstrict
     AND NOT p.proretset
     AND l.lanname = 'plpgsql'
     AND p.proconfig = ARRAY['search_path=public']::text[]
     AND pg_get_function_arguments(p.oid) = 'p_code text, p_subtotal numeric'
     AND p.prorettype = 'jsonb'::regtype
     AND has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (
       SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
     );
  IF v_hash IS DISTINCT FROM '9b04d9adc385f197b58269411a9db345'
     OR (length(v_src) - length(replace(v_src, v_marca, ''))) / length(v_marca) < 1
     OR v_foto IS DISTINCT FROM NULLIF(current_setting('ikcous.foto_20261702000000', true), '')::jsonb THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: corpo, identidade, atributos ou ACL de validate_coupon_secure_v2 divergentes.';
  END IF;

  -- As duas funcoes novas: corpo, atributos e ACL (so o service_role executa).
  FOR r IN SELECT * FROM (VALUES
    ('public.cupom_secreto_reservar_tentativa(uuid)', 'd3ef68cce49f31fbc50fa8b31c15e806', 'boolean'),
    ('public.cupom_secreto_devolver_tentativa(uuid)', 'bc3dc8ed9eebf0ed903dbacfe2188140', 'void')
  ) AS nova(assinatura, hash, retorno)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
       WHERE p.oid = to_regprocedure(r.assinatura)
         AND md5(replace(p.prosrc, E'\r', '')) = r.hash
         AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
         AND p.provolatile = 'v' AND NOT p.proisstrict AND NOT p.proretset AND p.prokind = 'f'
         AND l.lanname = 'plpgsql' AND pg_get_function_result(p.oid) = r.retorno
         AND pg_get_function_arguments(p.oid) = 'p_uid uuid'
         AND has_function_privilege('service_role', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
    ) THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: % nao ficou com o corpo, os atributos e o EXECUTE esperados.', r.assinatura;
    END IF;
  END LOOP;

  -- A tabela: RLS ligada e nenhum privilegio para PUBLIC, anon nem authenticated.
  IF NOT (SELECT relrowsecurity FROM pg_catalog.pg_class WHERE oid = 'public.cupom_tentativas_contadores'::regclass) THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: RLS desligada em cupom_tentativas_contadores.';
  END IF;
  IF has_table_privilege('anon', 'public.cupom_tentativas_contadores', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR has_table_privilege('authenticated', 'public.cupom_tentativas_contadores', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_class c
                  CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
                 WHERE c.oid = 'public.cupom_tentativas_contadores'::regclass AND a.grantee = 0) THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: PUBLIC, anon ou authenticated tem privilegio em cupom_tentativas_contadores.';
  END IF;
  IF to_regclass('public.idx_cupom_tentativas_contadores_janela') IS NULL THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: falta o indice da janela.';
  END IF;
END $posvoo_20261702$;

NOTIFY pgrst, 'reload schema';
