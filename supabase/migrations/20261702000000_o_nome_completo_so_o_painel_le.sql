-- ============================================================================
-- Migration 20261702000000 — o nome completo de quem avalia/pergunta só o painel lê
-- (a "etapa 2" que a 20261408000000 anunciou e não fez)
-- ============================================================================
--
-- O DEFEITO: a vitrine já mostra só o nome público abreviado (nome_publico,
-- 20261408000000), mas `public.public_profiles` ainda dá SELECT da TABELA
-- INTEIRA a `anon` e `authenticated` (privilégio padrão do Supabase; nenhuma
-- migration o recortou). A política `public_profiles_select_policy`
-- (20261219000000) deixa a cliente logada ver a linha de quem tem avaliação
-- publicada ou pergunta; com o SELECT de tabela, ela lê o `full_name` dessas
-- pessoas direto pela API do banco
-- (`GET /rest/v1/public_profiles?select=full_name`).
--
-- O QUE ESTA MIGRATION FAZ (só privilégio; nenhuma linha lida ou escrita):
--   1. `REVOKE SELECT ON public.public_profiles FROM anon, authenticated` — o
--      REVOKE de tabela tira junto qualquer SELECT de coluna que sobrasse.
--   2. `GRANT SELECT (id, avatar_url, created_at, cover_url, nome_publico)` a
--      `anon` e `authenticated`: todas as colunas, menos `full_name`.
--   3. Pós-voo: aborta se anon/authenticated ainda leem `full_name` ou a tabela
--      inteira (um REVOKE que só avisa — grant de outro grantor — não passa),
--      se perderam uma coluna pública, se a service_role perdeu a leitura, ou
--      se qualquer OUTRO privilégio da tabela mudou.
--   A política RLS, os outros privilégios (INSERT/UPDATE/...: a RLS sem
--   política de escrita já recusa) e o dono não mudam.
--
-- QUEM LÊ public_profiles (medido no repositório antes de recortar):
--   * app, como authenticated/anon: useReviews.ts, useQuestions.ts e
--     UserProfileView.tsx — só id, nome_publico, avatar_url, created_at e
--     cover_url (tests/front/perfis-publicos-sem-nome-completo.test.ts trava
--     isso). Continuam iguais.
--   * views vw_reviews_public e vw_questions_public: sem security_invoker,
--     rodam como o dono — não dependem destes grants.
--   * funções SECURITY DEFINER (get_reviews_metrics busca por full_name;
--     handle_public_profile_sync grava): rodam como o dono — iguais.
--   * painel: o nome completo vem de `profiles` (get_admin_reviews_paged,
--     get_admin_questions_paged, clientes, push, privacidade) — iguais.
--   * a própria cliente lê o nome dela em `profiles` (Minha conta) — igual.
--   * edge functions: nenhuma lê public_profiles.
--
-- ORDEM DE PUBLICAÇÃO: banco antes ou depois do front dá no mesmo — o front no
-- ar já não pede full_name a public_profiles. NÃO É ADITIVA no sentido da
-- carta branca (restringe leitura, como a 20261219000000): o apply espera o
-- SQL mostrado ao dono.
--
-- DADOS EXISTENTES: nenhum nome muda nem some; `full_name` continua gravado e
-- copiado pelo gatilho, legível pela service_role e pelas funções do dono.
--
-- IDEMPOTÊNCIA: o pré-voo aceita o estado de antes OU o que esta migration
-- deixa; REVOKE/GRANT são idempotentes. Qualquer outro estado recusa com
-- B1_BASELINE_DIVERGENT sem escrever nada.
--
-- ROLLBACK: rollback-manual-20261702000000_o_nome_completo_so_o_painel_le.sql
-- devolve o SELECT da tabela inteira (ACL byte a byte: a entrada de cada papel
-- fica no mesmo lugar porque o pré-voo exige que ela tenha outro privilégio
-- além do SELECT). Desfazer ESTA antes do rollback da 20261408000000 (aquele
-- apaga nome_publico; recriado depois, a coluna nova nasceria sem grant).
--
-- Fichas: 253b (antes) e 253a (depois), só catálogo. Prova viva:
-- tests/banco/o-nome-completo-so-o-painel-le-viva.cjs. Sem BEGIN/COMMIT: o
-- aplicador abre e fecha a transação.

SET LOCAL lock_timeout = '5s';

DO $preflight_20261702000000$
DECLARE
  v_tabela regclass := to_regclass('public.public_profiles');
  v_publicas text[] := ARRAY['id', 'avatar_url', 'created_at', 'cover_url', 'nome_publico'];
  v_colunas text[];
  v_papel name;
  v_col text;
  v_antes boolean := true;
  v_depois boolean := true;
BEGIN
  IF v_tabela IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_class c WHERE c.oid = v_tabela AND c.relkind = 'r' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.public_profiles ausente, não é tabela ou está sem RLS.';
  END IF;

  SELECT array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C") INTO v_colunas
    FROM pg_attribute a
   WHERE a.attrelid = v_tabela AND a.attnum > 0 AND NOT a.attisdropped;
  IF v_colunas IS DISTINCT FROM ARRAY['avatar_url', 'cover_url', 'created_at', 'full_name', 'id', 'nome_publico'] THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: colunas de public.public_profiles (%) não são as conhecidas — revise a lista do recorte antes de aplicar.', array_to_string(v_colunas, ', ');
  END IF;

  IF pg_has_role('anon', 'pg_read_all_data', 'MEMBER')
     OR pg_has_role('authenticated', 'pg_read_all_data', 'MEMBER') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anon ou authenticated são membros de pg_read_all_data — o recorte por coluna não os alcançaria.';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_class c
              CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
             WHERE c.oid = v_tabela AND g.grantee = 0)
     OR EXISTS (SELECT 1 FROM pg_attribute a
                 CROSS JOIN LATERAL aclexplode(a.attacl) g
                WHERE a.attrelid = v_tabela AND a.attacl IS NOT NULL AND g.grantee = 0) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: PUBLIC tem privilégio em public.public_profiles (tabela ou coluna) — meça a loja e revise.';
  END IF;

  IF NOT has_table_privilege('service_role', v_tabela, 'SELECT') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: service_role não lê public.public_profiles inteira — meça a loja e revise.';
  END IF;

  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
    -- A entrada do papel na ACL precisa sobreviver ao REVOKE (outro privilégio
    -- além do SELECT): é o que faz o rollback devolver a ACL byte a byte.
    IF NOT EXISTS (SELECT 1 FROM pg_class c
                    CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
                   WHERE c.oid = v_tabela AND g.grantee = v_papel::text::regrole AND g.privilege_type <> 'SELECT') THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: % não tem outro privilégio de tabela em public.public_profiles além do SELECT — o rollback não devolveria a ACL byte a byte; meça a loja e revise.', v_papel;
    END IF;

    -- ANTES: SELECT da tabela inteira e nenhum grant de coluna.
    IF NOT has_table_privilege(v_papel, v_tabela, 'SELECT') THEN
      v_antes := false;
    END IF;
    -- DEPOIS: sem SELECT de tabela, sem full_name e com as cinco colunas públicas.
    IF has_table_privilege(v_papel, v_tabela, 'SELECT')
       OR has_column_privilege(v_papel, v_tabela, 'full_name', 'SELECT') THEN
      v_depois := false;
    END IF;
    FOREACH v_col IN ARRAY v_publicas LOOP
      IF NOT has_column_privilege(v_papel, v_tabela, v_col, 'SELECT') THEN
        v_depois := false;
      END IF;
    END LOOP;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = v_tabela AND a.attnum > 0 AND a.attacl IS NOT NULL) THEN
    v_antes := false;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_attribute a
              CROSS JOIN LATERAL aclexplode(a.attacl) g
             WHERE a.attrelid = v_tabela AND a.attnum > 0 AND a.attacl IS NOT NULL
               AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole)
                        AND g.privilege_type = 'SELECT'
                        AND a.attname::text = ANY (v_publicas))) THEN
    v_depois := false;
  END IF;

  IF NOT (v_antes OR v_depois) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: os privilégios de leitura de public.public_profiles não são os de antes (SELECT de tabela para anon e authenticated, sem grant de coluna) nem os que esta migration deixa — meça a loja e revise.';
  END IF;

  -- Fotografia de todo o resto da ACL da tabela: só o SELECT de anon/authenticated pode mudar.
  PERFORM set_config('ikcous.r1702_resto_da_acl', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(g.grantor, g.grantee, g.privilege_type, g.is_grantable)
                              ORDER BY g.grantor, g.grantee, g.privilege_type), '[]'::jsonb)::text
      FROM pg_class c
      CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
     WHERE c.oid = v_tabela
       AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND g.privilege_type = 'SELECT')
  ), true);
END $preflight_20261702000000$;

REVOKE SELECT ON TABLE public.public_profiles FROM anon, authenticated;

GRANT SELECT (id, avatar_url, created_at, cover_url, nome_publico)
  ON TABLE public.public_profiles TO anon, authenticated;

DO $conferencia_20261702000000$
DECLARE
  v_tabela regclass := 'public.public_profiles'::regclass;
  v_papel name;
  v_col text;
BEGIN
  FOREACH v_papel IN ARRAY ARRAY['anon', 'authenticated']::name[] LOOP
    IF has_table_privilege(v_papel, v_tabela, 'SELECT')
       OR has_column_privilege(v_papel, v_tabela, 'full_name', 'SELECT') THEN
      RAISE EXCEPTION 'conferencia 20261702000000: % ainda lê public_profiles.full_name ou a tabela inteira (grant de outro grantor?)', v_papel;
    END IF;
    FOREACH v_col IN ARRAY ARRAY['id', 'avatar_url', 'created_at', 'cover_url', 'nome_publico'] LOOP
      IF NOT has_column_privilege(v_papel, v_tabela, v_col, 'SELECT') THEN
        RAISE EXCEPTION 'conferencia 20261702000000: % perdeu a leitura de public_profiles.%', v_papel, v_col;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT has_table_privilege('service_role', v_tabela, 'SELECT') THEN
    RAISE EXCEPTION 'conferencia 20261702000000: service_role perdeu a leitura de public_profiles';
  END IF;
  IF (SELECT coalesce(jsonb_agg(jsonb_build_array(g.grantor, g.grantee, g.privilege_type, g.is_grantable)
                                ORDER BY g.grantor, g.grantee, g.privilege_type), '[]'::jsonb)
        FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) g
       WHERE c.oid = v_tabela
         AND NOT (g.grantee IN ('anon'::regrole, 'authenticated'::regrole) AND g.privilege_type = 'SELECT'))
     IS DISTINCT FROM current_setting('ikcous.r1702_resto_da_acl')::jsonb THEN
    RAISE EXCEPTION 'conferencia 20261702000000: outro privilégio de public_profiles mudou além do SELECT de anon/authenticated';
  END IF;
END $conferencia_20261702000000$;

NOTIFY pgrst, 'reload schema';
