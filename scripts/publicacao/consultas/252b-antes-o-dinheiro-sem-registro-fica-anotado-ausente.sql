-- 252b-antes-o-dinheiro-sem-registro-fica-anotado-ausente: ANTES da 20261701000000 (ou depois do rollback-manual-destrutivo dela). SO LEITURA, somente catalogo, rol fechado de
-- 4 linhas. Nao le nenhuma linha. As linhas 2 e 3 provam que os dois objetos da migration ainda NAO existem (nem com outra assinatura): se vier "nao" nelas ANTES do apply, alguem ja
-- criou algo com esse nome e o pre-voo da migration pode recusar (B1_BASELINE_DIVERGENT, nada escrito) — meca antes. Depois do rollback COMUM (que mantem a tabela) a linha 2 da "nao"
-- de proposito: a tabela e as anotacoes continuam la. A linha 4 e' a base que o pre-voo exige (os tres papeis do Supabase).
WITH itens(item, esperado, vivo) AS (
  SELECT 'controle: catalogo publico visivel', 'sim', CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'pagamentos_sem_registro: a tabela ainda NAO existe', 'sim', CASE WHEN
    to_regclass('public.pagamentos_sem_registro') IS NULL THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'anotar_pagamento_sem_registro: ainda NAO existe (nenhuma funcao com esse nome em public)', 'sim', CASE WHEN
    NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'anotar_pagamento_sem_registro') THEN 'sim' ELSE 'nao' END
  UNION ALL SELECT 'os papeis anon, authenticated e service_role existem (a base que o pre-voo exige)', 'sim', CASE WHEN
    (SELECT count(*) FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')) = 3 THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
