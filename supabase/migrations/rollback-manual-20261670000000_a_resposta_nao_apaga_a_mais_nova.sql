-- Reverta o front primeiro. As duas sobrecargas antigas nunca foram alteradas.
-- Remove somente a regra e a RPC que chegaram na 20261670000000; preserva os dados.
ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_question_nao_vazia;
DROP FUNCTION IF EXISTS public.answer_question_if_current(uuid, text, jsonb);
