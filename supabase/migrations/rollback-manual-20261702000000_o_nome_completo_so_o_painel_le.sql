-- ROLLBACK MANUAL de 20261702000000_o_nome_completo_so_o_painel_le.sql
-- Devolve o SELECT da tabela inteira de public.public_profiles a anon e
-- authenticated: a cliente logada volta a ler o full_name de quem avaliou ou
-- perguntou (reabre o vazamento). O REVOKE de tabela tira junto os grants das
-- cinco colunas; o GRANT devolve o SELECT na MESMA entrada da ACL de cada
-- papel (a migration exige que ela tenha outro privilégio), então relacl e
-- attacl voltam byte a byte ao estado de antes. Nenhuma linha é lida ou escrita.
-- Rodar ANTES do rollback da 20261408000000. Reaplicar no estado de antes é
-- no-op. Sem BEGIN/COMMIT: o aplicador abre e fecha a transação.

SET LOCAL lock_timeout = '5s';

DO $preflight_rollback_20261702000000$
DECLARE
  v_tabela regclass := to_regclass('public.public_profiles');
  v_papel name;
BEGIN
  IF v_tabela IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_class c WHERE c.oid = v_tabela AND c.relkind = 'r' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.public_profiles ausente, não é tabela ou está sem RLS.';
  END IF;
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c
                    CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
                   WHERE c.oid = v_tabela AND g.grantee = v_papel::text::regrole AND g.privilege_type <> 'SELECT') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % não tem outro privilégio de tabela em public.public_profiles além do SELECT — o GRANT não voltaria ao mesmo lugar da ACL; meça a loja e revise.', v_papel;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_attribute a
              CROSS JOIN LATERAL aclexplode(a.attacl) g
             WHERE a.attrelid = v_tabela AND a.attnum > 0 AND a.attacl IS NOT NULL
               AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND g.privilege_type = 'SELECT')) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.public_profiles tem grant de coluna que não é o SELECT de anon/authenticated desta migration — meça a loja e revise.';
  END IF;
  PERFORM set_config('ikcous.r1702_resto_da_acl_rollback', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(g.grantor, g.grantee, g.privilege_type, g.is_grantable)
                              ORDER BY g.grantor, g.grantee, g.privilege_type), '[]'::jsonb)::text
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
     WHERE c.oid = v_tabela
       AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND g.privilege_type = 'SELECT')
  ), true);
END $preflight_rollback_20261702000000$;

REVOKE SELECT ON TABLE public.public_profiles FROM anon, authenticated;
GRANT SELECT ON TABLE public.public_profiles TO anon, authenticated;

DO $conferencia_rollback_20261702000000$
DECLARE
  v_tabela regclass := 'public.public_profiles'::regclass;
BEGIN
  IF NOT has_table_privilege('anon', v_tabela, 'SELECT')
     OR NOT has_table_privilege('authenticated', v_tabela, 'SELECT') THEN
    RAISE EXCEPTION 'conferencia rollback 20261702000000: anon/authenticated não voltaram a ler public_profiles inteira';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = v_tabela AND a.attnum > 0 AND a.attacl IS NOT NULL) THEN
    RAISE EXCEPTION 'conferencia rollback 20261702000000: sobrou grant de coluna em public_profiles';
  END IF;
  IF (SELECT coalesce(jsonb_agg(jsonb_build_array(g.grantor, g.grantee, g.privilege_type, g.is_grantable)
                                ORDER BY g.grantor, g.grantee, g.privilege_type), '[]'::jsonb)
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
       WHERE c.oid = v_tabela
         AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND g.privilege_type = 'SELECT'))
     IS DISTINCT FROM current_setting('ikcous.r1702_resto_da_acl_rollback')::jsonb THEN
    RAISE EXCEPTION 'conferencia rollback 20261702000000: outro privilégio de public_profiles mudou além do SELECT de anon/authenticated';
  END IF;
END $conferencia_rollback_20261702000000$;

NOTIFY pgrst, 'reload schema';
