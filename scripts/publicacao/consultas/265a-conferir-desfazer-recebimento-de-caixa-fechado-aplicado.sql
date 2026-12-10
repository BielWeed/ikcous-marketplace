-- 265a - DEPOIS de aplicar a migration 20261713000000 (desfazer o recebimento em dinheiro de caixa fechado recusa):
-- confirma, POR OBJETO, que o corpo vivo de `registrar_pagamento_recebido(uuid, boolean)` e o desta migration (md5), que os
-- atributos sao os de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos, uma
-- assinatura so), que o EXECUTE continua como estava (authenticated e service_role sim; PUBLIC e anon nao: a migration
-- NAO mexe em ACL, so a confere), e, em leitura humana do mesmo fato do md5, que o corpo traz a recusa 22023 de dinheiro
-- em caixa fechado (mesma conta de sistema da gaveta e mesma janela inclusiva de fin__caixa_calculo) e que a trava da
-- sessao aberta (FOR SHARE OF s) e a checagem de caixa fechado vem DEPOIS de devolucoes e ANTES do UPDATE que desfaz.
-- E' a consulta do lote em `provasDeObjetos` de scripts/frota/canais-de-backend.json; a de ausencia e' a 265b.
-- SO LEITURA, um unico SELECT, so catalogo (pg_proc, pg_namespace, pg_language, aclexplode): nenhuma linha de pedido,
-- de pagamento, de devolucao ou de sessao de caixa e' lida nem devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. Rol FECHADO de 6 linhas, as mesmas em qualquer
-- estado do banco (objeto ausente vira `AUSENTE` na propria linha, nunca some uma linha). Tudo `true` = o lote esta
-- aplicado; qualquer `false` = PARE e leia a linha. Depois do rollback-manual reprovam o corpo e os dois marcadores
-- (o controle, os atributos e o EXECUTE seguem verdadeiros).
--
-- CADEIA: o corpo desta consulta e' o SUCESSOR da 20261243000000 (que sucede a 20261197000000). Depois desta migration,
-- a 8e (lote 92-202) e a 46a (lote 20261243000000) continuam POSITIVAS: ambas aceitam o corpo desta migration como sucessor.
WITH fn AS (
  SELECT p.oid,
         md5(replace(p.prosrc, chr(13), '')) AS m,
         COALESCE(p.prosecdef AND l.lanname = 'plpgsql' AND p.provolatile = 'v' AND NOT p.proretset AND NOT p.proisstrict
            AND p.pronargs = 2
            AND p.proconfig = ARRAY['search_path=public']::text[]
            AND pg_get_function_result(p.oid) = 'jsonb'
            AND (SELECT count(*) FROM pg_proc q
                  WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'registrar_pagamento_recebido') = 1, false) AS atributos_ok,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec,
         CASE WHEN to_regrole('anon') IS NULL THEN false ELSE has_function_privilege('anon', p.oid, 'EXECUTE') END AS anon_exec,
         CASE WHEN to_regrole('authenticated') IS NULL THEN false ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') END AS auth_exec,
         CASE WHEN to_regrole('service_role') IS NULL THEN false ELSE has_function_privilege('service_role', p.oid, 'EXECUTE') END AS svc_exec,
         p.prosrc
    FROM pg_proc p
    JOIN pg_language l ON l.oid = p.prolang
   WHERE p.oid = to_regprocedure('public.registrar_pagamento_recebido(uuid,boolean)')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'registrar_pagamento_recebido: corpo e o da 20261713000000, com a recusa de caixa fechado (md5)',
         '88d1d64e41c646549b541683008c7439',
         COALESCE((SELECT f.m FROM fn f), 'AUSENTE')
  UNION ALL
  SELECT 'registrar_pagamento_recebido: uma assinatura so e atributos de sempre (SECURITY DEFINER, search_path=public, plpgsql, VOLATILE, retorno jsonb, dois argumentos)',
         'atributos de sempre',
         CASE WHEN NOT EXISTS (SELECT 1 FROM fn) THEN 'AUSENTE'
              WHEN (SELECT f.atributos_ok FROM fn f) THEN 'atributos de sempre'
              ELSE 'DIFERENTE' END
  UNION ALL
  SELECT 'registrar_pagamento_recebido: EXECUTE so de authenticated e service_role (PUBLIC e anon nao)',
         'PUBLIC=nao anon=nao authenticated=sim service_role=sim',
         COALESCE((SELECT 'PUBLIC=' || CASE WHEN f.public_exec THEN 'sim' ELSE 'nao' END
                          || ' anon=' || CASE WHEN f.anon_exec THEN 'sim' ELSE 'nao' END
                          || ' authenticated=' || CASE WHEN f.auth_exec THEN 'sim' ELSE 'nao' END
                          || ' service_role=' || CASE WHEN f.svc_exec THEN 'sim' ELSE 'nao' END
                     FROM fn f), 'AUSENTE')
  UNION ALL
  SELECT 'registrar_pagamento_recebido: recusa 22023 de dinheiro em caixa fechado (conta da gaveta e janela inclusiva) esta no corpo',
         'sim',
         CASE WHEN NOT EXISTS (SELECT 1 FROM fn) THEN 'AUSENTE'
              WHEN (SELECT position('IF v_payment_method = ''cash'' AND v_recebido_em IS NOT NULL THEN' IN f.prosrc) > 0
                           AND position('s.conta_id = ''f1000000-0000-4000-8000-000000000001''::uuid' IN f.prosrc) > 0
                           AND position('AND s.status = ''fechado''' IN f.prosrc) > 0
                           AND position('AND v_recebido_em >= s.aberto_em' IN f.prosrc) > 0
                           AND position('AND v_recebido_em <= s.fechado_em' IN f.prosrc) > 0
                           AND position('Este recebimento em dinheiro j' IN f.prosrc) > 0
                           AND position(' entrou em um caixa fechado e n' IN f.prosrc) > 0
                           AND position('o pode ser desfeito.' IN f.prosrc) > 0
                           AND position('USING ERRCODE = ''22023''' IN f.prosrc) > 0
                      FROM fn f)
              THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'registrar_pagamento_recebido: trava a sessao aberta (FOR SHARE) e checa caixa fechado depois de devolucoes e antes do UPDATE que desfaz',
         'sim',
         CASE WHEN NOT EXISTS (SELECT 1 FROM fn) THEN 'AUSENTE'
              WHEN (SELECT position('FOR UPDATE;' IN f.prosrc) > 0
                           AND position('FOR UPDATE;' IN f.prosrc) < position('FROM public.devolucoes d' IN f.prosrc)
                           AND position('FROM public.devolucoes d' IN f.prosrc) < position('FOR SHARE OF s;' IN f.prosrc)
                           AND position('FOR SHARE OF s;' IN f.prosrc) < position('AND s.status = ''fechado''' IN f.prosrc)
                           AND position('AND s.status = ''fechado''' IN f.prosrc) < position('SET payment_status = NULL' IN f.prosrc)
                      FROM fn f)
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
