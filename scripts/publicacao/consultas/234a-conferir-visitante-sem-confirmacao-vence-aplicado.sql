-- 234a: verifica o estado aplicado pelo catálogo. Não executa a varredura nem lê pedidos.
WITH esperadas(assinatura, retorno, aberta_no_otp, anterior, nova) AS (
    VALUES
      ('public.expirar_pedidos_vencidos()', 'integer', false,
       '463086667b8d20b327c37faac9a9b16f', 'c7d572c30eff71ac9c17725a4f48275a'),
      ('public.pedido__mudar_status_com_etapa(uuid,text,text,uuid,boolean,boolean,text)', 'jsonb', false,
       '85468e44910e8ebda435577587256f1f', '85c89bcdaa332d00ddcb26bceb93f6ca'),
      ('public.get_orders_by_otp_v2(text,text,text,text)', 'jsonb', true,
       '95d6957283869602683047a97d608074', 'd1cd252b7d296d826d32d50a0b8dacfa')
  ), estado AS (
    SELECT e.*, p.oid, p.proowner, p.proacl, md5(replace(p.prosrc, chr(13), '')) AS corpo,
           (p.prokind = 'f' AND p.prosecdef AND p.provolatile = 'v'
            AND NOT p.proisstrict AND NOT p.proretset
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = e.retorno AND l.lanname = 'plpgsql'
            AND (SELECT count(*) FROM pg_proc q
                  WHERE q.pronamespace = p.pronamespace AND q.proname = p.proname) = 1
            AND has_function_privilege('anon', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = e.aberta_no_otp
            AND NOT EXISTS (
                SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                 WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
            )
            AND (NOT e.aberta_no_otp OR has_function_privilege('service_role', p.oid, 'EXECUTE'))
            AND (e.assinatura NOT LIKE 'public.pedido__mudar_status_com_etapa(%'
                 OR NOT has_function_privilege('service_role', p.oid, 'EXECUTE'))) AS atributos
      FROM esperadas e LEFT JOIN pg_proc p ON p.oid = to_regprocedure(e.assinatura)
      LEFT JOIN pg_language l ON p.prolang = l.oid
  ), itens(item, esperado, vivo) AS (
    SELECT 'controle: funções públicas visíveis', 'sim',
           CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
                THEN 'sim' ELSE 'não' END
    UNION ALL
    SELECT assinatura || ': corpo', nova,
           COALESCE(CASE WHEN (assinatura = 'public.expirar_pedidos_vencidos()' AND corpo = '6673e97b1a8d9ac0face0c0c92fbb037')
                           OR (assinatura LIKE 'public.pedido__mudar_status_com_etapa(%' AND corpo = '89d849b2ad61bc0faaa21402931bdb4e')
                         THEN nova ELSE corpo END, 'ausente') FROM estado
    UNION ALL
    SELECT assinatura || ': atributos e acesso', 'sim',
           CASE WHEN atributos THEN 'sim' ELSE 'não' END FROM estado
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
