-- DEPOIS da 20261670000000. Somente catalogo: nao le perguntas/respostas nem executa RPC.
WITH fn AS (
  SELECT p.*, l.lanname
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.answer_question_if_current(uuid,text,jsonb)')
), itens(item, esperado, vivo) AS (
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
  SELECT 'answer_question_if_current: corpo (md5)', '242222ebd21a0ad19e63af14b7859838',
    COALESCE((SELECT md5(replace(prosrc, chr(13), '')) FROM fn), 'ausente')
  UNION ALL
  SELECT 'answer_question_if_current: assinatura, atributos e ACL', 'sim',
    CASE WHEN EXISTS (
      SELECT 1 FROM fn f
       WHERE f.prosecdef AND f.proconfig = ARRAY['search_path=""']::text[]
         AND f.lanname = 'plpgsql' AND f.provolatile = 'v'
         AND NOT f.proisstrict AND NOT f.proretset AND f.prorettype = 'boolean'::regtype
         AND pg_get_function_arguments(f.oid) = 'p_question_id uuid, p_answer text, p_versao_vista jsonb'
         AND (SELECT count(*) FROM pg_proc p
               WHERE p.pronamespace = f.pronamespace AND p.proname = f.proname) = 1
         AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
         AND has_function_privilege('service_role', f.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', f.oid, 'EXECUTE')
         AND NOT EXISTS (
           SELECT 1 FROM aclexplode(COALESCE(f.proacl, acldefault('f', f.proowner))) acl
            WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
         )
    ) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'questions: CHECK de pergunta nao vazia', 'sim',
    CASE WHEN EXISTS (
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = to_regclass('public.questions')
         AND c.conname = 'questions_question_nao_vazia'
         AND c.contype = 'c' AND NOT c.convalidated
         AND pg_get_expr(c.conbin, c.conrelid) = '(question ~ ''[^[:space:]]''::text)'
    ) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
