-- Desfaz a 20261666000000. Nunca apaga solicitações recebidas.
-- Aplique pela esteira (ela cuida da transação e do ledger).
DROP FUNCTION IF EXISTS public.admin_desistencia_marcar(uuid);
DROP FUNCTION IF EXISTS public.admin_desistencias_listar(boolean, integer);
DROP FUNCTION IF EXISTS public.registrar_desistencia_por_contato(text, text, text, text);

DO $rollback$
BEGIN
  IF to_regclass('public.desistencias_por_contato') IS NOT NULL THEN
    LOCK TABLE public.desistencias_por_contato IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM public.desistencias_por_contato) THEN
      DROP TABLE IF EXISTS public.desistencias_por_contato;
    END IF;
  END IF;
END;
$rollback$;
