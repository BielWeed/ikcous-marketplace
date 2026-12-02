// @ts-nocheck
/**
 * O mapa VERIFICACOES contra o .sql de CADA migration — scripts/db-apply.cjs
 *
 * O ERRO DE MÉTODO QUE ESTE ARQUIVO FECHA: as contagens do mapa são fáceis de
 * medir no lugar errado. O contrato de cada entrada é o corpo que AQUELA
 * migration cria — não o corpo vivo da função no banco. Quando uma migration
 * posterior redefine a mesma função (confirmar_pagamento em 20260808000000 e
 * de novo em 20260810000000; pagamentos_a_reconciliar em 20260808000100 e de
 * novo em 20260812000000; expirar_pedidos_vencidos em 20260807000000 e de novo
 * em 20260901000000), o corpo vivo é o da ÚLTIMA, e um número medido ali
 * descreve o objeto errado.
 *
 * O estrago é fail-closed e caro: aplicar a migration sozinha faz o db-apply
 * gritar "ATENÇÃO" e apontar o arquivo de rollback para uma aplicação
 * CORRETA — depois do COMMIT do passo 2, com quem lê o terminal decidindo ali
 * se desfaz. Já aconteceu duas vezes nesta linha de trabalho.
 *
 * Este teste é a régua que faltava: cada marcador é conferido contra o .sql da
 * própria migration, offline, de graça, no `npm run test:unit`, sem chegar
 * perto de um banco.
 *
 * SOBRE A CIRCULARIDADE: derivar a contagem do .sql e conferir contra o mesmo
 * .sql é circular no instante em que se escreve — e não é aí que este teste
 * vale. Ele vale DEPOIS: no dia em que alguém edita o .sql, escreve marcador
 * novo com número errado, ou reordena o WHERE. Por isso os números não foram
 * gerados por este laço: cada duplicata foi aberta no arquivo e olhada, uma a
 * uma, para decidir se a segunda ocorrência era CÓDIGO (vira contagem) ou
 * COMENTÁRIO (vira marcador contíguo — ver o teste dos endurecidos no fim).
 */
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const {
  VERIFICACOES,
  avaliarChecagem,
  buscarDef,
  conferirMarcador,
  checagemBemFormada,
} = require("../scripts/db-apply.cjs");

const PASTA_MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

/**
 * O que foi medido à mão em 20/08/2026, arquivo por arquivo. É PISO, não
 * igualdade: se o laço começar a pular entrada do mapa, o número desaba e o
 * teste reprova em vez de imprimir "nada divergiu" — que é exatamente o mesmo
 * resultado de um extrator quebrado. Apagar entrada do mapa também reprova
 * aqui, e é para isso que o piso existe.
 *
 * Subiu de 22/85 para 25/97 em 20/08/2026, com a entrada nova da
 * 20260729000002 (3 checagens, 10 marcadores) e o bloco de frete grátis
 * acrescentado nas duas checagens da 20260821000200 (+2).
 */
const CHECAGENS_MEDIDAS = 25;
// 97 -> 99: dois marcadores contiguos a mais em `is_local_cep`, para os dois
// ramos que a contagem de `RETURN true;` sozinha nao protegia.
const MARCADORES_MEDIDOS = 99;

/** Uma entrada do mapa vira sempre uma lista de checagens. */
const checagensDe = (registro) =>
  Array.isArray(registro) ? registro : [registro];

function lerMigration(arquivo) {
  // ⚠️ Dois caminhos, de propósito (PR 320, mergeado 28/08): migrations
  // PRE-baseline foram movidas para `_arquivadas/` na `develop`, e o mapa
  // VERIFICACOES referencia as duas origens — 3 das entradas (29/07) vivem em
  // `_arquivadas/` hoje. Tenta a raiz primeiro; sem o fallback, o teste
  // reprova ALTO em arquivo que existe e que continua sendo conferido.
  const caminhos = [
    new URL(arquivo, PASTA_MIGRATIONS),
    new URL(`_arquivadas/${arquivo}`, PASTA_MIGRATIONS),
  ];
  let ultimoErro;
  for (const caminho of caminhos) {
    try {
      return Deno.readTextFileSync(caminho);
    } catch (erro) {
      ultimoErro = erro;
    }
  }
  // Falha ALTA, nunca `skip`: entrada no mapa apontando para arquivo que não
  // existe em lugar nenhum quer dizer que ninguém está conferindo aquela
  // migration.
  throw new Error(
    `${arquivo}: o mapa VERIFICACOES tem entrada para esta migration, mas o arquivo não está em supabase/migrations/ nem em supabase/migrations/_arquivadas/ (${ultimoErro?.message})`,
  );
}

/**
 * Corpos de função de um .sql, por nome — o texto ENTRE os dollar-quotes.
 *
 * Precisa entender dollar-quote porque os arquivos usam rótulos diferentes
 * (`$function$`, `$candidatos$`, `$expirar$`, `$$`), e porque um rótulo
 * diferente pode aparecer ANINHADO dentro do corpo (`$cron$` dentro de `$$`) —
 * o corpo só termina no MESMO rótulo que o abriu.
 *
 * Devolve lista por nome: um arquivo pode criar mais de uma função, e nada
 * impede que crie a mesma duas vezes. Quem decide o que fazer com isso é o
 * chamador — aqui não se escolhe uma calada.
 */
function corposDeFuncao(sql) {
  // Rollback EMBUTIDO como comentário não é uma definição ativa (280).
  const texto = sql
    .replace(/\r\n/g, "\n")
    .replace(/^-- INICIO DO ROLLBACK\n[\s\S]*?^-- FIM DO ROLLBACK/gm, "");
  const corpos = new Map();
  const deCabecalhoEmComentario = new Map();
  // Literais dentro da função de propósito: `new RegExp` acorda o
  // security/detect-non-literal-regexp, e um literal reavaliado a cada chamada
  // já nasce com `lastIndex` zerado.
  // `CREATE FUNCTION` puro tambem conta (20261238000000 NASCE a funcao do gatilho; o pre-voo recusa se ela ja existe).
  // (Duas alternativas em vez de um grupo opcional: o grupo opcional com `\s+` dentro dá altura de estrela 2 e o
  // security/detect-unsafe-regex o acusa; a alternância casa o mesmo texto.)
  const abertura =
    /(?:CREATE\s+OR\s+REPLACE|CREATE)\s+FUNCTION\s+(?:public\.)?(\w+)/gi;
  let cabecalho = abertura.exec(texto);
  while (cabecalho) {
    const rotulo = /\$\w*\$/g;
    rotulo.lastIndex = cabecalho.index + cabecalho[0].length;
    const abre = rotulo.exec(texto);
    if (abre) {
      const inicio = abre.index + abre[0].length;
      const fim = texto.indexOf(abre[0], inicio);
      if (fim !== -1) {
        const lista = corpos.get(cabecalho[1]) ?? [];
        const deComentario = deCabecalhoEmComentario.get(cabecalho[1]) ?? [];
        // Do CABEÇALHO até o fechamento da dollar-quote — o mesmo recorte que
        // `pg_get_functiondef` devolve, e que é o que a ferramenta compara.
        // Ver o comentário de corpoDaMigration: medir só o miolo faria esta
        // régua discordar da ferramenta em marcador que toca a assinatura.
        lista.push(texto.slice(cabecalho.index, fim + abre[0].length));
        corpos.set(cabecalho[1], lista);
        // O cabecalho dessa "definicao" esta numa linha de COMENTARIO (`--`)? Entao e' prosa da migration, nao codigo.
        const inicioDaLinha = texto.lastIndexOf("\n", cabecalho.index) + 1;
        deComentario.push(
          texto.slice(inicioDaLinha, cabecalho.index).includes("--"),
        );
        deCabecalhoEmComentario.set(cabecalho[1], deComentario);
        // Retoma DEPOIS do corpo: um `CREATE OR REPLACE FUNCTION` citado
        // dentro do próprio corpo não pode virar uma segunda definição.
        abertura.lastIndex = fim + abre[0].length;
      }
    }
    cabecalho = abertura.exec(texto);
  }
  // O cabecalho de uma migration descreve "CREATE OR REPLACE FUNCTION x()" em prosa (20261694000000, linha 17). A varredura acima toma a
  // prosa por definicao e, se houver um bloco `$label$` antes do codigo (o pre-voo), o span da prosa fecha ANTES do CREATE de verdade,
  // e a mesma funcao aparece duas vezes. Quando EXISTE uma definicao em codigo da mesma funcao, a de comentario e' descartada. Quando a
  // prosa e' a unica "definicao" (20261163000000: o span dela engole o codigo), segue como antes: o mapa dessa entrada foi calibrado
  // assim e nao e' esta varredura que o muda.
  for (const [nome, lista] of corpos) {
    const flags = deCabecalhoEmComentario.get(nome);
    if (flags.some((deComentario) => !deComentario)) {
      corpos.set(nome, lista.filter((_, i) => !flags[i]));
    }
  }
  return corpos;
}

/**
 * O corpo único da função que a migration cria. Falha alto em vez de escolher.
 *
 * ⚠️ Devolve CABEÇALHO + CORPO, não só o miolo entre as dollar-quotes, porque
 * é isso que a ferramenta compara: `conferirMarcador` recebe a saída inteira
 * de `pg_get_functiondef`, que traz assinatura, `RETURNS`, `LANGUAGE`,
 * `SECURITY DEFINER` e `SET search_path` antes do corpo.
 *
 * Se esta régua medisse só o miolo, ela e a ferramenta discordariam sobre
 * marcador que toca o cabeçalho — um `"SECURITY DEFINER"` ou `"RETURNS TABLE"`
 * casaria N vezes aqui e N+1 no banco, o teste aprovaria, e o db-apply diria
 * A MAIS **depois do COMMIT**. Que é exatamente a falha que este arquivo
 * existe para impedir. Medido em 20/08/2026: 0 marcadores do mapa tocam o
 * cabeçalho hoje — a diferença é latente, não ativa, e é por isso que ela
 * precisa estar fechada agora e não quando aparecer.
 */
Deno.test("o extrator ignora CREATE FUNCTION no rollback comentado da 280 e mantém comentários do corpo ativo", () => {
  const sql = lerMigration(
    "20261280000000_o_balcao_registra_so_o_total_conferido.sql",
  );
  const corpos = corposDeFuncao(sql).get("registrar_venda_presencial") ?? [];
  assertEquals(corpos.length, 1, "rollback comentado não é sobrecarga ativa");
  assertStringIncludes(corpos[0], "p_total_esperado numeric DEFAULT NULL");
  assertStringIncludes(corpos[0], "-- (1) O GATE VEM ANTES");
});

Deno.test("5600: verifica os marcadores com a rotina original ou a delegação da 5700", async () => {
  const primeira = "20261405600000_cancelar_retirada_pronta.sql";
  const segunda =
    "20261405700000_cancelar_pedido_do_painel_confere_a_etapa.sql";
  const [checagem] = VERIFICACOES[primeira];
  const funcao = "pedido__mudar_status";
  const interna = "pedido__mudar_status_com_etapa";
  const original = corpoDaMigration(primeira, funcao);
  const casca = corpoDaMigration(segunda, funcao);
  const sucessora = corpoDaMigration(segunda, interna);

  for (const [def, internaDef, chamadasEsperadas, resultado] of [
    [original, undefined, [funcao], "verificada"],
    [casca, sucessora, [funcao, interna], "verificada"],
    [casca, undefined, [funcao, interna], "falhou"],
    ["corpo inesperado", sucessora, [funcao], "falhou"],
  ]) {
    const chamadas: string[] = [];
    const cliente = {
      query(_sql: string, [nome]: [string]) {
        chamadas.push(nome);
        const encontrada = nome === funcao ? def : internaDef;
        return Promise.resolve({
          rows: encontrada ? [{ def: encontrada }] : [],
        });
      },
    };
    const corpo = await buscarDef(cliente, checagem);
    assertEquals(chamadas, chamadasEsperadas);
    assertEquals(avaliarChecagem(corpo, checagem).situacao, resultado);
  }
});

function corpoDaMigration(arquivo, funcao) {
  const corpos = corposDeFuncao(lerMigration(arquivo));
  const definicoes = corpos.get(funcao) ?? [];
  assertEquals(
    definicoes.length,
    1,
    `${arquivo}: esperava exatamente 1 CREATE [OR REPLACE] FUNCTION de ${funcao}, achei ${definicoes.length}. Este arquivo cria: ${[...corpos.keys()].join(", ") || "nenhuma função"}`,
  );
  return definicoes[0];
}

/**
 * Como `corpoDaMigration`, mas aceita SOBRECARGAS: a migration que troca o corpo de DUAS assinaturas da MESMA função
 * (20261240000000: `answer_question_atomic(uuid,text)` e `(uuid,text,uuid)`) tem dois `CREATE OR REPLACE` do mesmo nome.
 * Só vale quando as assinaturas são DISTINTAS; a mesma função criada duas vezes com a mesma assinatura continua
 * reprovando, pela mensagem de `corpoDaMigration`. O db-apply lê UMA das sobrecargas (a primeira que o catálogo devolve),
 * então cada marcador do mapa tem de casar na contagem declarada em CADA uma delas — é isso que esta varredura exige.
 */
function corposDaMigration(arquivo, funcao) {
  const definicoes = corposDeFuncao(lerMigration(arquivo)).get(funcao) ?? [];
  if (definicoes.length > 1) {
    const sobrecargas = definicoes.map((corpo) => ({
      corpo,
      assinatura: corpo.slice(0, corpo.indexOf(")") + 1),
    }));
    if (
      new Set(sobrecargas.map((o) => o.assinatura)).size === sobrecargas.length
    ) {
      return sobrecargas;
    }
  }
  return [{ corpo: corpoDaMigration(arquivo, funcao), assinatura: null }];
}

const SQL_SINTETICO = `-- Rascunho velho, fora de qualquer funcao: SELECT ANTIGO FROM x;
CREATE OR REPLACE FUNCTION public.uma()
RETURNS void LANGUAGE plpgsql AS $function$
BEGIN
  -- comentario DENTRO do corpo
  PERFORM 1;
END
$function$;

CREATE OR REPLACE FUNCTION public.outra()
RETURNS TABLE (x int) LANGUAGE sql AS $candidatos$
    SELECT 1;
$candidatos$;

CREATE OR REPLACE FUNCTION public.terceira() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM cron.schedule('j', '* * * * *', $cron$ SELECT 1; $cron$);
END
$$;
`;

// --------------------------------------------------------------------------
// Os controles do extrator, na MESMA rodada da medição. Sem eles, "nada
// divergiu" é indistinguível de um extrator que devolve corpo vazio (ou o
// arquivo inteiro) para tudo.
// --------------------------------------------------------------------------

Deno.test("o extrator ignora CREATE FUNCTION citado em COMENTARIO fora de corpo (cabecalho de migration)", () => {
  // O cabecalho de uma migration descreve "CREATE OR REPLACE FUNCTION x()" em prosa (20261694000000 faz isso na linha 17). Sem esta
  // guarda o extrator conta a prosa como uma SEGUNDA definicao de x e o teste grande reprova uma migration correta: o que define uma
  // funcao e' o CODIGO, nao o comentario que a descreve.
  const sql = `-- Migration X
--   2. CREATE OR REPLACE FUNCTION public.nova() RETURNS bigint: plpgsql, STABLE
DO $preflight$
BEGIN
  PERFORM 1;
END $preflight$;

CREATE OR REPLACE FUNCTION public.nova()
RETURNS bigint LANGUAGE plpgsql AS $nova$
BEGIN
  -- CREATE OR REPLACE FUNCTION public.nova() citado dentro do corpo
  RETURN 1;
END;
$nova$;
`;
  const corpos = corposDeFuncao(sql);
  assertEquals([...corpos.keys()], ["nova"]);
  assertEquals(corpos.get("nova").length, 1);
  // E a unica definicao e' a de CODIGO, com o corpo dela (nao o do bloco de pre-voo).
  assertStringIncludes(corpos.get("nova")[0], "RETURN 1;");
  assert(
    !corpos.get("nova")[0].includes("PERFORM 1;"),
    "o extrator tomou o bloco de pre-voo como corpo da funcao",
  );
});

Deno.test("o extrator de corpo entende os dollar-quotes do Postgres", async (t) => {
  const sintetico = corposDeFuncao(SQL_SINTETICO);

  await t.step("acha as três funções, com rótulos diferentes", () => {
    assertEquals([...sintetico.keys()], ["uma", "outra", "terceira"]);
    for (const nome of ["uma", "outra", "terceira"]) {
      assertEquals(sintetico.get(nome).length, 1);
    }
  });

  await t.step("o corpo é o que está ENTRE os rótulos", () => {
    assertStringIncludes(sintetico.get("uma")[0], "PERFORM 1;");
    // Se o extrator devolvesse o arquivo inteiro, tudo casaria sempre e o
    // teste grande abaixo viraria enfeite.
    assert(
      !sintetico.get("uma")[0].includes("SELECT ANTIGO"),
      "o extrator arrastou texto de FORA do corpo",
    );
    assert(
      !sintetico.get("uma")[0].includes("SELECT 1;"),
      "o extrator arrastou o corpo da função seguinte",
    );
  });

  await t.step("rótulo aninhado diferente não encerra o corpo", () => {
    assertStringIncludes(
      sintetico.get("terceira")[0],
      "$cron$ SELECT 1; $cron$",
    );
  });

  await t.step("o extrator PRESERVA comentário dentro do corpo", () => {
    // Controle da classe que o teste dos endurecidos exercita: lá se afirma
    // que um texto aparece 2x porque a segunda ocorrência é COMENTÁRIO. Se o
    // extrator estivesse comendo comentário, aquela afirmação passaria a se
    // apoiar em nada — e o marcador contíguo perderia o motivo em silêncio.
    assertStringIncludes(sintetico.get("uma")[0], "-- comentario DENTRO");
  });

  await t.step("controle positivo num .sql de verdade", () => {
    const corpo = corpoDaMigration(
      "20260808000100_reconciliacao.sql",
      "pagamentos_a_reconciliar",
    );
    assertEquals(conferirMarcador(corpo, "ORDER BY expires_at DESC").achou, 1);
  });

  await t.step("controle positivo de COMENTÁRIO num .sql de verdade", () => {
    // Mesma classe do passo sintético, agora no material real: um marcador
    // feito só de comentário casa no corpo extraído.
    const corpo = corpoDaMigration(
      "20260807000000_reserva_com_expiracao.sql",
      "expirar_pedidos_vencidos",
    );
    assertEquals(
      conferirMarcador(corpo, "-- FOR UPDATE SKIP LOCKED protege contra OUTRA")
        .achou,
      1,
    );
  });

  await t.step("controle negativo: texto inventado NÃO casa", () => {
    const corpo = corpoDaMigration(
      "20260808000100_reconciliacao.sql",
      "pagamentos_a_reconciliar",
    );
    const r = conferirMarcador(corpo, "ORDER BY expires_at CRESCENTE");
    assertEquals(r.achou, 0);
    assert(!r.ok);
  });
});

// --------------------------------------------------------------------------
// A varredura: TODO marcador do mapa, contra o .sql da própria migration.
// --------------------------------------------------------------------------

Deno.test("cada marcador do mapa casa no .sql da própria migration, na contagem declarada", () => {
  const divergencias = [];
  let checagensConferidas = 0;
  let marcadoresConferidos = 0;

  for (const [arquivo, registro] of Object.entries(VERIFICACOES)) {
    for (const checagem of checagensDe(registro)) {
      // Entrada malformada no mapa vira "pulada" no db-apply — e "pulada" é
      // silenciosa o bastante para o mapa inteiro parar de ser conferido sem
      // ninguém notar. Aqui ela reprova, offline, antes de qualquer banco.
      assert(
        checagemBemFormada(checagem),
        `${arquivo}: entrada malformada no mapa — o db-apply a trataria como "sem verificação"`,
      );
      const definicoes = corposDaMigration(arquivo, checagem.funcao);
      checagensConferidas += 1;
      for (const marcador of checagem.esperado) {
        marcadoresConferidos += 1;
        for (const { corpo, assinatura } of definicoes) {
          const r = conferirMarcador(corpo, marcador);
          if (r.ok) continue;
          const sobrecarga = assinatura
            ? ` [${assinatura.slice(assinatura.indexOf("("))}]`
            : "";
          divergencias.push(
            `${arquivo} / ${checagem.funcao}${sobrecarga}: aparece ${r.achou}x no corpo da função, o mapa declara ${r.esperado}x — ${JSON.stringify(r.texto.slice(0, 70))}`,
          );
        }
      }
    }
  }

  // O denominador ao lado do resultado: "0 divergências" só vale acompanhado
  // de quanto foi efetivamente olhado.
  console.log(
    `[mapa x .sql] ${checagensConferidas} checagens, ${marcadoresConferidos} marcadores conferidos, ${divergencias.length} divergência(s)`,
  );
  assert(
    checagensConferidas >= CHECAGENS_MEDIDAS,
    `só ${checagensConferidas} checagens conferidas, contra ${CHECAGENS_MEDIDAS} medidas em 20/08/2026 — sumiu entrada do mapa, ou o laço está pulando`,
  );
  assert(
    marcadoresConferidos >= MARCADORES_MEDIDOS,
    `só ${marcadoresConferidos} marcadores conferidos, contra ${MARCADORES_MEDIDOS} medidos em 20/08/2026 — sumiu marcador do mapa, ou o laço está pulando`,
  );
  assertEquals(
    divergencias,
    [],
    `\nO mapa declara contagem que o .sql da migration não tem:\n   ${divergencias.join("\n   ")}\n`,
  );
});

// --------------------------------------------------------------------------
// Os cinco que viraram CONTAGEM: aparecem mais de uma vez no arquivo que os
// cria, e todas as ocorrências são CÓDIGO que precisa sobreviver ao REPLACE.
// --------------------------------------------------------------------------

Deno.test("as contagens acima de 1 batem com o arquivo da própria migration", () => {
  const medidos = [
    [
      "20260819000000_identidade_da_loja.sql",
      "upsert_store_config",
      "config_json->>'store_name'",
      2,
    ],
    [
      "20260819000000_identidade_da_loja.sql",
      "upsert_store_config",
      "config_json->>'store_city'",
      2,
    ],
    [
      "20260819000000_identidade_da_loja.sql",
      "upsert_store_config",
      "config_json->>'store_state'",
      2,
    ],
    [
      "20260821000200_cupom_sem_limite_e_ilimitado.sql",
      "create_marketplace_order_v23",
      "Estoque insuficiente para o produto",
      3,
    ],
    [
      "20260822000100_analitico_conta_so_dinheiro_reconhecido.sql",
      "get_admin_analytics_v2",
      "AND (o.payment_status IS NULL OR o.payment_status IN ('pago', 'pago_apos_expirar'))",
      3,
    ],
  ];

  // Map em vez de índice por variável: `VERIFICACOES[arquivo]` dispara
  // security/detect-object-injection no eslint, e warning novo reprova o CI.
  const mapa = new Map(Object.entries(VERIFICACOES));

  for (const [arquivo, funcao, texto, vezes] of medidos) {
    const checagem = checagensDe(mapa.get(arquivo)).find(
      (c) => c.funcao === funcao,
    );
    assert(checagem, `${arquivo}: sem checagem para ${funcao}`);
    const marcador = checagem.esperado.find((m) => m?.texto === texto);
    assert(
      marcador,
      `${arquivo}/${funcao}: marcador voltou a ser string (que vale 1) e o furo volta com ele: ${texto}`,
    );
    assertEquals(marcador.vezes, vezes, `${arquivo}/${funcao}: ${texto}`);
    // E o número não é folclore herdado de uma medição antiga: ele é conferido
    // agora, contra o corpo que ESTA migration cria.
    assertEquals(
      conferirMarcador(corpoDaMigration(arquivo, funcao), texto).achou,
      vezes,
      `${arquivo}/${funcao}: o mapa declara ${vezes}x, o arquivo diz outra coisa — ${texto}`,
    );
  }
});

// --------------------------------------------------------------------------
// Os que NÃO viraram contagem: a segunda ocorrência é COMENTÁRIO ou texto
// cosmético. Contagem resolveria o furo e abriria outro — `vezes: 2` amarra a
// checagem à REDAÇÃO de um comentário, e editar prosa (ato inofensivo) passa a
// reprovar código correto. Marcador contíguo prende o código e deixa a prosa
// livre.
// --------------------------------------------------------------------------

Deno.test("os marcadores endurecidos não voltam a ser o texto fraco", () => {
  const endurecidos = [
    [
      "20260807000000_reserva_com_expiracao.sql",
      "expirar_pedidos_vencidos",
      "FOR UPDATE SKIP LOCKED",
      "AND expires_at < now()\n        FOR UPDATE SKIP LOCKED",
    ],
    [
      "20260901000000_devolver_uso_de_cupom_ao_desfazer_pedido.sql",
      "expirar_pedidos_vencidos",
      "FOR UPDATE SKIP LOCKED",
      "AND expires_at < now()\n        FOR UPDATE SKIP LOCKED",
    ],
    [
      "20260820000000_otp_v2_devolve_o_codigo.sql",
      "generate_order_otp_v2",
      "INTERVAL '60 seconds'",
      "AND created_at > NOW() - INTERVAL '60 seconds'",
    ],
    [
      "20260808000100_reconciliacao.sql",
      "pagamentos_a_reconciliar",
      "AND paid_at IS NULL",
      "AND gateway_payment_id IS NOT NULL\n       AND paid_at IS NULL",
    ],
  ];

  const mapa = new Map(Object.entries(VERIFICACOES));

  for (const [arquivo, funcao, fraco, forte] of endurecidos) {
    const checagem = checagensDe(mapa.get(arquivo)).find(
      (c) => c.funcao === funcao,
    );
    assert(checagem, `${arquivo}: sem checagem para ${funcao}`);

    const textos = checagem.esperado.map((m) =>
      typeof m === "string" ? m : m?.texto,
    );

    assert(
      textos.includes(forte),
      `${arquivo}/${funcao}: sumiu o marcador contíguo: ${forte}`,
    );
    assert(
      !textos.includes(fraco),
      `${arquivo}/${funcao}: o texto fraco voltou como marcador solto: ${fraco}`,
    );
    // E o forte tem de CONTER o fraco: se alguém "endurecer" para um trecho
    // que nem fala do mecanismo, o marcador deixa de provar o que dizia.
    assert(
      forte.includes(fraco),
      `${arquivo}/${funcao}: o marcador contíguo não cobre ${fraco}`,
    );

    // A EVIDÊNCIA, medida agora no corpo que esta migration cria — sem ela as
    // três linhas acima são só declaração, e declaração errada foi exatamente
    // o defeito que este trabalho inteiro existe para não repetir.
    const corpo = corpoDaMigration(arquivo, funcao);
    assert(
      conferirMarcador(corpo, fraco).achou > 1,
      `${arquivo}/${funcao}: o texto fraco aparece uma vez só — o endurecimento perdeu o motivo: ${fraco}`,
    );
    assertEquals(
      conferirMarcador(corpo, forte).achou,
      1,
      `${arquivo}/${funcao}: o marcador contíguo tem de casar exatamente 1x: ${forte}`,
    );
    // E ele é feito de CÓDIGO: marcador que atravessa comentário volta a
    // amarrar a checagem à prosa, que é de onde estávamos saindo.
    assert(
      !forte.includes("--"),
      `${arquivo}/${funcao}: o marcador contíguo atravessa comentário: ${forte}`,
    );
  }
});

// --------------------------------------------------------------------------
// A regra de FRETE GRÁTIS, e o segundo erro de método que este arquivo fecha:
// medir o marcador certo contra o OBJETO errado.
//
// A 20260729000002 criou a v23 e reescreveu a v22 como FACHADA — de lá para
// cá quem carrega a regra do dinheiro é a v23 (e a v24), que é o que
// `src/hooks/useOrders.ts` chama. Os marcadores que guardavam a regra
// apontavam para a v22, cujo corpo vivo hoje é `RETURN
// public.create_marketplace_order_v23(...)` e mais nada: um CREATE OR REPLACE
// futuro podia derrubar o frete grátis do caminho vivo com o mapa inteiro
// dizendo "ok", e isso viaja para toda loja clonada deste repositório.
//
// A entrada da 20260729000000 NÃO se reaponta: ela descreve corretamente o
// corpo que ELA cria (histórico), e é contra esse .sql que a varredura acima
// a confere. Reapontá-la para o corpo vivo seria trocar uma entrada certa por
// uma errada.
// --------------------------------------------------------------------------

const MIGRATION_DA_V23 = "20260729000002_shipping_quote_validation_v23.sql";
const MIGRATION_DO_CUPOM = "20260821000200_cupom_sem_limite_e_ilimitado.sql";

/** O que prova que a v22 continua DELEGANDO, em vez de ter cópia própria da regra. */
// Colado no BEGIN, e nao o `RETURN ...` solto: solto ele prova que a
// delegacao EXISTE, nao que ela e' a UNICA coisa que o corpo faz. Uma v22 que
// ganhasse um INSERT proprio entre o BEGIN e o RETURN passava como
// "verificada" com o marcador solto — e gravaria o pedido duas vezes.
const MARCADOR_DELEGACAO =
  "BEGIN\n    RETURN public.create_marketplace_order_v23(";
const DELEGACAO_SOLTA = "RETURN public.create_marketplace_order_v23(";

// Os dois textos SOLTOS que guardavam a regra até aqui. Eles provam que o
// texto existe em ALGUM ponto da função — não que um governa o outro. Ficam
// nomeados para servir de controle negativo (a v22 não os tem) e para travar
// que NÃO voltem como marcador solto nas entradas do caminho vivo.
const FRETE_TEXTO_FRACO_SENTINELA =
  "NULLIF(v_store_config.free_shipping_min, 0)";
const FRETE_TEXTO_FRACO_PARIDADE =
  "v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min";

/**
 * O bloco CONTÍGUO que substitui os dois soltos nas três checagens do caminho
 * vivo. Medido em 20/08/2026: idêntico caractere a caractere e 1x em cada um
 * dos três corpos, sem atravessar comentário.
 */
const FRETE_BLOCO = `    v_free_shipping_min := COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 999999);

    IF v_has_free_shipping_item = true
       OR (v_user_id IS NOT NULL AND v_calculated_subtotal >= v_free_shipping_min)
    THEN
        v_shipping_validated := 0;`;

/**
 * M3 — a mutação que decide se o bloco vale alguma coisa: troca a sentinela
 * `999999` (que faz `free_shipping_min = 0` significar "frete grátis
 * DESLIGADO") por `0`, que faz o mesmo campo significar "grátis a partir de
 * R$ 0". Loja com frete grátis desligado passa a dar frete zero para qualquer
 * cliente logado, com qualquer carrinho (`10 >= 0`).
 *
 * É a mutação que a contagem exata NÃO pega: os dois textos fracos continuam
 * casando 1x cada, `ok=true`, e a loja para de cobrar frete. Só o bloco, que
 * ATRAVESSA a sentinela, acusa.
 *
 * Devolve o corpo INALTERADO quando o trecho não existe — quem chama tem de
 * provar que a sabotagem entrou antes de concluir qualquer coisa do resultado.
 */
function aplicarMutacaoM3(corpo) {
  return corpo.replace(
    "COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 999999)",
    "COALESCE(NULLIF(v_store_config.free_shipping_min, 0), 0)",
  );
}

Deno.test("a v22 vira fachada na 20260729000002, e o mapa confere a DELEGAÇÃO", async (t) => {
  const mapa = new Map(Object.entries(VERIFICACOES));

  await t.step(
    "a entrada existe e tem as TRÊS checagens que a migration cria",
    () => {
      // Esta migration cria três funções. Com só duas cobertas, a última linha
      // do terminal deixaria de dizer "1 migration ficou SEM CONFERÊNCIA
      // AUTOMÁTICA" e passaria a dizer "Tudo aplicado e verificado" — um aviso
      // honesto trocado por uma afirmação falsa, DEPOIS do COMMIT.
      const checagens = checagensDe(mapa.get(MIGRATION_DA_V23));
      assertEquals(checagens.length, 3);
      assertEquals(checagens.map((c) => c.funcao).sort(), [
        "create_marketplace_order_v22",
        "create_marketplace_order_v23",
        "is_local_cep",
      ]);
    },
  );

  await t.step("a checagem da v22 é a da delegação, e ela casa 1x", () => {
    const checagem = checagensDe(mapa.get(MIGRATION_DA_V23)).find(
      (c) => c.funcao === "create_marketplace_order_v22",
    );
    assert(checagem, "sem checagem para create_marketplace_order_v22");
    const textos = checagem.esperado.map((m) =>
      typeof m === "string" ? m : m?.texto,
    );
    assert(
      textos.includes(MARCADOR_DELEGACAO),
      `checagem da v22 sem o marcador de delegação: ${JSON.stringify(textos)}`,
    );
    // A direção que importa: o texto FRACO não pode voltar sozinho. Ele casa
    // no mesmo lugar, então trocar o contíguo por ele não quebra nada — só
    // deixa de provar que a delegação é a PRIMEIRA coisa do corpo.
    assert(
      !textos.includes(DELEGACAO_SOLTA),
      `o marcador solto da delegação voltou — ele aprova uma v22 com lógica própria antes de delegar: ${JSON.stringify(textos)}`,
    );
    assertEquals(
      conferirMarcador(
        corpoDaMigration(MIGRATION_DA_V23, "create_marketplace_order_v22"),
        MARCADOR_DELEGACAO,
      ).achou,
      1,
    );
  });

  await t.step(
    "controle negativo: o corpo da v22 desta migration NÃO tem mais a regra",
    () => {
      // É isto que prova que a v22 virou fachada — e não que o extrator
      // devolveu corpo vazio para tudo, caso em que os dois zeros abaixo
      // sairiam iguais sem provar nada.
      const corpo = corpoDaMigration(
        MIGRATION_DA_V23,
        "create_marketplace_order_v22",
      );
      assert(corpo.length > 0, "corpo da v22 veio vazio — extrator quebrado");
      assertEquals(
        conferirMarcador(corpo, FRETE_TEXTO_FRACO_SENTINELA).achou,
        0,
      );
      assertEquals(
        conferirMarcador(corpo, FRETE_TEXTO_FRACO_PARIDADE).achou,
        0,
      );
      // Controle POSITIVO na mesma rodada: a regra não sumiu do arquivo, ela
      // MUDOU DE FUNÇÃO. Sem esta linha, "0 ocorrências" na v22 é o mesmo
      // resultado de um extrator quebrado.
      assertEquals(
        conferirMarcador(
          corpoDaMigration(MIGRATION_DA_V23, "create_marketplace_order_v23"),
          FRETE_TEXTO_FRACO_PARIDADE,
        ).achou,
        1,
      );
    },
  );
});

Deno.test("o bloco de frete grátis guarda as três checagens do caminho vivo", async (t) => {
  const mapa = new Map(Object.entries(VERIFICACOES));
  const ALVOS = [
    [MIGRATION_DA_V23, "create_marketplace_order_v23"],
    [MIGRATION_DO_CUPOM, "create_marketplace_order_v23"],
    [MIGRATION_DO_CUPOM, "create_marketplace_order_v24"],
  ];

  for (const [arquivo, funcao] of ALVOS) {
    await t.step(
      `${arquivo} / ${funcao}: o mapa declara o BLOCO, não os dois textos soltos`,
      () => {
        const checagem = checagensDe(mapa.get(arquivo)).find(
          (c) => c.funcao === funcao,
        );
        assert(checagem, `${arquivo}: sem checagem para ${funcao}`);
        const textos = checagem.esperado.map((m) =>
          typeof m === "string" ? m : m?.texto,
        );
        assert(
          textos.includes(FRETE_BLOCO),
          `${arquivo}/${funcao}: sumiu o bloco contíguo de frete grátis`,
        );
        assert(
          !textos.includes(FRETE_TEXTO_FRACO_SENTINELA),
          `${arquivo}/${funcao}: o texto fraco da sentinela voltou como marcador solto`,
        );
        assert(
          !textos.includes(FRETE_TEXTO_FRACO_PARIDADE),
          `${arquivo}/${funcao}: o texto fraco da paridade voltou como marcador solto`,
        );
        // O bloco tem de CONTER os dois fracos: "endurecer" para um trecho
        // que nem fala do mecanismo faria o marcador deixar de provar o que diz.
        assert(FRETE_BLOCO.includes(FRETE_TEXTO_FRACO_SENTINELA));
        assert(FRETE_BLOCO.includes(FRETE_TEXTO_FRACO_PARIDADE));
        // E ele é feito de CÓDIGO: marcador que atravessa comentário volta a
        // amarrar a checagem à prosa.
        assert(!FRETE_BLOCO.includes("--"));
      },
    );

    await t.step(
      `${arquivo} / ${funcao}: o bloco casa exatamente 1x no .sql desta migration`,
      () => {
        assertEquals(
          conferirMarcador(corpoDaMigration(arquivo, funcao), FRETE_BLOCO)
            .achou,
          1,
        );
      },
    );

    await t.step(
      `${arquivo} / ${funcao}: M3 (999999 → 0) derruba o bloco, e os soltos NÃO acusam`,
      () => {
        // O passo que documenta por que a colagem existe. Sem ele, o teste só
        // afirmaria que trocamos de string — e contagem exata já pegaria
        // sumiço parcial. O que ela NÃO pega é troca de VALOR, e é isso aqui.
        const corpo = corpoDaMigration(arquivo, funcao);
        const corpoMutado = aplicarMutacaoM3(corpo);
        assert(
          corpoMutado !== corpo,
          `${arquivo}/${funcao}: a mutação M3 não achou o trecho a trocar — o passo não prova nada`,
        );
        // Os dois soltos continuam 1x cada, ou seja: sob contagem exata eles
        // imprimiriam "ok" com a loja tendo parado de cobrar frete.
        assertEquals(
          conferirMarcador(corpoMutado, FRETE_TEXTO_FRACO_SENTINELA).achou,
          1,
          `${arquivo}/${funcao}: era este o furo — o texto fraco casando com a regra quebrada`,
        );
        assertEquals(
          conferirMarcador(corpoMutado, FRETE_TEXTO_FRACO_PARIDADE).achou,
          1,
        );
        assertEquals(
          conferirMarcador(corpoMutado, FRETE_BLOCO).achou,
          0,
          `${arquivo}/${funcao}: o bloco tinha de deixar de casar depois de M3`,
        );
      },
    );
  }
});

// --------------------------------------------------------------------------
// A 1642 e a 1653 contra o corpo da 1657, que as sucede.
//
// A 20261657000000 redefine devolver_estoque e admin_devolucao_concluir com um
// sub-bloco cujo IF repete, letra por letra, o predicado do ELSIF da 642
// ("variacao LIGADA no produto"). No corpo vivo depois dela o predicado
// aparece 2x; a 1642 e a 1653 o declaravam como marcador solto de 1x. Num lote
// que aplica as tres juntas, a conferencia pos-COMMIT das antecessoras roda
// contra esse corpo e saia "A MAIS" -- divergencia falsa, apontando o rollback
// de uma aplicacao correta. E o solto ainda mascarava o contrario: tirar o
// filtro de ligada SO do ELSIF da 642 deixava a copia do sub-bloco contando 1x.
// --------------------------------------------------------------------------

Deno.test("1642 e 1653: o corpo da 20261657000000 que as sucede não vira divergência falsa, e o ELSIF da 642 segue conferido", () => {
  const SUCESSORA =
    "20261657000000_o_produto_todo_desligado_nao_volta_a_venda.sql";
  const ANTECESSORAS = [
    "20261642000000_a_peca_que_volta_sem_tamanho_espera_a_lojista.sql",
    "20261653000000_a_peca_da_variacao_desligada_espera_a_lojista.sql",
  ];
  // O predicado do ELSIF da 642, que o sub-bloco da 1657 repete igual.
  const PREDICADO = new Map([
    [
      "devolver_estoque",
      "WHERE v.product_id = v_item.product_id AND v.active = true) THEN",
    ],
    [
      "admin_devolucao_concluir",
      "WHERE v.product_id = v_di.product_id AND v.active = true) THEN",
    ],
  ]);
  const mapa = new Map(Object.entries(VERIFICACOES));
  let conferidas = 0;
  for (const arquivo of ANTECESSORAS) {
    for (const checagem of checagensDe(mapa.get(arquivo))) {
      const predicado = PREDICADO.get(checagem.funcao);
      if (!predicado) continue;
      conferidas += 1;
      const corpo1657 = corpoDaMigration(SUCESSORA, checagem.funcao);
      // A premissa: sem as 2 copias no corpo da 1657, este teste nao prova nada.
      assertEquals(conferirMarcador(corpo1657, predicado).achou, 2);
      const avaliacao = avaliarChecagem(corpo1657, checagem);
      assertEquals(
        avaliacao.situacao,
        "verificada",
        `${arquivo} / ${checagem.funcao} contra o corpo da 1657:\n${avaliacao.linhas.join("\n")}`,
      );

      const confereOElsif = checagem.esperado.some((m) =>
        (typeof m === "string" ? m : m.texto).includes(predicado),
      );
      if (!confereOElsif) continue;
      // CONTROLE 1: o filtro de ligada some SO do ELSIF da 642 (a ultima
      // copia, a que guarda o INSERT em pecas_sem_tamanho). A copia do
      // sub-bloco sobrevive; a verificacao tem de reprovar mesmo assim.
      const noElsif = corpo1657.lastIndexOf(predicado);
      assert(
        corpo1657
          .slice(noElsif + predicado.length)
          .trimStart()
          .startsWith("INSERT INTO public.pecas_sem_tamanho"),
        `${checagem.funcao}: a ultima copia do predicado nao e' a do ELSIF da 642`,
      );
      const semFiltroNoElsif =
        corpo1657.slice(0, noElsif) +
        predicado.replace(" AND v.active = true", "") +
        corpo1657.slice(noElsif + predicado.length);
      assertEquals(
        avaliarChecagem(semFiltroNoElsif, checagem).situacao,
        "falhou",
        `${arquivo} / ${checagem.funcao}: o ELSIF da 642 sem o filtro de ligada passaria`,
      );
      // CONTROLE 2: corpo SEM o predicado nenhuma vez -- a divergencia real.
      assertEquals(
        avaliarChecagem(corpo1657.replaceAll(predicado, "XX"), checagem)
          .situacao,
        "falhou",
        `${arquivo} / ${checagem.funcao}: o corpo sem o predicado passaria`,
      );
    }
  }
  // 1642: as duas funcoes; 1653: as duas tambem (a de admin_devolucao_concluir
  // nao confere o ELSIF, mas tem de passar contra o corpo da 1657 igual).
  assertEquals(conferidas, 4);
});

// --------------------------------------------------------------------------
// A 1642, a 1653 e a 1657 contra o corpo da 1659, que as sucede.
//
// A 20261659000000 redefine devolver_estoque, admin_devolucao_concluir e
// resolver_peca_sem_tamanho. No retorno da conclusao ela poe
// "- v_fora_do_estoque" entre o "'reestocados', v_reestocados - v_sem_tamanho"
// e o "'sem_tamanho', v_sem_tamanho" que a 1642 e a 1653 declaravam como UM
// marcador contiguo: no corpo vivo depois dela ele casava 0x, e um lote que
// aplica a antecessora junto com a 1659 saia "AUSENTE" depois do COMMIT. O
// marcador virou as duas metades, 1x cada, e tirar qualquer uma reprova.
//
// A troca "v_di.variant_id := NULL;" SAIU da entrada da 1653: o bloco da 1659
// tambem anula a variacao do item de produto excluido, e nenhum texto contiguo
// casa 1x no corpo da 1653, no da 1657 e no da 1659 ao mesmo tempo (a 1657
// moveu a troca para dentro do sub-bloco dela, com outro recuo e outro
// vizinho). A loja nova aplica a cadeia toda numa rodada, entao o lote
// 1653..1659 tem de sair com 0 divergencia; o controle abaixo reprova se o
// marcador voltar ao mapa.
// --------------------------------------------------------------------------

Deno.test("1642, 1653 e 1657: o corpo da 20261659000000 que as sucede nao vira divergencia falsa (0 divergencia no lote)", () => {
  const SUCESSORA =
    "20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql";
  const ANTECESSORAS = [
    "20261642000000_a_peca_que_volta_sem_tamanho_espera_a_lojista.sql",
    "20261653000000_a_peca_da_variacao_desligada_espera_a_lojista.sql",
    "20261657000000_o_produto_todo_desligado_nao_volta_a_venda.sql",
  ];
  const REDEFINIDAS = new Set([
    "devolver_estoque",
    "admin_devolucao_concluir",
    "resolver_peca_sem_tamanho",
  ]);
  const REESTOCADOS = "'reestocados', v_reestocados - v_sem_tamanho";
  const SEM_TAMANHO = "'sem_tamanho', v_sem_tamanho";
  const TROCA_DA_1653 = "v_di.variant_id := NULL;";
  const mapa = new Map(Object.entries(VERIFICACOES));
  let conferidas = 0;
  let metades = 0;
  let trocaConferida = false;
  for (const arquivo of ANTECESSORAS) {
    for (const checagem of checagensDe(mapa.get(arquivo))) {
      if (!REDEFINIDAS.has(checagem.funcao)) continue;
      conferidas += 1;
      const corpo1659 = corpoDaMigration(SUCESSORA, checagem.funcao);
      const textos = checagem.esperado.map((m) =>
        typeof m === "string" ? m : m.texto,
      );
      const avaliacao = avaliarChecagem(corpo1659, checagem);
      // 0 divergencia: toda checagem das antecessoras verifica contra o corpo da 1659.
      assertEquals(
        avaliacao.situacao,
        "verificada",
        `${arquivo} / ${checagem.funcao} contra o corpo da 1659:\n${avaliacao.linhas.join("\n")}`,
      );
      if (
        arquivo.startsWith("20261653000000") &&
        checagem.funcao === "admin_devolucao_concluir"
      ) {
        trocaConferida = true;
        // CONTROLE: a troca nao esta no mapa; se voltar (1x), o lote reprova, porque ela casa 2x no corpo da 1659.
        assert(
          !textos.includes(TROCA_DA_1653),
          "a troca da 1653 voltou ao mapa",
        );
        assertEquals(conferirMarcador(corpo1659, TROCA_DA_1653).achou, 2);
        assertEquals(
          avaliarChecagem(corpo1659, {
            ...checagem,
            esperado: [
              ...checagem.esperado,
              { texto: TROCA_DA_1653, vezes: 1 },
            ],
          }).situacao,
          "falhou",
        );
      }
      if (!textos.includes(REESTOCADOS)) continue;
      metades += 1;
      // As duas metades, separadas, no corpo da 1659 (a premissa) e 1x cada.
      assert(textos.includes(SEM_TAMANHO), `${arquivo}: sem a outra metade`);
      assertEquals(conferirMarcador(corpo1659, REESTOCADOS).achou, 1);
      assertEquals(conferirMarcador(corpo1659, SEM_TAMANHO).achou, 1);
      assert(
        !corpo1659.includes(`${REESTOCADOS}, ${SEM_TAMANHO}`),
        "a premissa: a 1659 separa as metades",
      );
      // CONTROLES: o reestocados sem descontar o cantinho, e o retorno sem o sem_tamanho, reprovam.
      for (const quebrado of [
        corpo1659.replace(REESTOCADOS, "'reestocados', v_reestocados"),
        corpo1659.replace(SEM_TAMANHO, "'sem_tamanho', 0"),
      ])
        assertEquals(
          avaliarChecagem(quebrado, checagem).situacao,
          "falhou",
          `${arquivo}: o retorno quebrado passaria`,
        );
    }
  }
  // 1642: devolver, concluir e resolver; 1653: devolver e concluir; 1657: devolver e concluir.
  assertEquals(conferidas, 7);
  // O retorno da conclusao: na 1642 e na 1653.
  assertEquals(metades, 2);
  assert(trocaConferida, "a conclusao da 1653 nao foi conferida");
});
