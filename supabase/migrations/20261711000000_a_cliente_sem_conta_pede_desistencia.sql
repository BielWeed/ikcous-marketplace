-- 20261666000000 — quem comprou sem conta pode pedir desistência.
--
-- O rastreio sem conta não recebe uma desistência. Esta porta independente
-- registra o pedido da cliente mesmo sem conseguir identificar a compra.
-- Cada loja tem o próprio banco: não há loja informada pela chamada.
--
-- 1. Cria a fila privada e os índices dos dois tetos. Nenhum dado existente é
--    reescrito. O FK guarda o vínculo só enquanto o pedido existir.
-- 2. A RPC pública valida o formato, serializa o teste dos tetos com a
--    inserção. Só vincula uma compra online sem sessão se número e contato
--    baterem no mesmo pedido, sem ambiguidade. O retorno não indica se
--    localizou. Não cancela nem estorna.
-- 3. Lista e conclusão só para admin atual; conferir só carimba esta fila.
--    Não há envio de e-mail neste lote; email_enviado nasce false.
--
-- Banco antes da tela; sem BEGIN/COMMIT (transação de quem aplica).
-- Conferência no catálogo: 220b (antes), 220a (depois). Prova de comportamento:
-- tests/banco/desistencia-por-contato-viva.cjs, só no CI isolado.
-- Rollback: rollback-manual-20261666000000_a_cliente_sem_conta_pede_desistencia.sql
-- fecha as portas e só retira a tabela se vazia. Se já recebeu solicitações,
-- mantém a fila selada; reaplicar reabre o acesso sem sobrescrever linhas.

SET LOCAL lock_timeout = '5s';

DO $prevoo$
DECLARE
  r record;
  v_quantidade bigint;
  v_hash text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('registrar_desistencia_por_contato', 'public.registrar_desistencia_por_contato(text,text,text,text)', 'da2cdca2131f7c4490d3f62076bd6252'),
      ('admin_desistencias_listar', 'public.admin_desistencias_listar(boolean,integer)', 'f8308da3eba943d7a9b385459d9f53e7'),
      ('admin_desistencia_marcar', 'public.admin_desistencia_marcar(uuid)', '2933a1b675ce862f87a98571f4bc85fe')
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
     OR NOT EXISTS (
       SELECT 1 FROM pg_attribute
       WHERE attrelid = to_regclass('public.marketplace_orders')
         AND attnum > 0 AND NOT attisdropped
       HAVING count(*) FILTER (
         WHERE (attname, atttypid) IN (
           ('id', 'uuid'::regtype), ('user_id', 'uuid'::regtype),
           ('canal', 'text'::regtype), ('customer_phone', 'text'::regtype),
           ('customer_data', 'jsonb'::regtype)
         )
       ) = 5
     ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta a porta de admin atual ou o esquema de pedidos';
  END IF;
END;
$prevoo$;

CREATE TABLE IF NOT EXISTS public.desistencias_por_contato (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  protocolo text NOT NULL UNIQUE CHECK (protocolo ~ '^DES-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$'),
  recebida_em timestamptz NOT NULL DEFAULT now(),
  numero_digitado text CHECK (numero_digitado ~ '^[0-9A-F]{6}$'),
  contato_tipo text NOT NULL CHECK (contato_tipo IN ('whatsapp', 'email')),
  contato text NOT NULL CHECK (char_length(contato) BETWEEN 1 AND 254),
  motivo text CHECK (char_length(motivo) <= 2000),
  pedido_id uuid REFERENCES public.marketplace_orders(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'a_conferir' CHECK (status IN ('a_conferir', 'conferida')),
  conferida_em timestamptz,
  email_enviado boolean NOT NULL DEFAULT false,
  CHECK ((status = 'conferida') = (conferida_em IS NOT NULL))
);

ALTER TABLE public.desistencias_por_contato ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.desistencias_por_contato FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX IF NOT EXISTS desistencias_contato_data_idx
  ON public.desistencias_por_contato (contato_tipo, contato, recebida_em DESC);
CREATE INDEX IF NOT EXISTS desistencias_pendentes_data_idx
  ON public.desistencias_por_contato (recebida_em, id) WHERE status = 'a_conferir';
CREATE INDEX IF NOT EXISTS desistencias_pedido_idx
  ON public.desistencias_por_contato (pedido_id) WHERE pedido_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.registrar_desistencia_por_contato(
  p_numero text, p_contato_tipo text, p_contato text, p_motivo text
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $registrar$
DECLARE
  v_numero text;
  v_contato text;
  v_motivo text;
  v_agora timestamptz;
  v_pedidos uuid[];
  v_pedido uuid;
  v_alfabeto CONSTANT text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_aleatorio bigint;
  v_protocolo text;
  v_inseriu text;
BEGIN
  IF char_length(coalesce(p_numero, '')) > 64
     OR char_length(coalesce(p_contato, '')) > 254
     OR char_length(coalesce(p_motivo, '')) > 2000 THEN
    RAISE EXCEPTION 'Dados inválidos' USING ERRCODE = '22023';
  END IF;

  v_numero := upper(regexp_replace(coalesce(p_numero, ''), '[[:space:]]', '', 'g'));
  IF v_numero <> '' AND v_numero !~ '^#?[0-9A-F]{6}$' THEN
    RAISE EXCEPTION 'Número do pedido inválido' USING ERRCODE = '22023';
  END IF;
  v_numero := nullif(ltrim(v_numero, '#'), '');
  v_motivo := nullif(regexp_replace(coalesce(p_motivo, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');

  IF p_contato_tipo = 'email' THEN
    v_contato := lower(regexp_replace(coalesce(p_contato, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'));
    IF v_contato !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
      RAISE EXCEPTION 'E-mail inválido' USING ERRCODE = '22023';
    END IF;
  ELSIF p_contato_tipo = 'whatsapp' THEN
    IF coalesce(p_contato, '') !~ '^[+0-9()[:space:].-]+$' THEN
      RAISE EXCEPTION 'WhatsApp inválido' USING ERRCODE = '22023';
    END IF;
    v_contato := regexp_replace(p_contato, '[^0-9]', '', 'g');
    IF v_contato !~ '^(55)?[0-9]{10,11}$' THEN
      RAISE EXCEPTION 'WhatsApp inválido' USING ERRCODE = '22023';
    END IF;
    IF length(v_contato) > 11 THEN
      v_contato := substr(v_contato, 3);
    END IF;
  ELSE
    RAISE EXCEPTION 'Informe WhatsApp ou e-mail' USING ERRCODE = '22023';
  END IF;

  -- Um caixa por loja: concorrentes se enfileiram antes de contar e gravar.
  -- A mesma chave é usada ao tirar uma solicitação da fila de pendentes.
  PERFORM pg_advisory_xact_lock(hashtextextended('desistencias_por_contato', 0));
  v_agora := clock_timestamp();

  IF (
    SELECT count(*) FROM (
      SELECT 1 FROM public.desistencias_por_contato d
      WHERE d.contato_tipo = p_contato_tipo AND d.contato = v_contato
        AND d.recebida_em > v_agora - interval '24 hours'
      LIMIT 3
    ) AS recentes
  ) >= 3 THEN
    RETURN jsonb_build_object('limite', true, 'tipo', 'cliente');
  END IF;

  IF (
    SELECT count(*) FROM (
      SELECT 1 FROM public.desistencias_por_contato d
      WHERE d.status = 'a_conferir' AND d.recebida_em > v_agora - interval '72 hours'
      LIMIT 30
    ) AS recentes
  ) >= 30 THEN
    RETURN jsonb_build_object('limite', true, 'tipo', 'loja');
  END IF;

  -- Dois candidatos já bastam para identificar ambiguidade. A trava de chave
  -- impede excluir o pedido entre o SELECT e a gravação da referência.
  SELECT array_agg(c.id) INTO v_pedidos FROM (
    SELECT o.id FROM public.marketplace_orders o
    WHERE o.user_id IS NULL AND o.canal = 'online'
      AND v_numero IS NOT NULL
      AND right(o.id::text, 6) = lower(v_numero)
      AND CASE p_contato_tipo
        WHEN 'email' THEN
          lower(btrim(o.customer_data ->> 'email')) = v_contato
        ELSE
          regexp_replace(
            regexp_replace(coalesce(nullif(btrim(o.customer_phone), ''), o.customer_data ->> 'whatsapp', ''), '[^0-9]', '', 'g'),
            '^55([0-9]{10,11})$', '\1'
          ) = v_contato
      END
    LIMIT 2
    FOR KEY SHARE OF o
  ) AS c;
  IF cardinality(v_pedidos) = 1 THEN
    v_pedido := v_pedidos[1];
  END IF;

  LOOP
    -- Os primeiros 32 bits do UUID aleatório não incluem os bits de versão.
    v_aleatorio := ('x' || left(gen_random_uuid()::text, 8))::bit(32)::bigint;
    v_protocolo := 'DES-';
    FOR i IN 0..5 LOOP
      v_protocolo := v_protocolo || substr(v_alfabeto, ((v_aleatorio >> (5 * i)) & 31)::integer + 1, 1);
    END LOOP;

    INSERT INTO public.desistencias_por_contato
      (protocolo, recebida_em, numero_digitado, contato_tipo, contato, motivo, pedido_id)
    VALUES (v_protocolo, v_agora, v_numero, p_contato_tipo, v_contato, v_motivo, v_pedido)
    ON CONFLICT (protocolo) DO NOTHING RETURNING protocolo INTO v_inseriu;
    EXIT WHEN v_inseriu IS NOT NULL;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'protocolo', v_protocolo, 'recebida_em', v_agora);
END;
$registrar$;

CREATE OR REPLACE FUNCTION public.admin_desistencias_listar(
  p_ler_itens boolean DEFAULT true, p_pagina integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $listar$
DECLARE
  v_total bigint;
  v_itens jsonb := '[]'::jsonb;
BEGIN
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso restrito ao lojista' USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_total FROM public.desistencias_por_contato
  WHERE status = 'a_conferir';

  IF p_ler_itens THEN
    SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.recebida_em, i.id), '[]'::jsonb)
      INTO v_itens
    FROM (
      SELECT id, protocolo, recebida_em, numero_digitado, contato_tipo, contato, motivo, pedido_id
      FROM public.desistencias_por_contato
      WHERE status = 'a_conferir'
      ORDER BY recebida_em, id
      LIMIT 30 OFFSET greatest(coalesce(p_pagina, 0), 0)::bigint * 30
    ) AS i;
  END IF;

  RETURN jsonb_build_object('total', v_total, 'itens', v_itens);
END;
$listar$;

CREATE OR REPLACE FUNCTION public.admin_desistencia_marcar(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $marcar$
BEGIN
  IF public.is_admin_atual() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Acesso restrito ao lojista' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('desistencias_por_contato', 0));
  UPDATE public.desistencias_por_contato
  SET status = 'conferida', conferida_em = clock_timestamp()
  WHERE id = p_id AND status = 'a_conferir';
  RETURN FOUND OR EXISTS (SELECT 1 FROM public.desistencias_por_contato WHERE id = p_id);
END;
$marcar$;

REVOKE ALL ON FUNCTION public.registrar_desistencia_por_contato(text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_desistencias_listar(boolean, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_desistencia_marcar(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.registrar_desistencia_por_contato(text, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_desistencias_listar(boolean, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_desistencia_marcar(uuid) TO authenticated;
