"use strict";

/**
 * As SUCESSORAS da 20261199000000_portas_do_painel_exigem_admin_atual.sql: as
 * migrations posteriores que redefinem um dos 42 corpos que a 99 deixa.
 *
 * POR QUE ISTO EXISTE: as provas que fixam os corpos da 99 (admin-atual-portas-
 * viva, admin-atual-viva, pagamentos-rpc-viva) medem o estado "99 no ar" — o
 * hash de cada corpo, reaplicar a 99, o rollback dela. O rollback-manual da 99
 * RECUSA (B1_BASELINE_DIVERGENT, rollback-manual-20261199000000…:93) enquanto
 * uma redefinição posterior estiver no ar, e é o comportamento CERTO. Então,
 * antes de medir a 99 isolada, a prova desfaz as sucessoras — cada uma pelo
 * próprio rollback-manual, na ordem INVERSA da aplicação, e só se o corpo
 * "desta" dela estiver no ar.
 *
 * A LISTA É FECHADA E VIGIADA: `conferirLista()` varre supabase/migrations e
 * falha se uma migration mais nova que a 99 redefinir um dos 42 sem estar
 * aqui (a próxima sucessora entra sozinha na falha, não no silêncio).
 *
 * Os hashes vêm do PREFLIGHT de cada sucessora — `('public.f(...)', 'vigente',
 * 'desta')`; a prova de texto de cada uma amarra os dois ao md5 real.
 */

/* eslint-disable security/detect-non-literal-fs-filename --
 * Os caminhos são montados de literais deste arquivo (a pasta de migrations do
 * repositório e os nomes da lista), nunca de entrada de rede nem de terceiro. */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const {
  desfazerADevolucaoSemDonoNaTransacao,
  reaplicarADevolucaoSemDonoNaTransacao,
} = require("./a-devolucao-aguenta-nao-ter-dono-posterior.cjs");

const DESFEITO_SEM_DONO = new WeakMap();

const DIR_MIGRATIONS = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
);
const NOME_99 = "20261199000000_portas_do_painel_exigem_admin_atual.sql";

// Na ordem de APLICAÇÃO (a de nome de arquivo).
const NOMES = [
  "20261212000000_o_inicio_conta_estoque_baixo_pela_regra_da_loja.sql",
  "20261214000000_o_lucro_do_estoque_so_conta_produto_com_custo.sql",
  // Os números do painel (14/10/2026): crm_visao sucede o corpo da 99; painel_inicio
  // sucede o da 20261212 (a CADEIA 99 → 12 → 28: o `hashVigente` da 28 é o `hashDesta`
  // da 12, e desfazer em ordem inversa devolve cada corpo ao anterior).
  "20261227000000_o_crm_compara_o_que_e_comparavel.sql",
  "20261228000000_o_inicio_compara_ate_a_mesma_hora.sql",
  // A busca de clientes (14/10/2026): get_admin_customers_paged (por número do WhatsApp) e
  // crm_clientes (sem acento) sucedem, cada uma, o corpo da 99.
  "20261230000000_a_busca_de_clientes_acha_pelo_numero_do_whatsapp.sql",
  "20261231000000_a_busca_do_crm_ignora_acento.sql",
  // A grade do CRM (14/10/2026): crm_visao ganha a SEGUNDA sucessora (a CADEIA 99 → 27 → 32: o
  // `hashVigente` da 32 é o `hashDesta` da 27; desfazer em ordem inversa devolve cada corpo ao anterior).
  "20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql",
  // O lucro só conta produto com custo (14/10/2026): get_admin_analytics_v2 sucede o corpo da 14
  // (a CADEIA 99 → 14 → 34: o `hashVigente` da 34 é o `hashDesta` da 14; desfazer em ordem inversa
  // devolve cada corpo ao anterior).
  "20261234000000_o_lucro_so_conta_produto_com_custo.sql",
  // A venda repetida do balcão (14/10/2026): registrar_venda_presencial sucede o corpo da 99 (trava consultiva
  // pela chave de idempotência antes de conferir a chave).
  "20261235000000_a_venda_repetida_do_balcao_devolve_a_venda_feita.sql",
  // A identidade legal da loja (14/10/2026): upsert_store_config passa a gravar razão social, documento e e-mail
  // de atendimento; sucede o corpo da 99 (hashVigente = o `hashDesta` da 99 para essa função).
  "20261239000000_a_loja_declara_quem_e_na_nota_e_como_falar_com_ela.sql",
  // O lucro usa o custo do dia da venda (15/10/2026): DUAS funções numa migration só (a tabela do custo do dia, o
  // gatilho e os dois corpos caem juntos ou não caem): get_admin_analytics_v2 sucede o corpo da 34 (a CADEIA
  // 99 → 14 → 34 → 42) e fin_dre sucede o corpo da 99 (99 → 42). Uma entrada por função, o mesmo rollback.
  "20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql",
  // Como a loja entrega na cidade dela (15/10/2026): TRES funcoes numa migration so (v23, v24 e upsert_store_config).
  // So o upsert e um dos 42 da 99 (a CADEIA 99 -> 39 -> 44: o `hashVigente` da 44 e o `hashDesta` da 39); v23 e v24 entram
  // porque o rollback desfaz as tres de uma vez e a conferencia "devolveu o corpo anterior" vale para cada uma.
  "20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql",
  // A 45 sucede o analytics da 42: desfazer primeiro, sem afrouxar hash de ancestral.
  "20261245000000_o_lucro_desconta_o_cupom_do_pedido.sql",
  // A 246 sucede fin_lancamento_salvar da 99; rollback preserva a tabela privada.
  "20261246000000_o_lancamento_repetido_nao_duplica.sql",
  // O motivo privado sucede a 235: cadeia 99 -> 235 -> 249, sem perder a trava consultiva.
  "20261249000000_o_motivo_do_desconto_do_balcao_nao_chega_a_cliente.sql",
  "20261250000000_o_faturamento_potencial_conta_todo_o_estoque.sql",
  "20261251000000_o_lucro_do_estoque_usa_o_preco_da_variante.sql",
  "20261280000000_o_balcao_registra_so_o_total_conferido.sql",
  "20261310000000_estilo_do_card_de_frete.sql",
  // A compra online trava o preco e espera a mesma chave (21/10/2026): DUAS funcoes numa migration so (v23 e v24), em cima
  // dos corpos da 244. Nenhuma e' um dos 42 da 99, mas o rollback da 244 recusa com o corpo novo no ar: ela entra aqui
  // para cair ANTES dela (a CADEIA 229/236 -> 244 -> 350: o `hashVigente` da 350 e o `hashDesta` da 244).
  "20261350000000_a_compra_online_trava_o_preco_e_espera_a_mesma_chave.sql",
  // F1: fin_caixa_abrir aceita somente a conta que recebe vendas; desfazer antes de medir a 99.
  "20261370000000_o_caixa_abre_so_na_conta_da_loja.sql",
  // O aviso de cancelados antigos: get_admin_orders_cancelados_recentes sucede o corpo da 99 (so o bloco do fora_da_janela muda).
  "20261380000000_o_aviso_de_cancelados_antigos_conta_so_pendencia_real.sql",
  // O resultado mostra tarifa, juro e quebra como despesa: fin_dre sucede o corpo da 42 (a CADEIA 99 -> 42 -> 382: o
  // `hashVigente` da 382 e o `hashDesta` da 42; desfazer em ordem inversa devolve cada corpo ao anterior).
  "20261382000000_o_resultado_mostra_tarifa_juro_e_quebra_como_despesa.sql",
  // O pedido pago pelo app exige conta: create_marketplace_order_v24 sucede o corpo da 350 (a CADEIA 229/236 -> 244 -> 350 -> 384: o
  // `hashVigente` da 384 e o `hashDesta` da 350). Nao e um dos 42 da 99, mas o rollback da 350 recusa com o corpo novo no ar: ela cai antes.
  "20261384000000_o_pedido_pelo_app_exige_conta_e_nao_prende_estoque_de_visitante.sql",
  // A busca de pedido pelo numero: get_admin_orders_paged sucede o corpo da 99 (so a regra do telefone e o ORDER BY mudam).
  "20261387000000_a_busca_de_pedido_pelo_numero_nao_vira_busca_de_telefone.sql",
  // O lucro do Inicio conta o mes inteiro: painel_inicio sucede o corpo da 228 (a CADEIA 99 -> 12 -> 28 -> 390: o `hashVigente` da 390 e o
  // `hashDesta` da 228; desfazer em ordem inversa devolve cada corpo ao anterior). O rollback da 228 recusa com o corpo novo no ar: ela cai antes.
  "20261390000000_o_lucro_do_inicio_conta_o_mes_inteiro.sql",
  // A lista de clientes nao repete ninguem entre as paginas: get_admin_customers_paged sucede o corpo da 230 (a CADEIA 99 -> 230 -> 392: o
  // `hashVigente` da 392 e o `hashDesta` da 230). O rollback da 230 recusa com o corpo novo no ar: ela cai antes.
  "20261392000000_a_lista_de_clientes_nao_repete_nem_esconde_ninguem_entre_as_paginas.sql",
  // A busca do CRM acha o numero com o +55: crm_clientes sucede o corpo da 231 (a CADEIA 99 -> 231 -> 3921: o `hashVigente` da 3921 e o
  // `hashDesta` da 231). O rollback da 231 recusa com o corpo novo no ar: ela cai antes.
  "20261392100000_a_busca_do_crm_acha_o_numero_com_mais_55.sql",
  // O pedido de visitante na entrega tem freio: create_marketplace_order_v23 e v24 sucedem os corpos da 350 e da 384 (a CADEIA 229/236 ->
  // 244 -> 350 -> 384 -> 394: o `hashVigente` da 394 e o `hashDesta` da 350 na v23 e da 384 na v24). Nao sao dos 42 da 99, mas o rollback da
  // 384 e o da 350 recusam com o corpo novo no ar: ela cai antes. O preflight dela traz o NOME antes da assinatura (quatro colunas).
  "20261394000000_o_pedido_de_visitante_na_entrega_tem_freio.sql",
  // A v23 recusa o pagamento pelo app: create_marketplace_order_v23 sucede o corpo da 394000 (a CADEIA 350 -> 394 -> 394200: o `hashVigente` da
  // 394200 e o `hashDesta` da 394000 na v23). O rollback da 394000 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261394200000_a_v23_recusa_o_pagamento_pelo_app.sql",
  // A busca de devolucao acha o numero do pedido: admin_devolucoes_listar sucede o corpo da 99 (a CADEIA 99 -> 395: o `hashVigente` da 395 e o
  // `hashDesta` da 99). O rollback da 99 recusa com o corpo novo no ar: ela cai antes.
  "20261395000000_a_busca_de_devolucao_acha_o_numero_do_pedido.sql",
  // O desconto do cupom de porcentagem e' arredondado ao centavo: create_marketplace_order_v23 e v24 e validate_coupon_secure_v2 sucedem os
  // corpos da 394200 (v23), da 394000 (v24) e da 208 (validate): a CADEIA 394 -> 394200 -> 397 na v23, 394 -> 397 na v24 e 208 -> 397 na validate
  // (o `hashVigente` da 397 e o `hashDesta` da anterior). Nenhuma e' dos 42 da 99, mas os rollbacks da 394200, da 394000 e da 208 recusam com o
  // corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro). O preflight dela traz o NOME antes da assinatura (quatro colunas).
  "20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql",
  // O Inicio compara o mes anterior ate a mesma hora: painel_inicio sucede o corpo da 390 (a CADEIA 99 -> 12 -> 28 -> 390 -> 398: o `hashVigente` da 398 e o
  // `hashDesta` da 390). O rollback da 390 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261398000000_o_inicio_compara_o_mes_anterior_ate_a_mesma_hora.sql",
  // O estorno em andamento nao e conta vencida: UMA migration, DUAS funcoes da 99 (painel_inicio sucede o corpo da 398 e fin_resumo o da 99: duas entradas,
  // o rollback-manual dela desfaz as duas de uma vez). O `hashVigente` de painel_inicio e o `hashDesta` da 398 (a CADEIA 99 -> 12 -> 28 -> 390 -> 398 -> 3993).
  "20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql",
  // O resultado credita o custo da devolucao de venda de outro mes: fin_dre sucede o corpo da 382 (a CADEIA 99 -> 42 -> 382 -> 3996: o `hashVigente` da 3996 e o
  // `hashDesta` da 382). O rollback da 382 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399600000_o_resultado_credita_o_custo_da_devolucao_de_outro_mes.sql",
  // A busca de Pedidos acha o telefone colado com o +55: get_admin_orders_paged sucede o corpo da 387 (a CADEIA 99 -> 387 -> 3999: o `hashVigente` da 3999 e o
  // `hashDesta` da 387). O rollback da 387 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399900000_a_busca_de_pedidos_acha_o_telefone_colado_com_o_55.sql",
  // A busca de devolucao ignora o acento: admin_devolucoes_listar sucede o corpo da 395 (a CADEIA 99 -> 395 -> 3999100: o `hashVigente` da 3999100 e o
  // `hashDesta` da 395). O rollback da 395 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399910000_a_busca_de_devolucao_ignora_o_acento.sql",
  // O caixa e a conta recusam valor que nao e numero: fin_caixa_abrir sucede o corpo da 370 (a CADEIA 99 -> 370 -> 3999300: o `hashVigente` da 3999300 e o `hashDesta` da 370) e
  // fin_conta_salvar o da 99 (a CADEIA 99 -> 3999300): duas entradas, o rollback-manual dela desfaz as duas de uma vez. O rollback da 370 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399930000_o_caixa_e_a_conta_recusam_valor_que_nao_e_numero.sql",
  // O ranking de lucro desconta a devolucao e o estorno: get_admin_analytics_v2 sucede o corpo da 251 (a CADEIA 99 -> 214 -> 234 -> 242 -> 245 -> 250 -> 251 -> 3997:
  // o `hashVigente` da 3997 e o `hashDesta` da 251). O rollback da 251 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399970000_o_ranking_de_lucro_desconta_a_devolucao.sql",
  // As listas de Produtos, Pedidos e Cancelados do painel nao repetem nem escondem ninguem entre as paginas: UMA migration, TRES funcoes da 99 (get_admin_products_paged sucede o corpo da
  // 3992, get_admin_orders_paged o da 3999 e get_admin_orders_cancelados_recentes o da 380: as CADEIAS 99 -> 213 -> 381 -> 385 -> 3992 -> 3998, 99 -> 387 -> 3999 -> 3998 e 99 -> 380 -> 3998; o
  // `hashVigente` de cada par e o `hashDesta` da anterior). Tres entradas: o rollback-manual dela desfaz as tres de uma vez. Os rollbacks da 3992, da 3999 e da 380 recusam com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399980000_as_listas_do_painel_nao_repetem_nem_escondem_ninguem_entre_as_paginas.sql",
  // O grafico do Financeiro soma so as contas ativas: fin_resumo sucede o corpo da 3993 (a CADEIA 99 -> 3993 -> 39985: o `hashVigente` da 39985 e o `hashDesta` da 3993). O rollback da 3993 recusa
  // com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399985000_o_grafico_do_financeiro_soma_so_as_contas_ativas.sql",
  // O item que a lojista marcou "Nao veio" pode ser devolvido de novo: UMA migration, TRES funcoes (devolucao_elegibilidade e devolucao_detalhe sucedem os corpos
  // da 99, solicitar_devolucao o da 175; as duas primeiras sao das 42). O `hashVigente` de cada uma e o corpo da 99 (da 175 na solicitacao); o rollback-manual dela
  // desfaz as tres de uma vez e o da 99 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399992000_o_item_que_nao_veio_pode_ser_devolvido_de_novo.sql",
  // O CRM e a lista de clientes nao contam a mesma pessoa duas vezes: UMA migration, DUAS funcoes. get_admin_customers_paged sucede o corpo da 392 (a
  // CADEIA 99 -> 230 -> 392 -> 3993: o `hashVigente` da 3993 e o `hashDesta` da 392); crm__nunca_comprou nao e uma das 42 (vem da 183) mas entra porque o
  // rollback-manual dela desfaz as duas de uma vez. O rollback da 392 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399993000_o_crm_e_a_lista_de_clientes_nao_contam_a_mesma_pessoa_duas_vezes.sql",
  // O item "Nao veio" fica com a cliente no ranking de lucro: get_admin_analytics_v2 sucede o corpo da 3997 (a CADEIA 99 -> 214 -> 234 -> 242 -> 245 -> 250 -> 251 -> 3997 -> 3994:
  // o `hashVigente` da 3994 e o `hashDesta` da 3997). O rollback da 3997 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399994000_o_item_que_nao_veio_fica_com_a_cliente_no_ranking_de_lucro.sql",
  // O lucro do ranking casa com o Financeiro, pedido a pedido: get_admin_analytics_v2 sucede o corpo da 3994 (a CADEIA 99 -> 214 -> 234 -> 242 -> 245 -> 250 -> 251 -> 3997 -> 3994 -> 3995:
  // o `hashVigente` da 3995 e o `hashDesta` da 3994). O rollback da 3994 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261399995000_o_lucro_do_ranking_casa_com_o_financeiro_pedido_a_pedido.sql",
  // O pedido guarda quem vai receber: create_marketplace_order_v23 e v24 sucedem o corpo da 397 (a CADEIA 394 -> 394200 -> 397 -> 3997 na v23 e 394 -> 397 -> 3997 na v24: o
  // `hashVigente` da 3997 e o `hashDesta` da 397). Nenhuma e dos 42 da 99, mas o rollback da 397 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  // O preflight dela traz o NOME antes da assinatura (quatro colunas); duas entradas, o rollback-manual dela desfaz as duas de uma vez.
  "20261399997000_o_pedido_guarda_quem_vai_receber.sql",
  // O Inicio mostra o dinheiro a devolver e a margem do Financeiro: painel_inicio sucede o corpo da 3993 (a CADEIA 99 -> 12 -> 28 -> 390 -> 398 -> 3993 -> 1402: o `hashVigente` da 1402 e o
  // `hashDesta` da 3993). O rollback da 3993 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro). Fica por ULTIMO: NOMES e em ordem de aplicacao (ordem do nome do arquivo).
  "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql",
  // O total comprado do cliente e o mesmo no CRM, na lista e na ficha: UMA migration, DUAS funcoes das 42. get_admin_customers_paged sucede o corpo da 3993 (a CADEIA 99 -> 230 -> 392 ->
  // 3993 -> 4030: o `hashVigente` da 4030 e o `hashDesta` da 3993); get_admin_user_detail sucede o corpo da 99 (`hashVigente` = o da 99). O rollback-manual dela desfaz as duas de uma vez;
  // o da 3993 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261403000000_o_total_comprado_do_cliente_e_o_mesmo_no_crm_na_lista_e_na_ficha.sql",
  // A observacao da inspecao e so da loja: devolucao_detalhe sucede o corpo da 3992 (a CADEIA 99 -> 3992 -> 404: o `hashVigente` da 404 e o `hashDesta` da 3992). A 404 tambem tira o SELECT
  // da tabela devolucoes de authenticated (grant por coluna) e o rollback-manual dela devolve os dois. O rollback da 3992 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261404000000_a_observacao_da_inspecao_so_a_loja_ve.sql",
  // A devolucao integral com cupom nao perde o centavo: solicitar_devolucao sucede o corpo da 3992 (a CADEIA 175 -> 3992 -> 5400: o `hashVigente` da 5400 e o `hashDesta` da 3992). Nao e uma das
  // 42 da 99 (como a 397 e a 3997), mas o rollback da 3992 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261405400000_a_devolucao_integral_nao_perde_o_centavo_do_cupom.sql",
  // A conferência recusa desconto zero (208 -> 397 -> 4058), sem mudar os pedidos.
  "20261405800000_o_cupom_que_nao_da_desconto_nao_vale.sql",
  // fin_dre: 99 -> 42 -> 382 -> 3996 -> 4059.
  "20261405900000_o_custo_do_cancelamento_fica_no_mes_da_volta.sql",
  // get_category_analytics: 99 -> 409. O rollback repõe a guarda da 99 byte a byte.
  "20261409000000_o_relatorio_de_categorias_nao_da_a_uma_categoria_o_dinheiro_de_item_sem_produto.sql",
  // Histórico dos itens: pedidos do painel (3998) e rastreio do convidado (1342).
  "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql",
  // A base do CRM sai junto com Clientes e ficha, antes da 4030.
  "20261412000000_o_crm_ignora_reembolso_integral.sql",
  // get_category_analytics: 99 -> 409 -> 1620 (o `hashVigente` da 1620 e o `hashDesta` da 409). O rollback da 409 recusa com o corpo
  // novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261620000000_a_soma_das_categorias_fecha_com_o_faturamento_no_centavo.sql",
  // As listas dos ajustes nao somem entre aparelhos (27/11/2026): DUAS funcoes numa migration so (o rollback desfaz as duas de uma vez).
  // upsert_store_config sucede o corpo da 310 (a CADEIA 99 -> 39 -> 44 -> 310 -> 1643: o `hashVigente` da 1643 e o `hashDesta` da 310) e
  // salvar_politica_de_devolucao sucede o da 99 (99 -> 1643). O rollback da 310 e o da 99 recusam com o corpo novo no ar: ela cai antes.
  "20261643000000_as_listas_dos_ajustes_nao_somem_entre_aparelhos.sql",
  // A loja nova confirma a entrega e o pagamento (27/11/2026): upsert_store_config sucede o corpo da 1643 (a CADEIA 99 -> 39 -> 44 ->
  // 310 -> 1643 -> 1652: o `hashVigente` da 1652 e o `hashDesta` da 1643). O rollback da 1643 recusa com o corpo novo no ar: ela cai
  // antes (e o rollback dela tira tambem as duas colunas de confirmacao de store_config).
  "20261652000000_a_loja_nova_confirma_entrega_e_pagamento.sql",
  // O caixa pertence ao dia em que abriu (28/11/2026): UMA migration, QUATRO funcoes. fin_lancamento_salvar sucede o corpo da 246 (a CADEIA
  // 99 -> 246 -> 1654: o `hashVigente` da 1654 e o `hashDesta` da 246) e fin_lancamento_baixar o da 99 (99 -> 1654); fin_caixa_fechar_sessao e
  // fin_caixa_movimentar_com_chave (da 252) nao sao das 42, mas entram porque o rollback-manual dela desfaz as quatro de uma vez e a
  // conferencia "devolveu o corpo anterior" vale para cada uma. O rollback da 246 e o da 252 recusam com o corpo novo no ar: ela cai antes.
  "20261654000000_o_caixa_pertence_ao_dia_em_que_abriu.sql",
  // O frete de ida so volta com reembolso (28/11/2026): UMA migration, DUAS funcoes. devolucao_elegibilidade sucede o corpo da 3992 (a
  // CADEIA 99 -> 3992 -> 1658: o `hashVigente` da 1658 e o `hashDesta` da 3992) e solicitar_devolucao o da 5400 (175 -> 3992 -> 5400 ->
  // 1658; nao e uma das 42, mas o rollback-manual dela desfaz as duas de uma vez). O rollback da 3992 e o da 5400 recusam com o corpo
  // novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql",
  // A peca de produto excluido fica fora do estoque, e o vale nao e dinheiro no ranking (28/11/2026): UMA migration, QUATRO funcoes.
  // get_admin_analytics_v2 sucede o corpo da 3995 (a CADEIA ... -> 3994 -> 3995 -> 1659: o `hashVigente` da 1659 e o `hashDesta` da 3995);
  // devolver_estoque e admin_devolucao_concluir (da 1657) e resolver_peca_sem_tamanho (da 642) nao sao das 42, mas entram porque o
  // rollback-manual dela desfaz as quatro de uma vez e a conferencia "devolveu o corpo anterior" vale para cada uma. O rollback da 3995
  // recusa com o corpo novo no ar: ela cai antes.
  "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql",
  // O caixa de ontem aberto nao some do saldo (28/11/2026): UMA migration, TRES funcoes. fin_conta_salvar sucede o corpo da 3999300 (a
  // CADEIA 99 -> 3999300 -> 1660: o `hashVigente` da 1660 e o `hashDesta` da 3999300) e fin_lancamento_cancelar o da 99 (99 -> 1660);
  // fin_caixa_movimentar_com_chave (da 252, sucedida pela 1654) nao e das 42, mas entra porque o rollback-manual dela desfaz as tres de
  // uma vez. O rollback da 3999300, o da 1654 e o da 99 recusam com o corpo novo no ar: ela cai antes.
  "20261660000000_o_caixa_de_ontem_aberto_nao_some_do_saldo.sql",
  // O frete de ida so sai do lucro quando foi devolvido (28/11/2026): UMA funcao. get_admin_analytics_v2 sucede o corpo da 1659 (a CADEIA
  // ... -> 3995 -> 1659 -> 1662: o `hashVigente` da 1662 e o `hashDesta` da 1659). O rollback da 1659 recusa com o corpo novo no ar: ela
  // cai antes.
  "20261662000000_o_frete_de_ida_so_sai_do_lucro_quando_foi_devolvido.sql",
  // A despesa nao entra no caixa fechado (28/11/2026): UMA migration, DUAS funcoes. fin_lancamento_salvar sucede o corpo da 1654 (a
  // CADEIA 99 -> 246 -> 1654 -> 1663: o `hashVigente` da 1663 e o `hashDesta` da 1654) e fin_lancamento_baixar tambem (99 -> 1654 ->
  // 1663). So a leitura da sessao aberta passa a travar a linha (FOR SHARE). O rollback da 1654 recusa com o corpo novo no ar: ela cai
  // antes (e e' a mais nova da lista).
  "20261663000000_a_despesa_nao_entra_no_caixa_fechado.sql",
  "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql",
  // A 1676 sucede a 1658 nas duas portas de devolução; desfazer na ordem inversa.
  "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql",
  "20261678000000_o_lucro_desconta_as_saidas_distintas.sql",
  "20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql",
  // A 1683 sucede a 1675 em fin_dre e a 1678 em get_admin_analytics_v2 (e troca a assinatura da conclusao, que nao e da 99).
  "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql",
  // A 1686 nao redefine uma das 42: sucede registrar_estorno_manual (1197) e a saida dos 7 dias (1241), que o rollback
  // da 1675 confere. Entra so para cair ANTES dela; o rollback dela devolve as duas de uma vez.
  "20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql",
  // O Inicio desconta o que pode ja ter saido (29/11/2026): painel_inicio sucede o corpo da 1402 (a CADEIA ... -> 3993 -> 1402 -> 1688: o
  // `hashVigente` da 1688 e o `hashDesta` da 1402). O rollback da 1402 recusa com o corpo novo no ar: ela cai antes.
  "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql",
  // O lucro tira o dinheiro do pedido cancelado (29/11/2026): fin_dre sucede o corpo da 1683 (a CADEIA ... -> 1675 -> 1683 -> 1690: o
  // `hashVigente` da 1690 e o `hashDesta` da 1683). O rollback da 1683 recusa com o corpo novo no ar: ela cai antes.
  "20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql",
  // A taxa de devolucao nao conta o cancelado antes do envio (29/11/2026): crm_visao sucede o corpo da 32 (a CADEIA 99 -> 27 -> 32 ->
  // 1691: o `hashVigente` da 1691 e o `hashDesta` da 32). O rollback da 32 recusa com o corpo novo no ar: ela cai antes.
  "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql",
  // O aviso em massa nao conta a equipe da loja (01/12/2026): get_segmented_push_targets e get_segmented_push_count sucedem, cada uma,
  // o corpo da 99 (o mesmo rollback devolve as duas).
  "20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql",
  // O pedido sem item e recusado (02/12/2026): create_marketplace_order_v23 e v24 sucedem o corpo da 3997 (a CADEIA 394 -> 394200 -> 397 -> 3997 -> 1696 na v23 e 394 -> 397 -> 3997 -> 1696
  // na v24: o `hashVigente` da 1696 e o `hashDesta` da 3997). Nenhuma e dos 42 da 99, mas o rollback da 3997 recusa com o corpo novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  // O preflight dela traz o NOME antes da assinatura (quatro colunas); duas entradas, o rollback-manual dela desfaz as duas de uma vez.
  "20261696000000_pedido_sem_item_e_recusado.sql",
  // get_category_analytics: 99 -> 409 -> 1620 -> 1706 (o `hashVigente` da 1706 e o `hashDesta` da 1620). O rollback da 1620 recusa com o corpo
  // novo no ar: ela cai antes (e, na ordem inversa, primeiro).
  "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql",
  // Escala 300 Banco Fase 3 (03/12/2026): UMA migration, QUATRO funcoes (o rollback desfaz as quatro de uma vez).
  // get_admin_orders_paged sucede o corpo da 1410 (a CADEIA 99 -> 387 -> 3999 -> 3998 -> 1410 -> 1710);
  // get_admin_questions_paged (1381), get_admin_reviews_paged (1641) e get_reviews_metrics (1641) nao sao das 42,
  // mas entram porque o rollback-manual dela desfaz as quatro juntas e a conferencia "devolveu o corpo anterior" vale para todas.
  "20261710000000_rpcs_paginadas_painel_escala.sql",
  // Os numeros do CRM e do painel fecham com a lista (09/12/2026): UMA migration, QUATRO funcoes (o rollback desfaz as quatro de uma vez).
  // crm_visao sucede o corpo da 1691 (a CADEIA 99 -> 27 -> 32 -> 1691 -> 1712), get_admin_analytics_v2 o da 1683 (... -> 1678 -> 1683 -> 1712) e
  // get_category_analytics o da 1706 (99 -> 409 -> 1620 -> 1706 -> 1712); crm__pedidos_nao_pagos nao e das 42 (corpo da 1183), mas entra
  // porque o rollback-manual dela desfaz as quatro juntas e a conferencia "devolveu o corpo anterior" vale para todas. Os rollbacks da
  // 1691, 1683 e 1706 recusam com o corpo novo no ar: a 1712 cai antes (e, na ordem inversa, primeiro).
  "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql",
];
// Quantos pares (vigente, desta) o preflight de cada migration cita: UM, salvo as que redefinem mais de uma
// função (a mesma migration vira uma entrada por função; o rollback-manual dela desfaz todas de uma vez).
const PARES_POR_MIGRATION = new Map([
  ["20261412000000_o_crm_ignora_reembolso_integral.sql", 3],
  [
    "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql",
    2,
  ],
  ["20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql", 2],
  ["20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql", 3],
  ["20261643000000_as_listas_dos_ajustes_nao_somem_entre_aparelhos.sql", 2],
  ["20261654000000_o_caixa_pertence_ao_dia_em_que_abriu.sql", 4],
  ["20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql", 2],
  ["20261660000000_o_caixa_de_ontem_aberto_nao_some_do_saldo.sql", 3],
  ["20261663000000_a_despesa_nao_entra_no_caixa_fechado.sql", 2],
  ["20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql", 4],
  ["20261676000000_o_prazo_de_troca_vale_o_da_compra.sql", 3],
  ["20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql", 2],
  ["20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql", 2],
  ["20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql", 2],
  [
    "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql",
    4,
  ],
  [
    "20261350000000_a_compra_online_trava_o_preco_e_espera_a_mesma_chave.sql",
    2,
  ],
  ["20261394000000_o_pedido_de_visitante_na_entrega_tem_freio.sql", 2],
  ["20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql", 3],
  ["20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql", 2],
  ["20261399930000_o_caixa_e_a_conta_recusam_valor_que_nao_e_numero.sql", 2],
  [
    "20261399980000_as_listas_do_painel_nao_repetem_nem_escondem_ninguem_entre_as_paginas.sql",
    3,
  ],
  ["20261399992000_o_item_que_nao_veio_pode_ser_devolvido_de_novo.sql", 3],
  [
    "20261399993000_o_crm_e_a_lista_de_clientes_nao_contam_a_mesma_pessoa_duas_vezes.sql",
    2,
  ],
  ["20261399997000_o_pedido_guarda_quem_vai_receber.sql", 2],
  ["20261696000000_pedido_sem_item_e_recusado.sql", 2],
  [
    "20261403000000_o_total_comprado_do_cliente_e_o_mesmo_no_crm_na_lista_e_na_ficha.sql",
    2,
  ],
  ["20261710000000_rpcs_paginadas_painel_escala.sql", 4],
  ["20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql", 4],
]);

const ler = (nome) => fs.readFileSync(path.join(DIR_MIGRATIONS, nome), "utf8");
const RE_PAR_DE_HASHES =
  /\('(public\.[a-z_0-9]+\([^)]*\))', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/g;
// So a 20261394000000 traz o NOME antes da assinatura (quatro colunas: nome, assinatura, vigente, desta): tira-se o nome do texto, em vez de
// tornar o grupo opcional na regex (grupo opcional com quantificador dentro e' o que o `security/detect-unsafe-regex` reprova).
const lerParaOsPares = (nome) =>
  ler(nome).replace(/\('[a-z_0-9]+', '(public\.)/g, "('$1");

/** As 42 assinaturas que a 99 redefine (as do preflight dela, com dois hashes). */
function assinaturasDa99() {
  return [...lerParaOsPares(NOME_99).matchAll(RE_PAR_DE_HASHES)].map(
    (m) => m[1],
  );
}

const SUCESSORAS_DA_99 = NOMES.flatMap((nome) => {
  const pares = [...lerParaOsPares(nome).matchAll(RE_PAR_DE_HASHES)];
  const esperados = PARES_POR_MIGRATION.get(nome) ?? 1;
  assert.equal(
    pares.length,
    esperados,
    `${nome}: o preflight tem de citar ${esperados} par(es) (vigente, desta)`,
  );
  return pares.map(([, assinatura, hashVigente, hashDesta]) => ({
    nome,
    rollback: `rollback-manual-${nome}`,
    assinatura,
    // A 280 troca a assinatura, mas seu rollback restaura a de oito argumentos.
    assinaturaAnterior:
      nome === "20261280000000_o_balcao_registra_so_o_total_conferido.sql"
        ? "public.registrar_venda_presencial(jsonb,text,uuid,text,text,numeric,text,uuid)"
        : assinatura,
    hashVigente,
    hashDesta,
    // "No ar" = o corpo vivo é exatamente o que a sucessora deixa.
    noAr: `SELECT COALESCE((SELECT md5(replace(prosrc, E'\\r', '')) FROM pg_proc
                             WHERE oid = to_regprocedure('${assinatura}')) = '${hashDesta}', false) AS sim`,
  }));
});

/** Falha se uma migration mais nova que a 99 redefine um dos 42 sem estar na lista. */
function conferirLista() {
  const nomes42 = assinaturasDa99().map((a) =>
    a.slice("public.".length, a.indexOf("(")),
  );
  assert.equal(nomes42.length, 42, "a 99 deixou de listar 42 corpos");
  const foraDaLista = [];
  for (const arquivo of fs.readdirSync(DIR_MIGRATIONS).sort()) {
    if (!/^\d{14}_.*\.sql$/.test(arquivo)) continue;
    if (arquivo.slice(0, 14) <= NOME_99.slice(0, 14)) continue;
    const semComentarios = ler(arquivo)
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join("\n");
    // Toda grafia que o Postgres aceita para a mesma função: `public.f(`,
    // `"public"."f"(`, `f(` sem esquema (search_path) e espaço antes do `(`.
    // O nome inteiro até o `(` (com ou sem aspas e esquema), normalizado
    // depois: sem aspas, minúsculo, sem o `public.`; outro esquema não conta.
    const criadas = [
      ...semComentarios.matchAll(
        /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+([^\s(]+)\s*\(/gi,
      ),
      ...semComentarios.matchAll(/CREATE\s+FUNCTION\s+([^\s(]+)\s*\(/gi),
    ]
      .map((m) => m[1].replace(/"/g, "").toLowerCase())
      .map((n) => (n.startsWith("public.") ? n.slice("public.".length) : n))
      .filter((n) => !n.includes("."));
    const redefine = nomes42.filter((n) => criadas.includes(n));
    if (redefine.length > 0 && !NOMES.includes(arquivo)) {
      foraDaLista.push(`${arquivo} (${redefine.join(", ")})`);
    }
  }
  assert.deepEqual(
    foraDaLista,
    [],
    `migration posterior à 99 redefine corpo dela e não está em tests/banco/sucessoras-da-99.cjs: ${foraDaLista.join("; ")}`,
  );
  for (const s of SUCESSORAS_DA_99) {
    assert.ok(
      fs.existsSync(path.join(DIR_MIGRATIONS, s.rollback)),
      `${s.rollback} ausente`,
    );
  }
}

async function hashVivo(c, assinatura) {
  const r = await c.query(
    `SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`,
    [assinatura],
  );
  return r.rows[0] ? r.rows[0].h : null;
}

// A migration do custo do dia (20261242): o rollback-manual dela DEIXA a tabela com os registros (o custo do dia nao
// se reconstroi); so o rollback-destrutivo, a parte e so com o dono, a apaga. Desfazer a cadeia aqui nao toca nos dados.
const NOME_CUSTO_DO_DIA =
  "20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql";

/**
 * Devolve o clone ao estado ANTERIOR à migration do custo do dia (20261242): o analytics volta ao corpo da
 * 20261234 e o fin_dre ao da 99. Para as provas de migrations ANTERIORES (14, 34, 12...), que medem o corpo da
 * própria migration e cujo rollback-manual recusa com uma redefinição posterior no ar. Não faz nada se a 42 não
 * estiver no ar (idempotente). Devolve true se desfez.
 */
async function devolverAoEstadoAnteriorAoCustoDoDia(c) {
  await require("./lucro-com-desconto-posterior.cjs").desfazerLucroComDescontoNaTransacao(
    c,
  );
  const alvo = SUCESSORAS_DA_99.find((s) => s.nome === NOME_CUSTO_DO_DIA);
  assert.ok(alvo, "a migration do custo do dia sumiu da lista de sucessoras");
  if ((await hashVivo(c, alvo.assinatura)) !== alvo.hashDesta) return false;
  await c.query(ler(alvo.rollback));
  return true;
}

/**
 * Desfaz as sucessoras no ar, na ordem inversa da aplicação, cada uma pelo
 * rollback-manual dela (que tem preflight próprio). Devolve os nomes desfeitos
 * (um por ENTRADA: uma migration de duas funções aparece duas vezes, uma ao lado da outra).
 * Quem chama decide a transação: dentro de BEGIN/ROLLBACK o estado volta; no
 * clone do rodar-isolado.cjs, fica.
 */
async function desfazerSucessorasDa99(c) {
  conferirLista();
  // A 20261715/1716 não redefinem nenhum dos 42, mas acrescentam devolucoes.origem (o pré-voo da 1404, na lista, recusa coluna que
  // não conhece) e sucedem a solicitar_devolucao e os avisos: saem ANTES; reaplicarSucessorasDa99 as põe de volta por último.
  const desfeito = await desfazerADevolucaoSemDonoNaTransacao(c);
  if (desfeito.semDono || desfeito.loja) DESFEITO_SEM_DONO.set(c, desfeito);
  // Reenvio não redefine uma das 42, mas é sucessor do rastreio da 1410.
  // O helper desfaz também o vencimento de visitante (1681), sucessor do reenvio.
  await require("./rotulo-historico-posterior.cjs").desfazerReenvioNaTransacao(
    c,
  );
  // A 20261655000000 (a loja nova só vende o que confirmou) não redefine nenhum dos 42, mas a vitrine
  // dela (v_store_config) lê as duas colunas da 1652, e o rollback da 1652 apaga essas colunas: ela cai
  // ANTES, pelo rollback-manual dela (a mesma ordem que valeria em produção). Não entra em `desfeitas`
  // (não é sucessora); reaplicarSucessorasDa99 a põe de volta por último.
  await require("./a-loja-nova-so-vende-posterior.cjs").desfazerSoVendeOConfirmadoNaTransacao(
    c,
  );
  // A 20261684000000 (a categoria sem troca vale a da compra) não redefine nenhum dos 42, mas sucede a 1676 em
  // solicitar_devolucao e renomear_categoria: o rollback da 1676 (na lista) recusa com ela no ar. Sai ANTES, pelo
  // rollback comum dela; não entra em `desfeitas`; reaplicarSucessorasDa99 a põe de volta por último.
  await require("./a-categoria-sem-troca-vale-a-da-compra-posterior.cjs").desfazerCategoriaDaCompraNaTransacao(
    c,
  );
  const desfeitas = [];
  const desfeitasNestaChamada = new Set();
  for (const s of [...SUCESSORAS_DA_99].reverse()) {
    if (desfeitasNestaChamada.has(s.nome)) {
      // A irmã (mesma migration, outra função) foi devolvida junto pelo mesmo rollback: confere e conta.
      assert.equal(
        await hashVivo(c, s.assinatura),
        s.hashVigente,
        `${s.rollback} não devolveu o corpo de ${s.assinatura}`,
      );
      desfeitas.push(s.nome);
      continue;
    }
    if ((await hashVivo(c, s.assinatura)) !== s.hashDesta) continue;
    await c.query(ler(s.rollback));
    assert.equal(
      await hashVivo(c, s.assinaturaAnterior),
      s.hashVigente,
      `${s.rollback} não devolveu o corpo da 99`,
    );
    desfeitasNestaChamada.add(s.nome);
    desfeitas.push(s.nome);
  }
  return desfeitas;
}

/** Reaplica as sucessoras por cima, na ordem da aplicação (o estado da árvore). */
async function reaplicarSucessorasDa99(c) {
  for (const s of SUCESSORAS_DA_99) {
    await c.query(ler(s.nome));
    assert.equal(
      await hashVivo(c, s.assinatura),
      s.hashDesta,
      `${s.nome}: reaplicar não deixou o corpo dela`,
    );
  }
  const {
    MIGRATION_REENVIO,
    MIGRATION_PRIMEIRO_CODIGO,
    MIGRATION_TETO_VISITANTE,
  } = require("./rotulo-historico-posterior.cjs");
  await c.query(ler(MIGRATION_REENVIO));
  await c.query(ler(MIGRATION_PRIMEIRO_CODIGO));
  await c.query(ler(MIGRATION_TETO_VISITANTE));

  // A dependente que desfazerSucessorasDa99 tirou antes da 1652 volta por último (estado da árvore).
  const soVende = require("./a-loja-nova-so-vende-posterior.cjs");
  await c.query(ler(soVende.NOME_DA_MIGRATION));
  assert.equal(
    await hashVivo(c, "public.forma_de_pagamento_aceita(text)"),
    soVende.HASH_ACEITA_DESTA,
    `${soVende.NOME_DA_MIGRATION}: reaplicar não deixou o corpo dela`,
  );

  // A 1681 não redefine uma das 42, mas foi desfeita junto com o reenvio.
  // Reaplicar depois dele devolve os três corpos da árvore sem pular o pré-voo.
  const {
    MIGRATION_VENCIMENTO_VISITANTE,
  } = require("./visitante-sem-confirmacao-posterior.cjs");
  await c.query(ler(MIGRATION_VENCIMENTO_VISITANTE));
  // A 1703 (o pedido de conta vence em 7 dias) sucede os dois corpos da 1681 e caiu antes dela: volta por cima (estado da árvore).
  await require("./o-pedido-de-conta-sem-aceite-vence-em-7-dias-posterior.cjs").reaplicarOPedidoDeContaSemAceiteVenceNaTransacao(
    c,
  );
  // A sucessora da 1676 que desfazerSucessorasDa99 tirou antes volta depois dela (estado da árvore).
  await require("./a-categoria-sem-troca-vale-a-da-compra-posterior.cjs").reaplicarCategoriaDaCompraNaTransacao(
    c,
  );
  // E as duas da devolução sem dono / registrada pela loja, por último (estado da árvore).
  const semDono = DESFEITO_SEM_DONO.get(c);
  if (semDono) {
    DESFEITO_SEM_DONO.delete(c);
    await reaplicarADevolucaoSemDonoNaTransacao(c, semDono);
  }
}

module.exports = {
  SUCESSORAS_DA_99,
  conferirLista,
  desfazerSucessorasDa99,
  devolverAoEstadoAnteriorAoCustoDoDia,
  reaplicarSucessorasDa99,
  NOME_CUSTO_DO_DIA,
};
