-- Só tira a porta nova. A porta antiga, as chaves e as devoluções ficam.
-- Reverta o front novo antes de tirar a RPC que ele usa.
SET LOCAL lock_timeout = '5s';

DO $preflight_rollback_20261674000000$
DECLARE
  v_oid oid := to_regprocedure('public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer)');
  v_n bigint := (SELECT count(*) FROM pg_catalog.pg_proc
      WHERE pronamespace = 'public'::regnamespace AND proname = 'solicitar_estorno_com_estado_visto');
BEGIN
  IF v_n <> 0 AND (v_n <> 1 OR
       (SELECT md5(replace(p.prosrc, chr(13), '')) FROM pg_catalog.pg_proc p WHERE p.oid = v_oid)
       IS DISTINCT FROM '6ce512f45f0018cf3673615ca78b5698') THEN
    RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: a RPC com estado visto não é a da 20261674000000.';
  END IF;
END $preflight_rollback_20261674000000$;

DROP FUNCTION IF EXISTS public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer);
