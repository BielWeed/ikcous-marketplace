-- 261a-conferir-indices-banco-grande-fase2-aplicado: DEPOIS da 20261708000000. SO LEITURA, somente catalogo, rol fechado de 3 linhas.
-- Nao le nenhuma linha de tabela de usuario e nao chama funcao alguma: roda por papel sem privilegio de tabela.
-- Confere os 2 indices aditivos puros da Fase 2 (escala 300 — T48-04 + apoio a 1682): cada um valido, pronto, vivo,
-- nao unico, na tabela certa, com indnatts/indnkeyatts/parcial corretos e definicao canonica exata de
-- pg_get_indexdef(...) apos ' USING '.
WITH ix AS (
  SELECT v.nome, v.definicao,
         (SELECT substr(pg_get_indexdef(i.indexrelid), strpos(pg_get_indexdef(i.indexrelid), ' USING ') + 7)
            FROM pg_index i
           WHERE i.indexrelid = to_regclass(v.nome)
             AND i.indrelid = to_regclass(v.tabela)
             AND NOT i.indisunique
             AND i.indisvalid
             AND i.indisready
             AND i.indislive
             AND i.indnatts = v.indnatts
             AND i.indnkeyatts = v.indnkeyatts
             AND (i.indpred IS NOT NULL) = v.parcial
             AND i.indexprs IS NULL) AS vivo
  FROM (VALUES
    (
      'public.idx_marketplace_orders_user_delivered',
      'public.marketplace_orders',
      2, 2, true,
      'btree (user_id, id) WHERE (status = ''delivered''::text)'
    ),
    (
      'public.idx_questions_created_at_desc',
      'public.questions',
      1, 1, false,
      'btree (created_at DESC)'
    )
  ) AS v(nome, tabela, indnatts, indnkeyatts, parcial, definicao)
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_marketplace_orders_user_delivered: indice parcial valido em marketplace_orders (user_id, id) WHERE status delivered', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_marketplace_orders_user_delivered') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'idx_questions_created_at_desc: indice valido em questions (created_at DESC)', 'sim',
    CASE WHEN (SELECT vivo = definicao FROM ix WHERE nome = 'public.idx_questions_created_at_desc') THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
