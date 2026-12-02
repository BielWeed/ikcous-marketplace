-- ============================================================================
-- Migration 20261696000000 — o pedido sem item, com item malformado ou com lista grande demais é recusado
-- (DINHEIRO e DADO DE CLIENTE; ADITIVA: dois CREATE OR REPLACE de função, nenhum dado lido nem reescrito)
-- ============================================================================
--
-- 1. O DEFEITO (caça de 02/12/2026, achado 1; reproduzido num Postgres 17 efêmero, nas duas funções)
--
-- create_marketplace_order_v23 (pagar na entrega ou na retirada) e create_marketplace_order_v24 (pagar pelo app) aceitam p_items = '[]'
-- (e NULL): o laço de itens roda zero vezes, o subtotal é 0, a retirada tem frete 0 e a conferência do total (0 contra 0) passa. Nasce um
-- pedido pending SEM NENHUMA linha em marketplace_order_items: R$ 0,00 na retirada, só o frete (R$ 8,00 no teste) na entrega própria — e,
-- na v24 pagando pelo app, esse pedido de só-frete segue para a cobrança. Quem chama é qualquer um com a chave anon, que é pública.
-- O estrago medido: 10 chamadas vazias de visitante enchem as 10 vagas de "pedido de visitante pendente fora do pagamento online em 72 h"
-- (o 0-quater da 20261394000000), e o visitante de verdade seguinte recebe "Estamos com muitos pedidos aguardando agora" — a loja fecha
-- para quem não tem conta até a lojista cancelar os fantasmas um por um. Quem tem conta nem esse freio tem.
--
-- 1-bis. O SEGUNDO DEFEITO, NA MESMA PORTA (2ª caça de 02/12/2026; mecanismo lido no código, medido no Postgres efêmero)
--
-- (a) NÃO HÁ TETO DE LINHAS em p_items, e o teto de 10 unidades do visitante soma (quantity)::integer ignorando o NULO: 50.000 linhas sem
-- quantity somam 0 e passam. O visitante que paga na entrega/retirada pega o advisory lock GLOBAL pedido_visitante_na_entrega ANTES de
-- olhar o carrinho e o laço de travas tranca a linha do produto escolhido; os dois ficam presos até o statement_timeout, e toda compra de
-- visitante na entrega/retirada da loja (e toda compra daquele produto) espera. Quem chama é qualquer um com a chave anon.
-- (b) quantity NULA passa na validação (NULL <= 0 é NULL) e o total vira 0. O pedido só não nascia por acidente (subtotal NOT NULL, baixa
-- "estoque >= NULL"), com o erro cru do Postgres; se uma dessas duas travas de coluna sumisse um dia, nasceria pedido de R$ 0.
--
-- 2. O QUE MUDA (e o que NÃO muda)
--
-- Nas DUAS funções entram DUAS guardas, uma depois da outra (o passo 0-ter-bis e o 0-ter-ter), logo depois do 0-ter e antes do comentário
-- do 0-quater. A primeira:
--
--     IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN
--         RAISE EXCEPTION 'Quantidade inválida para um dos itens.' USING DETAIL = 'pedido_sem_item: ...';
--     END IF;
--
-- (mais o comentário que a explica). p_items nulo, vazio, json null, objeto, texto, número ou booleano é recusado (P0001) ANTES de ler
-- carrinho, travar linha, escrever, baixar estoque ou usar cupom. A segunda (0-ter-ter, com a MESMA frase e o motivo pedido_item_invalido no
-- DETAIL) recusa, também antes do freio do visitante, do advisory lock e de qualquer trava: p_items com MAIS DE 100 linhas, ou alguma linha
-- que não seja um objeto com product_id (texto) e quantity (NÚMERO JSON inteiro de 1 a 2147483647). Nulo, ausente, texto, booleano,
-- fracionário, zero e negativo caem aqui. UM comportamento muda para chamada feita à mão: quantity em TEXTO ("2"), que o cast antigo
-- aceitava, agora é recusada; o app nunca manda texto (CartItem.quantity é number, o carrinho salvo passa por zod int positivo). O tamanho
-- é conferido ANTES de varrer (leitura do cabeçalho do jsonb), então uma lista de 50.000 linhas não é percorrida. O resto das duas funções
-- é IGUAL letra por letra ao corpo vivo:
--   * create_marketplace_order_v23: o corpo da 20261399997000 (md5 a20220f6946409590654938f96b12a27) -> f80deb8867edcfb4c504759c491bb8e3;
--   * create_marketplace_order_v24: o corpo da 20261399997000 (md5 3e711f7cc9c94894a21024b34d0ed3b4) -> ecbd3b1cd9f120cf28b156572092a129.
-- (md5 de replace(prosrc, E'\r', ''), como as migrations vizinhas.) Assinatura, retorno, SECURITY DEFINER, search_path, VOLATILE, dono,
-- OID e ACL ficam iguais (CREATE OR REPLACE preserva dono e privilégios; nenhum GRANT nem REVOKE aqui). O total, o estoque, o cupom, o
-- frete, a idempotência, o CPF, as travas e as demais mensagens NÃO mudam. Nenhuma tabela, coluna, gatilho ou função nova, nenhum DROP.
--
-- 3. A FRASE (nenhum código novo no app)
--
-- A recusa usa a frase que o app já conhece, 'Quantidade inválida para um dos itens.' (src/lib/recusaDoPedido.ts: reconferir_carrinho, "volte
-- ao carrinho e confira"; tests/front/recusa-do-pedido-ancora-nas-migrations.test.ts a prende nas duas funções). O pedido provadamente não
-- nasceu, e a saída certa é conferir o carrinho. Frase nova cairia em conferir_antes ("Ver meus pedidos") sobre um pedido que não existe, e
-- exigiria mexer no front. O motivo de verdade (pedido_sem_item ou pedido_item_invalido) vai no DETAIL. O app nunca manda lista vazia (o
-- carrinho vazio não finaliza), nem quantidade que não seja número inteiro positivo: estas recusas só aparecem para chamada direta, aba
-- velha ou carrinho que esvaziou no meio.
--
-- 4. DADOS EXISTENTES (decisão: SEM backfill, SEM limpeza)
--
-- Nenhuma linha de marketplace_orders, marketplace_order_items nem de outra tabela é lida, reescrita ou apagada pelo apply. Pedido vazio que
-- já exista (criado enquanto o defeito esteve no ar) CONTINUA lá: apagar ou cancelar pedido de loja é decisão da lojista, não de migration
-- (e pedido sem item pode ter origem legítima que esta migration não conhece). A migration só impede os NOVOS; a contagem de quantos há,
-- por loja, é consulta de leitura à parte (pedido sem nenhuma linha em marketplace_order_items).
--
-- 5. PRÉ-VOO E PÓS-VOO
--
-- Pré-voo (B1_BASELINE_DIVERGENT, antes de qualquer escrita): cada função existe, sem sobrecarga, com corpo (md5 de replace(prosrc, E'\r', ''))
-- que seja UM dos dois conhecidos (o vigente da 20261399997000 ou o desta migration), atributos e ACL de sempre (PUBLIC não; anon,
-- authenticated e service_role sim); fotografa TODOS os atributos de cada função (menos o texto). Corpo desconhecido recusa: nada é escrito.
-- Pós-voo: hash novo nas duas, cada guarda (pedido_sem_item e pedido_item_invalido) exatamente uma vez, atributos idênticos aos da
-- fotografia, ACL. Se algo divergir, a exceção desfaz a migration inteira.
--
-- 6. IDEMPOTÊNCIA E TRANSAÇÃO
--
-- Dois estados de entrada por função: o corpo da 20261399997000 (aplica) ou o desta migration (reaplicar reescreve o MESMO texto: hash, ACL,
-- dono e OID não mudam). Qualquer outro estado ABORTA sem ter escrito nada. Sem BEGIN/COMMIT de nível superior (regra da casa, AGENTS.md):
-- quem abre a transação é o aplicador; o pré-voo, as DUAS trocas de corpo e o pós-voo caem juntos ou não caem. Termina com NOTIFY pgrst.
--
-- 7. ORDEM, LOJAS E ROLLBACK
--
-- DEPOIS da 20261399997000 (o pré-voo recusa corpo anterior). Nenhuma peça de front ou de edge depende desta migration: sem ela, tudo segue
-- como hoje (com o defeito). Valem IKCOUS e Savy; lojas de teste ficam fora. Comportamento: tests/banco/o-pedido-sem-item-e-recusado-viva.cjs.
-- ROLLBACK: rollback-manual-20261696000000_pedido_sem_item_e_recusado.sql devolve os dois corpos vivos
-- byte a byte (md5 a20220f6946409590654938f96b12a27 e 3e711f7cc9c94894a21024b34d0ed3b4); com ele volta o defeito, e os pedidos
-- criados enquanto esta migration esteve no ar não mudam (o rollback não reescreve dado).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261696000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_public boolean;
  v_atributos jsonb := '{}'::jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('create_marketplace_order_v23', 'public.create_marketplace_order_v23(jsonb, numeric, numeric, text, uuid, text, text, text, text, jsonb, text, text, uuid)', 'a20220f6946409590654938f96b12a27', 'f80deb8867edcfb4c504759c491bb8e3'),
    ('create_marketplace_order_v24', 'public.create_marketplace_order_v24(jsonb, numeric, numeric, text, uuid, text, text, text, text, jsonb, text, text, uuid)', '3e711f7cc9c94894a21024b34d0ed3b4', 'ecbd3b1cd9f120cf28b156572092a129')
  ) AS esperado(nome, assinatura, hash_vigente, hash_desta)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % nao existe.', r.assinatura;
    END IF;
    IF (SELECT count(*) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % tem sobrecarga em public — meca a loja e revise antes de seguir.', r.nome;
    END IF;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_vigente AND v_hash IS DISTINCT FROM r.hash_desta THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o vigente (20261399997000) nem o desta migration — aplique as anteriores antes ou capture o corpo vivo e revise.', r.nome, COALESCE(v_hash, 'ausente');
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
          WHERE p.oid = v_oid
            AND l.lanname = 'plpgsql'
            AND p.prosecdef
            AND p.provolatile = 'v'
            AND NOT p.proretset
            AND NOT p.proisstrict
            AND p.pronargs = 13
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_arguments(p.oid) = 'p_items jsonb, p_total_amount numeric, p_shipping_cost numeric, p_payment_method text, p_address_id uuid, p_coupon_code text, p_customer_name text, p_customer_phone text, p_observation text, p_address_data jsonb, p_destination_cep text, p_shipping_option_id text, p_idempotency_key uuid DEFAULT NULL::uuid'
            AND pg_get_function_result(p.oid) = 'uuid'
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: atributos de % (linguagem, SECURITY DEFINER, volatilidade, search_path, argumentos ou tipo de retorno) nao sao os conhecidos — meca a loja e revise antes de seguir.', r.nome;
    END IF;
    v_public := EXISTS (SELECT 1 FROM pg_proc p
                          CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                         WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0);
    IF v_public
       OR NOT has_function_privilege('anon', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a ACL de % nao e a de sempre (PUBLIC nao; anon, authenticated e service_role sim) — meca a loja e revise antes de seguir.', r.nome;
    END IF;
    -- Fotografia: OID, dono, ACL e TODOS os atributos (o CREATE OR REPLACE so pode trocar o texto).
    v_atributos := v_atributos || jsonb_build_object(r.nome, (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid));
  END LOOP;
  PERFORM set_config('ikcous.pedidosemitem_atributos', v_atributos::text, true);
END $preflight_20261696000000$;

-- create_marketplace_order_v23: o corpo vivo da 20261399997000 com a guarda do pedido sem item (passo 0-ter-bis).
CREATE OR REPLACE FUNCTION public.create_marketplace_order_v23(p_items jsonb, p_total_amount numeric, p_shipping_cost numeric, p_payment_method text, p_address_id uuid, p_coupon_code text, p_customer_name text, p_customer_phone text, p_observation text, p_address_data jsonb, p_destination_cep text, p_shipping_option_id text, p_idempotency_key uuid DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_order_id uuid;
    v_item jsonb;
    v_product_id uuid;
    v_variant_id uuid;
    v_quantity integer;
    v_item_name text;
    v_rows_affected integer;
    -- 20261350000000 (ordem global das travas): ids do carrinho a trancar de uma vez, na ordem fixa.
    v_trava_variantes uuid[] := ARRAY[]::uuid[];
    v_trava_produtos uuid[] := ARRAY[]::uuid[];

    v_db_price numeric;
    v_db_stock integer;
    v_calculated_subtotal numeric := 0;
    v_calculated_total numeric := 0;
    v_discount_amount numeric := 0;
    v_coupon_id uuid;

    v_store_config RECORD;
    v_shipping_validated numeric;
    v_frete_gratis boolean;
    v_has_free_shipping_item boolean := false;
    v_free_shipping_min numeric;
    v_dest_cep text;

    -- R3-3 (20261170000000): a revisão das credenciais de frete carimbada
    -- na opção de cache no instante da cotação (v_revisao_credenciais), e a
    -- revisão ATUAL da loja (v_revisao_atual, lida de
    -- store_shipping_credentials provider='_revisao' logo abaixo, dentro do
    -- ramo de cotação de transportadora). As duas ficam NULL fora desse
    -- ramo -- local-delivery e store-pickup não usam cache de cotação.
    v_revisao_credenciais text;
    v_revisao_atual text;

    -- T1 (20261171000000, estratégias de frete local e nacional): o
    -- carimbo estrategiaNacional da opção de cache (v_estrategia_nacional,
    -- lido na MESMA linha de v_revisao_credenciais) e a estratégia
    -- "espelho" que a cópia legada teria produzido a partir do
    -- free_shipping_min ATUAL (v_espelho_strategy, calculada uma única vez
    -- logo no início do bloco 4) -- usadas só no ramo de cotação de
    -- transportadora, para aceitar cotação sem carimbo (edge anterior a
    -- esta migration) apenas enquanto a configuração nacional ainda é o
    -- espelho legado.
    v_estrategia_nacional jsonb;
    v_espelho_strategy text;
    -- EMENDA (revisão T1, 23/09): o subtotal (preços do BANCO) com que a
    -- edge aplicou a estratégia no instante da cotação, lido da MESMA linha
    -- do cache -- usado só para pegar carrinho que mudou de lado do mínimo
    -- (acima_de_valor/desconto_na_mais_barata) DEPOIS de cotado.
    v_subtotal_cotacao numeric;

    v_coupon_type text;
    v_cupom_recusado RECORD;
    v_coupon_val numeric;

    -- O PORTÃO DE ENTREGA (20261039000000): onde se cotou × onde se entrega.
    v_cep_de_cotacao text;
    v_cep_de_entrega text;

    -- 2-ter (20261168000000, revisão B4): o id da opção de entrega
    -- NORMALIZADO uma única vez — NULLIF(btrim(...)) — lido por TODAS as
    -- comparações do bloco 2-ter (NULL, flat-fee, local-delivery). O
    -- bloco 4 segue lendo o parâmetro cru, VERBATIM (fora do escopo).
    v_opcao text := NULLIF(btrim(p_shipping_option_id), '');

    -- A LOJA ESCOLHE COMO ENTREGA NA CIDADE (20261244000000, 16/10/2026): a coluna
    -- store_config.local_delivery_enabled (padrão true) desliga a ENTREGA PRÓPRIA
    -- ("Só retiro"). v_so_retirada = entrega própria desligada. v_retirada_livre =
    -- só retiro E a opção escolhida é exatamente 'store-pickup' (id canônico, sem
    -- normalizar): então a retirada vale para QUALQUER CEP (a cliente busca na
    -- loja) e as provas de "CEP local" abaixo deixam de valer SÓ para ela. As duas
    -- nascem false e só mudam depois que o passo 2 lê a configuração.
    v_so_retirada boolean := false;
    v_retirada_livre boolean := false;

    -- CPF DO DESTINATARIO (23/09/2026, migration 20261172000000): o CPF
    -- viaja dentro do jsonb ja existente p_address_data.cpf -- SEM
    -- parametro novo na assinatura. A v23 nunca GRAVA cpf (o 2-ter, ELSE,
    -- abaixo, sempre recusa transportadora nesta RPC antes do INSERT) --
    -- so precisa tirar a chave 'cpf' do objeto de endereco ANTES de
    -- grava-lo como customer_data.address, senao um payload {"cpf":"..."}
    -- sozinho (o front manda so isso para quem esta logado, onde
    -- p_address_data hoje e null) sobrescreveria/apagaria o endereco que
    -- o mapper do front le de customer_data.address (src/lib/mappers.ts,
    -- addressSource: um objeto {cpf} venceria o endereco real no OR).
    -- p_address_data - 'cpf' e NO-OP quando a chave nao existe (o caso de
    -- hoje, sem front novo); objeto que sobra vazio vira SQL NULL (nao
    -- '{}': '{}' e truthy em JS e venceria o endereco de verdade no OR do
    -- mapper -- NULL cai para a proxima fonte da cadeia). jsonb_typeof
    -- guarda contra payload nao-objeto (string/array/numero forjado).
    v_address_data_sem_cpf jsonb := CASE
        WHEN p_address_data IS NULL THEN NULL
        WHEN jsonb_typeof(p_address_data) <> 'object' THEN p_address_data
        WHEN (p_address_data - 'cpf') = '{}'::jsonb THEN NULL
        ELSE (p_address_data - 'cpf')
    END;
BEGIN

    -- 0. IDEMPOTÊNCIA DA CRIAÇÃO (laudo caça-bugs do molde, 31/08/2026, A1):
    -- a rede pode cair DEPOIS do commit deste pedido. A retentativa honesta
    -- (mesmo clique repetido, F5, mesmo navegador) REPETE a chave da compra
    -- e tem de receber o pedido que JÁ NASCEU — não criar um gêmeo com
    -- estoque e cupom debitados em dobro. Convidado não tem user_id para
    -- amarrar: a chave uuid aleatória É o segredo da compra. Quem está
    -- logado só recupera pedido próprio.
    IF p_idempotency_key IS NOT NULL THEN
        -- A MESMA CHAVE ESPERA A PRIMEIRA TERMINAR (20261350000000, D3). Sem esta trava, o reenvio que
        -- chega enquanto o primeiro ainda grava nao acha pedido aqui, espera a trava de linha do item,
        -- le o estoque ja baixado e e recusado (estoque ou cupom no limite) ANTES do INSERT, onde o
        -- indice unico marketplace_orders_chave_da_compra_unica devolveria o pedido do primeiro. Com
        -- ela, o segundo so confere a chave DEPOIS do commit (ou do rollback) do primeiro. E
        -- transacional (solta no commit ou no rollback) e e pela CHAVE: chaves diferentes e compra sem
        -- chave nao esperam por ninguem.
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_online:' || p_idempotency_key::text, 0));

        SELECT id INTO v_order_id
          FROM public.marketplace_orders
         WHERE idempotency_key = p_idempotency_key
           AND (v_user_id IS NULL OR user_id IS NOT DISTINCT FROM v_user_id);
        IF v_order_id IS NOT NULL THEN
            RETURN v_order_id;
        END IF;
    END IF;

    -- 0-bis. FORMA DE PAGAMENTO DESLIGADA NA LOJA (formas de pagamento por
    -- loja, 25/09/2026 — revisão do desenho por um crítico externo, item B3):
    -- DEPOIS do passo 0 (idempotência), de propósito — o retry de um pedido
    -- que JÁ EXISTE (mesma chave) tem de voltar o pedido que já nasceu, mesmo
    -- que a loja tenha desligado esta forma de pagamento DEPOIS da compra
    -- confirmada; só pedido NOVO passa por aqui.
    -- public.forma_de_pagamento_aceita(p_metodo) é a fonte única: 'online'
    -- olha store_config.pagamento_online; 'pix'/'card'/'cash' olham
    -- store_config.formas_pagamento_entrega; qualquer outro valor de
    -- p_payment_method devolve false. A mensagem é TEXTO puro, sem prefixo
    -- de código — mesmo padrão de recusaDoPedido.ts (ver o cabeçalho daquele
    -- arquivo): casada por regex sobre `message`, nunca por ERRCODE.
    IF NOT public.forma_de_pagamento_aceita(p_payment_method) THEN
        RAISE EXCEPTION 'Esta forma de pagamento não está disponível nesta loja. Escolha outra.';
    END IF;

    -- 0-ter. O PAGAMENTO PELO APP NÃO ENTRA POR ESTA PORTA (20261394200000). Esta função é a porta do "pagar na entrega ou na
    -- retirada"; o pagamento 'online' é da create_marketplace_order_v24, que carimba payment_status 'aguardando' e o prazo
    -- expires_at (a cobrança do app só cobra pedido 'aguardando' e a varredura de vencidos só pega pedido com prazo). Pedido
    -- 'online' criado AQUI nascia com os dois campos nulos: ninguém conseguia pagá-lo, nada o vencia, e o estoque e a vaga do
    -- cupom já baixados ficavam presos até a lojista cancelar. Nenhum caminho do app chama esta função com 'online' (o checkout
    -- escolhe a v24 pelo próprio meio de pagamento, src/hooks/useOrders.ts); só a chamada direta com a chave anon chega aqui.
    -- A recusa vale para TODO MUNDO, com ou sem conta (para quem tem conta o pedido também nascia impagável). POSIÇÃO: DEPOIS do
    -- passo 0 (a retentativa de um pedido que já nasceu, mesma chave, continua devolvendo o MESMO pedido, mesmo que ele seja um
    -- 'online' antigo) e do 0-bis (loja com o pagamento pelo app desligado mantém a frase dela); ANTES do 0-quater e de qualquer
    -- leitura de carrinho, trava de linha, INSERT, baixa de estoque ou uso de cupom: a recusa não reserva nada. Os meios
    -- pix/card/cash (pagar na entrega) não mudam. ERRO: como as demais recusas, RAISE EXCEPTION sem ERRCODE (P0001), a frase em
    -- português no message (o front casa por regex em src/lib/recusaDoPedido.ts) e o identificador estável no DETAIL.
    IF p_payment_method = 'online' THEN
        RAISE EXCEPTION 'O pagamento pelo app é feito em outra etapa. Para este pedido, escolha pagar na retirada ou na entrega.'
            USING DETAIL = 'pedido_online_so_na_v24: pagamento pelo app (p_payment_method = ''online'') não é aceito por create_marketplace_order_v23, com ou sem conta; nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-ter-bis. O PEDIDO SEM ITEM NÃO NASCE (20261696000000; caça de 02/12/2026). Esta função é executável por anon (a chave anon é
    -- pública) e, até aqui, p_items = '[]' (ou NULL) passava por tudo: o laço do passo 3 roda zero vezes, o subtotal é 0, a retirada tem
    -- frete 0 e a conferência do total aceita 0 contra 0 — nascia pedido de R$ 0,00 SEM NENHUM ITEM (na entrega própria, só com o frete;
    -- na v24 pelo app, o pedido de só-frete seguia para a cobrança). Dez deles ocupavam as 10 vagas de pedido de visitante em 72 h (0-quater,
    -- abaixo) e a loja passava a recusar todo visitante de verdade. A lista de itens tem de SER uma lista e ter ao menos um item.
    -- POSIÇÃO: DEPOIS do passo 0 (o retry de um pedido que já nasceu, mesma chave, continua devolvendo o MESMO pedido), do 0-bis e do 0-ter;
    -- ANTES do 0-quater (que já lê p_items e estouraria erro cru de jsonb com um objeto ou um escalar), do advisory lock do visitante e de
    -- qualquer leitura de carrinho, trava de linha, INSERT, baixa de estoque ou uso de cupom: a recusa não escreve nem reserva nada.
    -- UMA expressão só, sem OR: o Postgres não garante a ordem de avaliação do OR, e jsonb_array_length estoura (22023) com o que não é lista.
    -- O CASE troca "nulo" e "não é lista" por uma lista vazia ANTES de medir (jsonb_typeof(NULL) é NULL, e NULL = 'array' cai no ELSE).
    -- FRASE: a MESMA que o app já conhece para o item inválido (recusaDoPedido.ts: reconferir_carrinho, "volte ao carrinho e confira"), porque
    -- o pedido provadamente não nasceu e a saída é conferir o carrinho; frase nova cairia em conferir_antes ("Ver meus pedidos") sobre um
    -- pedido que não existe. O motivo estável (pedido_sem_item) vai no DETAIL, como as demais recusas (P0001, sem ERRCODE).
    IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN
        RAISE EXCEPTION 'Quantidade inválida para um dos itens.'
            USING DETAIL = 'pedido_sem_item: p_items nulo, vazio ou que não é uma lista de itens; nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-ter-ter. O ITEM MALFORMADO E A LISTA GRANDE DEMAIS TAMBÉM NÃO ENTRAM (20261696000000; 2ª caça de 02/12/2026, a mesma porta). O 0-ter-bis só vê
    -- se p_items é uma lista com algo dentro; o CONTEÚDO seguia sem conferência, com dois furos. (1) SEM TETO DE LINHAS: o teto de 10 unidades do
    -- visitante (0-quater) soma (quantity)::integer e ignora o que é nulo, então 50.000 linhas sem quantity somavam 0 e passavam; o visitante
    -- pegava o advisory lock GLOBAL pedido_visitante_na_entrega e o laço de travas do passo 3 trancava a linha do produto escolhido, e os dois
    -- ficavam presos até o statement_timeout: toda compra de visitante na entrega ou retirada da loja e toda compra daquele produto esperavam
    -- (quem chama é qualquer um com a chave anon). (2) QUANTITY NULA PASSAVA: v_quantity nulo faz "v_quantity <= 0" dar NULL (não recusa) e o total
    -- virar 0; o pedido só não nascia por acidente (marketplace_orders.subtotal é NOT NULL e a baixa "estoque >= NULL" não casa linha), com o erro
    -- cru do Postgres. A REGRA: recusa quando p_items tem mais de 100 linhas ou quando alguma linha não é um objeto com product_id (texto) e
    -- quantity (NÚMERO inteiro de 1 a 2147483647, o que cabe no integer da conta). Nulo, ausente, texto (inclusive "2"), booleano, fracionário
    -- (1.5, 2.0), zero e negativo caem aqui; o app só manda número inteiro (CartItem.quantity: number, zod int positivo até 500).
    -- O 100 é decisão desta migration: o carrinho do app NÃO limita linhas (limita 500 unidades por linha); a maior compra legítima conhecida é a
    -- grade de até 60 variações do mesmo produto (MAX_LINHAS_DA_GRADE) e 100 a cobre com folga. Errar para baixo recusa a cliente com mais de 100
    -- linhas (a frase manda conferir o carrinho; o conserto é uma migration com o número maior); errar para cima deixa o laço de travas rodar mais.
    -- POSIÇÃO: logo depois do 0-ter-bis, DEPOIS do passo 0 (o retry de um pedido que já nasceu continua devolvendo o MESMO pedido) e ANTES do
    -- 0-quater (que soma p_items e pega o advisory lock), da trava das linhas e de qualquer escrita: a recusa não trava nem reserva nada.
    -- ORDEM: o CASE confere o TAMANHO antes de varrer (jsonb_array_length é leitura do cabeçalho; 50.000 linhas nunca são percorridas) e cada WHEN só
    -- roda se o anterior não recusou (o Postgres não garante a ordem do OR; o CASE sim): o cast para numeric só vê um número, a expressão regular só vê
    -- o texto de um número; os PARÊNTESES em volta do CASE são obrigatórios (o plpgsql encerra a condição do IF no primeiro THEN fora de
    -- parênteses, e o do WHEN a cortaria no meio) (linha que não é objeto: "->" devolve NULL e cai no WHEN do product_id). Mesma frase do 0-ter-bis (recusaDoPedido.ts: reconferir_carrinho), motivo estável pedido_item_invalido no DETAIL (P0001).
    IF (CASE
         WHEN jsonb_array_length(p_items) > 100 THEN true
         ELSE EXISTS (
           SELECT 1
             FROM jsonb_array_elements(p_items) AS e
            WHERE NOT (CASE
                         WHEN jsonb_typeof(e->'product_id') IS DISTINCT FROM 'string' THEN false
                         WHEN jsonb_typeof(e->'quantity') IS DISTINCT FROM 'number' THEN false
                         WHEN (e->>'quantity') !~ '^[1-9][0-9]{0,9}$' THEN false
                         WHEN (e->'quantity')::numeric > 2147483647 THEN false
                         ELSE true
                       END)
         )
       END) THEN
        RAISE EXCEPTION 'Quantidade inválida para um dos itens.'
            USING DETAIL = 'pedido_item_invalido: p_items com mais de 100 linhas, ou com linha que não é um objeto com product_id (texto) e quantity (número inteiro de 1 a 2147483647); nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-quater. O FREIO DO PEDIDO DE VISITANTE FORA DO PAGAMENTO ONLINE (20261394000000). Decisão do dono, 27/10/2026:
    -- "visitante sem conta leva no máximo 10 unidades por pedido e, se a loja tiver muitos pedidos de visitante
    -- esperando, o próximo entra na conta". Esta função é executável por anon (a chave anon é pública) e BAIXA O
    -- ESTOQUE na criação; pedido de visitante pagando na entrega/retirada não tem reserva que expire (o pedido fica
    -- pending até a lojista mexer), então sem freio uma chamada direta esvazia o estoque sem conta nenhuma.
    -- POSIÇÃO: DEPOIS do passo 0 (o retry de um pedido que já nasceu, mesma chave, devolve o MESMO pedido e nunca é
    -- recusado), do 0-bis e, na v24, do 0-ter; ANTES de qualquer leitura de carrinho, trava de linha, INSERT, baixa
    -- de estoque ou cupom (a recusa não reserva nada). Só vale para quem não tem sessão (v_user_id nulo: anon e
    -- service_role) e para o meio que NÃO é 'online'; pedido de usuário logado e pagamento online não mudam em nada.
    -- ERRO: como as demais recusas, RAISE EXCEPTION sem ERRCODE (P0001) com a frase em português no message (o front
    -- casa por regex em src/lib/recusaDoPedido.ts) e o identificador estável no DETAIL.
    -- (a) ENDEREÇO SALVO NÃO É DE VISITANTE (achado 3 do relatório de segurança do banco, 27/10/2026): o passo 1 só
    -- confere o dono do endereço quando há sessão; sem sessão o p_address_id ia direto para marketplace_orders.address_id
    -- e o rastreio por código lia o endereço de OUTRA pessoa. O checkout do visitante nunca manda p_address_id (o
    -- front manda addressId só para quem está logado; o visitante manda o endereço em p_address_data): recusa com a
    -- MESMA frase do passo 1, que o front já classifica (trocar_endereco).
    IF p_address_id IS NOT NULL AND v_user_id IS NULL THEN
        RAISE EXCEPTION 'Endereço inválido ou não pertence ao usuário.'
            USING DETAIL = 'endereco_invalido: pedido sem sessão (auth.uid() nulo) não pode apontar para endereço salvo (p_address_id); nenhum pedido criado, nada reservado.';
    END IF;

    IF v_user_id IS NULL AND p_payment_method IS DISTINCT FROM 'online' THEN
        -- (b) TETO DE UNIDADES: no máximo 10 por pedido, somando as linhas. É o MESMO cast do laço do passo 3
        -- ((v_item->>'quantity')::integer): o que o laço aceitaria como quantidade (inclusive formas como '0xFF' ou '1_0'
        -- que o Postgres 16+ aceita) é contado aqui, e o que ele recusaria (texto que não é inteiro) estoura o mesmo erro
        -- de sempre; quantidade zero ou negativa não soma (o passo 3 a recusa depois).
        IF (SELECT COALESCE(sum(GREATEST((e->>'quantity')::integer, 0)), 0)
              FROM jsonb_array_elements(p_items) AS e) > 10 THEN
            RAISE EXCEPTION 'Sem entrar na conta, o pedido aceita até 10 unidades. Entre na conta para comprar mais.'
                USING DETAIL = 'visitante_teto_unidades: pedido sem sessão (auth.uid() nulo) fora do pagamento online com mais de 10 unidades somadas; nenhum pedido criado, nada reservado.';
        END IF;

        -- (c) TETO DA LOJA: no máximo 10 pedidos de visitante pendentes, fora do pagamento online, nas últimas 72 horas.
        -- O advisory lock transacional (sem tabela nova) serializa a contagem e o INSERT dos pedidos de visitante: duas
        -- chamadas simultâneas não passam juntas pela mesma vaga; o lock solta no commit ou no rollback. Ordem de
        -- travas da função: chave de idempotência, depois este lock, depois as linhas do carrinho (passo 3). Só quem
        -- não tem sessão e não paga online chega aqui; os demais nunca esperam por ele.
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_visitante_na_entrega', 0));
        IF (SELECT count(*)
              FROM public.marketplace_orders
             WHERE user_id IS NULL
               AND status = 'pending'
               AND payment_method IS DISTINCT FROM 'online'
               AND created_at > now() - interval '72 hours') >= 10 THEN
            RAISE EXCEPTION 'Estamos com muitos pedidos aguardando agora. Entre na conta para finalizar o seu.'
                USING DETAIL = 'visitante_teto_da_loja: a loja já tem 10 ou mais pedidos de visitante pendentes, fora do pagamento online, nas últimas 72 horas; nenhum pedido criado, nada reservado.';
        END IF;
    END IF;

    -- 1. Address Ownership Check (Only if user is logged in)
    IF p_address_id IS NOT NULL AND v_user_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM user_addresses WHERE id = p_address_id AND user_id = v_user_id) THEN
            RAISE EXCEPTION 'Endereço inválido ou não pertence ao usuário.';
        END IF;
    END IF;

    -- 2. Store Config
    SELECT * INTO v_store_config FROM public.store_config WHERE id = 1;

    -- ENTREGA PRÓPRIA DESLIGADA (20261244000000): coluna ausente ou NULL conta como
    -- LIGADA (COALESCE true) -- loja que nunca mexeu em nada se comporta como antes.
    v_so_retirada := (COALESCE(v_store_config.local_delivery_enabled, true) = false);
    v_retirada_livre := (v_so_retirada AND p_shipping_option_id IS NOT DISTINCT FROM 'store-pickup');

    -- 2-bis. O PORTÃO DE ENTREGA MORA AQUI (laudo caça-bugs do molde,
    -- 31/08/2026, A2 + item E). Até hoje a regra do convidado (só entrega
    -- local, decisão do Gabriel de 30/08) e a cobertura da loja
    -- (store_config.shipping_coverage) existiam SÓ na tela: chamando esta
    -- RPC direto, QUALQUER CEP passava — e o caminho flat-fee-* nem olhava
    -- CEP. O comentário do cep-local.ts ("a decisão final é do servidor")
    -- era aspiração; a partir daqui é verdade.
    --
    -- CEP DE ENTREGA verdadeiro, na ordem de confiança: o CEP digitado do
    -- convidado (address_data.cep — é para ONDE a mercadoria vai), o CEP do
    -- endereço do logado (linha própria, dono provado no passo 1), e só por
    -- último o CEP da cotação. O CEP DE COTAÇÃO é o que o frete cobrado
    -- promete — os dois sendo iguais é o que a reconciliação cobra.
    v_cep_de_cotacao := NULLIF(regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g'), '');
    v_cep_de_entrega := NULLIF(regexp_replace(COALESCE(p_address_data->>'cep', ''), '\D', '', 'g'), '');
    IF v_cep_de_entrega IS NULL AND v_user_id IS NOT NULL AND p_address_id IS NOT NULL THEN
        SELECT NULLIF(regexp_replace(cep, '\D', '', 'g'), '') INTO v_cep_de_entrega
          FROM public.user_addresses
         WHERE id = p_address_id AND user_id = v_user_id;
    END IF;
    IF v_cep_de_entrega IS NULL THEN
        v_cep_de_entrega := v_cep_de_cotacao;
    END IF;

    -- RECONCILIAÇÃO (item E do laudo): frete cotado para A não pode cobrar
    -- entrega em B. Cotação AUSENTE não contradiz destino nenhum — frete
    -- grátis e taxa fixa sem passagem pela calculadora chegam aqui sem ela,
    -- e o portão de baixo é quem policia esses caminhos.
    IF v_cep_de_cotacao IS NOT NULL AND v_cep_de_entrega IS NOT NULL
       AND v_cep_de_cotacao <> v_cep_de_entrega THEN
        RAISE EXCEPTION 'O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.'
            USING DETAIL = format('Cotação para o CEP %s, entrega para o CEP %s.', v_cep_de_cotacao, v_cep_de_entrega);
    END IF;

    -- CONVIDADO SÓ ENTREGA LOCAL (decisão do Gabriel, 30/08/2026): fora da
    -- área local exige conta — sem cadastro não existe rastreio honesto do
    -- pedido. Sem origem configurada, o aviso é o certo: a loja ainda nem
    -- consegue cotar entrega (B1 do laudo).
    IF v_user_id IS NULL THEN
        IF v_cep_de_entrega IS NULL THEN
            RAISE EXCEPTION 'Informe o CEP de entrega.'
                USING DETAIL = 'Pedido de convidado sem CEP de entrega nenhum.';
        END IF;
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Convidado exige entrega local, mas a loja não tem CEP de origem.';
        END IF;
        -- 20261244000000: em "Só retiro" a retirada é livre de CEP (v_retirada_livre); toda
        -- outra opção do convidado continua exigindo o CEP local, como sempre.
        IF NOT v_retirada_livre AND NOT public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range) THEN
            RAISE EXCEPTION 'Compra sem conta é só com entrega na cidade da loja. Entre na sua conta para receber em outro endereço.'
                USING DETAIL = format('CEP %s fora da faixa local (origem %s).', v_cep_de_entrega, v_store_config.origin_cep);
        END IF;
    END IF;

    -- COBERTURA LOCAL (shipping_coverage = 'local') VALE PARA TODOS: loja
    -- que só entrega na cidade não aceita pedido para fora — nem de cliente
    -- logado, nem de frete grátis passando por cima do portão. Com entrega
    -- desconhecida (nem endereço, nem cotação), falha fechada.
    IF v_store_config.shipping_coverage = 'local' THEN
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Cobertura local exige CEP de origem configurado.';
        END IF;
        IF v_cep_de_entrega IS NULL THEN
            RAISE EXCEPTION 'Informe o CEP de entrega.'
                USING DETAIL = 'Pedido com cobertura local e sem CEP de entrega nenhum.';
        END IF;
        -- 20261244000000: mesma exceção -- a retirada em "Só retiro" vale para qualquer CEP
        -- mesmo com a cobertura em "só a cidade" (a cliente vem buscar na loja).
        IF NOT v_retirada_livre AND NOT public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range) THEN
            RAISE EXCEPTION 'Esta loja só faz entrega na cidade dela. Confira o CEP de entrega.'
                USING DETAIL = format('CEP %s fora da faixa local com cobertura local.', v_cep_de_entrega);
        END IF;
    END IF;

    -- 2-ter. A MODALIDADE DO FRETE MANDA NO MEIO DE PAGAMENTO (regra do
    -- dono, 21/09/2026): envio por TRANSPORTADORA — qualquer id que não
    -- seja "local-delivery" (melhor-envio-*, frenet-*, o gratuito externo
    -- "free-shipping-promo" que a edge calculate-shipping devolve no
    -- caminho de transportadora; INDEPENDENTE DO PREÇO) — exige pagamento
    -- ANTECIPADO. Tudo aqui é provado ANTES do ramo do frete grátis do
    -- bloco 4: o preset gratuito zera o preço SEM validar o id da opção,
    -- e era por esse buraco que um 'local-delivery' forjado (ou um pedido
    -- de transportadora "na entrega", ou um pedido de fora da cidade SEM
    -- escolha nenhuma) nascia com frete R$ 0.
    -- SEM ESCOLHA (EMENDA desta migration): opção ausente NÃO nasce, em
    -- QUALQUER CEP — com ou sem frete grátis, o preset gratuito do bloco 4
    -- não substitui a escolha. Mesma frase do ELSIF do bloco 4: o
    -- classificador do front (src/lib/recusaDoPedido.ts) casa por ela —
    -- leva de volta ao carrinho, onde a calculadora está.
    -- NORMALIZAÇÃO (revisão B4 do parecer): TODAS as comparações daqui
    -- leem v_opcao (o id com btrim/NULLIF aplicados UMA vez, no DECLARE) —
    -- ' local-delivery' e ' flat-fee-1' (espaços de sobra) caem na regra
    -- CERTA. 'LOCAL-DELIVERY' em maiúsculas NÃO casa 'local-delivery' e
    -- cai no ramo transportadora: fail-closed (recusa em vez de aceitar),
    -- aceitável e documentado. O bloco 4 abaixo continua VERBATIM lendo o
    -- parâmetro cru — fora do escopo desta migration.
    IF v_opcao IS NULL THEN
        RAISE EXCEPTION 'Escolha uma opção de entrega antes de finalizar o pedido.'
            USING DETAIL = 'Pedido sem opção de entrega: o servidor não inventa frete nem cobra taxa da loja.';
    ELSIF v_opcao LIKE 'flat-fee-%' THEN
        -- Mesma frase do ELSIF antigo do bloco 4, agora provada ANTES do
        -- gratuito: taxa fixa não existe mais (payload velho ou forjado).
        RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
            USING DETAIL = format('O id %s é de taxa fixa, que não existe mais; o servidor não cobra shipping_fee da loja.', v_opcao);
    ELSIF v_opcao = 'local-delivery' THEN
        -- ENTREGA PRÓPRIA DESLIGADA (20261244000000): a loja está em "Só retiro" e a entrega
        -- própria não existe mais. Quem ainda manda 'local-delivery' (app de antes, carrinho
        -- aberto, chamada direta) recebe a MESMA frase que o app já classifica como "volte ao
        -- carrinho e escolha outra entrega"; o DETAIL diz o porquê. Antes de qualquer outra prova.
        IF v_so_retirada THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'entrega_propria_desligada';
        END IF;
        -- Localidade com o CEP DE ENTREGA verificado no servidor
        -- (v_cep_de_entrega: endereço de dono provado no passo 1, o
        -- CEP digitado do convidado, ou a cotação como último recurso)
        -- contra origin_cep/local_cep_range da store_config — o mesmo
        -- public.is_local_cep do ELSIF do bloco 4 (que continua lá),
        -- só que ANTES do gratuito. FAIL-CLOSED nas duas pontas (revisão
        -- A1 do parecer): origem AUSENTE é recusada ANTES do teste — o
        -- SELECT INTO do passo 2 não reclama linha ausente. CONTRATO FONTE
        -- da is_local_cep (baseline
        -- 20260806000000_baseline_do_schema_vivo.sql:3128): IMMUTABLE e
        -- NÃO STRICT — origem/destino vazio devolve FALSE (nunca NULL) e
        -- faixa NULL é SEMÂNTICA VÁLIDA (compara os 5 primeiros dígitos de
        -- origem e destino; NÃO há, nem deve haver, bloqueio de faixa
        -- NULL). Aqui o predicado é a forma fail-closed —
        -- COALESCE(..., false) = false — defesa em profundidade: se a
        -- função um dia virar STRICT ou devolver NULL, NULL vira false,
        -- que RECUSA em vez de passar.
        -- A frase da origem ausente é a MESMA JÁ CLASSIFICADA do 2-bis
        -- (entrar_na_conta no front). O 2-bis pré-existente acima não foi
        -- expandido (gate de verificação separado, fora do escopo).
        -- Sem CEP de entrega nenhum: falha fechada. Mesma frase do ELSIF:
        -- o classificador do front (src/lib/recusaDoPedido.ts) casa por
        -- ela. O DETAIL faz local_cep_range::text EXPLÍCITO (revisão A2):
        -- sem o cast, coluna numérica faria o '' da COALESCE resolver
        -- para numeric e o erro de cast só apareceria NO DIA da recusa.
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Entrega local exige CEP de origem configurado.';
        END IF;
        IF v_cep_de_entrega IS NULL
           OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range), false) = false THEN
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('id local-delivery com CEP de entrega %s fora da área local (origem %s, faixa %s) — provado antes do ramo do frete grátis.',
                    COALESCE(v_cep_de_entrega, 'ausente'), COALESCE(v_store_config.origin_cep, ''), COALESCE(v_store_config.local_cep_range::text, ''));
        END IF;
    ELSIF v_opcao = 'store-pickup' THEN
        -- RETIRADA NA LOJA (20261169000000): a cliente busca o pedido no
        -- endereço físico da loja — frete ZERO, e o pagamento segue as
        -- MESMAS regras da entrega local (é modalidade da própria loja,
        -- não de transportadora: nenhuma restrição de meio aqui, igual ao
        -- ramo local-delivery acima). O servidor REVALIDA, fail-closed, os
        -- requisitos que a edge calculate-shipping usa para OFERECER a
        -- opção — a oferta da edge é conveniência, a regra mora aqui:
        --   1. id CANÔNICO: o bloco 4 e o customer_data leem o parâmetro
        --      CRU; ' store-pickup' (espaço de sobra) validaria aqui pelo
        --      v_opcao e nasceria sem o retrato do endereço — recusado.
        --   2. a loja HABILITOU a retirada: a chave 'store-pickup' em
        --      enabled_shipping_methods. NULL/vazio = desligada. O
        --      COALESCE(... = ANY(...), false) é a forma fail-closed: um
        --      elemento NULL no array faz o = ANY devolver NULL quando a
        --      chave não está lá, e NULL não pode passar por "habilitada".
        --   3. a loja tem ENDEREÇO FÍSICO (store_address com btrim não
        --      vazio, coluna da 20261167000000) — é ele que vai para o
        --      pedido como pickup_address.
        --   4. o CEP de entrega é LOCAL (a MESMA prova do local-delivery,
        --      com as mesmas frases já classificadas pelo front): a
        --      retirada é oferta para quem é da área da loja.
        IF p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = format('id de retirada fora da forma canônica: %s.', p_shipping_option_id);
        END IF;
        IF COALESCE('store-pickup' = ANY(COALESCE(v_store_config.enabled_shipping_methods, '{}'::text[])), false) = false THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'A loja não habilitou a retirada na loja (chave store-pickup ausente de enabled_shipping_methods).';
        END IF;
        IF NULLIF(btrim(COALESCE(v_store_config.store_address, '')), '') IS NULL THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'Retirada na loja exige o endereço físico da loja (store_address) preenchido.';
        END IF;
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Retirada na loja exige CEP de origem configurado.';
        END IF;
        -- 20261244000000: em "Só retiro" (v_retirada_livre) o CEP não precisa ser local -- só
        -- precisa existir. Nos outros modos a retirada segue só para a área local.
        IF v_cep_de_entrega IS NULL
           OR (NOT v_retirada_livre AND COALESCE(public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range), false) = false) THEN
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('id store-pickup com CEP de entrega %s fora da área local (origem %s, faixa %s) — a retirada na loja é só para a área local.',
                    COALESCE(v_cep_de_entrega, 'ausente'), COALESCE(v_store_config.origin_cep, ''), COALESCE(v_store_config.local_cep_range::text, ''));
        END IF;
    ELSE
        -- A v23 é a RPC do pagamento NA ENTREGA: não gera cobrança
        -- nem grava 'aguardando'/expires_at — transporte só combina
        -- com a v24 + online (PIX pago no app). Transportadora é
        -- RECUSADA SEMPRE aqui, inclusive com p_payment_method
        -- = 'online': quem paga antecipado entra pela v24.
        RAISE EXCEPTION 'Envio por transportadora exige pagamento antecipado. Pague com PIX no app para finalizar este envio.'
            USING DETAIL = format('A RPC do pagamento na entrega (v23) não aceita envio por transportadora; opção recebida: %s.', v_opcao);
    END IF;

    -- >>> ordem global das travas (20261350000000)
    -- Antes de ler preco e estoque, o pedido tranca as linhas do carrinho numa ORDEM GLOBAL FIXA: primeiro TODAS as
    -- variacoes do carrinho, por id; depois TODOS os produtos, por id. Duas compras simultaneas pedem as travas na
    -- mesma ordem, entao uma nunca segura o que a outra espera. Sem isto o laco do passo 3 trancava na ORDEM DO
    -- CARRINHO (variacao e produto de cada item): o carrinho A = camiseta M (com variacao) + caneca e o carrinho B =
    -- caneca + camiseta G pediam produto e variacao em ordem cruzada, e o banco derrubava um dos dois com deadlock
    -- (40P01); duas variacoes em ordem oposta tambem. "Variacoes antes de produtos" e a ordem que a trigger
    -- sync_produto_ultima_atualizacao ja impoe (atualiza a variacao e so entao tranca o produto), entao o painel que
    -- salva uma variacao cabe nela. So muda QUANDO as travas sao tomadas, nunca quais nem o que se le depois: o laco do
    -- passo 3 e o passo 8 seguem como na 20261244000000 e acham as linhas ja trancadas (o `OF v, p` do laco vira rede
    -- de seguranca). Id malformado: este trecho o ignora e o laco do passo 3 o recusa com o erro de sempre.
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        BEGIN
            v_product_id := (v_item->>'product_id')::uuid;
            v_variant_id := (v_item->>'variant_id')::uuid;
        EXCEPTION WHEN invalid_text_representation THEN
            CONTINUE;
        END;
        IF v_product_id IS NOT NULL THEN
            v_trava_produtos := array_append(v_trava_produtos, v_product_id);
        END IF;
        IF v_variant_id IS NOT NULL THEN
            v_trava_variantes := array_append(v_trava_variantes, v_variant_id);
        END IF;
    END LOOP;
    IF cardinality(v_trava_variantes) > 0 THEN
        PERFORM 1
          FROM public.product_variants v
         WHERE v.id = ANY(v_trava_variantes)
         ORDER BY v.id
           FOR NO KEY UPDATE;
    END IF;
    IF cardinality(v_trava_produtos) > 0 THEN
        PERFORM 1
          FROM public.produtos p
         WHERE p.id = ANY(v_trava_produtos)
         ORDER BY p.id
           FOR NO KEY UPDATE;
    END IF;
    -- <<< ordem global das travas (20261350000000)

    -- 3. Validation Loop (Price, Stock Lock, Subtotal Calculation)
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item->>'product_id')::uuid;
        v_variant_id := (v_item->>'variant_id')::uuid;
        v_quantity := (v_item->>'quantity')::integer;

        IF v_quantity <= 0 THEN RAISE EXCEPTION 'Quantidade inválida para um dos itens.'; END IF;

        IF v_variant_id IS NOT NULL THEN
            SELECT COALESCE(v.price_override, p.preco_venda), v.stock_increment, p.nome, p.frete_gratis
            INTO v_db_price, v_db_stock, v_item_name, v_frete_gratis
            FROM public.produtos p
            JOIN public.product_variants v ON v.product_id = p.id
            WHERE v.id = v_variant_id AND p.id = v_product_id
              AND v.active = true AND p.ativo = true
            -- 20261350000000 (D2): trava a variacao E o produto de uma vez (`OF v, p`). O preco sai de
            -- COALESCE(v.price_override, p.preco_venda): com so `OF v`, o painel podia salvar preco_venda
            -- entre esta leitura e a releitura do passo 8, e o pedido gravava o total de uma conta e os
            -- itens de outra. As linhas do carrinho ja foram trancadas, na ordem global, antes deste
            -- laco (bloco "ordem global das travas" acima); aqui o `OF v, p` acha tudo trancado e fica
            -- como rede de seguranca (variacao, depois produto: a mesma ordem da trigger
            -- sync_produto_ultima_atualizacao).
            FOR NO KEY UPDATE OF v, p;
        ELSE
            -- A trava de linha vem PRIMEIRO: o SELECT abaixo ja exige
            -- `ativo = true` e trava a linha com `FOR NO KEY UPDATE`, entao a
            -- guarda que vem depois nao tem janela de corrida contra um
            -- UPDATE concorrente em `produtos.ativo`. Com a guarda ANTES (a
            -- forma anterior, com EXISTS + JOIN em `produtos`), ela e o
            -- SELECT tomavam SNAPSHOTS DIFERENTES sob READ COMMITTED: se a
            -- lojista republicasse o produto e commitasse ENTRE os dois
            -- comandos, a guarda nao disparava (produto estava inativo no
            -- primeiro snapshot) e o SELECT achava o produto ativo no
            -- segundo -- o item era vendido pelo preco/estoque do produto
            -- base mesmo tendo variacao ativa. Nesta ordem nao ha segundo
            -- snapshot: os dois leem a MESMA linha, ja travada.
            SELECT preco_venda, estoque, nome, frete_gratis
            INTO v_db_price, v_db_stock, v_item_name, v_frete_gratis
            FROM public.produtos
            WHERE id = v_product_id AND ativo = true
            FOR NO KEY UPDATE;

            -- 🔴 A GUARDA QUE FALTAVA. Sem ela, `variant_id: null` num produto
            -- QUE TEM variacao caia aqui e era aceito: preco de `preco_venda`
            -- em vez de `price_override`, e baixa no `estoque` agregado em vez
            -- do `stock_increment` da variacao escolhida. O pedido nascia sem
            -- tamanho, a lojista nao tinha o que separar, e o estoque daquele
            -- tamanho nunca descia -- vendendo de novo o que ja acabou.
            --
            -- Ate hoje quem segurava isso eram QUATRO copias de um `if` no
            -- cliente. Cada tela nova reabre o buraco, e nenhuma delas alcanca
            -- quem chama a RPC direto.
            --
            -- `v_db_price IS NOT NULL` e o teste de "produto ativo" -- substitui
            -- o JOIN com `produtos` que a guarda tinha antes de mudar de lugar.
            -- Se o SELECT acima nao achou linha (produto inativo), v_db_price
            -- fica NULL, a guarda nem dispara (curto-circuito do AND), e quem
            -- recusa e o `IF v_db_price IS NULL` logo abaixo, com "Produto %
            -- nao disponivel" -- a mensagem certa para um produto fora da
            -- vitrine, nao "Escolha uma variacao" (instrucao impossivel de
            -- seguir para quem nao pode comprar aquele produto de jeito
            -- nenhum). `v.active = true` sozinho, sem JOIN em `produtos`, e o
            -- mesmo predicado que o ramo de cima usa para ACEITAR uma
            -- variacao -- produto cujas variacoes foram TODAS desativadas
            -- continua vendavel pelo produto base.
            IF v_db_price IS NOT NULL AND EXISTS (
                SELECT 1
                FROM public.product_variants v
                WHERE v.product_id = v_product_id
                  AND v.active = true
            ) THEN
                RAISE EXCEPTION 'Escolha uma variação para o produto %.',
                    COALESCE((SELECT nome FROM public.produtos WHERE id = v_product_id), 'selecionado')
                    USING DETAIL = 'variant_id ausente em produto com variacao ativa; o item foi recusado no servidor.';
            END IF;
        END IF;

        IF v_db_price IS NULL THEN RAISE EXCEPTION 'Produto % não disponível.', COALESCE(v_item_name, 'não encontrado'); END IF;
        IF v_db_stock < v_quantity THEN
            RAISE EXCEPTION 'Estoque insuficiente para o produto % (Disponível: %, Solicitado: %)', v_item_name, v_db_stock, v_quantity;
        END IF;

        v_calculated_subtotal := v_calculated_subtotal + (v_db_price * v_quantity);
        IF v_frete_gratis = true THEN
            v_has_free_shipping_item := true;
        END IF;
    END LOOP;

    -- 4. Shipping Calculation
    -- FRETE V2 (20261081000000) + T1 (20261171000000, estratégias de frete
    -- local e nacional): a regra de frete grátis por SENTINELA
    -- (free_shipping_min) passa a valer SÓ para as duas modalidades da
    -- própria loja -- local-delivery e store-pickup. Cotação de
    -- transportadora (qualquer outro id) NUNCA mais é decidida por
    -- free_shipping_min: ela é sempre a linha do cache, com o carimbo
    -- `estrategiaNacional` conferido contra as 5 colunas nacionais atuais
    -- (ver o ramo `ELSIF p_destination_cep IS NOT NULL` abaixo). A marcação
    -- de item grátis (v_has_free_shipping_item) continua vindo do BANCO —
    -- lida no loop de validação pelo product_id, nunca do payload.
    -- Sentinelas da regra LOCAL (mesmas do front, só para local-delivery e
    -- store-pickup):
    --   < 0    -> por_produto: só item marcado zera o frete
    --   = 0.01 -> sempre: todo pedido é grátis
    --   > 0    -> acima_de_valor: subtotal atinge o limiar (SEM trava de
    --             login — a trava v_user_id IS NOT NULL morreu: convidado
    --             tem o mesmo direito; a entrega dele é local e o portão
    --             de CEP continua nos ELSIFs abaixo)
    --   0/NULL -> desligado: nada é grátis aqui (cai na regra do id)
    v_free_shipping_min := COALESCE(v_store_config.free_shipping_min, 0);

    -- T1: a estratégia que a cópia legada (20261171000000) teria produzido
    -- a partir do free_shipping_min ATUAL -- é o "espelho legado" que a
    -- checagem do carimbo AUSENTE (edge anterior a esta migration) usa mais
    -- abaixo. Mesma sentinela do quadro acima, na mesma ordem: 0.01 antes de
    -- > 0, porque 0.01 também é > 0.
    v_espelho_strategy := CASE
        WHEN v_free_shipping_min = 0.01 THEN 'sempre'
        WHEN v_free_shipping_min < 0 THEN 'por_produto'
        WHEN v_free_shipping_min > 0 THEN 'acima_de_valor'
        ELSE 'desligado'
    END;

    IF p_shipping_option_id IS NULL OR p_shipping_option_id = '' THEN
        RAISE EXCEPTION 'Escolha uma opção de entrega antes de finalizar o pedido.'
            USING DETAIL = 'Pedido sem opção de entrega: o servidor não inventa frete nem cobra taxa da loja.';

    -- FRETE V2 EMENDA (03/09): o id `flat-fee-%` deixou de ser escolha válida
    -- — a taxa fixa morreu na edge (calculate-shipping) e aqui no servidor.
    -- Recebê-lo é payload velho ou forjado: falha fechada, NUNCA o
    -- shipping_fee da loja.
    ELSIF p_shipping_option_id LIKE 'flat-fee-%' THEN
        RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
            USING DETAIL = format('O id %s é de taxa fixa, que não existe mais; o servidor não cobra shipping_fee da loja.', p_shipping_option_id);

    -- T1: a regra LOCAL (sentinelas de free_shipping_min) mora só aqui e no
    -- ramo store-pickup abaixo -- id de transportadora nunca mais passa por
    -- ela. A validade do CEP local já foi provada no 2-ter, ANTES deste
    -- bloco; aqui só decide o VALOR: grátis pela sentinela, senão a taxa
    -- configurada (COALESCE(local_delivery_fee, 0), como sempre).
    ELSIF p_shipping_option_id = 'local-delivery' THEN
        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g');
        IF public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range) THEN
            IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)
               OR v_free_shipping_min = 0.01
               OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)
            THEN
                v_shipping_validated := 0;
            ELSE
                v_shipping_validated := COALESCE(v_store_config.local_delivery_fee, 0);
            END IF;
        ELSE
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('CEP %s fora da faixa local configurada.', v_dest_cep);
        END IF;

    -- RETIRADA NA LOJA (20261169000000): frete ZERO, sempre -- T1 não muda
    -- este ramo, já era grátis. Os requisitos (id canônico, retirada
    -- habilitada, endereço físico, CEP local) já foram provados no 2-ter,
    -- ANTES do ramo do frete grátis. O CEP de destino é gravado como no
    -- local-delivery (é o CEP da cliente que provou a área). Fica ANTES do
    -- ramo do cache: 'store-pickup' nunca é cotação gravada.
    ELSIF p_shipping_option_id = 'store-pickup' THEN
        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g');
        v_shipping_validated := 0;

    ELSIF p_destination_cep IS NOT NULL THEN
        v_dest_cep := regexp_replace(p_destination_cep, '\D', '', 'g');

        -- T1, passo 1 do contrato "Regra na RPC": nacional exige CEP de
        -- entrega CONHECIDO e NÃO local -- transportadora não atende a
        -- própria cidade da loja (quem mora lá usa local-delivery ou
        -- store-pickup). CEP vazio (garbage no payload) e CEP local caem na
        -- MESMA frase: o cliente volta ao carrinho e escolhe de novo, sem
        -- distinguir o motivo (defesa em profundidade, como o resto do
        -- caminho do dinheiro).
        IF v_dest_cep = '' OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range), false) THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = format('id nacional %s exige CEP de entrega conhecido e fora da área local; CEP recebido: %s.', p_shipping_option_id, COALESCE(NULLIF(v_dest_cep, ''), 'ausente'));
        END IF;

        -- T1: com endereço DE CONTA (p_address_id, dono já provado no passo
        -- 1) e o payload também mandando um CEP em p_address_data, os dois
        -- têm de ser o MESMO endereço -- sem isto, um p_address_data.cep
        -- forjado (diferente do que está salvo) escapava da reconciliação
        -- do 2-bis (que só compara cotação × entrega, e prioriza
        -- p_address_data.cep sobre o CEP salvo quando os dois vêm). Mesma
        -- frase da reconciliação do 2-bis.
        IF p_address_id IS NOT NULL AND v_user_id IS NOT NULL
           AND NULLIF(btrim(COALESCE(p_address_data->>'cep', '')), '') IS NOT NULL
           AND EXISTS (
               SELECT 1 FROM public.user_addresses
                WHERE id = p_address_id AND user_id = v_user_id
                  AND regexp_replace(cep, '\D', '', 'g') <> regexp_replace(p_address_data->>'cep', '\D', '', 'g')
           )
        THEN
            RAISE EXCEPTION 'O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.'
                USING DETAIL = format('O endereço %s tem CEP salvo diferente do CEP enviado no pedido.', p_address_id);
        END IF;

        -- T1, passo 2 do contrato: o atalho por produto NUNCA passa pelo
        -- cache -- ele só existe quando a estratégia nacional vigente é
        -- por_produto e algum item do carrinho está marcado (o mesmo
        -- v_has_free_shipping_item do loop de validação, passo 3). Qualquer
        -- outra combinação com este id é payload velho ou forjado: a
        -- estratégia mudou depois da cotação, ou o front nunca devia ter
        -- oferecido esta opção.
        IF p_shipping_option_id = 'free-shipping-promo' THEN
            IF v_store_config.national_shipping_strategy = 'por_produto' AND v_has_free_shipping_item = true THEN
                v_shipping_validated := 0;
            ELSE
                RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                    USING DETAIL = 'free-shipping-promo só é válido com a estratégia nacional por_produto vigente e item marcado no carrinho.';
            END IF;

        ELSE
            -- T1, passo 3 do contrato: demais ids, SEMPRE pela linha do
            -- cache -- nunca mais pulam para a sentinela local. Preço sai
            -- do que o SERVIDOR gravou, nunca do que o cliente enviou.
            SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais', opt->'estrategiaNacional', (opt->>'subtotalCotacao')::numeric
              INTO v_shipping_validated, v_revisao_credenciais, v_estrategia_nacional, v_subtotal_cotacao
              FROM public.shipping_quotes_cache q,
                   LATERAL jsonb_array_elements(q.options) AS opt
             WHERE regexp_replace(q.destination_cep, '\D', '', 'g') = v_dest_cep
               AND regexp_replace(COALESCE(q.origin_cep, ''), '\D', '', 'g')
                   = regexp_replace(COALESCE(v_store_config.origin_cep, ''), '\D', '', 'g')
               AND q.created_at > now() - interval '24 hours'
               AND opt->>'id' = p_shipping_option_id
               -- 🔴 A COTACAO TEM DE SER DO CARRINHO QUE ESTA SENDO COMPRADO.
               -- Sem esta condicao dava para cotar o frete com um carrinho pequeno,
               -- encher o carrinho e fechar o pedido pagando o frete do pequeno --
               -- a diferenca saindo do bolso da lojista.
               --
               -- Comparo CONJUNTO contra CONJUNTO, nao texto contra texto. O
               -- `cart_hash` e serializado pela edge function em JavaScript
               -- (getCartHash, calculate-shipping/index.ts): ordenacao por
               -- localeCompare, variante vazia como '', quantidade ausente como 1.
               -- Recompor esse texto aqui obrigaria o banco a reproduzir cada um
               -- desses detalhes, e CADA UM e uma chance de recusar pedido HONESTO
               -- no ultimo clique. Desmontando os dois lados em (produto, variante,
               -- quantidade) e ordenando AQUI, a ordem do JavaScript deixa de
               -- importar. (Medido em 22/08/2026: neste banco localeCompare e o
               -- ORDER BY do Postgres CONCORDAM, en_US.UTF-8 -- mas isso e
               -- propriedade da collation, nao do desenho, e este app e um molde
               -- que nasce em bancos novos.)
               --
               -- Usa `=`, nao IS NOT DISTINCT FROM: com entrada estragada o
               -- resultado e NULL, a linha nao casa, e o pedido e RECUSADO. Falha
               -- fechado, como o resto do caminho do dinheiro.
               AND (SELECT array_agg(x ORDER BY x) FROM (
                      SELECT split_part(t, ':', 1) || ':' ||
                             split_part(t, ':', 2) || ':' ||
                             split_part(t, ':', 3) AS x
                        FROM unnest(string_to_array(q.cart_hash, ',')) AS t
                    ) itens_da_cotacao)
                 = (SELECT array_agg(x ORDER BY x) FROM (
                      SELECT COALESCE(i->>'product_id', '') || ':' ||
                             COALESCE(i->>'variant_id', '') || ':' ||
                             COALESCE(i->>'quantity', '1') AS x
                        FROM jsonb_array_elements(p_items) AS i
                    ) itens_do_pedido)
             ORDER BY q.created_at DESC
             LIMIT 1;

            IF v_shipping_validated IS NULL THEN
                RAISE EXCEPTION 'A cotação de frete expirou. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format(
                        'Sem cotação válida nas últimas 24h para cep=%s, opção=%s -- ou a cotação encontrada era de OUTRO carrinho.',
                        v_dest_cep, p_shipping_option_id
                    );
            END IF;

            -- R3-3 (20261170000000, EMENDA R3 do root): apagar o cache (R2-2) só
            -- ESTREITA a janela -- uma cotação em voo pode gravar DEPOIS da
            -- limpeza. A garantia final mora aqui: se a loja já tem uma linha
            -- '_revisao' (upsert atômico de save_credentials/save_active_providers,
            -- R3-1), a revisão que a opção carregou no instante da cotação
            -- (v_revisao_credenciais, gravada pela edge em R3-2) tem de casar com
            -- a revisão ATUAL. Sem a linha '_revisao' (loja em legado, ou banco
            -- antes do primeiro save da edge), esta checagem NEM RODA -- o
            -- comportamento fica IDÊNTICO ao de hoje.
            SELECT credentials->>'revisao' INTO v_revisao_atual
              FROM public.store_shipping_credentials
             WHERE provider = '_revisao';

            IF v_revisao_atual IS NOT NULL
               AND v_revisao_credenciais IS DISTINCT FROM v_revisao_atual THEN
                RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format('Revisão da cotação: %s. Revisão atual da loja: %s.', COALESCE(v_revisao_credenciais, 'ausente'), v_revisao_atual);
            END IF;

            -- T1, passo 3 (continuação) + EMENDA (revisão T1, 23/09): o
            -- carimbo estrategiaNacional é a segunda trava independente da
            -- '_revisao' acima -- ela cobre credencial/provedor, esta cobre
            -- a ESTRATÉGIA DE PREÇO (frete grátis e desconto nacional).
            -- v_shipping_validated já é o `price` (final, com a estratégia
            -- já aplicada pela edge no instante da cotação); o que falta é
            -- confirmar que a estratégia (e, para acima_de_valor/
            -- desconto_na_mais_barata, o subtotal) não mudou desde então.
            --
            -- Três situações, na ordem certa -- NÃO é só "presente ou
            -- ausente": a CHAVE pode nem existir no JSON (SQL NULL de
            -- verdade, `opt->'estrategiaNacional'` sem a chave -- edge
            -- anterior a esta migration) OU pode existir com um valor que
            -- não é um objeto completo (json null, array, `{}`, ou um
            -- objeto faltando campo -- carimbo forjado ou edge com bug).
            -- Só o primeiro caso tem o espelho legado como saída; os outros
            -- dois recusam direto.
            IF v_estrategia_nacional IS NULL THEN
                -- Carimbo VERDADEIRAMENTE AUSENTE (a chave nem existe no
                -- JSON da opção -- edge anterior a esta migration): aceito
                -- só se a configuração nacional ATUAL ainda é o espelho
                -- legado do free_shipping_min -- o mesmo predicado do
                -- contrato (seção "Espelho legado" do plano). Fora do
                -- espelho, a lojista já mexeu na estratégia nacional e uma
                -- cotação sem carimbo não tem como provar que respeita a
                -- regra nova.
                IF NOT (
                    v_store_config.national_shipping_strategy = v_espelho_strategy
                    AND (v_store_config.national_shipping_strategy <> 'acima_de_valor' OR v_store_config.national_shipping_min = v_free_shipping_min)
                    AND (v_store_config.national_shipping_strategy = 'desligado' OR v_store_config.national_benefit_scope = 'todas')
                    AND v_store_config.national_discount_type IS NULL
                ) THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = 'Cotação sem carimbo nacional (edge anterior a esta migration) e a configuração atual não é mais o espelho legado do free_shipping_min.';
                END IF;
                -- Espelho confirmado: aplica a MESMA sentinela legada que hoje
                -- decide frete grátis nacional -- se bate, ZERA o price do
                -- cache (a única situação em que este ramo ainda zera o
                -- preço); senão mantém v_shipping_validated como o `price`
                -- já lido. O espelho legado nunca é desconto_na_mais_barata
                -- (a cópia da 20261171000000 nunca produz essa estratégia),
                -- então não há subtotal de desconto a proteger aqui -- só a
                -- sentinela de grátis, que já lê v_calculated_subtotal AO
                -- VIVO (não depende de nada cacheado).
                IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)
                   OR v_free_shipping_min = 0.01
                   OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)
                THEN
                    v_shipping_validated := 0;
                END IF;

            ELSIF jsonb_typeof(v_estrategia_nacional) <> 'object' THEN
                -- EMENDA (revisão T1): a chave EXISTE no JSON, mas o valor
                -- não é um objeto (ex.: `"estrategiaNacional": null` -- json
                -- null, distinto de chave ausente; ou array/string/número
                -- forjado). Não há espelho que salve isto: a edge escreveu
                -- alguma coisa, e essa coisa não é a estratégia -- recusa
                -- direto, sem consultar o espelho legado.
                RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format('Carimbo nacional da cotação não é um objeto JSON válido (tipo %s).', jsonb_typeof(v_estrategia_nacional));

            ELSE
                -- Carimbo presente e É um objeto JSON (completo, vazio `{}`,
                -- ou parcial -- faltando algum dos 5 campos): as 5 colunas
                -- do instante da cotação têm de casar com as 5 colunas
                -- ATUAIS -- numérico comparado como numeric (o carimbo é
                -- JSON: '15'::numeric = 15, sem ruído de ponto flutuante),
                -- tipoDesconto por IS NOT DISTINCT FROM (o valor pode ser
                -- NULL nos dois lados, fora de desconto_na_mais_barata).
                --
                -- EMENDA (revisão T1): o COALESCE(...,false) fecha um furo
                -- fail-OPEN apanhado na revisão -- um objeto INCOMPLETO
                -- (`{}` ou faltando um campo) faz qualquer `->>'campo'`
                -- devolver SQL NULL; o AND inteiro vira NULL (lógica de três
                -- valores); e `NOT NULL` também é NULL -- nem true nem
                -- false. Um `IF NOT (...)` sem o COALESCE trata `IF NULL`
                -- como falso e NUNCA dispara o RAISE: o carimbo incompleto
                -- passava como "carimbo bate", sem nenhuma comparação de
                -- verdade ter ocorrido.
                IF NOT COALESCE(
                    (v_estrategia_nacional->>'estrategia') = v_store_config.national_shipping_strategy
                    AND (v_estrategia_nacional->>'minimo')::numeric = v_store_config.national_shipping_min
                    AND (v_estrategia_nacional->>'tipoDesconto') IS NOT DISTINCT FROM v_store_config.national_discount_type
                    AND (v_estrategia_nacional->>'valorDesconto')::numeric = v_store_config.national_discount_value
                    AND (v_estrategia_nacional->>'alcance') = v_store_config.national_benefit_scope,
                    false
                ) THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = format('Carimbo nacional da cotação: %s. Configuração atual: estrategia=%s min=%s tipo=%s valor=%s alcance=%s.',
                            v_estrategia_nacional::text, v_store_config.national_shipping_strategy, v_store_config.national_shipping_min,
                            COALESCE(v_store_config.national_discount_type, 'ausente'), v_store_config.national_discount_value, v_store_config.national_benefit_scope);
                END IF;

                -- EMENDA (revisão T1): as 5 colunas batendo não basta para
                -- acima_de_valor/desconto_na_mais_barata com mínimo > 0 --
                -- o `price` cacheado foi calculado em cima do SUBTOTAL de
                -- QUANDO A EDGE COTOU. Se o carrinho mudou depois (item
                -- removido, quantidade reduzida ou aumentada) e o subtotal
                -- ATUAL cruzou o mínimo para o outro lado, o `price`
                -- cacheado promete um grátis/desconto que o subtotal de
                -- agora não sustenta mais (ou nega um benefício que agora
                -- vale). subtotalCotacao ausente (edge sem esta migration,
                -- ou carimbo forjado com o campo omitido) é tratado como
                -- divergente -- falha fechada. Mínimo 0 nunca muda de lado
                -- (subtotal >= 0 é sempre verdadeiro), por isso fica de
                -- fora da checagem.
                IF v_store_config.national_shipping_strategy IN ('acima_de_valor', 'desconto_na_mais_barata')
                   AND v_store_config.national_shipping_min > 0
                   AND (
                       v_subtotal_cotacao IS NULL
                       OR (v_calculated_subtotal >= v_store_config.national_shipping_min)
                          IS DISTINCT FROM (v_subtotal_cotacao >= v_store_config.national_shipping_min)
                   )
                THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = format('Subtotal da cotação: %s. Subtotal atual: %s. Mínimo: %s.',
                            COALESCE(v_subtotal_cotacao::text, 'ausente'), v_calculated_subtotal, v_store_config.national_shipping_min);
                END IF;
                -- carimbo bate e o subtotal continua do mesmo lado do
                -- mínimo: v_shipping_validated (o `price` do cache) fica
                -- como está.
            END IF;
        END IF;

    ELSE
        -- FRETE V2 EMENDA (03/09): id não reconhecido — não é entrega local,
        -- não é cotação de transportadora, e sem CEP não há onde reconciliar.
        -- Antes caía em COALESCE(shipping_fee, 0): preço inventado ou zero.
        -- Falha fechada, como o resto do caminho do dinheiro.
        RAISE EXCEPTION 'Opção de entrega não reconhecida. Volte ao carrinho, calcule o frete e finalize de novo.'
            USING DETAIL = format('O id %s não é entrega local nem cotação gravada, e não há CEP de cotação para reconciliar.', p_shipping_option_id);
    END IF;

    -- 5. Coupon Validation
    IF p_coupon_code IS NOT NULL AND p_coupon_code != '' THEN
        SELECT id, value, type INTO v_coupon_id, v_coupon_val, v_coupon_type
        FROM public.coupons
        WHERE UPPER(code) = UPPER(p_coupon_code)
          AND active = true
          AND (valid_until IS NULL OR valid_until > now())
          AND (usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit)
          AND (min_purchase IS NULL OR v_calculated_subtotal >= min_purchase)
          FOR UPDATE;

        IF v_coupon_id IS NULL THEN
            -- Achado 16 do laudo (29/08): o WHERE acima junta TODAS as
            -- condições (ativa, validade, limite, mínimo) e um único RAISE
            -- respondia por todas: o cliente recusado por mínimo de carrinho
            -- lia "inválido ou expirado" e nunca soube o motivo. Descobre o
            -- PORQUÊ real e diz; a frase antiga fica só para a corrida
            -- residual (cupom mudou entre as duas consultas).
            SELECT active, valid_until, usage_limit, usage_count, min_purchase
            INTO v_cupom_recusado
            FROM public.coupons
            WHERE UPPER(code) = UPPER(p_coupon_code)
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'O cupom % não existe. Confira o código.', p_coupon_code;
            ELSIF NOT v_cupom_recusado.active THEN
                RAISE EXCEPTION 'O cupom % está desativado pela loja.', p_coupon_code;
            ELSIF v_cupom_recusado.valid_until IS NOT NULL AND v_cupom_recusado.valid_until <= now() THEN
                RAISE EXCEPTION 'O cupom % expirou em %.', p_coupon_code, to_char(v_cupom_recusado.valid_until, 'DD/MM/YYYY HH24:MI');
            ELSIF v_cupom_recusado.usage_limit IS NOT NULL AND v_cupom_recusado.usage_limit > 0 AND v_cupom_recusado.usage_count >= v_cupom_recusado.usage_limit THEN
                RAISE EXCEPTION 'O cupom % já atingiu o limite de usos.', p_coupon_code;
            ELSIF v_cupom_recusado.min_purchase IS NOT NULL AND v_cupom_recusado.min_purchase > v_calculated_subtotal THEN
                RAISE EXCEPTION 'O cupom % exige uma compra mínima de R$ %.', p_coupon_code, translate(to_char(v_cupom_recusado.min_purchase, 'FM999999999990.00'), '.', ',');
            ELSE
                RAISE EXCEPTION 'Cupom % inválido ou expirado.', p_coupon_code;
            END IF;
        END IF;

        IF v_coupon_type = 'percentage' THEN
            v_discount_amount := round((v_calculated_subtotal * v_coupon_val) / 100, 2);
        ELSE
            v_discount_amount := v_coupon_val;
        END IF;

        IF v_discount_amount > v_calculated_subtotal THEN
            v_discount_amount := v_calculated_subtotal;
        END IF;
    END IF;

    v_calculated_total := GREATEST(0, v_calculated_subtotal + v_shipping_validated - v_discount_amount);

    -- 6. Price Tampering Protection
    IF ABS(v_calculated_total - p_total_amount) > 0.05 THEN
        RAISE EXCEPTION 'Os valores do pedido mudaram. Atualize o carrinho e tente novamente.'
            USING DETAIL = format(
                'Divergência de total. Calculado: %s (subtotal %s + frete %s - desconto %s), Fornecido: %s. Autenticado: %s. Opção de frete: %s.',
                v_calculated_total, v_calculated_subtotal, v_shipping_validated,
                v_discount_amount, p_total_amount, (v_user_id IS NOT NULL),
                COALESCE(p_shipping_option_id, 'padrão')
            );
    END IF;

    -- 6-bis. O ENDEREÇO DA COMPRA FICA NO PEDIDO (20261229000000). Quem tem
    -- conta manda só o IDENTIFICADOR do endereço (p_address_id); sem esta
    -- cópia o pedido guardava só o ponteiro, e a tela e o painel liam o
    -- endereço ATUAL da conta: editar o endereço mudava o pedido já entregue,
    -- e apagá-lo (ON DELETE SET NULL) esvaziava o pedido. Copia o retrato do
    -- endereço da conta, NO INSTANTE da compra, para customer_data.address —
    -- a MESMA chave e as mesmas chaves que a convidada recebe (cep, street,
    -- number, neighborhood, city, state, complement) mais reference, que a
    -- ficha do pedido lê. Só quando:
    --   * há conta (v_user_id) — a convidada nunca dispara a cópia, nem
    --     mandando o id do endereço de outra pessoa;
    --   * não veio endereço digitado (v_address_data_sem_cpf IS NULL: o
    --     front de quem tem conta manda só {cpf} ou nada, e o CPF já foi
    --     separado acima) — o que o chamador mandou de verdade não é trocado;
    --   * não é retirada na loja (sem endereço de entrega).
    -- O dono do endereço foi provado no passo 1 e a leitura abaixo repete o
    -- filtro user_id = v_user_id: nunca copia endereço de outra pessoa.
    IF v_address_data_sem_cpf IS NULL
       AND v_user_id IS NOT NULL
       AND p_address_id IS NOT NULL
       AND p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN
        SELECT jsonb_strip_nulls(jsonb_build_object(
                   'cep', ua.cep,
                   'street', ua.street,
                   'number', ua.number,
                   'complement', ua.complement,
                   'neighborhood', ua.neighborhood,
                   'city', ua.city,
                   'state', ua.state,
                   'reference', ua.reference,
                   -- QUEM VAI RECEBER (20261399997000): o nome que a cliente digitou no endereço
                   -- (user_addresses.recipient_name). Sem ele a etiqueta e o painel só conheciam
                   -- quem comprou. Vazio ou só espaços vira NULL e o jsonb_strip_nulls o tira.
                   'recipient_name', NULLIF(btrim(ua.recipient_name), '')
               ))
          INTO v_address_data_sem_cpf
          FROM public.user_addresses ua
         WHERE ua.id = p_address_id AND ua.user_id = v_user_id;
    END IF;

    -- 7. Create Order Header
    BEGIN
        INSERT INTO public.marketplace_orders (
        user_id, total, shipping, payment_method, address_id,
        coupon_id, status, notes, customer_name, customer_data,
        subtotal, discount, coupon_code,
        idempotency_key
    ) VALUES (
        v_user_id, v_calculated_total, v_shipping_validated, p_payment_method, p_address_id,
        v_coupon_id, 'pending', p_observation, p_customer_name,
        jsonb_build_object(
            'whatsapp', p_customer_phone,
            'address_id', p_address_id,
            'address', v_address_data_sem_cpf,
            'shipping_option_id', p_shipping_option_id,
            'destination_cep', v_dest_cep
        )
        -- RETIRADA NA LOJA (20261169000000): o RETRATO do endereço físico
        -- da loja no instante da compra — o pedido não muda se a loja
        -- mudar de endereço depois (mesma régua do snapshot do endereço
        -- da cliente). O 2-ter já provou que ele não está vazio.
        || CASE WHEN p_shipping_option_id = 'store-pickup'
                THEN jsonb_build_object('pickup_address', btrim(v_store_config.store_address))
                ELSE '{}'::jsonb END,
        v_calculated_subtotal, v_discount_amount, p_coupon_code,
        p_idempotency_key
    ) RETURNING id INTO v_order_id;

    EXCEPTION
        WHEN unique_violation THEN
            -- A corrida PERDEU: a requisição gêmea com a MESMA chave
            -- commitou primeiro. Devolvo o pedido dela. Se a chave casar
            -- sem dono legítimo (compartilhamento de sessão entre contas),
            -- falho fechado: nenhum pedido nasce daqui.
            SELECT id INTO v_order_id
              FROM public.marketplace_orders
             WHERE idempotency_key = p_idempotency_key
               AND (v_user_id IS NULL OR user_id IS NOT DISTINCT FROM v_user_id);
            IF v_order_id IS NULL THEN
                RAISE EXCEPTION 'Não foi possível criar o pedido. Atualize a página e tente de novo.';
            END IF;
            RETURN v_order_id;
    END;

    -- 8. Atomic Inventory Update and Order Items Insertion
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item->>'product_id')::uuid;
        v_variant_id := (v_item->>'variant_id')::uuid;
        v_quantity := (v_item->>'quantity')::integer;

        IF v_variant_id IS NOT NULL THEN
            UPDATE public.product_variants
            SET stock_increment = stock_increment - v_quantity
            WHERE id = v_variant_id AND stock_increment >= v_quantity;

            GET DIAGNOSTICS v_rows_affected = ROW_COUNT;
            IF v_rows_affected = 0 THEN
                SELECT p.nome INTO v_item_name FROM public.produtos p JOIN public.product_variants v ON v.product_id = p.id WHERE v.id = v_variant_id;
                RAISE EXCEPTION 'Estoque insuficiente para o produto %', v_item_name;
            END IF;

            SELECT COALESCE(v.price_override, p.preco_venda), p.nome
            INTO v_db_price, v_item_name
            FROM public.produtos p
            JOIN public.product_variants v ON v.product_id = p.id
            WHERE v.id = v_variant_id;
        ELSE
            UPDATE public.produtos
            SET estoque = estoque - v_quantity
            WHERE id = v_product_id AND estoque >= v_quantity;

            GET DIAGNOSTICS v_rows_affected = ROW_COUNT;
            IF v_rows_affected = 0 THEN
                SELECT nome INTO v_item_name FROM public.produtos WHERE id = v_product_id;
                RAISE EXCEPTION 'Estoque insuficiente para o produto %', v_item_name;
            END IF;

            SELECT preco_venda, nome INTO v_db_price, v_item_name FROM public.produtos WHERE id = v_product_id;
        END IF;

        INSERT INTO public.marketplace_order_items (
            order_id, product_id, variant_id, quantity, price, product_name
        ) VALUES (
            v_order_id, v_product_id, v_variant_id, v_quantity, v_db_price, v_item_name
        );
    END LOOP;

    -- 9. Coupon Usage Update
    IF v_coupon_id IS NOT NULL THEN
        UPDATE public.coupons SET usage_count = usage_count + 1 WHERE id = v_coupon_id;
    END IF;

    RETURN v_order_id;
END;
$function$;

-- create_marketplace_order_v24: o corpo vivo da 20261399997000 com a guarda do pedido sem item (passo 0-ter-bis).
CREATE OR REPLACE FUNCTION public.create_marketplace_order_v24(p_items jsonb, p_total_amount numeric, p_shipping_cost numeric, p_payment_method text, p_address_id uuid, p_coupon_code text, p_customer_name text, p_customer_phone text, p_observation text, p_address_data jsonb, p_destination_cep text, p_shipping_option_id text, p_idempotency_key uuid DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_order_id uuid;
    v_item jsonb;
    v_product_id uuid;
    v_variant_id uuid;
    v_quantity integer;
    v_item_name text;
    v_rows_affected integer;
    -- 20261350000000 (ordem global das travas): ids do carrinho a trancar de uma vez, na ordem fixa.
    v_trava_variantes uuid[] := ARRAY[]::uuid[];
    v_trava_produtos uuid[] := ARRAY[]::uuid[];

    v_db_price numeric;
    v_db_stock integer;
    v_calculated_subtotal numeric := 0;
    v_calculated_total numeric := 0;
    v_discount_amount numeric := 0;
    v_coupon_id uuid;

    v_store_config RECORD;
    v_shipping_validated numeric;
    v_frete_gratis boolean;
    v_has_free_shipping_item boolean := false;
    v_free_shipping_min numeric;
    v_dest_cep text;

    -- R3-3 (20261170000000): a revisão das credenciais de frete carimbada
    -- na opção de cache no instante da cotação (v_revisao_credenciais), e a
    -- revisão ATUAL da loja (v_revisao_atual, lida de
    -- store_shipping_credentials provider='_revisao' logo abaixo, dentro do
    -- ramo de cotação de transportadora). As duas ficam NULL fora desse
    -- ramo -- local-delivery e store-pickup não usam cache de cotação.
    v_revisao_credenciais text;
    v_revisao_atual text;

    -- T1 (20261171000000, estratégias de frete local e nacional): o
    -- carimbo estrategiaNacional da opção de cache (v_estrategia_nacional,
    -- lido na MESMA linha de v_revisao_credenciais) e a estratégia
    -- "espelho" que a cópia legada teria produzido a partir do
    -- free_shipping_min ATUAL (v_espelho_strategy, calculada uma única vez
    -- logo no início do bloco 4) -- usadas só no ramo de cotação de
    -- transportadora, para aceitar cotação sem carimbo (edge anterior a
    -- esta migration) apenas enquanto a configuração nacional ainda é o
    -- espelho legado.
    v_estrategia_nacional jsonb;
    v_espelho_strategy text;
    -- EMENDA (revisão T1, 23/09): o subtotal (preços do BANCO) com que a
    -- edge aplicou a estratégia no instante da cotação, lido da MESMA linha
    -- do cache -- usado só para pegar carrinho que mudou de lado do mínimo
    -- (acima_de_valor/desconto_na_mais_barata) DEPOIS de cotado.
    v_subtotal_cotacao numeric;

    v_coupon_type text;
    v_cupom_recusado RECORD;
    v_coupon_val numeric;

    -- O PORTÃO DE ENTREGA (20261039000000): onde se cotou × onde se entrega.
    v_cep_de_cotacao text;
    v_cep_de_entrega text;

    -- 2-ter (20261168000000, revisão B4): o id da opção de entrega
    -- NORMALIZADO uma única vez — NULLIF(btrim(...)) — lido por TODAS as
    -- comparações do bloco 2-ter (NULL, flat-fee, local-delivery). O
    -- bloco 4 segue lendo o parâmetro cru, VERBATIM (fora do escopo).
    v_opcao text := NULLIF(btrim(p_shipping_option_id), '');

    -- A LOJA ESCOLHE COMO ENTREGA NA CIDADE (20261244000000, 16/10/2026): a coluna
    -- store_config.local_delivery_enabled (padrão true) desliga a ENTREGA PRÓPRIA
    -- ("Só retiro"). v_so_retirada = entrega própria desligada. v_retirada_livre =
    -- só retiro E a opção escolhida é exatamente 'store-pickup' (id canônico, sem
    -- normalizar): então a retirada vale para QUALQUER CEP (a cliente busca na
    -- loja) e as provas de "CEP local" abaixo deixam de valer SÓ para ela. As duas
    -- nascem false e só mudam depois que o passo 2 lê a configuração.
    v_so_retirada boolean := false;
    v_retirada_livre boolean := false;

    -- CPF DO DESTINATARIO (23/09/2026, migration 20261172000000): o
    -- Melhor Envio exige to.document (CPF de pessoa fisica) para inserir
    -- o frete no carrinho e emitir a etiqueta de envio nacional
    -- (docs.melhorenvio.com.br/reference/inserir-fretes-no-carrinho). O
    -- CPF viaja dentro do jsonb ja existente p_address_data.cpf -- SEM
    -- parametro novo na assinatura. v_address_data_sem_cpf e o mesmo
    -- splice da v23 (ver comentario la): tira 'cpf' do objeto de endereco
    -- ANTES de grava-lo como customer_data.address, para nao apagar o
    -- endereco que o mapper do front le (src/lib/mappers.ts,
    -- addressSource).
    v_address_data_sem_cpf jsonb := CASE
        WHEN p_address_data IS NULL THEN NULL
        WHEN jsonb_typeof(p_address_data) <> 'object' THEN p_address_data
        WHEN (p_address_data - 'cpf') = '{}'::jsonb THEN NULL
        ELSE (p_address_data - 'cpf')
    END;

    -- CPF DO DESTINATARIO, continuacao: digitos extraidos aqui SEMPRE
    -- (independente da modalidade de frete) -- so USADOS (validados e
    -- gravados) quando v_opcao e transportadora, na checagem logo DEPOIS
    -- do END IF; que fecha o 2-ter (fora dele, de proposito -- contrato da
    -- 20261171 pede para nao mexer no 2-ter).
    -- AUSENTE = segue sem CPF: o app velho, sem o front atualizado para
    -- mandar o campo, continua fechando pedido de transportadora
    -- exatamente como hoje -- esta migration nao pode travar o checkout
    -- de quem ainda nao recebeu o front novo (ver "JANELA DE PUBLICACAO"
    -- no cabecalho). PRESENTE e mal-formado = recusa, sempre -- nunca
    -- grava lixo que a etiqueta rejeitaria na hora de emitir. Digitos
    -- verificadores conferidos aqui (Receita Federal, modulo 11) sao
    -- defesa em profundidade -- o FRONT tambem confere (src/lib/cpf.ts).
    v_customer_cpf_digits text := NULLIF(regexp_replace(COALESCE(p_address_data->>'cpf', ''), '\D', '', 'g'), '');
    v_cpf_digitos int[];
    v_cpf_soma1 integer;
    v_cpf_soma2 integer;
    v_cpf_dv1 integer;
    v_cpf_dv2 integer;
BEGIN

    -- 0. IDEMPOTÊNCIA DA CRIAÇÃO (laudo caça-bugs do molde, 31/08/2026, A1):
    -- a rede pode cair DEPOIS do commit deste pedido. A retentativa honesta
    -- (mesmo clique repetido, F5, mesmo navegador) REPETE a chave da compra
    -- e tem de receber o pedido que JÁ NASCEU — não criar um gêmeo com
    -- estoque e cupom debitados em dobro. Convidado não tem user_id para
    -- amarrar: a chave uuid aleatória É o segredo da compra. Quem está
    -- logado só recupera pedido próprio.
    IF p_idempotency_key IS NOT NULL THEN
        -- A MESMA CHAVE ESPERA A PRIMEIRA TERMINAR (20261350000000, D3). Sem esta trava, o reenvio que
        -- chega enquanto o primeiro ainda grava nao acha pedido aqui, espera a trava de linha do item,
        -- le o estoque ja baixado e e recusado (estoque ou cupom no limite) ANTES do INSERT, onde o
        -- indice unico marketplace_orders_chave_da_compra_unica devolveria o pedido do primeiro. Com
        -- ela, o segundo so confere a chave DEPOIS do commit (ou do rollback) do primeiro. E
        -- transacional (solta no commit ou no rollback) e e pela CHAVE: chaves diferentes e compra sem
        -- chave nao esperam por ninguem.
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_online:' || p_idempotency_key::text, 0));

        SELECT id INTO v_order_id
          FROM public.marketplace_orders
         WHERE idempotency_key = p_idempotency_key
           AND (v_user_id IS NULL OR user_id IS NOT DISTINCT FROM v_user_id);
        IF v_order_id IS NOT NULL THEN
            RETURN v_order_id;
        END IF;
    END IF;

    -- 0-bis. FORMA DE PAGAMENTO DESLIGADA NA LOJA (formas de pagamento por
    -- loja, 25/09/2026 — revisão do desenho por um crítico externo, item B3):
    -- DEPOIS do passo 0 (idempotência), de propósito — o retry de um pedido
    -- que JÁ EXISTE (mesma chave) tem de voltar o pedido que já nasceu, mesmo
    -- que a loja tenha desligado esta forma de pagamento DEPOIS da compra
    -- confirmada; só pedido NOVO passa por aqui.
    -- public.forma_de_pagamento_aceita(p_metodo) é a fonte única: 'online'
    -- olha store_config.pagamento_online; 'pix'/'card'/'cash' olham
    -- store_config.formas_pagamento_entrega; qualquer outro valor de
    -- p_payment_method devolve false. A mensagem é TEXTO puro, sem prefixo
    -- de código — mesmo padrão de recusaDoPedido.ts (ver o cabeçalho daquele
    -- arquivo): casada por regex sobre `message`, nunca por ERRCODE.
    IF NOT public.forma_de_pagamento_aceita(p_payment_method) THEN
        RAISE EXCEPTION 'Esta forma de pagamento não está disponível nesta loja. Escolha outra.';
    END IF;

    -- 0-ter. PAGAR PELO APP EXIGE CONTA (20261384000000; decisão do dono de 16/08/2026: "pagar pelo
    -- site/app exige conta"). O front já rebaixa online -> pix para quem não tem sessão e a edge
    -- criar-pagamento recusa o convidado, mas ESTA função é executável por anon (a chave anon é pública):
    -- chamada direto com 'online' e sem sessão, ela criava o pedido pending/aguardando e BAIXAVA o estoque
    -- na hora; o estoque só voltava na varredura de expiração (~30 min), e repetir a chamada deixava
    -- produtos "esgotados" sem conta nenhuma. A recusa vem AQUI, DEPOIS do passo 0 (o retry de um pedido
    -- que já nasceu, mesma chave, continua devolvendo o mesmo pedido) e do 0-bis (loja com o pagamento pelo
    -- app desligado mantém a frase dela, e entrar na conta não resolveria), e ANTES de qualquer leitura de
    -- carrinho, trava de linha, INSERT, baixa de estoque ou uso de cupom. v_user_id é auth.uid(): nulo para
    -- anon e para service_role; quem tem sessão (JWT de usuário) passa como antes. Só o meio 'online'
    -- (forma_de_pagamento_aceita, acima, só deixa chegar aqui os textos exatos online/pix/card/cash):
    -- pix/card/cash (pagar na entrega) e a v23 NÃO mudam, e o convidado com entrega local ou retirada
    -- continua comprando. Texto em português, sem prefixo de código (padrão de recusaDoPedido.ts: casado por
    -- regex sobre `message`, P0001); o identificador estável da recusa vai no DETAIL.
    IF p_payment_method = 'online' AND v_user_id IS NULL THEN
        RAISE EXCEPTION 'Para pagar pelo app é preciso entrar na sua conta. Sem conta, escolha pagar na retirada ou na entrega.'
            USING DETAIL = 'pedido_pelo_app_exige_conta: pagamento pelo app sem sessão (auth.uid() nulo); nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-ter-bis. O PEDIDO SEM ITEM NÃO NASCE (20261696000000; caça de 02/12/2026). Esta função é executável por anon (a chave anon é
    -- pública) e, até aqui, p_items = '[]' (ou NULL) passava por tudo: o laço do passo 3 roda zero vezes, o subtotal é 0, a retirada tem
    -- frete 0 e a conferência do total aceita 0 contra 0 — nascia pedido de R$ 0,00 SEM NENHUM ITEM (na entrega própria, só com o frete;
    -- na v24 pelo app, o pedido de só-frete seguia para a cobrança). Dez deles ocupavam as 10 vagas de pedido de visitante em 72 h (0-quater,
    -- abaixo) e a loja passava a recusar todo visitante de verdade. A lista de itens tem de SER uma lista e ter ao menos um item.
    -- POSIÇÃO: DEPOIS do passo 0 (o retry de um pedido que já nasceu, mesma chave, continua devolvendo o MESMO pedido), do 0-bis e do 0-ter;
    -- ANTES do 0-quater (que já lê p_items e estouraria erro cru de jsonb com um objeto ou um escalar), do advisory lock do visitante e de
    -- qualquer leitura de carrinho, trava de linha, INSERT, baixa de estoque ou uso de cupom: a recusa não escreve nem reserva nada.
    -- UMA expressão só, sem OR: o Postgres não garante a ordem de avaliação do OR, e jsonb_array_length estoura (22023) com o que não é lista.
    -- O CASE troca "nulo" e "não é lista" por uma lista vazia ANTES de medir (jsonb_typeof(NULL) é NULL, e NULL = 'array' cai no ELSE).
    -- FRASE: a MESMA que o app já conhece para o item inválido (recusaDoPedido.ts: reconferir_carrinho, "volte ao carrinho e confira"), porque
    -- o pedido provadamente não nasceu e a saída é conferir o carrinho; frase nova cairia em conferir_antes ("Ver meus pedidos") sobre um
    -- pedido que não existe. O motivo estável (pedido_sem_item) vai no DETAIL, como as demais recusas (P0001, sem ERRCODE).
    IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN
        RAISE EXCEPTION 'Quantidade inválida para um dos itens.'
            USING DETAIL = 'pedido_sem_item: p_items nulo, vazio ou que não é uma lista de itens; nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-ter-ter. O ITEM MALFORMADO E A LISTA GRANDE DEMAIS TAMBÉM NÃO ENTRAM (20261696000000; 2ª caça de 02/12/2026, a mesma porta). O 0-ter-bis só vê
    -- se p_items é uma lista com algo dentro; o CONTEÚDO seguia sem conferência, com dois furos. (1) SEM TETO DE LINHAS: o teto de 10 unidades do
    -- visitante (0-quater) soma (quantity)::integer e ignora o que é nulo, então 50.000 linhas sem quantity somavam 0 e passavam; o visitante
    -- pegava o advisory lock GLOBAL pedido_visitante_na_entrega e o laço de travas do passo 3 trancava a linha do produto escolhido, e os dois
    -- ficavam presos até o statement_timeout: toda compra de visitante na entrega ou retirada da loja e toda compra daquele produto esperavam
    -- (quem chama é qualquer um com a chave anon). (2) QUANTITY NULA PASSAVA: v_quantity nulo faz "v_quantity <= 0" dar NULL (não recusa) e o total
    -- virar 0; o pedido só não nascia por acidente (marketplace_orders.subtotal é NOT NULL e a baixa "estoque >= NULL" não casa linha), com o erro
    -- cru do Postgres. A REGRA: recusa quando p_items tem mais de 100 linhas ou quando alguma linha não é um objeto com product_id (texto) e
    -- quantity (NÚMERO inteiro de 1 a 2147483647, o que cabe no integer da conta). Nulo, ausente, texto (inclusive "2"), booleano, fracionário
    -- (1.5, 2.0), zero e negativo caem aqui; o app só manda número inteiro (CartItem.quantity: number, zod int positivo até 500).
    -- O 100 é decisão desta migration: o carrinho do app NÃO limita linhas (limita 500 unidades por linha); a maior compra legítima conhecida é a
    -- grade de até 60 variações do mesmo produto (MAX_LINHAS_DA_GRADE) e 100 a cobre com folga. Errar para baixo recusa a cliente com mais de 100
    -- linhas (a frase manda conferir o carrinho; o conserto é uma migration com o número maior); errar para cima deixa o laço de travas rodar mais.
    -- POSIÇÃO: logo depois do 0-ter-bis, DEPOIS do passo 0 (o retry de um pedido que já nasceu continua devolvendo o MESMO pedido) e ANTES do
    -- 0-quater (que soma p_items e pega o advisory lock), da trava das linhas e de qualquer escrita: a recusa não trava nem reserva nada.
    -- ORDEM: o CASE confere o TAMANHO antes de varrer (jsonb_array_length é leitura do cabeçalho; 50.000 linhas nunca são percorridas) e cada WHEN só
    -- roda se o anterior não recusou (o Postgres não garante a ordem do OR; o CASE sim): o cast para numeric só vê um número, a expressão regular só vê
    -- o texto de um número; os PARÊNTESES em volta do CASE são obrigatórios (o plpgsql encerra a condição do IF no primeiro THEN fora de
    -- parênteses, e o do WHEN a cortaria no meio) (linha que não é objeto: "->" devolve NULL e cai no WHEN do product_id). Mesma frase do 0-ter-bis (recusaDoPedido.ts: reconferir_carrinho), motivo estável pedido_item_invalido no DETAIL (P0001).
    IF (CASE
         WHEN jsonb_array_length(p_items) > 100 THEN true
         ELSE EXISTS (
           SELECT 1
             FROM jsonb_array_elements(p_items) AS e
            WHERE NOT (CASE
                         WHEN jsonb_typeof(e->'product_id') IS DISTINCT FROM 'string' THEN false
                         WHEN jsonb_typeof(e->'quantity') IS DISTINCT FROM 'number' THEN false
                         WHEN (e->>'quantity') !~ '^[1-9][0-9]{0,9}$' THEN false
                         WHEN (e->'quantity')::numeric > 2147483647 THEN false
                         ELSE true
                       END)
         )
       END) THEN
        RAISE EXCEPTION 'Quantidade inválida para um dos itens.'
            USING DETAIL = 'pedido_item_invalido: p_items com mais de 100 linhas, ou com linha que não é um objeto com product_id (texto) e quantity (número inteiro de 1 a 2147483647); nenhum pedido criado, nada reservado.';
    END IF;

    -- 0-quater. O FREIO DO PEDIDO DE VISITANTE FORA DO PAGAMENTO ONLINE (20261394000000). Decisão do dono, 27/10/2026:
    -- "visitante sem conta leva no máximo 10 unidades por pedido e, se a loja tiver muitos pedidos de visitante
    -- esperando, o próximo entra na conta". Esta função é executável por anon (a chave anon é pública) e BAIXA O
    -- ESTOQUE na criação; pedido de visitante pagando na entrega/retirada não tem reserva que expire (o pedido fica
    -- pending até a lojista mexer), então sem freio uma chamada direta esvazia o estoque sem conta nenhuma.
    -- POSIÇÃO: DEPOIS do passo 0 (o retry de um pedido que já nasceu, mesma chave, devolve o MESMO pedido e nunca é
    -- recusado), do 0-bis e, na v24, do 0-ter; ANTES de qualquer leitura de carrinho, trava de linha, INSERT, baixa
    -- de estoque ou cupom (a recusa não reserva nada). Só vale para quem não tem sessão (v_user_id nulo: anon e
    -- service_role) e para o meio que NÃO é 'online'; pedido de usuário logado e pagamento online não mudam em nada.
    -- ERRO: como as demais recusas, RAISE EXCEPTION sem ERRCODE (P0001) com a frase em português no message (o front
    -- casa por regex em src/lib/recusaDoPedido.ts) e o identificador estável no DETAIL.
    -- (a) ENDEREÇO SALVO NÃO É DE VISITANTE (achado 3 do relatório de segurança do banco, 27/10/2026): o passo 1 só
    -- confere o dono do endereço quando há sessão; sem sessão o p_address_id ia direto para marketplace_orders.address_id
    -- e o rastreio por código lia o endereço de OUTRA pessoa. O checkout do visitante nunca manda p_address_id (o
    -- front manda addressId só para quem está logado; o visitante manda o endereço em p_address_data): recusa com a
    -- MESMA frase do passo 1, que o front já classifica (trocar_endereco).
    IF p_address_id IS NOT NULL AND v_user_id IS NULL THEN
        RAISE EXCEPTION 'Endereço inválido ou não pertence ao usuário.'
            USING DETAIL = 'endereco_invalido: pedido sem sessão (auth.uid() nulo) não pode apontar para endereço salvo (p_address_id); nenhum pedido criado, nada reservado.';
    END IF;

    IF v_user_id IS NULL AND p_payment_method IS DISTINCT FROM 'online' THEN
        -- (b) TETO DE UNIDADES: no máximo 10 por pedido, somando as linhas. É o MESMO cast do laço do passo 3
        -- ((v_item->>'quantity')::integer): o que o laço aceitaria como quantidade (inclusive formas como '0xFF' ou '1_0'
        -- que o Postgres 16+ aceita) é contado aqui, e o que ele recusaria (texto que não é inteiro) estoura o mesmo erro
        -- de sempre; quantidade zero ou negativa não soma (o passo 3 a recusa depois).
        IF (SELECT COALESCE(sum(GREATEST((e->>'quantity')::integer, 0)), 0)
              FROM jsonb_array_elements(p_items) AS e) > 10 THEN
            RAISE EXCEPTION 'Sem entrar na conta, o pedido aceita até 10 unidades. Entre na conta para comprar mais.'
                USING DETAIL = 'visitante_teto_unidades: pedido sem sessão (auth.uid() nulo) fora do pagamento online com mais de 10 unidades somadas; nenhum pedido criado, nada reservado.';
        END IF;

        -- (c) TETO DA LOJA: no máximo 10 pedidos de visitante pendentes, fora do pagamento online, nas últimas 72 horas.
        -- O advisory lock transacional (sem tabela nova) serializa a contagem e o INSERT dos pedidos de visitante: duas
        -- chamadas simultâneas não passam juntas pela mesma vaga; o lock solta no commit ou no rollback. Ordem de
        -- travas da função: chave de idempotência, depois este lock, depois as linhas do carrinho (passo 3). Só quem
        -- não tem sessão e não paga online chega aqui; os demais nunca esperam por ele.
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_visitante_na_entrega', 0));
        IF (SELECT count(*)
              FROM public.marketplace_orders
             WHERE user_id IS NULL
               AND status = 'pending'
               AND payment_method IS DISTINCT FROM 'online'
               AND created_at > now() - interval '72 hours') >= 10 THEN
            RAISE EXCEPTION 'Estamos com muitos pedidos aguardando agora. Entre na conta para finalizar o seu.'
                USING DETAIL = 'visitante_teto_da_loja: a loja já tem 10 ou mais pedidos de visitante pendentes, fora do pagamento online, nas últimas 72 horas; nenhum pedido criado, nada reservado.';
        END IF;
    END IF;

    -- 1. Address Ownership Check (Only if user is logged in)
    IF p_address_id IS NOT NULL AND v_user_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM user_addresses WHERE id = p_address_id AND user_id = v_user_id) THEN
            RAISE EXCEPTION 'Endereço inválido ou não pertence ao usuário.';
        END IF;
    END IF;

    -- 2. Store Config
    SELECT * INTO v_store_config FROM public.store_config WHERE id = 1;

    -- ENTREGA PRÓPRIA DESLIGADA (20261244000000): coluna ausente ou NULL conta como
    -- LIGADA (COALESCE true) -- loja que nunca mexeu em nada se comporta como antes.
    v_so_retirada := (COALESCE(v_store_config.local_delivery_enabled, true) = false);
    v_retirada_livre := (v_so_retirada AND p_shipping_option_id IS NOT DISTINCT FROM 'store-pickup');

    -- 2-bis. O PORTÃO DE ENTREGA MORA AQUI (laudo caça-bugs do molde,
    -- 31/08/2026, A2 + item E). Até hoje a regra do convidado (só entrega
    -- local, decisão do Gabriel de 30/08) e a cobertura da loja
    -- (store_config.shipping_coverage) existiam SÓ na tela: chamando esta
    -- RPC direto, QUALQUER CEP passava — e o caminho flat-fee-* nem olhava
    -- CEP. O comentário do cep-local.ts ("a decisão final é do servidor")
    -- era aspiração; a partir daqui é verdade.
    --
    -- CEP DE ENTREGA verdadeiro, na ordem de confiança: o CEP digitado do
    -- convidado (address_data.cep — é para ONDE a mercadoria vai), o CEP do
    -- endereço do logado (linha própria, dono provado no passo 1), e só por
    -- último o CEP da cotação. O CEP DE COTAÇÃO é o que o frete cobrado
    -- promete — os dois sendo iguais é o que a reconciliação cobra.
    v_cep_de_cotacao := NULLIF(regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g'), '');
    v_cep_de_entrega := NULLIF(regexp_replace(COALESCE(p_address_data->>'cep', ''), '\D', '', 'g'), '');
    IF v_cep_de_entrega IS NULL AND v_user_id IS NOT NULL AND p_address_id IS NOT NULL THEN
        SELECT NULLIF(regexp_replace(cep, '\D', '', 'g'), '') INTO v_cep_de_entrega
          FROM public.user_addresses
         WHERE id = p_address_id AND user_id = v_user_id;
    END IF;
    IF v_cep_de_entrega IS NULL THEN
        v_cep_de_entrega := v_cep_de_cotacao;
    END IF;

    -- RECONCILIAÇÃO (item E do laudo): frete cotado para A não pode cobrar
    -- entrega em B. Cotação AUSENTE não contradiz destino nenhum — frete
    -- grátis e taxa fixa sem passagem pela calculadora chegam aqui sem ela,
    -- e o portão de baixo é quem policia esses caminhos.
    IF v_cep_de_cotacao IS NOT NULL AND v_cep_de_entrega IS NOT NULL
       AND v_cep_de_cotacao <> v_cep_de_entrega THEN
        RAISE EXCEPTION 'O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.'
            USING DETAIL = format('Cotação para o CEP %s, entrega para o CEP %s.', v_cep_de_cotacao, v_cep_de_entrega);
    END IF;

    -- CONVIDADO SÓ ENTREGA LOCAL (decisão do Gabriel, 30/08/2026): fora da
    -- área local exige conta — sem cadastro não existe rastreio honesto do
    -- pedido. Sem origem configurada, o aviso é o certo: a loja ainda nem
    -- consegue cotar entrega (B1 do laudo).
    IF v_user_id IS NULL THEN
        IF v_cep_de_entrega IS NULL THEN
            RAISE EXCEPTION 'Informe o CEP de entrega.'
                USING DETAIL = 'Pedido de convidado sem CEP de entrega nenhum.';
        END IF;
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Convidado exige entrega local, mas a loja não tem CEP de origem.';
        END IF;
        -- 20261244000000: em "Só retiro" a retirada é livre de CEP (v_retirada_livre); toda
        -- outra opção do convidado continua exigindo o CEP local, como sempre.
        IF NOT v_retirada_livre AND NOT public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range) THEN
            RAISE EXCEPTION 'Compra sem conta é só com entrega na cidade da loja. Entre na sua conta para receber em outro endereço.'
                USING DETAIL = format('CEP %s fora da faixa local (origem %s).', v_cep_de_entrega, v_store_config.origin_cep);
        END IF;
    END IF;

    -- COBERTURA LOCAL (shipping_coverage = 'local') VALE PARA TODOS: loja
    -- que só entrega na cidade não aceita pedido para fora — nem de cliente
    -- logado, nem de frete grátis passando por cima do portão. Com entrega
    -- desconhecida (nem endereço, nem cotação), falha fechada.
    IF v_store_config.shipping_coverage = 'local' THEN
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Cobertura local exige CEP de origem configurado.';
        END IF;
        IF v_cep_de_entrega IS NULL THEN
            RAISE EXCEPTION 'Informe o CEP de entrega.'
                USING DETAIL = 'Pedido com cobertura local e sem CEP de entrega nenhum.';
        END IF;
        -- 20261244000000: mesma exceção -- a retirada em "Só retiro" vale para qualquer CEP
        -- mesmo com a cobertura em "só a cidade" (a cliente vem buscar na loja).
        IF NOT v_retirada_livre AND NOT public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range) THEN
            RAISE EXCEPTION 'Esta loja só faz entrega na cidade dela. Confira o CEP de entrega.'
                USING DETAIL = format('CEP %s fora da faixa local com cobertura local.', v_cep_de_entrega);
        END IF;
    END IF;

    -- 2-ter. A MODALIDADE DO FRETE MANDA NO MEIO DE PAGAMENTO (regra do
    -- dono, 21/09/2026): envio por TRANSPORTADORA — qualquer id que não
    -- seja "local-delivery" (melhor-envio-*, frenet-*, o gratuito externo
    -- "free-shipping-promo" que a edge calculate-shipping devolve no
    -- caminho de transportadora; INDEPENDENTE DO PREÇO) — exige pagamento
    -- ANTECIPADO. Tudo aqui é provado ANTES do ramo do frete grátis do
    -- bloco 4: o preset gratuito zera o preço SEM validar o id da opção,
    -- e era por esse buraco que um 'local-delivery' forjado (ou um pedido
    -- de transportadora "na entrega", ou um pedido de fora da cidade SEM
    -- escolha nenhuma) nascia com frete R$ 0.
    -- SEM ESCOLHA (EMENDA desta migration): opção ausente NÃO nasce, em
    -- QUALQUER CEP — com ou sem frete grátis, o preset gratuito do bloco 4
    -- não substitui a escolha. Mesma frase do ELSIF do bloco 4: o
    -- classificador do front (src/lib/recusaDoPedido.ts) casa por ela —
    -- leva de volta ao carrinho, onde a calculadora está.
    -- NORMALIZAÇÃO (revisão B4 do parecer): TODAS as comparações daqui
    -- leem v_opcao (o id com btrim/NULLIF aplicados UMA vez, no DECLARE) —
    -- ' local-delivery' e ' flat-fee-1' (espaços de sobra) caem na regra
    -- CERTA. 'LOCAL-DELIVERY' em maiúsculas NÃO casa 'local-delivery' e
    -- cai no ramo transportadora: fail-closed (recusa em vez de aceitar),
    -- aceitável e documentado. O bloco 4 abaixo continua VERBATIM lendo o
    -- parâmetro cru — fora do escopo desta migration.
    IF v_opcao IS NULL THEN
        RAISE EXCEPTION 'Escolha uma opção de entrega antes de finalizar o pedido.'
            USING DETAIL = 'Pedido sem opção de entrega: o servidor não inventa frete nem cobra taxa da loja.';
    ELSIF v_opcao LIKE 'flat-fee-%' THEN
        -- Mesma frase do ELSIF antigo do bloco 4, agora provada ANTES do
        -- gratuito: taxa fixa não existe mais (payload velho ou forjado).
        RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
            USING DETAIL = format('O id %s é de taxa fixa, que não existe mais; o servidor não cobra shipping_fee da loja.', v_opcao);
    ELSIF v_opcao = 'local-delivery' THEN
        -- ENTREGA PRÓPRIA DESLIGADA (20261244000000): a loja está em "Só retiro" e a entrega
        -- própria não existe mais. Quem ainda manda 'local-delivery' (app de antes, carrinho
        -- aberto, chamada direta) recebe a MESMA frase que o app já classifica como "volte ao
        -- carrinho e escolha outra entrega"; o DETAIL diz o porquê. Antes de qualquer outra prova.
        IF v_so_retirada THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'entrega_propria_desligada';
        END IF;
        -- Localidade com o CEP DE ENTREGA verificado no servidor
        -- (v_cep_de_entrega: endereço de dono provado no passo 1, o
        -- CEP digitado do convidado, ou a cotação como último recurso)
        -- contra origin_cep/local_cep_range da store_config — o mesmo
        -- public.is_local_cep do ELSIF do bloco 4 (que continua lá),
        -- só que ANTES do gratuito. FAIL-CLOSED nas duas pontas (revisão
        -- A1 do parecer): origem AUSENTE é recusada ANTES do teste — o
        -- SELECT INTO do passo 2 não reclama linha ausente. CONTRATO FONTE
        -- da is_local_cep (baseline
        -- 20260806000000_baseline_do_schema_vivo.sql:3128): IMMUTABLE e
        -- NÃO STRICT — origem/destino vazio devolve FALSE (nunca NULL) e
        -- faixa NULL é SEMÂNTICA VÁLIDA (compara os 5 primeiros dígitos de
        -- origem e destino; NÃO há, nem deve haver, bloqueio de faixa
        -- NULL). Aqui o predicado é a forma fail-closed —
        -- COALESCE(..., false) = false — defesa em profundidade: se a
        -- função um dia virar STRICT ou devolver NULL, NULL vira false,
        -- que RECUSA em vez de passar.
        -- A frase da origem ausente é a MESMA JÁ CLASSIFICADA do 2-bis
        -- (entrar_na_conta no front). O 2-bis pré-existente acima não foi
        -- expandido (gate de verificação separado, fora do escopo).
        -- Sem CEP de entrega nenhum: falha fechada. Mesma frase do ELSIF:
        -- o classificador do front (src/lib/recusaDoPedido.ts) casa por
        -- ela. O DETAIL faz local_cep_range::text EXPLÍCITO (revisão A2):
        -- sem o cast, coluna numérica faria o '' da COALESCE resolver
        -- para numeric e o erro de cast só apareceria NO DIA da recusa.
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Entrega local exige CEP de origem configurado.';
        END IF;
        IF v_cep_de_entrega IS NULL
           OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range), false) = false THEN
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('id local-delivery com CEP de entrega %s fora da área local (origem %s, faixa %s) — provado antes do ramo do frete grátis.',
                    COALESCE(v_cep_de_entrega, 'ausente'), COALESCE(v_store_config.origin_cep, ''), COALESCE(v_store_config.local_cep_range::text, ''));
        END IF;
    ELSIF v_opcao = 'store-pickup' THEN
        -- RETIRADA NA LOJA (20261169000000): a cliente busca o pedido no
        -- endereço físico da loja — frete ZERO, e o pagamento segue as
        -- MESMAS regras da entrega local (é modalidade da própria loja,
        -- não de transportadora: nenhuma restrição de meio aqui, igual ao
        -- ramo local-delivery acima). O servidor REVALIDA, fail-closed, os
        -- requisitos que a edge calculate-shipping usa para OFERECER a
        -- opção — a oferta da edge é conveniência, a regra mora aqui:
        --   1. id CANÔNICO: o bloco 4 e o customer_data leem o parâmetro
        --      CRU; ' store-pickup' (espaço de sobra) validaria aqui pelo
        --      v_opcao e nasceria sem o retrato do endereço — recusado.
        --   2. a loja HABILITOU a retirada: a chave 'store-pickup' em
        --      enabled_shipping_methods. NULL/vazio = desligada. O
        --      COALESCE(... = ANY(...), false) é a forma fail-closed: um
        --      elemento NULL no array faz o = ANY devolver NULL quando a
        --      chave não está lá, e NULL não pode passar por "habilitada".
        --   3. a loja tem ENDEREÇO FÍSICO (store_address com btrim não
        --      vazio, coluna da 20261167000000) — é ele que vai para o
        --      pedido como pickup_address.
        --   4. o CEP de entrega é LOCAL (a MESMA prova do local-delivery,
        --      com as mesmas frases já classificadas pelo front): a
        --      retirada é oferta para quem é da área da loja.
        IF p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = format('id de retirada fora da forma canônica: %s.', p_shipping_option_id);
        END IF;
        IF COALESCE('store-pickup' = ANY(COALESCE(v_store_config.enabled_shipping_methods, '{}'::text[])), false) = false THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'A loja não habilitou a retirada na loja (chave store-pickup ausente de enabled_shipping_methods).';
        END IF;
        IF NULLIF(btrim(COALESCE(v_store_config.store_address, '')), '') IS NULL THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = 'Retirada na loja exige o endereço físico da loja (store_address) preenchido.';
        END IF;
        IF COALESCE(v_store_config.origin_cep, '') = '' THEN
            RAISE EXCEPTION 'A loja ainda está configurando a entrega. Fale com a loja.'
                USING DETAIL = 'Retirada na loja exige CEP de origem configurado.';
        END IF;
        -- 20261244000000: em "Só retiro" (v_retirada_livre) o CEP não precisa ser local -- só
        -- precisa existir. Nos outros modos a retirada segue só para a área local.
        IF v_cep_de_entrega IS NULL
           OR (NOT v_retirada_livre AND COALESCE(public.is_local_cep(v_store_config.origin_cep, v_cep_de_entrega, v_store_config.local_cep_range), false) = false) THEN
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('id store-pickup com CEP de entrega %s fora da área local (origem %s, faixa %s) — a retirada na loja é só para a área local.',
                    COALESCE(v_cep_de_entrega, 'ausente'), COALESCE(v_store_config.origin_cep, ''), COALESCE(v_store_config.local_cep_range::text, ''));
        END IF;
    ELSE
        -- A v24 é a RPC do pagamento ANTECIPADO: transportadora
        -- combina com 'online' (PIX pago no app; pagamento online
        -- exige conta, P6) e com MAIS NINGUÉM — pix/card/cash
        -- prometem dinheiro na porta de um correio de outra cidade.
        IF p_payment_method IS DISTINCT FROM 'online' THEN
            RAISE EXCEPTION 'Envio por transportadora exige pagamento antecipado. Pague com PIX no app para finalizar este envio.'
                USING DETAIL = format('Opção de frete %s com meio de pagamento %s: com transportadora, só online passa.', v_opcao, COALESCE(p_payment_method, 'ausente'));
        END IF;
    END IF;

    -- CPF DO DESTINATARIO (23/09/2026, migration 20261172000000): mora FORA
    -- do 2-ter acima, de propósito -- o contrato da 20261171
    -- (docs/superpowers/plans/2026-09-23-integracao-rpc-frete-nacional-e-
    -- cpf.md) pede para não mexer no 2-ter, e esta checagem é ADIÇÃO, não
    -- edição, então mora ao lado dele, repetindo a MESMA condição
    -- (v_opcao NOT IN (...)) que o ELSE do 2-ter já usa para chegar no
    -- ramo de transportadora -- o RAISE de meio de pagamento do 2-ter
    -- acima já interrompeu a função antes de chegar aqui quando o
    -- pagamento não combina, então a ordem de recusa (pagamento antes de
    -- CPF) continua a mesma de quando isto morava dentro do ELSE dele.
    -- Exigido SÓ em transportadora -- retirada e entrega local nunca
    -- exigem nem conferem CPF. AUSENTE não bloqueia (ver o comentário do
    -- DECLARE acima); PRESENTE e inválido bloqueia sempre, sem revelar o
    -- número no texto do erro (nunca RAISE com o CPF).
    IF v_opcao NOT IN ('local-delivery', 'store-pickup') AND v_customer_cpf_digits IS NOT NULL THEN
        IF length(v_customer_cpf_digits) <> 11
           OR v_customer_cpf_digits ~ '^(\d)\1{10}$' THEN
            RAISE EXCEPTION 'CPF do destinatário inválido. Confira o número informado.'
                USING DETAIL = 'CPF com formato ou quantidade de dígitos inválida.';
        END IF;

        -- Digito verificador (Receita Federal, modulo 11): d10 pesa
        -- 1..9 por 10..2 (peso = 11-i), d11 pesa 1..10 por 11..2 (peso
        -- = 12-i). Sequencia com todos os digitos iguais (000...,
        -- 111... etc) passaria a formula por coincidencia e nunca e
        -- CPF real -- recusada junto no primeiro IF acima.
        SELECT array_agg(substr(v_customer_cpf_digits, gs, 1)::int ORDER BY gs)
          INTO v_cpf_digitos
          FROM generate_series(1, 11) AS gs;

        SELECT SUM(v_cpf_digitos[i] * (11 - i)) % 11 INTO v_cpf_soma1
          FROM generate_series(1, 9) AS i;
        v_cpf_dv1 := CASE WHEN v_cpf_soma1 < 2 THEN 0 ELSE 11 - v_cpf_soma1 END;

        SELECT SUM(v_cpf_digitos[i] * (12 - i)) % 11 INTO v_cpf_soma2
          FROM generate_series(1, 10) AS i;
        v_cpf_dv2 := CASE WHEN v_cpf_soma2 < 2 THEN 0 ELSE 11 - v_cpf_soma2 END;

        IF v_cpf_digitos[10] <> v_cpf_dv1 OR v_cpf_digitos[11] <> v_cpf_dv2 THEN
            RAISE EXCEPTION 'CPF do destinatário inválido. Confira o número informado.'
                USING DETAIL = 'Dígito verificador do CPF não confere (módulo 11).';
        END IF;
    END IF;

    -- >>> ordem global das travas (20261350000000)
    -- Antes de ler preco e estoque, o pedido tranca as linhas do carrinho numa ORDEM GLOBAL FIXA: primeiro TODAS as
    -- variacoes do carrinho, por id; depois TODOS os produtos, por id. Duas compras simultaneas pedem as travas na
    -- mesma ordem, entao uma nunca segura o que a outra espera. Sem isto o laco do passo 3 trancava na ORDEM DO
    -- CARRINHO (variacao e produto de cada item): o carrinho A = camiseta M (com variacao) + caneca e o carrinho B =
    -- caneca + camiseta G pediam produto e variacao em ordem cruzada, e o banco derrubava um dos dois com deadlock
    -- (40P01); duas variacoes em ordem oposta tambem. "Variacoes antes de produtos" e a ordem que a trigger
    -- sync_produto_ultima_atualizacao ja impoe (atualiza a variacao e so entao tranca o produto), entao o painel que
    -- salva uma variacao cabe nela. So muda QUANDO as travas sao tomadas, nunca quais nem o que se le depois: o laco do
    -- passo 3 e o passo 8 seguem como na 20261244000000 e acham as linhas ja trancadas (o `OF v, p` do laco vira rede
    -- de seguranca). Id malformado: este trecho o ignora e o laco do passo 3 o recusa com o erro de sempre.
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        BEGIN
            v_product_id := (v_item->>'product_id')::uuid;
            v_variant_id := (v_item->>'variant_id')::uuid;
        EXCEPTION WHEN invalid_text_representation THEN
            CONTINUE;
        END;
        IF v_product_id IS NOT NULL THEN
            v_trava_produtos := array_append(v_trava_produtos, v_product_id);
        END IF;
        IF v_variant_id IS NOT NULL THEN
            v_trava_variantes := array_append(v_trava_variantes, v_variant_id);
        END IF;
    END LOOP;
    IF cardinality(v_trava_variantes) > 0 THEN
        PERFORM 1
          FROM public.product_variants v
         WHERE v.id = ANY(v_trava_variantes)
         ORDER BY v.id
           FOR NO KEY UPDATE;
    END IF;
    IF cardinality(v_trava_produtos) > 0 THEN
        PERFORM 1
          FROM public.produtos p
         WHERE p.id = ANY(v_trava_produtos)
         ORDER BY p.id
           FOR NO KEY UPDATE;
    END IF;
    -- <<< ordem global das travas (20261350000000)

    -- 3. Validation Loop (Price, Stock Lock, Subtotal Calculation)
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item->>'product_id')::uuid;
        v_variant_id := (v_item->>'variant_id')::uuid;
        v_quantity := (v_item->>'quantity')::integer;

        IF v_quantity <= 0 THEN RAISE EXCEPTION 'Quantidade inválida para um dos itens.'; END IF;

        IF v_variant_id IS NOT NULL THEN
            SELECT COALESCE(v.price_override, p.preco_venda), v.stock_increment, p.nome, p.frete_gratis
            INTO v_db_price, v_db_stock, v_item_name, v_frete_gratis
            FROM public.produtos p
            JOIN public.product_variants v ON v.product_id = p.id
            WHERE v.id = v_variant_id AND p.id = v_product_id
              AND v.active = true AND p.ativo = true
            -- 20261350000000 (D2): trava a variacao E o produto de uma vez (`OF v, p`). O preco sai de
            -- COALESCE(v.price_override, p.preco_venda): com so `OF v`, o painel podia salvar preco_venda
            -- entre esta leitura e a releitura do passo 8, e o pedido gravava o total de uma conta e os
            -- itens de outra. As linhas do carrinho ja foram trancadas, na ordem global, antes deste
            -- laco (bloco "ordem global das travas" acima); aqui o `OF v, p` acha tudo trancado e fica
            -- como rede de seguranca (variacao, depois produto: a mesma ordem da trigger
            -- sync_produto_ultima_atualizacao).
            FOR NO KEY UPDATE OF v, p;
        ELSE
            -- A trava de linha vem PRIMEIRO: o SELECT abaixo ja exige
            -- `ativo = true` e trava a linha com `FOR NO KEY UPDATE`, entao a
            -- guarda que vem depois nao tem janela de corrida contra um
            -- UPDATE concorrente em `produtos.ativo`. Com a guarda ANTES (a
            -- forma anterior, com EXISTS + JOIN em `produtos`), ela e o
            -- SELECT tomavam SNAPSHOTS DIFERENTES sob READ COMMITTED: se a
            -- lojista republicasse o produto e commitasse ENTRE os dois
            -- comandos, a guarda nao disparava (produto estava inativo no
            -- primeiro snapshot) e o SELECT achava o produto ativo no
            -- segundo -- o item era vendido pelo preco/estoque do produto
            -- base mesmo tendo variacao ativa. Nesta ordem nao ha segundo
            -- snapshot: os dois leem a MESMA linha, ja travada.
            SELECT preco_venda, estoque, nome, frete_gratis
            INTO v_db_price, v_db_stock, v_item_name, v_frete_gratis
            FROM public.produtos
            WHERE id = v_product_id AND ativo = true
            FOR NO KEY UPDATE;

            -- 🔴 A GUARDA QUE FALTAVA. Sem ela, `variant_id: null` num produto
            -- QUE TEM variacao caia aqui e era aceito: preco de `preco_venda`
            -- em vez de `price_override`, e baixa no `estoque` agregado em vez
            -- do `stock_increment` da variacao escolhida. O pedido nascia sem
            -- tamanho, a lojista nao tinha o que separar, e o estoque daquele
            -- tamanho nunca descia -- vendendo de novo o que ja acabou.
            --
            -- Ate hoje quem segurava isso eram QUATRO copias de um `if` no
            -- cliente. Cada tela nova reabre o buraco, e nenhuma delas alcanca
            -- quem chama a RPC direto.
            --
            -- `v_db_price IS NOT NULL` e o teste de "produto ativo" -- substitui
            -- o JOIN com `produtos` que a guarda tinha antes de mudar de lugar.
            -- Se o SELECT acima nao achou linha (produto inativo), v_db_price
            -- fica NULL, a guarda nem dispara (curto-circuito do AND), e quem
            -- recusa e o `IF v_db_price IS NULL` logo abaixo, com "Produto %
            -- nao disponivel" -- a mensagem certa para um produto fora da
            -- vitrine, nao "Escolha uma variacao" (instrucao impossivel de
            -- seguir para quem nao pode comprar aquele produto de jeito
            -- nenhum). `v.active = true` sozinho, sem JOIN em `produtos`, e o
            -- mesmo predicado que o ramo de cima usa para ACEITAR uma
            -- variacao -- produto cujas variacoes foram TODAS desativadas
            -- continua vendavel pelo produto base.
            IF v_db_price IS NOT NULL AND EXISTS (
                SELECT 1
                FROM public.product_variants v
                WHERE v.product_id = v_product_id
                  AND v.active = true
            ) THEN
                RAISE EXCEPTION 'Escolha uma variação para o produto %.',
                    COALESCE((SELECT nome FROM public.produtos WHERE id = v_product_id), 'selecionado')
                    USING DETAIL = 'variant_id ausente em produto com variacao ativa; o item foi recusado no servidor.';
            END IF;
        END IF;

        IF v_db_price IS NULL THEN RAISE EXCEPTION 'Produto % não disponível.', COALESCE(v_item_name, 'não encontrado'); END IF;
        IF v_db_stock < v_quantity THEN
            RAISE EXCEPTION 'Estoque insuficiente para o produto % (Disponível: %, Solicitado: %)', v_item_name, v_db_stock, v_quantity;
        END IF;

        v_calculated_subtotal := v_calculated_subtotal + (v_db_price * v_quantity);
        IF v_frete_gratis = true THEN
            v_has_free_shipping_item := true;
        END IF;
    END LOOP;

    -- 4. Shipping Calculation
    -- FRETE V2 (20261081000000) + T1 (20261171000000, estratégias de frete
    -- local e nacional): a regra de frete grátis por SENTINELA
    -- (free_shipping_min) passa a valer SÓ para as duas modalidades da
    -- própria loja -- local-delivery e store-pickup. Cotação de
    -- transportadora (qualquer outro id) NUNCA mais é decidida por
    -- free_shipping_min: ela é sempre a linha do cache, com o carimbo
    -- `estrategiaNacional` conferido contra as 5 colunas nacionais atuais
    -- (ver o ramo `ELSIF p_destination_cep IS NOT NULL` abaixo). A marcação
    -- de item grátis (v_has_free_shipping_item) continua vindo do BANCO —
    -- lida no loop de validação pelo product_id, nunca do payload.
    -- Sentinelas da regra LOCAL (mesmas do front, só para local-delivery e
    -- store-pickup):
    --   < 0    -> por_produto: só item marcado zera o frete
    --   = 0.01 -> sempre: todo pedido é grátis
    --   > 0    -> acima_de_valor: subtotal atinge o limiar (SEM trava de
    --             login — a trava v_user_id IS NOT NULL morreu: convidado
    --             tem o mesmo direito; a entrega dele é local e o portão
    --             de CEP continua nos ELSIFs abaixo)
    --   0/NULL -> desligado: nada é grátis aqui (cai na regra do id)
    v_free_shipping_min := COALESCE(v_store_config.free_shipping_min, 0);

    -- T1: a estratégia que a cópia legada (20261171000000) teria produzido
    -- a partir do free_shipping_min ATUAL -- é o "espelho legado" que a
    -- checagem do carimbo AUSENTE (edge anterior a esta migration) usa mais
    -- abaixo. Mesma sentinela do quadro acima, na mesma ordem: 0.01 antes de
    -- > 0, porque 0.01 também é > 0.
    v_espelho_strategy := CASE
        WHEN v_free_shipping_min = 0.01 THEN 'sempre'
        WHEN v_free_shipping_min < 0 THEN 'por_produto'
        WHEN v_free_shipping_min > 0 THEN 'acima_de_valor'
        ELSE 'desligado'
    END;

    IF p_shipping_option_id IS NULL OR p_shipping_option_id = '' THEN
        RAISE EXCEPTION 'Escolha uma opção de entrega antes de finalizar o pedido.'
            USING DETAIL = 'Pedido sem opção de entrega: o servidor não inventa frete nem cobra taxa da loja.';

    -- FRETE V2 EMENDA (03/09): o id `flat-fee-%` deixou de ser escolha válida
    -- — a taxa fixa morreu na edge (calculate-shipping) e aqui no servidor.
    -- Recebê-lo é payload velho ou forjado: falha fechada, NUNCA o
    -- shipping_fee da loja.
    ELSIF p_shipping_option_id LIKE 'flat-fee-%' THEN
        RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
            USING DETAIL = format('O id %s é de taxa fixa, que não existe mais; o servidor não cobra shipping_fee da loja.', p_shipping_option_id);

    -- T1: a regra LOCAL (sentinelas de free_shipping_min) mora só aqui e no
    -- ramo store-pickup abaixo -- id de transportadora nunca mais passa por
    -- ela. A validade do CEP local já foi provada no 2-ter, ANTES deste
    -- bloco; aqui só decide o VALOR: grátis pela sentinela, senão a taxa
    -- configurada (COALESCE(local_delivery_fee, 0), como sempre).
    ELSIF p_shipping_option_id = 'local-delivery' THEN
        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g');
        IF public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range) THEN
            IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)
               OR v_free_shipping_min = 0.01
               OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)
            THEN
                v_shipping_validated := 0;
            ELSE
                v_shipping_validated := COALESCE(v_store_config.local_delivery_fee, 0);
            END IF;
        ELSE
            RAISE EXCEPTION 'Entrega local não disponível para o CEP informado.'
                USING DETAIL = format('CEP %s fora da faixa local configurada.', v_dest_cep);
        END IF;

    -- RETIRADA NA LOJA (20261169000000): frete ZERO, sempre -- T1 não muda
    -- este ramo, já era grátis. Os requisitos (id canônico, retirada
    -- habilitada, endereço físico, CEP local) já foram provados no 2-ter,
    -- ANTES do ramo do frete grátis. O CEP de destino é gravado como no
    -- local-delivery (é o CEP da cliente que provou a área). Fica ANTES do
    -- ramo do cache: 'store-pickup' nunca é cotação gravada.
    ELSIF p_shipping_option_id = 'store-pickup' THEN
        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\D', '', 'g');
        v_shipping_validated := 0;

    ELSIF p_destination_cep IS NOT NULL THEN
        v_dest_cep := regexp_replace(p_destination_cep, '\D', '', 'g');

        -- T1, passo 1 do contrato "Regra na RPC": nacional exige CEP de
        -- entrega CONHECIDO e NÃO local -- transportadora não atende a
        -- própria cidade da loja (quem mora lá usa local-delivery ou
        -- store-pickup). CEP vazio (garbage no payload) e CEP local caem na
        -- MESMA frase: o cliente volta ao carrinho e escolhe de novo, sem
        -- distinguir o motivo (defesa em profundidade, como o resto do
        -- caminho do dinheiro).
        IF v_dest_cep = '' OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range), false) THEN
            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                USING DETAIL = format('id nacional %s exige CEP de entrega conhecido e fora da área local; CEP recebido: %s.', p_shipping_option_id, COALESCE(NULLIF(v_dest_cep, ''), 'ausente'));
        END IF;

        -- T1: com endereço DE CONTA (p_address_id, dono já provado no passo
        -- 1) e o payload também mandando um CEP em p_address_data, os dois
        -- têm de ser o MESMO endereço -- sem isto, um p_address_data.cep
        -- forjado (diferente do que está salvo) escapava da reconciliação
        -- do 2-bis (que só compara cotação × entrega, e prioriza
        -- p_address_data.cep sobre o CEP salvo quando os dois vêm). Mesma
        -- frase da reconciliação do 2-bis.
        IF p_address_id IS NOT NULL AND v_user_id IS NOT NULL
           AND NULLIF(btrim(COALESCE(p_address_data->>'cep', '')), '') IS NOT NULL
           AND EXISTS (
               SELECT 1 FROM public.user_addresses
                WHERE id = p_address_id AND user_id = v_user_id
                  AND regexp_replace(cep, '\D', '', 'g') <> regexp_replace(p_address_data->>'cep', '\D', '', 'g')
           )
        THEN
            RAISE EXCEPTION 'O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.'
                USING DETAIL = format('O endereço %s tem CEP salvo diferente do CEP enviado no pedido.', p_address_id);
        END IF;

        -- T1, passo 2 do contrato: o atalho por produto NUNCA passa pelo
        -- cache -- ele só existe quando a estratégia nacional vigente é
        -- por_produto e algum item do carrinho está marcado (o mesmo
        -- v_has_free_shipping_item do loop de validação, passo 3). Qualquer
        -- outra combinação com este id é payload velho ou forjado: a
        -- estratégia mudou depois da cotação, ou o front nunca devia ter
        -- oferecido esta opção.
        IF p_shipping_option_id = 'free-shipping-promo' THEN
            IF v_store_config.national_shipping_strategy = 'por_produto' AND v_has_free_shipping_item = true THEN
                v_shipping_validated := 0;
            ELSE
                RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'
                    USING DETAIL = 'free-shipping-promo só é válido com a estratégia nacional por_produto vigente e item marcado no carrinho.';
            END IF;

        ELSE
            -- T1, passo 3 do contrato: demais ids, SEMPRE pela linha do
            -- cache -- nunca mais pulam para a sentinela local. Preço sai
            -- do que o SERVIDOR gravou, nunca do que o cliente enviou.
            SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais', opt->'estrategiaNacional', (opt->>'subtotalCotacao')::numeric
              INTO v_shipping_validated, v_revisao_credenciais, v_estrategia_nacional, v_subtotal_cotacao
              FROM public.shipping_quotes_cache q,
                   LATERAL jsonb_array_elements(q.options) AS opt
             WHERE regexp_replace(q.destination_cep, '\D', '', 'g') = v_dest_cep
               AND regexp_replace(COALESCE(q.origin_cep, ''), '\D', '', 'g')
                   = regexp_replace(COALESCE(v_store_config.origin_cep, ''), '\D', '', 'g')
               AND q.created_at > now() - interval '24 hours'
               AND opt->>'id' = p_shipping_option_id
               -- 🔴 A COTACAO TEM DE SER DO CARRINHO QUE ESTA SENDO COMPRADO.
               -- Sem esta condicao dava para cotar o frete com um carrinho pequeno,
               -- encher o carrinho e fechar o pedido pagando o frete do pequeno --
               -- a diferenca saindo do bolso da lojista.
               --
               -- Comparo CONJUNTO contra CONJUNTO, nao texto contra texto. O
               -- `cart_hash` e serializado pela edge function em JavaScript
               -- (getCartHash, calculate-shipping/index.ts): ordenacao por
               -- localeCompare, variante vazia como '', quantidade ausente como 1.
               -- Recompor esse texto aqui obrigaria o banco a reproduzir cada um
               -- desses detalhes, e CADA UM e uma chance de recusar pedido HONESTO
               -- no ultimo clique. Desmontando os dois lados em (produto, variante,
               -- quantidade) e ordenando AQUI, a ordem do JavaScript deixa de
               -- importar. (Medido em 22/08/2026: neste banco localeCompare e o
               -- ORDER BY do Postgres CONCORDAM, en_US.UTF-8 -- mas isso e
               -- propriedade da collation, nao do desenho, e este app e um molde
               -- que nasce em bancos novos.)
               --
               -- Usa `=`, nao IS NOT DISTINCT FROM: com entrada estragada o
               -- resultado e NULL, a linha nao casa, e o pedido e RECUSADO. Falha
               -- fechado, como o resto do caminho do dinheiro.
               AND (SELECT array_agg(x ORDER BY x) FROM (
                      SELECT split_part(t, ':', 1) || ':' ||
                             split_part(t, ':', 2) || ':' ||
                             split_part(t, ':', 3) AS x
                        FROM unnest(string_to_array(q.cart_hash, ',')) AS t
                    ) itens_da_cotacao)
                 = (SELECT array_agg(x ORDER BY x) FROM (
                      SELECT COALESCE(i->>'product_id', '') || ':' ||
                             COALESCE(i->>'variant_id', '') || ':' ||
                             COALESCE(i->>'quantity', '1') AS x
                        FROM jsonb_array_elements(p_items) AS i
                    ) itens_do_pedido)
             ORDER BY q.created_at DESC
             LIMIT 1;

            IF v_shipping_validated IS NULL THEN
                RAISE EXCEPTION 'A cotação de frete expirou. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format(
                        'Sem cotação válida nas últimas 24h para cep=%s, opção=%s -- ou a cotação encontrada era de OUTRO carrinho.',
                        v_dest_cep, p_shipping_option_id
                    );
            END IF;

            -- R3-3 (20261170000000, EMENDA R3 do root): apagar o cache (R2-2) só
            -- ESTREITA a janela -- uma cotação em voo pode gravar DEPOIS da
            -- limpeza. A garantia final mora aqui: se a loja já tem uma linha
            -- '_revisao' (upsert atômico de save_credentials/save_active_providers,
            -- R3-1), a revisão que a opção carregou no instante da cotação
            -- (v_revisao_credenciais, gravada pela edge em R3-2) tem de casar com
            -- a revisão ATUAL. Sem a linha '_revisao' (loja em legado, ou banco
            -- antes do primeiro save da edge), esta checagem NEM RODA -- o
            -- comportamento fica IDÊNTICO ao de hoje.
            SELECT credentials->>'revisao' INTO v_revisao_atual
              FROM public.store_shipping_credentials
             WHERE provider = '_revisao';

            IF v_revisao_atual IS NOT NULL
               AND v_revisao_credenciais IS DISTINCT FROM v_revisao_atual THEN
                RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format('Revisão da cotação: %s. Revisão atual da loja: %s.', COALESCE(v_revisao_credenciais, 'ausente'), v_revisao_atual);
            END IF;

            -- T1, passo 3 (continuação) + EMENDA (revisão T1, 23/09): o
            -- carimbo estrategiaNacional é a segunda trava independente da
            -- '_revisao' acima -- ela cobre credencial/provedor, esta cobre
            -- a ESTRATÉGIA DE PREÇO (frete grátis e desconto nacional).
            -- v_shipping_validated já é o `price` (final, com a estratégia
            -- já aplicada pela edge no instante da cotação); o que falta é
            -- confirmar que a estratégia (e, para acima_de_valor/
            -- desconto_na_mais_barata, o subtotal) não mudou desde então.
            --
            -- Três situações, na ordem certa -- NÃO é só "presente ou
            -- ausente": a CHAVE pode nem existir no JSON (SQL NULL de
            -- verdade, `opt->'estrategiaNacional'` sem a chave -- edge
            -- anterior a esta migration) OU pode existir com um valor que
            -- não é um objeto completo (json null, array, `{}`, ou um
            -- objeto faltando campo -- carimbo forjado ou edge com bug).
            -- Só o primeiro caso tem o espelho legado como saída; os outros
            -- dois recusam direto.
            IF v_estrategia_nacional IS NULL THEN
                -- Carimbo VERDADEIRAMENTE AUSENTE (a chave nem existe no
                -- JSON da opção -- edge anterior a esta migration): aceito
                -- só se a configuração nacional ATUAL ainda é o espelho
                -- legado do free_shipping_min -- o mesmo predicado do
                -- contrato (seção "Espelho legado" do plano). Fora do
                -- espelho, a lojista já mexeu na estratégia nacional e uma
                -- cotação sem carimbo não tem como provar que respeita a
                -- regra nova.
                IF NOT (
                    v_store_config.national_shipping_strategy = v_espelho_strategy
                    AND (v_store_config.national_shipping_strategy <> 'acima_de_valor' OR v_store_config.national_shipping_min = v_free_shipping_min)
                    AND (v_store_config.national_shipping_strategy = 'desligado' OR v_store_config.national_benefit_scope = 'todas')
                    AND v_store_config.national_discount_type IS NULL
                ) THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = 'Cotação sem carimbo nacional (edge anterior a esta migration) e a configuração atual não é mais o espelho legado do free_shipping_min.';
                END IF;
                -- Espelho confirmado: aplica a MESMA sentinela legada que hoje
                -- decide frete grátis nacional -- se bate, ZERA o price do
                -- cache (a única situação em que este ramo ainda zera o
                -- preço); senão mantém v_shipping_validated como o `price`
                -- já lido. O espelho legado nunca é desconto_na_mais_barata
                -- (a cópia da 20261171000000 nunca produz essa estratégia),
                -- então não há subtotal de desconto a proteger aqui -- só a
                -- sentinela de grátis, que já lê v_calculated_subtotal AO
                -- VIVO (não depende de nada cacheado).
                IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)
                   OR v_free_shipping_min = 0.01
                   OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)
                THEN
                    v_shipping_validated := 0;
                END IF;

            ELSIF jsonb_typeof(v_estrategia_nacional) <> 'object' THEN
                -- EMENDA (revisão T1): a chave EXISTE no JSON, mas o valor
                -- não é um objeto (ex.: `"estrategiaNacional": null` -- json
                -- null, distinto de chave ausente; ou array/string/número
                -- forjado). Não há espelho que salve isto: a edge escreveu
                -- alguma coisa, e essa coisa não é a estratégia -- recusa
                -- direto, sem consultar o espelho legado.
                RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                    USING DETAIL = format('Carimbo nacional da cotação não é um objeto JSON válido (tipo %s).', jsonb_typeof(v_estrategia_nacional));

            ELSE
                -- Carimbo presente e É um objeto JSON (completo, vazio `{}`,
                -- ou parcial -- faltando algum dos 5 campos): as 5 colunas
                -- do instante da cotação têm de casar com as 5 colunas
                -- ATUAIS -- numérico comparado como numeric (o carimbo é
                -- JSON: '15'::numeric = 15, sem ruído de ponto flutuante),
                -- tipoDesconto por IS NOT DISTINCT FROM (o valor pode ser
                -- NULL nos dois lados, fora de desconto_na_mais_barata).
                --
                -- EMENDA (revisão T1): o COALESCE(...,false) fecha um furo
                -- fail-OPEN apanhado na revisão -- um objeto INCOMPLETO
                -- (`{}` ou faltando um campo) faz qualquer `->>'campo'`
                -- devolver SQL NULL; o AND inteiro vira NULL (lógica de três
                -- valores); e `NOT NULL` também é NULL -- nem true nem
                -- false. Um `IF NOT (...)` sem o COALESCE trata `IF NULL`
                -- como falso e NUNCA dispara o RAISE: o carimbo incompleto
                -- passava como "carimbo bate", sem nenhuma comparação de
                -- verdade ter ocorrido.
                IF NOT COALESCE(
                    (v_estrategia_nacional->>'estrategia') = v_store_config.national_shipping_strategy
                    AND (v_estrategia_nacional->>'minimo')::numeric = v_store_config.national_shipping_min
                    AND (v_estrategia_nacional->>'tipoDesconto') IS NOT DISTINCT FROM v_store_config.national_discount_type
                    AND (v_estrategia_nacional->>'valorDesconto')::numeric = v_store_config.national_discount_value
                    AND (v_estrategia_nacional->>'alcance') = v_store_config.national_benefit_scope,
                    false
                ) THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = format('Carimbo nacional da cotação: %s. Configuração atual: estrategia=%s min=%s tipo=%s valor=%s alcance=%s.',
                            v_estrategia_nacional::text, v_store_config.national_shipping_strategy, v_store_config.national_shipping_min,
                            COALESCE(v_store_config.national_discount_type, 'ausente'), v_store_config.national_discount_value, v_store_config.national_benefit_scope);
                END IF;

                -- EMENDA (revisão T1): as 5 colunas batendo não basta para
                -- acima_de_valor/desconto_na_mais_barata com mínimo > 0 --
                -- o `price` cacheado foi calculado em cima do SUBTOTAL de
                -- QUANDO A EDGE COTOU. Se o carrinho mudou depois (item
                -- removido, quantidade reduzida ou aumentada) e o subtotal
                -- ATUAL cruzou o mínimo para o outro lado, o `price`
                -- cacheado promete um grátis/desconto que o subtotal de
                -- agora não sustenta mais (ou nega um benefício que agora
                -- vale). subtotalCotacao ausente (edge sem esta migration,
                -- ou carimbo forjado com o campo omitido) é tratado como
                -- divergente -- falha fechada. Mínimo 0 nunca muda de lado
                -- (subtotal >= 0 é sempre verdadeiro), por isso fica de
                -- fora da checagem.
                IF v_store_config.national_shipping_strategy IN ('acima_de_valor', 'desconto_na_mais_barata')
                   AND v_store_config.national_shipping_min > 0
                   AND (
                       v_subtotal_cotacao IS NULL
                       OR (v_calculated_subtotal >= v_store_config.national_shipping_min)
                          IS DISTINCT FROM (v_subtotal_cotacao >= v_store_config.national_shipping_min)
                   )
                THEN
                    RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'
                        USING DETAIL = format('Subtotal da cotação: %s. Subtotal atual: %s. Mínimo: %s.',
                            COALESCE(v_subtotal_cotacao::text, 'ausente'), v_calculated_subtotal, v_store_config.national_shipping_min);
                END IF;
                -- carimbo bate e o subtotal continua do mesmo lado do
                -- mínimo: v_shipping_validated (o `price` do cache) fica
                -- como está.
            END IF;
        END IF;

    ELSE
        -- FRETE V2 EMENDA (03/09): id não reconhecido — não é entrega local,
        -- não é cotação de transportadora, e sem CEP não há onde reconciliar.
        -- Antes caía em COALESCE(shipping_fee, 0): preço inventado ou zero.
        -- Falha fechada, como o resto do caminho do dinheiro.
        RAISE EXCEPTION 'Opção de entrega não reconhecida. Volte ao carrinho, calcule o frete e finalize de novo.'
            USING DETAIL = format('O id %s não é entrega local nem cotação gravada, e não há CEP de cotação para reconciliar.', p_shipping_option_id);
    END IF;

    -- 5. Coupon Validation
    IF p_coupon_code IS NOT NULL AND p_coupon_code != '' THEN
        SELECT id, value, type INTO v_coupon_id, v_coupon_val, v_coupon_type
        FROM public.coupons
        WHERE UPPER(code) = UPPER(p_coupon_code)
          AND active = true
          AND (valid_until IS NULL OR valid_until > now())
          AND (usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit)
          AND (min_purchase IS NULL OR v_calculated_subtotal >= min_purchase)
          FOR UPDATE;

        IF v_coupon_id IS NULL THEN
            -- Achado 16 do laudo (29/08): o WHERE acima junta TODAS as
            -- condições (ativa, validade, limite, mínimo) e um único RAISE
            -- respondia por todas: o cliente recusado por mínimo de carrinho
            -- lia "inválido ou expirado" e nunca soube o motivo. Descobre o
            -- PORQUÊ real e diz; a frase antiga fica só para a corrida
            -- residual (cupom mudou entre as duas consultas).
            SELECT active, valid_until, usage_limit, usage_count, min_purchase
            INTO v_cupom_recusado
            FROM public.coupons
            WHERE UPPER(code) = UPPER(p_coupon_code)
            FOR SHARE;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'O cupom % não existe. Confira o código.', p_coupon_code;
            ELSIF NOT v_cupom_recusado.active THEN
                RAISE EXCEPTION 'O cupom % está desativado pela loja.', p_coupon_code;
            ELSIF v_cupom_recusado.valid_until IS NOT NULL AND v_cupom_recusado.valid_until <= now() THEN
                RAISE EXCEPTION 'O cupom % expirou em %.', p_coupon_code, to_char(v_cupom_recusado.valid_until, 'DD/MM/YYYY HH24:MI');
            ELSIF v_cupom_recusado.usage_limit IS NOT NULL AND v_cupom_recusado.usage_limit > 0 AND v_cupom_recusado.usage_count >= v_cupom_recusado.usage_limit THEN
                RAISE EXCEPTION 'O cupom % já atingiu o limite de usos.', p_coupon_code;
            ELSIF v_cupom_recusado.min_purchase IS NOT NULL AND v_cupom_recusado.min_purchase > v_calculated_subtotal THEN
                RAISE EXCEPTION 'O cupom % exige uma compra mínima de R$ %.', p_coupon_code, translate(to_char(v_cupom_recusado.min_purchase, 'FM999999999990.00'), '.', ',');
            ELSE
                RAISE EXCEPTION 'Cupom % inválido ou expirado.', p_coupon_code;
            END IF;
        END IF;

        IF v_coupon_type = 'percentage' THEN
            v_discount_amount := round((v_calculated_subtotal * v_coupon_val) / 100, 2);
        ELSE
            v_discount_amount := v_coupon_val;
        END IF;

        IF v_discount_amount > v_calculated_subtotal THEN
            v_discount_amount := v_calculated_subtotal;
        END IF;
    END IF;

    v_calculated_total := GREATEST(0, v_calculated_subtotal + v_shipping_validated - v_discount_amount);

    -- 6. Price Tampering Protection
    IF ABS(v_calculated_total - p_total_amount) > 0.05 THEN
        RAISE EXCEPTION 'Os valores do pedido mudaram. Atualize o carrinho e tente novamente.'
            USING DETAIL = format(
                'Divergência de total. Calculado: %s (subtotal %s + frete %s - desconto %s), Fornecido: %s. Autenticado: %s. Opção de frete: %s.',
                v_calculated_total, v_calculated_subtotal, v_shipping_validated,
                v_discount_amount, p_total_amount, (v_user_id IS NOT NULL),
                COALESCE(p_shipping_option_id, 'padrão')
            );
    END IF;

    -- 6-ter. COMPRA QUE DÁ R$ 0,00 NÃO SE PAGA PELO APP (20261236000000). A
    -- v24 é a RPC do pagamento ANTECIPADO: carimba 'aguardando' e a reserva de
    -- 30 minutos (estoque e vaga do cupom). Só que `criar-pagamento` recusa
    -- pedido de valor zero (não existe cobrança de R$ 0,00 no Mercado Pago),
    -- então o pedido que o cupom zera (com frete zero) nascia aqui sem
    -- nenhuma forma de ser pago e segurava estoque e vaga do cupom até a
    -- expiração. Recusa AQUI, com o total JÁ calculado pelo servidor
    -- (subtotal + frete - desconto; nunca o que o cliente mandou), ANTES do
    -- INSERT do pedido, da baixa do estoque (passo 8) e do uso do cupom
    -- (passo 9). Só vale para o meio de pagamento pelo app ('online'): pix,
    -- card e cash ("pagar na retirada ou na entrega") seguem como antes, e o
    -- pedido de R$ 0,00 na entrega continua nascendo normalmente (é a v23 que
    -- o app chama nesse caso). Texto SEM prefixo de código (padrão de
    -- recusaDoPedido.ts: casado por regex sobre `message`); o identificador
    -- estável da recusa vai no DETAIL.
    IF p_payment_method = 'online' AND round(v_calculated_total, 2) <= 0 THEN
        RAISE EXCEPTION 'Este pedido não tem valor a pagar pelo app. Escolha pagar na retirada ou na entrega, ou fale com a loja.'
            USING DETAIL = format('pedido_sem_valor_a_pagar_pelo_app: subtotal %s + frete %s - desconto %s = total %s.',
                v_calculated_subtotal, v_shipping_validated, v_discount_amount, v_calculated_total);
    END IF;

    -- 6-bis. O ENDEREÇO DA COMPRA FICA NO PEDIDO (20261229000000). Quem tem
    -- conta manda só o IDENTIFICADOR do endereço (p_address_id); sem esta
    -- cópia o pedido guardava só o ponteiro, e a tela e o painel liam o
    -- endereço ATUAL da conta: editar o endereço mudava o pedido já entregue,
    -- e apagá-lo (ON DELETE SET NULL) esvaziava o pedido. Copia o retrato do
    -- endereço da conta, NO INSTANTE da compra, para customer_data.address —
    -- a MESMA chave e as mesmas chaves que a convidada recebe (cep, street,
    -- number, neighborhood, city, state, complement) mais reference, que a
    -- ficha do pedido lê. Só quando:
    --   * há conta (v_user_id) — a convidada nunca dispara a cópia, nem
    --     mandando o id do endereço de outra pessoa;
    --   * não veio endereço digitado (v_address_data_sem_cpf IS NULL: o
    --     front de quem tem conta manda só {cpf} ou nada, e o CPF já foi
    --     separado acima) — o que o chamador mandou de verdade não é trocado;
    --   * não é retirada na loja (sem endereço de entrega).
    -- O dono do endereço foi provado no passo 1 e a leitura abaixo repete o
    -- filtro user_id = v_user_id: nunca copia endereço de outra pessoa.
    IF v_address_data_sem_cpf IS NULL
       AND v_user_id IS NOT NULL
       AND p_address_id IS NOT NULL
       AND p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN
        SELECT jsonb_strip_nulls(jsonb_build_object(
                   'cep', ua.cep,
                   'street', ua.street,
                   'number', ua.number,
                   'complement', ua.complement,
                   'neighborhood', ua.neighborhood,
                   'city', ua.city,
                   'state', ua.state,
                   'reference', ua.reference,
                   -- QUEM VAI RECEBER (20261399997000): o nome que a cliente digitou no endereço
                   -- (user_addresses.recipient_name). Sem ele a etiqueta e o painel só conheciam
                   -- quem comprou. Vazio ou só espaços vira NULL e o jsonb_strip_nulls o tira.
                   'recipient_name', NULLIF(btrim(ua.recipient_name), '')
               ))
          INTO v_address_data_sem_cpf
          FROM public.user_addresses ua
         WHERE ua.id = p_address_id AND ua.user_id = v_user_id;
    END IF;

    -- 7. Create Order Header
    BEGIN
        INSERT INTO public.marketplace_orders (
        user_id, total, shipping, payment_method, address_id,
        coupon_id, status, notes, customer_name, customer_data,
        subtotal, discount, coupon_code,
        payment_status, expires_at,
        idempotency_key
    ) VALUES (
        v_user_id, v_calculated_total, v_shipping_validated, p_payment_method, p_address_id,
        v_coupon_id, 'pending', p_observation, p_customer_name,
        jsonb_build_object(
            'whatsapp', p_customer_phone,
            'address_id', p_address_id,
            'address', v_address_data_sem_cpf,
            'shipping_option_id', p_shipping_option_id,
            'destination_cep', v_dest_cep
        )
        -- RETIRADA NA LOJA (20261169000000): o RETRATO do endereço físico
        -- da loja no instante da compra — o pedido não muda se a loja
        -- mudar de endereço depois (mesma régua do snapshot do endereço
        -- da cliente). O 2-ter já provou que ele não está vazio.
        || CASE WHEN p_shipping_option_id = 'store-pickup'
                THEN jsonb_build_object('pickup_address', btrim(v_store_config.store_address))
                ELSE '{}'::jsonb END
        -- CPF DO DESTINATARIO (23/09/2026, migration 20261172000000): so
        -- grava quando a modalidade e TRANSPORTADORA (v_opcao fora de
        -- local-delivery/store-pickup) -- retirada e entrega local NUNCA
        -- gravam a chave, mesmo que o payload tenha mandado um CPF
        -- (formulario reaproveitado de uma escolha anterior). O 2-ter,
        -- acima, ja validou (ou recusou) o CPF quando presente nesse
        -- ramo; aqui so decide GRAVAR ou NAO -- v_customer_cpf_digits
        -- pode ser NULL (CPF ausente: segue sem gravar nada).
        || CASE WHEN v_opcao NOT IN ('local-delivery', 'store-pickup') AND v_customer_cpf_digits IS NOT NULL
                THEN jsonb_build_object('cpf', v_customer_cpf_digits)
                ELSE '{}'::jsonb END,
        v_calculated_subtotal, v_discount_amount, p_coupon_code,
        'aguardando', now() + interval '30 minutes',
        p_idempotency_key
    ) RETURNING id INTO v_order_id;

    EXCEPTION
        WHEN unique_violation THEN
            -- A corrida PERDEU: a requisição gêmea com a MESMA chave
            -- commitou primeiro. Devolvo o pedido dela. Se a chave casar
            -- sem dono legítimo (compartilhamento de sessão entre contas),
            -- falho fechado: nenhum pedido nasce daqui.
            SELECT id INTO v_order_id
              FROM public.marketplace_orders
             WHERE idempotency_key = p_idempotency_key
               AND (v_user_id IS NULL OR user_id IS NOT DISTINCT FROM v_user_id);
            IF v_order_id IS NULL THEN
                RAISE EXCEPTION 'Não foi possível criar o pedido. Atualize a página e tente de novo.';
            END IF;
            RETURN v_order_id;
    END;

    -- 8. Atomic Inventory Update and Order Items Insertion
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_product_id := (v_item->>'product_id')::uuid;
        v_variant_id := (v_item->>'variant_id')::uuid;
        v_quantity := (v_item->>'quantity')::integer;

        IF v_variant_id IS NOT NULL THEN
            UPDATE public.product_variants
            SET stock_increment = stock_increment - v_quantity
            WHERE id = v_variant_id AND stock_increment >= v_quantity;

            GET DIAGNOSTICS v_rows_affected = ROW_COUNT;
            IF v_rows_affected = 0 THEN
                SELECT p.nome INTO v_item_name FROM public.produtos p JOIN public.product_variants v ON v.product_id = p.id WHERE v.id = v_variant_id;
                RAISE EXCEPTION 'Estoque insuficiente para o produto %', v_item_name;
            END IF;

            SELECT COALESCE(v.price_override, p.preco_venda), p.nome
            INTO v_db_price, v_item_name
            FROM public.produtos p
            JOIN public.product_variants v ON v.product_id = p.id
            WHERE v.id = v_variant_id;
        ELSE
            UPDATE public.produtos
            SET estoque = estoque - v_quantity
            WHERE id = v_product_id AND estoque >= v_quantity;

            GET DIAGNOSTICS v_rows_affected = ROW_COUNT;
            IF v_rows_affected = 0 THEN
                SELECT nome INTO v_item_name FROM public.produtos WHERE id = v_product_id;
                RAISE EXCEPTION 'Estoque insuficiente para o produto %', v_item_name;
            END IF;

            SELECT preco_venda, nome INTO v_db_price, v_item_name FROM public.produtos WHERE id = v_product_id;
        END IF;

        INSERT INTO public.marketplace_order_items (
            order_id, product_id, variant_id, quantity, price, product_name
        ) VALUES (
            v_order_id, v_product_id, v_variant_id, v_quantity, v_db_price, v_item_name
        );
    END LOOP;

    -- 9. Coupon Usage Update
    IF v_coupon_id IS NOT NULL THEN
        UPDATE public.coupons SET usage_count = usage_count + 1 WHERE id = v_coupon_id;
    END IF;

    RETURN v_order_id;
END;
$function$;

DO $posvoo_20261696000000$
DECLARE
  r record;
  v_oid oid;
  v_hash text;
  v_src text;
  v_public boolean;
  v_atributos jsonb := '{}'::jsonb;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('create_marketplace_order_v23', 'public.create_marketplace_order_v23(jsonb, numeric, numeric, text, uuid, text, text, text, text, jsonb, text, text, uuid)', 'f80deb8867edcfb4c504759c491bb8e3'),
    ('create_marketplace_order_v24', 'public.create_marketplace_order_v24(jsonb, numeric, numeric, text, uuid, text, text, text, text, jsonb, text, text, uuid)', 'ecbd3b1cd9f120cf28b156572092a129')
  ) AS esperado(nome, assinatura, hash_novo)
  LOOP
    v_oid := to_regprocedure(r.assinatura);
    SELECT md5(replace(prosrc, E'\r', '')), replace(prosrc, E'\r', '') INTO v_hash, v_src FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM r.hash_novo THEN
      RAISE EXCEPTION 'POSVOO_20261696000000: % nao ficou com o corpo desta migration (hash %)', r.nome, COALESCE(v_hash, 'ausente');
    END IF;
    -- A guarda, uma vez so (o hash ja a garante; a contagem diz o que ela e).
    IF (length(v_src) - length(replace(v_src, 'pedido_sem_item: ', ''))) / length('pedido_sem_item: ') <> 1 THEN
      RAISE EXCEPTION 'POSVOO_20261696000000: % nao traz a guarda do pedido sem item exatamente uma vez', r.nome;
    END IF;
    IF (length(v_src) - length(replace(v_src, 'pedido_item_invalido: ', ''))) / length('pedido_item_invalido: ') <> 1 THEN
      RAISE EXCEPTION 'POSVOO_20261696000000: % nao traz a guarda do item malformado e da lista grande exatamente uma vez', r.nome;
    END IF;
    IF (SELECT count(*) FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.nome) <> 1 THEN
      RAISE EXCEPTION 'POSVOO_20261696000000: % ficou com sobrecarga', r.nome;
    END IF;
    v_public := EXISTS (SELECT 1 FROM pg_proc p
                          CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                         WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0);
    IF v_public
       OR NOT has_function_privilege('anon', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'POSVOO_20261696000000: a ACL de % nao e a de sempre (PUBLIC nao; anon, authenticated e service_role sim)', r.nome;
    END IF;
    v_atributos := v_atributos || jsonb_build_object(r.nome, (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = v_oid));
  END LOOP;
  -- Atributos, OID, dono e ACL: a fotografia de antes tem de ser igual a de depois (so o texto muda).
  IF v_atributos IS DISTINCT FROM current_setting('ikcous.pedidosemitem_atributos')::jsonb THEN
    RAISE EXCEPTION 'POSVOO_20261696000000: atributos, dono, OID ou ACL de create_marketplace_order_v23/v24 mudaram';
  END IF;
END $posvoo_20261696000000$;

-- As funções são RPCs chamadas pelo PostgREST: recarrega o schema cache. Idempotente.
NOTIFY pgrst, 'reload schema';
