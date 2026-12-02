-- 225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado: DEPOIS da 20261672000000.
-- Só leitura, só catálogo: três funções e o mesmo rol nas duas fichas.
-- A 1672 não recria a emissão: aceita o corpo original e os das 1665, 1673 e 1680, com o mesmo contrato.
-- As duas reservas aceitam também o corpo da 20261700000000 (o teto da loja vem de uma função só), com o mesmo contrato.
WITH alvo(item, nome, assinatura, argumentos, retorno, hashes) AS (
  VALUES
    ('reivindicar_email_de_confirmacao: corpo exato (md5), assinatura e EXECUTE so do service_role', 'reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', 'p_order_id uuid', 'boolean', ARRAY['24763229a7c050b33f8728ab96a56132', '12bfa64191112bb162471e4f00a980aa']::text[]),
    ('reivindicar_comprovante_da_visitante: corpo exato (md5), assinatura e EXECUTE so do service_role', 'reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', 'p_order_id uuid', 'boolean', ARRAY['4a5dce466475568c912d11a9a1af39a8', 'beaa9cec97f28ca863f00d6618230755']::text[]),
    ('generate_order_otp_v2: corpos conhecidos (md5), assinatura e EXECUTE so do service_role', 'generate_order_otp_v2', 'public.generate_order_otp_v2(text,text,text)', 'p_email text, p_whatsapp text, p_order_fragment text', 'jsonb', ARRAY['92fdc055f2c9868c7a4592ede3dab3b9', '133ed543a1ab73a235b059c8a4d8f87b', 'ffffa7d9794e09fda54444abc48a6584', 'e6fb069c5504ed13ae444a785984165c']::text[])
), fn AS (
  SELECT t.item, t.hashes, md5(replace(p.prosrc, chr(13), '')) AS vivo,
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
SELECT item, array_to_string(hashes, ' ou ') AS esperado,
       CASE WHEN vivo IS NULL THEN 'AUSENTE'
            WHEN contrato IS DISTINCT FROM true THEN vivo || ' (assinatura, atributos ou ACL)'
            ELSE vivo END AS vivo,
       coalesce(vivo = ANY(hashes) AND contrato, false) AS ok
  FROM fn ORDER BY ok, item;
