#!/usr/bin/env node
/**
 * Aplica migrations específicas no banco Supabase, uma por uma.
 *
 * POR QUE ISTO EXISTE, em vez de `supabase db push`:
 * o histórico deste projeto está fora de sincronia — em 29/07/2026 havia ~50
 * migrations locais nunca aplicadas e ~25 migrations no banco sem arquivo local
 * (aplicadas por fora, provavelmente pelo SQL Editor). Um `db push` tentaria
 * replayar as ~50 pendentes em cima de um banco que já divergiu, reescrevendo
 * políticas RLS e substituindo funções numa loja no ar. Aqui você escolhe
 * explicitamente o que aplicar.
 *
 * O QUE ELE FAZ, nesta ordem:
 *   0. Guarda do ledger (só leitura): se alguma versão da lista já consta em
 *      supabase_migrations.schema_migrations, RECUSA tudo, a menos que se passe
 *      --permitir-reaplicar. Falha ao consultar também para.
 *   1. Salva num arquivo a definição ATUAL de cada função que a migration toca,
 *      para servir de rollback. ATENÇÃO AO ALCANCE: é só isso que ele salva.
 *      ADD COLUMN, CREATE INDEX, constraint e qualquer UPDATE/INSERT/DELETE da
 *      migration NÃO entram no rollback e continuam sendo desfeitos à mão. O
 *      cabeçalho do arquivo gerado diz isso, e grita quando o arquivo sai sem
 *      nenhuma instrução.
 *   2. Aplica cada migration numa transação própria. Se falhar, faz ROLLBACK e para.
 *   3. Registra a versão em supabase_migrations.schema_migrations.
 *   4. Reexecuta uma verificação: confere se os marcadores esperados estão mesmo
 *      na função que ficou no banco. O veredito final é UM de três estados,
 *      nunca dois — o código de saída distingue os três:
 *        - VERIFICADO (saída 0): toda migration teve ao menos um marcador
 *          conferido, e todos apareceram na CONTAGEM EXATA declarada.
 *        - PULADA (saída 2): alguma migration ficou SEM NENHUM marcador
 *          conferido — seja por não ter entrada em VERIFICACOES, seja por
 *          ter entrada com `esperado` vazio. Isto NÃO é sucesso: é "ninguém
 *          verificou". Migration que só faz ALTER TABLE, policy ou grant cai
 *          sempre aqui, porque o script só sabe conferir marcador dentro de
 *          corpo de função (pg_get_functiondef).
 *        - FALHOU (saída 1): algum marcador não apareceu na função que ficou
 *          no banco na CONTAGEM EXATA declarada — de menos (parte do trecho
 *          sumiu no REPLACE) ou de mais (a função mudou de um jeito que
 *          ninguém previu). As duas coisas pedem olho humano.
 *
 * USO:
 *   node scripts/db-apply.cjs <arquivo.sql> [outro.sql ...]
 *   node scripts/db-apply.cjs --dry-run <arquivo.sql>    # só mostra o plano
 *   node scripts/db-apply.cjs --permitir-reaplicar <arquivo.sql>
 *     # só para reaplicar DE PROPÓSITO: sem a flag, o script RECUSA (antes de
 *     # qualquer rollback ou apply) versão que já consta no ledger do banco
 *
 * EXEMPLO:
 *   node scripts/db-apply.cjs \
 *     20260729000000_fix_free_shipping_rule_parity.sql \
 *     20260729000001_fix_upsert_store_config_partial.sql
 *
 * A conexão sai de DATABASE_URL (variável de ambiente ou .env do projeto).
 * Requer o pacote `pg`:  npm i -D pg
 */

const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.join(PROJECT_ROOT, "supabase", "migrations");

/**
 * O `pg` é carregado só na hora de conectar, e não no topo, para que
 * `montarRollback` possa ser importado por um teste sem exigir node_modules
 * (a suíte deste projeto roda em Deno, sem `npm ci`).
 */
function carregarClient() {
  try {
    return require("pg").Client;
  } catch {
    console.error(
      "Pacote 'pg' não encontrado. Instale uma vez com:\n\n  npm i -D pg\n",
    );
    process.exit(1);
  }
}

const MARCADORES_RETIRADA_PRONTA = [
  {
    texto:
      "COALESCE(customer_data ->> 'shipping_option_id', '') = 'store-pickup'",
    vezes: 1,
  },
  {
    texto: "v_old_status = 'shipping' AND NOT (v_retirada AND v_is_admin)",
    vezes: 1,
  },
  {
    texto: "v_old_status = 'shipping' AND v_retirada AND v_is_admin",
    vezes: 1,
  },
  {
    texto:
      "v_old_status IS DISTINCT FROM 'shipping' OR (v_retirada AND v_is_admin)",
    vezes: 1,
  },
];

/** Marcadores que devem existir na função depois de aplicada. */
const VERIFICACOES = {
  // 20261715000000: a devolucao sem dono nao grava aviso (usuario_id NULO seria campanha para toda cliente). Corpos exatos
  // (md5) e a coluna sao da consulta 267a.
  "20261715000000_a_devolucao_aguenta_nao_ter_dono.sql": [
    {
      funcao: "devolucao_avisa_o_cliente",
      esperado: [
        { texto: "IF NEW.user_id IS NULL THEN", vezes: 1 },
        {
          texto: "IF NEW.origem = 'loja' AND NEW.status = 'aprovada' THEN",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "devolucao__avisar_reembolso",
      esperado: [{ texto: "IF v_d.user_id IS NULL THEN", vezes: 1 }],
    },
  ],
  // 20261716000000: a loja registra a devolucao do pedido pago na mao. Corpo, atributos e ACL sao da consulta 268a; o
  // comportamento (o dinheiro da cliente nao muda), da prova viva.
  "20261716000000_a_loja_registra_a_devolucao_do_pedido_pago_na_mao.sql": [
    {
      funcao: "devolucao__abrir",
      esperado: [
        {
          texto:
            "IF p_origem = 'loja' AND (v_o.payment_method = 'online' OR v_o.gateway_payment_id IS NOT NULL) THEN",
          vezes: 1,
        },
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "solicitar_devolucao",
      esperado: [{ texto: "public.devolucao__abrir('cliente'", vezes: 1 }],
    },
    {
      funcao: "admin_devolucao_registrar_na_loja",
      esperado: [
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
        { texto: "public.devolucao__abrir('loja'", vezes: 1 },
      ],
    },
  ],
  // 20261717000000: o aviso do pagamento fora do prazo diz que a loja devolve. So a frase muda; o corpo exato (md5) e o
  // gatilho sao da consulta 269a, o comportamento da prova viva.
  "20261717000000_o_aviso_do_pago_fora_do_prazo_diz_que_a_loja_devolve.sql": [
    {
      funcao: "notifica_cliente_de_mudanca_de_pagamento",
      esperado: [
        { texto: "por isso ele não vai seguir", vezes: 1 },
        {
          texto: "A loja vai entrar em contato para devolver o valor pago",
          vezes: 1,
        },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        {
          texto: "OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261718000000: a loja desfaz o registro de devolucao que ela abriu. Corpo, atributos e ACL sao da consulta 270a; o
  // comportamento (a da cliente nunca passa, o que andou nao se desfaz), da prova viva.
  "20261718000000_a_loja_desfaz_o_registro_de_devolucao.sql": [
    {
      funcao: "admin_devolucao_desfazer_registro",
      esperado: [
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
        { texto: "IF v_d.origem IS DISTINCT FROM 'loja' THEN", vezes: 1 },
        { texto: "WHERE id = p_id FOR UPDATE;", vezes: 1 },
      ],
    },
    {
      funcao: "devolucoes_desfeitas_pela_loja",
      esperado: [{ texto: "AND d.origem = 'loja'", vezes: 1 }],
    },
  ],
  // 20261714000000: duas portas SO DE LEITURA da desistencia sem conta (conferidas, paginadas; e a localizada em cada pedido
  // da tela). Corpo exato (md5), atributos e ACL sao da consulta 266a; o comportamento, da prova viva.
  "20261714000000_a_desistencia_continua_visivel_no_painel.sql": [
    {
      funcao: "admin_desistencias_conferidas",
      esperado: [
        { texto: "public.is_admin_atual() IS DISTINCT FROM true", vezes: 1 },
        { texto: "IF p_ler_itens THEN", vezes: 1 },
        {
          texto:
            "LIMIT 30 OFFSET greatest(coalesce(p_pagina, 0), 0)::bigint * 30",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_desistencias_dos_pedidos",
      esperado: [
        { texto: "public.is_admin_atual() IS DISTINCT FROM true", vezes: 1 },
        {
          texto: "cardinality(coalesce(p_pedidos, '{}'::uuid[])) > 200",
          vezes: 1,
        },
        { texto: "WHERE pedido_id = ANY (p_pedidos)", vezes: 1 },
        {
          texto:
            "ORDER BY pedido_id, (status = 'a_conferir') DESC, recebida_em DESC, id DESC",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261713000000: desfazer recebimento em dinheiro de caixa fechado recusa (22023). UMA funcao (registrar_pagamento_recebido,
  // corpo da 20261243000000 + trava FOR SHARE na sessao aberta + recusa 22023 se pagamento_recebido_em cai em sessao fechada da
  // conta da gaveta). O corpo exato (md5), os atributos e a ACL sao da consulta 265a; o comportamento, da prova viva.
  "20261713000000_desfazer_recebimento_de_caixa_fechado_recusa.sql": [
    {
      funcao: "registrar_pagamento_recebido",
      esperado: [
        {
          texto:
            "IF v_payment_method = 'cash' AND v_recebido_em IS NOT NULL THEN",
          vezes: 1,
        },
        {
          texto:
            "WHERE s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid\n                    AND s.status = 'aberto'\n                    AND v_recebido_em >= s.aberto_em\n                  FOR SHARE OF s;",
          vezes: 1,
        },
        {
          texto:
            "WHERE s.conta_id = 'f1000000-0000-4000-8000-000000000001'::uuid\n                       AND s.status = 'fechado'\n                       AND v_recebido_em >= s.aberto_em\n                       AND v_recebido_em <= s.fechado_em",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'Este recebimento em dinheiro já entrou em um caixa fechado e não pode ser desfeito. Para acertar o valor, registre uma devolução ou um lançamento de ajuste no Financeiro.'\n                        USING ERRCODE = '22023';",
          vezes: 1,
        },
        {
          texto: "AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "WHERE id = p_order_id\n     FOR UPDATE;", vezes: 1 },
      ],
    },
  ],
  // 20261712000000: os numeros do CRM e do painel fecham com a lista (quatro funcoes de leitura, cada uma = corpo vigente + a troca declarada).
  "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql": [
    {
      funcao: "crm__pedidos_nao_pagos",
      esperado: [
        {
          texto:
            "CASE WHEN t.wa_chave IS NOT NULL THEN 'wa:' || t.wa_chave END) AS chave_calc",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "WHERE d.order_id = marketplace_orders.id AND d.status = 'concluida' AND d.reembolso_manual",
          vezes: 3,
        },
        { texto: "HAVING sum(d.valor_reembolso) > 0", vezes: 3 },
        { texto: "), 0) >= marketplace_orders.total::numeric", vezes: 3 },
      ],
    },
    {
      funcao: "get_category_analytics",
      esperado: [
        {
          texto:
            "WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual",
          vezes: 1,
        },
        { texto: "), 0) >= o.total::numeric", vezes: 1 },
      ],
    },
    {
      funcao: "crm_visao",
      esperado: [
        {
          texto: "NOT IN ('aguardando', 'expirado', 'recusado', 'estornado')",
          vezes: 1,
        },
      ],
    },
  ],
  "20261711000000_a_cliente_sem_conta_pede_desistencia.sql": [
    {
      funcao: "registrar_desistencia_por_contato",
      esperado: [
        { texto: "pg_advisory_xact_lock", vezes: 1 },
        { texto: "interval '24 hours'", vezes: 1 },
        { texto: "interval '72 hours'", vezes: 1 },
        { texto: "o.user_id IS NULL AND o.canal = 'online'", vezes: 1 },
        { texto: "AND v_numero IS NOT NULL", vezes: 1 },
        { texto: "AND right(o.id::text, 6) = lower(v_numero)", vezes: 1 },
        { texto: "ON CONFLICT (protocolo) DO NOTHING", vezes: 1 },
        {
          texto:
            "jsonb_build_object('ok', true, 'protocolo', v_protocolo, 'recebida_em', v_agora)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_desistencias_listar",
      esperado: [
        { texto: "public.is_admin_atual() IS DISTINCT FROM true", vezes: 1 },
        { texto: "IF p_ler_itens THEN", vezes: 1 },
      ],
    },
    {
      funcao: "admin_desistencia_marcar",
      esperado: [
        { texto: "public.is_admin_atual() IS DISTINCT FROM true", vezes: 1 },
        {
          texto: "SET status = 'conferida', conferida_em = clock_timestamp()",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261660000000: o caixa de ontem aberto nao some do saldo. TRES funcoes; so a recusa do saldo inicial depois do dia do caixa aberto
  // (fin_conta_salvar), a recusa da sangria/suprimento para conta que so conta o saldo depois desse dia e a contrapartida lida FOR SHARE
  // (fin_caixa_movimentar_com_chave) e a trava da sessao antes de conferir se fechou (fin_lancamento_cancelar) mudam. As travas de admin
  // seguem uma vez cada. O corpo exato (md5), os atributos e a ACL sao da consulta 216a; o comportamento, da prova viva.
  "20261660000000_o_caixa_de_ontem_aberto_nao_some_do_saldo.sql": [
    {
      funcao: "fin_conta_salvar",
      esperado: [
        { texto: "AND public.fin__dia(s.aberto_em) < v_novo_em", vezes: 1 },
        { texto: "AND (s.conta_id = v_id OR EXISTS (", vezes: 1 },
        {
          texto: "AND (l.conta_id = v_id OR l.conta_destino_id = v_id)",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_caixa_movimentar_com_chave",
      esperado: [
        { texto: "WHERE id = v_contra_id FOR SHARE;", vezes: 1 },
        {
          texto: "AND c.saldo_inicial_em > public.fin__dia(v_s.aberto_em)",
          vezes: 1,
        },
        { texto: "v_dia := public.fin__dia(v_s.aberto_em);", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_lancamento_cancelar",
      esperado: [
        {
          texto:
            "PERFORM 1 FROM public.fin_caixa_sessoes s WHERE s.id = v_l.caixa_sessao_id FOR UPDATE;",
          vezes: 1,
        },
        {
          texto: "WHERE s.id = v_l.caixa_sessao_id AND s.status = 'fechado'",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261663000000: a despesa nao entra no caixa fechado. DUAS funcoes; so a leitura da sessao aberta passa a travar a linha
  // (FOR SHARE OF s) no salvar e na baixa, para o fechamento nao calcular o esperado entre essa leitura e a gravacao. A regra
  // do dia da abertura (20261654000000) e as travas de admin seguem uma vez cada. O corpo exato (md5), os atributos e a ACL sao
  // da consulta 219a; o comportamento (as corridas com o fechamento), da prova viva.
  "20261663000000_a_despesa_nao_entra_no_caixa_fechado.sql": [
    {
      funcao: "fin_lancamento_salvar",
      esperado: [
        {
          texto: "ORDER BY s.aberto_em DESC LIMIT 1 FOR SHARE OF s;",
          vezes: 1,
        },
        { texto: "AND v_real >= public.fin__dia(s.aberto_em)", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "ON CONFLICT (chave) DO NOTHING;", vezes: 1 },
      ],
    },
    {
      funcao: "fin_lancamento_baixar",
      esperado: [
        {
          texto: "ORDER BY s.aberto_em DESC LIMIT 1 FOR SHARE OF s;",
          vezes: 1,
        },
        { texto: "AND v_data >= public.fin__dia(s.aberto_em)", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261665000000: reenvio não renova prazo nem tentativas; ficha 221 prova os corpos exatos.
  "20261665000000_o_codigo_do_pedido_vale_nos_dois_celulares.sql": [
    {
      funcao: "generate_order_otp_v2",
      esperado: [
        { texto: "FOR NO KEY UPDATE OF o", vezes: 1 },
        { texto: "'motivo', 'bloqueado_ate_expirar'", vezes: 1 },
        { texto: "v_otp := v_rec.otp_code;", vezes: 1 },
        { texto: "v_expira := v_rec.expires_at;", vezes: 1 },
      ],
    },
    {
      funcao: "get_orders_by_otp_v2",
      esperado: [
        { texto: "FOR NO KEY UPDATE OF o", vezes: 1 },
        { texto: "SET attempts = attempts + 1", vezes: 1 },
        { texto: "SET verified = TRUE", vezes: 1 },
      ],
    },
  ],
  // 20261689000000: a devolucao em duas partes fecha o pedido. UMA funcao (concluir_estorno, corpo da 20261270000000): a virada
  // para 'estornado' (e o paid_at) soma ao acumulado do Mercado Pago o por fora parcial registrado (order_refund_prova); o teto M3
  // e o resto do corpo ficam como estao. A ficha 242a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261689000000_a_devolucao_em_duas_partes_fecha_o_pedido.sql": [
    {
      funcao: "concluir_estorno",
      esperado: [
        {
          texto:
            "WHEN valor_estornado + v_amount + v_por_fora >= total THEN 'estornado'",
          vezes: 1,
        },
        {
          texto:
            "paid_at = CASE WHEN valor_estornado + v_amount + v_por_fora >= total",
          vezes: 1,
        },
        {
          texto: "AND pf.substituida_por_manual_em IS NULL;",
          vezes: 1,
        },
        { texto: "AND valor_estornado + v_amount <= total", vezes: 1 },
      ],
    },
  ],
  // 20261688000000: o Inicio desconta o que pode ja ter saido. UMA funcao (painel_inicio, corpo da 20261402000000): o resto de cada pedido
  // do dinheiro a devolver nunca passa do saldo da ficha (pedido__saldo_a_estornar) e nasce dinheiro_a_devolver.pedidos_em_duvida; o resto
  // do JSON e as duas travas de admin ficam como estao. A ficha 241a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql": [
    {
      funcao: "painel_inicio",
      esperado: [
        {
          texto:
            "LEAST(d.resto_da_lista, GREATEST(COALESCE(d.saldo, 0), 0)) AS resto",
          vezes: 1,
        },
        {
          texto: "round(public.pedido__saldo_a_estornar(b.id) * 100) AS saldo",
          vezes: 1,
        },
        {
          texto:
            "'pedidos_em_duvida', (SELECT count(*) FROM a_devolver WHERE resto < resto_da_lista)",
          vezes: 1,
        },
        {
          texto:
            "'pedidos', (SELECT count(*) FROM a_devolver WHERE resto > 0),",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261690000000: o lucro tira o dinheiro do pedido cancelado. UMA funcao (fin_dre, corpo da 20261683000000): o pedido pago e cancelado
  // vira UMA deducao "Pedidos cancelados" no dia do cancelamento (o total menos o que ja saiu antes), e a saida dele nesse dia ou depois
  // sai de "Estornos e devolucoes" (nao desconta duas vezes). O CMV da troca (20261683000000) e as duas travas de admin ficam. A ficha
  // 243a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261690000000_o_lucro_tira_o_dinheiro_do_pedido_cancelado.sql": [
    {
      funcao: "fin_dre",
      esperado: [
        {
          texto: "AND h.old_status IS DISTINCT FROM 'cancelled'),",
          vezes: 1,
        },
        {
          texto: "AND t.data_competencia < c.dia), 0)) AS valor",
          vezes: 1,
        },
        {
          texto:
            "AND NOT EXISTS (SELECT 1 FROM cancelados c WHERE c.id = m.pedido_id AND m.data_competencia >= c.dia)),",
          vezes: 1,
        },
        {
          texto:
            "v_deducoes := v_ded_derivadas + v_cancelamentos + v_ded_manuais;",
          vezes: 1,
        },
        { texto: "'cancelamentos', v_cancelamentos,", vezes: 1 },
        { texto: "v_cmv := v_cmv + v_cmv_troca;", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261691000000: a taxa de devolucao nao conta o cancelado antes do envio. UMA funcao (crm_visao, corpo da 20261232000000): a turma
  // da taxa deixa de fora o pedido cancelado que nao foi cancelado depois de enviado; o devolvido, a ancora do periodo e as duas travas de
  // admin ficam. A ficha 244a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261691000000_a_taxa_de_devolucao_nao_conta_o_cancelado_antes_do_envio.sql":
    [
      {
        funcao: "crm_visao",
        esperado: [
          {
            texto:
              "AND (o.status IS DISTINCT FROM 'cancelled' OR COALESCE(o.cancelled_after_shipping, false))",
            vezes: 1,
          },
          { texto: "ELSE LEAST(t.total,", vezes: 1 },
          {
            texto:
              "v_fim_ts := LEAST(((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), now());",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261692000000: os avisos da cliente nao afirmam o que nao se sabe. O sino do pagamento depois do cancelamento
  // (corpo da 20261027000000, so a frase trocada) e o aviso NOVO do reembolso de devolucao que falha; a ficha 245a
  // confere os corpos exatos (md5), a ACL e o gatilho pelo catalogo.
  "20261692000000_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql": [
    {
      funcao: "notifica_cliente_de_mudanca_de_pagamento",
      esperado: [
        // Trecho comum com a 20261717000000, que troca o fim da frase: a
        // conferência roda DEPOIS de todos os arquivos do mesmo lote.
        { texto: "A loja vai entrar em contato para ", vezes: 1 },
        { texto: "tinha sido cancelado ou expirado", vezes: 1 },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        {
          texto: "OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "devolucao_avisa_reembolso_com_problema",
      esperado: [
        { texto: "d.refund_id = NEW.id", vezes: 1 },
        {
          texto:
            "n.dados ->> 'evento' IN ('reembolso_nao_liberado', 'reembolso_com_problema')",
          vezes: 1,
        },
        {
          texto:
            "'Houve um problema no reembolso da sua devolução. A loja vai entrar em contato.'",
          vezes: 1,
        },
        {
          texto:
            "RAISE WARNING 'devolucao_avisa_reembolso_com_problema: aviso da linha % falhou",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261693000000: o aviso em massa nao conta a equipe da loja. DUAS funcoes (get_segmented_push_targets e get_segmented_push_count, corpos
  // da 20261199000000): a inscricao da equipe (profiles.role ou o papel de auth.users) fica fora de vip, inactive, new e all; o UUID nao muda.
  // A ficha 246a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql": [
    {
      funcao: "get_segmented_push_targets",
      esperado: [
        {
          texto:
            "AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))",
          vezes: 3,
        },
        {
          texto:
            "WHERE NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))",
          vezes: 1,
        },
        {
          texto:
            "AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'))",
          vezes: 4,
        },
        { texto: "WHERE (s.user_id IN (", vezes: 1 },
        { texto: "WHERE s.user_id = p_segment::uuid", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "get_segmented_push_count",
      esperado: [
        {
          texto:
            "AND NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))",
          vezes: 3,
        },
        {
          texto:
            "WHERE NOT EXISTS (SELECT 1 FROM public.profiles pe WHERE pe.id = s.user_id AND pe.role IN ('admin', 'gerente', 'vendedor'))",
          vezes: 1,
        },
        {
          texto:
            "AND NOT EXISTS (SELECT 1 FROM auth.users ue WHERE ue.id = s.user_id AND (ue.raw_app_meta_data ->> 'role') IN ('admin', 'gerente', 'vendedor'))",
          vezes: 4,
        },
        { texto: "WHERE (s.user_id IN (", vezes: 1 },
        { texto: "WHERE s.user_id = p_segment::uuid", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261696000000: o pedido sem item e recusado. create_marketplace_order_v23 e v24 ganham DUAS guardas (o passo 0-ter-bis e o 0-ter-ter): p_items nulo, vazio ou que nao e lista, com mais de 100 linhas, ou com linha sem
  // product_id texto e quantity numero inteiro positivo, e recusado antes de ler o carrinho. Cada marcador aparece UMA vez em cada corpo. A ficha 249a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento (retirada, so o frete, pagar pelo app,
  // visitante, conta, nao-lista, retentativa com a chave, dez chamadas vazias, compra honesta).
  "20261696000000_pedido_sem_item_e_recusado.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto:
            "IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN",
          vezes: 1,
        },
        { texto: "'pedido_sem_item: ", vezes: 1 },
        { texto: "WHEN jsonb_array_length(p_items) > 100 THEN true", vezes: 1 },
        { texto: "'pedido_item_invalido: ", vezes: 1 },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN",
          vezes: 1,
        },
        { texto: "'pedido_sem_item: ", vezes: 1 },
        { texto: "WHEN jsonb_array_length(p_items) > 100 THEN true", vezes: 1 },
        { texto: "'pedido_item_invalido: ", vezes: 1 },
      ],
    },
  ],
  // 20261698000000: a devolucao inteira devolve o que foi pago. UMA funcao (solicitar_devolucao, corpo da 20261684000000): quando a devolucao
  // leva todas as unidades que restam do pedido, o valor fecha no pago pelos itens depois do cupom (a diferenca do rateio por linha). A ficha 250a
  // confere o corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261698000000_a_devolucao_inteira_devolve_o_que_foi_pago.sql": [
    {
      funcao: "solicitar_devolucao",
      esperado: [
        { texto: "IF v_fecha_o_pedido AND v_o.subtotal > 0 THEN", vezes: 1 },
        {
          texto: "IF round(v_soma_dos_itens, 2) = round(v_o.subtotal, 2) THEN",
          vezes: 1,
        },
        { texto: "v_valor := GREATEST(v_valor + v_ajuste, 0);", vezes: 1 },
      ],
    },
  ],
  // 20261701000000: o dinheiro sem registro fica anotado. UMA funcao NOVA (anotar_pagamento_sem_registro; a tabela pagamentos_sem_registro nasce junto e o apply nao tem como
  // medir tabela): o upsert por mp_id que devolve nova ou repetida. A ficha 252a confere o corpo exato (md5), os atributos, a ACL e a forma da tabela; a prova viva mede.
  "20261701000000_o_dinheiro_sem_registro_fica_anotado.sql": [
    {
      funcao: "anotar_pagamento_sem_registro",
      esperado: [
        { texto: "ON CONFLICT (mp_id) DO UPDATE SET", vezes: 1 },
        { texto: "valor = COALESCE(EXCLUDED.valor, t.valor),", vezes: 1 },
        { texto: "RETURNING (xmax = 0) INTO v_nova;", vezes: 1 },
        {
          texto: "RETURN CASE WHEN v_nova THEN 'nova' ELSE 'repetida' END;",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261700000000: o comprovante aguenta o dia forte. O teto da loja (comprovante de pedido nao pago) sobe de 40 para 150 e mora numa funcao so
  // (teto_diario_do_comprovante_na_loja); as duas reservas (corpo da 20261672000000) leem essa funcao; a pergunta "o teto da loja foi o motivo?"
  // (o_teto_do_comprovante_da_loja_foi_atingido) so le o contador. A ficha 251a confere os quatro corpos (md5), os atributos e a ACL; a prova viva mede.
  "20261700000000_o_comprovante_aguenta_o_dia_forte.sql": [
    {
      funcao: "teto_diario_do_comprovante_na_loja",
      esperado: [
        {
          texto: "v_teto_do_comprovante_na_loja CONSTANT integer := 150;",
          vezes: 1,
        },
        { texto: "RETURN v_teto_do_comprovante_na_loja;", vezes: 1 },
      ],
    },
    {
      funcao: "reivindicar_email_de_confirmacao",
      esperado: [
        {
          texto:
            "v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();",
          vezes: 1,
        },
        {
          texto:
            "CASE WHEN v_pago THEN NULL ELSE v_teto_do_comprovante_na_loja END",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "reivindicar_comprovante_da_visitante",
      esperado: [
        {
          texto:
            "v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();",
          vezes: 1,
        },
        {
          texto:
            "public.reservar_vaga_de_email('comprovante:loja', v_teto_do_comprovante_na_loja)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "o_teto_do_comprovante_da_loja_foi_atingido",
      esperado: [
        { texto: "WHERE c.chave = 'comprovante:loja'", vezes: 1 },
        {
          texto:
            "RETURN v_soma >= public.teto_diario_do_comprovante_na_loja();",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261703000000: o pedido de CONTA que a loja nao aceitou em 7 dias vence (o visitante segue em 72 h). DUAS funcoes (corpo da 20261681000000): a varredura
  // (2o laco com os dois prazos) e a reconferencia sob a trava; cada uma com as duas constantes (inicio da regra de conta 2026-12-03 18:00+00 e 7 dias). A
  // ficha 256a confere os dois corpos (md5), atributos e ACL; a prova viva mede (conta vence, aceito/pago/online/antigo ficam, visitante igual, rollback).
  "20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql": [
    {
      funcao: "expirar_pedidos_vencidos",
      esperado: [
        {
          texto:
            "v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '2026-12-03 18:00:00+00';",
          vezes: 1,
        },
        {
          texto: "v_dias_para_vencer_pedido_de_conta CONSTANT integer := 7;",
          vezes: 1,
        },
        {
          texto:
            "(o.user_id IS NULL AND o.created_at < now() - interval '72 hours')",
          vezes: 1,
        },
        {
          texto: "AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta",
          vezes: 1,
        },
        {
          texto:
            "o.created_at < now() - make_interval(days => v_dias_para_vencer_pedido_de_conta)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "pedido__mudar_status_com_etapa",
      esperado: [
        {
          texto:
            "v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '2026-12-03 18:00:00+00';",
          vezes: 1,
        },
        {
          texto: "v_dias_para_vencer_pedido_de_conta CONSTANT integer := 7;",
          vezes: 1,
        },
        {
          texto:
            "OR (v_user_id IS NULL AND v_created_at >= now() - interval '72 hours')",
          vezes: 1,
        },
        {
          texto: "v_created_at < v_inicio_da_regra_de_7_dias_para_conta",
          vezes: 1,
        },
        {
          texto:
            "v_created_at >= now() - make_interval(days => v_dias_para_vencer_pedido_de_conta)",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261704000000: a conta com 3 pedidos pelo app sem pagar espera 24 h. UMA funcao nova de gatilho BEFORE INSERT em marketplace_orders (a v24
  // nao e redefinida): conta os pedidos online da conta nas ultimas 24 h que terminaram sem nunca serem pagos e, com 3, recusa o proximo (P0001,
  // DETAIL proprio, hora de liberacao em Brasilia). A ficha 257a confere o corpo exato (md5), os atributos, a ACL e o gatilho; a prova viva mede.
  "20261704000000_a_conta_com_tres_pedidos_pelo_app_sem_pagar_espera.sql": [
    {
      funcao: "a_conta_nao_acumula_pedido_pelo_app_sem_pagar",
      esperado: [
        { texto: "c_limite CONSTANT integer := 3;", vezes: 1 },
        { texto: "c_janela_horas CONSTANT integer := 24;", vezes: 1 },
        {
          texto: "PERFORM pg_catalog.pg_advisory_xact_lock(",
          vezes: 1,
        },
        { texto: "AND h.created_by = o.user_id", vezes: 1 },
        { texto: "AND o.paid_at IS NULL", vezes: 1 },
        {
          texto: "DETAIL = 'pedido_pelo_app_limite_sem_pagar:",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261694000000: o banco diz o seu nivel. UMA funcao nova, so leitura: o maior numero de migration (14 digitos) do ledger. A ficha 247a
  // confere o corpo exato (md5), os atributos (STABLE, SECURITY DEFINER, search_path vazio) e a ACL (anon e authenticated); a prova viva mede.
  "20261694000000_o_banco_diz_o_seu_nivel.sql": [
    {
      funcao: "nivel_do_banco",
      esperado: [
        { texto: "SELECT max(m.version)::bigint", vezes: 1 },
        { texto: "FROM supabase_migrations.schema_migrations m", vezes: 1 },
        { texto: "WHERE m.version ~ '^[0-9]{14}$'", vezes: 1 },
      ],
    },
  ],
  // 20261695000000: a saude da loja conta os aparelhos do aviso de pedido novo. UMA funcao (saude_da_loja, corpo da 20261500000000): a mesma leitura
  // com a chave nova inscricoes_push_do_admin (inscricoes de push de profiles.role = 'admin'); as 7 chaves de antes e a ACL ficam. A ficha 248a confere o
  // corpo exato (md5), os atributos e a ACL; a prova viva mede.
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql": [
    {
      funcao: "saude_da_loja",
      esperado: [
        {
          texto: "'inscricoes_push_do_admin', (SELECT count(*)::integer",
          vezes: 1,
        },
        { texto: "FROM public.push_subscriptions ps", vezes: 1 },
        {
          texto: "SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin'",
          vezes: 1,
        },
        { texto: "'medidor', 1,", vezes: 1 },
      ],
    },
  ],
  // 20261705000000: a gestao le ha quantos dias o pedido de privacidade espera. UMA funcao NOVA (privacidade_da_loja_para_a_gestao(p_chave text)): a porta com a chave
  // propria da loja devolve {"dias_do_mais_antigo": N} (idade, em dias completos, do pedido de pedidos_de_privacidade aberto mais antigo; nulo sem pedido). saude_da_loja
  // NAO muda. A ficha 254a confere o corpo exato (md5), os atributos e a ACL (anon e authenticated); a prova viva mede.
  "20261705000000_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera.sql":
    [
      {
        funcao: "privacidade_da_loja_para_a_gestao",
        esperado: [
          {
            texto: "SELECT min(pp.criado_em) INTO v_mais_antigo",
            vezes: 1,
          },
          { texto: "FROM public.pedidos_de_privacidade pp", vezes: 1 },
          { texto: "WHERE pp.situacao = 'aberto'", vezes: 1 },
          {
            texto:
              "encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex')",
            vezes: 1,
          },
          {
            texto: "RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501'",
            vezes: 1,
          },
          {
            texto: "jsonb_build_object('dias_do_mais_antigo', v_dias)",
            vezes: 1,
          },
        ],
      },
    ],
  // 20261681000000: três corpos; a ficha 234a confere os hashes e o acesso.
  "20261681000000_visitante_sem_confirmacao_vence.sql": [
    {
      funcao: "expirar_pedidos_vencidos",
      esperado: [
        { texto: "o.user_id IS NULL", vezes: 1 },
        { texto: "o.payment_method IS DISTINCT FROM 'online'", vezes: 1 },
        { texto: "o.created_at < now() - interval '72 hours'", vezes: 1 },
        { texto: "public.pedido__mudar_status_com_etapa(", vezes: 1 },
      ],
    },
    {
      funcao: "pedido__mudar_status_com_etapa",
      esperado: [
        { texto: "v_expira_visitante CONSTANT boolean", vezes: 1 },
        { texto: "v_created_at >= now() - interval '72 hours'", vezes: 1 },
        { texto: "PERFORM public.devolver_estoque(p_order_id);", vezes: 1 },
      ],
    },
    {
      funcao: "get_orders_by_otp_v2",
      esperado: [
        { texto: "FOR NO KEY UPDATE OF o", vezes: 1 },
        { texto: "'cancelado_por_falta_de_confirmacao'", vezes: 1 },
        {
          texto: "h.notes IS NOT DISTINCT FROM 'visitante_sem_confirmacao_72h'",
          vezes: 1,
        },
      ],
    },
  ],
  "20261670000000_a_resposta_nao_apaga_a_mais_nova.sql": {
    funcao: "answer_question_if_current",
    esperado: [
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      { texto: "ON CONFLICT (question_id) DO NOTHING;", vezes: 1 },
      {
        texto:
          "AND a.created_at = (p_versao_vista ->> 'createdAt')::timestamptz",
        vezes: 1,
      },
      { texto: "RETURN false;", vezes: 1 },
    ],
  },
  // 20261672000000: os comprovantes usam a mesma cota propria por destinatario.
  "20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql": [
    {
      funcao: "reivindicar_email_de_confirmacao",
      esperado: [
        {
          texto: "'comprovante_dest:' || public.chave_do_destinatario(",
          vezes: 1,
        },
        { texto: "'comprovante:loja'", vezes: 1 },
      ],
    },
    {
      funcao: "reivindicar_comprovante_da_visitante",
      esperado: [
        {
          texto: "'comprovante_dest:' || public.chave_do_destinatario(",
          vezes: 1,
        },
        { texto: "'comprovante:loja'", vezes: 1 },
      ],
    },
  ],
  // 20261673000000: primeira reserva dispensa só o teto do destinatário.
  "20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql": [
    {
      funcao: "generate_order_otp_v2",
      esperado: [
        { texto: "INTO v_primeiro_codigo;", vezes: 1 },
        {
          texto:
            "CASE WHEN v_primeiro_codigo THEN NULL ELSE v_teto_por_destinatario END",
          vezes: 1,
        },
        {
          texto:
            "reservar_vaga_de_email('codigo:loja', v_teto_do_codigo_na_loja)",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261680000000: a ficha 233a confere corpo e ACL; aqui, o teto do pedido sem conta.
  "20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql": [
    {
      funcao: "generate_order_otp_v2",
      esperado: [
        {
          texto:
            "CASE WHEN v_usuario_do_pedido IS NULL THEN v_teto_por_pedido_visitante ELSE v_teto_por_pedido END",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261674000000: a 227a confere corpo e ACL; a prova viva confere as recusas e a retentativa.
  "20261674000000_a_devolucao_confere_o_que_a_pessoa_viu.sql": [
    {
      funcao: "solicitar_estorno_com_estado_visto",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "FOR UPDATE;", vezes: 1 },
        { texto: "WHERE chave_da_solicitacao = p_chave", vezes: 1 },
        {
          texto: "v_quantidade_atual IS DISTINCT FROM p_quantidade_vista",
          vezes: 1,
        },
        { texto: "ERRCODE = 'PDR01'", vezes: 1 },
      ],
    },
  ],
  // 20261686000000: as duas portas que estornam o pedido marcam a transação uma vez; 239a confere
  // também os corpos, a ACL e o gatilho pelo catálogo.
  "20261686000000_a_devolucao_por_fora_avisa_a_cliente.sql": [
    {
      funcao: "registrar_estorno_manual",
      esperado: [
        {
          texto:
            "PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "registrar_estorno_manual_apos_espera",
      esperado: [
        {
          texto:
            "PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "estorno_manual_avisa_cliente",
      esperado: [
        {
          texto:
            "current_setting('app.estorno_por_fora', true) IS DISTINCT FROM NEW.id::text",
          vezes: 1,
        },
        { texto: "NEW.canal IS NOT DISTINCT FROM 'presencial'", vezes: 1 },
        {
          texto: "n.dados ->> 'evento' = 'estorno_manual_registrado'",
          vezes: 1,
        },
        { texto: "INSERT INTO public.notificacoes", vezes: 1 },
        { texto: "RAISE WARNING", vezes: 1 },
      ],
    },
  ],
  // 20261682000000: só ALTER POLICY, sem corpo de função para este mapa.
  // O catálogo da política é conferido pelas fichas 235a/235b.
  // 230a confere também o gatilho adiado, o corpo e a ACL pelo catálogo.
  "20261677000000_o_estorno_concluido_avisa_a_cliente.sql": [
    {
      funcao: "estorno_cancelado_avisa_cliente",
      esperado: [
        { texto: "r.concluido_em IS NOT NULL", vezes: 1 },
        { texto: "d.refund_id = NEW.id", vezes: 1 },
        { texto: "INSERT INTO public.notificacoes", vezes: 1 },
        { texto: "RAISE WARNING", vezes: 1 },
      ],
    },
  ],
  // 237a confere o histórico de categoria e as portas. A troca decide pela categoria da compra; renomear
  // troca o nome também no histórico.
  "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql": [
    {
      funcao: "solicitar_devolucao",
      esperado: [
        {
          texto:
            "public.devolucao__produto_sem_troca(v_oi.product_id, v_o.created_at)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "renomear_categoria",
      esperado: [
        { texto: "UPDATE public.produto_historico_categoria h", vezes: 1 },
      ],
    },
  ],
  // 229a confere o histórico e as portas. Ambas consultam a política pela data do pedido.
  "20261676000000_o_prazo_de_troca_vale_o_da_compra.sql": [
    {
      funcao: "devolucao_elegibilidade",
      esperado: [
        {
          texto: "public.devolucao__politica_do_pedido(v_o.created_at)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "solicitar_devolucao",
      esperado: [
        {
          texto: "public.devolucao__politica_do_pedido(v_o.created_at)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "renomear_categoria",
      esperado: [
        { texto: "UPDATE public.politica_devolucao_versoes h", vezes: 1 },
      ],
    },
  ],
  // 228a confere hashes e portas; aqui os marcadores fecham o apply da CLI.
  "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql": [
    {
      funcao: "fin__caixa_calculo",
      esperado: [{ texto: "d.origem_saida = 'gaveta'", vezes: 1 }],
    },
    {
      funcao: "fin__movimentos",
      esperado: [
        { texto: "public.fin__conta_da_saida(d.origem_saida", vezes: 1 },
      ],
    },
    {
      funcao: "fin_dre",
      esperado: [
        { texto: "'estornos_e_devolucoes_reais', v_ded_derivadas", vezes: 1 },
      ],
    },
    {
      funcao: "registrar_estorno_externo_do_mp",
      esperado: [{ texto: "'possivel_pagamento_em_dobro'", vezes: 1 }],
    },
    {
      funcao: "admin_devolucao_reembolso_por_fora_com_origem",
      esperado: [{ texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 }],
    },
    {
      funcao: "admin_devolucao_concluir_com_origem",
      esperado: [{ texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 }],
    },
    {
      funcao: "registrar_estorno_manual_com_origem",
      esperado: [{ texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 }],
    },
  ],
  // 20261654000000: o caixa pertence ao dia em que abriu. QUATRO funcoes; so a escolha da sessao (salvar e baixar: o pago entre o dia
  // da abertura e hoje) e a data que a sessao grava (fechar e movimentar: o dia da abertura) mudam. As travas de admin seguem uma vez
  // cada. O corpo exato (md5), os atributos e a ACL sao da consulta 210a; o comportamento, da prova viva.
  "20261654000000_o_caixa_pertence_ao_dia_em_que_abriu.sql": [
    {
      funcao: "fin_lancamento_salvar",
      esperado: [
        { texto: "AND v_real >= public.fin__dia(s.aberto_em)", vezes: 1 },
        { texto: "IF v_status = 'realizado' THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "ON CONFLICT (chave) DO NOTHING;", vezes: 1 },
      ],
    },
    {
      funcao: "fin_lancamento_baixar",
      esperado: [
        { texto: "AND v_data >= public.fin__dia(s.aberto_em)", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_caixa_fechar_sessao",
      esperado: [
        { texto: "v_dia := public.fin__dia(v_s.aberto_em);", vezes: 1 },
        { texto: "'dinheiro', v_dia, v_dia, v_dia, 'ajuste_caixa'", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_caixa_movimentar_com_chave",
      esperado: [
        { texto: "v_dia := public.fin__dia(v_s.aberto_em);", vezes: 1 },
        { texto: "'dinheiro', v_dia, v_dia, v_dia, p_tipo", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261387: a busca de pedido pelo numero nao vira busca de telefone (get_admin_orders_paged). Os dois gates de admin, a regra "so e telefone
  // o que parece telefone" (a variavel e a condicao nos DOIS blocos: contagem e pagina) e o pedido do numero primeiro ficam no corpo; o resto
  // e o da 20261199. A consulta 92a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261387000000_a_busca_de_pedido_pelo_numero_nao_vira_busca_de_telefone.sql":
    {
      funcao: "get_admin_orders_paged",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto: "v_parece_telefone := v_clean_search ~ '^[+]?[0-9() .-]+$';",
          vezes: 1,
        },
        {
          texto: "v_parece_telefone AND length(v_search_digitos) >= 4",
          vezes: 2,
        },
        {
          texto: "AND upper(right(o.id::TEXT, 6)) = upper(v_clean_search)",
          vezes: 1,
        },
      ],
    },
  // 20261399900000: a busca de Pedidos acha o telefone colado com o +55 (get_admin_orders_paged). Troca SO o corte do 55 dos digitos da busca (12 ou 13 digitos que comecam por 55, a regra da busca de Clientes e do CRM); os
  // dois gates de admin, a regra "so e telefone o que parece telefone" nos DOIS blocos e o pedido do numero primeiro continuam no corpo, cada um com a contagem exata. A consulta 125a confere o corpo exato (md5), os
  // atributos e a ACL; a prova viva mede o comportamento.
  "20261399900000_a_busca_de_pedidos_acha_o_telefone_colado_com_o_55.sql": {
    funcao: "get_admin_orders_paged",
    esperado: [
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      {
        texto:
          "IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN",
        vezes: 1,
      },
      { texto: "v_search_digitos := substr(v_search_digitos, 3);", vezes: 1 },
      {
        texto: "v_parece_telefone AND length(v_search_digitos) >= 4",
        vezes: 2,
      },
      {
        texto: "AND upper(right(o.id::TEXT, 6)) = upper(v_clean_search)",
        vezes: 1,
      },
    ],
  },
  // 20261399910000: a busca de Devolucoes ignora o acento. admin_devolucoes_listar troca SO os ramos do protocolo e do nome do cliente (public.f_unaccent nos dois lados); o ramo do comeco do id e o do numero do pedido
  // (20261395000000) ficam. A consulta 126a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261399910000_a_busca_de_devolucao_ignora_o_acento.sql": [
    {
      funcao: "admin_devolucoes_listar",
      esperado: [
        {
          texto:
            "OR public.f_unaccent(d.protocolo) ILIKE public.f_unaccent('%' || v_busca || '%')",
          vezes: 1,
        },
        {
          texto:
            "OR public.f_unaccent(o.customer_name) ILIKE public.f_unaccent('%' || v_busca || '%')",
          vezes: 1,
        },
        { texto: "OR d.order_id::text ILIKE v_busca || '%'", vezes: 1 },
        {
          texto:
            "OR upper(right(d.order_id::text, 6)) = upper(btrim(ltrim(v_busca, '#'))))",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261389100000: devolver_estoque tranca as linhas do pedido na ordem global da compra (variacoes por id, depois produtos por id) antes de
  // creditar. O credito e' o da 20261175000000, sem mexer: a guarda do carimbo (UMA vez por pedido) e os dois UPDATE (variacao OU produto) ficam
  // com a contagem exata. Sem o ORDER BY de cada grupo, ou sem um dos dois grupos, o deadlock com a compra volta (a prova viva mede).
  "20261389100000_o_estoque_que_volta_tranca_na_mesma_ordem_da_compra.sql": {
    funcao: "devolver_estoque",
    esperado: [
      { texto: "AND stock_returned_at IS NULL", vezes: 1 },
      { texto: "ORDER BY v.id", vezes: 1 },
      { texto: "ORDER BY p.id", vezes: 1 },
      { texto: "PERFORM 1", vezes: 2 },
      { texto: "SET stock_increment = stock_increment + v_credito", vezes: 1 },
      { texto: "SET estoque = estoque + v_credito", vezes: 1 },
    ],
  },
  // 20261389: o frete tem limite de cotacoes por origem. A tabela, o ACL e a RLS nao sao conferiveis aqui (so corpo de funcao): a consulta 95a e a
  // prova viva fazem isso. Aqui: o contador e atomico (UM INSERT ... ON CONFLICT DO UPDATE ... WHERE abaixo do teto), nao grava quando barra e
  // valida os argumentos (22023); sem o WHERE o teto deixa de existir, sem a validacao um bug da edge vira "sem limite".
  "20261389000000_o_frete_tem_limite_de_cotacoes_por_origem.sql": {
    funcao: "frete_consumir_cota",
    esperado: [
      { texto: "ON CONFLICT (origem, janela_inicio) DO UPDATE", vezes: 1 },
      { texto: "WHERE c.chamadas < p_limite", vezes: 1 },
      { texto: "USING ERRCODE = '22023'", vezes: 1 },
      { texto: "FOR UPDATE SKIP LOCKED", vezes: 1 },
    ],
  },
  // 20261390: o lucro estimado do Inicio (painel_inicio) conta o MES INTEIRO, do dia 1 ao ultimo dia, previstos inclusos, a conta do "Mes
  // atual" do Financeiro. Muda SO a janela do fin_dre do lucro: a variavel v_mes_fim e o fin_dre(v_mes_inicio, v_mes_fim). O resto do corpo
  // e o da 20261228000000 (o corte na mesma hora da semana passada, a regra de estoque baixo e as duas travas de admin sobrevivem). A consulta
  // 97a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento (inclusive fevereiro e meses de 30 e 31 dias).
  "20261390000000_o_lucro_do_inicio_conta_o_mes_inteiro.sql": {
    funcao: "painel_inicio",
    esperado: [
      { texto: "v_mes_fim date;", vezes: 1 },
      {
        texto: "v_mes_fim := (v_mes_inicio + interval '1 month')::date - 1;",
        vezes: 1,
      },
      {
        texto:
          "v_lucro := (public.fin_dre(v_mes_inicio, v_mes_fim) ->> 'lucro_liquido')::numeric;",
        vezes: 1,
      },
      {
        texto:
          "AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
        vezes: 1,
      },
      { texto: "<= COALESCE(p.estoque_minimo, 5))", vezes: 1 },
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261391000000: a foto da devolucao e a pergunta tem teto. A politica de storage e o CHECK de questions nao sao conferiveis aqui
  // (so corpo de funcao): a consulta 98a e a prova viva fazem isso. Aqui: a funcao que a politica chama conta SO as fotos soltas da
  // propria pasta do bucket 'devolucoes' (as que nenhuma devolucao cita) e para no teto; sem o NOT EXISTS a foto legitima passaria a contar.
  "20261391000000_a_foto_da_devolucao_e_a_pergunta_tem_teto.sql": {
    funcao: "devolucao__fotos_soltas_da_conta",
    esperado: [
      { texto: "WHERE o.bucket_id = 'devolucoes'", vezes: 1 },
      { texto: "AND split_part(o.name, '/', 1) = p_uid::text", vezes: 1 },
      {
        texto:
          "AND NOT EXISTS (SELECT 1 FROM public.devolucoes d WHERE o.name = ANY (d.fotos))",
        vezes: 1,
      },
      { texto: "LIMIT p_teto", vezes: 1 },
    ],
  },
  // 20261391200000: o Financeiro descreve a venda do balcao como o app mostra. fin__movimentos muda SO a coluna descricao (numero em
  // maiuscula, balcao sem repetir 'Venda no balcão', venda do balcao anulada pelo app); as duas linhas de dinheiro que a 1b confere
  // para a 20261177000000 continuam UMA vez cada. A consulta 100a confere o corpo exato (md5), os atributos e a ACL.
  "20261391200000_o_financeiro_descreve_a_venda_do_balcao_como_o_app_mostra.sql":
    {
      funcao: "fin__movimentos",
      esperado: [
        { texto: "upper(right(v.id::text, 6))", vezes: 4 },
        { texto: "upper(right(o.id::text, 6))", vezes: 1 },
        {
          texto:
            "NULLIF(NULLIF(btrim(v.customer_name), ''), 'Venda no balcão')",
          vezes: 1,
        },
        { texto: "'Venda do balcão anulada · #'", vezes: 1 },
        {
          texto: "h.payment_status_antes = 'recebido_na_entrega'",
          vezes: 1,
        },
        {
          texto:
            "AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')",
          vezes: 1,
        },
        {
          texto:
            "(v.total - COALESCE(v.valor_estornado, 0) - COALESCE(dm.valor, 0))::numeric,",
          vezes: 1,
        },
      ],
    },
  // 20261392000000: a lista de clientes nao repete nem esconde ninguem entre as paginas. get_admin_customers_paged ganha SO o desempate pelo
  // id no fim do ORDER BY de sorted_data: o ultimo `END DESC` vira `END DESC,` (3 no corpo novo, 2 no da 230) seguido de `id`. A busca por
  // digitos da 230 e as duas travas de admin seguem UMA vez cada. A consulta 101a confere o corpo exato (md5), os atributos e a ACL.
  "20261392000000_a_lista_de_clientes_nao_repete_nem_esconde_ninguem_entre_as_paginas.sql":
    {
      funcao: "get_admin_customers_paged",
      esperado: [
        { texto: "END DESC,", vezes: 3 },
        {
          texto:
            "-- OFFSET repete a mesma cliente em duas paginas e esconde outra (20261392000000).",
          vezes: 1,
        },
        {
          texto:
            "IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  // 20261392100000: a busca do CRM acha o numero colado com o +55. crm_clientes ganha SO o corte do 55 nos digitos da busca (12 ou 13
  // digitos que comecam por 55), a mesma regra da 20261230000000. A comparacao sem acento da 231 e as duas travas de admin seguem UMA vez
  // cada. A consulta 102a confere o corpo exato (md5), os atributos e a ACL.
  "20261392100000_a_busca_do_crm_acha_o_numero_com_mais_55.sql": {
    funcao: "crm_clientes",
    esperado: [
      {
        texto:
          "IF length(v_digitos) IN (12, 13) AND left(v_digitos, 2) = '55' THEN",
        vezes: 1,
      },
      { texto: "v_digitos := substr(v_digitos, 3);", vezes: 1 },
      {
        texto:
          "OR public.f_unaccent(COALESCE(nome_exibido, '')) ILIKE public.f_unaccent('%' || v_busca || '%')",
        vezes: 1,
      },
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261393000000: o PIX pago no ultimo minuto nao perde o pedido. expirar_pedidos_vencidos ganha SO um segundo predicado AND: PIX com
  // cobranca na vaga (gateway_payment_id de verdade, nao o sentinela 'verificando:%', e metodo_online = 'pix') so expira 10 minutos
  // depois do expires_at. O predicado do cartao (24 h) e o laco (SKIP LOCKED, devolver_estoque) seguem UMA vez cada. A consulta 103a
  // confere o corpo exato (md5), os atributos e a ACL.
  "20261393000000_o_pix_pago_no_ultimo_minuto_nao_perde_o_pedido.sql": {
    funcao: "expirar_pedidos_vencidos",
    esperado: [
      "WHERE payment_status = 'aguardando'",
      "AND status = 'pending'",
      "expires_at <= now() - interval '24 hours'",
      "AND metodo_online IN ('credito', 'debito')",
      // O predicado novo, amarrado como UM bloco (do prazo de 10 minutos ao SKIP LOCKED): se alguem tirar o COALESCE, trocar o 'pix'
      // ou soltar o OR, esta string contigua deixa de casar. Sem o COALESCE, NOT (NULL) e NULL e o PIX sem metodo some da varredura.
      "AND (\n                expires_at <= now() - interval '10 minutes'\n                OR NOT COALESCE(\n                     gateway_payment_id IS NOT NULL\n                     AND gateway_payment_id NOT LIKE 'verificando:%'\n                     AND metodo_online = 'pix',\n                     false\n                   )\n              )\n        FOR UPDATE SKIP LOCKED",
      "PERFORM public.devolver_estoque(v_pedido.id);",
    ],
  },
  // 20261393100000: o balcao diz "inativo" para a variacao desligada. buscar_por_codigo_barras ganha SO a busca da variacao desligada no
  // fim (depois de nao achar variacao ativa nem produto); o gate, a busca da variacao ativa e a do produto seguem UMA vez cada. A consulta
  // 104a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261393100000_o_balcao_diz_inativo_para_a_variacao_desligada.sql": {
    funcao: "buscar_por_codigo_barras",
    esperado: [
      {
        texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
        vezes: 1,
      },
      { texto: "AND v.active = true", vezes: 1 },
      { texto: "WHERE p.codigo_barras = v_codigo", vezes: 1 },
      // A busca nova amarrada como UM bloco (da variacao nao ativa, cobrindo NULL, ate o produto nao apagado): se alguem trocar
      // IS DISTINCT FROM por <> ou por = false, a variacao com active NULL some do terceiro caso.
      {
        texto:
          "WHERE v.codigo_barras = v_codigo\n              AND v.active IS DISTINCT FROM true\n              AND p.deleted_at IS NULL;",
        vezes: 1,
      },
      { texto: "'ativo', false,", vezes: 1 },
      { texto: "v_origem := 'variante';", vezes: 2 },
    ],
  },
  // 20261399990000: o CRM nao duplica o comprador quando o WhatsApp vem com e sem o 55. crm__vendas ganha SO a CTE base_chave (o numero sem o 55, a
  // mesma expressao da 20261183000000) e a chave do balcao e a fusao com a conta passam a usar wa_chave no lugar de wa. A venda que conta (a CTE
  // base, com o status fora de cancelled/returned) segue UMA vez. A consulta 142a confere o corpo exato (md5), os atributos e a ACL.
  "20261399990000_o_crm_nao_duplica_o_comprador_com_e_sem_55.sql": {
    funcao: "crm__vendas",
    esperado: [
      {
        texto: "CASE WHEN length(b.wa) IN (12, 13) AND left(b.wa, 2) = '55'",
        vezes: 1,
      },
      {
        texto: "THEN substring(b.wa FROM 3) ELSE b.wa END AS wa_chave",
        vezes: 1,
      },
      {
        texto: "SELECT DISTINCT ON (b.wa_chave) b.wa_chave, b.user_id",
        vezes: 1,
      },
      {
        texto: "CASE WHEN b.wa_chave IS NOT NULL THEN 'wa:' || b.wa_chave END",
        vezes: 1,
      },
      {
        texto:
          "LEFT JOIN wa_da_conta w ON w.wa_chave = b.wa_chave AND b.user_id IS NULL",
        vezes: 1,
      },
      { texto: "AND o.status NOT IN ('cancelled', 'returned')", vezes: 1 },
    ],
  },
  // 20261399991000: repetir a devolucao que falhou nao paga duas vezes. A funcao NOVA solicitar_estorno_repetindo repete UMA linha falhada: o valor sai da
  // linha, a segunda chamada devolve a MESMA repeticao (ja_repetida) em vez de criar outra, e as portas sao as de solicitar_estorno mais a regra unica
  // "pode ter saido". A tabela nova order_refund_repeticao (PK + UNIQUE) e a consulta 143a conferem o resto (corpo exato, ACL, colunas); a prova viva mede o comportamento.
  "20261399991000_repetir_a_devolucao_que_falhou_nao_paga_duas_vezes.sql": {
    funcao: "solicitar_estorno_repetindo",
    esperado: [
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      { texto: "ORDER BY r.id", vezes: 1 },
      {
        texto: "IF public.order_refund__pode_ter_saido(v_r.id) THEN",
        vezes: 1,
      },
      { texto: "IF v_r.amount > v_saldo THEN", vezes: 1 },
      {
        texto:
          "INSERT INTO public.order_refund_repeticao (refund_id, nova_refund_id)",
        vezes: 1,
      },
      { texto: "'ja_repetida', true,", vezes: 1 },
      { texto: "'ja_repetida', false,", vezes: 1 },
    ],
  },
  // 20261640000000: a devolucao com a mesma chave nao paga duas vezes. A funcao NOVA solicitar_estorno_com_chave tem as portas de
  // solicitar_estorno e, DEPOIS da trava do pedido, devolve a linha que ja tem a mesma chave (ja_registrada) em vez de criar outra; a linha
  // nasce com a chave. A coluna, o indice unico parcial e o corpo exato (md5) sao da consulta 200a; o comportamento, da prova viva.
  "20261640000000_a_devolucao_com_a_mesma_chave_nao_paga_duas_vezes.sql": {
    funcao: "solicitar_estorno_com_chave",
    esperado: [
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      { texto: "IF p_chave IS NULL THEN", vezes: 1 },
      { texto: "     WHERE chave_da_solicitacao = p_chave;", vezes: 1 },
      { texto: "IF p_amount > v_saldo THEN", vezes: 1 },
      { texto: "'lojista', p_chave)", vezes: 1 },
      {
        texto:
          "ON CONFLICT (chave_da_solicitacao) WHERE chave_da_solicitacao IS NOT NULL DO NOTHING",
        vezes: 1,
      },
      { texto: "'ja_registrada', true", vezes: 1 },
      { texto: "'ja_registrada', false", vezes: 1 },
    ],
  },
  // 20261643000000: as listas dos ajustes nao somem entre aparelhos. SO o corpo de upsert_store_config e o de salvar_politica_de_devolucao:
  // com `vistos` (a lista que a tela VIU), trava a linha e recusa com LST01 (DETAIL = a coluna) antes de gravar. Os marcadores sao as
  // decisoes que, tiradas, voltam o defeito: a trava, a recusa por coluna, o conjunto e o NULL aceito das vitrines. Os corpos exatos (md5)
  // sao da consulta 203a e da conferencia da migration; o comportamento, da prova viva as-listas-dos-ajustes-viva.cjs.
  "20261643000000_as_listas_dos_ajustes_nao_somem_entre_aparelhos.sql": [
    {
      funcao: "upsert_store_config",
      esperado: [
        { texto: "IF config_json ? 'vistos' THEN", vezes: 1 },
        { texto: "     WHERE s.id = 1\n       FOR UPDATE;", vezes: 1 },
        {
          texto:
            "USING ERRCODE = 'LST01', DETAIL = 'formas_pagamento_entrega';",
          vezes: 1,
        },
        {
          texto: "USING ERRCODE = 'LST01', DETAIL = 'home_sections';",
          vezes: 1,
        },
        {
          texto: "AND NULLIF(v_vitrines_no_banco, 'null'::jsonb) IS NOT NULL",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "salvar_politica_de_devolucao",
      esperado: [
        { texto: "IF p ? 'vistos' THEN", vezes: 1 },
        {
          texto:
            "SELECT * INTO v_atual FROM public.politica_devolucao WHERE id = 1 FOR UPDATE;",
          vezes: 1,
        },
        { texto: "USING ERRCODE = 'LST01', DETAIL = v_lista;", vezes: 1 },
        {
          texto:
            "ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(v_vistos -> v_lista) x ORDER BY 1)",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261641000000: uma avaliacao por cliente e produto, e a media do painel so das publicadas. TRES funcoes: a NOVA do gatilho
  // (trava por conta+produto ANTES de contar, recusa 23505; fora so a sessao direta e o cliente em nome de outra conta) e as duas
  // RPCs do painel com o status no bloco global (get_admin_reviews_paged) e no WHERE (get_reviews_metrics). O corpo exato (md5), os
  // atributos e a ACL sao da consulta 201a; o comportamento, da prova viva.
  "20261641000000_uma_avaliacao_por_cliente_e_a_media_do_painel_so_das_publicadas.sql":
    [
      {
        funcao: "avaliacao_uma_por_cliente_e_produto",
        esperado: [
          {
            texto:
              "pg_advisory_xact_lock(hashtextextended(\n        'reviews_uma_por_cliente_e_produto:'",
            vezes: 1,
          },
          {
            texto:
              "IF EXISTS (SELECT 1 FROM public.reviews r WHERE r.user_id = NEW.user_id AND r.product_id = NEW.product_id) THEN",
            vezes: 1,
          },
          {
            texto: "USING ERRCODE = '23505', DETAIL = 'avaliacao_repetida';",
            vezes: 1,
          },
          {
            texto:
              "IF v_papel IN ('anon', 'authenticated') AND NEW.user_id IS DISTINCT FROM auth.uid() THEN",
            vezes: 1,
          },
        ],
      },
      {
        funcao: "get_admin_reviews_paged",
        esperado: [
          {
            texto:
              "    FROM public.reviews r\n    WHERE r.status = 'publicada';",
            vezes: 1,
          },
          {
            texto: "AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)",
            vezes: 2,
          },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
      {
        funcao: "get_reviews_metrics",
        esperado: [
          {
            texto:
              "    r.status = 'publicada'\n    AND (p_rating IS NULL OR r.rating = p_rating)",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261651000000: a ordem dos banners muda numa trava so. DUAS RPCs NOVAS: normalize_banners_atomic e move_banner_atomic tomam a trava da
  // pagina antes das linhas e checam o admin de agora; a primeira renumera na ordem da tela, a segunda acha o vizinho dentro do banco. Os
  // marcadores sao as decisoes que, tiradas, voltam o defeito. O corpo exato (md5), os atributos e a ACL sao da consulta 207a; o
  // comportamento, da prova viva a-ordem-dos-banners-muda-numa-trava-so-viva.cjs.
  "20261651000000_a_ordem_dos_banners_muda_numa_trava_so.sql": [
    {
      funcao: "normalize_banners_atomic",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "PERFORM pg_advisory_xact_lock(hashtextextended('ikcous.banners.ordem:' || p_position, 0));",
          vezes: 1,
        },
        {
          texto:
            'PERFORM 1 FROM public.banners WHERE "position" = p_position ORDER BY id FOR UPDATE;',
          vezes: 1,
        },
        {
          texto:
            "CASE WHEN id = p_prioritario THEN CASE WHEN p_prioritario_depois THEN 1 ELSE -1 END ELSE 0 END ASC,",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "move_banner_atomic",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "PERFORM pg_advisory_xact_lock(hashtextextended('ikcous.banners.ordem:' || p_position, 0));",
          vezes: 1,
        },
        {
          texto:
            'PERFORM 1 FROM public.banners WHERE "position" = p_position ORDER BY id FOR UPDATE;',
          vezes: 1,
        },
        { texto: "RAISE EXCEPTION 'Banner não encontrado.';", vezes: 1 },
        {
          texto:
            'WHERE "position" = p_position AND "order" < v_ordem ORDER BY "order" DESC LIMIT 1;',
          vezes: 1,
        },
      ],
    },
  ],
  // 20261645000000: o aviso do vale-troca diz que a loja combina. UMA funcao (a do gatilho tr_devolucao_avisa_o_cliente), so a
  // frase do ramo vale muda; o resto do corpo e' o da 20261241000000 (o aviso do reembolso em processamento segue uma vez). O corpo
  // exato (md5), os atributos e a ACL sao da consulta 205a; o comportamento, da prova viva.
  "20261645000000_o_aviso_do_vale_troca_diz_que_a_loja_combina.sql": [
    {
      funcao: "devolucao_avisa_o_cliente",
      esperado: [
        {
          texto:
            "' foi resolvida com vale-troca. A loja combina com você o valor e como usar. Se não tiver notícia, fale com a loja.'",
          vezes: 1,
        },
        {
          texto: "-- 20261645000000: o app NÃO emite vale-troca",
          vezes: 1,
        },
        {
          texto: "A loja está confirmando sua devolução com o Mercado Pago.",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261650000000: a categoria so com produto excluido pode sair. UMA funcao (apagar_categoria_vazia), so a recusa por produto muda
  // (produtos - excluidos); as duas travas de admin, a contagem pela categoria__usos e o DELETE seguem uma vez cada. O corpo exato
  // (md5), os atributos e a ACL sao da consulta 206a; o comportamento, da prova viva.
  // 20261652000000: a loja nova confirma a entrega e o pagamento. UMA funcao (upsert_store_config), o corpo da 1643 com as duas chaves
  // de confirmacao (so true, hora do banco, a primeira fica). As travas de admin e a das listas vistas seguem uma vez cada. O corpo
  // exato (md5), os atributos, a ACL e as colunas sao da consulta 208a; o comportamento, da prova viva.
  "20261652000000_a_loja_nova_confirma_entrega_e_pagamento.sql": [
    {
      funcao: "upsert_store_config",
      esperado: [
        {
          texto:
            "RAISE EXCEPTION 'Confirmação inválida.' USING ERRCODE = '22023';",
          vezes: 1,
        },
        {
          texto: "THEN COALESCE(store_config.entrega_confirmada_em, now())",
          vezes: 1,
        },
        {
          texto: "THEN COALESCE(store_config.pagamento_confirmado_em, now())",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "IF config_json ? 'vistos' THEN", vezes: 1 },
      ],
    },
  ],
  // 20261655000000: a loja nova so vende o que confirmou. DUAS funcoes: forma_de_pagamento_aceita (o corpo da 1174 com a recusa
  // das formas NA ENTREGA enquanto pagamento_confirmado_em e NULL; o CASE de sempre segue uma vez) e a do gatilho novo de
  // marketplace_orders (entrega na cidade sem entrega_confirmada_em recusa com P0001 e DETAIL proprio). O corpo exato (md5), os
  // atributos, a ACL, o gatilho e a vitrine sao da consulta 211a; o comportamento, da prova viva.
  "20261655000000_a_loja_nova_so_vende_o_que_confirmou.sql": [
    {
      funcao: "forma_de_pagamento_aceita",
      esperado: [
        {
          texto:
            "IF p_metodo IN ('pix', 'card', 'cash') AND v_config.pagamento_confirmado_em IS NULL THEN",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "a_loja_so_entrega_na_cidade_o_que_confirmou",
      esperado: [
        {
          texto:
            "IF EXISTS (SELECT 1 FROM public.store_config s WHERE s.id = 1 AND s.entrega_confirmada_em IS NULL) THEN",
          vezes: 1,
        },
        {
          texto:
            "USING ERRCODE = 'P0001', DETAIL = 'entrega_local_nao_confirmada';",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261661000000: a loja que saiu pausa o pedido novo. motivo_da_loja_nao_aceitar_pedido (o da 20261600000000) ganha UM ramo: status
  // 'cancelada' com a pausa ligada e a chave da gestao definida devolve 'vendas_pausadas' na hora. Os marcadores sao o ramo novo (uma vez:
  // tirado, a loja que saiu volta a vender; duplicado, alguem mexeu) e a guarda da pausa ligada que vem ANTES dele (tirada, a saida pararia
  // a loja com a pausa desligada). Os marcadores da 1600 seguem casando 1x neste corpo (o ramo nao repete a regra das datas). O corpo
  // exato (md5) e' da consulta 217a e do pos-voo; o comportamento, da prova viva a-loja-que-saiu-pausa-o-pedido-novo-viva.cjs.
  "20261661000000_a_loja_que_saiu_pausa_o_pedido_novo.sql": [
    {
      funcao: "motivo_da_loja_nao_aceitar_pedido",
      esperado: [
        {
          texto:
            "IF v_status = 'cancelada' THEN\n    RETURN 'vendas_pausadas';\n  END IF;",
          vezes: 1,
        },
        { texto: "IF v_vale IS NOT TRUE THEN\n    RETURN NULL;", vezes: 1 },
      ],
    },
  ],
  // 20261658000000: o frete de ida so volta com reembolso. DUAS funcoes: solicitar_devolucao (a soma do frete de ida conta so esta
  // devolucao e as concluidas com reembolso; a lista negativa fica so na conta da quantidade) e devolucao_elegibilidade (o campo
  // ja_reembolsada ao lado de ja_devolvida). O corpo exato (md5), os atributos e a ACL sao da consulta 214a; o comportamento, da prova viva.
  "20261658000000_o_frete_de_ida_so_volta_com_reembolso.sql": [
    {
      funcao: "solicitar_devolucao",
      esperado: [
        {
          texto:
            "AND (d.id = v_id OR (d.status = 'concluida' AND d.resolucao_final = 'reembolso'))",
          vezes: 1,
        },
        {
          texto: "d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "devolucao_elegibilidade",
      esperado: [
        { texto: "'ja_devolvida', x.ja,", vezes: 1 },
        { texto: "'ja_reembolsada', x.reembolsada,", vezes: 1 },
        {
          texto:
            "AND d.status = 'concluida' AND d.resolucao_final = 'reembolso'",
          vezes: 1,
        },
        {
          texto: "d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
          vezes: 1,
        },
      ],
    },
  ],
  "20261650000000_a_categoria_so_com_produto_excluido_pode_sair.sql": [
    {
      funcao: "apagar_categoria_vazia",
      esperado: [
        { texto: "IF v_produtos - v_excluidos > 0 THEN", vezes: 1 },
        { texto: "'produtos_excluidos', v_excluidos", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "public.categoria__usos(p_id)", vezes: 1 },
        { texto: "DELETE FROM public.categorias WHERE id = p_id", vezes: 1 },
      ],
    },
  ],
  // 20261678000000: só devolução legada sem origem compensa residual, no ranking e no gráfico.
  "20261678000000_o_lucro_desconta_as_saidas_distintas.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "AND dvp.refund_id IS NULL AND dvp.reembolso_manual AND dvp.origem_saida IS NULL) g",
          vezes: 2,
        },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261679000000: o carimbo da saída do MP vale no extrato e na competência.
  "20261679000000_o_estorno_vinculado_fica_no_mes_da_saida.sql": [
    {
      funcao: "fin__movimentos",
      esperado: [
        { texto: "COALESCE(dm.saida_registrada_em, r.concluido_em)", vezes: 2 },
        {
          texto:
            "LEFT JOIN public.devolucoes dm ON dm.refund_id = r.id AND dm.origem_saida = 'mp_painel'",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261683000000: a troca baixa do estoque a peca entregue. Quatro funcoes: a conclusao (+ p_entregues; a troca exige a peca e a
  // tira do estoque com a guarda da compra, grava a linha e devolve 'entregues'), a porta com origem (repassa p_entregues), fin_dre (o
  // custo da peca entregue entra no CMV do dia da entrega) e get_admin_analytics_v2 (a troca com peca entregue entra em devs, nas duas
  // copias, e a peca entregue soma quantidade e custo ao proprio produto).
  "20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql": [
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        { texto: "'entregues', v_saida", vezes: 1 },
        { texto: "INSERT INTO public.devolucao_itens_entregues", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "admin_devolucao_concluir_com_origem",
      esperado: [
        {
          texto:
            "public.admin_devolucao_concluir(p_id, p_resolucao, p_itens, p_valor_reembolso, p_observacao, p_entregues)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "fin_dre",
      esperado: [{ texto: "v_cmv := v_cmv + v_cmv_troca;", vezes: 1 }],
    },
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        { texto: "WHEN dv.resolucao_final = 'troca' THEN 0", vezes: 2 },
        {
          texto: "COALESCE(pc.custo_entregue, oic_venda.custo) AS custo",
          vezes: 2,
        },
      ],
    },
  ],
  // 20261662000000: o lucro do ranking so desconta o reembolso que saiu, e o frete de ida so quando foi devolvido. UMA funcao:
  // get_admin_analytics_v2 (corpo da 20261659000000), nas DUAS copias (ranking e grafico do dia): o reembolso pendente/falho/recusado vale 0
  // (so a linha ligada 'concluido' ou a devolucao manual contam), o residual so desconta as linhas 'sistema' da devolucao manual, e o frete
  // de ida so sai ate o que o reembolso pagou alem das pecas. Os marcadores sao essas decisoes (tiradas, volta o defeito). O corpo exato (md5)
  // e da consulta 218a e do pos-voo; o comportamento, da prova viva o-frete-de-ida-so-sai-do-lucro-viva.cjs.
  "20261662000000_o_frete_de_ida_so_sai_do_lucro_quando_foi_devolvido.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "THEN GREATEST(0, dv.valor_reembolso - LEAST(COALESCE(dv.valor_frete_ida, 0), GREATEST(dv.valor_reembolso - x.vv - x.va, 0)))",
          vezes: 2,
        },
        {
          texto:
            "OR EXISTS (SELECT 1 FROM public.order_refunds rq WHERE rq.id = dv.refund_id AND rq.status = 'concluido'))",
          vezes: 2,
        },
        {
          texto: "AND dvp.refund_id IS NULL AND dvp.reembolso_manual) g",
          vezes: 2,
        },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261659000000: a peca de produto EXCLUIDO fica fora do estoque, e o vale-troca nao e dinheiro no ranking de lucro. QUATRO funcoes:
  // devolver_estoque e admin_devolucao_concluir (corpos da 20261657000000) ganham UM bloco cada (o produto do item ou o pai da variacao
  // com deleted_at preenchido: a peca nao volta ao estoque nem ao cantinho; a conclusao a conta em fora_do_estoque e mantem o carimbo);
  // resolver_peca_sem_tamanho (corpo da 20261642000000) recusa o tamanho de produto excluido; get_admin_analytics_v2 (corpo da
  // 20261399995000) conta o vale como dinheiro devolvido 0 nas DUAS copias. Os marcadores sao as decisoes que, tiradas, voltam o defeito.
  // O corpo exato (md5) e da consulta 215a e do pos-voo; o comportamento, da prova viva a-peca-de-produto-excluido-viva.cjs.
  "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql":
    [
      {
        funcao: "devolver_estoque",
        esperado: [
          { texto: "WHERE p.deleted_at IS NOT NULL", vezes: 1 },
          {
            texto:
              "OR p.id = (SELECT v.product_id FROM public.product_variants v WHERE v.id = v_item.variant_id))) THEN",
            vezes: 1,
          },
        ],
      },
      {
        funcao: "admin_devolucao_concluir",
        esperado: [
          { texto: "WHERE p.deleted_at IS NOT NULL", vezes: 1 },
          {
            texto: "v_fora_do_estoque := v_fora_do_estoque + v_di.quantidade;",
            vezes: 1,
          },
          {
            texto:
              "'reestocados', v_reestocados - v_sem_tamanho - v_fora_do_estoque, 'sem_tamanho', v_sem_tamanho,",
            vezes: 1,
          },
          { texto: "'fora_do_estoque', v_fora_do_estoque", vezes: 1 },
        ],
      },
      {
        funcao: "resolver_peca_sem_tamanho",
        esperado: [
          {
            texto:
              "IF EXISTS (SELECT 1 FROM public.produtos p WHERE p.id = v_produto AND p.deleted_at IS NOT NULL) THEN",
            vezes: 1,
          },
        ],
      },
      {
        funcao: "get_admin_analytics_v2",
        esperado: [
          {
            texto:
              "CROSS JOIN LATERAL (SELECT CASE WHEN dv.resolucao_final = 'vale' THEN 0",
            vezes: 2,
          },
        ],
      },
    ],
  // 20261653000000: a peca que volta para uma variacao desligada espera a lojista. devolver_estoque e admin_devolucao_concluir (corpos da
  // 20261642000000) ganham UM bloco cada: a variacao do item que nao esta ligada vira "sem variacao" e o item segue o ramo da 642 (cantinho
  // ou pai). Os marcadores sao as decisoes que, tiradas, voltam o defeito (o filtro de ligada, a troca para sem variacao, o produto pelo pai
  // da variacao) e o destino da 642 que o bloco usa (uma vez cada); e a leitura NOVA pecas_sem_tamanho_da_devolucao (os itens da devolucao
  // com peca esperando, pela origem gravada na conclusao). O corpo exato (md5) e' da consulta 209a e do pos-voo; o comportamento, da prova
  // viva a-peca-da-variacao-desligada-viva.cjs.
  // 20261657000000: o produto com TODOS os tamanhos desligados nao volta a venda sozinho. devolver_estoque e admin_devolucao_concluir
  // (corpos da 20261653000000) ganham UM sub-bloco cada, dentro do bloco da 1653: a variacao desligada do item so vira "sem variacao"
  // (cantinho) se o produto ainda tem variacao LIGADA; sem nenhuma ligada a peca fica na propria variacao e o pai nao recebe. Os
  // marcadores sao as decisoes que, tiradas, voltam o defeito (o filtro de ligada pelo produto do item e a troca sob ele). O corpo exato
  // (md5) e' da consulta 213a e do pos-voo; o comportamento, da prova viva o-produto-todo-desligado-nao-volta-a-venda-viva.cjs.
  "20261657000000_o_produto_todo_desligado_nao_volta_a_venda.sql": [
    {
      funcao: "devolver_estoque",
      esperado: [
        {
          texto:
            "WHERE v.product_id = v_item.product_id AND v.active = true) THEN\n                v_item.variant_id := NULL;",
          vezes: 1,
        },
        { texto: "-- >>> o produto todo desligado (20261657000000)", vezes: 1 },
      ],
    },
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        {
          texto:
            "WHERE v.product_id = v_di.product_id AND v.active = true) THEN\n          v_di.variant_id := NULL;",
          vezes: 1,
        },
        { texto: "-- >>> o produto todo desligado (20261657000000)", vezes: 1 },
      ],
    },
  ],
  "20261653000000_a_peca_da_variacao_desligada_espera_a_lojista.sql": [
    {
      funcao: "devolver_estoque",
      esperado: [
        {
          texto: "WHERE v.id = v_item.variant_id AND v.active = true) THEN",
          vezes: 1,
        },
        { texto: "v_item.variant_id := NULL;", vezes: 1 },
        { texto: "v_item.product_id := COALESCE(v_item.product_id,", vezes: 1 },
        // O destino da 642, contiguo ao INSERT que ele guarda pelo mesmo motivo da entrada da 642: a 1657 repete o predicado.
        {
          texto:
            "WHERE v.product_id = v_item.product_id AND v.active = true) THEN\n            INSERT INTO public.pecas_sem_tamanho (produto_id, order_id, order_item_id, origem)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        {
          texto: "WHERE v.id = v_di.variant_id AND v.active = true) THEN",
          vezes: 1,
        },
        // Sem "v_di.variant_id := NULL;": a 20261659000000 tambem anula a variacao (produto excluido) e ele casava 2x depois dela;
        // nenhum texto contiguo casa 1x nos corpos da 1653, 1657 e 1659, e a loja nova aplica a cadeia toda numa rodada. O filtro e o
        // produto pelo pai continuam aqui; a troca sob o produto ligado e' da entrada da 1657.
        { texto: "v_di.product_id := COALESCE(v_di.product_id,", vezes: 1 },
        // O retorno em DUAS metades, 1x cada: a 20261659000000 poe "- v_fora_do_estoque" entre elas e a soma 'fora_do_estoque' depois,
        // e o marcador inteiro (contiguo) casava 0x no corpo vivo depois dela (divergencia falsa num lote que a inclui).
        { texto: "'reestocados', v_reestocados - v_sem_tamanho", vezes: 1 },
        { texto: "'sem_tamanho', v_sem_tamanho", vezes: 1 },
      ],
    },
    // A leitura NOVA da ficha da devolucao: a porta do admin de agora e o filtro pelo item gravado na conclusao (so o que ainda espera).
    {
      funcao: "pecas_sem_tamanho_da_devolucao",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "SELECT DISTINCT p.devolucao_item_id", vezes: 1 },
        { texto: "WHERE p.resolvida_em IS NULL", vezes: 1 },
        { texto: "AND p.devolucao_item_id IS NOT NULL", vezes: 1 },
        { texto: "AND p.order_id = p_order_id", vezes: 1 },
      ],
    },
  ],
  // 20261656000000: a visitante deixa o e-mail depois da compra. DUAS funcoes novas. informar_email_da_visitante: as quatro condicoes
  // (formato, visitante, sem e-mail, 15 minutos), a trava da linha e a gravacao que so acrescenta o e-mail. reivindicar_comprovante_da_
  // visitante: os dois tetos SEM a passagem do pedido pago (nenhum CASE de pago) e a marca uma vez. O corpo exato (md5) e' da consulta
  // 212a e do pos-voo; o comportamento, da prova viva a-visitante-deixa-o-email-viva.cjs.
  "20261656000000_a_visitante_deixa_o_email_depois_da_compra.sql": [
    {
      funcao: "informar_email_da_visitante",
      esperado: [
        { texto: "OR v_pedido.user_id IS NOT NULL", vezes: 1 },
        { texto: "OR v_pedido.canal IS DISTINCT FROM 'online'", vezes: 1 },
        { texto: "IF v_pedido.email <> '' THEN", vezes: 1 },
        { texto: "IF v_pedido.created_at <= now() - v_janela THEN", vezes: 1 },
        { texto: "FOR UPDATE;", vezes: 1 },
        {
          texto:
            "SET customer_data = customer_data || jsonb_build_object('email', v_email)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "reivindicar_comprovante_da_visitante",
      esperado: [
        { texto: "v_teto_por_destinatario CONSTANT integer := 10;", vezes: 1 },
        {
          texto: "v_teto_do_comprovante_na_loja CONSTANT integer := 40;",
          vezes: 1,
        },
        {
          texto: "'destinatario:' || public.chave_do_destinatario(v_email),",
          vezes: 1,
        },
        {
          texto:
            "public.reservar_vaga_de_email('comprovante:loja', v_teto_do_comprovante_na_loja)",
          vezes: 1,
        },
        { texto: "AND o.user_id IS NULL", vezes: 1 },
      ],
    },
  ],
  // 20261399993000: o CRM e a lista de clientes nao contam a mesma pessoa duas vezes. DUAS funcoes, uma checagem cada. crm__nunca_comprou ganha SO a
  // CTE wa_nao_pagos (le crm__pedidos_nao_pagos, user_id nulo, o 55 cortado como em wa_pagos) e o terceiro NOT EXISTS; get_admin_customers_paged troca SO
  // o LEFT JOIN de user_addresses por UM endereco principal (LATERAL ... LIMIT 1) antes de juntar os pedidos. As travas de admin, a busca, o GROUP BY e o
  // ORDER BY seguem como estavam. A consulta 145a confere o corpo exato (md5), os atributos e a ACL das duas.
  "20261399993000_o_crm_e_a_lista_de_clientes_nao_contam_a_mesma_pessoa_duas_vezes.sql":
    [
      {
        funcao: "crm__nunca_comprou",
        esperado: [
          { texto: "wa_nao_pagos AS (", vezes: 1 },
          {
            texto: "FROM public.crm__pedidos_nao_pagos(p_ate) np",
            vezes: 1,
          },
          {
            texto: "WHERE np.user_id IS NULL AND np.whatsapp IS NOT NULL",
            vezes: 1,
          },
          { texto: "SELECT 1 FROM wa_nao_pagos wn", vezes: 1 },
          { texto: "SELECT 1 FROM wa_pagos wp", vezes: 1 },
          { texto: "FROM public.crm__vendas(p_ate) v", vezes: 1 },
        ],
      },
      {
        funcao: "get_admin_customers_paged",
        esperado: [
          { texto: "LEFT JOIN LATERAL (", vezes: 1 },
          {
            texto: "ORDER BY a.created_at DESC NULLS LAST, a.id",
            vezes: 1,
          },
          { texto: "LIMIT 1\n        ) addr ON true", vezes: 1 },
          {
            texto:
              "GROUP BY p.id, u.email, u.phone, p.whatsapp, addr.city, addr.state",
            vezes: 1,
          },
          { texto: "END DESC,", vezes: 3 },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261403000000: o total comprado do cliente e o mesmo no CRM, na lista e na ficha. DUAS funcoes, uma checagem cada. get_admin_customers_paged ganha SO a CTE balcao_da_conta (le crm__vendas(now()), so o pedido SEM conta),
  // o LEFT JOIN dela e a soma em orders_count e total_spent (o GROUP BY ganha as duas colunas); get_admin_user_detail ganha SO a variavel v_balcao, o passo 5 e a chave balcao_mesmo_whatsapp. As travas de admin, a busca,
  // o ORDER BY e a lista de pedidos da ficha seguem como estavam. A consulta 155a confere o corpo exato (md5), os atributos e a ACL das duas.
  "20261403000000_o_total_comprado_do_cliente_e_o_mesmo_no_crm_na_lista_e_na_ficha.sql":
    [
      {
        funcao: "get_admin_customers_paged",
        esperado: [
          { texto: "WITH balcao_da_conta AS MATERIALIZED (", vezes: 1 },
          { texto: "FROM public.crm__vendas(now()) v", vezes: 1 },
          { texto: "AND bo.user_id IS NULL", vezes: 1 },
          {
            texto: "LEFT JOIN balcao_da_conta bal ON bal.user_id = p.id",
            vezes: 1,
          },
          {
            texto: "COUNT(o.id) + COALESCE(bal.pedidos, 0) as orders_count",
            vezes: 1,
          },
          {
            texto: "), 0) + COALESCE(bal.total, 0) as total_spent",
            vezes: 1,
          },
          {
            texto:
              "GROUP BY p.id, u.email, u.phone, p.whatsapp, addr.city, addr.state, bal.pedidos, bal.total",
            vezes: 1,
          },
          { texto: "END DESC,", vezes: 3 },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
      {
        funcao: "get_admin_user_detail",
        esperado: [
          { texto: "v_balcao JSONB;", vezes: 1 },
          { texto: "FROM public.crm__vendas(now()) v", vezes: 1 },
          { texto: "AND bo.user_id IS NULL", vezes: 1 },
          { texto: "WHERE v.user_id = p_user_id;", vezes: 1 },
          { texto: "'balcao_mesmo_whatsapp', v_balcao", vezes: 1 },
          { texto: "WHERE mo.user_id = p_user_id", vezes: 1 },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261386: o preco do produto deixa historico. A tabela, a politica, o ACL e o gatilho nao sao conferiveis aqui (so corpo de funcao): a
  // consulta 91a e a prova viva fazem isso. Aqui: a funcao do gatilho grava 'cadastro' no INSERT e 'mudanca' so quando o preco muda.
  "20261386000000_o_preco_do_produto_deixa_historico.sql": {
    funcao: "registrar_historico_de_preco",
    esperado: [
      { texto: "IF NEW.preco_venda IS NULL THEN", vezes: 1 },
      {
        texto:
          "NEW.id, NEW.preco_venda, NULL, clock_timestamp(), auth.uid(), 'cadastro'",
        vezes: 1,
      },
      {
        texto: "ELSIF NEW.preco_venda IS DISTINCT FROM OLD.preco_venda THEN",
        vezes: 1,
      },
      {
        texto:
          "NEW.id, NEW.preco_venda, OLD.preco_venda, clock_timestamp(), auth.uid(), 'mudanca'",
        vezes: 1,
      },
    ],
  },
  // 20261385: a busca de produtos do painel (get_admin_products_paged) acha pelo codigo de barras do produto e da variacao ativa e
  // pelo SKU da variacao ativa. O filtro entra IGUAL nos dois blocos (total_count e pagina): cada marcador vale 2 vezes. O resto e o
  // corpo da 20261381. A consulta 90a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261385000000_a_busca_de_produtos_do_painel_acha_pelo_codigo_de_barras_e_da_variacao.sql":
    {
      funcao: "get_admin_products_paged",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "unaccent(p.codigo) ILIKE unaccent('%' || v_clean_search || '%') OR",
          vezes: 2,
        },
        { texto: "p.codigo_barras = v_clean_search OR", vezes: 2 },
        {
          texto: "WHERE vc.product_id = p.id AND vc.active",
          vezes: 2,
        },
        { texto: "AND (vc.codigo_barras = v_clean_search", vezes: 2 },
        {
          texto:
            "OR unaccent(vc.sku) ILIKE unaccent('%' || v_clean_search || '%'))",
          vezes: 2,
        },
      ],
    },
  // 20261384: o pedido pago pelo app exige conta. So create_marketplace_order_v24 muda (o corpo da 20261350 mais UM bloco 0-ter, depois da
  // idempotencia e da forma de pagamento aceita): 'online' sem sessao (auth.uid() nulo) e recusado antes de reservar estoque. A consulta
  // 89a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261384000000_o_pedido_pelo_app_exige_conta_e_nao_prende_estoque_de_visitante.sql":
    [
      {
        funcao: "create_marketplace_order_v24",
        esperado: [
          {
            texto: "IF p_payment_method = 'online' AND v_user_id IS NULL THEN",
            vezes: 1,
          },
          { texto: "pedido_pelo_app_exige_conta:", vezes: 1 },
        ],
      },
    ],
  // 20261394: o pedido de visitante na entrega tem freio. create_marketplace_order_v23 e v24 ganham, cada uma, o MESMO trecho 0-quater
  // (depois da idempotencia e da forma de pagamento aceita, antes de ler o carrinho): o teto de 10 unidades por pedido, o teto de 10
  // pedidos de visitante pendentes por loja (sob o advisory lock da loja) e a recusa do p_address_id sem sessao. Cada marcador aparece UMA
  // vez em cada corpo. A consulta 106a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261394000000_o_pedido_de_visitante_na_entrega_tem_freio.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto:
            "IF v_user_id IS NULL AND p_payment_method IS DISTINCT FROM 'online' THEN",
          vezes: 1,
        },
        { texto: "visitante_teto_unidades:", vezes: 1 },
        { texto: "visitante_teto_da_loja:", vezes: 1 },
        {
          texto:
            "pg_catalog.hashtextextended('pedido_visitante_na_entrega', 0)",
          vezes: 1,
        },
        { texto: "interval '72 hours'", vezes: 1 },
        {
          texto: "IF p_address_id IS NOT NULL AND v_user_id IS NULL THEN",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "IF v_user_id IS NULL AND p_payment_method IS DISTINCT FROM 'online' THEN",
          vezes: 1,
        },
        { texto: "visitante_teto_unidades:", vezes: 1 },
        { texto: "visitante_teto_da_loja:", vezes: 1 },
        {
          texto:
            "pg_catalog.hashtextextended('pedido_visitante_na_entrega', 0)",
          vezes: 1,
        },
        { texto: "interval '72 hours'", vezes: 1 },
        {
          texto: "IF p_address_id IS NOT NULL AND v_user_id IS NULL THEN",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261394200000: a v23 recusa o pagamento pelo app. create_marketplace_order_v23 ganha o trecho 0-ter (depois da idempotencia e da forma de
  // pagamento aceita, antes do 0-quater e de ler o carrinho): p_payment_method 'online' e' recusado para todo mundo, com o identificador
  // pedido_online_so_na_v24 no DETAIL. Cada marcador aparece UMA vez no corpo. A consulta 111a confere o corpo exato (md5), os atributos e a
  // ACL; a prova viva faz o comportamento.
  "20261394200000_a_v23_recusa_o_pagamento_pelo_app.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        { texto: "IF p_payment_method = 'online' THEN", vezes: 1 },
        { texto: "pedido_online_so_na_v24:", vezes: 1 },
      ],
    },
  ],
  // 20261399000000: as visitas da loja contam pelo porteiro. DUAS funcoes novas: contar_entrada (a unica porta do visitante: canal conferido contra a lista
  // fechada ANTES de gravar, dia vindo de fin__hoje(), pre-leitura sem trava que sai no teto, soma 1 e para no teto de 50000 por canal e dia) e crm_visitas (leitura so do admin atual, com as duas
  // travas de crm_visao; a previa fica fora de "visitas"; no_teto lista os dias e canais que bateram no teto). A tabela, a RLS e o ACL nao sao conferiveis aqui (so corpo de funcao): a consulta 117a e a prova
  // viva fazem isso (corpo exato por md5, atributos, ACL e o fechamento da tabela).
  "20261399000000_as_visitas_da_loja_contam_pelo_porteiro.sql": [
    {
      funcao: "contar_entrada",
      esperado: [
        {
          texto:
            "IF p_canal IS NULL OR p_canal NOT IN ('direto', 'instagram', 'whatsapp', 'outros_sites', 'previa') THEN",
          vezes: 1,
        },
        { texto: "v_dia date := public.fin__hoje();", vezes: 1 },
        {
          texto:
            "SELECT v.contagem INTO v_atual FROM public.visitas_por_dia v WHERE v.dia = v_dia AND v.canal = p_canal;",
          vezes: 1,
        },
        { texto: "IF v_atual >= 50000 THEN", vezes: 1 },
        {
          texto: "PERFORM set_config('synchronous_commit', 'off', true);",
          vezes: 1,
        },
        { texto: "VALUES (v_dia, p_canal, 1)", vezes: 1 },
        {
          texto:
            "ON CONFLICT (dia, canal) DO UPDATE SET contagem = v.contagem + 1 WHERE v.contagem < 50000;",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "crm_visitas",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto: "v_pessoas := v_direto + v_instagram + v_whatsapp + v_outros;",
          vezes: 1,
        },
        { texto: "AND canal <> 'previa'", vezes: 1 },
        { texto: "AND contagem >= 50000;", vezes: 1 },
      ],
    },
  ],
  // 20261398000000: o Inicio compara o mes anterior ate a mesma hora. painel_inicio troca SO a condicao de receita_mes_anterior (o ULTIMO dia dos
  // mesmos dias do mes anterior so conta ate a hora de agora, como a semana passada da 20261228000000) e ganha a variavel v_mes_ant_tem_o_dia (dia 29,
  // 30 ou 31 que nao existe no mes anterior nao corta: o ultimo dia dele vale inteiro). O resto do corpo e o da 20261390000000 (o lucro do mes inteiro, a
  // semana passada cortada na hora, a regra de estoque baixo e as duas travas de admin sobrevivem). A consulta 116a confere o corpo exato (md5), os
  // atributos e a ACL; a prova viva mede o comportamento (dia 1, 15, 28 a 31, fevereiro, virada de ano, hora exata).
  "20261398000000_o_inicio_compara_o_mes_anterior_ate_a_mesma_hora.sql": {
    funcao: "painel_inicio",
    esperado: [
      { texto: "v_mes_ant_tem_o_dia boolean;", vezes: 1 },
      {
        texto:
          "v_mes_ant_tem_o_dia := v_mes_ant_inicio + (v_hoje - v_mes_inicio) <= v_mes_inicio - 1;",
        vezes: 1,
      },
      {
        texto: "AND (dia < v_mes_ant_fim OR NOT v_mes_ant_tem_o_dia",
        vezes: 1,
      },
      {
        texto: "OR (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
        vezes: 1,
      },
      {
        texto:
          "AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
        vezes: 1,
      },
      {
        texto:
          "v_lucro := (public.fin_dre(v_mes_inicio, v_mes_fim) ->> 'lucro_liquido')::numeric;",
        vezes: 1,
      },
      { texto: "<= COALESCE(p.estoque_minimo, 5))", vezes: 1 },
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261399200000: a busca de produtos do painel e do balcao (get_admin_products_paged) acha por PALAVRAS, em qualquer ordem: o texto vira padroes de
  // ILIKE (v_padroes, sem acento, % _ e barra escapados) e TODAS as palavras precisam estar no texto junto do produto (nome, codigo, SKU, nome e valor das
  // variacoes ativas); o codigo de barras segue por IGUALDADE do texto inteiro. O filtro entra IGUAL nos dois blocos (total_count e pagina): cada
  // marcador do filtro vale 2 vezes. O resto e o corpo da 20261385000000. A consulta 119a confere o corpo exato (md5), os atributos e a ACL; a prova
  // viva mede o comportamento.
  "20261399200000_a_busca_de_produtos_do_painel_acha_por_palavras.sql": {
    funcao: "get_admin_products_paged",
    esperado: [
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      {
        texto:
          "FROM regexp_split_to_table(COALESCE(v_clean_search, ''), '[[:space:]]+') AS w(palavra)",
        vezes: 1,
      },
      { texto: "cardinality(v_padroes) = 0 OR", vezes: 2 },
      { texto: "p.codigo_barras = v_clean_search OR", vezes: 2 },
      {
        texto: "AND vc.active AND vc.codigo_barras = v_clean_search",
        vezes: 2,
      },
      {
        texto:
          "WHERE NOT EXISTS (SELECT 1 FROM unnest(v_padroes) AS w(padrao) WHERE t.texto NOT ILIKE w.padrao)",
        vezes: 2,
      },
    ],
  },
  // 20261399300000: o estorno em andamento nao e conta vencida. painel_inicio (contas_vencidas) e fin_resumo (a_pagar.vencido) passam a deixar de fora o
  // movimento previsto de origem 'estorno'; a_pagar_7d, a_receber_7d e o resto dos dois corpos ficam como estao (corpos da 20261398000000 e da
  // 20261199000000). A consulta 119a confere os dois corpos (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql": [
    {
      funcao: "painel_inicio",
      esperado: [
        {
          texto:
            "'contas_vencidas', (SELECT count(*) FROM prev WHERE tipo = 'saida' AND venc < v_hoje AND origem <> 'estorno'),",
          vezes: 1,
        },
        {
          texto:
            "'a_pagar_7d', (SELECT COALESCE(sum(valor), 0) FROM prev WHERE tipo = 'saida' AND venc <= v_hoje + 7),",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_resumo",
      esperado: [
        {
          texto:
            "'vencido', COALESCE((SELECT sum(valor) FROM previstos WHERE tipo = 'saida' AND venc < v_hoje AND origem <> 'estorno'), 0),",
          vezes: 1,
        },
        {
          texto:
            "'vencido', COALESCE((SELECT sum(valor) FROM previstos WHERE tipo = 'entrada' AND venc < v_hoje), 0),",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261399400000: a cliente e avisada no sino quando a loja responde a AVALIACAO dela (reply_review_atomic, as DUAS sobrecargas: (uuid,text) e
  // (uuid,text,uuid)). O corpo e o da 20261360000000 MAIS o passo 3 (aviso em notificacoes, um por avaliacao, dentro de BEGIN ... EXCEPTION: a falha do
  // aviso nunca perde a resposta); a linha de push_notifications_log continua sendo gravada (a consulta 27m a usa como rastro), por isso o marcador
  // "A10: log honesto" segue valendo UMA vez. buscarDef le UMA das duas sobrecargas, entao so entram marcadores que existem UMA vez em AMBOS os corpos
  // (o titulo do aviso leva aspas coladas e SEM o "!" do titulo do log). As guardas de admin tem a mesma frase nas duas. A consulta 120a confere o corpo
  // exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399400000_a_cliente_e_avisada_quando_a_loja_responde_sua_avaliacao.sql":
    {
      funcao: "reply_review_atomic",
      esperado: [
        {
          texto:
            "-- 3. Aviso no sino da cliente que escreveu a avaliacao (20261399400000).",
          vezes: 1,
        },
        { texto: "'Sua avaliação foi respondida'", vezes: 1 },
        { texto: "'/product-detail?id=' || v_product_id", vezes: 1 },
        { texto: "n.dados ->> 'review_id' = p_review_id::text", vezes: 1 },
        { texto: "EXCEPTION WHEN OTHERS THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto: "Unauthorized: Only admins can reply to reviews.",
          vezes: 1,
        },
        { texto: "A10: log honesto", vezes: 1 },
      ],
    },
  // 20261399500000: as estrelas do produto aparecem na vitrine. A funcao NOVA do gatilho recalcula produtos.rating e produtos.review_count do zero, so das avaliacoes
  // publicadas: tranca a linha do produto (ordem global por id) ANTES de ler as avaliacoes, e tudo roda num bloco BEGIN ... EXCEPTION (a falha da nota nunca desfaz a avaliacao).
  // Cada marcador aparece UMA vez no corpo: a trava (sem ela a segunda gravacao perde a primeira da conta), o filtro publicada (sem ele a pendente entraria na media), o bloco de
  // melhor esforco, os dois produtos da troca de produto e o piso 5 de quem nao tem avaliacao publicada. O gatilho (tgtype, colunas) e a ACL sao conferidos pelo bloco DO da
  // propria migration; a consulta 121a confere o corpo exato (md5), os atributos e a ACL.
  "20261399500000_as_estrelas_do_produto_aparecem_na_vitrine.sql": {
    funcao: "avaliacao_atualiza_a_nota_do_produto",
    esperado: [
      { texto: "FOR NO KEY UPDATE;", vezes: 1 },
      { texto: "AND r.status = 'publicada';", vezes: 1 },
      { texto: "EXCEPTION WHEN OTHERS THEN", vezes: 1 },
      { texto: "ARRAY[OLD.product_id, NEW.product_id]", vezes: 1 },
      { texto: "COALESCE(round(avg(r.rating), 1), 5)", vezes: 1 },
    ],
  },
  // 20261399600000: o resultado credita o custo da devolucao de venda de outro mes (fin_dre). Duas edicoes sobre o corpo da 20261382: o CMV do periodo e' v_cmv - v_cmv_volta, SEM o piso
  // GREATEST(..., 0) (pode ficar negativo: credito de custo), e a linha 'cmv' das linhas aparece quando o CMV nao e zero. Cada marcador aparece UMA vez no corpo. A consulta 122a confere o corpo
  // exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399600000_o_resultado_credita_o_custo_da_devolucao_de_outro_mes.sql": {
    funcao: "fin_dre",
    esperado: [
      { texto: "v_cmv := v_cmv - v_cmv_volta;", vezes: 1 },
      { texto: "WHERE v_cmv <> 0", vezes: 1 },
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      {
        texto:
          "THEN sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END)",
        vezes: 1,
      },
    ],
  },
  // 20261399700000: o painel de avaliacoes filtra o que esta em moderacao. get_admin_reviews_paged TROCA a assinatura (de 4 para 5 argumentos: o ultimo, p_status text DEFAULT 'todas', e a de 4 e' apagada na
  // mesma migration) e ganha UM predicado, na contagem e na consulta paginada: 'pendente' mostra so a fila; qualquer outro valor vale 'todas'. O corpo e o vivo da 20261381000000 (gate is_admin_atual, contadores
  // globais sem filtro). Cada marcador aparece no corpo as vezes abaixo (o predicado, 2: contagem e lista). A consulta 123a confere o corpo exato (md5), os atributos, a ACL e a assinatura unica.
  "20261399700000_o_painel_de_avaliacoes_filtra_o_que_esta_em_moderacao.sql": {
    funcao: "get_admin_reviews_paged",
    esperado: [
      { texto: "p_status text DEFAULT 'todas'::text", vezes: 1 },
      {
        texto: "v_so_pendentes := COALESCE(p_status = 'pendente', false);",
        vezes: 1,
      },
      {
        texto: "AND (NOT v_so_pendentes OR r.status = 'pendente')",
        vezes: 2,
      },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261399800000: as recomendacoes do produto contam o estoque das variacoes. get_product_recommendations troca SO a linha do filtro de estoque (a coluna crua `p.estoque > 0` vira a regra da vitrine: com variacao ATIVA,
  // a soma de stock_increment das ativas; senao, a coluna); o teto do limite, as 31 colunas (custo e fornecedor_id NULOS), a ordenacao e o filtro de ativo e de categoria/tags nao mudam. Cada marcador aparece UMA vez
  // no corpo (o marcador nao admite "zero vezes": a ausencia do filtro antigo e' do pos-voo da migration). A consulta 124a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261399800000_as_recomendacoes_do_produto_contam_o_estoque_das_variacoes.sql":
    [
      {
        funcao: "get_product_recommendations",
        esperado: [
          {
            texto:
              "AND CASE WHEN EXISTS (SELECT 1 FROM public.product_variants v WHERE v.product_id = p.id AND v.active) THEN",
            vezes: 1,
          },
          {
            texto:
              "(SELECT COALESCE(SUM(v.stock_increment),0) FROM public.product_variants v WHERE v.product_id = p.id AND v.active)",
            vezes: 1,
          },
          { texto: "ELSE p.estoque END > 0", vezes: 1 },
          {
            texto: "LIMIT LEAST(GREATEST(COALESCE(p_limit, 4), 1), 50);",
            vezes: 1,
          },
          {
            texto: "NULL::numeric(10,2),  -- custo: nunca sai desta funcao",
            vezes: 1,
          },
        ],
      },
    ],
  // 20261399970000: o ranking "Produtos que mais dao lucro" e o lucro do grafico diario descontam a devolucao e o estorno (get_admin_analytics_v2). O corpo e o da 20261251000000 com a conta do lucro
  // trocada em DOIS lugares (o ranking e o grafico diario): (q - devolvidas) x (preco - custo - cupom - cortesia) - perdidas x custo. Cada marcador e' contado no corpo da propria migration. A consulta 135a
  // confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399970000_o_ranking_de_lucro_desconta_a_devolucao.sql": {
    funcao: "get_admin_analytics_v2",
    esperado: [
      { texto: "- dev.perdidas * COALESCE(oic.custo, p.custo)", vezes: 2 },
      { texto: "resolucao_final IN ('reembolso', 'vale')", vezes: 4 },
      { texto: "AND rf.status = 'concluido'", vezes: 2 },
      { texto: "SUM(oi.quantity - dev.devolvidas)::int", vezes: 1 },
      { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261399994000: o item que a lojista marcou "Nao veio" (condicao 'ausente') FICA COM A CLIENTE no ranking "Produtos que mais dao lucro" e no lucro do grafico diario (get_admin_analytics_v2): a venda vale (nao e devolvida nem perdida) e so o
  // dinheiro devolvido ALEM das pecas que voltaram vira perda do item (reembolso_sem_peca, fator f). O corpo e o da 20261399970000 com esses trechos trocados, nos DOIS lugares (o ranking e o grafico diario) e no resto da cortesia (sobra).
  // Cada marcador e' contado no corpo da propria migration. A consulta 146a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399994000_o_item_que_nao_veio_fica_com_a_cliente_no_ranking_de_lucro.sql":
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "FILTER (WHERE di.reestocado_em IS NULL AND di.condicao IS DISTINCT FROM 'ausente')",
          vezes: 2,
        },
        { texto: "- dev.perdidas * COALESCE(oic.custo, p.custo)", vezes: 2 },
        { texto: "- dev.reembolso_sem_peca)", vezes: 2 },
        { texto: "AS reembolso_sem_peca", vezes: 2 },
        {
          texto:
            "SUM(di.quantidade) FILTER (WHERE di.condicao IS DISTINCT FROM 'ausente'), 0))::int AS devolvidas",
          vezes: 2,
        },
        {
          texto:
            "THEN LEAST(1, GREATEST(0, COALESCE(dv.valor_reembolso, 0) - x.vv - COALESCE(dv.valor_frete_ida, 0)) / x.va)",
          vezes: 2,
        },
        { texto: "resolucao_final IN ('reembolso', 'vale')", vezes: 4 },
        { texto: "SUM(oi.quantity - dev.devolvidas)::int", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  // 20261399995000: o lucro por produto (ranking "Produtos que mais dao lucro" e lucro do grafico diario, get_admin_analytics_v2) CASA COM O FINANCEIRO, pedido a pedido: o que a cliente pagou menos TODO o dinheiro
  // devolvido (devolucao, estorno ou site do Mercado Pago, sem frete) menos o custo das pecas que nao voltaram a prateleira; o pedido 'estornado' entra. So os blocos 4 e 5 do corpo mudam (nos DOIS lugares: o ranking e o
  // grafico diario). Cada marcador e' contado no corpo da propria migration. A consulta 147a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento contra o Financeiro.
  "20261399995000_o_lucro_do_ranking_casa_com_o_financeiro_pedido_a_pedido.sql":
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "pc.q * (pc.pago - COALESCE(oic.custo, p.custo)) + COALESCE(oic.custo, p.custo) * pc.reestocadas - pc.dinheiro_dev",
          vezes: 2,
        },
        {
          texto:
            "CASE WHEN x.vv > 0 THEN LEAST(m.pm, x.vv) / x.vv ELSE 0 END AS fv",
          vezes: 2,
        },
        {
          texto:
            "CASE WHEN x.va > 0 THEN LEAST(GREATEST(m.pm - x.vv, 0), x.va) / x.va ELSE 0 END AS fa",
          vezes: 2,
        },
        { texto: "GREATEST(0, m.pm - x.vv - x.va) AS excesso", vezes: 2 },
        {
          texto:
            "LEAST(oi.quantity * pg.pago, COALESCE(dv.dinheiro, 0)) AS dinheiro_dev",
          vezes: 2,
        },
        { texto: "(t.residual + t.excesso)", vezes: 2 },
        { texto: "CASE WHEN t.estornado THEN 1", vezes: 2 },
        { texto: "'recebido_na_entrega', 'estornado')", vezes: 4 },
        { texto: "resolucao_final IN ('reembolso', 'vale')", vezes: 2 },
        { texto: "FILTER (WHERE pc.pst <> 'estornado')", vezes: 1 },
        { texto: "SUM(pc.q - pc.devolvidas)::int", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  // 20261399998000: a loja recebe o plano por uma porta unica. DUAS funcoes NOVAS: assinatura_da_loja_definir_chave (guarda o hash SHA-256 da chave da loja; so service_role) e assinatura_da_loja_gravar (a porta: autentica o
  // hash da chave ANTES de olhar p_dados, lista branca de 10 campos, grava a linha 1 por um INSERT ... ON CONFLICT que ignora a gravacao mais velha e nunca toca recursos nem observacao). A tabela da chave, a RLS e a ACL nao sao
  // conferiveis aqui (so corpo de funcao): a consulta 150c e a prova viva fazem isso (corpo exato por md5, atributos, EXECUTE por papel e o fechamento da tabela). O marcador nao admite "zero vezes": a ausencia de recursos
  // e observacao no UPDATE e' provada pela prova viva e pelo teste da migration.
  "20261399998000_a_loja_recebe_o_plano_por_porta_unica.sql": [
    {
      funcao: "assinatura_da_loja_definir_chave",
      esperado: [
        {
          texto: "IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN",
          vezes: 1,
        },
        { texto: "ON CONFLICT (id) DO NOTHING;", vezes: 1 },
        {
          texto: "RAISE EXCEPTION 'chave_ja_definida' USING ERRCODE = '23505';",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "assinatura_da_loja_gravar",
      esperado: [
        {
          texto:
            "v_enviado := encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex');",
          vezes: 1,
        },
        {
          texto:
            "IF v_guardado IS NULL OR p_chave IS NULL OR p_chave = '' OR v_enviado <> v_guardado THEN",
          vezes: 1,
        },
        {
          texto: "RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'campo_nao_permitido' USING ERRCODE = '22023', DETAIL = 'campo: ' || left(v_campo, 40);",
          vezes: 1,
        },
        {
          texto: "IF v_instante > clock_timestamp() + interval '1 day' THEN",
          vezes: 1,
        },
        {
          texto: "WHERE a.atualizado_em <= EXCLUDED.atualizado_em;",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261590000000: a loja guarda o dia da pausa do teste. SUCESSORA da porta da 20261399998000: assinatura_da_loja_gravar ganha a 11a chave OPCIONAL pausa_em (ausente grava NULL) e a
  // coluna assinatura_da_loja.pausa_em. Os marcadores da 20261399998000 (autentica pelo hash antes de olhar p_dados, lista branca, mais velho ignorado) continuam valendo uma vez cada,
  // mais os da chave opcional: a lista branca com v_opcionais, a data ausente que vira NULL no mesmo laco das outras e o UPDATE que reescreve pausa_em. A coluna, o corpo exato (md5), a
  // ACL e o leitor intacto sao da consulta 195a e da prova viva.
  "20261590000000_a_loja_guarda_o_dia_da_pausa_do_teste.sql": [
    {
      funcao: "assinatura_da_loja_gravar",
      esperado: [
        {
          texto:
            "v_enviado := encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex');",
          vezes: 1,
        },
        {
          texto:
            "IF v_guardado IS NULL OR p_chave IS NULL OR p_chave = '' OR v_enviado <> v_guardado THEN",
          vezes: 1,
        },
        {
          texto: "RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'campo_nao_permitido' USING ERRCODE = '22023', DETAIL = 'campo: ' || left(v_campo, 40);",
          vezes: 1,
        },
        {
          texto: "IF v_instante > clock_timestamp() + interval '1 day' THEN",
          vezes: 1,
        },
        {
          texto: "WHERE a.atualizado_em <= EXCLUDED.atualizado_em;",
          vezes: 1,
        },
        {
          texto: "WHERE k <> ALL (v_chaves || v_opcionais) ORDER BY k LIMIT 1;",
          vezes: 1,
        },
        {
          texto:
            "IF (p_dados -> v_campo) IS NULL OR jsonb_typeof(p_dados -> v_campo) = 'null' THEN",
          vezes: 1,
        },
        { texto: "pausa_em = EXCLUDED.pausa_em,", vezes: 1 },
      ],
    },
  ],
  // 20261600000000: a loja pausa o pedido novo. Funcoes NOVAS (nenhuma sucessora): sem esta entrada a migration saia PULADA (saida 2). Os marcadores sao as
  // decisoes que, tiradas, voltam a vender com a loja pausada ou pausam antes da hora: o sinal do teste sem pausa_em nao pausa, o inicio nunca antes de
  // pausa_em, o motivo so a partir do inicio, as duas recusas do gatilho e o admin de AGORA na manutencao e no painel. A tabela, o corpo exato (md5), a ACL
  // e os 2 gatilhos sao da consulta 196a e da prova viva.
  "20261600000000_a_loja_pausa_o_pedido_novo.sql": [
    {
      funcao: "data_da_pausa_de_vendas",
      esperado: [
        {
          texto:
            "WHEN p_teste_ate IS NOT NULL AND p_teste_ate = p_proxima AND p_pausa_em IS NULL THEN NULL",
          vezes: 1,
        },
        { texto: "p_suspensa_desde, p_pausa_em) AS inicio", vezes: 1 },
      ],
    },
    {
      funcao: "motivo_da_loja_nao_aceitar_pedido",
      esperado: [
        {
          texto:
            "v_inicio := public.data_da_pausa_de_vendas(v_teste_ate, v_proxima, v_suspensa_desde, v_pausa_em);",
          vezes: 1,
        },
        { texto: "IF v_inicio IS NULL OR v_hoje < v_inicio THEN", vezes: 1 },
      ],
    },
    {
      funcao: "a_loja_aceita_pedido_novo",
      esperado: [
        {
          texto:
            "v_admin_atual := COALESCE(public.is_admin() AND public.is_admin_atual(), false);",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'A loja está em manutenção. Tente de novo mais tarde.' USING ERRCODE = 'P0001';",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'Esta loja não está aceitando pedidos agora.' USING ERRCODE = 'P0001';",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "situacao_das_vendas_da_loja",
      esperado: [
        {
          texto:
            "IF NOT COALESCE(public.is_admin() AND public.is_admin_atual(), false) THEN",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261399997000: o pedido guarda quem vai receber. create_marketplace_order_v23 e v24 ganham UMA chave na copia do endereco salvo para dentro do pedido (bloco 6-bis): o nome que a cliente
  // digitou em "Quem vai receber" (user_addresses.recipient_name, aparado; vazio vira NULL e some). Cada marcador aparece UMA vez em cada corpo. A consulta 150a confere o corpo exato (md5), os
  // atributos e a ACL; a prova viva faz o comportamento (com nome, sem nome, sem conta, retirada, endereco digitado, pedido antigo).
  "20261399997000_o_pedido_guarda_quem_vai_receber.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto: "'recipient_name', NULLIF(btrim(ua.recipient_name), '')",
          vezes: 1,
        },
        { texto: "'reference', ua.reference,", vezes: 1 },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto: "'recipient_name', NULLIF(btrim(ua.recipient_name), '')",
          vezes: 1,
        },
        { texto: "'reference', ua.reference,", vezes: 1 },
      ],
    },
  ],
  // 20261399996000: o painel de avaliacoes filtra o que esta sem resposta. get_admin_reviews_paged (a MESMA assinatura de 5 argumentos da 20261399700000) ganha o terceiro valor de p_status:
  // 'sem_resposta' liga SO o predicado merchant_reply IS NULL (a regra do sino), na contagem e na consulta paginada; o filtro de moderacao e o gate ficam como estao. Cada marcador aparece no corpo as
  // vezes abaixo. A consulta 148a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399996000_o_painel_de_avaliacoes_filtra_o_que_esta_sem_resposta.sql": {
    funcao: "get_admin_reviews_paged",
    esperado: [
      { texto: "p_status text DEFAULT 'todas'::text", vezes: 1 },
      {
        texto:
          "v_so_sem_resposta := COALESCE(p_status = 'sem_resposta', false);",
        vezes: 1,
      },
      {
        texto: "AND (NOT v_so_sem_resposta OR r.merchant_reply IS NULL)",
        vezes: 2,
      },
      {
        texto: "AND (NOT v_so_pendentes OR r.status = 'pendente')",
        vezes: 2,
      },
      { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261399980000: as listas de Produtos, Pedidos e Cancelados do painel nao repetem nem escondem ninguem entre as paginas. As TRES funcoes (get_admin_products_paged, get_admin_orders_paged e
  // get_admin_orders_cancelados_recentes) ganham SO o desempate pelo id no fim do ORDER BY (o marcador do ORDER BY aparece UMA vez em cada e a frase do comentario do desempate tambem). As duas travas de
  // admin (is_admin e is_admin_atual; a de produtos so tem a is_admin_atual) seguem UMA vez em cada corpo. A consulta 140a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399980000_as_listas_do_painel_nao_repetem_nem_escondem_ninguem_entre_as_paginas.sql":
    [
      {
        funcao: "get_admin_products_paged",
        esperado: [
          { texto: "ORDER BY p.data_cadastro DESC,", vezes: 1 },
          {
            texto: "-- (20261399980000). A ordem escolhida continua mandando.",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
      {
        funcao: "get_admin_orders_paged",
        esperado: [
          { texto: "o.created_at DESC,", vezes: 1 },
          {
            texto:
              "O pedido do numero digitado continua primeiro e a data continua mandando.",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
      {
        funcao: "get_admin_orders_cancelados_recentes",
        esperado: [
          { texto: "o.created_at DESC,", vezes: 1 },
          {
            texto:
              "-- (20261399980000). A ordem de atencao do cancelamento continua mandando.",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261399985000: o grafico do Financeiro soma so as contas ativas. fin_resumo ganha SO a chave serie[].variacao_saldo (a CTE variacao: quanto o saldo das contas ATIVAS mudou em cada dia, pela mesma conta de
  // fin__saldos: so a partir do saldo_inicial_em de cada conta, ate hoje, transferencia sai de uma e entra na outra); serie[].entradas e saidas, o vencido sem estorno (20261399300000), as duas travas de admin e o
  // resto do JSON ficam como estao (corpo da 20261399300000). A consulta 141a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399985000_o_grafico_do_financeiro_soma_so_as_contas_ativas.sql": [
    {
      funcao: "fin_resumo",
      esperado: [
        {
          texto:
            "JOIN public.fin_contas c ON c.ativa AND (m.conta_id = c.id OR m.conta_destino_id = c.id)",
          vezes: 1,
        },
        {
          texto: "WHERE m.data >= c.saldo_inicial_em AND m.data <= v_hoje",
          vezes: 1,
        },
        {
          texto:
            "'variacao_saldo', COALESCE((SELECT sum(v.valor) FROM variacao v WHERE v.dia = d.dia::date), 0)",
          vezes: 1,
        },
        {
          texto:
            "'vencido', COALESCE((SELECT sum(valor) FROM previstos WHERE tipo = 'saida' AND venc < v_hoje AND origem <> 'estorno'), 0),",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // 20261405400000: solicitar_devolucao rateia o cupom pela diferenca entre dois totais acumulados.
  // O mapa aceita so contagens positivas; a ausencia da formula antiga fica no pos-voo. A 157a confere corpo exato, atributos e ACL.
  "20261405400000_a_devolucao_integral_nao_perde_o_centavo_do_cupom.sql": [
    {
      funcao: "solicitar_devolucao",
      esperado: [
        {
          texto:
            "round(v_oi.price * v_cupom_num * (v_ja + v_qtd) / v_cupom_den, 2)",
          vezes: 1,
        },
        {
          texto: "round(v_oi.price * v_cupom_num * v_ja / v_cupom_den, 2)",
          vezes: 1,
        },
        { texto: "v_cupom_den := v_o.subtotal;", vezes: 1 },
      ],
    },
  ],
  // 20261405800000: a conferência recusa desconto zero após o teto.
  "20261405800000_o_cupom_que_nao_da_desconto_nao_vale.sql": [
    {
      funcao: "validate_coupon_secure_v2",
      esperado: [
        { texto: "IF v_discount <= 0 THEN", vezes: 1 },
        {
          texto: "Este cupom não dá desconto em uma compra deste valor.",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261710000000: Escala 300 Banco Fase 3 (T48-02, T48-03, T48-04) — hardening de paginacao e otimizacao das
  // 4 RPCs paginadas e metricas do painel sem mudar assinatura, ACL, guardas de admin nem contrato de retorno.
  "20261710000000_rpcs_paginadas_painel_escala.sql": [
    {
      funcao: "get_admin_orders_paged",
      esperado: [
        {
          texto:
            "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);",
          vezes: 1,
        },
        {
          texto:
            "v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);",
          vezes: 1,
        },
        { texto: "WITH filtrados AS MATERIALIZED (", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto: "'variacao_nome_na_compra', oi.variacao_nome_na_compra,",
          vezes: 2,
        },
      ],
    },
    {
      funcao: "get_admin_reviews_paged",
      esperado: [
        {
          texto:
            "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);",
          vezes: 1,
        },
        { texto: "FILTER (WHERE r.status = 'publicada')", vezes: 8 },
        { texto: "WITH filtradas AS MATERIALIZED (", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "get_reviews_metrics",
      esperado: [
        { texto: "FROM public.public_profiles pp", vezes: 1 },
        { texto: "FROM public.produtos pr", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "get_admin_questions_paged",
      esperado: [
        {
          texto:
            "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);",
          vezes: 1,
        },
        { texto: "WITH filtradas AS MATERIALIZED (", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql":
    [
      {
        funcao: "get_admin_orders_paged",
        esperado: [
          {
            texto: "'variacao_nome_na_compra', oi.variacao_nome_na_compra,",
            vezes: 1,
          },
          {
            texto: "'variacao_valor_na_compra', oi.variacao_valor_na_compra,",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
      {
        funcao: "get_orders_by_otp_v2",
        esperado: [
          {
            texto: "'variacao_nome_na_compra', oi.variacao_nome_na_compra,",
            vezes: 1,
          },
          {
            texto: "'variacao_valor_na_compra', oi.variacao_valor_na_compra,",
            vezes: 1,
          },
          { texto: "FOR UPDATE OF v", vezes: 1 },
        ],
      },
    ],
  // 20261642000000: a peca que volta sem tamanho espera a lojista. devolver_estoque e admin_devolucao_concluir ganham o ramo do item SEM variacao
  // de produto que tem variacao ligada (a peca vai para pecas_sem_tamanho e nao conta como creditada); resolver_peca_sem_tamanho credita a
  // variacao escolhida uma vez so. Os marcadores sao as decisoes que, tiradas, voltam o defeito ou o pioram. Os corpos exatos (md5) sao da
  // consulta 202a e do pos-voo; o comportamento e da prova viva a-peca-que-volta-sem-tamanho-viva.cjs.
  // O predicado do ELSIF ("variacao LIGADA no produto") vai CONTIGUO ao INSERT em pecas_sem_tamanho que ele guarda: a
  // 20261657000000 repete o mesmo predicado no sub-bloco dela, e solto ele casa 2x no corpo vivo depois dela (divergencia
  // falsa na conferencia de um lote 642..657) e ainda deixa a copia do sub-bloco cobrir o ELSIF sem o filtro. Contiguo, casa
  // exatamente 1x no corpo da 642, da 1653 e da 1657 -- o "1x" continua sendo o contrato: um segundo ELSIF igual e' A MAIS.
  "20261642000000_a_peca_que_volta_sem_tamanho_espera_a_lojista.sql": [
    {
      funcao: "devolver_estoque",
      esperado: [
        {
          texto:
            "WHERE v.product_id = v_item.product_id AND v.active = true) THEN\n            INSERT INTO public.pecas_sem_tamanho (produto_id, order_id, order_item_id, origem)",
          vezes: 1,
        },
        { texto: "FROM generate_series(1, v_credito);", vezes: 1 },
        {
          texto:
            "SELECT v_item.product_id, p_order_id, v_item.id, 'pedido_desfeito'",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        {
          texto:
            "WHERE v.product_id = v_di.product_id AND v.active = true) THEN\n        INSERT INTO public.pecas_sem_tamanho (produto_id, order_id, order_item_id, devolucao_item_id, origem)",
          vezes: 1,
        },
        { texto: "FROM generate_series(1, v_di.quantidade);", vezes: 1 },
        // O retorno em DUAS metades, 1x cada: a 20261659000000 poe "- v_fora_do_estoque" entre elas e a soma 'fora_do_estoque' depois,
        // e o marcador inteiro (contiguo) casava 0x no corpo vivo depois dela (divergencia falsa num lote que a inclui).
        { texto: "'reestocados', v_reestocados - v_sem_tamanho", vezes: 1 },
        { texto: "'sem_tamanho', v_sem_tamanho", vezes: 1 },
      ],
    },
    {
      funcao: "resolver_peca_sem_tamanho",
      esperado: [
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "IF v_peca.resolvida_em IS NOT NULL THEN", vezes: 1 },
        { texto: "IF v_variante.active IS NOT TRUE THEN", vezes: 1 },
        {
          texto: "SET stock_increment = COALESCE(stock_increment, 0) + 1",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261630000000: a loja ja suspensa tambem pausa. marcar_suspensa_desde (o gatilho da 20261600000000) ganha o ramo de quem SEGUE suspensa
  // sem dia. Os marcadores sao as decisoes que, tiradas, voltam o defeito ou o pioram: o ramo novo grava SO quando o dia e' NULL (sem ele o
  // reenvio recomecaria a contagem todo dia), os dois INSERT da marca (entrar e seguir sem dia) e o apagar ao sair. O corpo exato (md5) e da
  // consulta 199a e do pos-voo; o comportamento e da prova viva a-loja-ja-suspensa-tambem-pausa-viva.cjs.
  "20261630000000_a_loja_ja_suspensa_tambem_pausa.sql": [
    {
      funcao: "marcar_suspensa_desde",
      esperado: [
        { texto: "WHERE p.suspensa_desde IS NULL;", vezes: 1 },
        {
          texto: "INSERT INTO public.pausa_de_vendas AS p (id, suspensa_desde)",
          vezes: 2,
        },
        {
          texto:
            "UPDATE public.pausa_de_vendas SET suspensa_desde = NULL WHERE id = 1 AND suspensa_desde IS NOT NULL;",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261620000000: a soma das categorias fecha com o faturamento no centavo. get_category_analytics troca SO a saida: cada
  // categoria em centavos pelo maior resto e a media a partir do valor arredondado. Os marcadores sao o centavo do maior
  // resto, a media, o filtro de dinheiro reconhecido e a guarda do admin de AGORA (as duas ultimas nao podem sumir no REPLACE).
  // O corpo exato (md5) e do preflight da propria migration; o comportamento e da prova viva analise-por-categoria-so-conta-pedido-pago.
  "20261620000000_a_soma_das_categorias_fecha_com_o_faturamento_no_centavo.sql":
    [
      {
        funcao: "get_category_analytics",
        esperado: [
          {
            texto: "CASE WHEN c.fila_do_resto <= c.faltam THEN 1 ELSE 0 END",
            vezes: 1,
          },
          {
            texto: "ROUND(r.valor_total / r.num_pedidos, 2) AS ticket_medio",
            vezes: 1,
          },
          {
            texto:
              "AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261706000000: analise por categoria filtra pedidos antes de ler marketplace_order_items (evita varrer 100% dos itens
  // fora do periodo antes da window function de fatia). Preserva o maior resto no centavo, o filtro de pagamento e is_admin_atual.
  "20261706000000_analise_por_categoria_filtra_pedidos_antes.sql": [
    {
      funcao: "get_category_analytics",
      esperado: [
        {
          texto:
            "JOIN public.marketplace_order_items oi ON oi.order_id = pe.id",
          vezes: 1,
        },
        {
          texto: "CASE WHEN c.fila_do_resto <= c.faltam THEN 1 ELSE 0 END",
          vezes: 1,
        },
        {
          texto: "ROUND(r.valor_total / r.num_pedidos, 2) AS ticket_medio",
          vezes: 1,
        },
        {
          texto:
            "AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261412000000_o_crm_ignora_reembolso_integral.sql": [
    {
      funcao: "crm__vendas",
      esperado: [
        {
          texto: "AND d.status = 'concluida' AND d.reembolso_manual",
          vezes: 1,
        },
        { texto: "HAVING sum(d.valor_reembolso) > 0", vezes: 1 },
        { texto: "AND r.status = 'concluido'", vezes: 1 },
      ],
    },
    {
      funcao: "get_admin_customers_paged",
      esperado: [
        { texto: "FROM public.crm__vendas(now()) v", vezes: 1 },
        { texto: "COALESCE(c.total, 0) as total_spent", vezes: 1 },
      ],
    },
    {
      funcao: "get_admin_user_detail",
      esperado: [
        { texto: "FROM public.crm__vendas(now()) v", vezes: 1 },
        {
          texto: "'pedidos_pagos_da_conta', v_pedidos_pagos_da_conta",
          vezes: 1,
        },
      ],
    },
  ],
  "20261406000000_o_pedido_guarda_o_nome_antigo_da_opcao.sql": {
    funcao: "guardar_rotulo_da_opcao_no_pedido",
    esperado: [
      { texto: "variacao_nome_na_compra = OLD.name", vezes: 1 },
      { texto: "variacao_valor_na_compra = OLD.value", vezes: 1 },
      { texto: "AND variacao_nome_na_compra IS NULL", vezes: 1 },
      { texto: "EXCEPTION WHEN OTHERS", vezes: 1 },
    ],
  },
  "20261405900000_o_custo_do_cancelamento_fica_no_mes_da_volta.sql": {
    funcao: "fin_dre",
    esperado: [
      {
        texto: "AND public.fin__dia(o.stock_returned_at) <= m.data_competencia",
        vezes: 1,
      },
      {
        texto:
          "AND public.fin__dia(o.stock_returned_at) BETWEEN p_inicio AND p_fim",
        vezes: 1,
      },
      { texto: "oi.quantity - COALESCE(sum(di.quantidade), 0)", vezes: 1 },
    ],
  },
  // 20261405700000: RPC nova só para admin; a 159a confere corpo e ACL.
  "20261405700000_cancelar_pedido_do_painel_confere_a_etapa.sql": [
    {
      funcao: "cancelar_pedido_do_painel",
      esperado: [
        { texto: "NOT public.is_admin_atual()", vezes: 1 },
        { texto: "p_status_esperado IS NULL", vezes: 1 },
        {
          texto:
            "'cancelled', p_notes, auth.uid(), true, false, p_status_esperado",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "pedido__mudar_status_com_etapa",
      esperado: [
        { texto: "v_old_status IS DISTINCT FROM p_status_esperado", vezes: 1 },
        { texto: "pedido_status_mudou:", vezes: 1 },
        ...MARCADORES_RETIRADA_PRONTA,
      ],
    },
  ],
  // 20261405600000: retirada pronta ganha exceção só no cancelamento pelo admin.
  "20261405600000_cancelar_retirada_pronta.sql": [
    {
      funcao: "pedido__mudar_status",
      esperado: MARCADORES_RETIRADA_PRONTA,
      sucessora: {
        funcao: "pedido__mudar_status_com_etapa",
        delegacao: "RETURN public.pedido__mudar_status_com_etapa(",
      },
    },
  ],
  // 20261404000000: a observacao da inspecao da devolucao e so da loja. devolucao_detalhe ganha SO a troca da linha do RETURN (a chave observacao_inspecao sai do JSON quando quem chama nao e o admin ATUAL); as duas
  // travas do topo (is_admin e is_admin_atual) ficam como estao. O REVOKE da tabela devolucoes e o GRANT por coluna NAO se conferem aqui (so sabemos ler corpo de funcao): a conferencia final da propria migration mede o
  // privilegio EFETIVO e a consulta 156a o confirma. A consulta 156a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261404000000_a_observacao_da_inspecao_so_a_loja_ve.sql": [
    {
      funcao: "devolucao_detalhe",
      esperado: [
        {
          texto:
            "RETURN CASE WHEN public.is_admin_atual() THEN to_jsonb(v_d) ELSE to_jsonb(v_d) - 'observacao_inspecao' END || jsonb_build_object(",
          vezes: 1,
        },
        { texto: "to_jsonb(v_d) - 'observacao_inspecao'", vezes: 1 },
        { texto: "AND NOT public.is_admin()) THEN", vezes: 1 },
        { texto: "AND NOT public.is_admin_atual()) THEN", vezes: 1 },
      ],
    },
  ],
  // 20261402000000: o Inicio mostra o dinheiro a devolver e a margem do Financeiro. painel_inicio ganha SO as chaves dinheiro_a_devolver {valor, pedidos} (a conta da lista "Devolver agora" da tela de
  // Pedidos, em centavos) e mes.receita_liquida (a do fin_dre do mesmo periodo do lucro; a leitura do fin_dre passa a ser UMA so, v_dre); as chaves que ja existiam, o vencido sem estorno (20261399300000) e as duas
  // travas de admin ficam como estao (corpo da 20261399300000). A consulta 154a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql":
    [
      {
        funcao: "painel_inicio",
        esperado: [
          {
            texto: "v_dre := public.fin_dre(v_mes_inicio, v_mes_fim);",
            vezes: 1,
          },
          { texto: "'receita_liquida', v_receita_liquida", vezes: 1 },
          { texto: "'dinheiro_a_devolver', jsonb_build_object(", vezes: 1 },
          { texto: "WHERE o.status = 'cancelled'", vezes: 1 },
          {
            texto:
              "'contas_vencidas', (SELECT count(*) FROM prev WHERE tipo = 'saida' AND venc < v_hoje AND origem <> 'estorno'),",
            vezes: 1,
          },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  // 20261397000000: o desconto do cupom de porcentagem e' arredondado ao centavo. As TRES funcoes (create_marketplace_order_v23/v24 e
  // validate_coupon_secure_v2) trocam SO a linha da conta do desconto percentual: `round(<subtotal * valor / 100>, 2)` no lugar da conta crua.
  // Cada marcador aparece UMA vez no corpo (o marcador nao admite "zero vezes": a ausencia da conta antiga e' do pos-voo da migration e da
  // consulta 115a, que confere o corpo exato por md5, os atributos e a ACL); a prova viva faz o comportamento.
  "20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto:
            "v_discount_amount := round((v_calculated_subtotal * v_coupon_val) / 100, 2);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "v_discount_amount := round((v_calculated_subtotal * v_coupon_val) / 100, 2);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "validate_coupon_secure_v2",
      esperado: [
        {
          texto: "v_discount := round((p_subtotal * v_coupon.value) / 100, 2);",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261394100000: a lista de recomendacoes do produto tem teto. get_product_recommendations troca SO a linha do LIMIT (o limite pedido vale no
  // maximo 50; NULL vale o padrao 4); o filtro, a ordenacao e as 31 colunas (custo e fornecedor_id NULOS) nao mudam. A consulta 107a confere o
  // corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261394100000_a_lista_de_recomendacoes_do_produto_tem_teto.sql": [
    {
      funcao: "get_product_recommendations",
      esperado: [
        {
          texto: "LIMIT LEAST(GREATEST(COALESCE(p_limit, 4), 1), 50);",
          vezes: 1,
        },
        {
          texto: "NULL::numeric(10,2),  -- custo: nunca sai desta funcao",
          vezes: 1,
        },
        {
          texto:
            "NULL::uuid,           -- fornecedor_id: nunca sai desta funcao",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261395000000: a busca de devolucao acha o numero do pedido. admin_devolucoes_listar troca o corpo (CREATE OR REPLACE) e a consulta 108a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261395000000_a_busca_de_devolucao_acha_o_numero_do_pedido.sql": [
    {
      funcao: "admin_devolucoes_listar",
      esperado: [
        {
          texto:
            "OR upper(right(d.order_id::text, 6)) = upper(btrim(ltrim(v_busca, '#'))))",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261395100000: a grade antiga nao ressuscita variacao excluida. salvar_produto_com_grade troca o corpo (CREATE OR REPLACE) e a consulta 109a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261395100000_a_grade_antiga_nao_ressuscita_variacao_excluida.sql": [
    {
      funcao: "salvar_produto_com_grade",
      esperado: [
        {
          texto: "20261395100000: variacao que alguem excluiu",
          vezes: 1,
        },
        {
          texto:
            "      CONTINUE;\n    END IF;\n    INSERT INTO public.product_variants",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261395200000: a conclusao da devolucao tranca na mesma ordem da compra. admin_devolucao_concluir troca o corpo (CREATE OR REPLACE) e a consulta 110a confere o corpo exato (md5), os atributos e a ACL; a prova viva faz o comportamento.
  "20261395200000_a_conclusao_da_devolucao_tranca_na_mesma_ordem_da_compra.sql":
    [
      {
        funcao: "admin_devolucao_concluir",
        esperado: [
          {
            texto: ">>> ordem global das travas (20261395200000)",
            vezes: 1,
          },
          {
            texto: "<<< ordem global das travas (20261395200000)",
            vezes: 1,
          },
        ],
      },
    ],
  // 20261396000000: cada conta tem no maximo 10 aparelhos com aviso ligado. A funcao NOVA do gatilho conta so o endpoint novo (o re-registro por upsert
  // sai antes), toma a trava por conta antes de contar e so recusa quem nao e' administrador; a consulta 112a confere o corpo exato (md5), os atributos e a ACL.
  "20261396000000_cada_conta_tem_no_maximo_10_aparelhos_com_aviso.sql": {
    funcao: "push_inscricoes_limite_por_conta",
    esperado: [
      { texto: "s.endpoint = NEW.endpoint", vezes: 2 },
      {
        texto:
          "pg_advisory_xact_lock(hashtextextended('push_subscriptions_limite:'",
        vezes: 1,
      },
      { texto: "LIMIT v_limite", vezes: 1 },
      { texto: "AND NOT public.rls_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261396100000: a pergunta do produto nasce com a data de agora. A funcao NOVA do gatilho troca created_at por now() so para cliente que nao e'
  // administrador (a excecao do admin e da sessao direta); a consulta 113a confere o corpo exato (md5), os atributos e a ACL.
  "20261396100000_a_pergunta_nasce_com_a_data_de_agora.sql": {
    funcao: "pergunta_nasce_com_a_data_de_agora",
    esperado: [
      { texto: "NEW.created_at := now();", vezes: 1 },
      { texto: "AND NOT public.rls_admin_atual() THEN", vezes: 1 },
    ],
  },
  // 20261382: o resultado (fin_dre) mostra tarifa, juro e quebra como despesa. So o 'valor' das linhas do grupo financeiro ganha o
  // sinal (entrada menos saida); o resto do corpo e' o da 20261242. A consulta 87a confere o corpo exato (md5), os atributos e a ACL.
  "20261382000000_o_resultado_mostra_tarifa_juro_e_quebra_como_despesa.sql": {
    funcao: "fin_dre",
    esperado: [
      "IF NOT public.is_admin() THEN",
      "IF NOT public.is_admin_atual() THEN",
      "CASE WHEN grupo_dre = 'financeiro'",
      "THEN sum(CASE WHEN tipo = 'entrada' THEN valor ELSE -valor END)",
      "ELSE sum(valor) END AS valor_dre,",
      "'categoria', g.nome, 'valor', g.valor_dre)",
    ],
  },
  // 20261381: o ex-admin perde o acesso na hora no resto do painel. Dez RPCs trocam so o gate (is_admin -> is_admin_atual); as 21
  // politicas e a politica nova de banners nao sao conferiveis aqui (so corpo de funcao): a consulta 86a e a prova viva fazem isso.
  "20261381000000_ex_admin_perde_o_acesso_na_hora_no_resto_do_painel.sql": [
    ["get_admin_reviews_paged", "IF NOT public.is_admin_atual() THEN"],
    ["get_admin_questions_paged", "IF NOT public.is_admin_atual() THEN"],
    ["get_admin_products_paged", "IF NOT public.is_admin_atual() THEN"],
    ["get_reviews_metrics", "IF NOT public.is_admin_atual() THEN"],
    [
      "buscar_por_codigo_barras",
      "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
    ],
    [
      "read_store_identity",
      "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
    ],
    ["assinatura_da_loja_ler", "IF NOT public.is_admin_atual() THEN"],
    ["record_vor_action", "IF NOT public.is_admin_atual() THEN"],
    ["reorder_banners_atomic", "IF NOT public.is_admin_atual() THEN"],
    ["swap_banner_order", "IF NOT public.is_admin_atual() THEN"],
  ].map(([funcao, texto]) => ({ funcao, esperado: [{ texto, vezes: 1 }] })),
  // 20261383: so o dono da loja define cargo. As tabelas dono_da_loja e cargo_log, as politicas e o gatilho nao sao conferiveis aqui (so corpo
  // de funcao): a consulta 88a e a prova viva fazem isso. Aqui: a porta (dono conferido na tabela e admin atual, janela do gatilho, releitura, auth.users
  // sempre, log) e o gatilho (janela so para o dono da funcao, mensagem de recusa).
  "20261383000000_so_o_dono_da_loja_define_cargo.sql": [
    {
      funcao: "definir_cargo",
      esperado: [
        {
          texto: "FROM public.dono_da_loja d WHERE d.user_id = v_quem",
          vezes: 1,
        },
        {
          texto: "IF NOT public.is_admin_atual() THEN",
          vezes: 1,
        },
        {
          texto:
            "PERFORM set_config('ikcous.definir_cargo', p_user_id::text || ':' || p_cargo, true);",
          vezes: 1,
        },
        {
          texto: "AND (raw_app_meta_data ->> 'role') IS DISTINCT FROM p_cargo;",
          vezes: 1,
        },
        {
          texto:
            "INSERT INTO public.cargo_log (quem, alvo, de_cargo, para_cargo)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "papel_so_pelo_definir_cargo",
      esperado: [
        {
          texto: "AND current_user = (SELECT pg_get_userbyid(p.proowner)",
          vezes: 1,
        },
        {
          texto: "RAISE EXCEPTION 'O cargo só muda pela função definir_cargo",
          vezes: 1,
        },
      ],
    },
  ],
  // 20261380: o aviso de cancelados antigos (fora_da_janela) conta so pendencia real. Os gates de admin, a regra dos dois
  // baldes (mercadoria a voltar; dinheiro que entrou e ainda sobra) e o retorno ficam no corpo; o resto e o da 20261199.
  "20261380000000_o_aviso_de_cancelados_antigos_conta_so_pendencia_real.sql": {
    funcao: "get_admin_orders_cancelados_recentes",
    esperado: [
      "IF NOT public.is_admin() THEN",
      "IF NOT public.is_admin_atual() THEN",
      "AND pendente",
      "(o.cancelled_after_shipping IS TRUE AND o.returned_to_seller_at IS NULL)",
      "WHEN o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
      "- COALESCE((SELECT sum(d.valor_reembolso)",
      "- COALESCE(o.valor_estornado, 0) > 0",
      "'fora_da_janela', v_fora_da_janela",
    ],
  },
  "20261360000000_ex_admin_perde_o_acesso_na_hora_nas_demais_tabelas.sql": [
    {
      funcao: "answer_question_atomic",
      esperado: [{ texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 }],
    },
    {
      funcao: "reply_review_atomic",
      esperado: [{ texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 }],
    },
  ],
  "20261370000000_o_caixa_abre_so_na_conta_da_loja.sql": {
    funcao: "fin_caixa_abrir",
    esperado: [
      "IF NOT public.is_admin() THEN",
      "IF NOT public.is_admin_atual() THEN",
      "IF p_conta_id IS NOT NULL AND p_conta_id <> 'f1000000-0000-4000-8000-000000000001'::uuid THEN",
      "Contas personalizadas não recebem as vendas do balcão.",
      "WHERE id = COALESCE(p_conta_id, 'f1000000-0000-4000-8000-000000000001'::uuid) FOR UPDATE;",
      "INSERT INTO public.fin_caixa_sessoes (conta_id, valor_abertura, aberto_por)",
    ],
  },
  // 20261341: a linha do codigo e travada na leitura (FOR UPDATE OF v). A 20261340 so troca expressoes de
  // politica (ALTER POLICY), sem funcao: fica de fora do mapa, como a 20261197 e a 20261202.
  "20261341000000_o_codigo_do_convidado_trava_a_linha_na_tentativa.sql": {
    funcao: "get_orders_by_otp_v2",
    esperado: [
      "FOR UPDATE OF v",
      "-- 20261341: a linha do codigo fica TRAVADA",
    ],
  },
  "20261342000000_o_rastreio_do_convidado_nao_devolve_a_nota_do_pedido.sql": {
    funcao: "get_orders_by_otp_v2",
    esperado: [
      "FOR UPDATE OF v",
      "-- 20261342: a coluna notes NAO sai mais daqui",
    ],
  },
  "20261347000000_o_codigo_de_barras_nao_repete_entre_produto_e_variacao.sql": [
    {
      // Gatilho de produtos: trava por codigo (a mesma chave da variacao), olha a variacao (qualquer uma, ativa
      // ou desligada) e recusa com 23505; produto apagado nao e checado. Cada marcador conta UMA vez no corpo vivo.
      funcao: "produto_codigo_barras_livre_de_variacao",
      esperado: [
        "PERFORM pg_advisory_xact_lock(hashtextextended('codigo_de_barras:' || v_codigo, 0));",
        "FROM public.product_variants v WHERE v.codigo_barras = v_codigo",
        "ERRCODE = '23505'",
        "IF NEW.deleted_at IS NOT NULL THEN",
        // UPSERT identico (ON CONFLICT (id) DO UPDATE): a mesma linha com o mesmo codigo nao e' gravacao nova.
        "FROM public.produtos x WHERE x.id = NEW.id AND x.codigo_barras = v_codigo",
      ],
    },
    {
      // Gatilho de product_variants: mesma trava, olha so produto NAO apagado e recusa com 23505.
      funcao: "variacao_codigo_barras_livre_de_produto",
      esperado: [
        "PERFORM pg_advisory_xact_lock(hashtextextended('codigo_de_barras:' || v_codigo, 0));",
        "FROM public.produtos p WHERE p.codigo_barras = v_codigo AND p.deleted_at IS NULL",
        "FROM public.product_variants x WHERE x.id = NEW.id AND x.codigo_barras = v_codigo",
        "ERRCODE = '23505'",
      ],
    },
  ],
  "20261350000000_a_compra_online_trava_o_preco_e_espera_a_mesma_chave.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        // D2: a leitura do passo 3 tranca a variacao E o produto. Uma vez, e CODIGO (o comentario da edicao nao repete
        // a frase inteira com o ponto e virgula).
        { texto: "FOR NO KEY UPDATE OF v, p;", vezes: 1 },
        // D4: as travas do carrinho saem em ordem global, antes do laco do passo 3: as variacoes por id e depois os
        // produtos por id (uma vez cada, e CODIGO: os comentarios do bloco nao repetem a frase).
        { texto: "WHERE v.id = ANY(v_trava_variantes)", vezes: 1 },
        { texto: "WHERE p.id = ANY(v_trava_produtos)", vezes: 1 },
        // D3: a mesma chave de idempotencia espera a primeira terminar. Uma vez, no passo 0.
        {
          texto:
            "pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_online:' || p_idempotency_key::text, 0));",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        { texto: "FOR NO KEY UPDATE OF v, p;", vezes: 1 },
        { texto: "WHERE v.id = ANY(v_trava_variantes)", vezes: 1 },
        { texto: "WHERE p.id = ANY(v_trava_produtos)", vezes: 1 },
        {
          texto:
            "pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pedido_online:' || p_idempotency_key::text, 0));",
          vezes: 1,
        },
      ],
    },
  ],
  "20261352000000_o_produto_e_a_grade_salvam_numa_transacao_so.sql": [
    {
      // Sem esta entrada a migration saia PULADA (saida 2: "ninguem verificou"). Os marcadores contam no corpo VIVO: as duas
      // guardas de admin, a ordem global de travas (variacoes por id e depois o produto), a conferencia da versao que
      // recusa com PRD01 e a recusa de exclusao por FK sem derrubar a transacao. Tirar um deles reabre a venda desfeita.
      funcao: "salvar_produto_com_grade",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "ORDER BY id FOR NO KEY UPDATE;", vezes: 1 },
        { texto: "deleted_at IS NULL FOR NO KEY UPDATE;", vezes: 1 },
        {
          texto: "v_atualizado_em IS DISTINCT FROM p_base_atualizado_em",
          vezes: 1,
        },
        { texto: "USING ERRCODE = 'PRD01'", vezes: 1 },
        { texto: "WHEN foreign_key_violation THEN", vezes: 1 },
      ],
    },
  ],
  "20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql":
    {
      funcao: "pagamentos_a_reconciliar",
      esperado: [
        "OR (o.payment_status = 'aguardando' AND o.status IN ('pending', 'processing', 'shipping', 'delivered'))",
        "ORDER BY (o.status IN ('pending', 'processing', 'shipping', 'delivered')) DESC",
      ],
    },
  "20261330000000_mototaxi_privado.sql": {
    funcao: "salvar_config_mototaxi",
    esperado: [
      "IF NOT public.is_admin() OR NOT public.is_admin_atual()",
      "INSERT INTO public.config_mototaxi (id, whatsapp, nome)",
      "ON CONFLICT (id) DO UPDATE SET whatsapp = EXCLUDED.whatsapp, nome = EXCLUDED.nome",
    ],
  },
  "20261310000000_estilo_do_card_de_frete.sql": [
    {
      funcao: "upsert_store_config",
      esperado: [
        {
          texto:
            "COALESCE(config_json->>'free_shipping_card_style', 'completo')",
          vezes: 1,
        },
        {
          texto:
            "free_shipping_card_style = CASE WHEN config_json ? 'free_shipping_card_style'",
          vezes: 1,
        },
      ],
    },
  ],
  // ⚠️ Corpo HISTÓRICO — não reaponte esta entrada. A
  // 20260729000002_shipping_quote_validation_v23.sql, logo abaixo, reescreveu
  // a v22 como FACHADA PURA ("RETURN public.create_marketplace_order_v23(...)"
  // e mais nada). Os três marcadores daqui continuam CERTOS para o corpo que
  // ESTA migration cria — e é contra o .sql dela que o teste offline os
  // confere. Medi-los contra o corpo VIVO da v22 dá AUSENTE, e isso é o
  // ESPERADO, não defeito a "corrigir".
  //
  // Quem guarda a regra de frete grátis HOJE, no corpo que o app chama
  // (src/hooks/useOrders.ts escolhe entre v24 e v23), são as entradas da
  // 20260729000002 (v23) e da 20260821000200 (v23 e v24), com o bloco
  // contíguo.
  "20260729000000_fix_free_shipping_rule_parity.sql": {
    funcao: "create_marketplace_order_v22",
    esperado: [
      "v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min",
      "NULLIF(v_store_config.free_shipping_min, 0)",
      "Os valores do pedido mudaram",
    ],
  },
  "20260729000001_fix_upsert_store_config_partial.sql": {
    funcao: "upsert_store_config",
    esperado: [
      "config_json ? 'logo_url'",
      "config_json ? 'whatsapp_number'",
      "ELSE store_config.primary_color END",
    ],
  },
  "20260729000002_shipping_quote_validation_v23.sql": [
    {
      funcao: "is_local_cep",
      esperado: [
        // Esta migration cria TRES funcoes — is_local_cep, v23 e v22 — e sem
        // checagem para a primeira o veredito final do terminal deixaria de
        // dizer "1 migration ficou SEM CONFERENCIA AUTOMATICA" e passaria a
        // dizer "Tudo aplicado e verificado", com is_local_cep sem ninguem
        // olhando. Aviso honesto trocado por afirmacao falsa, DEPOIS do
        // COMMIT.
        //
        // Ela nao e' acessoria: decide se o cliente recebe a taxa de ENTREGA
        // LOCAL (mais barata) em vez do frete de transportadora, e tem GRANT
        // EXECUTE para anon. O ataque a prevenir e' a degradacao para "aceita
        // todo mundo" — um REPLACE que troque um ramo por RETURN true faz
        // qualquer CEP do pais reivindicar entrega local.
        //
        // A guarda de entrada: sem ela, CEP vazio (de origem ou de destino)
        // deixa de ser recusado de cara.
        "IF v_origem = '' OR v_destino = '' THEN RETURN false; END IF;",
        // Sem faixa configurada, cai nos 5 primeiros digitos — a mesma regra
        // da edge function. Se sumir, loja sem faixa cadastrada passa a
        // aceitar qualquer CEP como local.
        "RETURN left(v_origem, 5) = left(v_destino, 5);",
        // A comparacao da faixa explicita ("38500000-38505000"): sem ela, uma
        // faixa cadastrada deixa de limitar coisa nenhuma.
        "IF v_destino_num BETWEEN v_inicio AND v_fim THEN",
        // A comparacao do formato que o PROPRIO admin sugere como placeholder
        // ("38500-000, 38500-999") — o ramo mais exposto dos cinco que
        // devolvem true, porque e' o que a maioria das lojas vai ter
        // cadastrado. Degradado para RETURN true, qualquer CEP vira local.
        "RETURN v_destino_num BETWEEN LEAST(v_a, v_b) AND GREATEST(v_a, v_b);",
        // O ramo do PREFIXO (item curto na lista). Mesma classe: degradado,
        // qualquer destino casa com qualquer token.
        "ELSIF v_destino LIKE v_token || '%' THEN",
        // A negativa por padrao. Medido: 2x no corpo que esta migration cria
        // — dentro da guarda de entrada (marcador acima) e como o RETURN
        // final, depois de esgotada toda tentativa de casar. As duas sao
        // CODIGO, sem prosa entre elas, entao e' CONTAGEM e nao bloco
        // contiguo (o criterio deste arquivo). Trocar qualquer uma por RETURN
        // true derruba a contagem para 1 e a verificacao acusa.
        { texto: "RETURN false;", vezes: 2 },
        // E os tres RETURN true, contados: sao os tres caminhos que CONCEDEM
        // a taxa local (faixa casada, CEP completo igual, prefixo casado).
        // Contagem aqui e' de mao dupla, e e' a de MAIS que importa: um ramo
        // novo que devolva true sem ninguem ter pensado nele faz 4 > 3 e
        // reprova, em vez de passar em silencio numa funcao exposta a anon.
        { texto: "RETURN true;", vezes: 3 },
        // Os DOIS ramos que a contagem sozinha nao protege. Medido por revisao
        // de contexto limpo, com mutacao e controle positivo na mesma rodada:
        // trocar `IF v_achou_faixa` por outra variavel, ou `IF v_destino =
        // v_token` por `IF true`, deixa os 3 `RETURN true;` intactos — a
        // contagem continua batendo e a situacao sai "verificada".
        //
        // E' a MESMA lacuna da sentinela do frete, nesta funcao: contagem pega
        // sumico de ocorrencia, nunca troca de CONDICAO. So marcador que
        // ATRAVESSA a condicao pega. Sem estes dois, uma loja com faixa
        // cadastrada passa a conceder taxa de entrega local a QUALQUER CEP do
        // pais — e esta funcao tem GRANT EXECUTE para `anon`.
        "IF v_achou_faixa THEN RETURN true; END IF;",
        "IF v_destino = v_token THEN RETURN true; END IF;",
      ],
    },
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        // A regra do dinheiro MIGROU para ca: esta migration cria a v23 e
        // reescreve a v22 (que ate aqui carregava a regra sozinha) como
        // fachada que delega. Daqui em diante e' aqui — e na entrada mais
        // recente que redefinir esta mesma funcao — que a paridade de frete
        // gratis do usuario logado tem de sobreviver ao REPLACE.
        //
        // Marcador CONTIGUO, e nao os dois textos soltos da entrada da
        // 20260729000000: solto, cada um so' prova que o texto existe em
        // ALGUM ponto da funcao, nunca que um GOVERNA o outro. E contagem
        // exata tambem nao fecha isto: ela pega sumico parcial, nao pega
        // troca de VALOR. Medido — trocar a sentinela 999999 por 0 deixa os
        // dois soltos intactos, 1x cada, "ok" nos dois, e a loja inteira
        // para de cobrar frete (free_shipping_min = 0 deixa de significar
        // "desligado" e passa a significar "gratis a partir de R$ 0": o
        // primeiro cliente logado com R$ 10 no carrinho ja leva 10 >= 0). So
        // o bloco, que ATRAVESSA a sentinela, acusa.
        `    v_free_shipping_min := COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 999999);

    IF v_has_free_shipping_item = true
       OR (v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min)
    THEN
        v_shipping_validated := 0;`,
        // O recalculo do total pelos precos do banco (Price Tampering
        // Protection) nasce nesta funcao: sem ele o cliente volta a poder
        // mandar o proprio total.
        "Os valores do pedido mudaram",
      ],
    },
    {
      funcao: "create_marketplace_order_v22",
      esperado: [
        // A partir desta migration a v22 e' FACHADA PURA, e o que importa
        // provar sobre ela nao e' mais a regra de frete (que vive na v23) e
        // sim que ela continua DELEGANDO. Se este marcador sumir, a v22
        // voltou a ter copia propria da logica — copia que ninguem atualiza
        // quando a regra mudar de novo, e o desencontro que motivou a
        // 20260729000000 nasce outra vez, em silencio, num caminho que hoje
        // nenhum cliente chama mas que continua com GRANT para anon.
        //
        // Colado no BEGIN de proposito, e nao o `RETURN ...` solto: solto ele
        // prova que a delegacao EXISTE, nao que ela e' a UNICA coisa que o
        // corpo faz. Medido por revisao de contexto limpo, com mutacao: uma
        // v22 que ganha logica propria ANTES de delegar (um INSERT entre o
        // BEGIN e o RETURN) passava como "verificada" com o marcador solto —
        // e o pedido seria gravado duas vezes, uma pela copia e outra pela
        // v23. Colado no BEGIN, nao cabe statement nenhum antes. E' isso que
        // "fachada pura" quer dizer.
        "BEGIN\n    RETURN public.create_marketplace_order_v23(",
      ],
    },
  ],
  "20260804000000_add_is_admin_guard_to_category_analytics.sql": {
    funcao: "get_category_analytics",
    esperado: [
      // A guarda em si (BANCO-020).
      "IF NOT public.is_admin() THEN",
      "Acesso negado: privilégios de administrador necessários.",
      // O corpo da consulta tem de sobreviver ao REPLACE: se a linha de Frete
      // sumir, o dashboard perde o bloco de faturamento por frete em silêncio.
      "'Frete'::text as name",
    ],
  },
  "20260804010000_fix_order_owner_check_null_safety.sql": {
    funcao: "update_order_status_atomic",
    esperado: [
      // Defesa em profundidade: hoje `anon` nao tem EXECUTE nesta funcao, entao
      // o unico caso que esta linha pega e token expirado (PEDIDO-010).
      "IF v_caller_id IS NULL THEN",
      // A comparação à prova de NULL na checagem de dono — é ela que fecha o furo.
      "v_user_id IS DISTINCT FROM v_caller_id AND NOT v_is_admin",
      // A restauração de estoque tem de sobreviver ao REPLACE: sem ela o
      // cancelamento deixaria de devolver o produto para a prateleira.
      "SET estoque = estoque + v_item.quantity",
    ],
  },
  "20260805120000_otp_aponta_para_o_projeto_certo.sql": {
    funcao: "handle_new_otp_verification",
    esperado: [
      // O destino certo. Entre 08/07 e 05/08/2026 o corpo vivo apontava para
      // jvgyjlbjhbfrncwbytls, onde send-otp-email nao existe — 404 silencioso.
      "https://cafkrminfnokvgjqtkle.functions.supabase.co/send-otp-email",
      // A credencial vem do Vault. Se esta linha sumir, voltou o caminho por
      // app_settings/header, que manda a chave anon e leva 401.
      "FROM vault.decrypted_secrets",
      "WHERE name = 'otp_trigger_secret'",
      // Sem segredo a funcao falha em vez de gravar um OTP que nao seria
      // entregue. E o PEDIDO-080 visto pelo lado do banco.
      "RAISE EXCEPTION USING",
    ],
  },
  "20260807000000_reserva_com_expiracao.sql": [
    {
      funcao: "devolver_estoque",
      esperado: [
        // Guarda do IF/ELSE (variante XOR produto), nao dois IF independentes.
        // Se alguem trocar por dois IF, este ELSE colado no UPDATE de produtos
        // deixa de existir no corpo, e a verificacao reprova. E essa a regra
        // que evita creditar variante E produto pai a cada expiracao.
        "ELSE\n            UPDATE public.produtos",
        "SET stock_increment = stock_increment + v_item.quantity",
      ],
    },
    {
      funcao: "expirar_pedidos_vencidos",
      esperado: [
        // So varre pedido 'aguardando': sem este filtro, a funcao passaria a
        // cancelar pedido ja pago ou historico (payment_status NULL).
        "WHERE payment_status = 'aguardando'",
        // So varre pedido 'pending': sem este filtro, um pedido que o
        // cliente ja cancelou pelo app (a update_order_status_atomic devolve
        // o estoque no cancelamento e nao escreve payment_status) seria
        // creditado uma segunda vez pela varredura.
        "AND status = 'pending'",
        // FOR UPDATE SKIP LOCKED: sem ele, a varredura disputa a linha com o
        // webhook da Fase 3 em vez de pular o pedido que ja esta sendo
        // confirmado — e pode expirar um pedido que acabou de ser pago.
        //
        // Marcador CONTIGUO, colado na ultima linha do WHERE, e nao o texto
        // solto: solto ele aparece 2x no corpo que esta migration cria, e a
        // segunda ocorrencia e' o COMENTARIO logo abaixo do BEGIN que explica
        // o mecanismo — bastava o comentario sobreviver para o marcador dar
        // "ok" com o FOR UPDATE apagado do SELECT. Contagem (`vezes: 2`)
        // fecharia esse furo e abriria outro: amarraria a checagem a REDACAO
        // do comentario, e editar prosa — ato inofensivo — passaria a
        // reprovar codigo correto.
        "AND expires_at < now()\n        FOR UPDATE SKIP LOCKED",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        // O carimbo desta task: sem ele o pedido nasce sem prazo e a
        // varredura nunca o alcanca.
        "'aguardando', now() + interval '30 minutes'",
        // Recalculo do total pelos precos do banco (Price Tampering
        // Protection da v23). Se um REPLACE mal copiado apagar esta linha, o
        // cliente volta a poder mandar o proprio total — e a verificacao tem
        // de gritar em vez de deixar passar em silencio.
        "IF ABS(v_calculated_total - p_total_amount) > 0.05 THEN",
        // Checagem de estoque contra o valor do banco (nao o do cliente).
        // Mesma logica: sem esta linha o pedido pode vender o que nao tem.
        "IF v_db_stock < v_quantity THEN",
        // Paridade de frete gratis para usuario logado (a correcao da
        // 20260729000000_fix_free_shipping_rule_parity.sql, hoje guardada
        // pela entrada da v22 acima). Quando a Task 6 apontar o front para a
        // v24, e esta linha que passa a ser a guarda que importa — sem
        // marcador aqui, um REPLACE mal copiado da v24 poderia perder o
        // predicado e ninguem notaria, porque a entrada da v22 continuaria
        // passando para uma funcao que ninguem mais chama.
        "OR (v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min)",
      ],
    },
  ],
  "20260808000000_confirmar_pagamento.sql": [
    {
      funcao: "confirmar_pagamento",
      esperado: [
        // FOR UPDATE sem SKIP LOCKED: e' o que faz o webhook ESPERAR a
        // varredura em vez de pular a linha. Trocado por SKIP LOCKED, o
        // pagamento fica sem registro e o teste nao pega.
        "FOR UPDATE;",
        // A releitura que decide. Sem ela volta o UPDATE cego que produz
        // pedido 'pago' com status 'cancelled' pela rota da EXPIRACAO (a
        // varredura ja marcou 'expirado' antes do webhook chegar). A mesma
        // combinacao pela rota do CANCELAMENTO NO APP e' o que a guarda
        // "IF v_pedido.status = 'cancelled' THEN" logo abaixo, dentro do
        // ramo 'aguardando', previne — ver 20260810000000_confirmar_
        // pagamento_guarda_status.sql.
        "IF v_pedido.payment_status = 'expirado' THEN",
        "RETURN 'pago_apos_expirar';",
        // A guarda que impede credito de estoque em dobro.
        "IF v_pedido.payment_status <> 'aguardando' THEN",
      ],
    },
  ],
  // ⚠️ Medido: o marcador "AND gateway_payment_id IS NOT NULL" desta entrada
  // da AUSENTE contra o corpo VIVO — e isso NAO e' defeito, nao reaponte. A
  // 20260812000000, mais abaixo, REORDENOU o WHERE e subiu o mesmo predicado
  // para a primeira posicao (sem o "AND" na frente), sem perder a invariante;
  // o corpo vivo e' guardado inteiro pela entrada DELA (os 5 marcadores de la
  // dao 1x cada no corpo vivo, e nenhuma migration posterior redefine esta
  // funcao). Esta entrada esta certa para o .sql que ELA cria, que e' o
  // contrato que o teste offline cobra.
  "20260808000100_reconciliacao.sql": [
    {
      funcao: "pagamentos_a_reconciliar",
      esperado: [
        // Sem isto a varredura revisita pedido ja reconciliado a cada ciclo.
        //
        // Marcador CONTIGUO pelo mesmo motivo da expirar_pedidos_vencidos
        // acima: "AND paid_at IS NULL" solto aparece 2x no corpo que esta
        // migration cria, e a segunda ocorrencia e' a PROSA do comentario que
        // cita o predicado. Colado na linha de cima do WHERE executavel, o
        // marcador so' fala de codigo.
        "AND gateway_payment_id IS NOT NULL\n       AND paid_at IS NULL",
        // A janela. Sem ela vira varredura do historico inteiro a cada 10 min.
        "interval '24 hours'",
        // So quem chegou a ter cobranca no MP.
        "AND gateway_payment_id IS NOT NULL",
        // DESC, nao ASC: sem isto o LIMIT 100 sempre escolhe os candidatos
        // mais velhos (menos capazes de ainda mudar de estado) em vez dos
        // que expiraram ha pouco (unicos com chance real de terem sido
        // pagos). Achado da revisao do PR #179 (Item 3).
        "ORDER BY expires_at DESC",
      ],
    },
  ],
  "20260810000000_confirmar_pagamento_guarda_status.sql": [
    {
      funcao: "confirmar_pagamento",
      esperado: [
        // A guarda que faltava (Item 1 do achado bloqueante do PR #179): sem
        // ela, pedido cancelado pelo app com PIX pago depois virava 'pago'
        // com status 'cancelled' — dinheiro recebido, estoque ja revendivel,
        // sem sinal de atencao no admin.
        //
        // Marcador e' o BLOCO INTEIRO, nao as duas linhas soltas de antes.
        // "IF v_pedido.status = 'cancelled' THEN" e "SET payment_status =
        // 'pago_apos_expirar'," JA EXISTEM, separados, em outros pontos desta
        // mesma funcao (ramo do estorno e ramo do 'expirado') — provado
        // contra uma versao SEM esta guarda: os dois marcadores soltos davam
        // "ok" mesmo faltando exatamente o trecho que esta migration
        // acrescenta. So o bloco junto, nesta ordem, prova que a guarda nova
        // esta no lugar certo.
        `IF v_pedido.status = 'cancelled' THEN
                UPDATE public.marketplace_orders
                   SET payment_status = 'pago_apos_expirar',
                       paid_at        = now(),
                       updated_at     = now()
                 WHERE id = p_order_id;
                RETURN 'pago_apos_expirar';
            END IF;`,
      ],
    },
  ],
  "20260812000000_reconciliar_pedido_cancelado.sql": [
    {
      funcao: "pagamentos_a_reconciliar",
      esperado: [
        // Mesmos quatro marcadores da entrada de
        // "20260808000100_reconciliacao.sql" acima, exigidos de novo pelo
        // Item 3 do achado da revisao do PR #179 sobre esta mesma funcao:
        // sem isto a varredura revisita pedido ja reconciliado a cada ciclo.
        "AND paid_at IS NULL",
        // A janela. Sem ela vira varredura do historico inteiro a cada 10 min.
        "interval '24 hours'",
        // So quem chegou a ter cobranca no MP. SEM o "AND" da entrada
        // vizinha: esta migration reordenou o WHERE e colocou esta condicao
        // primeiro — provado contra a definicao viva (ver relatorio da
        // tarefa); com "AND" na frente o marcador nunca casa e a
        // verificacao reprova a propria migration correta.
        "gateway_payment_id IS NOT NULL",
        // DESC, nao ASC: mesmo raciocinio da entrada de 20260808000100 acima
        // — sem isto o LIMIT 100 favorece sempre os candidatos mais velhos.
        "ORDER BY expires_at DESC",
        // O ramo novo do issue #180: sem ele, o pedido cancelado pelo app
        // (update_order_status_atomic devolveu o estoque e nao escreveu
        // payment_status) cujo PIX foi pago mesmo assim nunca entra na fila
        // de reconciliacao — dinheiro parado no MP, zero sinal de atencao.
        "OR (payment_status = 'aguardando' AND status = 'cancelled')",
      ],
    },
  ],
  "20260819000000_identidade_da_loja.sql": {
    funcao: "upsert_store_config",
    esperado: [
      // As tres colunas novas nos DOIS ramos. No INSERT elas entram cruas
      // (sem COALESCE, de proposito: nulo e "a loja ainda nao disse")...
      //
      // `vezes: 2` e' exatamente a prova de "nos DOIS ramos": cada uma
      // aparece uma vez na lista do INSERT e uma vez no CASE do ON CONFLICT,
      // e as duas sao CODIGO. Como marcador solto, perder o ramo do INSERT
      // continuava dando "ok" por causa do ramo do ON CONFLICT (e vice-versa)
      // — o comentario acima prometia os dois ramos e a checagem provava um.
      { texto: "config_json->>'store_name'", vezes: 2 },
      { texto: "config_json->>'store_city'", vezes: 2 },
      { texto: "config_json->>'store_state'", vezes: 2 },
      // ...e no ON CONFLICT seguem o padrao de escrita parcial do PR #225:
      // chave ausente no payload preserva o que ja estava gravado. Sem estes
      // tres, salvar QUALQUER campo da tela de Ajustes apagaria nome, cidade
      // e estado da loja.
      "ELSE store_config.store_name END",
      "ELSE store_config.store_city END",
      "ELSE store_config.store_state END",
      // A guarda de admin tem de sobreviver ao CREATE OR REPLACE: esta funcao
      // e SECURITY DEFINER, e sem esta linha qualquer autenticado reconfigura
      // a loja inteira.
      "IF NOT public.is_admin() THEN",
    ],
  },
  "20260820000000_otp_v2_devolve_o_codigo.sql": {
    funcao: "generate_order_otp_v2",
    esperado: [
      // O retorno estruturado, que e a UNICA razao de a v2 existir: sem ele,
      // quem envia o e-mail nao tem o codigo e a inversao inteira cai.
      "'otp_code', v_otp",
      // O freio de cota. Sem ele, um laco esgota as ~100 mensagens diarias da
      // conta de Gmail da loja e ai NENHUM cliente recebe codigo no resto do dia.
      //
      // Marcador CONTIGUO: o texto solto aparece 2x no corpo que esta
      // migration cria, e a segunda ocorrencia e' so' a aritmetica do
      // `espere_segundos` da mensagem de resposta — cosmetica. Solto, apagar
      // o freio de verdade (o WHERE do SELECT) continuava dando "ok" por
      // causa da conta da mensagem; `vezes: 2` amarraria a checagem a um
      // texto que ninguem promete manter.
      "AND created_at > NOW() - INTERVAL '60 seconds'",
      // A regra dos dois canais (AUTH-010 #118) tem de sobreviver ao REPLACE:
      // era um OR aqui que deixava o WhatsApp sozinho abrir o fluxo com o
      // e-mail de outra pessoa.
      "coalesce(trim(p_whatsapp), '') = ''",
      // O alfabeto do fragmento. Sem ele, um `%` digitado no campo volta a
      // funcionar como curinga e o codigo sai amarrado a um pedido qualquer.
      "^[0-9a-fA-F-]{6,}$",
    ],
  },
  "20260821000200_cupom_sem_limite_e_ilimitado.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        // A correcao em si: limite 0 (e negativo) volta a significar ilimitado,
        // a mesma regra da validate_coupon_secure_v2 e do "0 = Ilimitado" que o
        // painel promete. Sem ela, o cliente aplica o desconto no checkout e
        // leva "Cupom invalido ou expirado" ao finalizar.
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        // A trava contra dois pedidos gastarem a ultima unidade do cupom ao
        // mesmo tempo. Ela mora na MESMA consulta que a correcao mexeu.
        "FOR UPDATE;",
        // O resto do caminho do dinheiro tem de sobreviver ao REPLACE: esta
        // migration reescreve a funcao inteira.
        "Os valores do pedido mudaram",
        // 3x, e as tres sao CODIGO: a pre-checagem contra o estoque do banco
        // e as duas guardas do UPDATE atomico (variante e produto pai). Como
        // marcador solto, apagar DUAS das tres continuava imprimindo "ok" —
        // e o pedido passaria a vender o que a loja nao tem.
        { texto: "Estoque insuficiente para o produto", vezes: 3 },
        "UPDATE public.coupons SET usage_count = usage_count + 1",
        // A regra de FRETE GRATIS, que nasceu na 20260729000002 e tem de
        // sobreviver AQUI: esta migration reescreve a v23 inteira, e quem
        // define o corpo vivo e' sempre a entrada mais recente do mapa, nunca
        // a que criou a regra primeiro. Sem este marcador, um REPLACE futuro
        // derruba o frete gratis do caminho que o app chama e nada acusa —
        // e isso viaja para toda loja clonada deste repositorio.
        //
        // Marcador CONTIGUO pelo mesmo motivo da entrada da 20260729000002:
        // os dois textos soltos ("NULLIF(...)" e "v_user_id IS NOT NULL
        // AND ...") continuam casando 1x cada com a sentinela 999999 trocada
        // por 0 — a loja para de cobrar frete e a ferramenta imprime "ok"
        // nos dois. Contagem exata pega sumico, nao pega troca de valor.
        `    v_free_shipping_min := COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 999999);

    IF v_has_free_shipping_item = true
       OR (v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min)
    THEN
        v_shipping_validated := 0;`,
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        "FOR UPDATE;",
        "Os valores do pedido mudaram",
        "UPDATE public.coupons SET usage_count = usage_count + 1",
        // A UNICA coisa que separa a v24 da v23: a reserva com prazo do
        // pagamento online. Se sumir no REPLACE, o pedido de PIX deixa de
        // expirar e o pg_cron nunca devolve o estoque.
        "'aguardando', now() + interval '30 minutes'",
        // Esta e' a definicao VIVA da v24 — a mais recente do mapa a
        // redefini-la — e e' o caminho que o app chama quando o pagamento
        // online esta ligado (src/hooks/useOrders.ts). O bloco de frete
        // gratis precisa ser guardado aqui pelo mesmo motivo da v23 acima; a
        // entrada da 20260807000000 mais atras guarda a mesma invariante com
        // a regua intermediaria (o predicado solto), que nao acusa a troca da
        // sentinela.
        `    v_free_shipping_min := COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 999999);

    IF v_has_free_shipping_item = true
       OR (v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min)
    THEN
        v_shipping_validated := 0;`,
      ],
    },
  ],
  "20260951000000_frete_do_pedido_e_do_proprio_carrinho.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        // A CORRECAO EM SI: a cotacao de frete tem de ser DO CARRINHO que esta
        // sendo comprado. Sem ela, da para cotar com um carrinho pequeno,
        // encher o carrinho e fechar o pedido pagando o frete do pequeno — a
        // diferenca sai do bolso da lojista. `itens_da_cotacao` e o apelido da
        // subconsulta que desmonta o cart_hash; se sumir, a trava sumiu.
        "itens_da_cotacao",
        // O DIAGNOSTICO: e o unico texto que conta a quem depura POR QUE a
        // venda caiu. Sem ele, recusa por carrinho trocado aparece no log como
        // "sem cotacao nas ultimas 24h" — causa que ninguem conferiu.
        "OUTRO carrinho",
        // Daqui para baixo: o que tem de SOBREVIVER ao REPLACE, porque esta
        // migration reescreve as duas funcoes inteiras. Cada um destes ja foi
        // a correcao de outra migration, e o cenario ruim de cada um e MUDO.
        //
        // Limite 0 volta a significar ilimitado (migration 20260821000200). Se
        // sumir, a cliente aplica o cupom no checkout e leva "Cupom invalido"
        // ao finalizar.
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        // A trava contra dois pedidos gastarem a ultima unidade do cupom ao
        // mesmo tempo — mora na MESMA consulta que a correcao acima mexeu.
        "FOR UPDATE;",
        // A trava anti-adulteracao de 5 centavos. Ela NAO cobre carrinho
        // trocado (preco divergente e outra pergunta), mas cobre preco forjado.
        "Os valores do pedido mudaram",
        // Aparece 3x no corpo (medido): o RAISE do item normal e os dois das
        // variacoes. Contagem exata para a queda de qualquer um deles acusar,
        // em vez de imprimir ok com as outras de pe.
        { texto: "Estoque insuficiente para o produto", vezes: 3 },
        "UPDATE public.coupons SET usage_count = usage_count + 1",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "itens_da_cotacao",
        "OUTRO carrinho",
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        "FOR UPDATE;",
        "Os valores do pedido mudaram",
        // Mesma contagem da v23: 3x no corpo (medido).
        { texto: "Estoque insuficiente para o produto", vezes: 3 },
        "UPDATE public.coupons SET usage_count = usage_count + 1",
        // A UNICA coisa que separa a v24 da v23: a reserva com prazo do
        // pagamento online. Se sumir no REPLACE, o PIX deixa de expirar e o
        // pg_cron nunca devolve o estoque a prateleira.
        "'aguardando', now() + interval '30 minutes'",
      ],
    },
  ],
  // 🔴 MARCADOR TEM DE SER UM BLOCO QUE SO EXISTE **COM** A CORRECAO.
  // A primeira versao desta entrada usava `"customer_phone"` e
  // `"p_customer_phone"` como marcadores "da correcao" -- e os dois ja apareciam
  // 4 vezes na definicao SEM a correcao, porque `pg_get_functiondef` devolve a
  // ASSINATURA junto com o corpo (`p_customer_phone text`) e o
  // `jsonb_build_object` cita o parametro. Resultado: a entrada trocaria um
  // PULADA barulhento por um VERIFICADO falso -- pior que nao ter entrada
  // nenhuma. Levantado por revisao de contexto limpo em 23/08/2026.
  //
  // A regra que fica: conferir o marcador contra a definicao ANTERIOR e exigir
  // ZERO ocorrencia la. "Existe no corpo novo" e' so metade da regua; a outra
  // metade e' "NAO existe no corpo velho".
  //
  // 🔴 VERIFICADO AQUI NAO QUER DIZER "as DUAS clausulas conferidas". Esta
  // funcao tem duas clausulas de telefone IDENTICAS (uma na consulta de
  // CONTAGEM, outra na de DADOS), e a checagem abaixo e' `includes()`: uma
  // ocorrencia ja basta para marcar o marcador como presente. Reverter SO
  // uma das duas clausulas ainda sai VERIFICADO aqui -- e' limite desta
  // ferramenta, nao bug dela. Quem garante as DUAS e' o passo 4/6 de
  // scripts/db-prove-busca-por-telefone.cjs, que compara `total` (da
  // CONTAGEM) com `quantos` (dos DADOS) e cai se so uma clausula tiver a
  // correcao.
  "20260961000000_busca_por_telefone_normaliza_digitos.sql": [
    {
      funcao: "get_admin_orders_paged",
      esperado: [
        // A CORRECAO: a variavel nova e o calculo dela. Conferido: 0 ocorrencia
        // na definicao anterior. Se sumir, a busca volta a comparar texto cru e
        // colar o numero do WhatsApp deixa de achar -- sem nada na tela avisar,
        // porque nome e id continuam funcionando.
        "v_search_digitos := regexp_replace(v_clean_search, '[^0-9]', '', 'g');",
        // A GUARDA por quantidade de digito. Sem ela (ou com `<> ''`),
        // termo de poucos digitos casa quase toda a base pela clausula do
        // telefone -- medido: "3d" de 15 para 60 resultados. O marcador
        // cruza quebra de linha de proposito, para casar o bloco e nao um
        // identificador solto. Aparece 2x no corpo (medido): a consulta
        // existe duplicada, uma na CONTAGEM e outra nos DADOS.
        {
          texto:
            "length(v_search_digitos) >= 4\n            AND regexp_replace(",
          vezes: 2,
        },
        // O coalesce com o jsonb: e ele que faz os pedidos de coluna nula (a
        // RPC legada nunca preencheu) serem achaveis. 0 ocorrencia na anterior.
        // 2x no corpo (medido): CONTAGEM e DADOS, como a guarda acima.
        {
          texto:
            "coalesce(o.customer_phone, o.customer_data->>'whatsapp', ''),",
          vezes: 2,
        },
        // Daqui para baixo: o que tem de SOBREVIVER ao REPLACE. Estes aparecem
        // na definicao anterior TAMBEM, e isso e o certo para a classe deles.
        //
        // `extensions` no search_path: `unaccent` mora la. Se encolher para so
        // 'public', a busca por nome quebra com "function unaccent(text) does
        // not exist" -- e o painel para de achar qualquer coisa por texto.
        "SET search_path TO 'public', 'extensions'",
        // Os dois unaccent aparecem 2x no corpo (medido): a dupla CONTAGEM x
        // DADOS duplica as clausulas de busca.
        { texto: "unaccent(o.customer_name)", vezes: 2 },
        { texto: "unaccent(oi.product_name)", vezes: 2 },
        // A trava de autorizacao. Se sumir, a busca de pedidos do painel passa
        // a responder para qualquer pessoa autenticada.
        "IF NOT public.is_admin() THEN",
      ],
    },
  ],
  "20260960000000_variacao_obrigatoria_no_servidor.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        // A CORRECAO EM SI: sem este DETAIL a mensagem de recusa nao conta
        // POR QUE o pedido caiu — fica indistinguivel de "produto sem
        // estoque" ou "produto indisponivel" pra quem depura o log depois.
        "variant_id ausente em produto com variacao ativa",
        // O texto que a CLIENTE ve na tela. Se sumir no REPLACE, o item sem
        // variacao volta a ser aceito calado — preco de `preco_venda` em vez
        // do `price_override`, e a baixa cai no `estoque` agregado em vez do
        // `stock_increment` da variacao escolhida. 2x no corpo (medido): o
        // comentario do por-que e o RAISE — contagem exata para o comentario
        // nao "provar" a queda do RAISE.
        { texto: "Escolha uma varia", vezes: 2 },
        // Daqui para baixo: o que tem de SOBREVIVER ao REPLACE, porque esta
        // migration reescreve as duas funcoes inteiras a partir do texto da
        // 20260951 — herdado da entrada dela, mesmo cenario ruim de cada um.
        "itens_da_cotacao",
        "OUTRO carrinho",
        "FOR UPDATE;",
        // Limite 0 volta a significar ilimitado. Se a forma completa cair
        // para so' "usage_limit IS NULL OR usage_limit <= 0" no REPLACE, a
        // cliente aplica o cupom no checkout e leva "Cupom invalido" ao
        // finalizar -- e este marcador truncado nao pegaria a queda.
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        "Os valores do pedido mudaram",
        // Se sumir no REPLACE, pedido com estoque insuficiente e aceito
        // mesmo assim -- a lojista vende o que nao tem. 3x no corpo
        // (medido), herdado da 20260951.
        { texto: "Estoque insuficiente para o produto", vezes: 3 },
        // Se sumir no REPLACE, o cupom de uso unico deixa de ser consumido:
        // o mesmo codigo pode ser reaplicado indefinidamente.
        "UPDATE public.coupons SET usage_count = usage_count + 1",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "variant_id ausente em produto com variacao ativa",
        { texto: "Escolha uma varia", vezes: 2 },
        "itens_da_cotacao",
        "OUTRO carrinho",
        "FOR UPDATE;",
        "usage_limit IS NULL OR usage_limit <= 0 OR usage_count < usage_limit",
        "Os valores do pedido mudaram",
        // Mesma contagem da v23: 3x no corpo (medido).
        { texto: "Estoque insuficiente para o produto", vezes: 3 },
        "UPDATE public.coupons SET usage_count = usage_count + 1",
        // A UNICA coisa que separa a v24 da v23: a reserva com prazo do
        // pagamento online. Se sumir no REPLACE, o PIX deixa de expirar e o
        // pg_cron nunca devolve o estoque a prateleira.
        "'aguardando', now() + interval '30 minutes'",
      ],
    },
  ],
  "20260822000100_analitico_conta_so_dinheiro_reconhecido.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        // A correcao em si, no agregado que mais dói: "Receita Hoje" somava
        // todo pedido nao cancelado, SEM olhar pagamento. Medido: em
        // 11/08/2026 o cartao teria mostrado R$ 214,40 num dia de receita
        // real R$ 0,00 (os 6 pedidos expiraram sem pagamento).
        //
        // Marcador e' o BLOCO INTEIRO, nao a linha do predicado sozinha: o
        // predicado aparece 9 vezes nesta funcao, entao um marcador solto
        // daria "ok" mesmo se ele tivesse caido fora de today_revenue. So o
        // bloco junto prova que ele esta NESTE agregado.
        `    WHERE created_at >= date_trunc('day', now())
    AND status NOT IN ('cancelled', 'returned')
    AND (payment_status IS NULL OR payment_status IN ('pago', 'pago_apos_expirar'));`,
        // As CTEs de rev_history e o top_prods usam o alias `o.` — sem este
        // marcador, o grafico e a lista de mais vendidos podiam ficar com a
        // regra velha enquanto os cartoes ficavam com a nova, e as duas
        // telas passariam a discordar entre si.
        //
        // `vezes: 3`, e as tres sao CODIGO: a CTE do grafico de receita, a
        // CTE de lucro/custo e a consulta dos mais vendidos. Como marcador
        // solto, apagar DUAS das tres continuava imprimindo "ok" — duas
        // telas voltavam a contar dinheiro que nao entrou e ninguem via.
        {
          texto:
            "AND (o.payment_status IS NULL OR o.payment_status IN ('pago', 'pago_apos_expirar'))",
          vezes: 3,
        },
        // A guarda contra o predicado VAZAR para onde nao devia:
        // today_pending conta trabalho a fazer, nao dinheiro. Se a regra
        // entrasse aqui, "Acoes Pendentes" pararia de mostrar o pedido que
        // ainda nao foi pago — que e' justamente o que precisa de acao.
        `    SELECT COUNT(*) INTO today_pending
    FROM public.marketplace_orders
    WHERE status in ('pending', 'new', 'processing');`,
        // Os dois campos novos que o front consome. Sem eles o cartao
        // "Total Concluido" mostra travessao e o aviso de dinheiro preso
        // simplesmente NAO APARECE — e ausencia de aviso e' indistinguivel
        // de "esta tudo certo".
        "'deliveredTotal', delivered_total,",
        "'paidOnCancelled', paid_on_cancelled",
        // O contador tem de cobrir as DUAS portas: o cliente que paga o PIX
        // fora do prazo ('pago_apos_expirar') E o pedido ja pago que o admin
        // cancela pelo painel ('pago'). A segunda abre com um clique.
        `    WHERE payment_status IN ('pago', 'pago_apos_expirar') AND status = 'cancelled';`,
        // O resto do caminho tem de sobreviver ao REPLACE: esta migration
        // reescreve a funcao inteira. Sem a guarda, uma funcao SECURITY
        // DEFINER passa a entregar o financeiro da loja para qualquer
        // usuario autenticado.
        "IF NOT public.is_admin() THEN",
      ],
    },
  ],
  "20260901000000_devolver_uso_de_cupom_ao_desfazer_pedido.sql": [
    // ⚠️ Rodada 4 (redesenho subtrativo): reconsumir_uso_cupom DEIXA DE
    // EXISTIR (DROP FUNCTION) e a coluna nova coupon_usage_returned entra
    // por ALTER TABLE. Nenhum dos dois e' verificavel por este mapa: DROP
    // nao tem "depois" para ler via pg_get_functiondef (a funcao some, e
    // buscar marcador dentro de uma definicao que nao existe so' devolveria
    // AUSENTE para tudo, mesmo com o DROP correto), e ALTER TABLE nao
    // redefine funcao nenhuma. Confira os dois A MAO depois de aplicar:
    //   SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    //    WHERE n.nspname = 'public' AND p.proname = 'reconsumir_uso_cupom';
    //   -- esperado: 0 linhas.
    //   SELECT column_default, is_nullable FROM information_schema.columns
    //    WHERE table_schema='public' AND table_name='marketplace_orders'
    //      AND column_name='coupon_usage_returned';
    //   -- esperado: column_default='false', is_nullable='NO'.
    {
      funcao: "devolver_uso_cupom",
      esperado: [
        // Sobrevive sem mudanca de comportamento nesta rodada -- so muda
        // quem chama (a varredura nova, abaixo).
        "SELECT coupon_id INTO v_coupon_id",
        "GREATEST(usage_count - 1, 0)",
      ],
    },
    {
      funcao: "expirar_pedidos_vencidos",
      esperado: [
        // As tres guardas ja existentes (20260807000000) tem de sobreviver
        // ao REPLACE: sem elas a varredura passaria a alcancar pedido pago,
        // historico ou ja cancelado por outro caminho.
        "WHERE payment_status = 'aguardando'",
        "AND status = 'pending'",
        // Contiguo pelo mesmo motivo da entrada de 20260807000000: esta
        // migration recria a funcao com o mesmo comentario abaixo do BEGIN,
        // entao o texto solto tambem aparece 2x aqui.
        "AND expires_at < now()\n        FOR UPDATE SKIP LOCKED",
        // A prova de que a chamada de devolver_uso_cupom SAIU deste ponto
        // (Rodada 4): bloco amarrado, nao linha solta -- se alguem
        // reinserisse "PERFORM public.devolver_uso_cupom(v_pedido.id);"
        // entre as duas linhas abaixo, esta string contigua deixaria de
        // casar. E o mesmo defeito que passou pelos sete marcadores soltos
        // da Rodada 3: o revisor apagou uma chamada e a verificacao nao
        // percebeu porque cada PERFORM era um marcador isolado.
        `PERFORM public.devolver_estoque(v_pedido.id);

        UPDATE public.marketplace_orders
           SET payment_status = 'expirado',`,
      ],
    },
    {
      funcao: "update_order_status_atomic",
      esperado: [
        // A guarda de dono a prova de NULL (20260804010000) tem de
        // sobreviver ao REPLACE.
        "v_user_id IS DISTINCT FROM v_caller_id AND NOT v_is_admin",
        "SET estoque = estoque + v_item.quantity",
        // Bloco amarrado: prova que a chamada de devolver_uso_cupom SAIU do
        // cancelamento manual (Rodada 4). Se ela voltasse entre o fim do
        // loop de estoque e o fechamento do IF, este marcador nao casaria.
        `END LOOP;

        -- A vaga do cupom NAO volta aqui (Rodada 4): ela so' volta na
        -- varredura devolver_cupons_de_pedidos_mortos(), depois que o PIX
        -- ja nao pode mais ser pago (expires_at + 24h). Devolver no momento
        -- do cancelamento e' exatamente o que abriu a janela das Rodadas 2 e
        -- 3 -- ver o cabecalho desta migration.
    END IF;`,
      ],
    },
    {
      funcao: "confirmar_pagamento",
      esperado: [
        // Guardas ja existentes (20260808000000/20260810000000) que tem de
        // sobreviver ao REPLACE.
        "FOR UPDATE;",
        "IF v_pedido.payment_status IN ('pago', 'pago_apos_expirar') THEN\n            RETURN 'ja_pago';",
        // Os quatro blocos amarrados abaixo provam que as chamadas de
        // devolver_uso_cupom/reconsumir_uso_cupom SAIRAM exatamente dos
        // quatro pontos que a Rodada 4 desmonta -- nao marcador solto: e'
        // a mesma falha da Rodada 3 (sete marcadores soltos passaram com uma
        // chamada apagada) que este formato existe para nao repetir.
        //
        // 1. Estorno com reserva intacta -- devolver_estoque sobrevive,
        //    devolver_uso_cupom nao aparece mais entre ele e o UPDATE.
        `IF v_pedido.payment_status = 'aguardando'
           AND v_pedido.status = 'pending' THEN
            PERFORM public.devolver_estoque(p_order_id);
            UPDATE public.marketplace_orders
               SET payment_status = 'estornado',`,
        // 2. Recusado com reserva intacta -- mesma prova.
        `PERFORM public.devolver_estoque(p_order_id);

        UPDATE public.marketplace_orders
           SET payment_status = 'recusado',
               status         = 'cancelled',`,
        // 3. expirado -> pago: reconsumir_uso_cupom nao aparece mais entre
        //    a guarda e o UPDATE.
        `IF v_pedido.payment_status = 'expirado' THEN
            UPDATE public.marketplace_orders
               SET payment_status = 'pago_apos_expirar',`,
        // 4. cancelado manualmente -> pago: mesma prova.
        `IF v_pedido.status = 'cancelled' THEN
                UPDATE public.marketplace_orders
                   SET payment_status = 'pago_apos_expirar',`,
      ],
    },
    {
      funcao: "devolver_cupons_de_pedidos_mortos",
      esperado: [
        // A funcao nova, unico lugar onde a vaga do cupom volta (Rodada 4).
        //
        // Rodada 5: os seis marcadores soltos de antes (um por clausula do
        // WHERE) davam "ok" mesmo com o WHERE INTEIRO apagado do corpo --
        // provado por um revisor de contexto limpo -- porque cada clausula
        // tambem aparece, verbatim, no bloco de comentario logo acima deste
        // WHERE executavel. E' a MESMA falha da Rodada 3 (sete marcadores
        // soltos passaram com uma chamada apagada): aqui o texto que engana
        // nao e' outro ponto da funcao, e' o comentario dela mesma.
        //
        // Rodada 6 (20260970000000, achado ANOTADO de revisor de contexto
        // limpo): aquela migration faz OUTRO CREATE OR REPLACE nesta mesma
        // funcao e insere uma SETIMA clausula entre a sexta e o "FOR UPDATE
        // SKIP LOCKED" -- o bloco amarrado de antes (WHERE ate esse anchor)
        // deixou de casar contra o corpo que fica no banco depois dela
        // (medido: false). A Rodada 6 ENCOLHEU o marcador para as seis
        // clausulas sem o anchor final, apostando que elas continuariam
        // contiguas byte a byte "em qualquer versao futura da funcao que
        // preserve a ordem" -- promessa sobre o futuro dentro de uma trava.
        // A propria funcao ja tinha acabado de falsificar essa promessa uma
        // vez (foi exatamente essa aposta, no marcador anterior a' Rodada
        // 6, que a 20260970000000 quebrou) -- entao encolher para fazer a
        // MESMA aposta de novo e' repetir o defeito que a Rodada 6 estava
        // tentando consertar. Achado BLOQUEANTE de revisor de contexto
        // limpo (segunda rodada): medido contra os dois corpos reais --
        // com o anchor "FOR UPDATE SKIP LOCKED" apagado do corpo, o
        // marcador encolhido da Rodada 6 ainda saia "verificada".
        //
        // Rodada 7: em vez de apostar no futuro, o segundo bloco abaixo
        // ancora no FIM do WHERE em vez do comeco -- "FOR UPDATE SKIP
        // LOCKED" seguido do "LOOP" e do PERFORM que abre o corpo do laco.
        // Uma clausula nova inserida ANTES do anchor (exatamente o que
        // 20260970000000 fez) nao move o anchor nem o que vem depois dele,
        // entao o bloco casa nos DOIS corpos (20260901000000 e
        // 20260970000000) e continua acusando a remocao do "FOR UPDATE
        // SKIP LOCKED" nos dois -- medido pelo revisor contra as duas
        // versoes.
        //
        // O marcador solto "FOR UPDATE SKIP LOCKED" sozinho NAO serve: ele
        // casa verbatim contra o comentario desta propria funcao ("-- FOR
        // UPDATE SKIP LOCKED: mesma protecao de expirar_pedidos_vencidos
        // --", logo depois do BEGIN) mesmo com o anchor executavel
        // apagado -- e' a armadilha da Rodada 5 outra vez, com outro alvo.
        `WHERE coupon_id IS NOT NULL
          AND status = 'cancelled'
          AND payment_status IS DISTINCT FROM 'pago'
          AND payment_status IS DISTINCT FROM 'pago_apos_expirar'
          AND coupon_usage_returned = FALSE
          AND (expires_at IS NULL OR expires_at < now() - interval '24 hours')`,
        `        FOR UPDATE SKIP LOCKED
    LOOP
        PERFORM public.devolver_uso_cupom(v_pedido.id);`,
        "SET coupon_usage_returned = TRUE",
      ],
    },
  ],
  // ⚠️ 20260822000000_status_do_pedido_nunca_nulo.sql NAO tem entrada aqui, e
  // nao pode ter: este mapa so' sabe conferir marcador dentro de
  // pg_get_functiondef, e aquela migration e' ALTER TABLE — nao redefine
  // funcao nenhuma. O db-apply vai imprimir "sem verificacao registrada,
  // pulando" e, no fim, o veredito PULADA (saida 2) — nao "Tudo aplicado e
  // verificado". Ate 20/08/2026 ele imprimia essa ultima frase mesmo assim;
  // e' o defeito que resumirVerificacao() (mais abaixo) existe para fechar.
  //
  // Enquanto este mapa nao souber conferir DDL de tabela, migration de
  // ALTER TABLE, policy e grant se confere A MAO depois de aplicar. Para
  // esta:
  //   SELECT is_nullable, column_default FROM information_schema.columns
  //    WHERE table_schema='public' AND table_name='marketplace_orders'
  //      AND column_name='status';
  //   -- esperado: is_nullable='NO', column_default=''pending''::text

  // ---------------------------------------------------------------------
  // 20260970000000_cancelamento_respeita_o_envio.sql tambem entra por ALTER
  // TABLE (duas colunas novas: cancelled_after_shipping,
  // returned_to_seller_at) -- o mesmo limite do bloco acima vale aqui, NAO
  // e' o mesmo assunto: aquele e' sobre 20260822000000, este e' sobre esta
  // migration.
  //
  // A EXISTENCIA das duas colunas fica provada pelas checagens abaixo, mas
  // NAO por check_function_bodies "validar tabela/coluna na CRIACAO da
  // funcao" -- essa premissa e' FALSA para LANGUAGE plpgsql (as duas
  // funcoes desta migration sao plpgsql): o Postgres so' valida referencia
  // de tabela/coluna dentro de um corpo plpgsql NA EXECUCAO daquele ramo,
  // nunca na criacao (doc oficial, "PL/pgSQL Under the Hood" -- comandos
  // SQL do corpo nao sao traduzidos no CREATE FUNCTION). Quem prova a
  // coluna aqui e' outro mecanismo, mais estreito: cada migration roda em
  // transacao propria (db-apply.cjs, passo 2, `BEGIN`/`client.query(sql)`/
  // `COMMIT`) e o script sai por `process.exit(1)` ANTES desta verificacao
  // se qualquer comando da migration falhar -- entao o ALTER TABLE ADD
  // COLUMN do MESMO ARQUIVO necessariamente rodou para o fluxo chegar ate
  // aqui. Isto so' vale enquanto coluna e funcao estiverem no mesmo
  // arquivo -- se um dia se separarem (ou se DROP COLUMN vier depois),
  // confira a mao:
  //   SELECT column_name, data_type, is_nullable, column_default
  //     FROM information_schema.columns
  //    WHERE table_schema='public' AND table_name='marketplace_orders'
  //      AND column_name IN ('cancelled_after_shipping', 'returned_to_seller_at');
  //   -- esperado: 2 linhas -- cancelled_after_shipping (boolean,
  //   -- is_nullable='NO', column_default='false'); returned_to_seller_at
  //   -- (timestamp with time zone, is_nullable='YES', column_default NULL).
  "20260970000000_cancelamento_respeita_o_envio.sql": [
    {
      funcao: "update_order_status_atomic",
      esperado: [
        // 1. A CORRECAO EM SI (Regra do Gabriel, 24/08/2026): o divisor
        // passa a ser SE O PRODUTO SAIU, nao mais "so' pending pode ser
        // cancelado". Sem esta linha, o cliente que tenta cancelar um
        // pedido ja enviado levaria "Apenas pedidos pendentes podem ser
        // cancelados por voce" outra vez.
        "IF v_old_status NOT IN ('pending', 'processing', 'shipping') THEN",
        // 2. Bloco amarrado (nao marcador solto): prova que
        // cancelled_after_shipping so' vira true quando o pedido estava em
        // 'shipping'. Um marcador solto ("SET cancelled_after_shipping =
        // true" sozinho, como era antes) e' cego a QUAL guarda o antecede
        // -- achado de revisor de contexto limpo, sabotagem S5 (trocar
        // v_old_status = 'shipping' por 'pending' nesta guarda) passava
        // "verificada" com o marcador solto.
        //
        // A EXISTENCIA da coluna NAO e' provada por check_function_bodies
        // "validar tabela/coluna na CRIACAO da funcao" -- essa premissa e'
        // FALSA para LANGUAGE plpgsql (as duas funcoes desta migration
        // sao plpgsql): o Postgres so' valida referencia de tabela/coluna
        // dentro de um corpo plpgsql NA EXECUCAO daquele ramo, nunca na
        // criacao (doc oficial, "PL/pgSQL Under the Hood"). Quem prova a
        // coluna aqui e' outro mecanismo, mais estreito: cada migration
        // roda em transacao propria (db-apply.cjs, passo 2) e o script sai
        // por `process.exit(1)` ANTES desta verificacao se qualquer
        // comando falhar -- entao o ALTER TABLE ADD COLUMN do MESMO
        // ARQUIVO necessariamente rodou para chegar ate aqui. Isto so'
        // vale enquanto coluna e funcao estiverem no mesmo arquivo -- ver
        // o bloco de comentario logo acima desta entrada no mapa para o
        // SQL manual, caso um dia se separem.
        `    IF p_new_status = 'cancelled'
       AND v_old_status = 'shipping' THEN
        UPDATE public.marketplace_orders
           SET cancelled_after_shipping = true
         WHERE id = p_order_id;
    END IF;`,
        // 3. Bloco amarrado cobrindo as TRES clausulas da restauracao de
        // estoque, inclusive "AND v_old_status IS DISTINCT FROM
        // 'shipping'" -- a guarda que impede a peca voltar duas vezes para
        // o estoque (uma aqui, no cancelamento, e outra em
        // confirmar_retorno_do_produto quando o lojista confirma o
        // retorno). Achado de revisor de contexto limpo, sabotagem S6
        // (apagar so' esta clausula): um marcador por linha deixaria
        // passar, porque cada clausula continua existindo em outro ponto
        // do arquivo (a primeira em confirmar_pagamento, a segunda no
        // bloco 2 acima) -- so' o bloco amarrado das tres juntas detecta a
        // clausula que falta exatamente aqui.
        `    IF p_new_status = 'cancelled'
       AND v_old_status IS DISTINCT FROM 'cancelled'
       AND v_old_status IS DISTINCT FROM 'shipping' THEN`,
      ],
    },
    {
      funcao: "confirmar_retorno_do_produto",
      esperado: [
        // 4. A FUNCAO EXISTE: se ela nao existisse no catalogo,
        // pg_get_functiondef nao devolveria linha nenhuma, def sairia
        // undefined, e avaliarChecagem() classifica isso como
        // funcaoAusente antes mesmo de comparar qualquer marcador -- nenhum
        // dos demais abaixo sairia "ok" por acidente.
        "Não autorizado: só a loja confirma que o produto voltou.",
        // 5. ACHADO BLOQUEANTE de revisor de contexto limpo (segunda
        // rodada sobre esta migration): a entrada anterior desta checagem
        // tinha SO' os marcadores 4 e 6 (a RAISE de autorizacao e o SET
        // final) -- tudo o que fica ENTRE eles nao tinha marcador nenhum e
        // saia "verificada" mesmo com as duas guardas de estado, o FOR
        // UPDATE, a idempotencia e o PERFORM devolver_estoque apagados.
        // Medido contra o corpo real fatiado da migration: as cinco
        // sabotagens abaixo (S9-S13) davam "verificada" com a entrada
        // antiga.
        //
        // Este bloco cobre tres coisas amarradas: o FOR UPDATE da SELECT
        // (S13 -- sem ele, dois lojistas confirmando o MESMO pedido ao
        // mesmo tempo disputam a linha em vez de serializar); a guarda "nao
        // estava enviado quando foi cancelado" (S11); e a guarda "nao esta
        // mais cancelado" (S12) -- a que impede reconfirmar um pedido
        // reativado para outro status (comentario da propria migration:
        // pedido cancelado-apos-envio reativado para 'delivered', estoque
        // 499 -> 500 com o produto entregue).
        //
        // ACHADO BLOQUEANTE de revisor de contexto limpo (terceira rodada):
        // o bloco comecava em "WHERE id = p_order_id", deixando a SELECT que
        // ABRE este mesmo statement (a linha logo acima) fora de qualquer
        // marcador. S17b (trocar "cancelled_after_shipping" por um literal
        // "true" nesta SELECT, transformando v_cancelled_after_shipping numa
        // constante) saia "verificada": a guarda "IF NOT
        // v_cancelled_after_shipping" continuava intacta e o marcador
        // continuava casando, mas ela nunca dispararia -- a RPC passaria a
        // aceitar um pedido cancelado ainda em 'pending' (cujo estoque ja
        // tinha voltado no cancelamento) e devolver_estoque rodaria a
        // segunda vez: 499 -> 501, sem produto nenhum voltando.
        `    SELECT status, cancelled_after_shipping, returned_to_seller_at
      INTO v_status, v_cancelled_after_shipping, v_returned_at
      FROM public.marketplace_orders
     WHERE id = p_order_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pedido não encontrado.';
    END IF;

    IF NOT v_cancelled_after_shipping THEN
        RAISE EXCEPTION 'Este pedido não estava enviado quando foi cancelado: não há produto para voltar.';
    END IF;

    -- cancelled_after_shipping e' HISTORICO (nunca volta a false): se a loja
    -- reativou o pedido para outro status depois do cancelamento (ex.:
    -- 'delivered'), o produto NAO esta voltando -- esta entregue, na mao do
    -- cliente. Sem esta guarda a RPC ainda aceitava e creditava estoque
    -- fantasma. Medido: pedido cancelado-apos-envio reativado para
    -- 'delivered', estoque 499 -> 500 com o produto entregue.
    IF v_status IS DISTINCT FROM 'cancelled' THEN
        RAISE EXCEPTION 'Este pedido não está mais cancelado: não há retorno para confirmar.';
    END IF;`,
        // 6. Bloco amarrado cobrindo a guarda de IDEMPOTENCIA (S10 -- "dois
        // cliques dobram o estoque da loja", palavras da propria migration),
        // o PERFORM public.devolver_estoque(...) (S9 -- a RAZAO de esta
        // funcao existir: sem ele o lojista confirma o retorno e o estoque
        // nunca volta) e o UPDATE final que grava returned_to_seller_at.
        // Tambem prova, pelo mesmo raciocinio do marcador 2 acima, que a
        // coluna returned_to_seller_at EXISTE: se nao existisse, este CREATE
        // OR REPLACE FUNCTION teria falhado a aplicacao inteira.
        `    IF v_returned_at IS NOT NULL THEN
        RETURN jsonb_build_object('ok', true, 'ja_confirmado', true, 'returned_to_seller_at', v_returned_at);
    END IF;

    -- Mesmo laco de public.devolver_estoque(uuid) (20260807000000), sem nada
    -- alem dele -- reusa a funcao em vez de manter uma terceira copia do
    -- mesmo invariante (IF/ELSE variante XOR produto).
    PERFORM public.devolver_estoque(p_order_id);

    UPDATE public.marketplace_orders
       SET returned_to_seller_at = now()
     WHERE id = p_order_id;`,
      ],
    },
    {
      funcao: "devolver_cupons_de_pedidos_mortos",
      esperado: [
        // 7. A CLAUSULA NOVA do WHERE (Regra do Gabriel, 24/08/2026): sem
        // ela, a varredura devolvia a vaga do cupom de um pedido
        // cancelado-apos-envio com o produto AINDA na mao do cliente -- ver
        // o "DEFEITO MEDIDO" no comentario desta funcao, na propria
        // migration. Esta migration faz CREATE OR REPLACE nesta mesma
        // funcao -- a TERCEIRA das tres que ela redefine. Achado de
        // revisor de contexto limpo: sem esta entrada, esta migration
        // teria SO' as duas checagens acima (update_order_status_atomic,
        // confirmar_retorno_do_produto), as duas sairiam "verificada",
        // nenhuma checagem desta migration ficaria "pulada", e
        // resumirVerificacao() devolveria VERIFICADO (saida 0) com esta
        // terceira funcao nunca olhada -- o oposto do que se quer.
        //
        // Bloco amarrado, WHERE ate FOR UPDATE SKIP LOCKED com a SETIMA
        // clausula dentro -- mesmo formato ja usado (e confirmado pelo
        // revisor) na entrada de 20260901000000 acima. Marcador solto so'
        // na clausula nova deixaria passar o WHERE INTEIRO apagado, porque
        // o texto da clausula tambem aparece, verbatim, no comentario logo
        // acima dela (a mesma falha da Rodada 5, ver a entrada de
        // 20260901000000 acima).
        `WHERE coupon_id IS NOT NULL
          AND status = 'cancelled'
          AND payment_status IS DISTINCT FROM 'pago'
          AND payment_status IS DISTINCT FROM 'pago_apos_expirar'
          AND coupon_usage_returned = FALSE
          AND (expires_at IS NULL OR expires_at < now() - interval '24 hours')
          AND (cancelled_after_shipping = false OR returned_to_seller_at IS NOT NULL)
        FOR UPDATE SKIP LOCKED`,
        // 8. ACHADO BLOQUEANTE de revisor de contexto limpo (terceira
        // rodada): o bloco acima (marcador 7) prova o WHERE, mas nada nesta
        // entrada provava o LACO em si — sem estes dois, S14 (apagar o
        // PERFORM public.devolver_uso_cupom dentro do LOOP) e S15 (apagar o
        // UPDATE ... SET coupon_usage_returned = TRUE) saiam "verificada".
        // S15 e' o pior dos dois: sem ele o proprio WHERE do marcador 7
        // (coupon_usage_returned = FALSE) continua casando o MESMO pedido em
        // todo ciclo do cron, e devolver_uso_cupom roda de novo a cada
        // ciclo -- o contador do cupom e' bombeado ate zero e fica em zero,
        // zerando inclusive uso legitimo futuro. Mesmos dois marcadores ja
        // usados (e confirmados pelo revisor) na entrada de 20260901000000
        // acima.
        "PERFORM public.devolver_uso_cupom(v_pedido.id);",
        "SET coupon_usage_returned = TRUE",
      ],
    },
  ],
  "20260990000000_fecha_custo_e_fornecedor_do_security_definer.sql": {
    funcao: "get_product_recommendations",
    esperado: [
      // A CORRECAO EM SI: custo e fornecedor_id saem NULOS do corpo da
      // funcao, em vez do valor real da tabela (SELECT * antigo). Sao os
      // dois marcadores que provam que a porta fechou NESTA funcao — sem
      // eles a migration poderia ter aplicado em qualquer outro lugar e a
      // verificacao passaria do mesmo jeito.
      "NULL::numeric(10,2),  -- custo: nunca sai desta funcao",
      "NULL::uuid,           -- fornecedor_id: nunca sai desta funcao",
      // Os dois marcadores acima tambem existem no corpo PRE-migration (o
      // texto "p.tags && v_tags" que morava aqui antes era so' do WHERE, e
      // sobrevivia sem mudanca nenhuma no corpo — nao provava a correcao
      // sozinho). Este terceiro marcador e' CONTIGUO, atravessa o
      // NULL::uuid e so' existe na forma NOVA (SELECT <lista de colunas>
      // sem ROW(...)::public.produtos em volta): se alguem reverter para
      // SELECT * (por engano) ou recolocar o embrulho ROW(...)::produtos,
      // esta faixa exata deixa de casar.
      `        p.estoque_minimo,
        NULL::uuid,           -- fornecedor_id: nunca sai desta funcao
        p.ativo,`,
    ],
  },
  // NOTA: get_active_products_internal nao entra aqui. A correcao dela nesta
  // migration e' um REVOKE EXECUTE, e o db-apply so sabe conferir marcador
  // dentro de CORPO DE FUNCAO (pg_get_functiondef) -- grant/revoke sai
  // sempre como PULADA, por desenho (ver cabecalho deste arquivo). A prova
  // de que o EXECUTE saiu de anon/authenticated e manual, por
  // has_function_privilege(...) -- receita no cabecalho da propria
  // migration (20260990000000_fecha_custo_e_fornecedor_do_security_definer.sql).
  "20261012000000_a_vitrine_sabe_que_o_produto_mudou.sql": [
    {
      funcao: "handle_produto_atualizado",
      esperado: [
        // A correcao inteira desta funcao cabe nesta linha: sem ela o
        // BEFORE UPDATE de produtos nao marca nada, e o defeito original
        // (catchUp nunca rebusca) continua intacto.
        "NEW.ultima_atualizacao = now();",
      ],
    },
    {
      funcao: "handle_variant_atualiza_produto",
      esperado: [
        // A guarda do reparenting -- sem ela, mover uma variante de produto
        // so' marcaria UM dos dois produtos, e o outro ficaria com oferta
        // desatualizada na vitrine sem nenhum sinal de mudanca.
        "OLD.product_id IS DISTINCT FROM NEW.product_id",
        // O ramo padrao (sem reparenting) -- contiguo do ELSE ate o END IF,
        // para que trocar o COALESCE por um dos dois IDs sozinho (perdendo
        // o caso INSERT ou o caso DELETE) reprove a verificacao.
        `    ELSE
        UPDATE public.produtos SET ultima_atualizacao = now()
         WHERE id = COALESCE(NEW.product_id, OLD.product_id);
    END IF;`,
      ],
    },
  ],
  "20261020000000_lojista_registra_pagamento_recebido.sql": [
    {
      funcao: "registrar_pagamento_recebido",
      esperado: [
        // BLOCOS AMARRADOS -- condicao E consequencia na mesma string. A versao
        // anterior desta entrada usava marcador de linha unica ("IF NOT
        // public.is_admin() THEN" sozinho) e um comentario que se dizia
        // "amarrado". Medido por revisor de contexto limpo: mantendo a linha e
        // trocando so' o RAISE por `NULL;`, a guarda vira no-op -- qualquer
        // cliente logado marca qualquer pedido como pago -- e os tres marcadores
        // continuavam CASANDO. Marcador que sobrevive a neutralizacao da guarda
        // nao verifica nada; ele so' registra que alguem digitou a palavra.
        "IF NOT public.is_admin() THEN\n        RAISE EXCEPTION 'Não autorizado: só a loja registra pagamento recebido.';",
        "IF v_payment_method = 'online' THEN\n        RAISE EXCEPTION 'Este pedido é pago pelo site:",
        "ELSIF v_payment_status IS NOT NULL THEN\n            RAISE EXCEPTION 'Este pedido já tem pagamento registrado",
      ],
    },
  ],
  "20261021000000_receita_conta_so_dinheiro_que_entrou.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        // 10x no corpo (medido): o predicado da receita reconhecida repete em
        // cada uma das portas de dinheiro da funcao. Contagem exata para a
        // queda de QUALQUER porta acusar, em vez de imprimir ok com as outras.
        //
        // 🔴 RESALVA da contagem: `vezes: 10` detecta MUDANCA DE QUANTIDADE,
        // nao de IDENTIDADE — apagar uma das portas e acrescentar outra em
        // outro ponto continua 10 e o marcador NAO acusa. Quem cobre o caso
        // que importa (dinheiro que o lojista recebeu e precisa devolver) e
        // o 13o ponto, abaixo, com marcador proprio e unico. Nao leia o
        // `vezes: 10` como prova forte: e' prova de que sao DEZ.
        {
          texto:
            "payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
          vezes: 10,
        },
        // O 13o ponto, do alarme `paid_on_cancelled`. Ele precisa de marcador
        // proprio porque `avaliarChecagem` usa `includes()`: o marcador acima
        // ja casaria com qualquer um dos 13 pontos, entao sozinho ele nao prova
        // que ESTE aqui foi trocado. E' o unico ponto cuja forma nao veio de
        // `payment_status IS NULL` -- ele alimenta o aviso da tela sobre dinheiro
        // que o lojista recebeu e precisa devolver (AdminOrdersView.tsx:1031).
        "payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') AND status = 'cancelled'",
      ],
    },
    {
      funcao: "get_admin_customers_paged",
      esperado: [
        "o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
      ],
    },
    {
      funcao: "get_segmented_push_targets",
      esperado: [
        "o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
      ],
    },
  ],
  "20261022000000_categorias_contam_so_dinheiro_reconhecido.sql": [
    {
      funcao: "get_category_analytics",
      esperado: [
        // O filtro NOVO desta migration: o literal das 3 portas, no formato
        // `o.` qualificado do JOIN — exatamente 1 ocorrência no corpo. Se a
        // contagem mudar, a categoria voltou a somar dinheiro sem dono ou
        // ganhou uma porta sem registro.
        {
          texto:
            "AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))",
          vezes: 1,
        },
        // A guarda de admin continua na primeira linha (SECURITY DEFINER).
        "Acesso negado: privilégios de administrador necessários.",
      ],
    },
  ],
  "20261023000000_push_conta_sem_baixar_credencial.sql": [
    {
      funcao: "get_segmented_push_count",
      esperado: [
        // Ramo VIP: o critério de dinheiro reconhecido + o corte de LTV.
        "HAVING SUM(o.total::numeric) >= p_min_ltv",
        // Ramo "new": a janela dos 7 dias, idêntica à original.
        "p.created_at >= NOW() - INTERVAL '7 days'",
        // A guarda de admin continua na primeira linha (SECURITY DEFINER).
        "Acesso negado: privilégios de administrador necessários.",
      ],
    },
  ],
  "20261025000000_cupom_diz_por_que_e_recusado.sql": [
    {
      // Item 16 do laudo de 29/08: a recusa final do cupom diz o MOTIVO.
      // Os 5 RAISE novos, exatamente 1 ocorrência por corpo — se a contagem
      // mudar, um motivo perdeu a frase ou o corpo divergiu do desenhado.
      funcao: "create_marketplace_order_v23",
      esperado: [
        { texto: "O cupom % não existe. Confira o código.", vezes: 1 },
        { texto: "O cupom % está desativado pela loja.", vezes: 1 },
        { texto: "O cupom % expirou em %.", vezes: 1 },
        { texto: "O cupom % já atingiu o limite de usos.", vezes: 1 },
        { texto: "O cupom % exige uma compra mínima de R$ %.", vezes: 1 },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        { texto: "O cupom % não existe. Confira o código.", vezes: 1 },
        { texto: "O cupom % está desativado pela loja.", vezes: 1 },
        { texto: "O cupom % expirou em %.", vezes: 1 },
        { texto: "O cupom % já atingiu o limite de usos.", vezes: 1 },
        { texto: "O cupom % exige uma compra mínima de R$ %.", vezes: 1 },
      ],
    },
  ],
  "20261026000000_o_pedido_avisa_o_cliente.sql": [
    {
      // Item 11 do laudo de 29/08: cada mudança de status do pedido nasce um
      // aviso no sino do cliente. As 4 frases e as 2 guardas, exatamente 1x
      // no corpo da função da trigger — se a contagem mudar, uma transição
      // perdeu a frase ou a guarda do convidado/corrida sumiu.
      funcao: "notifica_cliente_de_mudanca_de_status",
      esperado: [
        { texto: "Pedido em preparo", vezes: 1 },
        { texto: "Pedido a caminho", vezes: 1 },
        { texto: "Pedido entregue", vezes: 1 },
        { texto: "Pedido cancelado", vezes: 1 },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        { texto: "OLD.status IS NOT DISTINCT FROM NEW.status", vezes: 1 },
      ],
    },
  ],
  "20261027000000_o_pagamento_avisa_o_cliente.sql": [
    {
      // Follow-up do item 11 (revisão do #343): o PIX caiu e o cliente é
      // avisado. As 2 frases ('pago' e 'pago_apos_expirar') e as 2 guardas,
      // exatamente 1x no corpo — 'expirado'/'estornado' ficam silenciosos
      // por desenho, e a contagem da guarda prova que continua assim.
      funcao: "notifica_cliente_de_mudanca_de_pagamento",
      esperado: [
        { texto: "Pagamento confirmado", vezes: 1 },
        { texto: "tinha sido cancelado ou expirado", vezes: 1 },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        {
          texto: "OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status",
          vezes: 1,
        },
      ],
    },
  ],
  "20261028000000_filtro_de_pagamento_filtra_o_banco.sql": [
    {
      // Item 10 do laudo de 29/08: o filtro de Status de Pagamento filtra
      // NO BANCO. A cláusula nova aparece EXATAMENTE 2x no corpo (COUNT e
      // dados) — de menos, um dos WHERE voltou a ignorar o filtro (a
      // paginação volta a mentir); de mais, o corpo divergiu do desenhado.
      funcao: "get_admin_orders_paged",
      esperado: [
        { texto: "p_payment_status = 'all'", vezes: 2 },
        { texto: "o.payment_status = p_payment_status", vezes: 2 },
        { texto: "p_payment_status = 'sem_cobranca'", vezes: 2 },
        { texto: "p_payment_status text DEFAULT 'all'::text", vezes: 1 },
      ],
    },
  ],
  "20261029000000_sentinela_do_horario_vira_ausencia.sql": [
    {
      // Follow-up obrigatório da revisão do #349 (item 6 do laudo): a
      // sentinela do horário de fábrica morre no banco. O comentário da
      // remoção aparece EXATAMENTE 2x no corpo da RPC viva — o da cor
      // (molde, 20260980000000) e o novo do horário. 1x seria a sentinela do
      // horário de volta ao INSERT; 3x, corpo divergente do desenhado.
      funcao: "upsert_store_config",
      esperado: [
        { texto: "-- sentinela removida: ausente grava NULL", vezes: 2 },
      ],
    },
  ],
  "20261030000000_o_selo_verificado_e_a_compra.sql": [
    {
      // Item 7 do laudo de 29/08: o selo "Verificado" = compra com dinheiro
      // reconhecido. As 3 portas precisam estar em CADA UMA das duas funções
      // (reviews e orders) — literal único da casa, contagem exata 1x por
      // corpo. Menos que isso, uma das portas de entrada do selo ficou muda.
      funcao: "marca_avaliacao_nasce_verificada",
      esperado: [
        {
          texto: "'pago', 'pago_apos_expirar', 'recebido_na_entrega'",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "marca_avaliacoes_do_pedido_verificadas",
      esperado: [
        {
          texto: "'pago', 'pago_apos_expirar', 'recebido_na_entrega'",
          vezes: 1,
        },
      ],
    },
  ],
  "20261050000000_o_voto_util_tem_memoria_no_servidor.sql": [
    {
      // Laudo ofensiva 3108 (N2): o voto útil ganha memória no servidor. A
      // deduplicação inteira mora na UNIQUE da tabela + no no-op da RPC. Os
      // três marcadores precisam estar no corpo novo — sem o ON CONFLICT, a
      // função volta a somar a cada chamada (o furo de antes); sem o
      // IF NOT FOUND, o no-op deixa de ser silencioso; sem o RAISE, o voto
      // anônimo entra. Vezes exata: cada guarda aparece UMA vez por corpo.
      funcao: "increment_helpful",
      esperado: [
        {
          texto:
            "ON CONFLICT ON CONSTRAINT review_votes_um_voto_por_usuario DO NOTHING",
          vezes: 1,
        },
        { texto: "IF NOT FOUND THEN", vezes: 1 },
        { texto: "Acesso negado: usuário não autenticado.", vezes: 1 },
      ],
    },
  ],
  "20261223000000_o_voto_util_so_em_avaliacao_que_o_publico_ve.sql": [
    {
      // O voto útil só vale em avaliação que o público vê (14/10/2026): a guarda nova
      // (`status = 'publicada'`) TROCA a antiga checagem de inexistente, no mesmo lugar. Sem esta
      // entrada a migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO
      // (pg_get_functiondef, comentários incluídos): a mensagem nova aparece UMA vez (a guarda é um
      // `IF NOT EXISTS ... RAISE`, nunca `PERFORM` + `IF NOT FOUND`, que é o padrão do voto duplicado),
      // o `ON CONFLICT` e o `IF NOT FOUND THEN` da deduplicação ficam UMA vez cada (a memória do voto não
      // pode ter mudado), e o acesso negado de login segue UMA vez.
      funcao: "increment_helpful",
      esperado: [
        { texto: "Avaliação não encontrada.", vezes: 1 },
        {
          texto:
            "ON CONFLICT ON CONSTRAINT review_votes_um_voto_por_usuario DO NOTHING",
          vezes: 1,
        },
        { texto: "IF NOT FOUND THEN", vezes: 1 },
        { texto: "Acesso negado: usuário não autenticado.", vezes: 1 },
      ],
    },
  ],
  "20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql": [
    {
      // A avaliação nasce sem a resposta da loja (14/10/2026): a função de gatilho NOVA limpa as quatro colunas que só
      // o servidor define. Sem esta entrada a migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores
      // contam no corpo VIVO (pg_get_functiondef, comentários incluídos): cada limpeza aparece UMA vez (uma a
      // menos é coluna que voltou a passar forjada; uma a mais, corpo divergente do desenhado) e a exceção do
      // administrador (`AND NOT public.rls_admin_atual()`) também UMA vez — sem ela o servidor perderia o que grava.
      // O gatilho em si (BEFORE INSERT, por linha, ligado) é conferido pelo bloco DO da própria migration.
      funcao: "avaliacao_nasce_sem_a_resposta_da_loja",
      esperado: [
        { texto: "NEW.merchant_reply := NULL;", vezes: 1 },
        { texto: "NEW.merchant_reply_at := NULL;", vezes: 1 },
        { texto: "NEW.helpful := 0;", vezes: 1 },
        { texto: "NEW.created_at := now();", vezes: 1 },
        { texto: "AND NOT public.rls_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261227000000_o_crm_compara_o_que_e_comparavel.sql": [
    {
      // Os números do CRM (14/10/2026): a taxa de devolução fala da MESMA turma de vendas (as pagas no
      // período, inclusive as estornadas e canceladas) e o anterior de um período que termina hoje é
      // cortado na MESMA hora. Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários
      // incluídos): o corte entra UMA vez na declaração e UMA vez no filtro do anterior; a turma lê só
      // as vendas pagas/estornadas; o pedido estornado conta o total e o resto é limitado ao total
      // (LEAST); o reembolso manual só vale na devolução concluída; a razão da taxa tem UM ponto. As duas
      // travas de admin (is_admin e is_admin_atual, 20261199000000) seguem UMA vez cada.
      funcao: "crm_visao",
      esperado: [
        {
          texto:
            "v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;",
          vezes: 1,
        },
        {
          texto:
            "OR (v.pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
          vezes: 1,
        },
        {
          texto:
            "WHERE o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')",
          vezes: 1,
        },
        { texto: "WHEN t.payment_status = 'estornado' THEN t.total", vezes: 1 },
        { texto: "ELSE LEAST(t.total,", vezes: 1 },
        {
          texto: "AND d.status = 'concluida' AND d.reembolso_manual",
          vezes: 1,
        },
        { texto: "ELSE round(sum(valor) / sum(total), 4) END", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261228000000_o_inicio_compara_ate_a_mesma_hora.sql": [
    {
      // A semana passada do Início até a MESMA hora (14/10/2026): o corte entra UMA vez na declaração e
      // UMA vez na base da semana passada; a regra de estoque baixo da 20261212000000 e as duas travas
      // de admin da 20261199000000 sobrevivem à troca do corpo.
      funcao: "painel_inicio",
      esperado: [
        {
          texto:
            "v_hora time := (now() AT TIME ZONE 'America/Sao_Paulo')::time;",
          vezes: 1,
        },
        {
          texto:
            "AND (pago_em AT TIME ZONE 'America/Sao_Paulo')::time <= v_hora)",
          vezes: 1,
        },
        { texto: "<= COALESCE(p.estoque_minimo, 5))", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql":
    [
      {
        // A grade do CRM mede a recência do mesmo instante da lista (14/10/2026): a âncora do período
        // (`v_fim_ts`) passa a ser o MENOR entre a meia-noite de amanhã e agora, e as QUATRO chamadas que a
        // recebem (crm__vendas, crm__clientes_rfm, crm__pedidos_nao_pagos, crm__nunca_comprou) seguem com ela.
        // Sem esta entrada a migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo
        // VIVO (pg_get_functiondef, comentários incluídos): a linha nova aparece UMA vez (a antiga, sem o
        // LEAST, não casa com ela); cada uma das quatro chamadas aparece UMA vez com a âncora (uma a menos é
        // chamada que voltou a usar outra âncora); a taxa da turma e as duas travas de admin da 20261227000000
        // e da 20261199000000 sobrevivem à troca.
        funcao: "crm_visao",
        esperado: [
          {
            texto:
              "v_fim_ts := LEAST(((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), now());",
            vezes: 1,
          },
          { texto: "public.crm__vendas(v_fim_ts)", vezes: 1 },
          { texto: "public.crm__clientes_rfm(v_fim_ts)", vezes: 1 },
          { texto: "public.crm__pedidos_nao_pagos(v_fim_ts)", vezes: 1 },
          { texto: "public.crm__nunca_comprou(v_fim_ts)", vezes: 1 },
          { texto: "ELSE LEAST(t.total,", vezes: 1 },
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        ],
      },
    ],
  "20261229000000_o_endereco_da_compra_fica_no_pedido.sql": [
    {
      // O endereço da compra fica no pedido (14/10/2026): o bloco 6-bis copia o endereço da conta para
      // `customer_data.address` no instante da compra (só quem tem conta, só com `p_address_id`, só sem
      // endereço digitado, nunca na retirada). Sem esta entrada a migration saía PULADA (saída 2: "ninguém
      // verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários incluídos): o
      // `IF` do bloco com as quatro condições (a convidada e a retirada ficam de fora, o digitado não é
      // trocado) e a leitura com o filtro de DONO. As duas funções (v23, na entrega; v24, online) levam o
      // mesmo bloco; a que falta é a que o checkout ainda chama sem a cópia.
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto:
            "IF v_address_data_sem_cpf IS NULL\n       AND v_user_id IS NOT NULL\n       AND p_address_id IS NOT NULL\n       AND p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN",
          vezes: 1,
        },
        {
          texto:
            "FROM public.user_addresses ua\n         WHERE ua.id = p_address_id AND ua.user_id = v_user_id;",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "IF v_address_data_sem_cpf IS NULL\n       AND v_user_id IS NOT NULL\n       AND p_address_id IS NOT NULL\n       AND p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN",
          vezes: 1,
        },
        {
          texto:
            "FROM public.user_addresses ua\n         WHERE ua.id = p_address_id AND ua.user_id = v_user_id;",
          vezes: 1,
        },
      ],
    },
  ],
  "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql":
    [
      {
        // O reembolso da devolução só é "liberado" quando o dinheiro sai (14/10/2026): o aviso da
        // conclusão passa a ler o estado REAL do reembolso. Sem esta entrada a migration saía PULADA
        // (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef,
        // comentários incluídos); cada um aparece UMA vez.
        funcao: "devolucao_avisa_o_cliente",
        esperado: [
          {
            texto:
              "SELECT r.status INTO v_estado FROM public.order_refunds r WHERE r.id = NEW.refund_id;",
            vezes: 1,
          },
          { texto: "v_evento := 'reembolso_em_processamento';", vezes: 1 },
          { texto: "v_evento := 'reembolso_nao_liberado';", vezes: 1 },
          {
            texto:
              "PERFORM public.devolucao__avisar_reembolso(NEW.id, v_evento, v_tipo, v_titulo, v_msg);",
            vezes: 1,
          },
        ],
      },
      {
        // A auxiliar interna: um aviso por devolução e por tipo (trava + conferência em notificacoes).
        funcao: "devolucao__avisar_reembolso",
        esperado: [
          { texto: "pg_advisory_xact_lock(", vezes: 1 },
          { texto: "AND n.dados ->> 'evento' = p_evento", vezes: 1 },
        ],
      },
      {
        // O "liberado" nasce só na virada para 'concluido' (gatilho em order_refunds).
        funcao: "devolucao_avisa_reembolso_liberado",
        esperado: [
          {
            texto:
              "IF NEW.status IS DISTINCT FROM 'concluido' OR OLD.status IS NOT DISTINCT FROM NEW.status THEN",
            vezes: 1,
          },
          {
            texto: "'reembolso_liberado', 'success', 'Reembolso liberado',",
            vezes: 1,
          },
        ],
      },
    ],
  "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql":
    [
      {
        // A reemissão do reembolso consulta o MP antes de pagar de novo (14/10/2026). Sem esta entrada a
        // migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO
        // (pg_get_functiondef, comentários incluídos); cada um aparece UMA vez.
        funcao: "reemitir_reembolso_da_devolucao",
        esperado: [
          {
            texto:
              "FROM public.order_refund_diagnostico WHERE refund_id = v_r.id;",
            vezes: 1,
          },
          { texto: "IF v_sem_post THEN", vezes: 1 },
          {
            texto:
              "PERFORM public.concluir_estorno(v_r.id, v_mp_refund, v_mp_status, NULL);",
            vezes: 1,
          },
          {
            texto: "v_saldo := public.pedido__saldo_a_estornar(v_o.id);",
            vezes: 1,
          },
        ],
      },
      {
        // O diagnóstico: um UPSERT que incrementa no banco (duas conexões não perdem contagem).
        funcao: "registrar_diagnostico_do_estorno",
        esperado: [
          {
            texto: "transitorios = d.transitorios + EXCLUDED.transitorios,",
            vezes: 1,
          },
          {
            texto:
              "post_incerto_em = COALESCE(d.post_incerto_em, EXCLUDED.post_incerto_em),",
            vezes: 1,
          },
        ],
      },
      {
        // "Já devolvi por fora": função própria do lojista logado; confere o admin ATUAL.
        funcao: "admin_devolucao_reembolso_por_fora",
        esperado: [
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
          {
            texto:
              "PERFORM public.devolucao__avisar_reembolso(p_devolucao_id, 'reembolso_combinado', 'success',",
            vezes: 1,
          },
        ],
      },
    ],
  "20261230000000_a_busca_de_clientes_acha_pelo_numero_do_whatsapp.sql": [
    {
      // A busca de clientes acha pelo número do WhatsApp (14/10/2026): o termo ganha os dígitos (com o corte do
      // 55 do +55) e a busca por dígitos entra como um OR a mais. Sem esta entrada a migration saía PULADA (saída
      // 2: "ninguém verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários incluídos): a
      // variável, o cálculo dos dígitos, o corte do 55 e a cláusula nova aparecem UMA vez cada; as duas travas de
      // admin (is_admin e is_admin_atual, 20261199000000) seguem UMA vez cada.
      funcao: "get_admin_customers_paged",
      esperado: [
        { texto: "v_search_digitos TEXT;", vezes: 1 },
        {
          texto:
            "v_search_digitos := regexp_replace(COALESCE(v_clean_search, ''), '[^0-9]', '', 'g');",
          vezes: 1,
        },
        {
          texto:
            "IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN",
          vezes: 1,
        },
        { texto: "(length(v_search_digitos) >= 4 AND (", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261231000000_a_busca_do_crm_ignora_acento.sql": [
    {
      // A busca do CRM ignora acento (14/10/2026): nome e e-mail passam por f_unaccent nos dois lados. Sem esta
      // entrada a migration saía PULADA. Os marcadores contam no corpo VIVO (comentários incluídos): cada
      // comparação sem acento aparece UMA vez; o ramo do número (4 ou mais dígitos) e as duas travas de admin
      // seguem UMA vez cada.
      funcao: "crm_clientes",
      esperado: [
        {
          texto:
            "OR public.f_unaccent(COALESCE(nome_exibido, '')) ILIKE public.f_unaccent('%' || v_busca || '%')",
          vezes: 1,
        },
        {
          texto:
            "OR public.f_unaccent(COALESCE(email, '')) ILIKE public.f_unaccent('%' || v_busca || '%')",
          vezes: 1,
        },
        {
          texto:
            "OR (v_digitos IS NOT NULL AND length(v_digitos) >= 4 AND COALESCE(whatsapp, '') LIKE '%' || v_digitos || '%'))",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261233000000_o_sino_do_pedido_de_retirada_fala_de_retirada.sql": [
    {
      // O sino do pedido de retirada fala de retirada (14/10/2026): o pedido de retirada na loja ganha o texto
      // "pronto para retirar" e "retirado" e o resto fica como era. Sem esta entrada a migration saía PULADA (saída
      // 2: "ninguém verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários incluídos):
      // o texto novo, o marcador da retirada e as frases da entrega (a troca SÓ soma o ramo da retirada) aparecem
      // UMA vez cada, e as duas guardas (convidado e mudança real de status) também.
      funcao: "notifica_cliente_de_mudanca_de_status",
      esperado: [
        { texto: "Pedido pronto para retirar", vezes: 1 },
        { texto: "Pedido retirado", vezes: 1 },
        {
          texto:
            "COALESCE(NEW.customer_data ->> 'shipping_option_id', '') = 'store-pickup'",
          vezes: 1,
        },
        { texto: "Pedido em preparo", vezes: 1 },
        { texto: "Pedido a caminho", vezes: 1 },
        { texto: "Pedido entregue", vezes: 1 },
        { texto: "Pedido cancelado", vezes: 1 },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        { texto: "OLD.status IS NOT DISTINCT FROM NEW.status", vezes: 1 },
      ],
    },
  ],
  // 20261399920000: o sino do pedido vencido fala do vencimento (notifica_cliente_de_mudanca_de_status). Troca SO o ramo WHEN 'cancelled': o pedido com payment_status 'expirado' avisa o prazo do pagamento (a frase da tela do
  // pedido, com o aviso de quem ja pagou); o cancelamento de antes, a retirada, a entrega, o preparo e as duas guardas (convidado e mudanca real de status) ficam, cada um com a contagem exata. A consulta 127a confere o
  // corpo exato (md5), os atributos, a trigger e a ACL; a prova viva mede o comportamento.
  "20261399920000_o_sino_do_pedido_vencido_fala_do_vencimento.sql": [
    {
      funcao: "notifica_cliente_de_mudanca_de_status",
      esperado: [
        {
          texto: "IF NEW.payment_status IS NOT DISTINCT FROM 'expirado' THEN",
          vezes: 1,
        },
        { texto: "Prazo do pagamento terminou", vezes: 1 },
        {
          texto:
            "Se você já pagou, aguarde alguns minutos antes de comprar de novo. Se não pagou, é só comprar de novo.",
          vezes: 1,
        },
        {
          texto: "Seu pedido foi cancelado. Se tiver dúvidas, fale com a loja.",
          vezes: 1,
        },
        { texto: "Pedido cancelado", vezes: 1 },
        { texto: "Pedido pronto para retirar", vezes: 1 },
        { texto: "Pedido retirado", vezes: 1 },
        { texto: "Pedido em preparo", vezes: 1 },
        { texto: "Pedido a caminho", vezes: 1 },
        { texto: "Pedido entregue", vezes: 1 },
        { texto: "NEW.user_id IS NULL", vezes: 1 },
        { texto: "OLD.status IS NOT DISTINCT FROM NEW.status", vezes: 1 },
      ],
    },
  ],
  // 20261399930000: o caixa e a conta recusam valor que nao e numero (fin_caixa_abrir e fin_conta_salvar). A recusa de NaN/infinito/acima do teto fica ANTES do cast e das escritas, uma vez cada
  // (a frase de fin_caixa_abrir aparece duas vezes: a guarda nova e a de nulo/negativo, que continua). As duas travas de admin (is_admin e is_admin_atual) seguem uma vez em cada corpo. A consulta
  // 128a confere o corpo exato (md5), os atributos e a ACL; a prova viva mede o comportamento.
  "20261399930000_o_caixa_e_a_conta_recusam_valor_que_nao_e_numero.sql": [
    {
      funcao: "fin_caixa_abrir",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "IF p_valor_abertura = 'NaN'::numeric OR abs(p_valor_abertura) > 9999999999.99 THEN",
          vezes: 1,
        },
        { texto: "v_valor := round(p_valor_abertura, 2);", vezes: 1 },
        { texto: "IF v_valor IS NULL OR v_valor < 0 THEN", vezes: 1 },
        {
          texto:
            "RAISE EXCEPTION 'Informe quanto dinheiro há no caixa (pode ser zero).' USING ERRCODE = '22023';",
          vezes: 2,
        },
      ],
    },
    {
      funcao: "fin_conta_salvar",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "OR abs((p ->> 'saldo_inicial')::numeric) > 9999999999.99) THEN",
          vezes: 1,
        },
        {
          texto:
            "RAISE EXCEPTION 'Informe o saldo inicial como um número válido.' USING ERRCODE = '22023';",
          vezes: 1,
        },
      ],
    },
  ],
  "20261234000000_o_lucro_so_conta_produto_com_custo.sql": [
    {
      // O lucro só conta produto com custo (14/10/2026): o lucro por dia e o top 5 do CRM deixam de tratar custo
      // ausente (NULL) como margem de 100%, e o JSON ganha `productsWithoutCost`. Sem esta entrada a migration
      // saía PULADA. Os marcadores contam no corpo VIVO (comentários incluídos): o filtro do lucro por dia, o
      // filtro do ranking, a contagem do campo novo e a chave dele aparecem UMA vez cada; as duas travas de
      // admin (is_admin e is_admin_atual, 20261199000000) seguem UMA vez cada.
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto: "FILTER (WHERE p.custo IS NOT NULL), 0) AS profit",
          vezes: 1,
        },
        { texto: "AND p.custo IS NOT NULL", vezes: 1 },
        { texto: "AND p.custo IS NULL;", vezes: 1 },
        {
          texto: "'productsWithoutCost', products_without_cost",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261235000000_a_venda_repetida_do_balcao_devolve_a_venda_feita.sql": [
    {
      // A venda repetida do balcão devolve a venda feita (14/10/2026): registrar_venda_presencial toma uma trava
      // consultiva pela chave de idempotência ANTES de conferir a chave (a repetição que chega antes de a primeira
      // commitar espera a primeira e devolve `ja_existia` com o MESMO pedido, em vez de "Estoque insuficiente"
      // quando a primeira levou a última unidade). Sem esta entrada a migration saía PULADA. Os marcadores contam
      // no corpo VIVO (comentários incluídos): a trava pela chave, as duas travas de admin (is_admin e
      // is_admin_atual, 20261199000000) e a resposta idempotente seguem UMA vez cada.
      funcao: "registrar_venda_presencial",
      esperado: [
        {
          texto:
            "hashtextextended('venda_presencial:' || p_idempotency_key::text, 0)",
          vezes: 1,
        },
        { texto: "IF public.is_admin() IS DISTINCT FROM true THEN", vezes: 1 },
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
        { texto: "'ja_existia', v_ja_existia,", vezes: 1 },
      ],
    },
  ],
  "20261236000000_a_compra_que_da_zero_reais_nao_se_paga_pelo_app.sql": [
    {
      // A compra que dá R$ 0,00 não se paga pelo app (14/10/2026): o bloco 6-ter da v24 recusa o total
      // calculado zero quando o meio é 'online', ANTES de reservar estoque e cupom. Sem esta entrada a migration
      // saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef,
      // comentários incluídos): a condição (só 'online', só o total do servidor) e o identificador estável da
      // recusa aparecem UMA vez cada.
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "IF p_payment_method = 'online' AND round(v_calculated_total, 2) <= 0 THEN",
          vezes: 1,
        },
        { texto: "pedido_sem_valor_a_pagar_pelo_app: subtotal", vezes: 1 },
      ],
    },
  ],
  "20261237000000_a_lojista_renomeia_e_apaga_categoria_sem_deixar_produto_orfao.sql":
    [
      {
        // A lojista renomeia e apaga categoria sem deixar produto órfão (14/10/2026): três funções NOVAS do painel.
        // Sem esta entrada a migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO
        // (pg_get_functiondef, comentários incluídos): as duas travas de admin (a do JWT e a do papel de agora) e cada
        // lugar onde o nome é trocado aparecem UMA vez — tirar um deles é exatamente o produto órfão que a função evita.
        funcao: "renomear_categoria",
        esperado: [
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
          {
            texto: "pg_advisory_xact_lock(hashtext('categorias:gestao'))",
            vezes: 1,
          },
          { texto: "UPDATE public.categorias SET nome = v_novo", vezes: 1 },
          { texto: "UPDATE public.produtos", vezes: 1 },
          {
            texto: "já está na lista de produtos que não aceitam troca",
            vezes: 1,
          },
          {
            texto: "que não são desta categoria. Renomear os misturaria",
            vezes: 1,
          },
          { texto: "UPDATE public.banners", vezes: 1 },
          { texto: "UPDATE public.politica_devolucao", vezes: 1 },
        ],
      },
      {
        funcao: "apagar_categoria_vazia",
        esperado: [
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
          { texto: "public.categoria__usos(p_id)", vezes: 1 },
          { texto: "DELETE FROM public.categorias WHERE id = p_id", vezes: 1 },
        ],
      },
      {
        funcao: "categorias_com_uso",
        esperado: [
          { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
          { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
          { texto: "public.categoria__usos(c.id)", vezes: 1 },
        ],
      },
    ],
  "20261238000000_a_cliente_pede_exclusao_da_conta_e_correcao_do_email.sql": [
    {
      // A cliente pede a exclusão da conta e a correção do e-mail (14/10/2026; DADO DE CLIENTE, LGPD): a migration
      // NASCE a tabela public.pedidos_de_privacidade e a função do gatilho que carimba quem decidiu o pedido
      // (CREATE FUNCTION, não CREATE OR REPLACE: o pré-voo recusa se ela já existe). Sem esta entrada a migration
      // saía PULADA. O que importa no corpo VIVO e aparece UMA vez cada: a identidade do pedido imutável (id,
      // user_id, tipo, e-mail novo e criado_em), a decisão final (pedido já decidido não muda), e o carimbo
      // (quem e quando decidiu, vindos do servidor; pedido aberto não tem carimbo). O resto da migration (tabela,
      // políticas, privilégios, índice) o próprio DO de conferência dela aborta o apply se divergir.
      funcao: "pedidos_de_privacidade__carimbar",
      esperado: [
        { texto: "IF NEW.id IS DISTINCT FROM OLD.id", vezes: 1 },
        {
          texto: "OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN",
          vezes: 1,
        },
        { texto: "IF OLD.situacao <> 'aberto' THEN", vezes: 1 },
        { texto: "IF NEW.situacao <> 'aberto' THEN", vezes: 1 },
        { texto: "NEW.atendido_em := now();", vezes: 1 },
        { texto: "NEW.atendido_por := auth.uid();", vezes: 1 },
        { texto: "NEW.atendido_em := NULL;", vezes: 1 },
        { texto: "NEW.atendido_por := NULL;", vezes: 1 },
        { texto: "RETURN NEW;", vezes: 1 },
      ],
    },
  ],
  "20261239000000_a_loja_declara_quem_e_na_nota_e_como_falar_com_ela.sql": [
    {
      // A loja PODE declarar razão social, CNPJ/CPF e e-mail de atendimento (14/10/2026): três colunas novas e
      // opcionais, gravadas pela upsert_store_config. Sem esta entrada a migration saía PULADA (saída 2: "ninguém
      // verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários incluídos): o CASE de cada
      // coluna (o coração do aceite "salvar um campo não apaga os outros") aparece UMA vez, e cada chave aparece
      // DUAS (uma no INSERT sem COALESCE, uma no THEN do CASE); as duas travas de admin (20261199000000) e o CASE do
      // endereço (20261167000000) seguem UMA vez cada.
      funcao: "upsert_store_config",
      esperado: [
        {
          texto:
            "store_legal_name = CASE WHEN config_json ? 'store_legal_name'",
          vezes: 1,
        },
        {
          texto:
            "store_legal_document = CASE WHEN config_json ? 'store_legal_document'",
          vezes: 1,
        },
        {
          texto:
            "store_support_email = CASE WHEN config_json ? 'store_support_email'",
          vezes: 1,
        },
        { texto: "config_json->>'store_legal_name'", vezes: 2 },
        { texto: "config_json->>'store_legal_document'", vezes: 2 },
        { texto: "config_json->>'store_support_email'", vezes: 2 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto: "store_address = CASE WHEN config_json ? 'store_address'",
          vezes: 1,
        },
      ],
    },
  ],
  "20261240000000_a_cliente_e_avisada_quando_a_loja_responde_sua_pergunta.sql":
    [
      {
        // A cliente é avisada quando a loja responde a pergunta dela (14/10/2026): as DUAS sobrecargas de
        // answer_question_atomic trocam a linha falsa do log de push por UM aviso no sino da cliente. Sem esta entrada a
        // migration saía PULADA (saída 2: "ninguém verificou"). buscarDef lê UMA das duas sobrecargas (a primeira que o
        // catálogo devolver), então só entram marcadores que existem UMA vez em AMBOS os corpos (medido nas duas):
        // o passo novo (comentário com a versão), o título do aviso, o destino que abre o produto, o BEGIN/EXCEPTION do
        // best-effort (a falha do aviso nunca perde a resposta), a recusa a quem não é admin e o upsert da resposta.
        // As guardas de admin DIFEREM entre as sobrecargas (auth.uid() contra is_admin()) e por isso só a mensagem de
        // recusa, comum às duas, é conferida aqui; o ato de recusar é de tests/banco/pergunta-respondida-avisa-viva.cjs.
        // NÃO reaplique a 20261064 nem a 20261065: elas recriam o corpo antigo e o marcador "A10: log honesto" delas
        // deixou de existir em answer_question_atomic (segue valendo em reply_review_atomic).
        funcao: "answer_question_atomic",
        esperado: [
          {
            texto:
              "-- 3. Aviso no sino da cliente que perguntou (20261240000000).",
            vezes: 1,
          },
          { texto: "Sua pergunta foi respondida", vezes: 1 },
          {
            texto: "'/product-detail?id=' || v_product_id",
            vezes: 1,
          },
          { texto: "EXCEPTION WHEN OTHERS THEN", vezes: 1 },
          {
            texto: "Unauthorized: Only admins can answer questions.",
            vezes: 1,
          },
          { texto: "ON CONFLICT (question_id) DO UPDATE", vezes: 1 },
        ],
      },
    ],
  // O reembolso em dúvida prende o saldo (15/10/2026, lote R1 do plano reembolso-ab; DINHEIRO). Sem esta entrada a
  // migration saía PULADA (saída 2: "ninguém verificou"). Os marcadores contam no corpo VIVO (pg_get_functiondef,
  // comentários incluídos), exatos: a regra ÚNICA com a ordem que decide (substituída antes do legado, legado antes do
  // recusado/falhou, a lista fechada "nada saiu" e o lado seguro), o saldo descontando o em dúvida pela regra e
  // respeitando a substituída, cada chamador trocado para a função de saldo ou para a regra, a recusa do POST da linha
  // liberada por fora, o texto novo do aviso ao cliente e, nas duas saídas de 7 dias, a frase de confirmação, a espera
  // e o risco_de_dobro. O resto (tabela, EXECUTE, atributos) o DO de conferência da migration aborta o apply se divergir.
  "20261345000000_o_avanco_confere_o_status_esperado.sql": [
    {
      funcao: "avancar_status_do_pedido",
      esperado: [
        "IF auth.uid() IS NULL OR NOT public.is_admin_atual() THEN",
        "WHERE id = p_order_id FOR UPDATE;",
        "IF v_status IS DISTINCT FROM p_status_esperado THEN",
        "RETURN public.pedido__mudar_status(",
      ],
    },
  ],
  // A 343 e a 241 contam UMA chamada ao saldo. A entrada da 175 abaixo
  // continua medindo o corpo historico da propria migration, nao o topo vivo.
  "20261343000000_o_reembolso_manual_respeita_a_reserva.sql": [
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        {
          texto: "v_disponivel := public.pedido__saldo_a_estornar(v_o.id);",
          vezes: 1,
        },
        {
          texto: "passa do que ainda pode ser devolvido deste pedido (R$ %).",
          vezes: 2,
        },
      ],
    },
  ],
  "20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql": [
    {
      funcao: "order_refund__pode_ter_saido",
      esperado: [
        { texto: "WHEN r.mp_refund_id IS NOT NULL THEN true", vezes: 1 },
        {
          texto: "WHEN pv.substituida_por_manual_em IS NOT NULL THEN false",
          vezes: 1,
        },
        {
          texto:
            "WHEN r.criada_sob_autorizacao IS NOT TRUE AND r.tentativas > 1 THEN true",
          vezes: 1,
        },
        {
          texto:
            "WHEN r.status = 'recusado' AND r.post_autorizado_em IS NULL THEN false",
          vezes: 1,
        },
        { texto: "AND dg.post_incerto_em IS NULL", vezes: 1 },
        {
          texto:
            "AND dg.mp_codigo IN ('insufficient_money_for_refund', 'order_payment_not_yet_enabled_for_refund') THEN false",
          vezes: 1,
        },
        { texto: "ELSE true", vezes: 1 },
      ],
    },
    {
      // A espera dos 7 dias: UMA regra para as duas portas e para o botão do painel.
      funcao: "order_refund__liberavel_apos_espera",
      esperado: [
        {
          texto:
            "OR (r.status = 'falhou' AND public.order_refund__pode_ter_saido(r.id)))",
          vezes: 1,
        },
        { texto: "AND pv.substituida_por_manual_em IS NULL", vezes: 1 },
        { texto: "AND pv.por_fora_liberado_em IS NULL", vezes: 1 },
        {
          texto:
            "AND now() - COALESCE(r.post_autorizado_em, r.created_at) >= interval '7 days'",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "pedido__saldo_a_estornar",
      esperado: [
        { texto: "AND r.status IN ('falhou', 'recusado')", vezes: 1 },
        {
          texto: "AND pv.substituida_por_manual_em IS NOT NULL)",
          vezes: 1,
        },
        {
          texto: "AND public.order_refund__pode_ter_saido(r.id)), 0)",
          vezes: 1,
        },
        { texto: "AND d.reembolso_manual), 0)", vezes: 1 },
        // o POR FORA PARCIAL do pedido cancelado conta no saldo em qualquer status da linha
        {
          texto: "AND pf.substituida_por_manual_em IS NULL), 0)",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "solicitar_estorno",
      esperado: [
        {
          texto: "v_saldo := public.pedido__saldo_a_estornar(p_order_id);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        {
          texto: "v_disponivel := public.pedido__saldo_a_estornar(v_o.id);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "autorizar_post_do_estorno",
      esperado: [
        { texto: "AND pv.por_fora_liberado_em IS NOT NULL) THEN", vezes: 1 },
      ],
    },
    {
      funcao: "reemitir_reembolso_da_devolucao",
      esperado: [
        {
          texto:
            "v_sem_post := NOT public.order_refund__pode_ter_saido(v_r.id);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_devolucao_reembolso_por_fora",
      esperado: [
        {
          texto: "v_risco := public.order_refund__pode_ter_saido(v_r.id);",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "devolucao_avisa_o_cliente",
      esperado: [
        {
          texto: "A loja está confirmando sua devolução com o Mercado Pago.",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "admin_devolucao_reembolso_por_fora_apos_espera",
      esperado: [
        {
          texto:
            "IF upper(btrim(COALESCE(p_confirmacao, ''))) <> 'DEVOLVI POR FORA' THEN",
          vezes: 1,
        },
        {
          texto:
            "IF NOT public.order_refund__liberavel_apos_espera(v_r.id) THEN",
          vezes: 1,
        },
        { texto: "'risco_de_dobro', true", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "registrar_estorno_manual_apos_espera",
      esperado: [
        {
          texto:
            "IF upper(btrim(COALESCE(p_confirmacao, ''))) <> 'DEVOLVI POR FORA' THEN",
          vezes: 1,
        },
        {
          texto:
            "IF NOT public.order_refund__liberavel_apos_espera(v_r.id) THEN",
          vezes: 1,
        },
        { texto: "'risco_de_dobro', true", vezes: 2 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        // a linha que nasceu enquanto a trava do pedido era esperada é travada antes das checagens
        {
          texto:
            "PERFORM 1 FROM public.order_refunds releitura WHERE releitura.order_id = p_order_id ORDER BY releitura.id FOR UPDATE;",
          vezes: 1,
        },
        // só a linha que cobre TODO o saldo ainda a devolver estorna o pedido; a parcial só marca por fora
        {
          texto: "IF round(v_r.amount, 2) < round(v_resta, 2) THEN",
          vezes: 1,
        },
        { texto: "'detalhe', 'parcial'", vezes: 1 },
      ],
    },
    {
      funcao: "pedido_reembolsos_e_saldo",
      esperado: [
        {
          texto: "IF auth.uid() IS NULL OR NOT public.is_admin_atual() THEN",
          vezes: 1,
        },
        {
          texto: "'pode_ter_saido', public.order_refund__pode_ter_saido(r.id),",
          vezes: 1,
        },
        {
          texto:
            "'por_fora_apos_espera_liberado', public.order_refund__liberavel_apos_espera(r.id),",
          vezes: 1,
        },
        {
          texto:
            "'disponivel', GREATEST(public.pedido__saldo_a_estornar(p_order_id), 0),",
          vezes: 1,
        },
        {
          texto:
            "'substituida_por_manual', pv.substituida_por_manual_em IS NOT NULL,",
          vezes: 1,
        },
        // o valor reservado (linha resolvida por fora ainda viva no MP) que a tela mostra
        { texto: "'reservado_por_fora', v_reservado,", vezes: 1 },
      ],
    },
  ],
  // O lucro usa o custo do dia da venda (15/10/2026; DINHEIRO e dado de cliente). Sem esta entrada a migration saia
  // PULADA. Os marcadores contam no corpo VIVO (pg_get_functiondef, comentarios incluidos), exatos: nos dois relatorios a
  // juncao com a tabela lateral e o COALESCE do custo do dia com o de hoje nos lugares que decidem (lucro por dia, ranking,
  // contador de sem custo; CMV da venda e da devolucao, e o cmv_estimado calculado), as duas travas de admin intactas, e,
  // no gatilho, o INSERT idempotente, o tratamento de erro e o filtro de custo ausente. O resto (tabela, EXECUTE,
  // atributos, gatilho ligado) o DO de conferencia da migration aborta o apply se divergir.
  "20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id",
          vezes: 3,
        },
        {
          texto:
            "FILTER (WHERE COALESCE(oic.custo, p.custo) IS NOT NULL), 0) AS profit",
          vezes: 1,
        },
        { texto: "AND COALESCE(oic.custo, p.custo) IS NOT NULL", vezes: 1 },
        { texto: "AND COALESCE(oic.custo, p.custo) IS NULL;", vezes: 1 },
        {
          texto: "'productsWithoutCost', products_without_cost",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "fin_dre",
      esperado: [
        {
          texto:
            "LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = oi.id",
          vezes: 2,
        },
        {
          texto:
            "LEFT JOIN public.marketplace_order_item_custo oic ON oic.item_id = di.order_item_id",
          vezes: 2,
        },
        { texto: "COALESCE(oic.custo, p.custo, 0)", vezes: 2 },
        { texto: "'cmv_estimado', v_cmv_estimado,", vezes: 1 },
        { texto: "AND oic.item_id IS NULL", vezes: 2 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
    {
      funcao: "marketplace_order_item__guarda_o_custo_do_dia",
      esperado: [
        { texto: "ON CONFLICT (item_id) DO NOTHING", vezes: 1 },
        { texto: "EXCEPTION WHEN OTHERS THEN", vezes: 1 },
        { texto: "AND p.custo IS NOT NULL", vezes: 1 },
        { texto: "IF NEW.product_id IS NULL THEN", vezes: 1 },
      ],
    },
  ],
  // Desfazer o recebimento recusa pedido com devolução viva (15/10/2026; DINHEIRO). Sem esta entrada a migration saía
  // PULADA. Os marcadores contam no corpo VIVO (pg_get_functiondef, comentários incluídos), exatos: a frase da recusa e o
  // critério da devolução viva (tudo que não é recusada, cancelada nem reprovada), mais as três recusas que vêm antes
  // (as duas travas de admin e o NULL) intactas. O resto (atributos, ACL, hash do corpo) o DO de conferência da migration
  // aborta o apply se divergir.
  "20261243000000_desfazer_recebimento_recusa_com_devolucao.sql": [
    {
      funcao: "registrar_pagamento_recebido",
      esperado: [
        {
          texto:
            "RAISE EXCEPTION 'Este pedido tem devolução em andamento ou concluída. O recebimento só pode ser desfeito se a devolução for recusada, cancelada ou reprovada na inspeção; devolução concluída não permite desfazer.';",
          vezes: 1,
        },
        {
          texto: "AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')",
          vezes: 1,
        },
        { texto: "SELECT 1 FROM public.devolucoes d", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        { texto: "IF p_recebido IS NULL THEN", vezes: 1 },
      ],
    },
  ],
  // A loja escolhe como entrega na cidade dela (15/10/2026; DINHEIRO e DADO DE CLIENTE). Sem esta entrada a migration saia
  // PULADA. Os marcadores contam no corpo VIVO (pg_get_functiondef, comentarios incluidos), exatos: as duas portas de compra
  // com o So retiro (a declaracao, as duas travas que deixam de exigir CEP local, a recusa do local-delivery e a retirada
  // livre) e a upsert com as duas chaves. O resto (atributos, ACL, hash do corpo, colunas, trigger, view) o DO de conferencia
  // da migration aborta o apply se divergir.
  "20261245000000_o_lucro_desconta_o_cupom_do_pedido.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        { texto: "WHEN COALESCE(o.discount, 0) <= 0 THEN 0", vezes: 2 },
        {
          texto:
            "ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(",
          vezes: 2,
        },
        {
          texto: "SELECT SUM(desconto_item.quantity * desconto_item.price)",
          vezes: 2,
        },
        { texto: "WHERE desconto_item.order_id = o.id", vezes: 2 },
        {
          texto:
            "FILTER (WHERE COALESCE(oic.custo, p.custo) IS NOT NULL), 0) AS profit",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto:
            "v_so_retirada := (COALESCE(v_store_config.local_delivery_enabled, true) = false);",
          vezes: 1,
        },
        {
          texto:
            "v_retirada_livre := (v_so_retirada AND p_shipping_option_id IS NOT DISTINCT FROM 'store-pickup');",
          vezes: 1,
        },
        {
          texto: "IF NOT v_retirada_livre AND NOT public.is_local_cep(",
          vezes: 2,
        },
        { texto: "USING DETAIL = 'entrega_propria_desligada';", vezes: 1 },
        {
          texto: "OR (NOT v_retirada_livre AND COALESCE(public.is_local_cep(",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto:
            "v_so_retirada := (COALESCE(v_store_config.local_delivery_enabled, true) = false);",
          vezes: 1,
        },
        {
          texto:
            "v_retirada_livre := (v_so_retirada AND p_shipping_option_id IS NOT DISTINCT FROM 'store-pickup');",
          vezes: 1,
        },
        {
          texto: "IF NOT v_retirada_livre AND NOT public.is_local_cep(",
          vezes: 2,
        },
        { texto: "USING DETAIL = 'entrega_propria_desligada';", vezes: 1 },
        {
          texto: "OR (NOT v_retirada_livre AND COALESCE(public.is_local_cep(",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "upsert_store_config",
      esperado: [
        {
          texto:
            "COALESCE((config_json->>'local_delivery_enabled')::boolean, true)",
          vezes: 1,
        },
        {
          texto: "COALESCE((config_json->>'local_delivery_days')::integer, 1)",
          vezes: 1,
        },
        { texto: "CASE WHEN config_json ? 'local_delivery_enabled'", vezes: 1 },
        { texto: "CASE WHEN config_json ? 'local_delivery_days'", vezes: 1 },
      ],
    },
  ],
  // 20261252: sessão explícita e chave global de tentativa. Os hashes completos,
  // atributos e ACL são conferidos pela 55a e pelo DO final da migration.
  "20261252000000_o_caixa_preserva_a_intencao.sql": [
    {
      funcao: "fin_caixa_fechar_sessao",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "SELECT * INTO v_s FROM public.fin_caixa_sessoes WHERE id = p_sessao_id FOR UPDATE;",
          vezes: 1,
        },
        { texto: "v_s.fechado_por IS NOT DISTINCT FROM auth.uid()", vezes: 1 },
        { texto: "v_s.valor_contado IS NOT DISTINCT FROM v_contado", vezes: 1 },
        { texto: "v_s.observacao IS NOT DISTINCT FROM v_obs", vezes: 1 },
        { texto: "DETAIL = 'fechamento_divergente'", vezes: 1 },
      ],
    },
    {
      funcao: "fin_caixa_movimentar_com_chave",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
        {
          texto:
            "SELECT * INTO v_s FROM public.fin_caixa_sessoes WHERE id = p_sessao_id FOR UPDATE;",
          vezes: 1,
        },
        { texto: "ON CONFLICT (chave) DO NOTHING;", vezes: 1 },
        { texto: "v_t.sessao_id IS DISTINCT FROM v_s.id", vezes: 1 },
        { texto: "v_t.autor IS DISTINCT FROM v_autor", vezes: 1 },
        { texto: "v_t.tipo IS DISTINCT FROM p_tipo", vezes: 1 },
        { texto: "v_t.valor IS DISTINCT FROM v_valor", vezes: 1 },
        { texto: "v_t.descricao IS DISTINCT FROM v_desc", vezes: 1 },
        {
          texto: "v_t.contrapartida_id IS DISTINCT FROM v_contra_id",
          vezes: 1,
        },
        { texto: "DETAIL = 'tentativa_divergente'", vezes: 1 },
      ],
    },
  ],
  // Uma tentativa cria o conjunto de parcelas uma única vez (20261246).
  "20261246000000_o_lancamento_repetido_nao_duplica.sql": [
    {
      funcao: "fin_lancamento_salvar",
      esperado: [
        {
          texto:
            "INSERT INTO public.fin_lancamento_tentativas (chave, conteudo_hash, ids)",
          vezes: 1,
        },
        { texto: "ON CONFLICT (chave) DO NOTHING;", vezes: 1 },
        {
          texto: "IF v_hash_gravado IS DISTINCT FROM v_conteudo_hash THEN",
          vezes: 1,
        },
        {
          texto:
            "UPDATE public.fin_lancamento_tentativas SET ids = v_ids WHERE chave = v_chave;",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // O motivo do desconto do balcão fica na anotação privada da loja (20261249): a RPC recusa motivo acima de
  // 2000 caracteres, grava o motivo em marketplace_order_internal_notes (uma vez, só venda nova) e mantém a
  // trava pela chave (20261235), os dois gates de admin e a resposta idempotente.
  "20261251000000_o_lucro_do_estoque_usa_o_preco_da_variante.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "COALESCE(SUM(faturamento) FILTER (WHERE custo IS NOT NULL), 0)",
          vezes: 1,
        },
        { texto: "COALESCE(SUM(custo * estoque), 0)", vezes: 1 },
        { texto: "COALESCE(SUM(faturamento), 0)", vezes: 1 },
        {
          texto: "COALESCE(SUM(faturamento) FILTER (WHERE custo IS NULL), 0)",
          vezes: 1,
        },
        {
          texto: "COUNT(*) FILTER (WHERE custo IS NULL AND estoque > 0)",
          vezes: 1,
        },
        {
          texto: "COUNT(*) FILTER (WHERE custo IS NOT NULL AND estoque > 0)",
          vezes: 1,
        },
        { texto: "'revenueWithoutCost', inv_revenue_without_cost", vezes: 1 },
        { texto: "'productsWithoutCost', inv_products_without_cost", vezes: 1 },
        { texto: "'productsWithCost', inv_products_with_cost", vezes: 1 },
        { texto: "COALESCE(pv.price_override, p.preco_venda)", vezes: 1 },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  "20261250000000_o_faturamento_potencial_conta_todo_o_estoque.sql": [
    {
      funcao: "get_admin_analytics_v2",
      esperado: [
        { texto: "'totalRevenue', inv_revenue_total", vezes: 1 },
        { texto: "COALESCE(SUM(faturamento), 0)", vezes: 1 },
        { texto: "COALESCE(pv.price_override, p.preco_venda)", vezes: 1 },
        {
          texto:
            "COALESCE(SUM(preco_venda * estoque) FILTER (WHERE custo IS NOT NULL), 0)",
          vezes: 1,
        },
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "IF NOT public.is_admin_atual() THEN", vezes: 1 },
      ],
    },
  ],
  // Total conferido antes de escrita; mantém gates, chave e motivo privado da 249.
  "20261280000000_o_balcao_registra_so_o_total_conferido.sql": [
    {
      funcao: "registrar_venda_presencial",
      esperado: [
        { texto: "ERRCODE='PDV01'", vezes: 1 },
        { texto: "abs(v_total - p_total_esperado) > 0.01", vezes: 1 },
        {
          texto:
            "v_db_price := (v_itens_conferidos->v_indice_item->>'price')::numeric",
          vezes: 1,
        },
        { texto: "FOR NO KEY UPDATE OF v;", vezes: 1 },
        {
          texto:
            "INSERT INTO public.marketplace_order_internal_notes (order_id, note)",
          vezes: 1,
        },
        {
          texto: "O motivo do desconto pode ter até 2000 caracteres.",
          vezes: 1,
        },
        {
          texto:
            "hashtextextended('venda_presencial:' || p_idempotency_key::text, 0)",
          vezes: 1,
        },
        { texto: "IF public.is_admin() IS DISTINCT FROM true THEN", vezes: 1 },
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
        { texto: "'ja_existia', v_ja_existia,", vezes: 1 },
      ],
    },
  ],
  "20261249000000_o_motivo_do_desconto_do_balcao_nao_chega_a_cliente.sql": [
    {
      funcao: "registrar_venda_presencial",
      esperado: [
        {
          texto:
            "INSERT INTO public.marketplace_order_internal_notes (order_id, note)",
          vezes: 1,
        },
        {
          texto: "O motivo do desconto pode ter até 2000 caracteres.",
          vezes: 1,
        },
        {
          texto:
            "hashtextextended('venda_presencial:' || p_idempotency_key::text, 0)",
          vezes: 1,
        },
        { texto: "IF public.is_admin() IS DISTINCT FROM true THEN", vezes: 1 },
        {
          texto: "IF public.is_admin_atual() IS DISTINCT FROM true THEN",
          vezes: 1,
        },
        { texto: "'ja_existia', v_ja_existia,", vezes: 1 },
      ],
    },
  ],
  "20261060000000_o_estoque_volta_uma_vez_so.sql": [
    {
      // Laudo novos ângulos 01/09 (A8): o estoque volta UMA vez por pedido,
      // guardado pela coluna-fato stock_returned_at (mesma família do
      // coupon_usage_returned da Rodada 4). Sem o WHERE do carimbo,
      // devolver_estoque volta a creditar a cada chamada (o buraco da
      // oscilação cancelled→processing→cancelled, provado vivo: 5→6); sem a
      // guarda do cancelled_after_shipping, o re-cancelamento de pedido
      // cancelado-após-envio credita phantom (a peça está com o cliente).
      // Vezes exata: cada guarda aparece UMA vez por corpo.
      funcao: "devolver_estoque",
      esperado: [{ texto: "AND stock_returned_at IS NULL", vezes: 1 }],
    },
    {
      funcao: "update_order_status_atomic",
      esperado: [
        { texto: "AND NOT v_cancelled_after_shipping THEN", vezes: 1 },
      ],
    },
  ],
  "20261062000000_o_hoje_do_painel_e_o_dia_do_lojista.sql": [
    {
      // Laudo novos ângulos 01/09 (A7): o "Hoje" do painel vira o dia
      // civil do lojista — o banco roda em UTC e a venda das 21h–23h59 de
      // Brasília entrava no dia errado do KPI e do gráfico. As duas
      // fronteiras (Hoje e Ontem) e os baldes do histórico fixam
      // America/Sao_Paulo. Vezes exatas: cada fronteira UMA vez; o balde
      // do gráfico em QUATRO pontos (2 SELECT + 2 GROUP BY); a série do
      // histórico com as duas pontas locais.
      funcao: "get_admin_analytics_v2",
      esperado: [
        {
          texto:
            "date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'",
          vezes: 1,
        },
        {
          texto:
            "date_trunc('day', (now() - interval '1 day') AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'",
          vezes: 1,
        },
        {
          texto: "(o.created_at AT TIME ZONE 'America/Sao_Paulo')::date",
          vezes: 4,
        },
        { texto: "- (p_limit_days || ' days')::interval)::date", vezes: 1 },
        { texto: "(now() AT TIME ZONE 'America/Sao_Paulo')::date,", vezes: 1 },
      ],
    },
  ],
  "20261063000000_o_donut_soma_o_dinheiro_do_kpi.sql": [
    {
      // Laudo novos ângulos 01/09 (A6): o donut de categorias rateia o
      // TOTAL do pedido (líquido de cupom, COM frete — o mesmo dinheiro do
      // KPI Volume Total) pela fração da categoria nos itens; a soma das
      // fatias iguala o dinheiro reconhecido do período. NULLIF protege a
      // divisão nos pedidos de itens-zero; os três portões de dinheiro
      // reconhecido permanecem, caractere a caractere.
      funcao: "get_category_analytics",
      esperado: [
        { texto: "/ NULLIF(f.subtotal_pedido, 0)", vezes: 2 },
        {
          texto: "SUM(SUM(i.valor_item)) OVER (PARTITION BY i.order_id)",
          vezes: 1,
        },
        {
          texto:
            "AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))",
          vezes: 1,
        },
        { texto: "GROUP BY f.nome_categoria", vezes: 1 },
      ],
    },
  ],
  "20261064000000_o_log_de_push_nasce_honesto.sql": [
    {
      // Laudo novos ângulos 01/09 (A10): as duas RPCs gravavam
      // recipient_count = 1 sem enviar push nenhum — o painel lia
      // "Entregue · 1 aparelho" que nunca saiu. Contrato PUSH-010:
      // nasce com 0 e só sobe quando o send-push CONFIRMAR. O
      // comentário "A10: log honesto" existe nos DOIS corpos de
      // propósito — é o marcador desta verificação.
      funcao: "answer_question_atomic",
      esperado: [{ texto: "A10: log honesto", vezes: 1 }],
    },
    {
      funcao: "reply_review_atomic",
      esperado: [{ texto: "A10: log honesto", vezes: 1 }],
    },
  ],
  "20261065000000_a_sobrecarga_que_o_app_usa_tambem_nasce_honesta.sql": [
    {
      // Complemento da 64: o FRONT chama as duas RPCs com 2 args
      // (useQuestions.ts:311, useReviews.ts:601) — as sobrecargas que a
      // 64 não alcançou eram justamente o caminho vivo do app. O
      // marcador abaixo está no corpo das sobrecargas de 2 args;
      // buscarDef resolve pelo nome e pode ler qualquer uma das duas
      // assinaturas, por isso o db-prove-push-log-honesto.cjs confere
      // AS QUATRO assinaturas com prova funcional.
      funcao: "answer_question_atomic",
      esperado: [{ texto: "A10: log honesto", vezes: 1 }],
    },
    {
      funcao: "reply_review_atomic",
      esperado: [{ texto: "A10: log honesto", vezes: 1 }],
    },
  ],
  "20261072000000_o_lojista_registra_o_estorno_feito_fora.sql": [
    {
      // Laudo varredura #2 (L-2): porta MANUAL do balde "Devolver agora" —
      // o webhook do MP que esvaziava a lista nunca foi observado chegar
      // (issue #212). Guarda is_admin no corpo antes de qualquer leitura.
      // Vezes exatas: guarda UMA vez; UPDATE de estorno UMA vez.
      funcao: "registrar_estorno_manual",
      esperado: [
        { texto: "IF NOT public.is_admin() THEN", vezes: 1 },
        { texto: "SET payment_status = 'estornado'", vezes: 1 },
      ],
    },
  ],
  "20261073000000_o_selo_nao_conta_pedido_morto.sql": [
    {
      // Laudo varredura #2 (L-10): o selo "Compra Verificada" agora exige o
      // pedido VIVO — o portão de status entra UMA vez por função (a de
      // review pelo SQL interno `o.status`, a de pedido por `NEW.status`).
      funcao: "marca_avaliacao_nasce_verificada",
      esperado: [
        {
          texto: "AND o.status NOT IN ('cancelled', 'returned')",
          vezes: 1,
        },
      ],
    },
    {
      funcao: "marca_avaliacoes_do_pedido_verificadas",
      esperado: [
        {
          texto: "AND NEW.status NOT IN ('cancelled', 'returned')",
          vezes: 1,
        },
      ],
    },
  ],
  // PR #534: og deixa de aceitar jpeg/webp (build passa a gravar e servir
  // og-image.png por extensao, com nosniff). CREATE OR REPLACE troca só o
  // corpo desta função; o marcador prova que a linha do og virou o mesmo
  // formato de apple_touch/icon_* (mime='image/png' fixo, sem IN(...)).
  "20261123000000_arte_de_compartilhamento_so_png.sql": [
    {
      funcao: "branding_a2_file_valid",
      esperado: [
        "WHEN 'og' THEN mime='image/png' AND asset->>'width'='1200' AND asset->>'height'='630'",
        "WHEN 'apple_touch' THEN mime='image/png' AND asset->>'width'='180' AND asset->>'height'='180'",
      ],
    },
  ],
  // Frente pedidos-4 (janela de cancelados pela data do CANCELAMENTO +
  // colunas mínimas): o primeiro marcador é a janela certa — sobre o
  // COALESCE(historico, updated_at); trocar por o.created_at é exatamente o
  // BLOQUEIA da revisão de 17/09 (pedido criado há 100 dias e cancelado
  // ontem sumiria da lista de pendências). O fora_da_janela é o número que
  // impede o recorte de mentir; e o new_status = 'cancelled' aparece 2x no
  // corpo (contagem e dados) — se cair para 1, uma das duas JOIN LATERAL
  // perdeu o filtro e a data de cancelamento vira updated_at puro.
  "20261164000000_a_varredura_de_cancelados_enxerga_o_cancelamento.sql": [
    {
      funcao: "get_admin_orders_cancelados_recentes",
      esperado: [
        "COALESCE(h.cancelado_em, o.updated_at) >= now() - make_interval(days => p_dias)",
        "'fora_da_janela', v_fora_da_janela",
        { texto: "hi.new_status = 'cancelled'", vezes: 2 },
      ],
    },
  ],
  // Frente zxing-e-migrations (fila do bastão 19/09, B.3): as quatro
  // migrations do lote do código de barras/PDV vieram de C1 sem entrada em
  // VERIFICACOES (medido 20/09: 20261160..20261163 ausentes; só a 20261164
  // tinha). Cada marcador abaixo foi escolhido para SABOTAR: se a mudança
  // da migration sumir do corpo vivo, a entrada reprova — as provas moram
  // em tests/db_apply_verificacoes_2026116x_test.ts.
  "20261160000000_o_codigo_de_barras_e_o_canal_nascem_no_banco.sql": [
    {
      // A função foi RECREADA para expor a coluna nova na projeção — sem o
      // `p.codigo_barras` no SELECT, o front bipa e a recomendação nasce
      // sem o código (e o índice parcial das linhas 335-341 fica sem leitor).
      funcao: "get_product_recommendations",
      esperado: [{ texto: "p.codigo_barras", vezes: 1 }],
    },
  ],
  "20261161000000_o_balcao_acha_o_produto_pelo_codigo.sql": [
    {
      // A resposta honesta da RPC: `origem` diz onde o código viveu
      // (produto/variante) — sem ele o balcão não distingue bip de variante
      // de bip de produto na tela de escolha.
      funcao: "buscar_por_codigo_barras",
      esperado: ["'origem', v_origem,"],
    },
  ],
  "20261162000000_a_venda_no_balcao_nasce_inteira.sql": [
    {
      // A resposta idempotente da RPC: `ja_existia` é o que faz a
      // retentativa pós-F5 devolver o MESMO pedido em vez de debitar
      // estoque duas vezes (chave de idempotência, corpo :399-415).
      funcao: "registrar_venda_presencial",
      esperado: ["'ja_existia', v_ja_existia,"],
    },
  ],
  "20261163000000_a_lista_de_pedidos_filtra_por_canal.sql": [
    {
      // O filtro de canal nas TRÊS janelas da lista (contagem, dados e a
      // contagem total — medida no corpo vivo em 20/09) — cair abaixo é uma
      // das consultas sem filtro, e a página do balcão conta pedido que a
      // lista não mostra (ou o contrário).
      funcao: "get_admin_orders_paged",
      esperado: [
        { texto: "AND (p_canal = 'all' OR o.canal = p_canal)", vezes: 3 },
      ],
    },
  ],
  // Frente zxing-e-migrations (fila do bastão 19/09, B.1): a loja nova nasce
  // com frete grátis DESLIGADO no banco — o INSERT da RPC sem a chave no
  // payload gravava 100 (promessa que ninguém escolheu) enquanto o front já
  // nascia desligado (presetDoConfig(0)). O marcador é a linha do INSERT com
  // o fallback 0 (única ocorrência: o galho do UPDATE não usa COALESCE);
  // voltar para 100 reabre o furo no primeiro minuto da loja. Sabotagem
  // provada em tests/upsert_store_config_frete_gratis_zero_test.ts.
  "20261165000000_a_loja_nasce_com_frete_gratis_desligado.sql": [
    {
      funcao: "upsert_store_config",
      esperado: ["COALESCE((config_json->>'free_shipping_min')::numeric, 0)"],
    },
  ],
  // Frente zxing-e-migrations (fila do bastão 19/09, B.2): o gatilho de
  // limpeza do cache de cotações — o MESMO TTL de 2h que a leitura do edge
  // aceita (twoHoursAgo); um gatilho que não apaga é um gatilho que a
  // tabela cresce sem dono. A UNIQUE e o dedup ficam presos no teste do par
  // (tests/shipping_quotes_cache_unique_test.ts); a sabotagem da entrada
  // também mora lá.
  "20261166000000_o_cache_de_cotacao_nao_guarda_repeticao.sql": [
    {
      funcao: "limpar_cotacoes_fora_da_janela",
      esperado: [
        "DELETE FROM public.shipping_quotes_cache WHERE created_at < now() - interval '2 hours'",
      ],
    },
  ],
  // Frente "Sobre a Loja" (pedido do dono 20/09): endereço e descrição da
  // loja saem da página pública. O marcador é o par de CASEs do ON CONFLICT
  // — o coração do aceite "salvar um campo não apaga os outros" (só
  // sobrescreve a coluna que veio no payload). O INSERT sem COALESCE
  // (ausência grava NULL) acompanha no teste do par
  // (tests/upsert_store_config_endereco_e_descricao_test.ts).
  "20261167000000_sobre_a_loja_ganha_endereco_e_descricao.sql": [
    {
      funcao: "upsert_store_config",
      esperado: [
        "store_address = CASE WHEN config_json ? 'store_address'",
        "store_description = CASE WHEN config_json ? 'store_description'",
      ],
    },
  ],
  // Retirada na loja (release 1.5.3, 22/09/2026): as DUAS RPCs do pedido
  // passam a reconhecer o id 'store-pickup'. Cada marcador é um dos
  // requisitos que o servidor revalida (id canônico, chave habilitada com
  // COALESCE fail-closed, endereço físico, frete ZERO amarrado ao ramo do
  // bloco 4, retrato do endereço no INSERT) — contagens EXATAS medidas no
  // .sql da própria migration. "Opção de entrega inválida…" 5x (2 da 20261168
  // + 3 recusas da retirada) e "Entrega local não disponível…" 3x (2 da
  // 20261168 + a da retirada): voltar ao corpo da 20261168 derruba as duas
  // contagens. Sabotagem provada em tests/migration_retirada_na_loja_test.ts.
  "20261169000000_a_retirada_na_loja_nasce_no_servidor.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        {
          texto: "IF p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN",
          vezes: 1,
        },
        {
          texto:
            "IF COALESCE('store-pickup' = ANY(COALESCE(v_store_config.enabled_shipping_methods, '{}'::text[])), false) = false THEN",
          vezes: 1,
        },
        {
          texto:
            "IF NULLIF(btrim(COALESCE(v_store_config.store_address, '')), '') IS NULL THEN",
          vezes: 1,
        },
        {
          texto:
            "ELSIF p_shipping_option_id = 'store-pickup' THEN\n        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\\D', '', 'g');\n        v_shipping_validated := 0;",
          vezes: 1,
        },
        {
          texto:
            "THEN jsonb_build_object('pickup_address', btrim(v_store_config.store_address))",
          vezes: 1,
        },
        {
          texto:
            "Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.",
          vezes: 5,
        },
        {
          texto: "Entrega local não disponível para o CEP informado.",
          vezes: 3,
        },
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        {
          texto: "IF p_shipping_option_id IS DISTINCT FROM 'store-pickup' THEN",
          vezes: 1,
        },
        {
          texto:
            "IF COALESCE('store-pickup' = ANY(COALESCE(v_store_config.enabled_shipping_methods, '{}'::text[])), false) = false THEN",
          vezes: 1,
        },
        {
          texto:
            "IF NULLIF(btrim(COALESCE(v_store_config.store_address, '')), '') IS NULL THEN",
          vezes: 1,
        },
        {
          texto:
            "ELSIF p_shipping_option_id = 'store-pickup' THEN\n        v_dest_cep := regexp_replace(COALESCE(p_destination_cep, ''), '\\D', '', 'g');\n        v_shipping_validated := 0;",
          vezes: 1,
        },
        {
          texto:
            "THEN jsonb_build_object('pickup_address', btrim(v_store_config.store_address))",
          vezes: 1,
        },
        {
          texto:
            "Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.",
          vezes: 5,
        },
        {
          texto: "Entrega local não disponível para o CEP informado.",
          vezes: 3,
        },
        // A reserva de 30 min do pagamento online (a única diferença da v24
        // para a v23) tem de sobreviver ao REPLACE.
        { texto: "'aguardando', now() + interval '30 minutes'", vezes: 1 },
      ],
    },
  ],
  // A cotação de frete confere a revisão (Emenda R3 do root, 23/09/2026,
  // pacote M da release 1.5.7 v2): no ramo único de cotação de
  // transportadora (o mesmo bloco que já casava opt->>'id' no cache — não
  // cobre 'local-delivery' nem 'store-pickup'), a RPC passa a exigir que a
  // revisão carimbada na opção bata com a revisão ATUAL da loja, quando a
  // linha 'store_shipping_credentials' provider='_revisao' existir. Sem
  // essa linha, o comportamento é IDÊNTICO ao de hoje — a checagem nem
  // roda. Os cinco marcadores, todos MEDIDOS contra o .sql da própria
  // migration (0 ocorrência no corpo anterior, 20261169000000):
  //   1. o SELECT que já buscava (opt->>'price')::numeric passa a trazer
  //      opt->>'revisaoCredenciais' na MESMA linha de cache, para a MESMA
  //      variável nova — sem isto a checagem nunca teria o valor da
  //      cotação para comparar.
  //   2. a leitura da linha '_revisao' (contígua: SELECT + FROM + WHERE) —
  //      sem isto a checagem nunca teria a revisão ATUAL para comparar.
  //   3. o bloco CONDIÇÃO+CONSEQUÊNCIA (o IF que compara as duas revisões
  //      seguido do RAISE): marcador contíguo, não solto, pelo mesmo motivo
  //      de outras entradas deste mapa (ex.: 20260729000002) — um RAISE
  //      "FRETE_COTACAO_DESATUALIZADA" solto continuaria "ok" mesmo se a
  //      condição virasse `IF false THEN` (a checagem nunca dispararia de
  //      verdade, e o marcador solto não perceberia).
  //   4 e 5. as duas variáveis novas do DECLARE (v_revisao_credenciais e
  //      v_revisao_atual, com o `text;` da declaração — não a prosa do
  //      comentário que as cita sem esse sufixo, medido: prosa e código não
  //      colidem). Sobrevivem sozinhas a pouco, mas custam nada e reforçam
  //      que a variável não foi renomeada nem removida por um REPLACE
  //      futuro.
  // Achado documentado (não é o que este mapa cobre, e não impede a
  // entrada): em v23 este ramo é código MORTO no estado atual — o bloco
  // 2-ter (20261168000000, anterior a esta) recusa toda opção de
  // transportadora antes de alcançar aqui. O marcador prova que o CÓDIGO
  // está lá, byte a byte, nas duas funções — não que o ramo é alcançável
  // (isso é coberto por tests/banco/o-frete-do-pedido-segue-a-regra-da-loja-viva.cjs,
  // RPC real, no rpc-ci.yml).
  "20261170000000_a_cotacao_de_frete_confere_a_revisao.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        "SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais'\n          INTO v_shipping_validated, v_revisao_credenciais",
        "SELECT credentials->>'revisao' INTO v_revisao_atual\n          FROM public.store_shipping_credentials\n         WHERE provider = '_revisao';",
        "IF v_revisao_atual IS NOT NULL\n           AND v_revisao_credenciais IS DISTINCT FROM v_revisao_atual THEN\n            RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'",
        "v_revisao_credenciais text;",
        "v_revisao_atual text;",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais'\n          INTO v_shipping_validated, v_revisao_credenciais",
        "SELECT credentials->>'revisao' INTO v_revisao_atual\n          FROM public.store_shipping_credentials\n         WHERE provider = '_revisao';",
        "IF v_revisao_atual IS NOT NULL\n           AND v_revisao_credenciais IS DISTINCT FROM v_revisao_atual THEN\n            RAISE EXCEPTION 'FRETE_COTACAO_DESATUALIZADA: a configuração de frete da loja mudou depois desta cotação. Calcule o frete novamente e refaça o pedido.'",
        "v_revisao_credenciais text;",
        "v_revisao_atual text;",
      ],
    },
  ],
  // O frete nacional ganha estratégia própria (T1/banco, estratégias de
  // frete local e nacional, 23/09/2026): 5 colunas novas em store_config
  // (contrato do plano), a regra LOCAL (sentinelas de free_shipping_min)
  // some do topo do bloco 4 e passa a valer só dentro de local-delivery, e
  // o ramo de transportadora ganha o portão de CEP nacional + o carimbo
  // estrategiaNacional conferido contra as 5 colunas atuais (ou, na
  // ausência do carimbo, contra o espelho legado). Cada marcador é
  // CONTÍGUO e mede CÓDIGO, nunca prosa solta — todos 0 ocorrência no corpo
  // anterior (20261170000000 / 20261167000000), medido contra o .sql desta
  // própria migration:
  //   1. as três variáveis novas do DECLARE (v_estrategia_nacional +
  //      v_espelho_strategy contíguas, v_subtotal_cotacao à parte — a
  //      terceira nasceu na EMENDA pós-revisão T1, 23/09, separada da dupla
  //      original por uma linha de comentário no meio).
  //   2. o cálculo do espelho legado (v_espelho_strategy), bloco CASE
  //      inteiro — sem ele a checagem do carimbo ausente não tem com que
  //      comparar.
  //   3. o portão de CEP nacional (conhecido e não local) + a mensagem.
  //   4. a checagem de CEP salvo × CEP do payload para endereço de conta.
  //   5. o atalho free-shipping-promo, sem cache.
  //   6. o SELECT do cache passa a trazer o carimbo estrategiaNacional E o
  //      subtotalCotacao (EMENDA) na MESMA linha do preço e da revisão de
  //      credenciais.
  //   7. a comparação completa do espelho legado (carimbo VERDADEIRAMENTE
  //      ausente — SQL NULL, chave nunca escrita).
  //   8. EMENDA (revisão T1): o ELSIF que separa carimbo presente-mas-não-
  //      objeto (json null, array, string) do carimbo ausente — sem isto um
  //      `estrategiaNacional: null` explícito caía no ramo do espelho.
  //   9. EMENDA (revisão T1): a comparação das 5 colunas envolta em
  //      COALESCE(...,false) — sem isto um carimbo incompleto (`{}` ou
  //      campo faltando) fazia `IF NOT (...)` virar `IF NULL` e nunca
  //      disparar o RAISE (bug fail-open apanhado na revisão).
  //   10. EMENDA (revisão T1): a checagem de subtotal velho — mesmo com as
  //       5 colunas batendo, acima_de_valor/desconto_na_mais_barata com
  //       mínimo > 0 exige subtotalCotacao do MESMO lado do mínimo que o
  //       subtotal atual.
  //   11. FRETE_COTACAO_DESATUALIZADA: 1 ocorrência pré-existente (checagem
  //       _revisao da 20261170000000, que PERMANECE) + 4 novas (ausente sem
  //       espelho, carimbo não-objeto, carimbo objeto divergente/incompleto,
  //       subtotal velho) = 5.
  //   12. a sentinela local-delivery MOVIDA para dentro do is_local_cep —
  //       prova que ela deixou de decidir para QUALQUER id (o defeito que
  //       esta migration fecha) e passou a decidir só dentro do ramo local.
  // upsert_store_config: as 5 colunas no INSERT (lista + VALUES com os
  // defaults do contrato) e o bloco inteiro dos 5 CASE do ON CONFLICT —
  // contíguo, prova que salvar frete local não apaga o nacional e
  // vice-versa (mesmo aceite das colunas de endereço/descrição).
  "20261171000000_o_frete_nacional_ganha_estrategia_propria.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        "v_estrategia_nacional jsonb;\n    v_espelho_strategy text;",
        "v_subtotal_cotacao numeric;",
        "v_espelho_strategy := CASE\n        WHEN v_free_shipping_min = 0.01 THEN 'sempre'\n        WHEN v_free_shipping_min < 0 THEN 'por_produto'\n        WHEN v_free_shipping_min > 0 THEN 'acima_de_valor'\n        ELSE 'desligado'\n    END;",
        {
          texto:
            "IF v_dest_cep = '' OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range), false) THEN\n            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'",
          vezes: 1,
        },
        "AND EXISTS (\n               SELECT 1 FROM public.user_addresses\n                WHERE id = p_address_id AND user_id = v_user_id\n                  AND regexp_replace(cep, '\\D', '', 'g') <> regexp_replace(p_address_data->>'cep', '\\D', '', 'g')\n           )",
        "IF p_shipping_option_id = 'free-shipping-promo' THEN\n            IF v_store_config.national_shipping_strategy = 'por_produto' AND v_has_free_shipping_item = true THEN\n                v_shipping_validated := 0;",
        "SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais', opt->'estrategiaNacional', (opt->>'subtotalCotacao')::numeric\n              INTO v_shipping_validated, v_revisao_credenciais, v_estrategia_nacional, v_subtotal_cotacao",
        "IF NOT (\n                    v_store_config.national_shipping_strategy = v_espelho_strategy\n                    AND (v_store_config.national_shipping_strategy <> 'acima_de_valor' OR v_store_config.national_shipping_min = v_free_shipping_min)\n                    AND (v_store_config.national_shipping_strategy = 'desligado' OR v_store_config.national_benefit_scope = 'todas')\n                    AND v_store_config.national_discount_type IS NULL\n                ) THEN",
        "ELSIF jsonb_typeof(v_estrategia_nacional) <> 'object' THEN",
        "IF NOT COALESCE(\n                    (v_estrategia_nacional->>'estrategia') = v_store_config.national_shipping_strategy\n                    AND (v_estrategia_nacional->>'minimo')::numeric = v_store_config.national_shipping_min\n                    AND (v_estrategia_nacional->>'tipoDesconto') IS NOT DISTINCT FROM v_store_config.national_discount_type\n                    AND (v_estrategia_nacional->>'valorDesconto')::numeric = v_store_config.national_discount_value\n                    AND (v_estrategia_nacional->>'alcance') = v_store_config.national_benefit_scope,\n                    false\n                ) THEN",
        "IF v_store_config.national_shipping_strategy IN ('acima_de_valor', 'desconto_na_mais_barata')\n                   AND v_store_config.national_shipping_min > 0\n                   AND (\n                       v_subtotal_cotacao IS NULL\n                       OR (v_calculated_subtotal >= v_store_config.national_shipping_min)\n                          IS DISTINCT FROM (v_subtotal_cotacao >= v_store_config.national_shipping_min)\n                   )\n                THEN",
        { texto: "FRETE_COTACAO_DESATUALIZADA", vezes: 5 },
        "IF public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range) THEN\n            IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)\n               OR v_free_shipping_min = 0.01\n               OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)\n            THEN\n                v_shipping_validated := 0;\n            ELSE\n                v_shipping_validated := COALESCE(v_store_config.local_delivery_fee, 0);\n            END IF;",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "v_estrategia_nacional jsonb;\n    v_espelho_strategy text;",
        "v_subtotal_cotacao numeric;",
        "v_espelho_strategy := CASE\n        WHEN v_free_shipping_min = 0.01 THEN 'sempre'\n        WHEN v_free_shipping_min < 0 THEN 'por_produto'\n        WHEN v_free_shipping_min > 0 THEN 'acima_de_valor'\n        ELSE 'desligado'\n    END;",
        {
          texto:
            "IF v_dest_cep = '' OR COALESCE(public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range), false) THEN\n            RAISE EXCEPTION 'Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.'",
          vezes: 1,
        },
        "AND EXISTS (\n               SELECT 1 FROM public.user_addresses\n                WHERE id = p_address_id AND user_id = v_user_id\n                  AND regexp_replace(cep, '\\D', '', 'g') <> regexp_replace(p_address_data->>'cep', '\\D', '', 'g')\n           )",
        "IF p_shipping_option_id = 'free-shipping-promo' THEN\n            IF v_store_config.national_shipping_strategy = 'por_produto' AND v_has_free_shipping_item = true THEN\n                v_shipping_validated := 0;",
        "SELECT (opt->>'price')::numeric, opt->>'revisaoCredenciais', opt->'estrategiaNacional', (opt->>'subtotalCotacao')::numeric\n              INTO v_shipping_validated, v_revisao_credenciais, v_estrategia_nacional, v_subtotal_cotacao",
        "IF NOT (\n                    v_store_config.national_shipping_strategy = v_espelho_strategy\n                    AND (v_store_config.national_shipping_strategy <> 'acima_de_valor' OR v_store_config.national_shipping_min = v_free_shipping_min)\n                    AND (v_store_config.national_shipping_strategy = 'desligado' OR v_store_config.national_benefit_scope = 'todas')\n                    AND v_store_config.national_discount_type IS NULL\n                ) THEN",
        "ELSIF jsonb_typeof(v_estrategia_nacional) <> 'object' THEN",
        "IF NOT COALESCE(\n                    (v_estrategia_nacional->>'estrategia') = v_store_config.national_shipping_strategy\n                    AND (v_estrategia_nacional->>'minimo')::numeric = v_store_config.national_shipping_min\n                    AND (v_estrategia_nacional->>'tipoDesconto') IS NOT DISTINCT FROM v_store_config.national_discount_type\n                    AND (v_estrategia_nacional->>'valorDesconto')::numeric = v_store_config.national_discount_value\n                    AND (v_estrategia_nacional->>'alcance') = v_store_config.national_benefit_scope,\n                    false\n                ) THEN",
        "IF v_store_config.national_shipping_strategy IN ('acima_de_valor', 'desconto_na_mais_barata')\n                   AND v_store_config.national_shipping_min > 0\n                   AND (\n                       v_subtotal_cotacao IS NULL\n                       OR (v_calculated_subtotal >= v_store_config.national_shipping_min)\n                          IS DISTINCT FROM (v_subtotal_cotacao >= v_store_config.national_shipping_min)\n                   )\n                THEN",
        { texto: "FRETE_COTACAO_DESATUALIZADA", vezes: 5 },
        "IF public.is_local_cep(v_store_config.origin_cep, v_dest_cep, v_store_config.local_cep_range) THEN\n            IF (v_free_shipping_min < 0 AND v_has_free_shipping_item = true)\n               OR v_free_shipping_min = 0.01\n               OR (v_free_shipping_min > 0 AND v_calculated_subtotal >= v_free_shipping_min)\n            THEN\n                v_shipping_validated := 0;\n            ELSE\n                v_shipping_validated := COALESCE(v_store_config.local_delivery_fee, 0);\n            END IF;",
      ],
    },
    {
      funcao: "upsert_store_config",
      esperado: [
        "national_shipping_strategy, national_shipping_min,\n    national_discount_type, national_discount_value, national_benefit_scope",
        "COALESCE(config_json->>'national_shipping_strategy', 'desligado'),\n    COALESCE((config_json->>'national_shipping_min')::numeric, 0),\n    config_json->>'national_discount_type',\n    COALESCE((config_json->>'national_discount_value')::numeric, 0),\n    COALESCE(config_json->>'national_benefit_scope', 'mais_barata')",
        "national_shipping_strategy = CASE WHEN config_json ? 'national_shipping_strategy'\n      THEN config_json->>'national_shipping_strategy'\n      ELSE store_config.national_shipping_strategy END,\n    national_shipping_min = CASE WHEN config_json ? 'national_shipping_min'\n      THEN (config_json->>'national_shipping_min')::numeric\n      ELSE store_config.national_shipping_min END,\n    national_discount_type = CASE WHEN config_json ? 'national_discount_type'\n      THEN config_json->>'national_discount_type'\n      ELSE store_config.national_discount_type END,\n    national_discount_value = CASE WHEN config_json ? 'national_discount_value'\n      THEN (config_json->>'national_discount_value')::numeric\n      ELSE store_config.national_discount_value END,\n    national_benefit_scope = CASE WHEN config_json ? 'national_benefit_scope'\n      THEN config_json->>'national_benefit_scope'\n      ELSE store_config.national_benefit_scope END,",
      ],
    },
  ],
  // O CPF do destinatário mora no pedido (checkout compacto + CPF,
  // 23/09/2026, REBASEADA sobre a 20261171000000 -- ver o cabeçalho da
  // migration). Ao contrário do rascunho anterior (que acrescentava
  // `p_customer_cpf` à assinatura), esta versão não muda ASSINATURA
  // nenhuma -- o CPF viaja dentro do jsonb `p_address_data` já existente,
  // então tanto v23 quanto v24 ganham CORPO novo (não só a v24) e os dois
  // entram aqui. A 20261171000000 (migration-base, logo acima) tem a
  // entrada própria dela, mantida intacta.
  "20261172000000_o_cpf_do_destinatario_mora_no_pedido.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        "v_address_data_sem_cpf jsonb := CASE\n        WHEN p_address_data IS NULL THEN NULL\n        WHEN jsonb_typeof(p_address_data) <> 'object' THEN p_address_data\n        WHEN (p_address_data - 'cpf') = '{}'::jsonb THEN NULL\n        ELSE (p_address_data - 'cpf')\n    END;",
        "'address', v_address_data_sem_cpf,",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "v_customer_cpf_digits text := NULLIF(regexp_replace(COALESCE(p_address_data->>'cpf', ''), '\\D', '', 'g'), '');",
        // A checagem mora FORA do 2-ter (não dentro do ELSE dele) — ver o
        // cabeçalho da 20261172000000, item (b), e o contrato da 20261171
        // ("não mexer... no 2-ter").
        "IF v_opcao NOT IN ('local-delivery', 'store-pickup') AND v_customer_cpf_digits IS NOT NULL THEN\n        IF length(v_customer_cpf_digits) <> 11",
        "SELECT array_agg(substr(v_customer_cpf_digits, gs, 1)::int ORDER BY gs)\n          INTO v_cpf_digitos\n          FROM generate_series(1, 11) AS gs;",
        "CASE WHEN v_opcao NOT IN ('local-delivery', 'store-pickup') AND v_customer_cpf_digits IS NOT NULL\n                THEN jsonb_build_object('cpf', v_customer_cpf_digits)",
        // Sem este, a v24 poderia gravar o p_address_data CRU (com o cpf
        // dentro do endereço) e a verificação passaria — revisão Opus 23/09.
        "'address', v_address_data_sem_cpf,",
      ],
    },
  ],
  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026, migration 20261174000000):
  // lojista liga/desliga pix/card/cash na entrega por loja; forma_de_
  // pagamento_aceita vira a fonte única do invariante, chamada logo no
  // começo de v23/v24 (B3: depois da idempotência, antes da posse do
  // endereço); upsert_store_config ganha o par v_has_.../v_... com o fix do
  // B1 (candidato do INSERT usa o valor ATUAL da linha, não um array fixo,
  // para a trigger BEFORE INSERT não recusar um salvamento não relacionado
  // numa loja que já vende só pelo app).
  "20261174000000_formas_de_pagamento_por_loja.sql": [
    {
      funcao: "create_marketplace_order_v23",
      esperado: [
        "IF NOT public.forma_de_pagamento_aceita(p_payment_method) THEN\n        RAISE EXCEPTION 'Esta forma de pagamento não está disponível nesta loja. Escolha outra.';",
      ],
    },
    {
      funcao: "create_marketplace_order_v24",
      esperado: [
        "IF NOT public.forma_de_pagamento_aceita(p_payment_method) THEN\n        RAISE EXCEPTION 'Esta forma de pagamento não está disponível nesta loja. Escolha outra.';",
      ],
    },
    {
      funcao: "upsert_store_config",
      esperado: [
        "v_has_formas_pagamento := config_json ? 'formas_pagamento_entrega'\n    AND config_json->'formas_pagamento_entrega' IS NOT NULL\n    AND jsonb_typeof(config_json->'formas_pagamento_entrega') = 'array';",
        "IF v_has_formas_pagamento THEN\n    SELECT COALESCE(array_agg(x), '{}'::text[]) INTO v_formas_pagamento\n    FROM jsonb_array_elements_text(config_json->'formas_pagamento_entrega') x;\n  ELSE\n    SELECT formas_pagamento_entrega INTO v_formas_pagamento\n      FROM public.store_config WHERE id = 1;\n    v_formas_pagamento := COALESCE(v_formas_pagamento, ARRAY['pix','card','cash']::text[]);\n  END IF;",
        "formas_pagamento_entrega = CASE WHEN v_has_formas_pagamento\n      THEN v_formas_pagamento\n      ELSE store_config.formas_pagamento_entrega END,",
      ],
    },
  ],
  // A DEVOLUÇÃO NASCE NO PEDIDO (26/09/2026, migration 20261175000000):
  // marcadores que somem se a regra for tirada — tipo decidido no servidor,
  // foto só da própria pasta, reembolso com trava de saldo e reestoque único.
  //
  // SEGUNDA REVISÃO (mesmo dia, rodada 2): quatro marcadores atualizados ou
  // novos, achados 1/2/3/4 — ver os comentários de cada achado no próprio
  // .sql. O marcador de v_disponivel do achado 3 SUBSTITUI o antigo (que
  // terminava em `- v_em_voo;` sem o `- v_ja_manual`); deixá-lo como estava
  // faria este mapa gritar "divergência" para sempre depois do REPLACE.
  "20261175000000_a_devolucao_nasce_no_pedido.sql": [
    {
      funcao: "solicitar_devolucao",
      esperado: [
        "OR split_part(v_foto, '/', 1) <> v_uid::text",
        "RAISE EXCEPTION 'Fora do prazo de arrependimento a loja aceita troca ou vale-troca.' USING ERRCODE = '22023';",
      ],
    },
    {
      funcao: "admin_devolucao_concluir",
      esperado: [
        "IF v_reestocar AND v_di.reestocado_em IS NULL THEN",
        // Achado 3: desconta o reembolso manual JÁ CONCLUÍDO de outra
        // devolução do mesmo pedido (marcador atualizado — o antigo parava
        // em `- v_em_voo;`).
        "v_disponivel := v_o.total - COALESCE(v_o.valor_estornado, 0) - v_em_voo - v_ja_manual;",
        // Achado 4: stock_returned_at só desliga o REESTOQUE do item — não
        // bloqueia mais a conclusão inteira (o bloqueio antigo virou
        // comentário; sem este marcador, a trava certa podia sumir de novo
        // e o mapa continuaria "ok" olhando só para o texto de cima).
        "AND v_condicao <> 'ausente'\n                   AND v_o.stock_returned_at IS NULL;",
      ],
    },
    {
      // Achado 2 (rodada 2): manual é TERMINAL, refund_id é obrigatório para
      // reemitir, e a reemissão pelo Mercado Pago revalida o pedido (status
      // + pagamento + 180 dias) igual à conclusão — sem isto, um reembolso
      // já resolvido por fora podia sair de novo pelo MP, ou um pedido morto
      // podia reemitir para sempre.
      funcao: "admin_devolucao_reemitir_reembolso",
      esperado: [
        "IF v_d.reembolso_manual THEN\n    RAISE EXCEPTION 'Esta devolução já foi resolvida manualmente (fora do app); não há reembolso para reemitir.'",
        "IF v_d.refund_id IS NULL THEN\n    RAISE EXCEPTION 'Esta devolução não tem um reembolso recusado para reemitir.' USING ERRCODE = '22023';",
        "IF NOT v_pago_pelo_app THEN\n    RAISE EXCEPTION 'Este pedido não é mais elegível para reembolso pelo Mercado Pago (prazo de 180 dias ou forma de pagamento). Reemita como manual (p_manual = true).'",
        // Achado 3: mesma trava de saldo descontando reembolso manual de
        // outra devolução do mesmo pedido.
        "v_disponivel := GREATEST(v_o.total - COALESCE(v_o.valor_estornado, 0) - v_em_voo - v_ja_manual, 0);",
      ],
    },
    {
      // Achado 1 (rodada 2): redefinição nascida em 20261164000000 — o balde
      // "Devolver agora" do painel precisa saber quanto já voltou por
      // devolução manual, ou dobra a cobrança visual do valor a estornar.
      funcao: "get_admin_orders_cancelados_recentes",
      esperado: [
        "'valor_devolvido_por_devolucao', c.valor_devolvido_por_devolucao",
        "COALESCE((SELECT sum(d.valor_reembolso) FROM public.devolucoes d\n                              WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual), 0)\n                     AS valor_devolvido_por_devolucao",
        // Achado A4 (rodada 3): o front também precisa do estorno CONFIRMADO
        // (ledger) para calcular o que falta — sem isto, um estorno parcial
        // já pago pelo MP não descontava do "Devolver agora".
        "'valor_estornado', c.valor_estornado",
      ],
    },
    {
      // Achado 3 (rodada 2): redefinição nascida em 2026110000000 — o
      // "Devolver dinheiro" clássico (pedido cancelado antes do envio) tinha
      // o MESMO buraco do achado 3 na conclusão: não descontava reembolso
      // manual já concluído do mesmo pedido.
      funcao: "solicitar_estorno",
      esperado: [
        "SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_ja_manual\n      FROM public.devolucoes d\n     WHERE d.order_id = p_order_id AND d.status = 'concluida' AND d.reembolso_manual;",
        "v_saldo := v_total - v_valor_estornado - v_em_curso - v_ja_manual;",
      ],
    },
    {
      // Achado A2 (rodada 3): redefinição nascida em 2026110000000 — o
      // estorno AUTOMÁTICO do cancelamento (pedido pago cancelado antes do
      // envio) abria order_refunds pelo v_total CHEIO, sem saber que uma
      // devolução deste mesmo pedido já tinha pago parte por fora (pedido
      // reativado e cancelado de novo). Mesmo desconto dos achados 1/3.
      funcao: "update_order_status_atomic",
      esperado: [
        "SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_ja_manual\n          FROM public.devolucoes d\n         WHERE d.order_id = p_order_id AND d.status = 'concluida' AND d.reembolso_manual;",
        "IF v_total - v_ja_manual > 0 THEN\n            INSERT INTO public.order_refunds (order_id, amount, motivo, solicitado_por)\n            VALUES (p_order_id, v_total - v_ja_manual, 'cancelamento antes do envio',",
      ],
    },
  ],
  // O CARTÃO ONLINE NASCE (26/09/2026, migration 20261176000000): a vaga só é
  // solta se a cobrança ainda for a gravada e o pedido seguir aguardando.
  "20261176000000_o_cartao_online_nasce.sql": [
    {
      funcao: "liberar_cobranca_do_pedido",
      esperado: [
        "AND gateway_payment_id = p_gateway_payment_id",
        {
          texto: "tentativas_de_pagamento = tentativas_de_pagamento + 1,",
          vezes: 2,
        },
      ],
    },
    {
      // Achado 1 (rodada 2): "Já devolvi" recusa quando não sobra mais nada a
      // devolver (uma devolução manual já tirou tudo, ou o próprio estorno já
      // saiu por aqui antes) — sem isto, o mesmo dinheiro saía duas vezes.
      funcao: "registrar_estorno_manual",
      esperado: [
        "SELECT COALESCE(sum(d.valor_reembolso), 0) INTO v_ja_manual\n          FROM public.devolucoes d\n         WHERE d.order_id = p_order_id AND d.status = 'concluida' AND d.reembolso_manual;",
        "IF v_total - v_valor_estornado - v_ja_manual <= 0 THEN\n            RAISE EXCEPTION 'Este pedido não tem mais nada a devolver: o valor já saiu por outro caminho (devolução ou estorno).'",
      ],
    },
    {
      // Achado 7 (rodada 2): o carimbo do achado F precisa cobrir TAMBÉM o
      // caminho direto de confirmar_pagamento('estornado'), não só
      // registrar_estorno_manual — sem isto, fin__movimentos cai de volta no
      // updated_at para esse caminho, o mesmo buraco do achado F por outra
      // porta.
      funcao: "marca_estorno_direto_do_pedido",
      esperado: [
        "NEW.estorno_manual_registrado_em := COALESCE(NEW.estorno_manual_registrado_em, now());",
      ],
    },
  ],
  // O FINANCEIRO DA LOJA NASCE (26/09/2026, migration 20261177000000): o
  // dinheiro sai das fontes (pedido pago/recebido) e o caixa fechado não se
  // reescreve.
  //
  // SEGUNDA REVISÃO (mesmo dia, rodada 2): achados 1 (dupla contagem de
  // devolução manual + estorno externo), 4/5 (CMV: só CANCELADO com estoque
  // de volta some, e o desconto de devolução parcial não pode repetir um
  // pedido já excluído por inteiro), 8 (gaveta só conta pedido com dinheiro
  // DE VERDADE recebido) e 13 (política de quebra x sobra na abertura, dona
  // decidiu por escrito).
  "20261177000000_o_financeiro_da_loja_nasce.sql": [
    {
      funcao: "fin__movimentos",
      esperado: [
        "AND o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')",
        // Achado 1: desconta o que uma devolução CONCLUÍDA com reembolso
        // manual do mesmo pedido já tirou da loja.
        "(v.total - COALESCE(v.valor_estornado, 0) - COALESCE(dm.valor, 0))::numeric,",
      ],
    },
    {
      funcao: "fin_lancamento_cancelar",
      esperado: ["WHERE s.id = v_l.caixa_sessao_id AND s.status = 'fechado'"],
    },
    {
      // Achados 1 e 8: a gaveta desconta a devolução manual concluída do
      // mesmo pedido, e só conta estorno externo de pedido que teve dinheiro
      // DE VERDADE na mão (pagamento_recebido_em IS NOT NULL).
      funcao: "fin__caixa_calculo",
      esperado: [
        "SELECT COALESCE(sum(o.total - COALESCE(o.valor_estornado, 0) - COALESCE(dm.valor, 0)), 0) INTO v_estornos_externos",
        "AND o.pagamento_recebido_em IS NOT NULL",
      ],
    },
    {
      // Achados 4 e 5: só CANCELADO com estoque de volta some do CMV (não
      // stock_returned_at sozinho — a política P1 reativa pedido de verdade
      // entregue com esse carimbo ainda ligado), e o desconto de devolução
      // parcial (cmv_volta) não pode repetir um pedido já excluído inteiro.
      funcao: "fin_dre",
      esperado: [
        "AND NOT (o2.status = 'cancelled' AND o2.stock_returned_at IS NOT NULL)),",
        "AND NOT (o3.status = 'cancelled' AND o3.stock_returned_at IS NOT NULL)),",
      ],
    },
    {
      // Achado 13 (política do dono, por escrito): falta na abertura CONTRA
      // o último fechamento é Quebra de caixa DE VERDADE (pesa na DRE);
      // sobra, ou falta na 1ª abertura (sem fechamento anterior para
      // comparar), é fora_dre — troco que já existia fora do fluxo da loja.
      // Achado A1 (rodada 3): a categoria decide com a MESMA base do
      // tipo/valor (v_valor contra v_saldo) — o marcador antigo comparava
      // contra v_referencia (que priorizava v_ultimo_contado), e um
      // movimento de caixa registrado com a sessão FECHADA fazia v_saldo
      // divergir do último contado, trocando sobra por falta.
      funcao: "fin_caixa_abrir",
      esperado: [
        "SELECT s.valor_contado INTO v_ultimo_contado",
        "WHEN v_valor > COALESCE(v_saldo, 0)\n        THEN 'f2000000-0000-4000-8000-000000000006'::uuid -- fora_dre: sobra/aporte",
        "WHEN v_ultimo_contado IS NOT NULL\n        THEN 'f2000000-0000-4000-8000-000000000031'::uuid -- Quebra de caixa (financeiro, na DRE)",
      ],
    },
  ],
  // O CRM E O INÍCIO LEEM A LOJA (26/09/2026, migration 20261178000000): só
  // venda com dinheiro reconhecido e pedido vivo entra no CRM.
  "20261178000000_o_crm_e_o_inicio_leem_a_loja.sql": [
    {
      funcao: "crm__vendas",
      esperado: ["AND o.status NOT IN ('cancelled', 'returned')"],
    },
  ],
  // O CLIENTE NÃO CANCELA COM CARTÃO VIVO (achado independente de risco,
  // dinheiro; 26/09/2026, migration 20261180000000): o cliente (nunca o
  // admin) não cancela um pedido 'aguardando' com cartão ainda em jogo
  // (cobrança gravada ou sentinela de verificação).
  "20261180000000_cliente_nao_cancela_com_cartao_vivo.sql": [
    {
      funcao: "update_order_status_atomic",
      esperado: [
        "SELECT status, user_id, cancelled_after_shipping, payment_status, paid_at, total,\n           metodo_online, gateway_payment_id\n      INTO v_old_status, v_user_id, v_cancelled_after_shipping, v_payment_status, v_paid_at, v_total,\n           v_metodo_online, v_gateway_payment_id",
        "IF v_payment_status = 'aguardando'\n           AND (\n                v_metodo_online IN ('credito', 'debito')\n                OR v_gateway_payment_id LIKE 'verificando:%'\n           )\n        THEN\n            RAISE EXCEPTION 'Este pedido tem uma cobrança no cartão em confirmação com o banco. Aguarde a confirmação ou fale com a loja antes de cancelar.';",
      ],
    },
  ],
  // O PEDIDO POR WHATSAPP FECHA PARA ANON (achado LGPD, alto — auditoria de
  // 26/09/2026, migration 20261181000000). O REVOKE de get_orders_by_whatsapp_v3
  // não muda corpo de função nenhuma (só ACL, fora do que este mapa confere) —
  // só get_orders_by_otp_v1 entra aqui, pelo CORPO NOVO que tira `cpf` de
  // `customer_data` (raiz e dentro de `address`, quando `address` é objeto).
  // RODADA 2 (revisão de risco): três marcadores novos — achado 4 (customer_data
  // escalar sai intocado, sem explodir "cannot delete from scalar") e achado 5
  // ({} depois do strip vira JSON null, não {}, para o mapper do front cair no
  // endereço do JOIN em vez de um objeto vazio truthy).
  "20261181000000_pedido_por_whatsapp_fecha_para_anon.sql": [
    {
      funcao: "get_orders_by_otp_v1",
      esperado: [
        "WHEN jsonb_typeof(o.customer_data) <> 'object' THEN o.customer_data",
        "WHEN jsonb_typeof(o.customer_data -> 'address') = 'object' THEN",
        "WHEN ((o.customer_data -> 'address') - 'cpf') = '{}'::jsonb THEN NULL",
        "ELSE (o.customer_data -> 'address') - 'cpf'",
        "                        ELSE\n                            o.customer_data - 'cpf'\n                    END",
      ],
    },
  ],
  // CANCELAR_DEVOLUCAO BARRA A COMPRA EM VOO (achado A1 da revisão de risco
  // pré-publicação de 26/09/2026 sobre a etiqueta reversa do Melhor Envio).
  // RODADA 2 (achados R1/R2/N3, scratchpad rev79/): o guard só barra id REAL
  // (a fase de reserva não pode travar o cliente para sempre — Sandbox do
  // Melhor Envio nunca gera o código da reversa) e a RPC nova dá à loja uma
  // saída para um vínculo preso sem código.
  // RODADA 3 (achados R5/N-a): a RPC nova também recusa soltar um vínculo com
  // pagamento CONFIRMADO no Melhor Envio (marcador gravado pela edge — achado
  // R5, dinheiro) e a nota distingue reserva de vínculo real (achado N-a).
  // RODADA 4 (achados 1/3/4, scratchpad rev79/ataque3.cjs): a assinatura
  // ganha `p_conferi_no_melhor_envio`, o gate também exige `auth.uid() IS NOT
  // NULL` (achado 3 — is_admin() sozinho aceita service_role/postgres sem
  // sessão) e o guard do marcador troca LIKE por strpos (achado 4), além de
  // um segundo guard para o marcador de pagamento INDETERMINADO (achado 1c).
  // RODADA 5 (achados 1/3, scratchpad rev79/ataque4.cjs): o guard do marcador
  // INDETERMINADO vira "negar por padrão" — QUALQUER id real exige
  // `p_conferi_no_melhor_envio`, com ou sem marcador — e a âncora do
  // indeterminado muda de texto (neutro, achado 3).
  "20261179000000_cancelar_devolucao_barra_compra_em_voo.sql": [
    {
      funcao: "cancelar_devolucao",
      esperado: [
        "IF v_d.me_reverse_id IS NOT NULL AND v_d.me_reverse_id NOT LIKE 'reservando:%' AND v_d.codigo_postagem IS NULL THEN",
        "PERFORM public.devolucao__registrar_evento(\n      p_id, 'cancelada', 'cancelada', 'sistema',",
        "(envio reverso ' || COALESCE(v_d.me_reverse_id, 'sem id registrado') ||",
      ],
    },
    {
      funcao: "admin_devolucao_liberar_vinculo_reverso",
      esperado: [
        "IF NOT public.is_admin() OR auth.uid() IS NULL THEN",
        "IF v_d.codigo_postagem IS NOT NULL THEN",
        "IF EXISTS (SELECT 1 FROM public.devolucao_eventos WHERE devolucao_id = p_id AND ator = 'sistema' AND strpos(nota, 'confirmou o pagamento do envio reverso ' || v_d.me_reverse_id || ';') > 0) THEN",
        // Achado 1 (rodada 5, "negar por padrão"): substitui o guard antigo,
        // que só recusava com o marcador indeterminado presente.
        // Achado 2 (rodada 6a, G8): `IS NOT TRUE` — `NOT p_conferi_no_melhor_envio`
        // deixava um NULL explícito passar batido (NOT NULL é NULL, não TRUE).
        "IF v_d.me_reverse_id NOT LIKE 'reservando:%' AND p_conferi_no_melhor_envio IS NOT TRUE THEN",
        "strpos(nota, 'Pagamento do envio reverso ' || v_d.me_reverse_id || ' em verificação;')",
        "UPDATE public.devolucoes SET me_reverse_id = NULL WHERE id = p_id;",
        "WHEN v_d.me_reverse_id LIKE 'reservando:%' THEN",
      ],
    },
  ],
  // O CRM VÊ TODO MUNDO (pedido do dono, 27/09/2026, migration
  // 20261183000000): "Todos os clientes" passa a listar quem pagou (RFM
  // intocado), quem pediu e não pagou e quem se cadastrou e nunca comprou.
  "20261183000000_o_crm_ve_todo_mundo.sql": [
    {
      funcao: "crm__nunca_comprou",
      esperado: [
        "WHERE COALESCE(p.role, 'customer') = 'customer'",
        "AND NOT EXISTS (\n       SELECT 1 FROM public.marketplace_orders o\n        WHERE o.user_id = p.id AND o.created_at <= p_ate\n     )",
      ],
    },
    {
      funcao: "crm_clientes",
      esperado: [
        "'pediu_nao_pagou'::text AS segmento",
        "'nunca_comprou'::text AS segmento",
        "UNION ALL SELECT * FROM nao_pagos",
        "UNION ALL SELECT * FROM nunca",
      ],
    },
    {
      funcao: "crm_visao",
      esperado: [
        "SELECT 'pediu_nao_pagou', count(*), COALESCE(sum(valor_em_aberto), 0) FROM nao_pagos",
        "SELECT 'nunca_comprou', count(*), 0 FROM nunca",
      ],
    },
  ],
  // O CARTÃO EM ANÁLISE SEGURA A EXPIRAÇÃO (dinheiro; 02/10/2026, migration
  // 20261186000000): a varredura não cancela pedido cujo cartão o banco ainda
  // pode aprovar (sentinela `verificando:` ou vaga de crédito/débito) enquanto
  // o pedido estiver dentro da janela de 24 h da reconciliação.
  "20261186000000_cartao_em_analise_segura_a_expiracao.sql": [
    {
      funcao: "expirar_pedidos_vencidos",
      esperado: [
        // As guardas que a 20260901000000 já tinha têm de sobreviver ao
        // REPLACE: sem elas a varredura alcançaria pedido pago ou cancelado.
        "WHERE payment_status = 'aguardando'",
        "AND status = 'pending'",
        // O predicado novo, amarrado como UM bloco (do teto de 24 h ao
        // SKIP LOCKED): se alguém tirar o COALESCE, trocar a lista do IN ou
        // soltar o OR, esta string contígua deixa de casar. Sem o COALESCE,
        // `NOT (NULL)` é NULL e o pedido sem `metodo_online` some da varredura.
        "AND (\n                expires_at <= now() - interval '24 hours'\n                OR NOT COALESCE(\n                     gateway_payment_id LIKE 'verificando:%'\n                     OR (\n                          gateway_payment_id IS NOT NULL\n                          AND metodo_online IN ('credito', 'debito')\n                        ),\n                     false\n                   )\n              )\n        FOR UPDATE SKIP LOCKED",
        // O laço que devolve o estoque e grava expirado/cancelled continua o
        // mesmo (a única mudança é QUAIS pedidos entram nele).
        `PERFORM public.devolver_estoque(v_pedido.id);

        UPDATE public.marketplace_orders
           SET payment_status = 'expirado',`,
      ],
    },
  ],
  // "JÁ ESTORNEI" FECHA A CORRIDA COM O CRON (dinheiro; 02/10/2026, migration
  // 20261189000000): o registro manual trava as linhas vivas do ledger antes
  // do pedido e leva a linha `solicitado` a `recusado` — as marcas do cron e
  // da edge (UPDATE condicional por status) passam a achar 0 linhas e o
  // estorno não é POSTADO em cima da devolução feita por fora.
  "20261189000000_ja_estornei_fecha_a_corrida_com_o_cron.sql": [
    {
      funcao: "registrar_estorno_manual",
      esperado: [
        // A pré-trava das linhas vivas (ordem linha -> pedido, a mesma de
        // concluir_estorno): sem ela a marca do cron não espera o clique.
        "FOR UPDATE OF viva;",
        // A linha que ninguém pediu ao MP ainda sai da fila: sem isto a marca
        // condicional do cron ainda casa e o POST sai com a leitura velha.
        "ultimo_erro = 'A loja registrou a devolução feita fora do app'",
      ],
    },
  ],
  // A RECONCILIAÇÃO ALCANÇA O CARTÃO TARDIO (dinheiro; 02/10/2026, migration
  // 20261190000000): janela de 14 dias SÓ para o cartão possivelmente vivo
  // (D2), rodízio pela tabela de visitas (D3) e a cobrança terminal no MP
  // fora da fila — mais o carimbo que a edge chama no fim de cada ciclo.
  "20261190000000_a_reconciliacao_alcanca_o_cartao_tardio.sql": [
    {
      funcao: "pagamentos_a_reconciliar",
      esperado: [
        // Sem a janela longa o cartão aprovado dias depois some da fila (D2).
        "o.expires_at > now() - interval '14 days'",
        // Sem a marca POR COBRANÇA, ou a terminal fica sendo consultada por
        // 14 dias, ou (pior) uma cobrança NOVA na vaga fica escondida.
        "AND (v.cobranca_terminal IS NULL OR v.cobranca_terminal <> o.gateway_payment_id)",
        // Sem o rodízio o LIMIT 100 volta a matar o candidato velho (D3).
        "ORDER BY (o.status = 'pending') DESC, v.visitado_em ASC NULLS FIRST, o.expires_at DESC",
      ],
    },
    {
      funcao: "marcar_visitas_da_reconciliacao",
      esperado: [
        // O carimbo do rodízio, ordenado (dois ciclos sobrepostos sem deadlock).
        "ON CONFLICT (order_id) DO UPDATE SET visitado_em = EXCLUDED.visitado_em;",
      ],
    },
  ],
  // O AVISO DE COBRANÇA DUPLICADA SAI UMA VEZ, E QUEM CHEGA JUNTO ESPERA O
  // RESULTADO DA OUTRA ENTREGA (aviso de dinheiro ao admin; 02/10/2026,
  // migration 20261191000000; a entrega não é garantida — os limites estão no
  // cabeçalho da migration): a reserva com
  // prazo que o webhook chama antes do push "Cobrança de cartão duplicada?",
  // e o confirmar/liberar que ele chama depois.
  "20261191000000_aviso_de_cobranca_duplicada_sai_uma_vez.sql": [
    {
      funcao: "reservar_aviso_ao_lojista",
      esperado: [
        // Sem o prazo, ou a reserva morta nunca mais avisa (aviso perdido),
        // ou duas entregas avisam juntas; sem `enviado = false`, o aviso
        // entregue volta a cada 2 minutos.
        "WHERE a.enviado = false",
        "AND a.reservado_em < now() - interval '2 minutes';",
        // Os três estados (rodada 3): quem não pegou a vaga sabe se espera
        // ('em_envio') ou se o aviso já saiu ('enviado').
        "RETURN 'reservado';",
        "RETURN 'em_envio';",
      ],
    },
    {
      funcao: "confirmar_aviso_ao_lojista",
      esperado: ["SET enviado = true"],
    },
    {
      funcao: "liberar_aviso_ao_lojista",
      esperado: [
        // Nunca apaga aviso já entregue.
        "AND enviado = false;",
      ],
    },
  ],
};

function lerDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const arquivo of [".env.local", ".env"]) {
    const caminho = path.join(PROJECT_ROOT, arquivo);
    if (!fs.existsSync(caminho)) continue;
    const linha = fs
      .readFileSync(caminho, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("DATABASE_URL="));
    if (linha) return linha.slice("DATABASE_URL=".length).replace(/^"|"$/g, "");
  }
  throw new Error(
    "DATABASE_URL não encontrada (nem no ambiente, nem em .env.local, nem em .env).",
  );
}

/** Descobre quais funções a migration redefine, para conseguir salvar o rollback. */
function funcoesAlteradas(sql) {
  const nomes = new Set();
  const re = /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.(\w+)/gi;
  let m;
  while ((m = re.exec(sql))) nomes.add(m[1]);
  return [...nomes];
}

/**
 * Monta o texto do arquivo de rollback a partir do que já foi lido do banco.
 *
 * `restauracoes` é uma lista de `{ funcao, defs }` — `defs` vazio quer dizer
 * que a função ainda não existe no banco, então não há definição a restaurar.
 *
 * POR QUE O CABEÇALHO É CONDICIONAL: até 06/08/2026 ele afirmava, sempre,
 * "para desfazer, rode este arquivo inteiro no SQL Editor". Isso só é verdade
 * quando a migration redefine função, porque `funcoesAlteradas()` é a única
 * coisa que este script sabe ler. Naquele dia dois rollbacks saíram sem uma
 * única instrução — um deles referente a uma migration que já tinha cancelado
 * 13 pedidos e creditado 33 unidades de estoque — e mesmo assim mandavam
 * rodar o arquivo para desfazer. Quem lê esse arquivo lê durante um incidente,
 * com backup de até 24 h de idade e sem PITR neste projeto: um "rodei e não
 * aconteceu nada" vira "então já estava desfeito".
 *
 * Devolve `{ conteudo, instrucoes }`, onde `instrucoes` é o número de
 * definições de função efetivamente gravadas — 0 significa arquivo inerte.
 */
function montarRollback(arquivos, restauracoes) {
  const corpo = [];
  let instrucoes = 0;
  for (const { funcao, defs } of restauracoes) {
    if (defs.length === 0) {
      corpo.push(`-- ${funcao}: não existe hoje no banco (será criada).`, "");
      continue;
    }
    corpo.push(`-- ${funcao}`, ...defs.map((d) => `${d};`), "");
    instrucoes += defs.length;
  }

  // `restauracoes` mistura dois casos que o cabeçalho não pode tratar como
  // iguais: função que já existia (dá para restaurar a definição anterior) e
  // função que a migration está CRIANDO (não existe definição anterior — o
  // único jeito de desfazer é DROP FUNCTION, que este script não gera).
  const restauradas = restauracoes.filter((r) => r.defs.length > 0);
  const criadas = restauracoes.filter((r) => r.defs.length === 0);
  const nomesCriadas = criadas.map((r) => r.funcao).join(", ");

  const cabecalho = [
    `-- Rollback gerado automaticamente antes de aplicar: ${arquivos.join(", ")}`,
    "--",
  ];

  if (restauracoes.length === 0) {
    // Nenhum CREATE OR REPLACE FUNCTION em nenhuma migration: só aqui "não
    // redefine função" é verdade.
    cabecalho.push(
      "-- ATENÇÃO: ESTE ROLLBACK NÃO CONTÉM NENHUM COMANDO EXECUTÁVEL.",
      "-- Rodar este arquivo NÃO DESFAZ NADA.",
      "--",
      "-- Esta migration não redefine função, e o db-apply só sabe restaurar",
      "-- definição de função (CREATE OR REPLACE FUNCTION public.<nome>).",
      "-- Desfazer o resto dela — coisas como ADD COLUMN, CREATE INDEX,",
      "-- constraint, UPDATE/INSERT/DELETE — é MANUAL, e o ponto de partida",
      "-- é ler a própria migration em supabase/migrations/.",
    );
  } else if (restauradas.length === 0) {
    // Toca função, mas todas novas: nada a restaurar, arquivo continua
    // inerte — mas por um motivo diferente do caso acima, e o cabeçalho tem
    // de nomear a criação em vez de negá-la.
    cabecalho.push(
      "-- ATENÇÃO: ESTE ROLLBACK NÃO CONTÉM NENHUM COMANDO EXECUTÁVEL.",
      "-- Rodar este arquivo NÃO DESFAZ NADA.",
      "--",
      "-- Esta migration CRIA função nova — a função ainda não existia no",
      `-- banco, então não há definição anterior para restaurar: ${nomesCriadas}.`,
      "-- Desfazê-la(s) é DROP FUNCTION public.<nome>, manual (este script não",
      "-- gera esse comando). O resto da migration — coisas como ADD COLUMN,",
      "-- CREATE INDEX, constraint, UPDATE/INSERT/DELETE — também é MANUAL;",
      "-- o ponto de partida é ler a própria migration em",
      "-- supabase/migrations/.",
    );
  } else {
    // Restaura ao menos uma função que já existia.
    cabecalho.push(
      "-- ESCOPO: este arquivo restaura APENAS a definição anterior das funções",
      "-- listadas abaixo. É o único tipo de rollback que o db-apply sabe gerar.",
      "-- O resto da migration NÃO está aqui: coisas como ADD COLUMN, CREATE",
      "-- INDEX, constraint e UPDATE/INSERT/DELETE continuam aplicados e são",
      "-- manuais.",
      "--",
      "-- Para restaurar as funções, rode este arquivo no SQL Editor. Isso não",
      "-- desfaz a migration inteira.",
    );
    if (criadas.length > 0) {
      // Caso misto: a mesma migration restaura uma função e cria outra.
      // Rodar o arquivo some com a impressão de "desfiz tudo", mas a função
      // nova continua viva no banco.
      cabecalho.push(
        "--",
        "-- Esta migration também CRIA função nova, que não existia no banco:",
        `-- ${nomesCriadas}. Restaurar as funções acima NÃO remove as novas.`,
        "-- Desfazê-la(s) é DROP FUNCTION public.<nome>, manual (este script",
        "-- não gera esse comando).",
      );
    }
  }
  cabecalho.push("");

  return {
    conteudo: [...cabecalho, ...corpo].join("\n"),
    instrucoes,
    // Devolvido para o `main()` reaproveitar em vez de derivar de novo. A
    // mensagem do terminal e o cabeçalho do arquivo TÊM de concordar sobre o
    // que é "função criada" — duas derivações independentes divergiriam em
    // silêncio no dia em que a definição mudar, e o assunto deste script é
    // justamente arquivo e terminal contarem a mesma história.
    nomesCriadas,
  };
}

/**
 * Resume o resultado da verificação pós-aplicação em UM de três estados —
 * nunca dois. O booleano `tudoOk` que existia antes só sabia representar
 * "verifiquei e passou" / "verifiquei e falhou", e "não verifiquei nada"
 * caía dentro do primeiro por padrão: foi assim que, em 20/08/2026, duas
 * migrations sem entrada em VERIFICACOES saíram como "Tudo aplicado e
 * verificado".
 *
 * `resultados` é uma lista de `{ base, funcao?, situacao, motivo? }` — um
 * resultado por CHECAGEM (uma função dentro de uma migration), não por
 * arquivo; `funcao` só existe quando o resultado veio de uma checagem
 * registrada em VERIFICACOES. `situacao` deveria estar em
 * `"verificada" | "pulada" | "falhou"`, mas QUALQUER outro valor (typo,
 * ausência, string inventada) é tratado como "pulada" antes de mais nada —
 * desconhecido nunca é sucesso, nem por acidente de digitação. Precedência:
 * qualquer "falhou" vence tudo (e ainda assim lista as "pulada" da mesma
 * rodada, para elas não desaparecerem do veredito); senão, qualquer
 * "pulada" vence "verificada"; lista vazia é tratada como "pulada".
 *
 * O código de saída tem TRÊS valores de propósito (0 / 1 / 2), não dois. Um
 * chamador que só testar `!= 0` continua falhando fechado do mesmo jeito
 * que falhava antes; quem quiser distinguir "não verificado" de "falhou",
 * consegue.
 */
function resumirVerificacao(resultados, caminhoRollback) {
  // Desconhecido nunca é sucesso, nem em silêncio: qualquer `situacao` fora
  // do vocabulário conhecido (typo, ausência, valor inventado) é tratada
  // como "pulada", com um motivo próprio que cita o valor recebido. Sem
  // isto, o `filter` por igualdade de string dos três estados conhecidos
  // não casa nada, os três `filter` abaixo saem vazios, e o `return` final
  // — que assume "nada falhou, nada foi pulado, então passou" — devolve
  // VERIFICADO. É o defeito de 20/08/2026 outra vez, dentro da própria
  // função escrita para matá-lo.
  const ESTADOS_CONHECIDOS = new Set(["verificada", "pulada", "falhou"]);
  const normalizados = resultados.map((r) => {
    if (ESTADOS_CONHECIDOS.has(r.situacao)) return r;
    return {
      ...r,
      situacao: "pulada",
      motivo: `situação desconhecida: ${JSON.stringify(r.situacao)}`,
    };
  });

  const falharam = normalizados.filter((r) => r.situacao === "falhou");
  const puladas = normalizados.filter((r) => r.situacao === "pulada");
  const verificadas = normalizados.filter((r) => r.situacao === "verificada");

  // Identifica um resultado na mensagem. `funcao` só existe quando o
  // resultado veio de uma checagem de fato registrada (uma função dentro da
  // migration) — o pseudo-resultado de "sem entrada em VERIFICACOES" não
  // tem `funcao`, e por isso cai só no nome do arquivo.
  const rotulo = (r) => (r.funcao ? `${r.base} (${r.funcao})` : r.base);

  const avisoCommit = [
    "   O COMMIT do passo 2 já aconteceu — esta verificação roda DEPOIS dele, então",
    "   o que foi aplicado já está gravado no banco independente do resultado",
    '   acima; não há "não aplicar" a partir daqui.',
    `   Ponto de partida para desfazer: ${caminhoRollback}, salvo no passo 1 — leia`,
    "   acima o que ele cobre e o que continua manual.",
  ].join("\n");

  if (falharam.length > 0) {
    const lista = falharam.map(rotulo).join(", ");
    // As puladas da MESMA rodada não podem desaparecer daqui: são elas que,
    // se a mensagem só falar de FALHOU, ficam sem verificação para sempre
    // depois que alguém conserta só o que apareceu e roda de novo sozinho.
    const listaPuladas =
      puladas.length > 0
        ? `\n   Verificações puladas nesta mesma rodada (também sem confirmação): ${puladas
            .map(rotulo)
            .join(", ")}\n`
        : "";
    return {
      estado: "FALHOU",
      codigoSaida: 1,
      mensagem: `\nATENÇÃO: algum marcador esperado não conferiu — ausente, de menos ou de\nmais. Confira antes de confiar.\n   Verificações com marcador DIVERGENTE: ${lista}\n${listaPuladas}${avisoCommit}`,
    };
  }

  if (puladas.length > 0 || resultados.length === 0) {
    const listaPuladas = puladas
      .map((r) => `${rotulo(r)} (${r.motivo ?? "sem motivo registrado"})`)
      .join("\n     ");
    const resumoVerificadas =
      verificadas.length > 0
        ? `   ${verificadas.length} de ${normalizados.length} verificação(ões) foram conferidas e passaram; as demais NÃO.\n`
        : "";
    // N2: esta explicação só faz sentido quando o motivo de fato é "não
    // havia entrada nenhuma em VERIFICACOES" — ALTER TABLE, policy e grant
    // são a razão real disso. Quando o motivo é "a entrada registrada não
    // confere nenhum marcador" (esperado vazio ou só espaços), a migration
    // TEM entrada e provavelmente NÃO é DDL de tabela; imprimir esta frase
    // ali sugere uma causa que não é a que aconteceu.
    const explicacaoAlterTable = puladas.some(
      (r) => r.motivo === "nenhuma verificação registrada",
    )
      ? [
          "   O db-apply só sabe conferir marcador dentro de corpo de função",
          "   (pg_get_functiondef) — ALTER TABLE, policy, grant e REVOKE saem sempre",
          "   assim e precisam de conferência à mão.",
          "",
        ].join("\n")
      : "";
    return {
      estado: "PULADA",
      codigoSaida: 2,
      mensagem: `\nATENÇÃO: aplicado, mas NÃO VERIFICADO — isto não quer dizer que passou,\nquer dizer que ninguém conferiu.\n${resumoVerificadas}   Verificações puladas:\n     ${
        listaPuladas || "(nenhuma verificação informada)"
      }\n${explicacaoAlterTable}${avisoCommit}`,
    };
  }

  // Só chega aqui quando, depois da normalização acima, nenhum resultado é
  // "falhou" nem "pulada" e a lista não está vazia — ou seja, TODOS são
  // "verificada". VERIFICADO nunca é o caminho padrão: ele só sai de prova
  // positiva de cada um dos `normalizados.length` itens.
  return {
    estado: "VERIFICADO",
    codigoSaida: 0,
    mensagem: `\nTudo aplicado e verificado. (O COMMIT do passo 2 já aconteceu antes desta\nchecagem.) ${verificadas.length} de ${normalizados.length} verificações conferidas.`,
  };
}

/**
 * Decide a `situacao` de UMA checagem (uma função dentro de uma migration,
 * ou o pseudo-caso "a migration não tem entrada nenhuma em VERIFICACOES") a
 * partir do que o laço de `main()` observou ao rodar os marcadores.
 *
 * Extraída para ter teste direto: antes desta função existir, só
 * `resumirVerificacao()` era testada, e o laço que DECIDE a situação — a
 * metade do defeito de 20/08/2026 — não tinha nenhum teste em cima.
 *
 * `temRegistro`: a migration tinha entrada em VERIFICACOES?
 * `algumMarcadorAvaliado`: dentro dessa entrada, algum marcador chegou a
 *   ser comparado (ou seja, `esperado` não estava vazio)?
 * `algumMarcadorAusente`: algum dos marcadores comparados não apareceu
 *   NENHUMA vez na definição que ficou no banco?
 * `algumMarcadorDivergente`: algum dos marcadores comparados apareceu, mas
 *   um número de vezes diferente do declarado — de menos (parte do trecho
 *   sumiu no REPLACE) ou de mais (a função mudou de um jeito que ninguém
 *   previu)? Sinal PRÓPRIO, e não `algumMarcadorAusente` reaproveitado:
 *   "achou 3 onde esperava 2" não é ausência, e misturar os dois faria a
 *   palavra "ausente" mentir sobre a causa na hora de diagnosticar. Tem
 *   padrão `false` para que as chamadas anteriores a 20/08/2026 — e os
 *   testes delas — continuem significando exatamente o que significavam.
 *
 * Precedência: sem registro vence tudo (nem há o que avaliar); sem nenhum
 * marcador avaliado é pulada por outro motivo (entrada existe, mas não
 * confere nada); só com marcador avaliado é que falhou/verificada fazem
 * sentido.
 */
function classificarChecagem({
  temRegistro,
  algumMarcadorAvaliado,
  algumMarcadorAusente,
  algumMarcadorDivergente = false,
}) {
  if (!temRegistro) {
    return { situacao: "pulada", motivo: "nenhuma verificação registrada" };
  }
  if (!algumMarcadorAvaliado) {
    return {
      situacao: "pulada",
      motivo: "a entrada registrada não confere nenhum marcador",
    };
  }
  if (algumMarcadorAusente || algumMarcadorDivergente) {
    return { situacao: "falhou" };
  }
  return { situacao: "verificada" };
}

/**
 * O rótulo de cada situação, na largura da coluna que o terminal imprime.
 * Sem um rótulo por situação, uma situação nova sairia como "undefined"
 * justamente na coluna que decide se o operador confia no que acabou de ser
 * comitado.
 */
const ROTULO_DA_SITUACAO = new Map([
  ["ok", "ok     "],
  ["ausente", "AUSENTE"],
  ["sumiu", "SUMIU  "],
  ["a_mais", "A MAIS "],
]);

/**
 * As duas formas de marcador aceitas no mapa VERIFICACOES, normalizadas em
 * `{ texto, vezes }`:
 *   - `"texto"`             → tem de aparecer EXATAMENTE 1 vez;
 *   - `{ texto, vezes: N }` → tem de aparecer EXATAMENTE N vezes.
 *
 * Assume marcador já validado por `marcadorBemFormado()`. Quem valida é a
 * guarda de `montarTarefasDeVerificacao()`, e não esta função, para que
 * entrada torta no mapa vire "pulada" — nunca um crash DEPOIS do COMMIT do
 * passo 2, cujo código de saída 1 quer dizer o contrário ("nada foi
 * comitado").
 */
function normalizarMarcador(bruto) {
  const marcador = typeof bruto === "string" ? { texto: bruto } : bruto;
  return { texto: marcador.texto, vezes: marcador.vezes ?? 1 };
}

/**
 * A forma que um marcador PRECISA ter para ser conferível: uma string, ou um
 * objeto `{ texto }` com `vezes` opcional. `vezes` fora de "inteiro a partir
 * de 1" é erro de digitação no mapa — e marcador que não prova nada é pior
 * que marcador nenhum, porque ele imprime "ok".
 */
function marcadorBemFormado(bruto) {
  if (typeof bruto === "string") return true;
  if (typeof bruto !== "object" || bruto === null || Array.isArray(bruto)) {
    return false;
  }
  if (typeof bruto.texto !== "string") return false;
  if (bruto.vezes === undefined) return true;
  return Number.isInteger(bruto.vezes) && bruto.vezes >= 1;
}

/** Ocorrências NÃO sobrepostas de `texto` em `corpo`. */
function contarOcorrencias(corpo, texto) {
  let total = 0;
  let de = corpo.indexOf(texto);
  while (de !== -1) {
    total += 1;
    de = corpo.indexOf(texto, de + texto.length);
  }
  return total;
}

function situacaoDe(achou, vezes) {
  // `vezes` menor que 1 nunca e' "ok", nem quando `achou` bate com ele.
  // Sem esta linha, conferirMarcador({ texto: "NAO EXISTE", vezes: 0 })
  // devolvia ok=true — zero ocorrencias "conferindo" com zero esperadas, ou
  // seja, prova nenhuma passando por prova. Hoje os dois chamadores filtram
  // marcador malformado antes (marcadorBemFormado/checagemBemFormada), mas
  // conferirMarcador e' exportado: quem chamar direto nao herda aquela
  // guarda, e uma funcao publica tem de carregar a propria.
  if (!Number.isInteger(vezes) || vezes < 1) return "malformado";
  if (achou === vezes) return "ok";
  if (achou === 0) return "ausente";
  return achou < vezes ? "sumiu" : "a_mais";
}

/**
 * Confere UM marcador contra o corpo que ficou no banco — por CONTAGEM
 * EXATA, nos dois sentidos.
 *
 * Até 20/08/2026 a comparação era `def.includes(marcador)`: bastava o texto
 * existir em QUALQUER ponto da função. Se o trecho que interessa fosse
 * apagado no CREATE OR REPLACE e o mesmo texto sobrevivesse noutro ponto,
 * saía "ok" e o veredito final saía VERIFICADO — depois do COMMIT, num
 * projeto sem PITR. Medido contra o banco de desenvolvimento naquele dia: 9
 * marcadores deste mapa casavam mais de uma vez, em 12 pontos.
 *
 * Achar de MENOS quer dizer que parte do trecho sumiu no REPLACE; achar de
 * MAIS quer dizer que a função mudou de um jeito que ninguém previu. As duas
 * coisas pedem olho humano antes de confiar, então as duas reprovam.
 */
function conferirMarcador(def, bruto) {
  const { texto, vezes } = normalizarMarcador(bruto);
  // Normaliza \r\n -> \n dos dois lados antes de contar. O repo nao tem
  // .gitattributes e core.autocrlf converte as migrations para CRLF no
  // working tree a cada checkout/clone/stash; sem isso, um marcador que
  // cruza uma quebra de linha (ex.: "ELSE\n            UPDATE ...") deixa
  // de casar contra um corpo em CRLF e a verificacao grita AUSENTE para
  // uma migration que esta correta — DEPOIS do COMMIT ja ter acontecido.
  const corpo = typeof def === "string" ? def.replace(/\r\n/g, "\n") : "";
  const achou = contarOcorrencias(corpo, texto.replace(/\r\n/g, "\n"));
  const situacao = situacaoDe(achou, vezes);
  return { texto, esperado: vezes, achou, situacao, ok: situacao === "ok" };
}

/**
 * Avalia UMA checagem completa — decide a situação, monta os textos das
 * linhas a imprimir e diz se a função estava ausente do schema. Recebe a
 * definição crua vinda do banco (`def`: string, ou `undefined` quando a
 * função não existe) e o objeto de checagem (`checagem`: `{ funcao,
 * esperado }`, ou `undefined` quando a migration não tem entrada nenhuma em
 * VERIFICACOES).
 *
 * Extraída para fechar a SEGUNDA metade do defeito de 20/08/2026. A rodada
 * anterior extraiu classificarChecagem() (a decisão pura a partir de três
 * booleanos), mas main() continuava computando esses booleanos — e no ramo
 * "sem entrada em VERIFICACOES" continuava passando LITERAIS escritos à mão
 * (`temRegistro: false, ...`) direto para classificarChecagem(), sem
 * nenhuma linha de teste exercitando esse caminho de verdade: mutar esses
 * literais para `true` deixava a suíte inteira verde. Agora quem decide
 * `temRegistro`/`algumMarcadorAvaliado`/`algumMarcadorAusente` é esta
 * função, a partir dos dados reais (`def`, `checagem`) — e ela é testada
 * direto com `avaliarChecagem(undefined, undefined)` reproduzindo o caso
 * literal de 20/08.
 *
 * `linhas` já vem como texto pronto para `console.log`, na ordem em que
 * devem aparecer: assim main() só imprime, nunca decide o que formatar.
 *
 * N1: um marcador vazio ou só espaço em branco NÃO conta como avaliado — na
 * comparação por presença, `"".includes("")` era sempre `true`, e sem esta
 * guarda `esperado: [""]` saía "ok" sem comparar nada; na comparação por
 * contagem, procurar texto vazio não tem resposta com sentido. Nos dois
 * casos a resposta certa é a mesma: a checagem sai "pulada" (ninguém
 * conferiu) em vez de "verificada".
 */
function avaliarChecagem(def, checagem) {
  if (checagem === undefined) {
    const { situacao, motivo } = classificarChecagem({
      temRegistro: false,
      algumMarcadorAvaliado: false,
      algumMarcadorAusente: false,
    });
    return {
      situacao,
      motivo,
      linhas: [],
      funcaoAusente: false,
      funcao: undefined,
    };
  }

  const funcaoAusente = def === undefined;
  const linhas = [];
  if (funcaoAusente) {
    // A2: o veredito abaixo (provavelmente AUSENTE em todo marcador) já fica
    // certo sozinho, mas o RÓTULO "AUSENTE" mente sobre a causa — faz
    // parecer que existe um corpo de função divergente para comparar,
    // quando na verdade a função simplesmente não existe no schema (pode
    // ser um no-op da migration, ou uma função com nome errado no mapa).
    linhas.push(
      `  (${checagem.funcao} não existe no schema — os marcadores abaixo saem AUSENTE por isso, não por divergência de corpo)`,
    );
  }

  let algumMarcadorAvaliado = false;
  let algumMarcadorAusente = false;
  let algumMarcadorDivergente = false;
  for (const marcadorBruto of checagem.esperado) {
    const { texto, vezes } = normalizarMarcador(marcadorBruto);
    if (texto.trim() === "") continue; // N1: vazio/espaço não é marcador.
    algumMarcadorAvaliado = true;
    const resultado = conferirMarcador(def, marcadorBruto);
    // Contagem errada NÃO é ausência: "achou 3 onde esperava 2" é a função
    // ter mudado de forma imprevista, e "achou 1 onde esperava 2" é metade
    // do trecho ter sumido no REPLACE. Os dois reprovam, por sinais
    // diferentes — ver classificarChecagem().
    if (resultado.situacao === "ausente") algumMarcadorAusente = true;
    else if (!resultado.ok) algumMarcadorDivergente = true;
    // A contagem vai na linha: "AUSENTE" sozinho não distingue "sumiu tudo"
    // de "sobrou uma cópia", e quem lê está decidindo DEPOIS do COMMIT.
    const contagem = resultado.ok
      ? `${resultado.achou}x`
      : `achou ${resultado.achou}x, o mapa declara ${vezes}x`;
    const rotulo = `${checagem.funcao}: ${texto.slice(0, 64)}`;
    linhas.push(
      `  ${ROTULO_DA_SITUACAO.get(resultado.situacao)}  (${contagem})  ${rotulo}`,
    );
  }

  const { situacao, motivo } = classificarChecagem({
    temRegistro: true,
    algumMarcadorAvaliado,
    algumMarcadorAusente,
    algumMarcadorDivergente,
  });
  return { situacao, motivo, linhas, funcaoAusente, funcao: checagem.funcao };
}

/**
 * Monta a lista de tarefas de verificação a partir dos arquivos aplicados e
 * do mapa VERIFICACOES — uma tarefa por CHECAGEM (uma função dentro de uma
 * migration), ou uma tarefa "vazia" (`checagem: undefined`) quando o
 * arquivo não tem entrada nenhuma no mapa. `linhasAntes` carrega a mensagem
 * de "sem verificação registrada" quando for o caso.
 *
 * Extraída para que main() não precise de um `if` para decidir quantas
 * checagens existem por arquivo, nem montar essa mensagem na hora: só
 * percorrer o que esta função já decidiu.
 */
/**
 * A forma que uma checagem PRECISA ter para ser conferível: uma função com
 * nome e uma lista de marcadores bem formados (string, ou `{ texto, vezes }`
 * — ver `marcadorBemFormado()`). Qualquer outra coisa é entrada malformada no
 * mapa — que vira "pulada", nunca sucesso e nunca crash.
 */
function checagemBemFormada(checagem) {
  return (
    typeof checagem === "object" &&
    checagem !== null &&
    !Array.isArray(checagem) &&
    typeof checagem.funcao === "string" &&
    checagem.funcao !== "" &&
    Array.isArray(checagem.esperado) &&
    // As DUAS formas de marcador passam aqui. Exigir `typeof m === "string"`
    // faria todo marcador com contagem (`{ texto, vezes }`) ser lido como
    // lixo: a checagem viraria "pulada" e o mapa deixaria de ser conferido
    // EM SILÊNCIO — pior desfecho possível, porque "pulada" não grita tanto
    // quanto "falhou" e a migration já está comitada.
    checagem.esperado.every((m) => marcadorBemFormado(m))
  );
}

function montarTarefasDeVerificacao(arquivos, verificacoes) {
  const tarefas = [];
  for (const nome of arquivos) {
    const base = path.basename(nome);
    const registro = verificacoes[base];
    // Qualquer coisa falsy (undefined, null, "", 0, false) e tambem a LISTA
    // VAZIA caem aqui, em "pulada". Os dois caminhos ja custaram caro:
    // trocar isto por `registro === undefined` fez `null` estourar TypeError
    // DEPOIS do COMMIT, e `[]` fazia o arquivo sumir do veredito inteiro —
    // nao virava tarefa, nao virava resultado, e o script imprimia "Tudo
    // aplicado e verificado" contando so' os outros. Entrada malformada no
    // mapa e' desconhecido, nunca sucesso e nunca crash.
    if (!registro || (Array.isArray(registro) && registro.length === 0)) {
      tarefas.push({
        base,
        checagem: undefined,
        linhasAntes: [`  ${base}: sem verificação registrada, pulando.`],
      });
      continue;
    }
    // Um arquivo pode redefinir mais de uma função (ex.: a mesma migration
    // reaplicada task a task) — registro vira lista nesse caso. Cada
    // checagem vira uma tarefa PRÓPRIA, não um flag agregado por arquivo: um
    // flag agregado deixaria uma segunda função sem `esperado` preenchido
    // passar escondida atrás da primeira, que conferiu normalmente.
    const checagens = Array.isArray(registro) ? registro : [registro];
    for (const checagem of checagens) {
      // A guarda acima cobre o RECIPIENTE; esta cobre o CONTEÚDO, e as duas
      // precisam existir. `{ funcao: "f" }` sem `esperado` — o "depois eu
      // preencho" — chegava em avaliarChecagem e estourava
      // `checagem.esperado is not iterable` DEPOIS do COMMIT do passo 2. E o
      // crash saía pelo main().catch com código 1, que é o MESMO código do
      // passo 2, onde ele quer dizer "Nada foi comitado desta migration":
      // quem lesse a tela concluiria que nada foi gravado, e tudo tinha sido.
      if (!checagemBemFormada(checagem)) {
        tarefas.push({
          base,
          checagem: undefined,
          linhasAntes: [
            `  ${base}: entrada malformada no mapa VERIFICACOES, tratada como sem verificação.`,
            `           Esperado { funcao: "nome", esperado: [...] }, onde cada item e' o texto`,
            "           do marcador (vale exatamente 1 ocorrencia) ou { texto, vezes } com",
            `           "vezes" inteiro >= 1 — corrija o mapa.`,
          ],
        });
        continue;
      }
      tarefas.push({ base, checagem, linhasAntes: [] });
    }
  }
  return tarefas;
}

/** Busca a definição atual de uma checagem no banco — `undefined` quando não há checagem (arquivo sem entrada em VERIFICACOES). */
async function buscarDef(client, checagem) {
  if (checagem === undefined) return undefined;
  const [def] = await definicaoAtual(client, checagem.funcao);
  const { sucessora } = checagem;
  // Quando o lote já instalou a casca da 5700, os marcadores da 5600
  // vivem na rotina delegada. Não usa a sucessora se a casca não a chama.
  if (sucessora && def?.includes(sucessora.delegacao)) {
    const [defSucessora] = await definicaoAtual(client, sucessora.funcao);
    return defSucessora;
  }
  return def;
}

async function definicaoAtual(client, nomeFuncao) {
  const { rows } = await client.query(
    `SELECT pg_get_functiondef(p.oid) AS def
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = $1`,
    [nomeFuncao],
  );
  return rows.map((r) => r.def);
}

// Refs das duas lojas em que a faixa histórica nunca se reaplica: a CAF
// (IKCOUS publicada) e a Savy. Não são segredo (aparecem no host do banco).
const REFS_FAIXA_HISTORICA = ["cafkrminfnokvgjqtkle", "gnjsrucsmjkajijrakzr"];
const FAIXA_HISTORICA = /^(rollback-manual-)?2026116[0-6][0-9]{6}_/;

/** A conexão é de uma das lojas conhecidas? O ref aparece no host direto
 * (`db.<ref>.supabase.co`) ou no usuário do pooler (`postgres.<ref>`). */
function conexaoDeLojaConhecida(conexao) {
  const texto = String(conexao || "");
  return REFS_FAIXA_HISTORICA.some(
    (ref) =>
      texto.includes(`db.${ref}.supabase.co`) ||
      texto.includes(`postgres.${ref}`),
  );
}

/**
 * FAIXA HISTÓRICA — a mesma recusa do aplicar-migrations.yml: as migrations
 * 20261160..20261166 (e os rollback-manual delas) já estão vivas nas lojas
 * conhecidas e reaplicá-las é regressivo e destrutivo. Roda ANTES de conectar
 * e a flag --permitir-reaplicar NÃO a libera. Lojas novas e de teste seguem
 * livres. A mensagem nunca traz a conexão nem o ref.
 */
function recusarFaixaHistorica(conexao, arquivos) {
  if (!conexaoDeLojaConhecida(conexao)) return;
  for (const arquivo of arquivos) {
    const base = path.basename(arquivo);
    if (FAIXA_HISTORICA.test(base)) {
      throw new Error(
        `RECUSADO (loja conhecida, faixa histórica 20261160..20261166: nunca se reaplica nem se desfaz; --permitir-reaplicar não libera): ${base}`,
      );
    }
  }
}

/**
 * A versão que o INSERT no ledger grava para este arquivo: o que vem antes do
 * primeiro "_" do nome. Só aceita dígitos; qualquer outra coisa é null.
 */
function versaoDaMigration(nome) {
  const m = /^([0-9]+)_/.exec(path.basename(nome || ""));
  return m ? m[1] : null;
}

/**
 * GUARDA DO LEDGER (23/10/2026) — a mesma do aplicar-migrations.yml (commit
 * 1b7e734a). Reaplicar por engano uma migration ANTIGA troca em silêncio a função
 * que uma mais nova recriou, e o INSERT do ledger faz ON CONFLICT DO NOTHING:
 * o run terminava "verde". Por isso, ANTES de gerar rollback ou aplicar qualquer
 * coisa, uma consulta SÓ DE LEITURA confere quais versões da lista já constam em
 * supabase_migrations.schema_migrations.
 *
 *   - alguma já registrada, sem permitirReaplicar: lança RECUSADO (nada é
 *     aplicado, nem as outras da lista);
 *   - com permitirReaplicar (flag --permitir-reaplicar): segue, avisando em voz
 *     alta quais versões serão reaplicadas;
 *   - a mesma versão repetida na lista: recusada (o segundo apply seria uma
 *     reaplicação), salvo com permitirReaplicar;
 *   - consulta que falha, ou resposta que não se entende: lança SEMPRE, mesmo
 *     com permitirReaplicar — "não consegui ver o ledger" não é "ledger vazio".
 *
 * Devolve os nomes (da lista) cuja versão já estava registrada.
 */
async function guardaDoLedger(client, arquivos, opcoes = {}) {
  const permitirReaplicar = opcoes.permitirReaplicar === true;
  if (arquivos.length === 0) return [];

  const itens = arquivos.map((arquivo) => {
    const versao = versaoDaMigration(arquivo);
    if (versao === null) {
      throw new Error(
        `FALHOU a conferência do ledger: ${arquivo} não tem versão numérica antes do primeiro "_". Nada foi aplicado.`,
      );
    }
    return { arquivo, versao };
  });
  const versoes = itens.map((item) => item.versao);

  if (!permitirReaplicar) {
    const vistas = new Set();
    for (const item of itens) {
      if (vistas.has(item.versao)) {
        throw new Error(
          `RECUSADO (versão repetida na lista: o segundo apply seria uma reaplicação; se for de propósito, use --permitir-reaplicar): ${item.arquivo}`,
        );
      }
      vistas.add(item.versao);
    }
  }

  let resposta;
  try {
    resposta = await client.query(
      "SELECT version FROM supabase_migrations.schema_migrations WHERE version = ANY($1::text[])",
      [versoes],
    );
  } catch (erro) {
    throw new Error(
      `FALHOU a conferência do ledger (${String(erro?.message).slice(0, 300)}). Sem ver o ledger não há como saber se a versão já foi aplicada: nada foi aplicado e o script não segue.`,
    );
  }
  const linhas = resposta?.rows;
  if (!Array.isArray(linhas)) {
    throw new Error(
      "FALHOU a conferência do ledger: a resposta não é uma lista de linhas. Nada foi aplicado e o script não segue.",
    );
  }
  const achadas = new Set();
  for (const l of linhas) {
    if (!l || typeof l !== "object" || typeof l.version !== "string") {
      throw new Error(
        "FALHOU a conferência do ledger: linha sem version em texto. Nada foi aplicado e o script não segue.",
      );
    }
    achadas.add(l.version);
  }

  const quais = itens
    .filter((item) => achadas.has(item.versao))
    .map((item) => item.arquivo);
  if (quais.length > 0) {
    if (!permitirReaplicar) {
      throw new Error(
        `RECUSADO (versão já aplicada neste banco; reaplicar pode desfazer correção mais nova): ${quais.join(", ")}. Nada foi aplicado. Para reaplicar DE PROPÓSITO, rode de novo com --permitir-reaplicar.`,
      );
    }
    console.warn(
      `REAPLICAÇÃO DELIBERADA (--permitir-reaplicar): já estão no ledger deste banco e serão aplicadas de novo: ${quais.join(", ")}`,
    );
  }
  return quais;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const permitirReaplicar = args.includes("--permitir-reaplicar");
  const arquivos = args.filter((a) => !a.startsWith("--"));

  if (arquivos.length === 0) {
    console.error("Informe ao menos um arquivo de migration.\n");
    console.error("  node scripts/db-apply.cjs <arquivo.sql> [outro.sql ...]");
    process.exit(1);
  }

  for (const nome of arquivos) {
    const caminho = path.join(MIGRATIONS_DIR, path.basename(nome));
    if (!fs.existsSync(caminho)) {
      console.error(`Migration não encontrada: ${caminho}`);
      process.exit(1);
    }
  }

  // Antes de conectar: a flag não libera a faixa histórica nas lojas conhecidas.
  recusarFaixaHistorica(lerDatabaseUrl(), arquivos);

  const Client = carregarClient();
  const client = new Client({
    connectionString: lerDatabaseUrl(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const host = new URL(lerDatabaseUrl()).hostname;
  console.log(`Conectado em ${host}`);
  console.log(`Migrations a aplicar: ${arquivos.length}\n`);

  // 0. Guarda do ledger (só leitura): antes de gerar rollback ou aplicar.
  try {
    await guardaDoLedger(client, arquivos, { permitirReaplicar });
  } catch (erro) {
    await client.end().catch(() => {});
    throw erro;
  }

  // 1. Rollback das definições atuais.
  const restauracoes = [];
  for (const nome of arquivos) {
    const sql = fs.readFileSync(
      path.join(MIGRATIONS_DIR, path.basename(nome)),
      "utf8",
    );
    for (const fn of funcoesAlteradas(sql)) {
      restauracoes.push({ funcao: fn, defs: await definicaoAtual(client, fn) });
    }
  }
  const { conteudo, instrucoes, nomesCriadas } = montarRollback(
    arquivos,
    restauracoes,
  );
  const arquivoRollback = path.join(
    PROJECT_ROOT,
    `rollback-${arquivos[0].replace(/\.sql$/, "")}.sql`,
  );
  fs.writeFileSync(arquivoRollback, conteudo);
  const caminhoRollback = path.relative(PROJECT_ROOT, arquivoRollback);
  // Mesma distinção do cabeçalho do arquivo, aqui no terminal: quem aplica a
  // migration costuma ler só esta linha e nunca abrir o arquivo. O
  // `nomesCriadas` vem de `montarRollback` de propósito — ver o comentário lá.
  const temCriadas = nomesCriadas !== "";
  if (instrucoes === 0 && !temCriadas) {
    console.warn(
      `ATENÇÃO: o rollback gerado NÃO CONTÉM NENHUM COMANDO — rodá-lo não desfaz nada.
   Arquivo:  ${caminhoRollback}
   Motivo:   nenhuma destas migrations redefine função existente, e o db-apply
             só sabe restaurar definição de função. Desfazer o resto delas
             (ADD COLUMN, CREATE INDEX, constraint, UPDATE/INSERT/DELETE, entre
             outras coisas) é MANUAL. Escreva o desfazer À MÃO ANTES de seguir.\n`,
    );
  } else if (instrucoes === 0) {
    // Toca função, mas todas novas: nada a restaurar, e "não redefine
    // função" seria falso — foi exatamente essa frase que o achado da
    // revisão pegou.
    console.warn(
      `ATENÇÃO: o rollback gerado NÃO CONTÉM NENHUM COMANDO — rodá-lo não desfaz nada.
   Arquivo:  ${caminhoRollback}
   Motivo:   esta(s) migration(ões) CRIA(M) função nova, que ainda não existia
             no banco: ${nomesCriadas}. Não há definição anterior para
             restaurar. Desfazê-la(s) é DROP FUNCTION manual (este script não
             gera esse comando). Escreva o desfazer À MÃO ANTES de seguir.\n`,
    );
  } else if (!temCriadas) {
    console.log(
      `Rollback salvo em: ${caminhoRollback} (${instrucoes} definição(ões) de função; o resto da migration é manual)\n`,
    );
  } else {
    // Caso misto: restaura uma função e cria outra na mesma migration.
    console.log(
      `Rollback salvo em: ${caminhoRollback} (${instrucoes} definição(ões) de função; o resto da migration é manual)
   ATENÇÃO: esta(s) migration(ões) também CRIA(M) função nova (${nomesCriadas}) —
   restaurar as funções acima NÃO remove as novas. DROP FUNCTION é manual.\n`,
    );
  }

  if (dryRun) {
    console.log("--dry-run: nada foi aplicado.");
    await client.end();
    return;
  }

  // 2. Aplica cada uma em transação própria.
  for (const nome of arquivos) {
    const base = path.basename(nome);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, base), "utf8");
    const versao = base.split("_")[0];
    const rotulo = base.replace(/^\d+_/, "").replace(/\.sql$/, "");

    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        `INSERT INTO supabase_migrations.schema_migrations (version, name)
         VALUES ($1, $2) ON CONFLICT (version) DO NOTHING`,
        [versao, rotulo],
      );
      await client.query("COMMIT");
      console.log(`  aplicada  ${base}`);
    } catch (erro) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`  FALHOU    ${base}\n            ${erro.message}`);
      console.error("\nNada foi comitado desta migration. Parando aqui.");
      await client.end();
      process.exit(1);
    }
  }

  // 3. Verificação pós-aplicação. Cada migration termina classificada em UM
  // de três estados — nunca "verificada por padrão" — e é resumirVerificacao()
  // quem decide o veredito final a partir dessa lista (ver o comentário dela).
  //
  // Esta seção não decide mais nada: montarTarefasDeVerificacao() já separou
  // o que precisa ser checado, buscarDef() só busca, avaliarChecagem() é
  // quem classifica cada checagem — aqui só sobra laço, chamada, print e
  // push. Se voltar a aparecer decisao aqui, o lugar dela e' dentro de uma
  // das funcoes puras acima — foi assim que este defeito sobreviveu a duas
  // correcoes: a fronteira andava em vez de fechar.
  console.log("\nVerificação:");
  const resultados = [];
  for (const tarefa of montarTarefasDeVerificacao(arquivos, VERIFICACOES)) {
    for (const linha of tarefa.linhasAntes) console.log(linha);
    const def = await buscarDef(client, tarefa.checagem);
    const avaliacao = avaliarChecagem(def, tarefa.checagem);
    for (const linha of avaliacao.linhas) console.log(linha);
    resultados.push({
      base: tarefa.base,
      funcao: avaliacao.funcao,
      situacao: avaliacao.situacao,
      motivo: avaliacao.motivo,
    });
  }

  await client.end();
  const { mensagem, codigoSaida } = resumirVerificacao(
    resultados,
    caminhoRollback,
  );
  console.log(mensagem);
  process.exit(codigoSaida);
}

if (require.main === module) {
  main().catch((erro) => {
    console.error("Erro:", erro.message);
    process.exit(1);
  });
}

// Exportado para tests/db_apply_rollback_test.ts (funcoesAlteradas,
// montarRollback), tests/db_apply_resumo_verificacao_test.ts
// (resumirVerificacao, classificarChecagem) e
// tests/db_apply_avaliar_checagem_test.ts (avaliarChecagem,
// montarTarefasDeVerificacao). O guarda acima existe por causa disso: sem
// ele, importar o módulo dispararia a aplicação das migrations.
module.exports = {
  recusarFaixaHistorica,
  conexaoDeLojaConhecida,
  guardaDoLedger,
  versaoDaMigration,
  funcoesAlteradas,
  montarRollback,
  resumirVerificacao,
  classificarChecagem,
  avaliarChecagem,
  buscarDef,
  montarTarefasDeVerificacao,
  conferirMarcador,
  checagemBemFormada,
  ROTULO_DA_SITUACAO,
  VERIFICACOES,
};
