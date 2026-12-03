-- Rollback manual da 20261701000000 (o dinheiro sem registro fica anotado).
-- Tira a UNICA funcao que a migration criou, public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text). SO o que a migration criou: NADA e' redefinido (a migration
-- so criou objetos novos, entao nao ha corpo anterior para devolver: a regra "rollback = corpo vivo byte a byte" nao se aplica aqui).
-- DADOS: a tabela public.pagamentos_sem_registro e as linhas ja anotadas FICAM (apagar a tabela e' o rollback-manual-destrutivo, so depois deste e com o dono).
-- COM ELE: as edges webhook-mercadopago e reconciliar-pagamentos que ainda chamarem a porta recebem 404 (PGRST202), so logam o codigo e respondem EXATAMENTE como antes; o aviso a lojista
-- sai do mesmo jeito, so a anotacao deixa de gravar. Reaplicar a 20261701000000 devolve a funcao e as linhas guardadas voltam a ser alcancadas por ela.
-- PRE-VOO: recusa (B1_BASELINE_DIVERGENT) antes de apagar qualquer coisa se a funcao existir com corpo diferente do da migration (alguem a redefiniu: apagar levaria junto uma
-- redefinicao que ninguem revisou), com sobrecarga ou com outra assinatura. Estados aceitos: a funcao como desenhada, ou nenhuma (rodar de novo e' no-op). Conferencia final: ela nao existe.
-- Executar pelo aplicar-migrations.yml (apaga o registro do ledger na mesma transacao). Sem BEGIN/COMMIT de nivel superior neste arquivo - regra da casa.
-- Rodar duas vezes deixa o mesmo estado.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight_rollback_20261701000000$
DECLARE
  v_oid oid;
  v_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') > 1 THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anotar_pagamento_sem_registro tem sobrecarga em public - revise antes de apagar.';
  END IF;
  v_oid := to_regprocedure('public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text)');
  IF v_oid IS NOT NULL THEN
    SELECT md5(replace(prosrc, E'\r', '')) INTO v_hash FROM pg_proc WHERE oid = v_oid;
    IF v_hash IS DISTINCT FROM '9c135636094fc222040c4ee806bf4667' THEN
      RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: corpo vivo de anotar_pagamento_sem_registro (hash %) nao e o da 20261701000000 - uma redefinicao posterior esta no ar; revise antes de apagar.', COALESCE(v_hash, 'ausente');
    END IF;
  ELSIF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: anotar_pagamento_sem_registro existe em public com outra assinatura - revise antes de apagar.';
  END IF;
END $preflight_rollback_20261701000000$;

-- Sem CASCADE: dependente que escapou faz o Postgres recusar em vez de apagar o objeto junto.
DROP FUNCTION IF EXISTS public.anotar_pagamento_sem_registro(text, uuid, text, numeric, text);

DO $conferencia_rollback_20261701000000$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') THEN
    RAISE EXCEPTION 'conferencia rollback 20261701000000: anotar_pagamento_sem_registro ainda existe';
  END IF;
END $conferencia_rollback_20261701000000$;

NOTIFY pgrst, 'reload schema';
