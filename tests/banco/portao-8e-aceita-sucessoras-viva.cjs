"use strict";

/**
 * Prova VIVA de que a consulta 8e-conferir-92-a-202-aplicado.sql (rol fechado da
 * faixa 92-202, pré-checagem do backfill do ledger 92-202 e prova de objetos do
 * lote 92-202 no portão da release) aceita OS DOIS ESTADOS das funções que
 * migrations DEPOIS da 202 redefinem — num Postgres EFÊMERO local, nada de rede,
 * nada de loja:
 *   painel_inicio()                       20261199 → 20261212000000 → 20261228000000;
 *   get_admin_analytics_v2(integer)       20261199 → 20261214000000 → 20261234000000;
 *   crm_visao(date,date)                  20261199 → 20261227000000 → 20261232000000 (a grade do CRM:
 *                                         a CADEIA do painel_inicio, 99 → 12 → 28, repetida);
 *   get_admin_customers_paged(...)        20261199 → 20261230000000 (a busca de clientes);
 *   crm_clientes(text,text,integer,integer) 20261199 → 20261231000000 (a busca do CRM);
 *   registrar_venda_presencial(...)       20261199 → 20261235000000 → 20261249000000 (trava e motivo privado);
 *   upsert_store_config(jsonb)            20261199 → 20261239000000 (a identidade legal da loja);
 *   fin_caixa_abrir(numeric,uuid)         20261199 → 20261370000000 (so a conta que recebe vendas);
 *   get_admin_orders_cancelados_recentes  20261199 → 20261380000000 (o aviso de cancelados antigos conta so pendencia real);
 *   get_admin_orders_paged                20261199 → 20261387000000 (a busca de pedido pelo numero nao vira busca de telefone).
 * Sem isso a 8e dava ok=false nessas linhas numa loja que recebeu a sucessora e
 * o backfill do ledger 92-202 ficava bloqueado para sempre (CI run 38000693188,
 * passo "Prova viva do lote 60-66"). Cada função é POR SI: uma loja pode ter só
 * uma das sucessoras.
 *
 * COMO RODA: o banco é o clone que o rodar-isolado.cjs entrega (a árvore inteira
 * migrada: 12, 13 e 14 aplicadas). Cada estado é montado DENTRO de uma transação
 * (como o dono da conexão) que termina em ROLLBACK; a consulta roda nela como um
 * papel de LEITURA não superusuário (BYPASSRLS + pg_read_all_data, imita o
 * supabase_read_only_user) com a transação já somente leitura. O estado da 99 é o
 * das sucessoras desfeitas pelo rollback-manual de cada uma
 * (tests/banco/sucessoras-da-99.cjs `desfazerSucessorasDa99`); o MISTO é UM
 * rollback-manual só. Cada veredito é levado ao PORTÃO de verdade
 * (`evidenciaDaProva`, de scripts/frota/publicar-release.mjs) e à pré-checagem do
 * ledger (`conferirRolFechado`, de scripts/publicacao/conferir-banco.cjs):
 * "positiva" = POSITIVA para o portão, com rol=ok, e a pré-checagem aceita;
 * "reprova" = NEGATIVA para o portão e a pré-checagem LANÇA (o backfill não grava).
 *
 * CASOS:
 *  POSITIVOS  árvore inteira (todas as sucessoras no ar); estado da 99 (todas
 *             desfeitas); painel parado na 12, analytics na 14 e crm na 27; e UM estado "só esta" para cada
 *             função que não é o painel (só a 14, só a 27, só a 30, só a 31, só a 35, só a 39:
 *             as outras desfeitas). Em todos: todas as linhas ok=true, EXATAMENTE o
 *             ROL_DA_8E (mesmo nº de linhas), e as respostas dos estados são IGUAIS
 *             linha a linha (o `vivo` aceito mostra o `esperado`, que é o hash da 99).
 *  NEGATIVOS  para CADA função com sucessora, reprovando SÓ a linha dela: corpo estranho
 *             (CREATE OR REPLACE inócuo: um comentário a mais; vivo = o md5 dele),
 *             função AUSENTE (vivo = 'AUSENTE'), sobrecarga extra com o MESMO corpo
 *             (vivo = os dois md5 com vírgula) e o corpo da sucessora da OUTRA
 *             função (o aceito é por função; esse caso só roda na árvore inteira).
 *             No estado da 99 rodam o estranho e o AUSENTE; nos mistos, o estranho, o
 *             AUSENTE e a sobrecarga.
 *             Controle: uma das outras 50 (save_store_identity) com corpo estranho
 *             reprova só ela (nada mais foi afrouxado).
 *  MUTANTES   o texto da consulta com o hash da sucessora trocado, os aceitos
 *             removidos (sem o OR e com o CTE vazio), o aceito de qualquer função
 *             (sem `s.fn = f.fn`), o hash da 99 trocado, AUSENTE aceito, corpo
 *             estranho aceito e sobrecarga aceita (sem o string_agg): cada um deixa
 *             um positivo reprovar ou um negativo passar, e esta prova ficaria
 *             VERMELHA.
 *
 * Toda montagem tem GUARDA (o hash vivo de cada função é conferido antes da
 * consulta): sem ela, um estado que não montou vira falso verde. O papel
 * temporário tem nome único e sai no fim.
 *
 * LIMITES DECLARADOS: o Postgres é o 17 LOCAL; o papel de leitura real das lojas
 * e a Management API não são tocados. Esta prova diz que a 8e DECIDE certo, não
 * em que estado a CAF ou a Savy estão (isso só o run da consulta contra o ref).
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://postgres@127.0.0.1:<porta>/postgres \
 *        node tests/banco/rodar-isolado.cjs tests/banco/portao-8e-aceita-sucessoras-viva.cjs
 */

/* eslint-disable security/detect-non-literal-fs-filename, security/detect-object-injection --
 * Os caminhos vêm do próprio repositório (a pasta de consultas, as migrations e o
 * publicar-release.mjs), nunca de entrada de rede; as chaves de objeto vêm do
 * módulo das sucessoras e de constantes deste arquivo, nunca de entrada externa. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { Client } = require("pg");
const { falhar, lerDatabaseUrlEfemera } = require("./efemero.cjs");
const {
  SUCESSORAS_DA_99: TODAS_AS_SUCESSORAS_DA_99,
  NOME_CUSTO_DO_DIA,
  conferirLista,
  desfazerSucessorasDa99,
  devolverAoEstadoAnteriorAoCustoDoDia,
} = require("./sucessoras-da-99.cjs");
const {
  desfazerEntregaNaCidadeNaTransacao,
} = require("./a-loja-escolhe-como-entrega-posterior.cjs");
const {
  NOME_RELATORIO_DE_CATEGORIAS,
  NOME_CATEGORIAS_NO_CENTAVO,
  NOME_CATEGORIAS_FILTRA_PEDIDOS_ANTES,
  desfazerRelatorioDeCategoriasNaTransacao,
} = require("./relatorio-de-categorias-posterior.cjs");
// Esta prova mede as dez sucessoras originais, a 20261246 (fin_lancamento_salvar), a 20261249 (motivo privado do PDV), a 20261370 (fin_caixa_abrir), a 20261380 (get_admin_orders_cancelados_recentes) e a 20261387 (get_admin_orders_paged). A 20261242000000 (o custo do dia: sucessora de
// get_admin_analytics_v2 e a primeira de fin_dre) tem a PROVA PRÓPRIA do que a 8e faz com ela em
// tests/banco/custo-do-dia-portao-viva.cjs (item 8); aqui `noEstado` devolve o clone ao estado anterior a ela.
// A 20261245000000 (o lucro desconta o cupom: sucessora do analytics da 42) tem a PROVA PRÓPRIA em tests/banco/lucro-com-desconto-viva.cjs; `devolverAoEstadoAnteriorAoCustoDoDia` a desfaz antes.
// A 20261250 sucede a 45 e tem prova própria em faturamento-potencial-viva.cjs; o mesmo helper a desfaz primeiro, sem mudar a base histórica medida aqui.
// A 20261244000000 (a loja escolhe como entrega na cidade: a SEGUNDA sucessora de upsert_store_config, a cadeia 99 -> 39 -> 44)
// tem a PROVA PRÓPRIA em tests/banco/a-loja-escolhe-como-entrega-portao-viva.cjs (a 8e POSITIVA com ela no ar e desfeita);
// aqui `noEstado` também a desfaz antes de montar o estado (o módulo "posterior" dela, a mesma régua da 20261242).
// A 20261310000000 (o estilo do card de frete gratis: a TERCEIRA sucessora de upsert_store_config, a cadeia 99 -> 39 -> 44 -> 1310)
// sai do rol pela MESMA razao da 44: o `hashVigente` dela e' o corpo da 44, nao o da 99, entao nao e' elo desta cadeia (39).
// A consulta 8e ja traz o par dela; a migration em si e' provada em tests/banco/estilo-card-frete-viva.cjs (60a/60b). Aqui
// o `noEstado` a desfaz antes de montar o estado (desfazerEntregaNaCidadeNaTransacao chama estilo-card-frete-posterior.cjs),
// como faz com a 44: esta prova mede a 8e sobre a cadeia da 99, sem a 44 nem a 1310 no ar.
const SUCESSORAS_DA_99 = TODAS_AS_SUCESSORAS_DA_99.filter(
  (s) =>
    s.nome !== "20261280000000_o_balcao_registra_so_o_total_conferido.sql" &&
    s.nome !== NOME_CUSTO_DO_DIA &&
    // A 20261382000000 (o resultado mostra tarifa, juro e quebra como despesa) e a SEGUNDA sucessora de fin_dre (99 -> 42 -> 382): tem a
    // PROVA PRÓPRIA do que a 8e e a 45a fazem com ela em tests/banco/fin-dre-sinal-viva.cjs; `devolverAoEstadoAnteriorAoCustoDoDia` a desfaz antes.
    s.nome !==
      "20261382000000_o_resultado_mostra_tarifa_juro_e_quebra_como_despesa.sql" &&
    s.nome !== "20261245000000_o_lucro_desconta_o_cupom_do_pedido.sql" &&
    s.nome !==
      "20261250000000_o_faturamento_potencial_conta_todo_o_estoque.sql" &&
    s.nome !==
      "20261251000000_o_lucro_do_estoque_usa_o_preco_da_variante.sql" &&
    s.nome !== "20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql" &&
    s.nome !== "20261310000000_estilo_do_card_de_frete.sql" &&
    // A 20261643000000 (as listas dos ajustes nao somem entre aparelhos) sai pela mesma razao da 1310: o elo de upsert_store_config
    // dela parte do corpo da 1310, nao do da 99; o de salvar_politica_de_devolucao parte do da 99, mas a 8e ja traz o par dele e a
    // migration tem PROVA PROPRIA (tests/banco/as-listas-dos-ajustes-viva.cjs, 203a/203b). O `noEstado` a desfaz antes de montar o
    // estado (estilo-card-frete-posterior.cjs chama as-listas-dos-ajustes-posterior.cjs primeiro).
    s.nome !==
      "20261643000000_as_listas_dos_ajustes_nao_somem_entre_aparelhos.sql" &&
    // A 20261652000000 (a loja nova confirma a entrega e o pagamento) sai pela mesma razao da 1643: o elo de upsert_store_config dela
    // parte do corpo da 1643, nao do da 99, e a migration tem PROVA PROPRIA (tests/banco/a-loja-nova-confirma-entrega-e-pagamento-viva.cjs,
    // 208a/208b). O `noEstado` a desfaz antes de montar o estado (as-listas-dos-ajustes-posterior.cjs chama a-loja-nova-confirma-posterior.cjs).
    s.nome !== "20261652000000_a_loja_nova_confirma_entrega_e_pagamento.sql" &&
    // A 20261654000000 (o caixa pertence ao dia em que abriu) e a SEGUNDA sucessora de fin_lancamento_salvar (99 -> 246 -> 1654) e a PRIMEIRA de
    // fin_lancamento_baixar (99 -> 1654); as outras duas funcoes dela (as RPCs do caixa da 252) nao sao da 8e. Tem a PROVA PROPRIA do que as consultas
    // 210a/210b fazem com ela em tests/banco/o-caixa-pertence-ao-dia-em-que-abriu-viva.cjs, e a 8e ja traz os dois pares; `noEstado` a desfaz antes
    // (o-caixa-pertence-ao-dia-posterior.cjs, o rollback dela devolve as quatro de uma vez).
    s.nome !== "20261654000000_o_caixa_pertence_ao_dia_em_que_abriu.sql" &&
    // A 20261659000000 (a peca de produto excluido fica fora do estoque, e o vale nao e dinheiro no ranking) e a DECIMA sucessora de
    // get_admin_analytics_v2 (... -> 3994 -> 3995 -> 1659) e a de admin_devolucao_concluir (... -> 1653 -> 1659); as outras duas funcoes dela
    // nao sao da 8e. Tem a PROVA PROPRIA do que a 8e, a 35a, a 45a, a 48a, a 53a, a 54a, a 135a, a 146a e a 147a fazem com ela (as
    // fichas dizem o mesmo com ela e com o corpo anterior) em tests/banco/a-peca-de-produto-excluido-viva.cjs; `noEstado` a desfaz antes
    // (a cadeia do lucro: o-lucro-do-ranking-casa-com-o-financeiro-posterior.cjs chama a-peca-de-produto-excluido-posterior.cjs primeiro).
    s.nome !==
      "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql" &&
    // A 20261660000000 (o caixa de ontem aberto nao some do saldo) e a SEGUNDA sucessora de fin_conta_salvar (99 -> 3999300 -> 1660) e a PRIMEIRA
    // de fin_lancamento_cancelar (99 -> 1660); a terceira funcao dela (fin_caixa_movimentar_com_chave, da 252/1654) nao e da 8e. Tem a PROVA PROPRIA
    // do que as consultas 216a/216b, 128a e 210a fazem com ela em tests/banco/o-caixa-de-ontem-aberto-nao-some-do-saldo-viva.cjs, e a 8e ja traz os
    // dois pares; `noEstado` a desfaz antes (o-caixa-pertence-ao-dia-posterior.cjs chama o-caixa-de-ontem-aberto-posterior.cjs primeiro).
    s.nome !== "20261660000000_o_caixa_de_ontem_aberto_nao_some_do_saldo.sql" &&
    // A 20261662000000 (o frete de ida so sai do lucro quando foi devolvido) e a DECIMA PRIMEIRA sucessora de get_admin_analytics_v2
    // (... -> 3995 -> 1659 -> 1662). Tem a PROVA PROPRIA do que a 8e, a 17a, a 35a, a 45a, a 48a, a 53a, a 54a, a 135a, a 146a, a 147a e a
    // 215a fazem com ela (as fichas dizem o mesmo com ela e com o corpo da 1659) em tests/banco/o-frete-de-ida-so-sai-do-lucro-viva.cjs;
    // `noEstado` a desfaz antes (a cadeia do lucro: a-peca-de-produto-excluido-posterior.cjs chama o-frete-de-ida-so-sai-do-lucro-posterior.cjs).
    s.nome !==
      "20261662000000_o_frete_de_ida_so_sai_do_lucro_quando_foi_devolvido.sql" &&
    // A 1678 sucede a 1662 e tem prova própria das fichas e do comportamento.
    s.nome !== "20261678000000_o_lucro_desconta_as_saidas_distintas.sql" &&
    // A 1679 tem prova própria; noEstado a desfaz antes da 1675.
    s.nome !== "20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql" &&
    // A 1683 sucede a 1675 e a 1678, tem prova propria das fichas (236a e as antigas que a aceitam) e noEstado a desfaz antes.
    s.nome !== "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql" &&
    // A 1686 sucede registrar_estorno_manual (corpo da 97, não da 99) e tem prova própria das fichas 8e, 228a e 43a
    // (a-devolucao-por-fora-avisa-a-cliente-viva.cjs); noEstado a desfaz antes da 1675.
    s.nome !== "20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql" &&
    // A 20261688000000 (o Início desconta o que pode já ter saído) sucede a 1402 em painel_inicio (... -> 3993 -> 1402 -> 1688): tem a PROVA
    // PROPRIA em tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs; `noEstado` a desfaz antes (o-inicio-dinheiro-a-devolver-posterior.cjs
    // chama o-inicio-desconta-o-que-pode-ja-ter-saido-posterior.cjs primeiro).
    s.nome !== "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql" &&
    // A 20261690000000 (o lucro tira o dinheiro do pedido cancelado) sucede a 1683 em fin_dre (... -> 1675 -> 1683 -> 1690): tem a PROVA
    // PROPRIA em tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs; `noEstado` a desfaz antes (a cadeia da origem chama
    // a-troca-baixa-a-peca-entregue-posterior.cjs, que chama o-lucro-tira-o-dinheiro-do-pedido-cancelado-posterior.cjs primeiro).
    s.nome !==
      "20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql" &&
    // A 20261691000000 (a taxa de devolucao nao conta o cancelado antes do envio) sucede a 32 em crm_visao (99 -> 27 -> 32 -> 1691): tem a
    // PROVA PROPRIA em tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs; `noEstado` a desfaz antes
    // (a-taxa-de-devolucao-nao-conta-o-cancelado-posterior.cjs), e a cadeia de crm_visao aqui continua [27, 32].
    s.nome !==
      "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql" &&
    // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede a 1691 em crm_visao, a 1683 em get_admin_analytics_v2 e a
    // 1706 em get_category_analytics: tem a PROVA PROPRIA em tests/banco/os-numeros-do-crm-e-do-painel-fecham-com-a-lista-viva.cjs; `noEstado`
    // a desfaz antes (o helper da 1691 chama os-numeros-do-crm-e-do-painel-fecham-com-a-lista-posterior.cjs primeiro).
    s.nome !==
      "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql" &&
    // A 20261693000000 (o aviso em massa nao conta a equipe da loja) sucede a 99 em get_segmented_push_targets e get_segmented_push_count:
    // tem a PROVA PROPRIA (o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs mede a 8e com ela no ar e desfeita); `noEstado` a
    // desfaz antes (o-aviso-em-massa-nao-conta-a-equipe-posterior.cjs).
    s.nome !==
      "20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql" &&
    // A 20261663000000 (a despesa nao entra no caixa fechado) e a TERCEIRA sucessora de fin_lancamento_salvar (99 -> 246 -> 1654 -> 1663) e a
    // SEGUNDA de fin_lancamento_baixar (99 -> 1654 -> 1663). Tem a PROVA PROPRIA do que as consultas 219a/219b, 210a e 49a fazem com ela em
    // tests/banco/a-despesa-nao-entra-no-caixa-fechado-viva.cjs, e a 8e ja traz os dois pares; `noEstado` a desfaz antes
    // (o-caixa-pertence-ao-dia-posterior.cjs chama a-despesa-nao-entra-no-caixa-fechado-posterior.cjs primeiro).
    s.nome !== "20261663000000_a_despesa_nao_entra_no_caixa_fechado.sql" &&
    // A 1675 tem prova própria; noEstado a desfaz antes da cadeia histórica.
    s.nome !==
      "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql" &&
    // A 20261350000000 (a compra online trava o preco e espera a mesma chave) so redefine v23 e v24, em cima da 44; nenhuma
    // das duas e' funcao da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 44 (a-compra-online-trava-posterior.cjs,
    // chamado por desfazerEntregaNaCidadeNaTransacao); aqui sai do rol pela mesma razao da 44 e da 1310.
    s.nome !==
      "20261350000000_a_compra_online_trava_o_preco_e_espera_a_mesma_chave.sql" &&
    // A 20261384000000 (o pedido pago pelo app exige conta) so redefine a v24, em cima da 350; a v24 nao e funcao da 8e. Entra em
    // sucessoras-da-99.cjs so para cair antes da 350 (a-compra-online-trava-posterior.cjs chama pedido-pelo-app-exige-conta-posterior.cjs);
    // aqui sai do rol pela mesma razao da 350.
    s.nome !==
      "20261384000000_o_pedido_pelo_app_exige_conta_e_nao_prende_estoque_de_visitante.sql" &&
    // A 20261390000000 (o lucro do Inicio conta o mes inteiro) e a TERCEIRA sucessora de painel_inicio (99 -> 12 -> 28 -> 390): tem a PROVA
    // PROPRIA do que a 8e, a 17a e a 30a fazem com ela em tests/banco/o-lucro-do-inicio-conta-o-mes-inteiro-viva.cjs e em
    // tests/banco/numeros-do-painel-portao-viva.cjs; `noEstado` a desfaz antes (o-lucro-do-inicio-posterior.cjs), como faz com a 382.
    s.nome !== "20261390000000_o_lucro_do_inicio_conta_o_mes_inteiro.sql" &&
    // A 20261398000000 (o Inicio compara o mes anterior ate a mesma hora) e a QUARTA sucessora de painel_inicio (99 -> 12 -> 28 -> 390 -> 398): tem a
    // PROVA PROPRIA em tests/banco/o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-viva.cjs; `noEstado` a desfaz antes
    // (o-inicio-compara-o-mes-anterior-posterior.cjs), como faz com a 390.
    s.nome !==
      "20261398000000_o_inicio_compara_o_mes_anterior_ate_a_mesma_hora.sql" &&
    // A 20261392000000 (a lista de clientes nao repete ninguem entre as paginas) e a 20261392100000 (a busca do CRM acha o numero
    // com o +55) sao as SEGUNDAS sucessoras de get_admin_customers_paged (99 -> 230 -> 392) e de crm_clientes (99 -> 231 -> 3921):
    // tem a PROVA PROPRIA do que as consultas 101a/101b e 102a/102b fazem com elas (a-lista-de-clientes-nao-repete-ninguem-viva.cjs
    // e a-busca-do-crm-acha-o-numero-com-mais-55-viva.cjs); `noEstado` as desfaz antes (a-busca-de-clientes-posterior.cjs), como faz com a 390.
    s.nome !==
      "20261392000000_a_lista_de_clientes_nao_repete_nem_esconde_ninguem_entre_as_paginas.sql" &&
    s.nome !== "20261392100000_a_busca_do_crm_acha_o_numero_com_mais_55.sql" &&
    // A 20261399993000 (o CRM e a lista de clientes nao contam a mesma pessoa duas vezes) e a TERCEIRA sucessora de get_admin_customers_paged (99 -> 230 -> 392 -> 3993) e tambem
    // redefine crm__nunca_comprou (que nao e da 8e): UMA migration, uma funcao da 8e, com a PROVA PROPRIA em
    // tests/banco/o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-viva.cjs; `noEstado` a desfaz antes (a-busca-de-clientes-posterior.cjs, o rollback dela devolve as duas).
    s.nome !==
      "20261399993000_o_crm_e_a_lista_de_clientes_nao_contam_a_mesma_pessoa_duas_vezes.sql" &&
    // A 20261403000000 (o total comprado do cliente e o mesmo no CRM, na lista e na ficha) e a QUARTA sucessora de get_admin_customers_paged (99 -> 230 -> 392 -> 3993 -> 4030) e a PRIMEIRA de
    // get_admin_user_detail (99 -> 4030): UMA migration, duas funcoes da 8e, com a PROVA PROPRIA em tests/banco/o-total-do-cliente-e-o-mesmo-nas-tres-telas-viva.cjs; `noEstado` a desfaz
    // antes (a-busca-de-clientes-posterior.cjs, o rollback dela devolve as duas de uma vez), como faz com a 3993.
    s.nome !==
      "20261403000000_o_total_comprado_do_cliente_e_o_mesmo_no_crm_na_lista_e_na_ficha.sql" &&
    // A 412 tem prova própria (o-crm-ignora-reembolso-integral-viva.cjs).
    s.nome !== "20261412000000_o_crm_ignora_reembolso_integral.sql" &&
    // A 20261394000000 (o pedido de visitante na entrega tem freio) so redefine a v23 e a v24, em cima da 350 e da 384; nenhuma das duas e' funcao
    // da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 384 (pedido-pelo-app-exige-conta-posterior.cjs chama
    // o-pedido-de-visitante-na-entrega-posterior.cjs); aqui sai do rol pela mesma razao da 384 e da 350.
    s.nome !==
      "20261394000000_o_pedido_de_visitante_na_entrega_tem_freio.sql" &&
    // A 20261394200000 (a v23 recusa o pagamento pelo app) so redefine a v23, em cima da 394000; a v23 nao e' funcao da 8e. Entra em
    // sucessoras-da-99.cjs so para cair antes da 394000 (o-pedido-de-visitante-na-entrega-posterior.cjs chama
    // a-v23-recusa-o-pagamento-pelo-app-posterior.cjs); aqui sai do rol pela mesma razao da 394000.
    s.nome !== "20261394200000_a_v23_recusa_o_pagamento_pelo_app.sql" &&
    // A 20261395000000 (a busca de devolucao acha o numero do pedido) e' sucessora de admin_devolucoes_listar, que a 8e trata: sai do
    // modelo desta prova (que conta as 15 que ele conhece) e `noEstado` a desfaz antes (a-busca-de-devolucao-posterior.cjs), como a 392/3921.
    s.nome !==
      "20261395000000_a_busca_de_devolucao_acha_o_numero_do_pedido.sql" &&
    // A 4058 também só redefine a conferência do cupom, fora da 8e.
    s.nome !== "20261405800000_o_cupom_que_nao_da_desconto_nao_vale.sql" &&
    // A 20261397000000 (o desconto do cupom de porcentagem e' arredondado ao centavo) so redefine a v23, a v24 e a validate_coupon_secure_v2, em cima
    // da 394200, da 394000 e da 208; nenhuma e' funcao da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 394200/394000/208
    // (o-desconto-do-cupom-posterior.cjs); aqui sai do rol pela mesma razao da 394200 e da 394000.
    s.nome !==
      "20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql" &&
    // A 20261399300000 (o estorno em andamento nao e conta vencida) e a QUINTA sucessora de painel_inicio (99 -> 12 -> 28 -> 390 -> 398 -> 3993) e a
    // PRIMEIRA de fin_resumo (99 -> 3993): UMA migration, duas funcoes da 8e, com a PROVA PROPRIA em
    // tests/banco/o-estorno-em-andamento-nao-e-conta-vencida-viva.cjs; `noEstado` a desfaz antes (`desfazerMesAnteriorNaTransacao` chama
    // o-estorno-em-andamento-posterior.cjs primeiro, o rollback dela devolve as duas funcoes de uma vez), como faz com a 398.
    s.nome !==
      "20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql" &&
    // A 20261399600000 (o resultado credita o custo da devolucao de outro mes) e a TERCEIRA sucessora de fin_dre (99 -> 42 -> 382 -> 3996): tem a PROVA PROPRIA do que a 8e, a 45a e a 87a
    // fazem com ela em tests/banco/o-resultado-credita-o-custo-da-devolucao-de-outro-mes-viva.cjs; `noEstado` a desfaz antes (fin-dre-sinal-posterior.cjs chama
    // o-resultado-credita-o-custo-da-devolucao-posterior.cjs primeiro), como faz com a 382.
    s.nome !==
      "20261399600000_o_resultado_credita_o_custo_da_devolucao_de_outro_mes.sql" &&
    // A 4059 tem prova própria; o helper da 3996 desfaz esta sucessora antes do estado histórico.
    s.nome !==
      "20261405900000_o_custo_do_cancelamento_fica_no_mes_da_volta.sql" &&
    // A 1409 tem prova própria em analise-por-categoria-so-conta-pedido-pago-viva.cjs.
    // O helper de categorias a desfaz antes de montar o estado histórico.
    s.nome !== NOME_RELATORIO_DE_CATEGORIAS &&
    // A 1620 (a soma das categorias fecha no centavo) sucede a 1409 e tem a mesma prova própria; o mesmo helper a desfaz primeiro.
    s.nome !== NOME_CATEGORIAS_NO_CENTAVO &&
    // A 1706 (analise por categoria filtra pedidos antes) sucede a 1620 e tem a mesma prova própria; o mesmo helper a desfaz primeiro.
    s.nome !== NOME_CATEGORIAS_FILTRA_PEDIDOS_ANTES &&
    // A 1410 tem prova própria em rotulo-historico-na-lista-e-no-rastreio-viva.cjs.
    // O helper das listas do painel a desfaz antes de montar o estado histórico.
    s.nome !==
      "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql" &&
    // A 1710 sucede a 1410 em get_admin_orders_paged (e as outras 3 funcoes do painel) e tem prova propria em
    // tests/banco/rpcs-paginadas-painel-escala-viva.cjs; o helper de rotulos historicos a desfaz antes.
    s.nome !== "20261710000000_rpcs_paginadas_painel_escala.sql" &&
    // A 20261399900000 (a busca de Pedidos acha o telefone colado com o +55) e a SEGUNDA sucessora de get_admin_orders_paged (99 -> 387 -> 3999) e a 20261399910000
    // (a busca de devolucao ignora o acento) a SEGUNDA de admin_devolucoes_listar (99 -> 395 -> 3999100): tem a PROVA PROPRIA do que as consultas 125a/125b e 126a/126b
    // fazem com elas (a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-viva.cjs e a-busca-de-devolucao-ignora-o-acento-viva.cjs); `noEstado` as desfaz antes
    // (a-busca-de-pedidos-posterior.cjs e a-busca-de-devolucao-posterior.cjs, que chama a-busca-de-devolucao-ignora-o-acento-posterior.cjs primeiro), como a 392/3921.
    s.nome !==
      "20261399900000_a_busca_de_pedidos_acha_o_telefone_colado_com_o_55.sql" &&
    s.nome !== "20261399910000_a_busca_de_devolucao_ignora_o_acento.sql" &&
    // A 20261399930000 (o caixa e a conta recusam valor que nao e numero) e a SEGUNDA sucessora de fin_caixa_abrir (99 -> 370 -> 3999300) e a PRIMEIRA de fin_conta_salvar (99 -> 3999300): UMA
    // migration, duas funcoes da 8e, com a PROVA PROPRIA do que as consultas 128a/128b e a 8e fazem com ela em tests/banco/o-caixa-e-a-conta-recusam-nan-viva.cjs; `noEstado` a desfaz antes
    // (o-caixa-e-a-conta-recusam-nan-posterior.cjs, o rollback dela devolve as duas funcoes de uma vez), como a 370.
    s.nome !==
      "20261399930000_o_caixa_e_a_conta_recusam_valor_que_nao_e_numero.sql" &&
    // A 20261399970000 (o ranking de lucro desconta a devolucao) e a SETIMA sucessora de get_admin_analytics_v2 (99 -> 214 -> 234 -> 242 -> 245 -> 250 -> 251 -> 3997): tem a PROVA PROPRIA
    // do que a 8e, a 35a, a 45a, a 48a, a 53a e a 54a fazem com ela em tests/banco/o-ranking-de-lucro-desconta-a-devolucao-viva.cjs; `noEstado` a desfaz antes
    // (lucro-do-estoque-posterior.cjs chama o-ranking-de-lucro-posterior.cjs primeiro), como faz com a 251.
    s.nome !== "20261399970000_o_ranking_de_lucro_desconta_a_devolucao.sql" &&
    // A 20261399980000 (as listas de Produtos, Pedidos e Cancelados do painel desempatam por id) e a ULTIMA sucessora de get_admin_products_paged (99 -> 213 -> 381 -> 385 -> 3992 -> 3998), de
    // get_admin_orders_paged (99 -> 387 -> 3999 -> 3998) e de get_admin_orders_cancelados_recentes (99 -> 380 -> 3998): UMA migration, tres funcoes da 8e, com a PROVA PROPRIA em
    // tests/banco/as-listas-do-painel-nao-repetem-ninguem-viva.cjs; `noEstado` a desfaz antes (as-listas-do-painel-posterior.cjs, o rollback dela devolve as tres de uma vez).
    s.nome !==
      "20261399980000_as_listas_do_painel_nao_repetem_nem_escondem_ninguem_entre_as_paginas.sql" &&
    // A 20261399985000 (o grafico do Financeiro soma so as contas ativas) e a SEGUNDA sucessora de fin_resumo (99 -> 3993 -> 39985): tem a PROVA PROPRIA em
    // tests/banco/o-grafico-do-financeiro-soma-so-as-contas-ativas-viva.cjs; `noEstado` a desfaz antes (o-grafico-do-financeiro-posterior.cjs), como a 3993.
    s.nome !==
      "20261399985000_o_grafico_do_financeiro_soma_so_as_contas_ativas.sql" &&
    // A 20261402000000 (o Inicio mostra o dinheiro a devolver e a margem do Financeiro) e a sucessora de painel_inicio da 3993 (99 -> 12 -> 28 -> 390 -> 398 -> 3993 -> 1402): tem a PROVA PROPRIA em
    // tests/banco/o-inicio-dinheiro-a-devolver-viva.cjs; `noEstado` a desfaz antes (o-inicio-dinheiro-a-devolver-posterior.cjs), como a 3993.
    s.nome !==
      "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql" &&
    // A 20261399992000 (o item que a lojista marcou "Nao veio" pode ser devolvido de novo) e a SEGUNDA sucessora de devolucao_elegibilidade e de devolucao_detalhe
    // (99 -> 39992) e a de solicitar_devolucao (175 -> 39992): UMA migration, duas funcoes da 8e (a terceira, solicitar_devolucao, nao e' da 8e). A 8e ja a aceita
    // (consulta 8e, CTE sucessoras); `noEstado` a desfaz antes (o-item-que-nao-veio-posterior.cjs, o rollback dela devolve as tres de uma vez), como a 3980.
    s.nome !==
      "20261399992000_o_item_que_nao_veio_pode_ser_devolvido_de_novo.sql" &&
    // A 20261399994000 (o item "Nao veio" fica com a cliente no ranking de lucro) e a OITAVA sucessora de get_admin_analytics_v2 (... -> 251 -> 3997 -> 3994): tem a PROVA PROPRIA do que a 8e, a 35a,
    // a 45a, a 48a, a 53a, a 54a e a 135a fazem com ela em tests/banco/o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-viva.cjs; `noEstado` a desfaz antes (lucro-do-estoque-posterior.cjs
    // chama o-ranking-de-lucro-posterior.cjs, que chama o-item-que-nao-veio-fica-com-a-cliente-posterior.cjs primeiro), como faz com a 3997 e a 251.
    s.nome !==
      "20261399994000_o_item_que_nao_veio_fica_com_a_cliente_no_ranking_de_lucro.sql" &&
    // A 20261399995000 (o lucro do ranking casa com o Financeiro) e a NONA sucessora de get_admin_analytics_v2 (... -> 251 -> 3997 -> 3994 -> 3995): tem a PROVA PROPRIA do que a 8e, a 35a,
    // a 45a, a 48a, a 53a, a 54a, a 135a e a 146a fazem com ela em tests/banco/o-lucro-do-ranking-casa-com-o-financeiro-viva.cjs; `noEstado` a desfaz antes (lucro-do-estoque-posterior.cjs chama
    // o-ranking-de-lucro-posterior.cjs, que chama o-item-que-nao-veio-fica-com-a-cliente-posterior.cjs, que chama o-lucro-do-ranking-casa-com-o-financeiro-posterior.cjs primeiro).
    s.nome !==
      "20261399995000_o_lucro_do_ranking_casa_com_o_financeiro_pedido_a_pedido.sql" &&
    // A 20261399997000 (o pedido guarda quem vai receber) so redefine a v23 e a v24, em cima da 397; nenhuma e funcao da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 397
    // (o-desconto-do-cupom-posterior.cjs chama o-pedido-guarda-quem-vai-receber-posterior.cjs primeiro); aqui sai do rol pela mesma razao da 397.
    s.nome !== "20261399997000_o_pedido_guarda_quem_vai_receber.sql" &&
    // A 20261696000000 (o pedido sem item e recusado) so redefine a v23 e a v24, em cima da 3997; nenhuma e funcao da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 3997
    // (o-pedido-guarda-quem-vai-receber-posterior.cjs chama o-pedido-sem-item-e-recusado-posterior.cjs primeiro); aqui sai do rol pela mesma razao da 3997.
    s.nome !== "20261696000000_pedido_sem_item_e_recusado.sql" &&
    // A 20261404000000 (a observacao da inspecao da devolucao e so da loja) e a TERCEIRA sucessora de devolucao_detalhe (99 -> 3992 -> 404): tem a PROVA PROPRIA em
    // tests/banco/a-observacao-da-inspecao-so-a-loja-ve-viva.cjs; `noEstado` a desfaz antes (a-observacao-da-inspecao-posterior.cjs, o rollback dela devolve o corpo da 3992 e o GRANT de tabela inteira), como a 3992.
    s.nome !== "20261404000000_a_observacao_da_inspecao_so_a_loja_ve.sql" &&
    // A 20261405400000 (a devolucao integral com cupom nao perde o centavo) so redefine solicitar_devolucao, em cima da 3992; nao e funcao da 8e. Entra em sucessoras-da-99.cjs so para cair antes da 3992
    // (o-item-que-nao-veio-posterior.cjs chama a-devolucao-integral-nao-perde-o-centavo-do-cupom-posterior.cjs primeiro); aqui sai do rol pela mesma razao da 3997.
    s.nome !==
      "20261405400000_a_devolucao_integral_nao_perde_o_centavo_do_cupom.sql" &&
    // A 20261658000000 (o frete de ida so volta com reembolso) e a TERCEIRA sucessora de devolucao_elegibilidade (99 -> 3992 -> 1658) e a
    // de solicitar_devolucao sobre a 5400 (esta nao e da 8e). A 8e ja a aceita (consulta 8e, CTE sucessoras); `noEstado` a desfaz antes
    // (o-item-que-nao-veio-posterior.cjs chama a-devolucao-integral-nao-perde-o-centavo-do-cupom-posterior.cjs, que chama
    // o-frete-de-ida-so-volta-com-reembolso-posterior.cjs primeiro; o rollback dela devolve as duas de uma vez), como a 3992.
    s.nome !== "20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql" &&
    // A 1676 tem a prova própria 229a/229b; a 8e já aceita a nova elegibilidade.
    s.nome !== "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql",
);

const REPO = path.resolve(__dirname, "..", "..");
process.chdir(REPO);
const MIGRATIONS = path.join(REPO, "supabase", "migrations");
const CONSULTA = "8e-conferir-92-a-202-aplicado";
const SQL_8E = fs.readFileSync(
  path.join(REPO, "scripts", "publicacao", "consultas", `${CONSULTA}.sql`),
  "utf8",
);
// eslint-disable-next-line security/detect-non-literal-require -- caminho constante do próprio teste
const CONF = require(
  path.join(REPO, "scripts", "publicacao", "conferir-banco.cjs"),
);
const N = CONF.ROL_DA_8E.length;

// As sucessoras, pelo nome da função. Os hashes (vigente = o da 99, desta = o da
// sucessora) vêm do PREFLIGHT de cada migration, lidos pelo módulo; nenhum
// literal solto aqui.
const fnDe = (s) =>
  s.assinatura.slice("public.".length, s.assinatura.indexOf("("));
// A CADEIA de cada função, em ordem de aplicação: painel_inicio = [12, 28] (o `hashVigente` da 28 é
// o `hashDesta` da 12), get_admin_analytics_v2 = [14, 34] (idem: o `hashVigente` da 34 é o `hashDesta`
// da 14), crm_visao = [27, 32] (idem: o `hashVigente` da 32 é o `hashDesta` da 27),
// get_admin_customers_paged = [30], crm_clientes = [31], registrar_venda_presencial = [35, 49],
// upsert_store_config = [39], fin_lancamento_salvar = [46], fin_caixa_abrir = [370], get_admin_orders_cancelados_recentes = [380], get_admin_orders_paged = [387].
// O representante de cada função é o ÚLTIMO elo (o topo da cadeia); o corpo da 99 é o `hashVigente` do PRIMEIRO.
const CADEIAS = new Map();
for (const s of SUCESSORAS_DA_99)
  CADEIAS.set(fnDe(s), [...(CADEIAS.get(fnDe(s)) ?? []), s]);
const topo = (fn) => CADEIAS.get(fn).at(-1);
const PAINEL = topo("painel_inicio");
const PAINEL_12 = CADEIAS.get("painel_inicio")[0];
const ANALYTICS = topo("get_admin_analytics_v2");
const ANALYTICS_14 = CADEIAS.get("get_admin_analytics_v2")[0];
const CRM = topo("crm_visao");
const CRM_27 = CADEIAS.get("crm_visao")[0];
const CLIENTES = topo("get_admin_customers_paged");
const CRMC = topo("crm_clientes");
const VENDA = topo("registrar_venda_presencial");
const VENDA_35 = CADEIAS.get("registrar_venda_presencial")[0];
const UPSERT = topo("upsert_store_config");
const LANCAMENTO = topo("fin_lancamento_salvar");
const CAIXA = topo("fin_caixa_abrir");
const CANCELADOS = topo("get_admin_orders_cancelados_recentes");
const LISTA_DE_PEDIDOS = topo("get_admin_orders_paged");
assert.ok(
  SUCESSORAS_DA_99.length === 15 &&
    CADEIAS.size === 11 &&
    CADEIAS.get("painel_inicio").length === 2 &&
    PAINEL_12.hashDesta === PAINEL.hashVigente &&
    CADEIAS.get("get_admin_analytics_v2").length === 2 &&
    ANALYTICS_14.hashDesta === ANALYTICS.hashVigente &&
    CADEIAS.get("crm_visao").length === 2 &&
    CRM_27.hashDesta === CRM.hashVigente &&
    CADEIAS.get("get_admin_customers_paged").length === 1 &&
    CADEIAS.get("crm_clientes").length === 1 &&
    CADEIAS.get("registrar_venda_presencial").length === 2 &&
    VENDA_35.hashDesta === VENDA.hashVigente &&
    CADEIAS.get("upsert_store_config").length === 1 &&
    CADEIAS.get("fin_lancamento_salvar").length === 1 &&
    CADEIAS.get("fin_caixa_abrir").length === 1 &&
    CADEIAS.get("get_admin_orders_cancelados_recentes").length === 1 &&
    CADEIAS.get("get_admin_orders_paged").length === 1,
  "as sucessoras da 99 deixaram de ser a 20261212 + 20261228 (painel_inicio), a 20261214 + 20261234 (get_admin_analytics_v2), a 20261227 + 20261232 (crm_visao), a 20261230 (get_admin_customers_paged), a 20261231 (crm_clientes), a 20261235 + 20261249 (registrar_venda_presencial) , a 20261239 (upsert_store_config), a 20261246 (fin_lancamento_salvar), a 20261370 (fin_caixa_abrir), a 20261380 (get_admin_orders_cancelados_recentes) e a 20261387 (get_admin_orders_paged): reveja a 8e e esta prova",
);
const FUNCOES = [
  PAINEL,
  ANALYTICS,
  CRM,
  CLIENTES,
  CRMC,
  VENDA,
  UPSERT,
  LANCAMENTO,
  CAIXA,
  CANCELADOS,
  LISTA_DE_PEDIDOS,
];
/** O corpo da 99 da função (o `esperado` da 8e), o `hashVigente` do primeiro elo da cadeia. */
const h99 = (s) => CADEIAS.get(fnDe(s))[0].hashVigente;
/** Todo corpo que a 8e aceita para a função: o da 99 e o de cada elo da cadeia. */
const aceitosDe = (s) => [
  h99(s),
  ...CADEIAS.get(fnDe(s)).map((x) => x.hashDesta),
];
const item = (s) => `corpo final ${fnDe(s)}`;
const OUTRA = new Map([
  [PAINEL, ANALYTICS],
  [ANALYTICS, CRM],
  [CRM, CLIENTES],
  [CLIENTES, CRMC],
  [CRMC, VENDA],
  [VENDA, UPSERT],
  [UPSERT, LANCAMENTO],
  [LANCAMENTO, PAINEL],
  [CAIXA, PAINEL],
  [CANCELADOS, PAINEL],
  [LISTA_DE_PEDIDOS, PAINEL],
]);

const REF = "gnjsrucsmjkajijrakzr";
const SHA40 = "e".repeat(40);
const SUF = `${process.pid.toString(36)}${Date.now().toString(36).slice(-5)}`;
const RO = `p8e_ro_${SUF}`;

let resultados = 0;
function ok(msg) {
  resultados += 1;
  console.log(`  ok ${resultados}. ${msg}`);
}
const lerMigracao = (nome) =>
  fs.readFileSync(path.join(MIGRATIONS, nome), "utf8");
const reprovadas = (rows) =>
  rows
    .filter((r) => r.ok !== true)
    .map((r) => r.item)
    .sort();
function linha(rows, nome) {
  const l = rows.filter((r) => r.item === nome);
  assert.equal(l.length, 1, `esperava 1 linha de "${nome}", achei ${l.length}`);
  return l[0];
}

// ---------------------------------------------------------------------------
// Estado: montado numa transação desfeita; a consulta como papel só-leitura
// ---------------------------------------------------------------------------
async function hashVivo(c, assinatura) {
  const r = await c.query(
    `SELECT md5(replace(prosrc, E'\\r', '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)`,
    [assinatura],
  );
  return r.rows[0] ? r.rows[0].h : null;
}
/** GUARDA do estado: o corpo vivo de cada função é o pedido. */
async function exigirHashes(c, rotulo, esperados) {
  for (const s of FUNCOES)
    assert.equal(
      await hashVivo(c, s.assinatura),
      esperados.get(s),
      `${rotulo}: ${fnDe(s)}`,
    );
}
/** O estado em que SO as funcoes de `mantidas` estao no topo da cadeia; as outras, no corpo da 99. */
const hashesCom = (mantidas, painelNo = PAINEL) =>
  new Map(
    FUNCOES.map((s) => [
      s,
      !mantidas.includes(s)
        ? h99(s)
        : s === PAINEL
          ? painelNo.hashDesta
          : s.hashDesta,
    ]),
  );

/**
 * BEGIN; `montar` (como o dono da conexão); SET LOCAL ROLE só-leitura e a
 * transação somente leitura; cada texto de consulta; ROLLBACK. Devolve as linhas
 * de cada texto e o que `montar` devolveu.
 */
let C; // a conexão única com o clone do rodar-isolado
async function noEstado(montar, textos = [SQL_8E]) {
  await C.query("BEGIN");
  try {
    // A 20261693000000 (o aviso em massa nao conta a equipe da loja) sucede a 99 nas duas funcoes do push: sai PRIMEIRO (so se no ar).
    await require("./o-aviso-em-massa-nao-conta-a-equipe-posterior.cjs").desfazerAvisoSemAEquipeNaTransacao(
      C,
    );
    // A 20261691000000 (a taxa de devolucao nao conta o cancelado antes do envio) sucede a 32 em crm_visao: sai PRIMEIRO (so se no ar).
    await require("./a-taxa-de-devolucao-nao-conta-o-cancelado-posterior.cjs").desfazerTaxaSemCanceladoNaTransacao(
      C,
    );
    await require("./origem-da-devolucao-posterior.cjs").desfazerOrigemDaDevolucaoNaTransacao(
      C,
    );
    // A 20261654000000 (o caixa pertence ao dia em que abriu) sucede a 246 em fin_lancamento_salvar e a 99 em fin_lancamento_baixar: sai PRIMEIRO
    // (ordem inversa da aplicacao; so se no ar). O rollback dela devolve as quatro funcoes de uma vez.
    await require("./o-caixa-pertence-ao-dia-posterior.cjs").desfazerCaixaDoDiaDaAberturaNaTransacao(
      C,
    );
    await desfazerRelatorioDeCategoriasNaTransacao(C);
    // A 20261404000000 (a observacao da inspecao e so da loja) sucede o corpo da 3992 (devolucao_detalhe) e o GRANT de public.devolucoes: sai ANTES da 3992 (so se no ar).
    await require("./a-observacao-da-inspecao-posterior.cjs").desfazerAObservacaoDaInspecaoNaTransacao(
      C,
    );
    // A 20261399992000 (o item que nao veio pode ser devolvido de novo) sucede os corpos da 99 (devolucao_elegibilidade, devolucao_detalhe) e da 175 (solicitar_devolucao): sai PRIMEIRO (so se no ar).
    await require("./o-item-que-nao-veio-posterior.cjs").desfazerOItemQueNaoVeioNaTransacao(
      C,
    );
    // A 20261399980000 (as listas do painel desempatam por id) sucede os corpos da 3992, da 3999 e da 380: sai PRIMEIRO (ordem inversa da aplicacao; so se no ar).
    await require("./as-listas-do-painel-posterior.cjs").desfazerListasDoPainelNaTransacao(
      C,
    );
    // A 20261399985000 (o grafico do Financeiro soma so as contas ativas) sucede o fin_resumo da 3993: sai PRIMEIRO (so se no ar).
    await require("./o-grafico-do-financeiro-posterior.cjs").desfazerGraficoDoFinanceiroNaTransacao(
      C,
    );
    // A 20261402000000 (o Inicio mostra o dinheiro a devolver) sucede o painel_inicio da 3993: sai PRIMEIRO (so se no ar).
    await require("./o-inicio-dinheiro-a-devolver-posterior.cjs").desfazerInicioDinheiroADevolverNaTransacao(
      C,
    );
    // A 20261399930000 (o caixa e a conta recusam valor que nao e numero) sucede a 370 em fin_caixa_abrir e a 99 em fin_conta_salvar: sai PRIMEIRO (ordem inversa da aplicacao; so se no ar).
    await require("./o-caixa-e-a-conta-recusam-nan-posterior.cjs").desfazerCaixaEContaSemNanNaTransacao(
      C,
    );
    await require("./pdv-total-conferido-posterior.cjs").desfazerTotalConferidoNaTransacao(
      C,
    );
    await devolverAoEstadoAnteriorAoCustoDoDia(C);
    await desfazerEntregaNaCidadeNaTransacao(C);
    // A 20261398 (o Inicio compara o mes anterior ate a mesma hora) sucede a 390 em painel_inicio: sai PRIMEIRO, antes de qualquer montagem desta prova.
    await require("./o-inicio-compara-o-mes-anterior-posterior.cjs").desfazerMesAnteriorNaTransacao(
      C,
    );
    // A 20261390 (o lucro do Inicio conta o mes inteiro) sucede a 28 em painel_inicio: sai antes de qualquer montagem desta prova.
    await require("./o-lucro-do-inicio-posterior.cjs").desfazerLucroDoInicioNaTransacao(
      C,
    );
    // A 20261399993000 sucede a 392 em get_admin_customers_paged (e troca crm__nunca_comprou): sai junto com a 392 e a 3921, a mais nova antes (a-busca-de-clientes-posterior.cjs).
    // Depois dela, a 20261392000000 e a 20261392100000 sucedem a 230 e a 231: saem antes de qualquer montagem desta prova.
    await require("./a-busca-de-clientes-posterior.cjs").desfazerBuscaDeClientesPosteriorNaTransacao(
      C,
    );
    // A 20261397000000 (o desconto do cupom e' arredondado ao centavo) sucede a v23/v24 e a validate: sai antes de qualquer montagem (so se no ar).
    await require("./o-desconto-do-cupom-posterior.cjs").desfazerODescontoDoCupomNaTransacao(
      C,
    );
    // A 20261399900000 (a busca de Pedidos acha o telefone colado com o +55) sucede a 387 em get_admin_orders_paged: sai antes de qualquer montagem (so se no ar).
    await require("./a-busca-de-pedidos-posterior.cjs").desfazerBuscaDePedidosNaTransacao(
      C,
    );
    // A 20261399910000 (a busca de devolucao ignora o acento) sai primeiro, DENTRO do helper abaixo; depois a 20261395000000.
    // A 20261395000000 (a busca de devolucao acha o numero do pedido) sucede a 99 em admin_devolucoes_listar: sai antes de qualquer montagem.
    await require("./a-busca-de-devolucao-posterior.cjs").desfazerBuscaDeDevolucaoNaTransacao(
      C,
    );
    const montado = montar ? await montar(C) : undefined;
    await C.query(`SET LOCAL ROLE ${RO}`);
    await C.query("SET LOCAL transaction_read_only = on");
    assert.equal(
      (await C.query("SHOW transaction_read_only")).rows[0]
        .transaction_read_only,
      "on",
    );
    const saidas = [];
    for (const texto of textos) {
      assert.equal(CONF.contarStatements(texto), 1, "exatamente 1 statement");
      const r = await C.query(texto);
      assert.deepEqual(
        r.fields.map((f) => f.name),
        ["item", "esperado", "vivo", "ok"],
        "colunas item/esperado/vivo/ok",
      );
      saidas.push(r.rows);
    }
    return { rows: saidas[0], saidas, montado };
  } finally {
    await C.query("ROLLBACK");
  }
}

// --- as montagens -----------------------------------------------------------
const ARVORE = async (c) => exigirHashes(c, "árvore", hashesCom(FUNCOES));
const ESTADO_99 = async (c) => {
  await ARVORE(c);
  const desfeitas = await desfazerSucessorasDa99(c);
  assert.deepEqual(
    desfeitas,
    SUCESSORAS_DA_99.map((s) => s.nome).reverse(),
    "as quinze sucessoras tinham de estar no ar e sair",
  );
  await exigirHashes(c, "estado 99", hashesCom([]));
};
/** Desfaz UMA sucessora pelo rollback-manual dela (o preflight dele exige o desta). */
const desfazerUma = (s) => async (c) => {
  assert.equal(await hashVivo(c, s.assinatura), s.hashDesta, s.nome);
  await c.query(lerMigracao(s.rollback));
  assert.equal(
    await hashVivo(c, s.assinatura),
    s.hashVigente,
    `${s.rollback} não devolveu o corpo anterior na cadeia`,
  );
};
/** O painel PARADO NA 12 (a 28 desfeita): o intermediário da cadeia segue aceito. */
const PAINEL_NA_12 = async (c) => {
  await ARVORE(c);
  await desfazerUma(PAINEL)(c);
  await exigirHashes(
    c,
    "painel na 12",
    hashesCom(
      FUNCOES.filter((s) => s !== PAINEL),
      PAINEL_12,
    ).set(PAINEL, PAINEL_12.hashDesta),
  );
};
/** O analytics PARADO NA 14 (a 34 desfeita): o intermediário da cadeia segue aceito. */
const ANALYTICS_NA_14 = async (c) => {
  await ARVORE(c);
  await desfazerUma(ANALYTICS)(c);
  await exigirHashes(
    c,
    "analytics na 14",
    hashesCom(FUNCOES.filter((s) => s !== ANALYTICS)).set(
      ANALYTICS,
      ANALYTICS_14.hashDesta,
    ),
  );
};
/** O CRM PARADO NA 27 (a 32 desfeita): o intermediário da cadeia segue aceito. */
const CRM_NA_27 = async (c) => {
  await ARVORE(c);
  await desfazerUma(CRM)(c);
  await exigirHashes(
    c,
    "crm na 27",
    hashesCom(FUNCOES.filter((s) => s !== CRM)).set(CRM, CRM_27.hashDesta),
  );
};
/** A venda PARADA NA 35 (a 249 desfeita): prova o elo intermediario da trava. */
const VENDA_NA_35 = async (c) => {
  await ARVORE(c);
  await desfazerUma(VENDA)(c);
  await exigirHashes(
    c,
    "venda na 35",
    hashesCom(FUNCOES).set(VENDA, VENDA_35.hashDesta),
  );
};
/** SÓ `mantida` no ar (no topo da sua cadeia): todas as outras voltam à 99, desfeitas pelo
 * rollback-manual de cada elo, do topo para a base da cadeia. */
const SO = (mantida, rotulo) => async (c) => {
  await ARVORE(c);
  for (const [fn, cadeia] of CADEIAS)
    if (fn !== fnDe(mantida))
      for (const elo of [...cadeia].reverse()) await desfazerUma(elo)(c);
  await exigirHashes(c, rotulo, hashesCom([mantida]));
};
const SO_14 = SO(ANALYTICS, "só 14");
const SO_27 = SO(CRM, "só 27 + 32");
const SO_30 = SO(CLIENTES, "só 30");
const SO_31 = SO(CRMC, "só 31");
const SO_35_49 = SO(VENDA, "so 35 + 49");
const SO_35 = async (c) => {
  await SO_35_49(c);
  await desfazerUma(VENDA)(c);
  await exigirHashes(
    c,
    "so 35",
    hashesCom([VENDA]).set(VENDA, VENDA_35.hashDesta),
  );
};
const SO_39 = SO(UPSERT, "só 39");
const SO_46 = SO(LANCAMENTO, "só 46");
const SO_370 = SO(CAIXA, "só 370");
const SO_380 = SO(CANCELADOS, "só 380");
const SO_387 = SO(LISTA_DE_PEDIDOS, "só 387");
const ESTADOS = [
  [
    "árvore inteira (12, 28, 14, 34, 27, 32, 30, 31, 35, 39, 46, 49, 370, 380 e 387 no ar)",
    ARVORE,
  ],
  ["estado da 20261199 (as quinze sucessoras desfeitas)", ESTADO_99],
  ["painel parado na 20261212 (a 20261228 desfeita)", PAINEL_NA_12],
  ["analytics parado na 20261214 (a 20261234 desfeita)", ANALYTICS_NA_14],
  ["crm parado na 20261227 (a 20261232 desfeita)", CRM_NA_27],
  ["misto: só a 20261214 + 20261234 (as outras desfeitas)", SO_14],
  ["misto: só a 20261227 + 20261232 (as outras desfeitas)", SO_27],
  ["misto: só a 20261230 (as outras desfeitas)", SO_30],
  ["misto: só a 20261231 (as outras desfeitas)", SO_31],
  ["venda parada na 20261235 (a 20261249 desfeita)", VENDA_NA_35],
  ["misto: so a 20261235 + 20261249 (as outras desfeitas)", SO_35_49],
  ["misto: só a 20261235 (as outras desfeitas)", SO_35],
  ["misto: só a 20261239 (as outras desfeitas)", SO_39],
  ["misto: só a 20261246 (as outras desfeitas)", SO_46],
  ["misto: só a 20261370 (as outras desfeitas)", SO_370],
  ["misto: só a 20261380 (as outras desfeitas)", SO_380],
  ["misto: só a 20261387 (as outras desfeitas)", SO_387],
];

/** CREATE OR REPLACE com o texto de pg_get_functiondef e o corpo transformado
 * (cabeçalho, atributos e ACL intactos). */
async function reescreverCorpo(c, assinatura, transformar) {
  const def = (
    await c.query("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
      assinatura,
    ])
  ).rows[0].d;
  assert.ok(def, `${assinatura}: sem definição`);
  const i = def.indexOf("$function$");
  const j = def.lastIndexOf("$function$");
  assert.ok(i > 0 && j > i, "pg_get_functiondef sem $function$");
  const corpo = def.slice(i + "$function$".length, j);
  const novo = transformar(corpo);
  assert.notEqual(novo, corpo, `${assinatura}: a transformação não mudou nada`);
  await c.query(def.slice(0, i + "$function$".length) + novo + def.slice(j));
}
/** Corpo ESTRANHO: um comentário a mais (inócuo). GUARDA: o md5 vivo não é aceito. */
const corpoEstranho = (assinatura, aceitos) => async (c) => {
  await reescreverCorpo(
    c,
    assinatura,
    (corpo) => `\n-- corpo estranho (prova da 8e)\n${corpo}`,
  );
  const h = await hashVivo(c, assinatura);
  assert.match(String(h), /^[0-9a-f]{32}$/);
  assert.ok(!aceitos.includes(h), `${assinatura}: o estranho caiu num aceito`);
  return h;
};
/** AUSENTE: DROP. GUARDA: nenhuma função com o nome em public. */
const ausente = (s) => async (c) => {
  await c.query(`DROP FUNCTION ${s.assinatura}`);
  const r = await c.query(
    `SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname = $1`,
    [fnDe(s)],
  );
  assert.equal(r.rows[0].n, 0, `${fnDe(s)}: o DROP não tirou a função`);
};
/** SOBRECARGA extra com o MESMO corpo (cada md5 sozinho seria aceito). GUARDA: 2
 * sobrecargas, corpos iguais. */
const sobrecarga = (s) => async (c) => {
  const def = (
    await c.query("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
      s.assinatura,
    ])
  ).rows[0].d;
  const cab = `FUNCTION public.${fnDe(s)}(`;
  const i = def.indexOf(cab);
  assert.ok(i > 0, `${fnDe(s)}: cabeçalho não achado`);
  const k = i + cab.length;
  const isca = def[k] === ")" ? "p_isca_8e text" : "p_isca_8e text, ";
  await c.query(def.slice(0, k) + isca + def.slice(k));
  const r = await c.query(
    `SELECT count(*)::int AS n, count(DISTINCT md5(replace(p.prosrc, E'\\r', '')))::int AS d
       FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname = $1`,
    [fnDe(s)],
  );
  assert.deepEqual(r.rows[0], { n: 2, d: 1 }, `${fnDe(s)}: a isca não entrou`);
};
/** O corpo da sucessora da OUTRA função no lugar do desta (o aceito é POR função).
 * Sem validar o corpo (check_function_bodies = off, só nesta transação). GUARDA: o
 * md5 vivo é o aceito da outra. */
const corpoDaOutra = (s) => async (c) => {
  const doadora = OUTRA.get(s);
  assert.equal(await hashVivo(c, doadora.assinatura), doadora.hashDesta);
  const corpo = (
    await c.query(
      "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)",
      [doadora.assinatura],
    )
  ).rows[0].prosrc;
  await c.query("SET LOCAL check_function_bodies = off");
  await reescreverCorpo(c, s.assinatura, () => corpo);
  assert.equal(await hashVivo(c, s.assinatura), doadora.hashDesta);
};
const em =
  (...passos) =>
  async (c) => {
    let ultimo;
    for (const p of passos) ultimo = await p(c);
    return ultimo;
  };

// ---------------------------------------------------------------------------
// O PORTÃO e a pré-checagem do ledger
// ---------------------------------------------------------------------------
let PORTAO; // módulo ESM do portão (carregado em main)
let relogio = Date.parse("2026-10-09T12:00:00Z");
async function estadoNoPortao(rows) {
  relogio += 1000;
  const linhaDeVeredito = veredito(rows);
  return (
    await PORTAO.evidenciaDaProva({
      consulta: CONSULTA,
      projeto: "savy",
      ref: REF,
      sha: SHA40,
      topo: SHA40,
      validadeHoras: 6,
      agora: relogio + 60000,
      deps: {
        listarRuns: async (wf) =>
          wf === "conferir-banco-da-loja.yml"
            ? [
                {
                  databaseId: 1,
                  displayTitle: `conferir ${CONSULTA} em savy`,
                  headSha: SHA40,
                  createdAt: new Date(relogio).toISOString(),
                  conclusion: "success",
                  status: "completed",
                },
              ]
            : [],
        logDoRun: async () => `saida do job\n${linhaDeVeredito ?? ""}\n`,
        arvoreIgual: async () => true,
      },
    })
  ).estado;
}
const veredito = (rows) =>
  CONF.veredictoDaConsulta({
    consulta: CONSULTA,
    ref: REF,
    sha: SHA40,
    linhas: rows,
  });
const preChecagem = (rows) =>
  CONF.conferirRolFechado({
    faixa: "92-202",
    nomeConsulta: "8e",
    linhas: rows,
    rol: CONF.ROL_DA_8E,
  });

/** Formato de TODA resposta: o rol fechado EXATO (mesmo nº de linhas), `ok`
 * booleano, `ok=false` primeiro. */
function exigirFormato(rotulo, rows) {
  assert.equal(rows.length, N, `${rotulo}: nº de linhas`);
  assert.equal(
    CONF.estruturaDoRolFechado(rows, CONF.ROL_DA_8E),
    null,
    `${rotulo}: o rol fechado do código tem de ser EXATAMENTE o que a consulta devolveu`,
  );
  for (const r of rows) {
    assert.equal(typeof r.ok, "boolean", `${rotulo}: ok não booleano`);
    assert.deepEqual(
      [typeof r.item, typeof r.esperado, typeof r.vivo],
      ["string", "string", "string"],
      `${rotulo}: item/esperado/vivo têm de ser texto`,
    );
  }
  const oks = rows.map((r) => r.ok);
  assert.deepEqual(
    oks,
    [...oks].sort((a, b) => Number(a) - Number(b)),
    `${rotulo}: ok=false primeiro`,
  );
}
/** POSITIVA: nada reprova, as duas linhas mostram o hash da 99 no `vivo`, o
 * veredito sai com rol=ok, o portão dá POSITIVA e a pré-checagem aceita. */
async function exigirPositiva(rotulo, rows) {
  exigirFormato(rotulo, rows);
  assert.deepEqual(reprovadas(rows), [], `${rotulo}: nada podia reprovar`);
  for (const s of FUNCOES) {
    const l = linha(rows, item(s));
    assert.equal(l.esperado, h99(s), `${rotulo}: esperado de ${item(s)}`);
    assert.equal(l.vivo, l.esperado, `${rotulo}: vivo de ${item(s)}`);
  }
  assert.ok(
    veredito(rows).endsWith(`linhas=${N} ok_false=0 ok_nao_booleano=0 rol=ok`),
    `${rotulo}: veredito ${veredito(rows)}`,
  );
  assert.equal(await estadoNoPortao(rows), "POSITIVA", rotulo);
  preChecagem(rows);
}
/** NEGATIVA: reprova EXATAMENTE `esperadas`, o portão NUNCA dá POSITIVA e a
 * pré-checagem do ledger LANÇA (o backfill não grava). */
async function exigirReprovadas(rotulo, rows, esperadas) {
  exigirFormato(rotulo, rows);
  assert.deepEqual(
    reprovadas(rows),
    [...esperadas].sort(),
    `${rotulo}: reprovou ${JSON.stringify(reprovadas(rows))}, esperava ${JSON.stringify(esperadas)}`,
  );
  assert.ok(
    veredito(rows).endsWith(
      `linhas=${N} ok_false=${esperadas.length} ok_nao_booleano=0 rol=ok`,
    ),
    `${rotulo}: veredito ${veredito(rows)}`,
  );
  assert.equal(await estadoNoPortao(rows), "NEGATIVA", rotulo);
  assert.throws(
    () => preChecagem(rows),
    /pré-checagem do ledger 92-202 falhou: 8e tem "corpo final /,
    `${rotulo}: a pré-checagem do ledger aceitou um negativo`,
  );
}

// ---------------------------------------------------------------------------
// Mutantes do texto da consulta
// ---------------------------------------------------------------------------
function trocar(rotulo, trocas) {
  let sql = SQL_8E;
  for (const [de, para] of trocas) {
    assert.ok(
      sql.includes(de),
      `${rotulo}: o trecho a mutar não existe: ${de}`,
    );
    const novo = sql.replace(de, () => para);
    assert.notEqual(novo, sql);
    sql = novo;
  }
  return sql;
}
/** Com o mutante, um POSITIVO deixa de ser positivo (a prova ficaria vermelha). */
async function mutantePositivo(rotulo, trocas, montar) {
  const {
    saidas: [real, mutante],
  } = await noEstado(montar, [SQL_8E, trocar(rotulo, trocas)]);
  await exigirPositiva(`${rotulo} (consulta real)`, real);
  let pego = false;
  try {
    await exigirPositiva(`mutante ${rotulo}`, mutante);
  } catch (e) {
    pego = true;
    assert.ok(e instanceof assert.AssertionError, String(e));
  }
  assert.ok(pego, `${rotulo}: o MUTANTE do caso positivo passou despercebido`);
}
/** Com o mutante, um NEGATIVO deixa de reprovar o que devia (e fica MAIS verde). */
async function mutanteNegativo(rotulo, trocas, montar, esperadas) {
  const {
    saidas: [real, mutante],
  } = await noEstado(montar, [SQL_8E, trocar(rotulo, trocas)]);
  await exigirReprovadas(`${rotulo} (consulta real)`, real, esperadas);
  let pego = false;
  try {
    await exigirReprovadas(`mutante ${rotulo}`, mutante, esperadas);
  } catch (e) {
    pego = true;
    assert.ok(e instanceof assert.AssertionError, String(e));
  }
  assert.ok(pego, `${rotulo}: o MUTANTE passou despercebido`);
  assert.ok(
    reprovadas(mutante).length < reprovadas(real).length,
    `${rotulo}: o mutante não afrouxou nada`,
  );
}

// ---------------------------------------------------------------------------
async function main() {
  conferirLista();
  PORTAO = await import(
    pathToFileURL(path.join(REPO, "scripts", "frota", "publicar-release.mjs"))
      .href
  );
  C = new Client({ connectionString: lerDatabaseUrlEfemera() });
  await C.connect();
  // O papel só-leitura é do CLUSTER; nome único, removido no finally.
  await C.query(`CREATE ROLE ${RO} NOLOGIN BYPASSRLS`);
  try {
    await C.query(`GRANT pg_read_all_data TO ${RO}`);
    await provar();
  } finally {
    await C.query("ROLLBACK").catch(() => {});
    await C.query(`DROP ROLE IF EXISTS ${RO}`).catch(() => {});
    await C.end().catch(() => {});
  }
  console.log(`\nportao-8e-aceita-sucessoras-viva: ${resultados} ok`);
}

async function provar() {
  // ------------------------------------------------------------- POSITIVOS
  const respostas = [];
  for (const [rotulo, montar] of ESTADOS) {
    const { rows } = await noEstado(montar);
    await exigirPositiva(rotulo, rows);
    respostas.push(rows);
    ok(
      `positiva — ${rotulo}: ${rows.length}/${N} linhas ok=true, rol exato, portão POSITIVA, pré-checagem do ledger aceita`,
    );
  }
  for (const rows of respostas.slice(1))
    assert.deepEqual(rows, respostas[0], "os estados respondem igual");
  ok(
    "os dezessete estados (arvore, 99, painel na 12, analytics na 14, crm na 27, venda na 35, so 14+34, so 27+32, so 30, so 31, so 35+49, so 35, so 39, so 46, so 370, so 380, so 387) dão a MESMA resposta linha a linha (o vivo aceito mostra o esperado = hash da 99)",
  );

  // ------------------------------------------------------------- NEGATIVOS
  for (const s of FUNCOES) {
    const aceitos = aceitosDe(s);
    {
      const { rows, montado: h } = await noEstado(
        em(ARVORE, corpoEstranho(s.assinatura, aceitos)),
      );
      await exigirReprovadas(`${fnDe(s)} estranho`, rows, [item(s)]);
      assert.equal(
        linha(rows, item(s)).vivo,
        h,
        "o vivo mostra o md5 estranho",
      );
      assert.equal(linha(rows, item(s)).esperado, h99(s));
    }
    {
      const { rows } = await noEstado(em(ARVORE, ausente(s)));
      await exigirReprovadas(`${fnDe(s)} ausente`, rows, [item(s)]);
      assert.equal(linha(rows, item(s)).vivo, "AUSENTE");
    }
    {
      const { rows } = await noEstado(em(ARVORE, sobrecarga(s)));
      await exigirReprovadas(`${fnDe(s)} sobrecarga`, rows, [item(s)]);
      assert.equal(
        linha(rows, item(s)).vivo,
        `${s.hashDesta},${s.hashDesta}`,
        "a sobrecarga sai como os dois md5 com vírgula",
      );
    }
    {
      const { rows } = await noEstado(em(ARVORE, corpoDaOutra(s)));
      await exigirReprovadas(`${fnDe(s)} com o corpo da outra`, rows, [
        item(s),
      ]);
      assert.equal(linha(rows, item(s)).vivo, OUTRA.get(s).hashDesta);
    }
    {
      const { rows } = await noEstado(
        em(ESTADO_99, corpoEstranho(s.assinatura, aceitos)),
      );
      await exigirReprovadas(`${fnDe(s)} estranho no estado 99`, rows, [
        item(s),
      ]);
    }
    {
      const { rows } = await noEstado(em(ESTADO_99, ausente(s)));
      await exigirReprovadas(`${fnDe(s)} ausente no estado 99`, rows, [
        item(s),
      ]);
    }
    ok(
      `negativo — ${fnDe(s)}: corpo estranho, AUSENTE, sobrecarga com o mesmo corpo e o corpo da sucessora da outra função reprovam SÓ "${item(s)}" (árvore e estado 99); portão NEGATIVA, pré-checagem lança`,
    );
  }
  // Os mistos: a função que ficou na 99 (ou no intermediário) e a que está na sucessora, cada uma por si.
  {
    const { rows } = await noEstado(em(PAINEL_NA_12, ausente(ANALYTICS)));
    await exigirReprovadas("painel na 12 + analytics ausente", rows, [
      item(ANALYTICS),
    ]);
    const r2 = await noEstado(
      em(PAINEL_NA_12, corpoEstranho(PAINEL.assinatura, aceitosDe(PAINEL))),
    );
    await exigirReprovadas("painel na 12 + painel estranho", r2.rows, [
      item(PAINEL),
    ]);
    const r2b = await noEstado(
      em(
        ANALYTICS_NA_14,
        corpoEstranho(ANALYTICS.assinatura, aceitosDe(ANALYTICS)),
      ),
    );
    await exigirReprovadas("analytics na 14 + analytics estranho", r2b.rows, [
      item(ANALYTICS),
    ]);
    const r2c = await noEstado(em(ANALYTICS_NA_14, ausente(PAINEL)));
    await exigirReprovadas("analytics na 14 + painel ausente", r2c.rows, [
      item(PAINEL),
    ]);
    const r3 = await noEstado(em(SO_14, sobrecarga(ANALYTICS)));
    await exigirReprovadas("só 14 + sobrecarga do analytics", r3.rows, [
      item(ANALYTICS),
    ]);
    const r4 = await noEstado(em(SO_14, ausente(PAINEL)));
    await exigirReprovadas("só 14 + painel ausente", r4.rows, [item(PAINEL)]);
    const r5 = await noEstado(em(SO_27, sobrecarga(CRM)));
    await exigirReprovadas("só 27 + sobrecarga do crm_visao", r5.rows, [
      item(CRM),
    ]);
    const r6 = await noEstado(em(SO_27, ausente(PAINEL)));
    await exigirReprovadas("só 27 + painel ausente", r6.rows, [item(PAINEL)]);
    const r7 = await noEstado(em(SO_30, sobrecarga(CLIENTES)));
    await exigirReprovadas("só 30 + sobrecarga da tela Clientes", r7.rows, [
      item(CLIENTES),
    ]);
    const r8 = await noEstado(em(SO_30, ausente(CRMC)));
    await exigirReprovadas("só 30 + crm_clientes ausente", r8.rows, [
      item(CRMC),
    ]);
    const r9 = await noEstado(
      em(SO_31, corpoEstranho(CRMC.assinatura, aceitosDe(CRMC))),
    );
    await exigirReprovadas("só 31 + crm_clientes estranho", r9.rows, [
      item(CRMC),
    ]);
    const r10 = await noEstado(em(SO_31, ausente(CLIENTES)));
    await exigirReprovadas("só 31 + tela Clientes ausente", r10.rows, [
      item(CLIENTES),
    ]);
    const r11 = await noEstado(em(SO_35, sobrecarga(VENDA)));
    await exigirReprovadas("só 35 + sobrecarga da venda do balcão", r11.rows, [
      item(VENDA),
    ]);
    const r12 = await noEstado(em(SO_35, ausente(PAINEL)));
    await exigirReprovadas("só 35 + painel ausente", r12.rows, [item(PAINEL)]);
    const r13 = await noEstado(
      em(SO_35, corpoEstranho(VENDA.assinatura, aceitosDe(VENDA))),
    );
    await exigirReprovadas("só 35 + venda do balcão estranha", r13.rows, [
      item(VENDA),
    ]);
    const r14 = await noEstado(em(SO_39, sobrecarga(UPSERT)));
    await exigirReprovadas(
      "só 39 + sobrecarga do upsert_store_config",
      r14.rows,
      [item(UPSERT)],
    );
    const r15 = await noEstado(em(SO_39, ausente(PAINEL)));
    await exigirReprovadas("só 39 + painel ausente", r15.rows, [item(PAINEL)]);
    const r16 = await noEstado(
      em(SO_39, corpoEstranho(UPSERT.assinatura, aceitosDe(UPSERT))),
    );
    await exigirReprovadas("só 39 + upsert_store_config estranho", r16.rows, [
      item(UPSERT),
    ]);
    const r17 = await noEstado(
      em(CRM_NA_27, corpoEstranho(CRM.assinatura, aceitosDe(CRM))),
    );
    await exigirReprovadas("crm na 27 + crm estranho", r17.rows, [item(CRM)]);
    const r18 = await noEstado(em(CRM_NA_27, sobrecarga(CRM_27)));
    await exigirReprovadas("crm na 27 + sobrecarga do crm_visao", r18.rows, [
      item(CRM),
    ]);
    const r19 = await noEstado(em(CRM_NA_27, ausente(PAINEL)));
    await exigirReprovadas("crm na 27 + painel ausente", r19.rows, [
      item(PAINEL),
    ]);
  }
  ok(
    "negativo — nos estados MISTOS (painel na 12, analytics na 14, crm na 27, só 14+34, só 27+32, só 30, só 31, só 35, só 39) a função ausente, estranha ou sobrecarregada reprova SÓ a linha dela",
  );
  // Controle: as outras 50 seguem exatas (agora a upsert_store_config TEM sucessora; o controle e a save_store_identity).
  {
    const { rows } = await noEstado(async (c) => {
      await ARVORE(c);
      const r = await c.query(
        `SELECT p.oid::regprocedure::text AS a FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
          WHERE ns.nspname = 'public' AND p.proname = 'save_store_identity'`,
      );
      assert.equal(r.rows.length, 1);
      return corpoEstranho(r.rows[0].a, [])(c);
    });
    await exigirReprovadas("save_store_identity estranho", rows, [
      "corpo final save_store_identity",
    ]);
  }
  ok(
    "controle — uma das outras 50 (save_store_identity) com corpo estranho reprova só ela: nada além das onze funções com sucessora foi afrouxado",
  );

  // ------------------------------------------------------------- MUTANTES
  const zero = "0".repeat(32);
  // cada elo da cadeia, no estado em que ELE é o corpo vivo
  for (const s of SUCESSORAS_DA_99) {
    await mutantePositivo(
      `hash da sucessora ${s.nome.slice(0, 14)} de ${fnDe(s)} trocado`,
      [[`('${fnDe(s)}', '${s.hashDesta}', `, `('${fnDe(s)}', '${zero}', `]],
      s === PAINEL_12
        ? PAINEL_NA_12
        : s === ANALYTICS_14
          ? ANALYTICS_NA_14
          : s === CRM_27
            ? CRM_NA_27
            : s === VENDA_35
              ? VENDA_NA_35
              : ARVORE,
    );
  }
  for (const s of FUNCOES)
    await mutantePositivo(
      `hash da 99 de ${fnDe(s)} trocado no final`,
      [[`('${fnDe(s)}', '${h99(s)}')`, `('${fnDe(s)}', '${zero}')`]],
      ESTADO_99,
    );
  await mutantePositivo(
    "aceitos removidos (sem o OR da sucessora)",
    [[" OR c.h IN (SELECT s.h FROM sucessoras s WHERE s.fn = f.fn)", ""]],
    ARVORE,
  );
  await mutantePositivo(
    "aceitos removidos (CTE sucessoras sem as quinze)",
    SUCESSORAS_DA_99.map((s) => [
      `('${fnDe(s)}', '${s.hashDesta}', '${s.nome.slice(0, 14)}')`,
      `('nenhuma_${s.nome.slice(0, 14)}', '${zero}', '${s.nome.slice(0, 14)}')`,
    ]),
    ARVORE,
  );
  await mutanteNegativo(
    "aceito de qualquer função (sem s.fn = f.fn)",
    [[" WHERE s.fn = f.fn) THEN f.h", ") THEN f.h"]],
    em(ARVORE, corpoDaOutra(PAINEL)),
    [item(PAINEL)],
  );
  await mutanteNegativo(
    "AUSENTE aceito",
    [["WHEN c.h IS NULL THEN 'AUSENTE'", "WHEN c.h IS NULL THEN f.h"]],
    em(ARVORE, ausente(ANALYTICS)),
    [item(ANALYTICS)],
  );
  await mutanteNegativo(
    "corpo estranho aceito",
    [["ELSE c.h END\n    FROM final f", "ELSE f.h END\n    FROM final f"]],
    em(ARVORE, corpoEstranho(PAINEL.assinatura, aceitosDe(PAINEL))),
    [item(PAINEL)],
  );
  await mutanteNegativo(
    "sobrecarga aceita (sem o string_agg)",
    [
      [
        "string_agg(md5(replace(p.prosrc, E'\\r', '')), ',' ORDER BY md5(replace(p.prosrc, E'\\r', '')))",
        "min(md5(replace(p.prosrc, E'\\r', '')))",
      ],
    ],
    em(ARVORE, sobrecarga(PAINEL)),
    [item(PAINEL)],
  );
  ok(
    "MUTANTES do texto da 8e: hash de cada elo da cadeia trocado (12, 28, 14, 34, 27, 32, 30, 31, 35, 39, 46, 49, 370, 380 e 387, cada um no estado em que ele é o vivo), hash da 99 trocado (cada função), aceitos removidos (sem o OR e com o CTE vazio), aceito de qualquer função, AUSENTE aceito, corpo estranho aceito e sobrecarga aceita — todos pegos, a prova ficaria VERMELHA",
  );
}

main().catch((erro) =>
  falhar("PORTAO-8E", erro?.stack ? erro.stack : String(erro)),
);
