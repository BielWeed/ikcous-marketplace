-- 229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado
-- Somente catálogo: não chama funções nem lê pedidos, clientes ou políticas.
WITH alvo(nome, assinatura, hash, porta_publica, volatilidade, retorno) AS (
  VALUES ('devolucao_elegibilidade', 'public.devolucao_elegibilidade(uuid)', '154e45f91a2fd4ff703da67aef7ecc69', true, 's', 'jsonb'),
         ('solicitar_devolucao', 'public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])', '9a86881fe8aebc93e6373e278f2b528b', true, 'v', 'jsonb'),
         ('renomear_categoria', 'public.renomear_categoria(uuid,text)', 'e2cc9517f780b372243ccefe4474ed79', true, 'v', 'jsonb'),
         ('devolucao__politica_do_pedido', 'public.devolucao__politica_do_pedido(timestamptz)', 'bdd3eea76e8bd01027ca96e2c308ae32', false, 's', 'public.politica_devolucao'),
         ('devolucao__registrar_versao_da_politica', 'public.devolucao__registrar_versao_da_politica()', '758f394751724f9c17f87184a8b9b8b7', false, 'v', 'trigger')
), funcoes AS (
  -- A 20261684000000 só troca a categoria sem troca pela da compra (solicitar) e renomeia o histórico dela (renomear).
  -- A 20261698000000 só fecha o centavo do cupom na devolução do pedido inteiro (solicitar).
  SELECT t.*, p.oid, CASE md5(replace(p.prosrc, chr(13), ''))
           WHEN 'c7909c6b766ba20c6ed681d46072e8c8' THEN '9a86881fe8aebc93e6373e278f2b528b'
           WHEN '2419b89c75e56b081d99c5ed943a8aef' THEN '9a86881fe8aebc93e6373e278f2b528b'
           -- A 20261716000000: o corpo foi para devolucao__abrir; a chamada vale como ele (268a).
           WHEN '5d2bf472c263e66721da6d1078a26899' THEN '9a86881fe8aebc93e6373e278f2b528b'
           WHEN 'cf1279acf3354bfa8019d1bfbbc3547c' THEN 'e2cc9517f780b372243ccefe4474ed79'
           ELSE md5(replace(p.prosrc, chr(13), '')) END AS vivo_md5,
    (p.proconfig = ARRAY[CASE WHEN t.porta_publica THEN 'search_path=public' ELSE 'search_path=""' END]::text[]
     AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND NOT p.proisstrict AND NOT p.proretset
     AND p.prorettype = to_regtype(t.retorno) AND p.provolatile::text = t.volatilidade
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) = 1
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = t.porta_publica
     AND (t.porta_publica OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))
     AND (t.nome <> 'devolucao__politica_do_pedido' OR NOT EXISTS (
       SELECT 1 FROM pg_proc chamador
        WHERE chamador.oid IN (to_regprocedure('public.devolucao_elegibilidade(uuid)'),
                               to_regprocedure('public.solicitar_devolucao(uuid,jsonb,text,text,text,text,text[])'))
          AND NOT has_function_privilege(chamador.proowner, p.oid, 'EXECUTE')
     ))
     AND (t.nome <> 'renomear_categoria' OR EXISTS (
       SELECT 1 FROM pg_class c WHERE c.oid = to_regclass('public.politica_devolucao_versoes')
         AND c.relowner = p.proowner
     ))
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                      WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS porta
    FROM alvo t LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
    LEFT JOIN pg_language l ON l.oid = p.prolang
), colunas(nome, tipo) AS (
  VALUES ('id', 'bigint'), ('vigente_desde', 'timestamptz'), ('aceita_troca', 'boolean'),
         ('prazo_troca_dias', 'integer'), ('categorias_sem_troca', 'text[]'),
         ('frete_troca_pago_por', 'text'), ('prazo_arrependimento_dias', 'integer'),
         ('prazo_vicio_dias', 'integer')
), historico AS (
  SELECT c.oid, c.relkind = 'r' AND c.relrowsecurity
    AND (SELECT count(*) FROM pg_attribute a JOIN colunas q ON q.nome = a.attname
          WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
            AND a.atttypid = to_regtype(q.tipo) AND a.attnotnull) = 8
    AND NOT EXISTS (SELECT 1 FROM pg_policy q WHERE q.polrelid = c.oid)
    AND EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid
                 AND i.indexrelid = to_regclass('public.politica_devolucao_versoes_vigencia_idx')
                 AND i.indisvalid AND i.indisready
                 AND pg_get_indexdef(i.indexrelid) LIKE '%(vigente_desde DESC, id DESC)')
    AND NOT EXISTS (
      SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) papel(nome)
       WHERE has_table_privilege(papel.nome, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          OR has_any_column_privilege(papel.nome, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
          OR has_sequence_privilege(papel.nome, to_regclass('public.politica_devolucao_versoes_id_seq'), 'SELECT, USAGE, UPDATE')
    )
    AND to_regclass('public.politica_devolucao_versoes_id_seq') IS NOT NULL
    AS privado
  FROM pg_class c WHERE c.oid = to_regclass('public.politica_devolucao_versoes')
), gatilho AS (
  SELECT t.tgfoid = to_regprocedure('public.devolucao__registrar_versao_da_politica()') AND t.tgenabled = 'O'
         AND t.tgtype = 21 AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs = 0 AS correto
    FROM pg_trigger t
   WHERE t.tgrelid = to_regclass('public.politica_devolucao')
     AND t.tgname = 'tr_registrar_politica_devolucao_versao'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim', CASE WHEN EXISTS (
    SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT nome || ': corpo conhecido e porta esperada', COALESCE(hash, 'AUSENTE'),
    CASE WHEN oid IS NULL THEN 'AUSENTE' WHEN porta THEN vivo_md5 ELSE 'PORTA_DIVERGENTE' END FROM funcoes
  UNION ALL SELECT 'politica_devolucao_versoes: estrutura privada, RLS e indice de vigencia', 'sim',
    COALESCE((SELECT CASE WHEN privado THEN 'sim' ELSE 'divergente' END FROM historico), 'ausente')
  UNION ALL SELECT 'politica_devolucao: gatilho AFTER INSERT OR UPDATE em funcionamento', 'sim',
    COALESCE((SELECT CASE WHEN correto THEN 'sim' ELSE 'divergente' END FROM gatilho), 'ausente')
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
