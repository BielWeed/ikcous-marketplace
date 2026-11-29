-- 235a-conferir-so-avalia-quem-recebeu-aplicado
-- Só catálogo; não lê avaliações, pedidos ou perfis.
WITH pol AS (
  SELECT p.*,
         regexp_replace(replace(pg_get_expr(p.polwithcheck, p.polrelid), 'public.', ''),
                        '[()[:space:]]', '', 'g') AS chk
    FROM pg_policy p
   WHERE p.polrelid = to_regclass('public.reviews')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: RLS ativa em reviews', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.reviews') AND relrowsecurity)
         THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'reviews: unica politica de INSERT ou ALL', 'sim',
    CASE WHEN (SELECT count(*) FROM pol WHERE polcmd IN ('a', '*')) = 1 THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'reviews_insert_policy: papel e condicao de entrada', 'sim',
    CASE WHEN EXISTS (
      SELECT 1 FROM pol
       WHERE polname = 'reviews_insert_policy' AND polcmd = 'a' AND polpermissive
         AND polroles = ARRAY['authenticated'::regrole::oid] AND polqual IS NULL
         AND chk = 'SELECTauth.uidASuid=user_idANDverified=falseANDstatus=''pendente''::textANDCOALESCESELECTsc.enable_reviewsFROMstore_configscWHEREsc.id=1,true' ||
            'ANDEXISTSSELECT1FROMmarketplace_ordersoJOINmarketplace_order_itemsoiONoi.order_id=o.id' ||
            'WHEREo.user_id=reviews.user_idANDo.status=''delivered''::textANDoi.product_id=reviews.product_id'
    ) THEN 'sim' ELSE 'divergente' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
