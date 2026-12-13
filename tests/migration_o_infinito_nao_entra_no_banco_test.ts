// @ts-nocheck
// O INFINITO NAO ENTRA NO BANCO — prova offline do par 20261560000000 + rollback (fecha o "+Infinity fica para outra frente" da
// 20261400000000, secao 4). O COMPORTAMENTO (Infinity e -Infinity recusados com 23514 em todas as portas; finitos, zero e NULL de
// variacao aceitos; NaN segue recusado pela 400; linha antiga infinita faz a migration se recusar; mutantes; reaplicar; rollback;
// pre-voo; consultas 193a/193b) e' provado em tests/banco/o-infinito-nao-entra-no-banco-viva.cjs. Aqui fica o que se prova so
// lendo o texto.
//
// Riscos: a migration so CRIA tres restricoes novas (nenhum dado escrito, nenhuma restricao antiga tocada); as colunas cobertas
// tem de ser EXATAMENTE as numeric SEM precisao entre as quatro da 400 (numeric(p,s) ja recusa infinito no proprio tipo).
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = new URL("../", import.meta.url);
const VERSAO = "20261560000000";
const NOME = `${VERSAO}_o_infinito_nao_entra_no_banco.sql`;
const NOME_400 = "20261400000000_valores_negativos_nao_entram_no_banco.sql";
const A = "193a-conferir-o-infinito-nao-entra-no-banco-aplicado";
const B = "193b-antes-o-infinito-nao-entra-no-banco-ausente";
const PROVA_VIVA = "tests/banco/o-infinito-nao-entra-no-banco-viva.cjs";
// As SUCESSORAS: migrations que nasceram depois desta (em ordem), cada uma com o seu lote no canais. Uma migration
// nova depois da 1560 entra aqui de proposito, nunca por afrouxar o "e' a maior da raiz".
const SUCESSORAS = [
  // 20261570000000: o endereco antigo encaminha para o novo (a troca de dominio).
  {
    versao: "20261570000000",
    consulta: "194a-conferir-o-endereco-antigo-encaminha-aplicado",
  },
  // 20261590000000: a loja guarda o dia da pausa do teste (PR do aviso de teste encerrado).
  {
    versao: "20261590000000",
    consulta: "195a-conferir-a-loja-guarda-o-dia-da-pausa-do-teste-aplicado",
  },
  // 20261600000000: a loja pausa o pedido novo (lote 1 da pausa de vendas).
  {
    versao: "20261600000000",
    consulta: "196a-conferir-a-loja-pausa-o-pedido-novo-aplicado",
  },
  // 20261610000000: o catalogo e a configuracao chegam ao vivo em toda loja (a publicacao do realtime).
  {
    versao: "20261610000000",
    consulta: "197a-conferir-o-catalogo-chega-ao-vivo-aplicado",
  },
  // 20261620000000: a soma das categorias fecha com o faturamento no centavo (vendas por categoria).
  {
    versao: "20261620000000",
    consulta: "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado",
  },
  // 20261630000000: a loja ja suspensa tambem pausa (sucessora da marca da 20261600000000).
  {
    versao: "20261630000000",
    consulta: "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado",
  },
  // 20261640000000: a devolucao com a mesma chave nao paga duas vezes (solicitar_estorno_com_chave).
  {
    versao: "20261640000000",
    consulta:
      "200a-conferir-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-aplicado",
  },
  // 20261641000000: uma avaliacao por cliente e produto, e a media do painel so das publicadas.
  {
    versao: "20261641000000",
    consulta:
      "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado",
  },
  // 20261642000000: a peca que volta sem tamanho espera a lojista (devolver_estoque, admin_devolucao_concluir e as RPCs novas).
  {
    versao: "20261642000000",
    consulta: "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado",
  },
  // 20261643000000: as listas dos ajustes nao somem entre aparelhos (upsert_store_config e salvar_politica_de_devolucao).
  {
    versao: "20261643000000",
    consulta:
      "203a-conferir-as-listas-dos-ajustes-nao-somem-entre-aparelhos-aplicado",
  },
  // 20261645000000: o aviso do vale-troca diz que a loja combina.
  {
    versao: "20261645000000",
    consulta:
      "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado",
  },
  // 20261650000000: a categoria so com produto excluido pode sair.
  {
    versao: "20261650000000",
    consulta:
      "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado",
  },
  // 20261651000000: a ordem dos banners muda numa trava so.
  {
    versao: "20261651000000",
    consulta: "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado",
  },
  // 20261652000000: a loja nova confirma a entrega e o pagamento.
  {
    versao: "20261652000000",
    consulta: "208a-conferir-a-loja-nova-confirma-entrega-e-pagamento-aplicado",
  },
  // 20261653000000: a peca da variacao desligada espera a lojista (devolver_estoque e admin_devolucao_concluir).
  {
    versao: "20261653000000",
    consulta:
      "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
  },
  // 20261654000000: o caixa pertence ao dia em que abriu.
  {
    versao: "20261654000000",
    consulta: "210a-conferir-o-caixa-pertence-ao-dia-em-que-abriu-aplicado",
  },
  // 20261655000000: a loja nova so vende o que confirmou.
  {
    versao: "20261655000000",
    consulta: "211a-conferir-a-loja-nova-so-vende-o-que-confirmou-aplicado",
  },
  // 20261656000000: a visitante deixa o e-mail depois da compra.
  {
    versao: "20261656000000",
    consulta: "212a-conferir-a-visitante-deixa-o-email-aplicado",
  },
  // 20261657000000: o produto todo desligado nao volta a venda (devolver_estoque e admin_devolucao_concluir).
  {
    versao: "20261657000000",
    consulta:
      "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado",
  },
  // 20261658000000: o frete de ida so volta com reembolso.
  {
    versao: "20261658000000",
    consulta: "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado",
  },
  // 20261659000000: a peca de produto excluido fica fora do estoque e o vale nao e dinheiro no ranking.
  {
    versao: "20261659000000",
    consulta:
      "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
  },
  // 20261660000000: o caixa de ontem aberto nao some do saldo (fin_conta_salvar, fin_caixa_movimentar_com_chave e fin_lancamento_cancelar).
  {
    versao: "20261660000000",
    consulta:
      "216a-conferir-o-caixa-de-ontem-aberto-nao-some-do-saldo-aplicado",
  },
  // 20261661000000: a loja que saiu pausa o pedido novo (sucessora do motivo da 20261600000000).
  {
    versao: "20261661000000",
    consulta: "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado",
  },
  // 20261662000000: o lucro do ranking so desconta o reembolso que saiu, e o frete de ida so quando foi devolvido (get_admin_analytics_v2).
  {
    versao: "20261662000000",
    consulta:
      "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
  },
  // 20261663000000: a despesa nao entra no caixa fechado (fin_lancamento_salvar e fin_lancamento_baixar).
  {
    versao: "20261663000000",
    consulta: "219a-conferir-a-despesa-nao-entra-no-caixa-fechado-aplicado",
  },
  {
    versao: "20261665000000",
    consulta:
      "221a-conferir-o-codigo-do-pedido-vale-nos-dois-celulares-aplicado",
  },
  {
    versao: "20261670000000",
    consulta: "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado",
  },
  {
    versao: "20261672000000",
    consulta: "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado",
  },
  {
    versao: "20261673000000",
    consulta:
      "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado",
  },
  // 20261674000000: a devolução nova confere a lista vista.
  {
    versao: "20261674000000",
    consulta: "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado",
  },
  // 20261675000000: a devolução por fora guarda a origem.
  {
    versao: "20261675000000",
    consulta: "228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado",
  },
  {
    versao: "20261676000000",
    consulta: "229a-conferir-o-prazo-de-troca-vale-o-da-compra-aplicado",
  },
  {
    versao: "20261677000000",
    consulta: "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado",
  },
  {
    versao: "20261678000000",
    consulta: "231a-conferir-o-lucro-desconta-as-saidas-distintas-aplicado",
  },
  {
    versao: "20261679000000",
    consulta: "232a-conferir-o-estorno-vinculado-fica-no-mes-da-saida-aplicado",
  },
  {
    versao: "20261680000000",
    consulta:
      "233a-conferir-o-pedido-de-visitante-tem-dois-codigos-por-dia-aplicado",
  },
  {
    versao: "20261681000000",
    consulta: "234a-conferir-visitante-sem-confirmacao-vence-aplicado",
  },
  {
    versao: "20261682000000",
    consulta: "235a-conferir-so-avalia-quem-recebeu-aplicado",
  },
  {
    versao: "20261683000000",
    consulta: "236a-conferir-a-troca-baixa-do-estoque-a-peca-entregue-aplicado",
  },
  {
    versao: "20261684000000",
    consulta: "237a-conferir-a-categoria-sem-troca-vale-a-da-compra-aplicado",
  },
  {
    versao: "20261686000000",
    consulta: "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado",
  },
  {
    versao: "20261688000000",
    consulta:
      "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado",
  },
  {
    versao: "20261689000000",
    consulta:
      "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado",
  },
  {
    versao: "20261690000000",
    consulta:
      "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado",
  },
  {
    versao: "20261691000000",
    consulta:
      "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado",
  },
  {
    versao: "20261692000000",
    consulta: "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado",
  },
  {
    versao: "20261693000000",
    consulta: "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado",
  },
  {
    versao: "20261694000000",
    consulta: "247a-conferir-o-banco-diz-o-seu-nivel-aplicado",
  },
  {
    versao: "20261695000000",
    consulta:
      "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado",
  },
  {
    versao: "20261696000000",
    consulta: "249a-conferir-o-pedido-sem-item-e-recusado-aplicado",
  },
  {
    versao: "20261698000000",
    consulta:
      "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado",
  },
  {
    versao: "20261700000000",
    consulta: "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado",
  },
  {
    versao: "20261701000000",
    consulta: "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado",
  },
  {
    versao: "20261703000000",
    consulta:
      "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado",
  },
  {
    versao: "20261704000000",
    consulta:
      "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado",
  },
  {
    versao: "20261705000000",
    consulta:
      "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado",
  },
  {
    versao: "20261706000000",
    consulta:
      "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado",
  },
  {
    versao: "20261707000000",
    consulta: "260a-conferir-indices-banco-grande-aplicado",
  },
  {
    versao: "20261708000000",
    consulta: "261a-conferir-indices-banco-grande-fase2-aplicado",
  },
  {
    versao: "20261709000000",
    consulta: "262a-conferir-order-refunds-rls-initplan-aplicado",
  },
  {
    versao: "20261710000000",
    consulta: "263a-conferir-rpcs-paginadas-painel-escala-aplicado",
  },
  // 20261711000000: a cliente sem conta pede desistência.
  {
    versao: "20261711000000",
    consulta: "220a-conferir-desistencia-por-contato",
  },
  // 20261712000000: os numeros do CRM e do painel fecham com a lista.
  {
    versao: "20261712000000",
    consulta:
      "264a-conferir-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-aplicado",
  },
  // 20261713000000: desfazer recebimento em dinheiro de caixa fechado recusa.
  {
    versao: "20261713000000",
    consulta: "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado",
  },
  // 20261714000000: a desistencia sem conta continua visivel no painel.
  {
    versao: "20261714000000",
    consulta: "266a-conferir-a-desistencia-continua-visivel-aplicado",
  },
  // 20261715000000 e 20261716000000: a devolucao aguenta nao ter dono e a loja registra a devolucao.
  {
    versao: "20261715000000",
    consulta: "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado",
  },
  {
    versao: "20261716000000",
    consulta: "268a-conferir-a-loja-registra-a-devolucao-aplicado",
  },
  // 20261717000000: o aviso do pagamento fora do prazo diz que a loja devolve.
  {
    versao: "20261717000000",
    consulta: "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado",
  },
  // 20261718000000: a loja desfaz o registro de devolucao.
  {
    versao: "20261718000000",
    consulta: "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado",
  },
];
const lerBruto = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR));
const ler = (n) => lerBruto(n).replace(/\r\n/g, "\n");
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const limpo = (s) => removerRuido(s).replace(/\s+/g, " ");
/** O SQL sem os comentarios de linha, mas COM o corpo dos blocos DO (os ALTER moram dentro de um). */
const codigo = (s) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .replace(/\s+/g, " ");

// A regra de cada coluna, como o Postgres a devolve em pg_get_constraintdef (a mesma em pre-voo, conferencia, rollback e 193a).
const ALVOS = [
  {
    tabela: "store_config",
    coluna: "local_delivery_fee",
    ck: "store_config_local_delivery_fee_finito",
    regra:
      "local_delivery_fee <> 'Infinity'::numeric AND local_delivery_fee <> '-Infinity'::numeric",
    def: "CHECK (((local_delivery_fee <> 'Infinity'::numeric) AND (local_delivery_fee <> '-Infinity'::numeric)))",
  },
  {
    tabela: "product_variants",
    coluna: "price_override",
    ck: "product_variants_price_override_finito",
    regra:
      "price_override IS NULL OR (price_override <> 'Infinity'::numeric AND price_override <> '-Infinity'::numeric)",
    def: "CHECK (((price_override IS NULL) OR ((price_override <> 'Infinity'::numeric) AND (price_override <> '-Infinity'::numeric))))",
  },
  {
    tabela: "coupons",
    coluna: "value",
    ck: "coupons_value_finito",
    regra: "value <> 'Infinity'::numeric AND value <> '-Infinity'::numeric",
    def: "CHECK (((value <> 'Infinity'::numeric) AND (value <> '-Infinity'::numeric)))",
  },
];
// No literal SQL (dentro de '...'), a aspa simples vem dobrada.
const emLiteral = (s) => s.replaceAll("'", "''");

Deno.test("1560: avaliarFase0 nao recusa o par; sem BEGIN/COMMIT; LF; lock_timeout antes do pre-voo", () => {
  const res = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.equal(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
  for (const sql of [migration, rollback]) {
    assert.deepEqual(detectarTransacaoExplicita(removerRuido(sql)).achados, []);
    const iLock = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    assert.ok(iLock >= 0 && iLock < sql.indexOf("DO $preflight"));
  }
  for (const n of [NOME, `rollback-manual-${NOME}`])
    assert.ok(!lerBruto(n).includes("\r"), n);
});

Deno.test("1560: depois dela so as SUCESSORAS conhecidas, em ordem", () => {
  const versoes = [];
  for (const e of Deno.readDirSync(new URL("supabase/migrations/", DIR)))
    if (e.isFile && /^\d{14}_.+\.sql$/.test(e.name))
      versoes.push(e.name.slice(0, 14));
  versoes.sort();
  // Sucessoras conhecidas (cada uma com o proprio teste): so elas podem vir depois, e todas, na ordem.
  assert.deepEqual(
    versoes.slice(versoes.indexOf(VERSAO) + 1),
    SUCESSORAS.map((s) => s.versao),
  );
  assert.equal(versoes.filter((v) => v === VERSAO).length, 1);
});

Deno.test("1560: cobre EXATAMENTE as colunas numeric SEM precisao das quatro da 400 (numeric(p,s) ja recusa infinito no tipo)", () => {
  // As quatro colunas da 400 saem do proprio texto dela (pre-voo), nao de uma lista copiada aqui.
  const m400 = ler(NOME_400);
  const pre400 = m400.slice(
    m400.indexOf("DO $preflight_20261400000000$"),
    m400.indexOf("END $preflight_20261400000000$"),
  );
  const colunas400 = [
    ...pre400.matchAll(/\('(\w+)', '(\w+)', '\w+_nao_negativo',/g),
  ].map((m) => `${m[1]}.${m[2]}`);
  assert.deepEqual(colunas400.sort(), [
    "coupons.value",
    "product_variants.price_override",
    "produtos.preco_venda",
    "store_config.local_delivery_fee",
  ]);
  // O tipo de cada uma no baseline; nenhuma migration viva mudou o tipo delas depois.
  const baseline = ler("20260806000000_baseline_do_schema_vivo.sql");
  const tipoNoBaseline = (tabela, coluna) => {
    const ini = baseline.indexOf(`CREATE TABLE public.${tabela} (`);
    assert.ok(ini >= 0, tabela);
    const corpo = baseline.slice(ini, baseline.indexOf("\n);", ini));
    const linha = corpo
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.startsWith(`${coluna} `));
    assert.ok(linha, `${tabela}.${coluna} nao achada no baseline`);
    // "coluna tipo[ DEFAULT ...][ NOT NULL]," -> o segundo pedaco e' o tipo (numeric ou numeric(p,s))
    const tipo = linha.replace(/,$/, "").split(" ")[1];
    assert.ok(
      tipo.startsWith("numeric"),
      `${tabela}.${coluna}: tipo nao e numeric (${linha})`,
    );
    return tipo;
  };
  const semPrecisao = colunas400
    .filter((tc) => {
      const [t, c] = tc.split(".");
      return tipoNoBaseline(t, c) === "numeric";
    })
    .sort();
  assert.deepEqual(
    semPrecisao,
    ALVOS.map((a) => `${a.tabela}.${a.coluna}`).sort(),
  );
  assert.equal(tipoNoBaseline("produtos", "preco_venda"), "numeric(10,2)");
  for (const e of Deno.readDirSync(new URL("supabase/migrations/", DIR))) {
    if (!e.isFile || !e.name.endsWith(".sql")) continue;
    const sql = codigo(ler(e.name));
    assert.doesNotMatch(
      sql,
      /ALTER COLUMN (local_delivery_fee|price_override|preco_venda|value) (SET DATA )?TYPE/i,
      `${e.name} muda o tipo de uma coluna de dinheiro: revise a cobertura da 1560`,
    );
  }
  // e o pre-voo exige que preco_venda continue com precisao (se perder, a 1560 tem de cobri-la e recusa aplicar)
  const pre = migration.slice(
    migration.indexOf(`DO $preflight_${VERSAO}$`),
    migration.indexOf(`END $preflight_${VERSAO}$`),
  );
  assert.ok(pre.includes("public.produtos.preco_venda"));
  assert.ok(pre.includes("a.atttypmod <> -1"));
});

Deno.test("1560: a migration so CRIA as tres restricoes novas, validadas — sem DROP, DML, GRANT/REVOKE, CREATE, VALIDATE nem NOT VALID; nao toca nas da 400", () => {
  const c = codigo(migration);
  // sem os literais de texto (a mensagem da guarda fala em "UPDATE dela", e isso nao e' comando)
  const semTexto = c.replace(/'(?:[^']|'')*'/g, "''");
  assert.doesNotMatch(semTexto, /\bDROP\b/i);
  assert.doesNotMatch(
    semTexto,
    /\b(INSERT|UPDATE|DELETE|TRUNCATE)\b(?!\s*(ON|TO|OR)\b)/i,
  );
  assert.doesNotMatch(c, /\b(GRANT|REVOKE)\b/i);
  assert.doesNotMatch(c, /\bVALIDATE\b/i);
  assert.doesNotMatch(c, /\bCREATE\b/i);
  assert.doesNotMatch(c, /NOT VALID\s*;/i);
  assert.doesNotMatch(
    c,
    /_nao_negativo/,
    "as restricoes da 400 sao intocaveis",
  );
  assert.equal((c.match(/\bALTER TABLE\b/g) ?? []).length, ALVOS.length);
  let ultimo = -1;
  for (const a of ALVOS) {
    const alter = `ALTER TABLE public.${a.tabela} ADD CONSTRAINT ${a.ck} CHECK (${a.regra});`;
    const i = c.indexOf(alter);
    assert.ok(i >= 0, `falta: ${alter}`);
    // ordem de trava da compra: store_config, variacoes, cupons
    assert.ok(i > ultimo, `fora de ordem: ${a.ck}`);
    ultimo = i;
    // so cria se ainda nao existe (reaplicar e' no-op)
    assert.ok(
      c.includes(
        `c.conrelid = 'public.${a.tabela}'::regclass AND c.conname = '${a.ck}') THEN ${alter}`,
      ),
      a.ck,
    );
  }
});

Deno.test("1560: pre-voo, guarda, criacao e conferencia nessa ordem; a mesma regra no pre-voo, na conferencia, no rollback e na 193a", () => {
  const iPre = migration.indexOf(`DO $preflight_${VERSAO}$`);
  const iGuarda = migration.indexOf(`DO $guarda_${VERSAO}$`);
  const iCria = migration.indexOf(`DO $restricoes_${VERSAO}$`);
  const iConf = migration.indexOf(`DO $conferencia_${VERSAO}$`);
  assert.ok(iPre >= 0 && iPre < iGuarda && iGuarda < iCria && iCria < iConf);
  const pre = migration.slice(iPre, iGuarda);
  const guarda = migration.slice(iGuarda, iCria);
  const conf = migration.slice(iConf);
  assert.ok(pre.includes("B1_BASELINE_DIVERGENT"));
  assert.ok(guarda.includes("B1_BASELINE_DIVERGENT"));
  assert.ok(conf.includes(`conferencia ${VERSAO}`));
  const a193 = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  for (const a of ALVOS) {
    const def = emLiteral(a.def);
    for (const [nome, trecho] of [
      ["pre-voo", pre],
      ["conferencia", conf],
      ["rollback", rollback],
      ["193a", a193],
    ])
      assert.ok(trecho.includes(`'${def}'`), `${nome}: ${a.ck}`);
    // a guarda conta a mesma expressao da restricao (NULL nao conta)
    assert.ok(
      guarda.includes(`FROM public.${a.tabela} WHERE NOT (${a.regra})`),
      `guarda: ${a.ck}`,
    );
  }
  // o cabecalho traz a medicao previa, so leitura, para rodar a mao em cada loja
  for (const a of ALVOS)
    assert.ok(
      migration.includes(
        `--     (SELECT count(*) FROM public.${a.tabela} WHERE NOT (${a.regra}))`,
      ),
      a.tabela,
    );
});

Deno.test("1560: o rollback tira so as tres restricoes NOVAS, com pre-voo antes de apagar e conferencia final", () => {
  const c = codigo(rollback);
  assert.equal((limpo(rollback).match(/\bDROP\b/g) ?? []).length, ALVOS.length);
  for (const a of ALVOS)
    assert.ok(
      c.includes(
        `ALTER TABLE public.${a.tabela} DROP CONSTRAINT IF EXISTS ${a.ck};`,
      ),
      a.ck,
    );
  assert.doesNotMatch(c, /_nao_negativo/, "o rollback nao toca nas da 400");
  assert.doesNotMatch(
    limpo(rollback),
    /\b(INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|CREATE)\b(?!\s*(ON|TO)\b)/i,
  );
  const iPre = rollback.indexOf(`DO $preflight_rollback_${VERSAO}$`);
  const iApaga = rollback.indexOf("\nALTER TABLE public.store_config DROP");
  const iConf = rollback.indexOf(`DO $conferencia_rollback_${VERSAO}$`);
  assert.ok(iPre >= 0 && iPre < iApaga && iApaga < iConf);
  assert.ok(rollback.slice(iPre, iApaga).includes("B1_BASELINE_DIVERGENT"));
});

Deno.test("1560: publicacao — lote unico (193a/193b), rol fechado, consultas so de catalogo, workflows, release e prova viva no job do dinheiro", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) =>
    (p.versoes ?? []).includes(VERSAO),
  );
  assert.equal(lote.length, 1);
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  for (const campo of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert.ok(!(campo in lote[0]), campo);
  // lotes novos vao no fim, sem reordenar: depois deste so os das SUCESSORAS, na ordem delas
  assert.deepEqual(
    canais.provasDeObjetos
      .slice(-(SUCESSORAS.length + 1))
      .map((p) => p.consulta),
    [A, ...SUCESSORAS.map((s) => s.consulta)],
  );
  const politica = JSON.parse(lerRepo("scripts/frota/politica.json"));
  assert.ok(
    !politica.migrationsForaDaRelease.some((m) => m.versao === VERSAO),
    "estar no lote e fora da release daria duas decisoes",
  );
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const rpcCi = lerRepo(".github/workflows/rpc-ci.yml");
  for (const nome of [A, B]) {
    const sql = lerRepo(`scripts/publicacao/consultas/${nome}.sql`);
    assert.doesNotMatch(
      limpo(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.doesNotMatch(
      limpo(sql),
      /\bFROM\s+public\.(store_config|product_variants|coupons|produtos)\b/i,
      "so catalogo: nao le dado da loja",
    );
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.ok(rol, nome);
    assert.equal(new Set(rol).size, rol.length, `${nome}: item repetido`);
    for (const item of rol) assert.ok(sql.includes(`'${item}'`), item);
    assert.ok(
      lerRepo("scripts/frota/publicar-release.mjs").includes(`"${nome}"`),
    );
    assert.ok(
      lerRepo(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${nome}\n`,
      ),
    );
    assert.equal(rpcCi.split(`consultas/${nome}.sql`).length - 1, 2);
  }
  // a prova viva roda no job do dinheiro, num clone proprio, e esta na lista por nome e no LEIA-ME
  const inicio = rpcCi.indexOf("\n  contrato-dinheiro:\n");
  const fim = rpcCi.indexOf("\n  provas-informacionais:\n");
  assert.ok(
    rpcCi
      .slice(inicio, fim)
      .includes(`run: node tests/banco/rodar-isolado.cjs ${PROVA_VIVA}`),
  );
  assert.ok(
    lerRepo(
      "tests/migration_a_contestacao_decide_sob_a_trava_do_pedido_test.ts",
    ).includes(`"${PROVA_VIVA}"`),
  );
  assert.ok(lerRepo("tests/banco/LEIA-ME.md").includes(PROVA_VIVA.slice(12)));
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  assert.equal(new Map(Object.entries(VERIFICACOES)).get(NOME), undefined);
});

// A medicao 193m: quantos valores infinitos JA ESTAO guardados nas tres colunas, em cada loja, ANTES do apply (a guarda da
// migration recusaria a loja). Rol fechado com `ok` (contagem = 0), so contagens, a mesma regra da guarda; NAO e' portao.
const M = "193m-medir-infinitos-guardados";
const ITENS_193M = [
  "controle: a RLS nao vale para quem leu em store_config, product_variants e coupons (a contagem e da loja inteira)",
  "store_config.local_delivery_fee: linhas com Infinity ou -Infinity ja guardado",
  "product_variants.price_override: linhas com Infinity ou -Infinity ja guardado (NULL nao conta)",
  "coupons.value: linhas com Infinity ou -Infinity ja guardado",
];
Deno.test("1560: a medicao 193m — rol fechado so de contagens, a mesma regra da guarda, no menu e no rpc-ci, fora dos lotes", async () => {
  const {
    ROL_FECHADO_POR_CONSULTA,
    contarStatements,
    listarConsultas,
    veredictoDaConsulta,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("scripts/frota/publicar-release.mjs", DIR).href
  );
  assert.ok(listarConsultas().includes(M), `falta a consulta ${M}`);
  const sql = lerRepo(`scripts/publicacao/consultas/${M}.sql`);
  const semComentario = codigo(sql);
  assert.equal(contarStatements(sql), 1);
  assert.match(semComentario.trim(), /^WITH\b/);
  assert.doesNotMatch(
    limpo(sql),
    /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK|SET|BEGIN|COMMIT|INTO)\b/i,
  );
  // rol fechado: o mesmo rol no conferir-banco e no portao, item por item no texto
  assert.deepEqual(
    new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(M),
    ITENS_193M,
  );
  assert.ok(CONSULTAS_DE_ROL_FECHADO.has(M));
  for (const item of ITENS_193M) assert.ok(sql.includes(`'${item}'`), item);
  // so contagens: toda leitura de tabela da loja e' um count(*) com a regra EXATA da guarda (NULL, NaN e finito nao contam)
  const guarda = migration.slice(
    migration.indexOf(`DO $guarda_${VERSAO}$`),
    migration.indexOf(`DO $restricoes_${VERSAO}$`),
  );
  assert.equal(
    (semComentario.match(/\bFROM\s+public\./gi) ?? []).length,
    ALVOS.length,
  );
  for (const a of ALVOS) {
    const leitura = `(SELECT count(*) FROM public.${a.tabela} WHERE NOT (${a.regra}))::text`;
    assert.ok(semComentario.includes(leitura), `193m: ${a.tabela}`);
    assert.ok(
      guarda.includes(`FROM public.${a.tabela} WHERE NOT (${a.regra})`),
      `guarda: ${a.tabela}`,
    );
  }
  assert.doesNotMatch(
    semComentario,
    /\b(code|id|nome|name|store_name|description)\b\s*(,|FROM|::)/i,
  );
  assert.ok(semComentario.includes("COALESCE(vivo = esperado, false) AS ok"));
  // o veredito: tudo 0 = ok_false=0 com rol=ok; uma coluna com 1 = ok_false=1, ainda rol=ok (a resposta veio inteira)
  const linhas = ITENS_193M.map((item, i) => ({
    item,
    esperado: i === 0 ? "sim" : "0",
    vivo: i === 0 ? "sim" : "0",
    ok: true,
  }));
  const veredito = (l) =>
    veredictoDaConsulta({
      consulta: M,
      ref: "aaaaaaaaaaaaaaaaaaaa",
      linhas: l,
    });
  assert.ok(
    veredito(linhas).endsWith("linhas=4 ok_false=0 ok_nao_booleano=0 rol=ok"),
  );
  const comUm = linhas.map((l, i) =>
    i === 1 ? { ...l, vivo: "1", ok: false } : l,
  );
  assert.ok(
    veredito(comUm).endsWith("linhas=4 ok_false=1 ok_nao_booleano=0 rol=ok"),
  );
  assert.ok(veredito(linhas.slice(1)).endsWith("rol=invalido"));
  // menu, rpc-ci (as duas listas de paths) e a prova viva que a EXECUTA
  assert.ok(
    lerRepo(".github/workflows/conferir-banco-da-loja.yml").includes(
      `- ${M}\n`,
    ),
  );
  assert.equal(
    lerRepo(".github/workflows/rpc-ci.yml").split(
      `"scripts/publicacao/consultas/${M}.sql"`,
    ).length - 1,
    2,
  );
  assert.ok(lerRepo(PROVA_VIVA).includes(`"${M}"`));
  // medicao, nao portao: nenhum lote do canais-de-backend.json a cita (a decisao de tirar da release e' de quem le)
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  for (const p of canais.provasDeObjetos)
    assert.ok(
      ![
        p.consulta,
        p.ausenciaConfirmadaPor,
        ...(p.conferenciasAntesDoApply ?? []),
      ].includes(M),
      p.consulta,
    );
});
