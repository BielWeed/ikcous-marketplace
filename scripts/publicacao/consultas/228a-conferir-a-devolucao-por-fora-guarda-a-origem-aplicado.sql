-- 228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado
-- Somente catálogo: não chama função da loja nem lê linha de cliente ou dinheiro.
-- SUCESSORA: a 20261683000000 (a troca baixa do estoque a peca entregue) troca fin_dre (soma a peca entregue ao CMV) e as duas portas
-- da conclusao (+ p_entregues, DEFAULT NULL, e search_path vazio); os corpos dela contam como os desta, na assinatura e no search_path
-- dela (a 236a confere qual).
WITH alvo(nome, assinatura, hash, papel, nova) AS (
  VALUES ('fin__caixa_calculo', 'public.fin__caixa_calculo(uuid)', '4477e23f0bd10b672486a1847b5b1508', NULL::text, false),
         ('fin__movimentos', 'public.fin__movimentos(date,date)', '4facb25c7f90c172e5094b35e9428667', NULL::text, false),
         ('fin_dre', 'public.fin_dre(date,date)', 'a104bfab477480c3d2fd5bf94e70d550', 'authenticated', false),
         ('registrar_estorno_externo_do_mp', 'public.registrar_estorno_externo_do_mp(uuid,text,numeric,text,text)', '8c63b7c4cf53b737b7abd9bd5e39f602', 'service_role', false),
         ('registrar_estorno_manual', 'public.registrar_estorno_manual(uuid)', '6901cdc521dfae408836a150a5752ad0', 'authenticated', false),
         ('admin_devolucao_reembolso_por_fora', 'public.admin_devolucao_reembolso_por_fora(uuid,uuid)', '76eaffb4f9438f7fe557961e1bdaad81', 'authenticated', false),
         ('admin_devolucao_concluir', 'public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)', '9ec7a021b965b7abdc77bc4b2b900c35', 'authenticated', false),
         ('fin__conta_da_saida', 'public.fin__conta_da_saida(text,text)', '918d9c9179dcd974912f280208012deb', NULL::text, true),
         ('admin_devolucao_reembolso_por_fora_com_origem', 'public.admin_devolucao_reembolso_por_fora_com_origem(uuid,uuid,text)', '942cb177197c60e23fdd505035c58273', 'authenticated', true),
         ('admin_devolucao_concluir_com_origem', 'public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)', '477abc9a5051c592e8ca5121881730ef', 'authenticated', true),
         ('registrar_estorno_manual_com_origem', 'public.registrar_estorno_manual_com_origem(uuid,text)', '9ac7d0981c2767e25bc54256d368f185', 'authenticated', true)
), funcoes AS (
  SELECT t.*, p.oid,
    CASE WHEN t.nome = 'fin__movimentos' AND md5(replace(p.prosrc, chr(13), '')) = '60d73a1ec282c9b779480b1c93e409e6'
         THEN '4facb25c7f90c172e5094b35e9428667'
         WHEN t.nome = 'fin_dre' AND md5(replace(p.prosrc, chr(13), '')) IN ('d450c4da8b767f39d5204f6dfe9e8345', '66302bf72340d1b309b70bc35400cbc3')
         THEN 'a104bfab477480c3d2fd5bf94e70d550'
         WHEN t.nome = 'admin_devolucao_concluir' AND md5(replace(p.prosrc, chr(13), '')) = 'e375104ef378c7271050b3626086215f'
         THEN '9ec7a021b965b7abdc77bc4b2b900c35'
         WHEN t.nome = 'admin_devolucao_concluir_com_origem' AND md5(replace(p.prosrc, chr(13), '')) = 'c8be66ff367668773cfcf776bfb4593e'
         THEN '477abc9a5051c592e8ca5121881730ef'
         -- A 20261686000000 só acrescenta a marca da devolução por fora (239a confere qual).
         WHEN t.nome = 'registrar_estorno_manual' AND md5(replace(p.prosrc, chr(13), '')) = '1f31f65a725c789fe55185c8081b6a0b'
         THEN '6901cdc521dfae408836a150a5752ad0'
         ELSE md5(replace(p.prosrc, chr(13), '')) END AS vivo_md5,
    ((p.proconfig = ARRAY['search_path=public']::text[]
      OR ((t.nome, md5(replace(p.prosrc, chr(13), ''))) IN (('admin_devolucao_concluir', 'e375104ef378c7271050b3626086215f'),
                                                     ('admin_devolucao_concluir_com_origem', 'c8be66ff367668773cfcf776bfb4593e'))
          AND p.proconfig = ARRAY['search_path=""']::text[]))
     AND p.prosecdef = (t.papel IS NOT NULL)
     AND (SELECT count(*) FROM pg_proc q
           WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) = 1
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (t.papel IS NOT DISTINCT FROM 'authenticated')
     AND (NOT t.nova AND t.papel IS DISTINCT FROM 'service_role'
          OR has_function_privilege('service_role', p.oid, 'EXECUTE') = (t.papel IS NOT DISTINCT FROM 'service_role'))
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS porta
    FROM alvo t LEFT JOIN pg_proc p
      ON p.oid = COALESCE(to_regprocedure(t.assinatura),
                          to_regprocedure(CASE t.nome
                                            WHEN 'admin_devolucao_concluir'
                                            THEN 'public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)'
                                            WHEN 'admin_devolucao_concluir_com_origem'
                                            THEN 'public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text,jsonb)'
                                          END))
), colunas AS (
  SELECT (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = 'public.devolucoes'::regclass
           AND a.attname IN ('origem_saida', 'saida_registrada_em') AND NOT a.attisdropped) AS dev_total,
         EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.devolucoes'::regclass
                  AND a.attname = 'origem_saida' AND a.atttypid = 'text'::regtype AND NOT a.attnotnull AND NOT a.attisdropped)
           AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.devolucoes'::regclass
                         AND a.attname = 'saida_registrada_em' AND a.atttypid = 'timestamptz'::regtype
                         AND NOT a.attnotnull AND NOT a.attisdropped)
           AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.devolucoes'::regclass
                         AND c.conname = 'devolucoes_origem_saida_valida' AND c.contype = 'c' AND c.convalidated) AS dev,
         EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.marketplace_orders'::regclass
                  AND a.attname = 'estorno_manual_origem_saida' AND NOT a.attisdropped) AS pedido_presente,
         EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.marketplace_orders'::regclass
                  AND a.attname = 'estorno_manual_origem_saida' AND a.atttypid = 'text'::regtype AND NOT a.attnotnull AND NOT a.attisdropped)
           AND EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid = 'public.marketplace_orders'::regclass
                         AND c.conname = 'marketplace_orders_origem_do_estorno_valida' AND c.contype = 'c' AND c.convalidated) AS pedido
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim', CASE WHEN EXISTS (
    SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT nome || ': corpo conhecido e porta esperada', COALESCE(hash, 'AUSENTE'),
    CASE WHEN oid IS NULL THEN 'AUSENTE' WHEN porta THEN vivo_md5 ELSE 'PORTA_DIVERGENTE' END FROM funcoes
  UNION ALL SELECT 'devolucoes: colunas nullable e dominio da origem', 'sim',
    CASE WHEN dev THEN 'sim' WHEN dev_total = 0 THEN 'ausente' ELSE 'divergente' END FROM colunas
  UNION ALL SELECT 'marketplace_orders: coluna nullable e dominio da origem', 'sim',
    CASE WHEN pedido THEN 'sim' WHEN NOT pedido_presente THEN 'ausente' ELSE 'divergente' END FROM colunas
  UNION ALL SELECT 'vinculo unico de devolucao ao estorno do MP', 'sim',
    CASE WHEN to_regclass('public.uq_devolucoes_refund_da_origem_mp') IS NULL THEN 'ausente'
         WHEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indexrelid = to_regclass('public.uq_devolucoes_refund_da_origem_mp')
                       AND i.indrelid = 'public.devolucoes'::regclass AND i.indisunique AND i.indisvalid AND i.indpred IS NOT NULL)
         THEN 'sim' ELSE 'divergente' END
  UNION ALL SELECT 'aviso do MP: RLS e leitura reservada ao admin', 'sim',
    CASE WHEN to_regclass('public.devolucao_conferencia_mp') IS NULL THEN 'ausente'
         WHEN EXISTS (
           SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid = c.oid
            WHERE c.oid = to_regclass('public.devolucao_conferencia_mp') AND c.relrowsecurity
              AND p.polname = 'conferir_devolucao_mp_so_admin' AND p.polcmd = 'r'
              AND p.polroles = ARRAY['authenticated'::regrole::oid]
              AND position('rls_admin_atual()' IN pg_get_expr(p.polqual, c.oid)) > 0
              AND has_table_privilege('authenticated', c.oid, 'SELECT')
              AND NOT has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
              AND NOT has_table_privilege('anon', c.oid, 'SELECT')
              AND (SELECT count(*) FROM pg_policy q WHERE q.polrelid = c.oid) = 1
         ) THEN 'sim' ELSE 'divergente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
