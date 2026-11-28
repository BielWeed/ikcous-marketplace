-- A vitrine publica so sobre a resposta que a loja viu ao abrir a caixa.
-- Nova RPC para nao mudar nenhuma sobrecarga usada pelo app antigo ou pelo painel.
-- NULL significa que nao havia resposta; false significa que nenhuma linha foi gravada.
-- Ordem: banco (221b -> apply -> 221a), depois front. Para desfazer, front antes do banco.

CREATE FUNCTION public.answer_question_if_current(
  p_question_id uuid,
  p_answer text,
  p_versao_vista jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_admin_id uuid := auth.uid();
  v_user_id uuid;
  v_product_id uuid;
  v_product_name text;
BEGIN
  IF NOT public.is_admin_atual() THEN
    RAISE EXCEPTION 'Unauthorized: Only admins can answer questions.';
  END IF;

  -- O indice unico de question_id decide a disputa pela primeira resposta.
  IF p_versao_vista IS NULL THEN
    INSERT INTO public.answers (question_id, user_id, answer)
    VALUES (p_question_id, v_admin_id, p_answer)
    ON CONFLICT (question_id) DO NOTHING;
  ELSE
    -- A comparacao vive no UPDATE: se outra transacao gravou primeiro, o
    -- Postgres reavalia o WHERE na linha que acabou de ser gravada.
    UPDATE public.answers AS a
       SET answer = p_answer,
           user_id = v_admin_id,
           created_at = pg_catalog.clock_timestamp()
     WHERE a.question_id = p_question_id
       AND a.id = (p_versao_vista ->> 'id')::uuid
       AND a.created_at = (p_versao_vista ->> 'createdAt')::timestamptz
       AND a.answer = p_versao_vista ->> 'answer';
  END IF;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT q.user_id, q.product_id INTO v_user_id, v_product_id
    FROM public.questions AS q WHERE q.id = p_question_id;

  IF v_product_id IS NOT NULL THEN
    SELECT p.nome INTO v_product_name FROM public.produtos AS p WHERE p.id = v_product_id;

    -- Mesmo aviso da RPC antiga: uma vez por pergunta, sem perder a
    -- resposta da loja se o aviso falhar.
    BEGIN
      INSERT INTO public.notificacoes (usuario_id, tipo, titulo, mensagem, dados, acao)
      SELECT v_user_id, 'info', 'Sua pergunta foi respondida',
             'A loja respondeu sua pergunta sobre ' || COALESCE(v_product_name, 'um produto') || '.',
             jsonb_build_object('question_id', p_question_id, 'product_id', v_product_id),
             jsonb_build_object('url', '/product-detail?id=' || v_product_id)
       WHERE v_user_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.notificacoes AS n
                          WHERE n.usuario_id = v_user_id
                            AND n.dados ->> 'question_id' = p_question_id::text);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'answer_question_if_current: aviso da pergunta % nao nasceu (%).', p_question_id, SQLERRM;
    END;
  END IF;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.answer_question_if_current(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_question_if_current(uuid, text, jsonb) TO authenticated, service_role;

-- So afeta novas gravacoes: nao le nem corrige perguntas antigas.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.questions
  ADD CONSTRAINT questions_question_nao_vazia CHECK (question ~ '[^[:space:]]') NOT VALID;
