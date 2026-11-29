-- ============================================================================
-- Migration 20261683000000 — a troca baixa do estoque a peça entregue
-- (decisão do sócio, 29/11/2026; estoque, dinheiro e leitura do lucro; ADITIVA: cria UMA tabela vazia, troca a assinatura de DUAS
-- funções (DROP + CREATE da mesma função com um parâmetro a mais, com DEFAULT) e o corpo de outras DUAS; nenhuma linha existente é lida
-- para reescrita, reescrita ou apagada ao aplicar)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- Na devolução concluída como TROCA, admin_devolucao_concluir (corpo da 20261659000000) devolve ao estoque só a peça que VOLTOU e grava
-- o evento "Troca combinada com a loja". A peça NOVA que a loja entrega à cliente (o mesmo produto em outro tamanho, ou outro produto)
-- nunca sai do estoque: o tamanho G continua "1 em estoque" depois de entregue, e a próxima compra vende uma peça que não existe. O
-- Financeiro (fin_dre) nunca conta o custo dessa peça, e o ranking "Produtos que mais dão lucro" ignora a troca inteira.
--
-- 2. A REGRA NOVA (decisão do sócio)
--
-- (a) Tabela public.devolucao_itens_entregues: uma linha por peça entregue na troca (produto, variação, quantidade, custo e preço DA HORA
--     da troca). Só a função grava (nenhuma política de escrita); só o admin atual lê (rls_admin_atual, o helper vigente das políticas).
-- (b) admin_devolucao_concluir ganha p_entregues jsonb DEFAULT NULL (lista de {product_id, variant_id, quantidade}):
--       - troca SEM p_entregues (nulo, vazio, não-lista): recusa (22023) "Para concluir a troca, diga qual peça foi entregue. Se a tela
--         não mostra esse campo, recarregue o app." e NADA muda (o app em cache, que não manda o campo, cai aqui);
--       - as variações e os produtos entregues entram nos MESMOS conjuntos de trava (v_trava_variantes / v_trava_produtos), antes de
--         trancar, na ordem global da 20261395200000 (variações por id, depois produtos por id; o produto da peça e o pai da variação);
--       - depois da inspeção, a baixa com a guarda da compra (variação: stock_increment >= qtd; produto sem variação: estoque >= qtd). Sem
--         estoque: recusa "Não há {qtd} unidade(s) de {produto} {tamanho} no estoque." e a transação inteira volta (nem a peça que voltou
--         fica creditada). Produto excluído ou desligado, variação desligada ou de outro produto, produto com grade sem tamanho: recusa clara;
--       - grava as linhas em devolucao_itens_entregues e devolve 'entregues' (com nome e tamanho) no JSON;
--       - reembolso e vale: p_entregues é IGNORADO (comportamento idêntico ao de hoje; nenhuma peça sai);
--       - a segunda conclusão continua recusada pelo status (antes de qualquer trava ou escrita) e não baixa de novo.
--     admin_devolucao_concluir_com_origem (20261675000000) chamava a outra pela assinatura posicional de 5: ganha o MESMO parâmetro no
--     fim e o repassa. As duas saem com SET search_path = '' (todos os nomes do corpo já são qualificados).
-- (c) fin_dre: o custo da peça entregue (quantidade * custo gravado; sem custo gravado, o de hoje do produto, e o CMV vira estimado)
--     entra no CMV do período pelo dia da entrega (fin__dia, o fuso da loja, como o resto da função).
-- (d) get_admin_analytics_v2 (ranking e gráfico do dia, as DUAS cópias): a troca COM linha em devolucao_itens_entregues entra em devs como
--     o vale (dinheiro devolvido 0; a peça que voltou segue na quantidade devolvida e no custo que volta), e a peça entregue soma
--     quantidade e custo (o gravado) com receita 0 no produto dela, no pedido da devolução. A troca SEM linha (concluída antes desta)
--     continua ignorada como hoje.
--
-- 3. O QUE MUDA EM CADA CORPO (só isto; o resto não muda um byte)
--
--   admin_devolucao_concluir (corpo da 20261659000000): as variáveis da peça entregue; o bloco ">>> a peca entregue na troca" logo depois
--   da recusa do reembolso em troca de política; o bloco das travas sem o IF do carimbo por fora (o carimbo vai para o WHERE dos itens
--   que voltam) e com a peça entregue nos dois conjuntos; o bloco da baixa logo depois da conferência da condição; 'entregues' no retorno.
--   admin_devolucao_concluir_com_origem (corpo da 20261675000000): repassa p_entregues.
--   fin_dre (corpo da 20261675000000): v_cmv_troca, a consulta da peça entregue e "v_cmv := v_cmv + v_cmv_troca".
--   get_admin_analytics_v2 (corpo da 20261678000000): o pm da troca (0) e o filtro da troca com peça nos dois devs; custo_entregue (nulo)
--   nas duas pecas; o CTE entregues nas duas cópias; o FROM das duas contas finais junta pecas e entregues e lê o custo do dia da venda
--   (oic_venda) ou o gravado na troca, sob o MESMO nome oic (as expressões COALESCE(oic.custo, p.custo) não mudam).
--   fin_dre e get_admin_analytics_v2: CREATE OR REPLACE, OID, dono, ACL e atributos iguais (o pós-voo compara com a fotografia).
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha é lida para reescrita, reescrita ou apagada. A tabela nasce vazia. As trocas concluídas ANTES desta seguem como estão: a
-- peça entregue naquela época não é baixada agora (não há registro de qual foi) e elas continuam fora do ranking; o Financeiro delas não
-- muda. Só as trocas concluídas DEPOIS do apply baixam a peça entregue.
--
-- 5. PRÉ-VOO (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita)
--
-- Recusa se: alguma das quatro faltar ou tiver sobrecarga; o corpo vivo de alguma não for o vigente (20261659000000 / 20261675000000 /
-- 20261678000000, na assinatura de antes) nem o desta (na assinatura nova); atributos ou EXECUTE de fin_dre e get_admin_analytics_v2
-- diferentes dos de sempre, ou EXECUTE das duas portas da conclusão diferente do de sempre; a tabela já existir com outra forma; faltar
-- coluna que os corpos novos leem. Fotografa OID, dono, ACL e atributos de fin_dre e get_admin_analytics_v2 para o pós-voo.
--
-- 6. IDEMPOTÊNCIA, TRANSAÇÃO E TRAVA
--
-- Reaplicar deixa o mesmo estado: o pré-voo aceita o que esta migration deixa; DROP FUNCTION IF EXISTS das assinaturas antigas, CREATE OR
-- REPLACE das novas, CREATE TABLE/INDEX IF NOT EXISTS, a política só se ausente, REVOKE/GRANT repetíveis. SEM BEGIN/COMMIT (regra da casa:
-- o aplicador dá a transação e o conferirCorpo do aplicar-migrations.yml RECUSA controle de transação no topo do arquivo); pré-voo, troca e
-- pós-voo caem juntos ou não caem (o DROP da assinatura antiga e o CREATE da nova são atômicos: não existe instante sem a função).
-- lock_timeout = 5s: melhor falhar e reaplicar do que esperar o catálogo.
--
-- 7. ORDEM
--
-- DEPOIS da 20261659000000, da 20261675000000 e da 20261678000000 (o pré-voo recusa sem elas). BANCO ANTES DO FRONT: o painel novo manda
-- p_entregues; o painel antigo (em cache) continua concluindo reembolso e vale pelas mesmas chamadas (o parâmetro novo tem DEFAULT), e a
-- troca dele é recusada com o pedido para recarregar.
--
-- 8. FICHAS DE VERIFICAÇÃO: consultas 236b (antes: o objeto novo ainda não existe) / 236a (depois: existe com a assinatura nova).
--   PROVA VIVA: tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs (rpc-ci).
--
-- 9. ROLLBACK
--
-- rollback-manual-20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql devolve as QUATRO funções ao corpo e à assinatura de antes,
-- byte a byte, e apaga a tabela SÓ se ela estiver vazia: com peça entregue gravada ele RECUSA (apagar seria perder o registro do que saiu
-- do estoque). Vem ANTES do rollback da 20261678000000, da 20261675000000 e da 20261659000000 (o pré-voo deles recusa o corpo desta).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261683000000$
DECLARE
  r record;
  v_hash_antes text;
  v_hash_desta text;
  v_dre oid := to_regprocedure('public.fin_dre(date,date)');
  v_ana oid := to_regprocedure('public.get_admin_analytics_v2(integer)');
  v_concl oid := COALESCE(to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)'),
                          to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)'));
  v_orig oid := COALESCE(to_regprocedure('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)'),
                         to_regprocedure('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)'));
BEGIN
  -- Uma so de cada nome em public (sem sobrecarga), e as quatro presentes.
  IF v_dre IS NULL OR v_ana IS NULL OR v_concl IS NULL OR v_orig IS NULL
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('admin_devolucao_concluir', 'admin_devolucao_concluir_com_origem', 'fin_dre', 'get_admin_analytics_v2')) <> 4 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: admin_devolucao_concluir, admin_devolucao_concluir_com_origem, fin_dre ou get_admin_analytics_v2 ausente ou com sobrecarga em public; nada foi alterado.';
  END IF;

  -- Corpo vivo: o vigente na assinatura de antes, ou o desta na assinatura nova (reaplicacao). Recusa redefinicao posterior.
  -- As duas que trocam a assinatura vao com (antes, desta, vigente, desta); as duas que trocam so o corpo, com (assinatura, vigente,
  -- desta), a forma que tests/banco/sucessoras-da-99.cjs le (fin_dre e get_admin_analytics_v2 sao corpos da 20261199000000).
  FOR r IN
    SELECT * FROM (VALUES
      ('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)',
       'public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)', '9ec7a021b965b7abdc77bc4b2b900c35', 'e375104ef378c7271050b3626086215f'),
      ('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)',
       'public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)', '477abc9a5051c592e8ca5121881730ef', 'c8be66ff367668773cfcf776bfb4593e')
    ) AS esperado(antes, desta, hash_antes, hash_desta)
    UNION ALL
    SELECT assinatura, assinatura, vigente, desta FROM (VALUES
      ('public.fin_dre(date,date)', 'a104bfab477480c3d2fd5bf94e70d550', 'd450c4da8b767f39d5204f6dfe9e8345'),
      ('public.get_admin_analytics_v2(integer)', 'f15c05d4a4009eb7115e66880bfb97aa', '9627425f2817d46914f5e74d1fdb0a4f')
    ) AS so_corpo(assinatura, vigente, desta)
  LOOP
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash_antes FROM pg_proc WHERE oid = to_regprocedure(r.antes);
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash_desta FROM pg_proc WHERE oid = to_regprocedure(r.desta);
    IF v_hash_antes IS DISTINCT FROM r.hash_antes AND v_hash_desta IS DISTINCT FROM r.hash_desta THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de % (hash %) nao e o vigente nem o desta migration; nada foi alterado.',
        r.antes, COALESCE(v_hash_antes, v_hash_desta, 'ausente');
    END IF;
  END LOOP;

  -- Atributos de sempre das duas que trocam so o corpo: plpgsql, SECURITY DEFINER, search_path=public, a assinatura e o retorno.
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_dre AND p.prokind = 'f' AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 's'
                    AND NOT p.proisstrict AND NOT p.proretset AND p.proconfig = ARRAY['search_path=public']::text[]
                    AND pg_get_function_result(p.oid) = 'jsonb' AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date')
     OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_ana AND p.prokind = 'f' AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 'v'
                    AND NOT p.proisstrict AND NOT p.proretset AND p.proconfig = ARRAY['search_path=public']::text[]
                    AND pg_get_function_result(p.oid) = 'json' AND pg_get_function_arguments(p.oid) = 'p_limit_days integer DEFAULT 90') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: assinatura ou atributos de fin_dre ou get_admin_analytics_v2 nao sao os conhecidos; nada foi alterado.';
  END IF;

  -- EXECUTE de sempre: nunca de PUBLIC nem de anon; o painel (authenticated) chama as quatro; a conclusao e o painel tambem do
  -- service_role; a porta com origem nunca do service_role (20261675000000).
  IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid IN (v_dre, v_ana, v_concl, v_orig) AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_dre, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_dre, 'EXECUTE')
     OR has_function_privilege('anon', v_ana, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_ana, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_ana, 'EXECUTE')
     OR has_function_privilege('anon', v_concl, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_concl, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_concl, 'EXECUTE')
     OR has_function_privilege('anon', v_orig, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_orig, 'EXECUTE')
     OR has_function_privilege('service_role', v_orig, 'EXECUTE') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: o EXECUTE de uma das quatro funcoes nao e o conhecido; nada foi alterado.';
  END IF;

  -- A tabela: ausente, ou com a forma que esta migration cria (reaplicacao).
  IF to_regclass('public.devolucao_itens_entregues') IS NOT NULL
     AND (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attnum)
            FROM pg_attribute a
           WHERE a.attrelid = to_regclass('public.devolucao_itens_entregues') AND a.attnum > 0 AND NOT a.attisdropped)
         IS DISTINCT FROM 'id:uuid,devolucao_id:uuid,product_id:uuid,variant_id:uuid,quantidade:integer,custo_unitario:numeric(12,2),preco_unitario:numeric(12,2),entregue_em:timestamp with time zone' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.devolucao_itens_entregues ja existe com outra forma; nada foi alterado.';
  END IF;

  -- As colunas que os corpos novos leem e gravam.
  IF (SELECT count(*) FROM pg_attribute a
       WHERE NOT a.attisdropped AND a.attnum > 0
         AND ((a.attrelid = to_regclass('public.produtos')
               AND a.attname IN ('id', 'nome', 'custo', 'preco_venda', 'estoque', 'ativo', 'deleted_at'))
           OR (a.attrelid = to_regclass('public.product_variants')
               AND a.attname IN ('id', 'product_id', 'value', 'price_override', 'stock_increment', 'active'))
           OR (a.attrelid = to_regclass('public.devolucoes')
               AND a.attname IN ('id', 'order_id', 'status', 'resolucao_final')))) <> 17 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: produtos, product_variants ou devolucoes nao tem a forma esperada; nada foi alterado.';
  END IF;

  -- Fotografia: OID, dono, ACL e TODOS os atributos das duas que so trocam o corpo (o CREATE OR REPLACE so pode trocar o texto).
  PERFORM set_config('ikcous.troca683_dre', (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_dre), true);
  PERFORM set_config('ikcous.troca683_ana', (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = v_ana), true);
END $preflight_20261683000000$;

-- ---------------------------------------------------------------------------
-- 1. A tabela das pecas entregues na troca (so a funcao grava; so o admin atual le)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.devolucao_itens_entregues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  devolucao_id uuid NOT NULL REFERENCES public.devolucoes (id) ON DELETE CASCADE,
  product_id uuid NOT NULL,
  variant_id uuid,
  quantidade integer NOT NULL CHECK (quantidade > 0),
  custo_unitario numeric(12, 2),
  preco_unitario numeric(12, 2),
  entregue_em timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.devolucao_itens_entregues IS
  'Peça que a loja ENTREGOU à cliente numa troca (20261683000000): saiu do estoque na conclusão da devolução. custo_unitario e '
  'preco_unitario são os da hora da troca (o Financeiro e o ranking de lucro leem daqui). Só admin_devolucao_concluir grava.';

CREATE INDEX IF NOT EXISTS idx_devolucao_itens_entregues_devolucao ON public.devolucao_itens_entregues (devolucao_id);

ALTER TABLE public.devolucao_itens_entregues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.devolucao_itens_entregues FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.devolucao_itens_entregues TO authenticated;
DO $politica_20261683000000$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy
                  WHERE polrelid = 'public.devolucao_itens_entregues'::regclass
                    AND polname = 'devolucao_itens_entregues_so_admin') THEN
    CREATE POLICY devolucao_itens_entregues_so_admin ON public.devolucao_itens_entregues
      FOR SELECT TO authenticated USING ((SELECT public.rls_admin_atual()));
  END IF;
END
$politica_20261683000000$;

-- ---------------------------------------------------------------------------
-- 2. admin_devolucao_concluir: o corpo da 20261659000000 + a peca entregue na troca (assinatura nova: + p_entregues)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_devolucao_concluir(uuid, text, jsonb, numeric, text);

CREATE OR REPLACE FUNCTION public.admin_devolucao_concluir(
  p_id uuid,
  p_resolucao text,
  p_itens jsonb,
  p_valor_reembolso numeric DEFAULT NULL,
  p_observacao text DEFAULT NULL,
  p_entregues jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_d public.devolucoes%ROWTYPE;
  v_o public.marketplace_orders%ROWTYPE;
  v_item jsonb;
  v_di public.devolucao_itens%ROWTYPE;
  v_condicao text;
  v_reestocar boolean;
  v_reestocados integer := 0;
  v_valor numeric(12, 2);
  v_disponivel numeric(12, 2);
  v_pago_pelo_app boolean;
  v_refund_id uuid;
  v_manual boolean := false;
  -- 20261395200000: ids a trancar de uma vez, na ordem global (bloco abaixo).
  v_trava_variantes uuid[];
  v_trava_produtos uuid[];
  -- 20261642000000: unidades que foram para o cantinho das pecas sem tamanho (nao creditadas).
  v_sem_tamanho integer := 0;
  -- 20261659000000: unidades de produto EXCLUIDO (voltaram para a loja, mas nao para o estoque nem para o cantinho).
  v_fora_do_estoque integer := 0;
  -- 20261683000000: a peca ENTREGUE na troca (sai do estoque como na compra e fica gravada em devolucao_itens_entregues).
  v_entregues jsonb := '[]'::jsonb;
  v_saida jsonb := '[]'::jsonb;
  v_ent record;
  v_ent_nome text;
  v_ent_tamanho text;
  v_ent_custo numeric;
  v_ent_preco numeric;
  v_ent_viva boolean;
  v_ent_ligada boolean;
  v_ent_pai uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261197000000).
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_d FROM public.devolucoes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  IF v_d.status <> 'recebida' THEN
    RAISE EXCEPTION 'Conclua a devolução depois de receber o produto.' USING ERRCODE = '22023';
  END IF;
  IF p_resolucao IS NULL OR p_resolucao NOT IN ('reembolso', 'troca', 'vale') THEN
    RAISE EXCEPTION 'Escolha a resolução: reembolso, troca ou vale-troca.' USING ERRCODE = '22023';
  END IF;
  IF p_resolucao = 'reembolso' AND v_d.tipo = 'troca' THEN
    RAISE EXCEPTION 'Devolução por troca de política não gera reembolso. Use troca ou vale-troca.' USING ERRCODE = '22023';
  END IF;

  -- >>> a peca entregue na troca (20261683000000)
  -- Na troca a loja ENTREGA outra peca a cliente (o mesmo produto em outro tamanho, ou outro produto): ela sai do estoque nesta conclusao
  -- (a baixa vem depois da inspecao, mais abaixo) e fica gravada em devolucao_itens_entregues. Sem dizer qual peca saiu a troca nao
  -- conclui, e nada muda: o app antigo, que nao manda o campo, recebe o pedido para recarregar. No reembolso e no vale p_entregues e'
  -- IGNORADO (nenhuma peca sai). A mesma peca repetida na lista soma numa linha so; a lista sai normalizada, em ordem fixa.
  IF p_resolucao = 'troca' THEN
    IF p_entregues IS NULL OR jsonb_typeof(p_entregues) <> 'array' OR jsonb_array_length(p_entregues) = 0 THEN
      RAISE EXCEPTION 'Para concluir a troca, diga qual peça foi entregue. Se a tela não mostra esse campo, recarregue o app.'
        USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(p_entregues) > 20 OR EXISTS (
         SELECT 1
           FROM jsonb_array_elements(p_entregues) e
          WHERE jsonb_typeof(e) <> 'object'
             OR COALESCE(e ->> 'product_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             OR COALESCE(e ->> 'variant_id', '00000000-0000-0000-0000-000000000000')
                  !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             OR COALESCE(e ->> 'quantidade', '') !~ '^[1-9][0-9]{0,2}$') THEN
      RAISE EXCEPTION 'A peça entregue na troca veio incompleta. Recarregue o app e escolha a peça de novo.' USING ERRCODE = '22023';
    END IF;
    SELECT jsonb_agg(jsonb_build_object('product_id', x.product_id, 'variant_id', x.variant_id, 'quantidade', x.quantidade)
                     ORDER BY x.product_id, x.variant_id NULLS FIRST)
      INTO v_entregues
      FROM (SELECT (e ->> 'product_id')::uuid AS product_id,
                   (e ->> 'variant_id')::uuid AS variant_id,
                   sum((e ->> 'quantidade')::integer)::integer AS quantidade
              FROM jsonb_array_elements(p_entregues) e
             GROUP BY 1, 2) x;
  END IF;
  -- <<< a peca entregue na troca (20261683000000)

  SELECT * INTO v_o FROM public.marketplace_orders WHERE id = v_d.order_id FOR UPDATE;

  -- Achado H (revisão de 26/09/2026): o lock não bastava — a devolução podia
  -- concluir mesmo depois de o PEDIDO ter mudado de vida por outro caminho
  -- (admin cancela + registrar_estorno_manual enquanto a devolução está
  -- 'recebida', ou o estoque já voltou pelo cancelamento). Sem isto: venda de
  -- balcão de R$100, devolução concluída com reembolso, pedido cancelado e
  -- estornado por fora → 200 saem por uma venda de 100, e o estoque credita
  -- de novo (achado C, ver devolver_estoque logo abaixo).
  IF v_o.status <> 'delivered' THEN
    RAISE EXCEPTION 'O pedido desta devolução não está mais entregue (status atual: %). Fale com o financeiro antes de concluir.',
      v_o.status USING ERRCODE = '22023';
  END IF;
  IF v_o.payment_status IS NULL
     OR v_o.payment_status NOT IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') THEN
    RAISE EXCEPTION 'Este pedido não tem pagamento registrado para devolver.' USING ERRCODE = '22023';
  END IF;
  -- Achado 4 (revisão 26/09/2026, rodada 2): stock_returned_at NÃO É só
  -- "cancelou depois da devolução" — a política P1 (pago após expirar,
  -- HONRAR) reativa pedido expirado (devolver_estoque já carimbou) até
  -- 'delivered' de verdade, e esse carimbo nunca some. Recusar a conclusão
  -- inteira aqui prendia esses pedidos para sempre, sem devolução possível.
  -- A trava certa é só no REESTOQUE (abaixo, força reestocar=false) — a
  -- resolução (reembolso/troca/vale) segue normal.

  -- >>> ordem global das travas (20261395200000)
  -- A MESMA ordem da compra (create_marketplace_order_v23/v24) e do estoque que volta (devolver_estoque, 20261389100000): primeiro
  -- TODAS as variacoes, por id, depois TODOS os produtos, por id, cada grupo num unico SELECT ... ORDER BY id FOR NO KEY UPDATE.
  -- O laco abaixo trancava na ORDEM EM QUE O PAINEL MANDOU os itens (a variacao de cada item e, pelo gatilho
  -- sync_produto_ultima_atualizacao, o produto-pai logo depois): uma compra aberta ao mesmo tempo, com as mesmas variacoes, cruzava
  -- travas com esta conclusao e o banco derrubava uma das duas com 40P01. So muda QUANDO as travas sao tomadas, nunca quais linhas
  -- se alteram nem quanto se credita: o laco seguinte acha tudo ja trancado. So se tranca o que o laco PODE creditar: pedido com o
  -- carimbo stock_returned_at nunca recredita (v_reestocar sai falso) e item ja reestocado tambem nao.
  -- 20261683000000: a peca ENTREGUE na troca entra nos MESMOS dois conjuntos antes de trancar, SEMPRE (a baixa nao depende do carimbo
  -- stock_returned_at): a variacao dela com as variacoes, o produto dela (e o pai da variacao) com os produtos. Os itens que voltam
  -- continuam entrando so quando o pedido ainda nao teve o estoque devolvido, como antes.
  SELECT COALESCE(array_agg(DISTINCT x.variant_id) FILTER (WHERE x.variant_id IS NOT NULL), ARRAY[]::uuid[])
    INTO v_trava_variantes
    FROM (
          SELECT di.variant_id
            FROM public.devolucao_itens di
           WHERE di.devolucao_id = p_id AND di.reestocado_em IS NULL AND v_o.stock_returned_at IS NULL
          UNION
          SELECT (e ->> 'variant_id')::uuid
            FROM jsonb_array_elements(v_entregues) e
         ) x;
  IF cardinality(v_trava_variantes) > 0 THEN
    PERFORM 1
      FROM public.product_variants v
     WHERE v.id = ANY(v_trava_variantes)
     ORDER BY v.id
       FOR NO KEY UPDATE;
  END IF;
  SELECT COALESCE(array_agg(DISTINCT x.product_id) FILTER (WHERE x.product_id IS NOT NULL), ARRAY[]::uuid[])
    INTO v_trava_produtos
    FROM (
          SELECT di.product_id
            FROM public.devolucao_itens di
           WHERE di.devolucao_id = p_id AND di.reestocado_em IS NULL AND v_o.stock_returned_at IS NULL
          UNION
          SELECT (e ->> 'product_id')::uuid
            FROM jsonb_array_elements(v_entregues) e
          UNION
          SELECT v.product_id
            FROM public.product_variants v
           WHERE v.id = ANY(v_trava_variantes)
         ) x;
  IF cardinality(v_trava_produtos) > 0 THEN
    PERFORM 1
      FROM public.produtos p
     WHERE p.id = ANY(v_trava_produtos)
     ORDER BY p.id
       FOR NO KEY UPDATE;
  END IF;
  -- <<< ordem global das travas (20261395200000)

  -- Inspeção e reestoque por item (uma vez só por item).
  FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_itens, '[]'::jsonb)) LOOP
    SELECT * INTO v_di FROM public.devolucao_itens
     WHERE id = NULLIF(v_item ->> 'item_id', '')::uuid AND devolucao_id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item não pertence a esta devolução.' USING ERRCODE = '22023';
    END IF;
    v_condicao := v_item ->> 'condicao';
    IF v_condicao IS NULL OR v_condicao NOT IN ('nova', 'usada', 'danificada', 'ausente') THEN
      RAISE EXCEPTION 'Informe a condição de cada item recebido.' USING ERRCODE = '22023';
    END IF;
    v_reestocar := COALESCE((v_item ->> 'reestocar')::boolean, false) AND v_condicao <> 'ausente'
                   AND v_o.stock_returned_at IS NULL;

    UPDATE public.devolucao_itens SET condicao = v_condicao, reestocar = v_reestocar WHERE id = v_di.id;

    IF v_reestocar AND v_di.reestocado_em IS NULL THEN
      -- >>> a peca de produto excluido (20261659000000)
      -- O produto do item, ou o pai da variacao, foi EXCLUIDO (deleted_at preenchido): a peca voltou para a loja (o carimbo
      -- reestocado_em abaixo e' gravado do mesmo jeito: o custo volta nos relatorios e o cancelamento depois a desconta, achado C), mas
      -- NAO volta ao estoque do produto excluido nem espera a lojista em pecas_sem_tamanho. Conta em 'fora_do_estoque', nunca em
      -- 'reestocados'. Sem produto e sem variacao, nenhum ramo de credito abaixo roda. O produto e o pai ja estao trancados acima.
      IF EXISTS (SELECT 1 FROM public.produtos p
                  WHERE p.deleted_at IS NOT NULL
                    AND (p.id = v_di.product_id
                         OR p.id = (SELECT v.product_id FROM public.product_variants v WHERE v.id = v_di.variant_id))) THEN
        v_fora_do_estoque := v_fora_do_estoque + v_di.quantidade;
        v_di.product_id := NULL;
        v_di.variant_id := NULL;
      END IF;
      -- <<< a peca de produto excluido (20261659000000)
      -- >>> a peca da variacao desligada (20261653000000)
      -- Item COM variacao que, NA HORA da conclusao, esta DESLIGADA (ou nao existe mais): o credito nela deixava a peca fora da
      -- venda. O item segue como peca SEM tamanho pelo caminho da 20261642000000 logo abaixo (variacao ligada no produto: espera a
      -- lojista em pecas_sem_tamanho e conta em 'sem_tamanho'; nenhuma ligada: credita o pai). O carimbo reestocado_em segue igual.
      -- O produto vem do item e, so se ele estiver vazio, do pai da variacao. A variacao e o pai ja estao trancados acima.
      IF v_di.variant_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.product_variants v
                          WHERE v.id = v_di.variant_id AND v.active = true) THEN
        v_di.product_id := COALESCE(v_di.product_id,
                                    (SELECT v.product_id FROM public.product_variants v WHERE v.id = v_di.variant_id));
        -- >>> o produto todo desligado (20261657000000)
        -- So vira peca SEM tamanho se o produto ainda tem variacao LIGADA (o MESMO predicado do ELSIF da 642 logo abaixo): ai ela
        -- espera a lojista no cantinho e conta em 'sem_tamanho'. Com TODAS desligadas o ELSIF do pai creditava produtos.estoque, e
        -- produto sem variacao ligada a compra vende pelo pai: a peca voltava a venda sozinha, sem tamanho. Ela fica na propria
        -- variacao desligada (como antes da 20261653000000) e espera a lojista religar o tamanho. O item sem variacao nenhuma nao
        -- passa por aqui e segue creditando o pai.
        IF EXISTS (SELECT 1 FROM public.product_variants v
                    WHERE v.product_id = v_di.product_id AND v.active = true) THEN
          v_di.variant_id := NULL;
        END IF;
        -- <<< o produto todo desligado (20261657000000)
      END IF;
      -- <<< a peca da variacao desligada (20261653000000)
      IF v_di.variant_id IS NOT NULL THEN
        UPDATE public.product_variants SET stock_increment = stock_increment + v_di.quantidade
         WHERE id = v_di.variant_id;
      -- >>> a peca que volta sem tamanho (20261642000000)
      -- Item SEM variacao de um produto que HOJE tem variacao ligada: o estoque do pai nao vende mais. Cada unidade espera a
      -- lojista em pecas_sem_tamanho; o carimbo reestocado_em abaixo e' gravado do mesmo jeito (a peca VOLTOU, e o cancelamento
      -- posterior do pedido a desconta, achado C). O produto ja esta trancado pelo bloco da ordem global acima.
      ELSIF v_di.product_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM public.product_variants v
                         WHERE v.product_id = v_di.product_id AND v.active = true) THEN
        INSERT INTO public.pecas_sem_tamanho (produto_id, order_id, order_item_id, devolucao_item_id, origem)
        SELECT v_di.product_id, v_d.order_id, v_di.order_item_id, v_di.id, 'devolucao'
          FROM generate_series(1, v_di.quantidade);
        v_sem_tamanho := v_sem_tamanho + v_di.quantidade;
      -- <<< a peca que volta sem tamanho (20261642000000)
      ELSIF v_di.product_id IS NOT NULL THEN
        UPDATE public.produtos SET estoque = estoque + v_di.quantidade WHERE id = v_di.product_id;
      END IF;
      UPDATE public.devolucao_itens SET reestocado_em = now() WHERE id = v_di.id;
      v_reestocados := v_reestocados + v_di.quantidade;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.devolucao_itens WHERE devolucao_id = p_id AND condicao IS NULL) THEN
    RAISE EXCEPTION 'Informe a condição de cada item recebido.' USING ERRCODE = '22023';
  END IF;

  -- >>> a peca entregue na troca: a baixa (20261683000000)
  -- Depois da inspecao (a peca que volta ja foi creditada acima) e com tudo trancado na ordem global: cada peca entregue sai do estoque
  -- com a MESMA guarda da compra (variacao: stock_increment >= quantidade; produto sem variacao: estoque >= quantidade). Faltou, recusa:
  -- a transacao inteira volta e NADA muda (nem a peca que voltou fica creditada). Produto excluido ou desligado, variacao desligada ou
  -- de outro produto, e produto com grade sem o tamanho: recusa com o motivo. O custo e o preco gravados sao os desta hora.
  FOR v_ent IN
    SELECT (e ->> 'product_id')::uuid AS product_id,
           (e ->> 'variant_id')::uuid AS variant_id,
           (e ->> 'quantidade')::integer AS quantidade
      FROM jsonb_array_elements(v_entregues) e
  LOOP
    SELECT p.nome, p.custo, p.preco_venda, p.deleted_at IS NULL, p.ativo
      INTO v_ent_nome, v_ent_custo, v_ent_preco, v_ent_viva, v_ent_ligada
      FROM public.produtos p
     WHERE p.id = v_ent.product_id;
    IF NOT FOUND OR v_ent_viva IS NOT TRUE THEN
      RAISE EXCEPTION 'A peça escolhida para a troca é de um produto excluído. Escolha outra peça.' USING ERRCODE = '22023';
    END IF;
    IF v_ent_ligada IS NOT TRUE THEN
      RAISE EXCEPTION 'A peça escolhida para a troca é de um produto desligado (%). Ligue o produto ou escolha outra peça.', v_ent_nome
        USING ERRCODE = '22023';
    END IF;
    v_ent_tamanho := NULL;
    IF v_ent.variant_id IS NOT NULL THEN
      SELECT v.value, COALESCE(v.price_override, v_ent_preco), v.active, v.product_id
        INTO v_ent_tamanho, v_ent_preco, v_ent_ligada, v_ent_pai
        FROM public.product_variants v
       WHERE v.id = v_ent.variant_id;
      IF NOT FOUND OR v_ent_pai IS DISTINCT FROM v_ent.product_id THEN
        RAISE EXCEPTION 'O tamanho escolhido para a troca não é de %. Recarregue o app e escolha de novo.', v_ent_nome
          USING ERRCODE = '22023';
      END IF;
      IF v_ent_ligada IS NOT TRUE THEN
        RAISE EXCEPTION 'O tamanho % de % está desligado. Escolha outro tamanho para a troca.', v_ent_tamanho, v_ent_nome
          USING ERRCODE = '22023';
      END IF;
      UPDATE public.product_variants
         SET stock_increment = stock_increment - v_ent.quantidade
       WHERE id = v_ent.variant_id AND stock_increment >= v_ent.quantidade;
    ELSE
      IF EXISTS (SELECT 1 FROM public.product_variants v WHERE v.product_id = v_ent.product_id AND v.active) THEN
        RAISE EXCEPTION 'Escolha o tamanho de % entregue na troca.', v_ent_nome USING ERRCODE = '22023';
      END IF;
      UPDATE public.produtos
         SET estoque = estoque - v_ent.quantidade
       WHERE id = v_ent.product_id AND estoque >= v_ent.quantidade;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não há % unidade(s) de % no estoque.', v_ent.quantidade, btrim(v_ent_nome || ' ' || COALESCE(v_ent_tamanho, ''))
        USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.devolucao_itens_entregues (devolucao_id, product_id, variant_id, quantidade, custo_unitario, preco_unitario)
    VALUES (p_id, v_ent.product_id, v_ent.variant_id, v_ent.quantidade, v_ent_custo, v_ent_preco);
    v_saida := v_saida || jsonb_build_array(jsonb_build_object(
      'product_id', v_ent.product_id, 'variant_id', v_ent.variant_id, 'quantidade', v_ent.quantidade,
      'produto', v_ent_nome, 'tamanho', v_ent_tamanho));
  END LOOP;
  -- <<< a peca entregue na troca: a baixa (20261683000000)

  IF p_resolucao = 'reembolso' THEN
    -- Achado G: pagamento online com mais de 180 dias — o executor
    -- (supabase/functions/_shared/estorno.ts, guardaAntesDeChamar) RECUSA
    -- antes de chamar o Mercado Pago (prazo_vicio_dias aceita até 365, o MP
    -- só até 180). Abrir a linha em order_refunds ali só criaria um
    -- 'recusado' e a devolução concluiria sem dinheiro sair e sem caminho de
    -- refazer. Vai direto pelo caminho manual (a loja resolve fora do app).
    v_pago_pelo_app := v_o.payment_method = 'online'
                       AND v_o.payment_status IN ('pago', 'pago_apos_expirar')
                       AND v_o.gateway_payment_id IS NOT NULL
                       AND v_o.paid_at IS NOT NULL
                       AND now() - v_o.paid_at <= interval '180 days';

    -- Mesma reserva nos dois caminhos, inclusive contestacao em processamento.
    -- Passar de 180 dias muda quem devolve, nunca o saldo ainda disponivel.
    v_disponivel := public.pedido__saldo_a_estornar(v_o.id);
    v_disponivel := GREATEST(COALESCE(v_disponivel, 0), 0);

    -- Achado A: valor explícito do lojista continua recusado se passar do
    -- disponível (erro dele, ele corrige); o DEFAULT (valor dos itens + frete
    -- de ida) é CAPADO no disponível em vez de recusar a conclusão — era isto
    -- que fazia uma devolução integral com cupom (itens no preço cheio,
    -- 220 > 120 pagos) travar para sempre.
    IF p_valor_reembolso IS NOT NULL THEN
      v_valor := round(p_valor_reembolso, 2);
      IF v_valor <= 0 THEN
        RAISE EXCEPTION 'Informe o valor do reembolso.' USING ERRCODE = '22023';
      END IF;
      IF v_pago_pelo_app THEN
        IF v_valor > v_disponivel THEN
          RAISE EXCEPTION 'O reembolso (R$ %) passa do que ainda pode ser devolvido deste pedido (R$ %).',
            v_valor, v_disponivel USING ERRCODE = '22023';
        END IF;
      ELSE
        IF v_valor > v_disponivel THEN
          RAISE EXCEPTION 'O reembolso (R$ %) passa do que ainda pode ser devolvido deste pedido (R$ %).',
            v_valor, v_disponivel USING ERRCODE = '22023';
        END IF;
      END IF;
    ELSE
      v_valor := LEAST(round(v_d.valor_itens + v_d.valor_frete_ida, 2), v_disponivel);
      IF v_valor <= 0 THEN
        RAISE EXCEPTION 'Não há valor disponível para reembolso deste pedido.' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF v_pago_pelo_app THEN
      INSERT INTO public.order_refunds (order_id, amount, motivo, solicitado_por, status)
      VALUES (v_o.id, v_valor, 'Devolução ' || v_d.protocolo, 'lojista', 'solicitado')
      RETURNING id INTO v_refund_id;
    ELSE
      v_manual := true;
    END IF;
  END IF;

  UPDATE public.devolucoes
     SET status = 'concluida', resolucao_final = p_resolucao,
         valor_reembolso = CASE WHEN p_resolucao = 'reembolso' THEN v_valor END,
         refund_id = v_refund_id, reembolso_manual = v_manual,
         observacao_inspecao = NULLIF(btrim(COALESCE(p_observacao, '')), ''),
         concluida_em = now(), updated_at = now()
   WHERE id = p_id;

  PERFORM public.devolucao__registrar_evento(p_id, 'recebida', 'concluida', 'loja',
    CASE p_resolucao
      WHEN 'reembolso' THEN 'Reembolso de R$ ' || to_char(v_valor, 'FM999G999G990D00')
        || CASE WHEN v_manual THEN ' (devolvido pela loja fora do app)' ELSE ' pelo Mercado Pago' END
      WHEN 'troca' THEN 'Troca combinada com a loja'
      ELSE 'Vale-troca emitido'
    END);

  RETURN jsonb_build_object(
    'id', p_id, 'status', 'concluida', 'resolucao', p_resolucao,
    'valor_reembolso', CASE WHEN p_resolucao = 'reembolso' THEN v_valor END,
    'refund_id', v_refund_id, 'reembolso_manual', v_manual,
    -- 20261642000000: 'reestocados' conta so o que voltou A VENDA; as do cantinho vao em 'sem_tamanho'.
    -- 20261659000000: as de produto excluido vao em 'fora_do_estoque' (voltaram para a loja, nao para a venda).
    'reestocados', v_reestocados - v_sem_tamanho - v_fora_do_estoque, 'sem_tamanho', v_sem_tamanho,
    'fora_do_estoque', v_fora_do_estoque,
    -- 20261683000000: as pecas entregues na troca, com nome e tamanho (lista vazia no reembolso e no vale).
    'entregues', v_saida
  );
END;
$$;

-- O EXECUTE de sempre da conclusao: o painel (authenticated) e o service_role; nunca PUBLIC nem anon.
REVOKE ALL ON FUNCTION public.admin_devolucao_concluir(uuid, text, jsonb, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_concluir(uuid, text, jsonb, numeric, text, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. admin_devolucao_concluir_com_origem: o corpo da 20261675000000, repassando p_entregues (assinatura nova: + p_entregues)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_devolucao_concluir_com_origem(uuid, text, jsonb, numeric, text, text);

CREATE OR REPLACE FUNCTION public.admin_devolucao_concluir_com_origem(
  p_id uuid, p_resolucao text, p_itens jsonb,
  p_valor_reembolso numeric DEFAULT NULL, p_observacao text DEFAULT NULL, p_origem_saida text DEFAULT NULL,
  p_entregues jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $func$
DECLARE
  v_resultado jsonb;
BEGIN
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_origem_saida IS NOT NULL AND p_origem_saida NOT IN ('gaveta', 'banco_pix', 'maquininha', 'mp_painel') THEN
    RAISE EXCEPTION 'Escolha de onde saiu o dinheiro do reembolso.' USING ERRCODE = '22023';
  END IF;
  v_resultado := public.admin_devolucao_concluir(p_id, p_resolucao, p_itens, p_valor_reembolso, p_observacao, p_entregues);
  IF p_origem_saida IS NULL THEN
    RETURN v_resultado;
  END IF;
  IF v_resultado->>'reembolso_manual' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'A origem do dinheiro só se aplica ao reembolso feito por fora.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.devolucoes SET origem_saida = p_origem_saida, saida_registrada_em = now()
   WHERE id = p_id;
  IF p_origem_saida = 'mp_painel' THEN
    INSERT INTO public.devolucao_conferencia_mp (devolucao_id, aviso) VALUES (p_id, 'mp_nao_conferido');
    RETURN v_resultado || jsonb_build_object('aviso_origem_saida', 'mp_nao_conferido');
  END IF;
  RETURN v_resultado;
END;
$func$;

-- O EXECUTE de sempre da porta com origem (20261675000000): so o painel (authenticated).
REVOKE ALL ON FUNCTION public.admin_devolucao_concluir_com_origem(uuid, text, jsonb, numeric, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_concluir_com_origem(uuid, text, jsonb, numeric, text, text, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. fin_dre: o corpo da 20261675000000 + o custo da peca entregue na troca no CMV
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fin_dre(p_inicio date, p_fim date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_online numeric;
  v_balcao numeric;
  v_outras_receitas numeric;
  v_ded_derivadas numeric;
  v_ded_manuais numeric;
  v_deducoes numeric;
  v_cmv numeric;
  v_cmv_volta numeric;
  -- 20261683000000: o custo da peca entregue na troca (saiu do estoque no dia da entrega).
  v_cmv_troca numeric;
  v_cmv_estimado boolean;
  v_variaveis numeric;
  v_fixas numeric;
  v_financeiro numeric;
  v_bruta numeric;
  v_liquida numeric;
  v_lucro_bruto numeric;
  v_margem numeric;
  v_operacional numeric;
  v_linhas_manuais jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF p_inicio IS NULL OR p_fim IS NULL OR p_fim < p_inicio OR p_fim - p_inicio > 400 THEN
    RAISE EXCEPTION 'Período inválido (até 400 dias).' USING ERRCODE = '22023';
  END IF;

  -- Competência: derivados pela data do dinheiro; manuais pela competência,
  -- previstos inclusive (a despesa do mês pesa no mês, paga ou não). Estorno
  -- pendente ainda não é dedução. Uma consulta só (sem tabela temporária: a
  -- função roda também em transação só-leitura).
  WITH mov AS (
    SELECT * FROM public.fin__movimentos(NULL, NULL) m
     WHERE m.data_competencia BETWEEN p_inicio AND p_fim
       AND (m.status = 'realizado' OR (m.status = 'previsto' AND m.origem <> 'estorno'))
  ), manuais AS (
    SELECT m.tipo, m.valor, c.grupo_dre, c.nome
      FROM mov m JOIN public.fin_categorias c ON c.id = m.categoria_id
     WHERE m.origem IN ('manual', 'ajuste_caixa') AND m.tipo <> 'transferencia'
  ), vendas_cmv AS (
    -- Mesmo dia (ou estoque devolvido antes do pagamento tardio): custo líquido zero.
    -- Se voltou em outro dia, a venda conserva seu custo; o crédito tem data própria.
    SELECT oi.quantity * COALESCE(oic.custo, p.custo, 0) AS valor,
           oic.item_id IS NULL AS estimado
      FROM mov m
      JOIN public.marketplace_orders o ON o.id = m.pedido_id
      JOIN public.marketplace_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.produtos p ON p.id = oi.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
     WHERE m.origem IN ('venda_online', 'venda_balcao', 'venda_entrega')
       AND NOT (o.status = 'cancelled' AND o.stock_returned_at IS NOT NULL
                AND public.fin__dia(o.stock_returned_at) <= m.data_competencia)
  ), creditos_cmv AS (
    -- A parcela que já voltou por devolução continua creditada no dia em que voltou.
    SELECT di.quantidade * COALESCE(oic.custo, p.custo, 0) AS valor,
           oic.item_id IS NULL AS estimado
      FROM public.devolucao_itens di
      JOIN public.devolucoes d ON d.id = di.devolucao_id
      JOIN public.marketplace_orders o ON o.id = d.order_id
      LEFT JOIN public.produtos p ON p.id = di.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = di.order_item_id
     WHERE public.fin__dia(di.reestocado_em) BETWEEN p_inicio AND p_fim
       AND (NOT (o.status = 'cancelled' AND o.stock_returned_at IS NOT NULL)
            OR (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
                AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) < public.fin__dia(o.stock_returned_at)
                AND di.reestocado_em <= o.stock_returned_at))
    UNION ALL
    -- Cancelamento: devolver_estoque só repõe as unidades ainda não reestocadas.
    -- O custo dessas unidades volta na data do estoque, não na data do estorno.
    SELECT restante.quantidade * COALESCE(oic.custo, p.custo, 0),
           oic.item_id IS NULL
      FROM public.marketplace_orders o
      JOIN public.marketplace_order_items oi ON oi.order_id = o.id
      LEFT JOIN public.produtos p ON p.id = oi.product_id
      LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
      CROSS JOIN LATERAL (
        SELECT oi.quantity - COALESCE(sum(di.quantidade), 0) AS quantidade
          FROM public.devolucao_itens di
         WHERE di.order_item_id = oi.id AND di.reestocado_em <= o.stock_returned_at
      ) restante
     WHERE o.status = 'cancelled'
       AND public.fin__dia(o.stock_returned_at) BETWEEN p_inicio AND p_fim
       AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')
       AND public.fin__dia(COALESCE(o.pagamento_recebido_em, o.paid_at)) < public.fin__dia(o.stock_returned_at)
       AND restante.quantidade > 0
  )
  SELECT
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem IN ('venda_online', 'venda_entrega')),
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem = 'venda_balcao'),
    (SELECT COALESCE(sum(valor), 0) FROM mov WHERE origem IN ('estorno', 'estorno_externo', 'devolucao')),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'entrada' AND grupo_dre = 'receita'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'deducao'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'custo_variavel'),
    (SELECT COALESCE(sum(valor), 0) FROM manuais WHERE tipo = 'saida' AND grupo_dre = 'despesa_fixa'),
    (SELECT COALESCE(sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END), 0)
       FROM manuais WHERE grupo_dre = 'financeiro'),
    (SELECT COALESCE(sum(valor), 0) FROM vendas_cmv),
    (SELECT COALESCE(sum(valor), 0) FROM creditos_cmv),
    (EXISTS (SELECT 1 FROM vendas_cmv WHERE estimado)
      OR EXISTS (SELECT 1 FROM creditos_cmv WHERE estimado)),
    -- As categorias do grupo 'financeiro' abrem por baixo de "(+/-) Resultado financeiro", que e
    -- ENTRADA menos SAIDA (v_financeiro, acima). Por isso a linha de cada categoria sai com o mesmo
    -- sinal: tarifa, juros pagos e quebra de caixa (saida) negativos; rendimento e sobra (entrada)
    -- positivos, e a soma das linhas fecha com resultado_financeiro. Antes, 'valor' era sempre a
    -- soma sem sinal e a tela mostrava a tarifa como ganho (20261382000000). Os outros grupos nao
    -- mudam: ali o sinal e do grupo (a tela subtrai) e a categoria so combina com um tipo.
    -- 'total' (sem sinal) continua mandando na ordem das linhas, como antes.
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('grupo', g.grupo_dre, 'categoria', g.nome, 'valor', g.valor_dre)
                               ORDER BY g.ordem, g.total DESC), '[]'::jsonb)
       FROM (SELECT grupo_dre, nome, sum(valor) AS total,
                    CASE WHEN grupo_dre = 'financeiro'
                         THEN sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END)
                         ELSE sum(valor) END AS valor_dre,
                    CASE grupo_dre WHEN 'receita' THEN 1 WHEN 'deducao' THEN 2 WHEN 'custo_variavel' THEN 4
                                   WHEN 'despesa_fixa' THEN 5 ELSE 6 END AS ordem
               FROM manuais WHERE grupo_dre <> 'fora_dre'
              GROUP BY grupo_dre, nome) g)
    INTO v_online, v_balcao, v_ded_derivadas, v_outras_receitas, v_ded_manuais,
         v_variaveis, v_fixas, v_financeiro, v_cmv, v_cmv_volta, v_cmv_estimado, v_linhas_manuais;

  -- >>> a peca entregue na troca (20261683000000)
  -- A peca que a loja ENTREGA na troca saiu do estoque no dia da entrega (fuso da loja, fin__dia, como o resto): o custo dela entra no
  -- CMV do periodo pelo custo GRAVADO na hora (sem custo gravado, o de hoje do produto, e o CMV vira estimado, como a venda sem custo do
  -- dia). A receita nao muda (a troca nao recebe nem devolve dinheiro); a peca que voltou ja credita o custo dela em creditos_cmv, no dia
  -- em que voltou ao estoque.
  SELECT COALESCE(sum(e.quantidade * COALESCE(e.custo_unitario, p.custo, 0)), 0),
         v_cmv_estimado OR COALESCE(bool_or(e.custo_unitario IS NULL), false)
    INTO v_cmv_troca, v_cmv_estimado
    FROM public.devolucao_itens_entregues e
    LEFT JOIN public.produtos p ON p.id = e.product_id
   WHERE public.fin__dia(e.entregue_em) BETWEEN p_inicio AND p_fim;
  -- <<< a peca entregue na troca (20261683000000)

  -- CMV do periodo = custo das vendas MENOS o custo que voltou por devolucao no periodo, SEM piso (20261399600000).
  -- Pode dar NEGATIVO: vendeu em outubro, devolveu em novembro, e o custo que volta em novembro e' maior que o das
  -- vendas de novembro. E' um CREDITO de custo, no mesmo mes em que a receita devolvida sai como deducao ("Estornos e
  -- devolucoes"). Antes, GREATEST(..., 0) cortava o credito em zero: o lucro desse mes saia menor que o real e a soma
  -- dos meses nao fechava com o periodo inteiro. A tela ja mostra o CMV negativo como credito (src/lib/financeiro.ts).
  v_cmv := v_cmv - v_cmv_volta;
  v_cmv := v_cmv + v_cmv_troca;
  v_deducoes := v_ded_derivadas + v_ded_manuais;
  v_bruta := v_online + v_balcao + v_outras_receitas;
  v_liquida := v_bruta - v_deducoes;
  v_lucro_bruto := v_liquida - v_cmv;
  v_margem := v_lucro_bruto - v_variaveis;
  v_operacional := v_margem - v_fixas;

  RETURN jsonb_build_object(
    'receita_bruta', v_bruta,
    'receita_online', v_online,
    'receita_balcao', v_balcao,
    'deducoes', v_deducoes,
    'estornos_e_devolucoes_reais', v_ded_derivadas,
    'receita_liquida', v_liquida,
    'cmv', v_cmv,
    'cmv_estimado', v_cmv_estimado,
    'lucro_bruto', v_lucro_bruto,
    'custos_variaveis', v_variaveis,
    'margem_contribuicao', v_margem,
    'despesas_fixas', v_fixas,
    'resultado_operacional', v_operacional,
    'resultado_financeiro', v_financeiro,
    'lucro_liquido', v_operacional + v_financeiro,
    'linhas',
      (SELECT COALESCE(jsonb_agg(l - 'ordem' ORDER BY (l ->> 'ordem')::int), '[]'::jsonb) FROM (
         SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas pelo app', 'valor', v_online, 'ordem', 1) AS l
          WHERE v_online > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'receita', 'categoria', 'Vendas na loja física', 'valor', v_balcao, 'ordem', 1)
          WHERE v_balcao > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'deducao', 'categoria', 'Estornos e devoluções', 'valor', v_ded_derivadas, 'ordem', 2)
          WHERE v_ded_derivadas > 0
         UNION ALL SELECT jsonb_build_object('grupo', 'cmv', 'categoria', 'Custo das mercadorias vendidas', 'valor', v_cmv, 'ordem', 3)
          WHERE v_cmv <> 0
       ) x) || v_linhas_manuais
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. get_admin_analytics_v2: o corpo da 20261678000000 + a troca com a peca entregue (as duas copias: ranking e grafico do dia)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_analytics_v2(p_limit_days integer DEFAULT 90)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
    result json;
    active_users_count int;
    low_stock_count int;

    -- Today stats
    today_revenue numeric;
    today_count bigint;
    today_pending bigint;
    yesterday_revenue numeric;
    yesterday_count bigint;
    today_rev_trend numeric;
    today_count_trend numeric;

    -- month stats (rolling 30 days)
    month_revenue numeric;
    month_count bigint;
    prev_month_revenue numeric;
    prev_month_count bigint;
    month_rev_trend numeric;
    month_count_trend numeric;

    -- executive stats (all-time)
    total_rev numeric;
    total_ord bigint;

    -- avg ticket (all-time)
    avg_ticket numeric;

    -- active customers (all-time)
    active_customers bigint;

    -- inventory values
    inv_cost_total numeric;
    inv_value_total numeric;
    inv_revenue_total numeric;
    inv_revenue_without_cost numeric;
    inv_products_without_cost bigint;
    inv_products_with_cost bigint;

    -- lists
    rev_history json;
    top_prods json;

    -- dinheiro reconhecido: pedido concluído e cobrança paga fora do prazo,
    -- mesmo com o pedido cancelado (achados 2 e 3, 22/08/2026)
    delivered_total bigint;
    paid_on_cancelled bigint;

    -- produtos vendidos SEM custo cadastrado: ficam fora do lucro e do top 5 (20261234000000)
    products_without_cost bigint;
BEGIN
    -- 0. Security Check
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;
    -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui (20261199000000).
    IF NOT public.is_admin_atual() THEN
        RAISE EXCEPTION 'Acesso negado: privilégios de administrador necessários.';
    END IF;

    -- 1. Today vs Yesterday (Same period)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO today_revenue, today_count
    FROM public.marketplace_orders
    WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO yesterday_revenue, yesterday_count
    FROM public.marketplace_orders
    WHERE created_at >= date_trunc('day', (now() - interval '1 day') AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'
    AND created_at < now() - interval '1 day'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    today_rev_trend := CASE WHEN yesterday_revenue > 0 THEN ((today_revenue - yesterday_revenue) / yesterday_revenue) * 100 ELSE (CASE WHEN today_revenue > 0 THEN 100 ELSE 0 END) END;
    today_count_trend := CASE WHEN yesterday_count > 0 THEN ((today_count::numeric - yesterday_count::numeric) / yesterday_count::numeric) * 100 ELSE (CASE WHEN today_count > 0 THEN 100 ELSE 0 END) END;

    SELECT COUNT(*) INTO today_pending
    FROM public.marketplace_orders
    WHERE status in ('pending', 'new', 'processing');

    -- 2. month vs Previous Month (Rolling 30 Days)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO month_revenue, month_count
    FROM public.marketplace_orders
    WHERE created_at >= now() - interval '30 days'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO prev_month_revenue, prev_month_count
    FROM public.marketplace_orders
    WHERE created_at >= now() - interval '60 days'
    AND created_at < now() - interval '30 days'
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    month_rev_trend := CASE WHEN prev_month_revenue > 0 THEN ((month_revenue - prev_month_revenue) / prev_month_revenue) * 100 ELSE (CASE WHEN month_revenue > 0 THEN 100 ELSE 0 END) END;
    month_count_trend := CASE WHEN prev_month_count > 0 THEN ((month_count::numeric - prev_month_count::numeric) / prev_month_count::numeric) * 100 ELSE (CASE WHEN month_count > 0 THEN 100 ELSE 0 END) END;

    -- 3. Executive Metrics (All-time total metrics)
    SELECT COALESCE(SUM(total), 0), COUNT(*)
    INTO total_rev, total_ord
    FROM public.marketplace_orders
    WHERE status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    avg_ticket := CASE WHEN total_ord > 0 THEN total_rev / total_ord ELSE 0 END;

    SELECT COUNT(DISTINCT COALESCE(user_id::text, customer_data->>'email', customer_data->>'whatsapp'))
    INTO active_customers
    FROM public.marketplace_orders
    WHERE status NOT IN ('cancelled', 'returned')
    AND (payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'));

    SELECT COUNT(*) INTO active_users_count FROM public.profiles;

    -- Estoque efetivo: soma dos `stock_increment` das variantes ATIVAS
    -- quando existe ao menos uma variante ativa; senão a coluna
    -- `produtos.estoque` crua. É a MESMA regra de src/lib/mappers.ts:98-107
    -- (mapProductFromDB), que o cartão do produto, o formulário e a loja já
    -- usam — antes esta função lia a coluna crua e divergia (achado 13,
    -- 20/08/2026). Calculada uma única vez e usada nos dois agregados
    -- abaixo (estoque baixo, custo/valor de estoque).
    WITH estoque_efetivo AS (
        SELECT
            p.custo,
            p.preco_venda,
            p.estoque_minimo,
            CASE
                WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_ativas, 0)
                ELSE p.estoque
            END AS estoque,
            CASE
                WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_venda, 0)
                ELSE p.preco_venda * p.estoque
            END AS faturamento
        FROM public.produtos p
        LEFT JOIN LATERAL (
            SELECT
                COUNT(*) FILTER (WHERE pv.active) AS qtd_ativas,
                SUM(COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_ativas,
                SUM(COALESCE(pv.price_override, p.preco_venda) * COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_venda
            FROM public.product_variants pv
            WHERE pv.product_id = p.id
        ) v ON true
        WHERE p.deleted_at IS NULL AND p.ativo = true
    )
    SELECT
        COUNT(*) FILTER (WHERE estoque <= COALESCE(estoque_minimo, 5)),
        COALESCE(SUM(custo * estoque), 0),
        -- Só produto COM custo: sem custo, a venda inteira contava como lucro em "Lucro se vender tudo" (20261214000000).
        COALESCE(SUM(faturamento) FILTER (WHERE custo IS NOT NULL), 0),
        COALESCE(SUM(faturamento), 0),
        COALESCE(SUM(faturamento) FILTER (WHERE custo IS NULL), 0),
        COUNT(*) FILTER (WHERE custo IS NULL AND estoque > 0),
        COUNT(*) FILTER (WHERE custo IS NOT NULL AND estoque > 0)
    INTO low_stock_count, inv_cost_total, inv_value_total, inv_revenue_total, inv_revenue_without_cost, inv_products_without_cost, inv_products_with_cost
    FROM estoque_efetivo;

    -- 4. Revenue, Orders, Profit & Cost History (Filtered by p_limit_days for performance)
    -- This scans only within the required range using the created_at index or created_at::date expression index
    SELECT json_agg(h)
    INTO rev_history
    FROM (
        WITH days AS (
            SELECT generate_series(
                ((now() AT TIME ZONE 'America/Sao_Paulo')
                - (p_limit_days || ' days')::interval)::date,
                (now() AT TIME ZONE 'America/Sao_Paulo')::date,
                interval '1 day'
            )::date AS day
        ),
        daily_orders AS (
            SELECT
                (o.created_at AT TIME ZONE 'America/Sao_Paulo')::date AS day,
                COALESCE(SUM(o.total), 0) AS revenue,
                COUNT(o.id)::int as orders
            FROM public.marketplace_orders o
            WHERE o.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day'
              AND o.status NOT IN ('cancelled', 'returned')
              AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
            GROUP BY ((o.created_at AT TIME ZONE 'America/Sao_Paulo')::date)
        ),
        devs AS MATERIALIZED (
            -- DINHEIRO de cada devolucao CONCLUIDA com reembolso ou vale (troca NAO conta: a peca sai de novo), em reais de PRODUTO (sem o frete de ida) (20261399995000).
            -- vv = valor das pecas que voltaram (toda condicao menos 'ausente'); va = valor das pecas 'Nao veio' (ficaram com a cliente).
            -- pm = o dinheiro devolvido: reembolso = valor_reembolso menos a parte dele que foi o frete de ida (devolucao de reembolso SEM valor gravado = o das pecas que voltaram, como era antes);
            -- o frete de ida sai so ate o que o reembolso pagou ALEM das pecas da devolucao, nunca acima do frete gravado (20261662000000): o reembolso
            -- sem o frete (a peca 'Nao veio', a lojista que corrigiu o valor) nao desconta frete nenhum; o que passa das pecas e do frete segue como excesso.
            -- So conta o reembolso que SAIU (20261662000000), como o Financeiro: a linha ligada (refund_id) 'concluido' ou a devolucao manual (a loja
            -- devolveu fora do app); pendente, em processamento, falhou ou recusado = 0 (as pecas seguem na quantidade devolvida e no custo que volta).
            -- vale = 0 (20261659000000): o vale-troca e' credito na loja, nao dinheiro que saiu; como no Financeiro, a venda da peca fica no lucro
            -- e as pecas do vale seguem na quantidade devolvida e no custo que volta (reestocadas). Antes era o valor das pecas que voltaram.
            -- fv / fa = a fracao do valor de cada peca que esse dinheiro cobriu: primeiro as pecas que voltaram, so depois as 'Nao veio'.
            -- excesso = o que passou do valor de todas as pecas da devolucao: vai para o rateio do pedido (como o estorno sem devolucao).
            SELECT dv.id AS devolucao_id,
                   dv.order_id,
                   CASE WHEN x.vv > 0 THEN LEAST(m.pm, x.vv) / x.vv ELSE 0 END AS fv,
                   CASE WHEN x.va > 0 THEN LEAST(GREATEST(m.pm - x.vv, 0), x.va) / x.va ELSE 0 END AS fa,
                   GREATEST(0, m.pm - x.vv - x.va) AS excesso
              FROM public.devolucoes dv
              CROSS JOIN LATERAL (SELECT COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao IS DISTINCT FROM 'ausente'), 0) AS vv,
                                         COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao = 'ausente'), 0) AS va
                                    FROM public.devolucao_itens dx
                                   WHERE dx.devolucao_id = dv.id) x
              CROSS JOIN LATERAL (SELECT CASE WHEN dv.resolucao_final = 'vale' THEN 0
                                              WHEN dv.resolucao_final = 'troca' THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                                   AND NOT (dv.reembolso_manual
                                                            OR EXISTS (SELECT 1 FROM public.order_refunds rq WHERE rq.id = dv.refund_id AND rq.status = 'concluido'))
                                              THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                              THEN GREATEST(0, dv.valor_reembolso - LEAST(COALESCE(dv.valor_frete_ida, 0), GREATEST(dv.valor_reembolso - x.vv - x.va, 0)))
                                              ELSE x.vv END AS pm) m
             WHERE dv.status = 'concluida'
               -- A troca COM a peca entregue gravada (20261683000000) entra como o vale: dinheiro devolvido 0, e a peca que voltou segue na
               -- quantidade devolvida e no custo que volta (reestocada); a peca entregue entra pelo CTE entregues, abaixo. A troca SEM peca
               -- gravada (concluida antes da 20261683000000) continua fora, como antes.
               AND (dv.resolucao_final = 'troca' AND EXISTS (SELECT 1 FROM public.devolucao_itens_entregues de WHERE de.devolucao_id = dv.id)
                    OR dv.resolucao_final IN ('reembolso', 'vale'))
               AND EXISTS (SELECT 1 FROM public.marketplace_orders dj
                            WHERE dj.id = dv.order_id
                              AND dj.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day')
        ),
        dev_item AS (
            -- O que as devolucoes concluidas fizeram com CADA item vendido, numa passada so (agrupado por item):
            -- pecas devolvidas que voltaram (sem as 'Nao veio'), as que voltaram a PRATELEIRA (reestocado_em preenchido: so o custo delas e' devolvido ao lucro)
            -- e o dinheiro que as devolucoes devolveram POR este item (fv/fa de cada devolucao).
            SELECT di.order_item_id,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.condicao IS DISTINCT FROM 'ausente'), 0) AS devolvidas,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.reestocado_em IS NOT NULL AND di.condicao IS DISTINCT FROM 'ausente'), 0) AS reestocadas,
                   COALESCE(SUM(di.quantidade * di.valor_unitario * CASE WHEN di.condicao = 'ausente' THEN d.fa ELSE d.fv END), 0) AS dinheiro
              FROM public.devolucao_itens di
              JOIN devs d ON d.devolucao_id = di.devolucao_id
             GROUP BY di.order_item_id
        ),
        pecas AS MATERIALIZED (
            -- Uma linha por item vendido: pago = o que a cliente pagou por UMA peca (preco menos o rateio do cupom);
            -- dinheiro_dev = o dinheiro devolvido por este item pelas devolucoes, nunca acima do que o item pagou.
            -- A consulta de baixo sai DAQUI (produto, dia e status do pedido vem junto): juntar de novo pelo item_id deixava o planejador sem estatistica da CTE e ele refazia a conta por linha.
            SELECT oi.id AS item_id,
                   oi.order_id,
                   oi.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   oi.quantity AS q,
                   pg.pago,
                   LEAST(oi.quantity, COALESCE(dv.devolvidas, 0))::int AS devolvidas,
                   LEAST(oi.quantity, COALESCE(dv.reestocadas, 0))::int AS reestocadas,
                   LEAST(oi.quantity * pg.pago, COALESCE(dv.dinheiro, 0)) AS dinheiro_dev,
                   -- 20261683000000: so a peca entregue na troca (CTE entregues) traz custo proprio; a venda usa o do dia da venda.
                   NULL::numeric AS custo_entregue
              FROM public.marketplace_order_items oi
              JOIN public.marketplace_orders o ON o.id = oi.order_id
              CROSS JOIN LATERAL (SELECT oi.price - CASE
                        WHEN COALESCE(o.discount, 0) <= 0 THEN 0
                        ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(
                            (SELECT SUM(desconto_item.quantity * desconto_item.price)
                               FROM public.marketplace_order_items desconto_item
                              WHERE desconto_item.order_id = o.id), 0))
                    END AS pago) pg
              LEFT JOIN dev_item dv ON dv.order_item_id = oi.id
             WHERE o.status NOT IN ('cancelled', 'returned')
               AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
               AND o.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day'
        ),
        sobra AS MATERIALIZED (
            -- Dinheiro devolvido que NAO tem peca por tras, por pedido, e quanto dele cai em cada item (taxa de 0 a 1 do que o item ainda pagou).
            -- residual = ESTORNO SEM devolucao ("cortesia"): o que o Mercado Pago confirmou devolvido (valor_estornado) menos o que foi devolvido POR uma devolucao
            -- concluida (a linha de order_refunds ligada em devolucoes.refund_id: esse dinheiro ja entra pelo dinheiro_dev). Nunca abaixo de zero.
            -- excesso = o que uma devolucao devolveu alem do valor das pecas dela. folga = o que os itens do pedido ainda pagaram depois do dinheiro das devolucoes:
            -- e' entre eles que o residual e o excesso se repartem (proporcional), sem passar do que cada um pagou. Dinheiro que sobrar sem item para receber nao e' lucro de produto
            -- (o frete devolvido, por exemplo). Pedido 'estornado' (devolvido por inteiro) fica com a folga toda: o Financeiro o conta como pago e devolvido.
            SELECT t.order_id,
                   CASE WHEN t.estornado THEN 1
                        ELSE LEAST(1, COALESCE((t.residual + t.excesso) / NULLIF(t.folga, 0), 0)) END AS taxa
              FROM (
            SELECT so.id AS order_id,
                   so.payment_status = 'estornado' AS estornado,
                   GREATEST(0, COALESCE(so.valor_estornado, 0) - COALESCE((
                       SELECT SUM(rf.amount)
                         FROM public.order_refunds rf
                        WHERE rf.order_id = so.id
                          AND rf.status = 'concluido'
                          AND EXISTS (SELECT 1 FROM public.devolucoes dv_lig
                                       WHERE dv_lig.refund_id = rf.id
                                         AND dv_lig.order_id = so.id)), 0)
                       -- Devolvido pelo painel do Mercado Pago: a lojista marcou "ja devolvi por fora" (que solta o refund_id) e o webhook
                       -- gravou OUTRA linha 'sistema' concluida depois da conclusao (o mesmo criterio de reemitir_reembolso_da_devolucao).
                       -- valor_estornado ja soma essa linha, mas o dinheiro saiu POR uma devolucao manual (que conta no devs): sai do lucro
                       -- pelas pecas devolvidas, nao de novo como cortesia. Limitado ao que o painel de fato devolveu (soma das linhas 'sistema').
                       -- A devolucao cuja linha ligada falhou ou foi recusada NAO entra mais aqui (20261662000000): o reembolso dela nao saiu e
                       -- ela nao tira dinheiro no devs, entao o que o painel devolveu por ela fica no residual (o Financeiro conta a linha 'sistema').
                       - COALESCE((
                       SELECT LEAST(g.valor, COALESCE((
                                  SELECT SUM(sp.amount)
                                    FROM public.order_refunds sp
                                   WHERE sp.order_id = so.id
                                     AND sp.solicitado_por = 'sistema'
                                     AND sp.status = 'concluido'
                                     AND sp.mp_chargeback_id IS NULL
                                     AND sp.created_at >= g.desde), 0))
                         FROM (SELECT SUM(dvp.valor_reembolso) AS valor,
                                      MIN(COALESCE(dvp.concluida_em, dvp.updated_at)) AS desde
                                 FROM public.devolucoes dvp
                                WHERE dvp.order_id = so.id
                                  AND dvp.status = 'concluida'
                                  AND dvp.resolucao_final = 'reembolso'
                                  AND dvp.valor_reembolso > 0
                                  AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g
                        WHERE g.valor IS NOT NULL), 0)) AS residual,
                   COALESCE(ex.excesso, 0) AS excesso,
                   COALESCE(pf.folga, 0) AS folga
              FROM public.marketplace_orders so
              LEFT JOIN (SELECT dd.order_id, SUM(dd.excesso) AS excesso FROM devs dd GROUP BY dd.order_id) ex ON ex.order_id = so.id
              LEFT JOIN (SELECT px.order_id, SUM(px.q * px.pago - px.dinheiro_dev) AS folga FROM pecas px GROUP BY px.order_id) pf ON pf.order_id = so.id
             WHERE (COALESCE(so.valor_estornado, 0) > 0
                    OR so.payment_status = 'estornado'
                    OR ex.order_id IS NOT NULL)
               AND so.status NOT IN ('cancelled', 'returned')
               AND (so.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
                   AND so.created_at >= now() - (p_limit_days || ' days')::interval - interval '1 day') t
        ),
        entregues AS (
            -- A peca ENTREGUE na troca (20261683000000), no formato de pecas: no pedido da devolucao (so pedido que esta em pecas: o dia, o
            -- status e o pagamento decidem como nas pecas), receita 0, dinheiro 0, e o custo GRAVADO na hora da troca (custo_entregue; sem
            -- custo gravado, o de hoje do produto, como a venda sem custo do dia). Soma a quantidade e o custo no produto dela.
            SELECT NULL::uuid AS item_id,
                   dv.order_id,
                   de.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   de.quantidade AS q,
                   0::numeric AS pago,
                   0 AS devolvidas,
                   0 AS reestocadas,
                   0::numeric AS dinheiro_dev,
                   de.custo_unitario AS custo_entregue
              FROM public.devolucao_itens_entregues de
              JOIN public.devolucoes dv ON dv.id = de.devolucao_id
              JOIN public.marketplace_orders o ON o.id = dv.order_id
             WHERE dv.status = 'concluida'
               AND dv.resolucao_final = 'troca'
               AND dv.order_id IN (SELECT px.order_id FROM pecas px)
        ),
        daily_items AS (
            SELECT
                (pc.criado_em AT TIME ZONE 'America/Sao_Paulo')::date AS day,
                -- Lucro só dos itens com custo conhecido (custo IS NOT NULL; custo 0 é zero medido e conta): sem custo, a venda inteira virava lucro (20261234000000).
                -- O custo de cada item é o do DIA da venda (marketplace_order_item_custo, 20261242000000); venda sem registro usa o custo de hoje do produto.
                -- Lucro do produto no dia da VENDA, a mesma conta do ranking "Produtos que mais dão lucro" e do Financeiro, pedido a pedido (20261399995000):
                -- o que a cliente pagou pela peça (já com o cupom) - TODO o dinheiro devolvido (devolução, estorno ou Mercado Pago) - o custo das peças que saíram e NÃO voltaram à prateleira. Sem frete.
                -- Pedido 'estornado' (devolvido por inteiro) entra com -custo das peças que não voltaram; só o cancelado continua fora. A linha de faturamento, os pedidos e o custo vendido seguem como eram.
                COALESCE(SUM(pc.q * (pc.pago - COALESCE(oic.custo, p.custo)) + COALESCE(oic.custo, p.custo) * pc.reestocadas - pc.dinheiro_dev
                    - (pc.q * pc.pago - pc.dinheiro_dev) * COALESCE(s.taxa, 0)) FILTER (WHERE COALESCE(oic.custo, p.custo) IS NOT NULL), 0) AS profit,
                COALESCE(SUM(pc.q * COALESCE(oic.custo, p.custo, 0)) FILTER (WHERE pc.pst <> 'estornado'), 0) AS cost_sold
            FROM (SELECT * FROM pecas UNION ALL SELECT * FROM entregues) pc
            JOIN public.produtos p ON pc.product_id = p.id
            -- 20261683000000: as pecas vendidas e as entregues na troca; o custo de cada uma e' o do dia da venda (oic_venda) ou o gravado na troca.
            LEFT JOIN public.marketplace_order_item_custo oic_venda ON oic_venda.item_id = pc.item_id
            CROSS JOIN LATERAL (SELECT COALESCE(pc.custo_entregue, oic_venda.custo) AS custo) oic
            LEFT JOIN sobra s ON s.order_id = pc.order_id
            GROUP BY ((pc.criado_em AT TIME ZONE 'America/Sao_Paulo')::date)
        )
        SELECT
            TO_CHAR(d.day, 'YYYY-MM-DD') AS date,
            TO_CHAR(d.day, 'DD/MM') AS full_date,
            COALESCE(dor.revenue, 0) AS revenue,
            COALESCE(dor.orders, 0) AS orders,
            COALESCE(dit.profit, 0) AS profit,
            COALESCE(dit.cost_sold, 0) AS cost_sold
        FROM days d
        LEFT JOIN daily_orders dor ON d.day = dor.day
        LEFT JOIN daily_items dit ON d.day = dit.day
        ORDER BY d.day ASC
    ) h;

    -- 5. Top Products (All time)
    -- Lucro do produto, pedido a pedido como o Financeiro (20261399995000): o que a cliente pagou pela peça (já com o cupom) - TODO o dinheiro devolvido
    -- (devolução, estorno ou Mercado Pago, só de produto, sem frete) - o custo das peças que saíram e NÃO voltaram à prateleira. A quantidade do ranking é vendidas - devolvidas.
    -- Pedido 'estornado' (devolvido por inteiro) entra; só o cancelado (sem a venda) continua fora.
    SELECT json_agg(p)
    INTO top_prods
    FROM (
        WITH
        devs AS MATERIALIZED (
            -- DINHEIRO de cada devolucao CONCLUIDA com reembolso ou vale (troca NAO conta: a peca sai de novo), em reais de PRODUTO (sem o frete de ida) (20261399995000).
            -- vv = valor das pecas que voltaram (toda condicao menos 'ausente'); va = valor das pecas 'Nao veio' (ficaram com a cliente).
            -- pm = o dinheiro devolvido: reembolso = valor_reembolso menos a parte dele que foi o frete de ida (devolucao de reembolso SEM valor gravado = o das pecas que voltaram, como era antes);
            -- o frete de ida sai so ate o que o reembolso pagou ALEM das pecas da devolucao, nunca acima do frete gravado (20261662000000): o reembolso
            -- sem o frete (a peca 'Nao veio', a lojista que corrigiu o valor) nao desconta frete nenhum; o que passa das pecas e do frete segue como excesso.
            -- So conta o reembolso que SAIU (20261662000000), como o Financeiro: a linha ligada (refund_id) 'concluido' ou a devolucao manual (a loja
            -- devolveu fora do app); pendente, em processamento, falhou ou recusado = 0 (as pecas seguem na quantidade devolvida e no custo que volta).
            -- vale = 0 (20261659000000): o vale-troca e' credito na loja, nao dinheiro que saiu; como no Financeiro, a venda da peca fica no lucro
            -- e as pecas do vale seguem na quantidade devolvida e no custo que volta (reestocadas). Antes era o valor das pecas que voltaram.
            -- fv / fa = a fracao do valor de cada peca que esse dinheiro cobriu: primeiro as pecas que voltaram, so depois as 'Nao veio'.
            -- excesso = o que passou do valor de todas as pecas da devolucao: vai para o rateio do pedido (como o estorno sem devolucao).
            SELECT dv.id AS devolucao_id,
                   dv.order_id,
                   CASE WHEN x.vv > 0 THEN LEAST(m.pm, x.vv) / x.vv ELSE 0 END AS fv,
                   CASE WHEN x.va > 0 THEN LEAST(GREATEST(m.pm - x.vv, 0), x.va) / x.va ELSE 0 END AS fa,
                   GREATEST(0, m.pm - x.vv - x.va) AS excesso
              FROM public.devolucoes dv
              CROSS JOIN LATERAL (SELECT COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao IS DISTINCT FROM 'ausente'), 0) AS vv,
                                         COALESCE(SUM(dx.quantidade * dx.valor_unitario) FILTER (WHERE dx.condicao = 'ausente'), 0) AS va
                                    FROM public.devolucao_itens dx
                                   WHERE dx.devolucao_id = dv.id) x
              CROSS JOIN LATERAL (SELECT CASE WHEN dv.resolucao_final = 'vale' THEN 0
                                              WHEN dv.resolucao_final = 'troca' THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                                   AND NOT (dv.reembolso_manual
                                                            OR EXISTS (SELECT 1 FROM public.order_refunds rq WHERE rq.id = dv.refund_id AND rq.status = 'concluido'))
                                              THEN 0
                                              WHEN dv.resolucao_final = 'reembolso' AND dv.valor_reembolso IS NOT NULL
                                              THEN GREATEST(0, dv.valor_reembolso - LEAST(COALESCE(dv.valor_frete_ida, 0), GREATEST(dv.valor_reembolso - x.vv - x.va, 0)))
                                              ELSE x.vv END AS pm) m
             WHERE dv.status = 'concluida'
               -- A troca COM a peca entregue gravada (20261683000000) entra como o vale: dinheiro devolvido 0, e a peca que voltou segue na
               -- quantidade devolvida e no custo que volta (reestocada); a peca entregue entra pelo CTE entregues, abaixo. A troca SEM peca
               -- gravada (concluida antes da 20261683000000) continua fora, como antes.
               AND (dv.resolucao_final = 'troca' AND EXISTS (SELECT 1 FROM public.devolucao_itens_entregues de WHERE de.devolucao_id = dv.id)
                    OR dv.resolucao_final IN ('reembolso', 'vale'))
        ),
        dev_item AS (
            -- O que as devolucoes concluidas fizeram com CADA item vendido, numa passada so (agrupado por item):
            -- pecas devolvidas que voltaram (sem as 'Nao veio'), as que voltaram a PRATELEIRA (reestocado_em preenchido: so o custo delas e' devolvido ao lucro)
            -- e o dinheiro que as devolucoes devolveram POR este item (fv/fa de cada devolucao).
            SELECT di.order_item_id,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.condicao IS DISTINCT FROM 'ausente'), 0) AS devolvidas,
                   COALESCE(SUM(di.quantidade) FILTER (WHERE di.reestocado_em IS NOT NULL AND di.condicao IS DISTINCT FROM 'ausente'), 0) AS reestocadas,
                   COALESCE(SUM(di.quantidade * di.valor_unitario * CASE WHEN di.condicao = 'ausente' THEN d.fa ELSE d.fv END), 0) AS dinheiro
              FROM public.devolucao_itens di
              JOIN devs d ON d.devolucao_id = di.devolucao_id
             GROUP BY di.order_item_id
        ),
        pecas AS MATERIALIZED (
            -- Uma linha por item vendido: pago = o que a cliente pagou por UMA peca (preco menos o rateio do cupom);
            -- dinheiro_dev = o dinheiro devolvido por este item pelas devolucoes, nunca acima do que o item pagou.
            -- A consulta de baixo sai DAQUI (produto, dia e status do pedido vem junto): juntar de novo pelo item_id deixava o planejador sem estatistica da CTE e ele refazia a conta por linha.
            SELECT oi.id AS item_id,
                   oi.order_id,
                   oi.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   oi.quantity AS q,
                   pg.pago,
                   LEAST(oi.quantity, COALESCE(dv.devolvidas, 0))::int AS devolvidas,
                   LEAST(oi.quantity, COALESCE(dv.reestocadas, 0))::int AS reestocadas,
                   LEAST(oi.quantity * pg.pago, COALESCE(dv.dinheiro, 0)) AS dinheiro_dev,
                   -- 20261683000000: so a peca entregue na troca (CTE entregues) traz custo proprio; a venda usa o do dia da venda.
                   NULL::numeric AS custo_entregue
              FROM public.marketplace_order_items oi
              JOIN public.marketplace_orders o ON o.id = oi.order_id
              CROSS JOIN LATERAL (SELECT oi.price - CASE
                        WHEN COALESCE(o.discount, 0) <= 0 THEN 0
                        ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(
                            (SELECT SUM(desconto_item.quantity * desconto_item.price)
                               FROM public.marketplace_order_items desconto_item
                              WHERE desconto_item.order_id = o.id), 0))
                    END AS pago) pg
              LEFT JOIN dev_item dv ON dv.order_item_id = oi.id
             WHERE o.status NOT IN ('cancelled', 'returned')
               AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))
        ),
        sobra AS MATERIALIZED (
            -- Dinheiro devolvido que NAO tem peca por tras, por pedido, e quanto dele cai em cada item (taxa de 0 a 1 do que o item ainda pagou).
            -- residual = ESTORNO SEM devolucao ("cortesia"): o que o Mercado Pago confirmou devolvido (valor_estornado) menos o que foi devolvido POR uma devolucao
            -- concluida (a linha de order_refunds ligada em devolucoes.refund_id: esse dinheiro ja entra pelo dinheiro_dev). Nunca abaixo de zero.
            -- excesso = o que uma devolucao devolveu alem do valor das pecas dela. folga = o que os itens do pedido ainda pagaram depois do dinheiro das devolucoes:
            -- e' entre eles que o residual e o excesso se repartem (proporcional), sem passar do que cada um pagou. Dinheiro que sobrar sem item para receber nao e' lucro de produto
            -- (o frete devolvido, por exemplo). Pedido 'estornado' (devolvido por inteiro) fica com a folga toda: o Financeiro o conta como pago e devolvido.
            SELECT t.order_id,
                   CASE WHEN t.estornado THEN 1
                        ELSE LEAST(1, COALESCE((t.residual + t.excesso) / NULLIF(t.folga, 0), 0)) END AS taxa
              FROM (
            SELECT so.id AS order_id,
                   so.payment_status = 'estornado' AS estornado,
                   GREATEST(0, COALESCE(so.valor_estornado, 0) - COALESCE((
                       SELECT SUM(rf.amount)
                         FROM public.order_refunds rf
                        WHERE rf.order_id = so.id
                          AND rf.status = 'concluido'
                          AND EXISTS (SELECT 1 FROM public.devolucoes dv_lig
                                       WHERE dv_lig.refund_id = rf.id
                                         AND dv_lig.order_id = so.id)), 0)
                       -- Devolvido pelo painel do Mercado Pago: a lojista marcou "ja devolvi por fora" (que solta o refund_id) e o webhook
                       -- gravou OUTRA linha 'sistema' concluida depois da conclusao (o mesmo criterio de reemitir_reembolso_da_devolucao).
                       -- valor_estornado ja soma essa linha, mas o dinheiro saiu POR uma devolucao manual (que conta no devs): sai do lucro
                       -- pelas pecas devolvidas, nao de novo como cortesia. Limitado ao que o painel de fato devolveu (soma das linhas 'sistema').
                       -- A devolucao cuja linha ligada falhou ou foi recusada NAO entra mais aqui (20261662000000): o reembolso dela nao saiu e
                       -- ela nao tira dinheiro no devs, entao o que o painel devolveu por ela fica no residual (o Financeiro conta a linha 'sistema').
                       - COALESCE((
                       SELECT LEAST(g.valor, COALESCE((
                                  SELECT SUM(sp.amount)
                                    FROM public.order_refunds sp
                                   WHERE sp.order_id = so.id
                                     AND sp.solicitado_por = 'sistema'
                                     AND sp.status = 'concluido'
                                     AND sp.mp_chargeback_id IS NULL
                                     AND sp.created_at >= g.desde), 0))
                         FROM (SELECT SUM(dvp.valor_reembolso) AS valor,
                                      MIN(COALESCE(dvp.concluida_em, dvp.updated_at)) AS desde
                                 FROM public.devolucoes dvp
                                WHERE dvp.order_id = so.id
                                  AND dvp.status = 'concluida'
                                  AND dvp.resolucao_final = 'reembolso'
                                  AND dvp.valor_reembolso > 0
                                  AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g
                        WHERE g.valor IS NOT NULL), 0)) AS residual,
                   COALESCE(ex.excesso, 0) AS excesso,
                   COALESCE(pf.folga, 0) AS folga
              FROM public.marketplace_orders so
              LEFT JOIN (SELECT dd.order_id, SUM(dd.excesso) AS excesso FROM devs dd GROUP BY dd.order_id) ex ON ex.order_id = so.id
              LEFT JOIN (SELECT px.order_id, SUM(px.q * px.pago - px.dinheiro_dev) AS folga FROM pecas px GROUP BY px.order_id) pf ON pf.order_id = so.id
             WHERE (COALESCE(so.valor_estornado, 0) > 0
                    OR so.payment_status = 'estornado'
                    OR ex.order_id IS NOT NULL)
               AND so.status NOT IN ('cancelled', 'returned')
               AND (so.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado'))) t
        ),
        entregues AS (
            -- A peca ENTREGUE na troca (20261683000000), no formato de pecas: no pedido da devolucao (so pedido que esta em pecas: o dia, o
            -- status e o pagamento decidem como nas pecas), receita 0, dinheiro 0, e o custo GRAVADO na hora da troca (custo_entregue; sem
            -- custo gravado, o de hoje do produto, como a venda sem custo do dia). Soma a quantidade e o custo no produto dela.
            SELECT NULL::uuid AS item_id,
                   dv.order_id,
                   de.product_id,
                   o.created_at AS criado_em,
                   o.payment_status AS pst,
                   de.quantidade AS q,
                   0::numeric AS pago,
                   0 AS devolvidas,
                   0 AS reestocadas,
                   0::numeric AS dinheiro_dev,
                   de.custo_unitario AS custo_entregue
              FROM public.devolucao_itens_entregues de
              JOIN public.devolucoes dv ON dv.id = de.devolucao_id
              JOIN public.marketplace_orders o ON o.id = dv.order_id
             WHERE dv.status = 'concluida'
               AND dv.resolucao_final = 'troca'
               AND dv.order_id IN (SELECT px.order_id FROM pecas px)
        )
        SELECT
            p.id as id,
            p.nome AS name,
            SUM(pc.q - pc.devolvidas)::int as quantity,
            SUM(pc.q * (pc.pago - COALESCE(oic.custo, p.custo)) + COALESCE(oic.custo, p.custo) * pc.reestocadas - pc.dinheiro_dev
                    - (pc.q * pc.pago - pc.dinheiro_dev) * COALESCE(s.taxa, 0)) as total,
            COALESCE(p.imagem_url, '') as image
        FROM (SELECT * FROM pecas UNION ALL SELECT * FROM entregues) pc
        JOIN public.produtos p ON p.id = pc.product_id
        -- 20261683000000: as pecas vendidas e as entregues na troca; o custo de cada uma e' o do dia da venda (oic_venda) ou o gravado na troca.
        LEFT JOIN public.marketplace_order_item_custo oic_venda ON oic_venda.item_id = pc.item_id
        CROSS JOIN LATERAL (SELECT COALESCE(pc.custo_entregue, oic_venda.custo) AS custo) oic
        LEFT JOIN sobra s ON s.order_id = pc.order_id
        WHERE p.deleted_at IS NULL
        -- Só item com custo conhecido (o do dia da venda, ou o de hoje do produto): sem custo o ranking de LUCRO empatava com a receita (20261234000000, 20261242000000).
        AND COALESCE(oic.custo, p.custo) IS NOT NULL
        GROUP BY p.id, p.nome, p.imagem_url
        ORDER BY total DESC
        LIMIT 5
    ) p;

    -- 5b. Produtos vendidos (mesma regra de venda do top 5) que ficaram FORA do lucro por não terem custo (20261234000000): venda sem custo do dia e produto sem custo hoje (20261242000000).
    SELECT COUNT(DISTINCT p.id)
    INTO products_without_cost
    FROM public.produtos p
    JOIN public.marketplace_order_items oi ON p.id = oi.product_id
    JOIN public.marketplace_orders o ON oi.order_id = o.id
    LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id
    WHERE o.status NOT IN ('cancelled', 'returned')
    AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))
    AND p.deleted_at IS NULL
    AND COALESCE(oic.custo, p.custo) IS NULL;

    -- 6. Dinheiro reconhecido fora da regra de status (achados 2 e 3)
    SELECT COUNT(*) INTO delivered_total
    FROM public.marketplace_orders
    WHERE status = 'delivered';

    SELECT COUNT(*) INTO paid_on_cancelled
    FROM public.marketplace_orders
    WHERE payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') AND status = 'cancelled';

    -- BUILD FINAL OBJECT (Matching DashboardStats interface 100%)
    result := json_build_object(
        'today', json_build_object(
            'revenue', today_revenue,
            'count', today_count,
            'pending', today_pending,
            'revenueTrend', round(today_rev_trend, 1),
            'countTrend', round(today_count_trend, 1)
        ),
        'month', json_build_object(
            'revenue', month_revenue,
            'count', month_count,
            'revenueTrend', round(month_rev_trend, 1),
            'countTrend', round(month_count_trend, 1)
        ),
        'executive', json_build_object(
            'totalRevenue', total_rev,
            'totalOrders', total_ord,
            'revenueTrend', 0,
            'ordersTrend', 0,
            'avgTicket', round(avg_ticket, 2),
            'avgTicketTrend', 0,
            'activeCustomers', active_customers,
            'activeCustomersTrend', 0
        ),
        'revenueHistory', COALESCE(rev_history, '[]'::json),
        'topProducts', COALESCE(top_prods, '[]'::json),
        'inventoryAlerts', low_stock_count,
        'growth', round(month_rev_trend, 1),
        'inventory', json_build_object(
            'totalCost', inv_cost_total,
            'totalValue', inv_value_total,
            'totalRevenue', inv_revenue_total,
            'revenueWithoutCost', inv_revenue_without_cost,
            'productsWithoutCost', inv_products_without_cost,
            'productsWithCost', inv_products_with_cost
        ),
        'averageTicket', round(avg_ticket, 2),
        'deliveredTotal', delivered_total,
        'paidOnCancelled', paid_on_cancelled,
        'productsWithoutCost', products_without_cost
    );

    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Pos-voo (B2_POSTFLIGHT_FAILED): os quatro corpos sao os desta, as assinaturas antigas sumiram, as duas novas tem os atributos e o
-- EXECUTE de sempre, fin_dre e get_admin_analytics_v2 mantem OID, dono, ACL e atributos, e a tabela so le para o admin atual.
-- ---------------------------------------------------------------------------
DO $posvoo_20261683000000$
DECLARE
  v_concl oid := to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)');
  v_orig oid := to_regprocedure('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)');
  r record;
BEGIN
  IF to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)') IS NOT NULL
     OR to_regprocedure('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)') IS NOT NULL
     OR v_concl IS NULL OR v_orig IS NULL THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: a assinatura antiga da conclusao ainda existe, ou a nova nao existe.';
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)', 'e375104ef378c7271050b3626086215f'),
      ('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)', 'c8be66ff367668773cfcf776bfb4593e'),
      ('public.fin_dre(date,date)', 'd450c4da8b767f39d5204f6dfe9e8345'),
      ('public.get_admin_analytics_v2(integer)', '9627425f2817d46914f5e74d1fdb0a4f')
    ) AS esperado(assinatura, hash_desta)
  LOOP
    IF (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = to_regprocedure(r.assinatura)) IS DISTINCT FROM r.hash_desta THEN
      RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: corpo de % divergente.', r.assinatura;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_concl AND p.prokind = 'f' AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 'v'
                    AND NOT p.proisstrict AND NOT p.proretset AND p.proconfig = ARRAY['search_path=""']::text[]
                    AND pg_get_function_result(p.oid) = 'jsonb'
                    AND pg_get_function_arguments(p.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb')
     OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                  WHERE p.oid = v_orig AND p.prokind = 'f' AND l.lanname = 'plpgsql' AND p.prosecdef AND p.provolatile = 'v'
                    AND NOT p.proisstrict AND NOT p.proretset AND p.proconfig = ARRAY['search_path=""']::text[]
                    AND pg_get_function_result(p.oid) = 'jsonb'
                    AND pg_get_function_arguments(p.oid) = 'p_id uuid, p_resolucao text, p_itens jsonb, p_valor_reembolso numeric DEFAULT NULL::numeric, p_observacao text DEFAULT NULL::text, p_origem_saida text DEFAULT NULL::text, p_entregues jsonb DEFAULT NULL::jsonb') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: assinatura ou atributos de admin_devolucao_concluir ou admin_devolucao_concluir_com_origem divergentes.';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid IN (v_concl, v_orig) AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR has_function_privilege('anon', v_concl, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_concl, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_concl, 'EXECUTE')
     OR has_function_privilege('anon', v_orig, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_orig, 'EXECUTE')
     OR has_function_privilege('service_role', v_orig, 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: o EXECUTE de admin_devolucao_concluir ou admin_devolucao_concluir_com_origem divergente.';
  END IF;

  IF (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = to_regprocedure('public.fin_dre(date,date)'))::jsonb
       IS DISTINCT FROM current_setting('ikcous.troca683_dre')::jsonb
     OR (SELECT (to_jsonb(p) - 'prosrc')::text FROM pg_proc p WHERE p.oid = to_regprocedure('public.get_admin_analytics_v2(integer)'))::jsonb
       IS DISTINCT FROM current_setting('ikcous.troca683_ana')::jsonb THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: OID, dono, ACL ou atributos de fin_dre ou get_admin_analytics_v2 divergentes.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = 'public.devolucao_itens_entregues'::regclass AND c.relrowsecurity)
     OR (SELECT count(*) FROM pg_policy pol WHERE pol.polrelid = 'public.devolucao_itens_entregues'::regclass) <> 1
     OR NOT EXISTS (SELECT 1 FROM pg_policy pol
                     WHERE pol.polrelid = 'public.devolucao_itens_entregues'::regclass
                       AND pol.polname = 'devolucao_itens_entregues_so_admin' AND pol.polcmd = 'r'
                       AND pg_get_expr(pol.polqual, pol.polrelid) LIKE '%rls_admin_atual()%')
     OR has_table_privilege('anon', 'public.devolucao_itens_entregues', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.devolucao_itens_entregues', 'SELECT')
     OR has_table_privilege('authenticated', 'public.devolucao_itens_entregues', 'INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('anon', 'public.devolucao_itens_entregues', 'INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: devolucao_itens_entregues sem RLS, sem a politica do admin atual ou com escrita aberta.';
  END IF;
END $posvoo_20261683000000$;

NOTIFY pgrst, 'reload schema';
