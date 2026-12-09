-- 264b-antes-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-base-vigente: ANTES da 20261712000000 (ou depois do rollback-manual dela). SO LEITURA, somente catalogo,
-- rol fechado de 13 linhas. POR OBJETO, nunca por schema_migrations: nao le nenhuma tabela de usuario nem chama funcao.
WITH alvo(nome, assinatura, argumentos, resultado, retset, linguagem, secdef, volatilidade, auth_executa, hash_esperado) AS (VALUES
  ('crm__pedidos_nao_pagos', 'public.crm__pedidos_nao_pagos(timestamp with time zone)',
   'p_ate timestamp with time zone',
   'TABLE(chave text, user_id uuid, nome text, whatsapp text, email text, pedidos integer, valor_em_aberto numeric, canal_preferido text, ultimo_pedido timestamp with time zone)',
   true, 'sql', false, 's', false, 'cb48ff1b4cae231cf79a965f06578f82'),
  ('get_admin_analytics_v2', 'public.get_admin_analytics_v2(integer)',
   'p_limit_days integer DEFAULT 90',
   'json', false, 'plpgsql', true, 'v', true, '9627425f2817d46914f5e74d1fdb0a4f'),
  ('get_category_analytics', 'public.get_category_analytics(timestamp with time zone,timestamp with time zone)',
   'start_date timestamp with time zone, end_date timestamp with time zone',
   'TABLE(name text, value numeric, orders bigint, avg_ticket numeric)', true, 'plpgsql', true, 'v', true, '5dc6dc21398fa35958d1e663e7acbcf7'),
  ('crm_visao', 'public.crm_visao(date,date)',
   'p_inicio date, p_fim date',
   'jsonb', false, 'plpgsql', true, 's', true, '03f22ccab2125d9618948f3a7b0dff51')
), fn AS (
  SELECT a.nome,
         a.hash_esperado,
         md5(replace(p.prosrc, chr(13), '')) AS h,
         COALESCE(p.prokind = 'f' AND p.prosecdef = a.secdef AND p.proconfig = ARRAY['search_path=public']::text[]
           AND l.lanname = a.linguagem AND p.provolatile = a.volatilidade
           AND NOT p.proisstrict AND NOT p.proleakproof AND p.proparallel = 'u' AND p.procost = 100
           AND p.proretset = a.retset
           AND pg_get_function_arguments(p.oid) = a.argumentos
           AND pg_get_function_result(p.oid) = a.resultado
           AND (SELECT count(*) FROM pg_catalog.pg_proc q
                 WHERE q.pronamespace = 'public'::regnamespace AND q.proname = a.nome) = 1, false) AS atributos,
         COALESCE(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = a.auth_executa
           AND has_function_privilege('service_role', p.oid, 'EXECUTE')
           AND NOT EXISTS (
             SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) g
             WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE'
           ), false) AS acl
  FROM alvo a
  LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(a.assinatura)
  LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
              THEN 'sim' ELSE 'nao' END,
         EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT f.nome || ': corpo exato (md5)', f.hash_esperado,
         COALESCE(f.h, 'AUSENTE'),
         COALESCE(f.h = f.hash_esperado, false)
  FROM fn f
  UNION ALL
  SELECT f.nome || ': assinatura e atributos conhecidos', 'sim',
         CASE WHEN f.atributos THEN 'sim' ELSE 'nao' END,
         f.atributos
  FROM fn f
  UNION ALL
  SELECT f.nome || ': EXECUTE conhecido (service_role sim, sem PUBLIC ou anon, authenticated como a migration deixa)', 'sim',
         CASE WHEN f.acl THEN 'sim' ELSE 'nao' END,
         f.acl
  FROM fn f
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
