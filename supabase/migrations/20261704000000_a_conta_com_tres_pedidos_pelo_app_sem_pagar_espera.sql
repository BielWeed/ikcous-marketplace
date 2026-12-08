-- ============================================================================
-- Migration 20261704000000 — a conta com 3 pedidos pelo app sem pagar espera 24 h
-- (decisao de produto do socio, 02/12/2026; ADITIVA: UMA funcao e UM gatilho novos; nenhuma linha e lida para reescrita,
-- nenhum INSERT/UPDATE/DELETE roda; create_marketplace_order_v23/_v24 NAO sao redefinidas)
-- ============================================================================
--
-- 1. O DEFEITO
--
--   No pagamento pelo app (create_marketplace_order_v24) o pedido nasce 'aguardando' com expires_at = now() + 30 min e o
--   ESTOQUE E DESCONTADO NA CRIACAO. Uma conta gratis repetia "abre um pedido com o estoque inteiro, nao paga, espera
--   vencer, repete" e mantinha a loja inteira esgotada. Nada limitava a repeticao: o unico teto do pedido de conta era o
--   estoque, e a edge criar-pagamento limita so as tentativas de CARTAO (5 por pedido, 15 por cliente em 24 h).
--
-- 2. A REGRA (decisao do socio)
--
--   No maximo 3 pedidos PELO APP que TERMINARAM SEM PAGAMENTO nas ultimas 24 h por conta. O 4o pedido pelo app daquela
--   conta e RECUSADO ate o mais antigo dos 3 completar 24 h (liberacao automatica, sem bloqueio definitivo).
--   - "Terminou sem pagamento" = venceu (payment_status 'expirado', ou 'aguardando' ja passado do expires_at que a
--     varredura de 5 em 5 minutos ainda nao alcancou — EXCETO cartao possivelmente vivo em analise antifraude ou verificacao,
--     a mesma guarda de expirar_pedidos_vencidos da 20261681000000) OU o gateway/banco ja o recusou ('recusado') OU a PROPRIA
--     cliente o cancelou ('aguardando' + status 'cancelled' + o historico do pedido registra o cancelamento por ela). Cancelar
--     e refazer no minuto 29 NAO zera o relogio: o limite conta o TOTAL ocupado no periodo (ponte do estacionamento rotativo).
--   - Conta so o que NUNCA foi pago: pedido pago (mesmo com atraso, 'pago_apos_expirar') e pedido pago e depois cancelado ou
--     estornado pela loja NAO conta (paid_at preenchido, pagamento_recebido_em preenchido ou payment_status fora de
--     'aguardando'/'expirado'/'recusado'). Pedido nao pago que a LOJA cancelou tambem nao conta: nao foi a cliente que o deixou
--     ocupar a vaga.
--   - O prazo de 30 min e o momento da reserva de estoque NAO mudam. Quem paga na entrega/retirada (v23: 'pix'/'card'/'cash')
--     nao e afetado: outra regra, outro executor. Pedido da loja/sistema (balcao, canal 'presencial') e pedido sem conta
--     (user_id nulo) passam direto: o gatilho so olha pedido NOVO de conta logada que traz o CARIMBO da v24 (veja 2-bis).
--   - Pedido com cartao recusado que ainda esta aberto (payment_status 'recusado' e status ainda 'pending') CONTA ja na
--     contagem: o ramo 'recusado' abaixo nao olha o status. E o desenho (a vaga esta ocupada ate a loja ou a varredura fechar).
--
-- 2-bis. O CARIMBO, E NAO O MEIO DE PAGAMENTO (achado do critico Opus, 02/12/2026)
--
--   create_marketplace_order_v24 aceita 'online', 'pix', 'card' e 'cash' (forma_de_pagamento_aceita) e, para TODOS, grava o
--   pedido igual: payment_status 'aguardando', expires_at = now() + 30 min e estoque baixado (20261696000000, INSERT do passo 7).
--   O app so manda 'online' para a v24 (src/hooks/useOrders.ts), mas a funcao e executavel por anon/authenticated: quem chama a
--   RPC direto com 'cash' segurava o estoque 30 min e escapava de um gatilho que olhasse so payment_method = 'online'. Por isso
--   o gatilho e a contagem usam o carimbo que SO a v24 grava: payment_status 'aguardando' + expires_at preenchido. Conferido no
--   codigo: create_marketplace_order_v23 (pagar na entrega) e registrar_venda_presencial (balcao) inserem SEM expires_at nem
--   payment_status (as colunas nao tem default: ficam nulas) e a create_marketplace_order antiga nao tem EXECUTE para anon nem
--   authenticated. Nenhuma funcao zera expires_at depois (o pedido vencido continua carimbado e continua contando).
--   INSERT direto na tabela nao e caminho de cliente: a unica politica de INSERT de marketplace_orders e a do admin
--   (marketplace_orders_admin_insert_policy, rls_admin_atual()); e ele tambem nao baixaria estoque.
--
-- 3. O QUE ESTA MIGRATION FAZ, NA ORDEM
--
--   0. Pre-voo (B1_BASELINE_DIVERGENT, so leitura de catalogo): papeis, tabelas e colunas que a funcao le, a funcao e o
--      gatilho novos ausentes (ou EXATAMENTE os desta, para reaplicar).
--   1. public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar() + gatilho tr_pedido_pelo_app_sem_pagar_tem_limite (BEFORE INSERT
--      em marketplace_orders, FOR EACH ROW, WHEN canal <> 'presencial', user_id nao nulo, payment_status 'aguardando' e expires_at
--      preenchido (o carimbo da v24, qualquer que seja o meio de pagamento); o mesmo
--      molde do tr_a_loja_so_entrega_o_confirmado da 20261655000000). Na TABELA (nao na funcao): vale para a v24 de hoje e para
--      toda versao futura sem redefinir um corpo de 2.600 linhas. O nome roda DEPOIS dos gatilhos da pausa de vendas, da entrega
--      nao confirmada e do cupom (ordem alfabetica): a recusa mais barata e mais geral vem primeiro e a contagem so roda quando
--      o pedido ja passou por elas.
--   2. Conferencia no fim (B2_POSVOO_DIVERGENTE aborta a migration inteira).
--
-- 4. COMO A RECUSA CHEGA A CLIENTE
--
--   RAISE EXCEPTION em portugues, P0001, DETAIL 'pedido_pelo_app_limite_sem_pagar'. A v24 recusa ANTES da baixa de estoque, do
--   uso de cupom e dos itens (o INSERT do cabecalho vem antes do passo 8): nada fica reservado e a transacao inteira volta.
--   A frase leva a data e a hora em que o proximo pedido pelo app fica liberado, no fuso de Brasilia (America/Sao_Paulo,
--   nao o fuso da sessao), arredondada PARA CIMA ao minuto: quem tentar na hora dita nao e recusada de novo por segundos.
--   Se por qualquer motivo ha mais de 3 (a conta passou de 3 porque os pedidos em voo terminaram juntos), a liberacao e o
--   momento em que a contagem volta a ficar abaixo do limite: o (total - 3 + 1)o pedido mais antigo + 24 h.
--
-- 5. SIMULTANEIDADE (o que o lock da conta garante e o que NAO garante)
--
--   pg_advisory_xact_lock por conta (o padrao do teto do visitante, 20261394000000) serializa a CONTAGEM e o INSERT: duas
--   chamadas da mesma conta nao leem a contagem ao mesmo tempo; a segunda espera a primeira terminar (commit ou rollback) e
--   le a contagem ja atualizada. O lock solta no fim da transacao. A chave do lock e propria ('pedido_pelo_app_sem_pagar:' +
--   user_id), diferente da chave de idempotencia da compra e da do visitante: nao ha ciclo de espera entre elas.
--   O que o lock NAO faz: um pedido AINDA ABERTO ('aguardando' dentro dos 30 min) nao conta, porque ainda nao terminou sem
--   pagamento (regra do socio). Duas chamadas simultaneas da conta com 2 vencidos podem nascer as duas; o estoque continua
--   protegido pela baixa na criacao (a soma dos pedidos abertos nunca passa do estoque), e quando as duas vencerem a conta
--   chega a 4 e fica barrada por 24 h.
--
-- 6. REPETIR O ENVIO DE UM PEDIDO QUE JA EXISTE
--
--   A v24 le a chave de idempotencia ANTES de tudo e devolve o pedido que ja nasceu (passo 0): nem chega ao INSERT, entao nem
--   chega neste gatilho. O gatilho tambem tem o atalho do gemeo (a chave ja gravada passa e o indice unico age), como o da
--   20261600000000 e o da 20261655000000: a retentativa honesta nunca e recusada pelo limite.
--
-- 7. INDICE
--
--   Nenhum indice novo: marketplace_orders ja tem idx_marketplace_orders_user_role_lookup (user_id) e uma conta tem poucos
--   pedidos; a consulta filtra por user_id e o resto e filtro sobre essas poucas linhas (o historico tem
--   idx_marketplace_order_history_order_id). Se o dado real mostrar conta com milhares de pedidos, o indice parcial vira migration
--   propria (CREATE INDEX CONCURRENTLY nao roda dentro da transacao do aplicador).
--
-- 8. DADOS EXISTENTES
--
--   Nenhuma linha e lida para reescrita nem alterada. Pedidos que ja venceram nas ultimas 24 h ANTES do apply contam desde o
--   primeiro pedido novo (a regra olha o passado): conta que ja tinha 3 vencidos fica barrada ate o mais antigo completar 24 h.
--   A ficha 257m mede, SEM dado pessoal, quantas contas estao nessa situacao ANTES de aplicar.
--
-- 9. IDEMPOTENCIA, TRANSACAO E TRAVAS DE TEMPO
--
--   CREATE OR REPLACE FUNCTION, REVOKE e CREATE OR REPLACE TRIGGER: reaplicar deixa o mesmo estado (o pre-voo aceita o corpo
--   desta). Sem BEGIN/COMMIT de nivel superior (regra da casa, AGENTS.md): quem abre a transacao e o aplicador
--   (`aplicar-migrations.yml` / `node scripts/db-apply.cjs <arquivo>`); o pre-voo, a funcao, o gatilho e a conferencia caem juntos
--   ou nao caem. lock_timeout de 5 s: o CREATE TRIGGER pede SHARE ROW EXCLUSIVE em marketplace_orders; um pedido em voo faz o
--   arquivo FALHAR LIMPO (55P03) em vez de enfileirar o checkout (o aplicador repete). statement_timeout de 30 s.
--
-- 10. ORDEM E ROLLBACK
--
--   So banco; o front de hoje ja mostra a frase inteira (cai em 'conferir_antes'); o front novo (recusaDoPedido.ts) manda a
--   cliente escolher outra forma de pagamento. Banco ANTES ou depois do front, indiferente.
--   rollback-manual-20261704000000_a_conta_com_tres_pedidos_pelo_app_sem_pagar_espera.sql tira o gatilho e a funcao novos
--   (DROP IF EXISTS de objeto NOVO desta migration) e nada mais; nao toca em dado. A fila anterior fica como estava.
--
-- PROVA VIVA: tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs (rpc-ci, Postgres efemero).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261704000000$
DECLARE
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.';
  END IF;
  IF to_regclass('public.marketplace_orders') IS NULL OR to_regclass('public.marketplace_order_history') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.marketplace_orders ou public.marketplace_order_history ausente.';
  END IF;

  -- As colunas que o gatilho e a contagem leem: nome e tipo.
  IF (SELECT count(*) FROM (VALUES
        ('user_id', 'uuid'), ('payment_method', 'text'), ('payment_status', 'text'), ('status', 'text'),
        ('created_at', 'timestamp with time zone'), ('expires_at', 'timestamp with time zone'),
        ('paid_at', 'timestamp with time zone'), ('pagamento_recebido_em', 'timestamp with time zone'),
        ('idempotency_key', 'uuid'), ('canal', 'text'),
        ('gateway_payment_id', 'text'), ('metodo_online', 'text')
      ) AS c(nome, tipo)
      WHERE EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = 'public.marketplace_orders'::regclass AND a.attname = c.nome
                       AND a.attnum > 0 AND NOT a.attisdropped
                       AND format_type(a.atttypid, a.atttypmod) = c.tipo)) <> 12 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: marketplace_orders sem as colunas que a regra le (user_id, payment_method, payment_status, status, created_at, expires_at, paid_at, pagamento_recebido_em, idempotency_key, canal, gateway_payment_id, metodo_online) nos tipos esperados.';
  END IF;
  IF (SELECT count(*) FROM (VALUES ('order_id', 'uuid'), ('new_status', 'text'), ('created_by', 'uuid')) AS c(nome, tipo)
      WHERE EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = 'public.marketplace_order_history'::regclass AND a.attname = c.nome
                       AND a.attnum > 0 AND NOT a.attisdropped
                       AND format_type(a.atttypid, a.atttypmod) = c.tipo)) <> 3 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: marketplace_order_history sem order_id, new_status e created_by nos tipos esperados.';
  END IF;

  -- O que o gatilho protege: a porta do pagamento pelo app tem de existir (esta migration nao a redefine).
  IF to_regprocedure('public.create_marketplace_order_v24(jsonb,numeric,numeric,text,uuid,text,text,text,text,jsonb,text,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.create_marketplace_order_v24 ausente -- nao ha pagamento pelo app a proteger.';
  END IF;

  -- A funcao e o gatilho novos: ausentes, ou EXATAMENTE os desta (reaplicar).
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname = 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar'
                AND p.oid IS DISTINCT FROM to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()')) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar ja existe com outra assinatura -- revise antes de aplicar.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash
    FROM pg_proc WHERE oid = to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()');
  IF v_hash IS NOT NULL AND v_hash <> 'b6a47640c4fe4e27ed3231443e948b2e' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a_conta_nao_acumula_pedido_pelo_app_sem_pagar() ja existe com corpo desconhecido (%) -- revise antes de aplicar.', v_hash;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite'
                AND (t.tgrelid IS DISTINCT FROM 'public.marketplace_orders'::regclass
                     OR t.tgfoid IS DISTINCT FROM to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()'))) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: ja existe gatilho tr_pedido_pelo_app_sem_pagar_tem_limite apontando para outra funcao ou tabela -- revise antes de aplicar.';
  END IF;
END $preflight_20261704000000$;

-- ---------------------------------------------------------------------------
-- 1. A funcao do gatilho
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public, pg_temp
AS $function$
DECLARE
  -- OS DOIS NUMEROS DA REGRA (decisao do socio, 02/12/2026). Sobe para 4-5 se o dado real mostrar cliente honesta
  -- chegando a 3 (a ficha 257m mede: conta que depois pagou e chegou a 3 pedidos sem pagar em 24 h). Trocar um deles e migration
  -- nova que troca SO a constante (a frase da recusa e o front leem o mesmo numero, mas o front casa por \d+).
  c_limite CONSTANT integer := 3;
  c_janela_horas CONSTANT integer := 24;
  v_datas timestamptz[];
  v_total integer;
  v_libera_em timestamptz;
BEGIN
  -- So o pedido que a v24 carimba ('aguardando' + prazo) de uma conta logada. O WHEN do gatilho ja filtra; isto e a defesa em
  -- profundidade para o dia em que alguem mudar o WHEN. Pagar na entrega (v23, sem carimbo), visitante (user_id nulo) e balcao
  -- (canal 'presencial') passam direto. O MEIO de pagamento nao entra: a v24 carimba e baixa estoque com online/pix/card/cash.
  IF NEW.payment_status IS DISTINCT FROM 'aguardando'
     OR NEW.expires_at IS NULL
     OR NEW.user_id IS NULL
     OR NEW.canal IS NOT DISTINCT FROM 'presencial' THEN
    RETURN NEW;
  END IF;

  -- ATALHO DA RETENTATIVA (o mesmo da 20261600000000 e da 20261655000000): este INSERT vai COLIDIR com um pedido que ja existe
  -- pela chave de compra, entao nao e pedido NOVO. O RETURN NEW deixa o indice unico agir e a v24 devolver o pedido que ja
  -- nasceu. (A v24 ja le a chave antes do INSERT; isto cobre a corrida entre duas chamadas com a mesma chave.)
  IF NEW.idempotency_key IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.marketplace_orders WHERE idempotency_key = NEW.idempotency_key) THEN
    RETURN NEW;
  END IF;

  -- Uma conta de cada vez: a contagem e o INSERT da mesma conta nao se misturam. Solta no commit ou no rollback. Chave propria
  -- (diferente da chave de idempotencia da compra e da do visitante); as travas de linha do carrinho (passo 3 da v24) ja foram
  -- tomadas antes do INSERT e esta e a unica trava que este gatilho espera, entao nao fecha ciclo com elas.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('pedido_pelo_app_sem_pagar:' || NEW.user_id::text, 0));

  -- Os pedidos pelo app da conta, nas ultimas 24 h, que TERMINARAM sem nunca terem sido pagos, do mais antigo para o mais novo.
  SELECT coalesce(array_agg(o.created_at ORDER BY o.created_at, o.id), ARRAY[]::timestamptz[])
    INTO v_datas
    FROM public.marketplace_orders o
   WHERE o.user_id = NEW.user_id
     AND o.expires_at IS NOT NULL
     AND o.canal IS DISTINCT FROM 'presencial'
     AND o.created_at > now() - pg_catalog.make_interval(hours => c_janela_horas)
     -- NUNCA FOI PAGO: sem data de pagamento e sem recebimento registrado pela loja. E cada ramo abaixo nomeia o estado de "nao pago"
     -- que aceita (lista POSITIVA: pago, pago_apos_expirar, estornado, recebido_na_entrega e qualquer estado novo no futuro nao contam).
     AND o.paid_at IS NULL
     AND o.pagamento_recebido_em IS NULL
     AND (
          -- venceu (a varredura ja marcou), ou o banco/o gateway ja recusou
          o.payment_status IN ('expirado', 'recusado')
          -- venceu e a varredura (a cada 5 min, mais 10 de folga do Pix) ainda nao passou: a vaga continua ocupada, conta.
          -- Cartao possivelmente vivo (em analise antifraude ou verificacao, mesma guarda de expirar_pedidos_vencidos da 20261681000000)
          -- NAO conta: o banco ainda pode aprovar e a cliente nao abandonou o pedido.
          OR (o.payment_status = 'aguardando' AND o.status = 'pending' AND o.expires_at < now()
              AND NOT COALESCE(o.gateway_payment_id LIKE 'verificando:%'
                               OR (o.gateway_payment_id IS NOT NULL AND o.metodo_online IN ('credito', 'debito')),
                               false))
          -- a PROPRIA cliente cancelou sem pagar (o historico guarda quem mudou o status; cancelar pela loja nao conta)
          OR (o.payment_status = 'aguardando' AND o.status = 'cancelled'
              AND EXISTS (SELECT 1 FROM public.marketplace_order_history h
                           WHERE h.order_id = o.id AND h.new_status = 'cancelled' AND h.created_by = o.user_id))
         );

  v_total := coalesce(array_length(v_datas, 1), 0);

  IF v_total >= c_limite THEN
    -- Liberado quando a contagem voltar a ficar ABAIXO do limite: o (v_total - c_limite + 1)o mais antigo completa a janela.
    -- Arredonda PARA CIMA ao minuto (quem tentar na hora dita nao e recusada de novo por segundos) e diz no fuso de Brasilia.
    v_libera_em := v_datas[v_total - c_limite + 1] + pg_catalog.make_interval(hours => c_janela_horas);
    RAISE EXCEPTION 'Você já fez % pedidos pelo app nas últimas % horas que não chegaram a ser pagos, e cada um deixa as peças reservadas enquanto espera. Um novo pedido pelo app fica liberado em %. Se precisar antes, fale com a loja.',
      c_limite, c_janela_horas,
      pg_catalog.to_char(
        pg_catalog.date_trunc('minute', v_libera_em + interval '59 seconds 999999 microseconds') AT TIME ZONE 'America/Sao_Paulo',
        'DD/MM/YYYY "às" HH24:MI')
      USING ERRCODE = 'P0001',
            DETAIL = 'pedido_pelo_app_limite_sem_pagar: a conta ja tem o limite de pedidos pelo app que terminaram sem pagamento nas ultimas 24 horas; nenhum pedido criado, nada reservado.';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar() FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar() IS
  'Gatilho BEFORE INSERT de marketplace_orders (so o pedido que a v24 carimba, payment_status aguardando e expires_at preenchido, com qualquer meio de pagamento; conta logada; canal fora do balcao): a conta com 3 pedidos pelo app que terminaram sem nunca serem pagos (venceram sem cartao vivo em analise antifraude/verificacao, foram recusados ou a propria cliente cancelou) nas ultimas 24 h tem o proximo pedido recusado com P0001 e DETAIL pedido_pelo_app_limite_sem_pagar, com a data de liberacao em Brasilia. Lock por conta (pg_advisory_xact_lock). Retentativa com a chave de um pedido que ja existe passa (o indice unico age). Migration 20261704000000.';

-- O nome decide a ordem: tr_a_loja_* (pausa, entrega nao confirmada) e tr_pedido_com_cupom_* rodam antes.
CREATE OR REPLACE TRIGGER tr_pedido_pelo_app_sem_pagar_tem_limite
  BEFORE INSERT ON public.marketplace_orders
  FOR EACH ROW
  WHEN (NEW.canal IS DISTINCT FROM 'presencial' AND NEW.user_id IS NOT NULL
        AND NEW.payment_status = 'aguardando' AND NEW.expires_at IS NOT NULL)
  EXECUTE FUNCTION public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar();

-- ---------------------------------------------------------------------------
-- 2. CONFERENCIA no instante do apply: aborta a migration inteira se algo nao ficou como desenhado.
-- ---------------------------------------------------------------------------
DO $conferencia_20261704000000$
DECLARE
  v_funcao oid := to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()');
BEGIN
  IF v_funcao IS NULL
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = v_funcao) IS DISTINCT FROM 'b6a47640c4fe4e27ed3231443e948b2e'
     OR NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
                     WHERE p.oid = v_funcao AND p.prosecdef AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
                       AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]
                       AND pg_get_function_result(p.oid) = 'trigger')
     OR EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
                 WHERE p.oid = v_funcao AND g.privilege_type = 'EXECUTE' AND g.grantee <> p.proowner) THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: 20261704000000 -- a funcao do gatilho nao ficou como desenhada (corpo, atributos ou EXECUTE so do dono).';
  END IF;
  IF (SELECT count(*) FROM pg_trigger t
       WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite'
         AND pg_get_triggerdef(t.oid) = 'CREATE TRIGGER tr_pedido_pelo_app_sem_pagar_tem_limite BEFORE INSERT ON public.marketplace_orders FOR EACH ROW WHEN (((new.canal IS DISTINCT FROM ''presencial''::text) AND (new.user_id IS NOT NULL) AND (new.payment_status = ''aguardando''::text) AND (new.expires_at IS NOT NULL))) EXECUTE FUNCTION a_conta_nao_acumula_pedido_pelo_app_sem_pagar()') <> 1 THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: 20261704000000 -- o gatilho tr_pedido_pelo_app_sem_pagar_tem_limite nao ficou ligado com a definicao exata.';
  END IF;
END $conferencia_20261704000000$;

NOTIFY pgrst, 'reload schema';
