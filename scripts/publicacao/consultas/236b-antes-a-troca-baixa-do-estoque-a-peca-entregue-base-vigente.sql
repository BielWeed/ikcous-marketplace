-- 236b-antes-a-troca-baixa-do-estoque-a-peca-entregue-base-vigente
-- ANTES da 20261683000000. Só catálogo: não chama função nem lê devolução, pedido ou produto.
-- A base são os corpos vigentes das quatro funções que ela troca (admin_devolucao_concluir da 1659 na assinatura de 5 parâmetros,
-- admin_devolucao_concluir_com_origem e fin_dre da 1675, get_admin_analytics_v2 da 1678); o objeto novo (a assinatura com p_entregues
-- e a tabela devolucao_itens_entregues) ainda não existe.
WITH base AS (
  SELECT COALESCE(
           (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)')) = '9ec7a021b965b7abdc77bc4b2b900c35'
       AND (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.admin_devolucao_concluir_com_origem(uuid,text,jsonb,numeric,text,text)')) = '477abc9a5051c592e8ca5121881730ef'
       AND (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.fin_dre(date,date)')) = 'a104bfab477480c3d2fd5bf94e70d550'
       AND (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_catalog.pg_proc
             WHERE oid = to_regprocedure('public.get_admin_analytics_v2(integer)')) = 'f15c05d4a4009eb7115e66880bfb97aa',
         false) AS vigente
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'public'::regnamespace)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'base: as quatro funcoes nos corpos vigentes (1659, 1675 e 1678)', 'sim',
    CASE WHEN vigente THEN 'sim' ELSE 'divergente' END FROM base
  UNION ALL SELECT 'admin_devolucao_concluir: assinatura com p_entregues', 'ausente',
    CASE WHEN to_regprocedure('public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)') IS NOT NULL
         THEN 'presente' ELSE 'ausente' END
  UNION ALL SELECT 'devolucao_itens_entregues: tabela da peca entregue', 'ausente',
    CASE WHEN to_regclass('public.devolucao_itens_entregues') IS NOT NULL THEN 'presente' ELSE 'ausente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
