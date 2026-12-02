-- ============================================================================
-- Migration 20261694000000 - o banco diz o seu nivel (cria UMA funcao nova, public.nivel_do_banco(); so LEITURA; ADITIVA: nenhuma
-- tabela, coluna, funcao existente ou linha e criada, apagada ou reescrita ao aplicar)
-- ============================================================================
--
-- 1. O DEFEITO
--
-- Hoje nada de fora do banco sabe ate que migration ele chegou. O porteiro (a camada que atende o endereco da loja) so consegue servir o
-- front novo para uma loja cujo banco ainda NAO recebeu a migration que esse front exige se alguem o avisar a mao: uma loja com o banco
-- para tras abriria a vitrine nova contra um banco velho (RPC ausente = tela quebrada). Para a valvula de nivel (lote Q: segurar a loja
-- ruim sem fechar a frota inteira) o porteiro precisa LER o nivel do banco, com a chave publica, sem expor mais do que um numero.
--
-- 2. O QUE ELA FAZ, NA ORDEM (nada alem disto)
--
--   1. Pre-voo (B1_BASELINE_DIVERGENT, ANTES de qualquer escrita): o ledger supabase_migrations.schema_migrations existe e tem a coluna
--      version em texto; nivel_do_banco() ou nao existe (primeiro apply) ou existe UMA so, com o corpo desta migration (reaplicacao).
--   2. CREATE OR REPLACE FUNCTION public.nivel_do_banco() RETURNS bigint: plpgsql, STABLE, SECURITY DEFINER, SET search_path TO ''
--      (todo nome do corpo vem qualificado; nada depende do search_path de quem chama). Devolve o MAIOR numero de migration registrado
--      no ledger, no formato de 14 digitos (AAAAMMDDHHMMSS) que o repositorio usa, como bigint (ex.: 20261694000000). Linha do ledger
--      que nao for 14 digitos puros e' ignorada (nunca derruba a chamada com erro de conversao). Ledger sem nenhuma linha assim: NULL
--      ("nao sei"), NUNCA zero: zero leria como "banco atrasado" e seguraria uma loja sem motivo.
--   3. COMMENT ON FUNCTION (diz o que devolve e o que NAO garante).
--   4. REVOKE ALL FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE a anon e authenticated (o porteiro le pela chave
--      publica; a mesma forma das outras leituras publicas da loja, ex.: saude_da_loja). Nada alem disso recebe EXECUTE.
--   5. Pos-voo (B2_POSTFLIGHT_FAILED): uma so, corpo desta (md5), atributos e ACL desenhados, o dono da funcao consegue ler o ledger e a
--      funcao RODA (e' so leitura: SELECT de um agregado) sem erro.
--   6. NOTIFY pgrst, 'reload schema' (a funcao e' chamada por RPC; idempotente).
--
-- 3. O QUE O NUMERO DIZ, E O QUE NAO DIZ (de proposito, para ninguem ler mais do que ha)
--
--   * Diz: a migration de maior numero que o ledger desta loja conhece. Quem aplica pelo aplicar-migrations.yml ou pelo
--     scripts/db-apply.cjs grava a versao no ledger na MESMA transacao do apply (e o rollback-manual- apaga a linha), entao o numero
--     acompanha o banco de verdade.
--   * NAO diz que todas as migrations ate ali foram aplicadas: e' o MAIOR, nao o "contiguo". Uma loja que aplicou a 20261694000000 e
--     pulou uma anterior responde 20261694000000 do mesmo jeito. Quem decide o nivel exigido (lote Q, Q7) deve usar a migration que o
--     front realmente chama; a conferencia de lacuna continua sendo a do conferir-banco / das fichas.
--   * Ledger preenchido a mao (backfillLedger do baseline) conta como aplicado, como ja conta para a guarda do ledger.
--
-- 4. SEGURANCA (a funcao e' aberta ao visitante: por isso so devolve UM numero)
--
-- SECURITY DEFINER porque anon e authenticated nao leem o schema supabase_migrations (e nao devem). A funcao nao recebe argumento,
-- nao escreve nada, nao devolve linha do ledger nem nome de migration: so o maior numero. Numero de migration nao e' dado de cliente
-- nem segredo (os arquivos estao no repositorio). search_path vazio: nenhum operador, funcao ou tabela "sombra" de outro schema
-- consegue desviar o corpo. PUBLIC nao executa (REVOKE) e service_role tambem nao recebe EXECUTE (mesma forma das outras portas
-- publicas; quem precisar, concede em migration propria).
--
-- 5. DADOS EXISTENTES
--
-- Nenhuma linha e lida, escrita ou apagada ao aplicar (so o catalogo muda: uma funcao nova). O ledger fica como esta. Loja que ja
-- tem a funcao (reaplicacao) fica igual byte a byte (CREATE OR REPLACE com o mesmo texto).
--
-- 6. IDEMPOTENCIA E TRANSACAO
--
-- CREATE OR REPLACE + REVOKE/GRANT: rodar duas vezes deixa o mesmo estado (o pre-voo aceita o que esta migration deixa). SEM BEGIN/COMMIT
-- de nivel superior (regra da casa, AGENTS.md: com eles o ROLLBACK da prova viraria no-op): o aplicador fornece a transacao inteira;
-- pre-voo, funcao, privilegios e pos-voo caem juntos ou nao caem. lock_timeout = 5s (a funcao nova nao trava nenhuma tabela).
--
-- 7. ORDEM E QUEM LE
--
-- Banco ANTES do porteiro: o porteiro novo (lote Q, Q8) so chama a funcao com a valvula LIGADA e trata qualquer falha como "como hoje"
-- (a funcao ausente em loja ainda sem a migration e' PGRST202/404, que o porteiro ignora). Hoje NADA chama nivel_do_banco(): nem o
-- front, nem as edges, nem outra funcao SQL (conferido por busca no repositorio); aplicar e' invisivel ate o porteiro novo existir.
-- Esta migration NAO mexe em v_store_config (coluna a mais ausente = 503 no porteiro; por isso a leitura e' uma RPC separada).
--
-- 8. FICHA DE VERIFICACAO: consultas 247a (depois) / 247b (antes).
--
--   247b (ANTES): o ledger existe com version em texto; nivel_do_banco() ausente (ou uma so, com o corpo desta);
--   247a (DEPOIS): nivel_do_banco() uma so, com o corpo desta, os atributos e a ACL desenhados; o ledger no ar.
--   1. SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = to_regprocedure('public.nivel_do_banco()');
--      -- esperado: b1cf02500925da0fcc8b859a85b91b33.
--   2. SELECT public.nivel_do_banco();
--      -- esperado: o maior numero do ledger (confira: SELECT max(version) FROM supabase_migrations.schema_migrations WHERE version ~ '^[0-9]{14}$').
--   PROVA VIVA: tests/banco/o-banco-diz-o-seu-nivel-viva.cjs (rpc-ci).
--
-- 9. ROLLBACK
--
-- rollback-manual-20261694000000_o_banco_diz_o_seu_nivel.sql tira a UNICA funcao que esta criou (DROP FUNCTION IF EXISTS so dela).
-- Nao apaga linha nenhuma. Antes do rollback, DESLIGAR a valvula de nivel (lote Q): com ela ligada e a funcao ausente o porteiro trata
-- a falha como "como hoje", entao nada quebra, mas a protecao some sem aviso.
-- ============================================================================

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_20261694$
DECLARE
  v_ledger regclass := to_regclass('supabase_migrations.schema_migrations');
  v_hash text;
BEGIN
  -- O ledger: a tabela existe e a coluna version e' texto (e' ela que a funcao le).
  IF v_ledger IS NULL
     OR NOT EXISTS (
          SELECT 1 FROM pg_attribute a
           WHERE a.attrelid = v_ledger AND a.attname = 'version' AND a.attnum > 0 AND NOT a.attisdropped
             AND format_type(a.atttypid, a.atttypmod) = 'text') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: supabase_migrations.schema_migrations ausente ou sem a coluna version em texto; revise antes de aplicar.';
  END IF;

  -- A funcao nova: ausente (primeiro apply) ou uma so, com o corpo desta (reaplicacao).
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco') > 1
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco') = 1
        AND to_regprocedure('public.nivel_do_banco()') IS NULL THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: nivel_do_banco ja existe com outra assinatura ou com sobrecarga; revise antes de aplicar.';
  END IF;
  SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = to_regprocedure('public.nivel_do_banco()');
  IF v_hash IS NOT NULL AND v_hash IS DISTINCT FROM 'b1cf02500925da0fcc8b859a85b91b33' THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public.nivel_do_banco() ja existe com outro corpo (hash %); revise antes de aplicar.', v_hash;
  END IF;
END $preflight_20261694$;

-- ---------------------------------------------------------------------------
-- A porta de leitura: o maior numero de migration que o ledger desta loja registra
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.nivel_do_banco()
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $nivel$
BEGIN
  -- So linha de 14 digitos puros (o formato do repositorio); as 14 posicoes tem sempre o mesmo tamanho, entao o maior TEXTO e' o
  -- maior NUMERO e a conversao so ve o que passou do filtro. Ledger sem nenhuma linha assim: NULL (nao sei), nunca zero.
  RETURN (
    SELECT max(m.version)::bigint
      FROM supabase_migrations.schema_migrations m
     WHERE m.version ~ '^[0-9]{14}$'
  );
END;
$nivel$;

COMMENT ON FUNCTION public.nivel_do_banco() IS
  'O maior numero de migration (14 digitos, bigint) que o ledger supabase_migrations.schema_migrations desta loja registra; NULL se o ledger nao tem nenhuma linha nesse formato (20261694000000). So leitura, sem argumento, devolve UM numero. E o MAIOR, nao o contiguo: nao prova que as anteriores foram aplicadas. Lida pelo porteiro com a chave publica (valvula de nivel).';

REVOKE ALL ON FUNCTION public.nivel_do_banco() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.nivel_do_banco() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- POS-VOO (B2_POSTFLIGHT_FAILED): uma so, o corpo desta, os atributos e a ACL desenhados, e a funcao RODA
-- ---------------------------------------------------------------------------
DO $posvoo_20261694$
DECLARE
  v_oid oid := to_regprocedure('public.nivel_do_banco()');
BEGIN
  IF v_oid IS NULL
     OR (SELECT md5(replace(prosrc, E'\r', '')) FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM 'b1cf02500925da0fcc8b859a85b91b33'
     OR (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'nivel_do_banco') <> 1
     OR NOT EXISTS (
          SELECT 1 FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
           WHERE p.oid = v_oid
             AND l.lanname = 'plpgsql' AND p.prokind = 'f' AND p.prosecdef AND p.provolatile = 's'
             AND NOT p.proisstrict AND NOT p.proretset
             AND p.proconfig = ARRAY['search_path=""']::text[]
             AND pg_get_function_arguments(p.oid) = ''
             AND pg_get_function_result(p.oid) = 'bigint') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: nivel_do_banco nao ficou com o corpo, a assinatura ou os atributos desta migration.';
  END IF;
  -- EXECUTE de anon e authenticated; nem PUBLIC nem service_role.
  IF EXISTS (SELECT 1 FROM pg_proc p
               CROSS JOIN LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) g
              WHERE p.oid = v_oid AND g.privilege_type = 'EXECUTE' AND g.grantee = 0)
     OR NOT has_function_privilege('anon', v_oid, 'EXECUTE')
     OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE')
     OR has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'B2_POSTFLIGHT_FAILED: o EXECUTE de nivel_do_banco deve ser so de anon e authenticated.';
  END IF;
  -- O dono (quem roda a funcao: SECURITY DEFINER) tem de ler o ledger; chamar prova (so leitura, sem efeito colateral).
  PERFORM public.nivel_do_banco();
END $posvoo_20261694$;

-- E' chamada por RPC (o porteiro): recarrega o schema cache. Idempotente.
NOTIFY pgrst, 'reload schema';
