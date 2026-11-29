-- ANTES da 20261670000000. Somente catalogo: os dois objetos novos ainda nao existem.
WITH itens(item, esperado, vivo) AS (
  SELECT 'controle: tabelas e indice de resposta conhecidos', 'sim',
    CASE WHEN to_regclass('public.questions') IS NOT NULL
      AND to_regprocedure('public.is_admin_atual()') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM pg_index i JOIN pg_attribute a
          ON a.attrelid = i.indrelid AND a.attname = 'question_id'
         WHERE i.indrelid = to_regclass('public.answers')
           AND i.indisunique AND i.indisvalid AND i.indimmediate
           AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum AND i.indpred IS NULL
      )
    THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'answer_question_if_current: corpo (md5)', 'ausente',
    COALESCE((SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc
              WHERE oid = to_regprocedure('public.answer_question_if_current(uuid,text,jsonb)')), 'ausente')
  UNION ALL
  SELECT 'answer_question_if_current: assinatura, atributos e ACL', 'ausente',
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_proc
       WHERE pronamespace = 'public'::regnamespace AND proname = 'answer_question_if_current'
    ) THEN 'presente' ELSE 'ausente' END
  UNION ALL
  SELECT 'questions: CHECK de pergunta nao vazia', 'ausente',
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = to_regclass('public.questions') AND conname = 'questions_question_nao_vazia'
    ) THEN 'presente' ELSE 'ausente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
