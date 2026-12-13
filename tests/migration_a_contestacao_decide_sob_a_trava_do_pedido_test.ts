// @ts-nocheck
// A CONTESTAÇÃO DECIDE SOB A TRAVA DO PEDIDO — prova offline do par
// 20261196000000 + rollback (Lote A, 04/10/2026). O COMPORTAMENTO (trava do
// pedido com duas conexões, estimativa que só reserva, multicaso, corrida do
// mesmo CBK, refund regular sem recorte) é provado contra Postgres efêmero:
// tests/banco/contestacao-viva.cjs. Aqui fica o que se prova lendo o texto,
// no `npm run test:unit`.
import { createRequire } from "node:module";
import { fromFileUrl } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const NOME = "20261196000000_a_contestacao_decide_sob_a_trava_do_pedido.sql";
const lerArquivo = (rel) =>
  Deno.readTextFileSync(`${DIR}../${rel}`).replace(/\r\n/g, "\n");
const migration = lerArquivo(`supabase/migrations/${NOME}`);
const rollback = lerArquivo(`supabase/migrations/rollback-manual-${NOME}`);
const workflow = lerArquivo(".github/workflows/rpc-ci.yml");
const semComentarios = (s) =>
  s
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
/** O texto FORA dos corpos de função ($fn$ ... $fn$), do preflight e dos
 * literais de texto (os COMMENT ON citam "FOR UPDATE" em prosa). */
const nivelSuperior = (s) =>
  semComentarios(s)
    .replace(/\$fn\$[\s\S]*?\$fn\$/g, "")
    .replace(/\$preflight_20261196\$[\s\S]*?\$preflight_20261196\$/g, "")
    .replace(/'(?:[^']|'')*'/g, "''");
const corpos = (s) =>
  [...s.matchAll(/\$fn\$([\s\S]*?)\$fn\$/g)].map((m) => m[1]);

Deno.test("20261196: avaliarFase0 não recusa o par; nenhum dos dois abre ou fecha transação de nível superior", () => {
  const res = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
  assertEquals(detectarTransacaoExplicita(removerRuido(migration)).achados, []);
  assertEquals(detectarTransacaoExplicita(removerRuido(rollback)).achados, []);
});

Deno.test("20261196: o preflight é o PRIMEIRO comando, recusa com RAISE EXCEPTION e exige a 20261192000000", () => {
  const codigo = semComentarios(migration);
  const primeiro = codigo.search(
    /\b(DO|CREATE|ALTER|REVOKE|GRANT|COMMENT|DROP|INSERT|UPDATE|DELETE)\b/,
  );
  assertEquals(
    codigo.slice(primeiro, primeiro + "DO $preflight_20261196$".length),
    "DO $preflight_20261196$",
  );
  const bloco = migration.slice(
    migration.indexOf("DO $preflight_20261196$"),
    migration.indexOf("END $preflight_20261196$;"),
  );
  assert(!/RAISE\s+(NOTICE|WARNING|INFO|LOG|DEBUG)/i.test(bloco));
  assertStringIncludes(
    bloco,
    "B1_BASELINE_DIVERGENT: public.order_refunds.mp_chargeback_id ausente",
  );
  assertStringIncludes(
    bloco,
    "B1_BASELINE_DIVERGENT: public.uq_order_refunds_pedido_contestacao ausente",
  );
  assertStringIncludes(
    bloco,
    "'CREATE UNIQUE INDEX uq_order_refunds_pedido_contestacao ON public.order_refunds USING btree (order_id, mp_chargeback_id) WHERE (mp_chargeback_id IS NOT NULL)'",
  );
  // R1 (revisão Opus de 14d77a5b): as colunas da linha incerta, se já
  // existirem, têm de ter a forma desta migration.
  assertStringIncludes(
    bloco,
    "B1_BASELINE_DIVERGENT: public.order_refunds.post_autorizado_em já existe como",
  );
  assertStringIncludes(
    bloco,
    "B1_BASELINE_DIVERGENT: public.order_refunds.criada_sob_autorizacao já existe como",
  );
  assertStringIncludes(
    bloco,
    "B1_BASELINE_DIVERGENT: public.order_refunds.criada_sob_autorizacao já existe com default",
  );
});

Deno.test("20261196: fora das funções, nenhuma escrita de dado; colunas novas nascem NULL; nada apagado além das funções recriadas", () => {
  const topo = nivelSuperior(migration);
  assert(
    !/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(topo),
    "a migration não reescreve linha existente",
  );
  assertStringIncludes(
    topo,
    "ADD COLUMN IF NOT EXISTS mp_chargeback_case_id text;",
  );
  assertStringIncludes(
    topo,
    "ADD COLUMN IF NOT EXISTS mp_chargeback_valor_do_caso numeric(12,2)",
  );
  // Sem default nas colunas novas de order_refunds (sem backfill implícito).
  for (const linha of topo.split("\n").filter((l) => /ADD COLUMN/i.test(l))) {
    assert(!/\bDEFAULT\b/i.test(linha), linha);
  }
  // R1: as duas colunas da linha incerta, NULL em TODA linha — as que já
  // existem e as que nascerem enquanto só a 96 estiver no ar. O DEFAULT true
  // de criada_sob_autorizacao NÃO é desta migration (roteiro de publicação,
  // cenário D1): ele vive na 20261201000000, que só sobe depois das edges
  // novas e do escoamento das antigas.
  assertStringIncludes(
    topo,
    "ADD COLUMN IF NOT EXISTS post_autorizado_em timestamptz;",
  );
  assertStringIncludes(
    topo,
    "ADD COLUMN IF NOT EXISTS criada_sob_autorizacao boolean;",
  );
  const alteracoesDeOrderRefunds = [
    ...topo.matchAll(/ALTER TABLE public\.order_refunds[^;]*;/g),
  ].map((m) => m[0].replace(/\s+/g, " "));
  assertEquals(
    alteracoesDeOrderRefunds.filter((a) => /\bDEFAULT\b/i.test(a)),
    [],
    "em order_refunds, a 96 não põe DEFAULT nenhum",
  );
  // O rollback não mexe em default (a 96 não pôs nenhum) e guarda as colunas
  // (o carimbo é evidência de dinheiro); com a 20261201000000 ainda no ar
  // (DEFAULT true), ele RECUSA: a ordem de desfazer é 201 -> edges -> 96.
  assert(
    !/\bDEFAULT\b/i.test(
      semComentarios(rollback).replace(
        /\$preflight_rollback_20261196\$[\s\S]*?\$preflight_rollback_20261196\$/g,
        "",
      ),
    ),
  );
  assertStringIncludes(
    rollback,
    "B1_BASELINE_DIVERGENT: public.order_refunds.criada_sob_autorizacao ainda tem DEFAULT true — desfaça a 20261201000000 antes",
  );
  // A decisão final: tabela nova, fora do alcance do cliente, nunca apagada.
  assertStringIncludes(
    topo,
    "CREATE TABLE IF NOT EXISTS public.contestacoes_decisao_final (",
  );
  assertStringIncludes(topo, "PRIMARY KEY (order_id, mp_chargeback_id)");
  assertStringIncludes(
    topo,
    "ALTER TABLE public.contestacoes_decisao_final ENABLE ROW LEVEL SECURITY;",
  );
  assertStringIncludes(
    topo,
    "REVOKE ALL ON TABLE public.contestacoes_decisao_final FROM PUBLIC, anon, authenticated;",
  );
  assert(
    !/CREATE\s+POLICY/i.test(topo),
    "sem política: só a função SECURITY DEFINER lê e escreve",
  );
  assert(
    !/DROP\s+TABLE/i.test(semComentarios(rollback)),
    "o rollback não apaga o histórico da decisão final",
  );
  const drops = [...topo.matchAll(/\bDROP\b[^(;]*/gi)].map((m) =>
    m[0].replace(/\s+/g, " ").trim(),
  );
  assertEquals(drops, [
    "DROP FUNCTION IF EXISTS public.registrar_contestacao_no_ledger",
    "DROP FUNCTION IF EXISTS public.registrar_estorno_externo_do_mp",
    "DROP FUNCTION IF EXISTS public.autorizar_post_do_estorno",
  ]);
  assert(
    !/DROP\s+COLUMN/i.test(semComentarios(rollback)),
    "o rollback não apaga coluna",
  );
  assert(
    !/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(semComentarios(rollback)),
  );
});

Deno.test("20261196: as duas funções travam o PEDIDO (FOR UPDATE) antes de decidir, e só a service_role executa", () => {
  const [contestacao, externo] = corpos(migration);
  // ORDEM GLOBAL (04/10/2026): as LINHAS (ORDER BY id) antes do PEDIDO — a
  // ordem da concluir_estorno e da registrar_estorno_manual.
  for (const { corpo, apelido, travaDasLinhas } of [
    {
      corpo: contestacao,
      apelido: "linha_do_sistema",
      travaDasLinhas:
        /FROM public\.order_refunds linha_do_sistema\s+WHERE linha_do_sistema\.order_id = p_order_id[\s\S]*?ORDER BY linha_do_sistema\.id\s+FOR UPDATE OF linha_do_sistema;/,
    },
    {
      corpo: externo,
      apelido: "linha_tocada",
      travaDasLinhas:
        /FROM public\.order_refunds linha_tocada\s+WHERE linha_tocada\.order_id = p_order_id[\s\S]*?ORDER BY linha_tocada\.id\s+FOR UPDATE OF linha_tocada;/,
    },
  ]) {
    const trava = corpo.search(
      /FROM public\.marketplace_orders\s+WHERE id = p_order_id\s+FOR UPDATE;/,
    );
    assert(trava > 0, "trava do pedido");
    const travaLinhas = corpo.search(travaDasLinhas);
    assert(
      travaLinhas > 0 && travaLinhas < trava,
      `${apelido}: linhas travadas ANTES do pedido`,
    );
    const primeiraEscrita = corpo.search(
      /\b(INSERT INTO|UPDATE public\.order_refunds|PERFORM public\.concluir_estorno)\b/,
    );
    assert(primeiraEscrita > trava, "nenhuma escrita antes da trava");
  }
  assertStringIncludes(
    contestacao,
    "AND linha_do_sistema.solicitado_por = 'sistema'",
  );
  assertStringIncludes(
    externo,
    "AND (linha_tocada.solicitado_por = 'sistema' OR linha_tocada.mp_refund_id = p_mp_refund_id)",
  );
  assertStringIncludes(migration, "ORDEM GLOBAL DAS TRAVAS");
  for (const fn of [
    "public.registrar_contestacao_no_ledger(uuid, text, text, text, numeric, numeric, integer)",
    "public.registrar_estorno_externo_do_mp(uuid, text, numeric, text, text)",
    "public.autorizar_post_do_estorno(uuid, numeric)",
  ]) {
    assertStringIncludes(
      migration,
      `REVOKE ALL ON FUNCTION ${fn}\n  FROM PUBLIC, anon, authenticated;`,
    );
    assertStringIncludes(
      migration,
      `GRANT EXECUTE ON FUNCTION ${fn}\n  TO service_role;`,
    );
  }
  assertEquals(
    (
      semComentarios(migration).match(
        /SECURITY DEFINER\s+SET search_path = public/g,
      ) || []
    ).length,
    3,
  );
});

Deno.test("20261196: autorizar_post_do_estorno trava a LINHA e depois o PEDIDO, e só escreve updated_at e o carimbo do POST quando autoriza", () => {
  const autorizar = corpos(migration)[2];
  const linha = autorizar.search(
    /FROM public\.order_refunds\s+WHERE id = p_refund_id\s+FOR UPDATE;/,
  );
  const pedido = autorizar.search(
    /FROM public\.marketplace_orders\s+WHERE id = v_linha\.order_id\s+FOR UPDATE;/,
  );
  assert(linha > 0 && pedido > linha, "linha -> pedido");
  const escritas = [
    ...autorizar.matchAll(/UPDATE public\.order_refunds\s+SET ([^;]*);/g),
  ].map((m) => m[1].replace(/\s+/g, " ").trim());
  // R1: o MESMO UPDATE que renova updated_at carimba post_autorizado_em.
  assertEquals(escritas, [
    "updated_at = now(), post_autorizado_em = now() WHERE id = v_linha.id",
  ]);
  assert(
    autorizar.indexOf("'nao_cabe'") <
      autorizar.search(/UPDATE public\.order_refunds/),
    "nao_cabe volta antes de qualquer escrita",
  );
  assertStringIncludes(
    semComentarios(rollback),
    "DROP FUNCTION public.autorizar_post_do_estorno(uuid, numeric);",
  );
});

Deno.test("rpc-ci: as provas de DINHEIRO ficam num job BLOQUEANTE (sem continue-on-error); só o que não é dinheiro é informacional", () => {
  const inicio = workflow.indexOf("\n  contrato-dinheiro:\n");
  const fimDoBloqueante = workflow.indexOf("\n  provas-informacionais:\n");
  assert(
    inicio > 0 && fimDoBloqueante > inicio,
    "os dois jobs existem, nesta ordem",
  );
  const bloqueante = workflow.slice(inicio, fimDoBloqueante);
  const informacional = workflow.slice(fimDoBloqueante);
  assert(
    !/^\s*continue-on-error:/m.test(bloqueante),
    "o job do dinheiro não pode ser informacional",
  );
  for (const prova of [
    "tests/banco/pagamentos-rpc-viva.cjs",
    "tests/banco/admin-atual-viva.cjs",
    "tests/banco/admin-atual-portas-viva.cjs",
    "tests/banco/admin-atual-devolucao-viva.cjs",
    "tests/banco/admin-atual-rls-viva.cjs",
    "tests/banco/devolucoes-viva.cjs",
    "tests/banco/cartao-online-viva.cjs",
    // 20261370: conta de sistema, legado preservado e rollback do caixa.
    "tests/banco/caixa-conta-da-loja-viva.cjs",
    // 20261380: o aviso de cancelados antigos conta so pendencia real (pedido a pedido, mutantes, rollback e consultas 85a/85b).
    "tests/banco/o-aviso-de-cancelados-antigos-viva.cjs",
    // 20261381: o ex-admin perde o acesso na hora no resto do painel (21 politicas, 10 RPCs; 4 ex-admins, mutantes, rollback e consultas 86a/86b).
    "tests/banco/admin-atual-endurecimento-viva.cjs",
    // 20261382: o resultado mostra tarifa, juro e quebra como despesa (sinal das linhas do grupo financeiro; controle com o corpo anterior, mutantes, rollback e portoes 8e/45a/87a/87b).
    "tests/banco/fin-dre-sinal-viva.cjs",
    // 20261383: so o dono da loja define cargo (dono nomeia e remove, nomeado nao nomeia, ninguem rebaixa o dono, PATCH direto barrado, log, EXECUTE, concorrencia real, mutantes, rollback, consultas 88a/88b).
    "tests/banco/definir-cargo-so-o-dono-viva.cjs",
    // 20261384: o pedido pago pelo app exige conta (visitante sem conta recusado antes de reservar estoque; logado e pagar na entrega como hoje; retry; concorrencia real; mutantes; rollback; consultas 89a/89b).
    "tests/banco/pedido-pelo-app-exige-conta-viva.cjs",
    // 20261385: a busca de produtos do painel acha pelo codigo de barras e pelo codigo da variacao (controle com o corpo anterior, igualdade x parcial, total_count/paginacao, porta de admin, mutantes, rollback e consultas 90a/90b).
    "tests/banco/busca-do-painel-por-codigo-viva.cjs",
    // 20261386: o preco do produto deixa historico (trava de 5 s sem nada pela metade, a janela do salvamento no meio da migration, backfill sem data inventada, 12 caminhos do gatilho, mutantes, ACL/RLS por papel, rollbacks, consultas 91a/91b).
    "tests/banco/o-preco-do-produto-deixa-historico-viva.cjs",
    // 20261387: a busca de pedido pelo numero nao vira busca de telefone (o numero 3884BE acha o pedido e nao o telefone de outra pessoa, o pedido do numero vem primeiro, telefone/nome/rastreio seguem, total_count/paginacao/filtros iguais, mutantes, rollback e consultas 92a/92b).
    "tests/banco/a-busca-de-pedido-pelo-numero-viva.cjs",
    // 20261389000000: a cotacao de frete tem limite por origem (teto e janela, 12 conexoes simultaneas, ACL, limpeza, mutantes, rollback, consultas 95a/95b).
    "tests/banco/o-frete-tem-limite-de-cotacoes-viva.cjs",
    // 20261389100000: o estoque que volta tranca na mesma ordem da compra (40P01 do corpo antigo em 3 cenarios com 2 conexoes, matriz diferencial, mutantes, rollback, consultas 96a/96b).
    "tests/banco/o-estoque-que-volta-tranca-na-mesma-ordem-viva.cjs",
    // 20261390: o lucro estimado do Inicio conta o mes inteiro (igual ao Financeiro; fevereiro, 30 e 31 dias, virada de ano, controle com o corpo anterior, dados que ja existiam, pre-voo, rollback byte a byte, atomicidade, consultas 97a/97b e portoes 8e/17a/30a).
    "tests/banco/o-lucro-do-inicio-conta-o-mes-inteiro-viva.cjs",
    // 20261392000000 e 20261392100000: a lista de clientes nao repete ninguem entre as paginas (desempate pelo id, duas conexoes com planos
    // diferentes, controle com o corpo anterior) e a busca do CRM acha o numero com o +55 (bordas do DDD 55, mutantes); rollback e consultas 101/102.
    "tests/banco/a-lista-de-clientes-nao-repete-ninguem-viva.cjs",
    "tests/banco/a-busca-do-crm-acha-o-numero-com-mais-55-viva.cjs",
    // 20261393000000: o PIX pago no ultimo minuto nao perde o pedido (folga de 10 min do PIX com cobranca na vaga, controle com o corpo anterior,
    // aviso tardio vira pago, SKIP LOCKED, rollback, pre-voo e consultas 103).
    "tests/banco/o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-viva.cjs",
    // 20261393100000: o balcao diz "inativo" para a variacao desligada (controle com o corpo anterior, precedencia, produto apagado, mutantes,
    // rollback, pre-voo, consultas 104 e a resposta lida pelo reducer do balcao).
    "tests/banco/o-balcao-diz-inativo-para-a-variacao-desligada-viva.cjs",
    // 20261394000000: o pedido de visitante na entrega tem freio (teto de 10 unidades, teto de 10 pedidos pendentes por loja sob o advisory lock,
    // p_address_id sem sessao recusado, retentativa nunca recusada, 14 visitantes simultaneos, mutantes, rollback, pre/pos-voo e consultas 106a/106b).
    "tests/banco/o-pedido-de-visitante-na-entrega-tem-freio-viva.cjs",
    // 20261394100000: a lista de recomendacoes do produto tem teto (get_product_recommendations limita p_limit a 50 e trata NULL como 4; ate o teto a lista
    // e' a de sempre; mutantes, rollback, pre/pos-voo e consultas 107a/107b e a 9a).
    "tests/banco/a-lista-de-recomendacoes-do-produto-tem-teto-viva.cjs",
    // 20261394200000: a v23 recusa o pagamento pelo app para todo mundo (anon e logado; pagar na entrega/retirada como antes; retentativa de pedido antigo devolve o mesmo id;
    // mutante, rollback byte a byte, aplicar duas vezes, pre/pos-voo e consultas 111a/111b).
    "tests/banco/a-v23-recusa-o-pagamento-pelo-app-viva.cjs",
    "tests/banco/financeiro-viva.cjs",
    "tests/banco/contestacao-viva.cjs",
    "tests/banco/cancelar-pedido-viva.cjs",
    "tests/banco/ordem-das-travas-composta-viva.cjs",
    "tests/banco/impressao-digital-viva.cjs",
    "tests/banco/invariantes-dinheiro.cjs",
  ]) {
    assertStringIncludes(bloqueante, prova);
    assert(
      !informacional.includes(prova),
      `${prova} não pode ficar no job informacional`,
    );
  }
  assert(/^\s*continue-on-error: true$/m.test(informacional));
  for (const prova of [
    "crm-inicio-viva.cjs",
    "crm-todos-viva.cjs",
    "cpf-da-janela-viva.cjs",
  ]) {
    assertStringIncludes(informacional, prova);
  }
});

Deno.test("rpc-ci: no job do dinheiro TODAS as provas rodam mesmo depois de uma vermelha (!cancelled()), só com as migrations aplicadas, e o job continua reprovando", () => {
  // R2 da revisão Opus de 14d77a5b: a prova que falha primeiro escondia as
  // seguintes. Cada passo de prova tem de levar o `if` abaixo; o passo das
  // migrations tem o id que ele cita; e nenhum continue-on-error (o job
  // reprova se QUALQUER passo reprovar).
  const inicio = workflow.indexOf("\n  contrato-dinheiro:\n");
  const fim = workflow.indexOf("\n  provas-informacionais:\n");
  const bloqueante = workflow.slice(inicio, fim);
  assert(
    !/continue-on-error/.test(
      bloqueante
        .split("\n")
        .filter((l) => !/^\s*#/.test(l))
        .join("\n"),
    ),
  );
  assert(
    /- name: Aplica as migrations do zero\n\s+id: aplica\n\s+run: node tests\/banco\/aplicar-migrations\.cjs/.test(
      bloqueante,
    ),
  );
  const passos = bloqueante.split(/\n {6}- /).slice(1);
  // Prova é QUALQUER passo que roda um script de tests/banco que não seja de
  // apoio — pelo rodar-isolado ou direto (`node tests/banco/x-viva.cjs`). Os
  // scripts de apoio vão por nome; um apoio novo tem de entrar aqui, senão o
  // passo dele conta como prova sem nome na lista (vermelho). Só as linhas
  // que não são comentário: um comentário que cita uma prova não é passo.
  const APOIO = [
    "tests/banco/aplicar-migrations.cjs",
    "tests/banco/provisionar.cjs",
    "tests/banco/rodar-isolado.cjs",
    "tests/banco/efemero.cjs",
    // Gera artefato derivado; suas guardas são cobradas por ci_tipos_efemeros_test.ts.
    "tests/banco/gerar-tipos-efemeros.cjs",
  ];
  const scriptsDeProva = (p) =>
    [
      ...p
        .split("\n")
        .filter((l) => !/^\s*#/.test(l))
        .join("\n")
        .matchAll(/tests\/banco\/[^\s"'`]+\.cjs/g),
    ]
      .map((m) => m[0])
      .filter((s) => !APOIO.includes(s));
  const provas = passos.filter((p) => scriptsDeProva(p).length > 0);
  // A lista é por NOME, não só por número: cada prova de dinheiro aparece
  // exatamente uma vez, e nenhuma prova fica no job sem estar aqui. Na
  // integração das branches, as listas se SOMAM (união dos nomes) e a
  // contagem segue a lista; nenhuma prova pode sumir na soma.
  const PROVAS_DO_DINHEIRO = [
    // Onda 100: permissao e dado de cliente (perfil, favoritos e avaliacao so da propria conta; carrinho so mexe no meu;
    // admin rebaixado recusado no balcao, na configuracao, na grade e no caixa; cupom sem contador negativo; analise por categoria); todas com mutante.
    "tests/banco/o-perfil-completo-so-devolve-a-propria-conta-viva.cjs",
    "tests/banco/os-favoritos-nao-passam-para-outra-conta-viva.cjs",
    // Onda 106-m: UNIQUE por conta/produto recusa duplicata e sustenta o upsert do app.
    "tests/banco/favorito-repetido-na-mesma-conta-e-recusado-no-banco-viva.cjs",
    // Onda 1.5.207 (sem migration): o aviso de cobranca duplicada respeita o ciclo da reserva (7 provas, 2 mutantes).
    "tests/banco/aviso-de-cobranca-duplicada-ciclo-de-reserva.cjs",
    "tests/banco/a-avaliacao-so-nasce-em-nome-da-propria-conta-viva.cjs",
    "tests/banco/avaliacao-nao-nasce-publicada-nem-verificada-viva.cjs",
    "tests/banco/analise-por-categoria-periodo-e-subtotal-zero-viva.cjs",
    "tests/banco/balcao-recusa-admin-rebaixado-viva.cjs",
    "tests/banco/configuracao-recusa-admin-rebaixado-viva.cjs",
    "tests/banco/grade-recusa-admin-rebaixado-viva.cjs",
    // Onda 100-y: onze guardas vivas; cada arquivo tem controle mutante no clone descartavel.
    "tests/banco/itens-do-pedido-so-do-comprador-viva.cjs",
    "tests/banco/endereco-principal-nao-desmarca-outra-conta-viva.cjs",
    "tests/banco/avisos-globais-nao-podem-ser-alterados-viva.cjs",
    "tests/banco/detalhe-do-cliente-so-traz-seus-enderecos-viva.cjs",
    "tests/banco/resposta-de-avaliacao-recusa-rebaixado-viva.cjs",
    "tests/banco/pagamento-sem-conta-ou-repetido-nao-avisa-viva.cjs",
    "tests/banco/ajuste-de-estoque-nulo-nao-apaga-o-saldo-viva.cjs",
    "tests/banco/lista-de-pedidos-filtro-de-pagamento-viva.cjs",
    "tests/banco/financeiro-recancelar-nao-sobrescreve-a-auditoria-viva.cjs",
    "tests/banco/cupom-codigo-repetido-e-recusado-no-banco-viva.cjs",
    "tests/banco/estoque-desconta-so-devolucao-reestocada-viva.cjs",
    "tests/banco/estorno-preserva-data-informada-no-pedido-viva.cjs",
    "tests/banco/devolucao-encerrada-nao-reabre-viva.cjs",
    "tests/banco/lancamento-inativo-nao-grava-viva.cjs",
    "tests/banco/cupom-inativo-e-teto-do-desconto-na-v24-viva.cjs",
    // sem migration: a v23 recusa o cupom vencido e a compra abaixo do minimo do cupom sem efeito; o mesmo cupom valido passa; mutantes no clone.
    "tests/banco/cupom-vencido-e-minimo-na-v23-viva.cjs",
    "tests/banco/caixa-contrapartida-inativa-nao-grava-viva.cjs",
    "tests/banco/perfil-alterar-so-o-nome-nao-apaga-o-whatsapp-viva.cjs",
    // Onda 107-r: o CPF (dado pessoal) so e lido/gravado na propria conta; CPF03 sem linha em profiles; mutantes por MUTANTE_R107R.
    "tests/banco/o-cpf-so-mexe-na-propria-conta-viva.cjs",
    "tests/banco/baixa-concorrente-impede-edicao-do-lancamento-viva.cjs",
    // Onda 102-b: duas guardas vivas; cada arquivo tem controle mutante no clone descartavel.
    "tests/banco/comprador-nao-avanca-o-proprio-pedido-viva.cjs",
    "tests/banco/banner-vencido-nao-aparece-ao-visitante-viva.cjs",
    // Onda 102-c: o balcao recusa desconto negativo (R$110 por R$100) e forma de pagamento fora de cash/pix/card; ambas com mutante e controles positivos.
    "tests/banco/balcao-recusa-desconto-negativo-e-pagamento-invalido-viva.cjs",
    "tests/banco/reordenar-banners-com-id-invalido-nao-apaga-a-ordem-viva.cjs",
    "tests/banco/categoria-slug-repetido-e-recusado-no-banco-viva.cjs",
    // Onda 106-o: a v23 recusa a retirada sem endereco fisico da loja (NULL, vazio, so espacos) sem pedido nem baixa de estoque; controle com endereco; mutante no clone.
    "tests/banco/retirada-sem-endereco-da-loja-e-recusada-na-v23-viva.cjs",
    // Onda 108-a: o "total comprado" (LTV) do cliente e o global so somam pagamento reconhecido de pedido nao cancelado; mutantes por MUTANTE_R108A.
    "tests/banco/o-total-comprado-do-cliente-so-conta-pagamento-reconhecido-viva.cjs",
    // Onda 108-b: crescimento vs 30 dias e contadores paidOnCancelled/deliveredTotal do painel; mutantes por MUTANTE_R108B.
    "tests/banco/o-painel-de-numeros-cresce-e-conta-cancelados-pagos-viva.cjs",
    // Onda 109-a: a pergunta publica so nasce em nome da propria conta (questions_insert_policy); anon e user_id alheio recusados; mutantes por MUTANTE_R109A.
    "tests/banco/a-pergunta-so-nasce-em-nome-da-propria-conta-viva.cjs",
    // Onda 109-b: perfil_publico_avaliacoes/perguntas so devolvem avaliacao publicada e produto publico (NULL quando inativo/apagado), sem user_id; mutantes por MUTANTE_R109B.
    "tests/banco/o-perfil-publico-so-mostra-avaliacao-publicada-e-produto-publico-viva.cjs",
    // Onda 109-c: o selo verified so com pedido pago nao cancelado, na criacao da avaliacao e no UPDATE do pagamento; mutantes por MUTANTE_R109C.
    "tests/banco/o-selo-de-compra-verificada-so-vale-com-pedido-pago-e-vivo-viva.cjs",
    // Onda 110-a: store_config nunca fica sem forma de pagar (gatilho LOJA_SEM_FORMA_DE_PAGAMENTO + CHECKs de valor e duplicata), inclusive pelo painel e no ON CONFLICT; mutantes por MUTANTE_R110A.
    "tests/banco/a-loja-nunca-fica-sem-forma-de-pagamento-viva.cjs",
    // Onda 110-b: o indice unico parcial de gateway_payment_id impede a mesma cobranca em dois pedidos (23505); mutantes por MUTANTE_R110B.
    "tests/banco/a-mesma-cobranca-nao-liga-a-dois-pedidos-viva.cjs",
    // Onda 111-a: as politicas admin de INSERT e DELETE de marketplace_orders: comprador comum nao fabrica pedido pago nem apaga o proprio; mutantes por MUTANTE_R111A.
    "tests/banco/o-comprador-nao-cria-nem-apaga-pedido-direto-no-banco-viva.cjs",
    // Onda 111-b: notificacoes_insert_policy (recado global so admin) e cart_items_update_policy (carrinho alheio so leitura); mutantes por MUTANTE_R111B.
    "tests/banco/aviso-global-so-do-admin-e-carrinho-alheio-so-leitura-viva.cjs",
    // Onda 111-c: usage_limit 0/-1/NULL vale como sem limite em validate, lista, v23 e v24, com contraprova de limite 1; mutantes por MUTANTE_R111C.
    "tests/banco/cupom-com-limite-zero-vale-como-sem-limite-viva.cjs",
    // Onda 111-d: fin__saldos so soma desde o saldo inicial, sobra/quebra do caixa com o tipo certo e gasto em dinheiro sem dupla contagem; mutantes por MUTANTE_R111D.
    "tests/banco/o-saldo-da-conta-e-o-ajuste-do-caixa-batem-viva.cjs",
    // Onda 112-a: get_segmented_push_targets/count: vip, inactive, new, UUID e all alcancam so o publico certo e count = targets; mutantes por MUTANTE_R112A.
    "tests/banco/o-aviso-em-massa-so-chega-ao-segmento-escolhido-viva.cjs",
    // 20261694000000: nivel_do_banco() devolve o maior numero de migration do ledger (NULL sem linha), ACL anon/authenticated, search_path vazio, rollback; mutantes.
    "tests/banco/o-banco-diz-o-seu-nivel-viva.cjs",
    // 20261696000000: v23/v24 recusam p_items nulo, vazio ou que nao e lista (pedido sem item, R$ 0,00 ou so frete); dez chamadas vazias nao gastam as vagas do visitante; mutantes por MUTANTE_R0212.
    "tests/banco/o-pedido-sem-item-e-recusado-viva.cjs",
    // Onda 112-b: v23/v24 exigem a variacao, recusam variacao inativa e produto pausado/arquivado; mutantes por MUTANTE_R112B.
    "tests/banco/a-compra-so-vende-variacao-ativa-de-produto-ativo-viva.cjs",
    // Onda 112-c: a v24 amarra a cotacao de frete ao conteudo do carrinho (1 para 5, A para A+B, menor); a v23 recusa transportadora; mutantes por MUTANTE_R112C.
    "tests/banco/o-frete-cotado-para-um-carrinho-nao-vale-para-outro-viva.cjs",
    // Onda 112-d: is_local_cep (prefixo, faixas, bordas, lixo) e ponta a ponta v23/v24; mutantes por MUTANTE_R112D.
    "tests/banco/o-cep-local-so-vale-para-o-cep-da-loja-viva.cjs",
    // Onda 112-e: get_admin_orders_paged: corte de periodo (bordas), Em Aberto, total_count e paginas; mutantes por MUTANTE_R112E.
    "tests/banco/a-lista-de-pedidos-do-painel-respeita-periodo-e-em-aberto-viva.cjs",
    // Onda 112-e: get_admin_questions_paged conta e lista so as pendentes; mutantes por MUTANTE_R112E.
    "tests/banco/o-sino-de-perguntas-do-painel-conta-so-as-pendentes-viva.cjs",
    // Onda 112-f: registrar_venda_presencial recusa variacao ausente/inativa/de outro produto, produto pausado/arquivado, estoque e quantidade invalidos; mutantes por MUTANTE_R112F.
    "tests/banco/a-venda-de-balcao-so-vende-variacao-valida-e-produto-ativo-viva.cjs",
    // Onda 113-a: cancelar_devolucao e informar_envio_devolucao: posse, status e metodo de retorno; mutantes por MUTANTE_R113A.
    "tests/banco/a-cliente-so-cancela-e-despacha-a-propria-devolucao-no-status-certo-viva.cjs",
    // Onda 113-b: confirmar_retorno_do_produto nao credita estoque de pedido reativado nem de pedido nao enviado e e idempotente; mutantes por MUTANTE_R113B.
    "tests/banco/produto-voltou-so-credita-pedido-cancelado-depois-de-enviado-viva.cjs",
    // Onda 113-c: solicitar_devolucao: teto de 6 fotos, formato do caminho, .. e 200 caracteres; mutantes por MUTANTE_R113C.
    "tests/banco/a-devolucao-so-aceita-fotos-no-formato-e-no-teto-certos-viva.cjs",
    // Onda 114-c: a v24 reserva o estoque por 30 min (expires_at), a varredura nao expira antes e devolve o estoque depois; mutantes por MUTANTE_R114C.
    "tests/banco/a-reserva-do-pedido-online-dura-trinta-minutos-viva.cjs",
    // Onda 114-c: marcar_visitas_da_reconciliacao pareia pedido e cobranca terminal; cobranca nova volta a fila; tamanhos diferentes 22023; mutantes por MUTANTE_R114C.
    "tests/banco/a-reconciliacao-marca-a-cobranca-terminal-certa-viva.cjs",
    // Onda 115-a: pedido__mudar_status: posse (inclui convidado) e origem pending/processing/shipping, pela RPC e pela porta da edge; mutantes por MUTANTE_R115A.
    "tests/banco/o-comprador-so-cancela-o-proprio-pedido-e-so-antes-da-entrega-viva.cjs",
    // Onda 115-a: crm_visao kpis.taxa_devolucao so soma estorno concluido e devolucao concluida com reembolso manual; mutantes por MUTANTE_R119A.
    "tests/banco/a-taxa-de-devolucao-do-crm-so-conta-o-que-voltou-viva.cjs",
    // Onda 115-b: fin_resumo e fin_extrato recusam periodo nulo, invertido ou acima de 400 dias (22023); mutantes por MUTANTE_R119B.
    "tests/banco/o-financeiro-recusa-periodo-invalido-viva.cjs",
    // Onda 117: o gatilho dos logs de frete apaga so o que passou de 30 dias; mutantes por MUTANTE_R122C.
    "tests/banco/a-limpeza-dos-logs-de-frete-guarda-30-dias-viva.cjs",
    // Onda 117: o gatilho do cache de cotacao apaga so o que passou de 2 h; mutantes por MUTANTE_R122C.
    "tests/banco/a-limpeza-do-cache-de-cotacao-so-apaga-o-velho-viva.cjs",
    // Onda 117: CHECK de estoque e segunda trava do balcao; mutantes por MUTANTE_R122C.
    "tests/banco/o-estoque-do-produto-nunca-fica-negativo-viva.cjs",
    // Onda 118: o bucket devolucoes e privado, 5 MB e so JPG/PNG/WEBP; mutantes por MUTANTE_R125C.
    "tests/banco/o-bucket-das-fotos-de-devolucao-so-aceita-imagem-viva.cjs",
    "tests/banco/cancelar-retirada-pronta-viva.cjs",
    "tests/banco/cancelar-pedido-do-painel-confere-a-etapa-viva.cjs",
    // 20261405900000: o custo do cancelamento fica no mês da volta, sem duplicar devoluções.
    "tests/banco/o-custo-do-cancelamento-fica-no-mes-da-volta-viva.cjs",
    // 20261406000000: o pedido guarda o nome antigo da opção após renomear a variação.
    "tests/banco/o-pedido-guarda-o-nome-antigo-da-opcao-viva.cjs",
    // 20261410000000: painel e rastreio por código devolvem os rótulos históricos.
    "tests/banco/rotulo-historico-na-lista-e-no-rastreio-viva.cjs",
    // 20261411000000: unicidade por upper(code), pre-voo, rollback e consultas 167a/167b.
    "tests/banco/o-cupom-nao-repete-o-codigo-em-outra-grafia-viva.cjs",
    // 20261412000000: reembolso integral sai das vendas do CRM.
    "tests/banco/o-crm-ignora-reembolso-integral-viva.cjs",
    // Onda 119: cancelar so abre order_refunds para pago/pago_apos_expirar com paid_at, em pending/processing; mutantes por MUTANTE_R130D.
    "tests/banco/cancelar-pedido-so-abre-estorno-se-pago-viva.cjs",
    // Onda 134: order_refunds, devolucao_itens e devolucao_eventos so se leem pela cliente (REVOKE de escrita + sem policy de escrita); mutantes por MUTANTE_R134D.
    "tests/banco/o-comprador-nao-escreve-no-ledger-de-estorno-viva.cjs",
    // Onda 134: vw_reviews_public so devolve avaliacao publicada e so as colunas esperadas (sem user_id nem status); mutantes por MUTANTE_R134D.
    "tests/banco/a-vitrine-so-mostra-avaliacao-publicada-viva.cjs",
    // Onda 134: public_profiles so tem policy de leitura; nome e foto da vitrine so mudam pelo gatilho de profiles; mutantes por MUTANTE_R134D.
    "tests/banco/o-cliente-nao-escreve-no-perfil-publico-viva.cjs",
    // Onda 132: pedidos_criados e carrinhos do funil, serie_14d, hoje.pedidos/presencial, ticket medio e a esteira do CRM, com numeros calculados fora do SQL; mutantes por MUTANTE_R132C.
    "tests/banco/os-numeros-do-inicio-e-do-funil-do-crm-viva.cjs",
    // Onda 136-c: o prazo legal da devolucao (arrependimento, troca, vicio) conta o dia do calendario de Sao Paulo na solicitacao e na elegibilidade (fronteiras 7/8, 30/31, 15/16 e entrega as 23:50); mutantes por MUTANTE_R136C.
    "tests/banco/o-prazo-da-devolucao-conta-dia-de-sao-paulo-viva.cjs",
    "tests/banco/avanco-status-esperado-viva.cjs",
    "tests/banco/reembolso-manual-reserva-viva.cjs",
    "tests/banco/analise-por-categoria-so-conta-pedido-pago-viva.cjs",
    // get_admin_analytics_v2 (corpo da 20261399995000): o "Ticket medio" e o "Pedidos" do painel (loja vazia = 0, 5 e 6 pedidos que contam, centavos, o que nao conta fica fora; mutantes no clone).
    "tests/banco/o-ticket-medio-e-a-contagem-de-pedidos-do-painel-viva.cjs",
    // 20261300000000: icones de categoria, CHECK, ACL/RLS e rollback sem perda.
    "tests/banco/categorias-icones-viva.cjs",
    // 20261351000000: a forma (path SVG) do icone da categoria, CHECK, ACL/RLS e rollback.
    "tests/banco/forma-do-icone-viva.cjs",
    // 20261252: sessao explicita, chave idempotente, corridas e mutantes do caixa.
    "tests/banco/caixa-intencao-viva.cjs",
    // 20261260000000: o cartao guarda o motivo da recusa (portao 56a/56b decide certo; so o Postgres efemero).
    "tests/banco/motivo-da-recusa-portao-viva.cjs",
    // Provas VIVAS das consultas de conferencia 88, 155, 156 e 163 (antes so o TEXTO delas era testado).
    "tests/banco/so-o-dono-define-cargo-portao-viva.cjs",
    "tests/banco/chaves-de-frete-so-o-servidor-portao-viva.cjs",
    "tests/banco/a-observacao-da-inspecao-so-a-loja-ve-portao-viva.cjs",
    "tests/banco/o-total-comprado-do-cliente-e-o-mesmo-no-crm-portao-viva.cjs",
    // Provas VIVAS das consultas 58, 87, 129b, 144, 151, 157, 158, 159, 160 e 164 (lote 2; antes so o TEXTO delas era testado).
    "tests/banco/o-balcao-registra-so-o-total-conferido-portao-viva.cjs",
    "tests/banco/o-cancelamento-e-o-avanco-conferem-base-vigente-portao-viva.cjs",
    "tests/banco/o-item-que-nao-veio-pode-ser-devolvido-de-novo-portao-viva.cjs",
    "tests/banco/o-banner-tem-imagem-propria-no-computador-portao-viva.cjs",
    "tests/banco/o-resultado-mostra-tarifa-juro-e-quebra-como-despesa-portao-viva.cjs",
    "tests/banco/a-devolucao-integral-nao-perde-o-centavo-do-cupom-portao-viva.cjs",
    // 20261658000000: o portao das consultas 214a/214b (o frete de ida so volta com reembolso).
    "tests/banco/o-frete-de-ida-so-volta-com-reembolso-portao-viva.cjs",
    "tests/banco/cancelar-retirada-pronta-portao-viva.cjs",
    "tests/banco/cancelar-pedido-do-painel-confere-a-etapa-portao-viva.cjs",
    "tests/banco/o-cupom-que-nao-da-desconto-portao-viva.cjs",
    "tests/banco/o-relatorio-de-categorias-sem-produto-portao-viva.cjs",
    // 20261620000000: o portao das consultas 198a/198b (a soma das categorias fecha no centavo).
    "tests/banco/a-soma-das-categorias-fecha-no-centavo-portao-viva.cjs",
    // 20261706000000: o portao das consultas 258a/258b (analise por categoria filtra pedidos antes).
    "tests/banco/analise-por-categoria-filtra-pedidos-antes-portao-viva.cjs",
    // 20261712000000: os numeros do CRM e do painel fecham com a lista (nao_pagos sem o 55, reembolso integral fora do painel e da categoria, 'estornado' fora do pipeline).
    "tests/banco/os-numeros-do-crm-e-do-painel-fecham-com-a-lista-viva.cjs",
    // 20261251: lucro por variante e cobertura do custo do estoque.
    "tests/banco/lucro-do-estoque-viva.cjs",
    // 20261250: faturamento do estoque e compatibilidade dos portões ancestrais.
    "tests/banco/faturamento-potencial-viva.cjs",
    "tests/banco/devolucoes-viva.cjs",
    // solicitar_devolucao (pedido/item de outra conta, nao entregue) e create_marketplace_order_v24 direto (cupom vencido, abaixo do minimo): recusam sem efeito; mutantes no clone.
    "tests/banco/solicitar-devolucao-e-cupom-recusas-viva.cjs",
    // 20261698: a devolucao inteira devolve o que foi pago (fecha o centavo do cupom, parcial e em partes, corrida, mutantes, rollback, fichas 250a/250b).
    "tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-viva.cjs",
    "tests/banco/carrinho-nao-insere-no-carrinho-de-outra-conta-viva.cjs",
    "tests/banco/carrinho-sincronizar-so-mexe-no-meu-viva.cjs",
    "tests/banco/devolver-cupom-nao-deixa-contador-negativo-viva.cjs",
    "tests/banco/caixa-abrir-recusa-quem-nao-e-admin-atual-viva.cjs",
    "tests/banco/cartao-online-viva.cjs",
    // 20261330000000: contato do mototaxi privado, ACL/RLS e rollback sem perda.
    "tests/banco/mototaxi-viva.cjs",
    "tests/banco/ex-admin-demais-tabelas-viva.cjs",
    // 20261340000000: as politicas de perfil, endereco, carrinho, push, notificacao, analytics e credenciais de frete exigem o admin de agora (papeis reais, controle, sem recursao, rollback, consultas 64a/64b).
    "tests/banco/admin-atual-perfis-viva.cjs",
    // 20261341000000 e 20261342000000: o codigo do convidado trava a linha na tentativa (corridas reais, controle) e o rastreio nao devolve a nota do pedido (rollback, pre-voo, consultas 65a/65b e 66a/66b).
    "tests/banco/rastreio-do-convidado-viva.cjs",
    // 20261347000000: o codigo de barras nao repete entre produto e variacao (gatilhos, corrida real com 2 conexoes, duplicata antiga, pre-voo e rollback sem tocar dado).
    "tests/banco/codigo-de-barras-entre-tabelas-viva.cjs",
    // 20261310000000: o estilo do card de frete preserva a escolha no upsert e na view; comportamento, rollback e mutantes.
    "tests/banco/estilo-card-frete-viva.cjs",
    // 20261370: conta de sistema, legado preservado e rollback do caixa.
    "tests/banco/caixa-conta-da-loja-viva.cjs",
    // 20261382: o resultado mostra tarifa, juro e quebra como despesa (sinal das linhas do grupo financeiro; controle com o corpo anterior, mutantes, rollback e portoes 8e/45a/87a/87b).
    "tests/banco/fin-dre-sinal-viva.cjs",
    // 20261385: a busca de produtos do painel acha pelo codigo de barras e pelo codigo da variacao (controle com o corpo anterior, igualdade x parcial, total_count/paginacao, porta de admin, mutantes, rollback e consultas 90a/90b).
    "tests/banco/busca-do-painel-por-codigo-viva.cjs",
    // 20261386: o preco do produto deixa historico (trava de 5 s sem nada pela metade, a janela do salvamento no meio da migration, backfill sem data inventada, 12 caminhos do gatilho, mutantes, ACL/RLS por papel, rollbacks, consultas 91a/91b).
    "tests/banco/o-preco-do-produto-deixa-historico-viva.cjs",
    // 20261387: a busca de pedido pelo numero nao vira busca de telefone (o numero 3884BE acha o pedido e nao o telefone de outra pessoa, o pedido do numero vem primeiro, telefone/nome/rastreio seguem, total_count/paginacao/filtros iguais, mutantes, rollback e consultas 92a/92b).
    "tests/banco/a-busca-de-pedido-pelo-numero-viva.cjs",
    // 20261389000000: a cotacao de frete tem limite por origem (teto e janela, 12 conexoes simultaneas, ACL, limpeza, mutantes, rollback, consultas 95a/95b).
    "tests/banco/o-frete-tem-limite-de-cotacoes-viva.cjs",
    // 20261389100000: o estoque que volta tranca na mesma ordem da compra (40P01 do corpo antigo em 3 cenarios com 2 conexoes, matriz diferencial, mutantes, rollback, consultas 96a/96b).
    "tests/banco/o-estoque-que-volta-tranca-na-mesma-ordem-viva.cjs",
    // 20261390: o lucro estimado do Inicio conta o mes inteiro (igual ao Financeiro; fevereiro, 30 e 31 dias, virada de ano, controle com o corpo anterior, dados que ja existiam, pre-voo, rollback byte a byte, atomicidade, consultas 97a/97b e portoes 8e/17a/30a).
    "tests/banco/o-lucro-do-inicio-conta-o-mes-inteiro-viva.cjs",
    // Lote 199: teto da foto/pergunta e extrato do balcao fiel ao app (a prova da analise sem escrita pela API fica no ramo
    // fix-199-abuso-do-banco ate o dono aprovar a migration).
    "tests/banco/a-foto-da-devolucao-e-a-pergunta-tem-teto-viva.cjs",
    "tests/banco/o-financeiro-descreve-a-venda-do-balcao-viva.cjs",
    // Lote 204: a lista de clientes nao repete ninguem entre as paginas e a busca do CRM acha o numero com o +55.
    "tests/banco/a-lista-de-clientes-nao-repete-ninguem-viva.cjs",
    "tests/banco/a-busca-do-crm-acha-o-numero-com-mais-55-viva.cjs",
    "tests/banco/o-pix-pago-no-ultimo-minuto-nao-perde-o-pedido-viva.cjs",
    "tests/banco/o-balcao-diz-inativo-para-a-variacao-desligada-viva.cjs",
    // 20261394000000: o pedido de visitante na entrega tem freio (teto de 10 unidades, teto de 10 pedidos pendentes por loja sob o advisory lock,
    // p_address_id sem sessao recusado, retentativa nunca recusada, 14 visitantes simultaneos, mutantes, rollback, pre/pos-voo e consultas 106a/106b).
    "tests/banco/o-pedido-de-visitante-na-entrega-tem-freio-viva.cjs",
    // 20261394100000: a lista de recomendacoes do produto tem teto (get_product_recommendations limita p_limit a 50 e trata NULL como 4; ate o teto a lista
    // e' a de sempre; mutantes, rollback, pre/pos-voo e consultas 107a/107b e a 9a).
    "tests/banco/a-lista-de-recomendacoes-do-produto-tem-teto-viva.cjs",
    // Lote 231 (20261395000000, 20261395100000, 20261395200000): a busca de devolucao acha o numero do pedido; a grade antiga nao ressuscita variacao
    // excluida; a conclusao da devolucao tranca o estoque na mesma ordem da compra (cada uma com mutantes, rollback, pre/pos-voo e as consultas 108 a 110).
    "tests/banco/a-busca-de-devolucao-acha-o-numero-do-pedido-viva.cjs",
    "tests/banco/a-grade-antiga-nao-ressuscita-variacao-excluida-viva.cjs",
    "tests/banco/a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-viva.cjs",
    // 20261394200000: a v23 recusa o pagamento pelo app para todo mundo (anon e logado; pagar na entrega/retirada como antes; retentativa de pedido antigo devolve o mesmo id;
    // mutante, rollback byte a byte, aplicar duas vezes, pre/pos-voo e consultas 111a/111b).
    "tests/banco/a-v23-recusa-o-pagamento-pelo-app-viva.cjs",
    // 20261399000000: as visitas da loja contam pelo porteiro (tabela selada; contar_entrada e' a unica porta nova do visitante: so anon e service_role, canal fora da lista = 22023,
    // dia de Sao Paulo, teto de 50000 sem escrever nem travar a linha, lock_timeout, commit assincrono; crm_visitas so do admin atual, previa fora, no_teto; 50001 chamadas reais,
    // corrida de duas conexoes, mutantes, rollback comum e destrutivo, pre/pos-voo e consultas 117a/117b).
    "tests/banco/as-visitas-da-loja-viva.cjs",
    // 20261398000000: o Inicio compara o mes anterior ate a mesma hora (o ultimo dia dos mesmos dias do mes anterior corta na hora de agora; dia 1, 15, 28 a 31,
    // fevereiro de 28 e 29 dias, virada de ano, hora exata, corte em UTC; oraculo em JS e 12 mutantes, controle com o corpo anterior, rollback, pre/pos-voo, leitor concorrente e consultas 116a/116b).
    "tests/banco/o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-viva.cjs",
    // 20261397000000: o desconto do cupom de porcentagem e' arredondado ao centavo ANTES de subtrair (v23, v24 e validate_coupon_secure_v2; contas, controle, mutantes,
    // dado antigo intacto, rollback byte a byte, aplicar duas vezes, pre/pos-voo e consultas 115a/115b).
    "tests/banco/o-desconto-do-cupom-e-arredondado-ao-centavo-viva.cjs",
    // 20261405800000: o cupom que nao da desconto nao vale (a RPC recusa desconto zerado pelo arredondamento).
    "tests/banco/o-cupom-que-nao-da-desconto-nao-vale-viva.cjs",
    // sem migration: o frete que o pedido grava segue a regra viva da loja (limite de frete gratis, por produto, nacional e cotacao velha recusada; 58 cenarios e 2 controles).
    "tests/banco/o-frete-do-pedido-segue-a-regra-da-loja-viva.cjs",
    "tests/banco/cotacao-de-frete-de-outra-origem-ou-velha-nao-vira-preco-viva.cjs",
    // 20261396000000: cada conta tem no maximo 10 aparelhos com aviso ligado (gatilho BEFORE INSERT em push_subscriptions; o re-registro do mesmo aparelho por upsert nao conta;
    // duas conexoes reais, mutantes, rollback, pre/pos-voo e consultas 112a/112b).
    "tests/banco/cada-conta-tem-no-maximo-10-aparelhos-viva.cjs",
    // 20261396100000: a pergunta do produto nasce com a data de agora (gatilho BEFORE INSERT em questions troca created_at por now() para cliente que nao e' administrador;
    // admin, service_role e sessao direta gravam como vierem; mutantes, rollback, pre/pos-voo e consultas 113a/113b).
    "tests/banco/a-pergunta-nasce-com-a-data-de-agora-viva.cjs",
    // 20261396200000: o texto da avaliacao tem teto no banco (CHECK de 1000 caracteres NOT VALID em reviews; 1001 recusado para todos; a migration se recusa se ja
    // houver avaliacao acima do teto (o CHECK travaria o pagamento do pedido); mutantes, rollback, pre/pos-voo e consultas 114a/114b).
    "tests/banco/o-texto-da-avaliacao-tem-teto-no-banco-viva.cjs",
    // 20261399100000: o nome do perfil (e o WhatsApp) tem teto no banco (tres CHECKs NOT VALID: nome ate 120 em profiles e em public_profiles, WhatsApp ate 20; 121 e 2 milhoes
    // recusados para todos e a vitrine nunca devolve nome acima de 120; a migration se recusa se ja houver perfil acima do teto (o CHECK travaria foto, CPF e cargo da conta);
    // mutantes, rollback byte a byte, pre/pos-voo, atomicidade e lock_timeout nas duas tabelas).
    "tests/banco/o-nome-do-perfil-tem-teto-no-banco-viva.cjs",
    // 20261399200000: a busca de produtos do painel e do balcao acha por palavras (todas as palavras, qualquer ordem, nome/codigo/SKU/nome e valor das variacoes ativas; codigo de barras por
    // igualdade; % _ e barra valem como letras; controle com o corpo da 385; mutantes, rollback byte a byte, pre/pos-voo, atomicidade e consultas 119a/119b).
    "tests/banco/a-busca-do-painel-acha-por-palavras-viva.cjs",
    // 20261399300000: o estorno em andamento nao e conta vencida (painel_inicio.contas_vencidas e fin_resumo.a_pagar.vencido; a conta lancada segue; a_pagar_7d nao muda; controle com os corpos
    // anteriores, mutantes, rollback byte a byte, pre/pos-voo, atomicidade e consultas 119a/119b).
    "tests/banco/o-estorno-em-andamento-nao-e-conta-vencida-viva.cjs",
    // 20261399400000: a cliente e avisada quando a loja responde a avaliacao dela (as duas sobrecargas de reply_review_atomic criam o aviso no sino; um por avaliacao; a falha do aviso nunca perde a resposta;
    // a linha do log de push continua; controle com o corpo anterior, corrida real, mutantes, rollback byte a byte, pre/pos-voo e consultas 120a/120b).
    "tests/banco/a-cliente-e-avisada-quando-a-loja-responde-a-avaliacao-viva.cjs",
    // 20261399500000: as estrelas do produto aparecem na vitrine (gatilho em reviews recalcula produtos.rating e review_count so das publicadas; pendente nao conta; a falha da nota nunca
    // perde a avaliacao; corrida real de duas avaliacoes, trocas cruzadas, compra segurando o produto, o pagamento nunca e a vitima do deadlock; mutantes, rollback, pre/pos-voo e consultas 121a/121b).
    "tests/banco/as-estrelas-do-produto-aparecem-na-vitrine-viva.cjs",
    // 20261399600000: o resultado credita o custo da devolucao de venda de outro mes (fin_dre deixa de cortar o CMV em zero; CMV negativo = credito de custo; a linha do CMV aparece quando nao e zero;
    // controle com o corpo da 382 na mesma fixture, soma dos meses fecha com o periodo, mutantes, rollback byte a byte, pre/pos-voo e consultas 122a/122b).
    "tests/banco/o-resultado-credita-o-custo-da-devolucao-de-outro-mes-viva.cjs",
    // 20261399700000: o painel de avaliacoes filtra o que esta em moderacao (get_admin_reviews_paged troca de 4 para 5 argumentos: p_status 'pendente' filtra a lista e o total_count; DROP da assinatura
    // antiga sem sobrecarga ambigua; ACL, dono e atributos iguais aos de antes; controle com o corpo da 381 na mesma fixture, mutantes, rollback byte a byte, pre/pos-voo e consultas 123a/123b).
    "tests/banco/o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-viva.cjs",
    // 20261399800000: as recomendacoes do produto contam o estoque das variacoes (get_product_recommendations julga o estoque pela soma das variacoes ativas, a regra da vitrine; o esgotado com grade
    // nao ocupa vaga e quem tem saldo so na grade entra; controle com o corpo da 20261394100000 na mesma fixture, mutantes, rollback byte a byte, pre/pos-voo e consultas 124a/124b).
    "tests/banco/as-recomendacoes-do-produto-contam-o-estoque-das-variacoes-viva.cjs",
    // 20261399900000: a busca de Pedidos acha o telefone colado com o +55 (get_admin_orders_paged corta o 55 dos digitos da busca com 12 ou 13 digitos que comecam por 55; DDD 55 com 11 digitos nao perde o 55;
    // controle com o corpo da 20261387000000 na mesma fixture, mutantes, rollback byte a byte, pre-voo e consultas 125a/125b).
    "tests/banco/a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-viva.cjs",
    // 20261399910000: a busca de Devolucoes ignora o acento (admin_devolucoes_listar compara protocolo e nome do cliente com f_unaccent nos dois lados; controle com o corpo da 20261395000000 na mesma fixture,
    // mutantes, rollback byte a byte, pre/pos-voo e consultas 126a/126b).
    "tests/banco/a-busca-de-devolucao-ignora-o-acento-viva.cjs",
    // 20261399920000: o sino do pedido vencido fala do vencimento (notifica_cliente_de_mudanca_de_status avisa "Prazo do pagamento terminou" no cancelamento com payment_status expirado, que a varredura grava junto;
    // controle com o corpo da 20261233000000 na mesma fixture, a varredura real, mutantes, dado existente intacto, rollback byte a byte, pre/pos-voo e consultas 127a/127b).
    "tests/banco/o-sino-do-pedido-vencido-fala-do-vencimento-viva.cjs",
    // 20261399930000: o caixa e a conta recusam NaN, infinito e acima do teto antes de escrever (controle com o corpo anterior, mutantes por MUTANTE_R150E, rollback e consultas 128a/128b).
    "tests/banco/o-caixa-e-a-conta-recusam-nan-viva.cjs",
    // 20261399970000: o ranking de lucro desconta a devolucao e o estorno (get_admin_analytics_v2: topProducts e o lucro do grafico diario; controle com o corpo da 251 na mesma fixture, JSON inteiro igual sem devolucao,
    // cupom, mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 135a/135b).
    "tests/banco/o-ranking-de-lucro-desconta-a-devolucao-viva.cjs",
    // 20261399980000: as listas de Produtos, Pedidos e Cancelados do painel nao repetem nem escondem ninguem entre as paginas (desempate pelo id; controle com os corpos anteriores, mutantes,
    // rollback byte a byte, conexao sem BEGIN, pre/pos-voo, admin e consultas 140a/140b).
    "tests/banco/as-listas-do-painel-nao-repetem-ninguem-viva.cjs",
    // 20261399985000: o grafico do Financeiro soma so as contas ativas (fin_resumo ganha serie[].variacao_saldo; controle com o corpo anterior, saldo de cada dia = fin__saldos, mutantes,
    // rollback byte a byte, conexao sem BEGIN, pre/pos-voo, admin e consultas 141a/141b).
    "tests/banco/o-grafico-do-financeiro-soma-so-as-contas-ativas-viva.cjs",
    // 20261399990000: o CRM nao duplica o comprador quando o WhatsApp vem com e sem o 55 (crm__vendas: chave e fusao pelo numero sem o 55; controle com o corpo da 20261178000000 na mesma fixture, bordas,
    // mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 142a/142b).
    "tests/banco/o-crm-nao-duplica-o-comprador-com-e-sem-55-viva.cjs",
    // 20261399994000: o item que a lojista marcou "Nao veio" fica com a cliente no ranking de lucro (get_admin_analytics_v2: topProducts e o lucro do grafico diario; controle com o corpo da 3997 na mesma fixture,
    // JSON inteiro igual sem item "Nao veio", 10 mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 146a/146b).
    "tests/banco/o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-viva.cjs",
    // 20261399995000: o lucro do ranking casa com o Financeiro, pedido a pedido (get_admin_analytics_v2: topProducts e o lucro do grafico diario; cada cenario contra fin_dre, os 6 casos do dono de produto,
    // controle com o corpo da 3994, JSON inteiro igual sem devolucao nem estorno, 19 mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 147a/147b).
    "tests/banco/o-lucro-do-ranking-casa-com-o-financeiro-viva.cjs",
    // 20261399996000: o painel de avaliacoes filtra o que esta sem resposta (get_admin_reviews_paged, a mesma assinatura de 5 argumentos, ganha p_status = 'sem_resposta' = merchant_reply IS NULL, a regra do sino;
    // controle com o corpo da 3997 na mesma fixture, nula/vazia/so espaco/preenchida, paginacao, mutantes, rollback byte a byte, conexao sem BEGIN e consultas 148a/148b).
    "tests/banco/o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-viva.cjs",
    // 20261399997000: o pedido guarda quem vai receber (v23 e v24 copiam o nome do endereco salvo para customer_data.address.recipient_name; so conta com endereco salvo, sem nome/retirada/
    // visitante/endereco digitado como antes, pedido antigo intacto, controle com o corpo da 397, mutantes, rollback byte a byte, aplicar duas vezes, pre/pos-voo e consultas 150a/150b).
    "tests/banco/o-pedido-guarda-quem-vai-receber-viva.cjs",
    // 20261399998000: a loja recebe o plano por uma porta unica (tabela assinatura_da_loja_chave selada com o hash da chave da loja, definir_chave so do service_role e a PORTA assinatura_da_loja_gravar para anon e
    // authenticated: autentica pelo hash ANTES de olhar os dados, lista branca de 10 campos, recursos e observacao nunca, mais velho ignorado, simular sem gravar; corrida de duas conexoes, 18 mutantes, rollback, pre/pos-voo e consultas 150c/150d).
    "tests/banco/a-loja-recebe-o-plano-por-porta-unica-viva.cjs",
    // 20261399993000: o CRM e a lista de clientes nao contam a mesma pessoa duas vezes (crm__nunca_comprou sem quem ja esta em "pediu e nao pagou"; get_admin_customers_paged com UM endereco principal;
    // controle com os corpos da 183 e da 392, 12 mutantes, rollback byte a byte, conexao sem BEGIN e consultas 145a/145b).
    "tests/banco/o-crm-e-a-lista-de-clientes-nao-contam-a-mesma-pessoa-duas-vezes-viva.cjs",
    // 20261403000000: o total comprado do cliente e o mesmo no CRM, na lista e na ficha (get_admin_customers_paged soma o balcao do mesmo WhatsApp e get_admin_user_detail ganha balcao_mesmo_whatsapp, ambos lidos de crm__vendas;
    // com e sem o 55, balcao cancelado e sem pagar fora, WhatsApp em duas contas conta uma vez, ordenacao estavel, controle com os corpos antigos, 13 mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 155a/155b).
    "tests/banco/o-total-do-cliente-e-o-mesmo-nas-tres-telas-viva.cjs",
    // 20261404000000: a observacao da inspecao da devolucao e so da loja (devolucao_detalhe tira a chave para quem nao e o admin atual e authenticated perde o SELECT da tabela devolucoes inteira, ficando o SELECT
    // por coluna nas outras 34; a cliente dona sem a chave e com permission denied na coluna, admin atual com a nota, mutantes, rollback byte a byte, conexao sem BEGIN, pre/pos-voo e consultas 156a/156b).
    "tests/banco/a-observacao-da-inspecao-so-a-loja-ve-viva.cjs",
    // 20261399991000: repetir a devolucao que falhou nao paga duas vezes (solicitar_estorno_repetindo e order_refund_repeticao; controle com o caminho antigo, duas conexoes reais na mesma falhada, 17 recusas,
    // permissao, 15 mutantes, reaplicar, pre-voo, rollback que recusa com marca, conexao sem BEGIN e consultas 143a/143b).
    "tests/banco/repetir-a-devolucao-que-falhou-nao-paga-duas-vezes-viva.cjs",
    // 20261640000000: a devolucao com a mesma chave nao paga duas vezes (solicitar_estorno_com_chave e o indice unico parcial; controle com o caminho antigo, duas conexoes reais no mesmo pedido e em
    // pedidos diferentes, recusas, permissao, 14 mutantes, reaplicar, pre-voo, rollback comum e destrutivo, conexao sem BEGIN, dado de antes e consultas 200a/200b).
    "tests/banco/a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-viva.cjs",
    // 20261674000000: estado visto, retentativa com a mesma chave, mutante e fichas 227a/227b.
    "tests/banco/a-devolucao-confere-o-que-a-pessoa-viu-viva.cjs",
    // 20261641000000: uma avaliacao por cliente e produto (trava no gatilho) e a media do painel so das publicadas.
    "tests/banco/uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-viva.cjs",
    // 20261642000000: a peca que volta sem tamanho espera a lojista (devolver_estoque e admin_devolucao_concluir mandam a peca sem variacao para pecas_sem_tamanho;
    // pecas_sem_tamanho_pendentes e resolver_peca_sem_tamanho; controle, matriz diferencial, duas conexoes reais, Salvar velho recusado, mutantes, rollback e consultas 202a/202b).
    "tests/banco/a-peca-que-volta-sem-tamanho-viva.cjs",
    // 20261643000000: as listas dos ajustes nao somem entre aparelhos (upsert_store_config e salvar_politica_de_devolucao conferem a lista
    // vista e recusam com LST01; igual grava, diferente recusa, duas conexoes reais, ACL, rollback byte a byte, reaplicar e consultas 203a/203b).
    "tests/banco/as-listas-dos-ajustes-viva.cjs",
    // 20261645000000: o aviso do vale-troca diz que a loja combina (so a frase do ramo vale de devolucao_avisa_o_cliente).
    "tests/banco/o-aviso-do-vale-troca-diz-que-a-loja-combina-viva.cjs",
    // 20261650000000: a categoria so com produto excluido pode sair (so a recusa por produto de apagar_categoria_vazia).
    "tests/banco/a-categoria-so-com-produto-excluido-pode-sair-viva.cjs",
    // 20261651000000: a ordem dos banners muda numa trava so (normalize_banners_atomic e move_banner_atomic, RPCs novas sob a trava da pagina).
    "tests/banco/a-ordem-dos-banners-muda-numa-trava-so-viva.cjs",
    // 20261652000000: a loja nova confirma a entrega e o pagamento (duas colunas em store_config e as chaves de confirmacao no upsert).
    "tests/banco/a-loja-nova-confirma-entrega-e-pagamento-viva.cjs",
    // 20261653000000: a peca da variacao desligada espera a lojista (devolver_estoque e admin_devolucao_concluir nao creditam variacao desligada; cantinho ou pai).
    "tests/banco/a-peca-da-variacao-desligada-viva.cjs",
    // 20261654000000: o caixa pertence ao dia em que abriu (a data que a sessao grava e o pago entre o dia da abertura e hoje na gaveta).
    "tests/banco/o-caixa-pertence-ao-dia-em-que-abriu-viva.cjs",
    // 20261655000000: a loja nova so vende o que confirmou (forma_de_pagamento_aceita, gatilho da entrega na cidade, booleanos na vitrine e a trava do apply).
    "tests/banco/a-loja-nova-so-vende-o-que-confirmou-viva.cjs",
    // 20261656000000: a visitante deixa o e-mail depois da compra (informar_email_da_visitante uma vez so, sob trava da linha; reivindicar_comprovante_da_visitante com o teto ate com pedido pago).
    "tests/banco/a-visitante-deixa-o-email-viva.cjs",
    // 20261657000000: o produto todo desligado nao volta a venda (sem nenhuma variacao ligada a peca fica na propria variacao, o pai nao recebe).
    "tests/banco/o-produto-todo-desligado-nao-volta-a-venda-viva.cjs",
    // 20261659000000: a peca de produto excluido fica fora do estoque (devolver_estoque, admin_devolucao_concluir com fora_do_estoque e
    // resolver_peca_sem_tamanho) e o vale-troca nao e dinheiro no ranking de lucro (get_admin_analytics_v2 igual ao Financeiro).
    "tests/banco/a-peca-de-produto-excluido-viva.cjs",
    // 20261660000000: o caixa de ontem aberto nao some do saldo (o saldo inicial e a sangria nao passam do dia do caixa aberto; o cancelamento trava a sessao).
    "tests/banco/o-caixa-de-ontem-aberto-nao-some-do-saldo-viva.cjs",
    // 20261661000000: a loja que saiu pausa o pedido novo (o motivo pausa a cancelada com a pausa ligada; pedidos reais; controle com o motivo da 1600; mutantes; rollback antes do da 1600; consultas 217a/217b/196a).
    "tests/banco/a-loja-que-saiu-pausa-o-pedido-novo-viva.cjs",
    // 20261662000000: o lucro do ranking so desconta o reembolso que saiu (linha ligada concluida ou devolucao manual) e o frete de ida
    // so ate o que o reembolso pagou alem das pecas (get_admin_analytics_v2 igual ao Financeiro nas duas copias).
    "tests/banco/o-frete-de-ida-so-sai-do-lucro-viva.cjs",
    // 20261663000000: a despesa nao entra no caixa fechado (a despesa e a baixa travam a sessao na leitura; corridas reais com o fechamento).
    "tests/banco/a-despesa-nao-entra-no-caixa-fechado-viva.cjs",
    // 20261711000000: desistência por contato (vínculo, privacidade, limites e rollback).
    "tests/banco/desistencia-por-contato-viva.cjs",
    // 20261665000000: reenvio preserva o codigo de consulta, o prazo e o limite de tentativas.
    "tests/banco/codigo-do-pedido-em-dois-celulares-viva.cjs",
    "tests/banco/a-resposta-nao-apaga-a-mais-nova-viva.cjs",
    "tests/banco/o-comprovante-nao-gasta-a-cota-do-codigo-viva.cjs",
    // 20261700000000: o teto diario do comprovante da loja vem de uma funcao so e a lojista e avisada.
    "tests/banco/o-comprovante-aguenta-o-dia-forte-viva.cjs",
    // 20261701000000: o dinheiro sem registro fica anotado (tabela fechada + porta so do service_role; nova/repetida, recusas, duas conexoes, reaplicar, rollbacks, pre-voo, mutantes e fichas 252a/252b).
    "tests/banco/o-dinheiro-sem-registro-fica-anotado-viva.cjs",
    // 20261703000000: o pedido de conta sem aceite vence em 7 dias (o visitante segue em 72 h).
    "tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs",
    // 20261704000000: a conta com 3 pedidos pelo app sem pagar espera 24 h (gatilho BEFORE INSERT em marketplace_orders).
    "tests/banco/a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-viva.cjs",
    // 20261673000000: primeiro código, tetos mantidos e portão 226a/226b.
    "tests/banco/primeiro-codigo-do-pedido-viva.cjs",
    "tests/banco/origem-da-devolucao-viva.cjs",
    "tests/banco/o-prazo-de-troca-vale-o-da-compra-viva.cjs",
    "tests/banco/o-estorno-concluido-avisa-a-cliente-viva.cjs",
    "tests/banco/o-lucro-desconta-as-saidas-distintas-viva.cjs",
    "tests/banco/o-estorno-vinculado-fica-no-mes-da-saida-viva.cjs",
    "tests/banco/teto-de-codigo-do-pedido-visitante-viva.cjs",
    "tests/banco/visitante-sem-confirmacao-vence-viva.cjs",
    "tests/banco/so-avalia-quem-recebeu-viva.cjs",
    // 20261683000000: a troca baixa do estoque a peca entregue (guarda da compra, corrida sem 40P01, DRE e ranking, rollback e fichas 236b/236a).
    "tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs",
    "tests/banco/a-categoria-sem-troca-vale-a-da-compra-viva.cjs",
    "tests/banco/a-devolucao-por-fora-avisa-a-cliente-viva.cjs",
    // 20261688000000: o Inicio desconta o que pode ja ter saido (dinheiro a devolver limitado ao saldo da ficha, pedidos_em_duvida; controle
    // com os cenarios da 1402, mutantes na rodada padrao, rollback byte a byte, pre-voo, conferencia sabotada e fichas 241a/241b).
    "tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs",
    // 20261689000000: a devolucao em duas partes fecha o pedido (concluir_estorno soma o por fora parcial registrado so na virada para
    // estornado; controle, ordem inversa, caso normal, teto M3, mutantes, corrida nas duas ordens, rollback byte a byte e fichas 242a/242b).
    "tests/banco/a-devolucao-em-duas-partes-fecha-o-pedido-viva.cjs",
    // 20261690000000: o lucro tira o dinheiro do pedido cancelado (deducao "Pedidos cancelados" no dia do cancelamento, invariante do periodo inteiro,
    // controles, Inicio == Resultado, mutantes na rodada padrao, rollback byte a byte, pre-voo, conferencia sabotada e fichas 243a/243b).
    "tests/banco/o-lucro-tira-o-dinheiro-do-pedido-cancelado-viva.cjs",
    // 20261692000000: os avisos da cliente nao afirmam o que nao se sabe (frase do pagamento depois do cancelamento; reembolso que
    // falha avisa uma vez; controle com o rollback, mutantes na rodada padrao, rollback byte a byte, pre-voo, conferencia e fichas 245a/245b).
    "tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs",
    // Onda 150 (sem migration): o balcao recusa venda sem item e com itens demais (22023, frase exata, nada escrito; 200 entra; mutantes por MUTANTE_R150E).
    "tests/banco/o-balcao-recusa-venda-sem-item-e-com-itens-demais-viva.cjs",
    // 20261399940000: o cadastro cria o perfil em toda loja (gatilho on_auth_user_created so se ausente; reparo de quem ficou sem perfil sem rebaixar admin nem violar os tetos de nome e WhatsApp;
    // controle sem o gatilho, papel sem EXECUTE, mutantes, rollback, pre-voo, atomicidade e consultas 149a/149b).
    "tests/banco/o-cadastro-cria-o-perfil-em-toda-loja-viva.cjs",
    // 20261402000000: o Inicio mostra o dinheiro a devolver e a margem do Financeiro (painel_inicio ganha dinheiro_a_devolver {valor, pedidos} e mes.receita_liquida; a conta da lista "Devolver agora" em
    // centavos, cenarios compartilhados com o teste do front, JSON igual fora das duas chaves, 10 mutantes na rodada padrao, controle com o corpo anterior, rollback byte a byte, pre-voo, conferencia sabotada e consultas 154a/154b).
    "tests/banco/o-inicio-dinheiro-a-devolver-viva.cjs",
    "tests/banco/financeiro-viva.cjs",
    // Guardas vivas do Financeiro: categorias automaticas, conta de sistema e recusas da baixa.
    "tests/banco/financeiro-recusas-da-baixa-conta-e-categoria-viva.cjs",
    "tests/banco/pagamentos-rpc-viva.cjs",
    // 20261349000000: o pedido entregue antes da confirmacao do PIX entra na fila de reconciliacao (borda, dados existentes, ACL, rollback, pre/pos-voo e consultas 80a/80b).
    "tests/banco/reconciliacao-do-entregue-viva.cjs",
    // 20261350000000: a compra online trava o preco-base (OF v, p) e a mesma chave espera a primeira (advisory lock): duas conexoes reais, rollback, pre/pos-voo e consultas 81a/81b.
    "tests/banco/compra-online-travas-viva.cjs",
    "tests/banco/cupom-tipo-invalido-e-recusado-no-banco-viva.cjs",
    // 20261400000000: valores negativos nao entram no banco (taxa de entrega local, preco do produto, preco da variacao e valor do cupom: CHECK >= 0 e <> NaN, criadas JA VALIDADAS;
    // 23514 em todas as portas, zero e NULL de variacao seguem, linha antiga ruim faz a migration se recusar (B1_BASELINE_DIVERGENT), 12 mutantes, reaplicar, rollback, falha no meio e lock_timeout).
    "tests/banco/valores-negativos-prova.cjs",
    "tests/banco/cupom-ultima-vaga-corrida-viva.cjs",
    // 20261352000000: o produto e a grade salvam numa transacao so (travas da compra online, versao conferida, PRD01, mutantes, 2 conexoes reais, rollback e consultas 84a/84b).
    "tests/banco/salvar-produto-com-grade-viva.cjs",
    "tests/banco/variante-estoque-negativo-e-recusado-no-banco-viva.cjs",
    "tests/banco/variante-sku-repetido-e-recusado-no-banco-viva.cjs",
    // 20261380: o aviso de cancelados antigos conta so pendencia real (pedido a pedido, mutantes, rollback e consultas 85a/85b).
    "tests/banco/o-aviso-de-cancelados-antigos-viva.cjs",
    // 20261381: o ex-admin perde o acesso na hora no resto do painel (21 politicas, 10 RPCs; 4 ex-admins, mutantes, rollback e consultas 86a/86b).
    "tests/banco/admin-atual-endurecimento-viva.cjs",
    // 20261383: so o dono da loja define cargo (dono nomeia e remove, nomeado nao nomeia, ninguem rebaixa o dono, PATCH direto barrado, log, EXECUTE, concorrencia real, mutantes, rollback, consultas 88a/88b).
    "tests/banco/definir-cargo-so-o-dono-viva.cjs",
    // Sem migration: a escrita do definir-dono do nova-loja (SQL_DEFINIR_DONO pela consulta simples, sessao nao-superusuario, consulta 88c, IKD01..IKD06, concorrencia, mutantes).
    "tests/banco/o-nova-loja-define-o-dono-viva.cjs",
    // Sem migration: a escrita do trocar-dono do nova-loja (sqlTrocarDono pela consulta simples, IKT01..IKT06 byte a byte, 88c, concorrencia, sonda A1, conexao depois da recusa, mutantes).
    "tests/banco/o-nova-loja-troca-o-dono-viva.cjs",
    // 20261440: a loja guarda o cadastro fiscal e so o dono altera (prova da migration; consultas 180a/180b abaixo).
    "tests/banco/o-cadastro-fiscal-so-o-dono-altera-viva.cjs",
    "tests/banco/o-cadastro-fiscal-portao-viva.cjs",
    // 20261450: a loja guarda os fornecedores e so o admin da loja mexe (prova da migration, com as consultas 181a/181b executadas).
    "tests/banco/os-fornecedores-so-o-admin-da-loja-viva.cjs",
    // 20261460: a loja tem estado de vida (ativa, adormecida, encerrada) na caderneta da frota (v1 com o filtro, v2 sem URL nem chave fora do ar, rollback byte a byte, mutantes, consultas 182a/182b).
    "tests/banco/a-loja-tem-estado-de-vida-viva.cjs",
    // 20261470: a loja muda de estado so pela porta, com rastro (canal de volta, estado_sha preservado fora do ar, mutantes, rollback, consultas 183a/183b).
    "tests/banco/a-loja-muda-de-estado-so-pela-porta-viva.cjs",
    // Sem migration (decisao de 02/12/2026): a loja nasce em preparo = INSERT ativa + frota_mudar_estado para adormecida na mesma transacao (trava, porta, historico, porteiro sem URL nem chave, 2a conexao, limites e mutantes).
    "tests/banco/a-loja-nova-nasce-em-preparo-viva.cjs",
    // Sem migration: o SQL que o cadastro-da-loja.mjs imprime para a caderneta (loja nova adormecida, repetir nao reativa, ref da IKCOUS/Savy recusado, lote de 3, 6 mutantes).
    "tests/banco/o-cadastro-da-loja-nasce-em-preparo-viva.cjs",
    // 20261480: a caderneta fecha para o service_role (42501 nas duas tabelas, porteiro intacto, rollback byte a byte, mutantes, consultas 184a/184b).
    "tests/banco/a-caderneta-fecha-para-o-service-role-viva.cjs",
    // 20261490: a caderneta confere a chave sem bcrypt por chamada (atalho sha256 do hash atual, zero bcrypt com chave errada, troca de chave, so leitura, duas conexoes, rollback byte a byte, mutantes, consultas 186a/186b).
    "tests/banco/a-caderneta-confere-a-chave-sem-bcrypt-viva.cjs",
    // Caderneta que muda de banco: impressao digital, copia e as travas dos rollbacks que a apagam.
    "tests/banco/a-caderneta-muda-de-banco-viva.cjs",
    // 20261500: a loja registra a saude da reconciliacao (porta so do service_role, leitura publica sem contagem de pagamento, contador, concorrencia, mutantes, rollback, consultas 187a/187b).
    "tests/banco/a-loja-registra-a-saude-da-reconciliacao-viva.cjs",
    // 20261695: a saude da loja conta os aparelhos do aviso de pedido novo (0 sem inscricao, so admin conta, 7 chaves identicas, rollback, pre-voo, duas conexoes, 187a, mutantes).
    "tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs",
    // 20261705000000: a gestao le ha quantos dias o pedido de privacidade espera (anon sem chave recusado, chave certa le, nulo sem pedido, o mais antigo, atendido nao conta, infinito e futuro sem erro, rollback, pre-voo, duas conexoes, fichas, mutantes).
    "tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs",
    // 20261510: o livro de registro guarda a versao antiga (17 tabelas, nunca no caminho da compra, limpeza, rollbacks, 13 mutantes),
    // o portao 188a/188b/188m com defeitos plantados e o roteiro de desfazer executado em ENSAIO e confirmado.
    "tests/banco/o-livro-de-registro-viva.cjs",
    "tests/banco/o-livro-de-registro-portao-viva.cjs",
    "tests/banco/o-livro-de-registro-desfazer-ensaio-viva.cjs",
    // 20261540: a loja nova nasce com a ficha (linha id = 1 e a marca no catalogo; porteiro, identidade e pix acham a ficha; linha de antes intacta; reaplicar; rollback so da marca; pre-voo; consultas 191a/191b).
    "tests/banco/a-loja-nova-nasce-com-a-ficha-viva.cjs",
    // Sem migration: a escrita do passo dominio do nova-loja (sqlDoDominio pela consulta simples; trava dominio_publico_so_muda_pela_frota recusa authenticated, sessao sem JWT grava; guarda IS NULL; mutante).
    "tests/banco/o-nova-loja-grava-o-dominio-viva.cjs",
    // 20261530: a loja grande nao trava o balcao nem os avisos (porta leve sem ler pedido, diferencial contra a antiga, guardas, indices com EXPLAIN e tempos impressos, mutantes, rollback, consultas 190a/190b).
    "tests/banco/a-loja-grande-nao-trava-o-balcao-viva.cjs",
    // 20261707: indices aditivos puros para banco grande (Grupo 1 escala 300: 7 indices B-tree, 260b antes, apply LF/CRLF idempotente, 260a rol fechado + defeitos, pre-voo B1 nos dois sentidos com SAVEPOINT, rollback 2x + 260b, lock_timeout 5s e EXPLAIN dos 7 indices).
    "tests/banco/indices-banco-grande-viva.cjs",
    // 20261708: indices aditivos puros para banco grande — Fase 2 (T48-04 + apoio a 1682: 2 indices B-tree, 261b antes, apply LF/CRLF idempotente, 261a rol fechado + defeitos, pre-voo B1 nos dois sentidos com SAVEPOINT, rollback 2x na ordem inversa + 261b, lock_timeout 5s e EXPLAIN dos 2 indices).
    "tests/banco/indices-banco-grande-fase2-viva.cjs",
    // 20261709: encapsula auth.uid() em (SELECT auth.uid()) na policy order_refunds_cliente_le (T48-01: ALTER POLICY sem DROP POLICY, 262a/262b rol fechado + defeitos, matriz de isolamento cliente A/B/C/admin/anon/DML, pre-voo/pos-voo B1/B2, rollback 2x, lock_timeout 5s e EXPLAIN InitPlan).
    "tests/banco/order-refunds-rls-initplan-viva.cjs",
    // 20261710: hardening e otimizacao das 4 RPCs paginadas e metricas do painel (T48-02/T48-03/T48-04: equivalencia antes/depois, clamp/overflow, paginas vazias preservando totais/metricas, ex-admin recusado, 263a/263b + consultas historicas, rollback 2x, re-apply LF/CRLF e EXPLAIN).
    "tests/banco/rpcs-paginadas-painel-escala-viva.cjs",
    // 20261550: o admin copia e apaga as fotos da loja (politicas SELECT so do admin de agora em products/banners; DELETE RETURNING 1/0; cliente e visitante 0; Public Display convive; reaplicar; rollback; consultas 192a/192b).
    "tests/banco/o-admin-copia-e-apaga-as-fotos-viva.cjs",
    // 20261560: o infinito nao entra no banco (CHECKs novos contra Infinity e -Infinity na taxa local, na variacao e no cupom; todas as portas; sem a 400; NaN segue da 400; linha antiga recusa; mutantes; rollback; consultas 193a/193b).
    "tests/banco/o-infinito-nao-entra-no-banco-viva.cjs",
    // 20261570: o endereco antigo encaminha para o novo (tabela fechada, gatilho do principal, porta de leitura com o bloco da chave da v2, porta de troca so do dono com 19 recusas, falha no meio, duas conexoes, rollbacks, pre-voo).
    "tests/banco/o-endereco-antigo-encaminha-viva.cjs",
    // 20261590: a loja guarda o dia da pausa do teste (pausa_em opcional na porta do cartao; gestao velha e nova; recuo da porta velha; mutantes; rollback comum e destrutivo; consultas 150c/195a/195b).
    "tests/banco/a-loja-guarda-o-dia-da-pausa-do-teste-viva.cjs",
    // 20261600: a loja pausa o pedido novo (regra das datas com pausa_em; marca do dia da suspensa; motivo; recusa do pedido online v23/v24 com balcao livre; manutencao so o admin de agora; painel; mutantes; rollback comum e destrutivo; consultas 196a/196b).
    "tests/banco/a-loja-pausa-o-pedido-novo-viva.cjs",
    // 20261610: o catalogo e a configuracao chegam ao vivo em toda loja (as 10 tabelas na publicacao do realtime, coupons fora; IKCOUS no-op; pre-voo; rollback com confirmacao; politicas de SELECT; trava; consultas 197a/197b).
    "tests/banco/o-catalogo-chega-ao-vivo-em-toda-loja-viva.cjs",
    // 20261630000000: a loja ja suspensa tambem pausa (a marca grava o dia de quem segue suspensa sem dia; controle com a marca da 1600; mutantes; reaplicar sem tocar dados; rollback antes do da 1600; consultas 199a/199b/196a).
    "tests/banco/a-loja-ja-suspensa-tambem-pausa-viva.cjs",
    // 20261384: o pedido pago pelo app exige conta (visitante sem conta recusado antes de reservar estoque; logado e pagar na entrega como hoje; retry; concorrencia real; mutantes; rollback; consultas 89a/89b).
    "tests/banco/pedido-pelo-app-exige-conta-viva.cjs",
    "tests/banco/admin-atual-viva.cjs",
    // 20261199000000: portas do painel.
    "tests/banco/admin-atual-portas-viva.cjs",
    // 20261200000000: a decisão da devolução exige o admin de agora.
    "tests/banco/admin-atual-devolucao-viva.cjs",
    // 20261202000000: as políticas de RLS do pedido, da devolução e do financeiro.
    "tests/banco/admin-atual-rls-viva.cjs",
    "tests/banco/contestacao-viva.cjs",
    // 20261198000000: cancelar anula a cobrança.
    "tests/banco/cancelar-pedido-viva.cjs",
    // Ordem das travas COMPOSTA (96 x 98 x 97/94/89 x reemitir, ciclo de 3).
    "tests/banco/ordem-das-travas-composta-viva.cjs",
    // O envelope do aplicar-migrations.yml: impressão digital, gate de transporte e cadeia de rollback-manual.
    "tests/banco/impressao-digital-viva.cjs",
    // Sem migration: o SQL do leitor de trava da frota contra o pg_locks real, com duas conexoes (livre = 0/0; apply segurando = 1/1).
    "tests/banco/leitor-de-trava-viva.cjs",
    // O veredito do leitor de trava (criarLeitorDeTrava real): livre = SEGURA, apply = OCUPADA, falha ou timeout = INCERTO, nunca SEGURA.
    "tests/banco/leitor-de-trava-veredito-viva.cjs",
    // Lote 60-66: a consulta 9a reprova cada desvio e o backfill do ledger só grava com ela positiva.
    "tests/banco/lote-60-66-viva.cjs",
    // 8k: a conferência de subtotal do portão (a 8c com a prova de loja VAZIA) decide certo.
    "tests/banco/subtotal-vazia-provada-viva.cjs",
    // 20261203000000: cupons desligados não dão desconto (gatilho + validação).
    "tests/banco/cupons-desligados-viva.cjs",
    // 20261203000000: o portão da release (consultas 10a e 10b do lote) decide certo.
    "tests/banco/cupons-desligados-portao-viva.cjs",
    // 20261204000000: a venda do balcão se anula no mesmo dia (só o admin de agora).
    "tests/banco/anular-venda-viva.cjs",
    // 20261204000000: o portão da release (consultas 11a e 11b do lote) decide certo.
    "tests/banco/anular-venda-portao-viva.cjs",
    // 20261205000000 e 20261206000000: o cupom preso diz quando a vaga volta, e a vaga do pedido nunca cobrado volta em 1 h.
    "tests/banco/cupom-preso-viva.cjs",
    // 20261205000000 e 20261206000000: o portao da release (consultas 12a e 12b do lote) decide certo.
    "tests/banco/cupom-preso-portao-viva.cjs",
    // Consulta 13a: o item dos dependentes da coluna do contador duplicado conta a coluna gerada que a cita.
    "tests/banco/consulta-13a-contador-duplicado-viva.cjs",
    // 20261207000000: a coluna duplicada de contagem de uso do cupom e apagada (recusas sem gravar, corrida, rollback).
    "tests/banco/contador-duplicado-viva.cjs",
    // 20261207000000: o portao da release (consultas 14a e 14b do lote) decide certo.
    "tests/banco/contador-duplicado-portao-viva.cjs",
    // 20261208000000: o checkout mostra os cupons da cliente (lista, exclusivo, gatilho com o atalho de retentativa, painel do admin atual, ida e volta).
    "tests/banco/cupons-do-checkout-viva.cjs",
    "tests/banco/cupons-do-checkout-portao-viva.cjs",
    // 20261209000000: a foto da cobranca no cancelamento (gatilho, tabela fechada, envelope, ida e volta).
    "tests/banco/cupom-pix-anulado-viva.cjs",
    // 20261209000000 e 20261210000000: o portao da release (consultas 16a e 16b do lote) decide certo.
    "tests/banco/cupom-pix-anulado-portao-viva.cjs",
    // 20261212000000 a 20261214000000: o portao da release (consultas 17a e 17b do lote) decide certo.
    "tests/banco/estoque-do-painel-portao-viva.cjs",
    // 20261215000000: o portao da release (consultas 19a e 19b do lote) decide certo.
    "tests/banco/politica-devolucao-portao-viva.cjs",
    // 20261216000000: o portao da release (consultas 20a e 20b do lote) decide certo.
    "tests/banco/fotos-da-devolucao-portao-viva.cjs",
    // 20261217000000: os tetos de e-mail e o codigo do convidado (comportamento) e o portao da
    // release (consultas 21a e 21b do lote) decide certo.
    "tests/banco/teto-de-email-viva.cjs",
    "tests/banco/teto-de-email-portao-viva.cjs",
    // 20261218000000, 20261218000100 e 20261219000000: as portas pequenas do banco (comportamento) e
    // o portao da release (consultas 22a e 22b do lote) decide certo.
    "tests/banco/portas-do-banco-viva.cjs",
    // 20261408000000: o nome abreviado aparece nas duas views da vitrine (12 casos de nome; foto, moderacao,
    // nome cadastrado e contrato das views preservados; pre-voo, rollback e consultas 165a/165b).
    "tests/banco/o-nome-publico-da-vitrine-viva.cjs",
    "tests/banco/portas-do-banco-portao-viva.cjs",
    // 20261220000000: a consulta antiga de pedido por codigo fecha para o visitante (comportamento) e o
    // portao da release (consultas 23a e 23b do lote) decide certo.
    "tests/banco/consulta-antiga-de-pedido-viva.cjs",
    "tests/banco/consulta-antiga-de-pedido-portao-viva.cjs",
    // 20261221000000: a media de avaliacoes e o voto "util" fecham para o visitante (comportamento).
    "tests/banco/avaliacoes-fechadas-ao-visitante-viva.cjs",
    "tests/banco/avaliacoes-fechadas-ao-visitante-portao-viva.cjs",
    // 20261222000000: a media de avaliacoes so responde ao administrador (corpo com is_admin(); comportamento e portao 25a/25b).
    "tests/banco/media-de-avaliacoes-so-admin-viva.cjs",
    "tests/banco/media-de-avaliacoes-so-admin-portao-viva.cjs",
    // 20261223000000: o voto util so vale em avaliacao que o publico ve (corpo com status = 'publicada'; comportamento e portao 26a/26b).
    "tests/banco/voto-util-so-em-avaliacao-publica-viva.cjs",
    "tests/banco/voto-util-so-em-avaliacao-publica-portao-viva.cjs",
    // 20261224000000: a avaliacao nasce sem a resposta da loja (gatilho BEFORE INSERT; comportamento e portao 27a/27b).
    "tests/banco/avaliacao-nasce-sem-resposta-da-loja-viva.cjs",
    "tests/banco/avaliacao-nasce-sem-resposta-da-loja-portao-viva.cjs",
    // 20261229000000: o endereco da compra fica no pedido (v23 e v24 copiam o endereco da conta; comportamento e portao 31a/31b).
    "tests/banco/endereco-no-pedido-viva.cjs",
    "tests/banco/endereco-no-pedido-portao-viva.cjs",
    // 20261232000000: a grade do CRM mede a recencia do mesmo instante da lista (so depois da 20261227; comportamento e portao 33a/33b).
    "tests/banco/a-grade-do-crm-mede-a-recencia-viva.cjs",
    "tests/banco/a-grade-do-crm-mede-a-recencia-portao-viva.cjs",
    // 20261236000000: a compra que da R$ 0,00 nao se paga pelo app (create_marketplace_order_v24 recusa o total zero pelo app antes de gravar pedido, estoque e cupom; comportamento pelo checkout real, ordem provada por sequencia, e portao 37a/37b).
    "tests/banco/a-compra-que-da-zero-reais-nao-se-paga-pelo-app-viva.cjs",
    "tests/banco/a-compra-que-da-zero-reais-nao-se-paga-pelo-app-portao-viva.cjs",
    // 20261227000000 e 20261228000000: os numeros do painel (a taxa de devolucao da mesma turma de vendas e o corte
    // na mesma hora; comportamento e portao 30a/30b).
    "tests/banco/numeros-do-painel-viva.cjs",
    "tests/banco/numeros-do-painel-portao-viva.cjs",
    // 20261225000000: o reembolso da devolucao so e liberado quando o dinheiro sai (gatilho de aviso pelo estado real; comportamento e portao 28a/28b).
    "tests/banco/reembolso-da-devolucao-viva.cjs",
    "tests/banco/reembolso-da-devolucao-portao-viva.cjs",
    // 20261226000000: a reemissao do reembolso consulta o MP antes de pagar de novo (gate de "nada saiu", adotar so linha incerta, devolucao pelo painel do MP, ator admin atual, ACL; comportamento e portao 29a/29b).
    "tests/banco/reemissao-do-reembolso-viva.cjs",
    "tests/banco/reemissao-do-reembolso-portao-viva.cjs",
    // 20261230000000 e 20261231000000: a busca de clientes (get_admin_customers_paged acha pelo numero do WhatsApp; crm_clientes ignora acento; comportamento e portao 32a/32b).
    "tests/banco/busca-de-clientes-viva.cjs",
    "tests/banco/busca-de-clientes-portao-viva.cjs",
    // 20261234000000: o lucro so conta produto com custo (get_admin_analytics_v2: lucro por dia e top 5 sem a margem inventada de produto sem custo; comportamento e portao 35a/35b).
    "tests/banco/lucro-so-com-custo-viva.cjs",
    "tests/banco/lucro-so-com-custo-portao-viva.cjs",
    // 20261240000000: a cliente e avisada quando a loja responde a pergunta dela (answer_question_atomic, as duas sobrecargas: aviso no sino em vez da linha falsa no log de push; comportamento e portao 41a/41b).
    "tests/banco/pergunta-respondida-avisa-viva.cjs",
    "tests/banco/pergunta-respondida-avisa-portao-viva.cjs",
    // 20261241000000: o reembolso em duvida prende o saldo (regra unica pode_ter_saido, saldo com o em duvida, as duas saidas de 7 dias pela mesma espera do painel, autorizar recusa a linha liberada por fora; comportamento com 2 conexoes e mutantes, e portao 43a/43b).
    "tests/banco/reembolso-em-duvida-viva.cjs",
    // solicitar_estorno vivo: pagamento inelegivel, pedido nao cancelado e produto nao devolvido recusam sem linha; duas chamadas disputam o saldo (mutantes no clone).
    "tests/banco/solicitar-estorno-recusas-e-corrida-viva.cjs",
    "tests/banco/reembolso-em-duvida-portao-viva.cjs",
    // 20261242000000: o lucro usa o custo do dia da venda (tabela lateral so do servidor, gatilho que nunca derruba a compra, get_admin_analytics_v2 e fin_dre leem o custo do dia; comportamento e portao 45a/45b/45m).
    "tests/banco/custo-do-dia-viva.cjs",
    "tests/banco/custo-do-dia-portao-viva.cjs",
    // 20261245: o cupom desconta do lucro diário e do ranking; mantém a cadeia de custo do dia.
    "tests/banco/lucro-com-desconto-viva.cjs",
    // 20261233000000: o sino do pedido de retirada fala de retirada (corpo da funcao de gatilho com o ramo da retirada; comportamento e portao 34a/34b).
    "tests/banco/o-sino-do-pedido-de-retirada-viva.cjs",
    "tests/banco/o-sino-do-pedido-de-retirada-portao-viva.cjs",
    // 20261235000000: a venda repetida do balcao devolve a venda feita (trava consultiva pela chave de idempotencia; comportamento com 2 conexoes e portao 36a/36b).
    "tests/banco/venda-balcao-mesma-chave-viva.cjs",
    "tests/banco/venda-balcao-mesma-chave-portao-viva.cjs",
    // 20261243000000: desfazer o recebimento recusa pedido com devolucao viva (registrar_pagamento_recebido; comportamento com 2 conexoes, corrida nos dois sentidos, rollback e mutantes; o portao da release desta migration ainda nao existe).
    "tests/banco/desfazer-recebimento-viva.cjs",
    "tests/banco/desfazer-recebimento-portao-viva.cjs",
    // 20261713000000: desfazer recebimento em dinheiro de caixa fechado recusa (registrar_pagamento_recebido; corrida com fin_caixa_fechar_sessao, mutantes, rollback e portao 265a/265b).
    "tests/banco/desfazer-recebimento-de-caixa-fechado-viva.cjs",
    // 20261714000000: desistencia sem conta continua visivel no painel (duas leituras; papeis, paginas, dedupe e rollback).
    "tests/banco/desistencia-visivel-no-painel-viva.cjs",
    // 20261715000000: a devolucao sem dono nao grava aviso nenhum (usuario_id nulo seria campanha para toda cliente).
    "tests/banco/a-devolucao-aguenta-nao-ter-dono-viva.cjs",
    // 20261716000000: a loja registra a devolucao; o dinheiro da devolucao da cliente nao muda um centavo.
    "tests/banco/a-loja-registra-a-devolucao-viva.cjs",
    // 20261717000000: o aviso do pagamento fora do prazo diz que a loja devolve.
    "tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs",
    // 20261718000000: a loja desfaz o registro de devolucao que ela abriu; a da cliente nunca passa.
    "tests/banco/a-loja-desfaz-o-registro-de-devolucao-viva.cjs",
    // 20261244000000: a loja escolhe como entrega na cidade e em quantos dias (v23, v24 e upsert_store_config; matriz das duas compras, trigger, rollbacks nos dois degraus e mutantes; e o portao 47a/47b).
    "tests/banco/a-loja-escolhe-como-entrega-viva.cjs",
    "tests/banco/a-loja-escolhe-como-entrega-portao-viva.cjs",
    // 20261237000000: a lojista renomeia e apaga categoria sem deixar produto orfao (permissao e regra de devolucao; comportamento e portao 38a/38b).
    "tests/banco/categorias-gestao-viva.cjs",
    "tests/banco/categorias-gestao-portao-viva.cjs",
    // 20261238000000: a cliente pede a exclusao da conta e a correcao do e-mail (tabela pedidos_de_privacidade, dado de cliente; comportamento, ensaio do roteiro de anonimizacao e portao 39a/39b).
    "tests/banco/pedidos-de-privacidade-viva.cjs",
    "tests/banco/anonimizar-conta-ensaio-viva.cjs",
    "tests/banco/pedidos-de-privacidade-portao-viva.cjs",
    // 20261239000000: a loja declara razao social, CNPJ/CPF e e-mail de atendimento (upsert_store_config, as tres colunas e a v_store_config; comportamento e portao 40a/40b).
    "tests/banco/loja-declara-quem-e-viva.cjs",
    "tests/banco/loja-declara-quem-e-portao-viva.cjs",
    // L8 (sem migration): funcao nova de banco nao nasce aberta ao visitante (so le o catalogo; lista versionada).
    "tests/banco/portas-do-visitante-so-as-permitidas-viva.cjs",
    // 20261212000000 a 20261214000000: estoque baixo numa regua so e o valor do estoque so com custo.
    "tests/banco/estoque-baixo-uma-regra-viva.cjs",
    "tests/banco/inventario-so-com-custo-viva.cjs",
    // 8e (rol 92-202): aceita o corpo da 20261199 OU o da sucessora (20261212, 20261214), cada funcao por si.
    "tests/banco/portao-8e-aceita-sucessoras-viva.cjs",
    // Onda I (so leitura): a receita do mes caracterizada e o estoque minimo editavel so pelo admin.
    "tests/banco/receita-uma-regua-viva.cjs",
    "tests/banco/estoque-minimo-editavel-viva.cjs",
    // Auditoria 11/10: medicao (nao e portao, sai sempre 0) das portas que o anonimo abriria, em ROLLBACK.
    "tests/banco/portas-anon-exploracao-dinheiro.cjs",
    "tests/banco/portas-anon-exploracao-dados.cjs",
    "tests/banco/portas-anon-exploracao-estoque-otp.cjs",
    // 20261246000000: o lancamento repetido nao duplica (chave de tentativa em fin_lancamento_salvar; corrida real, atomicidade, mutantes e o portao 49a/49b).
    "tests/banco/lancamento-idempotente-viva.cjs",
    // 20261247000000: a anotacao interna do pedido nao chega a cliente (tabela so do admin de agora; papeis reais, pre-voo, rollbacks, mutantes e o portao 50a/50b).
    "tests/banco/nota-interna-do-pedido-viva.cjs",
    // 20261248000000: a coluna notes do pedido fecha para a gravacao do painel (REVOKE UPDATE (notes) do authenticated; ACL de antes e de depois, pre-voo, conferencia final, atomicidade, mutantes e o portao 51a/51b).
    "tests/banco/notes-do-pedido-fechada-viva.cjs",
    // 20261249000000: o motivo do desconto fica na nota privada, preservando trava e idempotencia.
    "tests/banco/pdv-motivo-privado-viva.cjs",
    // 20261280000000: total conferido do balcão pelo servidor, com a assinatura nova e a anterior.
    "tests/banco/pdv-total-conferido-viva.cjs",
    "tests/banco/invariantes-dinheiro.cjs",
    // send-order-whatsapp: cada select da edge executa no schema real.
    "tests/banco/whatsapp-edge-consultas-viva.cjs",
  ];
  for (const prova of PROVAS_DO_DINHEIRO) {
    assertEquals(
      provas.filter((p) => p.includes(prova)).length,
      1,
      `${prova} tem de rodar exatamente uma vez no job do dinheiro`,
    );
  }
  for (const passo of provas) {
    const scripts = scriptsDeProva(passo);
    assert(
      scripts.length === 1 && PROVAS_DO_DINHEIRO.includes(scripts[0]),
      `prova no job do dinheiro sem nome na lista: ${passo.split("\n")[0]} (${scripts.join(", ")})`,
    );
  }
  assertEquals(
    provas.length,
    PROVAS_DO_DINHEIRO.length,
    "uma prova por nome da lista",
  );
  assertEquals(
    provas.flatMap(scriptsDeProva),
    PROVAS_DO_DINHEIRO,
    "a lista acompanha a ordem das provas no workflow",
  );
  for (const passo of provas) {
    assertStringIncludes(
      passo,
      "\n        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}\n",
      `sem o if: ${passo.split("\n")[0]}`,
    );
  }
  // Artefatos derivados têm condições próprias, sem mexer nas provas nem no preparo.
  const geracao = passos.find((p) =>
    p.startsWith("name: Gera tipos do schema public efêmero\n"),
  );
  const upload = passos.find((p) =>
    p.startsWith("name: Guarda tipos do schema public efêmero\n"),
  );
  assert(geracao && upload, "os dois passos do artefato devem existir");
  assertStringIncludes(geracao, "\n        id: tipos\n");
  assertStringIncludes(
    geracao,
    "\n        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}\n",
  );
  assertStringIncludes(
    geracao,
    "run: node tests/banco/gerar-tipos-efemeros.cjs",
  );
  assertStringIncludes(upload, "uses: actions/upload-artifact@v7");
  assertStringIncludes(
    upload,
    "\n        if: ${{ !cancelled() && steps.tipos.outcome == 'success' }}\n",
  );
  // Os passos de preparo NÃO levam o if (o padrão: parar no 1o erro).
  for (const passo of passos.filter(
    (p) => !provas.includes(p) && p !== geracao && p !== upload,
  )) {
    assert(
      !/^\s+if:/m.test(passo),
      `passo de preparo com if: ${passo.split("\n")[0]}`,
    );
  }
});

Deno.test("20261196: a prova viva roda no CI (rpc-ci.yml, banco isolado)", () => {
  assertStringIncludes(
    workflow,
    "node tests/banco/rodar-isolado.cjs tests/banco/contestacao-viva.cjs",
  );
});
