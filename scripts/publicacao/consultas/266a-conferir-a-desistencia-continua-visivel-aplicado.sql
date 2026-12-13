-- 20261714000000 aplicada. So catalogo: nao le linha da fila nem de pedido.
WITH portas(nome, item, assinatura, identidade, padroes, hash) AS (
  VALUES
    ('admin_desistencias_conferidas', 'admin_desistencias_conferidas: corpo, assinatura e privilegios', 'public.admin_desistencias_conferidas(boolean,integer)', 'p_ler_itens boolean, p_pagina integer', 2, '7bed30ae2c91775b01307de850ff817e'),
    ('admin_desistencias_dos_pedidos', 'admin_desistencias_dos_pedidos: corpo, assinatura e privilegios', 'public.admin_desistencias_dos_pedidos(uuid[])', 'p_pedidos uuid[]', 0, '03b44261989710d5f602c153f824badd')
), fichas AS (
  SELECT f.item, f.hash,
    (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = f.nome) AS n,
    md5(replace(p.prosrc, chr(13), '')) AS corpo,
    p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
      AND p.prokind = 'f' AND NOT p.proisstrict AND NOT p.proretset
      AND p.provolatile = 's' AND l.lanname = 'plpgsql'
      AND pg_get_function_identity_arguments(p.oid) = f.identidade
      AND pg_get_function_result(p.oid) = 'jsonb'
      AND p.pronargdefaults = f.padroes
      AND NOT EXISTS (
        SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
      )
      AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AS segura
  FROM portas f
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END,
    EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT item, hash, coalesce(corpo, 'AUSENTE'),
    coalesce(n = 1 AND corpo = hash AND segura, false)
  FROM fichas
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
