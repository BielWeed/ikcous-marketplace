-- 225b-antes-o-comprovante-nao-gasta-a-cota-do-codigo-base-vigente: ANTES da 20261672000000.
-- Só leitura, só catálogo: três funções e o mesmo rol nas duas fichas.
WITH alvo(item, nome, assinatura, argumentos, retorno, hash) AS (
  VALUES
    ('reivindicar_email_de_confirmacao: corpo exato (md5), assinatura e EXECUTE so do service_role', 'reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', 'p_order_id uuid', 'boolean', '74e559c6ba26ebc01d6357b9dd87f1dd'),
    ('reivindicar_comprovante_da_visitante: corpo exato (md5), assinatura e EXECUTE so do service_role', 'reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', 'p_order_id uuid', 'boolean', '37c9cd2bd0d16c466bb824d0f3a2887c'),
    ('generate_order_otp_v2: corpo exato (md5), assinatura e EXECUTE so do service_role', 'generate_order_otp_v2', 'public.generate_order_otp_v2(text,text,text)', 'p_email text, p_whatsapp text, p_order_fragment text', 'jsonb', '92fdc055f2c9868c7a4592ede3dab3b9')
), fn AS (
  SELECT t.item, t.hash, md5(replace(p.prosrc, chr(13), '')) AS vivo,
         p.prosecdef AND p.proconfig = ARRAY['search_path=public']::text[]
           AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.provolatile = 'v'
           AND NOT p.proisstrict AND NOT p.proretset
           AND pg_get_function_arguments(p.oid) = t.argumentos
           AND pg_get_function_result(p.oid) = t.retorno
           AND (SELECT count(*) FROM pg_catalog.pg_proc q
                  WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) = 1
           AND has_function_privilege('service_role', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
           AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
           AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS contrato
    FROM alvo t LEFT JOIN pg_catalog.pg_proc p ON p.oid = to_regprocedure(t.assinatura)
    LEFT JOIN pg_catalog.pg_language l ON l.oid = p.prolang
)
SELECT item, hash AS esperado,
       CASE WHEN vivo IS NULL THEN 'AUSENTE'
            WHEN contrato IS DISTINCT FROM true THEN vivo || ' (assinatura, atributos ou ACL)'
            ELSE vivo END AS vivo,
       coalesce(vivo = hash AND contrato, false) AS ok
  FROM fn ORDER BY ok, item;
