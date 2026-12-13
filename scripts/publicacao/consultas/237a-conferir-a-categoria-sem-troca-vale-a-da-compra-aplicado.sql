-- 237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado: DEPOIS da 20261684000000.
-- Somente catálogo: não chama funções nem lê produtos, pedidos ou o histórico.
WITH alvo(nome, assinatura, hash, porta_publica, volatilidade, retorno) AS (
  VALUES ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', 'c7909c6b766ba20c6ed681d46072e8c8', true, 'v', 'jsonb'),
         ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'cf1279acf3354bfa8019d1bfbbc3547c', true, 'v', 'jsonb'),
         ('devolucao__produto_sem_troca', 'public.devolucao__produto_sem_troca(uuid,timestamptz)', '34a5258bc2769b9ac442ae235139562b', false, 's', 'boolean'),
         ('registrar_historico_de_categoria', 'public.registrar_historico_de_categoria()', '8716dadc35cb8603dd43a5a0a14d30d4', false, 'v', 'trigger')
), funcoes AS (
  -- A 20261698000000 só fecha o centavo do cupom na devolução do pedido inteiro: o corpo dela vale como o da 20261684000000 aqui.
  SELECT t.*, p.oid, CASE md5(replace(p.prosrc, chr(13), '')) WHEN '2419b89c75e56b081d99c5ed943a8aef' THEN 'c7909c6b766ba20c6ed681d46072e8c8' WHEN '5d2bf472c263e66721da6d1078a26899' THEN 'c7909c6b766ba20c6ed681d46072e8c8' ELSE md5(replace(p.prosrc, chr(13), '')) END AS vivo_md5,
    (p.proconfig = ARRAY[CASE WHEN t.porta_publica THEN 'search_path=public' ELSE 'search_path=""' END]::text[]
     AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND NOT p.proisstrict AND NOT p.proretset
     AND p.prorettype = to_regtype(t.retorno) AND p.provolatile::text = t.volatilidade
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) = 1
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = t.porta_publica
     AND (t.porta_publica OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
     -- Quem lê e escreve o histórico privado é do dono dele; solicitar_devolucao executa a regra interna.
     AND (t.nome NOT IN ('renomear_categoria', 'devolucao__produto_sem_troca', 'registrar_historico_de_categoria') OR EXISTS (
       SELECT 1 FROM pg_class c WHERE c.oid = to_regclass('public.produto_historico_categoria')
         AND c.relowner = p.proowner
     ))
     AND (t.nome <> 'devolucao__produto_sem_troca' OR NOT EXISTS (
       SELECT 1 FROM pg_proc chamador
        WHERE chamador.oid = to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])')
          AND NOT has_function_privilege(chamador.proowner, p.oid, 'EXECUTE')
     ))
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS porta
    FROM alvo t LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
    LEFT JOIN pg_language l ON l.oid = p.prolang
), colunas(nome, tipo, obrigatoria) AS (
  VALUES ('id', 'bigint', true), ('produto_id', 'uuid', true), ('categoria', 'text', false),
         ('vigente_desde', 'timestamptz', true), ('mudado_por', 'uuid', false), ('origem', 'text', true)
), historico AS (
  SELECT c.oid, c.relkind = 'r' AND c.relrowsecurity
    AND (SELECT count(*) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) = 6
    AND (SELECT count(*) FROM pg_attribute a JOIN colunas q ON q.nome = a.attname
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND a.atttypid = to_regtype(q.tipo) AND a.attnotnull = q.obrigatoria) = 6
    AND NOT EXISTS (SELECT 1 FROM pg_policy q WHERE q.polrelid = c.oid)
    AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f'
                 AND k.confrelid = to_regclass('public.produtos') AND k.confdeltype = 'c')
    AND EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid
                 AND i.indexrelid = to_regclass('public.produto_historico_categoria_vigencia_idx')
                 AND i.indisvalid AND i.indisready
                 AND pg_get_indexdef(i.indexrelid) LIKE '%(produto_id, vigente_desde DESC, id DESC)')
    AND NOT EXISTS (
      SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) papel(nome)
       WHERE has_table_privilege(papel.nome, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          OR has_any_column_privilege(papel.nome, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_sequence_privilege(papel.nome, to_regclass('public.produto_historico_categoria_id_seq'), 'SELECT, USAGE, UPDATE')
    )
    AND to_regclass('public.produto_historico_categoria_id_seq') IS NOT NULL
    AS privado
  FROM pg_class c WHERE c.oid = to_regclass('public.produto_historico_categoria')
), gatilho AS (
  SELECT t.tgfoid = to_regprocedure('public.registrar_historico_de_categoria()') AND t.tgenabled = 'O'
         AND t.tgtype = 21 AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs = 0
         AND t.tgattr::text = (SELECT a.attnum::text FROM pg_attribute a
                                WHERE a.attrelid = to_regclass('public.produtos') AND a.attname = 'categoria' AND NOT a.attisdropped)
         AS correto
    FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.produtos')
     AND t.tgname = 'tr_produto_historico_de_categoria'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim', CASE WHEN EXISTS (
    SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT nome || ': corpo conhecido e porta esperada', COALESCE(hash, 'AUSENTE'),
    CASE WHEN oid IS NULL THEN 'AUSENTE' WHEN porta THEN vivo_md5 ELSE 'PORTA_DIVERGENTE' END FROM funcoes
  UNION ALL SELECT 'produto_historico_categoria: estrutura privada, RLS, chave do produto e indice de vigencia', 'sim',
    COALESCE((SELECT CASE WHEN privado THEN 'sim' ELSE 'divergente' END FROM historico), 'ausente')
  UNION ALL SELECT 'produtos: gatilho AFTER INSERT OR UPDATE OF categoria em funcionamento', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
