-- ============================================================================
-- Migration 20261718000000 - a loja desfaz o registro de devolucao ("Registrei errado")
-- (DADO DE CLIENTE; ADITIVA: duas funcoes novas; nenhuma funcao recriada, nenhuma coluna, nenhum dado lido nem reescrito)
-- ============================================================================
--
-- 1. PARA QUE
--
-- A devolucao registrada pela loja (20261716000000) ja nasce 'recebida'. Quem errou o pedido ou o item so tinha "Concluir" e
-- "Reprovar", e reprovar diz a cliente que o produto dela nao foi aceito na inspecao.
--
-- 2. O QUE O REGISTRO FEZ, E O QUE SE DESFAZ
--
-- O registro grava a devolucao, os itens, tres eventos (solicitada, aprovada, recebida; ator 'loja') e, quando o pedido tem
-- conta, o aviso "Produto recebido pela loja". Nao mexe em estoque, dinheiro nem no pedido (so a conclusao mexe). Os bloqueios
-- (anular venda, desfazer recebimento, registrar de novo, elegibilidade) saem do status, e todos ignoram 'cancelada'. Desfazer e'
-- portanto levar a devolucao a 'cancelada', com o evento da loja; a linha, os itens e os eventos ficam.
--
-- 3. AS DUAS FUNCOES
--
-- admin_devolucao_desfazer_registro(p_id): is_admin() e is_admin_atual(); trava a devolucao (a mesma primeira trava da conclusao)
-- e so entao confere: origem 'loja' (a aberta pela cliente nunca passa), status 'recebida', exatamente os tres eventos do
-- registro e nada gravado depois (resolucao, dinheiro, condicao, reestoque, item entregue, etiqueta). Avisa a cliente UMA vez,
-- sem recusa, pela devolucao__avisar_reembolso (nao repete e cala sem dono). Segunda chamada responde ja_desfeita sem gravar.
--
-- devolucoes_desfeitas_pela_loja(p_ids): so leitura; devolve, dos ids pedidos, os que a loja desfez (admin atual ve todos; a
-- cliente, so os dos pedidos dela). Existe para as LISTAS (devolucoes_do_pedido e admin_devolucoes_listar, que ficam intactas)
-- separarem o desfeito do cancelado pela cliente. A ficha usa o ator do evento, que devolucao_detalhe ja devolve.
--
-- 4. DEFINICOES ANTERIORES
--
-- Nenhuma: os dois nomes sao novos. As portas chamadas continuam onde estavam: devolucao__registrar_evento (20261175000000),
-- devolucao__avisar_reembolso (20261715000000).
--
-- 5. DADOS EXISTENTES
--
-- Nenhuma linha e' escrita nem reescrita aqui. Devolucao registrada antes desta migration pode ser desfeita se nada andou.
--
-- 6. PRE-VOO, IDEMPOTENCIA, TRANSACAO E ROLLBACK
--
-- Exige a 20261715000000 e a 20261716000000 e nenhuma funcao alheia com os nomes novos. Reaplicar e' no-op. Sem BEGIN/COMMIT (o
-- aplicador abre a transacao inteira). ROLLBACK: rollback-manual-20261718000000_a_loja_desfaz_o_registro_de_devolucao.sql retira
-- as duas funcoes; o que ja foi desfeito CONTINUA cancelado. Banco antes da tela; a tela nova num banco sem isto mostra o botao e
-- responde que a funcao ainda nao esta liberada.
--
-- FICHAS: 270b (antes) / 270a (depois). PROVA VIVA: tests/banco/a-loja-desfaz-o-registro-de-devolucao-viva.cjs (rpc-ci).
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261718$
DECLARE
  r record;
  v_hash text;
  v_quantas bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'origem' AND NOT attisdropped)
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc
          WHERE oid = to_regprocedure('public.devolucao__avisar_reembolso(uuid,text,text,text,text)'))
          IS DISTINCT FROM '3c2a517eb01f098afa59739fb9de28c1'
     OR to_regprocedure('public.admin_devolucao_registrar_na_loja(uuid,jsonb,text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: aplique a 20261715000000 e a 20261716000000 antes.';
  END IF;

  IF to_regprocedure('public.is_admin()') IS NULL
     OR to_regprocedure('public.is_admin_atual()') IS NULL
     OR to_regprocedure('public.devolucao__registrar_evento(uuid,text,text,text,text)') IS NULL
     OR to_regclass('public.devolucao_itens_entregues') IS NULL
     OR to_regclass('public.pecas_sem_tamanho') IS NULL
     OR to_regclass('public.devolucao_conferencia_mp') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta uma das portas ou tabelas que o desfazer confere.';
  END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('admin_devolucao_desfazer_registro', 'public.admin_devolucao_desfazer_registro(uuid)', 'fb4ce3fbe9a4e9af0c34c3cf04845c45'),
      ('devolucoes_desfeitas_pela_loja', 'public.devolucoes_desfeitas_pela_loja(uuid[])', 'e3c59c55f0908a1759d5388f102ad5ff')
    ) AS e(nome, assinatura, hash)
  LOOP
    SELECT count(*) INTO v_quantas FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = r.nome;
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = to_regprocedure(r.assinatura);
    IF v_quantas > 1 OR (v_quantas = 1 AND v_hash IS DISTINCT FROM r.hash) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: porta inesperada (%).', r.nome;
    END IF;
  END LOOP;
END $preflight_20261718$;

CREATE OR REPLACE FUNCTION public.admin_devolucao_desfazer_registro(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $desfazer_registro$
DECLARE
  v_d public.devolucoes%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  -- Papel ATUAL (auth.users E profiles), não o do JWT: admin rebaixado para aqui.
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;

  -- A conclusão e a reprovação travam a devolução primeiro: quem chega depois lê o estado novo e é recusado.
  SELECT * INTO v_d FROM public.devolucoes WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Devolução não encontrada.' USING ERRCODE = 'P0002';
  END IF;
  IF v_d.origem IS DISTINCT FROM 'loja' THEN
    RAISE EXCEPTION 'Esta devolução foi aberta pela cliente. Só dá para desfazer o que a loja registrou.'
      USING ERRCODE = '22023';
  END IF;
  -- Segundo toque (outro aparelho, resposta que se perdeu): responde sem gravar nada.
  IF v_d.status = 'cancelada' AND EXISTS (
       SELECT 1 FROM public.devolucao_eventos e
        WHERE e.devolucao_id = p_id AND e.para_status = 'cancelada' AND e.ator = 'loja') THEN
    RETURN jsonb_build_object('id', p_id, 'status', 'cancelada', 'ja_desfeita', true);
  END IF;

  -- Só o registro cru: os três eventos que ele grava e nada depois.
  IF v_d.status IS DISTINCT FROM 'recebida'
     OR (SELECT count(*) FROM public.devolucao_eventos e WHERE e.devolucao_id = p_id) <> 3
     OR (SELECT count(DISTINCT e.para_status) FROM public.devolucao_eventos e
          WHERE e.devolucao_id = p_id AND e.ator = 'loja'
            AND e.para_status IN ('solicitada', 'aprovada', 'recebida')) <> 3
     OR v_d.resolucao_final IS NOT NULL OR v_d.valor_reembolso IS NOT NULL OR v_d.refund_id IS NOT NULL
     OR v_d.reembolso_manual IS DISTINCT FROM false OR v_d.origem_saida IS NOT NULL OR v_d.concluida_em IS NOT NULL
     OR v_d.observacao_inspecao IS NOT NULL OR v_d.codigo_postagem IS NOT NULL OR v_d.codigo_rastreio IS NOT NULL
     OR v_d.me_reverse_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.devolucao_itens i
                 WHERE i.devolucao_id = p_id
                   AND (i.condicao IS NOT NULL OR i.reestocar IS NOT NULL OR i.reestocado_em IS NOT NULL))
     OR EXISTS (SELECT 1 FROM public.devolucao_itens_entregues g WHERE g.devolucao_id = p_id)
     OR EXISTS (SELECT 1 FROM public.pecas_sem_tamanho s
                  JOIN public.devolucao_itens i ON i.id = s.devolucao_item_id
                 WHERE i.devolucao_id = p_id)
     OR EXISTS (SELECT 1 FROM public.devolucao_conferencia_mp m WHERE m.devolucao_id = p_id) THEN
    RAISE EXCEPTION 'Esta devolução já andou depois do registro. Não dá mais para desfazer.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.devolucoes SET status = 'cancelada', encerrada_em = now(), updated_at = now() WHERE id = p_id;
  -- A cliente lê esta nota: neutra, sem recusa.
  PERFORM public.devolucao__registrar_evento(p_id, 'recebida', 'cancelada', 'loja', 'A loja desfez este registro.');
  -- Ela já recebeu "Produto recebido pela loja": um aviso de correção (a rotina não repete e cala quando não há dono).
  PERFORM public.devolucao__avisar_reembolso(p_id, 'registro_desfeito', 'info', 'Registro de devolução desfeito',
    'A loja desfez o registro da devolução ' || v_d.protocolo || '. Nada muda no seu pedido.');

  RETURN jsonb_build_object('id', p_id, 'status', 'cancelada', 'ja_desfeita', false);
END;
$desfazer_registro$;

CREATE OR REPLACE FUNCTION public.devolucoes_desfeitas_pela_loja(p_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $desfeitas$
DECLARE
  v_admin boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_ids) > 500 THEN
    RAISE EXCEPTION 'Lista grande demais.' USING ERRCODE = '22023';
  END IF;
  v_admin := COALESCE(public.is_admin() AND public.is_admin_atual(), false);
  RETURN COALESCE((
    SELECT jsonb_agg(d.id ORDER BY d.id)
      FROM public.devolucoes d
     WHERE d.id = ANY (p_ids)
       AND d.origem = 'loja'
       AND d.status = 'cancelada'
       AND EXISTS (SELECT 1 FROM public.devolucao_eventos e
                    WHERE e.devolucao_id = d.id AND e.para_status = 'cancelada' AND e.ator = 'loja')
       AND (v_admin OR EXISTS (SELECT 1 FROM public.marketplace_orders o
                                WHERE o.id = d.order_id AND o.user_id = auth.uid()))
  ), '[]'::jsonb);
END;
$desfeitas$;

REVOKE ALL ON FUNCTION public.admin_devolucao_desfazer_registro(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_devolucao_desfazer_registro(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.devolucoes_desfeitas_pela_loja(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.devolucoes_desfeitas_pela_loja(uuid[]) TO authenticated;

DO $conferencia_20261718$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      (to_regprocedure('public.admin_devolucao_desfazer_registro(uuid)'), 'fb4ce3fbe9a4e9af0c34c3cf04845c45', 'v'::"char"),
      (to_regprocedure('public.devolucoes_desfeitas_pela_loja(uuid[])'), 'e3c59c55f0908a1759d5388f102ad5ff', 's'::"char")
    ) AS e(oid, hash, volatilidade)
  LOOP
    IF r.oid IS NULL OR NOT EXISTS (
         SELECT 1 FROM pg_proc p
          WHERE p.oid = r.oid AND md5(replace(p.prosrc, E'\r', '')) = r.hash AND p.prosecdef
            AND p.proconfig = ARRAY['search_path=public']::text[] AND p.provolatile = r.volatilidade
       ) THEN
      RAISE EXCEPTION 'conferencia 20261718: corpo ou atributo diferente do desta migration';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_proc p
                 CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
                WHERE p.oid = r.oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
       OR has_function_privilege('anon', r.oid, 'EXECUTE')
       OR has_function_privilege('service_role', r.oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', r.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'conferencia 20261718: ACL de % nao e a desta migration', r.oid::regprocedure;
    END IF;
  END LOOP;
END $conferencia_20261718$;

NOTIFY pgrst, 'reload schema';
