-- ============================================================================
-- Migration 20261709000000 — encapsula auth.uid() em (SELECT auth.uid()) na
-- policy RLS order_refunds_cliente_le (Escala 300 — T48-01)
-- ============================================================================
--
-- 1. O DEFEITO QUE ESTA MIGRATION FECHA
--
-- A policy SELECT `order_refunds_cliente_le` em `public.order_refunds`
-- (criada em 2026110000000_o_estorno_nasce_no_ledger.sql:137-141) era a
-- ultima das policies RLS vivas do schema `public` com chamada direta a
-- `auth.uid()` sem subselect (`WHERE user_id = auth.uid()`). Sem o subselect
-- `(SELECT auth.uid())`, o planejador do PostgreSQL avalia `auth.uid()` por
-- linha candidata em vez de uma unica vez por consulta via InitPlan
-- (`auth_rls_initplan` do Supabase Database Linter). Em bancos de lojas em
-- escala (15.000 a 50.000 pedidos), isso degrada a leitura do historico de
-- estornos pelo cliente.
--
-- 2. O QUE ESTA MIGRATION FAZ, NA ORDEM
--
--   (1) Pre-voo fail-closed (`$preflight_20261709000000$`): confirma em
--       `pg_catalog` que `public.order_refunds` (RLS ligada e sem FORCE) e
--       `public.marketplace_orders` possuem as colunas `order_id`, `id` e
--       `user_id` do tipo `uuid`, e que `order_refunds_cliente_le` existe
--       como policy SELECT (`r`) permissiva para `authenticated`, com
--       `WITH CHECK` nulo e `USING` exatamente igual ao estado vigente
--       anterior (`user_id = auth.uid()`) OU ja no estado final desta
--       migration (`user_id = (SELECT auth.uid())`). Qualquer divergencia
--       aborta com `B1_BASELINE_DIVERGENT` antes de alterar qualquer objeto.
--   (2) `ALTER POLICY order_refunds_cliente_le ON public.order_refunds`:
--       substitui apenas a expressao `USING` para encapsular
--       `(SELECT auth.uid())`, preservando nome, comando (`SELECT`),
--       permissividade (`true`) e papel (`authenticated`), SEM `DROP POLICY`
--       (zero janela sem policy).
--   (3) Pos-voo fail-closed (`$posvoo_20261709000000$`): confirma em
--       `pg_catalog` que `order_refunds_cliente_le` ficou exatamente com a
--       definicao canonica PG 17 esperada (`( SELECT auth.uid() AS uid)`),
--       senao aborta com `B2_POSVOO_DIVERGENTE`.
--
-- 3. LOCKS E SEGURANCA EM PRODUCAO
--
-- Tudo roda dentro da transacao unica aberta pelo aplicador
-- (`aplicar-migrations.yml` / `scripts/db-apply.cjs`: BEGIN -> arquivo ->
-- COMMIT, com ROLLBACK automatico em caso de erro).
-- `ALTER POLICY` pega `ACCESS EXCLUSIVE` em `public.order_refunds` apenas
-- para atualizar a linha de catalogo em `pg_policy` (instantaneo, sem
-- reescrita de heap nem leitura de linhas). `SET LOCAL lock_timeout = '5s'`
-- faz a migration desistir rapido (`55P03`) em vez de enfileirar leituras ou
-- estornos atras de uma transacao longa; `SET LOCAL statement_timeout = '30s'`
-- limita o tempo total.
--
-- 4. DADOS EXISTENTES
--
-- Nenhuma linha de tabela e lida para fora, escrita, reescrita ou apagada.
-- `order_refunds_admin_all`, privilegios (`REVOKE`/`GRANT`), indices,
-- constraints, triggers e RPCs permanecem intactos.
-- A semantica de isolamento e estritamente equivalente: a cliente autenticada
-- continua vendo apenas linhas de `order_refunds` cujo `order_id` pertence a
-- um `marketplace_orders` com `user_id = auth.uid()` (e nunca de outra
-- cliente ou pedido sem `user_id`).
--
-- 5. IDEMPOTENCIA
--
-- Se reaplicada sobre o mesmo banco (inclusive apos conversao LF/CRLF), o
-- pre-voo aceita a expressao canonica final PG 17, o `ALTER POLICY` e no-op
-- semantico preservando todos os atributos da policy, e o pos-voo confirma o
-- mesmo estado final.
--
-- 6. FORA DO ESCOPO (DELIBERADAMENTE NAO FEITO AQUI)
--
--   - Nenhuma alteracao em `order_refunds_admin_all` (ja usa
--     `(SELECT public.rls_admin_atual())` desde a 20261197000000);
--   - Nenhuma alteracao de `GRANT`/`REVOKE`, colunas, indices ou RPCs;
--   - Nao marcada `aplicarSozinho: true` em `canais-de-backend.json`
--     (`publicar-release.mjs` recusa `ALTER POLICY` em `aplicarSozinho`;
--     segue o molde de apply normal da 20261682000000 e 20261708000000).
--
-- 7. COMO APLICAR E CONFERIR
--
-- Aplicar via `aplicar-migrations.yml` (ou `node scripts/db-apply.cjs
-- 20261709000000_order_refunds_rls_initplan.sql`).
-- Sem BEGIN/COMMIT de nivel superior neste arquivo (regra da casa: com eles
-- o ROLLBACK do script de prova viraria no-op e a mudanca ficaria gravada).
-- Conferencia de publicacao (somente catalogo, rol fechado):
--   - ANTES: scripts/publicacao/consultas/262b-antes-order-refunds-rls-initplan-base-vigente.sql
--   - DEPOIS: scripts/publicacao/consultas/262a-conferir-order-refunds-rls-initplan-aplicado.sql
-- PROVA VIVA: tests/banco/order-refunds-rls-initplan-viva.cjs (rpc-ci).
--
-- 8. ROLLBACK
--
-- `rollback-manual-20261709000000_order_refunds_rls_initplan.sql` restaura a
-- expressao viva anterior (`user_id = auth.uid()`) via `ALTER POLICY` com
-- `SET LOCAL lock_timeout = '5s'`, pre-voo/pos-voo fail-closed e sem
-- `DROP POLICY`; o aplicador remove a entrada `20261709000000` de
-- `supabase_migrations.schema_migrations` na mesma transacao.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ===== pre-voo fail-closed =====

DO $preflight_20261709000000$
DECLARE
  v_caminho text;
  v_coluna record;
  v_qual text;
  v_check text;
  v_cmd text;
  v_perm boolean;
  v_roles oid[];
  v_qual_antes text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = auth.uid())))$q$, chr(13), '');
  v_qual_depois text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = ( SELECT auth.uid() AS uid))))$q$, chr(13), '');
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_class c
     WHERE c.oid = to_regclass('public.order_refunds')
       AND c.relkind = 'r'
       AND c.relrowsecurity
       AND NOT c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.order_refunds ausente ou sem RLS ativa (sem FORCE).';
  END IF;

  FOR v_coluna IN
    SELECT * FROM (VALUES
      ('public.order_refunds', 'order_id', 'uuid'),
      ('public.marketplace_orders', 'id', 'uuid'),
      ('public.marketplace_orders', 'user_id', 'uuid')
    ) AS t(tabela, coluna, tipo)
  LOOP
    IF to_regclass(v_coluna.tabela) IS NULL
       OR NOT EXISTS (
         SELECT 1
           FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = to_regclass(v_coluna.tabela)
            AND a.attname = v_coluna.coluna
            AND a.attnum > 0
            AND NOT a.attisdropped
            AND format_type(a.atttypid, a.atttypmod) = v_coluna.tipo
       ) THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: falta %.% (%).', v_coluna.tabela, v_coluna.coluna, v_coluna.tipo;
    END IF;
  END LOOP;

  v_caminho := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog', true);

  SELECT pg_get_expr(p.polqual, p.polrelid),
         pg_get_expr(p.polwithcheck, p.polrelid),
         p.polcmd::text,
         p.polpermissive,
         p.polroles
    INTO v_qual, v_check, v_cmd, v_perm, v_roles
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = to_regclass('public.order_refunds')
     AND p.polname = 'order_refunds_cliente_le';

  PERFORM set_config('search_path', v_caminho, true);

  IF NOT FOUND
     OR v_cmd IS DISTINCT FROM 'r'
     OR v_perm IS DISTINCT FROM true
     OR v_roles IS DISTINCT FROM ARRAY['authenticated'::regrole::oid]
     OR v_check IS NOT NULL
     OR (v_qual IS DISTINCT FROM v_qual_antes AND v_qual IS DISTINCT FROM v_qual_depois) THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: policy order_refunds_cliente_le em public.order_refunds ausente ou divergente (cmd=%, perm=%, USING=%, CHECK=%).',
      COALESCE(v_cmd, 'AUSENTE'), v_perm, COALESCE(v_qual, 'NULL'), COALESCE(v_check, 'NULL');
  END IF;
END $preflight_20261709000000$;

-- ===== encapsula auth.uid() em subselect (InitPlan) sem DROP POLICY =====

ALTER POLICY order_refunds_cliente_le ON public.order_refunds
  USING (order_id IN (SELECT id FROM public.marketplace_orders WHERE user_id = (SELECT auth.uid())));

-- ===== pos-voo fail-closed =====

DO $posvoo_20261709000000$
DECLARE
  v_caminho text;
  v_qual text;
  v_check text;
  v_cmd text;
  v_perm boolean;
  v_roles oid[];
  v_qual_depois text := replace($q$(order_id IN ( SELECT marketplace_orders.id
   FROM public.marketplace_orders
  WHERE (marketplace_orders.user_id = ( SELECT auth.uid() AS uid))))$q$, chr(13), '');
BEGIN
  v_caminho := current_setting('search_path');
  PERFORM set_config('search_path', 'pg_catalog', true);

  SELECT pg_get_expr(p.polqual, p.polrelid),
         pg_get_expr(p.polwithcheck, p.polrelid),
         p.polcmd::text,
         p.polpermissive,
         p.polroles
    INTO v_qual, v_check, v_cmd, v_perm, v_roles
    FROM pg_catalog.pg_policy p
   WHERE p.polrelid = to_regclass('public.order_refunds')
     AND p.polname = 'order_refunds_cliente_le';

  PERFORM set_config('search_path', v_caminho, true);

  IF NOT FOUND
     OR v_cmd IS DISTINCT FROM 'r'
     OR v_perm IS DISTINCT FROM true
     OR v_roles IS DISTINCT FROM ARRAY['authenticated'::regrole::oid]
     OR v_check IS NOT NULL
     OR v_qual IS DISTINCT FROM v_qual_depois THEN
    RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE: policy order_refunds_cliente_le nao ficou no estado final esperado (cmd=%, perm=%, USING=%, CHECK=%).',
      COALESCE(v_cmd, 'AUSENTE'), v_perm, COALESCE(v_qual, 'NULL'), COALESCE(v_check, 'NULL');
  END IF;
END $posvoo_20261709000000$;
