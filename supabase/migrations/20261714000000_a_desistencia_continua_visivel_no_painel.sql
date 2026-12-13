-- 20261714000000 — a desistencia continua visivel no painel.
--
-- Marcar como conferida tirava a desistencia sem conta da unica lista que a
-- lojista tinha, e o cartao do pedido nao dizia que a cliente desistiu.
--
-- ADITIVA: duas funcoes SO DE LEITURA sobre a fila da 20261711000000. Nao cria,
-- muda nem apaga tabela, indice, funcao existente ou dado. As linhas que ja
-- estao conferidas passam a aparecer na lista nova, como estao.
--
-- 1. admin_desistencias_conferidas(ler_itens, pagina): as conferidas, 30 por
--    pagina, da conferencia mais recente para a mais antiga.
-- 2. admin_desistencias_dos_pedidos(pedidos[]): para os pedidos na tela (ate
--    200), a desistencia localizada em cada um, a conferir ou ja conferida.
--    Devolve so pedido, situacao, protocolo e data: sem contato nem motivo.
--
-- Banco antes da tela (a tela tambem funciona sem as funcoes). Reaplicar e
-- seguro. Sem BEGIN/COMMIT (transacao de quem aplica).
-- Conferencia no catalogo: 266b (antes), 266a (depois). Prova de comportamento:
-- tests/banco/desistencia-visivel-no-painel-viva.cjs, so no CI isolado.
-- Rollback: rollback-manual-20261714000000_a_desistencia_continua_visivel_no_painel.sql
-- (rodar ANTES do rollback da 20261711000000).

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $prevoo$
DECLARE
  r record;
  v_quantidade bigint;
  v_hash text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('admin_desistencias_conferidas', 'public.admin_desistencias_conferidas(boolean,integer)', '7bed30ae2c91775b01307de850ff817e'),
      ('admin_desistencias_dos_pedidos', 'public.admin_desistencias_dos_pedidos(uuid[])', '03b44261989710d5f602c153f824badd')
    ) AS esperado(nome, assinatura, hash)
  LOOP
    SELECT count(*) INTO v_quantidade FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND proname = r.nome;
    SELECT md5(replace(prosrc, chr(13), '')) INTO v_hash FROM pg_proc
    WHERE oid = to_regprocedure(r.assinatura);
    IF v_quantidade > 1 OR (v_quantidade = 1 AND v_hash IS DISTINCT FROM r.hash) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: porta inesperada (%)', r.nome;
    END IF;
  END LOOP;

  IF to_regprocedure('public.is_admin_atual()') IS NULL
     OR (
       SELECT count(*) FROM pg_attribute
       WHERE attrelid = to_regclass('public.desistencias_por_contato')
         AND attnum > 0 AND NOT attisdropped
         AND attname IN ('id', 'protocolo', 'recebida_em', 'numero_digitado',
           'contato_tipo', 'contato', 'motivo', 'pedido_id', 'status', 'conferida_em')
     ) <> 10 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta a porta de admin atual ou a fila da 20261711000000';
  END IF;
END;
$prevoo$;

CREATE OR REPLACE FUNCTION public.admin_desistencias_conferidas(
  p_ler_itens boolean DEFAULT true, p_pagina integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $conferidas$
DECLARE
  v_total bigint;
  v_itens jsonb := '[]'::jsonb;
BEGIN
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso restrito ao lojista' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_total FROM public.desistencias_por_contato
  WHERE status = 'conferida';

  IF p_ler_itens THEN
    SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.conferida_em DESC, i.id DESC), '[]'::jsonb)
      INTO v_itens
    FROM (
      SELECT id, protocolo, recebida_em, conferida_em, numero_digitado, contato_tipo, contato, motivo, pedido_id
      FROM public.desistencias_por_contato
      WHERE status = 'conferida'
      ORDER BY conferida_em DESC, id DESC
      LIMIT 30 OFFSET greatest(coalesce(p_pagina, 0), 0)::bigint * 30
    ) AS i;
  END IF;

  RETURN jsonb_build_object('total', v_total, 'itens', v_itens);
END;
$conferidas$;

CREATE OR REPLACE FUNCTION public.admin_desistencias_dos_pedidos(p_pedidos uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $dos_pedidos$
DECLARE
  v_achadas jsonb;
BEGIN
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso restrito ao lojista' USING ERRCODE = '42501';
  END IF;

  IF cardinality(coalesce(p_pedidos, '{}'::uuid[])) > 200 THEN
    RAISE EXCEPTION 'Pedidos demais de uma vez (maximo 200)' USING ERRCODE = '22023';
  END IF;

  -- Uma linha por pedido: a que falta conferir vence; entre iguais, a mais nova.
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.pedido_id), '[]'::jsonb)
    INTO v_achadas
  FROM (
    SELECT DISTINCT ON (pedido_id) pedido_id, status, protocolo, recebida_em
    FROM public.desistencias_por_contato
    WHERE pedido_id = ANY (p_pedidos)
    ORDER BY pedido_id, (status = 'a_conferir') DESC, recebida_em DESC, id DESC
  ) AS d;

  RETURN v_achadas;
END;
$dos_pedidos$;

REVOKE ALL ON FUNCTION public.admin_desistencias_conferidas(boolean, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_desistencias_dos_pedidos(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_desistencias_conferidas(boolean, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_desistencias_dos_pedidos(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
