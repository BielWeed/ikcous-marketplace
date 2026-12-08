-- 148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado: DEPOIS da 20261399996000.
-- SO LEITURA, so catalogo; rol fechado de 4 linhas. Nao le nenhuma avaliacao nem chama a get_admin_reviews_paged.
-- A prova POSITIVA do lote: so passa se a funcao de 5 argumentos (a assinatura da 20261399700000, que esta migration NAO muda) existe com o corpo
-- desta migration (o filtro p_status = 'sem_resposta'), os atributos de sempre e a ACL fechada, e e UMA unica funcao com esse nome em public.
WITH fn AS (
  SELECT p.oid, md5(replace(p.prosrc, chr(13), '')) AS h,
    (p.prokind = 'f' AND p.prosecdef AND p.proconfig = ARRAY['search_path=public, extensions']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
     AND NOT p.proisstrict AND NOT p.proretset AND NOT p.proleakproof AND p.proparallel = 'u' AND p.procost = 100
     AND p.prorettype = 'jsonb'::regtype
     AND pg_get_function_arguments(p.oid) = 'p_search text DEFAULT ''''::text, p_rating text DEFAULT ''all''::text, p_page integer DEFAULT 0, p_page_size integer DEFAULT 10, p_status text DEFAULT ''todas''::text'
     AND p.proowner = (SELECT proowner FROM pg_proc WHERE oid = to_regprocedure('public.is_admin_atual()'))
     AND (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace
          AND q.proname = 'get_admin_reviews_paged') = 1) AS atributos,
    (has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS acl
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.oid = to_regprocedure('public.get_admin_reviews_paged(text,text,integer,integer,text)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_admin_reviews_paged: corpo exato (md5)', '75f5c48de4eb4005a2516e54b3d33135',
    -- A 20261641000000 (a media do painel so das publicadas) sucede este corpo na MESMA assinatura e so filtra o bloco global por status:
    -- aceita os dois corpos EXATOS; normaliza ao esperado historico do rol (a 201a distingue).
    COALESCE((SELECT CASE WHEN h IN ('75f5c48de4eb4005a2516e54b3d33135', '21ba271d66edd776cab2443d32800db7', '16d2dc9ca78a2cade31931cc1bd383dc') THEN '75f5c48de4eb4005a2516e54b3d33135' ELSE h END FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_reviews_paged: assinatura e atributos conhecidos', 'sim',
    CASE WHEN COALESCE((SELECT atributos FROM fn), false) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'get_admin_reviews_paged: EXECUTE authenticated e service_role, sem PUBLIC ou anon', 'sim',
    CASE WHEN COALESCE((SELECT acl FROM fn), false) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
