"use strict";
/* eslint-disable security/detect-object-injection --
 * Toda chave indexada aqui vem de constante do próprio teste (QUEM, GUARDADAS,
 * FUNCOES_NOVAS, POLITICAS_ANTES, HASH_ANTERIOR) ou do catálogo do Postgres
 * efêmero; nunca de entrada de rede nem de payload de terceiro. */

/**
 * PROVA VIVA da migration 20261197000000_dinheiro_exige_admin_atual.sql
 * contra o Postgres EFÊMERO com as migrations aplicadas do zero (rpc-ci).
 *
 * O DEFEITO: `public.is_admin()` aceita o papel admin escrito no JWT
 * (`request.jwt.claims -> app_metadata.role`) ANTES de olhar o papel ATUAL
 * em `auth.users`. Um admin rebaixado continua, enquanto o JWT antigo valer
 * (até ~1 h), mexendo em dinheiro. A migration cria `public.is_admin_atual()`
 * e a acrescenta como guarda ADICIONAL (is_admin() continua) nas RPCs que
 * movem dinheiro/estoque.
 *
 * Para CADA RPC guardada:
 *   (1) admin REBAIXADO com o JWT ainda dizendo admin -> a MESMA recusa de
 *       quem não é admin (42501; em registrar_pagamento_recebido, P0001
 *       'Não autorizado: ...', a que ela sempre usou), e nada muda (md5 de
 *       pedidos, order_refunds, devoluções, itens, eventos, estoque e
 *       histórico de recebimento antes/depois). Dois caminhos de
 *       rebaixamento: pela tabela `profiles` (o gatilho
 *       tr_sync_profile_role_to_auth leva a auth.users) e direto em
 *       `auth.users.raw_app_meta_data` (painel do Supabase).
 *   (2) cliente logado -> a mesma recusa; anon -> permission denied (sem
 *       EXECUTE).
 *   (3) CONTROLE: o MESMO chamado do rebaixado contra o corpo SEM a guarda
 *       (tirada do pg_get_functiondef vivo, dentro de transação desfeita)
 *       PASSA e escreve — é a guarda, e não outra coisa, que recusa.
 *   (4) admin atual -> passa; service_role sem login -> passa (contrato de
 *       automação de confiança), exceto admin_devolucao_liberar_vinculo_reverso,
 *       que JÁ exigia login (20261179000000) e continua recusando.
 * E da migration em si:
 *   (5) is_admin_atual(): SECURITY DEFINER, STABLE, search_path fixo, sem
 *       EXECUTE para PUBLIC/anon/authenticated; a semântica caso a caso.
 *   (6) rollback-manual: os corpos voltam ao md5 de antes, ACL/SECURITY
 *       DEFINER/search_path iguais, is_admin_atual some; reaplicar a
 *       migration depois do rollback e reaplicá-la por cima dela mesma
 *       devolvem o mesmo estado; preflight recusa corpo vivo divergente.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/admin-atual-viva.cjs
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");
const {
  desfazerCancelarRetiradaProntaNaTransacao,
} = require("./cancelar-retirada-pronta-posterior.cjs");
const { desfazerSucessorasDa99 } = require("./sucessoras-da-99.cjs");
const {
  desfazerReembolsoEmDuvidaNaTransacao,
} = require("./reembolso-em-duvida-posterior.cjs");
const {
  DESFAZER_RECEBIMENTO,
  desfazerDesfazerRecebimentoNaTransacao,
} = require("./desfazer-recebimento-posterior.cjs");
const { MOTOTAXI } = require("./mototaxi-posterior.cjs");
const { PERFIS_ADMIN_ATUAL } = require("./admin-atual-perfis-posterior.cjs");
const {
  EX_ADMIN_DEMAIS_TABELAS,
} = require("./ex-admin-demais-tabelas-posterior.cjs");
const {
  EX_ADMIN_RESTO_DO_PAINEL,
} = require("./ex-admin-resto-do-painel-posterior.cjs");
const { DEFINIR_CARGO } = require("./definir-cargo-posterior.cjs");
const { LIMITES_DE_ABUSO } = require("./limites-de-abuso-posterior.cjs");
const { AS_VISITAS } = require("./as-visitas-da-loja-posterior.cjs");
const {
  REPETIR_A_DEVOLUCAO,
} = require("./repetir-a-devolucao-que-falhou-posterior.cjs");
const { CADASTRO_FISCAL } = require("./o-cadastro-fiscal-posterior.cjs");
const { FORNECEDORES } = require("./os-fornecedores-posterior.cjs");
const {
  A_LOJA_GRANDE,
} = require("./a-loja-grande-nao-trava-o-balcao-posterior.cjs");
const {
  FOTOS_DA_LOJA,
} = require("./o-admin-copia-e-apaga-as-fotos-posterior.cjs");
const {
  PAUSA_DE_VENDAS,
} = require("./a-loja-pausa-o-pedido-novo-posterior.cjs");
const {
  DEVOLUCAO_COM_CHAVE,
} = require("./a-devolucao-com-a-mesma-chave-posterior.cjs");
const { A_ORDEM_DOS_BANNERS } = require("./a-ordem-dos-banners-posterior.cjs");
const {
  A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA,
} = require("./a-resposta-nao-apaga-a-mais-nova-posterior.cjs");
const {
  DEVOLUCAO_COM_ESTADO_VISTO,
} = require("./a-devolucao-confere-o-que-a-pessoa-viu-posterior.cjs");
const {
  ORIGEM_DA_DEVOLUCAO,
  desfazerOrigemDaDevolucaoNaTransacao,
} = require("./origem-da-devolucao-posterior.cjs");
const {
  DESISTENCIA_POR_CONTATO,
} = require("./desistencia-por-contato-posterior.cjs");
const {
  DESISTENCIA_VISIVEL,
} = require("./desistencia-visivel-no-painel-posterior.cjs");
const {
  PRECO_HISTORICO,
} = require("./o-preco-do-produto-deixa-historico-posterior.cjs");
const {
  desfazerBuscaDoPainelNaTransacao,
} = require("./busca-do-painel-por-codigo-posterior.cjs");
const {
  desfazerBalcaoDizInativoNaTransacao,
} = require("./o-balcao-diz-inativo-posterior.cjs");

const NOME_MIGRATION = "20261197000000_dinheiro_exige_admin_atual.sql";
const CAMINHO_MIGRATION = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
  NOME_MIGRATION,
);
const CAMINHO_ROLLBACK = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
  `rollback-manual-${NOME_MIGRATION}`,
);

// md5(replace(prosrc, E'\r', '')) dos corpos ANTES desta migration (medidos
// no banco nascido das migrations até a 20261194000000) — o rollback tem de
// voltar exatamente a eles.
// Estes hashes sao os ANTERIORES a 97, nao o topo atual. A 343 sai antes da 241
// pelo helper reembolso-em-duvida-posterior.cjs; nao substituir a prova historica.
const HASH_ANTERIOR = {
  "public.solicitar_estorno(uuid,numeric,text)":
    "ee9fe85d9b18b0e38e23cf48dd3b1111",
  "public.registrar_estorno_manual(uuid)": "18ea2e76d075634b57189592fb91ac0d",
  "public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text)":
    "2207a35be5937de4e1f6205dcd3340d1",
  "public.admin_devolucao_reemitir_reembolso(uuid,boolean)":
    "06c92efbbf5b3db1f97853e121612c88",
  "public.admin_devolucao_liberar_vinculo_reverso(uuid,boolean)":
    "83144be5ac2bc52f07f02274023a83ab",
  // O corpo que a 20261195000000 deixa.
  "public.registrar_pagamento_recebido(uuid,boolean)":
    "0a594768d4836bcc6d5064ce537b47dc",
};
const GUARDADAS = Object.keys(HASH_ANTERIOR);

const U_ADMIN = "a7000000-0000-4000-8000-000000000001";
const U_REBAIXADO_PERFIL = "a7000000-0000-4000-8000-000000000002";
const U_REBAIXADO_AUTH = "a7000000-0000-4000-8000-000000000003";
const U_CLIENTE = "a7000000-0000-4000-8000-000000000004";
const U_REBAIXADO_AMBOS = "a7000000-0000-4000-8000-000000000005";
// Só auth.users diz admin, sem linha em profiles (admin criado pelo painel).
const U_SO_AUTH_SEM_PERFIL = "a7000000-0000-4000-8000-000000000006";
const P_ESTOQUE = "a7aaaaaa-0000-4000-8000-000000000001";

const claims = (uid, papel) =>
  JSON.stringify({
    sub: uid,
    role: "authenticated",
    app_metadata: papel ? { role: papel } : {},
  });

// Quem chama: papel do Postgres (o que o PostgREST faz com SET ROLE), o
// "login" (auth.uid() desta suíte lê app.rpc.user_id) e o JWT.
const QUEM = {
  anon: { papel: "anon", uid: "", jwt: "" },
  cliente: {
    papel: "authenticated",
    uid: U_CLIENTE,
    jwt: claims(U_CLIENTE, null),
  },
  rebaixadoPerfil: {
    papel: "authenticated",
    uid: U_REBAIXADO_PERFIL,
    jwt: claims(U_REBAIXADO_PERFIL, "admin"),
  },
  rebaixadoAuth: {
    papel: "authenticated",
    uid: U_REBAIXADO_AUTH,
    jwt: claims(U_REBAIXADO_AUTH, "admin"),
  },
  rebaixadoAmbos: {
    papel: "authenticated",
    uid: U_REBAIXADO_AMBOS,
    jwt: claims(U_REBAIXADO_AMBOS, "admin"),
  },
  soAuthSemPerfil: {
    papel: "authenticated",
    uid: U_SO_AUTH_SEM_PERFIL,
    jwt: claims(U_SO_AUTH_SEM_PERFIL, "admin"),
  },
  admin: {
    papel: "authenticated",
    uid: U_ADMIN,
    jwt: claims(U_ADMIN, "admin"),
  },
  service: { papel: "service_role", uid: "", jwt: "" },
};

// `desfazer`: a chamada roda e é desfeita (ROLLBACK) mesmo dando certo —
// para medir escrita direta em tabela sem deixar rastro.
async function comoQuem(
  cliente,
  quem,
  sql,
  params = [],
  { desfazer = false } = {},
) {
  const q = QUEM[quem];
  await cliente.query("BEGIN");
  try {
    await cliente.query(`SET LOCAL ROLE ${q.papel}`);
    await cliente.query(
      "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
      [q.uid, q.jwt],
    );
    const r = await cliente.query(sql, params);
    await cliente.query(desfazer ? "ROLLBACK" : "COMMIT");
    return { ok: true, linhas: r.rows, linhasAfetadas: r.rowCount };
  } catch (erro) {
    await cliente.query("ROLLBACK");
    return { ok: false, code: erro.code, message: erro.message };
  }
}

// Impressão digital de tudo que as RPCs guardadas podem escrever.
async function foto(cliente) {
  const r = await cliente.query(`
    SELECT md5(COALESCE(string_agg(t, '|' ORDER BY t), '')) AS h FROM (
      SELECT 'o' || o::text AS t FROM public.marketplace_orders o
      UNION ALL SELECT 'r' || r::text FROM public.order_refunds r
      UNION ALL SELECT 'd' || d::text FROM public.devolucoes d
      UNION ALL SELECT 'i' || i::text FROM public.devolucao_itens i
      UNION ALL SELECT 'e' || e::text FROM public.devolucao_eventos e
      UNION ALL SELECT 'p' || p::text FROM public.produtos p
      UNION ALL SELECT 'h' || h::text FROM public.marketplace_order_payment_history h
    ) x`);
  return r.rows[0].h;
}

async function catalogo(cliente, assinatura) {
  const r = await cliente.query(
    `SELECT md5(replace(prosrc, E'\\r', '')) AS hash,
            pg_get_functiondef(oid) AS def,
            proacl::text AS acl, prosecdef, provolatile,
            proconfig::text AS config
       FROM pg_proc WHERE oid = to_regprocedure($1)`,
    [assinatura],
  );
  return r.rows[0] || null;
}

// As duas funções que a migration cria.
const FUNCOES_NOVAS = ["public.is_admin_atual()", "public.rls_admin_atual()"];

// A 20261198000000 redefine admin_devolucao_reemitir_reembolso DEPOIS da 97
// (o corpo da 97 com a guarda intacta + a trava das linhas de order_refunds
// antes do pedido). A 98 é AFIRMADA pelo hash do reemitir que ela deixa antes
// de qualquer rollback (nenhum "pula se não estiver no ar"): sem ela, a prova
// falha; depois de desfeita, o reemitir vivo tem de ser o da 97.
const HASH_97_REEMITIR = "7a5ce4978a989e1bebb3d048d347c0c6";
const HASH_98_REEMITIR = "422cfaa8c53cefc1913b9e082442631d";
const REEMITIR = "public.admin_devolucao_reemitir_reembolso(uuid,boolean)";
const CAMINHO_ROLLBACK_98 = path.join(
  __dirname,
  "..",
  "..",
  "supabase",
  "migrations",
  "rollback-manual-20261198000000_cancelar_pedido_anula_a_cobranca.sql",
);

// Só a 98, para os passos que NÃO desfazem a 97 (o preflight da 97 e do
// rollback da 97 por cima de estado divergente medem a 97 sem a 98).
async function desfazer98NaTransacao(cliente) {
  await desfazerCancelarRetiradaProntaNaTransacao(cliente);
  assert.equal(
    (await catalogo(cliente, REEMITIR)).hash,
    HASH_98_REEMITIR,
    "a 98 tem de estar no ar (pelo hash do reemitir que ela deixa)",
  );
  // A 20261241000000 redefine o saldo que a 98 criou: com ela no ar o rollback da 98 recusa. Sai antes.
  await desfazerReembolsoEmDuvidaNaTransacao(cliente);
  // A 20261243000000 redefine registrar_pagamento_recebido (o corpo da 97): os passos que reaplicam a 97 por cima de si
  // mesma ou a desfazem partem do corpo dela, e o pre-voo da 97 recusa o corpo desta. Sai antes.
  await desfazerDesfazerRecebimentoNaTransacao(cliente);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_ROLLBACK_98 é constante do próprio teste (path.join de literais).
  await cliente.query(fs.readFileSync(CAMINHO_ROLLBACK_98, "utf8"));
  assert.equal(
    (await catalogo(cliente, REEMITIR)).hash,
    HASH_97_REEMITIR,
    "sem a 98, o reemitir vivo é o da 97",
  );
}

// COMPOSIÇÃO com as migrations POSTERIORES à 97 que dependem de
// `is_admin_atual()` / `rls_admin_atual()` (criadas AQUI): a 20261199000000
// (42 RPCs do painel), a 20261200000000 (3 RPCs da devolução), a
// 20261202000000 (14 políticas de RLS) e, se presente, a 20261198000000. O
// rollback da 97 apaga as duas funções; com qualquer dessas no ar o preflight
// dele RECUSA (B1_BASELINE_DIVERGENT — o comportamento CERTO, provado na
// prova (6b) abaixo: nunca deixar o painel chamando função inexistente). As
// provas (1)-(4) medem a 97 no banco VIVO (com as posteriores); já os passos
// que DESFAZEM a 97 medem a 97 ISOLADA: DENTRO da transação deles, os
// rollbacks-manuais das posteriores devolvem primeiro o estado "97 sem as
// posteriores", na ordem inversa da aplicação (202, 200, 99, 98); o ROLLBACK do
// fim devolve tudo. Cada uma só é desfeita se estiver no ar.
const {
  DESFAZER_O_REGISTRO,
} = require("./a-loja-desfaz-o-registro-posterior.cjs");
const POSTERIORES_A_97 = [
  {
    nome: "20261202000000_as_politicas_do_pedido_e_do_financeiro_exigem_o_admin_atual.sql",
    noAr: `SELECT EXISTS (
       SELECT 1 FROM pg_policy
        WHERE polname = 'fin_lancamentos_admin_select_policy'
          AND polrelid = to_regclass('public.fin_lancamentos')
          AND pg_get_expr(polqual, polrelid) LIKE '%rls_admin_atual%') AS sim`,
  },
  {
    nome: "20261200000000_a_decisao_da_devolucao_exige_o_admin_atual.sql",
    noAr: `SELECT prosrc LIKE '%is_admin_atual%' AS sim FROM pg_proc
            WHERE oid = to_regprocedure('public.admin_devolucao_decidir(uuid,boolean,text,timestamptz)')`,
  },
  {
    nome: "20261199000000_portas_do_painel_exigem_admin_atual.sql",
    noAr: `SELECT prosrc LIKE '%is_admin_atual%' AS sim FROM pg_proc
            WHERE oid = to_regprocedure('public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)')`,
  },
  {
    nome: "20261198000000_cancelar_pedido_anula_a_cobranca.sql",
    noAr: `SELECT to_regprocedure('public.cancelar_pedido_com_cobranca(uuid,uuid,text,text,text)') IS NOT NULL AS sim`,
  },
  // 20261204000000: anular_venda_presencial usa is_admin_atual(). No FIM da
  // lista de proposito: as provas abaixo enderecam 202/200/99/98 por indice.
  {
    nome: "20261204000000_a_venda_do_balcao_se_anula_no_mesmo_dia.sql",
    noAr: `SELECT to_regprocedure('public.anular_venda_presencial(uuid,text)') IS NOT NULL AS sim`,
  },
  // 20261208000000: o checkout mostra os cupons da cliente. As funcoes do painel
  // (admin_cupom_clientes, admin_cupom_definir_clientes) e a politica de cupom_clientes
  // usam is_admin_atual()/rls_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT). No FIM da lista de proposito.
  {
    nome: "20261208000000_o_checkout_mostra_os_cupons_da_cliente.sql",
    noAr: `SELECT to_regprocedure('public.admin_cupom_clientes(uuid)') IS NOT NULL AS sim`,
  },
  // 20261219000000: a lista de perfis publicos so para quem esta logado. A politica de
  // public_profiles usa rls_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT). No FIM da lista de proposito.
  {
    nome: "20261219000000_perfil_publico_so_de_quem_escreveu.sql",
    noAr: `SELECT EXISTS (
       SELECT 1 FROM pg_policy
        WHERE polname = 'public_profiles_select_policy'
          AND polrelid = to_regclass('public.public_profiles')
          AND pg_get_expr(polqual, polrelid) LIKE '%rls_admin_atual%') AS sim`,
  },
  // 20261224000000: a avaliacao nasce sem a resposta da loja. A funcao do gatilho chama
  // rls_admin_atual(): sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT: "funcoes
  // fora da 20261197000000 ainda usam ..."). Ela nao depende de nenhuma outra da lista; so tem de
  // sair ANTES da 97. No FIM da lista de proposito (as provas enderecam 202/200/99/98 por indice).
  {
    nome: "20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql",
    noAr: `SELECT to_regprocedure('public.avaliacao_nasce_sem_a_resposta_da_loja()') IS NOT NULL AS sim`,
  },
  // 20261226000000: a reemissao do reembolso consulta o MP antes de pagar de novo. A porta do
  // painel admin_devolucao_reembolso_por_fora usa is_admin_atual(): sem esta entrada o
  // rollback da 97 recusa (B1_BASELINE_DIVERGENT). No FIM da lista de proposito.
  {
    nome: "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql",
    noAr: `SELECT to_regprocedure('public.admin_devolucao_reembolso_por_fora(uuid,uuid)') IS NOT NULL AS sim`,
  },
  // 20261237000000: a lojista renomeia e apaga categoria sem deixar produto orfao. As tres
  // portas do painel (categorias_com_uso, renomear_categoria, apagar_categoria_vazia) usam
  // is_admin_atual(): sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT:
  // "funcoes fora da 20261197000000 ainda usam ..."). No FIM da lista de proposito.
  {
    nome: "20261237000000_a_lojista_renomeia_e_apaga_categoria_sem_deixar_produto_orfao.sql",
    noAr: `SELECT to_regprocedure('public.renomear_categoria(uuid,text)') IS NOT NULL AS sim`,
  },
  // 20261238000000: a cliente pede exclusao da conta e correcao do e-mail. As tres politicas de
  // public.pedidos_de_privacidade (dono_ou_admin_select, dono_insert, admin_update) usam
  // is_admin_atual()/rls_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT: "politicas fora da 20261197000000 ainda usam ..."). O rollback dela
  // recusa se a tabela tiver linha ou ja tiver guardado alguma (pg_relation_size > 0): num banco
  // de prova recem-migrado ela esta vazia. Independe da 237; no FIM da lista de proposito, como as demais.
  {
    nome: "20261238000000_a_cliente_pede_exclusao_da_conta_e_correcao_do_email.sql",
    noAr: `SELECT to_regclass('public.pedidos_de_privacidade') IS NOT NULL AS sim`,
  },
  // 20261247000000: a anotacao interna do pedido. A politica FOR ALL de
  // public.marketplace_order_internal_notes usa rls_admin_atual(): sem esta entrada o rollback da 97
  // recusa (B1_BASELINE_DIVERGENT: "politicas fora da 20261197000000 ainda usam ..."). O rollback comum
  // dela so' fecha a porta (tira a politica e os grants) e preserva tabela e linhas. Independe das outras
  // da lista; no FIM de proposito, como as demais.
  {
    nome: "20261247000000_a_nota_interna_do_pedido_nao_chega_a_cliente.sql",
    noAr: `SELECT EXISTS (
       SELECT 1 FROM pg_policy
        WHERE polname = 'nota_interna_so_admin_atual'
          AND polrelid = to_regclass('public.marketplace_order_internal_notes')) AS sim`,
  },
  // 20261243000000: desfazer o recebimento recusa pedido com devolucao. Redefine o corpo de
  // registrar_pagamento_recebido que a 97 deixa (e que a 95 e a 97 conferem por hash): com ela no ar
  // os rollbacks da 95 e da 97 recusam (B1_BASELINE_DIVERGENT: "corpo vivo de ...
  // registrar_pagamento_recebido ... nao e o que a 20261197000000 deixou"). So' mexe nessa funcao e
  // nao depende de nenhuma outra da lista; tem de sair ANTES da 97. No FIM da lista de proposito.
  // Definicao unica em tests/banco/desfazer-recebimento-posterior.cjs.
  DESFAZER_RECEBIMENTO,
  // 20261330000000: o contato do mototaxi (exclusivo do painel). A RPC salvar_config_mototaxi usa
  // is_admin()/is_admin_atual() e a politica config_mototaxi_admin_select usa rls_admin_atual(): sem esta
  // entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT: "funcoes fora da 20261197000000 ainda usam ...").
  // O rollback-manual dela apaga as duas (tabela e contato ficam). Definicao unica em tests/banco/mototaxi-posterior.cjs.
  // No FIM da lista de proposito (as provas enderecam 202/200/99/98 por indice).
  MOTOTAXI,
  {
    nome: "20261345000000_o_avanco_confere_o_status_esperado.sql",
    noAr: "SELECT to_regprocedure('public.avancar_status_do_pedido(uuid,text,text,text)') IS NOT NULL AS sim",
  },
  // 20261340000000: 13 politicas de perfil, endereco, carrinho, push, notificacao, analytics e credenciais de frete passam
  // a citar rls_admin_atual(): sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT: "politicas fora da
  // 20261197000000 ainda usam ..."). O rollback-manual dela so devolve as 13 expressoes a is_admin(). Definicao unica em
  // tests/banco/admin-atual-perfis-posterior.cjs. No FIM da lista de proposito.
  PERFIS_ADMIN_ATUAL,
  EX_ADMIN_DEMAIS_TABELAS,
  // 20261352000000: o produto e a grade salvam numa transacao so. A RPC salvar_produto_com_grade usa is_admin_atual():
  // sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT: "funcoes fora da 20261197000000 ainda usam ...").
  // O rollback-manual dela so apaga a funcao (nenhum produto, estoque ou variacao muda). No FIM da lista de proposito.
  {
    nome: "20261352000000_o_produto_e_a_grade_salvam_numa_transacao_so.sql",
    noAr: `SELECT to_regprocedure('public.salvar_produto_com_grade(uuid,timestamptz,jsonb,jsonb,uuid[])') IS NOT NULL AS sim`,
  },
  // 20261381000000: 21 politicas de 10 tabelas, a politica nova de leitura do admin em banners e 10 RPCs passam a citar
  // rls_admin_atual()/is_admin_atual(): sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual dela
  // so devolve expressoes, apaga a politica nova e devolve os 10 corpos. Definicao unica em
  // tests/banco/ex-admin-resto-do-painel-posterior.cjs. No FIM da lista de proposito.
  EX_ADMIN_RESTO_DO_PAINEL,
  // 20261383000000: as politicas de leitura de dono_da_loja e cargo_log citam rls_admin_atual(): sem esta entrada o rollback da
  // 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela tira gatilho, funcoes e politicas e DEIXA as tabelas.
  // Definicao unica em tests/banco/definir-cargo-posterior.cjs. No FIM da lista de proposito.
  DEFINIR_CARGO,
  // 20261386000000: a politica de leitura de produto_historico_preco cita rls_admin_atual(): sem esta entrada o rollback da 97
  // recusa (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela tira gatilho, funcao e politica e DEIXA a tabela.
  // Definicao unica em tests/banco/o-preco-do-produto-deixa-historico-posterior.cjs. No FIM da lista de proposito.
  PRECO_HISTORICO,
  // 20261396000000 e 20261396100000: gatilhos que chamam rls_admin_atual(); sem eles o rollback da 97 recusa.
  // Definicao unica em tests/banco/limites-de-abuso-posterior.cjs. No FIM da lista de proposito.
  ...LIMITES_DE_ABUSO,
  // 20261399000000: a RPC crm_visitas usa is_admin_atual(); sem esta entrada o rollback da 97 recusa.
  // Definicao unica em tests/banco/as-visitas-da-loja-posterior.cjs. No FIM da lista de proposito.
  AS_VISITAS,
  // 20261399991000: a RPC solicitar_estorno_repetindo usa is_admin_atual(); sem esta entrada o rollback da 97 recusa.
  // Definicao unica em tests/banco/repetir-a-devolucao-que-falhou-posterior.cjs. No FIM da lista de proposito.
  REPETIR_A_DEVOLUCAO,
  // 20261440000000: a funcao fiscal_cadastro_salvar (chama is_admin_atual()) e as duas politicas de leitura do cadastro fiscal
  // (citam rls_admin_atual()): sem esta entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela tira
  // a funcao e as politicas e DEIXA as tabelas. Definicao unica em tests/banco/o-cadastro-fiscal-posterior.cjs. No FIM da lista de proposito.
  CADASTRO_FISCAL,
  // 20261450000000: as quatro politicas dos fornecedores citam rls_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT). O rollback-manual (comum) tira o gatilho, a funcao e as politicas e DEIXA a tabela selada com as
  // linhas. Definicao unica em tests/banco/os-fornecedores-posterior.cjs. No FIM da lista de proposito.
  FORNECEDORES,
  // 20261530000000: a porta leve buscar_clientes_do_balcao chama is_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT). O rollback-manual dela derruba so a porta e os dois indices (nenhum dado). Definicao unica em
  // tests/banco/a-loja-grande-nao-trava-o-balcao-posterior.cjs. No FIM da lista de proposito.
  A_LOJA_GRANDE,
  // 20261550000000: as duas politicas SELECT de storage.objects (Admin Select Access products/banners) citam rls_admin_atual(): sem esta
  // entrada o rollback da 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual dela so tira as duas politicas. Definicao unica em
  // tests/banco/o-admin-copia-e-apaga-as-fotos-posterior.cjs. No FIM da lista de proposito.
  FOTOS_DA_LOJA,
  // 20261600000000: o gatilho a_loja_aceita_pedido_novo e a leitura situacao_das_vendas_da_loja chamam is_admin_atual(): sem esta entrada o
  // rollback da 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela tira os 2 gatilhos e as 5 funcoes e DEIXA a tabela
  // pausa_de_vendas. Definicao unica em tests/banco/a-loja-pausa-o-pedido-novo-posterior.cjs. No FIM da lista de proposito.
  PAUSA_DE_VENDAS,
  // 20261640000000: a RPC solicitar_estorno_com_chave chama is_admin_atual(): sem esta entrada o rollback da 97 recusa
  // (B1_BASELINE_DIVERGENT). O rollback-manual (comum) dela tira so a funcao e DEIXA a coluna chave_da_solicitacao e o indice. Definicao
  // unica em tests/banco/a-devolucao-com-a-mesma-chave-posterior.cjs. No FIM da lista de proposito.
  DEVOLUCAO_COM_CHAVE,
  // 20261651000000: as RPCs normalize_banners_atomic e move_banner_atomic chamam is_admin_atual(): sem esta entrada o rollback
  // da 97 recusa (B1_BASELINE_DIVERGENT). O rollback-manual dela tira so as duas funcoes (nenhum dado). Definicao unica em
  // tests/banco/a-ordem-dos-banners-posterior.cjs. No FIM da lista de proposito.
  A_ORDEM_DOS_BANNERS,
  // A RPC da vitrine usa is_admin_atual(); sai antes do rollback da 97.
  A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA,
  // 20261674000000: a RPC com estado visto também chama is_admin_atual().
  DEVOLUCAO_COM_ESTADO_VISTO,
  // 20261675000000: as três portas novas exigem o admin atual.
  ORIGEM_DA_DEVOLUCAO,
  DESISTENCIA_POR_CONTATO,
  // 20261714000000: as duas leituras da desistência exigem o admin atual.
  DESISTENCIA_VISIVEL,
  // 20261718000000: desfazer o registro e a lista do desfeito exigem o admin atual.
  DESFAZER_O_REGISTRO,
];

// As RPCs novas da 252 usam is_admin_atual. Seu rollback exige a 99 ainda no ar
// e preserva tabela e tentativas; sai antes das sucessoras da 99 e da própria 99.
async function desfazerCaixaIntencaoNaTransacao(cliente) {
  // A 20261654000000 (o caixa pertence ao dia em que abriu) sucede os corpos da 252 (e o da 246 e o da 99 no lançamento):
  // sai ANTES dela (o rollback da 252 recusa com o corpo novo no ar; só se no ar).
  await require("./o-caixa-pertence-ao-dia-posterior.cjs").desfazerCaixaDoDiaDaAberturaNaTransacao(
    cliente,
  );
  const r = await cliente.query(
    "SELECT to_regprocedure('public.fin_caixa_fechar_sessao(uuid,numeric,text)') IS NOT NULL AS sim",
  );
  if (r.rows[0]?.sim !== true) return;
  const caminho = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "rollback-manual-20261252000000_o_caixa_preserva_a_intencao.sql",
  );
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho montado de literais do próprio teste.
  await cliente.query(fs.readFileSync(caminho, "utf8"));
}

async function desfazerPosterioresNaTransacao(cliente) {
  await desfazerOrigemDaDevolucaoNaTransacao(cliente);
  assert.equal(
    (await catalogo(cliente, REEMITIR)).hash,
    HASH_98_REEMITIR,
    "a 98 tem de estar no ar (pelo hash do reemitir que ela deixa)",
  );
  // A 20261642000000 (a peca que volta sem tamanho) sucede os corpos da 389 e da 395 e suas RPCs usam is_admin_atual: sai ANTES de
  // tudo (so se no ar).
  await require("./a-peca-que-volta-sem-tamanho-posterior.cjs").desfazerPecaSemTamanhoNaTransacao(
    cliente,
  );
  // A 5700 usa is_admin_atual; retire 5700 → 5600 antes de desfazer a 98 abaixo.
  await desfazerCancelarRetiradaProntaNaTransacao(cliente);
  // A 20261397000000 (o desconto do cupom e' arredondado ao centavo; sucede a validate da 208 e a v23/v24) sai antes de todas (so se no ar).
  await require("./o-desconto-do-cupom-posterior.cjs").desfazerODescontoDoCupomNaTransacao(
    cliente,
  );
  // A 20261241000000 (a mais nova; redefine corpos da 1196/1198/1201/1225/1226) sai primeiro de todas.
  await desfazerReembolsoEmDuvidaNaTransacao(cliente);
  // A 20261399400000 (o aviso da avaliacao respondida) sucede os corpos de reply_review_atomic da 1360: sai ANTES dela (o rollback da 1360 exige o corpo da 1360).
  await require("./a-cliente-e-avisada-avaliacao-posterior.cjs").desfazerAvisoDaAvaliacaoNaTransacao(
    cliente,
  );
  await desfazerCaixaIntencaoNaTransacao(cliente);
  // A 20261399700000 (o painel de avaliacoes filtra o que esta em moderacao) TROCA a assinatura de get_admin_reviews_paged da 81: sai ANTES dela (o rollback da 81 exige a de 4 argumentos com o corpo da 81).
  await require("./o-painel-de-avaliacoes-filtra-posterior.cjs").desfazerFiltroDeModeracaoNaTransacao(
    cliente,
  );
  // A 20261393100000 (o balcao diz "inativo") sucede buscar_por_codigo_barras da 81: sai ANTES dela (o rollback da 81 exige o corpo da 81).
  await desfazerBalcaoDizInativoNaTransacao(cliente);
  // A 20261385 (a busca de produtos) sucede get_admin_products_paged da 81: sai ANTES dela (o rollback da 81 exige o corpo da 81).
  await desfazerBuscaDoPainelNaTransacao(cliente);
  // A 20261395100000 (a grade antiga nao ressuscita variacao excluida) sucede o corpo de salvar_produto_com_grade da 352: sai ANTES dela.
  await require("./a-grade-antiga-posterior.cjs").desfazerGradeAntigaNaTransacao(
    cliente,
  );
  // As sucessoras da 99 (20261212, 20261214: redefinem corpos dela) saem
  // primeiro — sem isso o rollback da 99 recusa (B1_BASELINE_DIVERGENT).
  await desfazerSucessorasDa99(cliente);
  // A 20261630000000 sucede a marca da 20261600000000 (PAUSA_DE_VENDAS, no fim da lista abaixo): sai ANTES do laco (o rollback da 1600
  // recusa a marca com o corpo dela). A marca nao chama is_admin_atual: a 1630 nao entra na lista.
  await require("./a-loja-ja-suspensa-tambem-pausa-posterior.cjs").desfazerASuspensaAntigaNaTransacao(
    cliente,
  );
  // A 20261661000000 sucede o motivo da 20261600000000: sai junto, ANTES do laco (o rollback da 1600 recusa o motivo com o corpo dela).
  await require("./a-loja-que-saiu-pausa-posterior.cjs").desfazerASaidaNaTransacao(
    cliente,
  );
  // A 20261713000000 sucede registrar_pagamento_recebido da 20261243000000 (DESFAZER_RECEBIMENTO, no laco abaixo): sai ANTES do laco.
  await require("./desfazer-recebimento-de-caixa-fechado-posterior.cjs").desfazerDesfazerRecebimentoDeCaixaFechadoNaTransacao(
    cliente,
  );
  for (const { nome, noAr } of POSTERIORES_A_97) {
    const caminho = path.join(
      __dirname,
      "..",
      "..",
      "supabase",
      "migrations",
      `rollback-manual-${nome}`,
    );
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho montado de literais do próprio teste.
    if (!fs.existsSync(caminho)) continue;
    const r = await cliente.query(noAr);
    if (!r.rows[0] || r.rows[0].sim !== true) continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho montado de literais do próprio teste.
    await cliente.query(fs.readFileSync(caminho, "utf8"));
  }
  assert.equal(
    (await catalogo(cliente, REEMITIR)).hash,
    HASH_97_REEMITIR,
    "sem a 98, o reemitir vivo é o da 97",
  );
}

// As políticas de RLS financeira, deparseadas com search_path = pg_catalog
// (nomes sempre qualificados) — a mesma forma que os preflights comparam.
async function politicas(cliente) {
  await cliente.query("SET search_path = pg_catalog");
  try {
    const r = await cliente.query(
      `SELECT c.relname || '.' || p.polname AS nome,
              pg_get_expr(p.polqual, p.polrelid) AS qual,
              pg_get_expr(p.polwithcheck, p.polrelid) AS checagem,
              p.polcmd::text AS cmd, p.polroles::regrole[]::text AS papeis,
              p.polpermissive AS permissiva
         FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
        WHERE c.relname IN ('marketplace_orders', 'order_refunds')
        ORDER BY 1`,
    );
    return Object.fromEntries(r.rows.map((l) => [l.nome, l]));
  } finally {
    await cliente.query("RESET search_path");
  }
}

// O que estava vivo ANTES desta migration (baseline e 2026110000000).
const POLITICAS_ANTES = {
  "marketplace_orders.marketplace_orders_admin_delete_policy": [
    "( SELECT public.is_admin() AS is_admin)",
    null,
  ],
  "marketplace_orders.marketplace_orders_admin_insert_policy": [
    null,
    "( SELECT public.is_admin() AS is_admin)",
  ],
  "marketplace_orders.marketplace_orders_admin_update_policy": [
    "( SELECT public.is_admin() AS is_admin)",
    "( SELECT public.is_admin() AS is_admin)",
  ],
  "marketplace_orders.marketplace_orders_select_policy": [
    "((( SELECT auth.uid() AS uid) = user_id) OR ( SELECT public.is_admin() AS is_admin))",
    null,
  ],
  "order_refunds.order_refunds_admin_all": [
    "public.is_admin()",
    "public.is_admin()",
  ],
};

let seq = 0;
const novoId = (prefixo) => {
  seq += 1;
  return `${prefixo}-0000-4000-8000-${String(seq).padStart(12, "0")}`;
};

async function pedido(cliente, o) {
  const id = novoId("a7cccccc");
  await cliente.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, status, canal,
        payment_method, payment_status, paid_at)
     VALUES ($1, $2, 'Cliente Admin Atual', '{}'::jsonb, 100, 100, $3, 'online', $4, $5,
             CASE WHEN $5::text IS NULL THEN NULL ELSE now() END)`,
    [
      id,
      o.userId || U_CLIENTE,
      o.status,
      o.pagamento || "online",
      o.paymentStatus === undefined ? "pago" : o.paymentStatus,
    ],
  );
  const item = await cliente.query(
    `INSERT INTO public.marketplace_order_items (order_id, product_id, product_name, quantity, price)
     VALUES ($1, $2, 'Item', 1, 100) RETURNING id`,
    [id, P_ESTOQUE],
  );
  return { id, itemId: item.rows[0].id };
}

async function devolucao(cliente, o) {
  const p = await pedido(cliente, {
    status: "delivered",
    pagamento: o.pagamento,
  });
  const id = novoId("a7dddddd");
  await cliente.query(
    `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade,
        metodo_retorno, status, valor_itens, prazo_ate, politica, resolucao_final,
        valor_reembolso, me_reverse_id)
     VALUES ($1, $2, $3, $4, 'arrependimento', 'desisti', 'troca', 'local',
             'entrega_na_loja', $5, 100, current_date + 7, '{}'::jsonb, $6, $7, $8)`,
    [
      id,
      `DEV-${seq}`,
      p.id,
      U_CLIENTE,
      o.status,
      o.resolucaoFinal || null,
      o.valorReembolso || null,
      o.meReverseId || null,
    ],
  );
  const di = await cliente.query(
    `INSERT INTO public.devolucao_itens
       (devolucao_id, order_item_id, product_id, product_name, quantidade, valor_unitario)
     VALUES ($1, $2, $3, 'Item', 1, 100) RETURNING id`,
    [id, p.itemId, P_ESTOQUE],
  );
  if (o.refundRecusado) {
    const r = await cliente.query(
      `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status)
       VALUES ($1, 100, 'lojista', 'recusado') RETURNING id`,
      [p.id],
    );
    await cliente.query(
      "UPDATE public.devolucoes SET refund_id = $2 WHERE id = $1",
      [id, r.rows[0].id],
    );
  }
  return { id, orderId: p.id, itemId: di.rows[0].id };
}

// Cada RPC guardada: como montar um alvo VÁLIDO (onde o admin escreve de
// verdade) e como chamá-la. `servicePassa`: o que o service_role sem login
// recebe — igual ao comportamento ANTES desta migration.
const CASOS = [
  {
    assinatura: "public.solicitar_estorno(uuid,numeric,text)",
    alvo: async (c) => (await pedido(c, { status: "cancelled" })).id,
    chamada: (alvo) => [
      "SELECT public.solicitar_estorno($1, 10, 'prova admin atual') AS r",
      [alvo],
    ],
    servicePassa: true,
  },
  {
    assinatura: "public.registrar_estorno_manual(uuid)",
    alvo: async (c) => (await pedido(c, { status: "cancelled" })).id,
    chamada: (alvo) => [
      "SELECT public.registrar_estorno_manual($1) AS r",
      [alvo],
    ],
    servicePassa: true,
  },
  {
    // A 20261683000000 trocou a assinatura (+ p_entregues). A prova e' da GUARDA do admin atual, nao da resolucao: conclui como
    // VALE (p_entregues ignorado), porque uma troca grava peca entregue COMMITADA e o rollback da 1683 (que a cadeia de
    // desfazer() da prova (7) roda) recusa com peca gravada, de proposito (TROCA_COM_PECA_ENTREGUE).
    assinatura:
      "public.admin_devolucao_concluir(uuid,text,jsonb,numeric,text,jsonb)",
    alvo: async (c) => {
      const d = await devolucao(c, { status: "recebida" });
      return {
        id: d.id,
        itens: JSON.stringify([
          { item_id: d.itemId, condicao: "nova", reestocar: true },
        ]),
      };
    },
    chamada: (alvo) => [
      "SELECT public.admin_devolucao_concluir($1, 'vale', $2::jsonb, NULL, NULL, NULL) AS r",
      [alvo.id, alvo.itens],
    ],
    servicePassa: true,
  },
  {
    assinatura: "public.admin_devolucao_reemitir_reembolso(uuid,boolean)",
    alvo: async (c) =>
      (
        await devolucao(c, {
          status: "concluida",
          resolucaoFinal: "reembolso",
          valorReembolso: 100,
          refundRecusado: true,
        })
      ).id,
    chamada: (alvo) => [
      "SELECT public.admin_devolucao_reemitir_reembolso($1, true) AS r",
      [alvo],
    ],
    servicePassa: true,
    // 20261241000000 (o reembolso em duvida prende o saldo) FECHA o EXECUTE do logado nesta porta antiga
    // (ela dobrava o reembolso; nenhum chamador no front). Com ela no ar, o logado — admin atual inclusive —
    // recebe "permission denied"; a guarda do admin atual segue no corpo e e medida com o EXECUTE devolvido
    // SO dentro da transacao do controle (desfeita no ROLLBACK).
    fechadaAoLogadoPela1241: true,
  },
  {
    assinatura: "public.admin_devolucao_liberar_vinculo_reverso(uuid,boolean)",
    alvo: async (c) =>
      (await devolucao(c, { status: "aprovada", meReverseId: "ME-PROVA-1" }))
        .id,
    chamada: (alvo) => [
      "SELECT public.admin_devolucao_liberar_vinculo_reverso($1, true) AS r",
      [alvo],
    ],
    // 20261179000000: `IF NOT public.is_admin() OR auth.uid() IS NULL` — a
    // decisão é humana; o service_role sem login já era recusado.
    servicePassa: false,
  },
  {
    assinatura: "public.registrar_pagamento_recebido(uuid,boolean)",
    // Pedido de ENTREGA ainda sem pagamento: "recebi" grava
    // recebido_na_entrega + histórico.
    alvo: async (c) =>
      (
        await pedido(c, {
          status: "delivered",
          pagamento: "cash",
          paymentStatus: null,
        })
      ).id,
    chamada: (alvo) => [
      "SELECT public.registrar_pagamento_recebido($1, true) AS r",
      [alvo],
    ],
    servicePassa: true,
    // A recusa de não-admin desta RPC nunca teve ERRCODE (20261020000000):
    // a guarda repete a mesma, P0001 'Não autorizado: ...'.
    codigo: "P0001",
    mensagem: /^Não autorizado: só a loja registra pagamento recebido\.$/,
  },
];

// A guarda que a migration acrescenta, como aparece no corpo vivo.
const RE_GUARDA =
  /\n[ \t]*-- Papel ATUAL[^\n]*\n[ \t]*IF NOT public\.is_admin_atual\(\) THEN\n[\s\S]*?\n[ \t]*END IF;\n/g;

function semGuarda(def) {
  const achados = def.match(RE_GUARDA) || [];
  assert.equal(
    achados.length,
    1,
    "a guarda tem de aparecer UMA vez no corpo vivo",
  );
  return def.replace(RE_GUARDA, "\n");
}

// A recusa do rebaixado é a MESMA de quem não é admin: mesmo SQLSTATE (42501,
// ou o que a função sempre usou) e, quando declarada, a mesma mensagem.
async function recusaComoNaoAdmin(cliente, quem, caso, alvo) {
  const antes = await foto(cliente);
  const [sql, params] = caso.chamada(alvo);
  const r = await comoQuem(cliente, quem, sql, params);
  assert.equal(
    r.ok,
    false,
    `${caso.assinatura} como ${quem} PASSOU — devia recusar`,
  );
  assert.equal(
    r.code,
    caso.codigo || "42501",
    `${caso.assinatura} como ${quem}: ${r.code} ${r.message}`,
  );
  if (caso.mensagem) assert.match(r.message, caso.mensagem);
  assert.equal(
    await foto(cliente),
    antes,
    `${caso.assinatura} como ${quem} escreveu algo`,
  );
  return r;
}

const PROVAS = [];

PROVAS.push({
  nome: "(0) fixtures: admin atual, rebaixados nas duas direções e nas duas fontes, admin só do painel, cliente",
  corpo: async (cliente) => {
    // Fábrica do Supabase que o provisionar.cjs não emula: authenticated tem
    // USAGE nos schemas auth (as políticas `auth.uid() = user_id` rodam como
    // o usuário) e extensions (o UPDATE do admin em pedido que já existia
    // passa por gatilho com `f_unaccent` -> extensions.unaccent; sem isso a
    // prova só passaria em banco VAZIO). Só neste CLONE (rodar-isolado.cjs)
    // — as outras provas não enxergam.
    await cliente.query(
      "GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role",
    );
    await cliente.query(
      "GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role",
    );
    for (const id of [
      U_ADMIN,
      U_REBAIXADO_PERFIL,
      U_REBAIXADO_AUTH,
      U_CLIENTE,
      U_REBAIXADO_AMBOS,
      U_SO_AUTH_SEM_PERFIL,
    ]) {
      await cliente.query(
        `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@admin-atual.teste', '{}'::jsonb)`,
        [id],
      );
    }
    // O papel nasce em profiles e o gatilho tr_sync_profile_role_to_auth o
    // leva a auth.users.raw_app_meta_data — o caminho de produção.
    await cliente.query(
      `INSERT INTO public.profiles (id, full_name, role) VALUES
         ($1, 'Admin Atual', 'admin'), ($2, 'Rebaixado Perfil', 'admin'),
         ($3, 'Rebaixado Auth', 'admin'), ($4, 'Cliente', 'customer'),
         ($5, 'Rebaixado Ambos', 'admin')`,
      [
        U_ADMIN,
        U_REBAIXADO_PERFIL,
        U_REBAIXADO_AUTH,
        U_CLIENTE,
        U_REBAIXADO_AMBOS,
      ],
    );
    // Admin só pelo app_metadata (painel do Supabase), sem linha em profiles.
    await cliente.query(
      `UPDATE auth.users SET raw_app_meta_data = '{"role":"admin"}'::jsonb WHERE id = $1`,
      [U_SO_AUTH_SEM_PERFIL],
    );
    await cliente.query(
      `INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo, custo)
       VALUES ($1, 'Produto Admin Atual', 100, 1000, true, 40)`,
      [P_ESTOQUE],
    );
    // Rebaixamento pelo app: profiles.role, feito por um admin (o gatilho
    // tr_prevent_role_change exige is_admin() de quem muda papel e, desde a
    // 20261199000000, também is_admin_atual(): o admin LOGADO de agora); o
    // gatilho de sincronia leva a auth.users — as DUAS fontes dizem customer.
    await cliente.query("BEGIN");
    await cliente.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('app.rpc.user_id', $2, true)",
      [claims(U_ADMIN, "admin"), U_ADMIN],
    );
    await cliente.query(
      "UPDATE public.profiles SET role = 'customer' WHERE id = ANY($1::uuid[])",
      [[U_REBAIXADO_AMBOS, U_REBAIXADO_PERFIL]],
    );
    await cliente.query("COMMIT");
    // Direção 1 — SÓ profiles rebaixado: auth.users volta a dizer admin
    // (UPDATE direto depois do gatilho; ou gatilho fora do ar).
    await cliente.query(
      `UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"role":"admin"}'::jsonb WHERE id = $1`,
      [U_REBAIXADO_PERFIL],
    );
    // Direção 2 — SÓ auth.users rebaixado: direto no app_metadata (painel do
    // Supabase); profiles continua dizendo admin.
    await cliente.query(
      `UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"role":"customer"}'::jsonb WHERE id = $1`,
      [U_REBAIXADO_AUTH],
    );
    const r = await cliente.query(
      `SELECT u.id::text, u.raw_app_meta_data ->> 'role' AS auth_role, p.role AS perfil_role
         FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id::text LIKE 'a7000000-%' ORDER BY u.id`,
    );
    assert.deepEqual(
      r.rows.map((l) => [l.id, l.auth_role, l.perfil_role]),
      [
        [U_ADMIN, "admin", "admin"],
        [U_REBAIXADO_PERFIL, "admin", "customer"],
        [U_REBAIXADO_AUTH, "customer", "admin"],
        [U_CLIENTE, "customer", "customer"],
        [U_REBAIXADO_AMBOS, "customer", "customer"],
        [U_SO_AUTH_SEM_PERFIL, "admin", null],
      ],
    );
  },
});

PROVAS.push({
  nome: "(5) is_admin_atual: SECURITY DEFINER, STABLE, search_path fixo, sem EXECUTE para PUBLIC/anon/authenticated",
  corpo: async (cliente) => {
    const c = await catalogo(cliente, "public.is_admin_atual()");
    assert.ok(c, "public.is_admin_atual() não existe");
    assert.equal(c.prosecdef, true);
    assert.equal(c.provolatile, "s");
    assert.equal(c.config, "{search_path=public}");
    // Nenhuma entrada sem dono (PUBLIC), nem anon, nem authenticated.
    assert.ok(!/(^|[{,])=/.test(c.acl), `PUBLIC com EXECUTE: ${c.acl}`);
    assert.ok(!/\banon=/.test(c.acl), `anon com EXECUTE: ${c.acl}`);
    assert.ok(
      !/\bauthenticated=/.test(c.acl),
      `authenticated com EXECUTE: ${c.acl}`,
    );
    for (const quem of ["anon", "cliente", "admin"]) {
      const r = await comoQuem(
        cliente,
        quem,
        "SELECT public.is_admin_atual() AS r",
      );
      assert.equal(r.ok, false, `${quem} executou is_admin_atual direto`);
      assert.equal(r.code, "42501");
      assert.match(r.message, /permission denied for function is_admin_atual/);
    }
    // O embrulho das políticas: mesmo desenho, EXECUTE só para authenticated
    // (a política roda como o usuário); anon e PUBLIC sem.
    const w = await catalogo(cliente, "public.rls_admin_atual()");
    assert.ok(w, "public.rls_admin_atual() não existe");
    assert.equal(w.prosecdef, true);
    assert.equal(w.provolatile, "s");
    assert.equal(w.config, "{search_path=public}");
    assert.ok(!/(^|[{,])=/.test(w.acl), `PUBLIC com EXECUTE: ${w.acl}`);
    assert.ok(!/\banon=/.test(w.acl), `anon com EXECUTE: ${w.acl}`);
    assert.match(w.acl, /\bauthenticated=X\//);
    const anon = await comoQuem(
      cliente,
      "anon",
      "SELECT public.rls_admin_atual() AS r",
    );
    assert.equal(anon.ok, false);
    assert.match(
      anon.message,
      /permission denied for function rls_admin_atual/,
    );
    // Pelo embrulho, cada um recebe só o próprio boolean: a mesma regra.
    for (const [quem, esperado] of [
      ["admin", true],
      ["cliente", false],
      ["rebaixadoPerfil", false],
      ["rebaixadoAuth", false],
      ["rebaixadoAmbos", false],
      ["soAuthSemPerfil", false],
    ]) {
      const r = await comoQuem(
        cliente,
        quem,
        "SELECT public.rls_admin_atual() AS r",
      );
      assert.equal(r.ok, true, `${quem}: ${r.message}`);
      assert.equal(r.linhas[0].r, esperado, `rls_admin_atual() como ${quem}`);
    }
  },
});

PROVAS.push({
  nome: "(5) is_admin_atual: papel ATUAL nas DUAS fontes (auth.users E profiles); contradição nega; JWT sozinho não basta; service_role explícito passa",
  corpo: async (cliente) => {
    // Avaliada como as RPCs guardadas a avaliam: de dentro de uma função
    // SECURITY DEFINER do dono, chamada pelo papel da requisição (o GUC
    // 'role' continua sendo o de quem chamou). O embrulho nasce e morre na
    // transação da prova.
    const avaliar = async (papel, uid, jwt) => {
      await cliente.query("BEGIN");
      try {
        await cliente.query(
          `CREATE FUNCTION public.prova__avaliar_admin_atual() RETURNS boolean
             LANGUAGE sql SECURITY DEFINER SET search_path = public
             AS 'SELECT public.is_admin_atual()'`,
        );
        await cliente.query(
          "GRANT EXECUTE ON FUNCTION public.prova__avaliar_admin_atual() TO anon, authenticated, service_role",
        );
        await cliente.query(`SET LOCAL ROLE ${papel}`);
        await cliente.query(
          "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
          [uid, jwt],
        );
        return (
          await cliente.query("SELECT public.prova__avaliar_admin_atual() AS r")
        ).rows[0].r;
      } finally {
        await cliente.query("ROLLBACK");
      }
    };
    const A = "authenticated";
    assert.equal(await avaliar(A, U_ADMIN, ""), true, "admin atual sem JWT");
    assert.equal(
      await avaliar(A, U_ADMIN, claims(U_ADMIN, "admin")),
      true,
      "admin atual com JWT",
    );
    assert.equal(
      await avaliar(A, U_REBAIXADO_PERFIL, claims(U_REBAIXADO_PERFIL, "admin")),
      false,
      "só profiles rebaixado (auth.users ainda admin) com JWT velho",
    );
    assert.equal(
      await avaliar(A, U_REBAIXADO_AUTH, claims(U_REBAIXADO_AUTH, "admin")),
      false,
      "só app_metadata rebaixado (profiles ainda admin) com JWT velho",
    );
    assert.equal(
      await avaliar(A, U_REBAIXADO_AMBOS, claims(U_REBAIXADO_AMBOS, "admin")),
      false,
      "rebaixado pelo app (as duas fontes) com JWT velho",
    );
    assert.equal(
      await avaliar(
        A,
        U_SO_AUTH_SEM_PERFIL,
        claims(U_SO_AUTH_SEM_PERFIL, "admin"),
      ),
      false,
      "admin só no app_metadata, sem profiles",
    );
    assert.equal(
      await avaliar(A, U_CLIENTE, claims(U_CLIENTE, "admin")),
      false,
      "cliente com JWT forjado",
    );
    assert.equal(
      await avaliar(A, "", claims(U_ADMIN, "admin")),
      false,
      "JWT admin sem login",
    );
    assert.equal(
      await avaliar(A, "a7000000-0000-4000-8000-0000000000ff", ""),
      false,
      "login sem usuário em auth.users",
    );
    assert.equal(await avaliar(A, "", ""), false, "authenticated sem login");
    assert.equal(await avaliar("anon", "", ""), false, "anon");
    assert.equal(
      await avaliar("service_role", "", ""),
      true,
      "service_role explícito",
    );
  },
});

for (const caso of CASOS) {
  PROVAS.push({
    nome: `(1)(2)(3)(4) ${caso.assinatura}: rebaixado/cliente ${caso.codigo || "42501"} sem escrita, anon sem EXECUTE, controle sem a guarda escreve, admin atual passa, service_role ${caso.servicePassa ? "passa" : "segue recusado (já exigia login)"}`,
    corpo: async (cliente) => {
      const alvo = await caso.alvo(cliente);

      // (1) rebaixado com o JWT ainda dizendo admin: só profiles, só
      // auth.users, as duas; e o admin só do painel (sem profiles).
      await recusaComoNaoAdmin(cliente, "rebaixadoPerfil", caso, alvo);
      await recusaComoNaoAdmin(cliente, "rebaixadoAuth", caso, alvo);
      await recusaComoNaoAdmin(cliente, "rebaixadoAmbos", caso, alvo);
      await recusaComoNaoAdmin(cliente, "soAuthSemPerfil", caso, alvo);
      // (2) cliente logado; anon sem EXECUTE.
      await recusaComoNaoAdmin(cliente, "cliente", caso, alvo);
      const antesAnon = await foto(cliente);
      const [sql, params] = caso.chamada(alvo);
      const anon = await comoQuem(cliente, "anon", sql, params);
      assert.equal(anon.ok, false, "anon executou");
      assert.match(anon.message, /permission denied for function/);
      assert.equal(await foto(cliente), antesAnon);

      // A porta que a 20261241000000 fechou ao logado (o EXECUTE do authenticated revogado).
      const fechada =
        caso.fechadaAoLogadoPela1241 === true &&
        (
          await cliente.query(
            "SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS pode",
            [caso.assinatura],
          )
        ).rows[0].pode === false;
      const reabrirSoNaTransacao = async () => {
        if (fechada)
          await cliente.query(
            `GRANT EXECUTE ON FUNCTION ${caso.assinatura} TO authenticated`,
          );
      };

      // Com a porta fechada, a recusa de (1)/(2) acima veio do EXECUTE; aqui, com o EXECUTE devolvido só na
      // transação, a recusa tem de vir da GUARDA (42501 sem "permission denied for function").
      if (fechada) {
        for (const quem of [
          "rebaixadoPerfil",
          "rebaixadoAuth",
          "rebaixadoAmbos",
          "soAuthSemPerfil",
          "cliente",
        ]) {
          await cliente.query("BEGIN");
          try {
            await reabrirSoNaTransacao();
            await cliente.query("SAVEPOINT guarda");
            const antes = await foto(cliente);
            await cliente.query("SET LOCAL ROLE authenticated");
            await cliente.query(
              "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
              [QUEM[quem].uid, QUEM[quem].jwt],
            );
            let erro = null;
            try {
              await cliente.query(sql, params);
            } catch (e) {
              erro = e;
              await cliente.query("ROLLBACK TO SAVEPOINT guarda");
            }
            await cliente.query("RESET ROLE");
            assert.ok(
              erro,
              `${quem} passou pela guarda com o EXECUTE devolvido`,
            );
            assert.equal(
              erro.code,
              "42501",
              `${quem}: ${erro.code} ${erro.message}`,
            );
            assert.doesNotMatch(
              erro.message,
              /permission denied for function/,
              `${quem}: a recusa não veio da guarda`,
            );
            assert.equal(await foto(cliente), antes, `${quem} escreveu algo`);
          } finally {
            await cliente.query("ROLLBACK");
          }
        }
      }

      // (3) CONTROLE: o corpo vivo sem a guarda deixa o rebaixado escrever —
      // nas DUAS direções da contradição.
      const vivo = await catalogo(cliente, caso.assinatura);
      for (const uid of [U_REBAIXADO_PERFIL, U_REBAIXADO_AUTH]) {
        await cliente.query("BEGIN");
        try {
          await reabrirSoNaTransacao();
          await cliente.query(semGuarda(vivo.def));
          await cliente.query("SAVEPOINT controle");
          const antes = await foto(cliente);
          await cliente.query("SET LOCAL ROLE authenticated");
          await cliente.query(
            "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
            [uid, claims(uid, "admin")],
          );
          let erro = null;
          try {
            await cliente.query(sql, params);
          } catch (e) {
            erro = e;
            await cliente.query("ROLLBACK TO SAVEPOINT controle");
          }
          await cliente.query("RESET ROLE");
          assert.equal(
            erro,
            null,
            `CONTROLE FALHOU (${uid}): sem a guarda, o rebaixado ainda é recusado (${erro?.code} ${erro?.message}) — a prova (1) não mede a guarda`,
          );
          assert.notEqual(
            await foto(cliente),
            antes,
            `CONTROLE (${uid}): sem a guarda a chamada não escreveu nada`,
          );
        } finally {
          await cliente.query("ROLLBACK");
        }
      }
      assert.equal(
        (await catalogo(cliente, caso.assinatura)).hash,
        vivo.hash,
        "o controle vazou para o corpo vivo",
      );

      // (4) admin atual passa e escreve.
      const antesAdmin = await foto(cliente);
      const adm = await comoQuem(cliente, "admin", sql, params);
      if (fechada) {
        // A porta fechada pela 1241: nem o admin atual entra pelo logado (sem escrita)...
        assert.equal(
          adm.ok,
          false,
          "a porta fechada pela 20261241 deixou o logado entrar",
        );
        assert.equal(adm.code, "42501");
        assert.match(adm.message, /permission denied for function/);
        assert.equal(await foto(cliente), antesAdmin);
        // ...e a guarda do corpo ainda deixa o admin atual passar (EXECUTE devolvido só na transação).
        await cliente.query("BEGIN");
        try {
          await reabrirSoNaTransacao();
          const antes = await foto(cliente);
          await cliente.query("SET LOCAL ROLE authenticated");
          await cliente.query(
            "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
            [QUEM.admin.uid, QUEM.admin.jwt],
          );
          await cliente.query(sql, params);
          await cliente.query("RESET ROLE");
          assert.notEqual(
            await foto(cliente),
            antes,
            "admin atual não escreveu (EXECUTE devolvido)",
          );
        } finally {
          await cliente.query("ROLLBACK");
        }
      } else {
        assert.equal(
          adm.ok,
          true,
          `admin atual recusado: ${adm.code} ${adm.message}`,
        );
        assert.notEqual(
          await foto(cliente),
          antesAdmin,
          "admin atual não escreveu",
        );
      }

      // (4) service_role sem login, num alvo novo.
      const alvo2 = await caso.alvo(cliente);
      const [sql2, params2] = caso.chamada(alvo2);
      const antesSr = await foto(cliente);
      const sr = await comoQuem(cliente, "service", sql2, params2);
      if (caso.servicePassa) {
        assert.equal(
          sr.ok,
          true,
          `service_role recusado: ${sr.code} ${sr.message}`,
        );
        assert.notEqual(
          await foto(cliente),
          antesSr,
          "service_role não escreveu",
        );
      } else {
        assert.equal(sr.ok, false, "service_role sem login passou");
        assert.equal(sr.code, "42501");
        assert.equal(await foto(cliente), antesSr);
      }
    },
  });
}

PROVAS.push({
  nome: "(7) RLS financeira: ex-admin com JWT velho vê 0 pedidos e 0 linhas do ledger alheios (sem erro) e segue vendo o próprio; DML alheio nega; admin atual vê e atualiza tudo; cliente só o seu; service_role igual; controle com a política antiga vaza",
  corpo: async (cliente) => {
    // Cada rebaixado é DONO de um pedido, com uma linha no ledger: o dono
    // legítimo continua vendo o seu (auth.uid() = user_id e
    // order_refunds_cliente_le não mudaram).
    const rebaixados = [
      "rebaixadoPerfil",
      "rebaixadoAuth",
      "rebaixadoAmbos",
      "soAuthSemPerfil",
    ];
    for (const quem of rebaixados) {
      const p = await pedido(cliente, {
        status: "cancelled",
        userId: QUEM[quem].uid,
      });
      await cliente.query(
        `INSERT INTO public.order_refunds (order_id, amount, solicitado_por, status)
         VALUES ($1, 1, 'lojista', 'recusado')`,
        [p.id],
      );
    }
    const totais = (
      await cliente.query(
        `SELECT (SELECT count(*) FROM public.marketplace_orders)::int AS pedidos,
                (SELECT count(*) FROM public.order_refunds)::int AS refunds`,
      )
    ).rows[0];
    assert.ok(
      totais.pedidos > rebaixados.length && totais.refunds > rebaixados.length,
    );
    const proprios = async (uid) =>
      (
        await cliente.query(
          `SELECT (SELECT count(*) FROM public.marketplace_orders WHERE user_id = $1::uuid)::int AS pedidos,
                  (SELECT count(*) FROM public.order_refunds r JOIN public.marketplace_orders o ON o.id = r.order_id
                    WHERE o.user_id = $1::uuid)::int AS refunds`,
          [uid],
        )
      ).rows[0];

    // O que o PostgREST faria: SELECT puro nas duas tabelas, como o usuário.
    const CONTAGEM = `SELECT (SELECT count(*) FROM public.marketplace_orders)::int AS pedidos,
                             (SELECT count(*) FROM public.marketplace_orders
                               WHERE user_id IS DISTINCT FROM auth.uid())::int AS pedidos_alheios,
                             (SELECT count(*) FROM public.order_refunds)::int AS refunds`;
    const ver = async (quem) => {
      const r = await comoQuem(cliente, quem, CONTAGEM);
      assert.equal(
        r.ok,
        true,
        `SELECT como ${quem} quebrou: ${r.code} ${r.message}`,
      );
      return r.linhas[0];
    };

    for (const quem of [...rebaixados, "cliente"]) {
      const v = await ver(quem);
      const meu = await proprios(QUEM[quem].uid);
      assert.equal(v.pedidos_alheios, 0, `${quem} vê pedido alheio`);
      assert.equal(
        v.pedidos,
        meu.pedidos,
        `${quem} não vê exatamente os próprios pedidos`,
      );
      assert.ok(v.pedidos >= 1, `${quem} perdeu o próprio pedido`);
      assert.equal(v.refunds, meu.refunds, `${quem} vê linha do ledger alheia`);
    }
    for (const quem of rebaixados) {
      // DML direto em pedido alheio: UPDATE/DELETE acham 0 linhas; INSERT
      // é recusado pela política (WITH CHECK).
      const up = await comoQuem(
        cliente,
        quem,
        "UPDATE public.marketplace_orders SET tracking_code = tracking_code WHERE user_id IS DISTINCT FROM auth.uid()",
        [],
        { desfazer: true },
      );
      assert.equal(up.ok, true, `${quem}: ${up.message}`);
      assert.equal(up.linhasAfetadas, 0, `${quem} atualizou pedido alheio`);
      const del = await comoQuem(
        cliente,
        quem,
        "DELETE FROM public.marketplace_orders WHERE user_id IS DISTINCT FROM auth.uid()",
        [],
        { desfazer: true },
      );
      assert.equal(del.ok, true, `${quem}: ${del.message}`);
      assert.equal(del.linhasAfetadas, 0, `${quem} apagou pedido alheio`);
      const ins = await comoQuem(
        cliente,
        quem,
        `INSERT INTO public.marketplace_orders (customer_name, customer_data, total, subtotal)
         VALUES ('forjado', '{}'::jsonb, 1, 1)`,
        [],
        { desfazer: true },
      );
      assert.equal(ins.ok, false, `${quem} inseriu pedido`);
      assert.equal(ins.code, "42501");
      assert.match(ins.message, /row-level security/);
    }

    // Admin atual: vê tudo e atualiza pedido alheio.
    const adm = await ver("admin");
    assert.equal(adm.pedidos, totais.pedidos);
    assert.equal(adm.refunds, totais.refunds);
    const upAdm = await comoQuem(
      cliente,
      "admin",
      "UPDATE public.marketplace_orders SET tracking_code = tracking_code WHERE user_id IS DISTINCT FROM auth.uid()",
      [],
      { desfazer: true },
    );
    assert.equal(upAdm.ok, true, upAdm.message);
    assert.equal(upAdm.linhasAfetadas, totais.pedidos);

    const srNovo = await ver("service");

    // CONTROLE: com as políticas antigas (o rollback-manual, dentro de uma
    // transação desfeita), o MESMO ex-admin vê os pedidos e o ledger alheios.
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_ROLLBACK é constante do próprio teste (path.join de literais).
    const rollback = fs.readFileSync(CAMINHO_ROLLBACK, "utf8");
    for (const quem of ["rebaixadoPerfil", "rebaixadoAuth", "rebaixadoAmbos"]) {
      await cliente.query("BEGIN");
      try {
        await desfazerPosterioresNaTransacao(cliente);
        await cliente.query(rollback);
        await cliente.query(`SET LOCAL ROLE ${QUEM[quem].papel}`);
        await cliente.query(
          "SELECT set_config('app.rpc.user_id', $1, true), set_config('request.jwt.claims', $2, true)",
          [QUEM[quem].uid, QUEM[quem].jwt],
        );
        const v = (await cliente.query(CONTAGEM)).rows[0];
        assert.equal(
          v.pedidos,
          totais.pedidos,
          `CONTROLE (${quem}): a política antiga não vazou — a prova não mede a troca`,
        );
        assert.equal(
          v.refunds,
          totais.refunds,
          `CONTROLE (${quem}): o ledger antigo não vazou`,
        );
      } finally {
        await cliente.query("ROLLBACK");
      }
    }
    // service_role: o mesmo resultado com a política nova e a antiga.
    await cliente.query("BEGIN");
    try {
      await desfazerPosterioresNaTransacao(cliente);
      await cliente.query(rollback);
      await cliente.query("SET LOCAL ROLE service_role");
      const srAntigo = (await cliente.query(CONTAGEM)).rows[0];
      assert.deepEqual(
        srNovo,
        srAntigo,
        "service_role mudou com a troca das políticas",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
  },
});

// Estado inteiro que a migration e o rollback mexem: os corpos (seis RPCs e
// as duas funções novas) e as expressões das políticas.
async function estado(cliente) {
  const f = {};
  for (const a of [...GUARDADAS, ...FUNCOES_NOVAS])
    f[a] = await catalogo(cliente, a);
  f.politicas = await politicas(cliente);
  return f;
}

PROVAS.push({
  nome: "(6) preflight: reaplicar por cima de si mesma não muda nada; corpo ou política divergente -> B1_BASELINE_DIVERGENT sem NENHUMA escrita",
  corpo: async (cliente) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_MIGRATION é constante do próprio teste (path.join de literais).
    const sql = fs.readFileSync(CAMINHO_MIGRATION, "utf8");
    await cliente.query("BEGIN");
    try {
      await desfazer98NaTransacao(cliente);
      const antes = await estado(cliente);
      await cliente.query(sql);
      assert.deepEqual(
        await estado(cliente),
        antes,
        "reaplicar mudou alguma coisa",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
    // Recusa SEM NENHUMA escrita: volta ao estado de antes da migration (o
    // próprio rollback-manual) e diverge UMA peça — a última função da lista
    // do preflight, ou a última política — e aplica: nada da migration pode
    // ficar (nem função nova, nem guarda nas RPCs que o preflight já tinha
    // aceitado, nem política trocada).
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_ROLLBACK é constante do próprio teste (path.join de literais).
    const rollback = fs.readFileSync(CAMINHO_ROLLBACK, "utf8");
    const divergencias = [
      [
        "corpo de registrar_pagamento_recebido",
        async () => {
          const def = (
            await catalogo(
              cliente,
              "public.registrar_pagamento_recebido(uuid,boolean)",
            )
          ).def;
          const divergente = def.replace(
            "'Pedido não encontrado.'",
            "'Pedido nao encontrado (divergente).'",
          );
          assert.notEqual(divergente, def);
          await cliente.query(divergente);
        },
        /B1_BASELINE_DIVERGENT: corpo vivo de public\.registrar_pagamento_recebido/,
      ],
      [
        "política order_refunds_admin_all",
        () =>
          cliente.query(
            "ALTER POLICY order_refunds_admin_all ON public.order_refunds USING (public.is_admin() AND true) WITH CHECK (public.is_admin())",
          ),
        /B1_BASELINE_DIVERGENT: política order_refunds_admin_all/,
      ],
    ];
    for (const [rotulo, divergir, regex] of divergencias) {
      await cliente.query("BEGIN");
      try {
        await desfazerPosterioresNaTransacao(cliente);
        await cliente.query(rollback);
        await divergir();
        const antesDeAplicar = await estado(cliente);
        await cliente.query("SAVEPOINT aplicar");
        await assert.rejects(cliente.query(sql), regex, rotulo);
        await cliente.query("ROLLBACK TO SAVEPOINT aplicar");
        assert.deepEqual(
          await estado(cliente),
          antesDeAplicar,
          `a recusa (${rotulo}) escreveu algo`,
        );
        for (const a of FUNCOES_NOVAS) {
          assert.equal(
            await catalogo(cliente, a),
            null,
            `a recusa (${rotulo}) deixou ${a} criada`,
          );
        }
      } finally {
        await cliente.query("ROLLBACK");
      }
    }
  },
});

PROVAS.push({
  nome: "(6) rollback-manual: corpos voltam ao md5 de antes, políticas à expressão exata de antes, ACL/SECURITY DEFINER/search_path iguais, as duas funções novas somem; reaplicar volta ao estado da migration; estado vivo divergente -> recusa sem NENHUMA escrita",
  corpo: async (cliente) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_ROLLBACK é constante do próprio teste (path.join de literais).
    const rollback = fs.readFileSync(CAMINHO_ROLLBACK, "utf8");
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_MIGRATION é constante do próprio teste (path.join de literais).
    const migration = fs.readFileSync(CAMINHO_MIGRATION, "utf8");
    await cliente.query("BEGIN");
    try {
      await desfazerPosterioresNaTransacao(cliente);
      const depoisDaMigration = await estado(cliente);
      await cliente.query(rollback);
      for (const a of GUARDADAS) {
        const c = await catalogo(cliente, a);
        assert.equal(
          c.hash,
          HASH_ANTERIOR[a],
          `${a}: o rollback não voltou ao corpo anterior`,
        );
        assert.ok(
          !c.def.includes("is_admin_atual"),
          `${a}: a guarda sobreviveu ao rollback`,
        );
        assert.equal(c.acl, depoisDaMigration[a].acl, `${a}: ACL mudou`);
        assert.equal(c.prosecdef, depoisDaMigration[a].prosecdef);
        assert.equal(c.config, depoisDaMigration[a].config);
      }
      for (const a of FUNCOES_NOVAS) {
        assert.equal(
          await catalogo(cliente, a),
          null,
          `${a} sobreviveu ao rollback`,
        );
      }
      const pol = await politicas(cliente);
      for (const [nome, [qual, checagem]] of Object.entries(POLITICAS_ANTES)) {
        assert.equal(pol[nome].qual, qual, `${nome}: USING não voltou`);
        assert.equal(
          pol[nome].checagem,
          checagem,
          `${nome}: WITH CHECK não voltou`,
        );
        const depois = depoisDaMigration.politicas[nome];
        assert.equal(pol[nome].cmd, depois.cmd);
        assert.equal(pol[nome].papeis, depois.papeis);
        assert.equal(pol[nome].permissiva, depois.permissiva);
      }
      // A política do dono não foi tocada nem pela migration nem pelo rollback.
      assert.deepEqual(
        pol["order_refunds.order_refunds_cliente_le"],
        depoisDaMigration.politicas["order_refunds.order_refunds_cliente_le"],
      );
      // Rollback duas vezes: o preflight recusa (não há o que desfazer).
      await cliente.query("SAVEPOINT segundo");
      await assert.rejects(cliente.query(rollback), /B1_BASELINE_DIVERGENT/);
      await cliente.query("ROLLBACK TO SAVEPOINT segundo");
      // E a migration reaplica por cima do rollback, de volta ao mesmo estado.
      await cliente.query(migration);
      assert.deepEqual(
        await estado(cliente),
        depoisDaMigration,
        "reaplicar depois do rollback divergiu",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }
    // Rollback por cima de um estado vivo que NÃO é o desta migration (a
    // primeira RPC da lista; rls_admin_atual, a última função; e uma
    // política): recusa SEM NENHUMA escrita.
    const divergencias = [
      [
        "solicitar_estorno",
        async () => {
          const def = (
            await catalogo(
              cliente,
              "public.solicitar_estorno(uuid,numeric,text)",
            )
          ).def;
          const d = def.replace(
            "'Pedido não encontrado.'",
            "'Pedido nao encontrado (divergente).'",
          );
          assert.notEqual(d, def);
          await cliente.query(d);
        },
      ],
      [
        "rls_admin_atual",
        async () => {
          const def = (await catalogo(cliente, "public.rls_admin_atual()")).def;
          const d = def.replace(
            "só devolve o boolean",
            "só devolve o boolean (divergente)",
          );
          assert.notEqual(d, def);
          await cliente.query(d);
        },
      ],
      [
        "marketplace_orders_select_policy",
        () =>
          cliente.query(
            "ALTER POLICY marketplace_orders_select_policy ON public.marketplace_orders USING (((SELECT auth.uid()) = user_id))",
          ),
      ],
    ];
    for (const [rotulo, divergir] of divergencias) {
      await cliente.query("BEGIN");
      try {
        await desfazer98NaTransacao(cliente);
        await divergir();
        const antesDoRollback = await estado(cliente);
        await cliente.query("SAVEPOINT reverter");
        await assert.rejects(
          cliente.query(rollback),
          /B1_BASELINE_DIVERGENT/,
          rotulo,
        );
        await cliente.query("ROLLBACK TO SAVEPOINT reverter");
        assert.deepEqual(
          await estado(cliente),
          antesDoRollback,
          `rollback recusado (${rotulo}) escreveu algo`,
        );
      } finally {
        await cliente.query("ROLLBACK");
      }
    }
  },
});

// Impressão digital do que o rollback da 97 poderia escrever: todas as
// funções de public/auth (corpo, ACL, dono) e todas as políticas.
async function digitalDoRollback(cliente) {
  const r = await cliente.query(`
    SELECT md5(string_agg(t, '|' ORDER BY t)) AS h FROM (
      SELECT p.oid::regprocedure::text || ' ' || md5(p.prosrc) || ' ' || coalesce(p.proacl::text, '') AS t
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname IN ('public', 'auth')
      UNION ALL
      SELECT pol.polrelid::regclass::text || '.' || pol.polname || ' ' ||
             coalesce(pg_get_expr(pol.polqual, pol.polrelid), '-') || ' ' ||
             coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '-')
        FROM pg_policy pol
    ) x`);
  return r.rows[0].h;
}

PROVAS.push({
  nome: "(6b) ordem de rollback: com 20261199/20261200/20261202 (e 98, se presente) no ar, o rollback da 97 RECUSA sem escrever (função e política dependentes); desfeitas na ordem inversa, ele passa",
  corpo: async (cliente) => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- CAMINHO_ROLLBACK é constante do próprio teste (path.join de literais).
    const rollback = fs.readFileSync(CAMINHO_ROLLBACK, "utf8");
    const noAr = async (i) => {
      const r = await cliente.query(POSTERIORES_A_97[i].noAr);
      return r.rows[0] && r.rows[0].sim === true;
    };
    const desfazer = async (i) => {
      const nome = POSTERIORES_A_97[i].nome;
      if (nome.startsWith("20261237000000_")) {
        await require("./o-prazo-de-troca-posterior.cjs").desfazerPrazoDeTrocaNaTransacao(
          cliente,
        );
      }
      // A 20261675000000 ja sai no preambulo abaixo (via desfazerReembolsoEmDuvidaNaTransacao), que a
      // desfaz: rodar o rollback dela de novo acharia as funcoes ja apagadas. O helper dela confere se esta no ar.
      if (POSTERIORES_A_97[i] === ORIGEM_DA_DEVOLUCAO) {
        await desfazerOrigemDaDevolucaoNaTransacao(cliente);
        return;
      }
      // A 5700 também é dependente. Tire a cadeia de cancelamento antes
      // de isolar as funções/políticas históricas nestes controles.
      await desfazerCancelarRetiradaProntaNaTransacao(cliente);
      // A 20261397000000 (o desconto do cupom e' arredondado ao centavo) sucede o corpo da validate da 208 (e o da v23/v24): sai ANTES de todas
      // (so se no ar); sem isso o rollback da 208, que esta pilha desfaz primeiro, recusa com o corpo dela.
      await require("./o-desconto-do-cupom-posterior.cjs").desfazerODescontoDoCupomNaTransacao(
        cliente,
      );
      // A 20261241000000 (a mais nova de todas) sai antes de qualquer uma desta pilha (só se no ar).
      await desfazerReembolsoEmDuvidaNaTransacao(cliente);
      // A 20261399400000 (o aviso da avaliacao respondida) sucede os corpos de reply_review_atomic da 1360: sai ANTES dela (o rollback da 1360 exige o corpo da 1360).
      await require("./a-cliente-e-avisada-avaliacao-posterior.cjs").desfazerAvisoDaAvaliacaoNaTransacao(
        cliente,
      );
      await desfazerCaixaIntencaoNaTransacao(cliente);
      // A 20261399700000 (o painel de avaliacoes filtra o que esta em moderacao) sai antes da 81, que e' desfeita nesta pilha (o rollback da 81 exige a assinatura de 4 argumentos).
      await require("./o-painel-de-avaliacoes-filtra-posterior.cjs").desfazerFiltroDeModeracaoNaTransacao(
        cliente,
      );
      // A 20261393100000 (o balcao diz "inativo") e a 20261385 (a busca de produtos) saem antes da 81, que e' desfeita nesta pilha (o rollback da 81 exige o corpo da 81).
      await desfazerBalcaoDizInativoNaTransacao(cliente);
      await desfazerBuscaDoPainelNaTransacao(cliente);
      await require("./a-grade-antiga-posterior.cjs").desfazerGradeAntigaNaTransacao(
        cliente,
      );
      // A 20261243000000 (redefine o corpo de registrar_pagamento_recebido que a 97 confere por hash) também sai antes
      // (só se no ar): sem isso a recusa por hash dela vem ANTES da recusa por dependentes que esta prova mede.
      await desfazerDesfazerRecebimentoNaTransacao(cliente);
      // A 20261630000000 sucede a marca da 20261600000000 (PAUSA_DE_VENDAS, nesta pilha): sai antes (só se no ar), senão o rollback
      // da 1600 recusa a marca com o corpo dela.
      await require("./a-loja-ja-suspensa-tambem-pausa-posterior.cjs").desfazerASuspensaAntigaNaTransacao(
        cliente,
      );
      // A 20261661000000 sucede o motivo da 20261600000000 (PAUSA_DE_VENDAS, nesta pilha): sai antes tambem (so se no ar).
      await require("./a-loja-que-saiu-pausa-posterior.cjs").desfazerASaidaNaTransacao(
        cliente,
      );
      // Índice 2 = a 99: as sucessoras dela (tests/banco/sucessoras-da-99.cjs)
      // saem antes, senão o rollback da 99 recusa.
      if (i === 2) await desfazerSucessorasDa99(cliente);
      await cliente.query(
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho montado de literais do próprio teste.
        fs.readFileSync(
          path.join(
            __dirname,
            "..",
            "..",
            "supabase",
            "migrations",
            `rollback-manual-${nome}`,
          ),
          "utf8",
        ),
      );
    };
    // As posteriores desta pilha têm de estar no ar (a 202, a 200 e a 99).
    for (const i of [0, 1, 2])
      assert.equal(await noAr(i), true, `a posterior ${i} não está no ar`);

    await cliente.query("BEGIN");
    try {
      // (1) Tudo no ar (202, 200, 99 e a 98 com o reemitir dela): recusa sem
      //     escrever. Com a 98 no ar a PRIMEIRA guarda a pegar é a do hash do
      //     reemitir (a 98 redefine o corpo da 97); a dos dependentes vem logo
      //     depois e é medida em (1b), sem a 98.
      // (0) Com a 20261241000000 no ar (ela redefine solicitar_estorno, um dos corpos que a 97 confere),
      //     a recusa vem ANTES, pelo corpo dela, também sem escrever. Desfeita, segue a pilha de sempre.
      const com1241 = await digitalDoRollback(cliente);
      await cliente.query("SAVEPOINT com1241");
      await assert.rejects(
        cliente.query(rollback),
        /B1_BASELINE_DIVERGENT: corpo vivo de public\.solicitar_estorno/,
      );
      await cliente.query("ROLLBACK TO SAVEPOINT com1241");
      assert.equal(
        await digitalDoRollback(cliente),
        com1241,
        "a recusa (com a 1241) escreveu algo",
      );
      assert.equal(
        await desfazerReembolsoEmDuvidaNaTransacao(cliente),
        true,
        "a 20261241000000 devia estar no ar nesta árvore",
      );
      const antes = await digitalDoRollback(cliente);
      await cliente.query("SAVEPOINT todas");
      await assert.rejects(
        cliente.query(rollback),
        /B1_BASELINE_DIVERGENT: corpo vivo de public\.admin_devolucao_reemitir_reembolso/,
      );
      await cliente.query("ROLLBACK TO SAVEPOINT todas");
      assert.equal(
        await digitalDoRollback(cliente),
        antes,
        "a recusa escreveu algo",
      );
      // As funções que dependem das portas continuam inteiras: as portas
      // seguem no ar e há dependentes vivos (achados por busca no corpo vivo,
      // não por lista) — nenhuma ficou chamando função removida.
      const vivas = await cliente.query(
        `SELECT to_regprocedure('public.is_admin_atual()') IS NOT NULL AS atual,
                to_regprocedure('public.rls_admin_atual()') IS NOT NULL AS rls,
                (SELECT count(*)::int FROM pg_proc p
                   JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'public' AND p.prosrc ~ '(is|rls)_admin_atual') AS dependentes`,
      );
      assert.equal(vivas.rows[0].atual, true);
      assert.equal(vivas.rows[0].rls, true);
      assert.ok(
        vivas.rows[0].dependentes > 8,
        `esperava dependentes além das 8 da 97, achei ${vivas.rows[0].dependentes}`,
      );
      console.log(
        `    (6b) dependentes vivos de is_admin_atual/rls_admin_atual no corpo: ${vivas.rows[0].dependentes}`,
      );

      // (1b) Só a 98 desfeita (202, 200 e 99 no ar): a guarda dos dependentes
      //      recusa nomeando as funções da 99 E da 200, sem escrever — o caso
      //      que antes deixava dezenas de funções chamando is_admin_atual()
      //      removida (ex.: crm_clientes -> 42883).
      await desfazer(3);
      const sem98 = await digitalDoRollback(cliente);
      await cliente.query("SAVEPOINT sem98");
      await assert.rejects(cliente.query(rollback), (e) => {
        assert.match(
          e.message,
          /^B1_BASELINE_DIVERGENT: funções fora da 20261197000000 ainda usam/,
        );
        assert.ok(e.message.includes("public.painel_inicio()"), e.message);
        assert.ok(e.message.includes("admin_devolucao_decidir"), e.message);
        return true;
      });
      await cliente.query("ROLLBACK TO SAVEPOINT sem98");
      assert.equal(
        await digitalDoRollback(cliente),
        sem98,
        "a recusa (sem a 98) escreveu algo",
      );

      // (2) Só a 99 no ar (200 e 202 desfeitas): ainda recusa, por função.
      await desfazer(0);
      await desfazer(1);
      const so99 = await digitalDoRollback(cliente);
      await cliente.query("SAVEPOINT so99");
      await assert.rejects(cliente.query(rollback), (e) => {
        assert.match(
          e.message,
          /^B1_BASELINE_DIVERGENT: funções fora da 20261197000000 ainda usam/,
        );
        // São as da 99 (nomeadas) — as da 200 já foram desfeitas.
        assert.ok(e.message.includes("public.painel_inicio()"), e.message);
        assert.ok(!e.message.includes("admin_devolucao_decidir"), e.message);
        return true;
      });
      await cliente.query("ROLLBACK TO SAVEPOINT so99");
      assert.equal(
        await digitalDoRollback(cliente),
        so99,
        "a recusa (99) escreveu algo",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }

    // (3) Só uma POLÍTICA dependente (a 202 no ar, as funções posteriores
    //     desfeitas): recusa por política.
    await cliente.query("BEGIN");
    try {
      await desfazer(1);
      await desfazer(2);
      for (let i = 3; i < POSTERIORES_A_97.length; i += 1)
        if (await noAr(i)) await desfazer(i);
      const soPolitica = await digitalDoRollback(cliente);
      await cliente.query("SAVEPOINT so202");
      await assert.rejects(
        cliente.query(rollback),
        /B1_BASELINE_DIVERGENT: políticas fora da 20261197000000 ainda usam .*fin_lancamentos/,
      );
      await cliente.query("ROLLBACK TO SAVEPOINT so202");
      assert.equal(
        await digitalDoRollback(cliente),
        soPolitica,
        "a recusa (política) escreveu algo",
      );
    } finally {
      await cliente.query("ROLLBACK");
    }

    // (4) Desfeitas 202 -> 200 -> 99 (-> 98): o rollback da 97 passa e apaga as duas funções.
    await cliente.query("BEGIN");
    try {
      await desfazerPosterioresNaTransacao(cliente);
      // BASELINE VERDE do O1: com as posteriores desfeitas e SEM sonda, o
      // rollback da 97 passa (nenhuma guarda dispara: nem a do hash do reemitir,
      // nem a dos dependentes) e apaga as duas portas. Sem isto, uma recusa
      // abaixo poderia ser de baseline e não do defeito das maiúsculas.
      await cliente.query("SAVEPOINT baseline");
      await cliente.query(rollback);
      const verde = await cliente.query(
        "SELECT to_regprocedure('public.is_admin_atual()') IS NULL AS some, to_regprocedure('public.rls_admin_atual()') IS NULL AS some2",
      );
      assert.deepEqual(
        verde.rows[0],
        { some: true, some2: true },
        "baseline do O1 não está verde: o rollback da 97 não passou sem sonda",
      );
      await cliente.query("ROLLBACK TO SAVEPOINT baseline");

      // O1: o plpgsql não distingue maiúsculas de minúsculas, então uma função
      // futura que chame `PUBLIC.IS_ADMIN_ATUAL()` (ou RLS_ADMIN_ATUAL) é
      // dependente do mesmo jeito. A guarda do rollback da 97 busca no corpo
      // VIVO sem distinguir caixa: o rollback RECUSA pela guarda de DEPENDÊNCIA
      // (não pela do hash), nomeando a função, sem escrever. Com a busca antiga
      // (~) o rollback PASSA e apaga a porta por baixo da função: a mensagem
      // do assert abaixo diz isso. (Política não tem este caso: pg_get_expr
      // devolve o nome já em minúsculas.)
      for (const corpo of [
        "PERFORM PUBLIC.IS_ADMIN_ATUAL();",
        "PERFORM Public.Rls_Admin_Atual();",
      ]) {
        await cliente.query("SAVEPOINT maiusculas");
        await cliente.query(
          `CREATE FUNCTION public.zz_o1_dependente_em_maiusculas() RETURNS void
             LANGUAGE plpgsql AS $f$ BEGIN ${corpo} END $f$`,
        );
        const antesO1 = await digitalDoRollback(cliente);
        await cliente.query("SAVEPOINT recusa");
        let mensagem = null;
        try {
          await cliente.query(rollback);
        } catch (e) {
          mensagem = e.message;
          await cliente.query("ROLLBACK TO SAVEPOINT recusa");
        }
        assert.notEqual(
          mensagem,
          null,
          `O1 VERMELHO: o rollback da 97 PASSOU com a função em maiúsculas (${corpo}) — a guarda não viu a dependência`,
        );
        assert.match(
          mensagem,
          /^B1_BASELINE_DIVERGENT: funções fora da 20261197000000 ainda usam/,
          `O1: recusou por outra guarda que não a de dependência: ${mensagem}`,
        );
        assert.ok(
          mensagem.includes("public.zz_o1_dependente_em_maiusculas()"),
          mensagem,
        );
        console.log(`    (6b/O1) ${corpo} -> ${mensagem.slice(0, 150)}`);
        assert.equal(
          await digitalDoRollback(cliente),
          antesO1,
          "a recusa (maiúsculas) escreveu algo",
        );
        await cliente.query("ROLLBACK TO SAVEPOINT maiusculas");
      }
      await cliente.query(rollback);
      const r = await cliente.query(
        "SELECT to_regprocedure('public.is_admin_atual()') IS NULL AS some, to_regprocedure('public.rls_admin_atual()') IS NULL AS some2",
      );
      assert.deepEqual(r.rows[0], { some: true, some2: true });
    } finally {
      await cliente.query("ROLLBACK");
    }
    // (5) I2: o que o banco RECUSA é só o rollback da 97 com algum dependente
    //     no ar (provado acima); a ORDEM entre os quatro dependentes é só
    //     recomendada (inversa da aplicação: 202, 200, 99, 98). Medido nas 120
    //     ordens: as 24 em que a 97 vem por último passam. Aqui, uma ordem
    //     fora da recomendada (98, 99, 200, 202) também passa.
    await cliente.query("BEGIN");
    try {
      // Do FIM da lista para o começo (a 208, a 204, a 98, a 99, a 200, a 202): quem
      // entra no fim de POSTERIORES_A_97 entra aqui sozinho.
      for (let i = POSTERIORES_A_97.length - 1; i >= 0; i -= 1) {
        if (await noAr(i)) await desfazer(i);
      }
      await cliente.query(rollback);
      const r = await cliente.query(
        "SELECT to_regprocedure('public.is_admin_atual()') IS NULL AS some",
      );
      assert.equal(r.rows[0].some, true);
    } finally {
      await cliente.query("ROLLBACK");
    }
    // O ROLLBACK devolveu tudo: as posteriores seguem no ar.
    for (const i of [0, 1, 2])
      assert.equal(await noAr(i), true, `a posterior ${i} sumiu`);
  },
});

async function main() {
  const url = lerDatabaseUrlEfemera();
  const cliente = new Client({ connectionString: url });
  try {
    await cliente.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  const linhas = [];
  try {
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo(cliente);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        console.error(`  FALHOU ${nome}`);
        console.error(`    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
        anexarAoSummary(
          "Prova viva do admin atual nas RPCs de dinheiro (rpc-ci)",
          linhas.join("\n"),
        );
        falhar(
          "FALHOU",
          "Uma regra do admin atual foi quebrada — ver acima qual.",
        );
      }
    }
  } finally {
    await cliente.end().catch(() => {});
  }
  console.log(
    `\n[admin-atual] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
  anexarAoSummary(
    "Prova viva do admin atual nas RPCs de dinheiro (rpc-ci)",
    `${linhas.join("\n")}\n\n**${PROVAS.length}/${PROVAS.length} provas** contra as migrations aplicadas do zero.`,
  );
}

main();
