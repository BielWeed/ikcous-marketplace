-- 20261714000000 ausente (antes do apply ou depois do rollback). So catalogo.
WITH portas(nome, item, hash) AS (
  VALUES
    ('admin_desistencias_conferidas', 'admin_desistencias_conferidas: corpo, assinatura e privilegios', '7bed30ae2c91775b01307de850ff817e'),
    ('admin_desistencias_dos_pedidos', 'admin_desistencias_dos_pedidos: corpo, assinatura e privilegios', '03b44261989710d5f602c153f824badd')
), itens(item, esperado, vivo, ok) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END,
    EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace)
  UNION ALL
  SELECT f.item, 'AUSENTE',
    coalesce((
      SELECT string_agg(md5(replace(p.prosrc, chr(13), '')), ',') FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.proname = f.nome
    ), 'AUSENTE'),
    NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = f.nome)
  FROM portas f
)
SELECT item, esperado, vivo, ok FROM itens ORDER BY ok, item;
