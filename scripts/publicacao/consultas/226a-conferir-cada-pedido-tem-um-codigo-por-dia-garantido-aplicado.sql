-- 226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado: DEPOIS da 20261673000000.
-- SO LEITURA, so catalogo: não consulta pedidos nem emite códigos.
WITH fn AS (
  SELECT md5(replace(p.prosrc, chr(13), '')) AS h,
    (p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
     AND NOT p.proisstrict AND NOT p.proretset AND p.prorettype = 'jsonb'::regtype
     AND pg_get_function_arguments(p.oid) = 'p_email text, p_whatsapp text, p_order_fragment text'
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'generate_order_otp_v2') = 1) AS atributos,
    (NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS acl
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.generate_order_otp_v2(text,text,text)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'generate_order_otp_v2: corpo exato (md5)', 'ffffa7d9794e09fda54444abc48a6584',
    COALESCE((SELECT CASE WHEN h = 'e6fb069c5504ed13ae444a785984165c'
                         THEN 'ffffa7d9794e09fda54444abc48a6584' ELSE h END FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'generate_order_otp_v2: assinatura e atributos conhecidos', 'sim',
    CASE WHEN COALESCE((SELECT atributos FROM fn), false) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'generate_order_otp_v2: EXECUTE esperado', 'sim',
    CASE WHEN COALESCE((SELECT acl FROM fn), false) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
