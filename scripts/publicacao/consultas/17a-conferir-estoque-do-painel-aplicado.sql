-- 17a — DEPOIS de aplicar as migrations 20261212000000, 20261213000000 e 20261214000000 (o
-- estoque do painel segue UMA regra): confere, por OBJETO, que cada uma das tres funcoes que o
-- lote troca esta com o corpo FINAL esperado, a mesma forma e a mesma ACL de antes:
--   * da 20261212000000: `painel_inicio()` (o Inicio conta estoque baixo pela regra da loja);
--   * da 20261213000000: `get_admin_products_paged(text,text,text,text,integer,integer)` (o
--     filtro de estoque baixo do admin segue a regra);
--   * da 20261214000000: `get_admin_analytics_v2(integer)` (o lucro do estoque so conta
--     produto com custo).
-- E' a prova de objetos do lote `20261212000000` + `20261213000000` + `20261214000000` em
-- scripts/frota/canais-de-backend.json: o portao (scripts/frota/publicar-release.mjs) so libera
-- a release com esta consulta POSITIVA (ou, antes do apply, NEGATIVA com a 17b positiva).
-- SO LEITURA, um unico SELECT, so catalogo (pg_proc, pg_namespace, pg_language, pg_attribute,
-- aclexplode): nenhuma linha de produto, variacao, pedido, cliente ou dinheiro e' lida nem
-- devolvida.
--
-- Saida: item | esperado | vivo | ok, com as linhas ok = false primeiro. O rol e' FECHADO:
-- sempre as mesmas 14 linhas, em qualquer estado do banco (funcao ausente vira `AUSENTE` na
-- propria linha, nunca some uma linha). Tudo `true` = as tres migrations estao inteiras no
-- banco. Um `false` nomeia a funcao (e o aspecto) que ficou de fora ou divergiu. As tres sao
-- INDEPENDENTES: uma loja com so parte do lote aplicado reprova SO nas linhas de corpo das que
-- faltam.
--
-- O QUE CADA LINHA PROVA (cada item reprova na SUA linha)
--   * controle      -- o papel enxerga as funcoes de `public` (catalogo vazio, por permissao,
--                      faria todo "AUSENTE" parecer erro).
--   * colunas       -- as 10 colunas de `produtos` e `product_variants` que as linhas novas dos
--                      tres corpos leem existem (a linha lista as que faltam).
--   * por funcao (get_admin_analytics_v2, get_admin_products_paged, painel_inicio):
--       - sobrecargas -- UMA funcao com esse nome em `public`.
--       - forma       -- linguagem, volatilidade, SECURITY DEFINER, search_path e retorno, os do
--                        cabecalho da migration (o lote nao muda nenhum deles).
--       - corpo       -- o sha256 do corpo vivo e' o da migration do lote (LF ou CRLF).
--       - EXECUTE     -- `PUBLIC=nao anon=nao authenticated=sim` (o CREATE OR REPLACE preserva a
--                        ACL da 20261178000000 e da 20261090500000). PUBLIC e' medido por
--                        aclexplode(coalesce(proacl, acldefault('f', dono))), porque
--                        has_function_privilege nao tem o pseudo-papel PUBLIC; papel que nao
--                        existe no banco aparece como `papel ausente`.
--
-- ESTA CONSULTA SO ACEITA O ESTADO DE DEPOIS DO LOTE. O estado de antes (os corpos da
-- 20261199000000 e da baseline) reprova de proposito (e e' o que a 17b confirma). A 8e (lote
-- 92-202) JA aceita, funcao por funcao, o corpo da 20261199000000 OU o da sucessora
-- (20261212000000 e 20261214000000): a mesma loja nunca fica com a 8e vermelha por este lote.
--
-- CADEIA FUTURA (importante): esta consulta fixa o corpo FINAL de cada funcao do lote. A proxima
-- migration que redefinir uma dessas tres funcoes atualiza a 17a (e decide o que fazer com a
-- loja parada no corpo deste lote), como o item 14 do runbook e o aviso do CTE `sucessoras` da 8e
-- -- senao, depois do apply dela, esta consulta fica NEGATIVA e o portao PARA (falha fechada).
-- JA DECIDIDO PARA `painel_inicio` (14/10/2026): a 20261228000000 (o Inicio compara ate a mesma
-- hora) o redefine depois deste lote. A linha `painel_inicio: corpo e o da 20261212000000` aceita
-- o corpo da 12 OU o da 28 (o rol e os rotulos do rol nao mudam): uma loja que ja recebeu a 28 nao
-- deixa o portao vermelho no lote 17.
-- JA DECIDIDO PARA `painel_inicio` (26/10/2026): a 20261390000000 (o lucro do Inicio conta o mes inteiro) o
-- redefine depois da 28. A mesma linha aceita tambem o corpo da 390 (LF e CRLF).
-- JA DECIDIDO PARA `painel_inicio` (28/10/2026): a 20261398000000 (o Inicio compara o mes anterior ate a mesma
-- hora) o redefine depois da 390. A mesma linha aceita tambem o corpo da 398 (LF e CRLF).
-- JA DECIDIDO PARA `painel_inicio` (04/11/2026): a 20261399300000 (o estorno em andamento nao e conta vencida) o
-- redefine depois da 398, so tirando o estorno de contas_vencidas. A mesma linha aceita tambem o corpo da 3993 (LF e CRLF).
-- JA DECIDIDO PARA `painel_inicio` (17/11/2026): a 20261402000000 (o Inicio mostra o dinheiro a devolver e a margem do Financeiro) o
-- redefine depois da 3993, so acrescentando as chaves dinheiro_a_devolver e mes.receita_liquida. A mesma linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `painel_inicio` (29/11/2026): a 20261688000000 (o Inicio desconta o que pode ja ter saido) o redefine depois da 1402,
-- so limitando o dinheiro a devolver ao saldo da ficha e acrescentando pedidos_em_duvida. A mesma linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_analytics_v2` (14/10/2026): a 20261234000000 (o lucro so conta produto com
-- custo) o redefine depois deste lote. A linha `get_admin_analytics_v2: corpo e o da 20261214000000` aceita
-- o corpo da 14 OU o da 34 OU o da 42 (a 20261242000000, o lucro usa o custo do dia da venda: o corpo da 34 com
-- o custo do dia por item; decidido em 15/10/2026) (o rol e os rotulos do rol nao mudam).
-- JA DECIDIDO PARA `get_admin_analytics_v2` (28/11/2026): a 20261659000000 (o vale-troca nao e dinheiro no ranking de lucro) o
-- redefine depois da 3995, so trocando o pm do vale para 0 nas duas copias do CTE devs. A mesma linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_analytics_v2` (28/11/2026): a 20261662000000 (o frete de ida so sai do lucro quando foi devolvido) o
-- redefine depois da 1659, so trocando o dinheiro devolvido (o reembolso que nao saiu = 0, o frete de ida so quando foi devolvido) nas duas copias. A mesma linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_analytics_v2` (29/11/2026): a 20261683000000 (a troca baixa do estoque a peca entregue) o redefine
-- depois da 1678, so somando a peca entregue na troca (custo, receita 0) e a troca com peca entregue no CTE devs, nas duas copias. A
-- mesma linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_analytics_v2` (09/12/2026): a 20261712000000 (os numeros do CRM e do painel fecham com a lista) o redefine
-- depois da 1683, so acrescentando o NOT EXISTS do reembolso manual integral nas tres consultas de totais (mes, mes anterior e total). A mesma
-- linha aceita tambem o corpo dela (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_products_paged` (23/10/2026): a 20261381000000 (o ex-admin perde o acesso
-- na hora no resto do painel) o redefine depois deste lote, so trocando a guarda. A linha
-- `get_admin_products_paged: corpo e o da 20261213000000` aceita o corpo da 13 OU o da 81 (LF e CRLF;
-- o rol e os rotulos do rol nao mudam).
-- JA DECIDIDO PARA `get_admin_products_paged` (23/10/2026): a 20261385000000 (a busca de produtos do painel
-- acha pelo codigo de barras e pelo codigo da variacao) o redefine depois da 81, so ampliando o filtro de busca.
-- A mesma linha aceita tambem o corpo da 85 (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_products_paged` (04/11/2026): a 20261399200000 (a busca de produtos do painel e do balcao
-- acha por palavras, em qualquer ordem) o redefine depois da 85, so trocando o filtro de busca. A mesma linha aceita
-- tambem o corpo da 3992 (LF e CRLF).
-- JA DECIDIDO PARA `get_admin_products_paged` (12/11/2026): a 20261399980000 (as listas do painel desempatam por id) o redefine depois da 3992, so
-- acrescentando o id ao fim do ORDER BY. A mesma linha aceita tambem o corpo da 3998 (LF e CRLF).
--
-- sha256 = encode(sha256(convert_to(prosrc, 'UTF8')), 'hex'). Cada hash aparece aqui uma vez em
-- LF e uma em CRLF; tests/ci_conferir_banco_test.ts os recalcula dos ARQUIVOS das migrations
-- desta arvore (e confere que o md5 do LF e' o `hash_desta` do pre-voo de cada migration e do
-- rollback-manual dela, e o do CTE `sucessoras` da 8e), e
-- tests/banco/estoque-do-painel-portao-viva.cjs roda esta consulta num Postgres real (positiva
-- depois do apply, e um negativo por linha).
--
-- LIMITES: nao prova o COMPORTAMENTO (isso e' a prova viva das migrations); prova que o objeto
-- vivo e' o das migrations. NAO le dado: nao diz quantos produtos estao com estoque baixo. Nao
-- confere o DONO das funcoes (o lote nao o muda) nem o EXECUTE de service_role (nenhuma
-- migration o fixa). O texto de `proconfig` de `get_admin_products_paged`
-- (`search_path=public, extensions`) e' o que o Postgres imprime para `SET search_path TO
-- 'public', 'extensions'`; a prova viva o mede. Evidencia LOCAL nao prova a IKCOUS nem a Savy:
-- so o run desta consulta contra o ref de cada loja.
WITH alvo(nome, assinatura) AS (
  VALUES ('get_admin_analytics_v2', 'public.get_admin_analytics_v2(integer)'),
         ('get_admin_products_paged', 'public.get_admin_products_paged(text,text,text,text,integer,integer)'),
         ('painel_inicio', 'public.painel_inicio()')
), fn AS (
  SELECT t.nome,
         (SELECT count(*) FROM pg_proc q JOIN pg_namespace n ON n.oid = q.pronamespace
           WHERE n.nspname = 'public' AND q.proname = t.nome) AS sobrecargas,
         l.lanname
           || CASE p.provolatile WHEN 'i' THEN ' IMMUTABLE' WHEN 's' THEN ' STABLE' ELSE ' VOLATILE' END
           || CASE WHEN p.prosecdef THEN ' SECURITY DEFINER' ELSE ' SECURITY INVOKER' END
           || ' ' || COALESCE(array_to_string(p.proconfig, ','), 'sem search_path')
           || ' -> ' || p.prorettype::regtype::text AS forma,
         encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') AS h,
         p.oid IS NOT NULL AS existe,
         EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS exec_public,
         CASE WHEN to_regrole('anon') IS NULL THEN NULL
              ELSE has_function_privilege('anon', p.oid, 'EXECUTE') END AS exec_anon,
         CASE WHEN to_regrole('authenticated') IS NULL THEN NULL
              ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE') END AS exec_auth
    FROM alvo t
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
    LEFT JOIN pg_language l ON l.oid = p.prolang
), faltam AS (
  SELECT v.item AS coluna
    FROM unnest(ARRAY[
           'product_variants.active', 'product_variants.product_id', 'product_variants.stock_increment',
           'produtos.ativo', 'produtos.custo', 'produtos.deleted_at', 'produtos.estoque',
           'produtos.estoque_minimo', 'produtos.id', 'produtos.preco_venda'
         ]) AS v(item)
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.' || split_part(v.item, '.', 1))
              AND a.attname = split_part(v.item, '.', 2)
              AND a.attnum > 0 AND NOT a.attisdropped)
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = 'public') > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'produtos e product_variants: colunas que os corpos novos leem', 'EXISTEM',
         COALESCE((SELECT 'AUSENTES: ' || string_agg(f.coluna, ', ' ORDER BY f.coluna) FROM faltam f),
                  'EXISTEM')
  -- get_admin_analytics_v2 (o corpo da 20261214000000)
  UNION ALL
  SELECT 'get_admin_analytics_v2: sobrecargas', '1',
         (SELECT f.sobrecargas::text FROM fn f WHERE f.nome = 'get_admin_analytics_v2')
  UNION ALL
  SELECT 'get_admin_analytics_v2: forma', 'plpgsql VOLATILE SECURITY DEFINER search_path=public -> json',
         COALESCE((SELECT f.forma FROM fn f WHERE f.nome = 'get_admin_analytics_v2'), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_analytics_v2: corpo e o da 20261214000000 (sha256)',
         '297e4f2919cfdd3c2a3f66ebaa7109ced7e9602b435f67f07087a1da259558dc',
         -- 6 hashes aceitos: o corpo da 20261214000000 (LF e CRLF) OU o da SUCESSORA dele, a 20261234000000
         -- (o lucro so conta produto com custo; LF e CRLF) OU o da sucessora desta, a 20261242000000 (o lucro
         -- usa o custo do dia da venda; LF e CRLF). O `vivo` mostra o esperado.
         COALESCE((SELECT CASE WHEN f.h IN ('297e4f2919cfdd3c2a3f66ebaa7109ced7e9602b435f67f07087a1da259558dc',
                                            'b87b17e30345c7764ed4e78f9faf0336d7de02313b3b471e975dab26a5b0ee4f',
                                            '7447521c32fe9dcfa498f4c7a9bbaf98adb35a4fb39ce715e2aa13c3ea72e2ff',
                                            '4c5314ab0650a56971274ef3ea3d3524b1b8caed2e9ca3863320ae366bcb3602',
                                            'f449361e99245580f39e7f559e9ef48e50e31ab3ecb8fcf90e8336b831982ff9',
                                            'da008983c697cda3e688be5ec6cf89a2480bb671715d916464763a41735d5626',
                                            '34c8daf4c19c99de16dd6c6766c38404a2ba30dee172826e91b4cd1d99c218fa',
                                            '8883b3a30f05727d9a8485b9ac72c63f5ea7450c5d14da583fa94a4e382f39b4',
                                            'ce14460a871065ec64af91ca78b575b6ac178d5ce266febc85405126e3ab38ba',
                                            '2e5b9818ef18bd37af225c08d5406ee8a5cf4aef3f46345fe2ee449884c31cd4',
                                            '618c5eeb68ef81e274714b455b6f1c98a12a588af2b998e8defeee65bdd2d7fc',
                                            '3c924f408040ff2ed27ad3ae26dfe4d63c43889022da71c46aba5fb692e79e29',
                                            'c41def68f67d3debfc2fba3bfd26813c06cc49253271bf3d5613a3ef0cfaa59e',
                                            '3ec72a2f394317d0e2ac7deb72372e46e10d97dbd684a023cb822030104e7f37',
                                            '70de56d82340e8867b5d7105fa0bbddaec175ef675a9b989bb63ef3dd0606030',
                                            '65fc336621a45c1cac13be328ea83580b999be7ad0a896ba8f5fc826710de018',
                                            '866ef44f6ff4a24616f882d9e1333404ef41bc78e27de11f81dec3bdaf19e1d6',
                                            'ed6af8986eb7ca460e3a93f3b378acb3443dea937338bc953a8db336caf76166',
                                            'e61d755806655b86aebbff2bd8664a47f50ca7cf7f0669a09a1eb14b7ea17489',
                                            '31cc554c6a122cbcba10936fcf4e64325b8582ba982e07b9cfb67a153a60a4b2',
                                            'fe89f7111db1a45f6a9fde5040d0d7337bd5cbc49dc0ad57248ebc8b3d397bd8',
                                            'fb4bc4da20082c0b1e3e3d687789bb59d8fec517750f6fa508fa459a325fae96',
                                            '96eeff7efdcba576d733ec0621e2e31afb479d77c21987c8f5cc6d7b7dfd8503',
                                            '3a87224c342853fbd7f5cae5696ba2c51694aa286c66df6e254818c17eb1ca94',
                                            '5ab57401f49a9a691315c5d9e4b985dcf932efed534a03b3a1d3ef377943e5b3',
                                            '7ec8d11f9a4e9a6eeff09bc5175e54a5a67611abaa982308761bd8aa98ea0da5',
                                            '03629f45517a5418f35dfa46aad5269dda410d5d54425cc8de6ffceb91de2e44',
                                            '6129419867a2e45fc168b933f82893288fa1d03768217f39519a5e2ba0076dde')
                               THEN '297e4f2919cfdd3c2a3f66ebaa7109ced7e9602b435f67f07087a1da259558dc'
                               ELSE f.h END
                     FROM fn f WHERE f.nome = 'get_admin_analytics_v2'), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_analytics_v2: EXECUTE', 'PUBLIC=nao anon=nao authenticated=sim',
         COALESCE((SELECT CASE WHEN NOT f.existe THEN NULL
                               ELSE 'PUBLIC=' || CASE WHEN f.exec_public THEN 'sim' ELSE 'nao' END
                                    || ' anon=' || CASE WHEN f.exec_anon IS NULL THEN 'papel ausente'
                                                        WHEN f.exec_anon THEN 'sim' ELSE 'nao' END
                                    || ' authenticated=' || CASE WHEN f.exec_auth IS NULL THEN 'papel ausente'
                                                                 WHEN f.exec_auth THEN 'sim' ELSE 'nao' END END
                     FROM fn f WHERE f.nome = 'get_admin_analytics_v2'), 'AUSENTE')
  -- get_admin_products_paged (o corpo da 20261213000000)
  UNION ALL
  SELECT 'get_admin_products_paged: sobrecargas', '1',
         (SELECT f.sobrecargas::text FROM fn f WHERE f.nome = 'get_admin_products_paged')
  UNION ALL
  SELECT 'get_admin_products_paged: forma', 'plpgsql VOLATILE SECURITY DEFINER search_path=public, extensions -> jsonb',
         COALESCE((SELECT f.forma FROM fn f WHERE f.nome = 'get_admin_products_paged'), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_products_paged: corpo e o da 20261213000000 (sha256)',
         'ce2d99a8fc28deece0e72a2c678bb92ab0ea50073631e2307c0d053b70e98501',
         -- 10 hashes aceitos: o corpo da 20261213000000 (LF e CRLF) OU o da SUCESSORA dele, a 20261381000000 (a
         -- guarda passa de is_admin() para o admin atual; LF e CRLF) OU o da sucessora desta, a 20261385000000 (o filtro de
         -- busca acha tambem o codigo de barras e o codigo da variacao; LF e CRLF) OU o da sucessora desta, a 20261399200000
         -- (a busca acha por palavras, em qualquer ordem; LF e CRLF) OU o da sucessora desta, a 20261399980000 (o desempate pelo id no
         -- ORDER BY; LF e CRLF). O `vivo` mostra o esperado.
         COALESCE((SELECT CASE WHEN f.h IN ('ce2d99a8fc28deece0e72a2c678bb92ab0ea50073631e2307c0d053b70e98501',
                                            '0924946faa9dc2c66de1622a9ddc60fabf7abb96147aeba2584ca44d7025ca81',
                                            'e1f5529f7da9735c92d2a55606e9cb309d5de1ab9bd40723d2b2be3f58d4de97',
                                            '5a4ed0e8186f0f7cd3a6c2420916b756464ae9f835e9537dd2fc078516c3ef6b',
                                            '2602b946af80d90cc7519bd3fdf57a7ea69e57b1d659587da1b1f4a035dd30bc',
                                            '3152b3808fc8e5be2a5ad951a8f257384fd5c4ffc1a9204c62b693d94d73ff7d',
                                            '1bbb83b9758dfa35faf69f529cdce4c0ce66cb862f4bda0b5f5e9091e2453e32',
                                            '8fa4076005a6b6898cef5a45eeb1670bec4e247f7ab5593c55aa37fdf26ccc68',
                                            '3365e15676551a4db65680e5f06f535a0292b58d195a816079134c87f28ac6c2',
                                            '0d2579e06101a237e938538a5fa0a0e236a6ba4e6b6c149570ae5b659cd1a024')
                               THEN 'ce2d99a8fc28deece0e72a2c678bb92ab0ea50073631e2307c0d053b70e98501'
                               ELSE f.h END
                     FROM fn f WHERE f.nome = 'get_admin_products_paged'), 'AUSENTE')
  UNION ALL
  SELECT 'get_admin_products_paged: EXECUTE', 'PUBLIC=nao anon=nao authenticated=sim',
         COALESCE((SELECT CASE WHEN NOT f.existe THEN NULL
                               ELSE 'PUBLIC=' || CASE WHEN f.exec_public THEN 'sim' ELSE 'nao' END
                                    || ' anon=' || CASE WHEN f.exec_anon IS NULL THEN 'papel ausente'
                                                        WHEN f.exec_anon THEN 'sim' ELSE 'nao' END
                                    || ' authenticated=' || CASE WHEN f.exec_auth IS NULL THEN 'papel ausente'
                                                                 WHEN f.exec_auth THEN 'sim' ELSE 'nao' END END
                     FROM fn f WHERE f.nome = 'get_admin_products_paged'), 'AUSENTE')
  -- painel_inicio (o corpo da 20261212000000)
  UNION ALL
  SELECT 'painel_inicio: sobrecargas', '1',
         (SELECT f.sobrecargas::text FROM fn f WHERE f.nome = 'painel_inicio')
  UNION ALL
  SELECT 'painel_inicio: forma', 'plpgsql STABLE SECURITY DEFINER search_path=public -> jsonb',
         COALESCE((SELECT f.forma FROM fn f WHERE f.nome = 'painel_inicio'), 'AUSENTE')
  UNION ALL
  SELECT 'painel_inicio: corpo e o da 20261212000000 (sha256)',
         '5b26c34030a7de32033b53894f8da19d850bf116b31208bb5b1195dcec0925db',
         -- 14 hashes aceitos: o corpo da 20261212000000 (LF e CRLF) OU o da SUCESSORA dele, a
         -- 20261228000000 (o Inicio compara ate a mesma hora; LF e CRLF) OU o da sucessora desta, a
         -- 20261390000000 (o lucro do Inicio conta o mes inteiro; LF e CRLF) OU o da sucessora desta, a
         -- 20261398000000 (o Inicio compara o mes anterior ate a mesma hora; LF e CRLF) OU o da sucessora desta, a 20261399300000
         -- (o estorno em andamento nao e conta vencida; LF e CRLF) OU o da sucessora desta, a 20261402000000 (o Inicio mostra o dinheiro a devolver e a margem
         -- do Financeiro; LF e CRLF) OU o da sucessora desta, a 20261688000000 (o Inicio desconta o que pode ja ter saido; LF e CRLF). O `vivo` mostra o esperado.
         COALESCE((SELECT CASE WHEN f.h IN ('5b26c34030a7de32033b53894f8da19d850bf116b31208bb5b1195dcec0925db',
                                            '77cc91fbe8e03fbd89ee163046101804abf6dbf7fc1c2b4bc9ee5a1d97df64cf',
                                            '31ba1c96a0af9c647b722ddec813e3f0105bee88bad64fed58d2b905335d12c8',
                                            'abf5c502e224295621fc273adee5c588e913ecfec644a9cda65328f346d1ab8b',
                                            '197df63f3f083a240e2e647aa3941980dcdd95aff07e4096e019c630058eb367',
                                            'd1690297feff4610cd3cd81cad26df7b46a24bcf08785aa34c9ffdd0e4dd53d7',
                                            'c25ad7104f7e20537a55c7ca3cea6638f433ff6cce254a834a8713b48212198f',
                                            '61dbafff4086be102bdf968f34b21f092c1f3b44341138dc1fc6d446c895da20',
                                            '60d9e2583832d870bf46499a492b5a878ae44a92dca695b671fc00e5771fac1d',
                                            'cb689ddbbb831de580d5e7623fce078ef904076a28c64f88fc17c473c399d594',
                                            'dc5fde1c048194a95af381d6d86a5289b4192841eef427a83b26013823a54da6',
                                            '10381de46edbb2d2acec3fab29aa4367b0dab94207da1357f269189e97312e49',
                                            '208703794b53212e19a282b307218f6d0cdaaa68d4662d347c97096a12c84d15',
                                            '7844b02a6e1b56178c2acca4efc5d1a1dcc91ac1258c457050b8d6e846ded98b')
                               THEN '5b26c34030a7de32033b53894f8da19d850bf116b31208bb5b1195dcec0925db'
                               ELSE f.h END
                     FROM fn f WHERE f.nome = 'painel_inicio'), 'AUSENTE')
  UNION ALL
  SELECT 'painel_inicio: EXECUTE', 'PUBLIC=nao anon=nao authenticated=sim',
         COALESCE((SELECT CASE WHEN NOT f.existe THEN NULL
                               ELSE 'PUBLIC=' || CASE WHEN f.exec_public THEN 'sim' ELSE 'nao' END
                                    || ' anon=' || CASE WHEN f.exec_anon IS NULL THEN 'papel ausente'
                                                        WHEN f.exec_anon THEN 'sim' ELSE 'nao' END
                                    || ' authenticated=' || CASE WHEN f.exec_auth IS NULL THEN 'papel ausente'
                                                                 WHEN f.exec_auth THEN 'sim' ELSE 'nao' END END
                     FROM fn f WHERE f.nome = 'painel_inicio'), 'AUSENTE')
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
