// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm de constantes e mapas fechados do próprio arquivo, nunca de entrada externa. */
/**
 * scripts/frota/publicar-release.mjs — o portão único de publicação da frota.
 *
 * O QUE ESTES TESTES MEDEM (todas as dependências são dublês: nenhuma rede,
 * nenhum CLI, nenhum banco, nenhum SQL real):
 *  - qualquer falha de prontidão (candidato, inventário, identidade/isolamento/
 *    canônico antes do promote, ledger, prova de objetos 8e, functions,
 *    verify_jwt, loja assinante sem canal) BLOQUEIA e o promote NUNCA é
 *    chamado, mesmo com --promover; o bloqueio nomeia o alvo;
 *  - versão antiga antes do promote (ENDERECO_ANTIGO) NÃO bloqueia;
 *  - a evidência 8e só vale fresca, da loja certa, do commit com as mesmas
 *    migrations, com N>0 linhas, nenhuma ok=false e sem apply depois;
 *  - functions comparam CONJUNTOS de arquivos (falta, sobra, difere);
 *  - loja de teste (política) não é consultada no backend;
 *  - pronto + --promover chama o promote UMA vez e exige a conferência da frota
 *    e a produção oficial = deployment promovido; falha depois imprime o
 *    rollback exato para a produção anterior.
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  conferirFrota,
  inventariar,
  resolverCliVercel,
} from "../scripts/frota/conferir-frota.mjs";
import {
  CONSULTAS_DE_ROL_FECHADO,
  argumentosDoPromote,
  arquivosEsperados,
  cadernetaForaDepoisDoPromote,
  classificarFuncao,
  comandoDeConferirLogin,
  comandosDeConserto,
  decidirLote,
  evidenciaDaProva,
  importsRelativos,
  incertezaDepoisDoPromote,
  lerArgumentos,
  lerCanais,
  lerVeredicto,
  lojasDoInventario,
  lojasQueAcordaramNaPublicacao,
  migrationsDaRelease,
  problemasAntesDoPromote,
  publicarRelease,
  resumoEmJson,
  soEnderecosSemResposta,
  sondarBancoDaLoja,
  sondarCadernetaDoDeployment,
  verifyJwtDoConfig,
  versoesAplicadas,
  workflowSoGanhouLojas,
} from "../scripts/frota/publicar-release.mjs";

const SHA = "a1580759629ae0568f76923a0daff6287a21f780";
const BASE = "07a12ddd33aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OUTRO = "b".repeat(40);
const IDENT = "e".repeat(64);
const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const TESTE = "tttttttttttttttttttt";
const NOVA = "zzzzzzzzzzzzzzzzzzzz";
const DPL = "dpl_Novo123";
const DPL_ANTERIOR = "dpl_Anterior456";
const AGORA = Date.parse("2026-10-06T20:00:00Z");
const PROVA = "8e-conferir-92-a-202-aplicado";
const A8 = "8a-antes-92-a-202-objetos-e-corpos";
const B8 = "8b-papeis-contraditorios";
const K8 = "8k-subtotal-divergente-ou-vazia-provada";
// A conferência de subtotal ANTIGA (legada): o portão não a usa mais.
const C8_LEGADA = "8c-subtotal-divergente";
const TOPO = "c".repeat(40);
// O lote da migration 20261203000000 (cupons desligados, #645): consulta do lote (DEPOIS) e de ausência (ANTES).
const A10 = "10a-conferir-cupons-desligados-aplicado";
const B10 = "10b-antes-cupons-desligados-gatilho-e-corpo";
// O lote da migration 20261204000000 (a venda do balcão se anula no mesmo dia): consulta do lote (DEPOIS) e de ausência (ANTES).
const A11 = "11a-conferir-anular-venda-presencial-aplicado";
const B11 = "11b-antes-anular-venda-presencial-funcao-ausente";
// O lote das migrations 20261205000000 e 20261206000000 (o cupom preso diz quando a vaga volta; a vaga do pedido nunca cobrado volta em 1 h): consulta do lote (DEPOIS) e de ausência (ANTES).
const A12 = "12a-conferir-cupom-preso-aplicado";
const B12 = "12b-antes-cupom-preso-funcoes-ausentes";
// O lote da migration 20261207000000 (a coluna duplicada de contagem de uso do cupom e apagada): consulta do lote (DEPOIS) e a do ANTES (aqui o contrario do precedente: a coluna tem de estar PRESENTE e zerada).
const A14 = "14a-conferir-contador-duplicado-apagado";
const B14 = "14b-antes-contador-duplicado-coluna-presente-e-zerada";
// O lote da migration 20261208000000 (o checkout mostra os cupons da cliente): consulta do lote (DEPOIS) e de ausência (ANTES).
const A15 = "15a-conferir-cupons-do-checkout-aplicado";
const B15 = "15b-antes-cupons-do-checkout-pecas-ausentes";
// O lote das migrations 20261209000000 e 20261210000000 (o cupom do PIX anulado volta em minutos): consulta do lote (DEPOIS) e de ausência (ANTES).
const A16 = "16a-conferir-pix-anulado-aplicado";
const B16 = "16b-antes-pix-anulado-foto-ausente";
// O lote das migrations 20261212000000, 20261213000000 e 20261214000000 (o estoque do painel segue UMA regra; cada uma só troca o corpo de UMA função): consulta do lote (DEPOIS) e a do ANTES (os corpos vigentes).
const A17 = "17a-conferir-estoque-do-painel-aplicado";
const B17 = "17b-antes-estoque-do-painel-corpos-vigentes";
// O lote da migration 20261215000000 (a política de devolução não mostra quem a editou, achado L): consulta do lote (DEPOIS) e a do ANTES (SELECT da tabela inteira).
const A19 = "19a-conferir-politica-devolucao-aplicado";
const B19 = "19b-antes-politica-devolucao-grant-de-tabela";
// O lote da migration 20261216000000 (o cliente apaga a foto de devolução que não usou): consulta do lote (DEPOIS) e a do ANTES (nenhuma política de DELETE).
const A20 = "20a-conferir-fotos-da-devolucao-aplicado";
const B20 = "20b-antes-fotos-da-devolucao-sem-delete";
// O lote da migration 20261217000000 (o e-mail da loja tem teto e o codigo do convidado nao se queima): consulta do lote (DEPOIS) e a do ANTES (corpos vigentes).
const A21 = "21a-conferir-teto-de-email-aplicado";
const B21 = "21b-antes-teto-de-email-corpos-vigentes";
// O lote das migrations 20261218000000 + 20261218000100 + 20261219000000 (as portas pequenas do banco): consulta do lote (DEPOIS) e a do ANTES (estado vigente).
const A22 = "22a-conferir-portas-do-banco-aplicado";
const B22 = "22b-antes-portas-do-banco-estado-vigente";
// O lote da migration 20261220000000 (a consulta antiga de pedido por codigo fecha para o visitante): consulta do lote (DEPOIS) e a do ANTES (a v1 ainda aberta).
const A23 = "23a-conferir-consulta-antiga-de-pedido-fechada";
const B23 = "23b-antes-consulta-antiga-de-pedido-aberta";
// O lote da migration 20261221000000 (a media de avaliacoes e o voto util fecham para o visitante): consulta do lote (DEPOIS) e a do ANTES (as duas funcoes ainda abertas).
const A24 = "24a-conferir-avaliacoes-fechadas-ao-visitante";
const B24 = "24b-antes-avaliacoes-abertas-ao-visitante";
// O lote da migration 20261222000000 (a media de avaliacoes so responde ao administrador): consulta do lote (DEPOIS: corpo novo, guarda, ACL fechada) e a do ANTES (o corpo da baseline, sem a guarda).
const A25 = "25a-conferir-media-de-avaliacoes-so-admin";
const B25 = "25b-antes-media-de-avaliacoes-sem-guarda";
// O lote da migration 20261223000000 (o voto util so vale em avaliacao que o publico ve): consulta do lote (DEPOIS: corpo novo, guarda de status, ACL fechada) e a do ANTES (o corpo da 20261050000000, sem a guarda).
const A26 = "26a-conferir-voto-util-so-em-avaliacao-publica";
const B26 = "26b-antes-voto-util-sem-guarda-de-status";
const A27 = "27a-conferir-avaliacao-nasce-sem-resposta-da-loja";
const B27 = "27b-antes-avaliacao-aceita-resposta-forjada";
// O lote das migrations 20261227000000 e 20261228000000 (os numeros do painel: crm_visao e painel_inicio): consulta do lote (DEPOIS: os dois corpos novos, o corte na mesma hora, ACL fechada) e a do ANTES (os dois corpos vigentes).
const A30 = "30a-conferir-numeros-do-painel-aplicado";
const B30 = "30b-antes-numeros-do-painel-corpos-vigentes";
// O lote da migration 20261232000000 (a grade do CRM mede a recencia do mesmo instante da lista; so depois da 20261227000000): consulta do lote (DEPOIS: o corpo novo, a ancora de agora, ACL fechada) e a do ANTES (o corpo da 20261227000000, sem a ancora).
const A33 = "33a-conferir-grade-do-crm-aplicado";
const B33 = "33b-antes-grade-do-crm-corpo-vigente";
// O lote da migration 20261229000000 (o endereco da compra fica no pedido): consulta do lote (DEPOIS: os dois corpos novos, a copia antes do pedido, ACL de sempre) e a do ANTES (os corpos da 20261174000000, sem a copia).
const A31 = "31a-conferir-endereco-da-compra-fica-no-pedido";
const B31 = "31b-antes-endereco-da-compra-so-no-ponteiro";
// O lote da migration 20261225000000 (o reembolso da devolucao so e liberado quando o dinheiro sai): consulta do lote (DEPOIS: tres corpos novos, aviso pelo estado real, ACL fechada, gatilho ligado) e a do ANTES (o corpo da 20261175000000, que avisa liberado na conclusao).
const A28 = "28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro";
const B28 = "28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao";
// O lote da migration 20261226000000 (a reemissao do reembolso consulta o MP antes de pagar de novo): consulta do lote (DEPOIS: tres corpos novos, ACL por papel, tabela de diagnostico fechada) e a do ANTES (as funcoes novas ausentes e os corpos que a migration chama conhecidos).
const A29 = "29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes";
const B29 = "29b-antes-reemissao-do-reembolso-base-conhecida";
// O lote das migrations 20261230000000 e 20261231000000 (a busca de clientes: get_admin_customers_paged e crm_clientes): consulta do lote (DEPOIS: os dois corpos novos, a regra no corpo, ACL fechada) e a do ANTES (os dois corpos vigentes).
const A32 = "32a-conferir-busca-de-clientes-aplicado";
const B32 = "32b-antes-busca-de-clientes-corpos-vigentes";
// O lote da migration 20261234000000 (o lucro so conta produto com custo: get_admin_analytics_v2): consulta do lote (DEPOIS: o corpo novo, a regra no corpo, ACL fechada) e a do ANTES (o corpo vigente da 20261214000000).
const A35 = "35a-conferir-lucro-so-com-custo-aplicado";
const B35 = "35b-antes-lucro-so-com-custo-corpo-vigente";
// O lote da migration 20261235000000 (a venda repetida do balcao devolve a venda feita: registrar_venda_presencial): consulta do lote (DEPOIS: o corpo novo, a trava pela chave no corpo, atributos, ACL so para authenticated) e a do ANTES (o corpo vigente da 20261199000000).
const A36 = "36a-conferir-venda-repetida-do-balcao-aplicado";
const B36 = "36b-antes-venda-repetida-do-balcao-corpo-vigente";
// O lote da migration 20261236000000 (a compra que da R$ 0,00 nao se paga pelo app: create_marketplace_order_v24): consulta do lote (DEPOIS: o corpo novo, a recusa no corpo, atributos, ACL de sempre) e a do ANTES (o corpo vigente da 20261229000000).
const A37 = "37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado";
const B37 = "37b-antes-compra-de-zero-reais-nao-se-paga-pelo-app-corpo-vigente";
// O lote da migration 20261238000000 (a cliente pede a exclusao da conta e a correcao do e-mail: a tabela pedidos_de_privacidade, ADITIVA, nao reaplicavel): consulta do lote (DEPOIS: a tabela inteira e fechada, politicas, privilegios, funcao do gatilho e gatilho) e a do ANTES (nada existe, dependencias de pe e o REFERENCES do postgres em auth.users).
const A39 = "39a-conferir-pedidos-de-privacidade-aplicado";
const B39 = "39b-antes-pedidos-de-privacidade-objetos-ausentes";
// O lote da migration 20261239000000 (a identidade legal da loja: razao social, CNPJ/CPF e e-mail de atendimento; upsert_store_config, as tres colunas de store_config e a v_store_config): consulta do lote (DEPOIS: o corpo novo, os tres CASE, as colunas, as CHECK, a view de 45 colunas com as opcoes e o ACL) e a do ANTES (o corpo vigente da 20261199000000, as colunas ausentes, a view de 42 colunas com o ACL que o rollback devolve).
const A40 = "40a-conferir-identidade-legal-da-loja-aplicado";
const B40 = "40b-antes-identidade-legal-da-loja-base-vigente";
// O lote da migration 20261240000000 (a cliente e avisada quando a loja responde a pergunta dela: as DUAS sobrecargas de answer_question_atomic): consulta do lote (DEPOIS: os dois corpos novos, o aviso no sino sem o log de push, atributos, ACL fechada) e a do ANTES (os dois corpos vigentes, da 20261065000000 e da 20261064000000).
const A41 = "41a-conferir-pergunta-respondida-avisa-a-cliente-aplicado";
const B41 = "41b-antes-pergunta-respondida-corpos-vigentes";
const A43 = "43a-conferir-reembolso-em-duvida-aplicado";
const B43 = "43b-antes-reembolso-em-duvida-base-vigente";
// O lote da migration 20261242000000 (o lucro usa o custo do dia da venda: tabela lateral, gatilho, get_admin_analytics_v2 e fin_dre): consulta do lote (DEPOIS: tres corpos, atributos, ACL, tabela so do servidor, gatilho ligado, fora do realtime) e a do ANTES (os dois corpos vigentes e o gatilho ausente).
const A45 = "45a-conferir-custo-do-dia-aplicado";
const B45 = "45b-antes-custo-do-dia-base-vigente";
// O lote da migration 20261243000000 (desfazer o recebimento recusa pedido com devolucao viva: SO o corpo de registrar_pagamento_recebido): consulta do lote (DEPOIS: o corpo novo, atributos, ACL, a frase e a ordem da trava) e a do ANTES (o corpo vigente da 20261197000000, atributos, ACL, as duas funcoes de admin e as 14 colunas).
const A46 = "46a-conferir-desfazer-recebimento-aplicado";
const B46 = "46b-antes-desfazer-recebimento-base-vigente";
// O lote da migration 20261244000000 (a loja escolhe como entrega na cidade e em quantos dias: v23, v24 e upsert_store_config trocam de corpo, duas colunas novas em store_config, a trigger do So retiro e a view de 47 colunas): consulta do lote (DEPOIS: os tres corpos, atributos, ACL, colunas e CHECK, trigger, view) e a do ANTES (os tres corpos vigentes, as colunas e a trigger ausentes, a view de 45 colunas).
const A47 = "47a-conferir-a-loja-escolhe-como-entrega-aplicado";
const B47 = "47b-antes-a-loja-escolhe-como-entrega-base-vigente";
const A48 = "48a-conferir-lucro-com-desconto-aplicado";
const B48 = "48b-antes-lucro-com-desconto-base-vigente";
const A49 = "49a-conferir-lancamento-idempotente-aplicado";
const B49 = "49b-antes-lancamento-idempotente-base-vigente";
const A50 = "50a-conferir-nota-interna-do-pedido-aplicado";
const B50 = "50b-antes-nota-interna-do-pedido-base-vigente";
const A51 = "51a-conferir-notes-do-pedido-fechada-aplicado";
const B51 = "51b-antes-notes-do-pedido-base-vigente";
const A53 = "53a-conferir-faturamento-potencial-aplicado";
const A54 = "54a-conferir-lucro-do-estoque-aplicado";
const A55 = "55a-conferir-intencao-do-caixa-aplicado";
const A56 = "56a-conferir-motivo-da-recusa-do-cartao-aplicado";
const A57 = "57a-conferir-pagamento-adiantado-e-estorno-aplicado";
const A58 = "58a-conferir-total-do-balcao-aplicado";
const A59 = "59a-conferir-online-sem-forma-aplicado";
const A61 = "61a-conferir-icones-das-categorias-aplicado";
const A52 = "52a-conferir-motivo-do-balcao-privado-aplicado";
const B52 = "52b-antes-motivo-do-balcao-base-vigente";
// O lote da migration 20261233000000 (o sino do pedido de retirada fala de retirada: notifica_cliente_de_mudanca_de_status): consulta do lote (DEPOIS: o corpo novo, o texto da retirada e o da entrega, atributos, gatilho ligado, ACL de hoje) e a do ANTES (o corpo vigente da 20261026000000).
const A34 = "34a-conferir-sino-da-retirada-aplicado";
const B34 = "34b-antes-sino-da-retirada-corpo-vigente";
// O lote da migration 20261237000000 (a lojista renomeia e apaga categoria sem deixar produto orfao: renomear_categoria, apagar_categoria_vazia, categorias_com_uso e as oito auxiliares): consulta do lote (DEPOIS: os tres corpos novos, atributos, EXECUTE, auxiliares fechadas, gatilho do produto ligado) e a do ANTES (as onze funcoes ainda ausentes e as dependencias de pe).
const A38 = "38a-conferir-gestao-de-categorias-aplicado";
const B38 = "38b-antes-gestao-de-categorias-funcoes-ausentes";

const politica = {
  projetoVercel: { id: "prj_X", time: "team_Y" },
  lojasSemBackendGerenciado: [],
  enderecosEsperados: [{ dominio: "manut.vercel.app", estado: "manutencao" }],
  migrationsForaDaRelease: [{ versao: "20261201000000" }],
};
const canais = {
  ramoDaRelease: "claude/app-major-upgrade-wmc8x2",
  funcoesNaoPublicadas: ["send-order-whatsapp"],
  validadeDaEvidenciaHoras: 6,
  provasDeObjetos: [
    {
      consulta: PROVA,
      versoes: ["20261192000000"],
      backfillLedger: "92-202",
      ausenciaConfirmadaPor: A8,
      conferenciasAntesDoApply: [A8, B8, K8],
    },
  ],
  canais: {
    [CAF]: {
      nome: "IKCOUS",
      migrations: "ikcous-publicada",
      functions: "ikcous-publicada",
      projetosNoMesmoBanco: ["loja"],
      functionsPublicaveis: ["criar-pagamento", "webhook-mercadopago"],
    },
    [SAVY]: {
      nome: "Savy",
      migrations: "savy",
      functions: "savy",
      projetosNoMesmoBanco: [],
      functionsPublicaveis: ["criar-pagamento", "webhook-mercadopago"],
    },
  },
};

function versao(sha = SHA) {
  return JSON.stringify({
    version: `1.5.18-sha.${sha.slice(0, 7)}-identity.${IDENT}`,
    codeVersion: "1.5.18",
    codeSha: sha,
    identityRevision: IDENT,
    source: "database",
    promotable: true,
  });
}

function sonda(dominio, ref, titulo, sha = SHA) {
  return {
    dominio,
    versao: { codeSha: sha },
    ficha: {
      status: 200,
      caderneta: "hit",
      titulo,
      refs: [ref],
      estavel: true,
    },
  };
}

const ARQUIVO_NOTAS = "src/novidades/notas-das-versoes.json";
const NOTA_VALIDA = {
  titulo: "Atualização do app",
  novidades: [],
  correcoes: ["Correções de estabilidade."],
  melhorias: [],
};

// Árvores de arquivos por commit. criar-pagamento importa _shared/mp.ts; a
// release mudou criar-pagamento/index.ts e acrescentou _shared/novo.ts.
const ARVORE = {
  [SHA]: {
    [ARQUIVO_NOTAS]: JSON.stringify({ "1.5.18": NOTA_VALIDA }),
    "supabase/functions/criar-pagamento/index.ts":
      'import { a } from "../_shared/mp.ts";\nimport "../_shared/novo.ts";\n// novo',
    "supabase/functions/_shared/mp.ts": "export const a = 1;",
    "supabase/functions/_shared/novo.ts": "export {};",
    "supabase/functions/calculate-shipping/index.ts": "frete",
    "supabase/functions/webhook-mercadopago/index.ts": "wh",
    "supabase/config.toml":
      '[functions."webhook-mercadopago"]\nverify_jwt = false\n',
  },
  [BASE]: {
    "supabase/functions/criar-pagamento/index.ts":
      'import { a } from "../_shared/mp.ts";\n// velho',
    "supabase/functions/_shared/mp.ts": "export const a = 1;",
    "supabase/functions/calculate-shipping/index.ts": "frete",
    "supabase/functions/webhook-mercadopago/index.ts": "wh",
  },
};
const MIGRATIONS = {
  [SHA]: [
    "20261190000000_a.sql",
    "20261192000000_b.sql",
    "20261201000000_fora.sql",
    "rollback-manual-20261192000000_b.sql",
  ],
  [BASE]: ["20261190000000_a.sql"],
};

function pacoteEmDia(nome) {
  return arquivosEsperados(nome, (c) => ARVORE[SHA][c] ?? null);
}

function log8e(ref, sha, okFalse = 0, linhas = 61) {
  return logConsulta(PROVA, ref, sha, okFalse, linhas);
}

// As consultas de ROL FECHADO (9a, 8e) só valem como evidência com ` rol=ok` no
// veredito (a resposta foi EXATAMENTE o rol); o helper imprime como o
// conferir-banco.cjs imprime. `rol` explícito sobrescreve (null = veredito ANTIGO, sem o campo).
function logConsulta(
  consulta,
  ref,
  sha,
  okFalse = 0,
  linhas = 10,
  rol = undefined,
) {
  const campo =
    rol === null
      ? ""
      : rol !== undefined
        ? ` rol=${rol}`
        : CONSULTAS_DE_ROL_FECHADO.has(consulta)
          ? " rol=ok"
          : "";
  return `algo\nVEREDITO-CONSULTA consulta=${consulta} ref=${ref} sha=${sha} linhas=${linhas} ok_false=${okFalse} ok_nao_booleano=0${campo}\n`;
}

/** Run verde de `conferir <consulta> em <projeto>` (databaseId próprio). */
function runConferir(
  id,
  consulta,
  projeto,
  createdAt = "2026-10-06T19:00:00Z",
) {
  return {
    databaseId: id,
    displayTitle: `conferir ${consulta} em ${projeto}`,
    headSha: OUTRO,
    createdAt,
    conclusion: "success",
    status: "completed",
  };
}

/** A saída REAL do `supabase migration list` 2.118 (tabela; o `-o json` é ignorado). */
function tabelaDoLedger(versoes) {
  return [
    "",
    "  ",
    "   Local | Remote           | Time (UTC)            ",
    "  -------|------------------|-----------------------",
    ...versoes.map((v) => `   \` \`   | \`${v}\` | \`${v}\`      `),
    "",
  ].join("\n");
}

/** As linhas de comando (`gh …`) que o relatório manda colar. */
const comandosGh = (relatorio) =>
  relatorio.split("\n").filter((l) => l.startsWith("gh "));

/** Dependências dublês; `ajuste` sobrescreve o estado por cenário. */
function deps(ajuste = {}) {
  const chamadas = {
    promover: [],
    migrationList: [],
    baixar: [],
    conferir: [],
  };
  const estado = {
    ledger: {
      [CAF]: ["20261190000000", "20261192000000"],
      [SAVY]: ["20261190000000", "20261192000000"],
    },
    noAr: {
      [CAF]: {
        "criar-pagamento": pacoteEmDia("criar-pagamento"),
        "calculate-shipping": pacoteEmDia("calculate-shipping"),
        "webhook-mercadopago": pacoteEmDia("webhook-mercadopago"),
      },
      [SAVY]: {
        "criar-pagamento": pacoteEmDia("criar-pagamento"),
        "calculate-shipping": pacoteEmDia("calculate-shipping"),
        "webhook-mercadopago": pacoteEmDia("webhook-mercadopago"),
      },
    },
    verifyJwt: { "webhook-mercadopago": false },
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports"),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
    vercelOk: true,
    completo: true,
    producaoOficial: DPL_ANTERIOR,
    candidato: {
      id: DPL,
      url: "cand.vercel.app",
      target: "production",
      readyState: "READY",
      projectId: "prj_X",
    },
    versaoCandidato: versao(),
    pedidosAoCandidato: [],
    semPorteiroNoCandidato: false,
    falhaNaRaizDoCandidato: false,
    // O "/" do candidato (endereço .vercel.app que não é loja): o porteiro
    // pergunta à caderneta, ela não conhece o endereço e o 503 `sem-loja` sai
    // com `x-ikcous-caderneta: miss`. Um teste troca a resposta inteira aqui.
    raizDoCandidato: {
      status: 503,
      headers: {
        "x-ikcous-porteiro": "sem-loja",
        "x-ikcous-caderneta": "miss",
      },
    },
    classesAntes: [
      { dominio: "savycollection.vercel.app", classe: "ENDERECO_ANTIGO" },
      { dominio: "ickous-marketplace.vercel.app", classe: "OK" },
    ],
    posOk: true,
    producaoDepois: DPL,
    runsConferir: [
      {
        databaseId: 11,
        displayTitle: `conferir ${PROVA} em savy`,
        headSha: OUTRO,
        createdAt: "2026-10-06T19:00:00Z",
        conclusion: "success",
        status: "completed",
      },
    ],
    runsAplicar: [
      {
        databaseId: 9,
        displayTitle: "aplicar em savy: 20261192000000_b.sql",
        createdAt: "2026-10-06T18:00:00Z",
        conclusion: "success",
        status: "completed",
      },
    ],
    logs: { 11: log8e(SAVY, OUTRO) },
    arvoreIgual: true,
    topo: TOPO,
    ...ajuste,
  };
  const d = {
    politica,
    canais,
    agora: () => AGORA,
    fetchImpl: async (url, init) => {
      const u = new URL(url);
      estado.pedidosAoCandidato.push({
        caminho: u.pathname,
        headers: init?.headers ?? null,
      });
      // "/" do candidato: o middleware (porteiro) responde com o selo, mesmo
      // para um endereço que não é loja (`sem-loja`).
      if (u.pathname === "/" && estado.falhaNaRaizDoCandidato)
        throw new TypeError("fetch failed");
      if (u.pathname === "/")
        return new Response("<html></html>", {
          status: estado.semPorteiroNoCandidato
            ? 200
            : estado.raizDoCandidato.status,
          headers: estado.semPorteiroNoCandidato
            ? {}
            : estado.raizDoCandidato.headers,
        });
      return new Response(estado.versaoCandidato, { status: 200 });
    },
    vercelApi: async () => estado.candidato,
    inventariar: async () => ({
      origem: "vercel",
      completo: estado.completo,
      motivoParcial: estado.completo ? null : "lista incompleta",
      dominios: estado.sondas.map((s) => s.dominio),
      vercel: estado.vercelOk
        ? { ok: true, producaoOficial: estado.producaoOficial }
        : { ok: false, erro: "contrato quebrado" },
      sondas: estado.sondas,
    }),
    conferirFrota: async (_p, _sha, inventario) => {
      chamadas.conferir.push(inventario ? "antes" : "depois");
      if (inventario)
        return {
          ok: false,
          resultados: estado.classesAntes,
          relatorio: "(antes)",
        };
      return {
        ok: estado.posOk,
        resultados: [],
        relatorio: "(relatório da frota)",
        vercel: { ok: true, producaoOficial: estado.producaoDepois },
      };
    },
    promover: async (id) => {
      chamadas.promover.push(id);
    },
    listarMigrationsNoSha: async (sha) => MIGRATIONS[sha] ?? [],
    listarFuncoesNoSha: async () => [
      "_shared",
      "criar-pagamento",
      "calculate-shipping",
      "webhook-mercadopago",
      "send-order-whatsapp",
    ],
    lerArquivoNoSha: (sha, caminho) => ARVORE[sha]?.[caminho] ?? null,
    arvoreIgual: async (a, b, caminhos) =>
      typeof estado.arvoreIgual === "function"
        ? estado.arvoreIgual(a, b, caminhos)
        : estado.arvoreIgual,
    topoDoRamo: async () => {
      if (estado.topo instanceof Error) throw estado.topo;
      return estado.topo;
    },
    listarRuns: async (wf) =>
      wf === "conferir-banco-da-loja.yml"
        ? estado.runsConferir
        : estado.runsAplicar,
    logDoRun: async (id) => estado.logs[id] ?? "",
    migrationList: async (ref) => {
      chamadas.migrationList.push(ref);
      if (!estado.ledger[ref]) throw new Error("sem acesso");
      return tabelaDoLedger(estado.ledger[ref]);
    },
    listarFuncoes: async (ref) =>
      Object.keys(estado.noAr[ref] ?? {}).map((slug) => ({
        slug,
        verify_jwt: estado.verifyJwt[slug] ?? true,
      })),
    baixarFuncao: async (ref, nome) => {
      chamadas.baixar.push(`${ref}:${nome}`);
      return [...estado.noAr[ref][nome]].map(([caminho, conteudo]) => ({
        caminho,
        conteudo,
      }));
    },
  };
  return { d, chamadas, estado };
}

const executar = (d, promover = false) =>
  publicarRelease({ sha: SHA, deploymentId: DPL, promover }, d);

// As notas vêm da mesma árvore falsa por SHA que as functions: nenhum arquivo
// local nem serviço real decide se esta release pode ser publicada.
for (const campo of ["novidades", "correcoes", "melhorias"]) {
  for (const promover of [false, true]) {
    Deno.test(`nota da versão válida em ${campo}: ${promover ? "promove" : "ensaio só lê"}`, async () => {
      const { d, chamadas } = deps();
      const ler = d.lerArquivoNoSha;
      d.lerArquivoNoSha = (sha, caminho) => {
        if (caminho !== ARQUIVO_NOTAS) return ler(sha, caminho);
        assertEquals(sha, SHA);
        return JSON.stringify({
          "1.5.18": {
            titulo: "Atualização do app",
            novidades: [],
            correcoes: [],
            melhorias: [],
            [campo]: ["Correções de estabilidade."],
          },
        });
      };
      const r = await executar(d, promover);
      assertEquals(r.codigo, 0, r.relatorio);
      assertEquals(chamadas.promover, promover ? [DPL] : []);
      assertStringIncludes(r.relatorio, "- nota da versão: OK: 1.5.18");
      assertStringIncludes(r.relatorio, ARQUIVO_NOTAS);
      assertEquals(r.notasDaVersao, {
        ok: true,
        versao: "1.5.18",
        arquivo: ARQUIVO_NOTAS,
        problemas: [],
      });
    });
  }
}

for (const [nome, conteudo, falta] of [
  ["sem arquivo", null, "arquivo ausente"],
  [
    "sem a versão",
    JSON.stringify({ "1.5.17": NOTA_VALIDA }),
    "entrada ausente",
  ],
  [
    "título vazio",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, titulo: " \n\t " } }),
    "titulo",
  ],
  [
    "sem nenhum item",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, correcoes: [] } }),
    "ao menos um item",
  ],
  ["JSON inválido", "{", "JSON inválido"],
  ["raiz nula", "null", "objeto"],
  ["raiz como lista", "[]", "objeto"],
  ["entrada nula", JSON.stringify({ "1.5.18": null }), "objeto"],
  ["entrada como lista", JSON.stringify({ "1.5.18": [] }), "objeto"],
  [
    "lista ausente",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, novidades: undefined } }),
    "novidades",
  ],
  [
    "lista malformada",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, novidades: "texto" } }),
    "novidades",
  ],
  [
    "item vazio mesmo com outra lista válida",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, novidades: [" \t "] } }),
    "novidades",
  ],
  [
    "item que não é texto",
    JSON.stringify({ "1.5.18": { ...NOTA_VALIDA, melhorias: [42] } }),
    "melhorias",
  ],
]) {
  for (const promover of [false, true]) {
    Deno.test(`nota da versão BLOQUEIA ${nome}: ${promover ? "promoção" : "ensaio"} preserva o resto do relatório`, async () => {
      const { d, chamadas } = deps();
      const ler = d.lerArquivoNoSha;
      d.lerArquivoNoSha = (sha, caminho) =>
        caminho === ARQUIVO_NOTAS ? conteudo : ler(sha, caminho);
      const r = await executar(d, promover);
      assertEquals(r.codigo, 1, r.relatorio);
      assertEquals(chamadas.promover, []);
      assertStringIncludes(r.relatorio, "- nota da versão: BLOQUEADO");
      const bloqueio = r.bloqueios.find((b) => b.alvo === ARQUIVO_NOTAS);
      assert(bloqueio, JSON.stringify(r.bloqueios));
      for (const trecho of [
        "1.5.18",
        ARQUIVO_NOTAS,
        falta,
        "Exemplo mínimo aceito",
        '"titulo"',
        "Correções de estabilidade.",
      ])
        assertStringIncludes(bloqueio.motivo, trecho);
      assertEquals(r.notasDaVersao.ok, false);
      assertEquals(r.notasDaVersao.versao, "1.5.18");
      assertStringIncludes(r.relatorio, "## 2. Inventário oficial");
      assertStringIncludes(r.relatorio, "## 3. Prontidão das lojas assinantes");
      assertStringIncludes(r.relatorio, "- functions: 3 em dia");
      assertEquals(chamadas.conferir, ["antes"]);
      assertEquals(
        [...new Set(chamadas.migrationList)].sort(),
        [CAF, SAVY].sort(),
      );
    });
  }
}

Deno.test("nota da versão usa o núcleo semver do candidato, sem SHA nem identidade", async () => {
  const { d } = deps({
    versaoCandidato: versao().replaceAll("1.5.18", "1.5.19"),
  });
  const sem = await executar(d);
  assertEquals(sem.codigo, 1, sem.relatorio);
  assertStringIncludes(sem.relatorio, "1.5.19");
  const ler = d.lerArquivoNoSha;
  d.lerArquivoNoSha = (sha, caminho) =>
    caminho === ARQUIVO_NOTAS
      ? JSON.stringify({ "1.5.19": NOTA_VALIDA })
      : ler(sha, caminho);
  const com = await executar(d);
  assertEquals(com.codigo, 0, com.relatorio);
  assertEquals(com.notasDaVersao.versao, "1.5.19");
});

Deno.test("nota da versão com falha de leitura bloqueia e ainda mostra o backend pendente", async () => {
  const { d, chamadas } = deps({ runsConferir: [] });
  const ler = d.lerArquivoNoSha;
  d.lerArquivoNoSha = (sha, caminho) => {
    if (caminho === ARQUIVO_NOTAS) throw new Error("leitura falhou");
    return ler(sha, caminho);
  };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assertStringIncludes(r.relatorio, "arquivo não pôde ser lido");
  assert(r.bloqueios.some((b) => b.alvo.includes(SAVY)));
  assertStringIncludes(r.relatorio, "Próximo passo seguro");
  assertStringIncludes(r.relatorio, `-f "consulta=${PROVA}"`);
});

Deno.test("PRONTO com candidato VÁLIDO: ensaio não promove, mostra o comando e versão antiga não bloqueia", async () => {
  const { d, chamadas } = deps();
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assertStringIncludes(r.relatorio, "OK: cand.vercel.app");
  assertStringIncludes(
    r.relatorio,
    `--sha ${SHA} --deployment ${DPL} --promover`,
  );
  assertEquals(chamadas.conferir, ["antes"]);
  assertEquals([...new Set(chamadas.migrationList)].sort(), [CAF, SAVY].sort());
});

Deno.test("exceção sintética da política nunca é consultada no backend", async () => {
  const { d, chamadas, estado } = deps();
  d.politica = {
    ...politica,
    lojasSemBackendGerenciado: [{ ref: TESTE, nome: "Loja Sintética" }],
  };
  estado.sondas.push(
    sonda("loja-sintetica.vercel.app", TESTE, "Loja Sintética", BASE),
  );
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assert(!chamadas.migrationList.includes(TESTE));
  assert(!chamadas.baixar.some((b) => b.startsWith(TESTE)));
  assert(
    chamadas.migrationList.includes(SAVY) &&
      chamadas.migrationList.includes(CAF),
  );
});

// ---- lacuna no ledger: nunca reaplicar o que já está no banco (correção da coordenação, 06/10)
const LEDGER_CAF_SEM_92 = {
  [CAF]: ["20261190000000"],
  [SAVY]: ["20261190000000", "20261192000000"],
};
const LEDGER_SAVY_SEM_92 = {
  [CAF]: ["20261190000000", "20261192000000"],
  [SAVY]: ["20261190000000"],
};

Deno.test("CAF com schema ÍNTEGRO (8e verde) e ledger faltando: só prova+backfill do registro, NENHUM apply", async () => {
  const { d, chamadas } = deps({
    ledger: LEDGER_CAF_SEM_92,
    runsConferir: [
      runConferir(11, PROVA, "savy"),
      runConferir(21, PROVA, "ikcous-publicada"),
    ],
    logs: { 11: log8e(SAVY, OUTRO), 21: log8e(CAF, OUTRO) },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes(CAF) && b.motivo.includes("BACKFILL"),
    ),
    JSON.stringify(r.bloqueios),
  );
  const gh = comandosGh(r.relatorio);
  assertEquals(gh, [
    `gh workflow run conferir-banco-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "consulta=${PROVA}" -f "projeto=ikcous-publicada" -f "expected_sha=${TOPO}" -f "gravar_ledger=92-202" -f "confirmar=GRAVAR"`,
  ]);
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("CAF com ledger faltando e SEM evidência da 8e: o único comando é a 8e (nem backfill, nem apply)", async () => {
  const { d } = deps({ ledger: LEDGER_CAF_SEM_92 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  const gh = comandosGh(r.relatorio);
  assertEquals(gh, [
    `gh workflow run conferir-banco-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "consulta=${PROVA}" -f "projeto=ikcous-publicada" -f "expected_sha=${TOPO}"`,
  ]);
  assert(
    !r.relatorio.includes("aplicar-migrations.yml") &&
      !r.relatorio.includes("GRAVAR"),
  );
});

Deno.test("Savy com ledger faltando e 8e NEGATIVA sem diagnóstico: pede 8a/8b/8k (só leitura), nenhum apply", async () => {
  const { d } = deps({
    ledger: LEDGER_SAVY_SEM_92,
    logs: { 11: log8e(SAVY, OUTRO, 61) },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  const gh = comandosGh(r.relatorio);
  assertEquals(gh.length, 3, r.relatorio);
  for (const [i, c] of [A8, B8, K8].entries())
    assertStringIncludes(gh[i], `-f "consulta=${c}" -f "projeto=savy"`);
  assert(
    !r.relatorio.includes("aplicar-migrations.yml") &&
      !r.relatorio.includes("GRAVAR"),
  );
});

Deno.test("Savy com lote AUSENTE confirmado pela 8a (e 8b/8k ok): apply com nomes COMPLETOS e SHA efetivo; functions só depois", async () => {
  const { d, estado } = deps({
    ledger: LEDGER_SAVY_SEM_92,
    runsConferir: [
      runConferir(11, PROVA, "savy"),
      runConferir(31, A8, "savy"),
      runConferir(32, B8, "savy"),
      runConferir(33, K8, "savy"),
    ],
    logs: {
      11: log8e(SAVY, OUTRO, 61),
      31: logConsulta(A8, SAVY, OUTRO),
      32: logConsulta(B8, SAVY, OUTRO),
      33: logConsulta(K8, SAVY, OUTRO),
    },
  });
  estado.noAr[SAVY]["criar-pagamento"] = arquivosEsperados(
    "criar-pagamento",
    (c) => ARVORE[BASE][c] ?? null,
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  const gh = comandosGh(r.relatorio);
  assertEquals(gh, [
    `gh workflow run aplicar-migrations.yml --ref "claude/app-major-upgrade-wmc8x2" -f "projeto=savy" -f "expected_sha=${TOPO}" -f "migracoes=20261192000000_b.sql"`,
  ]);
  assertStringIncludes(r.relatorio, "SÓ depois do banco pronto");
  assert(!r.relatorio.includes("publicar-functions.yml"));
});

Deno.test("Savy: 8k POSITIVA (vazia provada) + 8a + 8b positivas e a 8c LEGADA NEGATIVA no histórico: apply — a 8c saiu do portão", async () => {
  const { d } = deps({
    ledger: LEDGER_SAVY_SEM_92,
    runsConferir: [
      runConferir(11, PROVA, "savy"),
      runConferir(31, A8, "savy"),
      runConferir(32, B8, "savy"),
      runConferir(33, K8, "savy"),
      // uma 8c legada mais NOVA que tudo e NEGATIVA (loja vazia: os controles leem 0)
      runConferir(34, C8_LEGADA, "savy", "2026-10-06T19:30:00Z"),
    ],
    logs: {
      11: log8e(SAVY, OUTRO, 61),
      31: logConsulta(A8, SAVY, OUTRO),
      32: logConsulta(B8, SAVY, OUTRO),
      33: logConsulta(K8, SAVY, OUTRO),
      34: logConsulta(C8_LEGADA, SAVY, OUTRO, 2),
    },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  const gh = comandosGh(r.relatorio);
  assertEquals(gh.length, 1, r.relatorio);
  assertStringIncludes(gh[0], "aplicar-migrations.yml");
  assertStringIncludes(gh[0], '-f "projeto=savy"');
  assert(!r.relatorio.includes(C8_LEGADA), "o relatório não cita mais a 8c");
});

Deno.test("Savy: 8k SEM evidência (8a e 8b positivas): pede SÓ a 8k, nenhum apply; veredito da 8k com rol=invalido também é sem evidência", async () => {
  for (const [rotulo, logK] of [
    ["sem run", null],
    ["rol=invalido", logConsulta(K8, SAVY, OUTRO, 0, 20, "invalido")],
    [
      "veredito antigo, sem o campo rol",
      logConsulta(K8, SAVY, OUTRO, 0, 20, null),
    ],
  ] as Array<[string, string | null]>) {
    const runs = [
      runConferir(11, PROVA, "savy"),
      runConferir(31, A8, "savy"),
      runConferir(32, B8, "savy"),
    ];
    const logs: Record<number, string> = {
      11: log8e(SAVY, OUTRO, 61),
      31: logConsulta(A8, SAVY, OUTRO),
      32: logConsulta(B8, SAVY, OUTRO),
    };
    if (logK !== null) {
      runs.push(runConferir(33, K8, "savy"));
      logs[33] = logK;
    }
    const { d } = deps({
      ledger: LEDGER_SAVY_SEM_92,
      runsConferir: runs,
      logs,
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, rotulo);
    const gh = comandosGh(r.relatorio);
    assertEquals(gh.length, 1, `${rotulo}: ${r.relatorio}`);
    assertStringIncludes(gh[0], `-f "consulta=${K8}" -f "projeto=savy"`);
    assert(!r.relatorio.includes("aplicar-migrations.yml"), rotulo);
  }
});

for (const [nome, negativa] of [
  ["8a (nem aplicado nem ausente: estado parcial)", A8],
  ["8b (papéis contraditórios)", B8],
  ["8k (subtotal divergente ou vazia provada)", K8],
]) {
  Deno.test(`Savy: 8e NEGATIVA e ${nome} com ok=false: PARADO, nenhum comando de banco`, async () => {
    const logs = {
      11: log8e(SAVY, OUTRO, 61),
      31: logConsulta(A8, SAVY, OUTRO),
      32: logConsulta(B8, SAVY, OUTRO),
      33: logConsulta(K8, SAVY, OUTRO),
    };
    const id = { [A8]: 31, [B8]: 32, [K8]: 33 }[negativa];
    logs[id] = logConsulta(negativa, SAVY, OUTRO, 2);
    const { d } = deps({
      ledger: LEDGER_SAVY_SEM_92,
      runsConferir: [
        runConferir(11, PROVA, "savy"),
        runConferir(31, A8, "savy"),
        runConferir(32, B8, "savy"),
        runConferir(33, K8, "savy"),
      ],
      logs,
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1);
    assertEquals(comandosGh(r.relatorio), [], r.relatorio);
    assert(
      r.bloqueios.some(
        (b) =>
          b.alvo.includes(SAVY) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(negativa),
      ),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("ledger completo mas 8e NEGATIVA: PARADO (o registro mente), nenhum apply nem backfill", async () => {
  const { d } = deps({ logs: { 11: log8e(SAVY, OUTRO, 3) } });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    !r.relatorio.includes("aplicar-migrations.yml") &&
      !r.relatorio.includes("GRAVAR"),
    r.relatorio,
  );
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes(SAVY) && b.motivo.includes("PARAR"),
    ),
  );
});

Deno.test("migration ausente do ledger FORA de qualquer lote: bloqueia, sem comando automático", async () => {
  const { d } = deps({
    ledger: {
      [CAF]: ["20261192000000"],
      [SAVY]: ["20261190000000", "20261192000000"],
    },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    r.bloqueios.some(
      (b) =>
        b.alvo.includes(CAF) &&
        b.motivo.includes("20261190000000") &&
        b.motivo.includes("fora de qualquer lote"),
    ),
  );
  assert(!r.relatorio.includes("aplicar-migrations.yml"));
});

Deno.test("topo do ramo não lido: bloqueia e não imprime comando nenhum", async () => {
  const { d } = deps({
    ledger: LEDGER_CAF_SEM_92,
    topo: new Error("sem rede"),
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    r.bloqueios.some(
      (b) => b.alvo.startsWith("ramo ") && b.motivo.includes("sem rede"),
    ),
  );
  assertEquals(comandosGh(r.relatorio), []);
});

Deno.test("topo com migrations diferentes da release: nenhum comando de banco; functions diferentes: nenhum de functions", async () => {
  const { d, estado } = deps({
    ledger: LEDGER_CAF_SEM_92,
    arvoreIgual: (a, _b, caminhos) =>
      a !== TOPO ||
      (!caminhos.includes("supabase/migrations") &&
        !caminhos.includes("supabase/functions")),
  });
  estado.noAr[SAVY]["criar-pagamento"] = arquivosEsperados(
    "criar-pagamento",
    (c) => ARVORE[BASE][c] ?? null,
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertStringIncludes(r.relatorio, "migrations ou consultas diferentes");
  assertStringIncludes(r.relatorio, "functions ou config.toml diferentes");
});

Deno.test("comandos nunca carregam marcador (<…>) e citam o SHA efetivo", async () => {
  for (const ajuste of [
    { ledger: LEDGER_CAF_SEM_92 },
    { ledger: LEDGER_SAVY_SEM_92, logs: { 11: log8e(SAVY, OUTRO, 61) } },
  ]) {
    const { d, estado } = deps(ajuste);
    estado.noAr[SAVY]["criar-pagamento"] = arquivosEsperados(
      "criar-pagamento",
      (c) => ARVORE[BASE][c] ?? null,
    );
    const r = await executar(d);
    const gh = comandosGh(r.relatorio);
    assert(gh.length > 0, r.relatorio);
    for (const c of gh) {
      assert(!/[<>]/.test(c), c);
      assertStringIncludes(c, `-f "expected_sha=${TOPO}"`);
    }
  }
});

Deno.test("functions NAO_PRONTAS com banco pronto: comando de functions com o SHA efetivo", async () => {
  const { d, estado } = deps();
  estado.noAr[SAVY]["criar-pagamento"] = arquivosEsperados(
    "criar-pagamento",
    (c) => ARVORE[BASE][c] ?? null,
  );
  const r = await executar(d, true);
  assertEquals(comandosGh(r.relatorio), [
    `gh workflow run publicar-functions.yml --ref "claude/app-major-upgrade-wmc8x2" -f "projeto=savy" -f "functions=criar-pagamento" -f "expected_sha=${TOPO}"`,
  ]);
});

Deno.test("decidirLote: ledger PARCIAL com a 8a dizendo AUSENTE é contradição — PARAR, não apply", () => {
  const lote = {
    consulta: PROVA,
    versoes: ["1", "2"],
    backfillLedger: "92-202",
    ausenciaConfirmadaPor: A8,
    conferenciasAntesDoApply: [A8, B8, K8],
  };
  const quando = { run: { createdAt: "2026-10-06T19:00:00Z" } };
  const pos = { estado: "POSITIVA", motivo: "ok", ...quando };
  const diagnostico = () =>
    new Map([
      [A8, pos],
      [B8, pos],
      [K8, pos],
    ]);
  const neg = { estado: "NEGATIVA", motivo: "x", ...quando };
  assertEquals(
    decidirLote({
      lote,
      faltam: ["2"],
      exigeProva: true,
      prova: neg,
      diagnostico: diagnostico(),
    }).acao,
    "PARAR",
  );
  assertEquals(
    decidirLote({
      lote,
      faltam: ["1", "2"],
      exigeProva: true,
      prova: neg,
      diagnostico: diagnostico(),
    }).acao,
    "APLICAR",
  );
  // diagnóstico mais VELHO que a prova negativa não autoriza apply
  const provaNova = { ...neg, run: { createdAt: "2026-10-06T19:30:00Z" } };
  assertEquals(
    decidirLote({
      lote,
      faltam: ["1", "2"],
      exigeProva: true,
      prova: provaNova,
      diagnostico: diagnostico(),
    }).acao,
    "CONFERIR",
  );
  assertEquals(
    decidirLote({ lote, faltam: ["1", "2"], exigeProva: false, prova: pos })
      .acao,
    "BACKFILL",
  );
  assertEquals(
    decidirLote({
      lote: { ...lote, backfillLedger: undefined },
      faltam: ["1"],
      exigeProva: false,
      prova: pos,
    }).acao,
    "PARAR",
  );
  assertEquals(
    decidirLote({
      lote: { ...lote, ausenciaConfirmadaPor: undefined },
      faltam: ["1", "2"],
      exigeProva: true,
      prova: neg,
    }).acao,
    "PARAR",
  );
  assertEquals(
    decidirLote({ lote, faltam: [], exigeProva: false, prova: undefined }).acao,
    "NADA",
  );
});

// ---- promote no Windows: nunca o vercel.cmd (execFile sem shell recusa .cmd)
Deno.test("resolverCliVercel no Windows: node + vc.js ao lado do vercel.cmd; sem vc.js lança; fora do Windows, 'vercel'", () => {
  const dirNpm = "C:\\Users\\X\\AppData\\Roaming\\npm";
  const arquivos = new Set([
    `${dirNpm}\\vercel.cmd`,
    `${dirNpm}\\node_modules\\vercel\\dist\\vc.js`,
  ]);
  const env = { Path: `C:\\Windows\\system32;${dirNpm};C:\\outro` };
  assertEquals(
    resolverCliVercel({
      env,
      plataforma: "win32",
      existe: (p) => arquivos.has(p),
      node: "C:\\node\\node.exe",
    }),
    {
      comando: "C:\\node\\node.exe",
      prefixo: [`${dirNpm}\\node_modules\\vercel\\dist\\vc.js`],
    },
  );
  // só o shim, sem o vc.js: não devolve o .cmd — lança
  assertThrows(
    () =>
      resolverCliVercel({
        env,
        plataforma: "win32",
        existe: (p) => p.endsWith("vercel.cmd"),
        node: "n",
      }),
    Error,
    "não encontrado",
  );
  assertEquals(
    resolverCliVercel({ env, plataforma: "linux", existe: () => false }),
    { comando: "vercel", prefixo: [] },
  );
});

Deno.test("argumentosDoPromote: argumentos SEPARADOS, sem shell; id fora do formato dpl_ é recusado", () => {
  const cli = {
    comando: "C:\\node\\node.exe",
    prefixo: ["C:\\npm\\node_modules\\vercel\\dist\\vc.js"],
  };
  assertEquals(argumentosDoPromote(cli, DPL, "gabriels-projects-5a19f6ee"), {
    comando: "C:\\node\\node.exe",
    args: [
      "C:\\npm\\node_modules\\vercel\\dist\\vc.js",
      "promote",
      DPL,
      "--yes",
      "--timeout",
      "5m",
      "--scope",
      "gabriels-projects-5a19f6ee",
    ],
  });
  for (const ruim of ["dpl_x & calc", "--yes", "dpl_", "", undefined])
    assertThrows(() => argumentosDoPromote(cli, ruim, "time"));
  for (const escopo of [undefined, "", "--token=x", "Time Com Espaço"])
    assertThrows(() => argumentosDoPromote(cli, DPL, escopo), Error, "escopo");
});

Deno.test("título de loja com '|' não quebra as tabelas do relatório", async () => {
  const { d, estado } = deps();
  estado.sondas[1] = sonda(
    "savycollection.vercel.app",
    SAVY,
    "Savy | Loja",
    BASE,
  );
  delete estado.ledger[SAVY];
  const r = await executar(d);
  assertStringIncludes(r.relatorio, "| Savy \\| Loja |");
  assertStringIncludes(r.relatorio, "| Savy \\| Loja (gnjsrucsmjkajijrakzr) |");
});

// ---- (1) prova de objetos 8e: ledger sozinho não basta
for (const [nome, ajuste, trecho] of [
  ["sem run da 8e da Savy", { runsConferir: [] }, "sem run"],
  [
    "run da 8e vencido (fora da validade)",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T10:00:00Z",
          conclusion: "success",
          status: "completed",
        },
      ],
    },
    "nas últimas 6 h",
  ],
  [
    "run da 8e que falhou",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:00:00Z",
          conclusion: "failure",
          status: "completed",
        },
      ],
    },
    "terminou failure",
  ],
  [
    "antigo VERDE + mais novo VERMELHO na mesma loja e consulta",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:00:00Z",
          conclusion: "success",
          status: "completed",
        },
        {
          databaseId: 13,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:40:00Z",
          conclusion: "failure",
          status: "completed",
        },
      ],
    },
    "(13) terminou failure",
  ],
  [
    "antigo VERDE + mais novo EM EXECUÇÃO",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:00:00Z",
          conclusion: "success",
          status: "completed",
        },
        {
          databaseId: 14,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:45:00Z",
          conclusion: "",
          status: "in_progress",
        },
      ],
    },
    "ainda não terminou",
  ],
  [
    "antigo VERDE + mais novo CANCELADO",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:00:00Z",
          conclusion: "success",
          status: "completed",
        },
        {
          databaseId: 15,
          displayTitle: `conferir ${PROVA} em savy`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:46:00Z",
          conclusion: "cancelled",
          status: "completed",
        },
      ],
    },
    "terminou cancelled",
  ],
  [
    "8e da OUTRA loja (título da CAF)",
    {
      runsConferir: [
        {
          databaseId: 11,
          displayTitle: `conferir ${PROVA} em ikcous-publicada`,
          headSha: OUTRO,
          createdAt: "2026-10-06T19:00:00Z",
          conclusion: "success",
          status: "completed",
        },
      ],
    },
    "sem run",
  ],
  [
    "8e com ref impresso de outra loja",
    { logs: { 11: log8e(CAF, OUTRO) } },
    "conferiu o ref",
  ],
  [
    "8e com uma linha ok=false",
    { logs: { 11: log8e(SAVY, OUTRO, 1) } },
    "ok=false",
  ],
  [
    "8e com zero linhas",
    { logs: { 11: log8e(SAVY, OUTRO, 0, 0) } },
    "sem linhas",
  ],
  ["8e sem veredicto no log", { logs: { 11: "nada" } }, "VEREDITO"],
  [
    "8e com veredito de rol INVÁLIDO (resposta parcial, repetida, com item desconhecido ou coluna errada)",
    { logs: { 11: logConsulta(PROVA, SAVY, OUTRO, 0, 61, "invalido") } },
    "rol fechado",
  ],
  [
    "8e com o veredito ANTIGO (sem o campo rol): só `ok` não basta",
    { logs: { 11: logConsulta(PROVA, SAVY, OUTRO, 0, 61, null) } },
    "rol fechado",
  ],
  [
    "8e com dois veredictos (ambíguo)",
    { logs: { 11: log8e(SAVY, OUTRO) + log8e(SAVY, OUTRO) } },
    "VEREDITO",
  ],
  [
    "8e de commit com migrations diferentes do SHA",
    { arvoreIgual: false },
    "migrations ou consulta diferentes",
  ],
  [
    "apply na Savy DEPOIS da 8e",
    {
      runsAplicar: [
        {
          databaseId: 12,
          displayTitle: "aplicar em savy: x.sql",
          createdAt: "2026-10-06T19:30:00Z",
          conclusion: "success",
          status: "completed",
        },
      ],
    },
    "vencida",
  ],
  [
    // Decisão de 26/11/2026 (fila por banco): apply CANCELADO também vence. A
    // lista de runs não diz se ele foi cancelado na fila (não gravou) ou no meio
    // (cada arquivo é UMA requisição com o próprio COMMIT: os anteriores ficam,
    // e o que estava no ar pode ter comitado no servidor depois do cancelamento).
    "apply CANCELADO na Savy DEPOIS da 8e (pode ter gravado antes do cancelamento)",
    {
      runsAplicar: [
        {
          databaseId: 12,
          displayTitle: "aplicar em savy: x.sql",
          createdAt: "2026-10-06T19:30:00Z",
          conclusion: "cancelled",
          status: "completed",
        },
      ],
    },
    "vencida",
  ],
  [
    "sha do veredicto ≠ commit do run",
    { logs: { 11: log8e(SAVY, SHA) } },
    "sha do veredicto",
  ],
]) {
  Deno.test(`BLOQUEIA prova de objetos: ${nome}`, async () => {
    const { d, chamadas } = deps(ajuste);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover.length, 0);
    assert(
      r.bloqueios.some(
        (b) => b.alvo.includes(SAVY) && b.motivo.includes(trecho),
      ),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("migration nova sem prova declarada: bloqueia", async () => {
  const { d } = deps();
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    r.bloqueios.some((b) =>
      b.motivo.includes("sem prova de objetos declarada"),
    ),
  );
});

Deno.test("loja cuja base já tem a migration (CAF, base = SHA) não precisa de 8e nova", async () => {
  const { d } = deps();
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assert(!r.bloqueios.some((b) => b.alvo.includes(CAF)));
});

// ---- (2) functions por CONJUNTO de arquivos
Deno.test("function que a release mudou e está velha no ar: NAO_PRONTA bloqueia", async () => {
  const { d, chamadas, estado } = deps();
  estado.noAr[SAVY]["criar-pagamento"] = arquivosEsperados(
    "criar-pagamento",
    (c) => ARVORE[BASE][c] ?? null,
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.promover.length, 0);
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes(SAVY) && b.motivo.includes("criar-pagamento"),
    ),
    r.relatorio,
  );
  assertStringIncludes(r.relatorio, "publicar-functions.yml");
});

Deno.test("arquivo esperado que SUMIU do pacote do ar não passa como EM_DIA", async () => {
  const { d, estado } = deps();
  const pacote = pacoteEmDia("criar-pagamento");
  pacote.delete("supabase/functions/_shared/novo.ts");
  estado.noAr[SAVY]["criar-pagamento"] = pacote;
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    r.bloqueios.some((b) => b.motivo.includes("novo.ts (falta no ar)")),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("arquivo que SOBRA no ar (a release removeu) bloqueia", () => {
  const sha = new Map([["f/i.ts", "x"]]);
  const base = new Map([
    ["f/i.ts", "x"],
    ["f/velho.ts", "v"],
  ]);
  const noAr = new Map([
    ["f/i.ts", "x"],
    ["f/velho.ts", "v"],
  ]);
  assertEquals(classificarFuncao(noAr, sha, base).estado, "NAO_PRONTA");
});

Deno.test("deriva antiga (arquivo que a release não mudou) aparece mas não bloqueia", async () => {
  const { d, estado } = deps();
  estado.noAr[SAVY]["calculate-shipping"] = new Map([
    ["supabase/functions/calculate-shipping/index.ts", "frete-antigo"],
  ]);
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assertStringIncludes(r.relatorio, "deriva antiga");
});

// Loja nova (L1b do plano nova-loja, 26/11/2026): a function que FALTA na loja
// e que a release não mudou continua DERIVA_ANTIGA (não bloqueia), mas agora
// ganha o comando de publicar — antes nenhum comando saía e a loja nova nunca
// recebia as functions.
const CMD_WEBHOOK_SAVY = `gh workflow run publicar-functions.yml --ref "${canais.ramoDaRelease}" -f "projeto=savy" -f "functions=webhook-mercadopago" -f "expected_sha=${TOPO}"`;

/** O pacote no ar da loja `ref` SEM as functions `nomes` (sem o `delete`). */
function tirarDoAr(estado, ref, ...nomes) {
  estado.noAr[ref] = Object.fromEntries(
    Object.entries(estado.noAr[ref]).filter(([n]) => !nomes.includes(n)),
  );
}

for (const promover of [false, true]) {
  Deno.test(`function AUSENTE e inalterada (publicável): não bloqueia e o relatório imprime o comando de publicar (${promover ? "promove" : "ensaio"})`, async () => {
    const { d, estado, chamadas } = deps();
    tirarDoAr(estado, SAVY, "webhook-mercadopago");
    const r = await executar(d, promover);
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(chamadas.promover, promover ? [DPL] : []);
    assert(
      !r.bloqueios.some((b) => b.motivo.includes("webhook-mercadopago")),
      JSON.stringify(r.bloqueios),
    );
    // a falta aparece na seção da loja
    assertStringIncludes(
      r.relatorio,
      "- deriva antiga (não bloqueia esta release): webhook-mercadopago — não publicada nesta loja",
    );
    // e o comando sai, uma vez, só para a loja que não tem a function
    assertEquals(comandosGh(r.relatorio), [CMD_WEBHOOK_SAVY]);
    // nada foi baixado da function que não existe
    assert(!chamadas.baixar.includes(`${SAVY}:webhook-mercadopago`));
  });
}

Deno.test("function AUSENTE e inalterada que o canal NÃO publica: não bloqueia, sem comando gh, e o relatório diz por quê", async () => {
  const { d, estado } = deps();
  tirarDoAr(estado, SAVY, "calculate-shipping");
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), []);
  assertStringIncludes(
    r.relatorio,
    "functions calculate-shipping faltam nesta loja",
  );
  assert(
    !r.relatorio.includes("mudaram na release"),
    "a falta inalterada não pode ser descrita como mudança da release",
  );
});

Deno.test("sem bloqueio, o título do bloco das functions que faltam só promete comando quando há um", async () => {
  const titulo =
    "Functions que faltam em loja (NÃO bloqueiam esta release: a release não as mudou).";
  // canal que publica: há comando, e o título o anuncia
  const comCmd = deps();
  tirarDoAr(comCmd.estado, SAVY, "webhook-mercadopago");
  const r1 = await executar(comCmd.d);
  assertEquals(r1.codigo, 0, r1.relatorio);
  assertStringIncludes(r1.relatorio, `${titulo} Para publicá-las:`);
  // canal que não publica: o bloco só tem a linha "# … sem comando", e o título não promete o que não existe
  const semCmd = deps();
  tirarDoAr(semCmd.estado, SAVY, "calculate-shipping");
  const r2 = await executar(semCmd.d);
  assertEquals(r2.codigo, 0, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), []);
  assertStringIncludes(r2.relatorio, titulo);
  assert(!r2.relatorio.includes("Para publicá-las"), r2.relatorio);
  assertStringIncludes(
    r2.relatorio,
    `${titulo} Nenhuma tem comando de publicar daqui; o motivo:`,
  );
});

Deno.test("deriva antiga de function PRESENTE (conteúdo velho, release não mudou): continua sem comando algum", async () => {
  const { d, estado } = deps();
  estado.noAr[SAVY]["webhook-mercadopago"] = new Map([
    ["supabase/functions/webhook-mercadopago/index.ts", "wh-antigo"],
  ]);
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assertStringIncludes(r.relatorio, "deriva antiga");
  assertEquals(comandosGh(r.relatorio), []);
  assert(!r.relatorio.includes("faltam nesta loja"));
});

Deno.test("function AUSENTE inalterada + outra que mudou na release: bloqueia SÓ pela que mudou e UM comando publica as duas, na ordem do SHA", async () => {
  const { d, estado } = deps();
  tirarDoAr(estado, SAVY, "criar-pagamento", "webhook-mercadopago");
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  const motivosSavy = r.bloqueios
    .filter((b) => b.alvo.includes(SAVY))
    .map((b) => b.motivo);
  assertEquals(motivosSavy, [
    "function criar-pagamento: não publicada nesta loja",
  ]);
  assertEquals(comandosGh(r.relatorio), [
    `gh workflow run publicar-functions.yml --ref "${canais.ramoDaRelease}" -f "projeto=savy" -f "functions=criar-pagamento,webhook-mercadopago" -f "expected_sha=${TOPO}"`,
  ]);
});

Deno.test("comandosDeConserto: function AUSENTE inalterada respeita as mesmas travas (banco antes; topo de functions igual; canal que publica)", () => {
  const loja = { titulo: "Savy", ref: SAVY };
  const canal = canais.canais[SAVY];
  const ctx = {
    ramo: canais.ramoDaRelease,
    topo: TOPO,
    topoBancoIgual: true,
    topoFunctionsIgual: true,
    nomesPorVersao: new Map(),
  };
  const ausente = {
    nome: "webhook-mercadopago",
    estado: "DERIVA_ANTIGA",
    motivo: "não publicada nesta loja",
    ausente: true,
  };
  const pront = (extra = {}) => ({
    lotes: [],
    funcoes: [ausente],
    bancoPronto: true,
    ...extra,
  });
  const gh = (cmds) => cmds.filter((l) => l.startsWith("gh "));
  // controle: tudo certo → um comando
  assertEquals(gh(comandosDeConserto(loja, pront(), canal, ctx)), [
    CMD_WEBHOOK_SAVY,
  ]);
  // banco não pronto → nenhum comando, o aviso de ordem
  const semBanco = comandosDeConserto(
    loja,
    pront({ bancoPronto: false }),
    canal,
    ctx,
  );
  assertEquals(gh(semBanco), []);
  assertStringIncludes(semBanco.join("\n"), "SÓ depois do banco pronto");
  // topo com functions diferentes → nenhum comando
  assertEquals(
    gh(
      comandosDeConserto(loja, pront(), canal, {
        ...ctx,
        topoFunctionsIgual: false,
      }),
    ),
    [],
  );
  // sem topo lido → nenhum comando
  assertEquals(
    gh(comandosDeConserto(loja, pront(), canal, { ...ctx, topo: null })),
    [],
  );
  // DERIVA_ANTIGA SEM a marca de ausente (function presente com conteúdo
  // velho) → nenhum comando: o comportamento antigo desse estado não muda
  assertEquals(
    comandosDeConserto(
      loja,
      pront({ funcoes: [{ ...ausente, ausente: undefined }] }),
      canal,
      ctx,
    ),
    [],
  );
  // EM_DIA com ausente:true (dado incoerente) também não vira comando
  assertEquals(
    comandosDeConserto(
      loja,
      pront({ funcoes: [{ ...ausente, estado: "EM_DIA" }] }),
      canal,
      ctx,
    ),
    [],
  );
});

Deno.test("verify_jwt diferente do config.toml: bloqueia", async () => {
  const { d, estado } = deps();
  estado.verifyJwt = { "webhook-mercadopago": true };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(r.bloqueios.some((b) => b.motivo.includes("verify_jwt")));
});

Deno.test("function da release ausente na loja: bloqueia", async () => {
  const { d, estado } = deps();
  const { "criar-pagamento": _fora, ...semCriarPagamento } = estado.noAr[SAVY];
  estado.noAr[SAVY] = semCriarPagamento;
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(r.bloqueios.some((b) => b.motivo.includes("não publicada")));
});

// ---- assinante nova e inventário
Deno.test("ASSINANTE NOVA entra pelo inventário sem lista por release e, sem canal, bloqueia pelo nome", async () => {
  const { d, chamadas, estado } = deps();
  estado.sondas.push(sonda("lojanova.vercel.app", NOVA, "Loja Nova", BASE));
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.promover.length, 0);
  assertStringIncludes(r.relatorio, "lojanova.vercel.app");
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes("Loja Nova") && b.motivo.includes("sem canal"),
    ),
    r.relatorio,
  );
});

Deno.test("ledger ilegível numa assinante: bloqueia (não vira 'nada falta')", async () => {
  const { d, estado } = deps();
  delete estado.ledger[SAVY];
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes(SAVY) && b.motivo.includes("ledger"),
    ),
  );
});

Deno.test('o bloqueio que vem da PRONTIDÃO de uma loja leva { ref, origem: "prontidao" } (o orquestrador da frota conserta esses); o resto, não', async () => {
  // ledger ilegível na Savy (prontidão) + assinante nova sem canal + topo não lido
  const { d, estado } = deps({ topo: new Error("sem rede") });
  delete estado.ledger[SAVY];
  estado.sondas.push(sonda("lojanova.vercel.app", NOVA, "Loja Nova", BASE));
  const r = await executar(d);
  assertEquals(r.codigo, 1);
  const daSavy = r.bloqueios.filter((b) => b.alvo.includes(SAVY));
  assert(daSavy.length > 0, JSON.stringify(r.bloqueios));
  for (const b of daSavy) {
    assertEquals(b.origem, "prontidao", JSON.stringify(b));
    assertEquals(b.ref, SAVY);
  }
  const semCanal = r.bloqueios.find((b) => b.motivo.includes("sem canal"));
  assert(semCanal, JSON.stringify(r.bloqueios));
  assertEquals(semCanal.origem, undefined);
  const doTopo = r.bloqueios.find((b) => b.alvo.startsWith("ramo "));
  assert(doTopo, JSON.stringify(r.bloqueios));
  assertEquals(doTopo.origem, undefined);
  // o relatório e o código não mudam com a marca
  assert(!r.relatorio.includes("prontidao"));
});

// ---- (3) identidade/isolamento/canônico antes do promote
for (const classe of [
  "LOJA_TROCADA",
  "SUSPEITA_ISOLAMENTO",
  "CANONICO_INVALIDO",
  "BUILD_DIVERGENTE",
  "INALCANCAVEL",
  "ESTADO_INESPERADO",
]) {
  Deno.test(`antes do promote: ${classe} bloqueia (versão antiga não)`, async () => {
    const { d, chamadas } = deps({
      classesAntes: [
        { dominio: "savycollection.vercel.app", classe, achados: ["x"] },
        { dominio: "a.vercel.app", classe: "ENDERECO_ANTIGO" },
      ],
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1);
    assertEquals(chamadas.promover.length, 0);
    assert(r.bloqueios.some((b) => b.motivo.includes(classe)));
    assert(!r.bloqueios.some((b) => b.motivo.includes("ENDERECO_ANTIGO")));
  });
}

Deno.test("problemasAntesDoPromote aceita só OK e ENDERECO_ANTIGO (formato REAL dos achados: {classe, motivo})", () => {
  const velho = { codeSha: BASE };
  assertEquals(
    problemasAntesDoPromote(
      {
        resultados: [
          { dominio: "a", classe: "OK", achados: [] },
          {
            dominio: "b",
            classe: "ENDERECO_ANTIGO",
            versao: velho,
            achados: [{ classe: "ENDERECO_ANTIGO", motivo: "serve 07a12dd" }],
          },
        ],
      },
      SHA,
    ),
    [],
  );
  const r = problemasAntesDoPromote(
    {
      resultados: [
        {
          dominio: "c",
          classe: "LOJA_TROCADA",
          achados: [{ classe: "LOJA_TROCADA", motivo: "ref de outra loja" }],
        },
      ],
    },
    SHA,
  );
  assertEquals(r, ["c: LOJA_TROCADA — ref de outra loja"]);
  assert(!r[0].includes("[object Object]"));
});

// O furo da revisão final: ENDERECO_ANTIGO é mais grave na ordem de GRAVIDADE e escondia estes achados.
for (const [nome, achado] of [
  [
    "redirecionamento para outra loja (CANONICO_INVALIDO)",
    {
      classe: "CANONICO_INVALIDO",
      motivo:
        "Location leva para outra-loja.vercel.app, esperado ickous-marketplace.vercel.app",
    },
  ],
  [
    "manutenção servindo uma loja (ESTADO_INESPERADO)",
    {
      classe: "ESTADO_INESPERADO",
      motivo: "esperado manutenção (HTTP 503), veio HTTP 200",
    },
  ],
]) {
  Deno.test(`antes do promote: ${nome} escondido sob ENDERECO_ANTIGO BLOQUEIA`, async () => {
    const resultado = {
      dominio: "savy-collection.vercel.app",
      classe: "ENDERECO_ANTIGO",
      versao: { codeSha: BASE },
      achados: [achado, { classe: "ENDERECO_ANTIGO", motivo: "serve 07a12dd" }],
    };
    assertEquals(
      problemasAntesDoPromote({ resultados: [resultado] }, SHA).length,
      1,
    );
    const { d, chamadas } = deps({ classesAntes: [resultado] });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1);
    assertEquals(chamadas.promover.length, 0);
    assert(
      r.bloqueios.some(
        (b) =>
          b.alvo === "frota (antes do promote)" &&
          b.motivo.includes(achado.classe),
      ),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("antes do promote: BUILD_DIVERGENTE passa SÓ no build velho provado (codeSha válido ≠ release); no build da release ou sem versão, bloqueia", () => {
  const achados = [
    { classe: "BUILD_DIVERGENTE", motivo: "version.json fora do contrato: x" },
  ];
  assertEquals(
    problemasAntesDoPromote(
      {
        resultados: [
          {
            dominio: "v",
            classe: "ENDERECO_ANTIGO",
            versao: { codeSha: BASE },
            achados,
          },
        ],
      },
      SHA,
    ),
    [],
  );
  assertEquals(
    problemasAntesDoPromote(
      {
        resultados: [
          {
            dominio: "n",
            classe: "BUILD_DIVERGENTE",
            versao: { codeSha: SHA },
            achados,
          },
        ],
      },
      SHA,
    ).length,
    1,
  );
  assertEquals(
    problemasAntesDoPromote(
      {
        resultados: [
          {
            dominio: "s",
            classe: "BUILD_DIVERGENTE",
            versao: { codeSha: "abc" },
            achados,
          },
        ],
      },
      SHA,
    ).length,
    1,
  );
  assertEquals(
    problemasAntesDoPromote(
      { resultados: [{ dominio: "z", classe: "BUILD_DIVERGENTE", achados }] },
      SHA,
    ).length,
    1,
  );
});

// ---- evidência: o que a vence (revisão final, achado 4) e a ferramenta que a imprime (achado 8)
const LEDGER_CAF_SEM_92_COM_8E = {
  ledger: {
    [CAF]: ["20261190000000"],
    [SAVY]: ["20261190000000", "20261192000000"],
  },
  runsConferir: [
    runConferir(11, PROVA, "savy"),
    runConferir(21, PROVA, "ikcous-publicada"),
  ],
  logs: { 11: log8e(SAVY, OUTRO), 21: log8e(CAF, OUTRO) },
};
for (const [nome, aplicar] of [
  [
    "apply pelo alvo `loja` (mesmo banco da CAF) depois da 8e",
    {
      databaseId: 41,
      displayTitle: "aplicar em loja: x.sql",
      createdAt: "2026-10-06T19:30:00Z",
      updatedAt: "2026-10-06T19:31:00Z",
      status: "completed",
      conclusion: "success",
    },
  ],
  [
    "apply criado ANTES da 8e e ainda em execução",
    {
      databaseId: 42,
      displayTitle: "aplicar em ikcous-publicada: x.sql",
      createdAt: "2026-10-06T18:50:00Z",
      updatedAt: "2026-10-06T18:50:00Z",
      status: "in_progress",
      conclusion: "",
    },
  ],
  [
    "apply criado ANTES da 8e e terminado DEPOIS",
    {
      databaseId: 43,
      displayTitle: "aplicar em ikcous-publicada: x.sql",
      createdAt: "2026-10-06T18:55:00Z",
      updatedAt: "2026-10-06T19:05:00Z",
      status: "completed",
      conclusion: "success",
    },
  ],
  [
    "apply de ramo antigo (título sem alvo) terminado depois",
    {
      databaseId: 44,
      displayTitle: "Aplicar migrations (Supabase)",
      createdAt: "2026-10-06T19:10:00Z",
      updatedAt: "2026-10-06T19:12:00Z",
      status: "completed",
      conclusion: "success",
    },
  ],
]) {
  Deno.test(`evidência da CAF vencida: ${nome} — nada de backfill`, async () => {
    const { d } = deps({ ...LEDGER_CAF_SEM_92_COM_8E, runsAplicar: [aplicar] });
    const r = await executar(d);
    assertEquals(r.codigo, 1);
    assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
    assert(
      r.bloqueios.some(
        (b) => b.alvo.includes(CAF) && b.motivo.includes("vencida"),
      ),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("apply de OUTRA loja, ou antigo e terminado antes da 8e, não vence a evidência da CAF", async () => {
  const { d } = deps({
    ...LEDGER_CAF_SEM_92_COM_8E,
    runsAplicar: [
      {
        databaseId: 45,
        displayTitle: "aplicar em savy: x.sql",
        createdAt: "2026-10-06T19:30:00Z",
        updatedAt: "2026-10-06T19:31:00Z",
        status: "completed",
        conclusion: "success",
      },
      {
        databaseId: 46,
        displayTitle: "Aplicar migrations (Supabase)",
        createdAt: "2026-10-01T10:00:00Z",
        updatedAt: "2026-10-01T10:05:00Z",
        status: "completed",
        conclusion: "success",
      },
    ],
  });
  const r = await executar(d);
  assert(r.relatorio.includes('-f "confirmar=GRAVAR"'), r.relatorio);
});

Deno.test("evidência de um commit com OUTRA ferramenta de conferência (conferir-banco.cjs/workflow ≠ topo): sem evidência", async () => {
  const { d } = deps({
    ...LEDGER_CAF_SEM_92_COM_8E,
    arvoreIgual: (_a, b, caminhos) =>
      !(
        b === TOPO && caminhos.includes("scripts/publicacao/conferir-banco.cjs")
      ),
  });
  const r = await executar(d);
  assert(!r.relatorio.includes("GRAVAR"));
  assert(
    r.bloqueios.some(
      (b) =>
        b.alvo.includes(CAF) && b.motivo.includes("ferramenta de conferência"),
    ),
    JSON.stringify(r.bloqueios),
  );
});

// ---- achado 3: 8a "tudo ausente" mais VELHA que uma 8e negativa não autoriza apply
Deno.test("Savy: 8a/8b/8k verdes MAIS VELHAS que a 8e negativa: pede de novo, nenhum apply", async () => {
  const { d } = deps({
    ledger: LEDGER_SAVY_SEM_92,
    runsConferir: [
      runConferir(11, PROVA, "savy", "2026-10-06T19:30:00Z"),
      runConferir(31, A8, "savy", "2026-10-06T19:00:00Z"),
      runConferir(32, B8, "savy", "2026-10-06T19:00:00Z"),
      runConferir(33, K8, "savy", "2026-10-06T19:00:00Z"),
    ],
    logs: {
      11: log8e(SAVY, OUTRO, 12),
      31: logConsulta(A8, SAVY, OUTRO),
      32: logConsulta(B8, SAVY, OUTRO),
      33: logConsulta(K8, SAVY, OUTRO),
    },
  });
  const r = await executar(d, true);
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  assertEquals(comandosGh(r.relatorio).length, 3);
  assertStringIncludes(r.relatorio, "mais antiga que a prova");
});

// ---- achado 5: function fora do canal não ganha comando que o workflow recusaria
Deno.test("function NAO_PRONTA fora das publicáveis do canal: PARADA pelo nome, sem comando", async () => {
  const { d, estado } = deps();
  estado.noAr[SAVY]["calculate-shipping"] = new Map([
    ["supabase/functions/calculate-shipping/index.ts", "frete-antigo"],
  ]);
  // a release mudou calculate-shipping (base diferente do SHA)
  ARVORE[BASE]["supabase/functions/calculate-shipping/index.ts"] =
    "frete-antigo";
  try {
    const r = await executar(d, true);
    assertEquals(r.codigo, 1);
    assert(
      r.bloqueios.some((b) => b.motivo.includes("function calculate-shipping")),
      JSON.stringify(r.bloqueios),
    );
    assert(
      !comandosGh(r.relatorio).some((c) => c.includes("calculate-shipping")),
      r.relatorio,
    );
    assertStringIncludes(r.relatorio, "só publica");
  } finally {
    ARVORE[BASE]["supabase/functions/calculate-shipping/index.ts"] = "frete";
  }
});

// ---- (4) candidato
for (const [nome, ajuste, trecho] of [
  [
    "candidato de outro projeto",
    {
      candidato: {
        id: DPL,
        url: "c.vercel.app",
        target: "production",
        readyState: "READY",
        projectId: "prj_OUTRO",
      },
    },
    "outro projeto",
  ],
  [
    "candidato preview",
    {
      candidato: {
        id: DPL,
        url: "c.vercel.app",
        target: null,
        readyState: "READY",
        projectId: "prj_X",
      },
    },
    "não é de produção",
  ],
  [
    "candidato não READY",
    {
      candidato: {
        id: DPL,
        url: "c.vercel.app",
        target: "production",
        readyState: "ERROR",
        projectId: "prj_X",
      },
    },
    "READY",
  ],
  ["candidato serve outro SHA", { versaoCandidato: versao(BASE) }, "release é"],
  [
    "version.json do candidato sem identityRevision/codeVersion",
    {
      versaoCandidato: JSON.stringify({
        codeSha: SHA,
        source: "database",
        promotable: true,
      }),
    },
    "fora do contrato",
  ],
  [
    "version.json do candidato com promotable string",
    { versaoCandidato: versao().replace("true", '"true"') },
    "fora do contrato",
  ],
  [
    "version.json do candidato não-JSON",
    { versaoCandidato: "<html>" },
    "fora do contrato",
  ],
  [
    "candidato cujo '/' volta sem x-ikcous-porteiro (middleware nao carregou na borda)",
    { semPorteiroNoCandidato: true },
    "sem x-ikcous-porteiro",
  ],
  [
    "candidato cujo '/' volta com o porteiro mas sem x-ikcous-caderneta",
    {
      raizDoCandidato: {
        status: 503,
        headers: { "x-ikcous-porteiro": "sem-loja" },
      },
    },
    "sem x-ikcous-caderneta",
  ],
  [
    "candidato cujo '/' volta com x-ikcous-caderneta: erro",
    {
      raizDoCandidato: {
        status: 503,
        headers: {
          "x-ikcous-porteiro": "sem-loja",
          "x-ikcous-caderneta": "erro",
        },
      },
    },
    "x-ikcous-caderneta=erro",
  ],
  [
    "candidato cujo '/' volta com x-ikcous-caderneta: ausente (variaveis da frota faltando)",
    {
      raizDoCandidato: {
        status: 503,
        headers: {
          "x-ikcous-porteiro": "discorda",
          "x-ikcous-caderneta": "ausente",
        },
      },
    },
    "x-ikcous-caderneta=ausente",
  ],
  [
    "candidato cujo '/' e o 503 banco-indisponivel do porteiro (caderneta fora do ar)",
    {
      raizDoCandidato: {
        status: 503,
        headers: {
          "x-ikcous-porteiro": "banco-indisponivel",
          "x-ikcous-caderneta": "erro",
        },
      },
    },
    "a caderneta da frota não respondeu ao candidato",
  ],
  [
    "candidato cujo '/' volta com x-ikcous-caderneta de valor desconhecido",
    {
      raizDoCandidato: {
        status: 503,
        headers: {
          "x-ikcous-porteiro": "sem-loja",
          "x-ikcous-caderneta": "MISS",
        },
      },
    },
    "x-ikcous-caderneta=MISS",
  ],
  [
    "candidato cujo '/' nao responde (rede)",
    { falhaNaRaizDoCandidato: true },
    '"/" do candidato não lida',
  ],
  ["inventário incompleto", { completo: false }, "PARCIAL"],
  [
    "lista oficial da Vercel não lida/contrato quebrado",
    { vercelOk: false },
    "aliases",
  ],
  ["produção oficial ausente", { producaoOficial: null }, "produção oficial"],
  ["produção oficial malformada", { producaoOficial: "x" }, "produção oficial"],
]) {
  Deno.test(`BLOQUEIA: ${nome} — nunca promove`, async () => {
    const { d, chamadas } = deps(ajuste);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover.length, 0);
    assert(
      r.bloqueios.some((b) => String(b.motivo).includes(trecho)),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("endereço que não é loja legível nem esperado: bloqueia", async () => {
  const { d, estado } = deps();
  estado.sondas.push({
    dominio: "estranho.vercel.app",
    ficha: { status: 200, caderneta: "hit", refs: [CAF, SAVY], estavel: true },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(r.bloqueios.some((b) => b.motivo.includes("estranho.vercel.app")));
});

// A caderneta respondeu ao candidato: `miss` (endereço que não é loja, o caso
// normal) ou `hit` (a caderneta conhece o endereço). Os dois passam.
for (const [nome, raizDoCandidato] of [
  [
    "miss",
    {
      status: 503,
      headers: {
        "x-ikcous-porteiro": "sem-loja",
        "x-ikcous-caderneta": "miss",
      },
    },
  ],
  [
    "hit",
    {
      status: 200,
      headers: { "x-ikcous-porteiro": "ok", "x-ikcous-caderneta": "hit" },
    },
  ],
]) {
  Deno.test(`candidato cujo '/' volta com x-ikcous-caderneta: ${nome} — passa e promove`, async () => {
    const { d, chamadas } = deps({ raizDoCandidato });
    const r = await executar(d, true);
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(chamadas.promover, [DPL]);
  });
}

Deno.test("o 503 banco-indisponivel do candidato explica em português por que não promove", async () => {
  const { d, chamadas } = deps({
    raizDoCandidato: {
      status: 503,
      headers: {
        "x-ikcous-porteiro": "banco-indisponivel",
        "x-ikcous-caderneta": "erro",
      },
    },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  const motivo = r.bloqueios.map((b) => String(b.motivo)).join("\n");
  assertStringIncludes(motivo, "HTTP 503");
  assertStringIncludes(motivo, "x-ikcous-porteiro banco-indisponivel");
  assertStringIncludes(motivo, "esperado miss ou hit");
  assertStringIncludes(motivo, "derrubaria todas as lojas");
});

Deno.test("candidato: o GET '/' leva Sec-Fetch-Dest: document + Sec-Fetch-Mode: navigate e o version.json, nao", async () => {
  const { d, estado } = deps();
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  const raiz = estado.pedidosAoCandidato.filter((p) => p.caminho === "/");
  assertEquals(raiz.length, 1);
  assertEquals(raiz[0].headers, {
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    // Sinal para o contador de visitas ignorar a sonda (02/12/2026).
    "x-purpose": "preview",
  });
  const versaoPedida = estado.pedidosAoCandidato.filter(
    (p) => p.caminho === "/version.json",
  );
  assertEquals(versaoPedida.length, 1);
  assertEquals(versaoPedida[0].headers, null);
});

// ---- promote
Deno.test("--promover pronto: promove UMA vez o deployment e confere a frota antes e depois", async () => {
  const { d, chamadas } = deps();
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(chamadas.conferir, ["antes", "depois"]);
});

// A lista oficial e o HTTP são falsos; inventariar e conferirFrota são reais.
const DOM_IKCOUS = "ickous-marketplace.vercel.app";
const DOM_SAVY = "savycollection.vercel.app";
const DOM_SAVY_EXTRA = "outra-vitrine.example";

function releaseComSondasReais({
  aliasesAntes,
  aliasesDepois,
  falha = false,
  foraDoAr = new Map(),
  lojasExtras = [],
  // ({ hostname, pathname, depois }) => Response | Error | undefined: troca a
  // resposta de um pedido (Error = falha de rede); undefined = a de sempre.
  responder = null,
  // a produção oficial que a Vercel diz ter DEPOIS do promote
  producaoDepois = DPL,
  // a ficha traz `conexao` (supabaseUrl + chave publicável), como a do porteiro
  comChave = false,
  // ({ hostname, depois }) => valor de x-ikcous-caderneta da página da loja
  // (ex.: "reserva"); undefined = "hit", como sempre.
  cadernetaDe = null,
}) {
  const { d, chamadas } = deps();
  const conferencias = [];
  // As pausas da nova tentativa da sonda: anotadas, nunca dormidas.
  const esperas = [];
  d.politica = {
    ...d.politica,
    enderecosEsperados: [],
    enderecosDeReserva: [DOM_IKCOUS, DOM_SAVY],
    lojasSemBackendGerenciado: [{ ref: TESTE, nome: "Loja de teste" }],
  };
  d.canais = {
    ...d.canais,
    canais: {
      ...d.canais.canais,
      [TESTE]: { nome: "Loja de teste" },
    },
  };
  const lojas = new Map([
    [DOM_IKCOUS, { ref: CAF, titulo: "IKCOUS", canonico: DOM_IKCOUS }],
    [DOM_SAVY, { ref: SAVY, titulo: "Savy", canonico: DOM_SAVY }],
    [DOM_SAVY_EXTRA, { ref: SAVY, titulo: "Savy", canonico: DOM_SAVY }],
    ...lojasExtras,
  ]);
  const opcoesDeSonda = {
    pedirVercel: true,
    executorVercel: async (caminho) => {
      if (falha) throw new Error("consulta oficial indisponível");
      const depois = chamadas.promover.length > 0;
      const deploymentId = depois ? DPL : DPL_ANTERIOR;
      if (caminho.startsWith("/v9/projects/"))
        return {
          targets: {
            production: { id: depois ? producaoDepois : DPL_ANTERIOR },
          },
        };
      if (!caminho.startsWith("/v4/aliases?projectId="))
        throw new Error(`consulta inesperada: ${caminho}`);
      return {
        aliases: (depois ? aliasesDepois : aliasesAntes).map((alias) => ({
          alias,
          deploymentId,
          projectId: "prj_X",
        })),
        pagination: { next: null },
      };
    },
    esperar: async (ms) => {
      esperas.push(ms);
    },
    fetchImpl: async (url) => {
      const { hostname, pathname } = new URL(url);
      const trocada = responder?.({
        hostname,
        pathname,
        depois: chamadas.promover.length > 0,
      });
      if (trocada instanceof Error) throw trocada;
      if (trocada) return trocada;
      // Página própria do porteiro (L8): loja adormecida/encerrada, sem banco.
      const parada = foraDoAr.get(hostname);
      if (parada) {
        if (pathname === "/version.json")
          return new Response(versao(parada.shaServido ?? SHA));
        return new Response("<title>Loja fechada</title><p>fechada</p>", {
          status: parada.status,
          headers: {
            "x-ikcous-caderneta": "hit",
            ...parada.headers,
          },
        });
      }
      const loja = lojas.get(hostname);
      if (!loja) throw new Error(`sonda inesperada: ${url}`);
      if (pathname === "/version.json") return new Response(versao());
      if (pathname !== "/") throw new Error(`sonda inesperada: ${url}`);
      const ficha = JSON.stringify({
        schemaVersion: 2,
        identidade: { publicUrl: `https://${loja.canonico}` },
        ...(comChave
          ? {
              conexao: {
                supabaseUrl: `https://${loja.ref}.supabase.co`,
                publishableKey: chaveDeTeste(loja.ref),
              },
            }
          : {}),
      });
      return new Response(
        `<title>${loja.titulo}</title><script type="application/json" id="ikcous-loja">${ficha}</script><script src="https://${loja.ref}.supabase.co/x.js"></script>`,
        {
          headers: {
            "x-ikcous-caderneta":
              cadernetaDe?.({
                hostname,
                depois: chamadas.promover.length > 0,
              }) ?? "hit",
            "x-ikcous-porteiro": "ok",
          },
        },
      );
    },
  };
  d.inventariar = (p) => inventariar(p, opcoesDeSonda);
  d.conferirFrota = async (p, sha, inventarioPronto, opcoes) => {
    const r = await conferirFrota(p, {
      ...opcoesDeSonda,
      ...opcoes,
      sha,
      inventarioPronto,
    });
    conferencias.push(r);
    return r;
  };
  return { d, chamadas, conferencias, esperas };
}

for (const fase of ["antes", "depois"]) {
  Deno.test(`lista oficial completa sem Savy ${fase} do promote reprova a cobertura`, async () => {
    const { d, chamadas, conferencias } = releaseComSondasReais({
      aliasesAntes: fase === "antes" ? [DOM_IKCOUS] : [DOM_IKCOUS, DOM_SAVY],
      aliasesDepois: [DOM_IKCOUS],
    });
    const r = await executar(d, true);
    const conferencia = conferencias.at(-1);
    assertEquals(conferencia.inventario.completo, true);
    assertEquals(
      conferencia.resultados.map(({ dominio, classe }) => [dominio, classe]),
      [[DOM_IKCOUS, "OK"]],
    );
    assertEquals(conferencia.ok, false);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(
      r.relatorio,
      "a loja Savy está cadastrada mas não foi sondada",
    );
    assertEquals(chamadas.promover, fase === "antes" ? [] : [DPL]);
  });
}

Deno.test("pós-promote reprova alias desaparecido mesmo quando a Savy ainda responde em outro endereço", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: [DOM_IKCOUS, DOM_SAVY, DOM_SAVY_EXTRA],
    aliasesDepois: [DOM_IKCOUS, DOM_SAVY],
  });
  const r = await executar(d, true);
  assertEquals(conferencias[0].ok, true, conferencias[0].relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, DOM_SAVY_EXTRA);
  assertStringIncludes(r.relatorio, "antes do promote, mas não depois");
});

Deno.test("lista oficial com todas as lojas reais aprova sem exigir a loja de teste", async () => {
  const aliases = [DOM_IKCOUS, DOM_SAVY, DOM_SAVY_EXTRA];
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: aliases,
    aliasesDepois: aliases,
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(
    conferencias.map((c) => c.ok),
    [true, true],
  );
});

Deno.test("consulta oficial indisponível ainda sonda a reserva, sem liberar a promoção", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({ falha: true });
  const r = await executar(d, true);
  assertEquals(conferencias[0].inventario.origem, "reserva");
  assertEquals(
    conferencias[0].resultados.map(({ dominio, classe }) => [dominio, classe]),
    [
      [DOM_IKCOUS, "OK"],
      [DOM_SAVY, "OK"],
    ],
  );
  assert(!r.relatorio.includes("cadastrada mas não foi sondada"));
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
});

Deno.test("pós-promote com frota falhando: código 1 e rollback exato para a produção anterior", async () => {
  const { d } = deps({ posOk: false });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
});

// ---- endereço que não responde: nova tentativa da sonda e o estado INCERTO
// Um tropeço de rede à toa em 1 de 300-600 endereços não pode bloquear o
// ensaio (75-150 min refeitos) nem, depois do promote, imprimir "FALHOU." e o
// rollback da frota inteira. Antes do promote o lado seguro continua: o que
// segue sem responder depois das novas tentativas bloqueia.

const TODOS = [DOM_IKCOUS, DOM_SAVY, DOM_SAVY_EXTRA];
const semRede = () => new TypeError("fetch failed");

/** O endereço `dominio` falha a rede nas `vezes` primeiras chamadas de `caminho` (Infinity = sempre), na fase pedida. */
function tropeca(dominio, { caminho = "/version.json", vezes, fase }) {
  let n = 0;
  return ({ hostname, pathname, depois }) => {
    if (hostname !== dominio || pathname !== caminho) return undefined;
    if ((fase === "depois") !== depois) return undefined;
    n++;
    return n <= vezes ? semRede() : undefined;
  };
}

Deno.test("antes do promote: tropeço ÚNICO de rede num endereço se recupera na nova tentativa e não bloqueia", async () => {
  const { d, chamadas, conferencias, esperas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: tropeca(DOM_SAVY_EXTRA, { vezes: 1, fase: "antes" }),
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(conferencias[0].ok, true, conferencias[0].relatorio);
  assertEquals(esperas, [2000]);
});

Deno.test("antes do promote: 3 falhas seguidas = INALCANCAVEL e BLOQUEIA (lado seguro), sem promote", async () => {
  const { d, chamadas, esperas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: tropeca(DOM_SAVY_EXTRA, {
      vezes: Number.POSITIVE_INFINITY,
      fase: "antes",
    }),
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  const b = r.bloqueios.find((x) => x.alvo === "frota (antes do promote)");
  assert(b, JSON.stringify(r.bloqueios));
  assertStringIncludes(b.motivo, `${DOM_SAVY_EXTRA}: INALCANCAVEL`);
  assertEquals(esperas, [2000, 5000]);
});

Deno.test("pós-promote: o ÚNICO problema é endereço que não respondeu (3 tentativas) = INCERTO, código 3, sem FALHOU nem rollback, com o comando de conferir de novo", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: tropeca(DOM_SAVY_EXTRA, {
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  });
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(conferencias.at(-1).ok, false);
  assertEquals(r.codigo, 3, r.relatorio);
  assert(!r.relatorio.includes("FALHOU"), r.relatorio);
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assertStringIncludes(r.relatorio, "**INCERTO.**");
  assertStringIncludes(r.relatorio, DOM_SAVY_EXTRA);
  assertStringIncludes(
    r.relatorio,
    `node scripts/frota/conferir-frota.mjs --sha ${SHA} --vercel`,
  );
  assertEquals(r.bloqueios, []);
});

Deno.test("pós-promote: loja que não respondeu em NENHUM endereço (cobertura) é FALHOU, nunca INCERTO: o isolamento dela não foi conferido", async () => {
  const fora = [DOM_SAVY, DOM_SAVY_EXTRA].map((dom) =>
    tropeca(dom, {
      caminho: "/",
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  );
  const { d, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: (p) => fora.map((f) => f(p)).find(Boolean),
  });
  const r = await executar(d, true);
  assertStringIncludes(
    conferencias.at(-1).relatorio,
    "a loja Savy está cadastrada mas não foi sondada",
  );
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("INCERTO"), r.relatorio);
});

// O INCERTO só cobre TROPEÇO (rede, tempo esgotado, 5xx) do version.json. O
// que RESPONDE e contradiz (404, index.html no lugar do JSON) é release
// errada: release sem version.json ou vitrine servindo a SPA no caminho.
const vitrineQueResponde =
  (alvos, fazer) =>
  ({ hostname, pathname, depois }) =>
    depois && alvos.includes(hostname) && pathname === "/version.json"
      ? fazer()
      : undefined;
const http404 = () => new Response("Not Found", { status: 404 });
const indexHtml = () =>
  new Response("<!doctype html><title>IKCOUS</title>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });

for (const [nome, alvos, fazer] of [
  ["404 no version.json de UM endereço", [DOM_SAVY_EXTRA], http404],
  ["404 no version.json de TODOS os endereços", TODOS, http404],
  ["index.html (HTTP 200) no lugar do version.json", TODOS, indexHtml],
  ["index.html (HTTP 200) num endereço só", [DOM_SAVY_EXTRA], indexHtml],
]) {
  Deno.test(`pós-promote: ${nome} = FALHOU com rollback, nunca INCERTO`, async () => {
    const { d, chamadas, conferencias } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      responder: vitrineQueResponde(alvos, fazer),
    });
    const r = await executar(d, true);
    assertEquals(chamadas.promover, [DPL]);
    // a conferência põe isso na classe INALCANCAVEL: quem separa é o tropeço
    for (const x of conferencias
      .at(-1)
      .resultados.filter((x) => alvos.includes(x.dominio)))
      assertEquals(x.classe, "INALCANCAVEL", x.dominio);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(r.relatorio, "**FALHOU.**");
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("INCERTO"), r.relatorio);
    assertEquals(r.bloqueios.length, 1, JSON.stringify(r.bloqueios));
  });
}

Deno.test("pós-promote: version.json que só estoura o TEMPO (3 tentativas), com a página e a Vercel conferidas = INCERTO, código 3", async () => {
  const { d, conferencias, esperas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: vitrineQueResponde(
      [DOM_SAVY_EXTRA],
      () => new DOMException("signal timed out", "TimeoutError"),
    ),
  });
  const r = await executar(d, true);
  const extra = conferencias
    .at(-1)
    .resultados.find((x) => x.dominio === DOM_SAVY_EXTRA);
  assertEquals(extra.achados, [
    {
      classe: "INALCANCAVEL",
      motivo: "version.json: timeout",
      tropecouEm: "version.json",
    },
  ]);
  assertEquals(r.codigo, 3, r.relatorio);
  assertStringIncludes(r.relatorio, "**INCERTO.**");
  assert(!r.relatorio.includes("FALHOU"), r.relatorio);
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assertEquals(r.bloqueios, []);
  assertEquals(esperas.slice(-2), [2000, 5000]);
});

Deno.test("pós-promote: a página '/' de UM endereço não respondeu (isolamento dele não conferido) = FALHOU, mesmo com a loja sondada por outro endereço", async () => {
  const { d, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: tropeca(DOM_SAVY_EXTRA, {
      caminho: "/",
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  });
  const r = await executar(d, true);
  const pos = conferencias.at(-1);
  assertEquals(pos.cobertura.lojasNaoSondadas, []);
  const extra = pos.resultados.find((x) => x.dominio === DOM_SAVY_EXTRA);
  assertEquals(extra.classe, "INALCANCAVEL");
  assert(
    extra.achados.every((a) => a.tropecouEm === "/"),
    JSON.stringify(extra.achados),
  );
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assert(!r.relatorio.includes("INCERTO"), r.relatorio);
});

Deno.test("soEnderecosSemResposta: só devolve a lista quando NADA além de version.json que TROPEÇOU reprova, e o endereço aponta para o deployment promovido; na dúvida, null (FALHOU)", () => {
  const sem = (dominio) => ({
    dominio,
    classe: "INALCANCAVEL",
    deploymentId: DPL,
    achados: [
      {
        classe: "INALCANCAVEL",
        motivo: "version.json: timeout",
        tropecouEm: "version.json",
      },
    ],
  });
  const okDe = (dominio) => ({
    dominio,
    classe: "OK",
    deploymentId: DPL,
    achados: [],
  });
  const base = {
    ok: false,
    resultados: [okDe("a.app"), sem("c.app"), sem("b.app")],
    vercel: { ok: true },
    inventario: { completo: true },
    cobertura: { lojasNaoSondadas: [], dominiosNaoSondados: [] },
  };
  assertEquals(soEnderecosSemResposta(base, DPL), ["b.app", "c.app"]);
  const comAchado = (achado) => ({
    ...base,
    resultados: [okDe("a.app"), { ...sem("b.app"), achados: [achado] }],
  });
  const nulos = {
    "conferência ok": { ...base, ok: true },
    "sem resultados": { ...base, resultados: undefined },
    "vercel não lida": { ...base, vercel: { ok: false } },
    "inventário incompleto": { ...base, inventario: { completo: false } },
    "sem cobertura estruturada": { ...base, cobertura: undefined },
    "endereço sumiu depois do promote": {
      ...base,
      cobertura: { lojasNaoSondadas: [], dominiosNaoSondados: ["d.app"] },
    },
    "loja inteira sem resposta (não sondada)": {
      ...base,
      cobertura: {
        lojasNaoSondadas: [{ ref: SAVY, nome: "Savy" }],
        dominiosNaoSondados: [],
      },
    },
    "nenhum endereço sem resposta": { ...base, resultados: [okDe("a.app")] },
    "outra classe": {
      ...base,
      resultados: [
        ...base.resultados,
        {
          ...okDe("e.app"),
          classe: "ENDERECO_ANTIGO",
          achados: [{ classe: "ENDERECO_ANTIGO" }],
        },
      ],
    },
    "INALCANCAVEL sem achado": {
      ...base,
      resultados: [
        {
          dominio: "b.app",
          classe: "INALCANCAVEL",
          deploymentId: DPL,
          achados: [],
        },
      ],
    },
    "404 (respondeu: não é tropeço)": comAchado({
      classe: "INALCANCAVEL",
      motivo: "version.json respondeu HTTP 404",
    }),
    "não é JSON (respondeu: não é tropeço)": comAchado({
      classe: "INALCANCAVEL",
      motivo: "version.json não é JSON",
    }),
    "tropeço da página '/' (isolamento não conferido)": comAchado({
      classe: "INALCANCAVEL",
      motivo: "amostra 1 da página: timeout",
      tropecouEm: "/",
    }),
    "tropeço da sonda de redirecionamento (canônico não conferido)": comAchado({
      classe: "INALCANCAVEL",
      motivo: "sonda de redirecionamento: timeout",
      tropecouEm: "redirecionamento",
    }),
    "tropecouEm que não é o nome do pedido": comAchado({
      classe: "INALCANCAVEL",
      motivo: "version.json: timeout",
      tropecouEm: true,
    }),
    "endereço sem resposta que aponta para OUTRO deployment": {
      ...base,
      resultados: [
        okDe("a.app"),
        { ...sem("b.app"), deploymentId: DPL_ANTERIOR },
      ],
    },
    "endereço sem resposta sem deployment na Vercel": {
      ...base,
      resultados: [okDe("a.app"), { ...sem("b.app"), deploymentId: null }],
    },
  };
  for (const [nome, pos] of Object.entries(nulos))
    assertEquals(soEnderecosSemResposta(pos, DPL), null, nome);
  assertEquals(
    soEnderecosSemResposta(base, undefined),
    null,
    "sem o deployment promovido",
  );
});

Deno.test("pós-promote: endereço sem resposta mas a produção oficial NÃO virou o deployment promovido = FALHOU, nunca INCERTO", async () => {
  const { d, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    producaoDepois: DPL_ANTERIOR,
    responder: tropeca(DOM_SAVY_EXTRA, {
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  });
  const r = await executar(d, true);
  // a conferência só reprova pelo endereço sem resposta; quem pega é a produção
  const naoOk = conferencias.at(-1).resultados.filter((x) => x.classe !== "OK");
  assertEquals(
    naoOk.map((x) => [x.dominio, x.classe]),
    [[DOM_SAVY_EXTRA, "INALCANCAVEL"]],
  );
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("INCERTO"), r.relatorio);
});

Deno.test("pós-promote: versão errada (mesmo junto de endereço sem resposta) = FALHOU com rollback, código 1", async () => {
  const velha = ({ hostname, pathname, depois }) =>
    depois && hostname === DOM_SAVY && pathname === "/version.json"
      ? new Response(versao(OUTRO))
      : undefined;
  const sumiu = tropeca(DOM_SAVY_EXTRA, {
    vezes: Number.POSITIVE_INFINITY,
    fase: "depois",
  });
  for (const [nome, responder] of [
    ["só versão errada", velha],
    ["versão errada + sem resposta", (p) => velha(p) ?? sumiu(p)],
  ]) {
    const { d } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      responder,
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${nome}\n${r.relatorio}`);
    assertStringIncludes(r.relatorio, "**FALHOU.**", nome);
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("INCERTO"), nome);
  }
});

Deno.test("pós-promote: endereço cuja classe é INALCANCAVEL mas que TAMBÉM serve versão velha (achado escondido pela gravidade) = FALHOU", async () => {
  const { d, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: ({ hostname, pathname, depois }) => {
      if (!depois || hostname !== DOM_SAVY_EXTRA) return undefined;
      return pathname === "/version.json"
        ? new Response(versao(OUTRO))
        : semRede();
    },
  });
  const r = await executar(d, true);
  const extra = conferencias
    .at(-1)
    .resultados.find((x) => x.dominio === DOM_SAVY_EXTRA);
  assertEquals(extra.classe, "INALCANCAVEL");
  assert(extra.achados.some((a) => a.classe === "ENDERECO_ANTIGO"));
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
});

Deno.test("pós-promote com produção oficial que não virou o deployment: falha", async () => {
  const { d } = deps({ producaoDepois: DPL_ANTERIOR });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
});

Deno.test("promote que lança: código 1, sem conferência 'depois' fingida", async () => {
  const { d, chamadas } = deps();
  d.promover = async () => {
    throw new Error("negado");
  };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assertEquals(chamadas.conferir, ["antes"]);
});

// ---- partes puras
Deno.test("arquivosEsperados segue imports relativos transitivos e marca importado ausente", () => {
  const arv = {
    "supabase/functions/f/index.ts":
      'import x from "./a.ts";\nexport * from "../_shared/b.ts";\nconst m = await import("../_shared/c.ts");\nimport "npm:zod";',
    "supabase/functions/f/a.ts": 'import "../_shared/b.ts";',
    "supabase/functions/_shared/b.ts": "b",
  };
  const m = arquivosEsperados("f", (c) => arv[c] ?? null);
  assertEquals([...m.keys()].sort(), [
    "supabase/functions/_shared/b.ts",
    "supabase/functions/_shared/c.ts",
    "supabase/functions/f/a.ts",
    "supabase/functions/f/index.ts",
  ]);
  assertEquals(m.get("supabase/functions/_shared/c.ts"), null);
  assertEquals(
    importsRelativos('import "https://x/y.ts"; import a from "./z.ts"'),
    ["./z.ts"],
  );
});

Deno.test("classificarFuncao: EM_DIA com CRLF, NAO_PRONTA, DERIVA_ANTIGA, base desconhecida e vazio", () => {
  const sha = new Map([
    ["a.ts", "n\nl"],
    ["s.ts", "x"],
  ]);
  const base = new Map([
    ["a.ts", "v"],
    ["s.ts", "x"],
  ]);
  assertEquals(
    classificarFuncao(
      new Map([
        ["a.ts", "n\r\nl"],
        ["s.ts", "x"],
      ]),
      sha,
      base,
    ).estado,
    "EM_DIA",
  );
  assertEquals(
    classificarFuncao(
      new Map([
        ["a.ts", "v"],
        ["s.ts", "x"],
      ]),
      sha,
      base,
    ).estado,
    "NAO_PRONTA",
  );
  assertEquals(
    classificarFuncao(
      new Map([
        ["a.ts", "n\nl"],
        ["s.ts", "outro"],
      ]),
      sha,
      base,
    ).estado,
    "DERIVA_ANTIGA",
  );
  assertEquals(
    classificarFuncao(
      new Map([
        ["a.ts", "n\nl"],
        ["s.ts", "outro"],
      ]),
      sha,
      null,
    ).estado,
    "NAO_PRONTA",
  );
  assertEquals(classificarFuncao(new Map(), sha, base).estado, "NAO_PRONTA");
  // importado ausente no SHA (null) e ausente no ar também: não é "em dia"
  assertEquals(
    classificarFuncao(
      new Map([["a.ts", "n\nl"]]),
      new Map([
        ["a.ts", "n\nl"],
        ["b.ts", null],
      ]),
      null,
    ).estado,
    "NAO_PRONTA",
  );
});

Deno.test("a 201 (fora da release) e os rollback-manual não são exigidos", () => {
  assertEquals(
    migrationsDaRelease(
      [
        "20261192000000_b.sql",
        "20261201000000_x.sql",
        "rollback-manual-20261192000000_b.sql",
        "2026110000000_curta.sql",
      ],
      politica,
    ),
    ["2026110000000", "20261192000000"],
  );
});

Deno.test("versoesAplicadas lê a TABELA real do CLI (só a coluna Remote) e o JSON; formato desconhecido ou vazio lança", () => {
  // Trecho literal do `supabase migration list --linked -o json` 2.118 contra a CAF (06/10/2026): tabela, não JSON.
  const real =
    "\n  \n   Local | Remote           | Time (UTC)            \n  -------|------------------|-----------------------\n   ` `   | `20240304000000` | `2024-03-04 00:00:00` \n   ` `   | `20261191000000` | `20261191000000`      \n\n";
  assertEquals(
    [...versoesAplicadas(real)],
    ["20240304000000", "20261191000000"],
  );
  // linha só local (Remote vazio) não conta como aplicada
  assertEquals(
    [
      ...versoesAplicadas(
        "   Local | Remote | Time\n  ---|---|---\n   `20261192000000` |   | \n   ` ` | `20261190000000` | x\n",
      ),
    ],
    ["20261190000000"],
  );
  const s =
    'Connecting...\n{"migrations":[{"local":"1","remote":"1"},{"local":"2","remote":""}]}\n';
  assertEquals([...versoesAplicadas(s)], ["1"]);
  assertThrows(() => versoesAplicadas("sem json nem tabela"));
  assertThrows(() => versoesAplicadas("{}"));
  assertThrows(
    () => versoesAplicadas("   Local | Remote | Time\n  ---|---|---\n"),
    Error,
    "nenhuma versão remota",
  );
});

Deno.test("lerVeredicto: único e da consulta pedida", () => {
  assertEquals(lerVeredicto(log8e(SAVY, OUTRO), PROVA)?.linhas, 61);
  assertEquals(lerVeredicto(log8e(SAVY, OUTRO), "8a-outra"), null);
  assertEquals(
    lerVeredicto(log8e(SAVY, OUTRO) + log8e(SAVY, OUTRO), PROVA),
    null,
  );
});

Deno.test("verifyJwtDoConfig lê só a seção da function", () => {
  const m = verifyJwtDoConfig(
    '[functions."a"]\nverify_jwt = false\n[outra]\nverify_jwt = false\n[functions.b]\nverify_jwt = true\n',
  );
  assertEquals(m, { a: false, b: true });
});

Deno.test("lerArgumentos exige --sha de 40 hex e --deployment dpl_", () => {
  assertThrows(() => lerArgumentos(["--deployment", DPL]));
  assertThrows(() => lerArgumentos(["--sha", "abc", "--deployment", DPL]));
  assertThrows(() =>
    lerArgumentos(["--sha", SHA, "--deployment", "https://x"]),
  );
  assertEquals(
    lerArgumentos([
      "--sha",
      SHA.toUpperCase(),
      "--deployment",
      DPL,
      "--promover",
    ]).promover,
    true,
  );
});

// ---- contrato entre módulos: a linha que conferir-banco.cjs imprime é a que publicar-release.mjs lê
import { createRequire } from "node:module";
const requireCjs = createRequire(import.meta.url);
const { veredictoDaConsulta } = requireCjs(
  "../scripts/publicacao/conferir-banco.cjs",
);

const CONSULTA_ANTIGA = "6a-conferir-79-a-82"; // fora do rol fechado: o formato antigo vale
Deno.test("VEREDITO-CONSULTA: o que conferir-banco.cjs imprime, lerVeredicto entende (ok, ok=false, sem linhas, sem coluna ok)", () => {
  const linhas = [
    { item: "a", ok: true },
    { item: "b", ok: false },
    { item: "c", ok: "t" },
  ];
  const v = lerVeredicto(
    veredictoDaConsulta({
      consulta: CONSULTA_ANTIGA,
      ref: SAVY,
      sha: OUTRO,
      linhas,
    }),
    CONSULTA_ANTIGA,
  );
  assertEquals(v, {
    ref: SAVY,
    sha: OUTRO,
    linhas: 3,
    okFalse: 1,
    naoBooleano: 1,
  });
  const vazio = lerVeredicto(
    veredictoDaConsulta({
      consulta: CONSULTA_ANTIGA,
      ref: SAVY,
      sha: OUTRO,
      linhas: [],
    }),
    CONSULTA_ANTIGA,
  );
  assertEquals(vazio?.linhas, 0);
  assertEquals(
    veredictoDaConsulta({
      consulta: "backups",
      ref: SAVY,
      sha: OUTRO,
      linhas: [{ x: 1 }],
    }),
    null,
  );
  // sem GITHUB_SHA (rodada local) o sha sai "local" e não casa com commit nenhum
  assertEquals(
    lerVeredicto(
      veredictoDaConsulta({
        consulta: CONSULTA_ANTIGA,
        ref: SAVY,
        sha: undefined,
        linhas: [{ ok: true }],
      }),
      CONSULTA_ANTIGA,
    )?.sha,
    "local",
  );
});

// ===========================================================================
// Lote 60-66 (06/10/2026) — a faixa histórica da CAF: prova 9a, backfill do
// registro e NUNCA apply (flag `nuncaAplicar`), só no canal da CAF (`soNosRefs`).
// ===========================================================================
const PROVA_9A = "9a-conferir-60-a-66-aplicado";
const VERSOES_60_66 = [
  "20261160000000",
  "20261161000000",
  "20261162000000",
  "20261163000000",
  "20261164000000",
  "20261165000000",
  "20261166000000",
];
const MIGRATIONS_60_66 = VERSOES_60_66.map((v) => `${v}_lote.sql`);
const ESTE_LOTE = {
  consulta: PROVA_9A,
  versoes: VERSOES_60_66,
  backfillLedger: "60-66",
  nuncaAplicar: true,
  soNosRefs: [CAF],
};
const QUANDO = { run: { createdAt: "2026-10-06T19:00:00Z" } };
const POS = { ok: true, estado: "POSITIVA", motivo: "ok", ...QUANDO };
const NEG = { ok: false, estado: "NEGATIVA", motivo: "x", ...QUANDO };
const SEM = { ok: false, estado: "SEM_EVIDENCIA", motivo: "sem run" };

Deno.test("decidirLote 60-66: nuncaAplicar com lacuna — POSITIVA = só BACKFILL; SEM_EVIDENCIA = só a 9a (CONFERIR); NEGATIVA = PARAR, MESMO com diagnóstico que prova a ausência", () => {
  const lote = { ...ESTE_LOTE, versoes: ["1", "2"] };
  assertEquals(
    decidirLote({ lote, faltam: ["1", "2"], exigeProva: false, prova: POS })
      .acao,
    "BACKFILL",
  );
  const sem = decidirLote({
    lote,
    faltam: ["1", "2"],
    exigeProva: false,
    prova: SEM,
  });
  assertEquals(sem.acao, "CONFERIR");
  assertEquals(sem.consultas, [PROVA_9A]);
  assertEquals(
    decidirLote({ lote, faltam: ["1", "2"], exigeProva: false, prova: NEG })
      .acao,
    "PARAR",
  );
  // O MUTANTE: lote COM `ausenciaConfirmadaPor` e diagnóstico TODO positivo — sem
  // a checagem de nuncaAplicar este é exatamente o caminho que devolve APLICAR.
  const comAusencia = {
    ...lote,
    ausenciaConfirmadaPor: A8,
    conferenciasAntesDoApply: [A8, B8, K8],
  };
  const diagnostico = () =>
    new Map([
      [A8, POS],
      [B8, POS],
      [K8, POS],
    ]);
  const nunca = decidirLote({
    lote: comAusencia,
    faltam: ["1", "2"],
    exigeProva: true,
    prova: NEG,
    diagnostico: diagnostico(),
  });
  assertEquals(nunca.acao, "PARAR", JSON.stringify(nunca));
  assert(
    nunca.versoes === undefined,
    "nuncaAplicar não devolve versões a aplicar",
  );
  // CONTROLE: o mesmo lote SEM a flag chega ao APLICAR (a fixture alcança o caminho que a flag fecha)
  assertEquals(
    decidirLote({
      lote: { ...comAusencia, nuncaAplicar: false },
      faltam: ["1", "2"],
      exigeProva: true,
      prova: NEG,
      diagnostico: diagnostico(),
    }).acao,
    "APLICAR",
  );
});

Deno.test("decidirLote 60-66: com o ledger COMPLETO a lógica de ledger completo vale INTEIRA — nuncaAplicar só bloqueia o APLICAR, não dispensa prova", () => {
  const lote = { ...ESTE_LOTE, versoes: ["1", "2"] };
  const d = (exigeProva: boolean, prova: any) =>
    decidirLote({ lote, faltam: [], exigeProva, prova });
  // exigeProva=true + NEGATIVA conhecida → PARAR (o atalho "NADA" a esconderia)
  const negativa = d(true, NEG);
  assertEquals(negativa.acao, "PARAR", JSON.stringify(negativa));
  assertEquals(d(true, SEM).acao, "CONFERIR");
  assertEquals(d(true, SEM).consultas, [PROVA_9A]);
  assertEquals(d(true, POS).acao, "NADA");
  assertEquals(d(false, undefined).acao, "NADA");
});

Deno.test("comandosDeConserto: lote nuncaAplicar NUNCA imprime aplicar-migrations (defesa em profundidade, mesmo se a decisão vier APLICAR)", () => {
  const loja = { titulo: "IKCOUS", ref: CAF };
  const canal = canais.canais[CAF];
  const ctx = {
    ramo: canais.ramoDaRelease,
    topo: TOPO,
    topoBancoIgual: true,
    topoFunctionsIgual: true,
    nomesPorVersao: new Map(VERSOES_60_66.map((v) => [v, `${v}_lote.sql`])),
  };
  const lote = { ...ESTE_LOTE };
  const pront = {
    lotes: [
      {
        consulta: PROVA_9A,
        lote,
        faltam: VERSOES_60_66,
        decisao: { acao: "APLICAR", versoes: VERSOES_60_66, motivo: "x" },
      },
    ],
    funcoes: [],
    bancoPronto: false,
  };
  const cmds = comandosDeConserto(loja, pront, canal, ctx);
  assert(!cmds.join("\n").includes("aplicar-migrations"), cmds.join("\n"));
  assert(!cmds.some((c) => c.startsWith("gh ")), "nenhum comando gh");
  // controle: o mesmo lote SEM a flag imprime o apply
  pront.lotes[0].lote = { ...lote, nuncaAplicar: false };
  assertStringIncludes(
    comandosDeConserto(loja, pront, canal, ctx).join("\n"),
    "aplicar-migrations.yml",
  );
});

/** CAF sem as 7 no ledger (a lacuna de verdade); Savy e o resto em dia. */
function depsLacunaDaCaf(
  ajuste: Record<string, unknown> = {},
  runsExtra: any[] = [],
  logsExtra: Record<number, string> = {},
) {
  const ledgerCompleto = ["20261190000000", "20261192000000", ...VERSOES_60_66];
  const x = deps({
    ledger: {
      [CAF]: ["20261190000000", "20261192000000"],
      [SAVY]: ledgerCompleto,
    },
    // a Savy tem a 8e verde (a evidência dela, de antes): o ruído dela fica de fora
    runsConferir: [runConferir(11, PROVA, "savy"), ...runsExtra],
    logs: { 11: log8e(SAVY, OUTRO), ...logsExtra },
    ...ajuste,
  });
  const antigo = x.d.listarMigrationsNoSha;
  x.d.listarMigrationsNoSha = async (sha: string) => [
    ...(await antigo(sha)),
    ...MIGRATIONS_60_66,
  ];
  x.d.canais = {
    ...canais,
    provasDeObjetos: [...canais.provasDeObjetos, ESTE_LOTE],
  };
  return x;
}
const logs9a = (id: number, okFalse = 0) => ({
  [id]: logConsulta(PROVA_9A, CAF, OUTRO, okFalse, 38),
});

Deno.test("CAF com a 9a POSITIVA e as 7 fora do ledger: SÓ o backfill 60-66 (nenhum apply)", async () => {
  const { d } = depsLacunaDaCaf(
    {},
    [runConferir(31, PROVA_9A, "ikcous-publicada")],
    logs9a(31),
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [
    `gh workflow run conferir-banco-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "consulta=${PROVA_9A}" -f "projeto=ikcous-publicada" -f "expected_sha=${TOPO}" -f "gravar_ledger=60-66" -f "confirmar=GRAVAR"`,
  ]);
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("CAF com a 9a NEGATIVA (com e sem o diagnóstico de ausência no ar): PARADA, sem comando de banco e SEM apply", async () => {
  for (const diag of [false, true]) {
    const logsNeg: Record<number, string> = { ...logs9a(31, 3) };
    const runs: any[] = [runConferir(31, PROVA_9A, "ikcous-publicada")];
    if (diag) {
      for (const [i, c] of [A8, B8, K8].entries()) {
        runs.push(
          runConferir(41 + i, c, "ikcous-publicada", "2026-10-06T19:30:00Z"),
        );
        logsNeg[41 + i] = logConsulta(c, CAF, OUTRO, 0, 10);
      }
    }
    const { d } = depsLacunaDaCaf({}, runs, logsNeg);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1);
    assertEquals(comandosGh(r.relatorio), [], `diag=${diag}: ${r.relatorio}`);
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
    assert(
      r.bloqueios.some(
        (b) => b.alvo.includes(CAF) && b.motivo.includes("PARAR"),
      ),
      JSON.stringify(r.bloqueios),
    );
  }
});

Deno.test("CAF sem evidência da 9a: o único comando é a 9a (só leitura) — nem backfill, nem apply", async () => {
  const { d } = depsLacunaDaCaf();
  const r = await executar(d, true);
  assertEquals(comandosGh(r.relatorio), [
    `gh workflow run conferir-banco-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "consulta=${PROVA_9A}" -f "projeto=ikcous-publicada" -f "expected_sha=${TOPO}"`,
  ]);
  assert(
    !r.relatorio.includes("GRAVAR") &&
      !r.relatorio.includes("aplicar-migrations.yml"),
  );
});

Deno.test("CAF com as 7 já no ledger: nada a fazer para o lote (nem 9a, nem backfill)", async () => {
  const { d } = depsLacunaDaCaf();
  d.migrationList = async (_ref: string) =>
    tabelaDoLedger(["20261190000000", "20261192000000", ...VERSOES_60_66]);
  const r = await executar(d, true);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assert(!r.relatorio.includes(PROVA_9A), r.relatorio);
});

Deno.test("a Savy NUNCA exige a 9a: sem o lote declarado para o ref dela, a lacuna de 60..66 na Savy é 'fora de qualquer lote' e nenhum comando cita a 9a", async () => {
  const { d } = depsLacunaDaCaf();
  d.migrationList = async (ref: string) =>
    tabelaDoLedger(
      ref === CAF
        ? ["20261190000000", "20261192000000", ...VERSOES_60_66]
        : ["20261190000000", "20261192000000"],
    );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1);
  assert(!r.relatorio.includes(PROVA_9A), r.relatorio);
  assert(
    r.bloqueios.some(
      (b) =>
        b.alvo.includes(SAVY) &&
        b.motivo.includes("fora de qualquer lote declarado"),
    ),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("lerCanais — o canais-de-backend.json real declara o lote 60-66 só na CAF e nuncaAplicar; lote nuncaAplicar com ausenciaConfirmadaPor é recusado", async () => {
  const { writeFileSync, mkdtempSync, readFileSync } = await import("node:fs");
  const { lerCanais } = await import("../scripts/frota/publicar-release.mjs");
  const real = lerCanais();
  const lote = real.provasDeObjetos.find((p: any) => p.consulta === PROVA_9A);
  assert(lote, "o lote 60-66 não está no canais-de-backend.json");
  assertEquals(lote.versoes, VERSOES_60_66);
  assertEquals(lote.nuncaAplicar, true);
  assertEquals(lote.backfillLedger, "60-66");
  assertEquals(lote.soNosRefs, [CAF]);
  assertEquals(lote.ausenciaConfirmadaPor, undefined);
  assertEquals(lote.conferenciasAntesDoApply, undefined);
  const dir = mkdtempSync(`${Deno.env.get("TEMP") ?? "/tmp"}/canais-`);
  const base = JSON.parse(
    readFileSync(
      new URL("../scripts/frota/canais-de-backend.json", import.meta.url),
      "utf8",
    ),
  );
  const escrever = (mutar: (c: any) => void) => {
    const c = structuredClone(base);
    mutar(c);
    const f = `${dir}/c-${Math.random().toString(36).slice(2)}.json`;
    writeFileSync(f, JSON.stringify(c));
    return f;
  };
  assertThrows(
    () =>
      lerCanais(
        escrever((c) => {
          c.provasDeObjetos[1].ausenciaConfirmadaPor =
            "8a-antes-92-a-202-objetos-e-corpos";
        }),
      ),
    Error,
    "nuncaAplicar",
  );
  assertThrows(
    () =>
      lerCanais(
        escrever((c) => {
          c.provasDeObjetos[1].conferenciasAntesDoApply = [
            "8b-papeis-contraditorios",
          ];
        }),
      ),
    Error,
    "nuncaAplicar",
  );
  assertThrows(
    () =>
      lerCanais(
        escrever((c) => {
          c.provasDeObjetos[1].soNosRefs = ["zzzzzzzzzzzzzzzzzzzz"];
        }),
      ),
    Error,
    "soNosRefs",
  );
  assertThrows(
    () =>
      lerCanais(
        escrever((c) => {
          c.provasDeObjetos[1].nuncaAplicar = "sim";
        }),
      ),
    Error,
    "booleano",
  );
  // o lote da 92-202 continua válido e SEM a flag
  assertEquals(real.provasDeObjetos[0].nuncaAplicar, undefined);
  // o lote da 92-202 exige a 8k (a 8c com a prova de vazia) e NÃO a 8c legada
  assertEquals(real.provasDeObjetos[0].consulta, PROVA);
  assertEquals(real.provasDeObjetos[0].conferenciasAntesDoApply, [A8, B8, K8]);
  assert(
    !JSON.stringify(real.provasDeObjetos[0].conferenciasAntesDoApply).includes(
      C8_LEGADA,
    ),
    "a 8c legada saiu do portão",
  );
});

// ===========================================================================
// O CONSUMIDOR da prova (06/10/2026): o veredito da 9a e da 8e só vale com o ROL
// FECHADO exato. Antes, uma resposta com UMA linha ok=true gerava um veredito
// aparentemente positivo, e o portão publicava em cima dela.
// ===========================================================================
const {
  ROL_DA_9A,
  ROL_DA_8E,
  ROL_DA_8K,
  ROL_DA_10A,
  ROL_DA_12A,
  ROL_DA_12B,
  ROL_DA_14A,
  ROL_DA_14B,
  ROL_DA_15A,
  ROL_DA_15B,
  ROL_DA_16A,
  ROL_DA_16B,
  ROL_DA_17A,
  ROL_DA_17B,
  ROL_DA_19A,
  ROL_DA_19B,
  ROL_DA_20A,
  ROL_DA_20B,
  ROL_DA_21A,
  ROL_DA_21B,
  ROL_DA_22A,
  ROL_DA_22B,
  ROL_DA_23A,
  ROL_DA_23B,
  ROL_DA_24A,
  ROL_DA_24B,
  ROL_DA_25A,
  ROL_DA_25B,
  ROL_DA_26A,
  ROL_DA_26B,
  ROL_DA_27A,
  ROL_DA_27B,
  ROL_DA_30A,
  ROL_DA_30B,
  ROL_DA_33A,
  ROL_DA_33B,
  ROL_DA_31A,
  ROL_DA_31B,
  ROL_DA_28A,
  ROL_DA_28B,
  ROL_DA_29A,
  ROL_DA_29B,
  ROL_DA_32A,
  ROL_DA_32B,
  ROL_DA_34A,
  ROL_DA_34B,
  ROL_DA_35A,
  ROL_DA_35B,
  ROL_DA_36A,
  ROL_DA_36B,
  ROL_DA_37A,
  ROL_DA_37B,
  ROL_DA_38A,
  ROL_DA_38B,
  ROL_DA_39A,
  ROL_DA_39B,
  ROL_DA_40A,
  ROL_DA_40B,
  ROL_DA_41A,
  ROL_DA_41B,
  ROL_DA_43A,
  ROL_DA_43B,
  ROL_DA_45A,
  ROL_DA_45B,
  ROL_DA_46A,
  ROL_DA_46B,
  ROL_DA_47A,
  ROL_DA_47B,
  ROL_DA_48A,
  ROL_DA_48B,
  ROL_DA_49A,
  ROL_DA_49B,
  ROL_DA_50A,
  ROL_DA_50B,
  ROL_DA_51A,
  ROL_DA_51B,
  ROL_DA_52A,
  ROL_DA_52B,
  ROL_DA_10B,
  ROL_FECHADO_POR_CONSULTA,
} = requireCjs("../scripts/publicacao/conferir-banco.cjs");
const linhasOk = (rol: string[]) =>
  rol.map((item) => ({ item, esperado: "x", vivo: "x", ok: true }));

const RESPOSTAS_QUE_NAO_SAO_O_ROL: Array<
  [string, (rol: string[]) => unknown[]]
> = [
  ["parcial (os presentes TODOS ok=true)", (rol) => linhasOk(rol).slice(0, 1)],
  ["parcial, só uma linha a menos", (rol) => linhasOk(rol).slice(1)],
  ["duplicada", (rol) => [...linhasOk(rol), linhasOk(rol)[0]]],
  [
    "com item desconhecido",
    (rol) => [
      ...linhasOk(rol),
      { item: "intruso", esperado: "x", vivo: "x", ok: true },
    ],
  ],
  [
    "com item trocado por outro",
    (rol) =>
      linhasOk(rol).map((l, i) => (i === 2 ? { ...l, item: "outro" } : l)),
  ],
  [
    "com coluna a mais",
    (rol) => linhasOk(rol).map((l, i) => (i === 2 ? { ...l, extra: 1 } : l)),
  ],
  [
    "com coluna faltando (sem vivo)",
    (rol) =>
      linhasOk(rol).map((l: any, i) => {
        return i === 2
          ? Object.fromEntries(Object.entries(l).filter(([k]) => k !== "vivo"))
          : l;
      }),
  ],
  [
    "com ok string",
    (rol) => linhasOk(rol).map((l, i) => (i === 2 ? { ...l, ok: "true" } : l)),
  ],
  [
    "com ok null",
    (rol) => linhasOk(rol).map((l, i) => (i === 2 ? { ...l, ok: null } : l)),
  ],
  ["sem nenhuma linha", () => []],
];

/** A evidência que o portão acharia para este log, com um run verde e fresco. */
async function evidenciaDoLog(
  consulta: string,
  projeto: string,
  ref: string,
  log: string,
) {
  return await evidenciaDaProva({
    consulta,
    projeto,
    ref,
    sha: SHA,
    topo: TOPO,
    validadeHoras: 48,
    agora: AGORA,
    deps: {
      listarRuns: async (wf: string) =>
        wf === "conferir-banco-da-loja.yml"
          ? [runConferir(77, consulta, projeto)]
          : [],
      logDoRun: async () => log,
      arvoreIgual: async () => true,
    },
  });
}

Deno.test("rol fechado: UMA fonte — o contrato por consulta do conferir-banco.cjs e o conjunto do portão são os mesmos, e cada rol é o da consulta certa", () => {
  assertEquals(
    [...Object.keys(ROL_FECHADO_POR_CONSULTA)].sort(),
    [...CONSULTAS_DE_ROL_FECHADO].sort(),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[PROVA_9A], ROL_DA_9A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[PROVA], ROL_DA_8E);
  assertEquals(ROL_FECHADO_POR_CONSULTA[K8], ROL_DA_8K);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A10], ROL_DA_10A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B10], ROL_DA_10B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A15], ROL_DA_15A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B15], ROL_DA_15B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A16], ROL_DA_16A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B16], ROL_DA_16B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A17], ROL_DA_17A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B17], ROL_DA_17B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A19], ROL_DA_19A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B19], ROL_DA_19B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A20], ROL_DA_20A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B20], ROL_DA_20B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A21], ROL_DA_21A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B21], ROL_DA_21B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A22], ROL_DA_22A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B22], ROL_DA_22B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A23], ROL_DA_23A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B23], ROL_DA_23B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A24], ROL_DA_24A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B24], ROL_DA_24B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A25], ROL_DA_25A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B25], ROL_DA_25B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A26], ROL_DA_26A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B26], ROL_DA_26B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A27], ROL_DA_27A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B27], ROL_DA_27B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A30], ROL_DA_30A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B30], ROL_DA_30B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A33], ROL_DA_33A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B33], ROL_DA_33B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A31], ROL_DA_31A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B31], ROL_DA_31B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A28], ROL_DA_28A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B28], ROL_DA_28B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A29], ROL_DA_29A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B29], ROL_DA_29B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A32], ROL_DA_32A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B32], ROL_DA_32B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A34], ROL_DA_34A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B34], ROL_DA_34B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A35], ROL_DA_35A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B35], ROL_DA_35B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A36], ROL_DA_36A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B36], ROL_DA_36B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A37], ROL_DA_37A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B37], ROL_DA_37B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A38], ROL_DA_38A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B38], ROL_DA_38B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A39], ROL_DA_39A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B39], ROL_DA_39B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A40], ROL_DA_40A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B40], ROL_DA_40B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A41], ROL_DA_41A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B41], ROL_DA_41B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A43], ROL_DA_43A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B43], ROL_DA_43B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A45], ROL_DA_45A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B45], ROL_DA_45B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A46], ROL_DA_46A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B46], ROL_DA_46B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A47], ROL_DA_47A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B47], ROL_DA_47B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A48], ROL_DA_48A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B48], ROL_DA_48B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A49], ROL_DA_49A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B49], ROL_DA_49B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A50], ROL_DA_50A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B50], ROL_DA_50B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A51], ROL_DA_51A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B51], ROL_DA_51B);
  assertEquals(ROL_FECHADO_POR_CONSULTA[A52], ROL_DA_52A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B52], ROL_DA_52B);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A10) && CONSULTAS_DE_ROL_FECHADO.has(B10),
  );
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(K8),
    "a 8k do portão é de rol fechado: só vale com rol=ok",
  );
});

for (const [consulta, rol, projeto, ref] of [
  [PROVA_9A, ROL_DA_9A, "ikcous-publicada", CAF],
  [PROVA, ROL_DA_8E, "savy", SAVY],
  [K8, ROL_DA_8K, "savy", SAVY],
  [A10, ROL_DA_10A, "savy", SAVY],
  [B10, ROL_DA_10B, "savy", SAVY],
  [A15, ROL_DA_15A, "savy", SAVY],
  [B15, ROL_DA_15B, "savy", SAVY],
  [A16, ROL_DA_16A, "savy", SAVY],
  [B16, ROL_DA_16B, "savy", SAVY],
  [A17, ROL_DA_17A, "ikcous-publicada", CAF],
  [B17, ROL_DA_17B, "savy", SAVY],
  [A19, ROL_DA_19A, "ikcous-publicada", CAF],
  [B19, ROL_DA_19B, "savy", SAVY],
  [A20, ROL_DA_20A, "ikcous-publicada", CAF],
  [B20, ROL_DA_20B, "savy", SAVY],
  [A21, ROL_DA_21A, "ikcous-publicada", CAF],
  [B21, ROL_DA_21B, "savy", SAVY],
  [A22, ROL_DA_22A, "ikcous-publicada", CAF],
  [B22, ROL_DA_22B, "savy", SAVY],
  [A23, ROL_DA_23A, "ikcous-publicada", CAF],
  [B23, ROL_DA_23B, "savy", SAVY],
  [A24, ROL_DA_24A, "ikcous-publicada", CAF],
  [B24, ROL_DA_24B, "savy", SAVY],
  [A25, ROL_DA_25A, "ikcous-publicada", CAF],
  [B25, ROL_DA_25B, "savy", SAVY],
  [A26, ROL_DA_26A, "ikcous-publicada", CAF],
  [B26, ROL_DA_26B, "savy", SAVY],
  [A27, ROL_DA_27A, "ikcous-publicada", CAF],
  [B27, ROL_DA_27B, "savy", SAVY],
  [A30, ROL_DA_30A, "ikcous-publicada", CAF],
  [B30, ROL_DA_30B, "savy", SAVY],
  [A33, ROL_DA_33A, "ikcous-publicada", CAF],
  [B33, ROL_DA_33B, "savy", SAVY],
  [A31, ROL_DA_31A, "ikcous-publicada", CAF],
  [B31, ROL_DA_31B, "savy", SAVY],
  [A28, ROL_DA_28A, "ikcous-publicada", CAF],
  [B28, ROL_DA_28B, "savy", SAVY],
  [A29, ROL_DA_29A, "ikcous-publicada", CAF],
  [B29, ROL_DA_29B, "savy", SAVY],
  [A32, ROL_DA_32A, "ikcous-publicada", CAF],
  [B32, ROL_DA_32B, "savy", SAVY],
  [A34, ROL_DA_34A, "ikcous-publicada", CAF],
  [B34, ROL_DA_34B, "savy", SAVY],
  [A35, ROL_DA_35A, "ikcous-publicada", CAF],
  [B35, ROL_DA_35B, "savy", SAVY],
  [A36, ROL_DA_36A, "ikcous-publicada", CAF],
  [B36, ROL_DA_36B, "savy", SAVY],
  [A37, ROL_DA_37A, "ikcous-publicada", CAF],
  [B37, ROL_DA_37B, "savy", SAVY],
  [A38, ROL_DA_38A, "ikcous-publicada", CAF],
  [B38, ROL_DA_38B, "savy", SAVY],
  [A39, ROL_DA_39A, "ikcous-publicada", CAF],
  [B39, ROL_DA_39B, "savy", SAVY],
  [A40, ROL_DA_40A, "ikcous-publicada", CAF],
  [B40, ROL_DA_40B, "savy", SAVY],
  [A41, ROL_DA_41A, "ikcous-publicada", CAF],
  [B41, ROL_DA_41B, "savy", SAVY],
  [A43, ROL_DA_43A, "ikcous-publicada", CAF],
  [B43, ROL_DA_43B, "savy", SAVY],
  [A45, ROL_DA_45A, "ikcous-publicada", CAF],
  [B45, ROL_DA_45B, "savy", SAVY],
  [A46, ROL_DA_46A, "ikcous-publicada", CAF],
  [B46, ROL_DA_46B, "savy", SAVY],
  [A47, ROL_DA_47A, "ikcous-publicada", CAF],
  [B47, ROL_DA_47B, "savy", SAVY],
  [A48, ROL_DA_48A, "ikcous-publicada", CAF],
  [B48, ROL_DA_48B, "savy", SAVY],
  [A49, ROL_DA_49A, "ikcous-publicada", CAF],
  [B49, ROL_DA_49B, "savy", SAVY],
  [A50, ROL_DA_50A, "ikcous-publicada", CAF],
  [B50, ROL_DA_50B, "savy", SAVY],
  [A51, ROL_DA_51A, "ikcous-publicada", CAF],
  [B51, ROL_DA_51B, "savy", SAVY],
  [A52, ROL_DA_52A, "ikcous-publicada", CAF],
  [B52, ROL_DA_52B, "savy", SAVY],
] as Array<[string, string[], string, string]>) {
  Deno.test(`veredictoDaConsulta ${consulta}: resposta que NÃO é o rol exato NUNCA vira veredito positivo (rol=invalido) e o portão a trata como SEM_EVIDENCIA`, async () => {
    for (const [nome, monta] of RESPOSTAS_QUE_NAO_SAO_O_ROL) {
      const linha = veredictoDaConsulta({
        consulta,
        ref,
        sha: OUTRO,
        linhas: monta(rol),
      });
      assert(linha, `${nome}: tem de haver uma linha de veredito`);
      assertStringIncludes(linha, " rol=invalido", nome);
      const v = lerVeredicto(linha, consulta);
      assertEquals(v?.rol, "invalido", nome);
      const e = await evidenciaDoLog(consulta, projeto, ref, `x\n${linha}\n`);
      assertEquals(e.estado, "SEM_EVIDENCIA", `${nome}: ${JSON.stringify(e)}`);
      assertEquals(e.ok, false, nome);
    }
  });

  Deno.test(`veredictoDaConsulta ${consulta}: o rol EXATO todo ok=true é POSITIVA; com uma ok=false é NEGATIVA (estrutura válida); o veredito antigo (sem rol) é SEM_EVIDENCIA`, async () => {
    const positiva = veredictoDaConsulta({
      consulta,
      ref,
      sha: OUTRO,
      linhas: linhasOk(rol),
    });
    assertStringIncludes(
      positiva,
      `linhas=${rol.length} ok_false=0 ok_nao_booleano=0 rol=ok`,
    );
    const e = await evidenciaDoLog(consulta, projeto, ref, positiva);
    assertEquals(e.estado, "POSITIVA", JSON.stringify(e));
    const reprovada = veredictoDaConsulta({
      consulta,
      ref,
      sha: OUTRO,
      linhas: linhasOk(rol).map((l, i) =>
        i === rol.length - 1 ? { ...l, ok: false } : l,
      ),
    });
    assertStringIncludes(reprovada, "ok_false=1 ok_nao_booleano=0 rol=ok");
    assertEquals(
      (await evidenciaDoLog(consulta, projeto, ref, reprovada)).estado,
      "NEGATIVA",
    );
    // o veredito ANTIGO: as mesmas contagens sem o campo `rol`
    const antigo = positiva.replace(" rol=ok", "");
    assertEquals(lerVeredicto(antigo, consulta)?.rol, undefined);
    const ea = await evidenciaDoLog(consulta, projeto, ref, antigo);
    assertEquals(ea.estado, "SEM_EVIDENCIA", JSON.stringify(ea));
    assertStringIncludes(ea.motivo, "rol fechado");
  });
}

Deno.test("consulta FORA do rol fechado (as faixas 72..83 e as antigas) segue com o formato antigo, sem o campo rol", () => {
  for (const consulta of [
    "1a-conferir-o-que-nasceu",
    "2a-marcadores-72-74",
    CONSULTA_ANTIGA,
    "7a-conferir-83",
  ]) {
    const linha = veredictoDaConsulta({
      consulta,
      ref: SAVY,
      sha: OUTRO,
      linhas: [{ item: "a", ok: true }],
    });
    assert(!linha.includes("rol="), linha);
    assertEquals(lerVeredicto(linha, consulta)?.rol, undefined);
  }
});

Deno.test("portão, 92-202 (8e) com o ledger COMPLETO: resposta parcial da 8e (rol=invalido) NUNCA gera 'pronto para publicar' nem libera o promote", async () => {
  const parcial = veredictoDaConsulta({
    consulta: PROVA,
    ref: SAVY,
    sha: OUTRO,
    linhas: linhasOk(ROL_DA_8E).slice(0, 1),
  });
  const { d, chamadas } = deps({ logs: { 11: `x\n${parcial}\n` } });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assert(
    r.bloqueios.some(
      (b) => b.alvo.includes(SAVY) && b.motivo.includes("rol fechado"),
    ),
    JSON.stringify(r.bloqueios),
  );
  // controle: o MESMO cenário com o rol exato libera
  const exata = veredictoDaConsulta({
    consulta: PROVA,
    ref: SAVY,
    sha: OUTRO,
    linhas: linhasOk(ROL_DA_8E),
  });
  const ok = deps({ logs: { 11: `x\n${exata}\n` } });
  const r2 = await executar(ok.d, true);
  assertEquals(r2.codigo, 0, r2.relatorio);
});

Deno.test("portão, 60-66 (9a) na CAF: resposta parcial da 9a NUNCA vira backfill nem apply — só pede a 9a de novo", async () => {
  const parcial = veredictoDaConsulta({
    consulta: PROVA_9A,
    ref: CAF,
    sha: OUTRO,
    linhas: linhasOk(ROL_DA_9A).slice(0, 1),
  });
  const { d } = depsLacunaDaCaf(
    {},
    [runConferir(31, PROVA_9A, "ikcous-publicada")],
    { 31: `x\n${parcial}\n` },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  assertEquals(comandosGh(r.relatorio), [
    `gh workflow run conferir-banco-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "consulta=${PROVA_9A}" -f "projeto=ikcous-publicada" -f "expected_sha=${TOPO}"`,
  ]);
  // controle: o rol exato todo ok libera SÓ o backfill
  const exata = veredictoDaConsulta({
    consulta: PROVA_9A,
    ref: CAF,
    sha: OUTRO,
    linhas: linhasOk(ROL_DA_9A),
  });
  const ok = depsLacunaDaCaf(
    {},
    [runConferir(31, PROVA_9A, "ikcous-publicada")],
    { 31: `x\n${exata}\n` },
  );
  const r2 = await executar(ok.d, true);
  assertEquals(comandosGh(r2.relatorio).length, 1);
  assertStringIncludes(r2.relatorio, "gravar_ledger=60-66");
});

// ===========================================================================
// O LOTE 20261203000000 (cupons desligados não dão desconto, issue #645) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes.
// Lote de UMA migration, de apply normal (sem backfillLedger, sem nuncaAplicar).
// Os dublês são os de sempre; o lote vem do ARQUIVO, não de uma cópia.
// ===========================================================================
const V203 = "20261203000000";
const ARQ203 = "20261203000000_cupons_desligados_nao_dao_desconto.sql";
const LOTE_REAL_203 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A10,
);
const LOJAS_203: Array<[string, string]> = [
  [CAF, "ikcous-publicada"],
  [SAVY, "savy"],
];
type Estado203 = {
  quando?: string;
  okFalse?: number;
  rol?: string | null;
} | null;

/** Runs e logs de 10a/10b para as DUAS lojas (a mesma situação em cada uma). */
function evidenciasDoLote203(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 100;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, s, linhas] of [
      [A10, a, 21],
      [B10, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!s) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, s.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        s.okFalse ?? 0,
        linhas,
        s.rol,
      );
    }
  }
  return { runs, logs };
}
function depsLote203(
  ledgerTem203: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote203(a, b);
  const ledger = ledgerTem203 ? ["20261190000000", V203] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261203000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ203, `rollback-manual-${ARQ203}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_203] };
  return x;
}
/** Os comandos `gh` do relatório que são DESTA loja. */
const comandosDaLoja = (relatorio: string, projeto: string) =>
  comandosGh(relatorio).filter((c) => c.includes(`-f "projeto=${projeto}"`));
const NEG203 = { okFalse: 5 };

Deno.test("lote 20261203000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 10a, ausência 10b, sem backfill, sem nuncaAplicar, nas duas lojas", () => {
  assert(LOTE_REAL_203, "o lote da 10a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_203.versoes, [V203]);
  assertEquals(LOTE_REAL_203.ausenciaConfirmadaPor, B10);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_203[campo], undefined, campo);
  // a 10a e a 10b são de rol fechado, e os lotes antigos continuam como estavam
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A10) && CONSULTAS_DE_ROL_FECHADO.has(B10),
  );
  const todos = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(todos, [
    PROVA,
    PROVA_9A,
    A10,
    A11,
    A12,
    A14,
    A15,
    A16,
    A17,
    A19,
    A20,
    A21,
    A22,
    A23,
    A24,
    A25,
    A26,
    A27,
    A31,
    A30,
    A28,
    A29,
    A32,
    A33,
    A34,
    A35,
    A36,
    A37,
    A38,
    A39,
    A40,
    A41,
    A43,
    A45,
    A46,
    A47,
    A48,
    A49,
    A50,
    A51,
    A52,
    A53,
    A54,
    A55,
    A56,
    A57,
    A58,
    A59,
    A61,
    "60a-conferir-estilo-card-frete-aplicado",
    "62a-conferir-mototaxi-aplicado",
    "64a-conferir-politicas-de-perfil-e-endereco-aplicado",
    "65a-conferir-codigo-do-convidado-trava-a-linha-aplicado",
    "66a-conferir-rastreio-do-convidado-sem-nota-aplicado",
    "67a-conferir-reembolso-manual-reserva-aplicado",
    "68a-conferir-avanco-status-esperado-aplicado",
    "74a-conferir-codigo-de-barras-entre-tabelas-aplicado",
    "63a-conferir-forma-do-icone-aplicado",
    "80a-conferir-pedido-entregue-na-reconciliacao-aplicado",
    "81a-conferir-compra-online-trava-preco-e-chave-aplicado",
    "82a-conferir-ex-admin-sem-acesso-nas-demais-tabelas",
    "83a-conferir-caixa-so-na-conta-da-loja-aplicado",
    "84a-conferir-produto-com-grade-aplicado",
    "85a-conferir-aviso-de-cancelados-antigos-aplicado",
    "86a-conferir-ex-admin-no-resto-do-painel-aplicado",
    "87a-conferir-resultado-mostra-tarifa-juro-e-quebra-como-despesa-aplicado",
    "88a-conferir-so-o-dono-define-cargo-aplicado",
    "89a-conferir-o-pedido-pelo-app-exige-conta-aplicado",
    "90a-conferir-busca-do-painel-por-codigo-aplicado",
    "91a-conferir-o-preco-do-produto-deixa-historico-aplicado",
    "92a-conferir-a-busca-de-pedido-pelo-numero-aplicado",
    "95a-conferir-o-frete-tem-limite-de-cotacoes-aplicado",
    "96a-conferir-o-estoque-que-volta-tranca-na-mesma-ordem-aplicado",
    "97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado",
    "98a-conferir-a-foto-da-devolucao-e-a-pergunta-tem-teto-aplicado",
    "100a-conferir-o-financeiro-descreve-a-venda-do-balcao-aplicado",
    "101a-conferir-a-lista-de-clientes-nao-repete-ninguem-aplicado",
    "102a-conferir-a-busca-do-crm-acha-o-numero-com-mais-55-aplicado",
    "103a-conferir-o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-aplicado",
    "104a-conferir-o-balcao-diz-inativo-para-a-variacao-desligada-aplicado",
    "106a-conferir-o-pedido-de-visitante-na-entrega-tem-freio-aplicado",
    "107a-conferir-a-lista-de-recomendacoes-do-produto-tem-teto-aplicado",
    "108a-conferir-a-busca-de-devolucao-acha-o-numero-do-pedido-aplicado",
    "109a-conferir-a-grade-antiga-nao-ressuscita-variacao-excluida-aplicado",
    "110a-conferir-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-aplicado",
    "111a-conferir-a-v23-recusa-o-pagamento-pelo-app-aplicado",
    "112a-conferir-cada-conta-tem-no-maximo-10-aparelhos-com-aviso-aplicado",
    "113a-conferir-a-pergunta-nasce-com-a-data-de-agora-aplicado",
    "114a-conferir-o-texto-da-avaliacao-tem-teto-no-banco-aplicado",
    "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado",
    "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado",
    "117a-conferir-as-visitas-da-loja-contam-pelo-porteiro-aplicado",
    "118a-conferir-o-nome-do-perfil-tem-teto-no-banco-aplicado",
    "119a-conferir-a-busca-por-palavras-e-o-estorno-fora-do-vencido-aplicado",
    "120a-conferir-a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-aplicado",
    "121a-conferir-as-estrelas-do-produto-aparecem-na-vitrine-aplicado",
    "122a-conferir-o-resultado-credita-o-custo-da-devolucao-de-outro-mes-aplicado",
    "123a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-aplicado",
    "124a-conferir-as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-aplicado",
    "125a-conferir-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-aplicado",
    "126a-conferir-a-busca-de-devolucao-ignora-o-acento-aplicado",
    "127a-conferir-o-sino-do-pedido-vencido-fala-do-vencimento-aplicado",
    "128a-conferir-o-caixa-e-a-conta-recusam-valor-que-nao-e-numero-aplicado",
    "150a-conferir-o-pedido-guarda-quem-vai-receber-aplicado",
    "150c-conferir-a-loja-recebe-o-plano-por-porta-unica-aplicado",
    "149a-conferir-o-cadastro-cria-o-perfil-em-toda-loja-aplicado",
    "135a-conferir-o-ranking-de-lucro-desconta-a-devolucao-aplicado",
    "140a-conferir-as-listas-do-painel-nao-repetem-ninguem-aplicado",
    "141a-conferir-o-grafico-do-financeiro-soma-so-as-contas-ativas-aplicado",
    "142a-conferir-o-crm-nao-duplica-o-comprador-com-e-sem-55-aplicado",
    "143a-conferir-repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-aplicado",
    "144a-conferir-o-item-que-nao-veio-pode-ser-devolvido-de-novo-aplicado",
    "145a-conferir-o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-aplicado",
    "146a-conferir-o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-aplicado",
    "147a-conferir-o-lucro-do-ranking-casa-com-o-financeiro-pedido-a-pedido-aplicado",
    "148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado",
    "151a-conferir-o-banner-tem-imagem-propria-no-computador-aplicado",
    "154a-conferir-o-inicio-mostra-o-dinheiro-a-devolver-aplicado",
    "155a-conferir-o-total-comprado-do-cliente-e-o-mesmo-no-crm-na-lista-e-na-ficha-aplicado",
    "157a-conferir-a-devolucao-integral-nao-perde-o-centavo-do-cupom-aplicado",
    "158a-conferir-cancelar-retirada-pronta-aplicado",
    "159a-conferir-cancelar-pedido-do-painel-confere-a-etapa-aplicado",
    "160a-conferir-o-cupom-que-nao-da-desconto-aplicado",
    "161a-conferir-o-custo-do-cancelamento-fica-no-mes-da-volta-aplicado",
    "162a-conferir-o-pedido-guarda-o-nome-antigo-da-opcao-aplicado",
    "164a-conferir-o-relatorio-de-categorias-sem-produto-aplicado",
    "165a-conferir-o-nome-publico-da-vitrine-aplicado",
    "166a-conferir-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-aplicado",
    "167b-conferir-o-cupom-nao-repete-o-codigo-aplicado",
    "168a-conferir-o-crm-ignora-reembolso-integral-aplicado",
    "180a-conferir-o-cadastro-fiscal-aplicado",
    "181a-conferir-os-fornecedores-aplicado",
    "182a-conferir-o-estado-de-vida-da-loja-aplicado",
    "183a-conferir-a-loja-muda-de-estado-so-pela-porta-aplicado",
    "184a-conferir-a-caderneta-fecha-para-o-service-role-aplicado",
    "186a-conferir-a-caderneta-confere-a-chave-sem-bcrypt-aplicado",
    "187a-conferir-a-saude-da-reconciliacao-aplicado",
    "188a-conferir-o-livro-de-registro-aplicado",
    "191a-conferir-a-loja-nova-nasce-com-a-ficha-aplicado",
    "190a-conferir-a-loja-grande-nao-trava-o-balcao-aplicado",
    "192a-conferir-o-admin-copia-e-apaga-as-fotos-aplicado",
    "193a-conferir-o-infinito-nao-entra-no-banco-aplicado",
    "194a-conferir-o-endereco-antigo-encaminha-aplicado",
    "195a-conferir-a-loja-guarda-o-dia-da-pausa-do-teste-aplicado",
    "196a-conferir-a-loja-pausa-o-pedido-novo-aplicado",
    "197a-conferir-o-catalogo-chega-ao-vivo-aplicado",
    "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado",
    "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado",
    "200a-conferir-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-aplicado",
    "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado",
    "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado",
    "203a-conferir-as-listas-dos-ajustes-nao-somem-entre-aparelhos-aplicado",
    "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado",
    "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado",
    "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado",
    "208a-conferir-a-loja-nova-confirma-entrega-e-pagamento-aplicado",
    "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
    "210a-conferir-o-caixa-pertence-ao-dia-em-que-abriu-aplicado",
    "211a-conferir-a-loja-nova-so-vende-o-que-confirmou-aplicado",
    "212a-conferir-a-visitante-deixa-o-email-aplicado",
    "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado",
    "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado",
    "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
    "216a-conferir-o-caixa-de-ontem-aberto-nao-some-do-saldo-aplicado",
    "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado",
    "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
    "219a-conferir-a-despesa-nao-entra-no-caixa-fechado-aplicado",
    "221a-conferir-o-codigo-do-pedido-vale-nos-dois-celulares-aplicado",
    "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado",
    "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado",
    "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado",
    "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado",
    "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
    "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
    "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado",
    "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado",
    "232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado",
    "233a-conferir-o-pedido-de-visitante-tem-dois-codigos-por-dia-aplicado",
    "234a-conferir-visitante-sem-confirmacao-vence-aplicado",
    "235a-conferir-so-avalia-quem-recebeu-aplicado",
    "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
    "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado",
    "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado",
    "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado",
    "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado",
    "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado",
    "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado",
    "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado",
    "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado",
    "247a-conferir-o-banco-diz-o-seu-nivel-aplicado",
    "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado",
    "249a-conferir-o-pedido-sem-item-e-recusado-aplicado",
    "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado",
    "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado",
    "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado",
    "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado",
    "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado",
    "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado",
    "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado",
    "260a-conferir-indices-banco-grande-aplicado",
    "261a-conferir-indices-banco-grande-fase2-aplicado",
    "262a-conferir-order-refunds-rls-initplan-aplicado",
    "263a-conferir-rpcs-paginadas-painel-escala-aplicado",
    "220a-conferir-desistencia-por-contato",
    "264a-conferir-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-aplicado",
    "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado",
    "266a-conferir-a-desistencia-continua-visivel-aplicado",
    "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado",
    "268a-conferir-a-loja-registra-a-devolucao-aplicado",
    // 20261717000000: o aviso do pagamento fora do prazo diz que a loja devolve (a 269).
    "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado",
    // 20261718000000: a loja desfaz o registro de devolucao (a 270).
    "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado",
    // 156a (20261404000000) fica de fora de proposito: a 404 esta em migrationsForaDaRelease
    // e nao tem lote no canais; a consulta segue no menu para quando ela for aplicada a parte.
  ]);
});

Deno.test("lote 20261203000000 — SEM evidência nenhuma: o único comando por loja é a 10a (só leitura); nenhum apply", async () => {
  const { d } = depsLote203(false);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A10}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
});

Deno.test("lote 20261203000000 — 10a NEGATIVA (a migration ainda não está no banco) e SEM a 10b: pede SÓ a 10b; nenhum apply", async () => {
  const { d } = depsLote203(false, NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B10}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261203000000 — 10a NEGATIVA + 10b POSITIVA (da mesma janela ou mais nova): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote203(false, NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ203}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  assert(!r.relatorio.includes("confirmar"), r.relatorio);
});

Deno.test("lote 20261203000000 — a 10b MAIS VELHA que a 10a negativa não vale: pede a 10b de novo, nenhum apply", async () => {
  const { d } = depsLote203(
    false,
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B10}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261203000000 — 10a NEGATIVA e 10b NEGATIVA (gatilho já existe ou corpo da validate fora do baseline): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote203(false, NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B10),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261203000000 — objetos JÁ no banco (10a POSITIVA) mas o ledger sem a versão: PARADO (o lote não declara backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote203(false, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261203000000 — apply feito (ledger com a versão) e 10a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote203(true, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261203000000 — ledger com a versão mas SEM a 10a: ainda exige a prova de objetos (a migration é nova para a loja); com a 10a NEGATIVA: PARADO", async () => {
  const sem = depsLote203(true);
  const r1 = await executar(sem.d, true);
  assertEquals(r1.codigo, 1, r1.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r1.relatorio, projeto);
    assertEquals(cmds.length, 1, r1.relatorio);
    assertStringIncludes(cmds[0], `-f "consulta=${A10}"`);
  }
  const neg = depsLote203(true, NEG203);
  const r2 = await executar(neg.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  assertEquals(neg.chamadas.promover.length, 0);
  assert(
    r2.bloqueios.some((b: any) => b.motivo.includes("PARAR")),
    JSON.stringify(r2.bloqueios),
  );
});

Deno.test("lote 20261203000000 — veredito da 10a sem rol=ok (rol=invalido ou veredito antigo) é SEM evidência: pede a 10a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote203(true, { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A10}"`);
    }
  }
});

Deno.test("lote 20261203000000 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release (era o defeito): migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote203(false);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V203} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261204000000 (a venda do balcão se anula no mesmo dia) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas
// assinantes. Lote de UMA migration, de apply normal (sem backfillLedger, sem
// nuncaAplicar). A consulta do lote é a 11a (14 linhas), a de ausência a 11b (8).
// ===========================================================================
const V204 = "20261204000000";
const ARQ204 = "20261204000000_a_venda_do_balcao_se_anula_no_mesmo_dia.sql";
const LOTE_REAL_204 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A11,
);
function evidenciasDoLote204(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 200;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A11, a, 14],
      [B11, b, 9],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
function depsLote204(
  ledgerTem204: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote204(a, b);
  const ledger = ledgerTem204 ? ["20261190000000", V204] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ204, `rollback-manual-${ARQ204}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_204] };
  return x;
}

Deno.test("lote 20261204000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 11a, ausência 11b, sem backfill, sem nuncaAplicar", () => {
  assert(LOTE_REAL_204, "o lote da 11a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_204.versoes, [V204]);
  assertEquals(LOTE_REAL_204.ausenciaConfirmadaPor, B11);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_204[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A11) && CONSULTAS_DE_ROL_FECHADO.has(B11),
  );
});

Deno.test("lote 20261204000000 — SEM evidência: o único comando por loja é a 11a (só leitura); nenhum apply", async () => {
  const { d } = depsLote204(false);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A11}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261204000000 — 11a NEGATIVA (a migration ainda não está no banco) e SEM a 11b: pede SÓ a 11b; nenhum apply", async () => {
  const { d } = depsLote204(false, NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B11}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261204000000 — 11a NEGATIVA + 11b POSITIVA (da mesma janela ou mais nova): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote204(false, NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ204}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261204000000 — a 11b MAIS VELHA que a 11a negativa não vale: pede a 11b de novo, nenhum apply", async () => {
  const { d } = depsLote204(
    false,
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B11}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261204000000 — 11a e 11b NEGATIVAS (função já existe com outro corpo ou dependência fora do esperado): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote204(false, NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B11),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261204000000 — função JÁ no banco (11a POSITIVA) mas o ledger sem a versão: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote204(false, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261204000000 — apply feito (ledger com a versão) e 11a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote204(true, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261204000000 — veredito da 11a sem rol=ok é SEM evidência: pede a 11a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote204(true, { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A11}"`);
    }
  }
});

Deno.test("lote 20261204000000 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote204(false);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V204} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261205000000 + 20261206000000 (o cupom preso diz quando a vaga volta;
// a vaga do pedido nunca cobrado volta em 1 h) do canais-de-backend.json REAL —
// como o portão o enxerga nas duas lojas assinantes. Lote de DUAS migrations, de
// apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 12a
// (24 linhas), a de ausência a 12b (10).
// ===========================================================================
const V205 = "20261205000000";
const V206 = "20261206000000";
const ARQ205 = "20261205000000_o_cupom_preso_diz_quando_a_vaga_volta.sql";
const ARQ206 =
  "20261206000000_a_vaga_do_cupom_nunca_cobrado_volta_em_uma_hora.sql";
const LOTE_REAL_205 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A12,
);
function evidenciasDoLote205(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 300;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A12, a, 24],
      [B12, b, 10],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma, só a 1205 ou as duas). */
function depsLote205(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote205(a, b);
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ205,
          `rollback-manual-${ARQ205}`,
          ARQ206,
          `rollback-manual-${ARQ206}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_205] };
  return x;
}

Deno.test("lote 20261205+06 — o canais-de-backend.json real o declara como lote de DUAS migrations de apply normal, na ordem: consulta 12a, ausência 12b, sem backfill, sem nuncaAplicar", () => {
  assert(LOTE_REAL_205, "o lote da 12a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_205.versoes, [V205, V206]);
  assertEquals(LOTE_REAL_205.ausenciaConfirmadaPor, B12);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_205[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A12) && CONSULTAS_DE_ROL_FECHADO.has(B12),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A12], ROL_DA_12A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B12], ROL_DA_12B);
});

Deno.test("lote 20261205+06 — SEM evidência: o único comando por loja é a 12a (só leitura); nenhum apply", async () => {
  const { d } = depsLote205([]);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A12}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261205+06 — 12a NEGATIVA (as migrations ainda não estão no banco) e SEM a 12b: pede SÓ a 12b; nenhum apply", async () => {
  const { d } = depsLote205([], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B12}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261205+06 — 12a NEGATIVA + 12b POSITIVA: UM comando de apply com os DOIS arquivos, 20261205 antes de 20261206, o SHA efetivo e nenhum backfill", async () => {
  const { d } = depsLote205([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(
      cmds[0],
      `-f "migracoes=${ARQ205},${ARQ206}"`,
      "a 20261206 exige a 20261205 no banco: as duas vão juntas e nesta ordem",
    );
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261205+06 — a 12b MAIS VELHA que a 12a negativa não vale: pede a 12b de novo, nenhum apply", async () => {
  const { d } = depsLote205(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B12}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261205+06 — 12a e 12b NEGATIVAS (funções novas já existem, ou a varredura tem outro corpo): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote205([], NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B12),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261205+06 — só a 20261205 no ledger (a 20261206 falhou ou não rodou) e as duas consultas NEGATIVAS: PARADO para diagnóstico, nenhum apply", async () => {
  const { d } = depsLote205([V205], NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) => b.alvo.includes(ref) && b.motivo.includes("PARAR"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261205+06 — objetos JÁ no banco (12a POSITIVA) mas o ledger sem as versões: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote205([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261205+06 — apply feito (ledger com as duas versões) e 12a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote205([V205, V206], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261205+06 — ledger com as duas versões mas a 12a NEGATIVA (um objeto divergiu): nunca libera", async () => {
  const { d, chamadas } = depsLote205([V205, V206], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
});

Deno.test("lote 20261205+06 — veredito da 12a sem rol=ok é SEM evidência: pede a 12a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote205([V205, V206], { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A12}"`);
    }
  }
});

Deno.test("lote 20261205+06 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migrations novas sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote205([]);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V205, V206])
      assert(
        r.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        `${v}: ${JSON.stringify(r.bloqueios)}`,
      );
});

// ===========================================================================
// O LOTE 20261207000000 (a coluna duplicada de contagem de uso do cupom e apagada)
// do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes.
// Lote de UMA migration, de apply normal (sem backfillLedger, sem nuncaAplicar). A
// consulta do lote é a 14a (4 linhas); a do ANTES (campo ausenciaConfirmadaPor) é a 14b
// (11 linhas) e confirma o CONTRÁRIO do precedente: a coluna PRESENTE e zerada. O portão
// só exige que ela seja POSITIVA e mais nova que a 14a negativa; não interpreta o que ela
// mede (o mecanismo de decidirLote não muda).
// ===========================================================================
const V207 = "20261207000000";
const ARQ207 = "20261207000000_o_contador_duplicado_do_cupom_morre.sql";
const LOTE_REAL_207 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A14,
);
function evidenciasDoLote207(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A14, a, 4],
      [B14, b, 13],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma ou a 20261207). */
function depsLote207(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote207(a, b);
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ207, `rollback-manual-${ARQ207}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_207] };
  return x;
}

Deno.test("lote 20261207 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 14a, o ANTES na 14b, sem backfill, sem nuncaAplicar, e as duas de rol fechado", () => {
  assert(LOTE_REAL_207, "o lote da 14a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_207.versoes, [V207]);
  assertEquals(LOTE_REAL_207.ausenciaConfirmadaPor, B14);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_207[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A14) && CONSULTAS_DE_ROL_FECHADO.has(B14),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A14], ROL_DA_14A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B14], ROL_DA_14B);
  assertEquals(ROL_DA_14A.length, 4);
  assertEquals(ROL_DA_14B.length, 13);
});

Deno.test("lote 20261207 — SEM evidência: o único comando por loja é a 14a (só leitura); nenhum apply", async () => {
  const { d } = depsLote207([]);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A14}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261207 — 14a NEGATIVA (a coluna ainda existe) e SEM a 14b: pede SÓ a 14b; nenhum apply", async () => {
  const { d } = depsLote207([], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B14}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261207 — 14a NEGATIVA + 14b POSITIVA (coluna presente e zerada): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote207([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ207}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261207 — a 14b MAIS VELHA que a 14a negativa não vale: pede a 14b de novo, nenhum apply", async () => {
  const { d } = depsLote207(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B14}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261207 — 14a e 14b NEGATIVAS (um valor diferente de 0, um NULL ou um dependente da coluna): PARADO para o dono decidir, nenhum comando de banco", async () => {
  const { d } = depsLote207([], NEG203, { okFalse: 1 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B14),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261207 — coluna JÁ apagada (14a POSITIVA) mas o ledger sem a versão: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote207([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261207 — apply feito (ledger com a versão) e 14a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote207([V207], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261207 — ledger com a versão mas a 14a NEGATIVA (a coluna voltou ou o contador mudou de forma): nunca libera", async () => {
  const { d, chamadas } = depsLote207([V207], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
});

Deno.test("lote 20261207 — veredito da 14a sem rol=ok é SEM evidência: pede a 14a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote207([V207], { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A14}"`);
    }
  }
});

Deno.test("lote 20261207 — veredito da 14b sem rol=ok NÃO autoriza o apply (nunca vira positivo): pede a 14b de novo", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote207([], NEG203, {
      rol,
      quando: "2026-10-06T19:10:00Z",
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    assert(
      !r.relatorio.includes("aplicar-migrations.yml"),
      `${rol}: ${r.relatorio}`,
    );
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${B14}"`);
    }
  }
});

Deno.test("lote 20261207 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote207([]);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V207} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261208000000 (o checkout mostra os cupons da cliente) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes.
// Lote de UMA migration, de apply normal (sem backfillLedger, sem nuncaAplicar). A
// consulta do lote é a 15a (37 linhas); a de ausência (campo ausenciaConfirmadaPor) é a
// 15b (15 linhas): nada do que a migration cria existe e o banco está na base que o
// pré-voo exige. O portão só exige que ela seja POSITIVA e mais nova que a 15a negativa;
// não interpreta o que ela mede (o mecanismo de decidirLote não muda).
// ===========================================================================
const V208 = "20261208000000";
const ARQ208 = "20261208000000_o_checkout_mostra_os_cupons_da_cliente.sql";
const LOTE_REAL_208 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A15,
);
function evidenciasDoLote208(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 800;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A15, a, 37],
      [B15, b, 15],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma ou a 20261207). */
function depsLote208(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote208(a, b);
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ208, `rollback-manual-${ARQ208}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_208] };
  return x;
}

Deno.test("lote 20261208 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 15a, a AUSÊNCIA na 15b, sem backfill, sem nuncaAplicar, e as duas de rol fechado", () => {
  assert(LOTE_REAL_208, "o lote da 15a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_208.versoes, [V208]);
  assertEquals(LOTE_REAL_208.ausenciaConfirmadaPor, B15);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_208[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A15) && CONSULTAS_DE_ROL_FECHADO.has(B15),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A15], ROL_DA_15A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B15], ROL_DA_15B);
  assertEquals(ROL_DA_15A.length, 37);
  assertEquals(ROL_DA_15B.length, 15);
});

Deno.test("lote 20261208 — SEM evidência: o único comando por loja é a 15a (só leitura); nenhum apply", async () => {
  const { d } = depsLote208([]);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A15}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261208 — 15a NEGATIVA (a migration ainda não está no banco) e SEM a 15b: pede SÓ a 15b; nenhum apply", async () => {
  const { d } = depsLote208([], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B15}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261208 — 15a NEGATIVA + 15b POSITIVA (nenhuma peça nova existe e a base é a do pré-voo): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote208([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ208}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261208 — a 15b MAIS VELHA que a 15a negativa não vale: pede a 15b de novo, nenhum apply", async () => {
  const { d } = depsLote208(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B15}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261208 — 15a e 15b NEGATIVAS (meia migration, gatilho da 203 ausente, corpo da validação fora da 203 ou peça alheia no caminho): PARADO para o dono decidir, nenhum comando de banco", async () => {
  const { d } = depsLote208([], NEG203, { okFalse: 1 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B15),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261208 — objetos JÁ no banco (15a POSITIVA) mas o ledger sem a versão: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote208([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261208 — apply feito (ledger com a versão) e 15a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote208([V208], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261208 — ledger com a versão mas a 15a NEGATIVA (uma peça sumiu ou divergiu depois do apply: gatilho, política, corpo da validação): nunca libera", async () => {
  const { d, chamadas } = depsLote208([V208], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
});

Deno.test("lote 20261208 — veredito da 15a sem rol=ok é SEM evidência: pede a 15a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote208([V208], { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A15}"`);
    }
  }
});

Deno.test("lote 20261208 — veredito da 15b sem rol=ok NÃO autoriza o apply (nunca vira positivo): pede a 15b de novo", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote208([], NEG203, {
      rol,
      quando: "2026-10-06T19:10:00Z",
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    assert(
      !r.relatorio.includes("aplicar-migrations.yml"),
      `${rol}: ${r.relatorio}`,
    );
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${B15}"`);
    }
  }
});

Deno.test("lote 20261208 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote208([]);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V208} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261209000000 + 20261210000000 (o cupom do PIX anulado volta em minutos)
// do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas
// assinantes. Lote de DUAS migrations, de apply normal (sem backfillLedger, sem
// nuncaAplicar). A consulta do lote é a 16a (32 linhas); a de ausência (campo
// ausenciaConfirmadaPor) é a 16b (14 linhas): a foto da cobrança ainda não existe e
// o banco está na base que o pré-voo exige. O portão só exige que a 16b seja POSITIVA
// e mais nova que a 16a negativa; não interpreta o que ela mede.
// ===========================================================================
const V209 = "20261209000000";
const V210 = "20261210000000";
const ARQ209 = "20261209000000_a_foto_da_cobranca_no_cancelamento.sql";
const ARQ210 =
  "20261210000000_a_vaga_do_cupom_do_pix_anulado_volta_em_minutos.sql";
const LOTE_REAL_209 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A16,
);
function evidenciasDoLote209(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 900;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A16, a, 32],
      [B16, b, 14],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma, só a 1209 ou as duas). */
function depsLote209(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote209(a, b);
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ209,
          `rollback-manual-${ARQ209}`,
          ARQ210,
          `rollback-manual-${ARQ210}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_209] };
  return x;
}

Deno.test("lote 20261209+10 — o canais-de-backend.json real o declara como lote de DUAS migrations de apply normal, na ordem: consulta 16a, ausência 16b, sem backfill, sem nuncaAplicar, as duas de rol fechado", () => {
  assert(LOTE_REAL_209, "o lote da 16a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_209.versoes, [V209, V210]);
  assertEquals(LOTE_REAL_209.ausenciaConfirmadaPor, B16);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_209[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A16) && CONSULTAS_DE_ROL_FECHADO.has(B16),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A16], ROL_DA_16A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B16], ROL_DA_16B);
  assertEquals(ROL_DA_16A.length, 32);
  assertEquals(ROL_DA_16B.length, 14);
  // as versões do lote existem como arquivo, com o rollback ao lado
  for (const v of [V209, V210]) {
    const arq = v === V209 ? ARQ209 : ARQ210;
    assert(
      Deno.statSync(`supabase/migrations/${arq}`).isFile,
      `falta a migration ${arq}`,
    );
    assert(
      Deno.statSync(`supabase/migrations/rollback-manual-${arq}`).isFile,
      `falta o rollback ${arq}`,
    );
  }
});

Deno.test("lote 20261209+10 — o _comentario do lote registra o que o banco NÃO prova: a pré-condição das functions no ar (A3), o teste do webhook, a ordem das lojas e que as duas migrations são aditivas; e o do lote 12 registra que a 12a aceita os dois estados", () => {
  const c = String(LOTE_REAL_209._comentario);
  for (const trecho of [
    "ADITIVAS",
    "medir a versao das FUNCTIONS no ar em CADA loja",
    "test/pix-anulado-webhook-20261009",
    "IKCOUS, depois Savy",
    "a 20261210 exige a foto da 20261209",
    "Almeida, Brand Meliz e Space",
  ])
    assertStringIncludes(c, trecho);
  const c12 = String(LOTE_REAL_205._comentario);
  assertStringIncludes(c12, "DEPOIS DO LOTE 16");
  assertStringIncludes(c12, "TAMBEM o estado que a 20261210000000 deixa");
});

Deno.test("lote 20261209+10 — SEM evidência: o único comando por loja é a 16a (só leitura); nenhum apply", async () => {
  const { d } = depsLote209([]);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A16}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261209+10 — 16a NEGATIVA (as migrations ainda não estão no banco) e SEM a 16b: pede SÓ a 16b; nenhum apply", async () => {
  const { d } = depsLote209([], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B16}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261209+10 — 16a NEGATIVA + 16b POSITIVA: UM comando de apply com os DOIS arquivos, 20261209 antes de 20261210, o SHA efetivo e nenhum backfill", async () => {
  const { d } = depsLote209([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(
      cmds[0],
      `-f "migracoes=${ARQ209},${ARQ210}"`,
      "a 20261210 exige a foto da 20261209 no banco: as duas vão juntas e nesta ordem",
    );
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261209+10 — a 16b MAIS VELHA que a 16a negativa não vale: pede a 16b de novo, nenhum apply", async () => {
  const { d } = depsLote209(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B16}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261209+10 — 16a e 16b NEGATIVAS (a foto já existe, ou o auxiliar/a varredura têm outro corpo): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote209([], NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B16),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261209+10 — só a 20261209 no ledger (a 20261210 falhou ou não rodou) e as duas consultas NEGATIVAS: PARADO para diagnóstico, nenhum apply", async () => {
  const { d } = depsLote209([V209], NEG203, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) => b.alvo.includes(ref) && b.motivo.includes("PARAR"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261209+10 — só a 20261209 no ledger e a 16a POSITIVA (impossível sem a 20261210, mas o ledger é quem manda): nunca libera, nenhum apply nem gravação", async () => {
  const { d, chamadas } = depsLote209([V209], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
});

Deno.test("lote 20261209+10 — objetos JÁ no banco (16a POSITIVA) mas o ledger sem as versões: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote209([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261209+10 — apply feito (ledger com as duas versões) e 16a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote209([V209, V210], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261209+10 — ledger com as duas versões mas a 16a NEGATIVA (um objeto sumiu ou divergiu depois do apply): nunca libera", async () => {
  const { d, chamadas } = depsLote209([V209, V210], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
});

Deno.test("lote 20261209+10 — veredito da 16a sem rol=ok é SEM evidência: pede a 16a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d, chamadas } = depsLote209([V209, V210], { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    assertEquals(chamadas.promover.length, 0, `${rol}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A16}"`);
    }
  }
});

Deno.test("lote 20261209+10 — veredito da 16b sem rol=ok NÃO autoriza o apply (nunca vira positivo): pede a 16b de novo", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote209([], NEG203, {
      rol,
      quando: "2026-10-06T19:10:00Z",
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    assert(
      !r.relatorio.includes("aplicar-migrations.yml"),
      `${rol}: ${r.relatorio}`,
    );
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${B16}"`);
    }
  }
});

Deno.test("lote 20261209+10 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: as duas migrations novas sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote209([]);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V209, V210])
      assert(
        r.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        `${v}: ${JSON.stringify(r.bloqueios)}`,
      );
});

// ===========================================================================
// GUARDA DE COBERTURA (09/10/2026): toda migration da frente nova (versão >=
// 20261192000000, a primeira do lote 92-202) que não é rollback está em
// EXATAMENTE UM lote do canais-de-backend.json REAL ou em
// `migrationsForaDaRelease` do politica.json REAL. Sem isto, uma migration nova
// sem lote só aparece como bloqueio no ensaio da release (publicar-release.mjs:
// "migration nova … sem prova de objetos declarada"), e uma migration em DOIS
// lotes teria duas decisões para a mesma versão.
// ===========================================================================
Deno.test("guarda: toda migration (fora rollback) com versão >= 20261192000000 está em EXATAMENTE um lote do canais-de-backend.json ou em migrationsForaDaRelease", async () => {
  const lotes = lerCanais().provasDeObjetos;
  const politicaReal = JSON.parse(
    await Deno.readTextFile("scripts/frota/politica.json"),
  );
  const fora = (politicaReal.migrationsForaDaRelease ?? []).map(
    (m: any) => m.versao,
  );
  const versoes: string[] = [];
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile && /^\d{14}_.*\.sql$/.test(e.name))
      versoes.push(e.name.slice(0, 14));
  const novas = versoes.filter((v) => v >= "20261192000000").sort();
  assert(novas.includes("20261192000000"), "a 20261192000000 sumiu da árvore");
  const erradas = novas
    .map((v) => ({
      v,
      n:
        lotes.filter((l: any) => (l.versoes ?? []).includes(v)).length +
        fora.filter((x: string) => x === v).length,
    }))
    .filter((x) => x.n !== 1);
  assertEquals(
    erradas,
    [],
    "cada migration nova tem de estar em exatamente um lote (ou fora da release)",
  );
  // e nenhum lote declara versão que não existe como arquivo
  for (const l of lotes)
    for (const v of l.versoes ?? [])
      assert(versoes.includes(v), `${l.consulta}: versão ${v} sem arquivo`);
});

// A 400 (valores negativos), a 404 (REVOKE em devoluções) e a 407 (REVOKE nas
// credenciais de frete) se aplicam à parte. As aditivas 402 e 403 continuam na release.
Deno.test("política real: a 400, a 404 e a 407 ficam FORA da release; a 402 e a 403 continuam DENTRO", async () => {
  const politicaReal = JSON.parse(
    await Deno.readTextFile("scripts/frota/politica.json"),
  );
  const nomes: string[] = [];
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile && e.name.endsWith(".sql")) nomes.push(e.name);
  const naRelease = new Set(migrationsDaRelease(nomes, politicaReal));
  assertEquals(naRelease.has("20261400000000"), false);
  assertEquals(naRelease.has("20261404000000"), false);
  assertEquals(naRelease.has("20261407000000"), false);
  assertEquals(naRelease.has("20261402000000"), true);
  assertEquals(naRelease.has("20261403000000"), true);
  // Estar fora da release e num lote ao mesmo tempo daria duas decisões.
  const lotes = lerCanais().provasDeObjetos;
  for (const versao of ["20261404000000", "20261407000000"]) {
    assertEquals(
      lotes.filter((l: any) => (l.versoes ?? []).includes(versao)).length,
      0,
    );
  }
});

// ===========================================================================
// O LOTE 20261212000000 + 20261213000000 + 20261214000000 (o estoque do painel
// segue UMA regra) do canais-de-backend.json REAL — como o portão o enxerga nas
// duas lojas assinantes. Lote de TRÊS migrations INDEPENDENTES, de apply normal
// (sem backfillLedger, sem nuncaAplicar): cada uma só troca o CORPO de UMA função
// (painel_inicio, get_admin_products_paged, get_admin_analytics_v2). A consulta do
// lote é a 17a (14 linhas); a de ausência (campo ausenciaConfirmadaPor) é a 17b
// (11 linhas): os três corpos de antes, uma sobrecarga, o EXECUTE e as colunas. O
// portão só exige que a 17b seja POSITIVA e mais nova que a 17a negativa; não
// interpreta o que ela mede. `decidirLote` não muda para este lote.
// ===========================================================================
const V212 = "20261212000000";
const V213 = "20261213000000";
const V214 = "20261214000000";
const ARQ212 =
  "20261212000000_o_inicio_conta_estoque_baixo_pela_regra_da_loja.sql";
const ARQ213 =
  "20261213000000_o_filtro_de_estoque_baixo_do_admin_segue_a_regra.sql";
const ARQ214 =
  "20261214000000_o_lucro_do_estoque_so_conta_produto_com_custo.sql";
const LOTE_REAL_212 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A17,
);
function evidenciasDoLote212(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1200;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A17, a, 14],
      [B17, b, 11],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma, parte ou as três). */
function depsLote212(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote212(a, b);
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: as três migrations são NOVAS para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ212,
          `rollback-manual-${ARQ212}`,
          ARQ213,
          `rollback-manual-${ARQ213}`,
          ARQ214,
          `rollback-manual-${ARQ214}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_212] };
  return x;
}

Deno.test("lote 20261212+13+14 — o canais-de-backend.json real o declara como lote de TRÊS migrations de apply normal, na ordem: consulta 17a, ausência 17b, sem nenhum campo a mais, as duas de rol fechado (14 e 11)", () => {
  assert(LOTE_REAL_212, "o lote da 17a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_212.versoes, [V212, V213, V214]);
  assertEquals(LOTE_REAL_212.ausenciaConfirmadaPor, B17);
  assertEquals(Object.keys(LOTE_REAL_212).sort(), [
    "_comentario",
    "ausenciaConfirmadaPor",
    "consulta",
    "versoes",
  ]);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_212[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A17) && CONSULTAS_DE_ROL_FECHADO.has(B17),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A17], ROL_DA_17A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B17], ROL_DA_17B);
  assertEquals(ROL_DA_17A.length, 14);
  assertEquals(ROL_DA_17B.length, 11);
  // o lote vem DEPOIS do lote 16 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A17), consultas.indexOf(A16) + 1);
  // as versões do lote existem como arquivo, com o rollback ao lado
  for (const arq of [ARQ212, ARQ213, ARQ214]) {
    assert(
      Deno.statSync(`supabase/migrations/${arq}`).isFile,
      `falta a migration ${arq}`,
    );
    assert(
      Deno.statSync(`supabase/migrations/rollback-manual-${arq}`).isFile,
      `falta o rollback ${arq}`,
    );
  }
});

Deno.test("lote 20261212+13+14 — o _comentario do lote registra o que o portão não mede: três migrations independentes, só corpo, o caminho 17a -> 17b -> apply, o estado parcial, a 8e, a ordem das lojas e do front e os rollbacks", () => {
  const c = String(LOTE_REAL_212._comentario);
  assert(/^[\x20-\x7e]*$/.test(c), "o _comentario é ASCII, como os outros");
  for (const trecho of [
    "TRES migrations INDEPENDENTES",
    "sem backfillLedger e sem nuncaAplicar",
    "so troca o CORPO de UMA funcao",
    "IKCOUS e Savy",
    "Almeida, Brand Meliz e Space",
    "na ordem 12, 13, 14 (independentes)",
    "ESTADO PARCIAL",
    "rollback-manual",
    "aplicar-migrations.yml",
    "17a POSITIVA",
    "ROL FECHADO (14 e 11",
    "a 8e JA aceita",
    "backfill 92-202",
    "IKCOUS, depois Savy",
    "AdminProductsView",
    "20261199000000",
    "17b POSITIVA e a 17a NEGATIVA",
  ])
    assertStringIncludes(c, trecho);
});

Deno.test("lote 20261212+13+14 — SEM evidência: o único comando por loja é a 17a (só leitura); nenhum apply", async () => {
  const { d } = depsLote212([]);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A17}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
});

Deno.test("lote 20261212+13+14 — 17a NEGATIVA (o lote ainda não está no banco) e SEM a 17b: pede SÓ a 17b; nenhum apply", async () => {
  const { d } = depsLote212([], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B17}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261212+13+14 — 17a NEGATIVA + 17b POSITIVA: UM comando de apply com os TRÊS arquivos na ordem 12, 13, 14, o SHA efetivo e nenhum backfill", async () => {
  const { d } = depsLote212([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(
      cmds[0],
      `-f "migracoes=${ARQ212},${ARQ213},${ARQ214}"`,
    );
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261212+13+14 — a 17b MAIS VELHA que a 17a negativa não vale: pede a 17b de novo, nenhum apply", async () => {
  const { d } = depsLote212(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B17}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261212+13+14 — 17a e 17b NEGATIVAS (estado parcial: parte do lote já aplicada, ou um corpo, a ACL ou uma coluna fora do esperado): PARADO citando a 17b, nenhum comando de banco", async () => {
  const { d } = depsLote212([], NEG203, { okFalse: 1 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B17),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261212+13+14 — só a 20261212 no ledger e as duas consultas NEGATIVAS: PARADO para diagnóstico, nenhum apply", async () => {
  const { d } = depsLote212([V212], NEG203, { okFalse: 1 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) => b.alvo.includes(ref) && b.motivo.includes("PARAR"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261212+13+14 — só a 20261212 no ledger e a 17a POSITIVA (o ledger é quem manda): nunca libera, nenhum apply nem gravação", async () => {
  const { d, chamadas } = depsLote212([V212], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
});

Deno.test("lote 20261212+13+14 — ledger com 20261212 e 20261213, 17a NEGATIVA e 17b POSITIVA: PARADO por contradição (a 17b diz AUSENTE e o ledger diz parte), nenhum apply", async () => {
  const { d, chamadas } = depsLote212([V212, V213], NEG203, {
    quando: "2026-10-06T19:10:00Z",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes("contradição") &&
          b.motivo.includes(V214),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261212+13+14 — objetos JÁ no banco (17a POSITIVA) mas o ledger sem as versões: PARADO (sem backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote212([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261212+13+14 — apply feito (ledger com as três versões) e 17a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote212([V212, V213, V214], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261212+13+14 — ledger com as três versões mas a 17a NEGATIVA (um corpo divergiu depois do apply): nunca libera", async () => {
  const { d, chamadas } = depsLote212([V212, V213, V214], NEG203);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261212+13+14 — veredito da 17a ou da 17b sem rol=ok é SEM evidência: pede a mesma consulta de novo, nunca libera nem aplica", async () => {
  for (const rol of ["invalido", null]) {
    const a = depsLote212([V212, V213, V214], { rol });
    const ra = await executar(a.d, true);
    assertEquals(ra.codigo, 1, `${rol}: ${ra.relatorio}`);
    assertEquals(a.chamadas.promover.length, 0, `${rol}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(ra.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${ra.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A17}"`);
    }
    const b = depsLote212([], NEG203, { rol, quando: "2026-10-06T19:10:00Z" });
    const rb = await executar(b.d, true);
    assertEquals(rb.codigo, 1, `${rol}: ${rb.relatorio}`);
    assert(
      !rb.relatorio.includes("aplicar-migrations.yml"),
      `${rol}: ${rb.relatorio}`,
    );
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(rb.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${rb.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${B17}"`);
    }
  }
});

Deno.test("lote 20261212+13+14 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: as três migrations novas sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote212([]);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V212, V213, V214])
      assert(
        r.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        `${v}: ${JSON.stringify(r.bloqueios)}`,
      );
});

// ===========================================================================
// O LOTE 20261215000000 (a política de devolução não mostra quem a editou, achado
// L) do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas
// assinantes. Lote de UMA migration, de apply normal (sem backfillLedger, sem
// nuncaAplicar). A consulta do lote é a 19a (9 linhas), a de ausência a 19b (9).
// ===========================================================================
const V215 = "20261215000000";
const ARQ215 =
  "20261215000000_a_politica_de_devolucao_nao_mostra_quem_a_editou.sql";
const LOTE_REAL_215 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A19,
);
function evidenciasDoLote215(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1500;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A19, a, 9],
      [B19, b, 9],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
function depsLote215(
  ledgerTem215: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote215(a, b);
  const ledger = ledgerTem215 ? ["20261190000000", V215] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261215000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ215, `rollback-manual-${ARQ215}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_215] };
  return x;
}

Deno.test("lote 20261215000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 19a, ausência 19b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_215, "o lote da 19a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_215.versoes, [V215]);
  assertEquals(LOTE_REAL_215.ausenciaConfirmadaPor, B19);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_215[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A19) && CONSULTAS_DE_ROL_FECHADO.has(B19),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A19], ROL_DA_19A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B19], ROL_DA_19B);
  assertEquals(ROL_DA_19A.length, 9);
  assertEquals(ROL_DA_19B.length, 9);
  // a migration e o rollback existem como arquivo, e as duas consultas estão no menu do workflow
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ215), ARQ215);
  assert(migracoes.has(`rollback-manual-${ARQ215}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A19}`);
  assertStringIncludes(workflow, `- ${B19}`);
  // o lote vem DEPOIS do lote 17 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A19), consultas.indexOf(A17) + 1);
  // o comentário do lote conta o que o dono precisa saber antes de aplicar
  const c = String(LOTE_REAL_215._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "banco de CADA loja primeiro",
    "front velho",
    "registerType prompt",
    "rollback-manual-20261215000000",
    "item 16 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
});

Deno.test("lote 20261215000000 — SEM evidência nenhuma: o único comando por loja é a 19a (só leitura); nenhum apply", async () => {
  const { d } = depsLote215(false);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A19}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261215000000 — 19a NEGATIVA (a migration ainda não está no banco) e SEM a 19b: pede SÓ a 19b; nenhum apply", async () => {
  const { d } = depsLote215(false, { okFalse: 6 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B19}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261215000000 — 19a NEGATIVA + 19b POSITIVA (da mesma janela ou mais nova): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote215(
    false,
    { okFalse: 6 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ215}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261215000000 — a 19b MAIS VELHA que a 19a negativa não vale: pede a 19b de novo, nenhum apply", async () => {
  const { d } = depsLote215(
    false,
    { okFalse: 6, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B19}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261215000000 — 19a NEGATIVA e 19b NEGATIVA (a loja não está na base de antes: tabela ausente ou grant diferente): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote215(false, { okFalse: 6 }, { okFalse: 2 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B19),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261215000000 — objetos JÁ no banco (19a POSITIVA) mas o ledger sem a versão: PARADO (o lote não declara backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote215(false, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261215000000 — apply feito (ledger com a versão) e 19a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote215(true, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261215000000 — ledger com a versão mas SEM a 19a: ainda exige a prova de objetos; com a 19a NEGATIVA: PARADO", async () => {
  const sem = depsLote215(true);
  const r1 = await executar(sem.d, true);
  assertEquals(r1.codigo, 1, r1.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r1.relatorio, projeto);
    assertEquals(cmds.length, 1, r1.relatorio);
    assertStringIncludes(cmds[0], `-f "consulta=${A19}"`);
  }
  const neg = depsLote215(true, { okFalse: 6 });
  const r2 = await executar(neg.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  assertEquals(neg.chamadas.promover.length, 0);
  assert(
    r2.bloqueios.some((b: any) => b.motivo.includes("PARAR")),
    JSON.stringify(r2.bloqueios),
  );
});

Deno.test("lote 20261215000000 — veredito da 19a sem rol=ok (rol=invalido ou veredito antigo) é SEM evidência: pede a 19a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote215(true, { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A19}"`);
    }
  }
});

Deno.test("lote 20261215000000 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote215(false);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V215} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261216000000 (o cliente apaga a foto de devolução que não usou) do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas
// assinantes. Lote de UMA migration, de apply normal (sem backfillLedger, sem
// nuncaAplicar). A consulta do lote é a 20a (6 linhas), a de ausência a 20b (6).
// ===========================================================================
const V216 = "20261216000000";
const ARQ216 =
  "20261216000000_o_cliente_apaga_a_foto_de_devolucao_que_nao_usou.sql";
const LOTE_REAL_216 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A20,
);
function evidenciasDoLote216(a: Estado203, b: Estado203) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1600;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A20, a, 6],
      [B20, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  return { runs, logs };
}
function depsLote216(
  ledgerTem216: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const { runs, logs } = evidenciasDoLote216(a, b);
  const ledger = ledgerTem216 ? ["20261190000000", V216] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261216000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ216, `rollback-manual-${ARQ216}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_216] };
  return x;
}

Deno.test("lote 20261216000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 20a, ausência 20b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_216, "o lote da 20a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_216.versoes, [V216]);
  assertEquals(LOTE_REAL_216.ausenciaConfirmadaPor, B20);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_216[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A20) && CONSULTAS_DE_ROL_FECHADO.has(B20),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A20], ROL_DA_20A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B20], ROL_DA_20B);
  assertEquals(ROL_DA_20A.length, 6);
  assertEquals(ROL_DA_20B.length, 6);
  // a migration e o rollback existem como arquivo, e as duas consultas estão no menu do workflow
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ216), ARQ216);
  assert(migracoes.has(`rollback-manual-${ARQ216}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A20}`);
  assertStringIncludes(workflow, `- ${B20}`);
  // o lote vem DEPOIS do lote 19 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A20), consultas.indexOf(A19) + 1);
  // o comentário do lote conta o que o dono precisa saber antes de aplicar
  const c = String(LOTE_REAL_216._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "banco de CADA loja primeiro",
    "front desta release logo depois",
    "o app ignora",
    "rollback-manual-20261216000000",
    "item 17 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
});

Deno.test("lote 20261216000000 — SEM evidência nenhuma: o único comando por loja é a 20a (só leitura); nenhum apply", async () => {
  const { d } = depsLote216(false);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${A20}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261216000000 — 20a NEGATIVA (a migration ainda não está no banco) e SEM a 20b: pede SÓ a 20b; nenhum apply", async () => {
  const { d } = depsLote216(false, { okFalse: 3 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B20}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261216000000 — 20a NEGATIVA + 20b POSITIVA (da mesma janela ou mais nova): o comando é o APPLY do arquivo COMPLETO com o SHA efetivo, e nenhum backfill", async () => {
  const { d } = depsLote216(
    false,
    { okFalse: 3 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ216}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
});

Deno.test("lote 20261216000000 — a 20b MAIS VELHA que a 20a negativa não vale: pede a 20b de novo, nenhum apply", async () => {
  const { d } = depsLote216(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B20}"`);
  }
  assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
});

Deno.test("lote 20261216000000 — 20a NEGATIVA e 20b NEGATIVA (a loja não está na base de antes: a política de DELETE do cliente já existe): PARADO, nenhum comando de banco", async () => {
  const { d } = depsLote216(false, { okFalse: 3 }, { okFalse: 3 });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B20),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261216000000 — objetos JÁ no banco (20a POSITIVA) mas o ledger sem a versão: PARADO (o lote não declara backfillLedger), nenhum apply nem gravação", async () => {
  const { d } = depsLote216(false, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assert(!r.relatorio.includes("GRAVAR"), r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261216000000 — apply feito (ledger com a versão) e 20a POSITIVA: nada a fazer, a release é liberada", async () => {
  const { d, chamadas } = depsLote216(true, {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(chamadas.promover.length, 1);
});

Deno.test("lote 20261216000000 — ledger com a versão mas SEM a 20a: ainda exige a prova de objetos; com a 20a NEGATIVA: PARADO", async () => {
  const sem = depsLote216(true);
  const r1 = await executar(sem.d, true);
  assertEquals(r1.codigo, 1, r1.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r1.relatorio, projeto);
    assertEquals(cmds.length, 1, r1.relatorio);
    assertStringIncludes(cmds[0], `-f "consulta=${A20}"`);
  }
  const neg = depsLote216(true, { okFalse: 3 });
  const r2 = await executar(neg.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  assertEquals(neg.chamadas.promover.length, 0);
  assert(
    r2.bloqueios.some((b: any) => b.motivo.includes("PARAR")),
    JSON.stringify(r2.bloqueios),
  );
});

Deno.test("lote 20261216000000 — veredito da 20a sem rol=ok (rol=invalido ou veredito antigo) é SEM evidência: pede a 20a de novo, nunca libera", async () => {
  for (const rol of ["invalido", null]) {
    const { d } = depsLote216(true, { rol });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, `${rol}: ${r.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A20}"`);
    }
  }
});

Deno.test("lote 20261216000000 — SEM o lote no canais-de-backend.json o portão BLOQUEIA a release: migration nova sem prova de objetos declarada, nas duas lojas", async () => {
  const { d, chamadas } = depsLote216(false);
  d.canais = { ...canais, provasDeObjetos: [] };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V216} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261217000000 (o e-mail da loja tem teto e o codigo do convidado nao se queima) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 21a (14 linhas), a de ausência a 21b (8).
// ===========================================================================
const V217 = "20261217000000";
const ARQ217 =
  "20261217000000_o_email_da_loja_tem_teto_e_o_codigo_nao_se_queima.sql";
const LOTE_REAL_217 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A21,
);
function depsLote217(
  ledgerTem217: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A21, a, 14],
      [B21, b, 8],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem217 ? ["20261190000000", V217] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261217000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ217, `rollback-manual-${ARQ217}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_217] };
  return x;
}

Deno.test("lote 20261217000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 21a, ausência 21b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_217, "o lote da 21a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_217.versoes, [V217]);
  assertEquals(LOTE_REAL_217.ausenciaConfirmadaPor, B21);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_217[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A21) && CONSULTAS_DE_ROL_FECHADO.has(B21),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A21], ROL_DA_21A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B21], ROL_DA_21B);
  assertEquals(ROL_DA_21A.length, 14);
  assertEquals(ROL_DA_21B.length, 8);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ217), ARQ217);
  assert(migracoes.has(`rollback-manual-${ARQ217}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A21}`);
  assertStringIncludes(workflow, `- ${B21}`);
  // o lote vem DEPOIS do lote 20 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A21), consultas.indexOf(A20) + 1);
  const c = String(LOTE_REAL_217._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "ADITIVA",
    "Nenhuma edge function muda",
    "banco de CADA loja primeiro",
    "front desta release logo depois",
    "por isso o banco vem antes",
    "rollback-manual-20261217000000",
    "item 18 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
});

Deno.test("lote 20261217000000 — SEM evidência: pede a 21a; 21a NEGATIVA sem a 21b: pede a 21b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A21],
    [{ okFalse: 3 }, B21],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote217(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261217000000 — 21a NEGATIVA + 21b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 21b mais VELHA não vale", async () => {
  const ok = depsLote217(
    false,
    { okFalse: 3 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ217}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote217(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B21}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261217000000 — 21a e 21b NEGATIVAS (a loja não está na base de antes): PARADO; 21a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote217(false, { okFalse: 3 }, { okFalse: 3 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B21),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote217(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261217000000 — apply feito e 21a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote217(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote217(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A21}"`);
    }
  }
  const sem = depsLote217(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V217} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261218000000 + 20261218000100 + 20261219000000 (as portas pequenas do banco) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de TRÊS
// migrations, de apply normal, num único dispatch. A consulta do lote é a 22a (15 linhas), a de
// ausência a 22b (11). A 20261218000100 não tem linha na 22b (na IKCOUS o antes dela já é o depois):
// sozinha no ledger, só a contradição com a 22b positiva a denuncia.
// ===========================================================================
const V2180 = "20261218000000";
const V2181 = "20261218000100";
const V219 = "20261219000000";
const ARQ2180 =
  "20261218000000_a_foto_do_perfil_tem_teto_e_o_painel_fecha_ao_visitante.sql";
const ARQ2181 = "20261218000100_configuracoes_e_codigos_so_do_servidor.sql";
const ARQ219 = "20261219000000_perfil_publico_so_de_quem_escreveu.sql";
const LOTE_REAL_22 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A22,
);
/** `ledger` = as versões do lote que o ledger JÁ tem (nenhuma, parte ou as três). */
function depsLote22(
  ledger: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 2200;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A22, a, 15],
      [B22, b, 11],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const registro = ["20261190000000", ...ledger];
  const x = deps({
    ledger: { [CAF]: registro, [SAVY]: registro },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: as três migrations são NOVAS para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ2180,
          `rollback-manual-${ARQ2180}`,
          ARQ2181,
          `rollback-manual-${ARQ2181}`,
          ARQ219,
          `rollback-manual-${ARQ219}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_22] };
  return x;
}

Deno.test("lote 20261218+181+219 — o canais-de-backend.json real o declara como lote de TRÊS migrations de apply normal, na ordem: consulta 22a, ausência 22b, sem nenhum campo a mais, as duas de rol fechado (15 e 11)", async () => {
  assert(LOTE_REAL_22, "o lote da 22a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_22.versoes, [V2180, V2181, V219]);
  assertEquals(LOTE_REAL_22.ausenciaConfirmadaPor, B22);
  assertEquals(Object.keys(LOTE_REAL_22).sort(), [
    "_comentario",
    "ausenciaConfirmadaPor",
    "consulta",
    "versoes",
  ]);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A22) && CONSULTAS_DE_ROL_FECHADO.has(B22),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A22], ROL_DA_22A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B22], ROL_DA_22B);
  assertEquals(ROL_DA_22A.length, 15);
  assertEquals(ROL_DA_22B.length, 11);
  // o lote vem DEPOIS do lote 21 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A22), consultas.indexOf(A21) + 1);
  for (const arq of [ARQ2180, ARQ2181, ARQ219]) {
    assert(
      Deno.statSync(`supabase/migrations/${arq}`).isFile,
      `falta a migration ${arq}`,
    );
    assert(
      Deno.statSync(`supabase/migrations/rollback-manual-${arq}`).isFile,
      `falta o rollback ${arq}`,
    );
  }
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A22}`);
  assertStringIncludes(workflow, `- ${B22}`);
});

Deno.test("lote 20261218+181+219 — o _comentario do lote registra o que o portão não mede: NÃO ADITIVAS, o caminho 22a -> 22b -> apply, o estado parcial, a ordem das lojas, os rollbacks e o runbook", () => {
  const c = String(LOTE_REAL_22._comentario);
  assert(/^[\x20-\x7e]*$/.test(c), "o _comentario é ASCII, como os outros");
  for (const trecho of [
    "Lote de TRES migrations",
    "APPLY NORMAL",
    "sem backfillLedger e sem nuncaAplicar",
    "NAO ADITIVAS",
    "IKCOUS e Savy",
    "Almeida, Brand Meliz e Space",
    "Na IKCOUS a 20261218000100 e no-op",
    "na ordem 18000000, 18000100, 19000000",
    "ESTADO PARCIAL",
    "22b POSITIVA",
    "ROL FECHADO (15 e 11 linhas)",
    "Nenhuma edge function muda",
    "IKCOUS, depois Savy",
    "rollback-manual-20261219000000_perfil_publico_so_de_quem_escreveu.sql",
    "rollback-manual-20261218000100_configuracoes_e_codigos_so_do_servidor.sql",
    "NAO se aplica na IKCOUS",
    "rollback-manual-20261218000000_a_foto_do_perfil_tem_teto_e_o_painel_fecha_ao_visitante.sql",
    "item 19 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
});

Deno.test("lote 20261218+181+219 — SEM evidência: pede a 22a; 22a NEGATIVA sem a 22b: pede SÓ a 22b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A22],
    [NEG203, B22],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote22([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
      assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261218+181+219 — 22a NEGATIVA + 22b POSITIVA mais nova: UM apply com os TRÊS arquivos na ordem, o SHA efetivo e nenhum backfill; a 22b mais VELHA não vale", async () => {
  const { d } = depsLote22([], NEG203, { quando: "2026-10-06T19:10:00Z" });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(
      cmds[0],
      `-f "migracoes=${ARQ2180},${ARQ2181},${ARQ219}"`,
    );
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote22(
    [],
    { ...NEG203, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B22}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261218+181+219 — 22a e 22b NEGATIVAS (a loja não está na base de antes ou parte do lote entrou): PARADO citando a 22b, nenhum comando de banco", async () => {
  for (const ledger of [[], [V2180]]) {
    const { d } = depsLote22(ledger, NEG203, { okFalse: 1 });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(comandosGh(r.relatorio), [], r.relatorio);
    for (const [ref] of LOJAS_203)
      assert(
        r.bloqueios.some(
          (b: any) => b.alvo.includes(ref) && b.motivo.includes("PARAR"),
        ),
        `${ledger}: ${JSON.stringify(r.bloqueios)}`,
      );
  }
});

Deno.test("lote 20261218+181+219 — SÓ a 20261218000100 no ledger (a 22b não a enxerga), 22a NEGATIVA e 22b POSITIVA: PARADO por contradição, nenhum apply", async () => {
  const { d, chamadas } = depsLote22([V2181], NEG203, {
    quando: "2026-10-06T19:10:00Z",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover.length, 0);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes("contradição"),
      ),
      JSON.stringify(r.bloqueios),
    );
});

Deno.test("lote 20261218+181+219 — objetos JÁ no banco (22a POSITIVA) mas o ledger sem as versões: PARADO (sem backfillLedger); ledger parcial e 22a POSITIVA: nunca libera", async () => {
  const { d } = depsLote22([], {});
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r.bloqueios),
    );
  const parcial = depsLote22([V2180, V2181], {});
  const r2 = await executar(parcial.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(parcial.chamadas.promover.length, 0);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
});

Deno.test("lote 20261218+181+219 — apply feito (as três no ledger) e 22a POSITIVA: liberada; 22a NEGATIVA ou veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote22([V2180, V2181, V219], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  const divergiu = depsLote22([V2180, V2181, V219], NEG203);
  const rd = await executar(divergiu.d, true);
  assertEquals(rd.codigo, 1, rd.relatorio);
  assertEquals(divergiu.chamadas.promover.length, 0);
  assert(!rd.relatorio.includes("aplicar-migrations.yml"), rd.relatorio);
  for (const rol of ["invalido", null]) {
    const { d, chamadas } = depsLote22([V2180, V2181, V219], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    assertEquals(chamadas.promover.length, 0, `${rol}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A22}"`);
    }
    const b = depsLote22([], NEG203, { rol, quando: "2026-10-06T19:10:00Z" });
    const rb = await executar(b.d, true);
    assertEquals(rb.codigo, 1, `${rol}: ${rb.relatorio}`);
    assert(
      !rb.relatorio.includes("aplicar-migrations.yml"),
      `${rol}: ${rb.relatorio}`,
    );
  }
  const sem = depsLote22([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V2180, V2181, V219])
      assert(
        r3.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        `${v}: ${JSON.stringify(r3.bloqueios)}`,
      );
});

// ===========================================================================
// O LOTE 20261220000000 (a consulta antiga de pedido por codigo fecha para o visitante) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 23a (5 linhas), a de ausência a 23b (5).
// ===========================================================================
const V220 = "20261220000000";
const ARQ220 =
  "20261220000000_a_consulta_antiga_de_pedido_por_codigo_fecha_para_o_visitante.sql";
const LOTE_REAL_217_ORDEM = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A21,
);
const LOTE_REAL_220 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A23,
);
function depsLote220(
  ledgerTem220: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A23, a, 5],
      [B23, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem220 ? ["20261190000000", V220] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261220000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ220, `rollback-manual-${ARQ220}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_220] };
  return x;
}

Deno.test("lote 20261220000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 23a, ausência 23b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_220, "o lote da 23a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_220.versoes, [V220]);
  assertEquals(LOTE_REAL_220.ausenciaConfirmadaPor, B23);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_220[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A23) && CONSULTAS_DE_ROL_FECHADO.has(B23),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A23], ROL_DA_23A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B23], ROL_DA_23B);
  assertEquals(ROL_DA_23A.length, 5);
  assertEquals(ROL_DA_23B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ220), ARQ220);
  assert(migracoes.has(`rollback-manual-${ARQ220}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A23}`);
  assertStringIncludes(workflow, `- ${B23}`);
  // o lote vem DEPOIS do lote 22 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A23), consultas.indexOf(A22) + 1);
  const c = String(LOTE_REAL_220._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "SO muda a ACL de uma funcao",
    "Exige o lote 21 (20261217000000) ja aplicado",
    "Nenhuma edge function muda",
    "Quem quebra: so um app antigo",
    "ORDEM DE DESFAZER",
    "ANTES de qualquer rollback ou reaplicacao da 20261217000000",
    "rollback-manual-20261090500000",
    "TO PUBLIC",
    "rollback-manual-20261220000000",
    "item 20 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // o texto do lote 21 nao promete uma 21b POSITIVA depois do rollback sem a ressalva da v1 aberta
  const c21 = String(LOTE_REAL_217_ORDEM._comentario);
  assertStringIncludes(c21, "DESDE QUE a v1 esteja aberta");
  assertStringIncludes(c21, "rollback-manual-20261220000000");
  // a runbook registra a ordem de desfazer nos itens 18 e 20
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "o rollback da 20261220 vem SEMPRE ANTES de qualquer rollback ou reaplicacao",
  );
  assertStringIncludes(runbook, "20261220000000_a_consulta_antiga_de_pedido");
});

Deno.test("lote 20261220000000 — SEM evidência: pede a 23a; 23a NEGATIVA sem a 23b: pede a 23b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A23],
    [{ okFalse: 3 }, B23],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote220(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261220000000 — 23a NEGATIVA + 23b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 23b mais VELHA não vale", async () => {
  const ok = depsLote220(
    false,
    { okFalse: 3 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ220}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote220(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B23}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261220000000 — 23a e 23b NEGATIVAS (a loja não está na base de antes): PARADO; 23a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote220(false, { okFalse: 3 }, { okFalse: 3 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B23),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote220(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261220000000 — apply feito e 23a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote220(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote220(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A23}"`);
    }
  }
  const sem = depsLote220(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V220} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261221000000 (a media de avaliacoes e o voto util fecham para o visitante) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 24a (3 linhas), a de ausência a 24b (3).
// ===========================================================================
const V221 = "20261221000000";
const ARQ221 =
  "20261221000000_a_media_de_avaliacoes_e_o_voto_util_fecham_para_o_visitante.sql";
const LOTE_REAL_221 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A24,
);
function depsLote221(
  ledgerTem221: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1800;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A24, a, 3],
      [B24, b, 3],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem221 ? ["20261190000000", V221] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261221000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ221, `rollback-manual-${ARQ221}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_221] };
  return x;
}

Deno.test("lote 20261221000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 24a, ausência 24b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_221, "o lote da 24a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_221.versoes, [V221]);
  assertEquals(LOTE_REAL_221.ausenciaConfirmadaPor, B24);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_221[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A24) && CONSULTAS_DE_ROL_FECHADO.has(B24),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A24], ROL_DA_24A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B24], ROL_DA_24B);
  assertEquals(ROL_DA_24A.length, 3);
  assertEquals(ROL_DA_24B.length, 3);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ221), ARQ221);
  assert(migracoes.has(`rollback-manual-${ARQ221}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A24}`);
  assertStringIncludes(workflow, `- ${B24}`);
  // o lote vem DEPOIS do lote 23 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A24), consultas.indexOf(A23) + 1);
  const c = String(LOTE_REAL_221._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "SO muda a ACL de duas funcoes",
    "Nenhuma edge function muda",
    "Quem quebra: so quem chamasse as duas SEM login",
    "rollback-manual-20261090500000",
    "TO PUBLIC",
    "rollback-manual-20261221000000",
    "item 21 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 21 e o aviso do rollback da 20261090500000
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261221000000_a_media_de_avaliacoes_e_o_voto_util_fecham_para_o_visitante.sql",
  );
  assertStringIncludes(
    runbook,
    "faz `GRANT EXECUTE ... TO PUBLIC` nas duas funcoes",
  );
});

Deno.test("lote 20261221000000 — SEM evidência: pede a 24a; 24a NEGATIVA sem a 24b: pede a 24b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A24],
    [{ okFalse: 3 }, B24],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote221(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261221000000 — 24a NEGATIVA + 24b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 24b mais VELHA não vale", async () => {
  const ok = depsLote221(
    false,
    { okFalse: 3 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ221}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote221(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B24}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261221000000 — 24a e 24b NEGATIVAS (a loja não está na base de antes): PARADO; 24a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote221(false, { okFalse: 3 }, { okFalse: 3 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B24),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote221(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261221000000 — apply feito e 24a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote221(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote221(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A24}"`);
    }
  }
  const sem = depsLote221(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V221} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261222000000 (a media de avaliacoes so responde ao administrador) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 25a (5 linhas), a de ausência a 25b (4).
// ===========================================================================
const V222 = "20261222000000";
const ARQ222 =
  "20261222000000_a_media_de_avaliacoes_so_responde_ao_administrador.sql";
const LOTE_REAL_222 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A25,
);
function depsLote222(
  ledgerTem222: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1800;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A25, a, 5],
      [B25, b, 4],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem222 ? ["20261190000000", V222] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261222000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ222, `rollback-manual-${ARQ222}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_222] };
  return x;
}

Deno.test("lote 20261222000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 25a, ausência 25b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_222, "o lote da 25a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_222.versoes, [V222]);
  assertEquals(LOTE_REAL_222.ausenciaConfirmadaPor, B25);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_222[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A25) && CONSULTAS_DE_ROL_FECHADO.has(B25),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A25], ROL_DA_25A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B25], ROL_DA_25B);
  assertEquals(ROL_DA_25A.length, 5);
  assertEquals(ROL_DA_25B.length, 4);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ222), ARQ222);
  assert(migracoes.has(`rollback-manual-${ARQ222}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A25}`);
  assertStringIncludes(workflow, `- ${B25}`);
  // o lote vem DEPOIS do lote 24 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(
    consultas.indexOf(A25),
    consultas.indexOf("24a-conferir-avaliacoes-fechadas-ao-visitante") + 1,
  );
  const c = String(LOTE_REAL_222._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E PERMISSAO, nao so ACL",
    "IF NOT public.is_admin()",
    "NAO muda assinatura, tipo de retorno, SECURITY DEFINER, VOLATILE, search_path nem ACL",
    "o lote 24 TEM DE ESTAR aplicado",
    "NAO mede a ACL",
    "Nenhuma edge function muda",
    "Quem quebra: so uma conta logada que NAO e admin",
    "rollback-manual-20261090500000",
    "TO PUBLIC",
    "rollback-manual-20261222000000",
    "item 22 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 22 e o aviso do rollback da 20261090500000
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261222000000_a_media_de_avaliacoes_so_responde_ao_administrador.sql",
  );
  assertStringIncludes(
    runbook,
    "faz `GRANT EXECUTE ... TO PUBLIC` nesta funcao",
  );
});

Deno.test("lote 20261222000000 — SEM evidência: pede a 25a; 25a NEGATIVA sem a 25b: pede a 25b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A25],
    [{ okFalse: 2 }, B25],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote222(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261222000000 — 25a NEGATIVA + 25b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 25b mais VELHA não vale", async () => {
  const ok = depsLote222(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ222}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote222(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B25}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261222000000 — 25a e 25b NEGATIVAS (a loja não está na base de antes): PARADO; 25a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote222(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B25),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote222(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261222000000 — apply feito e 25a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote222(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote222(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A25}"`);
    }
  }
  const sem = depsLote222(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V222} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261223000000 (o voto util so vale em avaliacao que o publico ve) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 26a (5 linhas), a de ausência a 26b (4).
// ===========================================================================
const V223 = "20261223000000";
const ARQ223 =
  "20261223000000_o_voto_util_so_em_avaliacao_que_o_publico_ve.sql";
const LOTE_REAL_223 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A26,
);
function depsLote223(
  ledgerTem223: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1900;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A26, a, 5],
      [B26, b, 4],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem223 ? ["20261190000000", V223] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261223000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ223, `rollback-manual-${ARQ223}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_223] };
  return x;
}

Deno.test("lote 20261223000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 26a, ausência 26b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_223, "o lote da 26a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_223.versoes, [V223]);
  assertEquals(LOTE_REAL_223.ausenciaConfirmadaPor, B26);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_223[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A26) && CONSULTAS_DE_ROL_FECHADO.has(B26),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A26], ROL_DA_26A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B26], ROL_DA_26B);
  assertEquals(ROL_DA_26A.length, 5);
  assertEquals(ROL_DA_26B.length, 4);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ223), ARQ223);
  assert(migracoes.has(`rollback-manual-${ARQ223}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A26}`);
  assertStringIncludes(workflow, `- ${B26}`);
  // o lote vem DEPOIS do lote 25 (e do 24) no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(
    consultas.indexOf(A26),
    consultas.indexOf("25a-conferir-media-de-avaliacoes-so-admin") + 1,
  );
  const c = String(LOTE_REAL_223._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E PERMISSAO, nao so ACL",
    "status = 'publicada'",
    "NAO muda assinatura, tipo de retorno, SECURITY DEFINER, VOLATILE, search_path nem ACL",
    "o lote 24 TEM DE ESTAR aplicado",
    "NAO mede a ACL",
    "Nenhuma edge function muda",
    "Quem quebra: so uma conta logada que votasse util",
    "rollback-manual-20261090500000",
    "TO PUBLIC",
    "rollback-manual-20261223000000",
    "item 23 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 22 e o aviso do rollback da 20261090500000
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261223000000_o_voto_util_so_em_avaliacao_que_o_publico_ve.sql",
  );
  assertStringIncludes(
    runbook,
    "faz `GRANT EXECUTE ... TO PUBLIC` nesta funcao",
  );
});

Deno.test("lote 20261223000000 — SEM evidência: pede a 26a; 26a NEGATIVA sem a 26b: pede a 26b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A26],
    [{ okFalse: 2 }, B26],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote223(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261223000000 — 26a NEGATIVA + 26b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 26b mais VELHA não vale", async () => {
  const ok = depsLote223(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ223}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote223(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B26}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261223000000 — 26a e 26b NEGATIVAS (a loja não está na base de antes): PARADO; 26a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote223(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B26),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote223(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261223000000 — apply feito e 26a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote223(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote223(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A26}"`);
    }
  }
  const sem = depsLote223(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V223} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261224000000 (a avaliacao nasce sem a resposta da loja) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 27a (6 linhas), a de ausência a 27b (6).
// ===========================================================================
const V224 = "20261224000000";
const ARQ224 = "20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql";
const LOTE_REAL_224 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A27,
);
function depsLote224(
  ledgerTem224: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 1900;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A27, a, 6],
      [B27, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem224 ? ["20261190000000", V224] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261224000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ224, `rollback-manual-${ARQ224}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_224] };
  return x;
}

Deno.test("lote 20261224000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 27a, ausência 27b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_224, "o lote da 27a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_224.versoes, [V224]);
  assertEquals(LOTE_REAL_224.ausenciaConfirmadaPor, B27);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_224[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A27) && CONSULTAS_DE_ROL_FECHADO.has(B27),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A27], ROL_DA_27A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B27], ROL_DA_27B);
  assertEquals(ROL_DA_27A.length, 6);
  assertEquals(ROL_DA_27B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ224), ARQ224);
  assert(migracoes.has(`rollback-manual-${ARQ224}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A27}`);
  assertStringIncludes(workflow, `- ${B27}`);
  // o lote vem DEPOIS do lote 26 (e do 25) no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(
    consultas.indexOf(A27),
    consultas.indexOf("26a-conferir-voto-util-so-em-avaliacao-publica") + 1,
  );
  const c = String(LOTE_REAL_224._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E PERMISSAO e DADO PUBLICO",
    "O gatilho NAO recusa nada",
    "NAO e administrador (rls_admin_atual)",
    "Nenhuma edge function muda e nenhum front muda",
    "27m-medir-avaliacao-forjada",
    "que NAO e portao",
    "rollback-manual-20261224000000",
    "item 24 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 24
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql",
  );
  assertStringIncludes(runbook, "27m-medir-avaliacao-forjada");
});

Deno.test("lote 20261224000000 — SEM evidência: pede a 27a; 27a NEGATIVA sem a 27b: pede a 27b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A27],
    [{ okFalse: 2 }, B27],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote224(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261224000000 — 27a NEGATIVA + 27b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 27b mais VELHA não vale", async () => {
  const ok = depsLote224(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ224}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote224(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B27}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261224000000 — 27a e 27b NEGATIVAS (a loja não está na base de antes): PARADO; 27a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote224(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B27),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote224(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261224000000 — apply feito e 27a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote224(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote224(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A27}"`);
    }
  }
  const sem = depsLote224(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V224} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261229000000 (o endereco da compra fica no pedido) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 31a (9 linhas), a de ausência a 31b (7).
// ===========================================================================
const V229 = "20261229000000";
const ARQ229 = "20261229000000_o_endereco_da_compra_fica_no_pedido.sql";
const LOTE_REAL_229 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A31,
);
function depsLote229(
  ledgerTem223: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3100;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A31, a, 9],
      [B31, b, 7],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem223 ? ["20261190000000", V229] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261229000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ229, `rollback-manual-${ARQ229}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_229] };
  return x;
}

Deno.test("lote 20261229000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 31a, ausência 31b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_229, "o lote da 31a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_229.versoes, [V229]);
  assertEquals(LOTE_REAL_229.ausenciaConfirmadaPor, B31);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_229[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A31) && CONSULTAS_DE_ROL_FECHADO.has(B31),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A31], ROL_DA_31A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B31], ROL_DA_31B);
  assertEquals(ROL_DA_31A.length, 9);
  assertEquals(ROL_DA_31B.length, 7);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ229), ARQ229);
  assert(migracoes.has(`rollback-manual-${ARQ229}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A31}`);
  assertStringIncludes(workflow, `- ${B31}`);
  // o lote vem DEPOIS do lote 27 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A31), consultas.indexOf(A27) + 1);
  const c = String(LOTE_REAL_229._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E DADO DE CLIENTE",
    "customer_data.address",
    "SEM backfill",
    "NAO muda assinatura, tipo de retorno, SECURITY DEFINER, VOLATILE, search_path nem ACL",
    "as duas trocas caem juntas",
    "NAO mede a ACL",
    "O COMPROVANTE por e-mail (_shared/comprovante.ts) NAO preferia",
    "fonteDoEnderecoDoComprovante",
    "send-order-confirmation",
    "Ordem: as edges ANTES do banco de CADA loja",
    "melhor-envio-etiqueta",
    "rollback-manual-20261229000000",
    "item 28 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 28
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261229000000_o_endereco_da_compra_fica_no_pedido.sql",
  );
  assertStringIncludes(runbook, "SEM backfill");
});

Deno.test("lote 20261229000000 — SEM evidência: pede a 31a; 31a NEGATIVA sem a 31b: pede a 31b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A31],
    [{ okFalse: 2 }, B31],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote229(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261229000000 — 31a NEGATIVA + 31b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 31b mais VELHA não vale", async () => {
  const ok = depsLote229(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ229}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote229(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B31}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261229000000 — 31a e 31b NEGATIVAS (a loja não está na base de antes): PARADO; 31a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote229(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B31),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote229(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261229000000 — apply feito e 31a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote229(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote229(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A31}"`);
    }
  }
  const sem = depsLote229(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V229} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261232000000 (a grade do CRM mede a recencia do mesmo instante da lista) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 33a (5 linhas), a de ausência a 33b (4). Só vale DEPOIS do lote 20261227000000.
// ===========================================================================
const V232 = "20261232000000";
const ARQ232 =
  "20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql";
const LOTE_REAL_232 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A33,
);
function depsLote232(
  ledgerTem223: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3300;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A33, a, 5],
      [B33, b, 4],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem223 ? ["20261190000000", V232] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261232000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ232, `rollback-manual-${ARQ232}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_232] };
  return x;
}

Deno.test("lote 20261232000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 33a, ausência 33b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_232, "o lote da 33a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_232.versoes, [V232]);
  assertEquals(LOTE_REAL_232.ausenciaConfirmadaPor, B33);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_232[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A33) && CONSULTAS_DE_ROL_FECHADO.has(B33),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A33], ROL_DA_33A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B33], ROL_DA_33B);
  assertEquals(ROL_DA_33A.length, 5);
  assertEquals(ROL_DA_33B.length, 4);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ232), ARQ232);
  assert(migracoes.has(`rollback-manual-${ARQ232}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A33}`);
  assertStringIncludes(workflow, `- ${B33}`);
  // o lote vem DEPOIS do lote 30 no arquivo (a 20261232000000 só vale depois da 20261227000000)
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A33) > consultas.indexOf(A30));
  const c = String(LOTE_REAL_232._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "ORDEM OBRIGATORIA",
    "so pode ser APLICADO DEPOIS da 20261227000000",
    "NAO muda assinatura, tipo de retorno, SECURITY DEFINER, STABLE, search_path",
    "NAO mede a ACL",
    "A 30a (lote 30) aceita os dois corpos de crm_visao",
    "rollback-manual-20261232000000",
    "ORDEM DE DESFAZER: este vem ANTES do rollback da 20261227000000",
    "item 33 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 33
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ232);
  assertStringIncludes(runbook, "APLICADO DEPOIS da 20261227000000");
});

Deno.test("lote 20261232000000 — SEM evidência: pede a 33a; 33a NEGATIVA sem a 33b: pede a 33b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A33],
    [{ okFalse: 2 }, B33],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote232(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261232000000 — 33a NEGATIVA + 33b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 33b mais VELHA não vale", async () => {
  const ok = depsLote232(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ232}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote232(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B33}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261232000000 — 33a e 33b NEGATIVAS (a loja não está na base de antes): PARADO; 33a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote232(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B33),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote232(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261232000000 — apply feito e 33a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote232(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote232(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A33}"`);
    }
  }
  const sem = depsLote232(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V232} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261227000000 + 20261228000000 (os numeros do painel: crm_visao e painel_inicio) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de DUAS
// migrations INDEPENDENTES, de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote
// é a 30a (9 linhas), a de ausência a 30b (7).
// ===========================================================================
const V227 = "20261227000000";
const V228 = "20261228000000";
const ARQ227 = "20261227000000_o_crm_compara_o_que_e_comparavel.sql";
const ARQ228 = "20261228000000_o_inicio_compara_ate_a_mesma_hora.sql";
const LOTE_REAL_227 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A30,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma, só a 227 ou as duas). */
function depsLote227(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 2300;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A30, a, 9],
      [B30, b, 7],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: as duas migrations são NOVAS para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ227,
          ARQ228,
          `rollback-manual-${ARQ227}`,
          `rollback-manual-${ARQ228}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_227] };
  return x;
}

Deno.test("lote 20261227+28 — o canais-de-backend.json real o declara como lote de DUAS migrations de apply normal: consulta 30a, ausência 30b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_227, "o lote da 30a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_227.versoes, [V227, V228]);
  assertEquals(LOTE_REAL_227.ausenciaConfirmadaPor, B30);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_227[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A30) && CONSULTAS_DE_ROL_FECHADO.has(B30),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A30], ROL_DA_30A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B30], ROL_DA_30B);
  assertEquals(ROL_DA_30A.length, 9);
  assertEquals(ROL_DA_30B.length, 7);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  for (const arq of [ARQ227, ARQ228]) {
    assert(migracoes.has(arq), arq);
    assert(migracoes.has(`rollback-manual-${arq}`));
  }
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A30}`);
  assertStringIncludes(workflow, `- ${B30}`);
  // o lote vem DEPOIS do lote 26 no arquivo e a ordem das versões é a de aplicar
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(
    consultas.indexOf(A30) >
      consultas.indexOf("26a-conferir-voto-util-so-em-avaliacao-publica"),
  );
  assert(V227 < V228);
  const c = String(LOTE_REAL_227._comentario);
  for (const trecho of [
    "DUAS migrations INDEPENDENTES",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "a devolucao entra na taxa do periodo da VENDA",
    "MESMA hora",
    "o lote 17 TEM DE ESTAR aplicado",
    "NAO mede a ACL",
    "SO UMA das duas aplicada reprova nas DUAS consultas",
    "o rollback da 20261228 vem ANTES do da 20261212",
    "rollback-manual-20261228000000",
    "rollback-manual-20261227000000",
    "item 27 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 27 e a ordem de desfazer
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ227.replace(".sql", ""));
  assertStringIncludes(runbook, "27. **Lote de DUAS migrations independentes");
  assertStringIncludes(runbook, "nesta ordem");
});

Deno.test("lote 20261227+28 — SEM evidência: pede a 30a; 30a NEGATIVA sem a 30b: pede a 30b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A30],
    [{ okFalse: 4 }, B30],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote227([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261227+28 — 30a NEGATIVA + 30b POSITIVA mais nova: UM comando de apply com os DOIS arquivos, 20261227 antes de 20261228, o SHA efetivo e nenhum backfill; 30b mais VELHA não vale", async () => {
  const ok = depsLote227(
    [],
    { okFalse: 4 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ227},${ARQ228}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote227(
    [],
    { okFalse: 5, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B30}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261227+28 — 30a e 30b NEGATIVAS (a loja não está na base de antes, ou só uma das duas migrations foi aplicada): PARADO; só a 227 no ledger: PARADO; 30a POSITIVA com o ledger sem as versões: PARADO", async () => {
  const dupla = depsLote227([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B30),
      ),
      JSON.stringify(r.bloqueios),
    );
  const soUma = depsLote227([V227], { okFalse: 2 }, { okFalse: 2 });
  const r1 = await executar(soUma.d, true);
  assertEquals(r1.codigo, 1, r1.relatorio);
  assertEquals(comandosGh(r1.relatorio), [], r1.relatorio);
  assertEquals(soUma.chamadas.promover.length, 0);
  // a 30a POSITIVA com só a 227 no ledger (impossível sem a 228, mas o ledger é quem manda): nunca libera
  const soUmaMasPositiva = depsLote227([V227], {});
  const r1b = await executar(soUmaMasPositiva.d, true);
  assertEquals(r1b.codigo, 1, r1b.relatorio);
  assertEquals(soUmaMasPositiva.chamadas.promover.length, 0);
  assertEquals(comandosGh(r1b.relatorio), [], r1b.relatorio);
  const semLedger = depsLote227([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261227+28 — apply feito (as duas versões no ledger) e 30a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote227([V227, V228], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote227([V227, V228], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A30}"`);
    }
  }
  const sem = depsLote227([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V227, V228])
      assert(
        r3.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        JSON.stringify(r3.bloqueios),
      );
});

// ===========================================================================
// O LOTE 20261225000000 (o reembolso da devolucao so e liberado quando o dinheiro sai) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 28a (8 linhas), a de ausência a 28b (5).
// ===========================================================================
const V225 = "20261225000000";
const ARQ225 =
  "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql";
const LOTE_REAL_225 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A28,
);
function depsLote225(
  ledgerTem225: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 2000;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A28, a, 8],
      [B28, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem225 ? ["20261190000000", V225] : ["20261190000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261225000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ225, `rollback-manual-${ARQ225}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_225] };
  return x;
}

Deno.test("lote 20261225000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 28a, ausência 28b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_225, "o lote da 26a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_225.versoes, [V225]);
  assertEquals(LOTE_REAL_225.ausenciaConfirmadaPor, B28);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_225[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A28) && CONSULTAS_DE_ROL_FECHADO.has(B28),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A28], ROL_DA_28A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B28], ROL_DA_28B);
  assertEquals(ROL_DA_28A.length, 8);
  assertEquals(ROL_DA_28B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ225), ARQ225);
  assert(migracoes.has(`rollback-manual-${ARQ225}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A28}`);
  assertStringIncludes(workflow, `- ${B28}`);
  // o lote vem DEPOIS do lote 30 (o ultimo da base: ..., 27, 31, 30) no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(consultas.indexOf(A28), consultas.indexOf(A30) + 1);
  const c = String(LOTE_REAL_225._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E DINHEIRO, nao so aviso",
    "devolucao_avisa_o_cliente",
    "devolucao__avisar_reembolso",
    "tr_order_refunds_avisa_reembolso_liberado",
    "NAO muda tabela, coluna, assinatura de funcao existente nem ACL",
    "Nao toca dado",
    "a loja sem a 20261175000000 recusa aqui",
    "Nenhuma edge function muda e nenhum front muda neste lote",
    "Quem quebra: ninguem",
    "rollback-manual-20261225000000",
    "item 25 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 25
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
  );
  assertStringIncludes(
    runbook,
    "`28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro`",
  );
  assertStringIncludes(
    runbook,
    "`28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao`",
  );
});

Deno.test("lote 20261225000000 — SEM evidência: pede a 28a; 28a NEGATIVA sem a 28b: pede a 28b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A28],
    [{ okFalse: 2 }, B28],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote225(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261225000000 — 28a NEGATIVA + 28b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 28b mais VELHA não vale", async () => {
  const ok = depsLote225(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ225}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote225(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B28}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261225000000 — 28a e 28b NEGATIVAS (a loja não está na base de antes): PARADO; 28a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote225(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B28),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote225(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261225000000 — apply feito e 28a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote225(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote225(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A28}"`);
    }
  }
  const sem = depsLote225(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V225} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261226000000 (a reemissao do reembolso consulta o MP antes de pagar de novo) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA
// migration, de apply normal. A consulta do lote é a 29a (9 linhas), a de ausência a 29b (5).
// ===========================================================================
const V226 = "20261226000000";
const ARQ226 =
  "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql";
const LOTE_REAL_226 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A29,
);
function depsLote226(
  ledgerTem226: boolean,
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 2100;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A29, a, 9],
      [B29, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ledgerTem226
    ? ["20261190000000", "20261225000000", V226]
    : ["20261190000000", "20261225000000"];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a 20261226000000 é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
          ARQ226,
          `rollback-manual-${ARQ226}`,
        ]
      : [
          "20261190000000_a.sql",
          "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
        ];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_226] };
  return x;
}

Deno.test("lote 20261226000000 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 29a, ausência 29b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_226, "o lote da 29a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_226.versoes, [V226]);
  assertEquals(LOTE_REAL_226.ausenciaConfirmadaPor, B29);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_226[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A29) && CONSULTAS_DE_ROL_FECHADO.has(B29),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A29], ROL_DA_29A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B29], ROL_DA_29B);
  assertEquals(ROL_DA_29A.length, 9);
  assertEquals(ROL_DA_29B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ226), ARQ226);
  assert(migracoes.has(`rollback-manual-${ARQ226}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A29}`);
  assertStringIncludes(workflow, `- ${B29}`);
  // o lote vem DEPOIS do lote 28 (e do 26, 25 e 24) no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assertEquals(
    consultas.indexOf(A29),
    consultas.indexOf(
      "28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro",
    ) + 1,
  );
  const c = String(LOTE_REAL_226._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E DINHEIRO, nao so ACL",
    "order_refund_diagnostico",
    "registrar_diagnostico_do_estorno",
    "reemitir_reembolso_da_devolucao",
    "admin_devolucao_reembolso_por_fora",
    "provou que nada saiu",
    "NAO muda assinatura, corpo nem ACL de funcao existente",
    "a loja sem o lote 28 recusa aqui",
    "ESTE lote so cria objetos que nada chama ainda",
    "Quem quebra: ninguem",
    "rollback-manual-20261226000000",
    "item 26 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c, trecho);
  // a runbook registra o lote no item 26
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql",
  );
  assertStringIncludes(
    runbook,
    "`29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes`",
  );
  assertStringIncludes(
    runbook,
    "`29b-antes-reemissao-do-reembolso-base-conhecida`",
  );
});

Deno.test("lote 20261226000000 — SEM evidência: pede a 29a; 29a NEGATIVA sem a 29b: pede a 29b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A29],
    [{ okFalse: 2 }, B29],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote226(false, a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261226000000 — 29a NEGATIVA + 29b POSITIVA mais nova: o comando é o APPLY do arquivo com o SHA efetivo, sem backfill; 29b mais VELHA não vale", async () => {
  const ok = depsLote226(
    false,
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ226}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote226(
    false,
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B29}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261226000000 — 29a e 29b NEGATIVAS (a loja não está na base de antes): PARADO; 29a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote226(false, { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B29),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote226(false, {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261226000000 — apply feito e 29a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote226(true, {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote226(true, { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A29}"`);
    }
  }
  const sem = depsLote226(false);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V226} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261230000000 + 20261231000000 (a busca de clientes: get_admin_customers_paged e crm_clientes)
// do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de DUAS
// migrations INDEPENDENTES, de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote
// é a 32a (9 linhas), a de ausência a 32b (7).
// ===========================================================================
const V230 = "20261230000000";
const V231 = "20261231000000";
const ARQ230 =
  "20261230000000_a_busca_de_clientes_acha_pelo_numero_do_whatsapp.sql";
const ARQ231 = "20261231000000_a_busca_do_crm_ignora_acento.sql";
const LOTE_REAL_230 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A32,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma, só a 230 ou as duas). */
function depsLote230(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3200;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A32, a, 9],
      [B32, b, 7],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: as duas migrations são NOVAS para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? [
          "20261190000000_a.sql",
          ARQ230,
          ARQ231,
          `rollback-manual-${ARQ230}`,
          `rollback-manual-${ARQ231}`,
        ]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_230] };
  return x;
}

Deno.test("lote 20261230+31 — o canais-de-backend.json real o declara como lote de DUAS migrations de apply normal: consulta 32a, ausência 32b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_230, "o lote da 32a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_230.versoes, [V230, V231]);
  assertEquals(LOTE_REAL_230.ausenciaConfirmadaPor, B32);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_230[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A32) && CONSULTAS_DE_ROL_FECHADO.has(B32),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A32], ROL_DA_32A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B32], ROL_DA_32B);
  assertEquals(ROL_DA_32A.length, 9);
  assertEquals(ROL_DA_32B.length, 7);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  for (const arq of [ARQ230, ARQ231]) {
    assert(migracoes.has(arq), arq);
    assert(migracoes.has(`rollback-manual-${arq}`));
  }
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A32}`);
  assertStringIncludes(workflow, `- ${B32}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 32m-medir-busca-de-clientes");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("32m-medir-busca-de-clientes"));
  // o lote vem DEPOIS do lote 27 no arquivo e a ordem das versões é a de aplicar
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A32) > consultas.indexOf(A27));
  assert(V230 < V231);
  const c = String(LOTE_REAL_230._comentario);
  for (const trecho of [
    "DUAS migrations INDEPENDENTES",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "NADA se abre",
    "o resultado so CRESCE",
    "NAO mede a ACL",
    "SO UMA das duas aplicada",
    "rollback-manual-20261231000000",
    "rollback-manual-20261230000000",
    "item 32 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 32 e a ordem de desfazer
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ230.replace(".sql", ""));
  assertStringIncludes(runbook, "32. **Lote de DUAS migrations independentes");
  assertStringIncludes(runbook, "nesta ordem");
});

Deno.test("lote 20261230+31 — SEM evidência: pede a 32a; 32a NEGATIVA sem a 32b: pede a 32b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A32],
    [{ okFalse: 4 }, B32],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote230([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261230+31 — 32a NEGATIVA + 32b POSITIVA mais nova: UM comando de apply com os DOIS arquivos, 20261230 antes de 20261231, o SHA efetivo e nenhum backfill; 32b mais VELHA não vale", async () => {
  const ok = depsLote230(
    [],
    { okFalse: 4 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ230},${ARQ231}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote230(
    [],
    { okFalse: 5, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B32}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261230+31 — 32a e 32b NEGATIVAS (a loja não está na base de antes, ou só uma das duas migrations foi aplicada): PARADO; só a 230 no ledger: PARADO; 32a POSITIVA com o ledger sem as versões: PARADO", async () => {
  const dupla = depsLote230([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B32),
      ),
      JSON.stringify(r.bloqueios),
    );
  const soUma = depsLote230([V230], { okFalse: 2 }, { okFalse: 2 });
  const r1 = await executar(soUma.d, true);
  assertEquals(r1.codigo, 1, r1.relatorio);
  assertEquals(comandosGh(r1.relatorio), [], r1.relatorio);
  assertEquals(soUma.chamadas.promover.length, 0);
  // a 32a POSITIVA com só a 230 no ledger (impossível sem a 231, mas o ledger é quem manda): nunca libera
  const soUmaMasPositiva = depsLote230([V230], {});
  const r1b = await executar(soUmaMasPositiva.d, true);
  assertEquals(r1b.codigo, 1, r1b.relatorio);
  assertEquals(soUmaMasPositiva.chamadas.promover.length, 0);
  assertEquals(comandosGh(r1b.relatorio), [], r1b.relatorio);
  const semLedger = depsLote230([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261230+31 — apply feito (as duas versões no ledger) e 32a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote230([V230, V231], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote230([V230, V231], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A32}"`);
    }
  }
  const sem = depsLote230([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    for (const v of [V230, V231])
      assert(
        r3.bloqueios.some(
          (b: any) =>
            b.alvo.includes(ref) &&
            b.motivo.includes(
              `migration nova ${v} sem prova de objetos declarada`,
            ),
        ),
        JSON.stringify(r3.bloqueios),
      );
});

// ===========================================================================
// O LOTE 20261235000000 (a venda repetida do balcao devolve a venda feita: registrar_venda_presencial) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 36a (6 linhas), a de
// ausência a 36b (5).
// ===========================================================================
const V235 = "20261235000000";
const ARQ235 =
  "20261235000000_a_venda_repetida_do_balcao_devolve_a_venda_feita.sql";
const LOTE_REAL_235 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A36,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 234). */
function depsLote235(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3600;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A36, a, 6],
      [B36, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ235, `rollback-manual-${ARQ235}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_235] };
  return x;
}

Deno.test("lote 20261235 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 36a, ausência 36b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_235, "o lote da 36a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_235.versoes, [V235]);
  assertEquals(LOTE_REAL_235.ausenciaConfirmadaPor, B36);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_235[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A36) && CONSULTAS_DE_ROL_FECHADO.has(B36),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A36], ROL_DA_36A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B36], ROL_DA_36B);
  assertEquals(ROL_DA_36A.length, 6);
  assertEquals(ROL_DA_36B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ235), ARQ235);
  assert(migracoes.has(`rollback-manual-${ARQ235}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A36}`);
  assertStringIncludes(workflow, `- ${B36}`);
  // este lote não tem medição (rol aberto): o menu não tem nenhuma 36m
  assert(!workflow.includes("- 36m-"));
  // o lote vem DEPOIS do lote 32 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A36) > consultas.indexOf(A32));
  const c = String(LOTE_REAL_235._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E DINHEIRO E ESTOQUE",
    "UMA trava consultiva transacional pela chave",
    "ULTIMA unidade",
    "Venda SEM chave nao toma trava",
    "B1_BASELINE_DIVERGENT",
    "NAO mede a ACL",
    "NAO ha medicao 36m",
    "a 9a (lote 60-66, igualdade exata) passa a fixar o corpo novo",
    "rollback-manual-20261235000000",
    "item 36 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 35 e o rollback
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ235.replace(".sql", ""));
  assertStringIncludes(runbook, "36. **Lote de UMA migration, de apply normal");
  assertStringIncludes(runbook, "Rodar a `8e` e a `9a` DE NOVO");
});

Deno.test("lote 20261235 — SEM evidência: pede a 36a; 36a NEGATIVA sem a 36b: pede a 36b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A36],
    [{ okFalse: 2 }, B36],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote235([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261235 — 36a NEGATIVA + 36b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 36b mais VELHA não vale", async () => {
  const ok = depsLote235(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ235}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote235(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B36}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261235 — 36a e 36b NEGATIVAS (a loja não está na base de antes: p.ex. a 20261199 não aplicada): PARADO; 36a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote235([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B36),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote235([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261235 — apply feito (a versão no ledger) e 36a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote235([V235], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote235([V235], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A36}"`);
    }
  }
  const sem = depsLote235([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V235} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261236000000 (a compra que da R$ 0,00 nao se paga pelo app: create_marketplace_order_v24) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 37a (6 linhas), a de
// ausência a 37b (5).
// ===========================================================================
const V236 = "20261236000000";
const ARQ236 =
  "20261236000000_a_compra_que_da_zero_reais_nao_se_paga_pelo_app.sql";
const LOTE_REAL_236 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A37,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 234). */
function depsLote236(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A37, a, 6],
      [B37, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ236, `rollback-manual-${ARQ236}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_236] };
  return x;
}

Deno.test("lote 20261236 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 37a, ausência 37b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_236, "o lote da 37a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_236.versoes, [V236]);
  assertEquals(LOTE_REAL_236.ausenciaConfirmadaPor, B37);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_236[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A37) && CONSULTAS_DE_ROL_FECHADO.has(B37),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A37], ROL_DA_37A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B37], ROL_DA_37B);
  assertEquals(ROL_DA_37A.length, 6);
  assertEquals(ROL_DA_37B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ236), ARQ236);
  assert(migracoes.has(`rollback-manual-${ARQ236}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A37}`);
  assertStringIncludes(workflow, `- ${B37}`);
  // este lote não tem medição (rol aberto): o menu não tem nenhuma 37m
  assert(!workflow.includes("- 37m-"));
  // o lote vem DEPOIS do lote 36 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A37) > consultas.indexOf(A36));
  const c = String(LOTE_REAL_236._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "E DINHEIRO, ESTOQUE E CUPOM",
    "UM bloco (o 6-ter)",
    "round(v_calculated_total, 2) <= 0",
    "pedido_sem_valor_a_pagar_pelo_app",
    "B1_BASELINE_DIVERGENT",
    "NAO mede a ACL",
    "NAO ha medicao 37m",
    "A 31a (o lote da 20261229000000) aceita o corpo novo",
    "rollback-manual-20261236000000",
    "item 37 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 37 e o rollback
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ236.replace(".sql", ""));
  assertStringIncludes(runbook, "37. **Lote de UMA migration, de apply normal");
  assertStringIncludes(runbook, "rodar a `31a`, a `37a` e a `37b` DE NOVO");
});

Deno.test("lote 20261236 — SEM evidência: pede a 37a; 37a NEGATIVA sem a 37b: pede a 37b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A37],
    [{ okFalse: 2 }, B37],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote236([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261236 — 37a NEGATIVA + 37b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 37b mais VELHA não vale", async () => {
  const ok = depsLote236(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ236}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote236(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B37}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261236 — 37a e 37b NEGATIVAS (a loja não está na base de antes: p.ex. a 20261229 não aplicada): PARADO; 37a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote236([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B37),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote236([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261236 — apply feito (a versão no ledger) e 37a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote236([V236], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote236([V236], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A37}"`);
    }
  }
  const sem = depsLote236([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V236} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261237000000 (a lojista renomeia e apaga categoria sem deixar produto orfao: renomear_categoria,
// apagar_categoria_vazia e categorias_com_uso, mais oito auxiliares fechadas) do canais-de-backend.json REAL — como o
// portão o enxerga nas duas lojas assinantes. Lote de UMA migration, de apply normal (sem backfillLedger, sem
// nuncaAplicar). A consulta do lote é a 38a (8 linhas), a de ausência a 38b (6).
// ===========================================================================
const V237 = "20261237000000";
const ARQ237 =
  "20261237000000_a_lojista_renomeia_e_apaga_categoria_sem_deixar_produto_orfao.sql";
const LOTE_REAL_237 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A38,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 237). */
function depsLote237(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A38, a, 8],
      [B38, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ237, `rollback-manual-${ARQ237}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_237] };
  return x;
}

Deno.test("lote 20261237 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 38a, ausência 38b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_237, "o lote da 38a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_237.versoes, [V237]);
  assertEquals(LOTE_REAL_237.ausenciaConfirmadaPor, B38);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_237[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A38) && CONSULTAS_DE_ROL_FECHADO.has(B38),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A38], ROL_DA_38A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B38], ROL_DA_38B);
  assertEquals(ROL_DA_38A.length, 8);
  assertEquals(ROL_DA_38B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ237), ARQ237);
  assert(migracoes.has(`rollback-manual-${ARQ237}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A38}`);
  assertStringIncludes(workflow, `- ${B38}`);
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A38) > consultas.indexOf(A34));
  const c = String(LOTE_REAL_237._comentario);
  assert(/^[\x20-\x7e]*$/.test(c), "o _comentario é ASCII, como os outros");
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "NADA se abre e NADA se apaga",
    "rollback-manual-20261237000000",
    "item 38 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 38
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ237.replace(".sql", ""));
  assertStringIncludes(
    runbook,
    "38. **Migration de apply normal: `20261237000000`",
  );
});

Deno.test("lote 20261237 — SEM evidência: pede a 38a; 38a NEGATIVA sem a 38b: pede a 38b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A38],
    [{ okFalse: 6 }, B38],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote237([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261237 — 38a NEGATIVA + 38b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 38b mais VELHA não vale", async () => {
  const ok = depsLote237(
    [],
    { okFalse: 6 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ237}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote237(
    [],
    { okFalse: 6, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B38}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261237 — 38a e 38b NEGATIVAS (a loja não está na base de antes): PARADO; 38a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote237([], { okFalse: 6 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B38),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote237([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261237 — apply feito (a versão no ledger) e 38a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote237([V237], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote237([V237], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A38}"`);
    }
  }
  const sem = depsLote237([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V237} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261238000000 (a cliente pede a exclusao da conta e a correcao do e-mail: a tabela
// pedidos_de_privacidade) do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes.
// Lote de UMA migration, de apply normal (sem backfillLedger, sem nuncaAplicar), ADITIVA e NÃO reaplicável. A
// consulta do lote é a 39a (19 linhas), a de ausência a 39b (9).
// ===========================================================================
const V238 = "20261238000000";
const ARQ238 =
  "20261238000000_a_cliente_pede_exclusao_da_conta_e_correcao_do_email.sql";
const LOTE_REAL_238 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A39,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 238). */
function depsLote238(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3900;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A39, a, 19],
      [B39, b, 9],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ238, `rollback-manual-${ARQ238}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_238] };
  return x;
}

Deno.test("lote 20261238 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 39a, ausência 39b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_238, "o lote da 39a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_238.versoes, [V238]);
  assertEquals(LOTE_REAL_238.ausenciaConfirmadaPor, B39);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_238[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A39) && CONSULTAS_DE_ROL_FECHADO.has(B39),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A39], ROL_DA_39A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B39], ROL_DA_39B);
  assertEquals(ROL_DA_39A.length, 19);
  assertEquals(ROL_DA_39B.length, 9);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ238), ARQ238);
  assert(migracoes.has(`rollback-manual-${ARQ238}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A39}`);
  assertStringIncludes(workflow, `- ${B39}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(
    workflow,
    "- 39m-medir-privilegios-do-roteiro-de-privacidade",
  );
  assert(
    !CONSULTAS_DE_ROL_FECHADO.has(
      "39m-medir-privilegios-do-roteiro-de-privacidade",
    ),
  );
  // o lote vem DEPOIS do lote 35 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A39) > consultas.indexOf(A35));
  const c = String(LOTE_REAL_238._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "DADO DE CLIENTE",
    "NAO e reaplicavel",
    "com REFERENCES em auth.users",
    "o roteiro APAGA dado real de login e fica com o DONO",
    "RECUSA se houver QUALQUER pedido registrado",
    "rollback-manual-20261238000000",
    "item 39 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 39, o roteiro manual fora dele e o rollback
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ238.replace(".sql", ""));
  assertStringIncludes(runbook, "39. **Lote de UMA migration, de apply normal");
  assertStringIncludes(runbook, "rodar a `39a` e a `39b` DE NOVO");
  assertStringIncludes(runbook, "O ROTEIRO MANUAL NAO ENTRA NESTE LOTE");
});

Deno.test("lote 20261238 — SEM evidência: pede a 39a; 39a NEGATIVA sem a 39b: pede a 39b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A39],
    [{ okFalse: 2 }, B39],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote238([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261238 — 39a NEGATIVA + 39b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 39b mais VELHA não vale", async () => {
  const ok = depsLote238(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ238}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote238(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B39}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261238 — 39a e 39b NEGATIVAS (a loja não está na base de antes: p.ex. a migration pela metade): PARADO; 39a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote238([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B39),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote238([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261238 — apply feito (a versão no ledger) e 39a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote238([V238], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote238([V238], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A39}"`);
    }
  }
  const sem = depsLote238([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V238} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261234000000 (o lucro so conta produto com custo: get_admin_analytics_v2) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 35a (6 linhas), a de
// ausência a 35b (5).
// ===========================================================================
const V234 = "20261234000000";
const ARQ234 = "20261234000000_o_lucro_so_conta_produto_com_custo.sql";
const LOTE_REAL_234 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A35,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 234). */
function depsLote234(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3500;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A35, a, 6],
      [B35, b, 5],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ234, `rollback-manual-${ARQ234}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_234] };
  return x;
}

Deno.test("lote 20261234 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 35a, ausência 35b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_234, "o lote da 35a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_234.versoes, [V234]);
  assertEquals(LOTE_REAL_234.ausenciaConfirmadaPor, B35);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_234[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A35) && CONSULTAS_DE_ROL_FECHADO.has(B35),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A35], ROL_DA_35A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B35], ROL_DA_35B);
  assertEquals(ROL_DA_35A.length, 6);
  assertEquals(ROL_DA_35B.length, 5);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ234), ARQ234);
  assert(migracoes.has(`rollback-manual-${ARQ234}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A35}`);
  assertStringIncludes(workflow, `- ${B35}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 35m-medir-lucro-so-com-custo");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("35m-medir-lucro-so-com-custo"));
  // o lote vem DEPOIS do lote 32 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A35) > consultas.indexOf(A32));
  const c = String(LOTE_REAL_234._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "MUDA O NUMERO QUE A LOJISTA LE",
    "NAO mede a ACL",
    "produtos.custo IS NOT NULL",
    "o lote 17 TEM DE ESTAR aplicado",
    "rollback-manual-20261234000000",
    "item 35 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 35 e o rollback
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ234.replace(".sql", ""));
  assertStringIncludes(runbook, "35. **Lote de UMA migration, de apply normal");
  assertStringIncludes(runbook, "rodar a `17a` e a `8e` DE NOVO");
});

Deno.test("lote 20261234 — SEM evidência: pede a 35a; 35a NEGATIVA sem a 35b: pede a 35b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A35],
    [{ okFalse: 2 }, B35],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote234([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261234 — 35a NEGATIVA + 35b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 35b mais VELHA não vale", async () => {
  const ok = depsLote234(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ234}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote234(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B35}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261234 — 35a e 35b NEGATIVAS (a loja não está na base de antes: p.ex. o lote 17 não aplicado): PARADO; 35a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote234([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B35),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote234([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261234 — apply feito (a versão no ledger) e 35a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote234([V234], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote234([V234], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A35}"`);
    }
  }
  const sem = depsLote234([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V234} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261239000000 (a identidade legal da loja: upsert_store_config, as tres colunas de store_config e a v_store_config) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 40a (11 linhas), a de
// ausência a 40b (10).
// ===========================================================================
const V239 = "20261239000000";
const ARQ239 =
  "20261239000000_a_loja_declara_quem_e_na_nota_e_como_falar_com_ela.sql";
const LOTE_REAL_239 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A40,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 239). */
function depsLote239(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4000;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A40, a, 11],
      [B40, b, 10],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ239, `rollback-manual-${ARQ239}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_239] };
  return x;
}

Deno.test("lote 20261239 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 40a, ausência 40b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_239, "o lote da 40a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_239.versoes, [V239]);
  assertEquals(LOTE_REAL_239.ausenciaConfirmadaPor, B40);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_239[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A40) && CONSULTAS_DE_ROL_FECHADO.has(B40),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A40], ROL_DA_40A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B40], ROL_DA_40B);
  assertEquals(ROL_DA_40A.length, 11);
  assertEquals(ROL_DA_40B.length, 10);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ239), ARQ239);
  assert(migracoes.has(`rollback-manual-${ARQ239}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A40}`);
  assertStringIncludes(workflow, `- ${B40}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 40m-medir-identidade-legal-da-loja");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("40m-medir-identidade-legal-da-loja"));
  // o lote vem DEPOIS do lote 32 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A40) > consultas.indexOf(A32));
  const c = String(LOTE_REAL_239._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "ADITIVA e OPCIONAL",
    "NAO mede o EXECUTE da funcao",
    "O ACL DA VIEW e' o que o DESFAZER precisa",
    "DROP VIEW + CREATE VIEW + GRANT ALL",
    "uma loja com ACL diferente reprova na 40b e NAO recebe o apply",
    "ANTES de publicar o front",
    "DADO_DA_LOJA_NAO_SE_APAGA_SEM_QUERER",
    "rollback-manual-20261239000000",
    "rodar a 8e, a 9a, a 40a e a 40b DE NOVO",
    "item 40 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 40, o ACL da view e o rollback
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ239.replace(".sql", ""));
  assertStringIncludes(runbook, "40. **Lote de UMA migration, de apply normal");
  assertStringIncludes(
    runbook,
    "rodar a `8e`, a `9a`, a `40a` e a `40b` DE NOVO",
  );
  assertStringIncludes(runbook, "O ACL DA VIEW e' o que o DESFAZER precisa");
});

Deno.test("lote 20261239 — SEM evidência: pede a 40a; 40a NEGATIVA sem a 40b: pede a 40b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A40],
    [{ okFalse: 2 }, B40],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote239([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261239 — 40a NEGATIVA + 40b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 40b mais VELHA não vale", async () => {
  const ok = depsLote239(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ239}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote239(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B40}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261239 — 40a e 40b NEGATIVAS (a loja não está na base de antes: p.ex. o ACL da view que o rollback não reproduziria): PARADO; 40a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote239([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B40),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote239([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261239 — apply feito (a versão no ledger) e 40a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote239([V239], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote239([V239], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A40}"`);
    }
  }
  const sem = depsLote239([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V239} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261240000000 (a cliente e avisada quando a loja responde a pergunta dela: answer_question_atomic, as duas sobrecargas) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 41a (10 linhas), a de
// ausência a 41b (8).
// ===========================================================================
const V240 = "20261240000000";
const ARQ240 =
  "20261240000000_a_cliente_e_avisada_quando_a_loja_responde_sua_pergunta.sql";
const LOTE_REAL_240 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A41,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 240). */
function depsLote240(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4100;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A41, a, 10],
      [B41, b, 8],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ240, `rollback-manual-${ARQ240}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_240] };
  return x;
}

Deno.test("lote 20261240 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 41a, ausência 41b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_240, "o lote da 41a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_240.versoes, [V240]);
  assertEquals(LOTE_REAL_240.ausenciaConfirmadaPor, B41);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_240[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A41) && CONSULTAS_DE_ROL_FECHADO.has(B41),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A41], ROL_DA_41A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B41], ROL_DA_41B);
  assertEquals(ROL_DA_41A.length, 10);
  assertEquals(ROL_DA_41B.length, 8);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ240), ARQ240);
  assert(migracoes.has(`rollback-manual-${ARQ240}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A41}`);
  assertStringIncludes(workflow, `- ${B41}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 41m-medir-pergunta-respondida");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("41m-medir-pergunta-respondida"));
  // o lote vem DEPOIS do lote 35 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A41) > consultas.indexOf(A35));
  const c = String(LOTE_REAL_240._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "DADO DE CLIENTE",
    "NAO mede a ACL",
    "reply_review_atomic (a resposta a AVALIACAO) NAO e tocada",
    "NUNCA reaplicar a 20261064 nem a 20261065",
    "COM pre-voo e conferencia final proprios",
    "DESFAZER O BANCO EXIGE DESFAZER O FRONT ANTES",
    "rollback-manual-20261240000000",
    "item 41 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 41, o "nunca reaplicar 64/65" e o rollback sem pre-voo
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ240.replace(".sql", ""));
  assertStringIncludes(runbook, "41. **Lote de UMA migration, de apply normal");
  assertStringIncludes(
    runbook,
    "**NUNCA reaplicar a `20261064` nem a `20261065` depois desta.**",
  );
  assertStringIncludes(
    runbook,
    "**Este rollback tem pre-voo e conferencia final proprios**",
  );
  assertStringIncludes(
    runbook,
    "**Desfazer o banco EXIGE desfazer o FRONT junto, e o front vai PRIMEIRO.**",
  );
});

Deno.test("lote 20261240 — SEM evidência: pede a 41a; 41a NEGATIVA sem a 41b: pede a 41b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A41],
    [{ okFalse: 2 }, B41],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote240([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261240 — 41a NEGATIVA + 41b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 41b mais VELHA não vale", async () => {
  const ok = depsLote240(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ240}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote240(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B41}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261240 — 41a e 41b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 41a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote240([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B41),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote240([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261240 — apply feito (a versão no ledger) e 41a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote240([V240], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote240([V240], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A41}"`);
    }
  }
  const sem = depsLote240([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V240} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261241000000 (o reembolso em duvida prende o saldo; DINHEIRO; lote R1 do plano reembolso-ab) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration, de apply
// normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 43a (21 linhas), a de ausência a 43b (14).
// ===========================================================================
const V241 = "20261241000000";
const ARQ241 = "20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql";
const LOTE_REAL_241 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A43,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 241). */
function depsLote241(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4300;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A43, a, 21],
      [B43, b, 14],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ241, `rollback-manual-${ARQ241}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_241] };
  return x;
}

Deno.test("lote 20261241 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 43a, ausência 43b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_241, "o lote da 43a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_241.versoes, [V241]);
  assertEquals(LOTE_REAL_241.ausenciaConfirmadaPor, B43);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_241[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A43) && CONSULTAS_DE_ROL_FECHADO.has(B43),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A43], ROL_DA_43A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B43], ROL_DA_43B);
  assertEquals(ROL_DA_43A.length, 21);
  assertEquals(ROL_DA_43B.length, 14);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ241), ARQ241);
  assert(migracoes.has(`rollback-manual-${ARQ241}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A43}`);
  assertStringIncludes(workflow, `- ${B43}`);
  // a medição de rol aberto que veio antes também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 42m-medir-saldo-em-duvida");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("42m-medir-saldo-em-duvida"));
  // o lote vem DEPOIS do lote 41 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A43) > consultas.indexOf(A41));
  const c = String(LOTE_REAL_241._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "DINHEIRO",
    "ADITIVA",
    "NAO mede a ACL",
    "por_fora_apos_espera_liberado",
    "order_refund__liberavel_apos_espera",
    "NUNCA reaplicar a 20261196, a 20261197, a 20261198, a 20261225 nem a 20261226 depois desta",
    "MARCA_DE_REEMBOLSO_NAO_SE_APAGA_SEM_QUERER",
    "DESFAZER O BANCO EXIGE DESFAZER O FRONT ANTES",
    "rollback-manual-20261241000000",
    "item 43 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 43, o "nunca reaplicar" e a recusa do rollback com marca
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ241.replace(".sql", ""));
  assertStringIncludes(
    runbook,
    "43. **Lote de UMA migration, de apply normal: `20261241000000`",
  );
  assertStringIncludes(
    runbook,
    "**NUNCA reaplicar a `20261196`, a `20261197`, a `20261198`, a `20261225` nem a `20261226` depois desta.**",
  );
  assertStringIncludes(
    runbook,
    "**O rollback RECUSA (`MARCA_DE_REEMBOLSO_NAO_SE_APAGA_SEM_QUERER`) se `order_refund_prova` tiver qualquer linha:**",
  );
  assertStringIncludes(
    runbook,
    "**ORDEM: o banco de CADA loja ANTES do front do R1**",
  );
});

Deno.test("lote 20261241 — SEM evidência: pede a 43a; 43a NEGATIVA sem a 43b: pede a 43b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A43],
    [{ okFalse: 2 }, B43],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote241([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261241 — 43a NEGATIVA + 43b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 43b mais VELHA não vale", async () => {
  const ok = depsLote241(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ241}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote241(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B43}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261241 — 43a e 43b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 43a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote241([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B43),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote241([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261241 — apply feito (a versão no ledger) e 43a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote241([V241], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote241([V241], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A43}"`);
    }
  }
  const sem = depsLote241([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V241} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261242000000 (o lucro usa o custo do dia da venda; DINHEIRO e dado de cliente) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration, de apply
// normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 45a (13 linhas), a de ausência a 45b (6).
// ===========================================================================
const V242 = "20261242000000";
const ARQ242 = "20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql";
const LOTE_REAL_242 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A45,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 241). */
function depsLote242(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4500;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A45, a, 13],
      [B45, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ242, `rollback-manual-${ARQ242}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_242] };
  return x;
}

Deno.test("lote 20261242 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 45a, ausência 45b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_242, "o lote da 45a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_242.versoes, [V242]);
  assertEquals(LOTE_REAL_242.ausenciaConfirmadaPor, B45);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_242[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A45) && CONSULTAS_DE_ROL_FECHADO.has(B45),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A45], ROL_DA_45A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B45], ROL_DA_45B);
  assertEquals(ROL_DA_45A.length, 13);
  assertEquals(ROL_DA_45B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ242), ARQ242);
  assert(migracoes.has(`rollback-manual-${ARQ242}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A45}`);
  assertStringIncludes(workflow, `- ${B45}`);
  // a medição de rol aberto que veio antes também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 45m-medir-itens-sem-custo-do-dia");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("45m-medir-itens-sem-custo-do-dia"));
  // o lote vem DEPOIS do lote 41 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A45) > consultas.indexOf(A43));
  const c = String(LOTE_REAL_242._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DINHEIRO e DADO DE CLIENTE",
    "ADITIVA",
    "SEM backfill",
    "NUNCA derruba a compra",
    "LOCK NOWAIT",
    "FORA DO HORARIO DE PICO",
    "ROLLBACK EM DOIS DEGRAUS",
    "DEIXA a tabela e os registros",
    "rollback-manual-destrutivo-20261242000000",
    "SO com o dono",
    "A 35a (lote 35), a 17a (lote 17) e a 8e (lote 92-202) seguem POSITIVAS",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 45, os dois degraus do rollback e "aplicar fora do pico"
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "45. **Lote de UMA migration, de apply normal: `20261242000000`",
  );
  assertStringIncludes(runbook, "**APLICAR FORA DO HORARIO DE PICO.**");
  assertStringIncludes(
    runbook,
    "**Desfazer, EM DOIS DEGRAUS (decisao do DONO, nunca automatica):**",
  );
  assertStringIncludes(
    runbook,
    "rollback-manual-destrutivo-20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql",
  );
});

Deno.test("lote 20261242 — SEM evidência: pede a 45a; 45a NEGATIVA sem a 45b: pede a 45b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A45],
    [{ okFalse: 2 }, B45],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote242([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261242 — 45a NEGATIVA + 45b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 45b mais VELHA não vale", async () => {
  const ok = depsLote242(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ242}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote242(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B45}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261242 — 45a e 45b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 45a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote242([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B45),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote242([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261242 — apply feito (a versão no ledger) e 45a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote242([V242], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote242([V242], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A45}"`);
    }
  }
  const sem = depsLote242([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V242} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261243000000 (desfazer o recebimento recusa pedido com devolucao viva; DINHEIRO) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration, de apply
// normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 46a (6 linhas), a de ausência a 46b (6).
// ===========================================================================
const V243 = "20261243000000";
const ARQ243 = "20261243000000_desfazer_recebimento_recusa_com_devolucao.sql";
const LOTE_REAL_243 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A46,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 243). */
function depsLote243(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4600;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A46, a, 6],
      [B46, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ243, `rollback-manual-${ARQ243}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_243] };
  return x;
}

Deno.test("lote 20261243 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 46a, ausência 46b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_243, "o lote da 46a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_243.versoes, [V243]);
  assertEquals(LOTE_REAL_243.ausenciaConfirmadaPor, B46);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_243[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A46) && CONSULTAS_DE_ROL_FECHADO.has(B46),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A46], ROL_DA_46A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B46], ROL_DA_46B);
  assertEquals(ROL_DA_46A.length, 6);
  assertEquals(ROL_DA_46B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ243), ARQ243);
  assert(migracoes.has(`rollback-manual-${ARQ243}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A46}`);
  assertStringIncludes(workflow, `- ${B46}`);
  // o lote não lê nem reescreve dado: a única 46m é a medição de produtos com
  // variações independentes (r309), que não é medição deste lote
  assert(workflow.includes("46m-medir-produtos-com-variacoes-independentes"));
  assertEquals(workflow.match(/46m-/g)?.length, 1);
  // o lote vem DEPOIS do lote 45 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A46) > consultas.indexOf(A45));
  const c = String(LOTE_REAL_243._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DINHEIRO",
    "ADITIVA",
    "SEM backfill",
    "FICA como esta",
    "DEPOIS da trava do pedido (FOR UPDATE)",
    "solicitar_devolucao trava o MESMO pedido",
    "Nao ha medicao 46m",
    "A 8e (lote 92-202) segue POSITIVA",
    "rollback-manual-20261243000000",
    "RECUSAM enquanto esta migration estiver no ar",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 46, a ordem e o desfazer
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "46. **Lote de UMA migration, de apply normal: `20261243000000`",
  );
  assertStringIncludes(
    runbook,
    "**ORDEM: o banco de CADA loja ANTES do front desta mudanca**",
  );
  assertStringIncludes(runbook, "**Desfazer:**");
  assertStringIncludes(
    runbook,
    "rollback-manual-20261243000000_desfazer_recebimento_recusa_com_devolucao.sql",
  );
});

Deno.test("lote 20261243 — SEM evidência: pede a 46a; 46a NEGATIVA sem a 46b: pede a 46b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A46],
    [{ okFalse: 2 }, B46],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote243([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261243 — 46a NEGATIVA + 46b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 46b mais VELHA não vale", async () => {
  const ok = depsLote243(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ243}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote243(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B46}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261243 — 46a e 46b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 46a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote243([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B46),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote243([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261243 — apply feito (a versão no ledger) e 46a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote243([V243], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote243([V243], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A46}"`);
    }
  }
  const sem = depsLote243([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V243} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261244000000 (a loja escolhe como entrega na cidade e em quantos dias; DINHEIRO e DADO DE CLIENTE) do
// canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration, de apply
// normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 47a (9 linhas), a de ausência a 47b (9).
// ===========================================================================
const V244 = "20261244000000";
const ARQ244 = "20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql";
const LOTE_REAL_244 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A47,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 243). */
function depsLote244(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4700;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A47, a, 9],
      [B47, b, 9],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ244, `rollback-manual-${ARQ244}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_244] };
  return x;
}

Deno.test("lote 20261244 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 47a, ausência 47b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_244, "o lote da 47a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_244.versoes, [V244]);
  assertEquals(LOTE_REAL_244.ausenciaConfirmadaPor, B47);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_244[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A47) && CONSULTAS_DE_ROL_FECHADO.has(B47),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A47], ROL_DA_47A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B47], ROL_DA_47B);
  assertEquals(ROL_DA_47A.length, 9);
  assertEquals(ROL_DA_47B.length, 9);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ244), ARQ244);
  assert(migracoes.has(`rollback-manual-${ARQ244}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A47}`);
  assertStringIncludes(workflow, `- ${B47}`);
  // não há medição 47m: o lote não lê nem reescreve dado
  assert(!workflow.includes("47m-"));
  // o lote vem DEPOIS do lote 45 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A47) > consultas.indexOf(A46));
  const c = String(LOTE_REAL_244._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DINHEIRO e DADO DE CLIENTE",
    "ADITIVA",
    "SEM backfill",
    "FORA DO HORARIO DE PICO",
    "ROLLBACK EM DOIS DEGRAUS",
    "RECUSA se alguma loja estiver em So retiro",
    "rollback-manual-destrutivo-20261244000000",
    "Nao ha medicao 47m",
    "ORDEM DE PUBLICACAO: o banco de CADA loja ANTES da edge calculate-shipping e do front",
    "As consultas 31a, 37a, 40a, 8e e 9a aceitam o corpo desta migration como sucessor",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 47, a ordem e o desfazer
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "47. **Lote de UMA migration, de apply normal: `20261244000000`",
  );
  assertStringIncludes(
    runbook,
    "**ORDEM: o banco de CADA loja ANTES da edge `calculate-shipping` e do front desta frente**",
  );
  assertStringIncludes(runbook, "**Desfazer:**");
  assertStringIncludes(
    runbook,
    "rollback-manual-20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql",
  );
  assertStringIncludes(
    runbook,
    "rollback-manual-destrutivo-20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql",
  );
});

Deno.test("lote 20261244 — SEM evidência: pede a 47a; 47a NEGATIVA sem a 47b: pede a 47b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A47],
    [{ okFalse: 2 }, B47],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote244([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261244 — 47a NEGATIVA + 47b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 47b mais VELHA não vale", async () => {
  const ok = depsLote244(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ244}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote244(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B47}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261244 — 47a e 47b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 47a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote244([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B47),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote244([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261244 — apply feito (a versão no ledger) e 47a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote244([V244], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote244([V244], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A47}"`);
    }
  }
  const sem = depsLote244([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V244} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261246000000 (o lancamento repetido nao duplica; DINHEIRO) do
// canais-de-backend.json REAL. Apply normal, sem backfillLedger nem nuncaAplicar.
// Consultas de catalogo 49a e 49b, seis linhas cada, de rol fechado.
// ===========================================================================
const V246 = "20261246000000";
const ARQ246 = "20261246000000_o_lancamento_repetido_nao_duplica.sql";
const LOTE_REAL_246 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A49,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 246). */
function depsLote246(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 4900;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A49, a, 6],
      [B49, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ246, `rollback-manual-${ARQ246}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_246] };
  return x;
}

Deno.test("lote 20261246 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 49a, ausência 49b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_246, "o lote da 49a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_246.versoes, [V246]);
  assertEquals(LOTE_REAL_246.ausenciaConfirmadaPor, B49);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_246[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A49) && CONSULTAS_DE_ROL_FECHADO.has(B49),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A49], ROL_DA_49A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B49], ROL_DA_49B);
  assertEquals(ROL_DA_49A.length, 6);
  assertEquals(ROL_DA_49B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ246), ARQ246);
  assert(migracoes.has(`rollback-manual-${ARQ246}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A49}`);
  assertStringIncludes(workflow, `- ${B49}`);
  // não há medição 49m: o lote não lê nem reescreve dado
  assert(!workflow.includes("49m-"));
  // o lote vem DEPOIS do lote 47 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A49) > consultas.indexOf(A47));
  const c = String(LOTE_REAL_246._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DINHEIRO",
    "ADITIVA",
    "SEM backfill",
    "ROLLBACK EM DOIS DEGRAUS",
    "RLS ligada, sem politicas nem grants",
    "49b aceita tabela ausente ou preservada",
    "ORDEM: banco antes do front",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "49. **Lote de UMA migration, de apply normal: `20261246000000`",
  );
  assertStringIncludes(runbook, "**Ordem: banco antes do front.**");
  assertStringIncludes(runbook, "**Desfazer:**");
  assertStringIncludes(
    runbook,
    "rollback-manual-20261246000000_o_lancamento_repetido_nao_duplica.sql",
  );
  assertStringIncludes(
    runbook,
    "rollback-manual-destrutivo-20261246000000_o_lancamento_repetido_nao_duplica.sql",
  );
});

Deno.test("lote 20261246 — SEM evidência: pede a 49a; 49a NEGATIVA sem a 49b: pede a 49b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A49],
    [{ okFalse: 2 }, B49],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote246([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261246 — 49a NEGATIVA + 49b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 49b mais VELHA não vale", async () => {
  const ok = depsLote246(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ246}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote246(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B49}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261246 — 49a e 49b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 49a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote246([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B49),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote246([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261246 — apply feito (a versão no ledger) e 49a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote246([V246], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote246([V246], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A49}"`);
    }
  }
  const sem = depsLote246([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V246} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261247000000 (a anotacao interna do pedido nao chega a cliente; DADO DE CLIENTE e PERMISSAO) do
// canais-de-backend.json REAL. Apply normal, sem backfillLedger nem nuncaAplicar.
// Consultas de catalogo 50a e 50b, seis linhas cada, de rol fechado.
// ===========================================================================
const V247 = "20261247000000";
const ARQ247 =
  "20261247000000_a_nota_interna_do_pedido_nao_chega_a_cliente.sql";
const LOTE_REAL_247 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A50,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 246). */
function depsLote247(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 5000;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A50, a, 6],
      [B50, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ247, `rollback-manual-${ARQ247}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_247] };
  return x;
}

Deno.test("lote 20261247 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 50a, ausência 50b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_247, "o lote da 50a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_247.versoes, [V247]);
  assertEquals(LOTE_REAL_247.ausenciaConfirmadaPor, B50);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_247[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A50) && CONSULTAS_DE_ROL_FECHADO.has(B50),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A50], ROL_DA_50A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B50], ROL_DA_50B);
  assertEquals(ROL_DA_50A.length, 6);
  assertEquals(ROL_DA_50B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ247), ARQ247);
  assert(migracoes.has(`rollback-manual-${ARQ247}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A50}`);
  assertStringIncludes(workflow, `- ${B50}`);
  // não há medição 49m: o lote não lê nem reescreve dado
  assert(!workflow.includes("50m-"));
  // o lote vem DEPOIS do lote 47 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A50) > consultas.indexOf(A47));
  const c = String(LOTE_REAL_247._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DADO DE CLIENTE",
    "ADITIVA",
    "SEM backfill",
    "ROLLBACK EM DOIS DEGRAUS",
    "rls_admin_atual()",
    "a 50b aceita a tabela ausente ou preservada fechada",
    "ORDEM: banco antes do front",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "50. **Lote de UMA migration, de apply normal: `20261247000000`",
  );
  assertStringIncludes(runbook, "**Ordem: banco antes do front.**");
  assertStringIncludes(runbook, "**Desfazer:**");
  assertStringIncludes(
    runbook,
    "rollback-manual-20261247000000_a_nota_interna_do_pedido_nao_chega_a_cliente.sql",
  );
  assertStringIncludes(runbook, "atender-pedido-de-privacidade.md");
  assertStringIncludes(
    runbook,
    "rollback-manual-destrutivo-20261247000000_a_nota_interna_do_pedido_nao_chega_a_cliente.sql",
  );
});

Deno.test("lote 20261247 — SEM evidência: pede a 50a; 50a NEGATIVA sem a 50b: pede a 50b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A50],
    [{ okFalse: 2 }, B50],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote247([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261247 — 50a NEGATIVA + 50b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 50b mais VELHA não vale", async () => {
  const ok = depsLote247(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ247}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote247(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B50}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261247 — 50a e 50b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 50a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote247([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B50),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote247([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261247 — apply feito (a versão no ledger) e 50a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote247([V247], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote247([V247], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A50}"`);
    }
  }
  const sem = depsLote247([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V247} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261248000000 (a coluna notes do pedido fecha para a gravacao do painel; DADO DE CLIENTE e PERMISSAO) do
// canais-de-backend.json REAL. Apply normal, sem backfillLedger nem nuncaAplicar.
// Consultas de catalogo 51a e 51b, seis linhas cada, de rol fechado.
// ===========================================================================
const V248 = "20261248000000";
const ARQ248 =
  "20261248000000_a_coluna_notes_do_pedido_fecha_para_gravacao_do_painel.sql";
const LOTE_REAL_248 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A51,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 248). */
function depsLote248(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 5000;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A51, a, 6],
      [B51, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ248, `rollback-manual-${ARQ248}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_248] };
  return x;
}

Deno.test("lote 20261248 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 51a, ausência 51b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_248, "o lote da 51a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_248.versoes, [V248]);
  assertEquals(LOTE_REAL_248.ausenciaConfirmadaPor, B51);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_248[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A51) && CONSULTAS_DE_ROL_FECHADO.has(B51),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A51], ROL_DA_51A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B51], ROL_DA_51B);
  assertEquals(ROL_DA_51A.length, 6);
  assertEquals(ROL_DA_51B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ248), ARQ248);
  assert(migracoes.has(`rollback-manual-${ARQ248}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A51}`);
  assertStringIncludes(workflow, `- ${B51}`);
  // não há medição 51m: o lote só muda privilégio, não lê nem reescreve dado
  assert(!workflow.includes("51m-"));
  // o lote vem DEPOIS do lote 50 no arquivo
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A51) > consultas.indexOf(A50));
  const c = String(LOTE_REAL_248._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "DADO DE CLIENTE",
    "ADITIVA",
    "SEM backfill",
    "REVOKE de coluna, nunca de tabela",
    "B1_BASELINE_DIVERGENT",
    "QUEM QUEBRA: so um painel ANTIGO",
    "ROLLBACK: um GRANT de coluna que reabre a porta",
    "a 51b aceita SO a ACL de antes e NAO prova ausencia",
    "ORDEM: depois do front novo no ar",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "51. **Lote de UMA migration, de apply normal: `20261248000000`",
  );
  assertStringIncludes(
    runbook,
    "**Ordem: depois do front novo no ar nas duas lojas**",
  );
  assertStringIncludes(runbook, "IKCOUS primeiro e depois a Savy");
  assertStringIncludes(runbook, "**O que quebra:** só um painel ANTIGO");
  assertStringIncludes(runbook, "**Desfazer:**");
  assertStringIncludes(runbook, "**reabre a porta**");
  assertStringIncludes(
    runbook,
    "rollback-manual-20261248000000_a_coluna_notes_do_pedido_fecha_para_gravacao_do_painel.sql",
  );
  // O lote só mexe em privilégio: não há rollback destrutivo.
  assert(!runbook.includes("rollback-manual-destrutivo-20261248000000"));
});

Deno.test("lote 20261248 — SEM evidência: pede a 51a; 51a NEGATIVA sem a 51b: pede a 51b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A51],
    [{ okFalse: 2 }, B51],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote248([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261248 — 51a NEGATIVA + 51b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 51b mais VELHA não vale", async () => {
  const ok = depsLote248(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ248}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote248(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B51}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261248 — 51a e 51b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 51a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote248([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B51),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote248([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261248 — apply feito (a versão no ledger) e 51a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote248([V248], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote248([V248], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A51}"`);
    }
  }
  const sem = depsLote248([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V248} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261249000000 (o motivo do desconto do balcao fica privado; DADO DE CLIENTE e PERMISSAO) do
// canais-de-backend.json REAL. Apply normal, sem backfillLedger nem nuncaAplicar.
// Consultas de catalogo 52a e 52b, onze linhas cada, de rol fechado.
// ===========================================================================
const V249 = "20261249000000";
const ARQ249 =
  "20261249000000_o_motivo_do_desconto_do_balcao_nao_chega_a_cliente.sql";
const LOTE_REAL_249 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A52,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 249). */
function depsLote249(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 5000;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A52, a, ROL_DA_52A.length],
      [B52, b, ROL_DA_52B.length],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ249, `rollback-manual-${ARQ249}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_249] };
  return x;
}

Deno.test("lote 20261249 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 52a, ausência 52b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_249, "o lote da 52a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_249.versoes, [V249]);
  assertEquals(LOTE_REAL_249.ausenciaConfirmadaPor, B52);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_249[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A52) && CONSULTAS_DE_ROL_FECHADO.has(B52),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A52], ROL_DA_52A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B52], ROL_DA_52B);
  assertEquals(ROL_DA_52A.length, 11);
  assertEquals(ROL_DA_52B.length, 11);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ249), ARQ249);
  assert(migracoes.has(`rollback-manual-${ARQ249}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A52}`);
  assertStringIncludes(workflow, `- ${B52}`);
  // Nao ha 52m: nao existe backfill; as consultas leem somente catalogo.
  assert(!workflow.includes("52m-"));
  // O lote vem depois do lote 51 no arquivo.
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A52) > consultas.indexOf(A51));
  const c = String(LOTE_REAL_249._comentario);
  for (const trecho of [
    "Lote de UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "SEM backfill",
    "OPERACIONAL",
    "a 52b aceita antes ou ja aplicado e NAO prova ausencia",
    "ORDEM: banco ANTES do front",
    "preserva vendas e notas privadas",
  ])
    assertStringIncludes(c, trecho);
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    runbook,
    "52. **Lote de UMA migration, de apply normal: `20261249000000`",
  );
  assertStringIncludes(runbook, "**Ordem: banco ANTES do front**");
  assertStringIncludes(runbook, `rollback-manual-${ARQ249}`);
  assertStringIncludes(runbook, "preserva vendas e notas privadas");
  const ci = await Deno.readTextFile(".github/workflows/rpc-ci.yml");
  assertStringIncludes(
    ci,
    "node tests/banco/rodar-isolado.cjs tests/banco/pdv-motivo-privado-viva.cjs",
  );
});

Deno.test("lote 20261249 — SEM evidência: pede a 52a; 52a NEGATIVA sem a 52b: pede a 52b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A52],
    [{ okFalse: 2 }, B52],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote249([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261249 — 52a NEGATIVA + 52b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 52b mais VELHA não vale", async () => {
  const ok = depsLote249(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ249}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote249(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B52}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261249 — 52a e 52b NEGATIVAS (a loja não está na base de antes: p.ex. um corpo que ninguém mediu): PARADO; 52a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote249([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B52),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote249([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261249 — apply feito (a versão no ledger) e 52a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote249([V249], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote249([V249], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A52}"`);
    }
  }
  const sem = depsLote249([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V249} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

// ===========================================================================
// O LOTE 20261233000000 (o sino do pedido de retirada fala de retirada: notifica_cliente_de_mudanca_de_status)
// do canais-de-backend.json REAL — como o portão o enxerga nas duas lojas assinantes. Lote de UMA migration,
// de apply normal (sem backfillLedger, sem nuncaAplicar). A consulta do lote é a 34a (7 linhas), a de
// ausência a 34b (6).
// ===========================================================================
const V233 = "20261233000000";
const ARQ233 =
  "20261233000000_o_sino_do_pedido_de_retirada_fala_de_retirada.sql";
const LOTE_REAL_233 = lerCanais().provasDeObjetos.find(
  (p: any) => p.consulta === A34,
);
/** `ledgerDoLote` = as versões do lote que o ledger JÁ tem (nenhuma ou a 233). */
function depsLote233(
  ledgerDoLote: string[],
  a: Estado203 = null,
  b: Estado203 = null,
) {
  const runs: any[] = [];
  const logs: Record<number, string> = {};
  let id = 3400;
  for (const [ref, projeto] of LOJAS_203) {
    for (const [consulta, st, linhas] of [
      [A34, a, 7],
      [B34, b, 6],
    ] as Array<[string, Estado203, number]>) {
      if (!st) continue;
      id += 1;
      runs.push(
        runConferir(id, consulta, projeto, st.quando ?? "2026-10-06T19:00:00Z"),
      );
      logs[id] = logConsulta(
        consulta,
        ref,
        OUTRO,
        st.okFalse ?? 0,
        linhas,
        st.rol,
      );
    }
  }
  const ledger = ["20261190000000", ...ledgerDoLote];
  const x = deps({
    ledger: { [CAF]: ledger, [SAVY]: ledger },
    runsConferir: runs,
    logs,
    // as duas lojas servem o BASE: a migration é NOVA para elas
    sondas: [
      sonda("ickous-marketplace.vercel.app", CAF, "IKCOUS - imports", BASE),
      sonda("savycollection.vercel.app", SAVY, "Savy", BASE),
      {
        dominio: "manut.vercel.app",
        ficha: { status: 503, caderneta: "miss", refs: [] },
      },
    ],
  });
  x.d.listarMigrationsNoSha = async (sha: string) =>
    sha === SHA
      ? ["20261190000000_a.sql", ARQ233, `rollback-manual-${ARQ233}`]
      : ["20261190000000_a.sql"];
  x.d.canais = { ...canais, provasDeObjetos: [LOTE_REAL_233] };
  return x;
}

Deno.test("lote 20261233 — o canais-de-backend.json real o declara como lote de UMA migration de apply normal: consulta 34a, ausência 34b, sem backfill, sem nuncaAplicar, nas duas lojas", async () => {
  assert(LOTE_REAL_233, "o lote da 34a não está no canais-de-backend.json");
  assertEquals(LOTE_REAL_233.versoes, [V233]);
  assertEquals(LOTE_REAL_233.ausenciaConfirmadaPor, B34);
  for (const campo of [
    "backfillLedger",
    "nuncaAplicar",
    "soNosRefs",
    "conferenciasAntesDoApply",
  ])
    assertEquals(LOTE_REAL_233[campo], undefined, campo);
  assert(
    CONSULTAS_DE_ROL_FECHADO.has(A34) && CONSULTAS_DE_ROL_FECHADO.has(B34),
  );
  assertEquals(ROL_FECHADO_POR_CONSULTA[A34], ROL_DA_34A);
  assertEquals(ROL_FECHADO_POR_CONSULTA[B34], ROL_DA_34B);
  assertEquals(ROL_DA_34A.length, 7);
  assertEquals(ROL_DA_34B.length, 6);
  const migracoes = new Set<string>();
  for await (const e of Deno.readDir("supabase/migrations"))
    if (e.isFile) migracoes.add(e.name);
  assert(migracoes.has(ARQ233), ARQ233);
  assert(migracoes.has(`rollback-manual-${ARQ233}`));
  const workflow = await Deno.readTextFile(
    ".github/workflows/conferir-banco-da-loja.yml",
  );
  assertStringIncludes(workflow, `- ${A34}`);
  assertStringIncludes(workflow, `- ${B34}`);
  // a medição de rol aberto também está no menu (nunca é portão)
  assertStringIncludes(workflow, "- 34m-medir-sino-da-retirada");
  assert(!CONSULTAS_DE_ROL_FECHADO.has("34m-medir-sino-da-retirada"));
  const consultas = lerCanais().provasDeObjetos.map((p: any) => p.consulta);
  assert(consultas.indexOf(A34) > consultas.indexOf(A32));
  const c = String(LOTE_REAL_233._comentario);
  for (const trecho of [
    "UMA migration",
    "APPLY NORMAL",
    "sem backfillLedger",
    "ROL FECHADO",
    "NADA se abre e NADA se apaga",
    "FICAM como estao",
    "rollback-manual-20261233000000",
    "item 34 de docs/runbooks/producao-unica-fonte.md",
  ])
    assertStringIncludes(c.replace(/\s+/g, " "), trecho.replace(/\s+/g, " "));
  // a runbook registra o lote no item 34 e o que acontece com o aviso que já existia
  const runbook = (
    await Deno.readTextFile("docs/runbooks/producao-unica-fonte.md")
  ).replace(/\s+/g, " ");
  assertStringIncludes(runbook, ARQ233.replace(".sql", ""));
  assertStringIncludes(
    runbook,
    "34. **Migration de apply normal: `20261233000000`",
  );
  assertStringIncludes(runbook, "FICAM");
});

Deno.test("lote 20261233 — SEM evidência: pede a 34a; 34a NEGATIVA sem a 34b: pede a 34b; nenhum apply", async () => {
  for (const [a, consulta] of [
    [null, A34],
    [{ okFalse: 2 }, B34],
  ] as Array<[Estado203, string]>) {
    const { d } = depsLote233([], a);
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r.relatorio, projeto);
      assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${consulta}"`);
    }
    assert(!r.relatorio.includes("aplicar-migrations.yml"), r.relatorio);
  }
});

Deno.test("lote 20261233 — 34a NEGATIVA + 34b POSITIVA mais nova: UM comando de apply com o arquivo, o SHA efetivo e nenhum backfill; 34b mais VELHA não vale", async () => {
  const ok = depsLote233(
    [],
    { okFalse: 2 },
    { quando: "2026-10-06T19:10:00Z" },
  );
  const r = await executar(ok.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r.relatorio}`);
    assertStringIncludes(cmds[0], "aplicar-migrations.yml");
    assertStringIncludes(cmds[0], `-f "migracoes=${ARQ233}"`);
    assertStringIncludes(cmds[0], `-f "expected_sha=${TOPO}"`);
  }
  assert(!r.relatorio.includes("gravar_ledger"), r.relatorio);
  const velha = depsLote233(
    [],
    { okFalse: 3, quando: "2026-10-06T19:30:00Z" },
    { quando: "2026-10-06T19:00:00Z" },
  );
  const r2 = await executar(velha.d, true);
  for (const [, projeto] of LOJAS_203) {
    const cmds = comandosDaLoja(r2.relatorio, projeto);
    assertEquals(cmds.length, 1, `${projeto}: ${r2.relatorio}`);
    assertStringIncludes(cmds[0], `-f "consulta=${B34}"`);
  }
  assert(!r2.relatorio.includes("aplicar-migrations.yml"), r2.relatorio);
});

Deno.test("lote 20261233 — 34a e 34b NEGATIVAS (a loja não está na base de antes): PARADO; 34a POSITIVA com o ledger sem a versão: PARADO", async () => {
  const dupla = depsLote233([], { okFalse: 2 }, { okFalse: 2 });
  const r = await executar(dupla.d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(comandosGh(r.relatorio), [], r.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("PARAR") &&
          b.motivo.includes(B34),
      ),
      JSON.stringify(r.bloqueios),
    );
  const semLedger = depsLote233([], {});
  const r2 = await executar(semLedger.d, true);
  assertEquals(r2.codigo, 1, r2.relatorio);
  assertEquals(comandosGh(r2.relatorio), [], r2.relatorio);
  for (const [ref] of LOJAS_203)
    assert(
      r2.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes("não declara backfillLedger"),
      ),
      JSON.stringify(r2.bloqueios),
    );
});

Deno.test("lote 20261233 — apply feito (a versão no ledger) e 34a POSITIVA: liberada; veredito sem rol=ok nunca libera; sem o lote no canais o portão BLOQUEIA", async () => {
  const feito = depsLote233([V233], {});
  const r = await executar(feito.d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(feito.chamadas.promover.length, 1);
  for (const rol of ["invalido", null]) {
    const { d } = depsLote233([V233], { rol });
    const r2 = await executar(d, true);
    assertEquals(r2.codigo, 1, `${rol}: ${r2.relatorio}`);
    for (const [, projeto] of LOJAS_203) {
      const cmds = comandosDaLoja(r2.relatorio, projeto);
      assertEquals(cmds.length, 1, `${rol}: ${r2.relatorio}`);
      assertStringIncludes(cmds[0], `-f "consulta=${A34}"`);
    }
  }
  const sem = depsLote233([]);
  sem.d.canais = { ...canais, provasDeObjetos: [] };
  const r3 = await executar(sem.d, true);
  assertEquals(r3.codigo, 1, r3.relatorio);
  assertEquals(sem.chamadas.promover.length, 0);
  for (const [ref] of LOJAS_203)
    assert(
      r3.bloqueios.some(
        (b: any) =>
          b.alvo.includes(ref) &&
          b.motivo.includes(
            `migration nova ${V233} sem prova de objetos declarada`,
          ),
      ),
      JSON.stringify(r3.bloqueios),
    );
});

Deno.test("o download das functions do ar vem pela API: o padrão devolve bundle transpilado e acusava 'difere' em tudo", async () => {
  // 07/11/2026 (release 1.5.153): `supabase functions download` sem --use-api
  // extrai o eszip no Docker e devolve o código transpilado (tipos apagados,
  // reformatado). O portão marcava "difere" em TODA function, até nas que a
  // release não tocou, e travava o promote. Pela API sai o fonte publicado.
  const texto = await Deno.readTextFile("scripts/frota/publicar-release.mjs");
  // o portão usa o baixador exportado (o functions-da-loja.mjs usa o MESMO,
  // lote 566): a régua vale para ele
  assertStringIncludes(
    texto,
    "baixarFuncao: baixadorDeFuncaoPeloCli(executarSupabase)",
  );
  const inicio = texto.indexOf("export function baixadorDeFuncaoPeloCli(");
  assert(inicio > -1, "baixadorDeFuncaoPeloCli não encontrada");
  const trecho = texto.slice(inicio, inicio + 1400);
  assertStringIncludes(trecho, '"download"');
  assertStringIncludes(trecho, '"--use-api"');
});

// ---- L8 lote 3: o portão só exige quem está ATIVA
// Contrato do porteiro (Lote 2 do L8): adormecida = 503 + x-ikcous-porteiro:
// adormecida; encerrada = 410 + x-ikcous-porteiro: encerrada; as duas com
// x-ikcous-estado igual e x-ikcous-ref. Loja fora do ar não passa pela
// prontidão (nem ledger, nem functions); IKCOUS e Savy nunca dormem.

const DOM_DORMINDO = "loja-dormindo.example";

const cabecalhosForaDoAr = (estado, ref) => ({
  "x-ikcous-porteiro": estado,
  "x-ikcous-estado": estado,
  "x-ikcous-ref": ref,
});

/** Sonda (formato de sondarEndereco) de uma loja fora do ar, com 3 amostras. */
function sondaForaDoAr(dominio, ref, estado, sha = SHA) {
  const amostra = {
    status: estado === "encerrada" ? 410 : 503,
    caderneta: "hit",
    porteiro: estado,
    estado,
    refPorteiro: ref,
    cadernetaVersao: null,
    titulo: "Loja fechada",
    refs: [],
    publicUrl: null,
  };
  return {
    dominio,
    versao: { codeSha: sha },
    amostras: [amostra, amostra, amostra],
    ficha: { ...amostra, estavel: true },
  };
}

/** A release com sondas reais e uma 3a loja assinante (NOVA) fora do ar. */
function releaseComLojaParada({
  estado = "adormecida",
  ref = NOVA,
  dominio = DOM_DORMINDO,
  nuncaDormem = [{ ref: CAF }, { ref: SAVY }],
  semListaNuncaDormem = false,
  aliasesDepois = null,
  acordaDepoisDoPromote = false,
  shaAntesDoPromote = SHA,
  // um endereço a mais da Savy e a troca de resposta da sonda (ver tropeca): para o endereço que só não responde (INCERTO)
  comEnderecoExtra = false,
  responder = null,
} = {}) {
  // A loja NOVA (e o endereço dela) só existe quando é ela que está parada.
  const comNova = dominio === DOM_DORMINDO;
  const aliases = [
    DOM_IKCOUS,
    DOM_SAVY,
    ...(comEnderecoExtra ? [DOM_SAVY_EXTRA] : []),
    ...(comNova ? [DOM_DORMINDO] : []),
  ];
  const parados = new Map([
    [
      dominio,
      {
        status: estado === "encerrada" ? 410 : 503,
        headers: cabecalhosForaDoAr(estado, ref),
        // A release que o front servia no endereço dela antes do promote.
        shaServido: shaAntesDoPromote,
      },
    ],
  ]);
  const montado = releaseComSondasReais({
    aliasesAntes: aliases,
    aliasesDepois: aliasesDepois ?? aliases,
    foraDoAr: parados,
    responder,
    // A mesma loja, ativa: só responde assim quando sai de `parados`.
    lojasExtras: [
      [dominio, { ref, titulo: "Loja Dormindo", canonico: dominio }],
    ],
  });
  const { d } = montado;
  // A corrida: alguém roda uma instrução de acordar ENQUANTO a publicação roda;
  // a sondagem depois do promote já vê a loja ativa.
  if (acordaDepoisDoPromote) {
    const promover = d.promover;
    d.promover = async (id) => {
      await promover(id);
      parados.delete(dominio);
    };
  }
  // A política do harness não tem a lista; só entra quando o cenário pede.
  if (!semListaNuncaDormem)
    d.politica = { ...d.politica, lojasQueNuncaDormem: nuncaDormem };
  if (comNova)
    d.canais = {
      ...d.canais,
      canais: {
        ...d.canais.canais,
        [NOVA]: {
          nome: "Loja Dormindo",
          migrations: "dormindo",
          functions: "dormindo",
          projetosNoMesmoBanco: [],
          functionsPublicaveis: ["criar-pagamento"],
        },
      },
    };
  // Espiões da prontidão: toda leitura de backend da loja passa por aqui. Para
  // a loja NOVA a leitura RESPONDE (ledger em dia, nenhuma function), então o
  // único sinal de que a prontidão a leu é o espião, nunca uma falha.
  const lidas = [];
  const respostaDaNova = {
    migrationList: async () =>
      tabelaDoLedger(["20261190000000", "20261192000000"]),
    listarFuncoes: async () => [],
    baixarFuncao: async () => [],
  };
  for (const nome of ["migrationList", "listarFuncoes", "baixarFuncao"]) {
    const original = d[nome];
    d[nome] = (ref, ...resto) => {
      lidas.push(`${nome}:${ref}`);
      return ref === NOVA
        ? respostaDaNova[nome](ref, ...resto)
        : original(ref, ...resto);
    };
  }
  return { ...montado, lidas };
}

Deno.test("L8 lojasDoInventario: loja adormecida/encerrada vai para foraDoAr ({ref, estado, dominios}), não vira loja nem problema", () => {
  const inv = {
    vercel: { ok: true },
    completo: true,
    sondas: [
      sonda(DOM_IKCOUS, CAF, "IKCOUS"),
      sondaForaDoAr("b.example", NOVA, "adormecida"),
      sondaForaDoAr("a.example", NOVA, "adormecida"),
      sondaForaDoAr("c.example", TESTE, "encerrada"),
    ],
  };
  const r = lojasDoInventario(inv, { enderecosEsperados: [] });
  assertEquals(r.problemas, []);
  assertEquals(
    r.lojas.map((l) => l.ref),
    [CAF],
  );
  assertEquals(r.foraDoAr, [
    { ref: NOVA, estado: "adormecida", dominios: ["a.example", "b.example"] },
    { ref: TESTE, estado: "encerrada", dominios: ["c.example"] },
  ]);
});

Deno.test("L8 lojasDoInventario: a mesma loja ativa num endereço e fora do ar em outro (ou com dois estados) é problema", () => {
  const ativaEParada = lojasDoInventario(
    {
      vercel: { ok: true },
      completo: true,
      sondas: [
        sonda(DOM_SAVY, SAVY, "Savy"),
        sondaForaDoAr("outra.example", SAVY, "adormecida"),
      ],
    },
    { enderecosEsperados: [] },
  );
  assertEquals(ativaEParada.problemas.length, 1, ativaEParada.problemas);
  assertStringIncludes(ativaEParada.problemas[0], SAVY);
  const doisEstados = lojasDoInventario(
    {
      vercel: { ok: true },
      completo: true,
      sondas: [
        sondaForaDoAr("a.example", NOVA, "adormecida"),
        sondaForaDoAr("b.example", NOVA, "encerrada"),
      ],
    },
    { enderecosEsperados: [] },
  );
  assertEquals(doisEstados.problemas.length, 1, doisEstados.problemas);
  assertStringIncludes(doisEstados.problemas[0], NOVA);
});

for (const estado of ["adormecida", "encerrada"]) {
  Deno.test(`L8 publicarRelease: loja assinante ${estado} não bloqueia, conta como sondada e a prontidão NUNCA lê o backend dela`, async () => {
    const { d, chamadas, conferencias, lidas } = releaseComLojaParada({
      estado,
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(
      conferencias.map((c) => c.ok),
      [true, true],
    );
    // O espião: as lojas ativas foram lidas; a parada, nunca.
    assert(lidas.includes(`migrationList:${CAF}`), JSON.stringify(lidas));
    assert(lidas.includes(`migrationList:${SAVY}`), JSON.stringify(lidas));
    assert(!lidas.some((l) => l.endsWith(`:${NOVA}`)), JSON.stringify(lidas));
    assert(!chamadas.migrationList.includes(NOVA));
    assert(!chamadas.baixar.some((b) => b.startsWith(`${NOVA}:`)));
    assert(!r.relatorio.includes("não foi sondada"), r.relatorio);
    assert(!r.relatorio.includes("### Loja Dormindo"), r.relatorio);
    assertStringIncludes(
      r.relatorio,
      "## Lojas adormecidas/encerradas (não recebem esta release; ao acordar recebem tudo)",
    );
    assertStringIncludes(
      r.relatorio,
      `| Loja Dormindo | ${NOVA} | ${estado} | ${DOM_DORMINDO} |`,
    );
    assertEquals(r.lojasForaDoAr, [
      { ref: NOVA, estado, dominios: [DOM_DORMINDO] },
    ]);
  });
}

Deno.test("L8 publicarRelease: sem loja fora do ar a seção existe e diz 'nenhuma'; lojasForaDoAr = []", async () => {
  const { d } = deps();
  const r = await executar(d);
  assertEquals(r.codigo, 0, r.relatorio);
  assertStringIncludes(
    r.relatorio,
    "## Lojas adormecidas/encerradas (não recebem esta release; ao acordar recebem tudo)\n\n- nenhuma",
  );
  assertEquals(r.lojasForaDoAr, []);
});

for (const [nome, ref, dominio] of [
  ["IKCOUS", CAF, DOM_IKCOUS],
  ["Savy", SAVY, DOM_SAVY],
]) {
  Deno.test(`L8 publicarRelease: ${nome} (lojasQueNuncaDormem) fora do ar BLOQUEIA e nada é promovido`, async () => {
    // O endereço da própria loja responde adormecida. O alvo `${nome} (${ref})`
    // só sai do bloqueio explícito do portão, não do achado da conferência.
    const { d, chamadas } = releaseComLojaParada({ ref, dominio });
    const r = await executar(d, true);
    assertEquals(r.codigo, 1, r.relatorio);
    assertEquals(chamadas.promover, []);
    // O bloqueio explícito do portão (não só o achado da conferência da frota).
    assert(
      r.bloqueios.some(
        (b) =>
          b.alvo === `${nome} (${ref})` &&
          b.motivo.includes("lojasQueNuncaDormem"),
      ),
      JSON.stringify(r.bloqueios),
    );
  });
}

Deno.test("L8 publicarRelease: política sem lojasQueNuncaDormem e uma loja fora do ar BLOQUEIA (sem a lista não há como provar que não é a IKCOUS/Savy)", async () => {
  const { d, chamadas } = releaseComLojaParada({
    semListaNuncaDormem: true,
  });
  assert(!("lojasQueNuncaDormem" in d.politica));
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assert(
    r.bloqueios.some((b) => b.motivo.includes("lojasQueNuncaDormem")),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("L8 publicarRelease: loja ATIVA com 503 banco-indisponivel continua BLOQUEANDO", async () => {
  const montado = releaseComSondasReais({
    aliasesAntes: [DOM_IKCOUS, DOM_SAVY],
    aliasesDepois: [DOM_IKCOUS, DOM_SAVY],
    foraDoAr: new Map([
      [
        DOM_SAVY,
        { status: 503, headers: { "x-ikcous-porteiro": "banco-indisponivel" } },
      ],
    ]),
  });
  const { d, chamadas } = montado;
  d.politica = {
    ...d.politica,
    lojasQueNuncaDormem: [{ ref: CAF }, { ref: SAVY }],
  };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assertEquals(r.lojasForaDoAr, []);
  // Desde 26/11/2026 o bloqueio diz que é o BANCO (não "não foi sondada").
  assertStringIncludes(
    r.relatorio,
    `o banco da loja em ${DOM_SAVY} está fora do ar`,
  );
  assertStringIncludes(
    r.relatorio,
    "a loja Savy está cadastrada e não apareceu em nenhum endereço",
  );
});

Deno.test("L8 publicarRelease: resposta de loja fora do ar FORA do contrato (ref curto) BLOQUEIA", async () => {
  const montado = releaseComSondasReais({
    aliasesAntes: [DOM_IKCOUS, DOM_SAVY, DOM_DORMINDO],
    aliasesDepois: [DOM_IKCOUS, DOM_SAVY, DOM_DORMINDO],
    foraDoAr: new Map([
      [
        DOM_DORMINDO,
        { status: 503, headers: cabecalhosForaDoAr("adormecida", "curto") },
      ],
    ]),
  });
  const { d, chamadas } = montado;
  d.politica = {
    ...d.politica,
    lojasQueNuncaDormem: [{ ref: CAF }, { ref: SAVY }],
  };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assertEquals(r.lojasForaDoAr, []);
});

Deno.test("L8 pós-promote: o endereço da loja parada que some depois do promote reprova", async () => {
  const { d, chamadas } = releaseComLojaParada({
    aliasesDepois: [DOM_IKCOUS, DOM_SAVY],
  });
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(
    r.relatorio,
    `${DOM_DORMINDO}: endereço de loja sondado antes do promote, mas não depois`,
  );
});

Deno.test("L8 pós-promote: loja que estava adormecida no inventário e ACORDOU durante a publicação reprova, com prioridade alta e o --depois-de-acordar pronto", async () => {
  // Antes do promote o front servia a release anterior (BASE): é a do --sha
  // de uma instrução de acordar impressa antes da publicação.
  const { d, chamadas, conferencias } = releaseComLojaParada({
    acordaDepoisDoPromote: true,
    shaAntesDoPromote: BASE,
  });
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  // A conferência da frota depois do promote sozinha NÃO vê o problema: a loja
  // acordada responde OK. (A de antes reprova só por ENDERECO_ANTIGO, que o
  // portão aceita: o endereço servia a BASE.)
  assertEquals(conferencias.length, 2);
  assertEquals(conferencias[1].ok, true);
  assertEquals(r.codigo, 1, r.relatorio);
  const bloqueio = r.bloqueios.find((b) => b.alvo.includes(NOVA));
  assert(bloqueio, JSON.stringify(r.bloqueios));
  assertStringIncludes(bloqueio.motivo, "acordou durante a publicação");
  assertStringIncludes(r.relatorio, "PRIORIDADE ALTA");
  assertStringIncludes(r.relatorio, DOM_DORMINDO);
  assertStringIncludes(
    r.relatorio,
    "node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja",
  );
  assertStringIncludes(
    r.relatorio,
    `--ref ${NOVA} --sha ${BASE} --base ${BASE}`,
  );
  // Não é caso de rollback da frota: a saída é conferir/consertar a loja.
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
});

Deno.test("L8 pós-promote, 2ª rodada do --promover: o inventário JÁ servia a release; o comando NÃO sugere --sha da própria release (diria OK sem conferir), sai o marcador", async () => {
  // A 1ª rodada promoveu a release e a conferência falhou; a instrução de
  // acordar foi impressa para a anterior e rodada entre o inventário e o
  // promote da 2ª rodada. O version.json da loja já servia a release.
  const { d, chamadas } = releaseComLojaParada({
    acordaDepoisDoPromote: true,
    shaAntesDoPromote: SHA,
  });
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(
    r.relatorio,
    `--ref ${NOVA} --sha <--sha da instrução de acordar> --base <--base da instrução de acordar>`,
  );
  assert(!r.relatorio.includes(`--sha ${SHA}`), r.relatorio);
});

Deno.test("L8 pós-promote: loja que CONTINUA fora do ar depois do promote não gera nada novo", async () => {
  const { d } = releaseComLojaParada();
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(r.bloqueios, []);
  assert(!r.relatorio.includes("acordou durante a publicação"), r.relatorio);
  assert(!r.relatorio.includes("PRIORIDADE ALTA"), r.relatorio);
});

Deno.test("L8 pós-promote: com loja fora do ar no inventário e a conferência depois SEM resultados legíveis, reprova (nunca OK no escuro)", async () => {
  const { d } = releaseComLojaParada();
  const conferir = d.conferirFrota;
  d.conferirFrota = async (p, sha, inv, op) => {
    const r = await conferir(p, sha, inv, op);
    return inv ? r : { ...r, resultados: undefined };
  };
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assert(
    r.bloqueios.some((b) => b.motivo.includes("fora do ar")),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("L8 lojasQueAcordaramNaPublicacao: --sha da instrução = release servida ANTES do promote; ativa só pela ficha da própria loja; sha ambíguo fica para preencher", () => {
  const parada = {
    ref: NOVA,
    estado: "adormecida",
    dominios: ["a.example", "b.example"],
  };
  const inventario = (shaA, shaB) => ({
    sondas: [
      sondaForaDoAr("a.example", NOVA, "adormecida", shaA),
      sondaForaDoAr("b.example", NOVA, "adormecida", shaB),
    ],
  });
  const ativa = (dominio, ref = NOVA) => ({
    dominio,
    esperado: null,
    foraDoAr: null,
    ficha: sonda(dominio, ref, "Loja").ficha,
  });
  const continuaParada = {
    dominio: "a.example",
    esperado: null,
    foraDoAr: { ref: NOVA, estado: "adormecida" },
    ficha: sondaForaDoAr("a.example", NOVA, "adormecida").ficha,
  };
  // nenhuma loja fora do ar: nem olha os resultados
  assertEquals(
    lojasQueAcordaramNaPublicacao([], {}, inventario(BASE, BASE), SHA),
    {
      lojas: [],
      erro: null,
    },
  );
  // continua fora do ar, ou outro ref ativo no endereço: nada
  assertEquals(
    lojasQueAcordaramNaPublicacao(
      [parada],
      { resultados: [continuaParada, ativa("b.example", SAVY)] },
      inventario(BASE, BASE),
      SHA,
    ).lojas,
    [],
  );
  // acordou em um dos endereços: o sha de antes do promote vai para --sha/--base
  assertEquals(
    lojasQueAcordaramNaPublicacao(
      [parada],
      { resultados: [continuaParada, ativa("b.example")] },
      inventario(BASE, BASE),
      SHA,
    ).lojas,
    [
      {
        ref: NOVA,
        estado: "adormecida",
        dominios: ["b.example"],
        shaAntes: BASE,
      },
    ],
  );
  // os endereços dela serviam releases diferentes antes: não chuta
  assertEquals(
    lojasQueAcordaramNaPublicacao(
      [parada],
      { resultados: [ativa("a.example")] },
      inventario(BASE, OUTRO),
      SHA,
    ).lojas[0].shaAntes,
    null,
  );
  // antes do promote já servia a PRÓPRIA release (2ª rodada do --promover):
  // --sha = release faria o --depois-de-acordar dizer OK sem conferir. Ambíguo.
  assertEquals(
    lojasQueAcordaramNaPublicacao(
      [parada],
      { resultados: [ativa("a.example")] },
      inventario(SHA, SHA),
      SHA,
    ).lojas[0].shaAntes,
    null,
  );
  // resultados ilegíveis com loja fora do ar: erro, nunca "nenhuma acordou"
  const semResultados = lojasQueAcordaramNaPublicacao(
    [parada],
    { ok: true },
    inventario(BASE, BASE),
    SHA,
  );
  assertEquals(semResultados.lojas, []);
  assertStringIncludes(semResultados.erro, NOVA);
});

Deno.test("L8 problemasAntesDoPromote: ADORMECIDA e ENCERRADA passam; ESTADO_INESPERADO junto delas bloqueia", () => {
  const parada = (classe, extra = []) => ({
    dominio: "p.example",
    classe,
    versao: { codeSha: SHA },
    achados: [{ classe, motivo: "loja parada por decisão" }, ...extra],
  });
  assertEquals(
    problemasAntesDoPromote(
      { resultados: [parada("ADORMECIDA"), parada("ENCERRADA")] },
      SHA,
    ),
    [],
  );
  assertEquals(
    problemasAntesDoPromote(
      {
        resultados: [
          { dominio: "p.example", classe: "ADORMECIDA", achados: [] },
        ],
      },
      SHA,
    ),
    [],
  );
  const r = problemasAntesDoPromote(
    {
      resultados: [
        parada("ESTADO_INESPERADO", [
          { classe: "ESTADO_INESPERADO", motivo: "lojasQueNuncaDormem" },
        ]),
      ],
    },
    SHA,
  );
  assertEquals(r.length, 1);
  assertStringIncludes(r[0], "lojasQueNuncaDormem");
});

Deno.test("L8 --json: o resumo leva lojasForaDoAr (e [] quando não há)", async () => {
  const { d } = releaseComLojaParada();
  const r = await executar(d);
  const json = JSON.parse(resumoEmJson(r, "2026-11-26T00:00:00.000Z"));
  assertEquals(json.lojasForaDoAr, [
    { ref: NOVA, estado: "adormecida", dominios: [DOM_DORMINDO] },
  ]);
  assertEquals(json.codigo, r.codigo);
  assertEquals(json.geradoEm, "2026-11-26T00:00:00.000Z");
  assert(!("relatorio" in json));
  assertEquals(
    JSON.parse(resumoEmJson({ codigo: 1, lojas: [] }, "x")).lojasForaDoAr,
    [],
  );
});

// ---------------------------------------------------------------------------
// Login da loja (26/11/2026): cada loja assinante ganha, na prontidão, o comando
// SÓ LEITURA de conferir o login — a loja só abre o cadastro com SIM.
// ---------------------------------------------------------------------------
Deno.test("login da loja: cada loja assinante ganha o comando conferir do login-da-loja.yml com o ramo e o SHA efetivo", async () => {
  const { d } = deps();
  const r = await executar(d);
  for (const projeto of ["ikcous-publicada", "savy"])
    assertStringIncludes(
      r.relatorio,
      `gh workflow run login-da-loja.yml --ref "claude/app-major-upgrade-wmc8x2" -f "projeto=${projeto}" -f "acao=conferir" -f "expected_sha=${TOPO}"`,
    );
  // nunca acertar, e nunca como linha solta de conserto (não é passo do banco)
  assert(!r.relatorio.includes("acao=acertar"), r.relatorio);
  assert(
    !comandosGh(r.relatorio).some((c) => c.includes("login-da-loja.yml")),
    r.relatorio,
  );
  // uma linha por loja, logo depois da linha de functions dela
  const linhas = r.relatorio.split("\n");
  for (const projeto of ["ikcous-publicada", "savy"]) {
    const i = linhas.findIndex(
      (l) =>
        l.includes("login-da-loja.yml") && l.includes(`projeto=${projeto}`),
    );
    assert(i > 0, projeto);
    assert(
      linhas[i - 1].startsWith("- functions:") ||
        linhas[i - 1].startsWith("- deriva antiga"),
      linhas[i - 1],
    );
  }
});

Deno.test("login da loja: sem o topo do ramo, a linha diz que não há comando (nunca expected_sha vazio)", async () => {
  const { d, estado } = deps();
  estado.topo = new Error("sem rede");
  const r = await executar(d);
  assert(!r.relatorio.includes("login-da-loja.yml --ref"), r.relatorio);
  assertStringIncludes(r.relatorio, "- login: sem comando");
});

Deno.test("comandoDeConferirLogin: projeto do canal, SHA de 40 hex e ramo entre aspas; sem topo devolve null", () => {
  const canal = { functions: "savy", migrations: "savy" };
  assertEquals(
    comandoDeConferirLogin(canal, { ramo: "r", topo: TOPO }),
    `gh workflow run login-da-loja.yml --ref "r" -f "projeto=savy" -f "acao=conferir" -f "expected_sha=${TOPO}"`,
  );
  assertEquals(comandoDeConferirLogin(canal, { ramo: "r", topo: null }), null);
  assertEquals(comandoDeConferirLogin(canal, { ramo: "r", topo: "abc" }), null);
});

// ====================================================================
// C6 (caça da frota de 300, 26/11/2026): cadastrar loja nova NÃO invalida a
// prova de banco das lojas que já existiam.
//
// A prova só vale se o workflow de conferência do commit do run for o do topo
// do ramo. O gerador (scripts/frota/lojas-nos-workflows.cjs --escrever) regrava
// os blocos LOJAS-* desse workflow a cada loja cadastrada, e a comparação
// inteira derrubava a prova das N lojas por causa de uma. Agora a diferença é
// aceita SÓ quando ela é exatamente o que o gerador escreve para um cadastro
// que apenas GANHOU lojas (as que já existiam, idênticas). Qualquer outra
// mudança — linha fora dos blocos, texto à mão dentro deles, loja removida ou
// alterada — continua invalidando.
// ====================================================================

const { sincronizar } = requireCjs("../scripts/frota/lojas-nos-workflows.cjs");
const { validarCadastro } = requireCjs("../scripts/frota/lojas.cjs");
const CAMINHO_WF = ".github/workflows/conferir-banco-da-loja.yml";
const CAMINHO_LOJAS = "scripts/frota/lojas.json";
// O workflow e o cadastro reais deste checkout (tests/frota_lojas_test.ts
// garante que estão em sincronia): o cenário é o arquivo de verdade.
const WF_REAL = Deno.readTextFileSync(CAMINHO_WF);
const LOJAS_REAL = Deno.readTextFileSync(CAMINHO_LOJAS);

/** O cadastro real com `mudar(lojas)` aplicado, como TEXTO de lojas.json. */
function cadastroCom(mudar) {
  const bruto = JSON.parse(LOJAS_REAL);
  mudar(bruto.lojas);
  return JSON.stringify(bruto, null, 2);
}
const lojaNova = (apelido, ref, segredo) => ({
  ref,
  classe: "assinante",
  apelido,
  segredoDoToken: segredo,
  functionsNomeadas: false,
});
/** O que `lojas-nos-workflows.cjs --escrever` grava para este cadastro. */
const gerado = (wf, lojasTexto) =>
  sincronizar(wf, validarCadastro(JSON.parse(lojasTexto)));

const LOJAS_COM_UMA_NOVA = cadastroCom((l) => {
  l["loja-nova"] = lojaNova(
    "Nova",
    "n".repeat(20),
    "SUPABASE_ACCESS_TOKEN_NOVA",
  );
});
const WF_COM_UMA_NOVA = gerado(WF_REAL, LOJAS_COM_UMA_NOVA);

const DO_RUN = { ymlDoRun: WF_REAL, lojasDoRun: LOJAS_REAL };

Deno.test("C6 controle: o gerador de fato muda o workflow ao cadastrar uma loja (senão o teste não prova nada)", () => {
  assert(WF_COM_UMA_NOVA !== WF_REAL);
  assert(!WF_COM_UMA_NOVA.includes("- loja-nova"));
  assertStringIncludes(WF_COM_UMA_NOVA, "SUPABASE_ACCESS_TOKEN_NOVA");
  // o workflow real já é o que o gerador escreve para o cadastro real
  assertEquals(gerado(WF_REAL, LOJAS_REAL), WF_REAL);
});

Deno.test("C6: workflow igual, a não ser por UMA loja a mais nos blocos gerados — a prova continua valendo", () => {
  const r = workflowSoGanhouLojas({
    ...DO_RUN,
    ymlDoTopo: WF_COM_UMA_NOVA,
    lojasDoTopo: LOJAS_COM_UMA_NOVA,
  });
  assertEquals(r, { ok: true, motivo: null });
});

Deno.test("C6: workflow e cadastro idênticos — vale", () => {
  assertEquals(
    workflowSoGanhouLojas({
      ...DO_RUN,
      ymlDoTopo: WF_REAL,
      lojasDoTopo: LOJAS_REAL,
    }).ok,
    true,
  );
});

Deno.test("C6: várias lojas novas de uma vez — vale", () => {
  const lojas = cadastroCom((l) => {
    l["loja-nova"] = lojaNova(
      "Nova",
      "n".repeat(20),
      "SUPABASE_ACCESS_TOKEN_NOVA",
    );
    l["outra-nova"] = lojaNova(
      "Outra",
      "o".repeat(20),
      "SUPABASE_ACCESS_TOKEN_OUTRA",
    );
  });
  assertEquals(
    workflowSoGanhouLojas({
      ...DO_RUN,
      ymlDoTopo: gerado(WF_REAL, lojas),
      lojasDoTopo: lojas,
    }).ok,
    true,
  );
});

Deno.test("C6: lojas na org central (1ª adiciona linha fixa da org; 2ª mantém workflow byte a byte igual) — a prova continua valendo", () => {
  const lojas1 = cadastroCom((l) => {
    l["loja-org-1"] = lojaNova(
      "Org 1",
      "m".repeat(20),
      "SUPABASE_ACCESS_TOKEN_LOJAS",
    );
  });
  const wf1 = gerado(WF_REAL, lojas1);
  assertEquals(
    workflowSoGanhouLojas({
      ...DO_RUN,
      ymlDoTopo: wf1,
      lojasDoTopo: lojas1,
    }),
    { ok: true, motivo: null },
  );
  const lojas2 = cadastroCom((l) => {
    l["loja-org-1"] = lojaNova(
      "Org 1",
      "m".repeat(20),
      "SUPABASE_ACCESS_TOKEN_LOJAS",
    );
    l["loja-org-2"] = lojaNova(
      "Org 2",
      "p".repeat(20),
      "SUPABASE_ACCESS_TOKEN_LOJAS",
    );
  });
  const wf2 = gerado(wf1, lojas2);
  assertEquals(wf2, wf1, "2ª loja da org não muda o workflow");
  assertEquals(
    workflowSoGanhouLojas({
      ymlDoRun: wf1,
      lojasDoRun: lojas1,
      ymlDoTopo: wf2,
      lojasDoTopo: lojas2,
    }),
    { ok: true, motivo: null },
  );
});

Deno.test("C6: QUALQUER outra linha do workflow mudada invalida — com ou sem loja nova junto", () => {
  const alvo = "run: node scripts/publicacao/conferir-banco.cjs";
  assertStringIncludes(WF_REAL, alvo);
  const mexido = (wf) => wf.replace(alvo, "run: node scripts/outro.cjs");
  for (const [ymlDoTopo, lojasDoTopo] of [
    [mexido(WF_REAL), LOJAS_REAL],
    [mexido(WF_COM_UMA_NOVA), LOJAS_COM_UMA_NOVA],
    // uma linha a mais, fora dos blocos, logo depois de um marcador FIM
    [
      WF_COM_UMA_NOVA.replace(
        "# LOJAS-SEGREDOS-FIM",
        "# LOJAS-SEGREDOS-FIM\n          EXTRA_FORA_DO_BLOCO: x",
      ),
      LOJAS_COM_UMA_NOVA,
    ],
  ]) {
    const r = workflowSoGanhouLojas({ ...DO_RUN, ymlDoTopo, lojasDoTopo });
    assertEquals(r.ok, false);
    assertStringIncludes(r.motivo, "fora dos blocos gerados");
  }
});

Deno.test("C6: loja REMOVIDA do cadastro invalida, mesmo com o workflow regerado certinho", () => {
  const lojas = cadastroCom((l) => {
    l.savy = undefined; // some do JSON (stringify omite undefined)
  });
  const r = workflowSoGanhouLojas({
    ...DO_RUN,
    ymlDoTopo: gerado(WF_REAL, lojas),
    lojasDoTopo: lojas,
  });
  assertEquals(r.ok, false);
  assertStringIncludes(r.motivo, "savy");
  assertStringIncludes(r.motivo, "removida");
});

Deno.test("C6: loja que já existia ALTERADA (segredo trocado) invalida", () => {
  const lojas = cadastroCom((l) => {
    l.savy.segredoDoToken = "SUPABASE_ACCESS_TOKEN_SAVY_NOVO";
  });
  const r = workflowSoGanhouLojas({
    ...DO_RUN,
    ymlDoTopo: gerado(WF_REAL, lojas),
    lojasDoTopo: lojas,
  });
  assertEquals(r.ok, false);
  assertStringIncludes(r.motivo, "savy");
  assertStringIncludes(r.motivo, "alterada");
});

Deno.test("C6: texto à mão DENTRO de um bloco gerado (no topo ou no run) invalida", () => {
  const intruso = (wf) =>
    wf.replace(
      "# LOJAS-SEGREDOS-FIM",
      "VAZA: ${{ secrets.MERCADO_PAGO }}\n          # LOJAS-SEGREDOS-FIM",
    );
  // no topo: some sozinho ao regerar com o cadastro do run — tem de ser pego
  const topo = workflowSoGanhouLojas({
    ...DO_RUN,
    ymlDoTopo: intruso(WF_COM_UMA_NOVA),
    lojasDoTopo: LOJAS_COM_UMA_NOVA,
  });
  assertEquals(topo.ok, false);
  assertStringIncludes(topo.motivo, "não é o que o gerador escreve");
  // linha adulterada dentro do bloco LOJAS-GRUPO-DO-BANCO
  const grupo = workflowSoGanhouLojas({
    ...DO_RUN,
    ymlDoTopo: WF_COM_UMA_NOVA.replace(
      "# LOJAS-GRUPO-DO-BANCO-FIM",
      "      # extra-a-mao\n      # LOJAS-GRUPO-DO-BANCO-FIM",
    ),
    lojasDoTopo: LOJAS_COM_UMA_NOVA,
  });
  assertEquals(grupo.ok, false);
  assertStringIncludes(grupo.motivo, "não é o que o gerador escreve");
  // no run
  const run = workflowSoGanhouLojas({
    ymlDoRun: intruso(WF_REAL),
    lojasDoRun: LOJAS_REAL,
    ymlDoTopo: WF_COM_UMA_NOVA,
    lojasDoTopo: LOJAS_COM_UMA_NOVA,
  });
  assertEquals(run.ok, false);
});

Deno.test("C6: arquivo ausente, cadastro ilegível ou inválido nos dois lados: falha fechada, nunca lança", () => {
  const base = {
    ...DO_RUN,
    ymlDoTopo: WF_COM_UMA_NOVA,
    lojasDoTopo: LOJAS_COM_UMA_NOVA,
  };
  for (const troca of [
    { ymlDoRun: null },
    { ymlDoTopo: null },
    { lojasDoRun: null },
    { lojasDoTopo: null },
    { lojasDoTopo: "{ não é json" },
    { lojasDoRun: '{"lojas": {}}' },
    // bloco sem o marcador FIM: o gerador recusa
    { ymlDoTopo: WF_COM_UMA_NOVA.replace("# LOJAS-SEGREDOS-FIM", "# fim") },
    // marcador LOJAS-OPCOES* antigo reintroduzido: o gerador falha fechado
    {
      ymlDoTopo: WF_COM_UMA_NOVA.replace(
        "default: loja",
        "default: loja\n        # LOJAS-OPCOES-INICIO\n        # LOJAS-OPCOES-FIM",
      ),
    },
  ]) {
    const r = workflowSoGanhouLojas({ ...base, ...troca });
    assertEquals(r.ok, false, JSON.stringify(Object.keys(troca)));
    assert(typeof r.motivo === "string" && r.motivo.length > 0);
  }
});

/** A evidência de uma 8e verde e fresca da Savy cujo run é de OUTRO commit; os
 * arquivos daquele commit e os do TOPO vêm de `arvore`, e `arvoreIgual`
 * responde como o git: igual só quando nenhum dos caminhos pedidos difere. */
async function evidenciaComWorkflows({ arvore, semLeitor = false }) {
  const difere = (c) =>
    (arvore[OUTRO]?.[c] ?? null) !== (arvore[TOPO]?.[c] ?? null);
  return await evidenciaDaProva({
    consulta: PROVA,
    projeto: "savy",
    ref: SAVY,
    sha: SHA,
    topo: TOPO,
    validadeHoras: 48,
    agora: AGORA,
    deps: {
      listarRuns: async (wf: string) =>
        wf === "conferir-banco-da-loja.yml"
          ? [runConferir(77, PROVA, "savy")]
          : [],
      logDoRun: async () => log8e(SAVY, OUTRO),
      // migrations e consulta iguais ao SHA; ferramenta e workflow pelo conteúdo
      arvoreIgual: async (_a, b, caminhos) =>
        b !== TOPO || !caminhos.some(difere),
      ...(semLeitor
        ? {}
        : { lerArquivoNoSha: (sha, c) => arvore[sha]?.[c] ?? null }),
    },
  });
}

const arvoreDosWorkflows = (ymlTopo, lojasTopo) => ({
  [OUTRO]: { [CAMINHO_WF]: WF_REAL, [CAMINHO_LOJAS]: LOJAS_REAL },
  [TOPO]: { [CAMINHO_WF]: ymlTopo, [CAMINHO_LOJAS]: lojasTopo },
});

Deno.test("C6 no portão: o topo ganhou uma loja depois da prova da Savy — a prova da Savy continua POSITIVA", async () => {
  const r = await evidenciaComWorkflows({
    arvore: arvoreDosWorkflows(WF_COM_UMA_NOVA, LOJAS_COM_UMA_NOVA),
  });
  assertEquals(r.estado, "POSITIVA", r.motivo);
});

Deno.test("C6 no portão: outra linha do workflow mudada no topo — SEM_EVIDENCIA, como antes", async () => {
  const alvo = "timeout-minutes: 10";
  assertStringIncludes(WF_COM_UMA_NOVA, alvo);
  const r = await evidenciaComWorkflows({
    arvore: arvoreDosWorkflows(
      WF_COM_UMA_NOVA.replace(alvo, "timeout-minutes: 11"),
      LOJAS_COM_UMA_NOVA,
    ),
  });
  assertEquals(r.estado, "SEM_EVIDENCIA");
  assertStringIncludes(r.motivo, "ferramenta de conferência");
});

Deno.test("C6 no portão: loja removida no topo — SEM_EVIDENCIA", async () => {
  const lojas = cadastroCom((l) => {
    l.sandbox = undefined; // some do JSON (stringify omite undefined)
  });
  const r = await evidenciaComWorkflows({
    arvore: arvoreDosWorkflows(gerado(WF_REAL, lojas), lojas),
  });
  assertEquals(r.estado, "SEM_EVIDENCIA");
  assertStringIncludes(r.motivo, "removida");
});

Deno.test("C6 no portão: conferir-banco.cjs diferente invalida mesmo com o workflow só ganhando loja", async () => {
  const arvore = arvoreDosWorkflows(WF_COM_UMA_NOVA, LOJAS_COM_UMA_NOVA);
  arvore[OUTRO]["scripts/publicacao/conferir-banco.cjs"] = "a";
  arvore[TOPO]["scripts/publicacao/conferir-banco.cjs"] = "b";
  const r = await evidenciaComWorkflows({ arvore });
  assertEquals(r.estado, "SEM_EVIDENCIA");
  assertStringIncludes(r.motivo, "ferramenta de conferência");
});

// conferir-banco.cjs faz require("../frota/lojas.cjs"): o leitor do cadastro
// é parte da ferramenta que imprime o veredicto, e mudar só ele (sem loja nova)
// tem de invalidar a prova como mudar o próprio conferir-banco.cjs.
const CAMINHO_LOJAS_CJS = "scripts/frota/lojas.cjs";

Deno.test("lojas.cjs igual no commit do run e no topo: a prova continua POSITIVA (workflow igual ou só ganhando loja)", async () => {
  for (const [ymlTopo, lojasTopo] of [
    [WF_REAL, LOJAS_REAL],
    [WF_COM_UMA_NOVA, LOJAS_COM_UMA_NOVA],
  ]) {
    const arvore = arvoreDosWorkflows(ymlTopo, lojasTopo);
    arvore[OUTRO][CAMINHO_LOJAS_CJS] = "leitor";
    arvore[TOPO][CAMINHO_LOJAS_CJS] = "leitor";
    const r = await evidenciaComWorkflows({ arvore });
    assertEquals(r.estado, "POSITIVA", r.motivo);
  }
});

Deno.test("lojas.cjs diferente entre o commit do run e o topo: SEM_EVIDENCIA, com o workflow igual ou só ganhando loja", async () => {
  for (const [ymlTopo, lojasTopo] of [
    [WF_REAL, LOJAS_REAL],
    [WF_COM_UMA_NOVA, LOJAS_COM_UMA_NOVA],
  ]) {
    const arvore = arvoreDosWorkflows(ymlTopo, lojasTopo);
    arvore[OUTRO][CAMINHO_LOJAS_CJS] = "leitor antigo";
    arvore[TOPO][CAMINHO_LOJAS_CJS] = "leitor novo";
    const r = await evidenciaComWorkflows({ arvore });
    assertEquals(
      r.estado,
      "SEM_EVIDENCIA",
      ymlTopo === WF_REAL ? "wf igual" : "wf com loja nova",
    );
    assertStringIncludes(r.motivo, "ferramenta de conferência");
  }
});

Deno.test("C6 no portão: dependências sem o leitor de arquivo e workflow diferente — SEM_EVIDENCIA, sem lançar", async () => {
  const r = await evidenciaComWorkflows({
    arvore: arvoreDosWorkflows(WF_COM_UMA_NOVA, LOJAS_COM_UMA_NOVA),
    semLeitor: true,
  });
  assertEquals(r.estado, "SEM_EVIDENCIA");
});

// ---- banco da loja fora do ar (projeto Supabase pausado ou incidente)
// O porteiro conhece a loja (caderneta hit), o banco DELA não respondeu e não
// há ficha guardada: 503 `x-ikcous-porteiro: banco-indisponivel`, HTML sem marca
// e sem ref (src/hospedagem/porteiro.ts, respostaManutencao). Antes do conserto:
// antes do promote virava "não é loja legível" + "não foi sondada" + LOJA_TROCADA
// e o relatório nunca dizia que era o banco; depois do promote virava "FALHOU."
// com a ordem de voltar a frota INTEIRA, sem o front ser a causa.

/** A resposta que `respostaManutencao("banco-indisponivel", "hit")` dá a "/". */
const respostaBancoFora = () =>
  new Response(
    '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta http-equiv="refresh" content="30"><title>Loja em manutenção</title></head><body><p>Esta loja está em manutenção. Volte em instantes.</p><a href="">Tentar novamente</a></body></html>',
    {
      status: 503,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "60",
        "x-ikcous-porteiro": "banco-indisponivel",
        "x-ikcous-caderneta": "hit",
      },
    },
  );

/** "/" dos `dominios` responde banco fora na `fase` ("antes", "depois" ou "sempre"). */
function bancoForaEm(dominios, fase, resposta = respostaBancoFora) {
  return ({ hostname, pathname, depois }) => {
    if (!dominios.includes(hostname) || pathname !== "/") return undefined;
    if (fase !== "sempre" && (fase === "depois") !== depois) return undefined;
    return resposta();
  };
}

const textoDe = (r) =>
  `${r.relatorio}\n${r.bloqueios.map((b) => `${b.alvo}: ${b.motivo}`).join("\n")}`;

Deno.test("banco fora ANTES do promote (S1): BLOQUEIA, a loja não é pulada, e o motivo diz que o banco caiu e as saídas", async () => {
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: bancoForaEm([DOM_SAVY, DOM_SAVY_EXTRA], "sempre"),
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  const motivos = r.bloqueios.map((b) => `${b.alvo}: ${b.motivo}`).join("\n");
  for (const dominio of [DOM_SAVY, DOM_SAVY_EXTRA])
    assertStringIncludes(
      motivos,
      `o banco da loja em ${dominio} está fora do ar (pausado pelo Supabase ou incidente)`,
    );
  assertStringIncludes(motivos, "NÃO é pulada");
  assertStringIncludes(motivos, '"Restore project"');
  assertStringIncludes(motivos, "node scripts/frota/acordar-projeto.mjs");
  assertStringIncludes(
    motivos,
    "node scripts/frota/estado-da-loja.mjs --adormecer",
  );
  assertStringIncludes(motivos, "decisão do sócio");
  // A loja cadastrada que sumiu é nomeada junto do banco, não como "não sondada".
  assertStringIncludes(motivos, "a loja Savy está cadastrada e não apareceu");
  const tudo = textoDe(r);
  for (const errado of [
    "não é loja legível",
    "não foi sondada",
    "LOJA_TROCADA",
    "ESTADO_INESPERADO",
    "CANONICO_INVALIDO",
  ])
    assert(!tudo.includes(errado), `${errado}:\n${tudo}`);
});

Deno.test("banco fora ANTES do promote, no ensaio (sem --promover): também BLOQUEIA (código 1)", async () => {
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: bancoForaEm([DOM_SAVY_EXTRA], "sempre"),
  });
  const r = await executar(d, false);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assert(
    r.bloqueios.some((b) =>
      b.motivo.includes(`o banco da loja em ${DOM_SAVY_EXTRA} está fora do ar`),
    ),
    JSON.stringify(r.bloqueios),
  );
  // Um endereço da Savy responde: ela foi sondada; nada de "cadastrada e não apareceu".
  assert(!textoDe(r).includes("não apareceu"), textoDe(r));
});

// Depois do promote, o 503 banco-indisponivel NÃO basta para dizer "o banco
// caiu": o porteiro é o middleware do MESMO deployment promovido, e um defeito
// dele (montarFicha, o SELECT da configuração pública) também vira
// banco-indisponivel com caderneta hit. Antes de dizer INCERTO, o portão
// pergunta ao banco DIRETO, com a chave publicável da ficha de ANTES do promote:
// erro de rede, 5xx ou 540 (projeto pausado) = banco fora (INCERTO); banco
// respondendo (200 ou 4xx) = o defeito é do front novo (FALHOU, rollback);
// sonda que não roda (sem chave, sem a dependência) = FALHOU, como antes.

/**
 * `d.sondarBanco` com o sondarBancoDaLoja REAL sobre um fetch falso: `respostas`
 * é a fila do que o banco responde (número = HTTP, Error = falha de rede); o
 * último item se repete. Anota cada pedido (URL, cabeçalhos).
 */
function bancoDireto(d, ...respostas) {
  const pedidos = [];
  d.sondarBanco = (supabaseUrl, chave) =>
    sondarBancoDaLoja(supabaseUrl, chave, {
      timeoutMs: 50,
      fetchImpl: async (url, init) => {
        pedidos.push({ url, headers: { ...(init?.headers ?? {}) } });
        const r = respostas[Math.min(pedidos.length - 1, respostas.length - 1)];
        if (r instanceof Error) throw r;
        return new Response("[]", { status: r });
      },
    });
  return pedidos;
}

const URL_DA_SONDA_SAVY = `https://${SAVY}.supabase.co/rest/v1/v_store_config?select=dominio_publico&id=eq.1`;

Deno.test("banco fora DEPOIS do promote (S5) com a sonda direta respondendo 540 (projeto pausado): INCERTO, código 3, sem FALHOU e sem rollback", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: bancoForaEm([DOM_SAVY, DOM_SAVY_EXTRA], "depois"),
  });
  const pedidos = bancoDireto(d, 540);
  const r = await executar(d, true);
  assertEquals(conferencias[0].ok, true, conferencias[0].relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(conferencias.at(-1).ok, false);
  assertEquals(r.codigo, 3, r.relatorio);
  assertEquals(r.bloqueios, []);
  assert(!r.relatorio.includes("**FALHOU.**"), r.relatorio);
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assertStringIncludes(r.relatorio, "**INCERTO.**");
  assertStringIncludes(r.relatorio, "o front novo está no ar");
  assertStringIncludes(
    r.relatorio,
    `a loja Savy (${SAVY}) está com o banco fora`,
  );
  assertStringIncludes(r.relatorio, DOM_SAVY_EXTRA);
  assertStringIncludes(r.relatorio, "HTTP 540");
  assertStringIncludes(
    r.relatorio,
    "restaure o banco e rode a conferência de novo",
  );
  assertStringIncludes(
    r.relatorio,
    `node scripts/frota/conferir-frota.mjs --sha ${SHA} --vercel`,
  );
  // UMA loja = UM banco: a sonda vai uma vez (mais no máximo 1 nova tentativa),
  // ao endereço certo e com a chave publicável da ficha de ANTES do promote.
  assert(pedidos.length >= 1 && pedidos.length <= 2, JSON.stringify(pedidos));
  for (const p of pedidos) {
    assertEquals(p.url, URL_DA_SONDA_SAVY);
    assertEquals(p.headers.apikey, chaveDeTeste(SAVY));
  }
  // A chave nunca sai no relatório nem no --json.
  assert(!r.relatorio.includes(chaveDeTeste(SAVY)), r.relatorio);
  assert(!resumoEmJson(r, "agora").includes(chaveDeTeste(SAVY)));
});

for (const [nome, respostas] of [
  ["503", [503]],
  ["502", [502]],
  ["erro de rede nas duas tentativas", [new TypeError("fetch failed")]],
]) {
  Deno.test(`banco fora DEPOIS do promote com a sonda direta em ${nome}: INCERTO, código 3`, async () => {
    const { d, chamadas } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      comChave: true,
      responder: bancoForaEm([DOM_SAVY, DOM_SAVY_EXTRA], "depois"),
    });
    const pedidos = bancoDireto(d, ...respostas);
    const r = await executar(d, true);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 3, r.relatorio);
    assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
    assertStringIncludes(r.relatorio, "**INCERTO.**");
    // banco fora: a sonda tenta de novo UMA vez, nunca mais
    assertEquals(pedidos.length, 2, JSON.stringify(pedidos));
  });
}

Deno.test("banco fora DEPOIS do promote em UM endereço (a loja responde no outro) com a sonda direta 540: INCERTO, código 3", async () => {
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: bancoForaEm([DOM_SAVY_EXTRA], "depois"),
  });
  bancoDireto(d, 540);
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 3, r.relatorio);
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assertStringIncludes(r.relatorio, "**INCERTO.**");
  assertStringIncludes(r.relatorio, DOM_SAVY_EXTRA);
});

for (const [nome, respostas] of [
  ["200", [200]],
  ["404 (4xx que não é pausa)", [404]],
  ["401", [401]],
  [
    "erro de rede e depois 200 (a nova tentativa achou o banco)",
    [new TypeError("fetch failed"), 200],
  ],
]) {
  Deno.test(`FROTA INTEIRA com 503 banco-indisponivel depois do promote e o banco respondendo ${nome} à sonda direta: o defeito é do front novo, FALHOU com o rollback`, async () => {
    const { d, chamadas } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      comChave: true,
      responder: bancoForaEm(TODOS, "depois"),
    });
    bancoDireto(d, ...respostas);
    const r = await executar(d, true);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(r.relatorio, "**FALHOU.**");
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
    assertStringIncludes(r.relatorio, "o banco respondeu");
    assertStringIncludes(r.relatorio, "a causa é o front novo");
    assert(r.bloqueios.length > 0, JSON.stringify(r.bloqueios));
  });
}

Deno.test("banco fora DEPOIS do promote mas a sonda direta NÃO RODA (ficha de antes sem a chave publicável): FALHOU com o rollback, como antes", async () => {
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: false,
    responder: bancoForaEm([DOM_SAVY, DOM_SAVY_EXTRA], "depois"),
  });
  const pedidos = bancoDireto(d, 540);
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(pedidos.length, 0);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
  assertStringIncludes(r.relatorio, "sonda direta ao banco não rodou");
});

Deno.test("banco fora DEPOIS do promote sem a dependência sondarBanco: FALHOU com o rollback (nunca INCERTO no escuro)", async () => {
  const { d } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: bancoForaEm([DOM_SAVY, DOM_SAVY_EXTRA], "depois"),
  });
  assert(!("sondarBanco" in d));
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
});

Deno.test("depois do promote, LOJA_TROCADA de verdade ao lado de um banco fora (sonda 540) continua FALHOU com o rollback da frota", async () => {
  const banco = bancoForaEm([DOM_SAVY_EXTRA], "depois");
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: (p) => {
      if (p.depois && p.hostname === DOM_IKCOUS && p.pathname === "/")
        // caderneta hit, 200, e uma página sem o ref: isolamento não provado
        return new Response("<title>Savy</title>", {
          headers: { "x-ikcous-caderneta": "hit", "x-ikcous-porteiro": "ok" },
        });
      return banco(p);
    },
  });
  bancoDireto(d, 540);
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "LOJA_TROCADA");
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
});

Deno.test("sondarBancoDaLoja: 5xx (540 inclusive) e erro de rede = fora; 200 e 4xx = no ar; sem endereço válido ou sem chave = não rodou; a chave nunca vai no detalhe", async () => {
  const URL = `https://${SAVY}.supabase.co`;
  const CHAVE = chaveDeTeste(SAVY);
  const com = (resposta) => {
    const pedidos = [];
    return {
      pedidos,
      fetchImpl: async (url, init) => {
        pedidos.push({ url, init });
        if (resposta instanceof Error) throw resposta;
        return new Response(resposta === 204 ? null : "x", {
          status: resposta,
        });
      },
    };
  };
  for (const status of [500, 502, 503, 504, 540, 599]) {
    const f = com(status);
    const r = await sondarBancoDaLoja(URL, CHAVE, f);
    assertEquals(r.estado, "fora", String(status));
    assertStringIncludes(r.detalhe, `HTTP ${status}`);
    assertEquals(f.pedidos.length, 2, String(status));
  }
  for (const status of [200, 204, 400, 401, 403, 404, 406]) {
    const f = com(status);
    const r = await sondarBancoDaLoja(URL, CHAVE, f);
    assertEquals(r.estado, "no-ar", String(status));
    assertEquals(f.pedidos.length, 1, String(status));
  }
  const rede = com(new TypeError("fetch failed"));
  const r = await sondarBancoDaLoja(URL, CHAVE, rede);
  assertEquals(r.estado, "fora");
  assertEquals(rede.pedidos.length, 2);
  // o pedido: GET na view, só leitura, com tempo curto e sem seguir redirecionamento
  const p = rede.pedidos[0];
  assertEquals(p.url, URL_DA_SONDA_SAVY);
  assertEquals(p.init.headers.apikey, CHAVE);
  assert(p.init.signal instanceof AbortSignal);
  assertEquals(p.init.redirect, "error");
  assert(!p.init.method || p.init.method === "GET");
  // chave anon antiga (não sb_publishable_) também vai em Authorization, como o supabase-js faz
  const jwt = "chave-anon-antiga-de-teste-sem-formato-de-jwt";
  const comJwt = com(200);
  await sondarBancoDaLoja(URL, jwt, comJwt);
  assertEquals(comJwt.pedidos[0].init.headers.authorization, `Bearer ${jwt}`);
  for (const [url, chave] of [
    [null, CHAVE],
    [URL, null],
    [URL, ""],
    ["http://outro.example", CHAVE],
    [`${URL}/caminho`, CHAVE],
  ]) {
    const f = com(540);
    const nr = await sondarBancoDaLoja(url, chave, f);
    assertEquals(nr.estado, "nao-rodou", `${url} ${chave}`);
    assertEquals(f.pedidos.length, 0);
  }
  for (const resposta of [540, 200, new TypeError(`fetch failed ${CHAVE}`)]) {
    const d = await sondarBancoDaLoja(URL, CHAVE, com(resposta));
    assert(!JSON.stringify(d).includes(CHAVE), JSON.stringify(d));
  }
});

/** Chave publicável FICTÍCIA (formato sb_publishable_) da ficha de teste. */
function chaveDeTeste(ref) {
  return `sb_publishable_teste_${ref}`;
}

Deno.test("depois do promote, o 503 SEM o marcador do porteiro (a Vercel caindo) continua FALHOU com o rollback", async () => {
  const { d } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: bancoForaEm(
      [DOM_SAVY, DOM_SAVY_EXTRA],
      "depois",
      () =>
        new Response("<title>503</title>", {
          status: 503,
          headers: { "x-ikcous-caderneta": "hit" },
        }),
    ),
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
});

Deno.test("depois do promote, banco fora num endereço que ainda serve a release ANTIGA continua FALHOU (o front não chegou ali)", async () => {
  const banco = bancoForaEm([DOM_SAVY_EXTRA], "depois");
  const { d } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: (p) => {
      if (
        p.depois &&
        p.hostname === DOM_SAVY_EXTRA &&
        p.pathname === "/version.json"
      )
        return new Response(versao(BASE));
      return banco(p);
    },
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
});

Deno.test("incertezaDepoisDoPromote: banco fora só é INCERTO quando cada endereço que reprova tem SÓ esse achado e cada loja sumida tinha, antes do promote, um endereço agora com o banco fora", () => {
  const banco = (dominio, extra = {}) => ({
    dominio,
    classe: "BANCO_INDISPONIVEL",
    achados: [{ classe: "BANCO_INDISPONIVEL", motivo: "banco fora" }],
    deploymentId: DPL,
    ...extra,
  });
  const pos = (resultados, lojasNaoSondadas = []) => ({
    ok: false,
    resultados,
    vercel: { ok: true },
    inventario: { completo: true },
    cobertura: { lojasNaoSondadas, dominiosNaoSondados: [] },
  });
  const lojasAntes = [
    { ref: SAVY, titulo: "Savy", dominios: [DOM_SAVY, DOM_SAVY_EXTRA] },
    { ref: CAF, titulo: "IKCOUS", dominios: [DOM_IKCOUS] },
  ];
  assertEquals(
    incertezaDepoisDoPromote(
      pos(
        [banco(DOM_SAVY), banco(DOM_SAVY_EXTRA)],
        [{ ref: SAVY, nome: "Savy" }],
      ),
      DPL,
      lojasAntes,
    ),
    { semResposta: [], bancoFora: [DOM_SAVY, DOM_SAVY_EXTRA].sort() },
  );
  // A IKCOUS sumiu e nenhum endereço DELA está com o banco fora: não se explica.
  assertEquals(
    incertezaDepoisDoPromote(
      pos([banco(DOM_SAVY)], [{ ref: CAF, nome: "IKCOUS" }]),
      DPL,
      lojasAntes,
    ),
    null,
  );
  // Sem saber de quem era o endereço antes do promote, loja sumida não se explica.
  assertEquals(
    incertezaDepoisDoPromote(
      pos([banco(DOM_SAVY)], [{ ref: SAVY, nome: "Savy" }]),
      DPL,
    ),
    null,
  );
  // Outro achado no MESMO endereço, outro deployment, achado vazio: não é INCERTO.
  for (const ruim of [
    banco(DOM_SAVY, {
      achados: [
        { classe: "BANCO_INDISPONIVEL", motivo: "banco fora" },
        { classe: "LOJA_TROCADA", motivo: "x" },
      ],
      classe: "LOJA_TROCADA",
    }),
    banco(DOM_SAVY, { deploymentId: "dpl_Outro" }),
    banco(DOM_SAVY, { achados: [] }),
  ])
    assertEquals(incertezaDepoisDoPromote(pos([ruim]), DPL, lojasAntes), null);
  // Endereço de loja que sumiu do inventário depois do promote: não é INCERTO.
  const sumiu = pos([banco(DOM_SAVY)]);
  sumiu.cobertura.dominiosNaoSondados = [DOM_IKCOUS];
  assertEquals(incertezaDepoisDoPromote(sumiu, DPL, lojasAntes), null);
  // A Vercel não lida, inventário parcial, conferência OK: nunca INCERTO.
  assertEquals(
    incertezaDepoisDoPromote(
      { ...pos([banco(DOM_SAVY)]), vercel: { ok: false } },
      DPL,
      lojasAntes,
    ),
    null,
  );
  assertEquals(
    incertezaDepoisDoPromote(
      { ...pos([banco(DOM_SAVY)]), inventario: { completo: false } },
      DPL,
      lojasAntes,
    ),
    null,
  );
  assertEquals(
    incertezaDepoisDoPromote({ ...pos([]), ok: true }, DPL, lojasAntes),
    null,
  );
  // O INCERTO de antes (version.json que tropeçou) não muda e não leva banco junto.
  assertEquals(soEnderecosSemResposta(pos([banco(DOM_SAVY)]), DPL), null);
});

// ---- reserva da caderneta DEPOIS do promote
// O candidato só é promovido se a caderneta respondeu a ele (miss/hit), então
// a reserva que aparece depois do promote é a caderneta central caindo, não o
// front novo. Voltar a frota não conserta a caderneta nem o banco da loja:
// FALHOU (código 1), mas sem o bloco de `vercel rollback`, com o conserto
// certo. Qualquer outra classe em qualquer endereço = o FALHOU de sempre.

const naReservaDepois =
  (...dominios) =>
  ({ hostname, depois }) =>
    depois && dominios.includes(hostname) ? "reserva" : undefined;

/** A página de banco fora, servida com a loja aberta pela reserva. */
const respostaBancoForaNaReserva = () => {
  const r = respostaBancoFora();
  const headers = new Headers(r.headers);
  headers.set("x-ikcous-caderneta", "reserva");
  return new Response(r.body, { status: 503, headers });
};

Deno.test("reserva DEPOIS do promote: FALHOU (código 1) sem vercel rollback, com o conserto da caderneta", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    cadernetaDe: naReservaDepois(DOM_SAVY, DOM_SAVY_EXTRA),
  });
  const pedidos = cadernetaPeloDeployment(d, "erro");
  const r = await executar(d, true);
  assertEquals(conferencias[0].ok, true, conferencias[0].relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assert(!r.relatorio.includes("**INCERTO.**"), r.relatorio);
  assertStringIncludes(r.relatorio, "reserva da caderneta");
  assertStringIncludes(r.relatorio, "Consertar a caderneta");
  assertStringIncludes(
    r.relatorio,
    `node scripts/frota/conferir-frota.mjs --sha ${SHA} --vercel`,
  );
  assert(!r.relatorio.includes('Restore project" no painel'), r.relatorio);
  // A caderneta foi perguntada pelo endereço PRÓPRIO do deployment promovido
  // (o caminho miss que o candidato provou) e não respondeu nas 2 tentativas.
  assertEquals(pedidos.length, 2, JSON.stringify(pedidos));
  for (const p of pedidos) assert(p.url.startsWith("https://cand.vercel.app/"));
  assertStringIncludes(r.relatorio, "x-ikcous-caderneta: erro");
});

Deno.test("reserva + banco fora DEPOIS do promote (banco confirmado fora pela sonda direta): FALHOU sem vercel rollback, com caderneta E banco", async () => {
  const { d, chamadas } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: bancoForaEm(
      [DOM_SAVY, DOM_SAVY_EXTRA],
      "depois",
      respostaBancoForaNaReserva,
    ),
  });
  bancoDireto(d, 540);
  cadernetaPeloDeployment(d, "erro");
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assert(!r.relatorio.includes("vercel rollback"), r.relatorio);
  assertStringIncludes(r.relatorio, "Consertar a caderneta");
  assertStringIncludes(r.relatorio, "Restore project");
  assertStringIncludes(r.relatorio, "acordar-projeto.mjs");
  assertStringIncludes(r.relatorio, "HTTP 540");
});

Deno.test("reserva + banco-indisponivel DEPOIS do promote com o banco RESPONDENDO na sonda direta: o 503 é do front novo, FALHOU com o rollback", async () => {
  const { d } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    comChave: true,
    responder: bancoForaEm(
      [DOM_SAVY, DOM_SAVY_EXTRA],
      "depois",
      respostaBancoForaNaReserva,
    ),
  });
  bancoDireto(d, 200);
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
});

Deno.test("CONTROLE: reserva num endereço + LOJA_TROCADA em outro DEPOIS do promote: FALHOU com o rollback de sempre", async () => {
  const { d } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    cadernetaDe: naReservaDepois(DOM_SAVY_EXTRA),
    responder: ({ hostname, pathname, depois }) =>
      depois && hostname === DOM_IKCOUS && pathname === "/"
        ? new Response("<title>IKCOUS</title>", {
            headers: {
              "x-ikcous-caderneta": "hit",
              "x-ikcous-porteiro": "ok",
            },
          })
        : undefined,
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "LOJA_TROCADA");
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
});

/**
 * A ficha que a conferência guarda de um endereço aberto pela reserva: com
 * `ref`, a página da loja (HTTP 200); com null, a página 503 do banco fora
 * (sem ref).
 */
function fichaNaReserva(ref) {
  return ref
    ? {
        status: 200,
        caderneta: "reserva",
        porteiro: "ok",
        refs: [ref],
        titulo: "x",
        publicUrl: "https://x",
        estavel: true,
      }
    : {
        status: 503,
        caderneta: "reserva",
        porteiro: "banco-indisponivel",
        refs: [],
        estavel: true,
      };
}

Deno.test("cadernetaForaDepoisDoPromote: só reserva e/ou banco, no deployment promovido, com cobertura explicada; senão null", () => {
  const res = (dominio, classes, extra = {}) => ({
    dominio,
    classe: classes[0],
    achados: classes.map((classe) => ({ classe, motivo: "x" })),
    deploymentId: DPL,
    ...extra,
  });
  const pos = (resultados, lojasNaoSondadas = []) => ({
    ok: false,
    resultados,
    vercel: { ok: true },
    inventario: { completo: true },
    cobertura: { lojasNaoSondadas, dominiosNaoSondados: [] },
  });
  const lojasAntes = [
    { ref: SAVY, titulo: "Savy", dominios: [DOM_SAVY, DOM_SAVY_EXTRA] },
    { ref: CAF, titulo: "IKCOUS", dominios: [DOM_IKCOUS] },
  ];
  const duplo = ["CADERNETA_NA_RESERVA", "BANCO_INDISPONIVEL"];
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos(
        [
          res(DOM_SAVY, duplo, { ficha: fichaNaReserva(null) }),
          res(DOM_SAVY_EXTRA, ["CADERNETA_NA_RESERVA"], {
            ficha: fichaNaReserva(SAVY),
          }),
        ],
        [{ ref: SAVY, nome: "Savy" }],
      ),
      DPL,
      lojasAntes,
    ),
    { naReserva: [DOM_SAVY, DOM_SAVY_EXTRA].sort(), bancoFora: [DOM_SAVY] },
  );
  // Só banco (sem reserva): não é este caminho (é o INCERTO de antes).
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos([res(DOM_SAVY, ["BANCO_INDISPONIVEL"])]),
      DPL,
      lojasAntes,
    ),
    null,
  );
  for (const outra of [
    "LOJA_TROCADA",
    "SUSPEITA_ISOLAMENTO",
    "INALCANCAVEL",
    "ENDERECO_ANTIGO",
    "CANONICO_INVALIDO",
    "BUILD_DIVERGENTE",
    "ESTADO_INESPERADO",
  ]) {
    // No MESMO endereço ou em OUTRO: null.
    assertEquals(
      cadernetaForaDepoisDoPromote(
        pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA", outra])]),
        DPL,
        lojasAntes,
      ),
      null,
      outra,
    );
    assertEquals(
      cadernetaForaDepoisDoPromote(
        pos([
          res(DOM_SAVY, ["CADERNETA_NA_RESERVA"]),
          res(DOM_IKCOUS, [outra]),
        ]),
        DPL,
        lojasAntes,
      ),
      null,
      outra,
    );
  }
  // Outro deployment, achado vazio, loja sumida sem endereço na reserva,
  // endereço que sumiu, Vercel não lida, inventário parcial: null.
  for (const ruim of [
    pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA"], { deploymentId: "dpl_X" })]),
    pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA"], { achados: [] })]),
    pos(
      [res(DOM_SAVY, ["CADERNETA_NA_RESERVA"])],
      [{ ref: CAF, nome: "IKCOUS" }],
    ),
    {
      ...pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA"])]),
      cobertura: { lojasNaoSondadas: [], dominiosNaoSondados: [DOM_IKCOUS] },
    },
    {
      ...pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA"])]),
      vercel: { ok: false },
    },
    {
      ...pos([res(DOM_SAVY, ["CADERNETA_NA_RESERVA"])]),
      inventario: { completo: false },
    },
  ])
    assertEquals(cadernetaForaDepoisDoPromote(ruim, DPL, lojasAntes), null);
  assertEquals(
    cadernetaForaDepoisDoPromote({ ...pos([]), ok: true }, DPL, lojasAntes),
    null,
  );
});

// A reserva da caderneta pode abrir a loja ERRADA num endereço: o porteiro
// responde 200 com `x-ikcous-caderneta: reserva`, mas a página (ref, título,
// publicUrl) é de OUTRA loja. Isso é isolamento quebrado, e pode ser do front
// novo: só se aceita o endereço na reserva cuja página é da loja DONA dele no
// inventário de antes do promote. A tolerância à loja sumida vale só para o
// endereço com o banco fora (503 sem ref, provado pela sonda direta ao banco).

Deno.test("cadernetaForaDepoisDoPromote: endereço na reserva com página só passa com o ref da loja DONA dele antes do promote; a loja trocada pela reserva é null (FALHOU com rollback)", () => {
  const reserva = (dominio, ficha, classes = ["CADERNETA_NA_RESERVA"]) => ({
    dominio,
    classe: classes[0],
    achados: classes.map((classe) => ({ classe, motivo: "x" })),
    deploymentId: DPL,
    ficha,
  });
  const pos = (resultados, lojasNaoSondadas = []) => ({
    ok: false,
    resultados,
    vercel: { ok: true },
    inventario: { completo: true },
    cobertura: { lojasNaoSondadas, dominiosNaoSondados: [] },
  });
  const lojasAntes = [
    { ref: SAVY, titulo: "Savy", dominios: [DOM_SAVY, DOM_SAVY_EXTRA] },
    { ref: CAF, titulo: "IKCOUS", dominios: [DOM_IKCOUS] },
  ];
  const savySumiu = [{ ref: SAVY, nome: "Savy" }];
  // CONTROLE: cada endereço na reserva serve a loja dona dele: sem rollback.
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos(
        [
          reserva(DOM_SAVY, fichaNaReserva(SAVY)),
          reserva(DOM_SAVY_EXTRA, fichaNaReserva(SAVY)),
          reserva(DOM_IKCOUS, fichaNaReserva(CAF)),
        ],
        [...savySumiu, { ref: CAF, nome: "IKCOUS" }],
      ),
      DPL,
      lojasAntes,
    ),
    { naReserva: [DOM_IKCOUS, DOM_SAVY, DOM_SAVY_EXTRA].sort(), bancoFora: [] },
  );
  // O caso da revisão: os endereços da Savy servem a IKCOUS pela reserva e a
  // Savy "sumiu". A cliente da Savy vê o catálogo da IKCOUS: null.
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos(
        [
          reserva(DOM_SAVY, fichaNaReserva(CAF)),
          reserva(DOM_SAVY_EXTRA, fichaNaReserva(CAF)),
        ],
        savySumiu,
      ),
      DPL,
      lojasAntes,
    ),
    null,
  );
  // Só UM endereço trocado, a loja dona ainda sondada (hit) no outro: null.
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos([reserva(DOM_SAVY_EXTRA, fichaNaReserva(CAF))]),
      DPL,
      lojasAntes,
    ),
    null,
  );
  // Sem a ficha, ficha sem ref, com dois refs, ou ref fora do formato: null.
  for (const ficha of [
    undefined,
    null,
    { ...fichaNaReserva(SAVY), refs: [] },
    { ...fichaNaReserva(SAVY), refs: [SAVY, CAF] },
    { ...fichaNaReserva(SAVY), refs: undefined },
  ])
    assertEquals(
      cadernetaForaDepoisDoPromote(
        pos([reserva(DOM_SAVY_EXTRA, ficha)], savySumiu),
        DPL,
        lojasAntes,
      ),
      null,
      JSON.stringify(ficha),
    );
  // Endereço que não era de NENHUMA loja antes do promote, ou sem lojasAntes: null.
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos([reserva("nova.example", fichaNaReserva(SAVY))]),
      DPL,
      lojasAntes,
    ),
    null,
  );
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos([reserva(DOM_SAVY_EXTRA, fichaNaReserva(SAVY))]),
      DPL,
    ),
    null,
  );
  // CONTROLE do banco fora: 503 sem ref, a loja sumida explicada por ele.
  assertEquals(
    cadernetaForaDepoisDoPromote(
      pos(
        [
          reserva(DOM_SAVY, fichaNaReserva(null), [
            "CADERNETA_NA_RESERVA",
            "BANCO_INDISPONIVEL",
          ]),
          reserva(DOM_SAVY_EXTRA, fichaNaReserva(null), [
            "CADERNETA_NA_RESERVA",
            "BANCO_INDISPONIVEL",
          ]),
        ],
        savySumiu,
      ),
      DPL,
      lojasAntes,
    ),
    {
      naReserva: [DOM_SAVY, DOM_SAVY_EXTRA].sort(),
      bancoFora: [DOM_SAVY, DOM_SAVY_EXTRA].sort(),
    },
  );
});

/** A página da IKCOUS (ref, título, publicUrl dela) aberta pela reserva. */
const paginaDaIkcousNaReserva = () =>
  new Response(
    `<title>IKCOUS</title><script type="application/json" id="ikcous-loja">${JSON.stringify({ schemaVersion: 2, identidade: { publicUrl: `https://${DOM_IKCOUS}` } })}</script><script src="https://${CAF}.supabase.co/x.js"></script>`,
    {
      headers: { "x-ikcous-caderneta": "reserva", "x-ikcous-porteiro": "ok" },
    },
  );

Deno.test("reserva DEPOIS do promote abrindo a loja ERRADA (os endereços da Savy servem a IKCOUS): FALHOU COM o vercel rollback", async () => {
  const { d, chamadas, conferencias } = releaseComSondasReais({
    aliasesAntes: TODOS,
    aliasesDepois: TODOS,
    responder: ({ hostname, pathname, depois }) =>
      depois &&
      (hostname === DOM_SAVY || hostname === DOM_SAVY_EXTRA) &&
      pathname === "/"
        ? paginaDaIkcousNaReserva()
        : undefined,
  });
  // A caderneta NÃO responde: o rollback vem só da loja errada na reserva.
  cadernetaPeloDeployment(d, "erro");
  const r = await executar(d, true);
  assertEquals(conferencias[0].ok, true, conferencias[0].relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(r.codigo, 1, r.relatorio);
  assertStringIncludes(r.relatorio, "**FALHOU.**");
  assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
  assert(!r.relatorio.includes("NÃO é caso de rollback"), r.relatorio);
});

// O candidato `*.vercel.app` não é loja: antes do promote ele só exercita o
// caminho `miss` do porteiro novo, nunca o `hit`. Um porteiro novo que falha
// ao ler o hit cai na reserva em TODAS as lojas, com as páginas certas, e com a
// caderneta no ar. Por isso, depois do promote, a reserva só dispensa o
// rollback se a caderneta, perguntada de novo pelo endereço próprio do
// deployment promovido (o caminho miss já provado), também NÃO responder.

/**
 * `d.sondarCaderneta` com o sondarCadernetaDoDeployment REAL sobre um fetch
 * falso: `respostas` é a fila do x-ikcous-caderneta que o "/" do deployment
 * devolve (Error = falha de rede); o último item se repete.
 */
function cadernetaPeloDeployment(d, ...respostas) {
  const pedidos = [];
  d.sondarCaderneta = (url) =>
    sondarCadernetaDoDeployment(url, {
      timeoutMs: 50,
      fetchImpl: async (u, init) => {
        pedidos.push({ url: u, init });
        const r = respostas[Math.min(pedidos.length - 1, respostas.length - 1)];
        if (r instanceof Error) throw r;
        return new Response("<html></html>", {
          status: 503,
          headers: { "x-ikcous-porteiro": "sem-loja", "x-ikcous-caderneta": r },
        });
      },
    });
  return pedidos;
}

for (const [nome, respostas] of [
  ["miss", ["miss"]],
  ["erro e depois miss (a nova tentativa achou a caderneta)", ["erro", "miss"]],
]) {
  Deno.test(`reserva DEPOIS do promote com a caderneta RESPONDENDO ao deployment promovido (${nome}): o defeito é do porteiro novo, FALHOU COM o rollback`, async () => {
    const { d, chamadas } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      cadernetaDe: naReservaDepois(DOM_IKCOUS, DOM_SAVY, DOM_SAVY_EXTRA),
    });
    cadernetaPeloDeployment(d, ...respostas);
    const r = await executar(d, true);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(r.relatorio, "**FALHOU.**");
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("NÃO é caso de rollback"), r.relatorio);
    assertStringIncludes(r.relatorio, "a caderneta respondeu");
    assertStringIncludes(r.relatorio, "a causa é o porteiro novo");
    assert(r.bloqueios.length > 0, JSON.stringify(r.bloqueios));
  });
}

for (const [nome, preparar] of [
  [
    "a sonda LANÇA erro",
    (d) => {
      d.sondarCaderneta = async () => {
        throw new Error("sonda quebrou");
      };
    },
  ],
  ["sem a dependência sondarCaderneta", () => {}],
  [
    "o deployment promovido não responde (rede)",
    (d) => cadernetaPeloDeployment(d, new TypeError("fetch failed")),
  ],
  [
    "o deployment responde sem o porteiro",
    (d) => {
      d.sondarCaderneta = (url) =>
        sondarCadernetaDoDeployment(url, {
          timeoutMs: 50,
          fetchImpl: async () => new Response("<html></html>"),
        });
    },
  ],
]) {
  Deno.test(`reserva DEPOIS do promote e ${nome}: sem prova de que a caderneta caiu, FALHOU COM o rollback`, async () => {
    const { d, chamadas } = releaseComSondasReais({
      aliasesAntes: TODOS,
      aliasesDepois: TODOS,
      cadernetaDe: naReservaDepois(DOM_SAVY, DOM_SAVY_EXTRA),
    });
    preparar(d);
    const r = await executar(d, true);
    assertEquals(chamadas.promover, [DPL]);
    assertEquals(r.codigo, 1, r.relatorio);
    assertStringIncludes(r.relatorio, "**FALHOU.**");
    assertStringIncludes(r.relatorio, `vercel rollback ${DPL_ANTERIOR} --yes`);
    assert(!r.relatorio.includes("NÃO é caso de rollback"), r.relatorio);
    assertStringIncludes(r.relatorio, "não provou que a caderneta caiu");
  });
}

Deno.test("sondarCadernetaDoDeployment: miss/hit = no ar; erro nas 2 tentativas = fora; rede, sem porteiro, ausente, reserva ou endereço inválido = não rodou", async () => {
  const URL_DPL = "cand.vercel.app";
  const com = (...respostas) => {
    const pedidos = [];
    return {
      pedidos,
      fetchImpl: async (url, init) => {
        pedidos.push({ url, init });
        const r = respostas[Math.min(pedidos.length - 1, respostas.length - 1)];
        if (r instanceof Error) throw r;
        if (r instanceof Response) return r;
        return new Response("x", {
          status: 503,
          headers: { "x-ikcous-porteiro": "sem-loja", "x-ikcous-caderneta": r },
        });
      },
    };
  };
  for (const valor of ["miss", "hit"]) {
    const f = com(valor);
    const r = await sondarCadernetaDoDeployment(URL_DPL, f);
    assertEquals(r.estado, "no-ar", valor);
    assertStringIncludes(r.detalhe, `x-ikcous-caderneta: ${valor}`);
    assertEquals(f.pedidos.length, 1);
  }
  const erro = com("erro");
  const fora = await sondarCadernetaDoDeployment(URL_DPL, erro);
  assertEquals(fora.estado, "fora");
  assertStringIncludes(fora.detalhe, "x-ikcous-caderneta: erro");
  assertEquals(erro.pedidos.length, 2);
  // o pedido: GET "/" do endereço próprio, como a 1a abertura, sem seguir redirecionamento
  const p = erro.pedidos[0];
  assert(p.url.startsWith(`https://${URL_DPL}/?t=`), p.url);
  assertEquals(p.init.redirect, "manual");
  assert(p.init.signal instanceof AbortSignal);
  assert(!p.init.method || p.init.method === "GET");
  assertEquals(
    (await sondarCadernetaDoDeployment(URL_DPL, com("erro", "miss"))).estado,
    "no-ar",
  );
  for (const [nome, respostas] of [
    ["rede", [new TypeError("fetch failed")]],
    ["erro e depois rede", ["erro", new TypeError("fetch failed")]],
    ["sem porteiro", [new Response("x")]],
    ["ausente", ["ausente"]],
    ["reserva", ["reserva"]],
  ]) {
    const r = await sondarCadernetaDoDeployment(URL_DPL, com(...respostas));
    assertEquals(r.estado, "nao-rodou", nome);
  }
  for (const url of [null, "", "loja.com.br", "https://cand.vercel.app"]) {
    const f = com("erro");
    const r = await sondarCadernetaDoDeployment(url, f);
    assertEquals(r.estado, "nao-rodou", String(url));
    assertEquals(f.pedidos.length, 0);
  }
});

// ---- Entrada de loja em preparo (decisão do sócio de 02/12/2026, tarefa 1, item b)
// A loja nova nasce na caderneta ADORMECIDA (INSERT + frota_mudar_estado na mesma transação) e o portão
// não pode travar por ela em nenhuma das janelas: SEM canal (o PR do cadastro ainda não juntou), COM canal
// (cadastrada, backend ainda sem migration nem function) e depois de ativa o portão volta a exigir tudo.

/**
 * A release com a loja NOVA (e o endereço dela) em um destes pontos da entrada:
 *   estado "adormecida" | "ativa"; comCanal: já está em canais-de-backend.json; backend:
 *   "lanca" (qualquer leitura do backend dela derruba o teste: prova que ninguém a lê),
 *   "atrasado" (ledger e functions de uma loja recém-montada) ou "pronto" (as respostas da IKCOUS).
 */
function releaseComLojaEmPreparo({
  estado = "adormecida",
  comCanal = true,
  backend = "lanca",
} = {}) {
  // "sem-ficha": o endereço foi reservado ANTES da linha na caderneta (a janela 1 do desenho antigo).
  const parados =
    estado === "ativa"
      ? new Map()
      : new Map([
          [
            DOM_DORMINDO,
            estado === "sem-ficha"
              ? {
                  status: 503,
                  headers: {
                    "x-ikcous-porteiro": "sem-loja",
                    "x-ikcous-caderneta": "miss",
                  },
                  shaServido: SHA,
                }
              : {
                  status: 503,
                  headers: cabecalhosForaDoAr(estado, NOVA),
                  shaServido: SHA,
                },
          ],
        ]);
  const montado = releaseComSondasReais({
    aliasesAntes: [DOM_IKCOUS, DOM_SAVY, DOM_DORMINDO],
    aliasesDepois: [DOM_IKCOUS, DOM_SAVY, DOM_DORMINDO],
    foraDoAr: parados,
    lojasExtras: [
      [
        DOM_DORMINDO,
        { ref: NOVA, titulo: "Loja Dormindo", canonico: DOM_DORMINDO },
      ],
    ],
  });
  const { d } = montado;
  d.politica = {
    ...d.politica,
    lojasQueNuncaDormem: [{ ref: CAF }, { ref: SAVY }],
  };
  if (comCanal)
    d.canais = {
      ...d.canais,
      canais: {
        ...d.canais.canais,
        [NOVA]:
          backend === "pronto"
            ? { ...d.canais.canais[CAF], nome: "Loja Dormindo" }
            : {
                nome: "Loja Dormindo",
                migrations: "dormindo",
                functions: "dormindo",
                projetosNoMesmoBanco: [],
                functionsPublicaveis: ["criar-pagamento"],
              },
      },
    };
  const lidas = [];
  const respostaDaNova = {
    lanca: {
      migrationList: async () => {
        throw new Error(
          "PROVA: o portão leu o ledger de uma loja que não está ativa",
        );
      },
      listarFuncoes: async () => {
        throw new Error(
          "PROVA: o portão listou as functions de uma loja que não está ativa",
        );
      },
      baixarFuncao: async () => {
        throw new Error(
          "PROVA: o portão baixou function de uma loja que não está ativa",
        );
      },
    },
    atrasado: {
      migrationList: async () => tabelaDoLedger(["20261190000000"]),
      listarFuncoes: async () => [],
      baixarFuncao: async () => [],
    },
  };
  for (const nome of ["migrationList", "listarFuncoes", "baixarFuncao"]) {
    const original = d[nome];
    d[nome] = (ref, ...resto) => {
      if (ref !== NOVA) return original(ref, ...resto);
      lidas.push(`${nome}:${ref}`);
      // "pronto": a loja nova tem o backend em dia, igual ao da IKCOUS.
      return backend === "pronto"
        ? original(CAF, ...resto)
        : respostaDaNova[backend][nome](ref, ...resto);
    };
  }
  return { ...montado, lidas };
}

for (const comCanal of [false, true]) {
  Deno.test(`entrada em preparo: loja ADORMECIDA ${comCanal ? "COM" : "SEM"} canal de backend não trava o portão, é "vista" e ninguém lê o backend dela`, async () => {
    const { d, chamadas, conferencias, lidas } = releaseComLojaEmPreparo({
      estado: "adormecida",
      comCanal,
      backend: "lanca",
    });
    const r = await executar(d, true);
    assertEquals(r.codigo, 0, r.relatorio);
    assertEquals(r.bloqueios, []);
    assertEquals(chamadas.promover, [DPL], "a release foi promovida");
    assertEquals(
      conferencias.map((c) => c.ok),
      [true, true],
      "a conferência da frota passou antes e depois do promote",
    );
    assertEquals(lidas, [], "nenhuma leitura de backend da loja em preparo");
    assert(!r.relatorio.includes("não foi sondada"), r.relatorio);
    assert(!r.relatorio.includes("sem canal de backend"), r.relatorio);
    assertEquals(r.lojasForaDoAr, [
      { ref: NOVA, estado: "adormecida", dominios: [DOM_DORMINDO] },
    ]);
    assertStringIncludes(
      r.relatorio,
      `| ${comCanal ? "Loja Dormindo" : "(sem canal)"} | ${NOVA} | adormecida | ${DOM_DORMINDO} |`,
    );
  });
}

Deno.test("entrada em preparo: a MESMA loja, depois de ATIVA e com backend atrasado, TRAVA o portão (o portão não afrouxou) e nada é promovido", async () => {
  const { d, chamadas, lidas } = releaseComLojaEmPreparo({
    estado: "ativa",
    comCanal: true,
    backend: "atrasado",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assert(lidas.length > 0, "agora a prontidão lê o backend da loja");
  assert(
    r.bloqueios.some(
      (b) =>
        String(b.alvo).includes(NOVA) &&
        b.origem === "prontidao" &&
        b.motivo.includes("ledger sem"),
    ),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("entrada em preparo: loja ATIVA sem canal TRAVA o portão (janela 3 do desenho antigo, que a ordem nova evita) e nada é promovido", async () => {
  const { d, chamadas } = releaseComLojaEmPreparo({
    estado: "ativa",
    comCanal: false,
    backend: "lanca",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assert(
    r.bloqueios.some(
      (b) =>
        String(b.alvo).includes(NOVA) &&
        b.motivo.includes("sem canal de backend"),
    ),
    JSON.stringify(r.bloqueios),
  );
});

Deno.test("entrada em preparo: a mesma loja ATIVA com backend em dia passa (o portão só exige prova, não barra loja nova)", async () => {
  const { d, chamadas, conferencias } = releaseComLojaEmPreparo({
    estado: "ativa",
    comCanal: true,
    backend: "pronto",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 0, r.relatorio);
  assertEquals(chamadas.promover, [DPL]);
  assertEquals(
    conferencias.map((c) => c.ok),
    [true, true],
  );
  assertEquals(r.lojasForaDoAr, []);
});

Deno.test("entrada em preparo: o endereço reservado ANTES da linha na caderneta TRAVA o portão (por isso a caderneta vem primeiro, e o passo `endereco` só depois dela)", async () => {
  const { d, chamadas } = releaseComLojaEmPreparo({
    estado: "sem-ficha",
    comCanal: false,
    backend: "lanca",
  });
  const r = await executar(d, true);
  assertEquals(r.codigo, 1, r.relatorio);
  assertEquals(chamadas.promover, []);
  assert(
    r.bloqueios.some(
      (b) =>
        b.motivo.includes(DOM_DORMINDO) &&
        b.motivo.includes("não é loja legível"),
    ),
    JSON.stringify(r.bloqueios),
  );
  assert(
    r.bloqueios.some(
      (b) =>
        b.motivo.includes("ESTADO_INESPERADO") &&
        b.motivo.includes("endereço sem ficha de loja"),
    ),
    JSON.stringify(r.bloqueios),
  );
});

// ---- caça de mutantes 3 (02/12): o código de saída com INCERTO e loja que acordou na publicação (P20)

Deno.test("P20 pós-promote: loja que ACORDOU na publicação E endereço sem resposta (INCERTO) ao mesmo tempo = código 1; o INCERTO não esconde a loja", async () => {
  const { d, chamadas } = releaseComLojaParada({
    acordaDepoisDoPromote: true,
    shaAntesDoPromote: BASE,
    comEnderecoExtra: true,
    responder: tropeca(DOM_SAVY_EXTRA, {
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  });
  const r = await executar(d, true);
  assertEquals(chamadas.promover, [DPL]);
  // as duas coisas aconteceram: o relatório traz o INCERTO e a prioridade alta
  assertStringIncludes(r.relatorio, "**INCERTO.**");
  assertStringIncludes(r.relatorio, DOM_SAVY_EXTRA);
  assertStringIncludes(r.relatorio, "PRIORIDADE ALTA");
  // e o código é o do bloqueio (1), não o do "publicado, só incerto" (3)
  assertEquals(r.codigo, 1, r.relatorio);
  const bloqueio = r.bloqueios.find((b) => b.alvo.includes(NOVA));
  assert(bloqueio, JSON.stringify(r.bloqueios));
  assertStringIncludes(bloqueio.motivo, "acordou durante a publicação");
  // o controle do mesmo cenário SEM a loja acordada: só INCERTO, código 3 (a troca de ordem não vira tudo 1)
  const so = releaseComLojaParada({
    comEnderecoExtra: true,
    responder: tropeca(DOM_SAVY_EXTRA, {
      vezes: Number.POSITIVE_INFINITY,
      fase: "depois",
    }),
  });
  const rSo = await executar(so.d, true);
  assertEquals(rSo.codigo, 3, rSo.relatorio);
  assertEquals(rSo.bloqueios, []);
});
