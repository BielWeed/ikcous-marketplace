-- 232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado
-- Só leitura de catálogo: não chama a função nem lê pedido ou devolução.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
         p.oid = to_regprocedure('public.fin__movimentos(date,date)')
           AND p.prokind = 'f' AND l.lanname = 'sql'
            AND NOT p.prosecdef AND p.provolatile = 's' AND NOT p.proisstrict AND p.proretset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = 'TABLE(id text, origem text, tipo text, status text, valor numeric, data date, conta_id uuid, conta_destino_id uuid, categoria_id uuid, descricao text, forma_pagamento text, pedido_id uuid, vencimento date, data_competencia date, editavel boolean, canal text, caixa_sessao_id uuid, parcela smallint, parcelas smallint)'
            AND pg_get_function_arguments(p.oid) = 'p_inicio date, p_fim date'
           AND NOT EXISTS (
            SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
             WHERE g.privilege_type = 'EXECUTE' AND g.grantee = 0
          )
          AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
          AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') AS comum
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
   WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fin__movimentos'
), provas AS (
  SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace) AS visivel,
         (SELECT count(*) = 1 AND COALESCE(bool_and(comum), false) FROM fn) AS atributos,
         (SELECT h FROM fn LIMIT 1) AS hash,
         EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
             WHERE attrelid = to_regclass('public.devolucoes') AND attname = 'saida_registrada_em'
               AND attnum > 0 AND NOT attisdropped AND atttypid = 'timestamptz'::regtype) AS data_saida,
         EXISTS (SELECT 1 FROM pg_catalog.pg_index i
              JOIN pg_catalog.pg_attribute k ON k.attrelid = i.indrelid AND k.attnum = i.indkey[0]
             WHERE i.indexrelid = to_regclass('public.uq_devolucoes_refund_da_origem_mp')
               AND i.indrelid = to_regclass('public.devolucoes') AND k.attname = 'refund_id'
               AND i.indisunique AND i.indisvalid AND i.indimmediate AND i.indnkeyatts = 1
               AND pg_get_expr(i.indpred, i.indrelid) = '((origem_saida = ''mp_painel''::text) AND (refund_id IS NOT NULL))') AS indice
)
SELECT item, esperado, vivo, ok
  FROM provas p
 CROSS JOIN LATERAL (VALUES
   ('controle: catalogo publico visivel', 'sim', CASE WHEN p.visivel THEN 'sim' ELSE 'nao' END, p.visivel),
   ('fin__movimentos: corpo esperado (md5)', '60d73a1ec282c9b779480b1c93e409e6',
      COALESCE(p.hash, 'AUSENTE'), COALESCE(p.hash IN ('60d73a1ec282c9b779480b1c93e409e6'), false)),
   ('fin__movimentos: assinatura, atributos e EXECUTE de sempre', 'sim', CASE WHEN p.atributos THEN 'sim' ELSE 'nao' END, p.atributos),
   ('devolucoes: data da saida e vinculo unico do MP', 'sim',
      CASE WHEN p.data_saida AND p.indice THEN 'sim' ELSE 'nao' END, p.data_saida AND p.indice)
 ) AS v(item, esperado, vivo, ok)
 ORDER BY ok, item;
