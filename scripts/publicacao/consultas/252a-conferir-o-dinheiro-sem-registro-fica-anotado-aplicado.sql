-- 252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado: DEPOIS da 20261701000000. SO LEITURA, somente catalogo, rol fechado de 6 linhas.
-- Nao le nenhuma linha de public.pagamentos_sem_registro e nao chama a funcao (chamar anotaria uma cobranca sem cobranca nenhuma): roda por papel sem privilegio de tabela.
-- Confere o ESTADO NOVO inteiro: a tabela com a forma e o fechamento da migration (chave so em mp_id, os 5 CHECKs, RLS sem politica, nada para ninguem de aplicacao) e a porta da edge
-- so do service_role, com o corpo dela (md5) e o mesmo dono da tabela.
WITH tab AS (
  SELECT c.oid, c.relowner, c.relacl, c.relkind, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c WHERE c.oid = to_regclass('public.pagamentos_sem_registro')
), fn AS (
  SELECT p.oid, p.proname, p.proowner, p.proacl, p.prosecdef, p.provolatile, p.proconfig, p.proretset, p.proisstrict, l.lanname,
         md5(replace(p.prosrc, chr(13), '')) AS h,
         pg_get_function_identity_arguments(p.oid) AS argumentos, pg_get_function_result(p.oid) AS retorno
  FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro'
), itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim', CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'pagamentos_sem_registro: tabela comum com as 9 colunas, a chave (mp_id) e os 5 CHECKs desta migration, sem default', 'sim', CASE WHEN
    (SELECT count(*) FROM tab WHERE relkind = 'r') = 1
    AND (SELECT string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' ORDER BY a.attname)
           FROM pg_attribute a WHERE a.attrelid = (SELECT oid FROM tab) AND a.attnum > 0 AND NOT a.attisdropped)
        = 'mp_id:text:true,origem:text:true,pedido_id:uuid:false,primeira_vez_em:timestamp with time zone:true,resolvida_em:timestamp with time zone:false,tipo:text:true,ultima_vez_em:timestamp with time zone:true,valor:numeric(12,2):false,vezes:integer:true'
    AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = (SELECT oid FROM tab))
    AND (SELECT string_agg(k.contype::text || ':' || replace(pg_get_constraintdef(k.oid), ' ', ''), '|' ORDER BY k.contype, replace(pg_get_constraintdef(k.oid), ' ', '') COLLATE "C")
           FROM pg_constraint k WHERE k.conrelid = (SELECT oid FROM tab))
        = 'c:CHECK(((mp_id=btrim(mp_id))AND((char_length(mp_id)>=1)AND(char_length(mp_id)<=100))))|c:CHECK(((valorISNULL)OR((valor>=(0)::numeric)AND(valor<=9999999999.99))))|c:CHECK((origem=ANY(ARRAY[''webhook''::text,''varredura''::text,''reconciliacao''::text])))|c:CHECK((tipo=ANY(ARRAY[''aprovado_sem_pedido''::text,''aprovado_sem_cobranca_gravada''::text,''aprovado_nao_confirmado''::text,''aprovado_em_pedido_encerrado''::text,''estorno_sem_registro''::text])))|c:CHECK((vezes>=1))|p:PRIMARYKEY(mp_id)'
    THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'pagamentos_sem_registro: RLS ligada sem FORCE e sem politica; nenhum privilegio de tabela nem de coluna para PUBLIC, anon, authenticated e service_role', 'sim', CASE WHEN
    COALESCE((SELECT t.relrowsecurity AND NOT t.relforcerowsecurity
        AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid)
        AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(t.relacl, acldefault('r', t.relowner))) g WHERE g.grantee = 0)
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) g WHERE a.attrelid = t.oid AND a.attacl IS NOT NULL AND g.grantee = 0)
        AND NOT has_table_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        AND NOT has_table_privilege('authenticated', t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        AND NOT has_table_privilege('service_role', t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        AND NOT has_any_column_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT has_any_column_privilege('authenticated', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
        AND NOT has_any_column_privilege('service_role', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
       FROM tab t), false) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'anotar_pagamento_sem_registro: uma so, com o corpo desta migration (md5), plpgsql, SECURITY DEFINER, VOLATILE, search_path fixo, (text, uuid, text, numeric, text) devolve text', 'sim', CASE WHEN
    (SELECT count(*) FROM fn) = 1
    AND EXISTS (SELECT 1 FROM fn f WHERE f.h = '9c135636094fc222040c4ee806bf4667'
                  AND f.lanname = 'plpgsql' AND f.prosecdef AND f.provolatile = 'v' AND NOT f.proretset AND NOT f.proisstrict
                  AND f.proconfig = ARRAY['search_path=public, pg_temp']::text[]
                  AND f.argumentos = 'p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text' AND f.retorno = 'text') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'anotar_pagamento_sem_registro: EXECUTE so do service_role (PUBLIC, anon e authenticated nao)', 'sim', CASE WHEN
    (SELECT count(*) FROM fn) = 1
    AND COALESCE((SELECT has_function_privilege('service_role', f.oid, 'EXECUTE')
        AND NOT has_function_privilege('anon', f.oid, 'EXECUTE')
        AND NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) g WHERE g.grantee = 0 AND g.privilege_type = 'EXECUTE')
       FROM fn f), false) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'a funcao tem o mesmo dono da tabela', 'sim', CASE WHEN
    (SELECT count(*) FROM tab) = 1 AND (SELECT count(*) FROM fn) = 1
    AND NOT EXISTS (SELECT 1 FROM fn f WHERE f.proowner IS DISTINCT FROM (SELECT relowner FROM tab)) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
