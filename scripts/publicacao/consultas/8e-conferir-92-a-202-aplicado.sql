-- 8e — DEPOIS de aplicar as migrations 20261192..20261202 (ou quando um apply
-- terminou em ESTADO DESCONHECIDO e é preciso saber o que ficou): confere, por
-- OBJETO, que tudo o que elas criam existe e que o corpo vivo de cada uma das
-- 61 funções que elas definem é o corpo FINAL esperado (ou, para duas delas, o
-- da migration sucessora: ver OS DOIS ESTADOS).
-- SÓ LEITURA, um único SELECT, só catálogo: nenhuma linha de cliente.
--
-- Saída: item | esperado | vivo | ok, com as linhas ok = false primeiro.
-- Tudo `true` = a fila inteira 92..202 está no banco. Um `false` isolado depois
-- de um apply interrompido nomeia a função/objeto que ficou de fora; a
-- migration dona dele é a que contém o CREATE desse nome (grep no arquivo).
--
-- Cada md5 final é o corpo (`prosrc`, sem `\r`) que a ÚLTIMA migration da faixa
-- que define a função deixa. 59 deles aparecem literalmente no arquivo da
-- migration (preflight da migration seguinte); os de
-- `registrar_contestacao_no_ledger` e `registrar_estorno_externo_do_mp` vêm do
-- corpo da própria migration. tests/ci_conferir_banco_test.ts recalcula todos a
-- partir dos arquivos desta árvore e tests/banco/impressao-digital-viva.cjs
-- roda esta consulta no PG real, depois de aplicar 92..202, como papel só-leitura.
--
-- OS DOIS ESTADOS (onda I-b, 09/10/2026). Esta consulta é a pré-checagem do
-- backfill do ledger 92-202 e tem de dar positiva numa loja que ainda está no
-- corpo da 20261199 E numa que já recebeu a migration SUCESSORA que redefine
-- uma das 61 depois da 202 — senão ficaria vermelha para sempre depois do
-- apply da sucessora. Hoje são treze funções (treze migrations), cada uma POR SI (função independente:
-- uma loja pode ter só uma delas):
--   * `painel_inicio`          → 20261212000000 (o início conta estoque baixo pela regra da loja)
--                                e, DEPOIS dela, 20261228000000 (o início compara até a mesma hora)
--                                e, DEPOIS dela, 20261390000000 (o lucro do início conta o mês inteiro)
--                                e, DEPOIS dela, 20261398000000 (o início compara o mês anterior até a mesma hora)
--                                e, DEPOIS dela, 20261399300000 (o estorno em andamento não é conta vencida)
--                                e, DEPOIS dela, 20261402000000 (o Início mostra o dinheiro a devolver e a margem do Financeiro)
--                                e, DEPOIS dela, 20261688000000 (o Início desconta o que pode já ter saído);
--   * `get_admin_analytics_v2` → 20261214000000 (o lucro do estoque só conta produto com custo)
--                                e, DEPOIS dela, 20261234000000 (o lucro só conta produto com custo)
--                                e, DEPOIS dela, 20261242000000 (o lucro usa o custo do dia da venda)
--                                e, DEPOIS dela, 20261399970000 (o ranking de lucro desconta a devolucao e o estorno)
--                                e, DEPOIS dela, 20261399994000 (o item "Nao veio" fica com a cliente no ranking de lucro)
--                                e, DEPOIS dela, 20261399995000 (o lucro do ranking casa com o Financeiro, pedido a pedido)
--                                e, DEPOIS dela, 20261659000000 (o vale-troca nao e dinheiro no ranking de lucro)
--                                e, DEPOIS dela, 20261662000000 (o frete de ida so sai do lucro quando foi devolvido);
--   * `fin_dre`                → 20261242000000 (a DRE usa o custo do dia da venda; parte do corpo da 99);
--                                e, DEPOIS dela, 20261382000000 (o resultado mostra tarifa, juro e quebra como despesa)
--                                e, DEPOIS dela, 20261399600000 (o resultado credita o custo da devolucao de outro mes);
--   * `fin_resumo`            → 20261399300000 (o estorno em andamento não é conta vencida: sai de a_pagar.vencido; parte do corpo da 99)
--                                e, DEPOIS dela, 20261399985000 (o gráfico do Financeiro soma só as contas ativas: serie[].variacao_saldo);
--   * `crm_visao`              → 20261227000000 (o CRM compara o que é comparável)
--                                e, DEPOIS dela, 20261232000000 (a grade do CRM mede a recência do mesmo instante da lista)
--                                e, DEPOIS dela, 20261691000000 (a taxa de devolução não conta o cancelado antes do envio);
--   * `get_admin_customers_paged` → 20261230000000 (a busca de clientes acha pelo número do WhatsApp)
--                                e, DEPOIS dela, 20261392000000 (a lista de clientes não repete ninguém entre as páginas)
--                                e, DEPOIS dela, 20261399993000 (a lista toma UM endereço principal por cliente: o pedido não conta em dobro)
--                                e, DEPOIS dela, 20261403000000 (a lista soma o balcão do mesmo WhatsApp, como o CRM);
--   * `get_admin_user_detail`   → 20261403000000 (a ficha ganha o campo balcao_mesmo_whatsapp; o total comprado é o mesmo do CRM);
--   * `get_admin_orders_paged`  → 20261387000000 (a busca de pedido pelo número não vira busca de telefone)
--                                e, DEPOIS dela, 20261399900000 (a busca de Pedidos acha o telefone colado com o +55)
--                                e, DEPOIS dela, 20261399980000 (as listas do painel desempatam por id);
--   * `admin_devolucoes_listar` → 20261395000000 (a busca de devolução acha o número do pedido; ramo novo no filtro)
--                                e, DEPOIS dela, 20261399910000 (a busca de devolução ignora o acento);
--   * `admin_devolucao_concluir` → ..., 20261343000000 e, DEPOIS dela, 20261395200000 (a conclusão da devolução tranca o estoque na mesma ordem da compra)
--                                e, DEPOIS dela, 20261642000000 (a peça que volta sem tamanho espera a lojista)
--                                e, DEPOIS dela, 20261653000000 (a peça da variação desligada espera a lojista)
--                                e, DEPOIS dela, 20261657000000 (o produto todo desligado não volta à venda)
--                                e, DEPOIS dela, 20261659000000 (a peça de produto excluído fica fora do estoque);
--   * `crm_clientes`           → 20261231000000 (a busca do CRM ignora acento)
--                                e, DEPOIS dela, 20261392100000 (a busca do CRM acha o número com o +55);
--   * `registrar_venda_presencial` → 20261235000000 (a venda repetida do balcão devolve a venda feita)
--                                e, DEPOIS dela, 20261249000000 (o motivo do desconto fica na nota privada);
--   * `upsert_store_config`    → 20261239000000 (a loja declara razão social, CNPJ/CPF e e-mail de atendimento)
--                                e, DEPOIS dela, 20261244000000, 20261310000000, 20261643000000 (as listas dos ajustes
--                                não somem entre aparelhos: confere a lista vista) e 20261652000000 (a loja nova confirma
--                                a entrega e o pagamento);
--   * `salvar_politica_de_devolucao` → 20261643000000 (as listas dos ajustes não somem entre aparelhos: confere a lista vista);
--   * `fin_lancamento_salvar`  → 20261246000000 (o lançamento repetido não duplica)
--                                e, DEPOIS dela, 20261654000000 (o caixa pertence ao dia em que abriu)
--                                e 20261663000000 (a despesa não entra no caixa fechado: trava a sessão na leitura);
--   * `fin_lancamento_baixar`  → 20261654000000 (o caixa pertence ao dia em que abriu: a baixa do dia da abertura entra na gaveta)
--                                e, DEPOIS dela, 20261663000000 (a despesa não entra no caixa fechado: trava a sessão na leitura);
--   * `fin_conta_salvar`       → 20261399930000 (o caixa e a conta recusam valor que não é número)
--                                e, DEPOIS dela, 20261660000000 (o caixa de ontem aberto não some do saldo);
--   * `fin_lancamento_cancelar` → 20261660000000 (o caixa de ontem aberto não some do saldo: trava a sessão antes de conferir);
--   * `pedido__saldo_a_estornar`, `solicitar_estorno`, `admin_devolucao_concluir` e
--     `autorizar_post_do_estorno` → 20261241000000 (o reembolso em dúvida prende o saldo). Estes quatro
--     NÃO são corpos da 99 (são da 98, da 97 e da 96): o `final` de cada um é o da última de 92..202
--     que o define, e a cadeia parte dele.
--   * `registrar_pagamento_recebido` → 20261243000000 (desfazer o recebimento recusa pedido com devolução).
--     Também NÃO é corpo da 99 (é da 97): o `final` é o da 97 e a cadeia parte dele.
--   * `registrar_estorno_manual` → 20261686000000 (a devolução por fora avisa a cliente: só marca a transação).
--     Também é da 97: o `final` é o da 97 e a cadeia parte dele.
--   * `get_segmented_push_targets` e `get_segmented_push_count` → 20261693000000 (o aviso em massa não conta a equipe da loja).
-- CADEIA (decidido em 14/10/2026, quando `painel_inicio` ganhou a SEGUNDA sucessora, e repetida quando
-- `get_admin_analytics_v2` e `crm_visao` ganharam a delas, a 20261234000000 e a 20261232000000): o CTE
-- `sucessoras` guarda TODOS os corpos intermediários e o final de cada função (várias linhas por
-- função, uma por migration), nunca só o último — uma loja parada no intermediário (a 12, antes da
-- 28) continua POSITIVA, e o backfill 92-202 dela não fica bloqueado. A próxima migration que
-- redefinir uma das 61 ACRESCENTA a sua linha (sem trocar as anteriores) e atualiza o teste.
-- Para essas funções a linha "corpo final <fn>" aceita o md5 da 20261199 (o do
-- `final`, que é o `esperado`) OU o md5 de QUALQUER sucessora DA PRÓPRIA função (CTE
-- `sucessoras`); aceito, o `vivo` mostra o `esperado`. O rollback-manual de cada
-- sucessora devolve o corpo da anterior na cadeia (o da 99 para a primeira), que segue aceito. Nada mais foi afrouxado:
-- corpo estranho (vivo = o md5 dele), função AUSENTE e sobrecarga múltipla
-- (vivo = os md5 separados por vírgula) reprovam igual, e as outras 54 seguem
-- exatas. tests/ci_conferir_banco_test.ts confere os hashes aceitos contra os
-- arquivos (sucessoras = as migrations depois da 202 que redefinem uma das 61,
-- com o md5 do corpo; o preflight delas e o rollback-manual citam os dois) e
-- tests/banco/portao-8e-aceita-sucessoras-viva.cjs roda esta consulta no PG
-- real nos estados 99, painel parado na 12, só uma sucessora (inclusive só a 30 ou só a 31) e árvore inteira, com os negativos.
--
-- Não confere ACL (GRANT/REVOKE) nem a política inteira — isso é o que o
-- pós-voo de cada migration já afirma dentro da transação; aqui é só "o objeto
-- existe e o corpo é o esperado".
WITH corpos AS (
  SELECT p.proname,
         string_agg(md5(replace(p.prosrc, E'\r', '')), ',' ORDER BY md5(replace(p.prosrc, E'\r', ''))) AS h
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public'
   GROUP BY p.proname
), final(fn, h) AS (VALUES
    ('admin_devolucao_concluir', '26080db4aeb82bdfb9fcd0c6f7169ebb'),
    ('admin_devolucao_decidir', '9cd24a3818b1fea1b4d182bf4b2b52b0'),
    ('admin_devolucao_liberar_vinculo_reverso', '8314060e4e11eeab71d077fd76e0398f'),
    ('admin_devolucao_reemitir_reembolso', '422cfaa8c53cefc1913b9e082442631d'),
    ('admin_devolucao_registrar', 'f59a9f01811512329c425295ea171e76'),
    ('admin_devolucao_reprovar', '16f223b54591e6ee24eeb6e28c8c264c'),
    ('admin_devolucoes_listar', '5a632e0a239104598dcdc4eb323c09b1'),
    ('autorizar_post_do_estorno', 'e128f7ad54ebc82c97b97af4aa7baa08'),
    ('cancelar_pedido_com_cobranca', 'e924c8fd33bb87e86a4a3fbd4fefde4e'),
    ('confirmar_pagamento', 'dc5632ca36019058225cdb520687c74a'),
    ('confirmar_retorno_do_produto', '803245a0850dccfa6bf3814434023da9'),
    ('crm_clientes', 'd5823a661555bcee3813ab32aeee9117'),
    ('crm_visao', '7f6ec1bc0fa9f40591c0b577201b7c36'),
    ('devolucao_detalhe', '6897a45df3e5d29256f85611ea3ca91f'),
    ('devolucao_elegibilidade', '0bdb635f4f04e8edb894b70da58282e7'),
    ('devolucoes_do_pedido', 'ab157c125b4f4a73f523a12b3c967a56'),
    ('ensure_role_protection', '44d677c3fa562318668122aad65fe0df'),
    ('fin_caixa_abrir', '46793029f342662859e0bf6205566119'),
    ('fin_caixa_atual', 'dd00ea41f415a20bc594659eb2aef08f'),
    ('fin_caixa_fechar', '69a9dd8988cdc05392f500deb64f349f'),
    ('fin_caixa_historico', '2bd23adcaa5d30b52172ad33ad3137cd'),
    ('fin_caixa_movimentar', 'd7e8dfeec40f89dff51f4cb3ccf14b9a'),
    ('fin_categoria_salvar', 'ec6da50db8e67dd3895aed7bbb8a0cb6'),
    ('fin_categorias_listar', '4cf0145c5b73d781cd2006881e638513'),
    ('fin_conta_salvar', '2f9b720cb3804edba4879595b0d6fe1d'),
    ('fin_contas_listar', 'c4b5434e8b99879cfb95b2b94d6b2695'),
    ('fin_dre', 'e58ac49d3881a459b929064a3acb470a'),
    ('fin_extrato', '46f4763de4295da1fa9113910e188d6e'),
    ('fin_lancamento_baixar', 'e59bc12ea20182da4209a257df0be8c1'),
    ('fin_lancamento_cancelar', 'a0b036d6d16d323dc806732b85b8b1cf'),
    ('fin_lancamento_salvar', '559a13a9d69e02e5048623685cd07514'),
    ('fin_previstos', 'b8b28d76b42d8f53cf38cdf13997016f'),
    ('fin_resumo', '410668ed931d89e0a16a568b35df7973'),
    ('get_admin_analytics_v2', '6abc7e44b0aae3b2e542e87daf055451'),
    ('get_admin_customers_paged', '3c4a0fc4ca6f5d1c9a017a38bff2ec49'),
    ('get_admin_orders_cancelados_recentes', '99a9e4cb232aef020bf297ddcd1901f0'),
    ('get_admin_orders_paged', '5861dbbe0e9c007a4196f5308c17d763'),
    ('get_admin_user_detail', '4dec3f232e1905ad62688b8bcd098b2a'),
    ('get_category_analytics', '9202ebd1aae8cc95e431fd3eb9bc7eb3'),
    ('get_coupon_stats', 'ca4d7e6a2b7fc7b1caef9c4deca4bc9b'),
    ('get_retention_rate', '9692f411bf837541049308fa1d9da4e9'),
    ('get_segmented_push_count', 'e5f6b76afd6ec75df32f168d9942e209'),
    ('get_segmented_push_targets', '404f93b98fdc97b3dde45ac30fa799eb'),
    ('handle_profile_role_sync_to_auth', 'e63371757c43ef2619dd613af4635ad3'),
    ('is_admin_atual', '519842163e48cc377ac1337ffb9db936'),
    ('painel_inicio', 'ebcafff0ad5efbb70391a2cc93a14247'),
    ('pedido__mudar_status', '4623b27a07468553d6ac00a888e04db4'),
    ('pedido__saldo_a_estornar', '9579d2b56b57cf948659936a928dd7dc'),
    ('prevent_role_change', '92ff3224c34e3367cdf892579e8176f0'),
    ('registrar_contestacao_no_ledger', '946d4a9af0b47825bf7b2fc8472b232c'),
    ('registrar_estorno_externo_do_mp', 'ce8d4089aa20c71c7dc9ffb1566e6dac'),
    ('registrar_estorno_manual', '6901cdc521dfae408836a150a5752ad0'),
    ('registrar_pagamento_recebido', '6584d62da7815a913b1e0cb86c108b0f'),
    ('registrar_venda_presencial', '6a421904a7c99a0e17ca58f2f891c71d'),
    ('rls_admin_atual', 'ccb7a56e835b8181795fffb7bee97305'),
    ('salvar_config_pagamento_cartao', 'd957529f1cc67bd5e6005ed4bd0614b4'),
    ('salvar_politica_de_devolucao', '043f816330a66b290fd04d272a4ee934'),
    ('save_store_identity', 'b3c3b0aa2cb8cb8aadcdc5f3906d7cde'),
    ('solicitar_estorno', '069c3d12a470cc4708099d909c57ca02'),
    ('update_order_status_atomic', 'c8df4feb3f53b90922a6c8398371e394'),
    ('upsert_store_config', '9c56a9c6953e1d774a1ee97d5d8a7e16')
), sucessoras(fn, h, versao) AS (VALUES
    ('pedido__mudar_status', 'fea4db42491c2e229a5ac8ee9484d909', '20261405600000'),
    ('pedido__mudar_status', '1c44358ad6c8d68b643a42b2ccdb6e96', '20261405700000'),
    ('get_admin_orders_paged', 'f06b1bc03cf7bcf1fbb9d7b2f7ff4fe6', '20261387000000'),
    ('get_admin_orders_paged', 'bf08545275eaa451a65e15feceb0ed8d', '20261399900000'),
    ('get_admin_orders_paged', 'b404a8397a6490c86fb192d85fd5b6c9', '20261399980000'),
    ('get_admin_orders_paged', 'bfef98c2eeeaf9014d92d3e4cd97764d', '20261410000000'),
    ('get_admin_orders_paged', 'fd18e1ac8141196bebf8caffb2c68a38', '20261710000000'),
    ('admin_devolucoes_listar', '989a6c6151eb35efc7c834c6cce20f01', '20261395000000'),
    ('admin_devolucoes_listar', '82d381944fb7b3337e7272a258b65260', '20261399910000'),
    ('get_admin_orders_cancelados_recentes', '9567454f17698f3f0624cca0b06458cd', '20261380000000'),
    ('get_admin_orders_cancelados_recentes', '80ec13f92e224b21d5308a063e88fb6e', '20261399980000'),
    ('fin_caixa_abrir', '28ab512e291378a01d110e298af7a402', '20261370000000'),
    ('fin_caixa_abrir', '367d298dcc78bc2829fc4e0048005a0c', '20261399930000'),
    ('fin_conta_salvar', '1dc6cfdb075e3a1a0882398e1220d0f1', '20261399930000'),
    ('fin_conta_salvar', 'd29894a41940ec4f5bc55ca2b103b69a', '20261660000000'),
    ('fin_lancamento_cancelar', 'ee75614cd65e5a7339045320e8a855c3', '20261660000000'),
    ('painel_inicio', 'f11d22d076c59ab54d1beb280954dd15', '20261212000000'),
    ('get_admin_analytics_v2', '0a5f8c75bbeeda3777a6a7326a0e281c', '20261214000000'),
    ('crm_visao', 'c33073503fccc6caa5f1085265501eae', '20261227000000'),
    ('painel_inicio', 'ad5620273997ba9266f240f272bf399b', '20261228000000'),
    ('painel_inicio', 'b4aa318b777824bd49aab4175d9133f8', '20261390000000'),
    ('painel_inicio', '01d29aedf98b7f95851c1a1001b5c7ca', '20261398000000'),
    ('painel_inicio', '8d58e15e7410afe0d254f37f38251df4', '20261399300000'),
    ('painel_inicio', 'b4c3665bd806ae8fe8960e5f6d9dde29', '20261402000000'),
    ('painel_inicio', 'e48683f152d1e166a0bc34e258131e04', '20261688000000'),
    ('get_segmented_push_targets', 'fe7d2420b79c03c2ee67bcd80cb6bd09', '20261693000000'),
    ('get_segmented_push_count', 'd2c2b6da8d3e760119ee59fc3b4a2b0b', '20261693000000'),
    ('fin_resumo', 'a10e7f301eaf6b3edfac50bc87ff74bc', '20261399300000'),
    ('fin_resumo', '9e711b03cc63f610461915b850f2eb70', '20261399985000'),
    ('get_admin_customers_paged', 'd6c092c3e0d8069891af795147d65e9e', '20261230000000'),
    ('crm_clientes', '9c4268178a50729b5f7b256b77882585', '20261231000000'),
    ('get_admin_customers_paged', '1c71829d75e3d8f17bf7fb01019c05ec', '20261392000000'),
    ('get_admin_customers_paged', '35212d373895b2a9ede613198fc4c794', '20261399993000'),
    ('get_admin_customers_paged', '309bbd903420f146423c7cf0512b91b3', '20261403000000'),
    ('get_admin_user_detail', 'e7977d4d60b6114bb8247097b8ae3d4b', '20261403000000'),
    ('get_admin_customers_paged', 'bdac47c59600f44cf59ac6c74e44a55e', '20261412000000'),
    ('get_admin_user_detail', '169d114f0fac4786b3ed5d4ff8385b4d', '20261412000000'),
    ('crm_clientes', '39a2a6de59041e09b6f1e466a6782dca', '20261392100000'),
    ('crm_visao', '0dfda3ea5129c6f8aabfcf0052fd2936', '20261232000000'),
    ('crm_visao', '03f22ccab2125d9618948f3a7b0dff51', '20261691000000'),
    ('crm_visao', '7aaafe7aa1ebbba4ae80e7af2c0cfb76', '20261712000000'),
    ('get_admin_analytics_v2', '05eac70f6bd4360c1f71fd373747ad0e', '20261234000000'),
    ('registrar_venda_presencial', '996caf02505ac16a8bded73bcf8900aa', '20261235000000'),
    ('registrar_venda_presencial', '796e0aaeb00b6f5133a54ce12f2df396', '20261249000000'),
    ('registrar_venda_presencial', '79b779b98a5d6f6205a31309d5593eb9', '20261280000000'),
    ('upsert_store_config', 'b562669936df1cda31d4bdd4d075bff3', '20261239000000'),
    ('upsert_store_config', 'aa4ed730ac6ad3d3c2644b4285ff39a9', '20261310000000'),
    ('upsert_store_config', '2f772ffd1370359ba6c64540b71c35b2', '20261643000000'),
    ('upsert_store_config', '3c62896ca905200f1a931ac6ccfed297', '20261652000000'),
    ('salvar_politica_de_devolucao', '976f05a67ca929ace608a62391588bcd', '20261643000000'),
    ('pedido__saldo_a_estornar', '99741b4cdbf1e8d8340f80440e6da094', '20261241000000'),
    ('solicitar_estorno', '840de50f44958fe43b55f5222691df9b', '20261241000000'),
    ('admin_devolucao_concluir', 'ebb901efff59a53082836a13e053cd1a', '20261241000000'),
    ('admin_devolucao_concluir', 'ea651d52157521c0fe7ffccc948b4b1a', '20261343000000'),
    ('admin_devolucao_concluir', 'a152c8dcd7cf6d1e05e5aff128d6c45e', '20261395200000'),
    ('admin_devolucao_concluir', '1a548896acb8248f1b1771d765c92fcb', '20261642000000'),
    ('admin_devolucao_concluir', 'd146dc7aefb07a0bf580ed7265d9453e', '20261653000000'),
    ('admin_devolucao_concluir', 'b55bf2488a1d5165afddaa4d103d3e18', '20261657000000'),
    ('admin_devolucao_concluir', '9ec7a021b965b7abdc77bc4b2b900c35', '20261659000000'),
    ('admin_devolucao_concluir', 'e375104ef378c7271050b3626086215f', '20261683000000'),
    ('autorizar_post_do_estorno', 'c73e48294c08f34240abc3843aa7d1f1', '20261241000000'),
    ('get_admin_analytics_v2', 'dceb62881ebf8fa404ba3ac295041691', '20261242000000'),
    ('get_admin_analytics_v2', 'ab25e738a3101cccbb0c09450b660ee0', '20261245000000'),
    ('get_admin_analytics_v2', '5746d8a1df216ca4a5569901c45a2a07', '20261250000000'),
    ('get_admin_analytics_v2', '060c9ab5b1505dc375b41e4436e9d3a8', '20261251000000'),
    ('get_admin_analytics_v2', '0ea0841208f326971e4f92241929e088', '20261399970000'),
    ('get_admin_analytics_v2', 'de8648a7783c12f1be7abd7986c8a2fc', '20261399994000'),
    ('get_admin_analytics_v2', '4f8fb94f6cb0018e10d0ef71541f1cbf', '20261399995000'),
    ('get_admin_analytics_v2', '1624212a7096b6f49a80370b30191a15', '20261659000000'),
    ('get_admin_analytics_v2', 'b6cb9b487fdc4b603ce9313b46184897', '20261662000000'),
    ('get_admin_analytics_v2', 'f15c05d4a4009eb7115e66880bfb97aa', '20261678000000'),
    ('get_admin_analytics_v2', '9627425f2817d46914f5e74d1fdb0a4f', '20261683000000'),
    ('get_admin_analytics_v2', '81e6e0845cef1b706a005a2296babc25', '20261712000000'),
    ('get_category_analytics', 'd7e1e413ac805f598d8657992f43c706', '20261409000000'),
    ('get_category_analytics', 'a332d6b7c4ab58425c60343883d873d6', '20261620000000'),
    ('get_category_analytics', '5dc6dc21398fa35958d1e663e7acbcf7', '20261706000000'),
    ('get_category_analytics', '4c0e86661d91df7a36d1c91c58eb96bd', '20261712000000'),
    ('fin_dre', 'afc3e13805ce37819cfdcd094043087c', '20261242000000'),
    ('fin_dre', '2d191bc8120a9b188c04eeaaa0263110', '20261382000000'),
    ('fin_dre', 'eafc6a2c4663e33f5459791c6601b848', '20261399600000'),
    ('fin_dre', 'a27c9649621b3ac1502f458576120259', '20261405900000'),
    ('fin_dre', 'a104bfab477480c3d2fd5bf94e70d550', '20261675000000'),
    ('fin_dre', 'd450c4da8b767f39d5204f6dfe9e8345', '20261683000000'),
    ('fin_dre', '66302bf72340d1b309b70bc35400cbc3', '20261690000000'),
    ('registrar_estorno_externo_do_mp', '8c63b7c4cf53b737b7abd9bd5e39f602', '20261675000000'),
    ('registrar_estorno_manual', '1f31f65a725c789fe55185c8081b6a0b', '20261686000000'),
    ('registrar_pagamento_recebido', '88270bb1e228c90be73acca03a3cee4e', '20261243000000'),
    ('registrar_pagamento_recebido', '88d1d64e41c646549b541683008c7439', '20261713000000'),
    ('upsert_store_config', '391e8e1064400df5aea579f3472b203c', '20261244000000'),
    ('fin_lancamento_salvar', '1356dbfc037a9202ef163ba598854891', '20261246000000'),
    ('fin_lancamento_salvar', '3e31817ce1d13bb091ce2d0871cbd718', '20261654000000'),
    ('fin_lancamento_baixar', '7d1204cdf214a290cfdb378482795f1b', '20261654000000'),
    ('fin_lancamento_salvar', '729fc6e3e4a643459df835d214fa082e', '20261663000000'),
    ('fin_lancamento_baixar', '0abf8da5b460d8b8236ffb5ffc111524', '20261663000000'),
    ('devolucao_elegibilidade', 'bedd211bba45261dfbf962241ca3c9dd', '20261399992000'),
    ('devolucao_elegibilidade', '4776618e9ccd401f7c7eb9518ceaa62d', '20261658000000'),
    ('devolucao_elegibilidade', '154e45f91a2fd4ff703da67aef7ecc69', '20261676000000'),
    ('devolucao_detalhe', 'a439e320641d553e3a21883c6606c6f2', '20261399992000'),
    ('devolucao_detalhe', 'b4eb7a928f8a6ff04c34e93f4f56188c', '20261404000000')), colunas(tabela, coluna) AS (VALUES
    ('order_refunds', 'mp_chargeback_id'),
    ('order_refunds', 'mp_chargeback_case_id'),
    ('order_refunds', 'mp_chargeback_valor_do_caso'),
    ('order_refunds', 'post_autorizado_em'),
    ('order_refunds', 'criada_sob_autorizacao')
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', '>0',
         CASE WHEN (SELECT count(*) FROM corpos) > 0 THEN '>0' ELSE '0' END
  UNION ALL
  SELECT 'corpo final ' || f.fn, f.h,
         CASE WHEN c.h IS NULL THEN 'AUSENTE'
              WHEN c.h = f.h OR c.h IN (SELECT s.h FROM sucessoras s WHERE s.fn = f.fn) THEN f.h
              ELSE c.h END
    FROM final f LEFT JOIN corpos c ON c.proname = f.fn
  UNION ALL
  SELECT 'coluna ' || k.tabela || '.' || k.coluna || ' existe', 'EXISTE',
         CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a
                            WHERE a.attrelid = to_regclass('public.' || k.tabela)
                              AND a.attname = k.coluna AND a.attnum > 0 AND NOT a.attisdropped)
              THEN 'EXISTE' ELSE 'AUSENTE' END
    FROM colunas k
  UNION ALL
  SELECT 'tabela contestacoes_decisao_final existe', 'EXISTE',
         CASE WHEN to_regclass('public.contestacoes_decisao_final') IS NOT NULL THEN 'EXISTE' ELSE 'AUSENTE' END
  UNION ALL
  SELECT 'indice ' || i.nome || ' existe', 'EXISTE',
         CASE WHEN to_regclass('public.' || i.nome) IS NOT NULL THEN 'EXISTE' ELSE 'AUSENTE' END
    FROM (VALUES ('uq_order_refunds_pedido_refund_mp'), ('uq_order_refunds_pedido_contestacao')) AS i(nome)
  UNION ALL
  SELECT 'politica ' || pl.tabela || '.' || pl.nome || ' existe', 'EXISTE',
         CASE WHEN EXISTS (SELECT 1 FROM pg_policies pp
                            WHERE pp.schemaname = 'public' AND pp.tablename = pl.tabela AND pp.policyname = pl.nome)
              THEN 'EXISTE' ELSE 'AUSENTE' END
    FROM (VALUES ('marketplace_order_items', 'order_items_select_policy'),
                 ('marketplace_order_history', 'order_history_select_policy')) AS pl(tabela, nome)
  UNION ALL
  SELECT 'politicas de public que citam rls_admin_atual', '>0',
         CASE WHEN (SELECT count(*) FROM pg_policies pp
                     WHERE pp.schemaname = 'public'
                       AND (COALESCE(pp.qual, '') LIKE '%rls_admin_atual%' OR COALESCE(pp.with_check, '') LIKE '%rls_admin_atual%')) > 0
              THEN '>0' ELSE '0' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok
  FROM itens
 ORDER BY ok, item;
