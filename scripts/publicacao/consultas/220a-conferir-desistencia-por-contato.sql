-- Só catálogo: confere sem tocar na fila nem nos pedidos.
WITH modo(antes) AS (VALUES (false)),
portas(nome, assinatura, identidade, retorno, volatilidade, anonimo, hash) AS (
  VALUES
    ('registrar_desistencia_por_contato', 'public.registrar_desistencia_por_contato(text,text,text,text)', 'p_numero text, p_contato_tipo text, p_contato text, p_motivo text', 'jsonb', 'v', true, 'da2cdca2131f7c4490d3f62076bd6252'),
    ('admin_desistencias_listar', 'public.admin_desistencias_listar(boolean,integer)', 'p_ler_itens boolean, p_pagina integer', 'jsonb', 's', false, 'f8308da3eba943d7a9b385459d9f53e7'),
    ('admin_desistencia_marcar', 'public.admin_desistencia_marcar(uuid)', 'p_id uuid', 'boolean', 'v', false, '2933a1b675ce862f87a98571f4bc85fe')
), fichas AS (
  SELECT f.*,
    (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = f.nome) AS n,
    p.oid,
    md5(replace(p.prosrc, chr(13), '')) AS corpo,
    p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
      AND p.prokind = 'f' AND NOT p.proisstrict AND NOT p.proretset
      AND p.provolatile::text = f.volatilidade AND l.lanname = 'plpgsql'
      AND pg_get_function_identity_arguments(p.oid) = f.identidade
      AND pg_get_function_result(p.oid) = f.retorno
      AND p.pronargdefaults = CASE WHEN f.nome = 'admin_desistencias_listar' THEN 2 ELSE 0 END
      AND NOT EXISTS (
        SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      )
      AND has_function_privilege('anon', p.oid, 'EXECUTE') = f.anonimo
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AS segura
  FROM portas f
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), tabela AS (
  SELECT c.oid, c.relkind = 'r' AND c.relrowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
    AND NOT EXISTS (
      SELECT 1 FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
      WHERE a.grantee = 0
    )
    AND NOT EXISTS (
      SELECT 1 FROM (VALUES ('anon'), ('authenticated'), ('service_role')) AS r(papel)
      WHERE has_table_privilege(r.papel::name, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         OR has_any_column_privilege(r.papel::name, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
    )
    AND (
      SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname COLLATE "C")
      FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    ) = 'conferida_em:timestamp with time zone,contato:text,contato_tipo:text,email_enviado:boolean,id:uuid,motivo:text,numero_digitado:text,pedido_id:uuid,protocolo:text,recebida_em:timestamp with time zone,status:text'
    AND (
      SELECT count(*) FROM pg_index i JOIN pg_class x ON x.oid = i.indexrelid
      WHERE i.indrelid = c.oid AND i.indisvalid
        AND x.relname IN ('desistencias_contato_data_idx', 'desistencias_pendentes_data_idx', 'desistencias_pedido_idx')
    ) = 3 AS segura
  FROM (SELECT to_regclass('public.desistencias_por_contato') AS oid) alvo
  LEFT JOIN pg_class c ON c.oid = alvo.oid
), dependencias AS (
  SELECT to_regprocedure('public.is_admin_atual()') IS NOT NULL
    AND (
      SELECT count(*) = 5 FROM pg_attribute
      WHERE attrelid = to_regclass('public.marketplace_orders') AND attnum > 0 AND NOT attisdropped
        AND (attname, atttypid) IN (
          ('id', 'uuid'::regtype), ('user_id', 'uuid'::regtype),
          ('canal', 'text'::regtype), ('customer_phone', 'text'::regtype),
          ('customer_data', 'jsonb'::regtype)
        )
    ) AS certa
)
SELECT nome || ': corpo, assinatura e privilegios' AS item,
       CASE WHEN m.antes THEN 'AUSENTE' ELSE f.hash END AS esperado,
       coalesce(f.corpo, 'AUSENTE') AS vivo,
       CASE WHEN m.antes THEN f.n = 0 ELSE coalesce(f.n = 1 AND f.corpo = f.hash AND f.segura, false) END AS ok
FROM fichas f CROSS JOIN modo m
UNION ALL
SELECT 'desistencias_por_contato: estrutura privada e RLS',
       CASE WHEN m.antes THEN 'AUSENTE ou selada' ELSE 'selada' END,
       CASE WHEN t.oid IS NULL THEN 'AUSENTE' WHEN t.segura THEN 'selada' ELSE 'divergente' END,
       coalesce(t.segura, false) OR (m.antes AND t.oid IS NULL)
FROM tabela t CROSS JOIN modo m
UNION ALL
SELECT 'desistencias_por_contato: dependencias no esquema', 'presentes', CASE WHEN d.certa THEN 'presentes' ELSE 'divergentes' END, d.certa
FROM dependencias d
ORDER BY ok, item;
