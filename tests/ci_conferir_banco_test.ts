// @ts-nocheck
/**
 * O workflow "Conferir banco da loja" (.github/workflows/conferir-banco-da-loja.yml)
 * e o script que ele chama (scripts/publicacao/conferir-banco.cjs) — a
 * ferramenta que deixa o coordenador rodar, sob demanda, as conferências de
 * pré/pós-publicação que antes eram feitas à mão no SQL Editor
 * (docs/runbooks/publicar-painel-cartao-devolucoes.md §0/§1).
 *
 * RODADA 2 (26/09/2026) — revisão de risco "passa com ressalva". O que
 * mudou e o que este arquivo passou a medir:
 *
 * 1. `PROJETO` é fechado em loja/sandbox (`resolverRef`), nunca mais texto
 *    livre indo para o path da URL — os dois payloads provados contra um
 *    stub ("<ref>/restart#", "x/../outroref.../database/query#") têm de
 *    ser recusados ANTES de qualquer `fetch`.
 * 2. `rodarLedger` pré-confere o schema da faixa (2a+2b ou 1a+1b) pelo
 *    caminho só-leitura ANTES do INSERT, e aborta (sem gravar) se vier 0
 *    linha ou qualquer linha com `ok !== true` (fora a exceção da linha de
 *    dado ao vivo do 2b).
 * 3. Toda leitura (consulta e a verificação pós-ledger) vai para
 *    `POST /database/query/read-only` — sem guard, sem `read_only`. A
 *    ÚNICA escrita (o INSERT do ledger) continua em
 *    `POST /database/query`, também sem guard/flag.
 * 4. `contarStatements` não erra mais nos 4 casos adversariais (P1-P4:
 *    string `E''` com escape de barra, identificador `x$y$`, comentário
 *    `--` terminado só por `\r`, dollar-quote com tag não-ASCII).
 * 5. `resumoDeBackups`: `backups[]` vazio + PITR físico disponível imprime
 *    a data do PITR em vez de "(nenhum)".
 *
 * RODADA 3 (26/09/2026) — re-revisão "passa com ressalva". O que mudou e
 * o que este arquivo passou a medir a mais:
 *
 * 1. Os dois workflows (`conferir-banco-da-loja.yml`,
 *    `aplicar-migrations.yml`) ganharam `queue: max` no `concurrency` — sem
 *    isto, a fila padrão CANCELA um run pendente em vez de esperar a vez
 *    (A aplica 72, B=73 é cancelado por C=74, que aplica sem 73 no meio).
 * 2. "75 política padrão" e "76 cartão nasce desligado" (1a) entraram em
 *    `IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER` — são dado ao vivo (prazo que o
 *    dono pode mudar; flag que vira `false` de propósito depois do passo 6
 *    do runbook), não checagem estrutural.
 * 3. Nova consulta `4a-definer-alcancavel-pelo-leitor`: lista função
 *    `SECURITY DEFINER` em `public` alcançável por `supabase_read_only_user`
 *    — o papel sozinho NÃO barra uma função dessas que escreve.
 * 4. `contarStatements` corrigido para mais 4 casos adversariais (P5-P8:
 *    identificador terminado em e/E colado numa string, `$` depois de
 *    símbolo não-ASCII ou letra fora do BMP, tag de dollar-quote sem ser
 *    letra Unicode "de verdade" — a regra real do Postgres é "todo code
 *    point ≥ U+0080 conta"). O INSERT do ledger agora também tem o
 *    SHA-256 pinado (`conferirHashDoLedger`) como segunda checagem,
 *    independente da contagem de statements.
 *
 * RODADA 4 (26/09/2026) — re-revisão "passa" para rodar em produção. Achado
 * #2 (o único de código; achado #1 era só o merge de outro branch, sem
 * teste próprio deste arquivo — ver `docs/runbooks/...md`):
 *
 * `4a-definer-alcancavel-pelo-leitor.sql` só olhava o schema `public` — o
 * revisor provou (cenário E do `q4a.cjs`) que uma função `SECURITY
 * DEFINER` concedida a `PUBLIC` em QUALQUER OUTRO schema também escreve
 * quando chamada pelo papel de leitura. A consulta agora varre todo schema
 * (menos `pg_catalog`/`information_schema`) e projeta `schema.função`, e
 * ganhou uma linha sentinela para "o papel não existe neste projeto" — sem
 * ela, "0 linhas" seria ambíguo entre "nada alcançável" e "não dava pra
 * saber".
 *
 * RODADA 5 (27/09/2026) — a faixa 79-82 ganha ferramenta. As migrations 79
 * (via `aplicar-migrations.yml`, run à parte), 80, 81 e 82 já estavam
 * aplicadas em produção sem passar pelo ledger. `gravar_ledger` ganhou a
 * opção `79-82` e `consulta` ganhou `6a-conferir-79-a-82` — uma consulta só
 * (não duas como 1a+1b ou 2a+2b), porque cada migration da faixa mexe numa
 * coisa diferente (RPC de devolução, RPC de pedido, ACL de RPC de
 * convidado, dado). Os hashes/ACLs de 6a são conferidos contra a árvore
 * (extraídos dos arquivos de migration, mesmo desenho do guard de 5a) num
 * teste próprio, não só copiados do runbook. A leitura pós-gravação também
 * passou a depender da faixa: 72–78 para as duas faixas antigas, 72–82 para
 * a nova (`VERIFICACAO_POS_LEDGER` no script).
 *
 * O QUE ESTES TESTES MEDEM (visão geral):
 * - O workflow, do jeito que está no arquivo: só dispara à mão, nenhum
 *   `node -e` inline, `consulta` bate com os arquivos do disco, `projeto`
 *   é choice loja/sandbox, `queue: max` no concurrency, o ledger só roda
 *   com `confirmar == 'GRAVAR'`.
 * - `resolverRef`: loja/sandbox resolvem certo; qualquer outra coisa
 *   (inclusive os payloads do stub e chaves de prototype) é recusada.
 * - `contarStatements`/`dividirEmStatements`: P1-P8 e os casos que já
 *   funcionavam antes, mais todo arquivo real de
 *   `scripts/publicacao/consultas/`.
 * - `conferirAntesDeGravar`: aborta com 0 linha ou `ok !== true` (fora as
 *   3 linhas de dado ao vivo); NÃO aborta quando só essas 3 vêm `false`.
 * - `conferirHashDoLedger`: aceita o conteúdo real do arquivo, recusa
 *   qualquer alteração.
 * - `main()`, com `fetch` global stubado: o request vai para o endpoint
 *   certo (leitura vs. escrita), erro no corpo vira `exit(1)`, PROJETO
 *   inválido nunca gera request nenhum, e o token NUNCA aparece em nada
 *   que o script imprime.
 */
import { createRequire } from "node:module";
import { fromFileUrl } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const WORKFLOW = `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`;
const CONSULTAS_DIR = `${RAIZ}/scripts/publicacao/consultas`;
const MIGRATIONS_DIR = `${RAIZ}/supabase/migrations`;
const SCRIPT = "../scripts/publicacao/conferir-banco.cjs";

// A 20261182000000 (o_cpf_da_janela_sai_do_endereco) ainda não está nesta
// árvore (mora em fix/cpf-sai-do-endereco, outra frente) — a guarda de WHERE
// de 3a-cpf-no-endereco.sql contra ela precisa saber disso ANTES de
// registrar o teste (Deno.test não aceita `ignore` assíncrono).
const MIGRACAO_82 = `${MIGRATIONS_DIR}/20261182000000_o_cpf_da_janela_sai_do_endereco.sql`;
let MIGRACAO_82_EXISTE = false;
try {
  await Deno.stat(MIGRACAO_82);
  MIGRACAO_82_EXISTE = true;
} catch {
  MIGRACAO_82_EXISTE = false;
}

Deno.test("167 e 168 — as consultas do cupom e do CRM precisam de rol completo antes e depois do apply", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const casos = [
    [
      "167a-antes-o-cupom-nao-repete-o-codigo-base-vigente",
      [
        "cupom: indice de codigo em maiusculas ausente",
        "cupom: grupos de codigos em colisao",
      ],
    ],
    [
      "167b-conferir-o-cupom-nao-repete-o-codigo-aplicado",
      ["cupom: indice unico de codigo em maiusculas valido"],
    ],
    [
      "168a-conferir-o-crm-ignora-reembolso-integral-aplicado",
      [
        "controle: funcoes de public visiveis a este papel",
        "crm__vendas: corpo exato (md5)",
        "crm__vendas: assinatura e atributos conhecidos",
        "crm__vendas: sem EXECUTE para PUBLIC, anon ou authenticated",
        "get_admin_customers_paged: corpo exato (md5)",
        "get_admin_customers_paged: assinatura e atributos conhecidos",
        "get_admin_customers_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
        "get_admin_user_detail: corpo exato (md5)",
        "get_admin_user_detail: assinatura e atributos conhecidos",
        "get_admin_user_detail: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
      ],
    ],
    [
      "168b-antes-o-crm-ignora-reembolso-integral-base-vigente",
      [
        "controle: funcoes de public visiveis a este papel",
        "crm__vendas: corpo exato (md5)",
        "crm__vendas: assinatura e atributos conhecidos",
        "crm__vendas: sem EXECUTE para PUBLIC, anon ou authenticated",
        "get_admin_customers_paged: corpo exato (md5)",
        "get_admin_customers_paged: assinatura e atributos conhecidos",
        "get_admin_customers_paged: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
        "get_admin_user_detail: corpo exato (md5)",
        "get_admin_user_detail: assinatura e atributos conhecidos",
        "get_admin_user_detail: EXECUTE permitido para authenticated e service_role, sem PUBLIC ou anon",
      ],
    ],
  ] as const;
  for (const [consulta, itens] of casos) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );

    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      [...itens],
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
});

// 198 (27/11/2026): o lote da 20261620000000 (a soma das categorias fecha com o faturamento no centavo). Rol fechado de 2
// linhas (o mesmo da 164), so catalogo; a 198a espera o corpo desta e a 198b o da 20261409000000 ou o desta. Os md5 saem do
// PRE-VOO da propria migration, nao de um literal solto aqui.
Deno.test("198a/198b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261620000000, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A198 = "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado";
  const B198 = "198b-antes-a-soma-das-categorias-fecha-no-centavo-base-vigente";
  const migration = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261620000000_a_soma_das_categorias_fecha_com_o_faturamento_no_centavo.sql`,
  );
  const par =
    /\('public\.get_category_analytics\([^)]*\)', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
      migration,
    );
  assert(par, "o pre-voo da 20261620000000 nao cita (vigente, desta)");
  const [, vigente, desta] = par;
  const itens = [
    "get_category_analytics: corpo exato (md5)",
    "get_category_analytics: assinatura e atributos conhecidos",
  ];
  for (const consulta of [A198, B198]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/marketplace_order|produtos/i.test(limpo),
      `${consulta}: le so catalogo`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A198}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B198}.sql`),
  );
  // A 198a aceita o corpo desta (1620) e o da sucessora 20261706000000; a 198b, o vigente (1409) OU o desta (reaplicacao idempotente).
  const mig1706 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261706000000_analise_por_categoria_filtra_pedidos_antes.sql`,
  );
  const par1706 =
    /\('public\.get_category_analytics\([^)]*\)', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
      mig1706,
    );
  assert(par1706, "o pre-voo da 20261706000000 nao cita (vigente, desta)");
  const desta1706 = par1706[2];
  // A 20261712000000 (reembolso manual integral fora da conta) sucede o corpo da 1706: a 198a aceita tambem o dela.
  const mig1712 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql`,
  );
  const par1712 =
    /\('public\.get_category_analytics\([^)]*\)', '([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
      mig1712,
    );
  assert(par1712, "o pre-voo da 20261712000000 nao cita (vigente, desta)");
  assertEquals(par1712[1], desta1706);
  const desta1712 = par1712[2];
  assertStringIncludes(
    sqlA,
    `COALESCE(fn.h IN ('${desta}', '${desta1706}', '${desta1712}'), false)`,
  );
  assert(!sqlA.includes(vigente), "a 198a nao pode aceitar o corpo da 1409");
  assertStringIncludes(sqlB, `fn.h IN ('${vigente}', '${desta}')`);
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-soma-das-categorias-fecha-no-centavo-portao-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A198,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261620000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B198);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 198a: ${chave} nao se aplica`);
});

// 199 (27/11/2026): o lote da 20261630000000 (a loja ja suspensa tambem pausa). Rol fechado de 4 linhas, o mesmo na 199a e na 199b,
// so catalogo; a 199a espera a marca desta e a 199b a da 20261600000000 ou a desta. Os md5 saem do PRE-VOO da propria migration.
Deno.test("199a/199b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261630000000, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A199 = "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado";
  const B199 = "199b-antes-a-loja-ja-suspensa-tambem-pausa-base-vigente";
  const migration = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261630000000_a_loja_ja_suspensa_tambem_pausa.sql`,
  );
  const par = /v_hash NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
    migration,
  );
  assert(par, "o pre-voo da 20261630000000 nao cita (vigente, desta)");
  const [, vigente, desta] = par;
  const itens = [
    "marcar_suspensa_desde: corpo exato (md5)",
    "marcar_suspensa_desde: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path fixo e EXECUTE de ninguem",
    "tr_assinatura_marca_suspensa_desde: AFTER INSERT OR UPDATE OF status por linha em assinatura_da_loja, chama a marca, ligado",
    "pausa_de_vendas: a tabela de linha unica da 20261600000000 (4 colunas)",
  ];
  for (const consulta of [A199, B199]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(assinatura_da_loja|pausa_de_vendas|assinatura_da_loja_chave)\b/i.test(
        limpo,
      ),
      `${consulta}: le so catalogo`,
    );
    assertStringIncludes(
      menu,
      `- ${consulta}
`,
    );
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A199}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B199}.sql`),
  );
  // A 199a aceita SO a marca desta; a 199b, a vigente (1600) OU a desta (reaplicacao idempotente).
  assertStringIncludes(sqlA, `COALESCE(fn.h = '${desta}', false)`);
  assert(!sqlA.includes(vigente), "a 199a nao pode aceitar a marca da 1600");
  assertStringIncludes(sqlB, `fn.h IN ('${vigente}', '${desta}')`);
  // A 196a (lote da 1600) aceita a marca desta como SUCESSORA: senao ela reprova em toda loja depois do apply.
  const sql196a = sqlSemComentarios(
    await Deno.readTextFile(
      `${CONSULTAS_DIR}/196a-conferir-a-loja-pausa-o-pedido-novo-aplicado.sql`,
    ),
  );
  assertStringIncludes(
    sql196a,
    `('marcar_suspensa_desde', '${vigente}', '${desta}',`,
  );
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-loja-ja-suspensa-tambem-pausa-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A199,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261630000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B199);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 199a: ${chave} nao se aplica`);
  // Depois do lote da 1600 (a 1630 exige a 1600 no ar na mesma loja).
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  assert(
    ordem.indexOf("196a-conferir-a-loja-pausa-o-pedido-novo-aplicado") <
      ordem.indexOf(A199),
    "o lote da 199a vem depois do da 196a",
  );
});

// 217 (28/11/2026): o lote da 20261661000000 (a loja que saiu pausa o pedido novo). Rol fechado de 5 linhas, o mesmo na 217a e na
// 217b, so catalogo; a 217a espera o motivo desta e a 217b o da 20261600000000 ou o desta. Os md5 saem do PRE-VOO da propria migration.
Deno.test("217a/217b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261661000000, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A217 = "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado";
  const B217 = "217b-antes-a-loja-que-saiu-pausa-o-pedido-novo-base-vigente";
  const migration = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261661000000_a_loja_que_saiu_pausa_o_pedido_novo.sql`,
  );
  const par = /v_hash NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
    migration,
  );
  assert(par, "o pre-voo da 20261661000000 nao cita (vigente, desta)");
  const [, vigente, desta] = par;
  const fechadura =
    /IS DISTINCT FROM '([0-9a-f]{32})' THEN\n {4}RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public\.a_loja_aceita_pedido_novo/.exec(
      migration,
    );
  assert(fechadura, "o pre-voo da 20261661000000 nao confere a fechadura");
  const itens = [
    "motivo_da_loja_nao_aceitar_pedido: corpo exato (md5)",
    "motivo_da_loja_nao_aceitar_pedido: uma so, plpgsql SECURITY DEFINER STABLE, retorno text, search_path fixo e EXECUTE de ninguem",
    "a_loja_aceita_pedido_novo: a fechadura da 20261600000000 (md5), que recusa vendas_pausadas",
    "tr_a_loja_aceita_pedido_novo: BEFORE INSERT por linha em marketplace_orders com o WHEN do balcao, chama a fechadura, ligado",
    "pausa_de_vendas: a tabela de linha unica da 20261600000000 (4 colunas)",
  ];
  for (const consulta of [A217, B217]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(!/FROM\s+public\./i.test(limpo), `${consulta}: le so catalogo`);
    assertStringIncludes(sql, `'${fechadura[1]}'`);
    assertStringIncludes(
      menu,
      `- ${consulta}
`,
    );
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A217}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B217}.sql`),
  );
  // A 217a aceita SO o motivo desta; a 217b, o vigente (1600) OU o desta (reaplicacao idempotente).
  assertStringIncludes(sqlA, `COALESCE(fn.h = '${desta}', false)`);
  assert(!sqlA.includes(vigente), "a 217a nao pode aceitar o motivo da 1600");
  assertStringIncludes(sqlB, `fn.h IN ('${vigente}', '${desta}')`);
  // A 196a (lote da 1600) aceita o motivo desta como SUCESSOR: senao ela reprova em toda loja depois do apply.
  const sql196a = sqlSemComentarios(
    await Deno.readTextFile(
      `${CONSULTAS_DIR}/196a-conferir-a-loja-pausa-o-pedido-novo-aplicado.sql`,
    ),
  );
  assertStringIncludes(
    sql196a,
    `('motivo_da_loja_nao_aceitar_pedido', '${vigente}', '${desta}',`,
  );
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-loja-que-saiu-pausa-o-pedido-novo-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A217,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261661000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B217);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 217a: ${chave} nao se aplica`);
  // Depois do lote da 1600 (a 1661 exige a 1600 no ar na mesma loja).
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  assert(
    ordem.indexOf("196a-conferir-a-loja-pausa-o-pedido-novo-aplicado") <
      ordem.indexOf(A217),
    "o lote da 217a vem depois do da 196a",
  );
});

// 201 (27/11/2026): o lote da 20261641000000 (uma avaliacao por cliente e produto, e a media do painel so das publicadas). Rol fechado de 6
// linhas, o mesmo na 201a e na 201b, so catalogo; a 201a espera os corpos desta e a 201b os vigentes (3996/381, sem funcao nem gatilho
// novos) ou os desta. Os md5 saem do PRE-VOO da propria migration; as consultas das antecessoras (25a, 86a, 123a, 148a) aceitam os desta.
Deno.test("201a/201b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261641000000, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A201 =
    "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado";
  const B201 =
    "201b-antes-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-base-vigente";
  const migration = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261641000000_uma_avaliacao_por_cliente_e_a_media_do_painel_so_das_publicadas.sql`,
  );
  const pares = [
    ...migration.matchAll(/NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/g),
  ];
  assertEquals(
    pares.length,
    2,
    "o pre-voo cita (vigente, desta) das duas RPCs",
  );
  const [[, pagedVigente, pagedDesta], [, metricsVigente, metricsDesta]] =
    pares;
  const gatilho =
    /IS DISTINCT FROM '([0-9a-f]{32})' THEN\n\s+RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: public\.avaliacao_uma_por_cliente_e_produto\(\)/.exec(
      migration,
    );
  assert(gatilho, "o pre-voo cita o md5 da funcao do gatilho");
  const itens = [
    "avaliacao_uma_por_cliente_e_produto: corpo exato (md5)",
    "avaliacao_uma_por_cliente_e_produto: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path=public e EXECUTE de ninguem",
    "tr_avaliacao_uma_por_cliente_e_produto: BEFORE INSERT por linha em reviews, chama a funcao, ligado, sem WHEN",
    "get_admin_reviews_paged: corpo exato (md5), metricas globais so das publicadas",
    "get_reviews_metrics: corpo exato (md5), so as publicadas",
    "get_admin_reviews_paged e get_reviews_metrics: uma assinatura cada, SECURITY DEFINER plpgsql VOLATILE, EXECUTE de authenticated e service_role (nem anon nem PUBLIC)",
  ];
  for (const consulta of [A201, B201]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.reviews\b/i.test(limpo),
      `${consulta}: le so catalogo`,
    );
    assertStringIncludes(
      menu,
      `- ${consulta}
`,
    );
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A201}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B201}.sql`),
  );
  // A 201a aceita SO os corpos desta; a 201b, os vigentes OU os desta (reaplicacao idempotente).
  for (const h of [pagedDesta, metricsDesta, gatilho[1]])
    assertStringIncludes(sqlA, `'${h}'`);
  for (const h of [pagedVigente, metricsVigente])
    assert(!sqlA.includes(h), `a 201a nao pode aceitar o corpo vigente ${h}`);
  assertStringIncludes(sqlB, `IN ('${pagedVigente}', '${pagedDesta}')`);
  assertStringIncludes(sqlB, `IN ('${metricsVigente}', '${metricsDesta}')`);
  // As consultas das antecessoras aceitam os corpos desta como SUCESSORA: senao reprovam em toda loja depois do apply.
  const ler = async (prefixo: string) =>
    sqlSemComentarios(
      await Deno.readTextFile(
        `${CONSULTAS_DIR}/${listarConsultas().find((c: string) => c.startsWith(prefixo))}.sql`,
      ),
    );
  assertStringIncludes(await ler("25a-"), `'${metricsDesta}'`);
  assertStringIncludes(await ler("86a-"), `'${metricsDesta}'`);
  assertStringIncludes(await ler("86a-"), `'${pagedDesta}'`);
  assertStringIncludes(await ler("123a-"), `'${pagedDesta}'`);
  assertStringIncludes(await ler("148a-"), `'${pagedDesta}'`);
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A201,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261641000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B201);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 201a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  for (const antes of [
    "86a-conferir-ex-admin-no-resto-do-painel-aplicado",
    "148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado",
  ])
    assert(
      ordem.indexOf(antes) >= 0 && ordem.indexOf(antes) < ordem.indexOf(A201),
      `o lote da 201a vem depois do da ${antes}`,
    );
});

// 205 (27/11/2026): o lote da 20261645000000 (o aviso do vale-troca diz que a loja combina). Rol fechado de 3 linhas, o mesmo na
// 205a e na 205b, so catalogo; a 205a espera o corpo desta e a 205b o vigente (o da 20261241000000) ou o desta. Os md5 saem do
// PRE-VOO da propria migration e sao RECALCULADOS dos arquivos (o desta e o da 1241, que o rollback devolve byte a byte); as
// consultas da antecessora (28a, 43a) aceitam o desta como sucessora.
Deno.test("205a/205b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261645000000 recalculado dos arquivos, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A205 =
    "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado";
  const B205 =
    "205b-antes-o-aviso-do-vale-troca-diz-que-a-loja-combina-base-vigente";
  const NOME =
    "20261645000000_o_aviso_do_vale_troca_diz_que_a_loja_combina.sql";
  const migration = await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`);
  const rollback = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/rollback-manual-${NOME}`,
  );
  const m1241 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql`,
  );
  const par = /NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(migration);
  assert(par, "o pre-voo cita (vigente, desta)");
  const [, vigente, desta] = par;
  const corpo = (sql: string) => {
    const i = sql.lastIndexOf(
      "CREATE OR REPLACE FUNCTION public.devolucao_avisa_o_cliente()",
    );
    assert(i >= 0, "funcao nao achada");
    const a = sql.indexOf("$avisa_o_cliente$", i) + "$avisa_o_cliente$".length;
    return sql.slice(a, sql.indexOf("$avisa_o_cliente$", a)).replace(/\r/g, "");
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  assertEquals(md5(corpo(migration)), desta, "o md5 desta e' o do arquivo");
  assertEquals(md5(corpo(m1241)), vigente, "o vigente e' o da 1241");
  assertEquals(
    md5(corpo(rollback)),
    vigente,
    "o rollback devolve o da 1241 byte a byte",
  );
  assertEquals(
    corpo(rollback),
    corpo(m1241),
    "o rollback e' o corpo da 1241 byte a byte",
  );
  // So a frase do vale (e o comentario dela) muda.
  assert(!corpo(migration).includes("foi emitido"));
  assertStringIncludes(
    corpo(migration),
    "' foi resolvida com vale-troca. A loja combina com você o valor e como usar. Se não tiver notícia, fale com a loja.'",
  );
  assertEquals(
    corpo(m1241)
      .split("\n")
      .filter((l) => !corpo(migration).split("\n").includes(l)),
    [
      "          ELSE 'O vale-troca da devolução ' || NEW.protocolo || ' foi emitido.'",
    ],
  );
  const itens = [
    "devolucao_avisa_o_cliente: corpo exato (md5), o aviso do vale diz que a loja combina",
    "devolucao_avisa_o_cliente: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno trigger, search_path=public, sem EXECUTE de PUBLIC, anon nem authenticated",
    "tr_devolucao_avisa_o_cliente: em devolucoes, ligado, chama a funcao",
  ];
  for (const consulta of [A205, B205]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(devolucoes|notificacoes)\b/i.test(limpo),
      `${consulta}: le so catalogo`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A205}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B205}.sql`),
  );
  // A 205a aceita SO o corpo desta; a 205b, o vigente OU o desta (reaplicacao idempotente).
  assertStringIncludes(sqlA, `= '${desta}'`);
  assert(!sqlA.includes(vigente), "a 205a nao pode aceitar o corpo vigente");
  assertStringIncludes(sqlB, `IN ('${vigente}', '${desta}')`);
  // As consultas da antecessora aceitam o corpo desta como SUCESSORA: senao reprovam em toda loja depois do apply.
  const ler = async (prefixo: string) =>
    sqlSemComentarios(
      await Deno.readTextFile(
        `${CONSULTAS_DIR}/${listarConsultas().find((c: string) => c.startsWith(prefixo))}.sql`,
      ),
    );
  assertStringIncludes(await ler("28a-"), `'${desta}'`);
  assertStringIncludes(
    (await ler("43a-")).replace(/\s+/g, " "),
    `WHEN t.chave = 'avisa' AND md5(replace(p.prosrc, chr(13), '')) = '${desta}' THEN t.hash_desta`,
  );
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/o-aviso-do-vale-troca-diz-que-a-loja-combina-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A205,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261645000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B205);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 205a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  const a43 = "43a-conferir-reembolso-em-duvida-aplicado";
  assert(
    ordem.indexOf(a43) >= 0 && ordem.indexOf(a43) < ordem.indexOf(A205),
    "o lote da 205a vem depois do da 43a",
  );
});

// 206 (27/11/2026): o lote da 20261650000000 (a categoria so com produto excluido pode sair). Rol fechado de 3 linhas, o mesmo na
// 206a e na 206b, so catalogo; a 206a espera o corpo desta e a 206b o vigente (o da 20261237000000) ou o desta. Os md5 saem do
// PRE-VOO da propria migration e sao RECALCULADOS dos arquivos (o desta e o da 1237, que o rollback devolve byte a byte); a
// consulta da antecessora (38a) aceita o desta como sucessora.
Deno.test("206a/206b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261650000000 recalculado dos arquivos, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A206 =
    "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado";
  const B206 =
    "206b-antes-a-categoria-so-com-produto-excluido-pode-sair-base-vigente";
  const NOME =
    "20261650000000_a_categoria_so_com_produto_excluido_pode_sair.sql";
  const migration = await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`);
  const rollback = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/rollback-manual-${NOME}`,
  );
  const m1237 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261237000000_a_lojista_renomeia_e_apaga_categoria_sem_deixar_produto_orfao.sql`,
  );
  const par = /NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(migration);
  assert(par, "o pre-voo cita (vigente, desta)");
  const [, vigente, desta] = par;
  // O corpo entre o delimitador de dolar do UM CREATE OR REPLACE de apagar_categoria_vazia do arquivo.
  const corpo = (sql: string) => {
    const marca = "CREATE OR REPLACE FUNCTION public.apagar_categoria_vazia(";
    assertEquals(sql.split(marca).length - 1, 1, "uma definicao so");
    const i = sql.indexOf(marca);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(i));
    assert(m, "sem delimitador");
    const a = i + m.index + m[0].length;
    return sql.slice(a, sql.indexOf(m[1], a)).replace(/\r/g, "");
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  assertEquals(md5(corpo(migration)), desta, "o md5 desta e' o do arquivo");
  assertEquals(md5(corpo(m1237)), vigente, "o vigente e' o da 1237");
  assertEquals(
    corpo(rollback),
    corpo(m1237),
    "o rollback e' o corpo da 1237 byte a byte",
  );
  // So a recusa por produto (e a frase do suporte) muda.
  assert(!corpo(migration).includes("suporte"));
  assertStringIncludes(
    corpo(migration),
    "IF v_produtos - v_excluidos > 0 THEN",
  );
  const itens = [
    "apagar_categoria_vazia: corpo exato (md5), a categoria so com produto excluido pode sair",
    "apagar_categoria_vazia: uma so, plpgsql SECURITY DEFINER VOLATILE, retorno jsonb, search_path=public, EXECUTE so de authenticated e service_role",
    "categoria__usos: corpo da 20261237000000 (md5), conta os produtos com os excluidos a parte",
  ];
  for (const consulta of [A206, B206]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(categorias|produtos|banners|politica_devolucao)\b/i.test(
        limpo,
      ),
      `${consulta}: le so catalogo`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A206}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B206}.sql`),
  );
  // A 206a aceita SO o corpo desta; a 206b, o vigente OU o desta (reaplicacao idempotente).
  assertStringIncludes(sqlA, `= '${desta}'`);
  assert(!sqlA.includes(vigente), "a 206a nao pode aceitar o corpo vigente");
  assertStringIncludes(sqlB, `IN ('${vigente}', '${desta}')`);
  // A consulta da antecessora aceita o corpo desta como SUCESSORA: senao reprova em toda loja depois do apply.
  const a38 = sqlSemComentarios(
    await Deno.readTextFile(
      `${CONSULTAS_DIR}/38a-conferir-gestao-de-categorias-aplicado.sql`,
    ),
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    a38,
    `CASE WHEN x.m IN ('${vigente}', '${desta}') THEN '${vigente}' ELSE x.m END FROM portas x WHERE x.proname = 'apagar_categoria_vazia'`,
  );
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-categoria-so-com-produto-excluido-pode-sair-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A206,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261650000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B206);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 206a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  const a38lote = "38a-conferir-gestao-de-categorias-aplicado";
  assert(
    ordem.indexOf(a38lote) >= 0 && ordem.indexOf(a38lote) < ordem.indexOf(A206),
    "o lote da 206a vem depois do da 38a",
  );
});

// 207 (27/11/2026): o lote da 20261651000000 (a ordem dos banners muda numa trava so). Rol fechado de 5 linhas, o mesmo na 207a
// e na 207b, so catalogo; a 207a espera as duas RPCs NOVAS com o corpo desta e a 207b, ausentes ou com o corpo desta. Os md5
// saem do PRE-VOO da propria migration e sao RECALCULADOS do arquivo; as duas conferem a reorder_banners_atomic da 1381.
Deno.test("207a/207b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261651000000 recalculado do arquivo, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A207 = "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado";
  const B207 = "207b-antes-a-ordem-dos-banners-numa-trava-so-base-vigente";
  const NOME = "20261651000000_a_ordem_dos_banners_muda_numa_trava_so.sql";
  const migration = (
    await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`)
  ).replace(/\r/g, "");
  const par =
    /v_h_normaliza text := '([0-9a-f]{32})';\s+v_h_move text := '([0-9a-f]{32})';/.exec(
      migration,
    );
  assert(par, "o pre-voo declara os md5 das duas funcoes novas");
  const [, normaliza, move] = par;
  // O corpo entre o delimitador de dolar do UM CREATE OR REPLACE de cada funcao do arquivo.
  const corpo = (sql: string, nome: string) => {
    const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
    assertEquals(sql.split(marca).length - 1, 1, "uma definicao so");
    const i = sql.indexOf(marca);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(i));
    assert(m, "sem delimitador");
    const a = i + m.index + m[0].length;
    return sql.slice(a, sql.indexOf(m[1], a));
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  assertEquals(md5(corpo(migration, "normalize_banners_atomic")), normaliza);
  assertEquals(md5(corpo(migration, "move_banner_atomic")), move);
  const itens = [
    "normalize_banners_atomic: corpo exato (md5), arruma a pagina inteira sob a trava da pagina",
    "move_banner_atomic: corpo exato (md5), acha o vizinho dentro do banco sob a mesma trava",
    "normalize_banners_atomic e move_banner_atomic: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE so de authenticated e service_role",
    "reorder_banners_atomic: corpo da 20261381000000 (md5), a troca antiga segue para o app em cache",
    "banners e is_admin_atual: as colunas id, position e order e a trava de admin de agora existem",
  ];
  for (const consulta of [A207, B207]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(!/FROM\s+public\./i.test(limpo), `${consulta}: le so catalogo`);
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
    // As duas conferem a reorder_banners_atomic que o app velho em cache chama (corpo da 1381).
    assertStringIncludes(sql, "= '8530188cb2fd69a7d3bf24add96eb339'");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A207}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B207}.sql`),
  );
  // A 207a aceita SO o corpo desta; a 207b, ausente OU o desta (reaplicacao idempotente).
  for (const h of [normaliza, move]) {
    assertStringIncludes(sqlA, `n = 1 AND h = '${h}'`);
    assert(!sqlA.includes(`n = 0 OR (n = 1 AND h = '${h}')`));
    assertStringIncludes(sqlB, `n = 0 OR (n = 1 AND h = '${h}')`);
  }
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-ordem-dos-banners-muda-numa-trava-so-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A207,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261651000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B207);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 207a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  const a86 = "86a-conferir-ex-admin-no-resto-do-painel-aplicado";
  assert(
    ordem.indexOf(a86) >= 0 && ordem.indexOf(a86) < ordem.indexOf(A207),
    "o lote da 207a vem depois do da 86a (a 1381, a reorder_banners_atomic do ar)",
  );
});

// 209 (27/11/2026): o lote da 20261653000000 (a peca que volta para uma variacao desligada espera a lojista). Rol fechado de 5 linhas, o
// mesmo na 209a e na 209b, so catalogo; a 209a espera os corpos desta e a 209b os da 20261642000000 ou os desta. Os md5 saem do PRE-VOO da
// propria migration e sao RECALCULADOS dos arquivos (os desta e os da 642, que o rollback devolve byte a byte); as consultas das
// antecessoras (202a, 96a, 110a, 43a, 67a e 8e) aceitam os desta como sucessora.
Deno.test("209a/209b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261653000000 recalculado dos arquivos, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A209 =
    "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado";
  const B209 =
    "209b-antes-a-peca-da-variacao-desligada-espera-a-lojista-base-vigente";
  const NOME =
    "20261653000000_a_peca_da_variacao_desligada_espera_a_lojista.sql";
  const migration = await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`);
  const rollback = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/rollback-manual-${NOME}`,
  );
  const m642 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261642000000_a_peca_que_volta_sem_tamanho_espera_a_lojista.sql`,
  );
  const parDev = /v_hash NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
    migration,
  );
  assert(parDev, "o pre-voo cita (vigente, desta) de devolver_estoque");
  const [, devVigente, devDesta] = parDev;
  const parConcl =
    /'public\.admin_devolucao_concluir\(uuid,text,jsonb,numeric,text\)', '([0-9a-f]{32})', '([0-9a-f]{32})'/.exec(
      migration,
    );
  assert(
    parConcl,
    "o pre-voo cita (anterior, desta) de admin_devolucao_concluir",
  );
  const [, conclVigente, conclDesta] = parConcl;
  // O corpo entre o delimitador de dolar do UM CREATE OR REPLACE da funcao no arquivo.
  const corpo = (sql: string, fn: string) => {
    const marca = `CREATE OR REPLACE FUNCTION public.${fn}(`;
    assertEquals(sql.split(marca).length - 1, 1, `${fn}: uma definicao so`);
    const i = sql.indexOf(marca);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(i));
    assert(m, "sem delimitador");
    const a = i + m.index + m[0].length;
    return sql.slice(a, sql.indexOf(m[1], a)).replace(/\r/g, "");
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  assertEquals(md5(corpo(migration, "devolver_estoque")), devDesta);
  assertEquals(md5(corpo(m642, "devolver_estoque")), devVigente);
  assertEquals(md5(corpo(migration, "admin_devolucao_concluir")), conclDesta);
  assertEquals(md5(corpo(m642, "admin_devolucao_concluir")), conclVigente);
  for (const fn of ["devolver_estoque", "admin_devolucao_concluir"])
    assertEquals(
      corpo(rollback, fn),
      corpo(m642, fn),
      `o rollback e' o corpo da 642 byte a byte (${fn})`,
    );
  const itens = [
    "devolver_estoque: corpo esperado (md5)",
    "admin_devolucao_concluir: corpo esperado (md5)",
    "devolver_estoque e admin_devolucao_concluir: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, devolver_estoque sem EXECUTE de aplicacao, admin_devolucao_concluir so de authenticated e service_role",
    "o destino da peca que espera: pecas_sem_tamanho e as RPCs da 20261642000000 no ar, com a forma e os corpos dela",
    "pecas_sem_tamanho_da_devolucao: corpo exato (md5), uma so, plpgsql SECURITY DEFINER STABLE, search_path=public, EXECUTE so de authenticated",
  ];
  // A leitura NOVA da ficha da devolucao: o md5 do pos-voo e' o do corpo do arquivo, e o rollback confere o mesmo antes de tira-la.
  const daDesta = md5(corpo(migration, "pecas_sem_tamanho_da_devolucao"));
  assertEquals(
    migration.split(`IS DISTINCT FROM '${daDesta}'`).length - 1,
    2,
    "pre-voo e pos-voo citam o md5 da leitura",
  );
  assertStringIncludes(rollback, `IS DISTINCT FROM '${daDesta}'`);
  for (const consulta of [A209, B209]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(marketplace_orders|marketplace_order_items|devolucoes|devolucao_itens|produtos|product_variants|pecas_sem_tamanho)\b/i.test(
        limpo,
      ),
      `${consulta}: le so catalogo`,
    );
    assert(
      !/\b(public\.)?(devolver_estoque|admin_devolucao_concluir|resolver_peca_sem_tamanho|pecas_sem_tamanho_pendentes)\s*\(/i.test(
        limpo,
      ),
      `${consulta}: nao chama funcao da loja`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A209}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B209}.sql`),
  );
  // A 209a aceita os corpos desta (e, como sucessoras, os da 20261657000000, que a 213a confere, e os da 20261659000000, que a 215a
  // confere), nunca os da 642; a 209b, os da 642 OU os desta (reaplicacao idempotente).
  const m1659 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql`,
  );
  const dev1659 = md5(corpo(m1659, "devolver_estoque"));
  const concl1659 = md5(corpo(m1659, "admin_devolucao_concluir"));
  assertStringIncludes(sqlA, `IN ('${devDesta}'`);
  assertStringIncludes(sqlA, `IN ('${conclDesta}'`);
  assertStringIncludes(sqlA, `'${dev1659}'`);
  assertStringIncludes(sqlA, `'${concl1659}'`);
  assert(
    !sqlA.includes(devVigente) && !sqlA.includes(conclVigente),
    "a 209a nao pode aceitar os corpos da 642",
  );
  assertStringIncludes(sqlB, `IN ('${devVigente}', '${devDesta}')`);
  assertStringIncludes(sqlB, `IN ('${conclVigente}', '${conclDesta}')`);
  // A leitura: a 209a exige a desta; a 209b aceita AUSENTE (antes do apply) ou a desta.
  assertStringIncludes(sqlA, `n = 1 AND h = '${daDesta}'`);
  assert(!sqlA.includes("n = 0"), "a 209a nao aceita a leitura ausente");
  assertStringIncludes(sqlB, `n = 0 OR (n = 1 AND h = '${daDesta}'`);
  // A consulta da antecessora direta (202a) aceita os desta como SUCESSORA (e os da 20261659000000, a sucessora desta): senao
  // reprova em toda loja depois do apply.
  const a202 = sqlSemComentarios(
    await Deno.readTextFile(
      `${CONSULTAS_DIR}/202a-conferir-a-peca-que-volta-sem-tamanho-aplicado.sql`,
    ),
  );
  // (sem o fecha-parenteses: a 20261657000000 entra depois na mesma lista, tambem como sucessora)
  assertStringIncludes(a202, `IN ('${devVigente}', '${devDesta}'`);
  assertStringIncludes(a202, `IN ('${conclVigente}', '${conclDesta}'`);
  assertStringIncludes(a202, `'${dev1659}'`);
  assertStringIncludes(a202, `'${concl1659}'`);
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-peca-da-variacao-desligada-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A209,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261653000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B209);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 209a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  const a202lote = "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado";
  assert(
    ordem.indexOf(a202lote) >= 0 &&
      ordem.indexOf(a202lote) < ordem.indexOf(A209),
    "o lote da 209a vem depois do da 202a",
  );
});

// 212 (28/11/2026): o lote da 20261656000000 (a visitante deixa o e-mail depois da compra). Rol fechado de 4 linhas, o mesmo na 212a e
// na 212b, so catalogo; a 212a exige as duas funcoes novas com o corpo desta e a 212b as aceita AUSENTES ou com o corpo desta. Os md5
// saem do PRE-VOO e do POS-VOO da propria migration e sao RECALCULADOS do arquivo; o rollback confere os mesmos antes de tira-las.
Deno.test("212a/212b — rol fechado, um statement so de catalogo, md5 das duas funcoes novas recalculado do arquivo, menu, rpc-ci, release e lote no canais", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A212 = "212a-conferir-a-visitante-deixa-o-email-aplicado";
  const B212 = "212b-antes-a-visitante-deixa-o-email-ausente";
  const NOME = "20261656000000_a_visitante_deixa_o_email_depois_da_compra.sql";
  const migration = await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`);
  const rollback = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/rollback-manual-${NOME}`,
  );
  const corpo = (sql: string, fn: string) => {
    const marca = `CREATE OR REPLACE FUNCTION public.${fn}(`;
    assertEquals(sql.split(marca).length - 1, 1, `${fn}: uma definicao so`);
    const i = sql.indexOf(marca);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(i));
    assert(m, "sem delimitador");
    const a = i + m.index + m[0].length;
    return sql.slice(a, sql.indexOf(m[1], a)).replace(/\r/g, "");
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  const hInf = md5(corpo(migration, "informar_email_da_visitante"));
  const hRei = md5(corpo(migration, "reivindicar_comprovante_da_visitante"));
  for (const h of [hInf, hRei]) {
    // pre-voo (reaplicacao) e pos-voo citam o md5; o rollback confere o mesmo antes do DROP.
    assertEquals(
      migration.split(`'${h}'`).length - 1,
      2,
      `pre-voo e pos-voo citam ${h}`,
    );
    assertStringIncludes(rollback, `'${h}'`);
  }
  const itens = [
    "informar_email_da_visitante: corpo exato (md5), uma so, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE de anon e authenticated (nem PUBLIC nem service_role)",
    "reivindicar_comprovante_da_visitante: corpo exato (md5), uma so, plpgsql SECURITY DEFINER VOLATILE, search_path=public, EXECUTE so do service_role",
    "o teto de e-mail da 20261217000000: reservar_vaga_de_email e chave_do_destinatario com os corpos dela, liberar_email_de_confirmacao no ar",
    "marketplace_orders: as colunas que as duas leem, com o tipo esperado",
  ];
  for (const consulta of [A212, B212]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(marketplace_orders|email_da_loja_contadores)\b/i.test(
        limpo,
      ),
      `${consulta}: le so catalogo`,
    );
    assert(
      !/\b(public\.)?(informar_email_da_visitante|reivindicar_comprovante_da_visitante|reservar_vaga_de_email|chave_do_destinatario|liberar_email_de_confirmacao)\s*\(/i.test(
        limpo,
      ),
      `${consulta}: nao chama funcao da loja`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A212}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B212}.sql`),
  );
  // A 212a aceita a reserva sucessora; a 212b continua espelhando o pre-voo da 1656.
  const reserva1672 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql`,
  );
  const h1672 = md5(corpo(reserva1672, "reivindicar_comprovante_da_visitante"));
  // ... e a 20261700000000 (o teto da loja vem de uma funcao so) e a ultima sucessora da reserva da visitante.
  const reserva1700 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261700000000_o_comprovante_aguenta_o_dia_forte.sql`,
  );
  const h1700 = md5(corpo(reserva1700, "reivindicar_comprovante_da_visitante"));
  assertStringIncludes(
    sqlA,
    `COALESCE(f.n = 1 AND f.h = '${hInf}' AND f.atributos, false)`,
  );
  assertStringIncludes(
    sqlA,
    `COALESCE(f.n = 1 AND f.h IN ('${hRei}', '${h1672}', '${h1700}') AND f.atributos, false)`,
  );
  for (const h of [hInf, hRei]) {
    assertStringIncludes(
      sqlB,
      `COALESCE(f.n = 0 OR (f.n = 1 AND f.h = '${h}' AND f.atributos), false)`,
    );
  }
  assert(!sqlA.includes("f.n = 0"), "a 212a nao aceita a funcao ausente");
  // O teto que as duas usam: os corpos da 20261217000000, os mesmos do pre-voo.
  for (const h of [
    "373815e668edf9480d2dce94fb59d467",
    "b5a9a0f8bb405c082cdb8cb7ee662d1e",
  ]) {
    assertStringIncludes(sqlA, `'${h}'`);
    assertStringIncludes(sqlB, `'${h}'`);
    assertStringIncludes(migration, `'${h}'`);
  }
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/a-visitante-deixa-o-email-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A212,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261656000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B212);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 212a: ${chave} nao se aplica`);
  for (const pedaco of [hInf, hRei, "212b", "212a", "rollback-manual-"])
    assertStringIncludes(lote[0]._comentario, pedaco);
});

// 213 (28/11/2026): o lote da 20261657000000 (o produto com todos os tamanhos desligados nao volta a venda sozinho). Rol fechado de 3
// linhas, o mesmo na 213a e na 213b, so catalogo; a 213a espera os corpos desta e a 213b os da 20261653000000 ou os desta. Os md5 saem do
// PRE-VOO da propria migration e sao RECALCULADOS dos arquivos (os desta e os da 1653, que o rollback devolve byte a byte); as consultas
// das antecessoras (209a, 202a, 96a, 110a, 43a, 67a e 8e) aceitam os desta como sucessora.
Deno.test("213a/213b — rol fechado, um statement so de catalogo, md5 do pre-voo da 20261657000000 recalculado dos arquivos, menu, rpc-ci, release, lote no canais e as antecessoras aceitam a sucessora", async () => {
  const {
    contarStatements,
    listarConsultas,
    ROL_FECHADO_POR_CONSULTA,
    veredictoDaConsulta,
  } = require(SCRIPT);
  const { createHash } = require("node:crypto");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const A213 =
    "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado";
  const B213 =
    "213b-antes-o-produto-todo-desligado-nao-volta-a-venda-base-vigente";
  const NOME = "20261657000000_o_produto_todo_desligado_nao_volta_a_venda.sql";
  const migration = await Deno.readTextFile(`${MIGRATIONS_DIR}/${NOME}`);
  const rollback = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/rollback-manual-${NOME}`,
  );
  const m1653 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261653000000_a_peca_da_variacao_desligada_espera_a_lojista.sql`,
  );
  const parDev = /v_hash NOT IN \('([0-9a-f]{32})', '([0-9a-f]{32})'\)/.exec(
    migration,
  );
  assert(parDev, "o pre-voo cita (vigente, desta) de devolver_estoque");
  const [, devVigente, devDesta] = parDev;
  const parConcl =
    /'public\.admin_devolucao_concluir\(uuid,text,jsonb,numeric,text\)', '([0-9a-f]{32})', '([0-9a-f]{32})'/.exec(
      migration,
    );
  assert(
    parConcl,
    "o pre-voo cita (anterior, desta) de admin_devolucao_concluir",
  );
  const [, conclVigente, conclDesta] = parConcl;
  // O corpo entre o delimitador de dolar do UM CREATE OR REPLACE da funcao no arquivo.
  const corpo = (sql: string, fn: string) => {
    const marca = `CREATE OR REPLACE FUNCTION public.${fn}(`;
    assertEquals(sql.split(marca).length - 1, 1, `${fn}: uma definicao so`);
    const i = sql.indexOf(marca);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(i));
    assert(m, "sem delimitador");
    const a = i + m.index + m[0].length;
    return sql.slice(a, sql.indexOf(m[1], a)).replace(/\r/g, "");
  };
  const md5 = (s: string) =>
    createHash("md5").update(s).digest("hex") as string;
  assertEquals(md5(corpo(migration, "devolver_estoque")), devDesta);
  assertEquals(md5(corpo(m1653, "devolver_estoque")), devVigente);
  assertEquals(md5(corpo(migration, "admin_devolucao_concluir")), conclDesta);
  assertEquals(md5(corpo(m1653, "admin_devolucao_concluir")), conclVigente);
  for (const fn of ["devolver_estoque", "admin_devolucao_concluir"])
    assertEquals(
      corpo(rollback, fn),
      corpo(m1653, fn),
      `o rollback e' o corpo da 1653 byte a byte (${fn})`,
    );
  const itens = [
    "devolver_estoque: corpo esperado (md5)",
    "admin_devolucao_concluir: corpo esperado (md5)",
    "devolver_estoque e admin_devolucao_concluir: uma so cada, plpgsql SECURITY DEFINER VOLATILE, search_path=public, devolver_estoque sem EXECUTE de aplicacao, admin_devolucao_concluir so de authenticated e service_role",
  ];
  for (const consulta of [A213, B213]) {
    assert(
      listarConsultas().includes(consulta),
      `falta a consulta ${consulta}`,
    );
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*WITH\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assert(
      !/FROM\s+public\.(marketplace_orders|marketplace_order_items|devolucoes|devolucao_itens|produtos|product_variants|pecas_sem_tamanho)\b/i.test(
        limpo,
      ),
      `${consulta}: le so catalogo`,
    );
    assert(
      !/\b(public\.)?(devolver_estoque|admin_devolucao_concluir)\s*\(/i.test(
        limpo,
      ),
      `${consulta}: nao chama funcao da loja`,
    );
    assertStringIncludes(menu, `- ${consulta}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${consulta}.sql"`).length - 1,
      2,
    );
    assert(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assertEquals(
      new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(consulta),
      itens,
    );
    for (const item of itens) assertStringIncludes(sql, `'${item}'`);
    const linhas = itens.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    const veredicto = (resposta: unknown[]) =>
      veredictoDaConsulta({
        consulta,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: resposta,
      });
    assertStringIncludes(
      veredicto(linhas),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(veredicto(linhas.slice(1)), "rol=invalido");
  }
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${A213}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${B213}.sql`),
  );
  // A 213a aceita os corpos desta (e, como sucessoras, os da 20261659000000, que a 215a confere), nunca os da 1653; a 213b, os da
  // 1653 OU os desta (reaplicacao idempotente).
  const m1659 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql`,
  );
  const dev1659 = md5(corpo(m1659, "devolver_estoque"));
  const concl1659 = md5(corpo(m1659, "admin_devolucao_concluir"));
  // A 20261683000000 (a troca baixa a peca entregue) sucede a 1659 na conclusao: a 213a aceita tambem o corpo dela.
  const m1683 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql`,
  );
  const concl1683 = md5(corpo(m1683, "admin_devolucao_concluir"));
  assertStringIncludes(sqlA, `IN ('${devDesta}', '${dev1659}')`);
  assertStringIncludes(
    sqlA,
    `IN ('${conclDesta}', '${concl1659}', '${concl1683}')`,
  );
  // O vivo da sucessora aparece como o esperado desta (a 215a e' quem diz qual).
  assertStringIncludes(
    sqlA,
    `CASE WHEN h = '${dev1659}' THEN '${devDesta}' ELSE h END`,
  );
  assertStringIncludes(
    sqlA,
    `CASE WHEN h IN ('${concl1659}', '${concl1683}') THEN '${conclDesta}' ELSE h END`,
  );
  assert(
    !sqlA.includes(devVigente) && !sqlA.includes(conclVigente),
    "a 213a nao pode aceitar os corpos da 1653",
  );
  assertStringIncludes(sqlB, `IN ('${devVigente}', '${devDesta}')`);
  assertStringIncludes(sqlB, `IN ('${conclVigente}', '${conclDesta}')`);
  // As consultas das antecessoras aceitam os desta como SUCESSORA: senao reprovam em toda loja depois do apply.
  for (const [ficha, h] of [
    [
      "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
      devDesta,
    ],
    [
      "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
      conclDesta,
    ],
    ["202a-conferir-a-peca-que-volta-sem-tamanho-aplicado", devDesta],
    ["202a-conferir-a-peca-que-volta-sem-tamanho-aplicado", conclDesta],
    [
      "96a-conferir-o-estoque-que-volta-tranca-na-mesma-ordem-aplicado",
      devDesta,
    ],
    [
      "110a-conferir-a-conclusao-da-devolucao-tranca-na-mesma-ordem-da-compra-aplicado",
      conclDesta,
    ],
    ["43a-conferir-reembolso-em-duvida-aplicado", conclDesta],
    ["67a-conferir-reembolso-manual-reserva-aplicado", conclDesta],
    ["8e-conferir-92-a-202-aplicado", conclDesta],
  ])
    assertStringIncludes(
      sqlSemComentarios(
        await Deno.readTextFile(`${CONSULTAS_DIR}/${ficha}.sql`),
      ),
      `'${h}'`,
      ficha,
    );
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/o-produto-todo-desligado-nao-volta-a-venda-viva.cjs",
  );
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lote = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A213,
  );
  assertEquals(lote.length, 1);
  assertEquals(lote[0].versoes, ["20261657000000"]);
  assertEquals(lote[0].ausenciaConfirmadaPor, B213);
  for (const chave of ["backfillLedger", "nuncaAplicar", "soNosRefs"])
    assert(!(chave in lote[0]), `lote da 213a: ${chave} nao se aplica`);
  const ordem = canais.provasDeObjetos.map(
    (p: { consulta: string }) => p.consulta,
  );
  const a209lote =
    "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado";
  assert(
    ordem.indexOf(a209lote) >= 0 &&
      ordem.indexOf(a209lote) < ordem.indexOf(A213),
    "o lote da 213a vem depois do da 209a",
  );
});

// 129: medicao ANTES; nao autoriza apply nem registra uma prova de pos-aplicacao.
const CONSULTAS_129 = [
  "129b-antes-o-cancelamento-e-o-avanco-conferem-base-vigente",
  "129m-medir-corrida-e-avanco-com-estorno",
];

Deno.test("129 — as duas consultas existem, sao um SELECT/WITH sem escrita e estao no menu e no RPC CI", async () => {
  const { contarStatements, listarConsultas } = require(SCRIPT);
  const workflow = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of CONSULTAS_129) {
    assert(listarConsultas().includes(nome), `falta a consulta ${nome}`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");
    assertEquals(contarStatements(sql), 1);
    assert(/^\s*(SELECT|WITH)\b/i.test(limpo));
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
        limpo,
      ),
    );
    assertStringIncludes(workflow, `- ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
    );
  }
});

Deno.test("129b — hashes extraidos dos corpos sem CR, so catalogo e rol fechado recusa linha ausente ou duplicada", async () => {
  const { createHash } = require("node:crypto");
  const { ROL_FECHADO_POR_CONSULTA, estruturaDoRolFechado } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const nome = CONSULTAS_129[0];
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
  const fontes = [
    [
      "avancar_status_do_pedido",
      "20261345000000_o_avanco_confere_o_status_esperado.sql",
      "fa38bcea0cc69ffff200d8e2c81bd0d3",
    ],
    [
      "pedido__mudar_status",
      "20261198000000_cancelar_pedido_anula_a_cobranca.sql",
      "4623b27a07468553d6ac00a888e04db4",
    ],
    [
      "cancelar_pedido_com_cobranca",
      "20261198000000_cancelar_pedido_anula_a_cobranca.sql",
      "e924c8fd33bb87e86a4a3fbd4fefde4e",
    ],
  ];
  for (const [fn, arquivo, hash] of fontes) {
    const fonte = (
      await Deno.readTextFile(`${MIGRATIONS_DIR}/${arquivo}`)
    ).replace(/\r/g, "");
    const ini = fonte.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    assert(ini >= 0);
    const definicao = fonte.slice(ini, fonte.indexOf("\n$$;", ini) + 4);
    const corpo = definicao.split("AS $$")[1].slice(0, -3);
    assertEquals(createHash("md5").update(corpo).digest("hex"), hash);
    assertStringIncludes(sql, hash);
  }
  assert(!/\b(?:FROM|JOIN)\s+public\./i.test(sqlSemComentarios(sql)));
  const itens = [...sql.matchAll(/SELECT '([^']+)'/g)].map((m) => m[1]);
  assertEquals(
    itens,
    new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome),
  );
  assertEquals(itens.length, 18);
  assert(CONSULTAS_DE_ROL_FECHADO.has(nome));
  assert(!CONSULTAS_DE_ROL_FECHADO.has(CONSULTAS_129[1]));
  const linhas = itens.map((item) => ({
    item,
    esperado: "sim",
    vivo: "sim",
    ok: true,
  }));
  assertEquals(estruturaDoRolFechado(linhas, itens), null);
  assert(estruturaDoRolFechado(linhas.slice(1), itens) !== null);
  assert(estruturaDoRolFechado([...linhas, linhas[0]], itens) !== null);
});

Deno.test("129m — a projecao publica contem APENAS oito contagens, nunca id, nome, email, telefone ou valor individual", async () => {
  const sql = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTAS_129[1]}.sql`),
  ).trim();
  assert(/^SELECT\s/.test(sql));
  assert(/\nFROM public\.marketplace_orders o;\s*$/.test(sql));
  const projecoes = sql
    .replace(/^SELECT\s+/, "")
    .replace(/\nFROM public\.marketplace_orders o;\s*$/, "")
    .split(/,\n {2}/);
  const aliases = projecoes.map((p) => {
    const t = p.trim();
    const ehContagem =
      t.startsWith("count(*) AS ") || t.startsWith("count(*) FILTER (WHERE");
    const m = ehContagem ? t.match(/ AS ([a-z_]+)$/) : null;
    assert(m, `projecao nao e contagem anonima: ${p}`);
    assert(
      !/(?:^|_)(id|nome|name|email|telefone|phone|valor)(?:_|$)/i.test(m[1]),
    );
    return m[1];
  });
  assertEquals(aliases, [
    "vivos_com_pagamento_estornado",
    "pedidos_avancados_depois_do_estorno",
    "cancelados_ate_dois_minutos_apos_avanco_por_outro_ator",
    "cancelados_vindos_de_entregue_fora_do_balcao",
    "pedidos_reativados",
    "vivos_com_estoque_devolvido",
    "estorno_integral_sem_selo",
    "total_de_pedidos",
  ]);
  assertStringIncludes(sql, "a.created_at > o.estorno_manual_registrado_em");
  assertStringIncludes(
    sql,
    "a.new_status IN ('processing', 'shipping', 'delivered')",
  );
  assertStringIncludes(sql, "c.created_at > a.created_at");
  assertStringIncludes(
    sql,
    "c.created_at <= a.created_at + interval '2 minutes'",
  );
  assertStringIncludes(sql, "c.created_by <> a.created_by");
  assertStringIncludes(sql, "o.canal IS DISTINCT FROM 'presencial'");
  assertStringIncludes(sql, "c.old_status = 'delivered'");
  assertStringIncludes(
    sql,
    "r.old_status = 'cancelled' AND r.new_status <> 'cancelled'",
  );
  assertStringIncludes(sql, "o.stock_returned_at IS NOT NULL");
  assertStringIncludes(sql, "o.valor_estornado >= o.total AND o.total > 0");
  assertStringIncludes(sql, "o.payment_status <> 'estornado'");
});

const TOKEN_FALSO = "sbp_segredo-de-teste-nunca-pode-aparecer-no-log";
const REF_LOJA = "cafkrminfnokvgjqtkle";
const REF_SANDBOX = "lofznuxcvezrhxsgjqyg";

function semComentarios(yaml: string): string {
  return yaml
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
}

/** Lista os nomes (sem `.sql`) dos arquivos de consulta que NÃO são do ledger. */
async function listarNomesDeConsultaNoDisco(): Promise<string[]> {
  const nomes: string[] = [];
  for await (const entrada of Deno.readDir(CONSULTAS_DIR)) {
    if (
      entrada.isFile &&
      entrada.name.endsWith(".sql") &&
      !entrada.name.startsWith("ledger-")
    ) {
      nomes.push(entrada.name.slice(0, -4));
    }
  }
  return nomes.sort();
}

Deno.test("o workflow, do jeito que está no arquivo", async (t) => {
  const yaml = semComentarios(await Deno.readTextFile(WORKFLOW));

  await t.step(
    "só dispara à mão: workflow_dispatch e nenhum gatilho automático",
    () => {
      assertStringIncludes(yaml, "workflow_dispatch:");
      for (const gatilho of [
        "\n  push:",
        "\n  pull_request:",
        "\n  schedule:",
        "\n  release:",
      ]) {
        assert(
          !yaml.includes(gatilho),
          `gatilho automático no workflow: ${gatilho.trim()}`,
        );
      }
    },
  );

  await t.step("nenhum `node -e` inline — a lógica mora no script", () => {
    assert(!yaml.includes("node -e"), "o workflow chama node -e inline");
    assertStringIncludes(yaml, "node scripts/publicacao/conferir-banco.cjs");
  });

  await t.step(
    "a lista `choice` de `consulta` bate com os arquivos da pasta, mais backups",
    async () => {
      const arquivosNoDisco = await listarNomesDeConsultaNoDisco();
      const m = yaml.match(
        /* eslint-disable-next-line security/detect-unsafe-regex --
         * Entrada é sempre o próprio conferir-banco-da-loja.yml deste
         * repositório (poucos KB), nunca rede — mesma classe de justificativa
         * de tests/migration_a_loja_declara_a_sua_configuracao_publica_test.ts. */
        /consulta:[\s\S]*?options:\n((?:\s{6,}- .+\n?)+)/,
      );
      assert(m, "não achei a lista `options` do input `consulta`");
      const opcoes = m[1]
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => l.replace(/^- /, ""));
      assertEquals(
        opcoes.filter((o) => o !== "backups").sort(),
        arquivosNoDisco,
        "a lista `options` de `consulta` não bate com os arquivos de scripts/publicacao/consultas/",
      );
      assert(opcoes.includes("backups"), "falta a opção `backups`");
      assert(
        opcoes.includes("3a-cpf-no-endereco"),
        "falta a opção `3a-cpf-no-endereco` (janela 23/09-26/09 do CPF no endereço)",
      );
      assert(
        opcoes.includes("4a-definer-alcancavel-pelo-leitor"),
        "falta a opção `4a-definer-alcancavel-pelo-leitor` (achado #3, rodada 3)",
      );
      assert(
        opcoes.includes("5a-antes-da-79-e-80"),
        "falta a opção `5a-antes-da-79-e-80` (pré-voo da 79/80)",
      );
      assert(
        opcoes.includes("6a-conferir-79-a-82"),
        "falta a opção `6a-conferir-79-a-82` (pré-checagem do ledger 79-82)",
      );
      assert(
        opcoes.includes("7a-conferir-83"),
        "falta a opção `7a-conferir-83` (pré-checagem do ledger 83)",
      );
    },
  );

  await t.step(
    "`projeto` é string (sem choice/options) com default loja e validado contra scripts/frota/lojas.json — nunca mais projeto_ref de texto livre (achado #1, rodada 2)",
    () => {
      assert(
        !yaml.includes("projeto_ref:"),
        "o workflow ainda declara o input projeto_ref (texto livre)",
      );
      assertStringIncludes(yaml, "projeto:");
      // T46-07: `projeto` é `type: string` (sem `choice`/`options`, para escalar
      // a 300+ lojas); o passo "Confere a loja no cadastro" recusa "loja
      // desconhecida" ANTES de qualquer segredo, e o ref continua resolvido por
      // `resolverRef` (mesmo cadastro).
      const blocoProjeto = semComentarios(yaml).match(
        /\n {6}projeto:\n([\s\S]*?)\n {6}expected_sha:/,
      )?.[1];
      assert(blocoProjeto, "bloco do input projeto não encontrado");
      assertStringIncludes(
        blocoProjeto,
        "required: false\n        type: string\n        default: loja",
      );
      assert(!blocoProjeto.includes("options:"));
      assert(!yaml.includes("LOJAS-OPCOES"));
      assertStringIncludes(yaml, "scripts/frota/lojas.cjs validar");
    },
  );

  await t.step(
    "o job do ledger só roda com gravar_ledger != nao E confirmar == GRAVAR",
    () => {
      const iLedger = yaml.indexOf("\n  ledger:");
      assert(iLedger > 0, "não achei o job `ledger`");
      const blocoLedger = yaml.slice(iLedger);
      assertStringIncludes(blocoLedger, "inputs.confirmar == 'GRAVAR'");
      assertStringIncludes(blocoLedger, "inputs.gravar_ledger != 'nao'");
    },
  );

  await t.step(
    "o job do ledger compartilha o grupo de concorrência com aplicar-migrations, com queue: max (achado #1, rodada 3)",
    () => {
      const iLedger = yaml.indexOf("\n  ledger:");
      const blocoLedger = yaml.slice(iLedger);
      // 26/11/2026: o grupo é POR BANCO (banco-da-loja-<ref>, gerado do
      // cadastro; ver tests/frota_grupo_do_banco_test.ts).
      assertStringIncludes(blocoLedger, "group: banco-da-loja-${{ fromJSON(");
      assertStringIncludes(blocoLedger, "cancel-in-progress: false");
      // Sem `queue: max` a fila padrão ("single") CANCELA o run pendente
      // em vez de esperar a vez — a fila padrão nunca deveria ser usada
      // aqui (o ledger não pode pular uma faixa no meio).
      assertStringIncludes(blocoLedger, "queue: max");
    },
  );

  await t.step(
    "gravar_ledger é choice fechado nao/72-74/75-78/79-82/83",
    () => {
      assertStringIncludes(
        yaml,
        // "83" entre aspas de propósito (achado 10, revisão de risco): sem
        // aspas é um YAML bare scalar NUMÉRICO — as outras opções têm hífen
        // (72-74 etc.) e nunca são ambíguas, só esta é um inteiro puro.
        'options:\n          - nao\n          - 72-74\n          - 75-78\n          - 79-82\n          - "83"',
      );
    },
  );

  await t.step("o segredo é o SUPABASE_ACCESS_TOKEN, nunca literal", () => {
    assertStringIncludes(yaml, "${{ secrets.SUPABASE_ACCESS_TOKEN }}");
    assert(
      !/SUPABASE_ACCESS_TOKEN:\s*["']?(sbp_|eyJ)/.test(yaml),
      "token literal no workflow",
    );
  });
});

Deno.test("resolverRef — projeto fechado loja/sandbox (achado #1, rodada 2)", () => {
  const { resolverRef, REFS_POR_PROJETO } = require(SCRIPT);

  assertEquals(resolverRef("loja"), REF_LOJA);
  assertEquals(resolverRef("sandbox"), REF_SANDBOX);
  assertEquals(REFS_POR_PROJETO.loja, REF_LOJA);
  assertEquals(REFS_POR_PROJETO.sandbox, REF_SANDBOX);

  // Os dois payloads provados contra o stub da revisão de risco (guard.cjs
  // não se aplica aqui — é ref.cjs): nenhum chega a virar ref.
  for (const malicioso of [
    "cafkrminfnokvgjqtkle/restart#",
    "cafkrminfnokvgjqtkle/pause?",
    "x/../outroprojetoabcdefgh/database/query#",
    "producao",
    "",
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ]) {
    let lancou = false;
    try {
      resolverRef(malicioso);
    } catch {
      lancou = true;
    }
    assert(lancou, `resolverRef("${malicioso}") deveria lançar`);
  }
});

Deno.test("dividirEmStatements/contarStatements — o lexer, inclusive P1-P8", async (t) => {
  const { contarStatements, dividirEmStatements } = require(SCRIPT);

  await t.step("um SELECT simples conta 1", () => {
    assertEquals(contarStatements("SELECT 1;"), 1);
  });

  await t.step("SELECT sem ; final ainda conta 1", () => {
    assertEquals(contarStatements("SELECT 1"), 1);
  });

  await t.step("dois statements de verdade contam 2", () => {
    assertEquals(contarStatements("SELECT 1; SELECT 2;"), 2);
  });

  await t.step(
    "`;` dentro de string $tag$...$tag$ não conta como fim de statement",
    () => {
      const sql = "SELECT $marcador$a; b; c$marcador$ AS x;";
      assertEquals(contarStatements(sql), 1);
    },
  );

  await t.step("`;` dentro de comentário de linha (\\n) não conta", () => {
    assertEquals(contarStatements("SELECT 1; -- troque por 2; e 3;\n"), 1);
  });

  await t.step("`;` dentro de string simples '...' não conta", () => {
    assertEquals(contarStatements("SELECT 'a;b;c' AS x;"), 1);
  });

  await t.step(
    "P1 — string E'' com escape de barra (\\') não engana mais o lexer",
    () => {
      const sql =
        "SELECT E'\\'' AS a; COMMIT; INSERT INTO alvo VALUES (1); SELECT 'x' AS b";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "P2 — identificador com $ colado (x$y$) não abre dollar-quote",
    () => {
      const sql =
        "SELECT 1 AS x$y$; COMMIT; INSERT INTO alvo VALUES (2); SELECT 1";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "P3 — comentário -- terminado só por \\r fecha do mesmo jeito que \\n",
    () => {
      const sql =
        "SELECT 1 AS a; --nota\rCOMMIT; INSERT INTO alvo VALUES (3); SELECT 1 AS b";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step("P4 — dollar-quote com tag não-ASCII ($é$) fecha certo", () => {
    const sql =
      "SELECT $é$ ' $é$ AS a; COMMIT; INSERT INTO alvo VALUES (4); SELECT ' ' AS b";
    assertEquals(contarStatements(sql), 4);
  });

  await t.step(
    "P5 — identificador terminado em e/E colado numa string não abre E-string (rodada 3)",
    () => {
      const sql =
        "SELECT name'\\' AS a; COMMIT; INSERT INTO alvo VALUES (5); SELECT 'x\\' AS b";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "P6 — $ depois de símbolo não-ASCII (x€$a$) não abre dollar-quote (rodada 3)",
    () => {
      const sql =
        "SELECT 1 AS x€$a$; COMMIT; INSERT INTO alvo VALUES (6); SELECT 1";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "P7 — tag de dollar-quote sem ser letra Unicode ($€$) fecha certo (rodada 3)",
    () => {
      const sql =
        "SELECT $€$ ' $€$ AS a; COMMIT; INSERT INTO alvo VALUES (7); SELECT ' ' AS b";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "P8 — $ depois de letra fora do BMP (𝑥$a$) não abre dollar-quote (rodada 3)",
    () => {
      const sql =
        "SELECT 1 AS 𝑥$a$; COMMIT; INSERT INTO alvo VALUES (8); SELECT 1";
      assertEquals(contarStatements(sql), 4);
    },
  );

  await t.step(
    "todo arquivo real de scripts/publicacao/consultas/ (inclusive ledger) tem exatamente 1 statement",
    async () => {
      for await (const entrada of Deno.readDir(CONSULTAS_DIR)) {
        if (!entrada.isFile || !entrada.name.endsWith(".sql")) continue;
        const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${entrada.name}`);
        assertEquals(
          contarStatements(sql),
          1,
          `${entrada.name} deveria ter exatamente 1 statement`,
        );
      }
    },
  );

  await t.step("dividirEmStatements devolve os pedaços na ordem", () => {
    const pedacos = dividirEmStatements("SELECT 1; SELECT 2;");
    assertEquals(pedacos.length, 2);
    assertStringIncludes(pedacos[0], "SELECT 1");
    assertStringIncludes(pedacos[1], "SELECT 2");
  });

  await t.step(
    "3a-cpf-no-endereco.sql só devolve contagem — nenhum CPF na saída",
    async () => {
      const sql = await Deno.readTextFile(
        `${CONSULTAS_DIR}/3a-cpf-no-endereco.sql`,
      );
      for (const linha of sql.split("\n")) {
        if (/->>?\s*'cpf'/i.test(linha)) {
          assert(
            /count\(|regexp_replace\(/i.test(linha),
            `esta linha projeta o CPF fora de count()/regexp_replace(): ${linha.trim()}`,
          );
        }
      }
      assertStringIncludes(sql, "count(*)");
    },
  );

  await t.step(
    "3a-cpf-no-endereco.sql: a lista do SELECT só tem agregados (e a data de agrupamento) — nunca customer_data cru",
    async () => {
      const sql = await Deno.readTextFile(
        `${CONSULTAS_DIR}/3a-cpf-no-endereco.sql`,
      );
      const inicio = sql.indexOf("SELECT\n") + "SELECT\n".length;
      const fim = sql.indexOf("\nFROM public.marketplace_orders");
      assert(inicio > 0 && fim > inicio, "não achei a lista do SELECT de 3a");
      const listaDeColunas = sql.slice(inicio, fim);
      // Separa por vírgula NO NÍVEL 0 de parênteses — uma coluna como
      // `so_apaga_por_opcao_de_frete` tem vírgula DENTRO do FILTER (...) e
      // quebra em várias linhas; splitar por "\n" ingenuamente cortaria essa
      // coluna ao meio.
      const colunas: string[] = [];
      let atual = "";
      let profundidade = 0;
      for (const ch of listaDeColunas) {
        if (ch === "(") profundidade++;
        if (ch === ")") profundidade--;
        if (ch === "," && profundidade === 0) {
          colunas.push(atual);
          atual = "";
        } else {
          atual += ch;
        }
      }
      if (atual.trim()) colunas.push(atual);
      assertEquals(colunas.length, 13, "3a deveria ter 13 colunas no SELECT");
      for (const coluna of colunas) {
        const c = coluna.trim();
        assert(
          /^\(o\.created_at AT TIME ZONE/.test(c) ||
            /^count\(|^min\(|^max\(/.test(c),
          `coluna fora do padrão agregado/data de agrupamento: ${c.slice(0, 80)}`,
        );
      }
      assert(
        !/\bAS\s+customer_data\b/i.test(sql),
        "customer_data não pode ser projetado cru na saída",
      );
    },
  );

  await t.step(
    "4a-definer-alcancavel-pelo-leitor.sql confere SECURITY DEFINER em QUALQUER schema, com sentinela de papel ausente (rodada 4)",
    async () => {
      const sql = await Deno.readTextFile(
        `${CONSULTAS_DIR}/4a-definer-alcancavel-pelo-leitor.sql`,
      );
      assertStringIncludes(sql, "prosecdef");
      assertStringIncludes(sql, "has_function_privilege");
      assertStringIncludes(
        sql,
        "to_regrole('supabase_read_only_user')",
        "sem to_regrole, a consulta ERRA (em vez de ficar muda) se o papel não existir",
      );
      // Rodada 4: não pode mais filtrar só `public` — uma definer alcançável
      // em QUALQUER OUTRO schema também escreve (achado E do revisor).
      assert(
        !/pronamespace\s*=\s*'public'/.test(sql),
        "a consulta não pode mais filtrar só o schema public",
      );
      assertStringIncludes(
        sql,
        "pg_catalog",
        "precisa excluir pg_catalog explicitamente ao olhar todos os schemas",
      );
      assertStringIncludes(
        sql,
        "information_schema",
        "precisa excluir information_schema explicitamente ao olhar todos os schemas",
      );
      // Rodada 4: sentinela — "0 linhas" não pode significar a mesma coisa
      // quando o papel não existe e quando ele existe e nada é alcançável.
      assertStringIncludes(
        sql,
        "AUSENTE",
        "precisa de uma linha sentinela distinguindo 'papel ausente' de 'nada alcançável'",
      );
      assertStringIncludes(
        sql,
        "IS NULL",
        "a sentinela precisa disparar quando to_regrole(...) vier NULL",
      );
      // Combina schema + nome — não é mais só o nome cru da função, porque
      // agora o mesmo nome pode existir em dois schemas diferentes.
      assertStringIncludes(sql, "pronamespace::regnamespace || '.' || proname");
      // Rodada 5 (achado do revisor, 26/09/2026): sem estas duas guardas a
      // consulta lista 7 falsos positivos contra o schema do zero (5
      // funções de gatilho + `forma_de_pagamento_aceita`, STABLE) — provado
      // num Postgres efêmero. `provolatile`/`prorettype` tiram esse ruído
      // sem esconder uma definer VOLATILE de verdade.
      assertStringIncludes(
        sql,
        "provolatile = 'v'",
        "sem filtrar por VOLATILE, função STABLE/IMMUTABLE (que o Postgres recusa escrever) vira falso positivo",
      );
      assertStringIncludes(
        sql,
        "prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)",
        "sem excluir RETURNS trigger, toda função de gatilho vira falso positivo (EXECUTE direto nem é uma chamada válida para ela)",
      );
    },
  );
});

Deno.test("5a-antes-da-79-e-80.sql — os hashes embutidos batem com o que a árvore REALMENTE tem (guarda md5)", async (t) => {
  const { createHash } = require("node:crypto");

  /** prosrc é o texto EXATO entre os delimitadores `$$` de uma função
   * `AS $$ ... $$` — inclusive a quebra de linha logo depois do "AS $$" e
   * a que vem antes do "$$;" de fechamento (confirmado contra o hash
   * `8bda9131ed0a7929ef5aa13df84238e3` que o preflight da 80 já cita para
   * o corpo que a 75 deixa). */
  function extrairCorpoDeFuncao(
    sqlMigracao: string,
    marcadorCreate: string,
  ): string {
    const inicioCreate = sqlMigracao.indexOf(marcadorCreate);
    assert(inicioCreate >= 0, `não achei "${marcadorCreate}" na migration`);
    const asIdx = sqlMigracao.indexOf("AS $$", inicioCreate);
    assert(asIdx >= 0, `não achei "AS $$" depois de "${marcadorCreate}"`);
    const inicioCorpo = asIdx + "AS $$".length;
    const fimCorpo = sqlMigracao.indexOf("\n$$;", inicioCorpo);
    assert(fimCorpo >= 0, "não achei o fechamento $$; do corpo");
    return sqlMigracao.slice(inicioCorpo, fimCorpo + 1);
  }

  function md5Normalizado(corpo: string): string {
    return createHash("md5").update(corpo.replace(/\r/g, "")).digest("hex");
  }

  await t.step(
    "cancelar_devolucao: o hash em 5a é o md5 REAL do corpo que a 20261175000000 deixa NESTA árvore " +
      "(escolha: computado do arquivo local, não só copiado do runbook §7.0 externo — dá para verificar sem sair da árvore, e bate com o valor que o runbook cita)",
    async () => {
      const sql75 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261175000000_a_devolucao_nasce_no_pedido.sql`,
      );
      const corpo = extrairCorpoDeFuncao(
        sql75,
        "CREATE OR REPLACE FUNCTION public.cancelar_devolucao(p_id uuid)",
      );
      const hash = md5Normalizado(corpo);
      assertEquals(
        hash,
        "45c56a39cc29f31ec5ff904f1929737e",
        "o corpo de cancelar_devolucao na 75 mudou nesta árvore — recalcule o valor de 5a e do runbook §7.0",
      );

      const sql5a = await Deno.readTextFile(
        `${CONSULTAS_DIR}/5a-antes-da-79-e-80.sql`,
      );
      assertStringIncludes(sql5a, hash);
    },
  );

  await t.step(
    "update_order_status_atomic: os hashes que 5a aceita são os MESMOS dois que o preflight da 80 aceita",
    async () => {
      const sql80 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261180000000_cliente_nao_cancela_com_cartao_vivo.sql`,
      );
      const inicioPreflight = sql80.indexOf("DO $preflight_20261180$");
      const fimPreflight = sql80.indexOf(
        "$preflight_20261180$;",
        inicioPreflight + 1,
      );
      assert(
        inicioPreflight >= 0 && fimPreflight > inicioPreflight,
        "não achei o bloco DO $preflight_20261180$ na 80",
      );
      const bloco = sql80.slice(inicioPreflight, fimPreflight);
      const hashes = [...bloco.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
      assertEquals(
        hashes.length,
        2,
        "o preflight da 80 deveria citar exatamente 2 hashes md5 (o da 75 e o dela própria)",
      );

      const sql5a = await Deno.readTextFile(
        `${CONSULTAS_DIR}/5a-antes-da-79-e-80.sql`,
      );
      for (const hash of hashes) {
        assertStringIncludes(
          sql5a,
          hash,
          `5a não cita o hash ${hash} que o preflight da 80 aceita`,
        );
      }

      // O 2º hash do preflight é, de fato, o que a PRÓPRIA 80 deixa no
      // corpo dela (comentado assim no arquivo: "corpo que ESTA migration
      // (80) deixa — reaplicação idempotente").
      const corpo80 = extrairCorpoDeFuncao(
        sql80,
        "CREATE OR REPLACE FUNCTION public.update_order_status_atomic(",
      );
      assertEquals(md5Normalizado(corpo80), hashes[1]);
    },
  );
});

Deno.test("6a-conferir-79-a-82.sql — os hashes/ACLs embutidos batem com o que a árvore REALMENTE tem (guarda contra a faixa 79-82)", async (t) => {
  const { createHash } = require("node:crypto");

  /** Mesma extração do teste de 5a (prosrc entre "AS $$" e o "\n$$;" de
   * fechamento) — repetida aqui, não importada, para este teste continuar
   * autocontido se o de 5a mudar de forma no futuro. */
  function extrairCorpoDeFuncao(
    sqlMigracao: string,
    marcadorCreate: string,
  ): string {
    const inicioCreate = sqlMigracao.indexOf(marcadorCreate);
    assert(inicioCreate >= 0, `não achei "${marcadorCreate}" na migration`);
    const asIdx = sqlMigracao.indexOf("AS $$", inicioCreate);
    assert(asIdx >= 0, `não achei "AS $$" depois de "${marcadorCreate}"`);
    const inicioCorpo = asIdx + "AS $$".length;
    const fimCorpo = sqlMigracao.indexOf("\n$$;", inicioCorpo);
    assert(fimCorpo >= 0, "não achei o fechamento $$; do corpo");
    return sqlMigracao.slice(inicioCorpo, fimCorpo + 1);
  }

  function md5Normalizado(corpo: string): string {
    return createHash("md5").update(corpo.replace(/\r/g, "")).digest("hex");
  }

  const sql6a = await Deno.readTextFile(
    `${CONSULTAS_DIR}/6a-conferir-79-a-82.sql`,
  );

  await t.step(
    "79 — cancelar_devolucao e admin_devolucao_liberar_vinculo_reverso: os hashes em 6a são o md5 REAL dos corpos que a 20261179000000 deixa NESTA árvore",
    async () => {
      const sql79 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261179000000_cancelar_devolucao_barra_compra_em_voo.sql`,
      );

      const corpoCancelar = extrairCorpoDeFuncao(
        sql79,
        "CREATE OR REPLACE FUNCTION public.cancelar_devolucao(p_id uuid)",
      );
      const hashCancelar = md5Normalizado(corpoCancelar);
      assertEquals(
        hashCancelar,
        "74fd42d04f8ea55257a0aec73bfcabc1",
        "o corpo de cancelar_devolucao na 79 mudou nesta árvore — recalcule o valor de 6a e do runbook §7.2",
      );
      assertStringIncludes(sql6a, hashCancelar);

      const corpoLiberar = extrairCorpoDeFuncao(
        sql79,
        "CREATE OR REPLACE FUNCTION public.admin_devolucao_liberar_vinculo_reverso(p_id uuid, p_conferi_no_melhor_envio boolean DEFAULT false)",
      );
      const hashLiberar = md5Normalizado(corpoLiberar);
      assertEquals(
        hashLiberar,
        "83144be5ac2bc52f07f02274023a83ab",
        "o corpo de admin_devolucao_liberar_vinculo_reverso na 79 mudou nesta árvore — recalcule o valor de 6a e do runbook §7.2",
      );
      assertStringIncludes(sql6a, hashLiberar);
    },
  );

  await t.step(
    "80 — update_order_status_atomic: o hash em 6a é o md5 REAL do corpo que a 20261180000000 deixa NESTA árvore",
    async () => {
      const sql80 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261180000000_cliente_nao_cancela_com_cartao_vivo.sql`,
      );
      const corpo80 = extrairCorpoDeFuncao(
        sql80,
        "CREATE OR REPLACE FUNCTION public.update_order_status_atomic(",
      );
      const hash80 = md5Normalizado(corpo80);
      assertEquals(
        hash80,
        "ed2f7fd3e0177c027720049b2fe55d3b",
        "o corpo de update_order_status_atomic na 80 mudou nesta árvore — recalcule o valor de 6a",
      );
      assertStringIncludes(sql6a, hash80);
    },
  );

  await t.step(
    "81 — os mesmos três has_function_privilege() do bloco DO $$ final da 20261181000000 aparecem em 6a",
    async () => {
      const sql81 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261181000000_pedido_por_whatsapp_fecha_para_anon.sql`,
      );
      const inicioBlindagem = sql81.indexOf("DO $$");
      assert(
        inicioBlindagem >= 0,
        "não achei o bloco DO $$ de blindagem na 81",
      );
      const blocoBlindagem = sql81.slice(inicioBlindagem);
      const checagens = [
        ...blocoBlindagem.matchAll(
          /has_function_privilege\('(anon|authenticated)', '(public\.get_orders_by_(?:whatsapp_v3\(text,text,text\)|otp_v1\(text,text\)))', 'EXECUTE'\)/g,
        ),
      ].map((m) => m[0]);
      assert(
        checagens.length >= 3,
        `esperava pelo menos 3 checagens de has_function_privilege no bloco de blindagem da 81, achei ${checagens.length}`,
      );
      for (const checagem of checagens) {
        assertStringIncludes(
          sql6a,
          checagem,
          `6a não cita a checagem "${checagem}" que o bloco de blindagem da 81 usa`,
        );
      }
    },
  );

  await t.step(
    "82 — o predicado de 6a (cpf dentro de customer_data.address) bate com a VERIFICAÇÃO FINAL da 20261182000000",
    async () => {
      function normalizar(s: string): string {
        return s.replace(/\s+/g, " ").trim();
      }

      const sql82 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261182000000_o_cpf_da_janela_sai_do_endereco.sql`,
      );
      const m82 = sql82.match(
        /SELECT count\(\*\) INTO v_restantes\s+FROM public\.marketplace_orders o\s+(WHERE[\s\S]*?);/,
      );
      assert(
        m82,
        "não achei a VERIFICAÇÃO FINAL (v_restantes) na migration 82",
      );
      const wherePredicado82 = normalizar(m82[1]);

      const m6a = sql6a.match(
        /'82 zero pedidos com cpf no endereco', \(SELECT count\(\*\)::text FROM public\.marketplace_orders o (WHERE[\s\S]*?)\), '0'\)/,
      );
      assert(
        m6a,
        "não achei a linha '82 zero pedidos com cpf no endereco' em 6a",
      );
      const wherePredicado6a = normalizar(m6a[1]);

      assertEquals(
        wherePredicado6a,
        wherePredicado82,
        "o predicado de 6a para a 82 tem de ser EXATAMENTE o mesmo da verificação final da migration (mesmo conjunto de linhas)",
      );
    },
  );
});

Deno.test("7a-conferir-83.sql — os hashes/ACLs embutidos batem com o que a árvore REALMENTE tem (guarda contra a faixa 83)", async (t) => {
  const { createHash } = require("node:crypto");

  /** Mesma extração do teste de 6a — repetida aqui, autocontida. */
  function extrairCorpoDeFuncao(
    sqlMigracao: string,
    marcadorCreate: string,
  ): string {
    const inicioCreate = sqlMigracao.indexOf(marcadorCreate);
    assert(inicioCreate >= 0, `não achei "${marcadorCreate}" na migration`);
    const asIdx = sqlMigracao.indexOf("AS $$", inicioCreate);
    assert(asIdx >= 0, `não achei "AS $$" depois de "${marcadorCreate}"`);
    const inicioCorpo = asIdx + "AS $$".length;
    const fimCorpo = sqlMigracao.indexOf("\n$$;", inicioCorpo);
    assert(fimCorpo >= 0, "não achei o fechamento $$; do corpo");
    return sqlMigracao.slice(inicioCorpo, fimCorpo + 1);
  }

  function md5Normalizado(corpo: string): string {
    return createHash("md5").update(corpo.replace(/\r/g, "")).digest("hex");
  }

  const sql7a = await Deno.readTextFile(`${CONSULTAS_DIR}/7a-conferir-83.sql`);
  const sql83 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261183000000_o_crm_ve_todo_mundo.sql`,
  );

  const FUNCOES_83: readonly [string, string, string][] = [
    [
      "crm__pedidos_nao_pagos",
      "CREATE OR REPLACE FUNCTION public.crm__pedidos_nao_pagos(p_ate timestamptz)",
      "cb48ff1b4cae231cf79a965f06578f82",
    ],
    [
      "crm__nunca_comprou",
      "CREATE OR REPLACE FUNCTION public.crm__nunca_comprou(p_ate timestamptz)",
      "9a83cf34789b8b67c245648c8d82fc42",
    ],
    [
      "crm_visao",
      "CREATE OR REPLACE FUNCTION public.crm_visao(p_inicio date, p_fim date)",
      "0e76e93760b7db349c294c40b4477c18",
    ],
    [
      "crm_clientes",
      "CREATE OR REPLACE FUNCTION public.crm_clientes(",
      "f31396c2f583756da56ae63a44cf09dc",
    ],
  ];

  for (const [nome, marcador, hashEsperado] of FUNCOES_83) {
    await t.step(
      `83 — ${nome}: o hash em 7a é o md5 REAL do corpo que a 20261183000000 deixa NESTA árvore`,
      () => {
        const corpo = extrairCorpoDeFuncao(sql83, marcador);
        const hash = md5Normalizado(corpo);
        assertEquals(
          hash,
          hashEsperado,
          `o corpo de ${nome} na 83 mudou nesta árvore — recalcule o valor de 7a e de SHA256_DO_LEDGER["83"]`,
        );
        assertStringIncludes(sql7a, hash);
      },
    );
  }

  await t.step(
    "83 — os 2 ajudantes novos SAEM de anon E authenticated em 7a (mesma régua de crm__vendas/crm__clientes_rfm)",
    () => {
      for (const funcao of [
        "crm__pedidos_nao_pagos(timestamptz)",
        "crm__nunca_comprou(timestamptz)",
      ]) {
        for (const papel of ["anon", "authenticated"]) {
          assertStringIncludes(
            sql7a,
            `has_function_privilege('${papel}', 'public.${funcao}', 'EXECUTE')::text, 'false'`,
          );
        }
      }
    },
  );
});

Deno.test({
  name: MIGRACAO_82_EXISTE
    ? "3a-cpf-no-endereco.sql — o WHERE bate com a CTE `alvo` da migration 82 (normalizando espaço em branco)"
    : "3a-cpf-no-endereco.sql — guarda de WHERE contra a migration 82 (IGNORADO: 20261182000000_o_cpf_da_janela_sai_do_endereco.sql ainda não está nesta árvore — mora em fix/cpf-sai-do-endereco, outra frente em andamento; ver a prova manual contra `git show 86df9432:...` no relatório da tarefa)",
  ignore: !MIGRACAO_82_EXISTE,
  fn: async () => {
    function normalizar(s: string): string {
      return s.replace(/\s+/g, " ").trim();
    }

    const sqlMigracao = await Deno.readTextFile(MIGRACAO_82);
    const inicioAlvo = sqlMigracao.indexOf("alvo AS (");
    assert(inicioAlvo >= 0, "não achei a CTE `alvo` na migration 82");
    const blocoAlvo = sqlMigracao.slice(inicioAlvo, inicioAlvo + 2000);
    const mMigracao = blocoAlvo.match(
      /FROM\s+public\.marketplace_orders\s+o\s+(WHERE[\s\S]*?)\s*FOR UPDATE OF o/,
    );
    assert(mMigracao, "não achei o WHERE da CTE `alvo` na migration 82");
    const whereMigracao = normalizar(mMigracao[1]);

    const sql3a = await Deno.readTextFile(
      `${CONSULTAS_DIR}/3a-cpf-no-endereco.sql`,
    );
    const mConsulta = sql3a.match(
      /FROM public\.marketplace_orders o\s*(WHERE[\s\S]*?)\s*GROUP BY/,
    );
    assert(mConsulta, "não achei o WHERE de 3a-cpf-no-endereco.sql");
    const whereConsulta = normalizar(mConsulta[1]);

    assertEquals(
      whereConsulta,
      whereMigracao,
      "o WHERE de 3a tem de alcançar EXATAMENTE o mesmo conjunto de linhas que a CTE `alvo` da 82 vai tocar",
    );
  },
});

// ---------------------------------------------------------------------------
// 8a..8g (04/10/2026) — as consultas do lote do método de publicação na CAF.
// ---------------------------------------------------------------------------
const CONSULTAS_8 = [
  "8a-antes-92-a-202-objetos-e-corpos",
  "8b-papeis-contraditorios",
  "8c-subtotal-divergente",
  "8d-orfas-pos-drain",
  "8e-conferir-92-a-202-aplicado",
  "8f-conferir-201",
  "8g-cron-reconciliar",
];

/** Referência CONGELADA da 8i de 084c52dc (antes do snapshot de visibilidade): o
 * oráculo de que a impressão continua saindo igual. Não é consulta do menu. */
const REFERENCIA_8I_084C52DC = `${RAIZ}/tests/banco/referencia/8i-084c52dc.sql`;

/** As CTEs de um WITH, por nome (o corpo com o espaço em branco colapsado):
 * "soma", "div", "alvo"... O nome vale sem a lista de colunas `alvo(ordem, tabela)`. */
function ctesDe(sql: string): Map<string, string> {
  const limpo = sqlSemComentarios(sql).replace(/\r/g, "");
  const ini = limpo.indexOf("WITH ");
  const fim = limpo.lastIndexOf("\n)\nSELECT item, esperado");
  assert(ini >= 0 && fim > ini, "não achei o WITH ... SELECT final");
  const partes = limpo.slice(ini + 5, fim + 2).split(/\n\), /);
  const mapa = new Map<string, string>();
  partes.forEach((parte, i) => {
    // eslint-disable-next-line security/detect-unsafe-regex -- o grupo opcional roda no máximo uma vez, `\w+` e `\(` não se sobrepõem, e a entrada é SQL do próprio repositório.
    const m = parte.match(/^(\w+)(?:\([^)]*\))? AS \(([\s\S]*)$/);
    assert(m, `CTE ilegível: ${parte.slice(0, 40)}`);
    const corpo = i === partes.length - 1 ? m[2].replace(/\n\)\s*$/, "") : m[2];
    mapa.set(m[1], corpo.replace(/\s+/g, " ").trim());
  });
  return mapa;
}

/** O SQL sem comentários de linha (o cabeçalho EXPLICA o que a consulta não faz). */
function sqlSemComentarios(sql: string): string {
  return sql
    .split(/\r?\n/)
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}

Deno.test("8a..8g — estão no menu do workflow, são UM SELECT só leitura, e a saída é item/esperado/vivo/ok", async (t) => {
  const { contarStatements } = require(SCRIPT);
  const yaml = await Deno.readTextFile(WORKFLOW);
  const m = yaml.match(/consulta:[\s\S]*?options:\n((?:\s{6,}- .+\n?)+)/);
  assert(m, "não achei as options de `consulta`");
  const opcoes = m[1].split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim());
  for (const nome of CONSULTAS_8) {
    await t.step(nome, async () => {
      assert(opcoes.includes(nome), `falta a opção ${nome} no workflow`);
      const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
      assertEquals(contarStatements(sql), 1, `${nome}: exatamente 1 statement`);
      const limpo = sqlSemComentarios(sql);
      assert(
        /^\s*(WITH|SELECT)\b/i.test(limpo),
        `${nome}: tem de começar por WITH/SELECT`,
      );
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
          limpo.replace(/'(?:[^']|'')*'/g, "''"),
        ),
        `${nome}: palavra de escrita fora de comentário/string`,
      );
      assert(
        /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok/.test(
          limpo,
        ),
        `${nome}: a saída final tem de ser item, esperado, vivo, ok`,
      );
      assert(/ORDER BY ok, item/.test(limpo), `${nome}: reprovadas primeiro`);
    });
  }
  await t.step("8b, 8c, 8d e 8g têm controle de visibilidade", async () => {
    for (const nome of CONSULTAS_8.filter((n) => /^8[bcdg]/.test(n))) {
      const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
      assert(
        sqlSemComentarios(sql).includes("'controle:"),
        `${nome}: sem linha de controle de visibilidade`,
      );
    }
  });
  await t.step(
    "8g nunca seleciona `command` nem `return_message` do cron",
    async () => {
      const limpo = sqlSemComentarios(
        await Deno.readTextFile(`${CONSULTAS_DIR}/8g-cron-reconciliar.sql`),
      );
      assert(
        !/\b(command|return_message)\b/i.test(limpo),
        "8g leria o comando do job (que consulta segredos do vault) ou a mensagem de retorno",
      );
    },
  );
  await t.step(
    "8c cita de onde vem a fórmula (a RPC que grava subtotal)",
    async () => {
      const sql = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8c-subtotal-divergente.sql`,
      );
      assertStringIncludes(
        sql,
        "20260951000000_frete_do_pedido_e_do_proprio_carrinho.sql",
      );
      assertStringIncludes(sql, "SUM(oi.quantity * oi.price)");
    },
  );
});

// 8h (04/10/2026) — PERFIL dos divergentes da 8c, só diagnóstico. Não é
// portão: a saída é secao/chave/pedidos, não item/esperado/vivo/ok.
Deno.test("8h — no menu, UM SELECT só leitura, mesma população da 8c, controles e nenhum dado pessoal ou de gateway", async (t) => {
  const { contarStatements } = require(SCRIPT);
  const nome = "8h-perfil-dos-pedidos-divergentes";
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
  const limpo = sqlSemComentarios(sql);
  await t.step("está no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const m = yaml.match(/consulta:[\s\S]*?options:\n((?:\s{6,}- .+\n?)+)/);
    assert(m, "não achei as options de `consulta`");
    const opcoes = m[1]
      .split("\n")
      .map((l) => l.replace(/^\s*-\s*/, "").trim());
    assert(opcoes.includes(nome), `falta a opção ${nome} no workflow`);
  });
  await t.step(
    "um statement, começa por WITH/SELECT, sem palavra de escrita",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*(WITH|SELECT)\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
          limpo.replace(/'(?:[^']|'')*'/g, "''"),
        ),
        "palavra de escrita fora de comentário/string",
      );
    },
  );
  await t.step(
    "a saída é secao, chave, pedidos e tem os controles de visibilidade",
    () => {
      assert(
        /SELECT secao, chave, pedidos\s+FROM r\s+ORDER BY ordem, chave;/.test(
          limpo,
        ),
      );
      assertStringIncludes(limpo, "'controle', 'pedidos visiveis'");
      assertStringIncludes(limpo, "'controle', 'itens de pedido visiveis'");
      for (const tabela of [
        "historico de status visivel",
        "registros de pagamento visiveis",
        "estornos visiveis",
        "devolucoes visiveis",
      ]) {
        assertStringIncludes(limpo, `'controle', '${tabela}'`);
      }
    },
  );
  await t.step(
    "nenhum campo agrupado sai cru: lista fixa ou '(fora da lista, nao impresso)'",
    () => {
      const campos = [
        "status",
        "payment_status",
        "payment_method",
        "metodo_online",
        "canal",
      ];
      for (const f of campos) {
        assert(
          new RegExp(
            `SELECT \\d+, '${f}', cat_${f}, count\\(\\*\\)::text FROM div GROUP BY 3`,
          ).test(limpo),
          `a seção ${f} tem de agrupar pela categoria cat_${f}`,
        );
        assert(
          new RegExp(
            `CASE WHEN o\\.${f} IS NULL THEN '\\(nulo\\)'\\s+WHEN o\\.${f} IN \\([^)]*\\)\\s+THEN o\\.${f}\\s+ELSE '\\(fora da lista, nao impresso\\)' END AS cat_${f}`,
          ).test(limpo),
          `cat_${f} tem de ser nulo / lista fixa / fora da lista`,
        );
      }
      assertEquals(
        (limpo.match(/'\(fora da lista, nao impresso\)'/g) ?? []).length,
        campos.length,
      );
      assert(
        /CASE WHEN subtotal IS NULL THEN '\(nulo\)'/.test(limpo),
        "subtotal nulo nunca cai em '> 1000'",
      );
      assertStringIncludes(limpo, "'payment_status estornado'");
    },
  );
  await t.step(
    "a CTE `soma` é IDÊNTICA à da 8c (mesma população)",
    async () => {
      const soma = (texto: string) => {
        const m = sqlSemComentarios(texto).match(
          /WITH soma AS \(([\s\S]*?)\n\), /,
        );
        assert(m, "não achei a CTE soma");
        return m[1].replace(/\s+/g, " ").trim();
      };
      const sql8c = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8c-subtotal-divergente.sql`,
      );
      assertEquals(soma(sql), soma(sql8c));
      assertStringIncludes(
        limpo,
        "WHERE s.subtotal IS DISTINCT FROM s.soma_itens",
      );
    },
  );
  await t.step(
    "nenhuma coluna de cliente, e o gateway só como presença",
    () => {
      assert(
        !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name)\b/i.test(
          limpo,
        ),
        "a 8h leria dado pessoal",
      );
      const usos = limpo.match(/gateway_payment_id[^,\n)]*/g) ?? [];
      assertEquals(usos.length, 1, "gateway_payment_id aparece uma vez só");
      assert(
        /gateway_payment_id IS NOT NULL/.test(usos[0]),
        "gateway_payment_id só como IS NOT NULL",
      );
    },
  );
});

// 8i (05/10/2026) — os divergentes da 8c são os atestados, no mesmo estado? Não
// substitui a 8c: prende uma decisão do dono a uma IMPRESSÃO DE INTEGRIDADE do
// conjunto e do estado (sha256 de uma serialização canônica; muda se qualquer
// campo coberto mudar; não diz origem; não substitui auditoria). Formato da 8c
// (item/esperado/vivo/ok), com a regra de privacidade da 8h: nenhum id sai.
// Versão com PAPEL E VISIBILIDADE NO MESMO SNAPSHOT (05/10/2026): a visibilidade
// das seis tabelas vem da derivação da 8j, calculada no mesmo statement; os
// sinais das tabelas auxiliares só são conclusivos com a tabela VISIVEL_*; e a
// impressão sai IDÊNTICA à de 084c52dc (referência congelada em tests/banco/referencia).
Deno.test("8i — no menu, UM SELECT só leitura no formato da 8c, mesma população, impressão idêntica à de 084c52dc, papel e visibilidade das seis tabelas no mesmo statement, sinal auxiliar só conclusivo com tabela visível, e nenhum id sai", async (t) => {
  const { contarStatements } = require(SCRIPT);
  const nome = "8i-divergentes-contra-base-atestada";
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
  const limpo = sqlSemComentarios(sql);
  await t.step("está no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "não achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${nome}\n`, i) > i,
      `falta a opção ${nome} no workflow`,
    );
  });
  await t.step(
    "um statement, começa por WITH/SELECT, sem palavra de escrita, saída item/esperado/vivo/ok com reprovadas primeiro",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*(WITH|SELECT)\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
          limpo.replace(/'(?:[^']|'')*'/g, "''"),
        ),
        "palavra de escrita fora de comentário/string",
      );
      assert(
        /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM r\s+ORDER BY ok, item;/.test(
          limpo,
        ),
        "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
      );
    },
  );
  await t.step(
    "a CTE `soma` é IDÊNTICA à da 8c, e a população é só os divergentes",
    async () => {
      const soma = (texto: string) => {
        const m = sqlSemComentarios(texto).match(
          /WITH soma AS \(([\s\S]*?)\n\), /,
        );
        assert(m, "não achei a CTE soma");
        return m[1].replace(/\s+/g, " ").trim();
      };
      const sql8c = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8c-subtotal-divergente.sql`,
      );
      assertEquals(soma(sql), soma(sql8c));
      assertStringIncludes(
        limpo,
        "WHERE s.subtotal IS DISTINCT FROM s.soma_itens",
      );
    },
  );
  await t.step(
    "PRESERVAÇÃO: soma, div, enc e imp são IDÊNTICAS às da 084c52dc (referência congelada e pinada por sha256): o hash sai igual sobre os mesmos dados",
    async () => {
      const refTexto = await Deno.readTextFile(REFERENCIA_8I_084C52DC);
      const digest = new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(refTexto),
        ),
      );
      const hex = Array.from(digest, (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      assertEquals(
        hex,
        "d9585cdf8534f778761b01f51d0803057a8db3a2538c4eb3a0a0da7c9c8ea48a",
        "a referência congelada da 8i (084c52dc) mudou: ela é o oráculo da impressão",
      );
      const novas = ctesDe(sql);
      const antigas = ctesDe(refTexto);
      for (const nomeCte of ["soma", "div", "enc", "imp"]) {
        const nova = novas.get(nomeCte);
        assert(nova, `a 8i nova perdeu a CTE ${nomeCte}`);
        assertEquals(
          nova,
          antigas.get(nomeCte),
          `a CTE ${nomeCte} mudou: a impressão deixaria de sair igual à de 084c52dc`,
        );
      }
    },
  );
  await t.step(
    "PAPEL E VISIBILIDADE: alvo, vis, meta e julga são IDÊNTICAS às da 8j; o papel lê as mesmas duas colunas de pg_roles; o veredito é o mesmo CASE de quatro valores",
    async () => {
      const sql8j = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8j-visibilidade-das-tabelas-auxiliares.sql`,
      );
      const novas = ctesDe(sql);
      const da8j = ctesDe(sql8j);
      for (const nomeCte of ["alvo", "vis", "meta", "julga"]) {
        const nova = novas.get(nomeCte);
        assert(nova, `a 8i perdeu a CTE ${nomeCte}`);
        assertEquals(
          nova,
          da8j.get(nomeCte),
          `a CTE ${nomeCte} diverge da 8j: a derivação tem de ser a MESMA`,
        );
      }
      const papel = novas.get("papel") ?? "";
      assertStringIncludes(papel, "current_user::text AS nome");
      assertStringIncludes(
        papel,
        "(SELECT r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname = current_user) AS bypass",
      );
      assertStringIncludes(
        papel,
        "(SELECT r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user) AS super",
      );
      const caso = (corpo: string) =>
        (corpo.match(/CASE WHEN[\s\S]*?END AS resultado/) ?? [""])[0];
      assert(caso(novas.get("veredito") ?? ""), "veredito sem CASE");
      assertEquals(
        caso(novas.get("veredito") ?? ""),
        caso(da8j.get("veredito") ?? ""),
        "o veredito tem de ter os mesmos quatro valores e a mesma ordem de ramos da 8j",
      );
      // o `apto` confere row_security_active contra a derivação, e exige SELECT
      const julga = novas.get("julga") ?? "";
      assertStringIncludes(julga, "AND m.pode_ler");
      assertStringIncludes(julga, "AND m.rls_ativa IS NOT NULL");
      assertStringIncludes(julga, "AND m.rls_ativa = (m.rls_ligada");
      assertStringIncludes(julga, "AND NOT (p.bypass OR p.super)");
      assertStringIncludes(julga, "AND NOT (m.dono AND NOT m.rls_forcada)");
      // as seis tabelas, as MESMAS da 8j, e a 8i não faz SQL dinâmico
      assertEquals(
        (novas.get("alvo") ?? "").match(/\(\d, '[a-z_]+'\)/g)?.length,
        6,
      );
      assert(!/\b(EXECUTE|format\s*\()/i.test(limpo), "SQL dinâmico");
    },
  );
  await t.step(
    "linhas novas: `papel efetivo` contra supabase_read_only_user (vivo = current_user), uma `<tabela>: visibilidade` por tabela, e os controles de pedidos e itens seguem '>0'",
    () => {
      assertStringIncludes(
        limpo,
        "SELECT 'papel efetivo', 'supabase_read_only_user', p.nome",
      );
      assertEquals(
        (limpo.match(/'papel efetivo'/g) ?? []).length,
        1,
        "uma linha de papel efetivo só",
      );
      assertStringIncludes(limpo, "SELECT lt.tabela || ': visibilidade',");
      assertEquals((limpo.match(/': visibilidade'/g) ?? []).length, 1);
      assertStringIncludes(
        limpo,
        "CASE WHEN lt.conclusivo THEN lt.resultado ELSE 'VISIVEL_VAZIA ou VISIVEL_COM_LINHAS' END",
      );
      assertStringIncludes(
        limpo,
        "(v.resultado IN ('VISIVEL_VAZIA', 'VISIVEL_COM_LINHAS')) AS conclusivo",
      );
      for (const c of [
        "controle: pedidos visiveis",
        "controle: itens de pedido visiveis",
      ]) {
        assertStringIncludes(limpo, `'${c}', '>0'`);
      }
      // os atributos do papel só INFORMAM (esperado = vivo) e saem em formato fechado
      assertStringIncludes(
        limpo,
        "'atributos do papel (so informa; nunca reprova)', a.texto, a.texto",
      );
      assertStringIncludes(
        limpo,
        "'rolbypassrls=' || COALESCE(p.bypass::text, '?') || '; rolsuper=' || COALESCE(p.super::text, '?')",
      );
    },
  );
  await t.step(
    "os três controles '>0' de tabela auxiliar SAÍRAM (zero visível de verdade não reprova) e cada sinal só é conclusivo quando a tabela é VISIVEL_*; senão sai INCONCLUSIVO (nunca ok)",
    () => {
      for (const c of [
        "controle: registros de pagamento visiveis",
        "controle: estornos visiveis",
        "controle: devolucoes visiveis",
      ]) {
        assert(!limpo.includes(c), `o controle '${c}' exigia linha e saiu`);
      }
      assert(
        !limpo.includes("tabela sem linha visivel"),
        "o texto antigo do inconclusivo por falta de linha saiu",
      );
      const plano = limpo.replace(/\s+/g, " ");
      for (const [tabela, campo] of [
        ["marketplace_order_payment_history", "tem_registro_de_pagamento"],
        ["order_refunds", "tem_estorno"],
        ["devolucoes", "tem_devolucao"],
      ]) {
        assertStringIncludes(
          plano,
          `CASE WHEN (SELECT lt.conclusivo FROM leitura lt WHERE lt.tabela = '${tabela}') THEN (SELECT count(*) FILTER (WHERE ${campo}) FROM div)::text ELSE 'INCONCLUSIVO (a tabela nao esta visivel para o papel; ver a linha de visibilidade)' END`,
        );
      }
      assertEquals(
        (limpo.match(/'INCONCLUSIVO \(/g) ?? []).length,
        3,
        "exatamente os três sinais auxiliares podem ser INCONCLUSIVO",
      );
      // um sinal nunca é decidido por EXISTS direto na tabela auxiliar na parte
      // que sai: a decisão é só a `leitura` (a `div` e a `vis` ficam antes)
      const fora = limpo.slice(
        limpo.indexOf("), r(item, esperado, vivo) AS ("),
      );
      assert(
        !/EXISTS \(SELECT 1 FROM public\.(marketplace_order_payment_history|order_refunds|devolucoes)/.test(
          fora,
        ),
        "a parte que sai não decide sinal por EXISTS direto",
      );
    },
  );
  await t.step(
    "as perguntas da base atestada: 3 divergentes, todos cancelled, sem item, sem cobrança, sem status de pagamento",
    () => {
      assertStringIncludes(
        limpo,
        "'pedidos divergentes (mesma regra da 8c; base atestada)', '3'",
      );
      assertStringIncludes(
        limpo,
        "count(*) FILTER (WHERE NOT cancelado) FROM div",
      );
      assertStringIncludes(
        limpo,
        "(o.status IS NOT DISTINCT FROM 'cancelled') AS cancelado",
      );
      assertStringIncludes(
        limpo,
        "count(*) FILTER (WHERE n_itens > 0) FROM div",
      );
      assertStringIncludes(
        limpo,
        "count(*) FILTER (WHERE tem_cobranca_no_gateway) FROM div",
      );
      assertStringIncludes(
        limpo,
        "o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega', 'estornado')",
      );
      assertStringIncludes(
        limpo,
        "count(*) FILTER (WHERE tem_status_de_pagamento) FROM div",
      );
    },
  );
  await t.step(
    "a impressão de integridade: a impressão ATESTADA pelo dono (05/10/2026, run 37377459724) UMA vez só, no esperado da linha da impressão, contra o sha256 completo (64 hex) da serialização",
    () => {
      const atestada =
        "6382d110fb62af00bcf3be7868185662f46b10faa3206af0fa8e01d3776d1b7b";
      assertEquals(
        sql.split(`'${atestada}'`).length - 1,
        1,
        "a impressão atestada tem de aparecer UMA vez (o teste de banco a troca em memória)",
      );
      assertEquals(limpo.split(`'${atestada}'`).length - 1, 1);
      assertEquals(
        (sql.match(/'[0-9a-f]{64}'/g) ?? []).length,
        1,
        "nenhum outro literal de 64 hex no arquivo",
      );
      assertEquals(
        (sql.match(/'A_ATESTAR'/g) ?? []).length,
        0,
        "o marcador do modo medir saiu do arquivo commitado",
      );
      assertEquals(
        limpo.split(
          "encode(sha256(convert_to(string_agg(linha, '#' ORDER BY id), 'UTF8')), 'hex')",
        ).length - 1,
        1,
        "a impressão é encode(sha256(convert_to(<serialização>, 'UTF8')), 'hex'): os 64 hex inteiros",
      );
      assert(
        !/\bmd5\b|\bleft\(/i.test(limpo),
        "nada de md5 nem de prefixo truncado",
      );
      assert(
        /SELECT 'impressao de integridade do conjunto e do estado \(sha256, 64 hex\)', '6382d110fb62af00bcf3be7868185662f46b10faa3206af0fa8e01d3776d1b7b',\s+COALESCE\(\(SELECT hash FROM imp\), '\(sem divergentes\)'\)/.test(
          limpo,
        ),
        "a linha da impressão compara a constante com o hash vivo",
      );
    },
  );
  await t.step(
    "a serialização é canônica: 19 campos em ordem fixa, comprimento:texto, NULL = N, numeric(12,2) em texto nos de escala fixa e trim_scale (nunca numeric(12,2)) em total_amount e shipping_cost, timestamptz em UTC ISO, uma linha por divergente ordenada por id",
    () => {
      assertStringIncludes(
        limpo,
        "string_agg(CASE WHEN f.v IS NULL THEN 'N' ELSE length(f.v)::text || ':' || f.v END,",
      );
      assertStringIncludes(limpo, "';' ORDER BY f.n) AS linha");
      const campos = [
        "d.id::text",
        "to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')",
        "to_char(d.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')",
        "d.status",
        "d.payment_status",
        "d.payment_method",
        "d.metodo_online",
        "d.canal",
        "d.subtotal::numeric(12,2)::text",
        "d.total::numeric(12,2)::text",
        "d.shipping::numeric(12,2)::text",
        "d.discount::numeric(12,2)::text",
        "d.valor_estornado::numeric(12,2)::text",
        "to_char(d.paid_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')",
        "d.tem_cobranca_no_gateway::text",
        "d.n_itens::text",
        "d.soma_itens::numeric(12,2)::text",
        // numeric SEM escala: ::numeric(12,2) arredondaria a 3ª casa e a esconderia
        "trim_scale(d.total_amount)::text",
        "trim_scale(d.shipping_cost)::text",
      ];
      campos.forEach((c, i) => {
        assertStringIncludes(limpo, `(${i + 1}, ${c})`);
      });
      // só dentro da `enc` (a `alvo` da visibilidade também tem linhas `(n, 'texto')`)
      const soEnc = limpo.slice(
        limpo.indexOf("), enc AS ("),
        limpo.indexOf("), imp AS ("),
      );
      assertEquals((soEnc.match(/\(\d+, [^\n]+\),?\n/g) ?? []).length, 19);
      for (const col of ["total_amount", "shipping_cost"]) {
        assert(
          // eslint-disable-next-line security/detect-non-literal-regexp -- `col` vem só do array literal ["total_amount", "shipping_cost"] da linha acima, nunca de entrada externa.
          !new RegExp(`d\\.${col}::numeric`).test(limpo),
          `${col} não pode entrar por ::numeric(12,2): arredonda a 3ª casa`,
        );
        // e as duas colunas vêm do pedido, na CTE que alimenta a serialização
        assertStringIncludes(limpo, `o.${col}`);
      }
      assertStringIncludes(limpo, ") AS f(n, v)");
      assertStringIncludes(limpo, "GROUP BY d.id");
    },
  );
  await t.step(
    "o `id` nunca sai: fora da população (soma/div/enc/imp), a parte que sai (r e o SELECT final) não tem `id` nem `.id`, só `(SELECT hash FROM imp)`",
    () => {
      const marcador = "), r(item, esperado, vivo) AS (";
      const i = limpo.indexOf(marcador);
      assert(i > 0, "não achei a CTE r");
      const saida = limpo.slice(i);
      const semTexto = saida.replace(/'(?:[^']|'')*'/g, "''");
      assert(
        !/(\bid\b|\.id\b)/i.test(semTexto),
        "a 8i expôs `id` na parte que sai",
      );
      assertEquals(
        (saida.match(/\bFROM imp\b/g) ?? []).length,
        1,
        "a impressão sai só por (SELECT hash FROM imp)",
      );
    },
  );
  await t.step(
    "nenhuma coluna de cliente, e o gateway só como presença",
    () => {
      assert(
        !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name)\b/i.test(
          limpo,
        ),
        "a 8i leria dado pessoal",
      );
      const usos = limpo.match(/gateway_payment_id[^,\n)]*/g) ?? [];
      assertEquals(usos.length, 1, "gateway_payment_id aparece uma vez só");
      assert(
        /gateway_payment_id IS NOT NULL/.test(usos[0]),
        "gateway_payment_id só como IS NOT NULL",
      );
    },
  );
});

// 8j (05/10/2026) — as seis tabelas que a 8h e a 8i leem estão VISÍVEIS para o
// papel que lê? Diagnóstico: separa "tabela vazia" de "tabela com linhas que a RLS
// esconde". Não substitui a 8c/8h/8i e não atesta a impressão da 8i. Formato da 8c
// (item/esperado/vivo/ok); só metadado e 0/>0; nenhum id, dinheiro ou dado pessoal.
Deno.test("8j — no menu, UM SELECT só leitura no formato da 8c, cobre as seis tabelas da 8h/8i, usa row_security_active, contagem 0/>0 por EXISTS, quatro vereditos e nenhum dado pessoal ou financeiro", async (t) => {
  const { contarStatements } = require(SCRIPT);
  const nome = "8j-visibilidade-das-tabelas-auxiliares";
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  const TABELAS = [
    "marketplace_orders",
    "marketplace_order_items",
    "marketplace_order_history",
    "marketplace_order_payment_history",
    "order_refunds",
    "devolucoes",
  ];
  await t.step("está no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "não achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${nome}\n`, i) > i,
      `falta a opção ${nome} no workflow`,
    );
  });
  await t.step(
    "um statement, começa por WITH/SELECT, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com reprovadas primeiro",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*(WITH|SELECT)\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentário/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
          semTexto,
        ),
        "SQL dinâmico (ou leitura de arquivo) fora do que a consulta aceita",
      );
      assert(
        /SELECT item, esperado, vivo, ok\s+FROM r\s+ORDER BY ok, item;/.test(
          limpo,
        ),
        "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
      );
    },
  );
  await t.step(
    "cobre as seis tabelas da 8h/8i, cada uma com um EXISTS exato (nunca a estimativa do catálogo, nunca count)",
    () => {
      for (const tabela of TABELAS) {
        assertStringIncludes(limpo, `, '${tabela}')`);
        assertStringIncludes(limpo, `EXISTS (SELECT 1 FROM public.${tabela})`);
      }
      assertEquals(
        (limpo.match(/EXISTS \(SELECT 1 FROM public\./g) ?? []).length,
        6,
      );
      assertEquals((limpo.match(/\bFROM public\./g) ?? []).length, 6);
      assert(
        !/reltuples|n_live_tup|pg_stat\w*|\bcount\s*\(|\bsum\s*\(/i.test(
          semTexto,
        ),
        "a contagem é só 0/>0 por EXISTS: nada de estimativa do catálogo nem agregado",
      );
      assertStringIncludes(limpo, "WHEN v.tem_linha THEN '>0' ELSE '0' END");
    },
  );
  await t.step(
    "mostra os metadados do papel efetivo e usa row_security_active (nunca relrowsecurity sozinho)",
    () => {
      for (const trecho of [
        "current_user::text AS nome",
        "r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname = current_user",
        "r.rolsuper FROM pg_catalog.pg_roles r WHERE r.rolname = current_user",
        "current_setting('row_security')",
        "c.relkind::text AS relkind",
        "c.relrowsecurity AS rls_ligada",
        "c.relforcerowsecurity AS rls_forcada",
        "pg_has_role(current_user, c.relowner, 'USAGE') AS dono",
        "has_table_privilege(current_user, c.oid, 'SELECT') AS pode_ler",
        "row_security_active(c.oid) AS rls_ativa",
        "m.relkind = 'r'",
      ]) {
        assertStringIncludes(limpo, trecho);
      }
      // a derivação independente que cruza com row_security_active
      assertStringIncludes(
        limpo.replace(/\s+/g, " "),
        "m.rls_ativa = (m.rls_ligada AND NOT (p.bypass OR p.super) AND NOT (m.dono AND NOT m.rls_forcada))",
      );
    },
  );
  await t.step(
    "os quatro vereditos, e só os dois conclusivos são ok; VISIVEL_VAZIA exige RLS NÃO ativa",
    () => {
      const usados = new Set(
        [
          ...limpo.matchAll(/'(VISIVEL_[A-Z_]+|RLS_ATIVA_[A-Z_]+|BLOQUEIA)'/g),
        ].map((m) => m[1]),
      );
      assertEquals([...usados].sort(), [
        "BLOQUEIA",
        "RLS_ATIVA_INCONCLUSIVO",
        "VISIVEL_COM_LINHAS",
        "VISIVEL_VAZIA",
      ]);
      const plano = limpo.replace(/\s+/g, " ");
      assertStringIncludes(
        plano,
        "WHEN j.apto AND NOT j.rls_ativa AND NOT j.tem_linha THEN 'VISIVEL_VAZIA'",
      );
      assertStringIncludes(
        plano,
        "WHEN j.apto AND NOT j.rls_ativa AND j.tem_linha THEN 'VISIVEL_COM_LINHAS'",
      );
      assertStringIncludes(
        plano,
        "WHEN j.apto AND j.rls_ativa THEN 'RLS_ATIVA_INCONCLUSIVO'",
      );
      assertStringIncludes(plano, "ELSE 'BLOQUEIA' END AS resultado");
      assertStringIncludes(
        plano,
        "v.resultado IN ('VISIVEL_VAZIA', 'VISIVEL_COM_LINHAS')",
      );
    },
  );
  await t.step(
    "nenhum id, valor de dinheiro, coluna de cliente ou id de gateway: só metadado",
    () => {
      assert(
        !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|subtotal|total|price|valor_estornado|amount|shipping|discount|gateway_payment_id|payment_status|paid_at|quantity)\b/i.test(
          semTexto,
        ),
        "a 8j leria dado pessoal ou financeiro",
      );
      assert(
        !/(\bid\b|\.id\b)/i.test(semTexto),
        "a 8j expôs `id` (nenhuma coluna de linha de tabela entra: só o catálogo e EXISTS)",
      );
    },
  );
  await t.step(
    "o cabeçalho diz o que ela NÃO faz: não atesta a 8i, não dispensa a 8c, cita a fonte de row_security_active",
    () => {
      assertStringIncludes(sql, "NÃO atesta o hash da 8i nem dispensa a 8c");
      assertStringIncludes(sql, "src/backend/utils/misc/rls.c");
      assertStringIncludes(sql, "check_enable_rls");
      // SELECT só de COLUNA roda a consulta e a linha sai BLOQUEIA: o cabeçalho
      // não pode voltar a dizer que esse ramo é inalcançável (revisão 05/10/2026).
      assertStringIncludes(
        sql,
        'a ramificação BLOQUEIA de "sem SELECT" É alcançável',
      );
      assert(
        !/não é alcançável|inalcançável/i.test(sql),
        "o cabeçalho voltou a afirmar que o ramo BLOQUEIA de 'sem SELECT' não é alcançável",
      );
    },
  );
});

// 8k (07/10/2026) — a 8c com a prova de loja VAZIA. Substitui a 8c nas
// `conferenciasAntesDoApply` do lote 92-202 (a 8c fica no menu, LEGADA). Mesma
// população e mesma fórmula da 8c; em todos os ramos exige tabela comum, SELECT de
// tabela inteira, row_security_active=false (coerente com a derivação) e os tipos;
// a vazia só é provada para AS DUAS tabelas. O rol fechado tem 20 itens.
Deno.test("8k — no menu, UM SELECT só leitura, `soma` IDÊNTICA à da 8c, sem ONLY, tabelas achadas pelo schema public, pré-condição em todos os ramos, vazia CONJUNTA, rol fechado de 20 itens e nenhum dado pessoal ou financeiro", async (t) => {
  const { contarStatements, ROL_DA_8K, ROL_FECHADO_POR_CONSULTA } =
    require(SCRIPT);
  const nome = "8k-subtotal-divergente-ou-vazia-provada";
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  const plano = limpo.replace(/\s+/g, " ");
  await t.step("está no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "não achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${nome}\n`, i) > i,
      `falta a opção ${nome} no workflow`,
    );
    // a 8c LEGADA continua no menu
    assert(yaml.indexOf("\n          - 8c-subtotal-divergente\n", i) > i);
  });
  await t.step(
    "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico nem ONLY, saída item/esperado/vivo/ok com reprovadas primeiro",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentário/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
          semTexto,
        ),
        "SQL dinâmico (ou leitura de arquivo)",
      );
      assert(
        !/\bONLY\b/i.test(semTexto),
        "ONLY esconderia as linhas dos filhos por herança sob um pai vazio",
      );
      assert(
        !/::regclass/i.test(semTexto),
        "tabela achada por ::regclass seguiria o search_path",
      );
      assert(
        /SELECT item, esperado, vivo, ok\s+FROM r\s+ORDER BY ok, item;/.test(
          limpo,
        ),
        "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
      );
    },
  );
  await t.step(
    "a CTE `soma` é IDÊNTICA à da 8c (mesma população e fórmula) e o cabeçalho cita de onde vem a fórmula",
    async () => {
      const sql8c = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8c-subtotal-divergente.sql`,
      );
      assertEquals(ctesDe(sql).get("soma"), ctesDe(sql8c).get("soma"));
      assertStringIncludes(
        sql,
        "20260951000000_frete_do_pedido_e_do_proprio_carrinho.sql",
      );
      assertStringIncludes(sql, "SUM(oi.quantity * oi.price)");
      // as contagens e os divergentes são os da 8c
      assertStringIncludes(
        plano,
        "(SELECT count(*) FROM soma WHERE subtotal IS DISTINCT FROM soma_itens) AS divergentes",
      );
      assertStringIncludes(
        plano,
        "(SELECT count(*) FROM soma WHERE subtotal IS DISTINCT FROM soma_itens AND n_itens = 0) AS divergentes_sem_item",
      );
      assertStringIncludes(
        plano,
        "(SELECT count(*) FROM public.marketplace_order_items) AS itens",
      );
    },
  );
  await t.step(
    "as duas tabelas são achadas pelo schema public (relnamespace) e pelo nome; os metadados são os de row_security_active, has_table_privilege (tabela inteira), relkind e format_type",
    () => {
      for (const tabela of ["marketplace_orders", "marketplace_order_items"])
        assertStringIncludes(
          plano,
          `ON c.relname = '${tabela}' AND c.relnamespace = 'public'::regnamespace`,
        );
      assertEquals(
        (limpo.match(/c\.relnamespace = 'public'::regnamespace/g) ?? []).length,
        2,
      );
      for (const trecho of [
        "has_table_privilege(current_user, c.oid, 'SELECT') AS pode_ler",
        "row_security_active(c.oid) AS rls_ativa",
        "c.relkind::text AS relkind",
        "pg_has_role(current_user, c.relowner, 'USAGE') AS dono",
        "format_type(a.atttypid, a.atttypmod)",
        "current_setting('row_security')",
      ])
        assertStringIncludes(plano, trecho);
      assert(
        !/has_column_privilege|has_any_column_privilege/i.test(semTexto),
        "SELECT só de coluna não serve",
      );
    },
  );
  await t.step(
    "pré-condição em TODOS os ramos: relkind r, SELECT de tabela, row_security_active falso E igual à derivação (a mesma da 8j), nas duas tabelas",
    () => {
      assertStringIncludes(
        plano,
        "(po.rls_ligada AND NOT (p.bypass OR p.super) AND NOT (po.dono AND NOT po.rls_forcada)) AS ped",
      );
      assertStringIncludes(
        plano,
        "(it.rls_ligada AND NOT (p.bypass OR p.super) AND NOT (it.dono AND NOT it.rls_forcada)) AS ite",
      );
      assertStringIncludes(
        plano,
        "COALESCE(po.relkind = 'r' AND po.pode_ler AND po.rls_ativa IS NOT NULL AND po.rls_ativa = d.ped AND NOT po.rls_ativa, false) AS ped_pronta",
      );
      assertStringIncludes(
        plano,
        "COALESCE(it.relkind = 'r' AND it.pode_ler AND it.rls_ativa IS NOT NULL AND it.rls_ativa = d.ite AND NOT it.rls_ativa, false) AS ite_pronta",
      );
      // as linhas de metadado reprovam em qualquer ramo (o `ok` delas não depende das contagens)
      assertStringIncludes(
        plano,
        "COALESCE(po.rls_ativa = d.ped AND NOT po.rls_ativa, false)",
      );
      assertStringIncludes(
        plano,
        "COALESCE(it.rls_ativa = d.ite AND NOT it.rls_ativa, false)",
      );
      assertStringIncludes(plano, "COALESCE(po.pode_ler, false)");
      assertStringIncludes(plano, "COALESCE(it.pode_ler, false)");
      assertStringIncludes(plano, "COALESCE(po.relkind = 'r', false)");
      assertStringIncludes(plano, "COALESCE(it.relkind = 'r', false)");
    },
  );
  await t.step(
    "a vazia é CONJUNTA (as duas contagens em 0 E as duas tabelas prontas) e os controles só passam com mais de 0 ou vazia provada",
    () => {
      assertStringIncludes(
        plano,
        "(j.zero_nas_duas AND j.ped_pronta AND j.ite_pronta) AS vazia_provada",
      );
      assertStringIncludes(
        plano,
        "(v.pedidos = 0 AND v.itens = 0) AS zero_nas_duas",
      );
      assertStringIncludes(plano, "(j.pedidos > 0 OR j.vazia_provada)");
      assertStringIncludes(plano, "(j.itens > 0 OR j.vazia_provada)");
      assertStringIncludes(plano, "(NOT j.zero_nas_duas OR j.vazia_provada)");
      assertStringIncludes(plano, "(j.divergentes = 0)");
      assertStringIncludes(plano, "(j.divergentes_sem_item = 0)");
    },
  );
  await t.step(
    "o rol fechado do código tem 20 itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)",
    () => {
      assertEquals(ROL_DA_8K.length, 20);
      assertEquals(new Set(ROL_DA_8K).size, ROL_DA_8K.length);
      assertEquals(
        Object.entries(ROL_FECHADO_POR_CONSULTA).find(([n]) => n === nome)?.[1],
        ROL_DA_8K,
      );
      for (const item of ROL_DA_8K)
        assertStringIncludes(
          limpo,
          `'${item}'`,
          `o item do rol "${item}" não existe no .sql`,
        );
      const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',\s+'[^']*',/g)].map(
        (m) => m[1],
      );
      assertEquals(doSql.length, 20, "o .sql monta 20 linhas de resultado");
      for (const item of doSql)
        assert(
          ROL_DA_8K.includes(item),
          `o .sql monta "${item}" e o rol do código não o tem`,
        );
    },
  );
  await t.step(
    "nenhum id, valor de dinheiro, coluna de cliente ou id de gateway sai na resposta: só agregados e metadado",
    () => {
      assert(
        !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|valor_estornado|amount|shipping|discount|gateway_payment_id|payment_status|paid_at)\b/i.test(
          semTexto,
        ),
        "a 8k leria dado pessoal ou financeiro",
      );
      // a parte que MONTA a saída (r) só usa agregados e metadados, nunca colunas de linha
      const r = semTexto.slice(
        semTexto.indexOf("r(item, esperado, vivo, ok) AS ("),
      );
      assert(
        !/\b(o|oi|soma)\.(id|subtotal|price|quantity|order_id|soma_itens)\b/.test(
          r,
        ),
        "a saída leria uma coluna de linha de pedido ou item",
      );
    },
  );
  await t.step(
    "o cabeçalho declara os limites: evidência local não prova a Savy vazia, RLS ativa reprova (lado seguro), PG17, ONLY, falha alta, e cita a fonte de row_security_active",
    () => {
      assertStringIncludes(sql, "Evidência LOCAL não prova a Savy vazia");
      assertStringIncludes(sql, "src/backend/utils/misc/rls.c");
      assertStringIncludes(sql, "check_enable_rls");
      assertStringIncludes(sql, "Postgres 17");
      assertStringIncludes(sql, "42P01");
      assertStringIncludes(sql, "42501");
      assertStringIncludes(sql, "ONLY");
      assertStringIncludes(sql, "VAZIA PROVADA");
      assertStringIncludes(sql, "estritamente igual ou mais forte que a 8c");
      assertStringIncludes(sql, "BYPASSRLS");
    },
  );
});

Deno.test("8a/8e — os md5 embutidos batem com o que as migrations 92..202 desta árvore REALMENTE definem", async (t) => {
  const { createHash } = require("node:crypto");
  const nomes: string[] = [];
  for await (const e of Deno.readDir(MIGRATIONS_DIR)) {
    if (
      e.isFile &&
      /^2026119[2-9]|^2026120[0-2]/.test(e.name) &&
      !e.name.startsWith("rollback") &&
      e.name.endsWith(".sql")
    )
      nomes.push(e.name);
  }
  nomes.sort();
  assertEquals(
    nomes.length,
    10,
    "esperava as 10 migrations 92..202 (a 93 não existe)",
  );
  const textos: Record<string, string> = {};
  for (const n of nomes)
    textos[n] = await Deno.readTextFile(`${MIGRATIONS_DIR}/${n}`);

  const pares = (sql: string) =>
    new Map<string, string>(
      [...sql.matchAll(/\('([a-z_0-9]+)', '([0-9a-f]{32})'\)/g)].map(
        (x) => [x[1], x[2]] as [string, string],
      ),
    );
  const sql8a = await Deno.readTextFile(
    `${CONSULTAS_DIR}/8a-antes-92-a-202-objetos-e-corpos.sql`,
  );
  const sql8e = await Deno.readTextFile(
    `${CONSULTAS_DIR}/8e-conferir-92-a-202-aplicado.sql`,
  );
  // 8a tem DUAS listas de md5: `base` (as 53 funções que 92..202 substituem) e
  // `base_90_91` (o que a 90/91 já têm de ter deixado). Cada uma é lida do seu CTE.
  const fatia = (sql: string, de: string, ate: string) => {
    const i = sql.indexOf(de);
    const j = sql.indexOf(ate, i);
    assert(i >= 0 && j > i, `não achei o trecho ${de} … ${ate} em 8a`);
    return sql.slice(i, j);
  };
  const base = pares(fatia(sql8a, "base(fn, h) AS (VALUES", "corpos_sig AS ("));
  // base_90_91 tem 3 colunas: fn, assinatura exata e md5.
  const trio9091 = [
    ...fatia(
      sql8a,
      "base_90_91(fn, assinatura, h) AS (VALUES",
      "tabelas_90_91(",
    ).matchAll(
      /\('([a-z_0-9]+)', '([a-z_0-9]+\([a-z_0-9[\], ]*\))', '([0-9a-f]{32})'\)/g,
    ),
  ];
  const base9091 = new Map<string, string>(trio9091.map((x) => [x[1], x[3]]));
  const assinaturas9091 = new Map<string, string>(
    trio9091.map((x) => [x[1], x[2]]),
  );
  // Só o CTE `final` (o corpo da 99/da última de 92..202); o `sucessoras` tem 3
  // colunas e é lido à parte, no step dele.
  const final = pares(fatia(sql8e, "final(fn, h) AS (VALUES", "\n), "));

  /** Corpo da ÚLTIMA definição da função nas migrations 92..202. */
  function corpoFinal(fn: string): string {
    let ultima: { n: string; i: number } | null = null;
    for (const n of nomes) {
      const re = new RegExp(
        `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fn}\\s*\\(`,
        "gi",
      );
      let r: RegExpExecArray | null;
      while ((r = re.exec(textos[n]))) ultima = { n, i: r.index };
    }
    assert(ultima, `${fn}: nenhuma migration 92..202 a define`);
    const resto = textos[ultima.n].slice(ultima.i);
    const abre = /\bAS\s+(\$[a-z_0-9]*\$)/i.exec(resto);
    assert(abre, `${fn}: não achei o corpo`);
    const ini = abre.index + abre[0].length;
    const fim = resto.indexOf(abre[1], ini);
    assert(fim > ini, `${fn}: não achei o fechamento do corpo`);
    return resto.slice(ini, fim);
  }

  await t.step(
    "as listas têm o tamanho esperado (61 funções finais, 53 de base, 8 novas)",
    () => {
      assertEquals(final.size, 61);
      assertEquals(base.size, 53);
      const novas = [...final.keys()].filter((f) => !base.has(f)).sort();
      assertEquals(novas.length, 8);
      for (const f of novas) assertStringIncludes(sql8a, `('${f}')`);
      for (const f of base.keys())
        assert(final.has(f), `${f} está na base e não no final`);
    },
  );

  await t.step(
    "todo md5 FINAL de 8e é o md5 do corpo da última definição da função na árvore",
    () => {
      for (const [fn, h] of final) {
        const calculado = createHash("md5")
          .update(corpoFinal(fn).replace(/\r/g, ""))
          .digest("hex");
        assertEquals(
          calculado,
          h,
          `${fn}: o corpo na árvore mudou — recalcule 8e`,
        );
      }
    },
  );

  // A 8e é pré-checagem do backfill do ledger 92-202 e tem de dar positiva numa
  // loja ainda no corpo da 99 E numa que já recebeu a sucessora. As sucessoras
  // aceitas são as migrations DEPOIS da 202 que redefinem uma das 61 — lidas da
  // árvore, nunca de memória: a próxima que redefinir uma delas quebra aqui.
  const lerSucessoras8e = () =>
    [
      ...fatia(sql8e, "sucessoras(fn, h, versao) AS (VALUES", "\n), ").matchAll(
        /\('([a-z_0-9]+)', '([0-9a-f]{32})', '(\d{14})'\)/g,
      ),
    ].map((x) => ({ fn: x[1], h: x[2], versao: x[3] }));
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  /** Corpo da ÚLTIMA definição de `fn` num texto (fora de linha de comentário). */
  function corpoNoTexto(texto: string, fn: string): string | null {
    let ultima = -1;
    for (const r of texto.matchAll(
      // eslint-disable-next-line security/detect-unsafe-regex -- o grupo opcional roda no máximo uma vez e a entrada é SQL do próprio repositório
      /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z_0-9]+)\s*\(/gi,
    )) {
      const linha = texto.slice(texto.lastIndexOf("\n", r.index) + 1, r.index);
      if (r[1].toLowerCase() === fn && !linha.includes("--")) ultima = r.index;
    }
    if (ultima < 0) return null;
    const resto = texto.slice(ultima);
    const abre = /\bAS\s+(\$[a-z_0-9]*\$)/i.exec(resto);
    if (!abre) {
      // O rollback da 412 conserva espaços de fim de linha com um literal E.
      const literal = /\nAS E'((?:[^']|'')*)';/i.exec(resto);
      assert(literal, `${fn}: não achei o corpo`);
      return literal[1].replaceAll("''", "'").replaceAll("\\x20", " ");
    }
    const ini = abre.index + abre[0].length;
    const fim = resto.indexOf(abre[1], ini);
    assert(fim > ini, `${fn}: não achei o fechamento do corpo`);
    return resto.slice(ini, fim);
  }

  await t.step(
    "8e — as sucessoras aceitas são EXATAMENTE as migrations depois da 202 que redefinem uma das 61, com o md5 do corpo da última delas",
    async () => {
      const sucessoras8e = lerSucessoras8e();
      const depoisDa202: string[] = [];
      for await (const e of Deno.readDir(MIGRATIONS_DIR))
        if (
          e.isFile &&
          /^\d{14}_.*\.sql$/.test(e.name) &&
          e.name.slice(0, 14) > "20261202000000"
        )
          depoisDa202.push(e.name);
      depoisDa202.sort();
      // CADEIA: uma linha POR migration que redefine a função (não só a última) — uma loja parada
      // no intermediário (a 12, antes da 28) segue POSITIVA na 8e. Em ordem de versão.
      const esperadas: { fn: string; h: string; versao: string }[] = [];
      for (const n of depoisDa202) {
        const texto = await Deno.readTextFile(`${MIGRATIONS_DIR}/${n}`);
        for (const fn of final.keys()) {
          const corpo = corpoNoTexto(texto, fn);
          if (corpo !== null)
            esperadas.push({ fn, h: md5(corpo), versao: n.slice(0, 14) });
        }
      }
      const porFn = (
        a: { fn: string; versao: string },
        b: { fn: string; versao: string },
      ) =>
        a.fn === b.fn ? (a.versao < b.versao ? -1 : 1) : a.fn < b.fn ? -1 : 1;
      assertEquals(
        [...sucessoras8e].sort(porFn),
        [...esperadas].sort(porFn),
        "o CTE `sucessoras` da 8e tem de ter UMA linha por migration depois da 202 que redefine uma das 61 (a cadeia inteira de cada função)",
      );
      // O pino do que foi medido em 09/10/2026 (20261212 e 20261214) e em 14/10/2026 (20261227 e
      // 20261228: os números do painel; painel_inicio ganha a segunda sucessora; 20261230 e 20261231: a
      // busca de clientes, get_admin_customers_paged e crm_clientes ganham a sua; 20261232: a grade do CRM,
      // crm_visao ganha a SEGUNDA sucessora, a mesma cadeia do painel_inicio; 20261234: o lucro só
      // conta produto com custo, get_admin_analytics_v2 ganha a SEGUNDA sucessora; 20261235: a venda
      // repetida do balcão, registrar_venda_presencial ganha a sua; 20261239: a identidade legal da loja,
      // upsert_store_config ganha a sua — e a 9a passa a provar o corpo dela).
      // 15/10/2026: a 20261241000000 (o reembolso em dúvida prende o saldo) sucede QUATRO corpos que não
      // são da 99 (autorizar_post_do_estorno da 96; solicitar_estorno e admin_devolucao_concluir da 97;
      // pedido__saldo_a_estornar da 98).
      // 15/10/2026: a 20261243000000 (desfazer o recebimento recusa pedido com devolução) sucede o corpo da 97
      // de registrar_pagamento_recebido; a 20261244000000 (a loja escolhe como entrega na cidade) sucede o da
      // 20261239000000 de upsert_store_config (a SEGUNDA sucessora dela: a cadeia 99 → 39 → 44).
      assertEquals([...sucessoras8e].sort(porFn), [
        {
          fn: "admin_devolucao_concluir",
          h: "ebb901efff59a53082836a13e053cd1a",
          versao: "20261241000000",
        },
        {
          fn: "admin_devolucao_concluir",
          h: "ea651d52157521c0fe7ffccc948b4b1a",
          versao: "20261343000000",
        },
        // 27/10/2026 (lote 231): a conclusao da devolucao tranca o estoque na mesma ordem da compra (a cadeia 241 -> 343 -> 395200).
        {
          fn: "admin_devolucao_concluir",
          h: "a152c8dcd7cf6d1e05e5aff128d6c45e",
          versao: "20261395200000",
        },
        // 27/11/2026: a peca que volta sem tamanho espera a lojista (a cadeia 241 -> 343 -> 395200 -> 1642).
        {
          fn: "admin_devolucao_concluir",
          h: "1a548896acb8248f1b1771d765c92fcb",
          versao: "20261642000000",
        },
        // 27/11/2026: a peca da variacao desligada espera a lojista (a cadeia 241 -> 343 -> 395200 -> 1642 -> 1653).
        {
          fn: "admin_devolucao_concluir",
          h: "d146dc7aefb07a0bf580ed7265d9453e",
          versao: "20261653000000",
        },
        // 28/11/2026: o produto todo desligado nao volta a venda (a cadeia 241 -> 343 -> 395200 -> 1642 -> 1653 -> 1657).
        {
          fn: "admin_devolucao_concluir",
          h: "b55bf2488a1d5165afddaa4d103d3e18",
          versao: "20261657000000",
        },
        // 28/11/2026 (lote 598): a peca de produto excluido fica fora do estoque (a cadeia 241 -> 343 -> 395200 -> 1642 -> 1653 -> 1659).
        {
          fn: "admin_devolucao_concluir",
          h: "9ec7a021b965b7abdc77bc4b2b900c35",
          versao: "20261659000000",
        },
        // 29/11/2026 (lote 751): a troca baixa do estoque a peca entregue (a cadeia ... -> 1659 -> 1683; assinatura + p_entregues).
        {
          fn: "admin_devolucao_concluir",
          h: "e375104ef378c7271050b3626086215f",
          versao: "20261683000000",
        },
        // 27/10/2026 (lote 231): a busca de devolucao acha o numero do pedido (a cadeia 199 -> 395).
        {
          fn: "admin_devolucoes_listar",
          h: "989a6c6151eb35efc7c834c6cce20f01",
          versao: "20261395000000",
        },
        // 06/11/2026 (lote 40): a busca de devolucao ignora o acento do protocolo e do nome (a cadeia 199 -> 395 -> 3999100).
        {
          fn: "admin_devolucoes_listar",
          h: "82d381944fb7b3337e7272a258b65260",
          versao: "20261399910000",
        },
        {
          fn: "autorizar_post_do_estorno",
          h: "c73e48294c08f34240abc3843aa7d1f1",
          versao: "20261241000000",
        },
        {
          fn: "crm_clientes",
          h: "9c4268178a50729b5f7b256b77882585",
          versao: "20261231000000",
        },
        // 26/10/2026 (lote 204): a busca do CRM acha o numero com o +55 (a cadeia 99 -> 231 -> 3921).
        {
          fn: "crm_clientes",
          h: "39a2a6de59041e09b6f1e466a6782dca",
          versao: "20261392100000",
        },
        {
          fn: "crm_visao",
          h: "c33073503fccc6caa5f1085265501eae",
          versao: "20261227000000",
        },
        {
          fn: "crm_visao",
          h: "0dfda3ea5129c6f8aabfcf0052fd2936",
          versao: "20261232000000",
        },
        // 29/11/2026 (lote 785): a taxa de devolucao nao conta o cancelado antes do envio (cadeia 99 -> 27 -> 32 -> 1691).
        {
          fn: "crm_visao",
          h: "03f22ccab2125d9618948f3a7b0dff51",
          versao: "20261691000000",
        },
        // 09/12/2026: os numeros do CRM e do painel fecham com a lista: o pipeline tira o 'estornado' (cadeia 99 -> 27 -> 32 -> 1691 -> 1712).
        {
          fn: "crm_visao",
          h: "7aaafe7aa1ebbba4ae80e7af2c0cfb76",
          versao: "20261712000000",
        },
        // 13/11/2026: o item que a lojista marcou "Não veio" pode ser devolvido de novo (20261399992000): a elegibilidade
        // e o detalhe da devolução ganham a sua sucessora (o solicitar_devolucao não é uma das 61).
        {
          fn: "devolucao_detalhe",
          h: "a439e320641d553e3a21883c6606c6f2",
          versao: "20261399992000",
        },
        // 18/11/2026: a observacao da inspecao da devolucao so a loja ve (20261404000000): o detalhe da devolucao ganha a sua
        // sucessora (a cadeia 99 -> 3992 -> 404); a consulta 144a aceita os dois corpos.
        {
          fn: "devolucao_detalhe",
          h: "b4eb7a928f8a6ff04c34e93f4f56188c",
          versao: "20261404000000",
        },
        {
          fn: "devolucao_elegibilidade",
          h: "bedd211bba45261dfbf962241ca3c9dd",
          versao: "20261399992000",
        },
        // 28/11/2026: o frete de ida so volta com reembolso (a cadeia 99 -> 3992 -> 1658: devolucao_elegibilidade ganha ja_reembolsada).
        {
          fn: "devolucao_elegibilidade",
          h: "4776618e9ccd401f7c7eb9518ceaa62d",
          versao: "20261658000000",
        },
        {
          fn: "devolucao_elegibilidade",
          h: "154e45f91a2fd4ff703da67aef7ecc69",
          versao: "20261676000000",
        },
        {
          fn: "fin_caixa_abrir",
          h: "28ab512e291378a01d110e298af7a402",
          versao: "20261370000000",
        },
        // 11/11/2026 (onda 150, lote E): o caixa e a conta recusam valor que nao e numero (as cadeias 199 -> 370 -> 3999300 e 199 -> 3999300).
        {
          fn: "fin_caixa_abrir",
          h: "367d298dcc78bc2829fc4e0048005a0c",
          versao: "20261399930000",
        },
        {
          fn: "fin_conta_salvar",
          h: "1dc6cfdb075e3a1a0882398e1220d0f1",
          versao: "20261399930000",
        },
        // 28/11/2026 (lote 216): o caixa de ontem aberto nao some do saldo (a cadeia 99 -> 3999300 -> 1660).
        {
          fn: "fin_conta_salvar",
          h: "d29894a41940ec4f5bc55ca2b103b69a",
          versao: "20261660000000",
        },
        {
          fn: "fin_dre",
          h: "afc3e13805ce37819cfdcd094043087c",
          versao: "20261242000000",
        },
        {
          fn: "fin_dre",
          h: "2d191bc8120a9b188c04eeaaa0263110",
          versao: "20261382000000",
        },
        // 05/11/2026 (lote 122): o resultado credita o custo da devolucao de venda de outro mes (so o piso do CMV e o filtro da linha do CMV mudam; 99 -> 42 -> 382 -> 3996).
        {
          fn: "fin_dre",
          h: "eafc6a2c4663e33f5459791c6601b848",
          versao: "20261399600000",
        },
        {
          fn: "fin_dre",
          h: "a27c9649621b3ac1502f458576120259",
          versao: "20261405900000",
        },
        {
          fn: "fin_dre",
          h: "a104bfab477480c3d2fd5bf94e70d550",
          versao: "20261675000000",
        },
        {
          fn: "fin_dre",
          h: "d450c4da8b767f39d5204f6dfe9e8345",
          versao: "20261683000000",
        },
        // 29/11/2026 (lote 785): o lucro tira o dinheiro do pedido cancelado (cadeia ... -> 1675 -> 1683 -> 1690).
        {
          fn: "fin_dre",
          h: "66302bf72340d1b309b70bc35400cbc3",
          versao: "20261690000000",
        },
        // 28/11/2026 (lote 210): o caixa pertence ao dia em que abriu (a cadeia 99 -> 1654).
        {
          fn: "fin_lancamento_baixar",
          h: "7d1204cdf214a290cfdb378482795f1b",
          versao: "20261654000000",
        },
        // 28/11/2026 (lote 219): a despesa nao entra no caixa fechado (a baixa trava a sessao na leitura; a cadeia 99 -> 1654 -> 1663).
        {
          fn: "fin_lancamento_baixar",
          h: "0abf8da5b460d8b8236ffb5ffc111524",
          versao: "20261663000000",
        },
        // 28/11/2026 (lote 216): o caixa de ontem aberto nao some do saldo (o cancelamento trava a sessao; a cadeia 99 -> 1660).
        {
          fn: "fin_lancamento_cancelar",
          h: "ee75614cd65e5a7339045320e8a855c3",
          versao: "20261660000000",
        },
        {
          fn: "fin_lancamento_salvar",
          h: "1356dbfc037a9202ef163ba598854891",
          versao: "20261246000000",
        },
        // 28/11/2026 (lote 210): o caixa pertence ao dia em que abriu (a cadeia 99 -> 246 -> 1654).
        {
          fn: "fin_lancamento_salvar",
          h: "3e31817ce1d13bb091ce2d0871cbd718",
          versao: "20261654000000",
        },
        // 28/11/2026 (lote 219): a despesa nao entra no caixa fechado (o salvar trava a sessao na leitura; a cadeia 99 -> 246 -> 1654 -> 1663).
        {
          fn: "fin_lancamento_salvar",
          h: "729fc6e3e4a643459df835d214fa082e",
          versao: "20261663000000",
        },
        // 04/11/2026 (lote 119): o estorno em andamento nao e conta vencida (so o `vencido` de a_pagar muda; 99 -> 3993).
        {
          fn: "fin_resumo",
          h: "a10e7f301eaf6b3edfac50bc87ff74bc",
          versao: "20261399300000",
        },
        // 12/11/2026 (lote 141): o grafico do Financeiro soma so as contas ativas (a serie ganha variacao_saldo; 99 -> 3993 -> 39985).
        {
          fn: "fin_resumo",
          h: "9e711b03cc63f610461915b850f2eb70",
          versao: "20261399985000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "0a5f8c75bbeeda3777a6a7326a0e281c",
          versao: "20261214000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "05eac70f6bd4360c1f71fd373747ad0e",
          versao: "20261234000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "dceb62881ebf8fa404ba3ac295041691",
          versao: "20261242000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "ab25e738a3101cccbb0c09450b660ee0",
          versao: "20261245000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "5746d8a1df216ca4a5569901c45a2a07",
          versao: "20261250000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "060c9ab5b1505dc375b41e4436e9d3a8",
          versao: "20261251000000",
        },
        // 12/11/2026 (lote 135): o ranking de lucro desconta a devolucao e o estorno (99 -> 214 -> 234 -> 242 -> 245 -> 250 -> 251 -> 3997).
        {
          fn: "get_admin_analytics_v2",
          h: "0ea0841208f326971e4f92241929e088",
          versao: "20261399970000",
        },
        // 13/11/2026 (lote 436): o item que a lojista marcou "Nao veio" fica com a cliente no ranking de lucro (... -> 251 -> 3997 -> 3994).
        {
          fn: "get_admin_analytics_v2",
          h: "de8648a7783c12f1be7abd7986c8a2fc",
          versao: "20261399994000",
        },
        // 13/11/2026 (lote 447): o lucro do ranking casa com o Financeiro, pedido a pedido (... -> 251 -> 3997 -> 3994 -> 3995).
        {
          fn: "get_admin_analytics_v2",
          h: "4f8fb94f6cb0018e10d0ef71541f1cbf",
          versao: "20261399995000",
        },
        // 28/11/2026 (lote 598): o vale-troca nao e dinheiro no ranking de lucro (... -> 3994 -> 3995 -> 1659).
        {
          fn: "get_admin_analytics_v2",
          h: "1624212a7096b6f49a80370b30191a15",
          versao: "20261659000000",
        },
        // 28/11/2026 (lote 614): o lucro do ranking so desconta o reembolso que saiu, e o frete de ida so quando foi devolvido (... -> 1659 -> 1662).
        {
          fn: "get_admin_analytics_v2",
          h: "b6cb9b487fdc4b603ce9313b46184897",
          versao: "20261662000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "f15c05d4a4009eb7115e66880bfb97aa",
          versao: "20261678000000",
        },
        {
          fn: "get_admin_analytics_v2",
          h: "9627425f2817d46914f5e74d1fdb0a4f",
          versao: "20261683000000",
        },
        // 09/12/2026: o painel sai do reembolso manual integral, como o CRM (cadeia ... -> 1678 -> 1683 -> 1712).
        {
          fn: "get_admin_analytics_v2",
          h: "81e6e0845cef1b706a005a2296babc25",
          versao: "20261712000000",
        },
        {
          fn: "get_admin_customers_paged",
          h: "d6c092c3e0d8069891af795147d65e9e",
          versao: "20261230000000",
        },
        // 26/10/2026 (lote 204): a lista de clientes nao repete nem esconde ninguem entre as paginas (99 -> 230 -> 392).
        {
          fn: "get_admin_customers_paged",
          h: "1c71829d75e3d8f17bf7fb01019c05ec",
          versao: "20261392000000",
        },
        // 13/11/2026 (lote 429): a lista de clientes toma UM endereco principal por cliente (99 -> 230 -> 392 -> 3993).
        {
          fn: "get_admin_customers_paged",
          h: "35212d373895b2a9ede613198fc4c794",
          versao: "20261399993000",
        },
        // 17/11/2026: o total comprado do cliente e o mesmo no CRM, na lista e na ficha (a lista soma o balcao do mesmo WhatsApp: 99 -> 230 -> 392 -> 3993 -> 4030; a ficha: 99 -> 4030).
        {
          fn: "get_admin_customers_paged",
          h: "309bbd903420f146423c7cf0512b91b3",
          versao: "20261403000000",
        },
        {
          fn: "get_admin_customers_paged",
          h: "bdac47c59600f44cf59ac6c74e44a55e",
          versao: "20261412000000",
        },
        // 22/10/2026: o aviso de cancelados antigos conta só pendência real (só o bloco do fora_da_janela muda).
        {
          fn: "get_admin_orders_cancelados_recentes",
          h: "9567454f17698f3f0624cca0b06458cd",
          versao: "20261380000000",
        },
        // 12/11/2026 (lote 140): as listas do painel desempatam por id (cancelados: 99 -> 380 -> 3998).
        {
          fn: "get_admin_orders_cancelados_recentes",
          h: "80ec13f92e224b21d5308a063e88fb6e",
          versao: "20261399980000",
        },
        // 26/10/2026: a busca de pedido pelo número não vira busca de telefone (regra do telefone e ORDER BY da página).
        {
          fn: "get_admin_orders_paged",
          h: "f06b1bc03cf7bcf1fbb9d7b2f7ff4fe6",
          versao: "20261387000000",
        },
        // 06/11/2026 (lote 40): a busca de Pedidos acha o telefone colado com o +55 (a cadeia 199 -> 387 -> 3999000).
        {
          fn: "get_admin_orders_paged",
          h: "bf08545275eaa451a65e15feceb0ed8d",
          versao: "20261399900000",
        },
        // 12/11/2026 (lote 140): as listas do painel desempatam por id (pedidos: 99 -> 387 -> 3999 -> 3998).
        {
          fn: "get_admin_orders_paged",
          h: "b404a8397a6490c86fb192d85fd5b6c9",
          versao: "20261399980000",
        },
        {
          fn: "get_admin_orders_paged",
          h: "bfef98c2eeeaf9014d92d3e4cd97764d",
          versao: "20261410000000",
        },
        // 03/12/2026 (Escala 300 Banco Fase 3 — T48-02): hardening de paginacao e otimizacao (99 -> 387 -> 3999 -> 3998 -> 1410 -> 1710).
        {
          fn: "get_admin_orders_paged",
          h: "fd18e1ac8141196bebf8caffb2c68a38",
          versao: "20261710000000",
        },
        // 17/11/2026: a ficha do cliente mostra o balcao do mesmo WhatsApp em campo separado (99 -> 4030).
        {
          fn: "get_admin_user_detail",
          h: "e7977d4d60b6114bb8247097b8ae3d4b",
          versao: "20261403000000",
        },
        {
          fn: "get_admin_user_detail",
          h: "169d114f0fac4786b3ed5d4ff8385b4d",
          versao: "20261412000000",
        },
        {
          fn: "get_category_analytics",
          h: "d7e1e413ac805f598d8657992f43c706",
          versao: "20261409000000",
        },
        // 27/11/2026: a soma das categorias fecha com o faturamento no centavo (99 -> 409 -> 1620).
        {
          fn: "get_category_analytics",
          h: "a332d6b7c4ab58425c60343883d873d6",
          versao: "20261620000000",
        },
        // 03/12/2026: analise por categoria filtra pedidos antes de ler itens (99 -> 409 -> 1620 -> 1706).
        {
          fn: "get_category_analytics",
          h: "5dc6dc21398fa35958d1e663e7acbcf7",
          versao: "20261706000000",
        },
        // 09/12/2026: a analise por categoria sai do reembolso manual integral (99 -> 409 -> 1620 -> 1706 -> 1712).
        {
          fn: "get_category_analytics",
          h: "4c0e86661d91df7a36d1c91c58eb96bd",
          versao: "20261712000000",
        },
        // 01/12/2026 (lote 800): o aviso em massa nao conta a equipe da loja (as duas funcoes do push sucedem a 99; hash recalculado do arquivo).
        ...(await Promise.all(
          ["get_segmented_push_count", "get_segmented_push_targets"].map(
            async (fn) => ({
              fn,
              h: md5(
                corpoNoTexto(
                  await Deno.readTextFile(
                    `${MIGRATIONS_DIR}/20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql`,
                  ),
                  fn,
                )!,
              ),
              versao: "20261693000000",
            }),
          ),
        )),
        {
          fn: "painel_inicio",
          h: "f11d22d076c59ab54d1beb280954dd15",
          versao: "20261212000000",
        },
        {
          fn: "painel_inicio",
          h: "ad5620273997ba9266f240f272bf399b",
          versao: "20261228000000",
        },
        // 26/10/2026: o lucro do Início conta o mês inteiro (só a janela do lucro estimado muda).
        {
          fn: "painel_inicio",
          h: "b4aa318b777824bd49aab4175d9133f8",
          versao: "20261390000000",
        },
        // 28/10/2026: o Início compara o mês anterior até a mesma hora (só a condição de receita_mes_anterior muda; cadeia 99 -> 12 -> 28 -> 390 -> 398).
        {
          fn: "painel_inicio",
          h: "01d29aedf98b7f95851c1a1001b5c7ca",
          versao: "20261398000000",
        },
        // 04/11/2026 (lote 119): o estorno em andamento nao e conta vencida (so contas_vencidas muda; cadeia 99 -> 12 -> 28 -> 390 -> 398 -> 3993).
        {
          fn: "painel_inicio",
          h: "8d58e15e7410afe0d254f37f38251df4",
          versao: "20261399300000",
        },
        // 17/11/2026 (lote 142): o Inicio mostra o dinheiro a devolver e a margem do Financeiro (so acrescenta dinheiro_a_devolver e mes.receita_liquida; cadeia 99 -> 12 -> 28 -> 390 -> 398 -> 3993 -> 1402).
        {
          fn: "painel_inicio",
          h: "b4c3665bd806ae8fe8960e5f6d9dde29",
          versao: "20261402000000",
        },
        // 29/11/2026 (lote 771): o Inicio desconta o que pode ja ter saido (o dinheiro a devolver limitado ao saldo da ficha e pedidos_em_duvida; cadeia ... -> 3993 -> 1402 -> 1688).
        {
          fn: "painel_inicio",
          h: "e48683f152d1e166a0bc34e258131e04",
          versao: "20261688000000",
        },
        // Retirada pronta e, depois, a porta com conferência de etapa.
        ...(await Promise.all(
          [
            "20261405600000_cancelar_retirada_pronta.sql",
            "20261405700000_cancelar_pedido_do_painel_confere_a_etapa.sql",
          ].map(async (nome) => ({
            fn: "pedido__mudar_status",
            h: md5(
              corpoNoTexto(
                await Deno.readTextFile(`${MIGRATIONS_DIR}/${nome}`),
                "pedido__mudar_status",
              )!,
            ),
            versao: nome.slice(0, 14),
          })),
        )),
        {
          fn: "pedido__saldo_a_estornar",
          h: "99741b4cdbf1e8d8340f80440e6da094",
          versao: "20261241000000",
        },
        {
          fn: "registrar_estorno_externo_do_mp",
          h: "8c63b7c4cf53b737b7abd9bd5e39f602",
          versao: "20261675000000",
        },
        // 29/11/2026: a devolução por fora avisa a cliente (sucede o corpo da 97; só marca a transação).
        {
          fn: "registrar_estorno_manual",
          h: "1f31f65a725c789fe55185c8081b6a0b",
          versao: "20261686000000",
        },
        // 15/10/2026: desfazer o recebimento recusa pedido com devolução (sucede o corpo da 97).
        {
          fn: "registrar_pagamento_recebido",
          h: "88270bb1e228c90be73acca03a3cee4e",
          versao: "20261243000000",
        },
        // 10/12/2026: desfazer o recebimento recusa dinheiro de caixa fechado (sucede o da 1243).
        {
          fn: "registrar_pagamento_recebido",
          h: "88d1d64e41c646549b541683008c7439",
          versao: "20261713000000",
        },
        // 14/10/2026: a venda repetida do balcão (trava pela chave de idempotência).
        {
          fn: "registrar_venda_presencial",
          h: "996caf02505ac16a8bded73bcf8900aa",
          versao: "20261235000000",
        },
        // 17/10/2026: motivo privado do balcão; hash recalculado do arquivo,
        // com a mesma guarda da cadeia (o portão 8e precisa listar esta sucessora).
        {
          fn: "registrar_venda_presencial",
          h: md5(
            corpoNoTexto(
              await Deno.readTextFile(
                `${MIGRATIONS_DIR}/20261249000000_o_motivo_do_desconto_do_balcao_nao_chega_a_cliente.sql`,
              ),
              "registrar_venda_presencial",
            )!,
          ),
          versao: "20261249000000",
        },
        {
          fn: "registrar_venda_presencial",
          h: md5(
            corpoNoTexto(
              await Deno.readTextFile(
                `${MIGRATIONS_DIR}/20261280000000_o_balcao_registra_so_o_total_conferido.sql`,
              ),
              "registrar_venda_presencial",
            )!,
          ),
          versao: "20261280000000",
        },
        // 27/11/2026 (lote 203): as listas dos ajustes nao somem entre aparelhos (20261643000000) — a politica de
        // devolucao confere a lista vista (a cadeia 99 -> 1643).
        {
          fn: "salvar_politica_de_devolucao",
          h: "976f05a67ca929ace608a62391588bcd",
          versao: "20261643000000",
        },
        {
          fn: "solicitar_estorno",
          h: "840de50f44958fe43b55f5222691df9b",
          versao: "20261241000000",
        },
        {
          fn: "upsert_store_config",
          h: "b562669936df1cda31d4bdd4d075bff3",
          versao: "20261239000000",
        },
        // 15/10/2026: a loja escolhe como entrega na cidade (as chaves local_delivery_enabled e local_delivery_days).
        {
          fn: "upsert_store_config",
          h: "391e8e1064400df5aea579f3472b203c",
          versao: "20261244000000",
        },
        {
          fn: "upsert_store_config",
          h: "aa4ed730ac6ad3d3c2644b4285ff39a9",
          versao: "20261310000000",
        },
        // 27/11/2026 (lote 203): as vitrines e as formas de pagamento na entrega conferem a lista vista (a cadeia
        // 99 -> 39 -> 44 -> 1310 -> 1643).
        {
          fn: "upsert_store_config",
          h: "2f772ffd1370359ba6c64540b71c35b2",
          versao: "20261643000000",
        },
        // 27/11/2026 (lote 208): a loja nova confirma a entrega e o pagamento (a cadeia 99 -> 39 -> 44 -> 1310 -> 1643 -> 1652).
        {
          fn: "upsert_store_config",
          h: "3c62896ca905200f1a931ac6ccfed297",
          versao: "20261652000000",
        },
      ]);
      for (const s of sucessoras8e)
        assert(final.has(s.fn), `${s.fn}: sucessora de função fora das 61`);
    },
  );

  await t.step(
    "8e — cada sucessora: o `final` é o corpo da 20261199, a sucessora declara os dois hashes e o rollback devolve o corpo anterior na cadeia",
    async () => {
      const sucessoras8e = lerSucessoras8e();
      assert(sucessoras8e.length > 0, "a 8e perdeu o CTE `sucessoras`");
      const m99 =
        textos["20261199000000_portas_do_painel_exigem_admin_atual.sql"];
      assert(m99, "a 20261199 sumiu de 92..202");
      const todos: string[] = [];
      for await (const e of Deno.readDir(MIGRATIONS_DIR))
        if (e.isFile) todos.push(e.name);
      // A cadeia de cada função, em ordem de versão: o "vigente" de cada elo é o corpo do elo
      // anterior (o `final` — o da última de 92..202 que a define — para o primeiro). Até a
      // 20261239 todas as sucessoras eram de corpos da 99; a 20261241000000 (o reembolso em
      // dúvida prende o saldo) é a primeira a suceder corpos da 96, da 97 e da 98
      // (autorizar_post_do_estorno, solicitar_estorno, admin_devolucao_concluir e
      // pedido__saldo_a_estornar), então a âncora é a ÚLTIMA de 92..202, não a 99.
      const anterior = new Map<string, string>();
      for (const s of [...sucessoras8e].sort((a, b) =>
        a.versao < b.versao ? -1 : 1,
      )) {
        const hFinal = final.get(s.fn);
        const vigente = anterior.get(s.fn) ?? hFinal;
        anterior.set(s.fn, s.h);
        // o `final` é o corpo da última de 92..202 que define a função
        assertEquals(
          md5(corpoFinal(s.fn)),
          hFinal,
          `${s.fn}: o final não é o corpo da última de 92..202`,
        );
        // as sucessoras dos corpos da 99 seguem amarradas a ela
        const corpo99 = corpoNoTexto(m99, s.fn);
        if (corpo99 !== null)
          assertEquals(md5(corpo99), hFinal, `${s.fn}: o final não é o da 99`);
        assert(vigente !== s.h, `${s.fn}: a sucessora não muda o corpo`);
        const arq = todos.filter(
          (n) => n.startsWith(`${s.versao}_`) && n.endsWith(".sql"),
        );
        assertEquals(arq.length, 1, `${s.versao}: esperava 1 migration`);
        const mig = await Deno.readTextFile(`${MIGRATIONS_DIR}/${arq[0]}`);
        assertStringIncludes(
          mig,
          `', '${vigente}', '${s.h}')`,
          `${arq[0]}: o preflight não cita (vigente na cadeia, desta) para ${s.fn}`,
        );
        const rb = await Deno.readTextFile(
          `${MIGRATIONS_DIR}/rollback-manual-${arq[0]}`,
        );
        // o preflight do rollback exige o corpo desta: lista de VALUES (..., 'h') ou, quando e' uma
        // funcao so, a comparacao direta IS DISTINCT FROM 'h' (o desfazer da 20261239)
        if (s.versao === "20261412000000") {
          // Este lote contém só CREATE OR REPLACE; os dois gates ficam nas consultas.
          for (const [consulta, hash] of [
            ["168a-conferir-o-crm-ignora-reembolso-integral-aplicado", s.h],
            [
              "168b-antes-o-crm-ignora-reembolso-integral-base-vigente",
              vigente,
            ],
          ] as const) {
            const sql = await Deno.readTextFile(
              `${CONSULTAS_DIR}/${consulta}.sql`,
            );
            assertStringIncludes(sql, `'${hash}'`);
          }
        } else {
          assert(
            rb.includes(`', '${s.h}')`) ||
              rb.includes(`IS DISTINCT FROM '${s.h}'`),
            `rollback-manual-${arq[0]}: o preflight não exige o corpo desta`,
          );
        }
        const corpoRb = corpoNoTexto(rb, s.fn);
        assert(
          corpoRb !== null,
          `rollback-manual-${arq[0]}: não redefine ${s.fn}`,
        );
        assertEquals(
          md5(corpoRb),
          vigente,
          `rollback-manual-${arq[0]}: não devolve o corpo anterior na cadeia de ${s.fn}`,
        );
      }
    },
  );

  await t.step(
    "8e — a linha `corpo final` aceita o da 99 OU o da sucessora DA PRÓPRIA função, e mostra o esperado no vivo; o resto segue exato",
    () => {
      const sucessoras8e = lerSucessoras8e();
      const limpo = sqlSemComentarios(sql8e).replace(/\s+/g, " ");
      assertStringIncludes(
        limpo,
        "SELECT 'corpo final ' || f.fn, f.h, CASE WHEN c.h IS NULL THEN 'AUSENTE' WHEN c.h = f.h OR c.h IN (SELECT s.h FROM sucessoras s WHERE s.fn = f.fn) THEN f.h ELSE c.h END FROM final f LEFT JOIN corpos c ON c.proname = f.fn",
      );
      // a sobrecarga múltipla continua um valor só, com vírgula (nunca casa)
      assertStringIncludes(
        limpo,
        "string_agg(md5(replace(p.prosrc, E'\\r', '')), ',' ORDER BY md5(replace(p.prosrc, E'\\r', ''))) AS h",
      );
      // nenhum corpo nem versão aparece duas vezes no `sucessoras` (a cadeia de cada função é
      // uma lista sem repetição; funções diferentes seguem cada uma por si)
      assertEquals(
        new Set(sucessoras8e.map((s) => `${s.fn}|${s.h}`)).size,
        sucessoras8e.length,
      );
      // uma migration pode suceder VÁRIAS funções (a 20261241000000 sucede quatro), mas nunca a
      // mesma função duas vezes
      assertEquals(
        new Set(sucessoras8e.map((s) => `${s.fn}|${s.versao}`)).size,
        sucessoras8e.length,
      );
      assertStringIncludes(sql8e, "tests/ci_conferir_banco_test.ts");
      assertStringIncludes(sql8e, "OS DOIS ESTADOS");
    },
  );

  await t.step(
    "todo md5 de BASE de 8a aparece literalmente no preflight de uma migration 92..202",
    () => {
      const todo = Object.values(textos).join("\n");
      for (const [fn, h] of base) {
        assertStringIncludes(
          todo,
          h,
          `${fn}: o baseline de 8a não está em nenhum preflight`,
        );
      }
    },
  );

  await t.step(
    "8a — a lista base_90_91 (5 funções): o md5 é o do corpo que a 90/91 desta árvore deixam, e consta no pré-voo do rollback delas",
    async () => {
      assertEquals([...base9091.keys()].sort(), [
        "confirmar_aviso_ao_lojista",
        "liberar_aviso_ao_lojista",
        "marcar_visitas_da_reconciliacao",
        "pagamentos_a_reconciliar",
        "reservar_aviso_ao_lojista",
      ]);
      const arq = async (prefixo: string) => {
        const achados: string[] = [];
        for await (const e of Deno.readDir(MIGRATIONS_DIR))
          if (e.isFile && e.name.startsWith(prefixo)) achados.push(e.name);
        assertEquals(achados.length, 1, `esperava 1 arquivo ${prefixo}*`);
        return await Deno.readTextFile(`${MIGRATIONS_DIR}/${achados[0]}`);
      };
      const m90 = await arq("20261190000000_");
      const m91 = await arq("20261191000000_");
      const rb90 = await arq("rollback-manual-20261190000000_");
      const rb91 = await arq("rollback-manual-20261191000000_");
      const corpoDe = (texto: string, fn: string) => {
        const r = new RegExp(
          `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fn}\\s*\\(`,
          "i",
        ).exec(texto);
        assert(r, `${fn}: não definida nesta migration`);
        const resto = texto.slice(r.index);
        const abre = /\bAS\s+(\$[a-z_0-9]*\$)/i.exec(resto);
        assert(abre, `${fn}: sem corpo`);
        const ini = abre.index + abre[0].length;
        return resto.slice(ini, resto.indexOf(abre[1], ini));
      };
      const donos: Record<string, [string, string]> = {
        pagamentos_a_reconciliar: [m90, rb90],
        marcar_visitas_da_reconciliacao: [m90, rb90],
        reservar_aviso_ao_lojista: [m91, rb91],
        confirmar_aviso_ao_lojista: [m91, rb91],
        liberar_aviso_ao_lojista: [m91, rb91],
      };
      // a ASSINATURA em 8a = a do CREATE FUNCTION da migration (tipos, na ordem)
      const assinaturaDe = (texto: string, fn: string) => {
        const r = new RegExp(
          `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fn}\\s*\\(([^)]*)\\)`,
          "i",
        ).exec(texto);
        assert(r, `${fn}: não definida nesta migration`);
        const tipos = r[1]
          .split(",")
          .map((a) =>
            a
              .trim()
              .replace(/\s+/g, " ")
              .replace(/ DEFAULT .*$/i, ""),
          )
          .filter((a) => a !== "")
          .map((a) => a.split(" ").slice(1).join(" "));
        return `${fn}(${tipos.join(", ")})`;
      };
      assertEquals(assinaturas9091.size, 5);
      for (const [fn, assinatura] of assinaturas9091) {
        assertEquals(
          assinatura,
          assinaturaDe(donos[fn][0], fn),
          `${fn}: a assinatura em 8a difere da do CREATE FUNCTION na migration 90/91`,
        );
      }
      for (const [fn, h] of base9091) {
        const [mig, rb] = donos[fn];
        assertEquals(
          createHash("md5")
            .update(corpoDe(mig, fn).replace(/\r/g, ""))
            .digest("hex"),
          h,
          `${fn}: o corpo na migration 90/91 mudou — recalcule o baseline de 8a`,
        );
        assertStringIncludes(
          rb,
          h,
          `${fn}: o pré-voo do rollback não tem o mesmo md5`,
        );
      }
    },
  );

  await t.step(
    "8a — as tabelas/colunas da 90/91 em 8a existem nas migrations (nome, coluna e RLS)",
    async () => {
      const m90 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261190000000_a_reconciliacao_alcanca_o_cartao_tardio.sql`,
      );
      const m91 = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261191000000_aviso_de_cobranca_duplicada_sai_uma_vez.sql`,
      );
      const bloco = fatia(sql8a, "tabelas_90_91(tabela", "novas(fn)");
      const linhas = [
        ...bloco.matchAll(
          /\('([a-z_]+)', '([a-z_]+)', '([a-z ]+)', '(9[01])'\)/g,
        ),
      ];
      assertEquals(linhas.length, 6);
      for (const [, tabela, coluna, , mig] of linhas) {
        const texto = mig === "90" ? m90 : m91;
        const ini = texto.indexOf(
          `CREATE TABLE IF NOT EXISTS public.${tabela}`,
        );
        assert(ini >= 0, `${tabela}: CREATE TABLE não achado na ${mig}`);
        const def = texto.slice(ini, texto.indexOf(");", ini));
        assert(
          def.includes(coluna),
          `${tabela}.${coluna}: não está no CREATE TABLE da ${mig}`,
        );
        assertStringIncludes(
          texto,
          `ALTER TABLE public.${tabela} ENABLE ROW LEVEL SECURITY`,
        );
      }
    },
  );

  await t.step(
    "as funções de 8a/8e são exatamente as que 92..202 criam ou substituem",
    () => {
      const definidas = new Set<string>();
      for (const n of nomes) {
        for (const x of textos[n].matchAll(
          /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z_0-9]+)\s*\(/gi,
        ))
          definidas.add(x[1]);
      }
      assertEquals([...definidas].sort(), [...final.keys()].sort());
    },
  );

  await t.step(
    "a base do liberar_cobranca_do_pedido em 8a é a que o pin do script usa",
    async () => {
      // a 92..202 não a redefine (guarda em ci_verificar_pagamentos_config_cartao_test.ts)
      for (const n of nomes) {
        assert(
          !/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.liberar_cobranca_do_pedido\s*\(/i.test(
            textos[n],
          ),
          `${n} redefine liberar_cobranca_do_pedido: a BASE de 8a deixa de valer`,
        );
      }
      assertStringIncludes(sql8a, "bae7882a60430547ee32b4b2092580a8");
      const {
        hashesEsperados,
      } = require("../scripts/publicacao/verificar-pagamentos-ikcous.cjs");
      assertEquals(
        hashesEsperados().liberar,
        "bae7882a60430547ee32b4b2092580a8",
        "a BASE de 8a tem de ser o mesmo md5 que a prova do publicar-functions pina",
      );
    },
  );
});

Deno.test("ehCaractereDeIdentificador — a regra real do Postgres (rodada 3)", () => {
  const { ehCaractereDeIdentificador } = require(SCRIPT);
  for (const ch of ["a", "Z", "0", "_", "$"]) {
    assert(
      ehCaractereDeIdentificador(ch),
      `"${ch}" deveria contar como identificador`,
    );
  }
  // Símbolo não-ASCII (não é "letra" pela categoria Unicode) — P6/P7.
  assert(
    ehCaractereDeIdentificador("€"),
    "€ (U+20AC) deveria contar — todo code point ≥ U+0080 conta",
  );
  // Metade de par substituto de uma letra fora do BMP (𝑥 = U+1D465) — P8.
  assert(
    ehCaractereDeIdentificador("𝑥"[0]),
    "a primeira metade do par substituto de 𝑥 deveria contar (valor numérico ≥ U+0080)",
  );
  for (const ch of [" ", ";", "'", "\n", "", undefined]) {
    assert(
      !ehCaractereDeIdentificador(ch),
      `"${ch}" NÃO deveria contar como identificador`,
    );
  }
});

Deno.test("comGuardaSomenteLeitura — o guard continua correto, mesmo não sendo mais o caminho quente", () => {
  const { comGuardaSomenteLeitura } = require(SCRIPT);
  const guardada = comGuardaSomenteLeitura("SELECT 1;");
  assertStringIncludes(guardada, "BEGIN READ ONLY;\n");
  assert(
    guardada.startsWith("BEGIN READ ONLY;"),
    "o guard tem de vir ANTES da consulta",
  );
  assert(
    !/COMMIT/i.test(guardada),
    "o guard não pode levar COMMIT (o design é 'sem COMMIT')",
  );
  assertStringIncludes(guardada, "SELECT 1;");
});

Deno.test("extrairLinhas — os formatos de resposta da API", () => {
  const { extrairLinhas } = require(SCRIPT);

  const achatado = JSON.stringify([{ um: 1, rotulo: "ok" }]);
  assertEquals(extrairLinhas(achatado), [{ um: 1, rotulo: "ok" }]);

  const porStatement = JSON.stringify([
    { columns: [], rows: [] },
    { columns: ["um", "rotulo"], rows: [[1, "ok"]] },
  ]);
  assertEquals(extrairLinhas(porStatement), [{ um: 1, rotulo: "ok" }]);
});

Deno.test("conferirHashDoLedger — segunda checagem do INSERT, independente da contagem de statements (achado #4, rodada 3)", async (t) => {
  const { conferirHashDoLedger, SHA256_DO_LEDGER } = require(SCRIPT);

  await t.step(
    "o conteúdo REAL dos dois arquivos bate com o hash pinado",
    async () => {
      for (const faixa of ["72-74", "75-78", "79-82", "83"]) {
        const conteudo = await Deno.readTextFile(
          `${CONSULTAS_DIR}/ledger-${faixa}.sql`,
        );
        // Não lança = passou.
        conferirHashDoLedger(faixa, conteudo);
        // eslint-disable-next-line security/detect-object-injection -- `faixa` vem só do array literal ["72-74", "75-78", "79-82", "83"] três linhas acima, nunca de entrada externa.
        const hashPinado = SHA256_DO_LEDGER[faixa];
        assert(hashPinado, `SHA256_DO_LEDGER não tem entrada para ${faixa}`);
      }
    },
  );

  await t.step("qualquer alteração no conteúdo é recusada", () => {
    let lancou = false;
    try {
      conferirHashDoLedger(
        "72-74",
        "INSERT INTO supabase_migrations.schema_migrations VALUES ('99999999999999', 'malicioso');",
      );
    } catch {
      lancou = true;
    }
    assert(lancou, "conteúdo alterado deveria ser recusado pelo hash pinado");
  });
});

Deno.test("resumoDeBackups — inclusive o PITR sem backup discreto (achado #5, rodada 2)", async (t) => {
  const { resumoDeBackups } = require(SCRIPT);

  await t.step("backup discreto existe: usa ele", () => {
    const resumo = resumoDeBackups({
      pitr_enabled: true,
      backups: [
        { status: "COMPLETED", inserted_at: "2026-09-20T03:00:00Z" },
        { status: "COMPLETED", inserted_at: "2026-09-25T03:00:00Z" },
        { status: "FAILED", inserted_at: "2026-09-24T03:00:00Z" },
      ],
    });
    assertEquals(resumo.ultimoEm, "2026-09-25T03:00:00Z");
    assertEquals(resumo.fonte, "backup");
    assertEquals(resumo.status, "COMPLETED");
    assertEquals(resumo.pitrHabilitado, true);
    assertEquals(resumo.total, 3);
  });

  await t.step(
    "backups[] vazio + PITR físico disponível: usa a data do PITR",
    () => {
      const resumo = resumoDeBackups({
        pitr_enabled: true,
        backups: [],
        physical_backup_data: {
          earliest_physical_backup_date_unix: 1758700000,
          latest_physical_backup_date_unix: 1758800000,
        },
      });
      assertEquals(resumo.fonte, "pitr");
      assertEquals(resumo.ultimoEm, new Date(1758800000 * 1000).toISOString());
      assertEquals(resumo.pitrHabilitado, true);
    },
  );

  await t.step("nem backup nem PITR: nenhum dos dois", () => {
    const resumo = resumoDeBackups({ pitr_enabled: false, backups: [] });
    assertEquals(resumo.fonte, "nenhum");
    assertEquals(resumo.ultimoEm, null);
  });
});

/** Captura tudo que o script manda para console.log/error, para a checagem
 * "o token nunca aparece" e para inspecionar a tabela impressa. */
function comConsoleCapturado<T>(executar: () => Promise<T>): Promise<{
  valor?: T;
  saida: string;
  erro?: unknown;
}> {
  const logOriginal = console.log;
  const errOriginal = console.error;
  const linhas: string[] = [];
  console.log = (...args: unknown[]) => linhas.push(args.join(" "));
  console.error = (...args: unknown[]) => linhas.push(args.join(" "));
  return (async () => {
    try {
      const valor = await executar();
      return { valor, saida: linhas.join("\n") };
    } catch (erro) {
      return { saida: linhas.join("\n"), erro };
    } finally {
      console.log = logOriginal;
      console.error = errOriginal;
    }
  })();
}

/** Troca process.exit por um stub que LANÇA (mesmo padrão de
 * tests/ci_banco_trava_dupla_test.ts), guardando o código de saída. */
function comSaidaCapturada<T>(executar: () => Promise<T>): Promise<{
  retornou: boolean;
  valor?: T;
  codigoSaida?: number;
}> {
  const original = process.exit;
  let codigoSaida: number | undefined;
  // @ts-ignore -- stub de teste
  process.exit = (codigo?: number) => {
    codigoSaida = codigo;
    throw new Error(`process.exit(${codigo})`);
  };
  return (async () => {
    try {
      const valor = await executar();
      return { retornou: true, valor };
    } catch {
      return { retornou: false, codigoSaida };
    } finally {
      process.exit = original;
    }
  })();
}

const CHAVES = ["SUPABASE_ACCESS_TOKEN", "PROJETO", "CONSULTA", "LEDGER"];
function comEnv<T>(
  pares: Record<string, string | undefined>,
  executar: () => Promise<T>,
) {
  const anteriores = CHAVES.map((c) => [c, Deno.env.get(c)] as const);
  for (const c of CHAVES) Deno.env.delete(c);
  for (const [c, v] of Object.entries(pares))
    if (v !== undefined) Deno.env.set(c, v);
  return (async () => {
    try {
      return await executar();
    } finally {
      for (const [c, v] of anteriores) {
        if (v === undefined) Deno.env.delete(c);
        else Deno.env.set(c, v);
      }
    }
  })();
}

/** Stuba `globalThis.fetch`, chama `executar`, e sempre restaura — devolve
 * as chamadas feitas (url + opts). */
async function comFetchStubado<T>(
  respostas: Array<
    | { ok: true; status?: number; corpo: string }
    | { ok: false; status: number; corpo: string }
  >,
  executar: () => Promise<T>,
): Promise<{
  resultado: T;
  chamadas: Array<{ url: string; opts: RequestInit }>;
}> {
  const chamadas: Array<{ url: string; opts: RequestInit }> = [];
  const fetchOriginal = globalThis.fetch;
  let n = 0;
  // @ts-ignore -- stub
  globalThis.fetch = async (url: string, opts: RequestInit = {}) => {
    chamadas.push({ url, opts });
    const r = respostas[Math.min(n, respostas.length - 1)];
    n++;
    return { ok: r.ok, status: r.status ?? 200, text: async () => r.corpo };
  };
  try {
    const resultado = await executar();
    return { resultado, chamadas };
  } finally {
    globalThis.fetch = fetchOriginal;
  }
}

Deno.test("main() — request certo, stubando fetch", async (t) => {
  const { main } = require(SCRIPT);

  await t.step(
    "consulta real: vai para /database/query/read-only, corpo é só {query} SEM guard; sem exit; sem vazar o token",
    async () => {
      const { chamadas, resultado: _ } = await comFetchStubado(
        [{ ok: true, corpo: JSON.stringify([{ base_74: 1, t75: null }]) }],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                CONSULTA: "0a-antes-base-e-nada-aplicado",
              },
              () => main(),
            ),
          ),
      );
      const { saida } = _;
      assertEquals(chamadas.length, 1);
      assertStringIncludes(
        chamadas[0].url,
        `/v1/projects/${REF_LOJA}/database/query/read-only`,
      );
      assertEquals(chamadas[0].opts.method, "POST");
      const corpo = JSON.parse(String(chamadas[0].opts.body));
      assert(
        !String(corpo.query).includes("BEGIN READ ONLY"),
        "a consulta não pode mais levar o guard — a barreira é o endpoint dedicado",
      );
      assertEquals(
        corpo.read_only,
        undefined,
        "o endpoint dedicado não usa (nem precisa de) read_only",
      );
      assertEquals(Object.keys(corpo).sort(), ["query"]);
      assertStringIncludes(
        String(chamadas[0].opts.headers.Authorization),
        `Bearer ${TOKEN_FALSO}`,
      );
      assert(!saida.includes(TOKEN_FALSO), "o token vazou na saída");
      assertStringIncludes(saida, "base_74");
    },
  );

  await t.step("erro no corpo -> exit(1), e o token não vaza", async () => {
    const { resultado } = await comFetchStubado(
      [
        {
          ok: true,
          corpo: JSON.stringify({ error: "boom", message: "deu ruim" }),
        },
      ],
      () =>
        comConsoleCapturado(() =>
          comEnv(
            {
              SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
              PROJETO: "loja",
              CONSULTA: "0a-antes-base-e-nada-aplicado",
            },
            () => comSaidaCapturada(() => main()),
          ),
        ),
    );
    assertEquals(resultado.valor?.retornou, false);
    assertEquals(resultado.valor?.codigoSaida, 1);
    assert(
      !resultado.saida.includes(TOKEN_FALSO),
      "o token vazou na saída de erro",
    );
  });

  await t.step("HTTP não-2xx -> exit(1)", async () => {
    const { resultado } = await comFetchStubado(
      [{ ok: false, status: 500, corpo: "erro interno" }],
      () =>
        comConsoleCapturado(() =>
          comEnv(
            {
              SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
              PROJETO: "loja",
              CONSULTA: "0a-antes-base-e-nada-aplicado",
            },
            () => comSaidaCapturada(() => main()),
          ),
        ),
    );
    assertEquals(resultado.valor?.retornou, false);
    assertEquals(resultado.valor?.codigoSaida, 1);
  });

  await t.step(
    "PROJETO malicioso (payloads da revisão de risco) nunca gera request nenhum — exit(1) antes de qualquer fetch",
    async () => {
      for (const projetoMalicioso of [
        "cafkrminfnokvgjqtkle/restart#",
        "cafkrminfnokvgjqtkle/pause?",
        "x/../outroprojetoabcdefgh/database/query#",
      ]) {
        const { chamadas, resultado } = await comFetchStubado([], () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: projetoMalicioso,
                CONSULTA: "0a-antes-base-e-nada-aplicado",
              },
              () => comSaidaCapturada(() => main()),
            ),
          ),
        );
        assertEquals(
          chamadas.length,
          0,
          `"${projetoMalicioso}" não pode gerar NENHUM request`,
        );
        assertEquals(resultado.valor?.retornou, false);
        assertEquals(resultado.valor?.codigoSaida, 1);
      }
    },
  );

  await t.step(
    "ledger: pré-checagem ok=true em todas as linhas -> grava (endpoint de escrita, sem guard/read_only) e confere 72-78 (endpoint de leitura, sem guard)",
    async () => {
      const linhaOk2a = {
        migration: "20261172000000",
        funcao: "x",
        esperado: 1,
        achado: 1,
        ok: true,
      };
      const linhaOk2b = { item: "fn get_my_cpf", ok: true };
      const linhaLiveDataFalsa2b = {
        item: "loja existente com as 3 formas ligadas",
        ok: false,
      };
      const { chamadas, resultado } = await comFetchStubado(
        [
          { ok: true, corpo: JSON.stringify([linhaOk2a]) }, // 2a
          {
            ok: true,
            corpo: JSON.stringify([linhaOk2b, linhaLiveDataFalsa2b]),
          }, // 2b (a linha "ao vivo" é ignorada)
          { ok: true, status: 201, corpo: "[]" }, // INSERT do ledger
          {
            ok: true,
            corpo: JSON.stringify([
              { version: "20261172000000", name: "o_cpf_..." },
            ]),
          }, // verificação 72-78
        ],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "72-74",
              },
              () => main(),
            ),
          ),
      );
      const { saida } = resultado;
      assertEquals(chamadas.length, 4);

      // 1 e 2: pré-checagem — vão para o endpoint de LEITURA.
      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
      assertStringIncludes(chamadas[1].url, "/database/query/read-only");

      // 3: o INSERT — vai para o endpoint de ESCRITA, sem guard/read_only.
      assertStringIncludes(
        chamadas[2].url,
        `/v1/projects/${REF_LOJA}/database/query`,
      );
      assert(
        !chamadas[2].url.includes("read-only"),
        "o INSERT não pode ir para o endpoint de leitura",
      );
      const corpoGravacao = JSON.parse(String(chamadas[2].opts.body));
      assert(
        !String(corpoGravacao.query).includes("BEGIN READ ONLY"),
        "a gravação do ledger NÃO pode levar o guard read-only",
      );
      assertEquals(corpoGravacao.read_only, undefined);
      assertStringIncludes(
        corpoGravacao.query,
        "INSERT INTO supabase_migrations",
      );

      // 4: a verificação pós-gravação — endpoint de LEITURA, sem guard.
      assertStringIncludes(chamadas[3].url, "/database/query/read-only");
      const corpoVerificacao = JSON.parse(String(chamadas[3].opts.body));
      assert(!String(corpoVerificacao.query).includes("BEGIN READ ONLY"));
      assertStringIncludes(corpoVerificacao.query, "schema_migrations");

      assert(!saida.includes(TOKEN_FALSO), "o token vazou na saída do ledger");
      assertStringIncludes(saida, "20261172000000");
    },
  );

  await t.step(
    "ledger 75-78: cartão já ligado e prazos de devolução mudados (ok=false nas 2 linhas de dado ao vivo) -> GRAVA do mesmo jeito (achado #2, rodada 3)",
    async () => {
      // 1a com as DUAS linhas de dado ao vivo em ok=false (cenário real:
      // o dono já ligou o cartão no passo 6, e mudou os prazos de
      // devolução em Ajustes) — e outras linhas estruturais em ok=true.
      const linhasDeDadoAoVivoFalsas = [
        {
          checagem: "75 política padrão",
          valor: "14/60/90",
          esperado: "7/30/90",
          ok: false,
        },
        {
          checagem: "76 cartão nasce desligado",
          valor: "true/true/12",
          esperado: "false/false/1",
          ok: false,
        },
        {
          checagem: "77 contas de sistema",
          valor: "3",
          esperado: "3",
          ok: true,
        },
      ];
      const linhaOk1b = {
        migration: "20261175000000",
        funcao: "x",
        esperado: 1,
        achado: 1,
        ok: true,
      };
      const { chamadas, resultado } = await comFetchStubado(
        [
          { ok: true, corpo: JSON.stringify(linhasDeDadoAoVivoFalsas) }, // 1a
          { ok: true, corpo: JSON.stringify([linhaOk1b]) }, // 1b
          { ok: true, status: 201, corpo: "[]" }, // INSERT do ledger
          {
            ok: true,
            corpo: JSON.stringify([{ version: "20261175000000", name: "x" }]),
          }, // verificação
        ],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "75-78",
              },
              () => main(),
            ),
          ),
      );
      assertEquals(
        chamadas.length,
        4,
        `deveria ter chegado no INSERT — pré-checagem não podia abortar por dado ao vivo; saída: ${resultado.saida}`,
      );
      const corpoGravacao = JSON.parse(String(chamadas[2].opts.body));
      assertStringIncludes(
        corpoGravacao.query,
        "INSERT INTO supabase_migrations",
      );
    },
  );

  await t.step(
    "ledger 79-82: pré-checagem (6a, uma consulta só) toda ok=true -> grava (endpoint de escrita) e confere 72-82",
    async () => {
      const linhasOk6a = [
        {
          checagem: "79 admin_devolucao_liberar_vinculo_reverso existe",
          valor: "true",
          esperado: "true",
          ok: true,
        },
        {
          checagem: "82 zero pedidos com cpf no endereco",
          valor: "0",
          esperado: "0",
          ok: true,
        },
      ];
      const { chamadas, resultado } = await comFetchStubado(
        [
          { ok: true, corpo: JSON.stringify(linhasOk6a) }, // 6a (única consulta da faixa)
          { ok: true, status: 201, corpo: "[]" }, // INSERT do ledger
          {
            ok: true,
            corpo: JSON.stringify([
              { version: "20261179000000", name: "cancelar_devolucao_..." },
            ]),
          }, // verificação 72-82
        ],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "79-82",
              },
              () => main(),
            ),
          ),
      );
      const { saida } = resultado;
      // Só 3 chamadas — a faixa 79-82 tem UMA consulta de pré-checagem (6a),
      // não duas como 72-74 (2a+2b) e 75-78 (1a+1b).
      assertEquals(chamadas.length, 3);

      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
      const corpoPreCheck = JSON.parse(String(chamadas[0].opts.body));
      assertStringIncludes(
        corpoPreCheck.query,
        "82 zero pedidos com cpf no endereco",
        "a pré-checagem de 79-82 tem de rodar a 6a-conferir-79-a-82, não outra consulta",
      );

      assertStringIncludes(
        chamadas[1].url,
        `/v1/projects/${REF_LOJA}/database/query`,
      );
      assert(!chamadas[1].url.includes("read-only"));
      const corpoGravacao = JSON.parse(String(chamadas[1].opts.body));
      assertStringIncludes(
        corpoGravacao.query,
        "INSERT INTO supabase_migrations",
      );
      assertStringIncludes(corpoGravacao.query, "20261182000000");

      assertStringIncludes(chamadas[2].url, "/database/query/read-only");
      const corpoVerificacao = JSON.parse(String(chamadas[2].opts.body));
      assertStringIncludes(corpoVerificacao.query, "20261182999999");

      assert(!saida.includes(TOKEN_FALSO), "o token vazou na saída do ledger");
      assertStringIncludes(saida, "20261179000000");
    },
  );

  await t.step(
    "ledger 83: pré-checagem (7a, uma consulta só) toda ok=true -> grava (endpoint de escrita) e confere 72-83",
    async () => {
      const linhasOk7a = [
        {
          checagem: "83 crm__pedidos_nao_pagos existe",
          valor: "true",
          esperado: "true",
          ok: true,
        },
        {
          checagem: "83 crm_visao SAI de anon",
          valor: "false",
          esperado: "false",
          ok: true,
        },
      ];
      const { chamadas, resultado } = await comFetchStubado(
        [
          { ok: true, corpo: JSON.stringify(linhasOk7a) }, // 7a (única consulta da faixa)
          { ok: true, status: 201, corpo: "[]" }, // INSERT do ledger
          {
            ok: true,
            corpo: JSON.stringify([
              { version: "20261183000000", name: "o_crm_ve_todo_mundo" },
            ]),
          }, // verificação 72-83
        ],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "83",
              },
              () => main(),
            ),
          ),
      );
      const { saida } = resultado;
      // Só 3 chamadas — a faixa 83 tem UMA consulta de pré-checagem (7a).
      assertEquals(chamadas.length, 3);

      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
      const corpoPreCheck = JSON.parse(String(chamadas[0].opts.body));
      assertStringIncludes(
        corpoPreCheck.query,
        "83 crm_visao SAI de anon",
        "a pré-checagem de 83 tem de rodar a 7a-conferir-83, não outra consulta",
      );

      assertStringIncludes(
        chamadas[1].url,
        `/v1/projects/${REF_LOJA}/database/query`,
      );
      assert(!chamadas[1].url.includes("read-only"));
      const corpoGravacao = JSON.parse(String(chamadas[1].opts.body));
      assertStringIncludes(
        corpoGravacao.query,
        "INSERT INTO supabase_migrations",
      );
      assertStringIncludes(corpoGravacao.query, "20261183000000");

      assertStringIncludes(chamadas[2].url, "/database/query/read-only");
      const corpoVerificacao = JSON.parse(String(chamadas[2].opts.body));
      assertStringIncludes(corpoVerificacao.query, "20261183999999");

      assert(!saida.includes(TOKEN_FALSO), "o token vazou na saída do ledger");
      assertStringIncludes(saida, "20261183000000");
    },
  );

  await t.step(
    "ledger 83: alguma linha de 7a com ok=false -> ABORTA sem gravar (o INSERT nunca é chamado)",
    async () => {
      const linhasComFalha7a = [
        {
          checagem: "83 crm__pedidos_nao_pagos existe",
          valor: "true",
          esperado: "true",
          ok: true,
        },
        {
          checagem: "83 crm_visao SAI de anon",
          valor: "true",
          esperado: "false",
          ok: false,
        },
      ];
      const { chamadas, resultado } = await comFetchStubado(
        [{ ok: true, corpo: JSON.stringify(linhasComFalha7a) }],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "83",
              },
              () => comSaidaCapturada(() => main()),
            ),
          ),
      );
      assertEquals(resultado.valor?.retornou, false);
      assertEquals(resultado.valor?.codigoSaida, 1);
      // Só a pré-checagem (7a) rodou — o INSERT nunca é chamado.
      assertEquals(chamadas.length, 1);
      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
    },
  );

  await t.step(
    "ledger 79-82: alguma linha de 6a com ok=false -> ABORTA sem gravar (o INSERT nunca é chamado)",
    async () => {
      const linhasComFalha6a = [
        {
          checagem: "79 admin_devolucao_liberar_vinculo_reverso existe",
          valor: "true",
          esperado: "true",
          ok: true,
        },
        {
          checagem: "82 zero pedidos com cpf no endereco",
          valor: "3",
          esperado: "0",
          ok: false,
        },
      ];
      const { chamadas, resultado } = await comFetchStubado(
        [{ ok: true, corpo: JSON.stringify(linhasComFalha6a) }],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "79-82",
              },
              () => comSaidaCapturada(() => main()),
            ),
          ),
      );
      assertEquals(resultado.valor?.retornou, false);
      assertEquals(resultado.valor?.codigoSaida, 1);
      // Só a pré-checagem (6a) rodou — o INSERT nunca é chamado.
      assertEquals(chamadas.length, 1);
      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
    },
  );

  await t.step(
    "ledger: pré-checagem com ok=false (fora da exceção) -> ABORTA sem gravar (o INSERT nunca é chamado)",
    async () => {
      const linhaFalha = {
        migration: "20261172000000",
        funcao: "x",
        esperado: 1,
        achado: 0,
        ok: false,
      };
      const { chamadas, resultado } = await comFetchStubado(
        [{ ok: true, corpo: JSON.stringify([linhaFalha]) }],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "72-74",
              },
              () => comSaidaCapturada(() => main()),
            ),
          ),
      );
      assertEquals(resultado.valor?.retornou, false);
      assertEquals(resultado.valor?.codigoSaida, 1);
      // Só a PRIMEIRA consulta da pré-checagem (2a) rodou — nem a segunda
      // (2b), nem o INSERT.
      assertEquals(chamadas.length, 1);
      assertStringIncludes(chamadas[0].url, "/database/query/read-only");
    },
  );

  await t.step(
    "ledger: pré-checagem com 0 linhas -> ABORTA sem gravar",
    async () => {
      const { chamadas, resultado } = await comFetchStubado(
        [{ ok: true, corpo: "[]" }],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                LEDGER: "75-78",
              },
              () => comSaidaCapturada(() => main()),
            ),
          ),
      );
      assertEquals(resultado.valor?.retornou, false);
      assertEquals(resultado.valor?.codigoSaida, 1);
      assertEquals(chamadas.length, 1);
    },
  );

  await t.step("LEDGER fora de 72-74/75-78 é recusado", async () => {
    const { chamadas, resultado } = await comFetchStubado([], () =>
      comConsoleCapturado(() =>
        comEnv(
          {
            SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
            PROJETO: "loja",
            LEDGER: "99-99",
          },
          () => comSaidaCapturada(() => main()),
        ),
      ),
    );
    assertEquals(resultado.valor?.retornou, false);
    assertEquals(resultado.valor?.codigoSaida, 1);
    assertEquals(chamadas.length, 0);
  });

  await t.step("CONSULTA desconhecida é recusada", async () => {
    const { chamadas, resultado } = await comFetchStubado([], () =>
      comConsoleCapturado(() =>
        comEnv(
          {
            SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
            PROJETO: "loja",
            CONSULTA: "naoexiste",
          },
          () => comSaidaCapturada(() => main()),
        ),
      ),
    );
    assertEquals(resultado.valor?.retornou, false);
    assertEquals(resultado.valor?.codigoSaida, 1);
    assertEquals(chamadas.length, 0);
  });

  await t.step("sem SUPABASE_ACCESS_TOKEN é recusado", async () => {
    const { resultado } = await comFetchStubado([], () =>
      comConsoleCapturado(() =>
        comEnv(
          { PROJETO: "loja", CONSULTA: "0a-antes-base-e-nada-aplicado" },
          () => comSaidaCapturada(() => main()),
        ),
      ),
    );
    assertEquals(resultado.valor?.retornou, false);
    assertEquals(resultado.valor?.codigoSaida, 1);
  });

  await t.step("PROJETO ausente usa loja por padrão", async () => {
    const { chamadas } = await comFetchStubado(
      [{ ok: true, corpo: JSON.stringify([{ x: 1 }]) }],
      () =>
        comConsoleCapturado(() =>
          comEnv(
            {
              SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
              CONSULTA: "0a-antes-base-e-nada-aplicado",
            },
            () => main(),
          ),
        ),
    );
    assertStringIncludes(chamadas[0].url, `/v1/projects/${REF_LOJA}/`);
  });

  await t.step(
    "backups: GET, e imprime só hora/status/PITR/total",
    async () => {
      const { chamadas, resultado } = await comFetchStubado(
        [
          {
            ok: true,
            corpo: JSON.stringify({
              pitr_enabled: false,
              backups: [
                { status: "COMPLETED", inserted_at: "2026-09-25T03:00:00Z" },
              ],
            }),
          },
        ],
        () =>
          comConsoleCapturado(() =>
            comEnv(
              {
                SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
                PROJETO: "loja",
                CONSULTA: "backups",
              },
              () => main(),
            ),
          ),
      );
      const { saida } = resultado;
      assertEquals(chamadas.length, 1);
      assertStringIncludes(
        chamadas[0].url,
        `/v1/projects/${REF_LOJA}/database/backups`,
      );
      assertEquals(chamadas[0].opts?.method ?? "GET", "GET");
      assertStringIncludes(saida, "2026-09-25T03:00:00Z");
      assertStringIncludes(saida, "COMPLETED");
      assert(!saida.includes(TOKEN_FALSO), "o token vazou na saída de backups");
    },
  );

  await t.step("backups: sandbox resolve para o ref certo", async () => {
    const { chamadas } = await comFetchStubado(
      [
        {
          ok: true,
          corpo: JSON.stringify({ pitr_enabled: false, backups: [] }),
        },
      ],
      () =>
        comConsoleCapturado(() =>
          comEnv(
            {
              SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
              PROJETO: "sandbox",
              CONSULTA: "backups",
            },
            () => main(),
          ),
        ),
    );
    assertStringIncludes(chamadas[0].url, `/v1/projects/${REF_SANDBOX}/`);
  });
});

// ===========================================================================
// 9a / ledger 60-66 (06/10/2026) — a prova por OBJETO das migrations 20261160..
// 20261166 da CAF e o backfill do REGISTRO delas. A prova contra um Postgres
// real é tests/banco/lote-60-66-viva.cjs; aqui ficam o que se prova SEM banco:
// os md5 contra os arquivos, o rol fechado, a forma do ledger, a escrita única e
// as recusas.
// ===========================================================================
const CONSULTA_9A = "9a-conferir-60-a-66-aplicado";
const FUNCOES_DA_9A = [
  "buscar_por_codigo_barras",
  "get_admin_orders_cancelados_recentes",
  "get_admin_orders_paged",
  "get_product_recommendations",
  "limpar_cotacoes_fora_da_janela",
  "registrar_venda_presencial",
  "upsert_store_config",
];

async function migrationsDaArvore(): Promise<Record<string, string>> {
  const textos: Record<string, string> = {};
  for await (const e of Deno.readDir(MIGRATIONS_DIR)) {
    if (e.isFile && e.name.endsWith(".sql") && !e.name.startsWith("rollback"))
      textos[e.name] = await Deno.readTextFile(`${MIGRATIONS_DIR}/${e.name}`);
  }
  return textos;
}

/** O corpo da ÚLTIMA definição da função em TODAS as migrations da árvore (a
 * migration mais nova que a define), com o nome do arquivo. */
function corpoMaisNovo(
  textos: Record<string, string>,
  fn: string,
): { arquivo: string; corpo: string } {
  let achado: { arquivo: string; corpo: string } | null = null;
  for (const arquivo of Object.keys(textos).sort()) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado de constantes do próprio teste
    const re = new RegExp(
      `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fn}\\s*\\(`,
      "gi",
    );
    let r: RegExpExecArray | null;
    // eslint-disable-next-line security/detect-object-injection -- índice vindo de lista fixa do próprio teste
    while ((r = re.exec(textos[arquivo]))) {
      // eslint-disable-next-line security/detect-object-injection -- índice vindo de lista fixa do próprio teste
      const resto = textos[arquivo].slice(r.index);
      const abre = /\bAS\s+(\$[a-z_0-9]*\$)/i.exec(resto);
      assert(abre, `${fn}: não achei o corpo em ${arquivo}`);
      const ini = abre.index + abre[0].length;
      const fim = resto.indexOf(abre[1], ini);
      assert(fim > ini, `${fn}: sem fechamento do corpo em ${arquivo}`);
      achado = { arquivo, corpo: resto.slice(ini, fim) };
    }
  }
  assert(achado, `${fn}: nenhuma migration a define`);
  return achado;
}

Deno.test("9a — no menu, UM SELECT só leitura no formato item/esperado/vivo/ok, SEM ler o ledger (a forma do ledger é do rodarLedger)", async () => {
  const { contarStatements } = require(SCRIPT);
  const yaml = await Deno.readTextFile(WORKFLOW);
  // eslint-disable-next-line security/detect-unsafe-regex -- regex sobre texto de arquivo do próprio repositório
  const m = yaml.match(/consulta:[\s\S]*?options:\n((?:\s{6,}- .+\n?)+)/);
  assert(m, "não achei as options de `consulta`");
  const opcoes = m[1].split("\n").map((l) => l.replace(/^\s*-\s*/, "").trim());
  assert(opcoes.includes(CONSULTA_9A), "falta a opção 9a no workflow");
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  assertEquals(contarStatements(sql), 1);
  const limpo = sqlSemComentarios(sql);
  assert(/^\s*(WITH|SELECT)\b/i.test(limpo));
  assert(
    !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
      limpo.replace(/'(?:[^']|'')*'/g, "''"),
    ),
    "palavra de escrita fora de comentário/string",
  );
  assert(
    /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok/.test(
      limpo,
    ),
  );
  assert(/ORDER BY ok, item/.test(limpo));
  assert(
    !/schema_migrations|supabase_migrations/.test(limpo),
    "a 9a dá a MESMA resposta antes e depois do backfill: não olha o ledger",
  );
  assert(
    sqlSemComentarios(sql).includes("'controle:"),
    "sem controle de visibilidade",
  );
  assertStringIncludes(sql, "8e da CAF");
  assertStringIncludes(sql, "NÃO é evidência das migrations 62..64");
});

Deno.test("9a — todo md5 de corpo é o da migration MAIS NOVA da árvore que define a função (recalculado dos arquivos)", async (t) => {
  const { createHash } = require("node:crypto");
  const textos = await migrationsDaArvore();
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const bloco = sql.slice(
    sql.indexOf("final(fn, h) AS (VALUES"),
    sql.indexOf("), acls(fn, esperado)"),
  );
  const finais = new Map<string, string>(
    [...bloco.matchAll(/\('([a-z_0-9]+)', '([0-9a-f]{32})'\)/g)].map(
      (x) => [x[1], x[2]] as [string, string],
    ),
  );
  assertEquals([...finais.keys()].sort(), [...FUNCOES_DA_9A].sort());
  const dono: Record<string, string> = {};
  for (const [fn, h] of finais) {
    await t.step(fn, () => {
      const { arquivo, corpo } = corpoMaisNovo(textos, fn);
      // eslint-disable-next-line security/detect-object-injection -- índice vindo de lista fixa do próprio teste
      dono[fn] = arquivo.slice(0, 14);
      assertEquals(
        createHash("md5").update(corpo.replace(/\r/g, "")).digest("hex"),
        h,
        `${fn}: o corpo mais novo (${arquivo}) mudou — atualize a 9a NO MESMO PR`,
      );
    });
  }
  await t.step(
    "quem é o dono do corpo: 60..66 só para a que nenhuma migration posterior redefine (limpar_cotacoes_fora_da_janela); get_product_recommendations é da 20261399800000 (a faixa conta o estoque das variações ativas; antes, a 20261394100000, o teto de 50, e a 20261160, a coluna do código de barras); buscar_por_codigo_barras é da 20261393100000 (o balcão diz inativo para a variação desligada; antes, a 20261381, a guarda passa a exigir o admin atual, na hora); get_admin_orders_paged é da 20261399900000 (a busca de Pedidos acha o telefone colado com o +55; antes, a 20261387, a busca de pedido pelo número não vira busca de telefone), get_admin_orders_cancelados_recentes é da 20261380 (o aviso de cancelados antigos conta só pendência real), registrar_venda_presencial é da 20261280 e upsert_store_config é da 20261244 (a loja escolhe como entrega na cidade; antes, a 20261239, a identidade legal da loja)",
    () => {
      assertEquals(dono, {
        buscar_por_codigo_barras: "20261393100000",
        get_admin_orders_cancelados_recentes: "20261399980000",
        get_admin_orders_paged: "20261710000000",
        get_product_recommendations: "20261399800000",
        limpar_cotacoes_fora_da_janela: "20261166000000",
        registrar_venda_presencial: "20261280000000",
        upsert_store_config: "20261652000000",
      });
    },
  );
  await t.step(
    "nenhuma migration > 20261166 redefine as funções que a 9a trata como só de 60..66",
    () => {
      for (const fn of ["limpar_cotacoes_fora_da_janela"]) {
        for (const [arquivo, texto] of Object.entries(textos)) {
          if (arquivo.slice(0, 14) <= "20261166000000") continue;
          assert(
            // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado de constantes do próprio teste
            !new RegExp(
              `(CREATE\\s+(OR\\s+REPLACE\\s+)?FUNCTION|DROP\\s+FUNCTION(\\s+IF\\s+EXISTS)?)\\s+(public\\.)?${fn}\\b`,
              "i",
            ).test(texto),
            `${arquivo} redefine ${fn}: a 9a passa a provar a migration mais nova, não a 60..66`,
          );
        }
      }
    },
  );
});

/** O CABEÇALHO (do CREATE até o `AS $tag$`) da definição MAIS NOVA da função na
 * árvore, e o que dele se deriva no formato do item `atributos <fn>` da 9a. */
function atributosDoCabecalhoMaisNovo(
  textos: Record<string, string>,
  fn: string,
): { arquivo: string; derivado: string } {
  let achado: { arquivo: string; cab: string } | null = null;
  for (const arquivo of Object.keys(textos).sort()) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado de constantes do próprio teste
    const re = new RegExp(
      `CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fn}\\s*\\(`,
      "gi",
    );
    let r: RegExpExecArray | null;
    // eslint-disable-next-line security/detect-object-injection -- índice vindo de lista fixa do próprio teste
    while ((r = re.exec(textos[arquivo]))) {
      // eslint-disable-next-line security/detect-object-injection -- índice vindo de lista fixa do próprio teste
      const resto = textos[arquivo].slice(r.index);
      const abre = /\bAS\s+\$[a-z_0-9]*\$/i.exec(resto);
      assert(abre, `${fn}: não achei o corpo em ${arquivo}`);
      achado = { arquivo, cab: resto.slice(0, abre.index) };
    }
  }
  assert(achado, `${fn}: nenhuma migration a define`);
  const cab = achado.cab;
  // argumentos: o parêntese de abertura da função até o parêntese que o fecha
  const ini = cab.indexOf("(");
  let prof = 0;
  let fim = -1;
  for (let i = ini; i < cab.length; i++) {
    // eslint-disable-next-line security/detect-object-injection -- índice numérico de laço
    if (cab[i] === "(") prof++;
    // eslint-disable-next-line security/detect-object-injection -- índice numérico de laço
    else if (cab[i] === ")" && --prof === 0) {
      fim = i;
      break;
    }
  }
  assert(fim > ini, `${fn}: parêntese dos argumentos não fecha`);
  const dentro = cab.slice(ini + 1, fim);
  const args: string[] = [];
  let p = 0;
  let atual = "";
  for (const ch of dentro) {
    if (ch === "(") p++;
    if (ch === ")") p--;
    if (ch === "," && p === 0) {
      args.push(atual);
      atual = "";
    } else atual += ch;
  }
  if (atual.trim()) args.push(atual);
  const argumentos = args
    .map((a) =>
      a
        .replace(/\s+DEFAULT\s+[\s\S]*$/i, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .join(", ");
  const depois = cab.slice(fim + 1);
  const ret = /RETURNS\s+([\s\S]+?)\s+LANGUAGE/i.exec(depois);
  assert(ret, `${fn}: sem RETURNS ... LANGUAGE`);
  const retorno = ret[1]
    .replace(/public\./g, "")
    .replace(/\s+/g, " ")
    .trim();
  const lang = /LANGUAGE\s+([a-z_0-9]+)/i.exec(depois)?.[1].toLowerCase();
  assert(lang, `${fn}: sem LANGUAGE`);
  const secdef = /SECURITY\s+DEFINER/i.test(depois);
  const volatil = /\bSTABLE\b/i.test(depois)
    ? "s"
    : /\bIMMUTABLE\b/i.test(depois)
      ? "i"
      : "v";
  const estrito =
    /\bSTRICT\b/i.test(depois) ||
    /RETURNS\s+NULL\s+ON\s+NULL\s+INPUT/i.test(depois);
  const cfg = /SET\s+search_path\s*(?:=|TO)\s*([^\n]+)/i.exec(depois);
  const config = cfg
    ? `search_path=${cfg[1]
        .split(",")
        .map((x) => x.replace(/['"]/g, "").trim())
        .join(", ")}`
    : "(nenhum)";
  return {
    arquivo: achado.arquivo,
    derivado: `secdef=${secdef} config=${config} volatil=${volatil} strict=${estrito} dono=postgres args=${argumentos} retorno=${retorno} lang=${lang}`,
  };
}

Deno.test("9a — todo `atributos <fn>` pinado é o que o cabeçalho da migration MAIS NOVA da função diz (SECURITY, search_path, volatilidade, STRICT, argumentos, retorno); o dono é postgres medido só localmente", async (t) => {
  const textos = await migrationsDaArvore();
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const limpo = sqlSemComentarios(sql);
  const bloco = limpo.slice(
    limpo.indexOf("atributos_esperados(fn, esperado) AS (VALUES"),
    limpo.indexOf("), defaults_aceitos"),
  );
  const pinados = new Map<string, string>(
    [...bloco.matchAll(/\('([a-z_0-9]+)', '([^']+)'\)/g)].map(
      (x) => [x[1], x[2]] as [string, string],
    ),
  );
  assertEquals([...pinados.keys()].sort(), [...FUNCOES_DA_9A].sort());
  for (const [fn, esperado] of pinados) {
    await t.step(fn, () => {
      assert(
        esperado.includes(" dono=postgres "),
        `${fn}: o dono pinado é exatamente postgres (sem normalização)`,
      );
      const { arquivo, derivado } = atributosDoCabecalhoMaisNovo(textos, fn);
      assertEquals(
        esperado,
        derivado,
        `${fn}: o cabeçalho mais novo (${arquivo}) diz outra coisa — atualize a 9a NO MESMO PR`,
      );
    });
  }
  // o item compara pelo vivo com a MESMA expressão, por igualdade exata
  for (const trecho of [
    "'secdef=' || p.prosecdef::text",
    "array_to_string(p.proconfig, ';')",
    "p.provolatile::text",
    "p.proisstrict::text",
    "pg_get_userbyid(p.proowner)",
    "pg_get_function_identity_arguments(p.oid)",
    "pg_get_function_result(p.oid)",
    "SELECT l.lanname FROM pg_language l WHERE l.oid = p.prolang",
  ]) {
    assertStringIncludes(limpo, trecho);
  }
});

Deno.test("9a — A2/A5: restrição e FK leem adiável/adiada (e update/match na FK), índice lê nulls_not_distinct e collation/opclass, e o privilégio de coluna lê aclexplode(attacl) com o relacl sem SELECT para authenticated e PUBLIC", async () => {
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const limpo = sqlSemComentarios(sql);
  for (const trecho of [
    "k.condeferrable::text",
    "k.condeferred::text",
    "k.confupdtype::text",
    "k.confmatchtype::text",
    "i.indnullsnotdistinct::text",
    "unnest(i.indcollation::oid[], i.indclass::oid[])",
    "cn.nspname || '.' || co.collname",
    "ocn.nspname || '.' || oc.opcname",
    "aclexplode(a.attacl)",
    "aclexplode(c.relacl)",
    "tabela_authenticated=false tabela_public=false tabela_efetivo=false",
    "has_table_privilege('authenticated', 'public.produtos', 'SELECT')",
  ]) {
    assertStringIncludes(limpo, trecho);
  }
  assert(
    !limpo.includes("has_column_privilege"),
    "has_column_privilege aceita GRANT de tabela: não pode voltar",
  );
  for (const esp of [
    "adiavel=false adiada=false",
    "update=a match=s adiavel=false adiada=false",
    "nulls_not_distinct=false",
    "classes=pg_catalog.default/pg_catalog.text_ops",
    "classes=-/pg_catalog.timestamptz_ops",
  ]) {
    assertStringIncludes(limpo, esp);
  }
});

Deno.test("9a — cada item do rol fechado do código existe no .sql, e o rol é o que a consulta monta", async () => {
  const { ROL_DA_9A } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const limpo = sqlSemComentarios(sql);
  const final = [...limpo.matchAll(/\('([a-z_0-9]+)', '[0-9a-f]{32}'\)/g)].map(
    (m) => m[1],
  );
  assertEquals(final.length, 7);
  const prefixosDeLaco = [
    ...final.map((f) => `corpo final ${f}`),
    ...final.map((f) => `sobrecargas ${f}`),
    ...final.map((f) => `atributos ${f}`),
  ];
  const esperadoPorLaco = new Set([
    ...prefixosDeLaco,
    ...[
      "buscar_por_codigo_barras",
      "get_admin_orders_cancelados_recentes",
      "get_admin_orders_paged",
      "registrar_venda_presencial",
    ].map((f) => `acl ${f}`),
    ...[
      "produtos.codigo_barras",
      "product_variants.codigo_barras",
      "marketplace_orders.canal",
      "marketplace_orders.vendedor_id",
    ].map((c) => `coluna ${c}`),
    ...["vw_produtos_public", "vw_produtos_admin"].flatMap((v) => [
      `vista ${v} colunas`,
      `vista ${v} definicao`,
      `vista ${v} opcoes`,
    ]),
    ...[
      "produtos_codigo_barras_unico",
      "product_variants_codigo_barras_unico",
      "idx_marketplace_orders_presencial",
      "shipping_quotes_cache_created_at_idx",
    ].map((i) => `indice ${i}`),
    ...[
      "marketplace_orders_canal_check",
      "shipping_quotes_cache_chave_unica",
    ].map((r) => `restricao ${r}`),
  ]);
  for (const item of ROL_DA_9A) {
    if (esperadoPorLaco.has(item)) continue;
    assertStringIncludes(
      limpo,
      `'${item}'`,
      `o item do rol "${item}" não existe no .sql`,
    );
  }
  for (const item of esperadoPorLaco)
    assert(
      ROL_DA_9A.includes(item),
      `o .sql monta "${item}" e o rol do código não o tem`,
    );
  assertEquals(
    new Set(ROL_DA_9A).size,
    ROL_DA_9A.length,
    "rol com item repetido",
  );
  assertEquals(ROL_DA_9A.length, 47);
});

Deno.test("9a — CHECK, defaults e vistas por IGUALDADE EXATA contra lista fechada / md5 (sem parser de prefixo, sem coleta de literais)", async () => {
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const limpo = sqlSemComentarios(sql);
  // o que foi trocado: nenhuma extração por regex do texto do CHECK nem do default
  for (const proibido of [
    "regexp_matches(pg_get_constraintdef",
    "regexp_match(pg_get_expr",
    "nega=",
    "trim_scale",
  ]) {
    assert(
      !limpo.includes(proibido),
      `não pode voltar o parser de prefixo/coleta de literais: ${proibido}`,
    );
  }
  // CHECK: lista fechada de formas, só a medida
  const formas = [
    ...limpo.matchAll(
      /formas_check\(forma, canonico\) AS \(VALUES\s*([\s\S]*?)\), restricoes_vivas/g,
    ),
  ];
  assertEquals(formas.length, 1);
  assertEquals(
    formas[0][1].trim().split("\n").length,
    1,
    "uma única forma fechada",
  );
  assertStringIncludes(
    formas[0][1],
    "CHECK ((canal = ANY (ARRAY[''online''::text, ''presencial''::text])))",
  );
  // defaults: lista fechada, comparação por igualdade do pg_get_expr
  assertStringIncludes(limpo, "k.expr = pg_get_expr(d.adbin, d.adrelid)");
  // vistas: md5 da definição (pg_get_viewdef normalizado) pinado por vista
  assertStringIncludes(
    limpo,
    "md5(regexp_replace(regexp_replace(pg_get_viewdef(c.oid, true)",
  );
  assertStringIncludes(limpo, "'3cdde92a1bc457879a210c59e023be20'");
  assertStringIncludes(limpo, "'2912f1cb227cd8fac3c2d2c09c06e945'");
  assertStringIncludes(
    limpo,
    "CASE v.definicao WHEN '637c65c90689152790ec34b992f7bd0c'\n" +
      "                  THEN '2912f1cb227cd8fac3c2d2c09c06e945' ELSE v.definicao END",
  );
});

Deno.test("9a — a lista de colunas das vistas é a do SELECT da migration 20261160 (e nenhuma outra migration as recria)", async () => {
  const textos = await migrationsDaArvore();
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${CONSULTA_9A}.sql`);
  const m60 =
    textos["20261160000000_o_codigo_de_barras_e_o_canal_nascem_no_banco.sql"];
  for (const vista of ["vw_produtos_public", "vw_produtos_admin"]) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado de constantes do próprio teste
    const re = new RegExp(
      `CREATE OR REPLACE VIEW public\\.${vista} AS\\s+SELECT([\\s\\S]*?)FROM public\\.produtos`,
    );
    const colunas = m60
      .match(re)![1]
      .split(",")
      .map((c) => c.trim())
      .join(",");
    assertStringIncludes(
      sql,
      `'${colunas}'`,
      `${vista}: colunas diferentes da 60`,
    );
    for (const [arq, texto] of Object.entries(textos)) {
      if (
        arq ===
          "20261360000000_ex_admin_perde_o_acesso_na_hora_nas_demais_tabelas.sql" &&
        vista === "vw_produtos_admin"
      ) {
        // A 1360 muda SOMENTE a porta: a lista conferida pela 9a continua identica a da 60.
        const recriada = texto.match(re);
        assert(recriada, "1360: projecao da view ausente");
        assertEquals(
          recriada[1]
            .split(",")
            .map((c) => c.trim())
            .join(","),
          colunas,
        );
        assertStringIncludes(
          texto,
          "WHERE public.rls_admin_atual()\n  WITH CASCADED CHECK OPTION;",
        );
      } else if (arq.slice(0, 14) > "20261160000000")
        assert(
          // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado de constantes do próprio teste
          !new RegExp(
            `(CREATE|REPLACE)[A-Z ]*VIEW\\s+(public\\.)?${vista}\\b`,
            "i",
          ).test(texto),
          `${arq} recria ${vista}: a 9a confere a lista de colunas da 60`,
        );
    }
  }
});

Deno.test("ledger-60-66.sql — as 7 versões 20261160..20261166 com os nomes dos arquivos; UM INSERT guardado (150 e 167 presentes, nenhuma da faixa); hash pinado", async () => {
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/ledger-60-66.sql`);
  const {
    contarStatements,
    conferirHashDoLedger,
    SHA256_DO_LEDGER,
    versoesDoInsert,
  } = require(SCRIPT);
  const noDisco: Array<{ version: string; name: string }> = [];
  for await (const e of Deno.readDir(MIGRATIONS_DIR)) {
    const m = e.name.match(/^(2026116[0-6]000000)_([a-z0-9_-]+)\.sql$/);
    if (e.isFile && m) noDisco.push({ version: m[1], name: m[2] });
  }
  noDisco.sort((a, b) => a.version.localeCompare(b.version));
  assertEquals(noDisco.length, 7);
  assertEquals(versoesDoInsert(sql), noDisco);
  assertEquals(contarStatements(sql), 1);
  const limpo = sqlSemComentarios(sql);
  assertStringIncludes(limpo, "ON CONFLICT (version) DO NOTHING;");
  assert(
    /^\s*INSERT INTO supabase_migrations\.schema_migrations \(version, name\)\s+SELECT/.test(
      limpo,
    ),
  );
  assertStringIncludes(limpo, "WHERE version = '20261150000000')");
  assertStringIncludes(limpo, "WHERE version = '20261167000000')");
  assertStringIncludes(
    limpo,
    "AND NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations",
  );
  assertStringIncludes(
    limpo,
    "version >= '20261160000000' AND version < '20261167000000'",
  );
  conferirHashDoLedger("60-66", sql);
  assert(SHA256_DO_LEDGER["60-66"]);
  for (const editado of [
    sql.replace("AND NOT EXISTS", "AND EXISTS"),
    sql.replace("20261166000000", "20261201000000"),
  ]) {
    let lancou = false;
    try {
      conferirHashDoLedger("60-66", editado);
    } catch {
      lancou = true;
    }
    assert(lancou, "o hash pinado recusa o arquivo editado");
  }
});

// --------------------------- o rol fechado --------------------------------
function linhasDe(rol: string[], mudar: (l: any, i: number) => any = (l) => l) {
  return rol.map((item, i) =>
    mudar({ item, esperado: "x", vivo: "x", ok: true }, i),
  );
}

Deno.test("rol fechado — só a resposta EXATA autoriza gravar (parcial, duplicado, extra, ok string, sem ok, formato estranho NÃO autorizam)", async (t) => {
  const { conferirRolFechado, ROL_DA_9A, ROL_DA_8E } = require(SCRIPT);
  const chamar = (linhas: unknown, rol = ROL_DA_9A) =>
    conferirRolFechado({
      faixa: "60-66",
      nomeConsulta: CONSULTA_9A,
      linhas,
      rol,
    });
  await t.step("a resposta exata, toda ok=true, passa (as duas faixas)", () => {
    chamar(linhasDe(ROL_DA_9A));
    conferirRolFechado({
      faixa: "92-202",
      nomeConsulta: "8e",
      linhas: linhasDe(ROL_DA_8E),
      rol: ROL_DA_8E,
    });
  });
  const casos: Array<[string, unknown, string]> = [
    [
      "parcial: faltam itens, os presentes são ok=true",
      linhasDe(ROL_DA_9A).slice(0, -3),
      "faltam 3",
    ],
    [
      "item duplicado",
      [...linhasDe(ROL_DA_9A), linhasDe(ROL_DA_9A)[0]],
      "repetidos",
    ],
    [
      "item desconhecido a mais",
      [
        ...linhasDe(ROL_DA_9A),
        { item: "intruso", esperado: "x", vivo: "x", ok: true },
      ],
      "desconhecidos: intruso",
    ],
    [
      "item trocado por outro (mesmo tamanho)",
      linhasDe(ROL_DA_9A, (l, i) => (i === 0 ? { ...l, item: "intruso" } : l)),
      "desconhecidos",
    ],
    [
      "ok em string",
      linhasDe(ROL_DA_9A, (l, i) => (i === 5 ? { ...l, ok: "true" } : l)),
      'ok="true"',
    ],
    [
      "ok null",
      linhasDe(ROL_DA_9A, (l, i) => (i === 5 ? { ...l, ok: null } : l)),
      "ok=null",
    ],
    [
      "ok false",
      linhasDe(ROL_DA_9A, (l, i) => (i === 5 ? { ...l, ok: false } : l)),
      "ok=false",
    ],
    [
      "linha sem a coluna ok",
      linhasDe(ROL_DA_9A, (l, i) => {
        return i === 5
          ? Object.fromEntries(Object.entries(l).filter(([k]) => k !== "ok"))
          : l;
      }),
      "colunas item/esperado/vivo/ok",
    ],
    [
      "linha com coluna a mais",
      linhasDe(ROL_DA_9A, (l, i) => (i === 5 ? { ...l, extra: 1 } : l)),
      "colunas item/esperado/vivo/ok",
    ],
    [
      "linha que não é objeto",
      [...linhasDe(ROL_DA_9A).slice(1), "texto"],
      "colunas item/esperado/vivo/ok",
    ],
    ["zero linhas", [], "0 linhas"],
    ["não é array", { item: "x" }, "0 linhas"],
  ];
  for (const [nome, linhas, trecho] of casos) {
    await t.step(nome, () => {
      let msg = "";
      try {
        chamar(linhas);
      } catch (e) {
        msg = String(e.message);
      }
      assertStringIncludes(msg, "pré-checagem do ledger 60-66 falhou");
      assertStringIncludes(msg, trecho);
    });
  }
  await t.step(
    "nenhum rótulo da 9a nem da 8e está na lista de ignorados (que de resto nem é consultada nas faixas de rol fechado)",
    () => {
      const { IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER } = require(SCRIPT);
      for (const item of [...ROL_DA_9A, ...ROL_DA_8E])
        assert(!IGNORAR_NA_PRE_CHECAGEM_DO_LEDGER.has(item), item);
    },
  );
});

Deno.test("rol fechado — via conferirAntesDeGravar: resposta que o extrairLinhas não reconhece (não-JSON, não-array) PARA; as faixas 72-74 e 79-82 seguem com o critério antigo", async () => {
  const { conferirAntesDeGravar, ROL_DA_9A } = require(SCRIPT);
  for (const corpo of ["isto não é json", '{"item":"x"}', "null"]) {
    const { chamadas, resultado } = await comFetchStubado(
      [{ ok: true, corpo }],
      async () => {
        try {
          await conferirAntesDeGravar({
            ref: REF_LOJA,
            token: TOKEN_FALSO,
            faixa: "60-66",
          });
          return "autorizou";
        } catch (e) {
          return String(e.message);
        }
      },
    );
    assertEquals(chamadas.length, 1);
    assert(resultado !== "autorizou", `autorizou gravar com o corpo ${corpo}`);
  }
  // controle: a faixa 79-82 NÃO ganhou rol fechado — uma resposta parcial ok=true ainda passa nela.
  const parcial = JSON.stringify([
    { checagem: "x", valor: "1", esperado: "1", ok: true },
  ]);
  const { resultado } = await comFetchStubado(
    [{ ok: true, corpo: parcial }],
    async () => {
      await conferirAntesDeGravar({
        ref: REF_LOJA,
        token: TOKEN_FALSO,
        faixa: "79-82",
      });
      return "passou";
    },
  );
  assertEquals(resultado, "passou");
  assert(ROL_DA_9A.length > 1);
});

// ---------------------- a forma do ledger (classificação) -------------------
const ESPERADAS_60_66 = [
  ["20261160000000", "o_codigo_de_barras_e_o_canal_nascem_no_banco"],
  ["20261161000000", "o_balcao_acha_o_produto_pelo_codigo"],
  ["20261162000000", "a_venda_no_balcao_nasce_inteira"],
  ["20261163000000", "a_lista_de_pedidos_filtra_por_canal"],
  ["20261164000000", "a_varredura_de_cancelados_enxerga_o_cancelamento"],
  ["20261165000000", "a_loja_nasce_com_frete_gratis_desligado"],
  ["20261166000000", "o_cache_de_cotacao_nao_guarda_repeticao"],
].map(([version, name]) => ({ version, name }));
const GUARDAS = [
  {
    version: "20261150000000",
    name: "a_loja_declara_a_sua_configuracao_publica",
  },
  {
    version: "20261167000000",
    name: "sobre_a_loja_ganha_endereco_e_descricao",
  },
];
const LEDGER_LACUNA = [GUARDAS[0], GUARDAS[1]];
const LEDGER_COMPLETO = [GUARDAS[0], ...ESPERADAS_60_66, GUARDAS[1]];

Deno.test("classificarLedgerDa60a66 — lacuna, já registrado, parcial, nome trocado, versão a mais e forma inesperada", () => {
  const { classificarLedgerDa60a66 } = require(SCRIPT);
  const c = (l: unknown) => classificarLedgerDa60a66(l, ESPERADAS_60_66);
  assertEquals(c(LEDGER_LACUNA).estado, "LACUNA");
  const completo = c(LEDGER_COMPLETO);
  assertEquals(completo.estado, "JA_REGISTRADO");
  assertEquals(completo.guardasPresentes, true);
  assertEquals(c(LEDGER_COMPLETO.slice(0, -1)).guardasPresentes, false);
  assertEquals(
    c([GUARDAS[0], ...ESPERADAS_60_66.slice(0, 6), GUARDAS[1]]).estado,
    "PARCIAL",
  );
  assertEquals(
    c(LEDGER_COMPLETO.map((l, i) => (i === 3 ? { ...l, name: "outro" } : l)))
      .estado,
    "PARCIAL",
  );
  assertEquals(
    c([...LEDGER_COMPLETO, { version: "20261164500000", name: "x" }]).estado,
    "PARCIAL",
  );
  assertEquals(c([GUARDAS[1]]).estado, "FORMA_INESPERADA"); // 150 ausente
  assertEquals(c([GUARDAS[0]]).estado, "FORMA_INESPERADA"); // 167 ausente
  assertEquals(c([]).estado, "FORMA_INESPERADA");
  assertEquals(c("lixo").estado, "FORMA_INESPERADA");
});

// ----------------- o main() contra uma API falsa que lê, escreve e relê -----
type LinhaLedger = { version: string; name: string };
type Cenario60a66 = {
  projeto?: string;
  faixa?: string;
  segredos?: Record<string, string>;
  ledger?: LinhaLedger[];
  ledgerDepois?: LinhaLedger[];
  corpo9a?: () => string;
  /** status HTTP da leitura da 9a (default 201) */
  status9a?: number;
  /** a escrita: resposta HTTP, ou erro de rede/timeout */
  escrita?: { status: number; corpo: string } | { lancar: Error };
  /** a leitura de reconciliação (depois de a escrita falhar) */
  leituraDeReconciliacao?:
    | { status: number; corpo: string }
    | { lancar: Error };
};

const corpo9aOk = () =>
  JSON.stringify(
    require(SCRIPT).ROL_DA_9A.map((item: string) => ({
      item,
      esperado: "x",
      vivo: "x",
      ok: true,
    })),
  );

async function rodarCaf(c: Cenario60a66) {
  const { main } = require(SCRIPT);
  const chamadas: Array<{
    url: string;
    query: string;
    escrita: boolean;
    auth: string;
  }> = [];
  let escreveu = false;
  let leiturasDoLedgerDepoisDaEscrita = 0;
  const original = globalThis.fetch;
  // @ts-ignore -- stub
  globalThis.fetch = async (url: string, opts: RequestInit = {}) => {
    const query = JSON.parse(String(opts.body)).query as string;
    const escrita = !url.endsWith("/read-only");
    chamadas.push({
      url,
      query,
      escrita,
      auth: String((opts.headers as any)?.Authorization),
    });
    const resp = (status: number, corpo: string) => ({
      ok: status < 300,
      status,
      text: async () => corpo,
    });
    if (escrita) {
      escreveu = true;
      const e = c.escrita ?? { status: 201, corpo: "[]" };
      if ("lancar" in e) throw e.lancar;
      return resp(e.status, e.corpo);
    }
    if (query.includes("corpo final"))
      return resp(c.status9a ?? 201, (c.corpo9a ?? corpo9aOk)());
    if (query.includes("schema_migrations")) {
      if (escreveu) {
        leiturasDoLedgerDepoisDaEscrita++;
        const rec = c.leituraDeReconciliacao;
        const falhou =
          c.escrita &&
          ("lancar" in c.escrita ||
            c.escrita.status >= 400 ||
            c.escrita.corpo !== "[]");
        if (falhou && rec) {
          if ("lancar" in rec) throw rec.lancar;
          return resp(rec.status, rec.corpo);
        }
      }
      const linhas = escreveu
        ? (c.ledgerDepois ?? c.ledger ?? LEDGER_COMPLETO)
        : (c.ledger ?? LEDGER_LACUNA);
      return resp(201, JSON.stringify(linhas));
    }
    throw new Error(`consulta inesperada no stub: ${query.slice(0, 60)}`);
  };
  const env: Record<string, string> = {
    PROJETO: c.projeto ?? "ikcous-publicada",
    LEDGER: c.faixa ?? "60-66",
    ...(c.segredos ?? { SUPABASE_ACCESS_TOKEN_IKCOUS: "tk-caf" }),
  };
  const todas = [
    "SUPABASE_ACCESS_TOKEN",
    "SUPABASE_ACCESS_TOKEN_IKCOUS",
    "SUPABASE_ACCESS_TOKEN_SAVY",
    "PROJETO",
    "CONSULTA",
    "LEDGER",
  ];
  const anteriores = todas.map((k) => [k, Deno.env.get(k)] as const);
  for (const k of todas) Deno.env.delete(k);
  for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
  try {
    const r = await comConsoleCapturado(() => comSaidaCapturada(() => main()));
    const codigo = r.valor?.retornou ? 0 : (r.valor?.codigoSaida ?? -1);
    return {
      codigo,
      saida: r.saida,
      chamadas,
      escritas: chamadas.filter((x) => x.escrita),
      leiturasDoLedgerDepois: leiturasDoLedgerDepoisDaEscrita,
    };
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of anteriores) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
}

Deno.test("ledger 60-66 na CAF — lacuna + 9a exata ok: UMA escrita (o INSERT pinado), na ordem leitura prévia → 9a → escrita → releitura; o segredo é o da CAF", async () => {
  const ins = await Deno.readTextFile(`${CONSULTAS_DIR}/ledger-60-66.sql`);
  const r = await rodarCaf({});
  assertEquals(r.codigo, 0, r.saida);
  assertEquals(r.escritas.length, 1);
  assertEquals(r.escritas[0].query, ins);
  assertStringIncludes(
    r.escritas[0].url,
    `/v1/projects/${REF_LOJA}/database/query`,
  );
  assert(!r.escritas[0].url.includes("read-only"));
  for (const c of r.chamadas) assertEquals(c.auth, "Bearer tk-caf");
  const ordem = r.chamadas.map((c) =>
    c.escrita ? "escrita" : c.query.includes("corpo final") ? "9a" : "ledger",
  );
  assertEquals(ordem, ["ledger", "9a", "escrita", "ledger"]);
  const posLeitura = r.chamadas[3].query;
  assertStringIncludes(
    posLeitura,
    "BETWEEN '20261150000000' AND '20261167999999'",
  );
  assert(
    !posLeitura.includes("20261172000000"),
    "a leitura da 60-66 não pode começar em 20261172",
  );
  assertStringIncludes(r.saida, "Leitura pós-gravação OK");
  assert(!r.saida.includes("tk-caf"));
});

Deno.test("ledger 60-66 — a leitura PÓS-gravação CONFERE: 6 de 7, nome trocado, versão extra, ou 150/167 sumidos → falha com mensagem explícita", async () => {
  const casos: Array<[string, LinhaLedger[], string]> = [
    [
      "6 de 7",
      [GUARDAS[0], ...ESPERADAS_60_66.slice(0, 6), GUARDAS[1]],
      "PARCIAL",
    ],
    [
      "nome trocado",
      LEDGER_COMPLETO.map((l, i) => (i === 4 ? { ...l, name: "trocado" } : l)),
      "nome divergente",
    ],
    [
      "versão extra",
      [...LEDGER_COMPLETO, { version: "20261163500000", name: "extra" }],
      "versão a mais na faixa",
    ],
    [
      "a 20261167 sumiu",
      LEDGER_COMPLETO.filter((l) => l.version !== "20261167000000"),
      "ausentes",
    ],
    ["nenhuma gravada (a guarda barrou)", LEDGER_LACUNA, "LACUNA"],
  ];
  for (const [nome, depois, trecho] of casos) {
    const r = await rodarCaf({ ledgerDepois: depois });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertStringIncludes(
      r.saida,
      "leitura pós-gravação do ledger 60-66 NÃO bate",
      nome,
    );
    assertStringIncludes(r.saida, trecho, nome);
    assertEquals(r.escritas.length, 1, nome);
  }
});

Deno.test("ledger 60-66 — JÁ REGISTRADO (as 7, nomes certos) é estado EXPLÍCITO: saída 0, mensagem própria, ZERO escritas e nem a 9a roda", async () => {
  const r = await rodarCaf({ ledger: LEDGER_COMPLETO });
  assertEquals(r.codigo, 0, r.saida);
  assertStringIncludes(r.saida, "ledger 60-66 já registrado: nada a gravar");
  assertEquals(r.escritas.length, 0);
  assertEquals(r.chamadas.length, 1, "só a leitura prévia do ledger");
  assert(!r.saida.includes("pré-checagem"), "não é prova negativa");
});

Deno.test("ledger 60-66 — qualquer OUTRA forma PARA (saída 1) sem escrever: parcial, nome trocado, versão extra, 150 ausente, 167 ausente", async () => {
  const casos: Array<[string, LinhaLedger[]]> = [
    [
      "parcial 3 de 7",
      [GUARDAS[0], ...ESPERADAS_60_66.slice(0, 3), GUARDAS[1]],
    ],
    [
      "7 com nome trocado",
      LEDGER_COMPLETO.map((l, i) => (i === 2 ? { ...l, name: "trocado" } : l)),
    ],
    [
      "7 mais uma extra",
      [...LEDGER_COMPLETO, { version: "20261165500000", name: "x" }],
    ],
    ["lacuna sem a 150", [GUARDAS[1]]],
    ["lacuna sem a 167", [GUARDAS[0]]],
    // as 7 sem as âncoras 150/167: NÃO é "já registrado" (A4)
    ["7 sem as âncoras 150 e 167", [...ESPERADAS_60_66]],
    ["7 sem a 150", [...ESPERADAS_60_66, GUARDAS[1]]],
    ["7 sem a 167", [GUARDAS[0], ...ESPERADAS_60_66]],
  ];
  for (const [nome, ledger] of casos) {
    const r = await rodarCaf({ ledger });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertEquals(r.escritas.length, 0, nome);
    assertStringIncludes(r.saida, "forma inesperada", nome);
    assert(
      !r.chamadas.some((c) => c.query.includes("corpo final")),
      `${nome}: nem chegou à 9a`,
    );
  }
});

// O FORMATO de TODAS as linhas da leitura do ledger é exigido ANTES de classificar:
// as âncoras 150/167 mais uma linha inválida NÃO podem virar LACUNA e autorizar a escrita.
const LINHAS_FORA_DO_FORMATO: Array<[string, unknown]> = [
  ["version null", { version: null, name: "x" }],
  ["version número", { version: 20261160000000, name: "x" }],
  ["version malformada (7 dígitos)", { version: "2026116", name: "x" }],
  ["version com 15 dígitos", { version: "202611600000000", name: "x" }],
  ["linha sem name", { version: "20261160000000" }],
  ["name vazio", { version: "20261160000000", name: "" }],
  ["name número", { version: "20261160000000", name: 7 }],
  ["coluna a mais", { version: "20261160000000", name: "x", extra: 1 }],
  ["linha null", null],
  ["linha string", "20261160000000"],
];

Deno.test("classificarLedgerDa60a66 — QUALQUER linha fora do formato é FORMA_INESPERADA, mesmo com as âncoras 150/167 presentes (nunca LACUNA)", () => {
  const { classificarLedgerDa60a66 } = require(SCRIPT);
  for (const [nome, ruim] of LINHAS_FORA_DO_FORMATO) {
    const c = classificarLedgerDa60a66(
      [...LEDGER_LACUNA, ruim],
      ESPERADAS_60_66,
    );
    assertEquals(c.estado, "FORMA_INESPERADA", nome);
    assertStringIncludes(c.detalhe, "fora do formato", nome);
    // e no meio das 7 (uma linha inválida junto das válidas não é "ignorada")
    const noMeio = classificarLedgerDa60a66(
      [GUARDAS[0], ruim, ...ESPERADAS_60_66, GUARDAS[1]],
      ESPERADAS_60_66,
    );
    assertEquals(noMeio.estado, "FORMA_INESPERADA", `${nome} (no meio)`);
  }
});

Deno.test("ledger 60-66 — linha inválida na leitura PRÉVIA (junto das âncoras 150/167): saída 1, ZERO escritas, nem chega à 9a", async () => {
  for (const [nome, ruim] of LINHAS_FORA_DO_FORMATO) {
    const r = await rodarCaf({
      ledger: [...LEDGER_LACUNA, ruim] as unknown as LinhaLedger[],
    });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertEquals(r.escritas.length, 0, `${nome}: ZERO escritas`);
    assertStringIncludes(r.saida, "fora do formato", nome);
    assert(
      !r.chamadas.some((c) => c.query.includes("corpo final")),
      `${nome}: nem chegou à 9a`,
    );
  }
});

Deno.test("ledger 60-66 — linha inválida na leitura PÓS-gravação (mesmo com as 7 + âncoras corretas): falha, a escrita foi UMA e não se repete", async () => {
  for (const [nome, ruim] of LINHAS_FORA_DO_FORMATO) {
    const r = await rodarCaf({
      ledgerDepois: [...LEDGER_COMPLETO, ruim] as unknown as LinhaLedger[],
    });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertEquals(r.escritas.length, 1, `${nome}: exatamente UMA escrita`);
    assertStringIncludes(
      r.saida,
      "leitura pós-gravação do ledger 60-66 NÃO bate",
      nome,
    );
    assertStringIncludes(r.saida, "fora do formato", nome);
  }
});

Deno.test("ledger 60-66 — a RECONCILIAÇÃO depois de escrita falha também exige o formato: linha inválida não vira 'NÃO REGISTRADO'", async () => {
  const r = await rodarCaf({
    escrita: { lancar: new TypeError("fetch failed") },
    leituraDeReconciliacao: {
      status: 201,
      corpo: JSON.stringify([...LEDGER_LACUNA, { version: null, name: "x" }]),
    },
  });
  assertEquals(r.codigo, 1, r.saida);
  assertEquals(r.escritas.length, 1);
  assertStringIncludes(r.saida, "ESTADO DESCONHECIDO");
  assert(!r.saida.includes("NÃO REGISTRADO"), r.saida);
  assertStringIncludes(r.saida, "fora do formato");
});

Deno.test("ledger 60-66 — a 9a com qualquer problema PARA antes de gravar: parcial, duplicada, desconhecida, ok string, sem ok, 0 linhas, formato desconhecido, 401, 403, 5xx e timeout", async () => {
  const { ROL_DA_9A } = require(SCRIPT);
  const ok = (rol: string[]) =>
    rol.map((item) => ({ item, esperado: "x", vivo: "x", ok: true }));
  const corpos: Array<[string, () => string]> = [
    ["parcial", () => JSON.stringify(ok(ROL_DA_9A.slice(0, 20)))],
    ["duplicada", () => JSON.stringify([...ok(ROL_DA_9A), ok(ROL_DA_9A)[0]])],
    [
      "desconhecida",
      () =>
        JSON.stringify([
          ...ok(ROL_DA_9A),
          { item: "x", esperado: "x", vivo: "x", ok: true },
        ]),
    ],
    [
      "ok string",
      () =>
        JSON.stringify(
          ok(ROL_DA_9A).map((l, i) => (i === 3 ? { ...l, ok: "true" } : l)),
        ),
    ],
    [
      "sem a coluna ok",
      () =>
        JSON.stringify(
          ok(ROL_DA_9A).map((l, i) => {
            return i === 3
              ? Object.fromEntries(
                  Object.entries(l).filter(([k]) => k !== "ok"),
                )
              : l;
          }),
        ),
    ],
    ["0 linhas", () => "[]"],
    ["formato desconhecido", () => "<html>"],
    [
      "timeout da leitura",
      () => {
        throw Object.assign(
          new Error("The operation was aborted due to timeout"),
          { name: "TimeoutError" },
        );
      },
    ],
  ];
  for (const [nome, corpo9a] of corpos) {
    const r = await rodarCaf({ corpo9a });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertEquals(r.escritas.length, 0, `${nome}: ZERO escritas`);
  }
  for (const status9a of [401, 403, 500]) {
    const r = await rodarCaf({ status9a, corpo9a: () => '{"message":"x"}' });
    assertEquals(r.codigo, 1, `HTTP ${status9a}: ${r.saida}`);
    assertEquals(r.escritas.length, 0, `HTTP ${status9a}: ZERO escritas`);
    if (status9a !== 500) assertStringIncludes(r.saida, "bloqueio concreto");
  }
});

Deno.test("ledger 60-66 — 401/403 na pré-checagem ou na escrita PARA com o bloqueio concreto; na escrita NÃO é estado desconhecido e não há releitura", async () => {
  // 401/403 na LEITURA (a prévia)
  for (const status of [401, 403]) {
    const original = globalThis.fetch;
    const { main } = require(SCRIPT);
    let n = 0;
    // @ts-ignore -- stub
    globalThis.fetch = async () => {
      n++;
      return { ok: false, status, text: async () => '{"message":"forbidden"}' };
    };
    try {
      const antes = ["SUPABASE_ACCESS_TOKEN_IKCOUS", "PROJETO", "LEDGER"].map(
        (k) => [k, Deno.env.get(k)] as const,
      );
      Deno.env.set("SUPABASE_ACCESS_TOKEN_IKCOUS", "tk-caf");
      Deno.env.set("PROJETO", "ikcous-publicada");
      Deno.env.set("LEDGER", "60-66");
      const r = await comConsoleCapturado(() =>
        comSaidaCapturada(() => main()),
      );
      for (const [k, v] of antes) {
        if (v === undefined) Deno.env.delete(k);
        else Deno.env.set(k, v);
      }
      assertEquals(r.valor?.codigoSaida, 1);
      assertStringIncludes(r.saida, "bloqueio concreto");
      assertStringIncludes(r.saida, `HTTP ${status}`);
      assertEquals(n, 1, "uma requisição só");
    } finally {
      globalThis.fetch = original;
    }
  }
  // 401/403 na ESCRITA
  for (const status of [401, 403]) {
    const r = await rodarCaf({
      escrita: { status, corpo: '{"message":"forbidden"}' },
    });
    assertEquals(r.codigo, 1, r.saida);
    assertStringIncludes(r.saida, "bloqueio concreto");
    assertStringIncludes(r.saida, `HTTP ${status}`);
    assert(!r.saida.includes("ESTADO DESCONHECIDO"));
    assertEquals(r.escritas.length, 1);
    assertEquals(r.leiturasDoLedgerDepois, 0, "sem releitura de reconciliação");
  }
});

Deno.test("ledger 60-66 — a escrita que falha (timeout, rede, HTTP 5xx, corpo estranho) NÃO é repetida: EXATAMENTE 1 escrita, uma releitura de reconciliação e ESTADO DESCONHECIDO", async () => {
  const timeout = Object.assign(
    new Error("The operation was aborted due to timeout"),
    { name: "TimeoutError" },
  );
  const casos: Array<[string, Cenario60a66["escrita"], LinhaLedger[], string]> =
    [
      [
        "timeout, nada gravado",
        { lancar: timeout },
        LEDGER_LACUNA,
        "NÃO REGISTRADO",
      ],
      [
        "timeout, gravou mesmo assim",
        { lancar: timeout },
        LEDGER_COMPLETO,
        "REGISTRADO (7 de 7)",
      ],
      [
        "rede caiu",
        { lancar: new TypeError("fetch failed") },
        LEDGER_LACUNA,
        "NÃO REGISTRADO",
      ],
      [
        "HTTP 502",
        { status: 502, corpo: "bad gateway" },
        LEDGER_LACUNA,
        "NÃO REGISTRADO",
      ],
      [
        "HTTP 500, parte gravada",
        { status: 500, corpo: "boom" },
        [GUARDAS[0], ...ESPERADAS_60_66.slice(0, 3), GUARDAS[1]],
        "PARCIAL",
      ],
      [
        "corpo estranho em 201",
        { status: 201, corpo: '{"error":"x"}' },
        LEDGER_COMPLETO,
        "REGISTRADO (7 de 7)",
      ],
    ];
  for (const [nome, escrita, ledgerDepois, rotulo] of casos) {
    const r = await rodarCaf({ escrita, ledgerDepois });
    assertEquals(r.codigo, 1, `${nome}: ${r.saida}`);
    assertEquals(
      r.escritas.length,
      1,
      `${nome}: EXATAMENTE 1 escrita (sem retry)`,
    );
    assertStringIncludes(r.saida, "ESTADO DESCONHECIDO", nome);
    assertStringIncludes(r.saida, rotulo, nome);
    assertEquals(
      r.leiturasDoLedgerDepois,
      1,
      `${nome}: UMA releitura de reconciliação`,
    );
    assertStringIncludes(r.saida, "reconcilie POR LEITURA");
  }
  // a releitura de reconciliação também pode falhar: ainda 1 escrita, ainda desconhecido
  const r = await rodarCaf({
    escrita: { lancar: timeout },
    leituraDeReconciliacao: { status: 503, corpo: "indisponível" },
  });
  assertEquals(r.codigo, 1);
  assertEquals(r.escritas.length, 1);
  assertStringIncludes(r.saida, "ESTADO DESCONHECIDO");
  assertStringIncludes(r.saida, "TAMBÉM falhou");
});

Deno.test("ledger 60-66 — recusas por MAPA explícito, ANTES de qualquer requisição: loja, sandbox e savy + 60-66; CAF + 72-74; loja + 92-202", async () => {
  const casos: Array<[string, string, Record<string, string>, string]> = [
    [
      "loja",
      "60-66",
      { SUPABASE_ACCESS_TOKEN: "tk" },
      "só roda para ikcous-publicada, não para loja",
    ],
    [
      "sandbox",
      "60-66",
      { SUPABASE_ACCESS_TOKEN: "tk" },
      "só roda para ikcous-publicada, não para sandbox",
    ],
    [
      "savy",
      "60-66",
      { SUPABASE_ACCESS_TOKEN_SAVY: "tk" },
      "o ledger não roda para savy",
    ],
    [
      "ikcous-publicada",
      "72-74",
      { SUPABASE_ACCESS_TOKEN_IKCOUS: "tk" },
      "o ledger não roda para ikcous-publicada",
    ],
    [
      "loja",
      "92-202",
      { SUPABASE_ACCESS_TOKEN: "tk" },
      "só roda para ikcous-publicada ou savy",
    ],
  ];
  for (const [projeto, faixa, segredos, msg] of casos) {
    const r = await rodarCaf({ projeto, faixa, segredos });
    assertEquals(r.codigo, 1, `${projeto}/${faixa}: ${r.saida}`);
    assertEquals(
      r.chamadas.length,
      0,
      `${projeto}/${faixa}: nenhuma requisição`,
    );
    assertStringIncludes(r.saida, msg, `${projeto}/${faixa}`);
  }
  // as mensagens de recusa que citam a exceção continuam VERDADEIRAS
  const { FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA } = require(SCRIPT);
  assertEquals(FAIXAS_DO_LEDGER_POR_LOJA_EXPLICITA, {
    "ikcous-publicada": ["92-202", "60-66"],
    savy: ["92-202"],
  });
  const savy = await rodarCaf({
    projeto: "savy",
    faixa: "72-74",
    segredos: { SUPABASE_ACCESS_TOKEN_SAVY: "tk" },
  });
  assertStringIncludes(savy.saida, "exceto a faixa 92-202");
  const caf = await rodarCaf({ faixa: "72-74" });
  assertStringIncludes(caf.saida, "exceto as faixas 92-202");
  assertStringIncludes(caf.saida, "60-66");
});

Deno.test("ledger 92-202 também é rol fechado: resposta parcial da 8e (os presentes ok=true) NÃO autoriza gravar", async () => {
  const { ROL_DA_8E } = require(SCRIPT);
  const ok = (rol: string[]) =>
    rol.map((item) => ({ item, esperado: "x", vivo: "x", ok: true }));
  const original = globalThis.fetch;
  const { main } = require(SCRIPT);
  for (const [nome, linhas, escritasEsperadas] of [
    ["8e parcial", ok(ROL_DA_8E).slice(0, 10), 0],
    ["8e exata", ok(ROL_DA_8E), 1],
  ] as const) {
    const escritas: string[] = [];
    // @ts-ignore -- stub
    globalThis.fetch = async (url: string, opts: RequestInit) => {
      if (!url.endsWith("/read-only")) escritas.push(url);
      const query = JSON.parse(String(opts.body)).query as string;
      const corpo = query.includes("corpo final")
        ? JSON.stringify(linhas)
        : '[{"version":"20261192000000","name":"x"}]';
      return { ok: true, status: 201, text: async () => corpo };
    };
    const anteriores = [
      "SUPABASE_ACCESS_TOKEN_IKCOUS",
      "PROJETO",
      "LEDGER",
    ].map((k) => [k, Deno.env.get(k)] as const);
    Deno.env.set("SUPABASE_ACCESS_TOKEN_IKCOUS", "tk-caf");
    Deno.env.set("PROJETO", "ikcous-publicada");
    Deno.env.set("LEDGER", "92-202");
    try {
      const r = await comConsoleCapturado(() =>
        comSaidaCapturada(() => main()),
      );
      assertEquals(escritas.length, escritasEsperadas, `${nome}: ${r.saida}`);
    } finally {
      globalThis.fetch = original;
      for (const [k, v] of anteriores) {
        if (v === undefined) Deno.env.delete(k);
        else Deno.env.set(k, v);
      }
    }
  }
});

// A prova viva do lote 60-66 (tests/banco/lote-60-66-viva.cjs) só protege o
// que vier depois se o CI a rodar: no job BLOQUEANTE do rpc-ci.yml (sem
// continue-on-error), num clone próprio (rodar-isolado.cjs), depois do passo
// `aplica`, e disparada quando a 9a, o INSERT do backfill ou o script mudam.
Deno.test("rpc-ci.yml roda a prova viva do lote 60-66 no job bloqueante e é disparado pelos arquivos dela", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0, "não achei o job contrato-dinheiro");
  assert(
    inicioInformacional > inicioBloqueante,
    "não achei o job provas-informacionais depois do bloqueante",
  );
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(
    !/^\s*continue-on-error:/m.test(bloqueante),
    "o job bloqueante não pode ter continue-on-error",
  );
  const passo = bloqueante.match(
    /- name: Prova viva do lote 60-66[^\n]*\n\s+if: \$\{\{ !cancelled\(\) && steps\.aplica\.outcome == 'success' \}\}\n\s+run: node tests\/banco\/rodar-isolado\.cjs tests\/banco\/lote-60-66-viva\.cjs\n/,
  );
  assert(
    passo,
    "o passo da prova viva do lote 60-66 (if !cancelled + aplica success, rodar-isolado) não está no job bloqueante",
  );
  const posAplica = bloqueante.indexOf("id: aplica");
  assert(
    posAplica > 0 && bloqueante.indexOf(passo[0]) > posAplica,
    "a prova tem de vir depois do passo `aplica`",
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      "scripts/publicacao/consultas/9a-conferir-60-a-66-aplicado.sql",
      "scripts/publicacao/consultas/ledger-60-66.sql",
      "tests/banco/**",
    ]) {
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
    }
  }
});

Deno.test("rpc-ci.yml roda a prova viva da 8k no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pela consulta e pela prova", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(
    !/^\s*continue-on-error:/m.test(bloqueante),
    "o job bloqueante não pode ter continue-on-error",
  );
  const passo = bloqueante.match(
    /- name: Prova viva da 8k[^\n]*\n\s+if: \$\{\{ !cancelled\(\) && steps\.aplica\.outcome == 'success' \}\}\n\s+run: node tests\/banco\/rodar-isolado\.cjs tests\/banco\/subtotal-vazia-provada-viva\.cjs\n/,
  );
  assert(
    passo,
    "o passo da prova viva da 8k não está no job bloqueante com o if certo",
  );
  const posAplica = bloqueante.indexOf("id: aplica");
  assert(posAplica > 0 && bloqueante.indexOf(passo[0]) > posAplica);
  assert(
    !/subtotal-vazia-provada-viva/.test(yaml.slice(inicioInformacional)),
    "a prova da 8k não pode ficar no job informacional",
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      "scripts/publicacao/consultas/8k-subtotal-divergente-ou-vazia-provada.sql",
      "tests/banco/**",
    ]) {
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
    }
  }
});

// 10a/10b (08/10/2026) — a PROVA DE OBJETOS do lote da migration 20261203000000
// (cupons desligados não dão desconto, issue #645) em
// scripts/frota/canais-de-backend.json. A 10a é a consulta do lote (DEPOIS do
// apply, 21 linhas); a 10b é a de ausência (ANTES, 6 linhas). As duas são de ROL
// FECHADO. Estes testes medem o texto dos .sql contra a migration DESTA árvore; a
// decisão de cada consulta num Postgres real está em
// tests/banco/cupons-desligados-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_10A = "10a-conferir-cupons-desligados-aplicado";
const NOME_10B = "10b-antes-cupons-desligados-gatilho-e-corpo";
const MIGRACAO_203 = `${MIGRATIONS_DIR}/20261203000000_cupons_desligados_nao_dao_desconto.sql`;
const ROLLBACK_203 = `${MIGRATIONS_DIR}/rollback-manual-20261203000000_cupons_desligados_nao_dao_desconto.sql`;
// A 20261208000000 (o checkout mostra os cupons da cliente) redefine a validação PARTINDO do corpo
// da 203; o corpo dela (LF ou CRLF) também satisfaz a linha da validação da 10a.
const MIGRACAO_208 = `${MIGRATIONS_DIR}/20261208000000_o_checkout_mostra_os_cupons_da_cliente.sql`;
// A 20261397000000 (o desconto do cupom e' arredondado ao centavo) redefine a validação PARTINDO do corpo da 208, trocando uma linha;
// o corpo dela (LF ou CRLF) também satisfaz a linha da validação da 10a e da 15a.
const MIGRACAO_397 = `${MIGRATIONS_DIR}/20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql`;
const MIGRACAO_4058 = `${MIGRATIONS_DIR}/20261405800000_o_cupom_que_nao_da_desconto_nao_vale.sql`;

/** Os hashes (sha256 do prosrc, LF e CRLF) que a migration 203 e o rollback-manual definem, recalculados dos ARQUIVOS. */
async function hashesDaMigration203() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const lf = (await Deno.readTextFile(MIGRACAO_203)).replace(/\r\n/g, "\n");
  const gat = lf.match(
    /CREATE OR REPLACE FUNCTION public\.pedido_com_cupom_exige_a_chave_ligada\(\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/,
  );
  const val = lf.match(
    /CREATE OR REPLACE FUNCTION public\.validate_coupon_secure_v2\(p_code text, p_subtotal numeric\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/,
  );
  assert(gat && val, "não achei os corpos na migration 20261203000000");
  const rb = (await Deno.readTextFile(ROLLBACK_203)).replace(/\r\n/g, "\n");
  const base = rb.match(
    /CREATE OR REPLACE FUNCTION public\.validate_coupon_secure_v2\(p_code text, p_subtotal numeric\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/,
  );
  assert(base, "não achei o corpo do baseline no rollback-manual");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  const m208 = (await Deno.readTextFile(MIGRACAO_208)).replace(/\r\n/g, "\n");
  const val208 = m208.match(
    /CREATE OR REPLACE FUNCTION public\.validate_coupon_secure_v2\(p_code text, p_subtotal numeric\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/,
  );
  assert(val208, "não achei o corpo da validação na migration 20261208000000");
  const m397 = (await Deno.readTextFile(MIGRACAO_397)).replace(/\r\n/g, "\n");
  const val397 = m397.match(
    /CREATE OR REPLACE FUNCTION public\.validate_coupon_secure_v2\(p_code text, p_subtotal numeric\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/,
  );
  assert(val397, "não achei o corpo da validação na migration 20261397000000");
  const m4058 = (await Deno.readTextFile(MIGRACAO_4058)).replace(/\r\n/g, "\n");
  const val4058 = m4058.match(
    /CREATE OR REPLACE FUNCTION public\.validate_coupon_secure_v2\(p_code text, p_subtotal numeric\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/,
  );
  assert(val4058, "não achei o corpo da validação na migration 20261405800000");
  return {
    suc4058LF: sha(val4058[1]),
    suc4058CRLF: sha(crlf(val4058[1])),
    suc397LF: sha(val397[1]),
    suc397CRLF: sha(crlf(val397[1])),
    suc208LF: sha(val208[1]),
    suc208CRLF: sha(crlf(val208[1])),
    gatLF: sha(gat[1]),
    gatCRLF: sha(crlf(gat[1])),
    novoLF: sha(val[1]),
    novoCRLF: sha(crlf(val[1])),
    baseLF: sha(base[1]),
    baseCRLF: sha(crlf(base[1])),
  };
}

const { ROL_DA_10A, ROL_DA_10B } = require(SCRIPT);
for (const [nome, nItens, rol] of [
  [NOME_10A, 21, ROL_DA_10A],
  [NOME_10B, 6, ROL_DA_10B],
] as Array<[string, number, string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo, saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo: nenhuma tabela de dados (pedido, cupom, loja, cliente) e nenhuma coluna de cliente ou dinheiro",
      () => {
        const permitidos = new Set([
          "pg_trigger",
          "pg_proc",
          "pg_namespace",
          "pg_language",
          "pg_attribute",
          "pg_index",
          "pg_class",
          "aclexplode",
          "unnest",
          // CTEs desta consulta
          "tab",
          "gat",
          "gat_x",
          "fg",
          "va",
          "idx",
          "itens",
        ]);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(
            permitidos.has(alvo),
            `lê de "${alvo}", que não é catálogo nem CTE`,
          );
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|total|subtotal|discount|gateway_payment_id|payment_status|paid_at|code)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal ou financeiro",
        );
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

Deno.test("10a/10b — os hashes (sha256 do prosrc, LF e CRLF) são EXATAMENTE os que o arquivo da migration 20261203000000 e o rollback-manual desta árvore definem", async (t) => {
  const h = await hashesDaMigration203();
  const sql10a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_10A}.sql`);
  const sql10b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_10B}.sql`);
  const hexDe = (sql: string) =>
    [
      ...new Set(
        [...sqlSemComentarios(sql).matchAll(/'([0-9a-f]{64})'/g)].map(
          (m) => m[1],
        ),
      ),
    ].sort();
  await t.step(
    "10a: os hashes da 203 e das sucessoras 208, 397 e 4058 (LF e CRLF)",
    () => {
      assertEquals(
        hexDe(sql10a),
        [
          h.gatLF,
          h.gatCRLF,
          h.novoLF,
          h.novoCRLF,
          h.suc208LF,
          h.suc208CRLF,
          h.suc397LF,
          h.suc397CRLF,
          h.suc4058LF,
          h.suc4058CRLF,
        ].sort(),
      );
      // o `esperado` é o LF; o CRLF só entra na lista de aceitos (o pré-voo da migration aceita os dois)
      for (const lf of [h.gatLF, h.novoLF])
        assert(
          sqlSemComentarios(sql10a).includes(`'${lf}',`),
          "o LF tem de ser o esperado",
        );
    },
  );
  await t.step(
    "10a: a linha da validação aceita a 203 e as sucessoras, mas espera o hash LF da 203 e recusa a base anterior",
    () => {
      const limpo = sqlSemComentarios(sql10a);
      const i = limpo.indexOf("'validate_coupon_secure_v2: corpo (sha256)'");
      assert(i >= 0);
      const linha = limpo.slice(i, limpo.indexOf("UNION ALL", i));
      for (const aceito of [
        h.novoLF,
        h.novoCRLF,
        h.suc208LF,
        h.suc208CRLF,
        h.suc397LF,
        h.suc397CRLF,
        h.suc4058LF,
        h.suc4058CRLF,
      ])
        assertStringIncludes(linha, `'${aceito}'`);
      assert(!linha.includes(h.baseLF) && !linha.includes(h.baseCRLF));
      assertStringIncludes(linha, `'${h.novoLF}',\n`);
    },
  );
  await t.step(
    "10b: só os 2 hashes do BASELINE (LF e CRLF), os mesmos do rollback-manual byte a byte",
    () => {
      assertEquals(hexDe(sql10b), [h.baseLF, h.baseCRLF].sort());
    },
  );
  await t.step(
    "os 4 literais do pré-voo da migration são os mesmos, na ordem baseline LF/CRLF e novo LF/CRLF",
    async () => {
      const mig = (await Deno.readTextFile(MIGRACAO_203)).replace(
        /\r\n/g,
        "\n",
      );
      const pre = mig.match(/v_hash NOT IN \(([\s\S]*?)\)\s*THEN/);
      assert(pre, "não achei a lista do pré-voo");
      const lit = [...pre[1].matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
      assertEquals(lit, [h.baseLF, h.baseCRLF, h.novoLF, h.novoCRLF]);
    },
  );
  await t.step(
    "os oito hashes são distintos (a 10b recusa o corpo novo e a 10a recusa o baseline; o da 208 não se confunde com o da 203)",
    () => {
      assertEquals(
        new Set([
          h.baseLF,
          h.baseCRLF,
          h.novoLF,
          h.novoCRLF,
          h.gatLF,
          h.gatCRLF,
          h.suc208LF,
          h.suc208CRLF,
          h.suc397LF,
          h.suc397CRLF,
        ]).size,
        10,
      );
    },
  );
});

Deno.test("10a/10b — o rpc-ci.yml roda a prova viva do portão dos cupons desligados no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas, pelo conferir-banco e pelo lote", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const passo = bloqueante.match(
    /- name: Prova viva do portao dos cupons desligados[^\n]*\n\s+if: \$\{\{ !cancelled\(\) && steps\.aplica\.outcome == 'success' \}\}\n\s+run: node tests\/banco\/rodar-isolado\.cjs tests\/banco\/cupons-desligados-portao-viva\.cjs\n/,
  );
  assert(
    passo,
    "o passo da prova viva do portão não está no job bloqueante com o if certo",
  );
  assert(bloqueante.indexOf(passo[0]) > bloqueante.indexOf("id: aplica"));
  assert(
    !/cupons-desligados-portao-viva/.test(yaml.slice(inicioInformacional)),
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_10A}.sql`,
      `scripts/publicacao/consultas/${NOME_10B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 11a/11b (08/10/2026) — a PROVA DE OBJETOS do lote da migration 20261204000000
// (a venda do balcão se anula no mesmo dia) em scripts/frota/canais-de-backend.json.
// A 11a é a consulta do lote (DEPOIS do apply, 14 linhas); a 11b é a de ausência
// (ANTES, 9 linhas). As duas são de ROL FECHADO. Estes testes medem o texto dos
// .sql contra a migration DESTA árvore; a decisão de cada consulta num Postgres real
// está em tests/banco/anular-venda-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_11A = "11a-conferir-anular-venda-presencial-aplicado";
const NOME_11B = "11b-antes-anular-venda-presencial-funcao-ausente";
const MIGRACAO_204 = `${MIGRATIONS_DIR}/20261204000000_a_venda_do_balcao_se_anula_no_mesmo_dia.sql`;
const ROLLBACK_204 = `${MIGRATIONS_DIR}/rollback-manual-20261204000000_a_venda_do_balcao_se_anula_no_mesmo_dia.sql`;

/** O corpo da função (prosrc) e seus hashes, recalculados do ARQUIVO da migration. */
async function hashesDaMigration204() {
  const { createHash } = require("node:crypto");
  const h = (alg: string, s: string) =>
    createHash(alg).update(s, "utf8").digest("hex");
  const lf = (await Deno.readTextFile(MIGRACAO_204)).replace(/\r\n/g, "\n");
  const m = lf.match(
    /CREATE OR REPLACE FUNCTION public\.anular_venda_presencial\(p_order_id uuid, p_motivo text\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/,
  );
  assert(m, "não achei o corpo na migration 20261204000000");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  return {
    corpo: m[1],
    md5: h("md5", m[1]),
    shaLF: h("sha256", m[1]),
    shaCRLF: h("sha256", crlf(m[1])),
    pre: lf,
  };
}

const { ROL_DA_11A, ROL_DA_11B } = require(SCRIPT);
for (const [nome, nItens, rol] of [
  [NOME_11A, 14, ROL_DA_11A],
  [NOME_11B, 9, ROL_DA_11B],
] as Array<[string, number, string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo, saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo: nenhuma tabela de dados (pedido, venda, caixa, cliente) e nenhuma coluna de cliente ou dinheiro",
      () => {
        const permitidos = new Set([
          "pg_proc",
          "pg_namespace",
          "pg_language",
          "pg_attribute",
          "aclexplode",
          // CTEs desta consulta
          "fn",
          "tabelas",
          "colunas",
          "itens",
        ]);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(
            permitidos.has(alvo),
            `lê de "${alvo}", que não é catálogo nem CTE`,
          );
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|total|subtotal|discount|gateway_payment_id|payment_status|paid_at|code)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal ou financeiro",
        );
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

Deno.test("11a/11b — os hashes são EXATAMENTE os que o arquivo da migration 20261204000000 e o rollback-manual desta árvore definem", async (t) => {
  const h = await hashesDaMigration204();
  const sql11a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_11A}.sql`);
  const sql11b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_11B}.sql`);
  const hexDe = (sql: string, tam: number) =>
    [
      ...new Set(
        [
          ...sqlSemComentarios(sql).matchAll(
            tam === 64 ? /'([0-9a-f]{64})'/g : /'([0-9a-f]{32})'/g,
          ),
        ].map((m) => m[1]),
      ),
    ].sort();
  await t.step(
    "11a: só os 2 sha256 do corpo final (LF e CRLF), o LF como esperado",
    () => {
      assertEquals(hexDe(sql11a, 64), [h.shaLF, h.shaCRLF].sort());
      assert(
        sqlSemComentarios(sql11a).includes(`'${h.shaLF}',`),
        "o LF tem de ser o esperado",
      );
    },
  );
  await t.step(
    "o rollback-manual aceita exatamente os mesmos dois sha256",
    async () => {
      const rb = await Deno.readTextFile(ROLLBACK_204);
      const lit = [...rb.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
      assertEquals(lit, [h.shaLF, h.shaCRLF]);
    },
  );
  await t.step(
    "o pré-voo da migration reconhece o md5 do próprio corpo",
    () => {
      assertStringIncludes(h.pre, `v_hash <> '${h.md5}'`);
    },
  );
  await t.step(
    "11b: os 2 md5 das dependências (is_admin_atual e pedido__mudar_status) são os MESMOS do pré-voo da migration",
    () => {
      const md5s = hexDe(sql11b, 32);
      assertEquals(md5s.length, 2);
      for (const m of md5s) assertStringIncludes(h.pre, `'${m}'`);
    },
  );
});

Deno.test("11a/11b — o rpc-ci.yml roda a prova viva do portão de anular a venda no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  for (const prova of ["anular-venda-viva", "anular-venda-portao-viva"]) {
    // Sem RegExp montada com variavel: acha a linha do comando e confere as duas
    // anteriores (o if e o nome do passo).
    const linhas = bloqueante.split("\n");
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assert(linhas[k - 2].startsWith("      - name: "));
    assert(
      bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(prova));
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_11A}.sql`,
      `scripts/publicacao/consultas/${NOME_11B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 12a/12b (09/10/2026) — a PROVA DE OBJETOS do lote das migrations 20261205000000 e
// 20261206000000 (o cupom preso diz quando a vaga volta; a vaga do pedido nunca
// cobrado volta em 1 h) em scripts/frota/canais-de-backend.json. A 12a é a consulta
// do lote (DEPOIS do apply, 24 linhas); a 12b é a de ausência (ANTES, 10 linhas). As
// duas são de ROL FECHADO. Estes testes medem o texto dos .sql contra as migrations
// DESTA árvore; a decisão de cada consulta num Postgres real está em
// tests/banco/cupom-preso-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_12A = "12a-conferir-cupom-preso-aplicado";
const NOME_12B = "12b-antes-cupom-preso-funcoes-ausentes";
const MIGRACAO_205 = `${MIGRATIONS_DIR}/20261205000000_o_cupom_preso_diz_quando_a_vaga_volta.sql`;
const MIGRACAO_206 = `${MIGRATIONS_DIR}/20261206000000_a_vaga_do_cupom_nunca_cobrado_volta_em_uma_hora.sql`;
const ROLLBACK_205 = `${MIGRATIONS_DIR}/rollback-manual-20261205000000_o_cupom_preso_diz_quando_a_vaga_volta.sql`;
const ROLLBACK_206 = `${MIGRATIONS_DIR}/rollback-manual-20261206000000_a_vaga_do_cupom_nunca_cobrado_volta_em_uma_hora.sql`;
const MIGRACAO_970 = `${MIGRATIONS_DIR}/20260970000000_cancelamento_respeita_o_envio.sql`;
// 20261209/20261210 (o PIX anulado): a 12a aceita o estado que elas deixam (A1) e a 16a/16b são o lote delas
const MIGRACAO_FOTO = `${MIGRATIONS_DIR}/20261209000000_a_foto_da_cobranca_no_cancelamento.sql`;
const MIGRACAO_PIX = `${MIGRATIONS_DIR}/20261210000000_a_vaga_do_cupom_do_pix_anulado_volta_em_minutos.sql`;

/** Os corpos (prosrc) das tres funcoes e os sha256 deles, recalculados dos ARQUIVOS. */
async function hashesDoLote205() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  const ler = async (a: string) =>
    (await Deno.readTextFile(a)).replace(/\r\n/g, "\n");
  const corpoDe = (texto: string, cabecalho: string, tag: string) => {
    const ini = texto.indexOf(cabecalho);
    assert(ini >= 0, `não achei ${cabecalho}`);
    const abre = texto.indexOf(`AS ${tag}`, ini) + `AS ${tag}`.length;
    return texto.slice(abre, texto.indexOf(`${tag};`, abre));
  };
  const m1 = await ler(MIGRACAO_205);
  const m2 = await ler(MIGRACAO_206);
  const m970 = await ler(MIGRACAO_970);
  const m1210 = await ler(MIGRACAO_PIX);
  const par = (c: string) => ({ lf: sha(c), crlf: sha(crlf(c)) });
  return {
    m1,
    m2,
    m1210,
    // o estado 20261210 (A1): os três corpos novos
    aux13: par(
      corpoDe(
        m1210,
        "CREATE OR REPLACE FUNCTION public.cupom__vaga_volta_em(",
        "$function$",
      ),
    ),
    rpc13: par(
      corpoDe(
        m1210,
        "CREATE OR REPLACE FUNCTION public.vaga_do_cupom_presa(",
        "$function$",
      ),
    ),
    varredura13: par(
      corpoDe(
        m1210,
        "CREATE OR REPLACE FUNCTION public.devolver_cupons_de_pedidos_mortos()",
        "$devolver_cupons_mortos$",
      ),
    ),
    aux: par(
      corpoDe(
        m2,
        "CREATE OR REPLACE FUNCTION public.cupom__vaga_volta_em(",
        "$function$",
      ),
    ),
    rpc: par(
      corpoDe(
        m1,
        "CREATE OR REPLACE FUNCTION public.vaga_do_cupom_presa(",
        "$function$",
      ),
    ),
    varredura: par(
      corpoDe(
        m2,
        "CREATE OR REPLACE FUNCTION public.devolver_cupons_de_pedidos_mortos()",
        "$devolver_cupons_mortos$",
      ),
    ),
    varredura970: par(
      corpoDe(
        m970,
        "CREATE OR REPLACE FUNCTION public.devolver_cupons_de_pedidos_mortos()",
        "$devolver_cupons_mortos$",
      ),
    ),
  };
}

const { ROL_DA_12A, ROL_DA_12B } = require(SCRIPT);
for (const [nome, nItens, rol] of [
  [NOME_12A, 24, ROL_DA_12A],
  [NOME_12B, 10, ROL_DA_12B],
] as Array<[string, number, string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo (e o agendador, só jobname/schedule/active), saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo e cron.job: nenhuma tabela de dados (pedido, cupom, cliente) e nenhuma coluna de cliente, de dinheiro ou do comando do job",
      () => {
        const permitidos = new Set([
          "pg_proc",
          "pg_namespace",
          "pg_language",
          "pg_attribute",
          "aclexplode",
          "cron.job",
          // CTEs desta consulta
          "f",
          "est",
          "hs",
          "tabelas",
          "colunas",
          "varredura",
          "vis",
          "agendado",
          "rls",
          "itens",
        ]);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(
            permitidos.has(alvo),
            `lê de "${alvo}", que não é catálogo, cron.job nem CTE`,
          );
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|total|subtotal|discount|gateway_payment_id|payment_status|paid_at|code|command|username|database|nodename|jobid|return_message)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal, financeiro ou o comando do job",
        );
        // do agendador, so as tres colunas que a linha do job usa
        const doJob = [...semTexto.matchAll(/\bj\.(\w+)/g)].map((m) => m[1]);
        assertEquals([...new Set(doJob)].sort(), [
          "active",
          "jobname",
          "schedule",
        ]);
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

Deno.test("12a/12b — os hashes são EXATAMENTE os dos corpos que os arquivos das migrations 20261205000000 e 20261206000000 definem, e os que os pré-voos e os rollbacks aceitam", async (t) => {
  const h = await hashesDoLote205();
  const sql12a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_12A}.sql`);
  const sql12b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_12B}.sql`);
  const hex64 = (sql: string) =>
    [
      ...new Set(
        [...sqlSemComentarios(sql).matchAll(/'([0-9a-f]{64})'/g)].map(
          (m) => m[1],
        ),
      ),
    ].sort();
  await t.step(
    "12a: só os 12 sha256 (auxiliar e varredura da 20261206, RPC da 20261205, e os três da 20261210; LF e CRLF), 12 distintos, cada LF na tabela do SEU estado",
    () => {
      const todos = [
        h.aux,
        h.rpc,
        h.varredura,
        h.aux13,
        h.rpc13,
        h.varredura13,
      ].flatMap((x) => [x.lf, x.crlf]);
      assertEquals(new Set(todos).size, 12);
      assertEquals(hex64(sql12a), [...todos].sort());
      const limpo = sqlSemComentarios(sql12a);
      // a tabela `hs`: uma linha por (estado, função), com o LF e o CRLF
      for (const [estado, chave, x] of [
        ["20261206", "aux", h.aux],
        ["20261206", "rpc", h.rpc],
        ["20261206", "var", h.varredura],
        ["20261210", "aux", h.aux13],
        ["20261210", "rpc", h.rpc13],
        ["20261210", "var", h.varredura13],
      ] as Array<[string, string, { lf: string; crlf: string }]>)
        assertStringIncludes(
          limpo,
          `('${estado}', '${chave}', '${x.lf}', '${x.crlf}')`,
          `${estado}/${chave}: o LF e o CRLF da linha do estado`,
        );
      // o `esperado` de cada linha de corpo vem da tabela do estado decidido, nunca de um literal solto
      for (const item of [
        "cupom__vaga_volta_em: corpo (sha256)",
        "vaga_do_cupom_presa: corpo (sha256)",
        "devolver_cupons_de_pedidos_mortos: corpo (sha256)",
      ]) {
        const i = limpo.indexOf(`'${item}'`);
        assert(i >= 0, `falta a linha ${item}`);
        const linha = limpo.slice(i, limpo.indexOf("UNION ALL", i));
        assert(
          !/'[0-9a-f]{64}'/.test(linha),
          `${item}: a linha não pode ter hash literal`,
        );
        assertStringIncludes(linha, "(SELECT s.lf FROM hs s WHERE s.chave = ");
        assertStringIncludes(linha, "f.h IN (s.lf, s.crlf)");
      }
      // o estado é decidido pelo auxiliar de 13 parâmetros
      assertStringIncludes(
        limpo,
        "THEN '20261210' ELSE '20261206' END AS estado",
      );
    },
  );
  await t.step(
    "12b: só os 2 sha256 do corpo da varredura da 20260970 (LF e CRLF), os MESMOS do pré-voo da 20261205 e da 20261206",
    () => {
      assertEquals(
        hex64(sql12b),
        [h.varredura970.lf, h.varredura970.crlf].sort(),
      );
      assertStringIncludes(
        sqlSemComentarios(sql12b),
        `'${h.varredura970.lf}',`,
      );
      for (const m of [h.m1, h.m2])
        for (const x of [h.varredura970.lf, h.varredura970.crlf])
          assertStringIncludes(m, `'${x}'`);
    },
  );
  await t.step(
    "os hashes da 12a são os que o pós-voo da 20261206 e o pré-voo/rollback da 20261205 aceitam",
    async () => {
      const pos = h.m2.slice(
        h.m2.indexOf("DO $posvoo_20261206$"),
        h.m2.indexOf("$posvoo_20261206$;"),
      );
      for (const x of [h.aux.lf, h.aux.crlf, h.varredura.lf, h.varredura.crlf])
        assertStringIncludes(pos, `'${x}'`);
      const rb205 = await Deno.readTextFile(ROLLBACK_205);
      for (const x of [h.rpc.lf, h.rpc.crlf]) {
        assertStringIncludes(h.m1, `'${x}'`);
        assertStringIncludes(rb205, `'${x}'`);
      }
      const rb206 = await Deno.readTextFile(ROLLBACK_206);
      for (const x of [h.aux.lf, h.aux.crlf, h.varredura.lf, h.varredura.crlf])
        assertStringIncludes(rb206, `'${x}'`);
    },
  );
  await t.step(
    "os três hashes de 20261210 (LF e CRLF) são os que o pós-voo da própria 20261210000000 aceita; os de 20261205/20261206 são os que o pré-voo dela aceita (a 12a aceita os dois estados, cada um inteiro)",
    () => {
      const pos = h.m1210.slice(
        h.m1210.indexOf("DO $posvoo_20261210$"),
        h.m1210.indexOf("$posvoo_20261210$;"),
      );
      for (const x of [h.aux13, h.rpc13, h.varredura13])
        for (const y of [x.lf, x.crlf]) assertStringIncludes(pos, `'${y}'`);
      const pre = h.m1210.slice(
        h.m1210.indexOf("DO $preflight_20261210$"),
        h.m1210.indexOf("$preflight_20261210$;"),
      );
      for (const x of [h.aux, h.rpc, h.varredura])
        for (const y of [x.lf, x.crlf]) assertStringIncludes(pre, `'${y}'`);
    },
  );
});

Deno.test("12a/12b — o rpc-ci.yml roda a prova viva do portão do cupom preso no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  for (const prova of ["cupom-preso-viva", "cupom-preso-portao-viva"]) {
    const linhas = bloqueante.split("\n");
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assert(linhas[k - 2].startsWith("      - name: "));
    assert(
      bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(prova));
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_12A}.sql`,
      `scripts/publicacao/consultas/${NOME_12B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 14a/14b (09/10/2026) — a PROVA DE OBJETOS do lote da migration 20261207000000 (a
// coluna duplicada de contagem de uso do cupom e apagada) em
// scripts/frota/canais-de-backend.json. A 14a é a consulta do lote (DEPOIS do apply, 4
// linhas); a 14b é a do ANTES (13 linhas) e confirma o CONTRÁRIO do precedente 12b: a
// coluna PRESENTE e zerada, sem dependentes. As duas são de ROL FECHADO. Estes testes
// medem o texto dos .sql contra as migrations DESTA árvore; a decisão de cada consulta
// num Postgres real está em tests/banco/contador-duplicado-portao-viva.cjs (rpc-ci.yml).
const NOME_14A = "14a-conferir-contador-duplicado-apagado";
const NOME_14B = "14b-antes-contador-duplicado-coluna-presente-e-zerada";
const NOME_13A = "13a-contador-duplicado-do-cupom-so-leitura";
const MIGRACAO_207 = `${MIGRATIONS_DIR}/20261207000000_o_contador_duplicado_do_cupom_morre.sql`;

const { ROL_DA_14A, ROL_DA_14B } = require(SCRIPT);
// O que cada consulta pode ler (catálogo e CTEs; a 14b conta linhas de public.coupons,
// só conta: nunca devolve um valor).
const PERMITIDOS_14A = [
  "pg_attribute",
  "pg_attrdef",
  "pg_proc",
  "pg_namespace",
  "tab",
  "uso",
  "itens",
];
const PERMITIDOS_14B = [
  "pg_attribute",
  "pg_attrdef",
  "pg_depend",
  "pg_description",
  "pg_proc",
  "pg_namespace",
  "pg_policies",
  "pg_trigger",
  "pg_views",
  "public.coupons",
  "tab",
  "col",
  "acl",
  "uso",
  "dep",
  "fn",
  "itens",
];
for (const [nome, nItens, rol] of [
  [NOME_14A, 4, ROL_DA_14A],
  [NOME_14B, 13, ROL_DA_14B],
] as Array<[string, number, string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura (catálogo${nome === NOME_14B ? " e uma CONTAGEM em public.coupons" : ""}), saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "só lê catálogo e as CTEs da própria consulta (a 14b, mais uma contagem em public.coupons); nenhuma coluna de cliente, dinheiro ou código de cupom",
      () => {
        const permitidos = new Set(
          nome === NOME_14A ? PERMITIDOS_14A : PERMITIDOS_14B,
        );
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(
            permitidos.has(alvo),
            `lê de "${alvo}", que não é catálogo nem CTE`,
          );
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|subtotal|discount|gateway_payment_id|payment_status|paid_at|code|value|command|username|database)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal, financeiro ou o código de um cupom",
        );
        if (nome === NOME_14A)
          assert(
            !/public\.coupons\s+\w*\s*(WHERE|\)|$)/i.test(semTexto) &&
              !semTexto.includes("FROM public.coupons"),
            "a 14a só lê catálogo: nenhuma linha de cupom",
          );
        else
          assertEquals(
            [...semTexto.matchAll(/FROM public\.coupons\b/g)].length,
            1,
            "a 14b lê public.coupons UMA vez, só para contar",
          );
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

Deno.test("13a/14b — os DEPENDENTES da coluna excluem SÓ o default da PRÓPRIA coluna (pg_attrdef com a mesma coluna), nunca todo pg_attrdef: a coluna gerada que cita a coluna conta", async () => {
  for (const nome of [NOME_13A, NOME_14B]) {
    const limpo = sqlSemComentarios(
      await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`),
    ).replace(/\s+/g, " ");
    assert(
      !/classid\s*<>\s*'pg_attrdef'/.test(limpo),
      `${nome}: excluir todo pg_attrdef esconde a coluna gerada que cita used_count`,
    );
    for (const t of [
      "d.classid = 'pg_attrdef'::regclass",
      "ad.oid = d.objid",
      "ad.adrelid = d.refobjid",
      "ad.adnum = d.refobjsubid",
    ])
      assertStringIncludes(limpo, t, `${nome}: falta ${t}`);
  }
  // a mesma exclusão do pré-voo da migration (a 14b mede ANTES o que o pré-voo exige)
  const mig = (await Deno.readTextFile(MIGRACAO_207))
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ");
  for (const t of [
    "d.classid = 'pg_attrdef'::regclass",
    "ad.oid = d.objid",
    "ad.adrelid = d.refobjid",
    "ad.adnum = d.refobjsubid",
  ])
    assertStringIncludes(mig, t);
  // a 14b conta NULL como diferente de 0 e diz AUSENTE (não "todas as linhas") sem a coluna
  const sql14b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_14B}.sql`),
  ).replace(/\s+/g, " ");
  assertStringIncludes(
    sql14b,
    "(to_jsonb(c) -> 'used_count') IS DISTINCT FROM '0'::jsonb",
  );
  assertStringIncludes(
    sql14b,
    "CASE WHEN NOT EXISTS (SELECT 1 FROM col) THEN 'AUSENTE'",
  );
});

Deno.test("14a/14b — a 14a não trava hash nem corpo de função (quem trava são a 10a e a 12a); a forma do usage_count é a MESMA na 14a, na 14b e no pré-voo da migration", async () => {
  const lerSql = async (nome: string) =>
    sqlSemComentarios(
      await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`),
    ).replace(/\s+/g, " ");
  const sql14a = await lerSql(NOME_14A);
  const sql14b = await lerSql(NOME_14B);
  assertEquals([...sql14a.matchAll(/'([0-9a-f]{64})'/g)], []);
  assertEquals([...sql14b.matchAll(/'([0-9a-f]{64})'/g)], []);
  for (const t of [
    "sha256",
    "prosrc",
    "validate_coupon_secure_v2",
    "devolver_cupons_de_pedidos_mortos",
  ])
    assert(
      !sql14a.includes(t),
      `a 14a acoplaria o lote a outra migration: ${t}`,
    );
  const mig = (await Deno.readTextFile(MIGRACAO_207))
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n")
    .replace(/\s+/g, " ");
  const forma = [
    "a.atttypid = 'integer'::regtype AND NOT a.attnotnull AND a.attgenerated = '' AND a.attidentity = '' AND pg_get_expr(ad.adbin, ad.adrelid) IS NOT DISTINCT FROM '0'",
  ];
  const conta = (texto: string, t: string) => texto.split(t).length - 1;
  for (const t of forma) {
    // 14a: so o usage_count; 14b e migration: used_count E usage_count
    assertEquals(conta(sql14a, t), 1, "14a: a forma do usage_count");
    assertEquals(
      conta(sql14b, t),
      2,
      "14b: a forma de used_count e de usage_count",
    );
    assertEquals(
      conta(mig, t),
      2,
      "pre-voo: a forma de used_count e de usage_count",
    );
  }
  for (const texto of [sql14a, sql14b, mig])
    assertStringIncludes(texto, "a.attname = 'usage_count'");
  assertStringIncludes(
    mig,
    "PREFLIGHT_20261207: public.coupons.usage_count nao tem a forma do baseline",
  );
});

Deno.test("14a/14b — o rpc-ci.yml roda as duas provas vivas do contador duplicado no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  for (const prova of [
    "contador-duplicado-viva",
    "contador-duplicado-portao-viva",
    "consulta-13a-contador-duplicado-viva",
  ]) {
    const linhas = bloqueante.split("\n");
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assert(linhas[k - 2].startsWith("      - name: "));
    assert(
      bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(prova));
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_13A}.sql`,
      `scripts/publicacao/consultas/${NOME_14A}.sql`,
      `scripts/publicacao/consultas/${NOME_14B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 15a/15b (09/10/2026) — a PROVA DE OBJETOS do lote da migration 20261208000000 (o
// checkout mostra os cupons da cliente: `coupons.alcance`, `cupom_clientes`,
// `cupons_do_checkout`, as duas funções do painel, o gatilho do exclusivo e a nova
// `validate_coupon_secure_v2`) em scripts/frota/canais-de-backend.json. A 15a é a consulta
// do lote (DEPOIS do apply); a 15b é a de ausência (ANTES). As duas são de ROL FECHADO.
// Estes testes medem o texto dos .sql contra a migration DESTA árvore; a decisão de cada
// consulta num Postgres real está em tests/banco/cupons-do-checkout-portao-viva.cjs
// (rodado no rpc-ci.yml).
const NOME_15A = "15a-conferir-cupons-do-checkout-aplicado";
const NOME_15B = "15b-antes-cupons-do-checkout-pecas-ausentes";

/** O que cada consulta de 15 pode ler: catálogo e as CTEs da própria consulta. Nenhuma tabela de dados. */
const PERMITIDOS_15A = [
  "pg_attribute",
  "pg_attrdef",
  "pg_constraint",
  "pg_class",
  "pg_policies",
  "pg_trigger",
  "pg_proc",
  "pg_namespace",
  "pg_language",
  "pg_index",
  "unnest",
  "aclexplode",
  // CTEs desta consulta
  "tab",
  "alc",
  "ck",
  "ccol",
  "crel",
  "pol",
  "regra",
  "priv",
  "alvo",
  "fn",
  "gat",
  "gat_x",
  "idx",
  "itens",
];
const PERMITIDOS_15B = [
  "pg_proc",
  "pg_namespace",
  "pg_attribute",
  "pg_constraint",
  "pg_trigger",
  "pg_index",
  "pg_class",
  "unnest",
  // CTEs desta consulta
  "tab",
  "va",
  "gat",
  "faltam",
  "admin_faltam",
  "idx",
  "itens",
];

const { ROL_DA_15A, ROL_DA_15B } = require(SCRIPT);
for (const [nome, nItens, rol, permitidos] of [
  [NOME_15A, 37, ROL_DA_15A, PERMITIDOS_15A],
  [NOME_15B, 15, ROL_DA_15B, PERMITIDOS_15B],
] as Array<[string, number, string[], string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo, saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo: nenhuma tabela de dados (pedido, cupom, loja, cliente) e nenhuma coluna de cliente ou dinheiro",
      () => {
        const ok = new Set(permitidos);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(ok.has(alvo), `lê de "${alvo}", que não é catálogo nem CTE`);
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|total|subtotal|discount|gateway_payment_id|payment_status|paid_at|code|value|usage_count)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal, financeiro ou o código de um cupom fora de um literal",
        );
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

Deno.test("15b — os hashes são EXATAMENTE os do corpo da 20261203000000 (LF e CRLF) que o pré-voo da migration aceita; o corpo NOVO reprova de propósito (a 15b é o 'antes')", async () => {
  const h = await hashesDaMigration203();
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_15B}.sql`);
  const limpo = sqlSemComentarios(sql);
  const hex = [...limpo.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
  assertEquals([...new Set(hex)].sort(), [h.novoLF, h.novoCRLF].sort());
  assert(
    limpo.includes(`'${h.novoLF}',\n`),
    "o `esperado` é o LF; o CRLF só entra na lista de aceitos",
  );
  // o corpo NOVO da 208 (e o do baseline antigo) nunca é aceito aqui
  for (const proibido of [h.suc208LF, h.suc208CRLF, h.baseLF, h.baseCRLF])
    assert(!limpo.includes(proibido), `a 15b aceitaria ${proibido}`);
  // e são os mesmos quatro literais do pré-voo da migration (203 LF/CRLF + 208 LF/CRLF)
  const mig = (await Deno.readTextFile(MIGRACAO_208)).replace(/\r\n/g, "\n");
  const pre = mig.match(
    /IF v_hash IS NULL OR v_hash NOT IN \(([\s\S]*?)\) THEN/,
  );
  assert(pre, "não achei a lista de hashes do pré-voo da migration");
  const doPre = [...pre[1].matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
  assertEquals(doPre, [h.novoLF, h.novoCRLF, h.suc208LF, h.suc208CRLF]);
});

Deno.test("15b — espelha o PRÉ-VOO da migration 20261208000000: as mesmas 16 colunas, as mesmas 3 funções do admin atual, o mesmo índice, e a ausência de TUDO que ela cria (pelo nome que a migration usa)", async () => {
  const sql = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_15B}.sql`),
  );
  const mig = (await Deno.readTextFile(MIGRACAO_208)).replace(/\r\n/g, "\n");
  const migSem = mig
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
  const lista = (texto: string, abre: RegExp) => {
    const m = texto.match(abre);
    assert(m, `não achei a lista ${abre}`);
    return [...m[1].matchAll(/'([a-z_.]+)'/g)].map((x) => x[1]);
  };
  const colunasMig = lista(
    migSem,
    /FOREACH v_item IN ARRAY ARRAY\[([\s\S]*?)\] LOOP/,
  );
  const colunas15b = lista(
    sql,
    /unnest\(ARRAY\[([\s\S]*?)\]\) AS v\(item\)\s+WHERE NOT EXISTS/,
  );
  assertEquals(colunas15b.length, 16);
  assertEquals(colunas15b, colunasMig);
  // as três funções do admin atual
  for (const f of ["is_admin()", "is_admin_atual()", "rls_admin_atual()"]) {
    assertStringIncludes(sql, `'${f}'`);
    assertStringIncludes(migSem, `to_regprocedure('public.${f}')`);
  }
  // o gatilho da 203 tem de estar ATIVO e o índice tem o predicado que a migration exige
  assertStringIncludes(
    migSem,
    "tgname = 'tr_pedido_com_cupom_exige_a_chave_ligada'",
  );
  assertStringIncludes(
    sql,
    "t.tgname = 'tr_pedido_com_cupom_exige_a_chave_ligada'",
  );
  assertStringIncludes(migSem, "'idempotency_keyisnotnull'");
  assertStringIncludes(sql, "'idempotency_keyisnotnull'");
  assertStringIncludes(migSem, "marketplace_orders_chave_da_compra_unica");
  assertStringIncludes(sql, "marketplace_orders_chave_da_compra_unica");
  // a ausência de tudo que a migration cria, pelo nome dela
  for (const [naMig, naConsulta] of [
    [
      "ADD COLUMN IF NOT EXISTS alcance text NOT NULL DEFAULT 'codigo'",
      "a.attname = 'alcance'",
    ],
    [
      "conname = 'coupons_alcance_check'",
      "c.conname = 'coupons_alcance_check'",
    ],
    [
      "CREATE TABLE IF NOT EXISTS public.cupom_clientes",
      "to_regclass('public.cupom_clientes')",
    ],
    [
      "CREATE OR REPLACE FUNCTION public.cupons_do_checkout(",
      "p.proname = 'cupons_do_checkout'",
    ],
    [
      "CREATE OR REPLACE FUNCTION public.admin_cupom_clientes(",
      "p.proname = 'admin_cupom_clientes'",
    ],
    [
      "CREATE OR REPLACE FUNCTION public.admin_cupom_definir_clientes(",
      "p.proname = 'admin_cupom_definir_clientes'",
    ],
    [
      "CREATE OR REPLACE FUNCTION public.pedido_com_cupom_so_nasce_para_a_lista(",
      "p.proname = 'pedido_com_cupom_so_nasce_para_a_lista'",
    ],
    [
      "CREATE OR REPLACE TRIGGER tr_pedido_com_cupom_so_nasce_para_a_lista",
      "t.tgname = 'tr_pedido_com_cupom_so_nasce_para_a_lista'",
    ],
  ] as Array<[string, string]>) {
    assertStringIncludes(migSem, naMig);
    assertStringIncludes(sql, naConsulta);
  }
  // não ficou nenhuma peça nova sem linha de ausência: o que a migration cria é isto e só isto
  const criados = [
    ...migSem.matchAll(
      /CREATE (?:OR REPLACE )?(FUNCTION|TABLE|TRIGGER|INDEX)(?: IF NOT EXISTS)?(?: UNIQUE)? (?:public\.)?(\w+)/g,
    ),
  ]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
  assertEquals(criados, [
    "FUNCTION admin_cupom_clientes",
    "FUNCTION admin_cupom_definir_clientes",
    "FUNCTION cupons_do_checkout",
    "FUNCTION pedido_com_cupom_so_nasce_para_a_lista",
    "FUNCTION validate_coupon_secure_v2",
    "INDEX idx_cupom_clientes_user_id",
    "TABLE cupom_clientes",
    "TRIGGER tr_pedido_com_cupom_so_nasce_para_a_lista",
  ]);
});

/** Os corpos (prosrc) que a 20261208000000 define, recalculados do ARQUIVO da migration: o sha256 de cada um, em LF e em CRLF. */
async function corposDaMigration208() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  const lf = (await Deno.readTextFile(MIGRACAO_208)).replace(/\r\n/g, "\n");
  /** O texto entre `AS $tag$` e `$tag$;` da função cuja assinatura (texto puro) abre o CREATE OR REPLACE. */
  const corpo = (assinatura: string, tag: string) => {
    const ini = lf.indexOf(`CREATE OR REPLACE FUNCTION ${assinatura}`);
    assert(ini >= 0, `não achei ${assinatura} na migration 20261208000000`);
    const abre = lf.indexOf(`AS $${tag}$`, ini);
    assert(abre > ini, `não achei o corpo de ${assinatura}`);
    const comeco = abre + `AS $${tag}$`.length;
    const fim = lf.indexOf(`$${tag}$;`, comeco);
    assert(fim > comeco, `não achei o fim do corpo de ${assinatura}`);
    return lf.slice(comeco, fim);
  };
  const corpos: Record<string, string> = {
    validate_coupon_secure_v2: corpo(
      "public.validate_coupon_secure_v2(p_code text, p_subtotal numeric)",
      "",
    ),
    cupons_do_checkout: corpo(
      "public.cupons_do_checkout(p_subtotal numeric)",
      "lista",
    ),
    admin_cupom_clientes: corpo(
      "public.admin_cupom_clientes(p_coupon_id uuid)",
      "ler",
    ),
    admin_cupom_definir_clientes: corpo(
      "public.admin_cupom_definir_clientes(",
      "definir",
    ),
    pedido_com_cupom_so_nasce_para_a_lista: corpo(
      "public.pedido_com_cupom_so_nasce_para_a_lista()",
      "gatilho",
    ),
  };
  return {
    lf,
    hashes: Object.fromEntries(
      Object.entries(corpos).map(([nome, c]) => [
        nome,
        { lf: sha(c), crlf: sha(crlf(c)) },
      ]),
    ) as Record<string, { lf: string; crlf: string }>,
  };
}

Deno.test("15a — os hashes (sha256 do prosrc, LF e CRLF) das 5 funções são EXATAMENTE os que o arquivo da migration 20261208000000 desta árvore define; o `esperado` é o LF; a validação NÃO aceita o corpo da 203", async () => {
  const { hashes } = await corposDaMigration208();
  const h203 = await hashesDaMigration203();
  const limpo = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_15A}.sql`),
  );
  const hex = [...limpo.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
  const todos = Object.values(hashes).flatMap((x) => [x.lf, x.crlf]);
  assertEquals(todos.length, 10);
  assertEquals(new Set(todos).size, 10, "os dez hashes são distintos");
  // A validação aceita os corpos de duas sucessoras (LF e CRLF).
  const sucessoras = [
    h203.suc397LF,
    h203.suc397CRLF,
    h203.suc4058LF,
    h203.suc4058CRLF,
  ];
  assertEquals([...new Set(hex)].sort(), [...todos, ...sucessoras].sort());
  // cada função: o `esperado` é o LF e a linha aceita só os dois dela
  for (const [nome, x] of Object.entries(hashes)) {
    const i = limpo.indexOf(`'${nome}: corpo (sha256)'`);
    assert(i >= 0, `falta a linha do corpo de ${nome}`);
    const linha = limpo.slice(i, limpo.indexOf("UNION ALL", i));
    const sucessora = nome === "validate_coupon_secure_v2" ? sucessoras : [];
    assertEquals(
      [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
      [x.lf, x.lf, x.crlf, ...sucessora, x.lf],
      `${nome}: esperado LF, aceitos LF e CRLF (e só na validação, as sucessoras), resultado LF`,
    );
  }
  // a validação aceita SÓ o corpo da 208: o da 203 (e o do baseline antigo) reprovam aqui
  for (const proibido of [
    h203.novoLF,
    h203.novoCRLF,
    h203.baseLF,
    h203.baseCRLF,
  ])
    assert(!limpo.includes(proibido), `a 15a aceitaria ${proibido}`);
  // e são os mesmos dois literais do pós-voo da migration
  const { lf } = await corposDaMigration208();
  const pos = lf.match(
    /IF v_hash IS NULL OR v_hash NOT IN \(([^)]*)\) THEN\s+RAISE EXCEPTION 'POSVOO_20261208: validate_coupon_secure_v2/,
  );
  assert(pos, "não achei a lista de hashes do pós-voo da migration");
  assertEquals(
    [...pos[1].matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
    [
      hashes.validate_coupon_secure_v2.lf,
      hashes.validate_coupon_secure_v2.crlf,
    ],
  );
});

Deno.test("15a — o que a consulta ESPERA bate com o que a migration 20261208000000 faz (forma, permissões, política, CHECK, gatilho): cada esperado nasce do arquivo, não de memória", async () => {
  const sql = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_15A}.sql`),
  );
  const { lf } = await corposDaMigration208();
  const mig = lf
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
  /** O cabeçalho (entre o nome e o `AS $`) da função cuja assinatura (texto puro) abre o CREATE OR REPLACE. */
  const cabecalho = (assinatura: string) => {
    const ini = mig.indexOf(`CREATE OR REPLACE FUNCTION ${assinatura}`);
    assert(ini >= 0, `não achei o cabeçalho de ${assinatura}`);
    const fim = mig.indexOf("AS $", ini);
    assert(fim > ini, `não achei o fim do cabeçalho de ${assinatura}`);
    return mig.slice(ini, fim).replace(/\s+/g, " ");
  };
  // forma: linguagem, volatilidade, SECURITY DEFINER, search_path (do CABEÇALHO da função na migration)
  const formas: Array<[string, string, string[], string]> = [
    [
      "cupons_do_checkout: forma",
      "public.cupons_do_checkout(",
      [
        "LANGUAGE sql",
        "STABLE",
        "SECURITY DEFINER",
        "SET search_path = public",
        "RETURNS TABLE",
      ],
      "sql STABLE SECURITY DEFINER search_path=public -> record",
    ],
    [
      "admin_cupom_clientes: forma",
      "public.admin_cupom_clientes(",
      [
        "LANGUAGE plpgsql",
        "STABLE",
        "SECURITY DEFINER",
        "SET search_path = public",
        "RETURNS TABLE",
      ],
      "plpgsql STABLE SECURITY DEFINER search_path=public -> record",
    ],
    [
      "admin_cupom_definir_clientes: forma",
      "public.admin_cupom_definir_clientes(",
      [
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path = public",
        "RETURNS integer",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> integer",
    ],
    [
      "pedido_com_cupom_so_nasce_para_a_lista: forma",
      "public.pedido_com_cupom_so_nasce_para_a_lista()",
      [
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path = public",
        "RETURNS trigger",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> trigger",
    ],
    [
      "validate_coupon_secure_v2: forma",
      "public.validate_coupon_secure_v2(p_code text, p_subtotal numeric)",
      [
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path TO 'public'",
        "RETURNS jsonb",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> jsonb",
    ],
  ];
  for (const [item, assinatura, trechos, esperado] of formas) {
    const cab = cabecalho(assinatura);
    for (const t of trechos) assertStringIncludes(cab, t, `${item}: ${t}`);
    // sem STABLE no cabeçalho = VOLATILE (e vice-versa): a consulta e a migration dizem o mesmo
    assertEquals(
      cab.includes("STABLE"),
      esperado.includes(" STABLE "),
      `${item}: volatilidade`,
    );
    assertStringIncludes(sql, `'${item}', '${esperado}'`);
  }
  // permissões: o GRANT/REVOKE da migration é a fonte do `esperado` de EXECUTE
  assertStringIncludes(
    mig,
    "GRANT EXECUTE ON FUNCTION public.cupons_do_checkout(numeric) TO anon, authenticated, service_role;",
  );
  assertStringIncludes(
    sql,
    "'cupons_do_checkout: EXECUTE', 'PUBLIC=nao anon=sim authenticated=sim'",
  );
  for (const [f, esperado] of [
    [
      "admin_cupom_definir_clientes(uuid, uuid[])",
      "admin_cupom_definir_clientes: EXECUTE",
    ],
    ["admin_cupom_clientes(uuid)", "admin_cupom_clientes: EXECUTE"],
  ]) {
    assertStringIncludes(
      mig,
      `REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated;`,
    );
    assertStringIncludes(
      mig,
      `GRANT EXECUTE ON FUNCTION public.${f} TO authenticated, service_role;`,
    );
    assertStringIncludes(
      sql,
      `'${esperado}', 'PUBLIC=nao anon=nao authenticated=sim'`,
    );
  }
  assertStringIncludes(
    mig,
    "REVOKE ALL ON FUNCTION public.pedido_com_cupom_so_nasce_para_a_lista() FROM PUBLIC, anon, authenticated;",
  );
  assert(
    !/GRANT EXECUTE ON FUNCTION public\.pedido_com_cupom_so_nasce_para_a_lista/.test(
      mig,
    ),
    "a função do gatilho não recebe EXECUTE de ninguém",
  );
  assertStringIncludes(
    sql,
    "'pedido_com_cupom_so_nasce_para_a_lista: EXECUTE', 'PUBLIC=nao anon=nao authenticated=nao'",
  );
  assertStringIncludes(
    sql,
    "'validate_coupon_secure_v2: EXECUTE', 'PUBLIC=nao authenticated=sim'",
  );
  // a tabela: colunas, RLS, política e privilégios
  assertStringIncludes(
    mig,
    "ALTER TABLE public.cupom_clientes ENABLE ROW LEVEL SECURITY;",
  );
  assertStringIncludes(
    mig,
    "REVOKE ALL ON TABLE public.cupom_clientes FROM PUBLIC, anon, authenticated;",
  );
  assertStringIncludes(
    mig,
    "GRANT SELECT ON TABLE public.cupom_clientes TO authenticated;",
  );
  assertStringIncludes(
    sql,
    "'cupom_clientes: privilegios de authenticated', 'SELECT'",
  );
  assertStringIncludes(sql, "'cupom_clientes: privilegios de anon', 'nenhum'");
  assertStringIncludes(
    sql,
    "'cupom_clientes: privilegios de PUBLIC', 'nenhum'",
  );
  assert(
    /CREATE POLICY cupom_clientes_admin_select_policy\s+ON public\.cupom_clientes FOR SELECT\s+TO authenticated\s+USING \(\(SELECT public\.rls_admin_atual\(\)\)\);/.test(
      mig,
    ),
    "a política da migration é SELECT, para authenticated, com (SELECT public.rls_admin_atual())",
  );
  assertStringIncludes(
    sql,
    "'cupom_clientes_admin_select_policy SELECT {authenticated} PERMISSIVE'",
  );
  assertStringIncludes(
    sql,
    "p.policyname = 'cupom_clientes_admin_select_policy'",
  );
  assertStringIncludes(sql, "'(SELECT rls_admin_atual())'");
  assertStringIncludes(
    mig,
    "coupon_id uuid NOT NULL REFERENCES public.coupons (id) ON DELETE CASCADE",
  );
  assertStringIncludes(
    sql,
    "'coupon_id:uuid:true,user_id:uuid:true,criado_em:timestamp with time zone:true'",
  );
  assertStringIncludes(
    mig,
    "'coupon_id:uuid:true,user_id:uuid:true,criado_em:timestamp with time zone:true'",
  );
  // o CHECK e o default da coluna
  assertStringIncludes(
    mig,
    "CHECK (alcance IN ('codigo', 'vitrine', 'exclusivo'))",
  );
  assertStringIncludes(
    sql,
    "'checkalcance=anyarray[''codigo'',''vitrine'',''exclusivo'']'",
  );
  assertStringIncludes(
    mig,
    "ADD COLUMN IF NOT EXISTS alcance text NOT NULL DEFAULT 'codigo'",
  );
  assertStringIncludes(sql, "'text NOT NULL DEFAULT ''codigo''::text'");
  assertStringIncludes(mig, "'text|true|''codigo''::text'");
  // o gatilho: tempo, evento, WHEN, função e a ORDEM (o mesmo texto do pós-voo)
  assertStringIncludes(mig, "BEFORE INSERT ON public.marketplace_orders");
  assertStringIncludes(mig, "WHEN (NEW.coupon_id IS NOT NULL)");
  assertStringIncludes(
    mig,
    "EXECUTE FUNCTION public.pedido_com_cupom_so_nasce_para_a_lista();",
  );
  assertStringIncludes(
    mig,
    "'tr_pedido_com_cupom_exige_a_chave_ligada < tr_pedido_com_cupom_so_nasce_para_a_lista'",
  );
  assertStringIncludes(
    sql,
    "'tr_pedido_com_cupom_exige_a_chave_ligada < tr_pedido_com_cupom_so_nasce_para_a_lista'",
  );
  assertStringIncludes(mig, 'ORDER BY tgname COLLATE "C"');
  assertStringIncludes(sql, 'ORDER BY t.tgname COLLATE "C"');
  // o índice que o atalho de retentativa copia: o mesmo predicado do pré-voo
  assertStringIncludes(mig, "'idempotency_keyisnotnull'");
  assertStringIncludes(sql, "'idempotency_keyisnotnull'");
});

Deno.test("15a/15b — o rol de cada uma é de rol FECHADO no portão e as duas moram no menu; a 15a é a consulta do lote e a 15b a de ausência (nomes iguais aos do canais-de-backend.json quando o lote entrar)", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const { ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  for (const nome of [NOME_15A, NOME_15B]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assert(
      Object.keys(ROL_FECHADO_POR_CONSULTA).includes(nome),
      `${nome} sem rol em ROL_FECHADO_POR_CONSULTA`,
    );
  }
  assertEquals(
    [...CONSULTAS_DE_ROL_FECHADO].sort(),
    Object.keys(ROL_FECHADO_POR_CONSULTA).sort(),
  );
});

Deno.test("15a/15b — o rpc-ci.yml roda a prova viva do portão dos cupons do checkout no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const prova = "cupons-do-checkout-portao-viva";
  const linhas = bloqueante.split("\n");
  const k = linhas.indexOf(
    `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
  );
  assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
  assertEquals(
    linhas[k - 1],
    "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
  );
  assert(linhas[k - 2].startsWith("      - name: "));
  assert(
    bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
  );
  assert(!yaml.slice(inicioInformacional).includes(prova));
  // a prova da retentativa e da ida e volta (fase A) continua no mesmo job
  assertStringIncludes(
    bloqueante,
    "tests/banco/rodar-isolado.cjs tests/banco/cupons-do-checkout-viva.cjs",
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_15A}.sql`,
      `scripts/publicacao/consultas/${NOME_15B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 16a/16b (09/10/2026) — a PROVA DE OBJETOS do lote das migrations 20261209000000 (a foto da
// cobrança no cancelamento: tabela fechada, função e gatilho) e 20261210000000 (a vaga do cupom
// do PIX anulado volta em minutos: o auxiliar passa de 9 a 13 parâmetros, a RPC do checkout e a
// varredura leem a foto) em scripts/frota/canais-de-backend.json. A 16a é a consulta do lote
// (DEPOIS do apply); a 16b é a de ausência (ANTES). As duas são de ROL FECHADO. Estes testes
// medem o texto dos .sql contra as migrations DESTA árvore; a decisão de cada consulta num
// Postgres real está em tests/banco/cupom-pix-anulado-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_16A = "16a-conferir-pix-anulado-aplicado";
const NOME_16B = "16b-antes-pix-anulado-foto-ausente";

/** O que cada consulta de 16 pode ler: catálogo, o agendador e as CTEs da própria consulta. Nenhuma tabela de dados. */
const PERMITIDOS_16A = [
  "pg_attribute",
  "pg_attrdef",
  "pg_constraint",
  "pg_class",
  "pg_policy",
  "pg_trigger",
  "pg_proc",
  "pg_namespace",
  "pg_language",
  "unnest",
  "aclexplode",
  "cron.job",
  // CTEs desta consulta
  "tab",
  "col",
  "pk",
  "fk",
  "rel",
  "pol",
  "priv",
  "alvo",
  "fn",
  "gat",
  "gat_x",
  "vis",
  "rls",
  "agendado",
  "itens",
];
const PERMITIDOS_16B = [
  "pg_proc",
  "pg_namespace",
  "pg_attribute",
  "pg_trigger",
  "unnest",
  "cron.job",
  // CTEs desta consulta
  "tab",
  "faltam",
  "alvo",
  "fn",
  "vis",
  "rls",
  "agendado",
  "itens",
];

const { ROL_DA_16A, ROL_DA_16B } = require(SCRIPT);
for (const [nome, nItens, rol, permitidos] of [
  [NOME_16A, 32, ROL_DA_16A, PERMITIDOS_16A],
  [NOME_16B, 14, ROL_DA_16B, PERMITIDOS_16B],
] as Array<[string, number, string[], string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo (e o agendador, só jobname/schedule/active), saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo e cron.job: nenhuma tabela de dados (pedido, cupom, foto, cliente) e nenhuma coluna de cliente, de dinheiro ou do comando do job",
      () => {
        const ok = new Set(permitidos);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(
            ok.has(alvo),
            `lê de "${alvo}", que não é catálogo, cron.job nem CTE`,
          );
        assert(
          !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|amount|total|subtotal|discount|gateway_payment_id|payment_status|tentativas|metodo_online|paid_at|code|value|usage_count|command|username|database|nodename|jobid|return_message)\b/i.test(
            semTexto,
          ),
          "a consulta citaria dado pessoal, financeiro, da foto ou o comando do job fora de um literal",
        );
        // do agendador, só as três colunas que a linha do job usa
        const doJob = [...semTexto.matchAll(/\bj\.(\w+)/g)].map((m) => m[1]);
        assertEquals([...new Set(doJob)].sort(), [
          "active",
          "jobname",
          "schedule",
        ]);
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
      },
    );
  });
}

/** Os corpos (prosrc) que as migrations 20261205/06 (o ANTES) e 20261209/10 (o DEPOIS) definem, recalculados dos ARQUIVOS: o sha256 de cada um, em LF e em CRLF. */
async function hashesDoLote16() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  const ler = async (a: string) =>
    (await Deno.readTextFile(a)).replace(/\r\n/g, "\n");
  const corpoDe = (texto: string, cabecalho: string, tag: string) => {
    const ini = texto.indexOf(cabecalho);
    assert(ini >= 0, `não achei ${cabecalho}`);
    const abre = texto.indexOf(`AS ${tag}`, ini) + `AS ${tag}`.length;
    const fim = texto.indexOf(`${tag};`, abre);
    assert(fim > abre, `não achei o fim do corpo de ${cabecalho}`);
    return texto.slice(abre, fim);
  };
  const par = (c: string) => ({ lf: sha(c), crlf: sha(crlf(c)) });
  const foto = await ler(MIGRACAO_FOTO);
  const pix = await ler(MIGRACAO_PIX);
  const m205 = await ler(MIGRACAO_205);
  const m206 = await ler(MIGRACAO_206);
  const AUX = "CREATE OR REPLACE FUNCTION public.cupom__vaga_volta_em(";
  const RPC = "CREATE OR REPLACE FUNCTION public.vaga_do_cupom_presa(";
  const VAR =
    "CREATE OR REPLACE FUNCTION public.devolver_cupons_de_pedidos_mortos()";
  return {
    foto,
    pix,
    m205,
    m206,
    // o DEPOIS
    fotoFn: par(
      corpoDe(
        foto,
        "CREATE OR REPLACE FUNCTION public.pedido__foto_da_cobranca_ao_cancelar()",
        "$foto_da_cobranca$",
      ),
    ),
    auxNovo: par(corpoDe(pix, AUX, "$function$")),
    rpcNovo: par(corpoDe(pix, RPC, "$function$")),
    varNovo: par(corpoDe(pix, VAR, "$devolver_cupons_mortos$")),
    // o ANTES (os corpos de 1205/1206)
    aux1206: par(corpoDe(m206, AUX, "$function$")),
    rpc1205: par(corpoDe(m205, RPC, "$function$")),
    var1206: par(corpoDe(m206, VAR, "$devolver_cupons_mortos$")),
  };
}

Deno.test("16a/16b — os hashes são EXATAMENTE os dos corpos que os arquivos das migrations definem: a 16a só os de 20261209/20261210 (a função da foto, o auxiliar de 13 parâmetros, a RPC e a varredura novos), a 16b só os de 20261205/20261206; o `esperado` é o LF", async (t) => {
  const h = await hashesDoLote16();
  const sql16a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_16A}.sql`),
  );
  const sql16b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_16B}.sql`),
  );
  const hex64 = (sql: string) => [
    ...new Set([...sql.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1])),
  ];
  await t.step(
    "16a: só os 8 sha256 do DEPOIS (LF e CRLF), 8 distintos, cada LF como o `esperado` da sua linha",
    () => {
      const todos = [h.fotoFn, h.auxNovo, h.rpcNovo, h.varNovo].flatMap((x) => [
        x.lf,
        x.crlf,
      ]);
      assertEquals(new Set(todos).size, 8);
      assertEquals(hex64(sql16a).sort(), [...todos].sort());
      for (const [nome, x] of [
        ["pedido__foto_da_cobranca_ao_cancelar", h.fotoFn],
        ["cupom__vaga_volta_em", h.auxNovo],
        ["vaga_do_cupom_presa", h.rpcNovo],
        ["devolver_cupons_de_pedidos_mortos", h.varNovo],
      ] as Array<[string, { lf: string; crlf: string }]>) {
        const i = sql16a.indexOf(`'${nome}: corpo (sha256)'`);
        assert(i >= 0, `falta a linha do corpo de ${nome}`);
        const linha = sql16a.slice(i, sql16a.indexOf("UNION ALL", i));
        assertEquals(
          [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
          [x.lf, x.lf, x.crlf, x.lf],
          `${nome}: esperado LF, aceitos LF e CRLF, resultado LF`,
        );
      }
    },
  );
  await t.step(
    "16a: nenhum corpo do ANTES (1205/1206) é aceito (a consulta do DEPOIS reprova o estado de antes)",
    () => {
      for (const x of [h.aux1206, h.rpc1205, h.var1206])
        for (const proibido of [x.lf, x.crlf])
          assert(!sql16a.includes(proibido), `a 16a aceitaria ${proibido}`);
    },
  );
  await t.step(
    "16a: são os mesmos literais do pós-voo das migrations (a da foto: a função do gatilho; a de 20261210: as três funções)",
    () => {
      const posFoto = h.foto.slice(
        h.foto.indexOf("DO $posvoo_20261209$"),
        h.foto.indexOf("$posvoo_20261209$;"),
      );
      for (const x of [h.fotoFn.lf, h.fotoFn.crlf])
        assertStringIncludes(posFoto, `'${x}'`);
      const posPix = h.pix.slice(
        h.pix.indexOf("DO $posvoo_20261210$"),
        h.pix.indexOf("$posvoo_20261210$;"),
      );
      for (const x of [h.auxNovo, h.rpcNovo, h.varNovo])
        for (const y of [x.lf, x.crlf]) assertStringIncludes(posPix, `'${y}'`);
    },
  );
  await t.step(
    "16b: só os 6 sha256 do ANTES (auxiliar e varredura da 20261206, RPC da 20261205; LF e CRLF), cada LF como o `esperado` da sua linha, os MESMOS que o pré-voo da 20261210 aceita; nenhum do DEPOIS",
    () => {
      const antes = [h.aux1206, h.rpc1205, h.var1206].flatMap((x) => [
        x.lf,
        x.crlf,
      ]);
      assertEquals(hex64(sql16b).sort(), [...antes].sort());
      for (const [item, x] of [
        [
          "cupom__vaga_volta_em: corpo e o da 20261206000000 (sha256)",
          h.aux1206,
        ],
        [
          "vaga_do_cupom_presa: corpo e o da 20261205000000 (sha256)",
          h.rpc1205,
        ],
        [
          "devolver_cupons_de_pedidos_mortos: corpo e o da 20261206000000 (sha256)",
          h.var1206,
        ],
      ] as Array<[string, { lf: string; crlf: string }]>) {
        const i = sql16b.indexOf(`'${item}'`);
        assert(i >= 0, `falta a linha ${item}`);
        const linha = sql16b.slice(i, sql16b.indexOf("UNION ALL", i));
        assertEquals(
          [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
          [x.lf, x.lf, x.crlf, x.lf],
          `${item}: esperado LF, aceitos LF e CRLF, resultado LF`,
        );
      }
      for (const x of antes) assertStringIncludes(h.pix, `'${x}'`);
      for (const x of [h.auxNovo, h.rpcNovo, h.varNovo, h.fotoFn])
        for (const proibido of [x.lf, x.crlf])
          assert(!sql16b.includes(proibido), `a 16b aceitaria ${proibido}`);
    },
  );
});

Deno.test("16b — espelha o PRÉ-VOO das migrations 20261209 e 20261210: as mesmas colunas (e os tipos que a da foto confere), o auxiliar de 9 parâmetros, as sobrecargas e a AUSÊNCIA de TUDO que a da foto cria (pelo nome que a migration usa)", async () => {
  const h = await hashesDoLote16();
  const sql = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_16B}.sql`),
  );
  const semComentario = (texto: string) =>
    texto
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
  const foto = semComentario(h.foto);
  const pix = semComentario(h.pix);
  // as 6 colunas com tipo do pré-voo da foto
  const m1 = [
    ...foto
      .match(
        /\('id', 'uuid'\), \('status', 'text'\), \('gateway_payment_id', 'text'\),\s+\('tentativas_de_pagamento', 'integer'\), \('metodo_online', 'text'\),\s+\('payment_status', 'text'\)/,
      )![0]
      .matchAll(/\('([a-z_]+)', '([a-z]+)'\)/g),
  ].map((m) => `${m[1]}:${m[2]}`);
  assertEquals(m1, [
    "id:uuid",
    "status:text",
    "gateway_payment_id:text",
    "tentativas_de_pagamento:integer",
    "metodo_online:text",
    "payment_status:text",
  ]);
  // as 11 colunas (só existência) do pré-voo da 20261210
  const m2 = [
    ...pix
      .match(
        /SELECT \* FROM \(VALUES\s+\('id'\)([\s\S]*?)\) AS c\(coluna\)/,
      )![0]
      .matchAll(/\('([a-z_]+)'\)/g),
  ].map((m) => m[1]);
  assertEquals(m2.length, 11);
  // a lista da 16b = a união (com o tipo onde a da foto confere)
  const lista = [
    ...sql
      .match(/unnest\(ARRAY\[([\s\S]*?)\]\) AS v\(item\)/)![1]
      .matchAll(/'([a-z_]+):([a-z]*)'/g),
  ].map((m) => ({ coluna: m[1], tipo: m[2] }));
  const esperadas = new Map<string, string>();
  for (const x of m1) {
    const [c, tipo] = x.split(":");
    esperadas.set(c, tipo);
  }
  for (const c of m2) if (!esperadas.has(c)) esperadas.set(c, "");
  assertEquals(
    new Map(lista.map((x) => [x.coluna, x.tipo])),
    esperadas,
    "a 16b confere as colunas de AMBOS os pré-voos, com o tipo onde a migration da foto o confere",
  );
  assertEquals(lista.length, esperadas.size, "nenhuma coluna repetida");
  // o auxiliar de 9 parâmetros: o mesmo que a 20261210 apaga e o pré-voo dela aceita
  const nove =
    "cupom__vaga_volta_em(uuid,text,text,boolean,timestamptz,boolean,timestamptz,text,integer)";
  const treze =
    "cupom__vaga_volta_em(uuid,text,text,boolean,timestamptz,boolean,timestamptz,text,integer,text,integer,text,text)";
  assertStringIncludes(sql, `public.${nove}`);
  assertStringIncludes(sql, `public.${treze}`);
  assertStringIncludes(
    pix.replace(/ /g, ""),
    `DROPFUNCTIONIFEXISTSpublic.${nove}`.replace(/\s/g, ""),
  );
  // a ausência do que a migration da foto cria, pelo nome dela
  for (const [naMig, naConsulta] of [
    [
      "CREATE TABLE IF NOT EXISTS public.pedido_cobranca_ao_cancelar",
      "to_regclass('public.pedido_cobranca_ao_cancelar')",
    ],
    [
      "CREATE OR REPLACE FUNCTION public.pedido__foto_da_cobranca_ao_cancelar()",
      "p.proname = 'pedido__foto_da_cobranca_ao_cancelar'",
    ],
    [
      "CREATE OR REPLACE TRIGGER tr_pedido_foto_da_cobranca_ao_cancelar",
      "t.tgname = 'tr_pedido_foto_da_cobranca_ao_cancelar'",
    ],
  ] as Array<[string, string]>) {
    assertStringIncludes(foto, naMig);
    assertStringIncludes(sql, naConsulta);
  }
  // o que a migration da foto cria é isto e só isto: nenhuma peça nova sem linha de ausência
  const criados = [
    ...foto.matchAll(
      /CREATE (?:OR REPLACE )?(FUNCTION|TABLE|TRIGGER|INDEX)(?: IF NOT EXISTS)?(?: UNIQUE)? (?:public\.)?(\w+)/g,
    ),
  ]
    .map((m) => `${m[1]} ${m[2]}`)
    .sort();
  assertEquals(criados, [
    "FUNCTION pedido__foto_da_cobranca_ao_cancelar",
    "TABLE pedido_cobranca_ao_cancelar",
    "TRIGGER tr_pedido_foto_da_cobranca_ao_cancelar",
  ]);
  // o job da varredura (o mesmo nome da 12b e da 12a)
  assertStringIncludes(sql, "j.jobname = 'devolver-cupons-de-pedidos-mortos'");
});

Deno.test("16a — o que a consulta ESPERA bate com o que as migrations 20261209 e 20261210 fazem (tabela, permissões, gatilho, WHEN, forma e ACL das funções): cada esperado nasce do arquivo, não de memória", async () => {
  const h = await hashesDoLote16();
  const sql = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_16A}.sql`),
  );
  const semComentario = (texto: string) =>
    texto
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
  const foto = semComentario(h.foto);
  const pix = semComentario(h.pix);
  /** O cabeçalho (entre o nome e o `AS $`) da função cuja assinatura (texto puro) abre o CREATE OR REPLACE. */
  const cabecalho = (mig: string, assinatura: string) => {
    const ini = mig.indexOf(`CREATE OR REPLACE FUNCTION ${assinatura}`);
    assert(ini >= 0, `não achei o cabeçalho de ${assinatura}`);
    const fim = mig.indexOf("AS $", ini);
    assert(fim > ini, `não achei o fim do cabeçalho de ${assinatura}`);
    return mig.slice(ini, fim).replace(/\s+/g, " ");
  };
  // a tabela: a MESMA forma de colunas que o pré-voo da migration confere, e a chave e a FK
  const formaColunas =
    "order_id:uuid:true:,gateway_payment_id:text:false:,tentativas:integer:true:,metodo_online:text:false:,payment_status:text:false:,cancelado_em:timestamp with time zone:true:now()";
  assertStringIncludes(foto, `'${formaColunas}'`);
  assertStringIncludes(sql, `'${formaColunas}'`);
  assertStringIncludes(
    foto,
    "order_id uuid PRIMARY KEY REFERENCES public.marketplace_orders (id) ON DELETE CASCADE",
  );
  assertStringIncludes(
    sql,
    "'pedido_cobranca_ao_cancelar: chave primaria', 'order_id'",
  );
  assertStringIncludes(
    sql,
    "'pedido_cobranca_ao_cancelar: chave estrangeira', 'order_id -> marketplace_orders, ON DELETE CASCADE'",
  );
  assertStringIncludes(
    foto,
    "ALTER TABLE public.pedido_cobranca_ao_cancelar ENABLE ROW LEVEL SECURITY;",
  );
  assertStringIncludes(
    foto,
    "REVOKE ALL ON TABLE public.pedido_cobranca_ao_cancelar FROM PUBLIC, anon, authenticated, service_role;",
  );
  assert(
    !/CREATE POLICY/.test(foto),
    "a tabela da foto nasce sem NENHUMA política",
  );
  assertStringIncludes(
    sql,
    "'pedido_cobranca_ao_cancelar: seguranca por linha (RLS) ligada', 'sim'",
  );
  assertStringIncludes(
    sql,
    "'pedido_cobranca_ao_cancelar: politicas', 'nenhuma'",
  );
  assertStringIncludes(
    sql,
    "'pedido_cobranca_ao_cancelar: privilegios de PUBLIC, anon, authenticated e service_role', 'nenhum'",
  );
  // a forma das quatro funções (linguagem, volatilidade, SECURITY, search_path e retorno, do CABEÇALHO na migration)
  const formas: Array<[string, string, string, string[], string]> = [
    [
      "pedido__foto_da_cobranca_ao_cancelar: forma",
      foto,
      "public.pedido__foto_da_cobranca_ao_cancelar()",
      [
        "RETURNS trigger",
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path = public",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> trigger",
    ],
    [
      "cupom__vaga_volta_em: forma",
      pix,
      "public.cupom__vaga_volta_em(",
      [
        "RETURNS timestamptz",
        "LANGUAGE sql",
        "STABLE",
        "SET search_path = public",
      ],
      "sql STABLE SECURITY INVOKER search_path=public -> timestamp with time zone",
    ],
    [
      "vaga_do_cupom_presa: forma",
      pix,
      "public.vaga_do_cupom_presa(p_code text)",
      [
        "RETURNS jsonb",
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path = public",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> jsonb",
    ],
    [
      "devolver_cupons_de_pedidos_mortos: forma",
      pix,
      "public.devolver_cupons_de_pedidos_mortos()",
      [
        "RETURNS integer",
        "LANGUAGE plpgsql",
        "SECURITY DEFINER",
        "SET search_path TO 'public'",
      ],
      "plpgsql VOLATILE SECURITY DEFINER search_path=public -> integer",
    ],
  ];
  for (const [item, mig, assinatura, trechos, esperado] of formas) {
    const cab = cabecalho(mig, assinatura);
    for (const t of trechos) assertStringIncludes(cab, t, `${item}: ${t}`);
    assertEquals(
      cab.includes("STABLE"),
      esperado.includes(" STABLE "),
      `${item}: volatilidade`,
    );
    assertEquals(
      cab.includes("SECURITY DEFINER"),
      esperado.includes(" SECURITY DEFINER "),
      `${item}: SECURITY`,
    );
    assertStringIncludes(sql, `'${item}', '${esperado}'`);
  }
  // permissões: o REVOKE/GRANT das migrations é a fonte do `esperado` de EXECUTE
  assertStringIncludes(
    foto,
    "REVOKE ALL ON FUNCTION public.pedido__foto_da_cobranca_ao_cancelar() FROM PUBLIC, anon, authenticated, service_role;",
  );
  assert(
    !/GRANT EXECUTE ON FUNCTION public\.pedido__foto_da_cobranca_ao_cancelar/.test(
      foto,
    ),
    "a função do gatilho não recebe EXECUTE de ninguém",
  );
  assertStringIncludes(
    sql,
    "'pedido__foto_da_cobranca_ao_cancelar: EXECUTE para PUBLIC, anon, authenticated e service_role', 'nenhum'",
  );
  assertStringIncludes(
    pix,
    "REVOKE ALL ON FUNCTION public.cupom__vaga_volta_em(uuid, text, text, boolean, timestamptz, boolean, timestamptz, text, integer, text, integer, text, text) FROM PUBLIC, anon, authenticated, service_role;",
  );
  assertStringIncludes(
    sql,
    "'cupom__vaga_volta_em: EXECUTE para PUBLIC, anon, authenticated e service_role', 'nenhum'",
  );
  // a RPC mantém a ACL da 20261205 (CREATE OR REPLACE): só authenticated; a varredura, fechada para os três
  assertStringIncludes(
    pix,
    "NOT has_function_privilege('authenticated', to_regprocedure('public.vaga_do_cupom_presa(text)'), 'EXECUTE')",
  );
  assertStringIncludes(
    sql,
    "'vaga_do_cupom_presa: EXECUTE', 'PUBLIC=nao anon=nao authenticated=sim service_role=nao'",
  );
  assertStringIncludes(
    sql,
    "'devolver_cupons_de_pedidos_mortos: EXECUTE', 'PUBLIC=nao anon=nao authenticated=nao'",
  );
  // o gatilho: tempo, evento, coluna, WHEN, função e habilitado (o mesmo texto do pós-voo da foto)
  assertStringIncludes(
    foto,
    "AFTER UPDATE OF status ON public.marketplace_orders",
  );
  assertStringIncludes(foto, "FOR EACH ROW");
  assertStringIncludes(
    foto,
    "WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')",
  );
  assertStringIncludes(
    foto,
    "EXECUTE FUNCTION public.pedido__foto_da_cobranca_ao_cancelar();",
  );
  assertStringIncludes(foto, "t.tgtype = 17 AND t.tgenabled = 'O'");
  const quando =
    "new.status=''cancelled''::textandold.statusisdistinctfrom''cancelled''::text";
  assertStringIncludes(foto, `= '${quando}'`);
  assertStringIncludes(sql, `= '${quando}'`);
  assertStringIncludes(
    sql,
    "'AFTER UPDATE OF status FOR EACH ROW'",
    "momento, evento e coluna",
  );
  assertStringIncludes(
    sql,
    "'new.status = ''cancelled'' AND old.status IS DISTINCT FROM ''cancelled'''",
  );
  assertStringIncludes(
    sql,
    "'public.pedido__foto_da_cobranca_ao_cancelar()'",
    "função executada",
  );
  assertStringIncludes(
    sql,
    "t.tgname = 'tr_pedido_foto_da_cobranca_ao_cancelar'",
  );
  // o auxiliar de 13 parâmetros é o que a migration cria e o de 9 é o que ela apaga
  assertStringIncludes(
    pix,
    "DROP FUNCTION IF EXISTS public.cupom__vaga_volta_em(uuid, text, text, boolean, timestamptz, boolean, timestamptz, text, integer);",
  );
  assertStringIncludes(
    sql,
    "public.cupom__vaga_volta_em(uuid,text,text,boolean,timestamptz,boolean,timestamptz,text,integer,text,integer,text,text)",
  );
  assertStringIncludes(
    sql,
    "public.cupom__vaga_volta_em(uuid,text,text,boolean,timestamptz,boolean,timestamptz,text,integer)",
  );
  // o job da varredura: o mesmo nome e horário da 12a e da 20260901000000
  assertStringIncludes(sql, "j.jobname = 'devolver-cupons-de-pedidos-mortos'");
  assertStringIncludes(sql, "'ativo */15 * * * *'");
});

Deno.test("16a/16b — o rpc-ci.yml roda a prova viva do portão do PIX anulado no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const prova = "cupom-pix-anulado-portao-viva";
  const linhas = bloqueante.split("\n");
  const k = linhas.indexOf(
    `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
  );
  assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
  assertEquals(
    linhas[k - 1],
    "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
  );
  assert(linhas[k - 2].startsWith("      - name: "));
  assert(
    bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
  );
  assert(!yaml.slice(inicioInformacional).includes(prova));
  // a prova do comportamento (foto, vaga, ida e volta) continua no mesmo job, e o portão roda uma vez só
  assertStringIncludes(
    bloqueante,
    "tests/banco/rodar-isolado.cjs tests/banco/cupom-pix-anulado-viva.cjs",
  );
  assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_16A}.sql`,
      `scripts/publicacao/consultas/${NOME_16B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 17a/17b (09/10/2026) — a PROVA DE OBJETOS do lote das migrations 20261212000000 (o Início conta
// estoque baixo pela regra da loja: `painel_inicio`), 20261213000000 (o filtro de estoque baixo do
// admin: `get_admin_products_paged`) e 20261214000000 (o lucro do estoque só conta produto com
// custo: `get_admin_analytics_v2`) em scripts/frota/canais-de-backend.json. Cada uma só troca o
// CORPO de UMA função. A 17a é a consulta do lote (DEPOIS do apply); a 17b é a de ausência (ANTES).
// As duas são de ROL FECHADO. Estes testes medem o texto dos .sql contra as migrations DESTA
// árvore; a decisão de cada consulta num Postgres real fica com
// tests/banco/estoque-do-painel-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_17A = "17a-conferir-estoque-do-painel-aplicado";
const NOME_17B = "17b-antes-estoque-do-painel-corpos-vigentes";
const MIGRACAO_199 = `${MIGRATIONS_DIR}/20261199000000_portas_do_painel_exigem_admin_atual.sql`;
const MIGRACAO_BASELINE = `${MIGRATIONS_DIR}/20260806000000_baseline_do_schema_vivo.sql`;
const MIGRACAO_212 = `${MIGRATIONS_DIR}/20261212000000_o_inicio_conta_estoque_baixo_pela_regra_da_loja.sql`;
const MIGRACAO_213 = `${MIGRATIONS_DIR}/20261213000000_o_filtro_de_estoque_baixo_do_admin_segue_a_regra.sql`;
const MIGRACAO_234 = `${MIGRATIONS_DIR}/20261234000000_o_lucro_so_conta_produto_com_custo.sql`;
const MIGRACAO_242 = `${MIGRATIONS_DIR}/20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql`;
const MIGRACAO_214 = `${MIGRATIONS_DIR}/20261214000000_o_lucro_do_estoque_so_conta_produto_com_custo.sql`;
/** A SUCESSORA de painel_inicio (14/10/2026): o Início compara até a mesma hora. A 17a a aceita ao lado da 12. */
const MIGRACAO_228 = `${MIGRATIONS_DIR}/20261228000000_o_inicio_compara_ate_a_mesma_hora.sql`;
const MIGRACAO_390 = `${MIGRATIONS_DIR}/20261390000000_o_lucro_do_inicio_conta_o_mes_inteiro.sql`;
const MIGRACAO_398 = `${MIGRATIONS_DIR}/20261398000000_o_inicio_compara_o_mes_anterior_ate_a_mesma_hora.sql`;
const rollbackDe = (migracao: string) =>
  migracao.replace(
    "/supabase/migrations/",
    "/supabase/migrations/rollback-manual-",
  );

/** As três funções do lote, na ordem das linhas das consultas (analytics, products_paged, painel_inicio). */
const FUNCOES_17: Array<{
  nome: string;
  assinatura: string;
  antes: string;
  versaoAntes: string;
  cabecalhoAntes: string;
  depois: string;
  versaoDepois: string;
}> = [
  {
    nome: "get_admin_analytics_v2",
    assinatura: "public.get_admin_analytics_v2(integer)",
    antes: MIGRACAO_199,
    versaoAntes: "20261199000000",
    cabecalhoAntes:
      "CREATE OR REPLACE FUNCTION public.get_admin_analytics_v2(p_limit_days integer DEFAULT 90)",
    depois: MIGRACAO_214,
    versaoDepois: "20261214000000",
  },
  {
    nome: "get_admin_products_paged",
    assinatura:
      "public.get_admin_products_paged(text,text,text,text,integer,integer)",
    antes: MIGRACAO_BASELINE,
    versaoAntes: "20260806000000",
    cabecalhoAntes: "CREATE FUNCTION public.get_admin_products_paged(",
    depois: MIGRACAO_213,
    versaoDepois: "20261213000000",
  },
  {
    nome: "painel_inicio",
    assinatura: "public.painel_inicio()",
    antes: MIGRACAO_199,
    versaoAntes: "20261199000000",
    cabecalhoAntes: "CREATE OR REPLACE FUNCTION public.painel_inicio()",
    depois: MIGRACAO_212,
    versaoDepois: "20261212000000",
  },
];
/** O cabeçalho do CREATE OR REPLACE da função na migration do DEPOIS e no rollback dela. */
const cabecalhoDepois17 = (nome: string) =>
  `CREATE OR REPLACE FUNCTION public.${nome}(`;

/** O que cada consulta de 17 pode ler: SÓ catálogo e as CTEs da própria consulta. Nenhuma tabela de dados. */
const PERMITIDOS_17B = [
  "pg_proc",
  "pg_namespace",
  "pg_attribute",
  "unnest",
  "aclexplode",
  // CTEs desta consulta
  "alvo",
  "fn",
  "faltam",
  "itens",
];
const PERMITIDOS_17A = [...PERMITIDOS_17B, "pg_language"];

const { ROL_DA_17A, ROL_DA_17B } = require(SCRIPT);
for (const [nome, nItens, rol, permitidos] of [
  [NOME_17A, 14, ROL_DA_17A, PERMITIDOS_17A],
  [NOME_17B, 11, ROL_DA_17B, PERMITIDOS_17B],
] as Array<[string, number, string[], string[]]>) {
  Deno.test(`${nome} — no menu, UM SELECT só leitura sobre o catálogo, saída item/esperado/vivo/ok e rol fechado de ${nItens} itens`, async (t) => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
    await t.step("está no menu do workflow", async () => {
      const yaml = await Deno.readTextFile(WORKFLOW);
      const i = yaml.indexOf("consulta:");
      assert(i >= 0, "não achei a entrada `consulta`");
      assert(
        yaml.indexOf(`\n          - ${nome}\n`, i) > i,
        `falta a opção ${nome} no workflow`,
      );
    });
    await t.step(
      "um statement, começa por WITH, sem palavra de escrita nem SQL dinâmico, saída item/esperado/vivo/ok com as reprovadas primeiro",
      () => {
        assertEquals(contarStatements(sql), 1);
        assert(/^\s*WITH\b/i.test(limpo));
        assert(
          !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
            semTexto,
          ),
          "palavra de escrita fora de comentário/string",
        );
        assert(
          !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
            semTexto,
          ),
          "SQL dinâmico (ou leitura de arquivo)",
        );
        assert(
          /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
            limpo,
          ),
          "a saída final tem de ser item, esperado, vivo, ok, reprovadas primeiro",
        );
      },
    );
    await t.step(
      "SÓ catálogo: nenhum FROM/JOIN em produtos, product_variants ou outra tabela de dados, e nenhuma coluna de produto fora de um literal",
      () => {
        const ok = new Set(permitidos);
        const alvos = [
          ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
        ].map((m) => m[1].toLowerCase());
        assert(alvos.length > 0);
        for (const alvo of alvos)
          assert(ok.has(alvo), `lê de "${alvo}", que não é catálogo nem CTE`);
        assert(
          !alvos.some((a) => /produtos|product_variants/.test(a)),
          "lê a tabela de produtos",
        );
        assert(
          !/\b(produtos|product_variants|estoque|estoque_minimo|custo|preco_venda|stock_increment|ativo|active|deleted_at)\b/i.test(
            semTexto,
          ),
          "a consulta citaria uma tabela ou coluna de produto fora de um literal",
        );
        if (!permitidos.includes("pg_language"))
          assert(!/pg_language/.test(semTexto), "a 17b não lê pg_language");
      },
    );
    await t.step(
      `o rol fechado do código tem ${nItens} itens, sem repetição, é o contrato desta consulta, e CADA item aparece como literal no .sql (e só eles)`,
      () => {
        assertEquals(rol.length, nItens);
        assertEquals(new Set(rol).size, rol.length);
        assertEquals(
          Object.entries(ROL_FECHADO_POR_CONSULTA).find(
            ([n]) => n === nome,
          )?.[1],
          rol,
        );
        for (const item of rol)
          assertStringIncludes(
            limpo,
            `'${item}'`,
            `o item do rol "${item}" não existe no .sql`,
          );
        const doSql = [...limpo.matchAll(/SELECT\s+'([^']+)',/g)].map(
          (m) => m[1],
        );
        assertEquals(
          doSql.length,
          nItens,
          `o .sql monta ${nItens} linhas de resultado`,
        );
        for (const item of doSql)
          assert(
            rol.includes(item),
            `o .sql monta "${item}" e o rol do código não o tem`,
          );
        // as linhas por função vêm na ordem analytics, products_paged, painel_inicio
        const primeira = FUNCOES_17.map((f) =>
          doSql.findIndex((i) => i.startsWith(`${f.nome}: `)),
        );
        assert(
          primeira.every((x, k) => x > 0 && (k === 0 || x > primeira[k - 1])),
          `ordem das funções no .sql: ${primeira.join(", ")}`,
        );
        // por função: sobrecargas, EXECUTE, corpo (e forma, só na 17a)
        const porFuncao = nItens === 14 ? 4 : 3;
        for (const f of FUNCOES_17)
          assertEquals(
            rol.filter((i) => i.startsWith(`${f.nome}: `)).length,
            porFuncao,
            f.nome,
          );
      },
    );
  });
}

/** Os corpos (prosrc) que o lote 17 troca, recalculados dos ARQUIVOS: o ANTES (20261199 e a baseline), o DEPOIS
 * (20261212/13/14) e o que cada rollback-manual devolve; de cada um o sha256 em LF e em CRLF e o md5 do LF. */
async function hashesDoLote17() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const crlf = (s: string) => s.replace(/\n/g, "\r\n");
  const ler = async (a: string) =>
    (await Deno.readTextFile(a)).replace(/\r\n/g, "\n");
  /** O texto entre o `AS $$` e o `$$;` da função cujo cabeçalho abre o CREATE. */
  const corpoDe = (texto: string, cabecalho: string) => {
    const ini = texto.indexOf(cabecalho);
    assert(ini >= 0, `não achei ${cabecalho}`);
    assertEquals(
      texto.indexOf(cabecalho, ini + 1),
      -1,
      `${cabecalho} definida duas vezes no mesmo arquivo`,
    );
    const abre = texto.indexOf("AS $$", ini) + "AS $$".length;
    const fim = texto.indexOf("$$;", abre);
    assert(fim > abre, `não achei o fim do corpo de ${cabecalho}`);
    return texto.slice(abre, fim);
  };
  const tres = (c: string) => ({
    lf: sha(c),
    crlf: sha(crlf(c)),
    md5: md5(c),
    corpo: c,
  });
  const porFuncao = new Map<
    string,
    {
      antes: ReturnType<typeof tres>;
      depois: ReturnType<typeof tres>;
      rollback: ReturnType<typeof tres>;
      textoDepois: string;
      textoRollback: string;
    }
  >();
  for (const f of FUNCOES_17) {
    const textoDepois = await ler(f.depois);
    const textoRollback = await ler(rollbackDe(f.depois));
    porFuncao.set(f.nome, {
      antes: tres(corpoDe(await ler(f.antes), f.cabecalhoAntes)),
      depois: tres(corpoDe(textoDepois, cabecalhoDepois17(f.nome))),
      rollback: tres(corpoDe(textoRollback, cabecalhoDepois17(f.nome))),
      textoDepois,
      textoRollback,
    });
  }
  return porFuncao;
}

/** O lado (ANTES ou DEPOIS) dos hashes de uma função. */
const doLado = <T>(x: { antes: T; depois: T }, lado: "antes" | "depois") =>
  lado === "depois" ? x.depois : x.antes;

/** A linha do .sql (do literal do item até o próximo UNION ALL ou o fim do `itens`). */
function linhaDoItem(sql: string, item: string): string {
  const i = sql.indexOf(`'${item}'`);
  assert(i >= 0, `falta a linha ${item}`);
  const fim = sql.indexOf("UNION ALL", i);
  return sql.slice(i, fim > i ? fim : sql.indexOf("\n)\nSELECT item", i));
}

Deno.test("17a/17b — os hashes são EXATAMENTE os dos corpos que os arquivos definem: a 17a só os do DEPOIS (20261212/13/14), a 17b só os do ANTES (20261199 e a baseline); o `esperado` é o LF; e cruzam com os pré-voos, os rollbacks e a 8e", async (t) => {
  const h = await hashesDoLote17();
  const sql17a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17A}.sql`),
  );
  const sql17b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17B}.sql`),
  );
  const hex64 = (sql: string) => [
    ...new Set([...sql.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1])),
  ];
  // o pino do que foi medido em 09/10/2026 (a tabela do plano do lote 17)
  await t.step("os md5 são os medidos no plano", () => {
    assertEquals(
      FUNCOES_17.map((f) => [
        f.nome,
        h.get(f.nome)?.antes.md5,
        h.get(f.nome)?.depois.md5,
      ]),
      [
        [
          "get_admin_analytics_v2",
          "6abc7e44b0aae3b2e542e87daf055451",
          "0a5f8c75bbeeda3777a6a7326a0e281c",
        ],
        [
          "get_admin_products_paged",
          "1d5a5544dd55c78ba4dc729755916754",
          "d3a111d95dabb52efe7af6f3ce66fb7e",
        ],
        [
          "painel_inicio",
          "ebcafff0ad5efbb70391a2cc93a14247",
          "f11d22d076c59ab54d1beb280954dd15",
        ],
      ],
    );
  });
  // O corpo da sucessora de painel_inicio (a 20261228): a 17a o aceita ao lado do da 12 (LF e CRLF);
  // a 17b (o ANTES) nunca.
  const textoSucessora = (await Deno.readTextFile(MIGRACAO_228)).replace(
    /\r\n/g,
    "\n",
  );
  const iniSucessora = textoSucessora.indexOf(
    cabecalhoDepois17("painel_inicio"),
  );
  assert(iniSucessora >= 0, "a 20261228 não define painel_inicio");
  const abreSucessora =
    textoSucessora.indexOf("AS $$", iniSucessora) + "AS $$".length;
  const corpoSucessora = textoSucessora.slice(
    abreSucessora,
    textoSucessora.indexOf("$$;", abreSucessora),
  );
  const { createHash: criarHash } = require("node:crypto");
  const shaSucessora = {
    lf: criarHash("sha256").update(corpoSucessora, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpoSucessora.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // O corpo da sucessora da sucessora de painel_inicio (a 20261390, o lucro do Início conta o mês inteiro):
  // a 17a o aceita ao lado do da 12 e do da 28 (LF e CRLF); a 17b (o ANTES) nunca.
  const texto390 = (await Deno.readTextFile(MIGRACAO_390)).replace(
    /\r\n/g,
    "\n",
  );
  const ini390 = texto390.indexOf(cabecalhoDepois17("painel_inicio"));
  assert(ini390 >= 0, "a 20261390 não define painel_inicio");
  const abre390 = texto390.indexOf("AS $$", ini390) + "AS $$".length;
  const corpo390 = texto390.slice(abre390, texto390.indexOf("$$;", abre390));
  const shaSucessora390 = {
    lf: criarHash("sha256").update(corpo390, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo390.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // O corpo da sucessora da sucessora da sucessora de painel_inicio (a 20261398, o Início compara o mês anterior até a mesma hora):
  // a 17a o aceita ao lado dos de antes (LF e CRLF); a 17b (o ANTES) nunca.
  const texto398 = (await Deno.readTextFile(MIGRACAO_398)).replace(
    /\r\n/g,
    "\n",
  );
  const ini398 = texto398.indexOf(cabecalhoDepois17("painel_inicio"));
  assert(ini398 >= 0, "a 20261398 não define painel_inicio");
  const abre398 = texto398.indexOf("AS $$", ini398) + "AS $$".length;
  const corpo398 = texto398.slice(abre398, texto398.indexOf("$$;", abre398));
  const shaSucessora398 = {
    lf: criarHash("sha256").update(corpo398, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo398.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // A sucessora da 398 em painel_inicio (a 20261399300000, o estorno em andamento não é conta vencida): a 17a a aceita também (LF e CRLF); a 17b (o ANTES) nunca.
  const texto3993 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399300000_o_estorno_em_andamento_nao_e_conta_vencida.sql`,
    )
  ).replace(/\r\n/g, "\n");
  const ini3993 = texto3993.indexOf(cabecalhoDepois17("painel_inicio"));
  assert(ini3993 >= 0, "a 20261399300000 não define painel_inicio");
  const abre3993 = texto3993.indexOf("AS $$", ini3993) + "AS $$".length;
  const corpo3993 = texto3993.slice(
    abre3993,
    texto3993.indexOf("$$;", abre3993),
  );
  const shaSucessora3993 = {
    lf: criarHash("sha256").update(corpo3993, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3993.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // A sucessora da 3993 em painel_inicio (a 20261402000000, o Início mostra o dinheiro a devolver e a margem do Financeiro): a 17a a aceita também (LF e CRLF); a 17b (o ANTES) nunca.
  const texto1402 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql`,
    )
  ).replace(/\r\n/g, "\n");
  const ini1402 = texto1402.indexOf(cabecalhoDepois17("painel_inicio"));
  assert(ini1402 >= 0, "a 20261402000000 não define painel_inicio");
  const abre1402 = texto1402.indexOf("AS $$", ini1402) + "AS $$".length;
  const corpo1402 = texto1402.slice(
    abre1402,
    texto1402.indexOf("$$;", abre1402),
  );
  const shaSucessora1402 = {
    lf: criarHash("sha256").update(corpo1402, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1402.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // A sucessora da 1402 em painel_inicio (a 20261688000000, o Início desconta o que pode já ter saído): a 17a a aceita também (LF e CRLF); a 17b nunca.
  const texto1688 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261688000000_o_inicio_desconta_o_que_pode_ja_ter_saido.sql`,
    )
  ).replace(/\r\n/g, "\n");
  const ini1688 = texto1688.indexOf(cabecalhoDepois17("painel_inicio"));
  assert(ini1688 >= 0, "a 20261688000000 não define painel_inicio");
  const abre1688 = texto1688.indexOf("AS $$", ini1688) + "AS $$".length;
  const corpo1688 = texto1688.slice(
    abre1688,
    texto1688.indexOf("$$;", abre1688),
  );
  const shaSucessora1688 = {
    lf: criarHash("sha256").update(corpo1688, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1688.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // O corpo da sucessora de get_admin_analytics_v2 (a 20261234, o lucro só conta produto com custo):
  // a 17a o aceita ao lado do da 14 (LF e CRLF); a 17b (o ANTES) nunca.
  const textoSucessoraAn = (await Deno.readTextFile(MIGRACAO_234)).replace(
    /\r\n/g,
    "\n",
  );
  const iniSucessoraAn = textoSucessoraAn.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(iniSucessoraAn >= 0, "a 20261234 não define get_admin_analytics_v2");
  const abreSucessoraAn =
    textoSucessoraAn.indexOf("AS $$", iniSucessoraAn) + "AS $$".length;
  const corpoSucessoraAn = textoSucessoraAn.slice(
    abreSucessoraAn,
    textoSucessoraAn.indexOf("$$;", abreSucessoraAn),
  );
  const shaSucessoraAn = {
    lf: criarHash("sha256").update(corpoSucessoraAn, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpoSucessoraAn.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // E o da sucessora DESTA (a 20261242, o lucro usa o custo do dia da venda): a 17a o aceita também (LF e CRLF).
  const textoSucessora42 = (await Deno.readTextFile(MIGRACAO_242)).replace(
    /\r\n/g,
    "\n",
  );
  const iniSucessora42 = textoSucessora42.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(iniSucessora42 >= 0, "a 20261242 não define get_admin_analytics_v2");
  const abreSucessora42 =
    textoSucessora42.indexOf("AS $$", iniSucessora42) + "AS $$".length;
  const corpoSucessora42 = textoSucessora42.slice(
    abreSucessora42,
    textoSucessora42.indexOf("$$;", abreSucessora42),
  );
  const shaSucessora42 = {
    lf: criarHash("sha256").update(corpoSucessora42, "utf8").digest("hex"),
    crlf: criarHash("sha256")
      .update(corpoSucessora42.replace(/\n/g, "\r\n"), "utf8")
      .digest("hex"),
  };
  // A 45 sucede a 42: deriva os hashes LF/CRLF do corpo real, como os elos anteriores.
  const texto45 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261245000000_o_lucro_desconta_o_cupom_do_pedido.sql`,
    )
  ).replace(/\r\n/g, "\n");
  const ini45 = texto45.indexOf(cabecalhoDepois17("get_admin_analytics_v2"));
  assert(ini45 >= 0);
  const abre45 = texto45.indexOf("AS $$", ini45) + 5;
  const corpo45 = texto45.slice(abre45, texto45.indexOf("$$;", abre45));
  const shaSucessora45 = {
    lf: criarHash("sha256").update(corpo45).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo45.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  const texto50 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261250000000_o_faturamento_potencial_conta_todo_o_estoque.sql`,
    )
  ).replace(/\r/g, "");
  const ini50 = texto50.indexOf(cabecalhoDepois17("get_admin_analytics_v2"));
  assert(ini50 >= 0);
  const abre50 = texto50.indexOf("AS $$", ini50) + 5;
  const corpo50 = texto50.slice(abre50, texto50.indexOf("$$;", abre50));
  const texto51 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261251000000_o_lucro_do_estoque_usa_o_preco_da_variante.sql`,
    )
  ).replace(/\r/g, "");
  const ini51 = texto51.indexOf(cabecalhoDepois17("get_admin_analytics_v2"));
  assert(ini51 >= 0);
  const abre51 = texto51.indexOf("AS $$", ini51) + 5;
  const corpo51 = texto51.slice(abre51, texto51.indexOf("$$;", abre51));
  const shaSucessora51 = {
    lf: criarHash("sha256").update(corpo51).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo51.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261399970000 (o ranking de lucro desconta a devolucao e o estorno) sucede a 251 em get_admin_analytics_v2.
  const texto3997 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399970000_o_ranking_de_lucro_desconta_a_devolucao.sql`,
    )
  ).replace(/\r/g, "");
  const ini3997 = texto3997.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini3997 >= 0);
  const abre3997 = texto3997.indexOf("AS $$", ini3997) + 5;
  const corpo3997 = texto3997.slice(
    abre3997,
    texto3997.indexOf("$$;", abre3997),
  );
  const shaSucessora3997 = {
    lf: criarHash("sha256").update(corpo3997).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3997.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261399994000 (o item "Nao veio" fica com a cliente no ranking de lucro) sucede a 3997 em get_admin_analytics_v2.
  const texto3994 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399994000_o_item_que_nao_veio_fica_com_a_cliente_no_ranking_de_lucro.sql`,
    )
  ).replace(/\r/g, "");
  const ini3994 = texto3994.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini3994 >= 0);
  const abre3994 = texto3994.indexOf("AS $$", ini3994) + 5;
  const corpo3994 = texto3994.slice(
    abre3994,
    texto3994.indexOf("$$;", abre3994),
  );
  const shaSucessora3994 = {
    lf: criarHash("sha256").update(corpo3994).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3994.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261399995000 (o lucro do ranking casa com o Financeiro) sucede a 3994 em get_admin_analytics_v2.
  const texto3995 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399995000_o_lucro_do_ranking_casa_com_o_financeiro_pedido_a_pedido.sql`,
    )
  ).replace(/\r/g, "");
  const ini3995 = texto3995.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini3995 >= 0);
  const abre3995 = texto3995.indexOf("AS $$", ini3995) + 5;
  const corpo3995 = texto3995.slice(
    abre3995,
    texto3995.indexOf("$$;", abre3995),
  );
  const shaSucessora3995 = {
    lf: criarHash("sha256").update(corpo3995).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3995.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261659000000 (o vale-troca nao e dinheiro no ranking de lucro) sucede a 3995 em get_admin_analytics_v2.
  const texto1659 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261659000000_a_peca_de_produto_excluido_fica_fora_e_o_vale_nao_e_dinheiro.sql`,
    )
  ).replace(/\r/g, "");
  const ini1659 = texto1659.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini1659 >= 0);
  const abre1659 = texto1659.indexOf("AS $$", ini1659) + 5;
  const corpo1659 = texto1659.slice(
    abre1659,
    texto1659.indexOf("$$;", abre1659),
  );
  const shaSucessora1659 = {
    lf: criarHash("sha256").update(corpo1659).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1659.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261662000000 (so o reembolso que saiu conta, e o frete de ida so quando foi devolvido) sucede a 1659 em get_admin_analytics_v2.
  const texto1662 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261662000000_o_frete_de_ida_so_sai_do_lucro_quando_foi_devolvido.sql`,
    )
  ).replace(/\r/g, "");
  const ini1662 = texto1662.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini1662 >= 0);
  const abre1662 = texto1662.indexOf("AS $$", ini1662) + 5;
  const corpo1662 = texto1662.slice(
    abre1662,
    texto1662.indexOf("$$;", abre1662),
  );
  const shaSucessora1662 = {
    lf: criarHash("sha256").update(corpo1662).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1662.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 1678 sucede a 1662 no cálculo do residual de estorno.
  const texto1678 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261678000000_o_lucro_desconta_as_saidas_distintas.sql`,
    )
  ).replace(/\r/g, "");
  const ini1678 = texto1678.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini1678 >= 0);
  const abre1678 = texto1678.indexOf("AS $$", ini1678) + 5;
  const corpo1678 = texto1678.slice(
    abre1678,
    texto1678.indexOf("$$;", abre1678),
  );
  const shaSucessora1678 = {
    lf: criarHash("sha256").update(corpo1678).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1678.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 1683 sucede a 1678: soma a peca entregue na troca ao ranking e ao grafico.
  const texto1683 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261683000000_a_troca_baixa_do_estoque_a_peca_entregue.sql`,
    )
  ).replace(/\r/g, "");
  const ini1683 = texto1683.indexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini1683 >= 0);
  const abre1683 = texto1683.indexOf("AS $$", ini1683) + 5;
  const corpo1683 = texto1683.slice(
    abre1683,
    texto1683.indexOf("$$;", abre1683),
  );
  const shaSucessora1683 = {
    lf: criarHash("sha256").update(corpo1683).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1683.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A 20261712000000 (os numeros do CRM e do painel fecham com a lista) sucede a 1683 no analytics: a 17a a aceita tambem (LF e CRLF); a 17b nunca.
  const texto1712 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql`,
    )
  ).replace(/\r/g, "");
  const ini1712 = texto1712.lastIndexOf(
    cabecalhoDepois17("get_admin_analytics_v2"),
  );
  assert(ini1712 >= 0);
  const abre1712 = texto1712.indexOf("AS $$", ini1712) + 5;
  const corpo1712 = texto1712.slice(
    abre1712,
    texto1712.indexOf("$$;", abre1712),
  );
  const shaSucessora1712 = {
    lf: criarHash("sha256").update(corpo1712).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo1712.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  const shaSucessora50 = {
    lf: criarHash("sha256").update(corpo50).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo50.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A sucessora de get_admin_products_paged (a 20261381, o ex-admin perde o acesso na hora): a 17a a aceita
  // ao lado do da 13 (LF e CRLF); a 17b (o ANTES) nunca.
  const texto81 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261381000000_ex_admin_perde_o_acesso_na_hora_no_resto_do_painel.sql`,
    )
  ).replace(/\r/g, "");
  const ini81 = texto81.indexOf(
    "CREATE OR REPLACE FUNCTION public.get_admin_products_paged(",
  );
  assert(ini81 >= 0, "a 20261381 não define get_admin_products_paged");
  const abre81 =
    texto81.indexOf("AS $function$", ini81) + "AS $function$".length;
  const corpo81 = texto81.slice(abre81, texto81.indexOf("$function$", abre81));
  const shaSucessora81 = {
    lf: criarHash("sha256").update(corpo81).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo81.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A sucessora da 81 (a 20261385, a busca de produtos do painel acha pelo codigo de barras e da variacao): a 17a a aceita
  // tambem (LF e CRLF); a 17b (o ANTES) nunca.
  const texto85 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261385000000_a_busca_de_produtos_do_painel_acha_pelo_codigo_de_barras_e_da_variacao.sql`,
    )
  ).replace(/\r/g, "");
  const ini85 = texto85.indexOf(
    "CREATE OR REPLACE FUNCTION public.get_admin_products_paged(",
  );
  assert(ini85 >= 0, "a 20261385 não define get_admin_products_paged");
  const abre85 =
    texto85.indexOf("AS $function$", ini85) + "AS $function$".length;
  const corpo85 = texto85.slice(abre85, texto85.indexOf("$function$", abre85));
  const shaSucessora85 = {
    lf: criarHash("sha256").update(corpo85).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo85.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A sucessora da 85 (a 20261399200000, a busca de produtos acha por palavras): a 17a a aceita também (LF e CRLF); a 17b (o ANTES) nunca.
  const texto3992 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399200000_a_busca_de_produtos_do_painel_acha_por_palavras.sql`,
    )
  ).replace(/\r/g, "");
  const ini3992 = texto3992.indexOf(
    "CREATE OR REPLACE FUNCTION public.get_admin_products_paged(",
  );
  assert(ini3992 >= 0, "a 20261399200000 não define get_admin_products_paged");
  const abre3992 =
    texto3992.indexOf("AS $function$", ini3992) + "AS $function$".length;
  const corpo3992 = texto3992.slice(
    abre3992,
    texto3992.indexOf("$function$", abre3992),
  );
  const shaSucessora3992 = {
    lf: criarHash("sha256").update(corpo3992).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3992.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  // A sucessora da 3992 (a 20261399980000, as listas do painel desempatam por id): a 17a a aceita também (LF e CRLF); a 17b (o ANTES) nunca.
  const texto3998 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261399980000_as_listas_do_painel_nao_repetem_nem_escondem_ninguem_entre_as_paginas.sql`,
    )
  ).replace(/\r/g, "");
  const ini3998 = texto3998.indexOf(
    "CREATE OR REPLACE FUNCTION public.get_admin_products_paged(",
  );
  assert(ini3998 >= 0, "a 20261399980000 não define get_admin_products_paged");
  const abre3998 =
    texto3998.indexOf("AS $function$", ini3998) + "AS $function$".length;
  const corpo3998 = texto3998.slice(
    abre3998,
    texto3998.indexOf("$function$", abre3998),
  );
  const shaSucessora3998 = {
    lf: criarHash("sha256").update(corpo3998).digest("hex"),
    crlf: criarHash("sha256")
      .update(corpo3998.replace(/\n/g, "\r\n"))
      .digest("hex"),
  };
  for (const [nome, sql, lado, outro, rotulo] of [
    [NOME_17A, sql17a, "depois", "antes", "do DEPOIS"],
    [NOME_17B, sql17b, "antes", "depois", "do ANTES"],
  ] as Array<[string, string, "antes" | "depois", "antes" | "depois", string]>)
    await t.step(
      `${nome}: só os 6 sha256 ${rotulo} (LF e CRLF)${lado === "depois" ? " mais os 12 da sucessora de painel_inicio (a 20261228, a 20261390, a 20261398, a 20261399300000, a 20261402000000 e a 20261688000000) e os 6 da de get_admin_analytics_v2 (a 20261234, a 20261242 e a 20261245) e os 8 da de get_admin_products_paged (a 20261381, a 20261385, a 20261399200000 e a 20261399980000)" : ""}, distintos, cada linha [LF esperado, LF e CRLF aceitos, LF no vivo]; nenhum do outro lado`,
      () => {
        const todos = FUNCOES_17.flatMap((f) => {
          const x = doLado(h.get(f.nome)!, lado);
          return [x.lf, x.crlf];
        });
        const aceitosExtras =
          lado === "depois"
            ? [
                shaSucessora.lf,
                shaSucessora.crlf,
                shaSucessora390.lf,
                shaSucessora390.crlf,
                shaSucessora398.lf,
                shaSucessora398.crlf,
                shaSucessora3993.lf,
                shaSucessora3993.crlf,
                shaSucessora1402.lf,
                shaSucessora1402.crlf,
                shaSucessora1688.lf,
                shaSucessora1688.crlf,
                shaSucessoraAn.lf,
                shaSucessoraAn.crlf,
                shaSucessora42.lf,
                shaSucessora42.crlf,
                shaSucessora45.lf,
                shaSucessora45.crlf,
                shaSucessora50.lf,
                shaSucessora50.crlf,
                shaSucessora51.lf,
                shaSucessora51.crlf,
                shaSucessora3997.lf,
                shaSucessora3997.crlf,
                shaSucessora3994.lf,
                shaSucessora3994.crlf,
                shaSucessora3995.lf,
                shaSucessora3995.crlf,
                shaSucessora1659.lf,
                shaSucessora1659.crlf,
                shaSucessora1662.lf,
                shaSucessora1662.crlf,
                shaSucessora1678.lf,
                shaSucessora1678.crlf,
                shaSucessora1683.lf,
                shaSucessora1683.crlf,
                shaSucessora1712.lf,
                shaSucessora1712.crlf,
                shaSucessora81.lf,
                shaSucessora81.crlf,
                shaSucessora85.lf,
                shaSucessora85.crlf,
                shaSucessora3992.lf,
                shaSucessora3992.crlf,
                shaSucessora3998.lf,
                shaSucessora3998.crlf,
              ]
            : [];
        assertEquals(new Set(todos).size, 6);
        assertEquals(
          new Set([...todos, ...aceitosExtras]).size,
          6 + aceitosExtras.length,
        );
        assertEquals(hex64(sql).sort(), [...todos, ...aceitosExtras].sort());
        for (const f of FUNCOES_17) {
          const x = doLado(h.get(f.nome)!, lado);
          const versao = lado === "depois" ? f.versaoDepois : f.versaoAntes;
          const linha = linhaDoItem(
            sql,
            `${f.nome}: corpo e o da ${versao} (sha256)`,
          );
          assertEquals(
            [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
            lado === "depois" && f.nome === "painel_inicio"
              ? [
                  x.lf,
                  x.lf,
                  x.crlf,
                  shaSucessora.lf,
                  shaSucessora.crlf,
                  shaSucessora390.lf,
                  shaSucessora390.crlf,
                  shaSucessora398.lf,
                  shaSucessora398.crlf,
                  shaSucessora3993.lf,
                  shaSucessora3993.crlf,
                  shaSucessora1402.lf,
                  shaSucessora1402.crlf,
                  shaSucessora1688.lf,
                  shaSucessora1688.crlf,
                  x.lf,
                ]
              : lado === "depois" && f.nome === "get_admin_analytics_v2"
                ? [
                    x.lf,
                    x.lf,
                    x.crlf,
                    shaSucessoraAn.lf,
                    shaSucessoraAn.crlf,
                    shaSucessora42.lf,
                    shaSucessora42.crlf,
                    shaSucessora45.lf,
                    shaSucessora45.crlf,
                    shaSucessora50.lf,
                    shaSucessora50.crlf,
                    shaSucessora51.lf,
                    shaSucessora51.crlf,
                    shaSucessora3997.lf,
                    shaSucessora3997.crlf,
                    shaSucessora3994.lf,
                    shaSucessora3994.crlf,
                    shaSucessora3995.lf,
                    shaSucessora3995.crlf,
                    shaSucessora1659.lf,
                    shaSucessora1659.crlf,
                    shaSucessora1662.lf,
                    shaSucessora1662.crlf,
                    shaSucessora1678.lf,
                    shaSucessora1678.crlf,
                    shaSucessora1683.lf,
                    shaSucessora1683.crlf,
                    shaSucessora1712.lf,
                    shaSucessora1712.crlf,
                    x.lf,
                  ]
                : lado === "depois" && f.nome === "get_admin_products_paged"
                  ? [
                      x.lf,
                      x.lf,
                      x.crlf,
                      shaSucessora81.lf,
                      shaSucessora81.crlf,
                      shaSucessora85.lf,
                      shaSucessora85.crlf,
                      shaSucessora3992.lf,
                      shaSucessora3992.crlf,
                      shaSucessora3998.lf,
                      shaSucessora3998.crlf,
                      x.lf,
                    ]
                  : [x.lf, x.lf, x.crlf, x.lf],
            `${f.nome}: esperado LF, aceitos LF e CRLF (e, no painel e no analytics, o da sucessora), resultado LF`,
          );
          assertStringIncludes(
            linha,
            `FROM fn f WHERE f.nome = '${f.nome}'), 'AUSENTE')`,
            `${f.nome}: a linha do corpo lê a SUA função e diz AUSENTE se ela sumir`,
          );
          const y = doLado(h.get(f.nome)!, outro);
          for (const proibido of [y.lf, y.crlf])
            assert(!sql.includes(proibido), `${nome} aceitaria ${proibido}`);
          if (lado === "antes")
            for (const proibido of [
              shaSucessora.lf,
              shaSucessora.crlf,
              shaSucessora390.lf,
              shaSucessora390.crlf,
              shaSucessora398.lf,
              shaSucessora398.crlf,
              shaSucessora3993.lf,
              shaSucessora3993.crlf,
              shaSucessora1402.lf,
              shaSucessora1402.crlf,
              shaSucessora1688.lf,
              shaSucessora1688.crlf,
              shaSucessoraAn.lf,
              shaSucessoraAn.crlf,
              shaSucessora42.lf,
              shaSucessora42.crlf,
              shaSucessora45.lf,
              shaSucessora45.crlf,
              shaSucessora3997.lf,
              shaSucessora3997.crlf,
              shaSucessora3994.lf,
              shaSucessora3994.crlf,
              shaSucessora3995.lf,
              shaSucessora3995.crlf,
              shaSucessora1659.lf,
              shaSucessora1659.crlf,
              shaSucessora1662.lf,
              shaSucessora1662.crlf,
              shaSucessora1678.lf,
              shaSucessora1678.crlf,
              shaSucessora1683.lf,
              shaSucessora1683.crlf,
              shaSucessora1712.lf,
              shaSucessora1712.crlf,
              shaSucessora81.lf,
              shaSucessora81.crlf,
              shaSucessora85.lf,
              shaSucessora85.crlf,
              shaSucessora3992.lf,
              shaSucessora3992.crlf,
              shaSucessora3998.lf,
              shaSucessora3998.crlf,
            ])
              assert(!sql.includes(proibido), `${nome} aceitaria a sucessora`);
        }
      },
    );
  await t.step(
    "cada migration do lote: o pré-voo cita (assinatura, md5 do ANTES, md5 do DEPOIS); o rollback exige o md5 do DEPOIS e devolve o corpo do ANTES (o mesmo sha256 que a 17b espera)",
    () => {
      for (const f of FUNCOES_17) {
        const x = h.get(f.nome)!;
        assertStringIncludes(
          x.textoDepois,
          `('${f.assinatura}', '${x.antes.md5}', '${x.depois.md5}')`,
          `${f.nome}: o pré-voo não cita (vigente, desta)`,
        );
        assertStringIncludes(
          x.textoDepois,
          "AS esperado(assinatura, hash_vigente, hash_desta)",
        );
        assertStringIncludes(
          x.textoRollback,
          `('${f.assinatura}', '${x.depois.md5}')`,
          `${f.nome}: o pré-voo do rollback não exige o corpo desta`,
        );
        assertEquals(x.rollback.corpo, x.antes.corpo, `${f.nome}: rollback`);
        assertEquals(x.rollback.lf, x.antes.lf);
        assertStringIncludes(
          linhaDoItem(
            sql17b,
            `${f.nome}: corpo e o da ${f.versaoAntes} (sha256)`,
          ),
          `'${x.rollback.lf}'`,
        );
        assert(x.antes.md5 !== x.depois.md5, `${f.nome}: o corpo não muda`);
      }
    },
  );
  await t.step(
    "o md5 do DEPOIS de painel_inicio e de get_admin_analytics_v2 é o do CTE `sucessoras` da 8e (a 8e segue POSITIVA depois do lote)",
    async () => {
      const sql8e = await Deno.readTextFile(
        `${CONSULTAS_DIR}/8e-conferir-92-a-202-aplicado.sql`,
      );
      for (const f of FUNCOES_17.filter(
        (x) => x.nome !== "get_admin_products_paged",
      )) {
        assertStringIncludes(
          sql8e,
          `('${f.nome}', '${h.get(f.nome)!.depois.md5}', '${f.versaoDepois}')`,
        );
        assertStringIncludes(
          sql8e,
          `('${f.nome}', '${h.get(f.nome)!.antes.md5}')`,
          `${f.nome}: o final da 8e é o corpo da 99`,
        );
      }
      assert(
        !sql8e.includes("get_admin_products_paged"),
        "a 8e não conhece get_admin_products_paged (fora das 61)",
      );
    },
  );
});

Deno.test("17a/17b — o que as consultas ESPERAM nasce dos arquivos: forma pelo cabeçalho, nenhuma permissão mexida pelo lote, EXECUTE pelas migrations que fixam a ACL, assinaturas dos pré-voos e as colunas que os trechos novos leem", async (t) => {
  const h = await hashesDoLote17();
  const sql17a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17A}.sql`),
  );
  const sql17b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17B}.sql`),
  );
  const semComentario = (texto: string) =>
    texto
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
  /** O cabeçalho (do CREATE até o `AS $`) da função. */
  const cabecalho = (mig: string, abre: string) => {
    const ini = mig.indexOf(abre);
    assert(ini >= 0, `não achei o cabeçalho de ${abre}`);
    const fim = mig.indexOf("AS $", ini);
    assert(fim > ini, `não achei o fim do cabeçalho de ${abre}`);
    return mig.slice(ini, fim).replace(/\s+/g, " ");
  };
  /** A forma que a consulta imprime (linguagem, volatilidade, SECURITY, search_path e retorno), lida do cabeçalho. */
  const formaDoCabecalho = (cab: string) => {
    const lang = /\bLANGUAGE (\w+)/.exec(cab)?.[1];
    const ret = /\bRETURNS "?(\w+)"?/.exec(cab)?.[1];
    const sp = /\bSET search_path TO (.+?) ?$/.exec(cab)?.[1];
    assert(lang && ret && sp, `cabeçalho incompleto: ${cab}`);
    const vol = /\bIMMUTABLE\b/.test(cab)
      ? "IMMUTABLE"
      : /\bSTABLE\b/.test(cab)
        ? "STABLE"
        : "VOLATILE";
    const sec = /\bSECURITY DEFINER\b/.test(cab)
      ? "SECURITY DEFINER"
      : "SECURITY INVOKER";
    const caminho = sp
      .split(",")
      .map((s) => s.trim().replace(/^'(.*)'$/, "$1"))
      .join(", ");
    return `${lang} ${vol} ${sec} search_path=${caminho} -> ${ret}`;
  };
  await t.step(
    "17a: a forma de cada função é a do cabeçalho do DEPOIS, igual à do ANTES (o lote só troca o corpo)",
    async () => {
      const medidas: string[] = [];
      for (const f of FUNCOES_17) {
        const depois = formaDoCabecalho(
          cabecalho(h.get(f.nome)!.textoDepois, cabecalhoDepois17(f.nome)),
        );
        const antes = formaDoCabecalho(
          cabecalho(
            (await Deno.readTextFile(f.antes)).replace(/\r\n/g, "\n"),
            f.cabecalhoAntes,
          ),
        );
        assertEquals(depois, antes, `${f.nome}: a forma muda no lote`);
        const rb = formaDoCabecalho(
          cabecalho(h.get(f.nome)!.textoRollback, cabecalhoDepois17(f.nome)),
        );
        assertEquals(rb, antes, `${f.nome}: a forma muda no rollback`);
        assertStringIncludes(
          sql17a,
          `SELECT '${f.nome}: forma', '${depois}',`,
          `${f.nome}: forma`,
        );
        medidas.push(depois);
      }
      // o pino do que foi medido em 09/10/2026
      assertEquals(medidas, [
        "plpgsql VOLATILE SECURITY DEFINER search_path=public -> json",
        "plpgsql VOLATILE SECURITY DEFINER search_path=public, extensions -> jsonb",
        "plpgsql STABLE SECURITY DEFINER search_path=public -> jsonb",
      ]);
      assert(!sql17b.includes(": forma'"), "a 17b não tem linha de forma");
    },
  );
  await t.step(
    "as migrations do lote e os rollbacks NÃO têm GRANT, REVOKE nem OWNER (CREATE OR REPLACE preserva dono e ACL)",
    () => {
      for (const f of FUNCOES_17) {
        const x = h.get(f.nome)!;
        for (const [arq, texto] of [
          [f.depois, x.textoDepois],
          [rollbackDe(f.depois), x.textoRollback],
        ]) {
          const codigo = semComentario(texto);
          assert(
            !/\b(GRANT|REVOKE)\b|OWNER TO|SECURITY INVOKER|DROP FUNCTION/i.test(
              codigo,
            ),
            `${arq} mexe em permissão, dono, SECURITY ou recria a função`,
          );
          assertEquals(
            [...codigo.matchAll(/CREATE OR REPLACE FUNCTION/g)].length,
            1,
            `${arq}: uma função só`,
          );
        }
      }
    },
  );
  await t.step(
    "EXECUTE `PUBLIC=nao anon=nao authenticated=sim` nas três: painel_inicio pela 20261178, analytics e products_paged pela 20261090500000 e pelo ALVO de db-prove-grants-convergem.cjs; nenhuma migration depois mexe na ACL delas",
    async () => {
      const m178 = semComentario(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261178000000_o_crm_e_o_inicio_leem_a_loja.sql`,
        ),
      );
      const bloco = m178.slice(
        m178.indexOf("DO $grants$"),
        m178.indexOf("$grants$;"),
      );
      assertStringIncludes(bloco, "'public.painel_inicio()'");
      assertStringIncludes(
        bloco,
        "EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_sig);",
      );
      assertStringIncludes(
        bloco,
        "EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_sig);",
      );
      const m905 = semComentario(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261090500000_a_loja_clonada_nasce_com_os_mesmos_grants.sql`,
        ),
      );
      for (const assinatura of [
        "public.get_admin_analytics_v2(integer)",
        "public.get_admin_products_paged(text,text,text,text,integer,integer)",
      ]) {
        assertStringIncludes(
          m905,
          `REVOKE EXECUTE ON FUNCTION ${assinatura} FROM PUBLIC, anon;`,
        );
      }
      const prova = await Deno.readTextFile(
        `${RAIZ}/scripts/db-prove-grants-convergem.cjs`,
      );
      const alvo = prova.slice(
        prova.indexOf("const ALVO = {"),
        prova.indexOf("\n};", prova.indexOf("const ALVO = {")),
      );
      for (const chave of [
        "get_admin_analytics_v2(integer)",
        "get_admin_products_paged(text,text,text,text,integer,integer)",
      ])
        assertStringIncludes(
          alvo.replace(/\s+/g, " "),
          `"${chave}": { PUBLIC: false, anon: false, authenticated: true, }`,
        );
      // depois das âncoras, nenhuma migration (fora rollback) concede, revoga ou recria
      const ancora: Record<string, string> = {
        painel_inicio: "20261178000000",
        get_admin_analytics_v2: "20261090500000",
        get_admin_products_paged: "20261090500000",
      };
      for await (const e of Deno.readDir(MIGRATIONS_DIR)) {
        if (!e.isFile || !/^\d{14}_.*\.sql$/.test(e.name)) continue;
        const texto = semComentario(
          await Deno.readTextFile(`${MIGRATIONS_DIR}/${e.name}`),
        );
        for (const f of FUNCOES_17) {
          if (e.name.slice(0, 14) <= ancora[f.nome]) continue;
          // por statement: GRANT/REVOKE/DROP que cite a função, direto ou no laço de assinaturas (como o da 20261178)
          const mexe = texto
            .split(";")
            .some(
              (st) =>
                /\b(GRANT|REVOKE|DROP FUNCTION)\b/i.test(st) &&
                [...st.matchAll(/\b[a-z_0-9]+\b/g)].some(
                  (m) => m[0] === f.nome,
                ),
            );
          assert(!mexe, `${e.name} mexe na ACL de ${f.nome}`);
        }
      }
      for (const sql of [sql17a, sql17b])
        for (const f of FUNCOES_17)
          assertStringIncludes(
            sql,
            `SELECT '${f.nome}: EXECUTE', 'PUBLIC=nao anon=nao authenticated=sim',`,
          );
    },
  );
  await t.step(
    "as assinaturas do CTE `alvo` são EXATAMENTE as dos pré-voos; sobrecargas contadas por nome em public, esperado 1",
    () => {
      for (const sql of [sql17a, sql17b]) {
        const alvo = sql.slice(sql.indexOf("alvo(nome, assinatura) AS ("));
        const pares = [
          ...alvo
            .slice(0, alvo.indexOf("\n), "))
            .matchAll(/\('([a-z_0-9]+)', '([^']+)'\)/g),
        ].map((m) => [m[1], m[2]]);
        assertEquals(
          pares,
          FUNCOES_17.map((f) => [f.nome, f.assinatura]),
        );
        for (const f of FUNCOES_17) {
          assertStringIncludes(
            h.get(f.nome)!.textoDepois,
            `('${f.assinatura}', '`,
          );
          assertStringIncludes(sql, `SELECT '${f.nome}: sobrecargas', '1',`);
        }
        assertStringIncludes(
          sql,
          "LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)",
        );
        assertStringIncludes(
          sql,
          "WHERE n.nspname = 'public' AND q.proname = t.nome",
        );
      }
    },
  );
  await t.step(
    "as 10 colunas da linha de colunas são EXATAMENTE as que as linhas que mudam nos corpos leem (produtos e product_variants)",
    () => {
      const lidas = new Set<string>();
      for (const f of FUNCOES_17) {
        const x = h.get(f.nome)!;
        const antes = new Set(x.antes.corpo.split("\n"));
        const novas = x.depois.corpo
          .split("\n")
          .filter((l) => !antes.has(l) && !/^\s*--/.test(l));
        assert(novas.length > 0, `${f.nome}: nenhuma linha muda`);
        for (const l of novas) {
          for (const m of l.matchAll(/\bpv\.(\w+)/g))
            lidas.add(`product_variants.${m[1]}`);
          for (const m of l.matchAll(/\bp\.(\w+)/g))
            lidas.add(`produtos.${m[1]}`);
        }
        if (f.nome === "get_admin_analytics_v2") {
          // a linha nova lê o CTE `estoque_efetivo`, que tira cada coluna de produtos (o estoque é o efetivo)
          assertEquals(novas.length, 1, novas.join("\n"));
          const nomes = [...novas[0].matchAll(/\b([a-z_]+)\b/g)].map(
            (m) => m[1],
          );
          assertEquals(nomes, ["preco_venda", "estoque", "custo"]);
          const cte = x.depois.corpo.slice(
            x.depois.corpo.indexOf("WITH estoque_efetivo AS ("),
          );
          const fonte = cte.slice(0, cte.indexOf("\n    )\n"));
          assertStringIncludes(fonte, "FROM public.produtos p");
          for (const c of nomes) {
            assert(
              [...fonte.matchAll(/\bp\.(\w+)/g)].some((m) => m[1] === c),
              `estoque_efetivo não tira ${c} de produtos`,
            );
            lidas.add(`produtos.${c}`);
          }
        }
      }
      const esperadas = [
        "product_variants.active",
        "product_variants.product_id",
        "product_variants.stock_increment",
        "produtos.ativo",
        "produtos.custo",
        "produtos.deleted_at",
        "produtos.estoque",
        "produtos.estoque_minimo",
        "produtos.id",
        "produtos.preco_venda",
      ];
      assertEquals([...lidas].sort(), esperadas);
      for (const sql of [sql17a, sql17b]) {
        const lista = [
          ...sql
            .match(/unnest\(ARRAY\[([\s\S]*?)\]\) AS v\(item\)/)![1]
            .matchAll(/'([a-z_]+\.[a-z_]+)'/g),
        ].map((m) => m[1]);
        assertEquals([...lista].sort(), esperadas);
        assertEquals(lista.length, 10, "nenhuma coluna repetida");
        assertStringIncludes(
          sql,
          "SELECT 'produtos e product_variants: colunas que os corpos novos leem', 'EXISTEM',",
        );
        assertStringIncludes(sql, "AND a.attnum > 0 AND NOT a.attisdropped");
        assertStringIncludes(
          sql,
          "to_regclass('public.' || split_part(v.item, '.', 1))",
        );
      }
    },
  );
  await t.step(
    "os cabeçalhos citam a prova viva e este teste; a 17a avisa da cadeia futura e a 17b é a de ausência",
    async () => {
      const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17A}.sql`);
      const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_17B}.sql`);
      for (const txt of [a, b]) {
        assertStringIncludes(
          txt,
          "tests/banco/estoque-do-painel-portao-viva.cjs",
        );
        assertStringIncludes(txt, "tests/ci_conferir_banco_test.ts");
        assertStringIncludes(txt, "scripts/frota/canais-de-backend.json");
        assertStringIncludes(txt, "LIMITES");
      }
      assertStringIncludes(a, "CADEIA FUTURA");
      assertStringIncludes(a, "atualiza a 17a");
      assertStringIncludes(b, "ausenciaConfirmadaPor");
    },
  );
});

Deno.test("17a/17b — o rpc-ci.yml roda a prova viva do portão do estoque do painel no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const prova = "estoque-do-painel-portao-viva";
  const linhas = bloqueante.split("\n");
  const k = linhas.indexOf(
    `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
  );
  assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
  assertEquals(
    linhas[k - 1],
    "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
  );
  assertEquals(
    linhas[k - 2],
    "      - name: Prova viva do portao do estoque do painel (consultas 17a e 17b)",
  );
  assert(
    bloqueante.indexOf(linhas.at(k) ?? "") > bloqueante.indexOf("id: aplica"),
  );
  assert(!yaml.slice(inicioInformacional).includes(prova));
  // o portão roda uma vez só, e o arquivo da prova existe
  assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
  assert(
    (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
    `tests/banco/${prova}.cjs não existe`,
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_17A}.sql`,
      `scripts/publicacao/consultas/${NOME_17B}.sql`,
      "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 18a (10/10/2026) — INVENTARIO DE PORTAS (auditoria de pagamento e seguranca, tarefa A2). Consulta
// de LEITURA, de rol ABERTO (nao e portao de release): lista, por tipo/objeto/detalhe, o que o visitante
// sem login (anon) e o cliente logado (authenticated) alcancam no banco de cada loja — funcoes com
// EXECUTE, views sem security_invoker, politicas de RLS para PUBLIC/anon, o registro de migrations
// recente, o cartao (so as chaves), os buckets e as politicas de storage, o realtime e as permissoes
// padrao de funcao. Nao entra em ROL_FECHADO_POR_CONSULTA de proposito (nao tem coluna `ok`: quem
// decide e a pessoa que le a tabela, e o portao da release nunca a trata como prova).
const NOME_18A = "18a-inventario-de-portas";
Deno.test(`${NOME_18A} — no menu, UM SELECT so leitura, saida tipo/objeto/detalhe, os 8 blocos do plano, so catalogo (e as 3 leituras nomeadas) e nenhum dado pessoal`, async (t) => {
  const { contarStatements, veredictoDaConsulta } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_18A}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  await t.step("esta no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "nao achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${NOME_18A}\n`, i) > i,
      `falta a opcao ${NOME_18A} no workflow`,
    );
  });
  await t.step(
    "um statement, comeca por WITH, sem palavra de escrita, sem SQL dinamico alem da UMA leitura fixa do cartao",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentario/string",
      );
      assert(
        !/\b(EXECUTE|dblink\w*|format|pg_read_file|lo_import|pg_sleep)\b/i.test(
          semTexto,
        ),
        "SQL dinamico, leitura de arquivo ou espera",
      );
      // O cartao e lido por query_to_xml (a tabela pode nao existir numa loja atrasada: a consulta
      // tem de dizer AUSENTE em vez de quebrar inteira). A UNICA chamada tem o SELECT fixo como
      // literal, so as tres colunas de configuracao, e so roda depois de to_regclass confirmar a tabela.
      const dinamicos = [...limpo.matchAll(/query_to_xml\s*\(/gi)];
      assertEquals(dinamicos.length, 1, "query_to_xml so uma vez");
      assert(
        /CASE WHEN to_regclass\('public\.config_pagamento_cartao'\) IS NOT NULL\s+THEN query_to_xml\(\s*'SELECT credito, debito, parcelas_max FROM public\.config_pagamento_cartao',\s*false, true, ''\s*\)/.test(
          limpo,
        ),
        "a leitura do cartao tem de ser o literal fixo, atras do to_regclass",
      );
    },
  );
  await t.step("a saida final e tipo, objeto, detalhe, em ordem fixa", () => {
    assert(
      /SELECT tipo, objeto, detalhe\s+FROM r\s+ORDER BY ordem, objeto, detalhe;/.test(
        limpo,
      ),
      "a saida final tem de ser tipo, objeto, detalhe, com ORDER BY ordem, objeto, detalhe",
    );
  });
  await t.step(
    "cobre os 8 blocos do plano (e os controles), cada um com o seu tipo",
    () => {
      for (const tipo of [
        "controle",
        "funcao",
        "view",
        "tabela",
        "politica",
        "migration",
        "cartao",
        "bucket",
        "politica-storage",
        "realtime",
        "acl-padrao",
      ])
        assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
    },
  );
  await t.step(
    "bloco 1 (funcoes): EXECUTE de PUBLIC/anon/authenticated, prosecdef, provolatile, retorno, proconfig, md5 do corpo (sem CR) e as quatro citacoes",
    () => {
      for (const parte of [
        "has_function_privilege",
        "aclexplode",
        "acldefault('f'",
        "prosecdef",
        "provolatile",
        "prorettype",
        "proconfig",
        "md5(replace(f.prosrc, chr(13), ''))",
        "is_admin_atual",
        "is_admin",
        "auth.uid",
        "service_role",
      ])
        assertStringIncludes(limpo, parte, `falta ${parte}`);
      // funcao de extensao e do sistema ficam de fora
      assertStringIncludes(limpo, "deptype = 'e'");
      assertStringIncludes(limpo, "'pg_catalog'::regnamespace");
    },
  );
  await t.step(
    "bloco 2 (views): so view/matview de public sem security_invoker e com SELECT para anon ou authenticated (inclusive por coluna)",
    () => {
      assertStringIncludes(limpo, "security_invoker");
      assertStringIncludes(limpo, "relkind IN ('v', 'm')");
      assertStringIncludes(limpo, "has_any_column_privilege");
    },
  );
  await t.step(
    "bloco 3 (tabelas): RLS ligada/forcada, privilegios e politicas com papel public/anon com md5 do qual",
    () => {
      for (const parte of [
        "relrowsecurity",
        "relforcerowsecurity",
        "pg_policy",
        "polroles",
        "md5(pg_get_expr(pol.polqual, pol.polrelid))",
      ])
        assertStringIncludes(limpo, parte, `falta ${parte}`);
    },
  );
  await t.step(
    "bloco 4 (migrations): so versoes >= 20261180 e so a versao e o nome",
    () => {
      assert(
        /FROM supabase_migrations\.schema_migrations m\s+WHERE m\.version >= '20261180'/.test(
          limpo,
        ),
        "o registro tem de ser lido com version >= '20261180'",
      );
    },
  );
  await t.step(
    "blocos 6, 7 e 8: buckets (publico, limite, mime), politicas de storage.objects, realtime com relreplident e pg_default_acl das funcoes",
    () => {
      for (const parte of [
        "FROM storage.buckets",
        "file_size_limit",
        "allowed_mime_types",
        "nspname = 'storage'",
        "relname = 'objects'",
        "pg_publication_tables",
        "relreplident",
        "pg_default_acl",
        "defaclobjtype = 'f'",
      ])
        assertStringIncludes(limpo, parte, `falta ${parte}`);
    },
  );
  await t.step(
    "so catalogo + as tres leituras nomeadas: nenhuma tabela de dados do app, nenhuma coluna de pessoa ou de gateway",
    () => {
      const permitidos = new Set([
        "pg_proc",
        "pg_depend",
        "pg_class",
        "pg_namespace",
        "pg_policy",
        "pg_publication_tables",
        "pg_default_acl",
        "unnest",
        "aclexplode",
        "supabase_migrations.schema_migrations",
        "storage.buckets",
      ]);
      const ctes = new Set(
        [
          ...semTexto.matchAll(
            // eslint-disable-next-line security/detect-unsafe-regex -- o grupo opcional roda no máximo uma vez, `\w+` e `\(` não se sobrepõem, e a entrada é SQL do próprio repositório
            /(?:\bWITH|,)\s+(\w+)\s*(?:\([^)]*\))?\s+AS\s*\(/gi,
          ),
        ].map((m) => m[1].toLowerCase()),
      );
      const alvos = [
        ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
      ].map((m) => m[1].toLowerCase());
      assert(alvos.length > 0);
      for (const alvo of alvos)
        assert(
          permitidos.has(alvo) || ctes.has(alvo),
          `lê de "${alvo}", que nao e catalogo, CTE nem uma das leituras nomeadas`,
        );
      assert(
        !/\b(customer_name|customer_data|user_id|email|telefone|phone|endereco|address|cpf|full_name|gateway_payment_id|updated_by)\b/i.test(
          semTexto,
        ),
        "a 18a leria dado pessoal ou de gateway",
      );
    },
  );
  await t.step(
    "nao e consulta de rol fechado: o portao da release nunca a trata como prova (sem coluna ok, sem entrada em ROL_FECHADO_POR_CONSULTA)",
    () => {
      const { ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
      assert(!Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_18A));
      assertEquals(
        veredictoDaConsulta({
          consulta: NOME_18A,
          ref: "ref",
          sha: "sha",
          linhas: [{ tipo: "funcao", objeto: "public.x()", detalhe: "d" }],
        }),
        null,
      );
    },
  );
});

// 22m (12/10/2026) — MEDICAO das portas pequenas do banco, antes de escrever as migrations do lote.
// Consulta de LEITURA, de rol ABERTO (molde da 18a: tipo/objeto/detalhe, sem coluna `ok`, nunca prova
// do portao): donos e RLS das tabelas/views/funcoes da vitrine de perfis, politicas vivas, ACL de
// tabela, coluna e funcao com o grantor, papeis e o que o service_role alcanca, contagens agregadas,
// tamanho das imagens de perfil SO por agregado (nunca o valor) e a configuracao dos buckets. O que
// este teste prende: ela le so catalogo e as leituras nomeadas, e as colunas de imagem/arquivo so
// entram por TAMANHO ou PREFIXO — nenhum dado de pessoa sai no log do run.
const NOME_22M = "22m-medir-portas-do-banco";
Deno.test(`${NOME_22M} — no menu, UM SELECT so leitura de rol aberto, so catalogo e leituras nomeadas, imagem e arquivo so por tamanho, nenhum dado pessoal`, async (t) => {
  const { contarStatements, veredictoDaConsulta, ROL_FECHADO_POR_CONSULTA } =
    require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  await t.step("esta no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "nao achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${NOME_22M}\n`, i) > i,
      `falta a opcao ${NOME_22M} no workflow`,
    );
  });
  await t.step(
    "um statement, comeca por WITH, sem palavra de escrita e sem SQL dinamico",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentario/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml|dblink\w*|format|pg_read_file|lo_import|pg_sleep)\b/i.test(
          semTexto,
        ),
        "SQL dinamico, leitura de arquivo ou espera",
      );
    },
  );
  await t.step("a saida final e tipo, objeto, detalhe, em ordem fixa", () => {
    assert(
      /SELECT tipo, objeto, detalhe\s+FROM r\s+ORDER BY ordem, objeto, detalhe;/.test(
        limpo,
      ),
      "a saida final tem de ser tipo, objeto, detalhe, com ORDER BY ordem, objeto, detalhe",
    );
  });
  await t.step("cobre cada medicao do plano, cada uma com o seu tipo", () => {
    for (const tipo of [
      "controle",
      "migration",
      "dono",
      "politica",
      "politicas",
      "contagem",
      "coluna",
      "indice",
      "imagem-perfil",
      "funcao",
      "acl-funcao",
      "acl-tabela",
      "privilegio-efetivo",
      "acl-coluna",
      "papel",
      "gatilho",
      "bucket",
      "storage-objetos",
    ])
      assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
    // a linha de controle diz quem leu e se a RLS vale para ele (contagem 0 com RLS valendo nao e "0")
    for (const parte of [
      "rolbypassrls",
      "row_security_active",
      "pg_read_all_data",
      "pg_write_all_data",
      "server_version_num",
    ])
      assertStringIncludes(limpo, parte, `falta ${parte}`);
    // ACL de funcao e tabela com PUBLIC medido pela entrada sem dono e o grantor de cada entrada
    for (const parte of [
      "acldefault('f'",
      "acldefault('r'",
      "a.grantor",
      "attacl",
      "has_table_privilege",
      "has_any_column_privilege",
      "has_function_privilege",
    ])
      assertStringIncludes(limpo, parte, `falta ${parte}`);
    // os objetos que o lote vai tocar estao todos medidos
    for (const objeto of [
      "public.public_profiles",
      "public.profiles",
      "public.vw_reviews_public",
      "public.vw_questions_public",
      "public.vw_produtos_admin",
      "public.app_settings",
      "public.otp_verifications",
      "public.get_segmented_push_count(text,numeric,integer)",
      "public.handle_public_profile_sync()",
      "public.get_reviews_metrics(text,integer)",
      "public.rls_admin_atual()",
      "idx_reviews_user_id",
      "idx_questions_user_id",
    ])
      assertStringIncludes(limpo, `'${objeto}'`, `falta ${objeto}`);
  });
  await t.step(
    "objeto ausente nao derruba a consulta: tabela, view e funcao sao resolvidas por to_regclass/to_regprocedure, nunca por cast",
    () => {
      assert(
        !/::\s*(regclass|regprocedure)\b/i.test(semTexto),
        "cast ::regclass/::regprocedure quebra a consulta inteira numa loja sem o objeto",
      );
      assertStringIncludes(limpo, "to_regclass(");
      assertStringIncludes(limpo, "to_regprocedure(");
    },
  );
  await t.step(
    "le so catalogo e as leituras nomeadas (agregadas): nenhuma outra tabela do app",
    () => {
      const permitidos = new Set([
        "pg_roles",
        "pg_class",
        "pg_proc",
        "pg_policy",
        "pg_attribute",
        "pg_indexes",
        "pg_trigger",
        "aclexplode",
        "unnest",
        "supabase_migrations.schema_migrations",
        "storage.buckets",
        "storage.objects",
        "public.profiles",
        "public.public_profiles",
        "public.reviews",
        "public.questions",
      ]);
      const ctes = new Set(
        [
          ...semTexto.matchAll(
            // eslint-disable-next-line security/detect-unsafe-regex -- o grupo opcional roda no máximo uma vez, `\w+` e `\(` não se sobrepõem, e a entrada é SQL do próprio repositório
            /(?:\bWITH|,)\s+(\w+)\s*(?:\([^)]*\))?\s+AS\s*\(/gi,
          ),
        ].map((m) => m[1].toLowerCase()),
      );
      const alvos = [
        ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
      ].map((m) => m[1].toLowerCase());
      assert(alvos.length > 0);
      for (const alvo of alvos)
        assert(
          permitidos.has(alvo) || ctes.has(alvo),
          `le de "${alvo}", que nao e catalogo, CTE nem uma das leituras nomeadas`,
        );
    },
  );
  await t.step(
    "LISTA DO PERMITIDO: todo identificador fora de string/comentario esta na lista (coluna nova de tabela do app nao entra sem passar por aqui)",
    () => {
      // Palavras SQL, funcoes, catalogo, CTEs e apelidos que a 22m usa. As UNICAS colunas de tabela do
      // app sao: profiles.id (so na igualdade com o autor), avatar_url/cover_url (so por tamanho/prefixo,
      // passo abaixo), reviews.user_id e questions.user_id (so na igualdade), storage.objects.bucket_id e
      // metadata (so size/mimetype). Acrescentar qualquer outra coisa aqui e decisao de revisao.
      const permitidos = new Set([
        // SQL
        "all",
        "and",
        "as",
        "by",
        "case",
        "cross",
        "distinct",
        "else",
        "end",
        "exists",
        "false",
        "filter",
        "from",
        "group",
        "in",
        "is",
        "join",
        "left",
        "like",
        "not",
        "null",
        "on",
        "or",
        "order",
        "select",
        "then",
        "union",
        "values",
        "when",
        "where",
        "with",
        "within",
        "bigint",
        "text",
        // funcoes
        "acldefault",
        "aclexplode",
        "array_to_string",
        "chr",
        "coalesce",
        "concat_ws",
        "count",
        "current_database",
        "current_setting",
        "current_user",
        "has_any_column_privilege",
        "has_function_privilege",
        "has_table_privilege",
        "lower",
        "max",
        "md5",
        "nullif",
        "octet_length",
        "percentile_disc",
        "pg_get_expr",
        "pg_get_triggerdef",
        "pg_get_userbyid",
        "pg_has_role",
        "regexp_replace",
        "replace",
        "row_security_active",
        "string_agg",
        "substring",
        "to_regclass",
        "to_regprocedure",
        "to_regrole",
        "unnest",
        // catalogo, schemas e tabelas nomeadas (lidas so por agregado)
        "pg_attribute",
        "pg_class",
        "pg_indexes",
        "pg_policy",
        "pg_proc",
        "pg_roles",
        "pg_trigger",
        "public",
        "storage",
        "supabase_migrations",
        "schema_migrations",
        "buckets",
        "objects",
        "profiles",
        "public_profiles",
        "reviews",
        "questions",
        // colunas de catalogo
        "allowed_mime_types",
        "attacl",
        "attisdropped",
        "attname",
        "attnum",
        "attrelid",
        "file_size_limit",
        "grantee",
        "grantor",
        "indexdef",
        "indexname",
        "is_grantable",
        "oid",
        "polcmd",
        "polname",
        "polpermissive",
        "polqual",
        "polrelid",
        "polroles",
        "polwithcheck",
        "privilege_type",
        "proacl",
        "proowner",
        "prosecdef",
        "prosrc",
        "relacl",
        "relforcerowsecurity",
        "relkind",
        "reloptions",
        "relowner",
        "relrowsecurity",
        "rolbypassrls",
        "rolcanlogin",
        "rolinherit",
        "rolname",
        "rolsuper",
        "schemaname",
        "tgenabled",
        "tgisinternal",
        "tgname",
        "tgrelid",
        "version",
        // colunas de tabela do app (com as regras dos passos abaixo)
        "id",
        "user_id",
        "avatar_url",
        "cover_url",
        "bucket_id",
        "metadata",
        // CTEs, colunas de CTE e apelidos
        "acl_alvo",
        "assinatura",
        "autenticado",
        "anon",
        "buckets_alvo",
        "bytes",
        "coluna",
        "detalhe",
        "dono_pp",
        "fc",
        "fn",
        "img",
        "img_agg",
        "indices",
        "maior",
        "nome",
        "objeto",
        "ordem",
        "p95",
        "p99",
        "papeis",
        "papeis_alvo",
        "papeis_api",
        "papel",
        "qtd",
        "rc",
        "rel",
        "servico",
        "sto",
        "svg",
        "tab_gat",
        "tab_pol",
        "tipo",
        "tipos",
        "versao",
        "versoes",
        "acima_128k",
        "acima_512k",
        "a",
        "at",
        "b",
        "ba",
        "c",
        "d",
        "dn",
        "e",
        "eu",
        "f",
        "g",
        "i",
        "k",
        "m",
        "o",
        "p",
        "pa",
        "pf",
        "pol",
        "pp",
        "q",
        "qs",
        "r",
        "ro",
        "rv",
        "s",
        "t",
        "tg",
        "v",
        "x",
      ]);
      const usados = new Set(
        [...semTexto.matchAll(/\b[a-z_][a-z0-9_]*\b/gi)].map((m) =>
          m[0].toLowerCase(),
        ),
      );
      const fora = [...usados].filter((u) => !permitidos.has(u)).sort();
      assertEquals(
        fora,
        [],
        `identificadores fora da lista do permitido: ${fora.join(", ")}`,
      );
    },
  );
  await t.step(
    "nenhuma linha inteira vira texto: sem to_json/to_jsonb/row_to_json, sem `apelido.*`, sem `apelido::` e tabela do app so como public./storage. no FROM",
    () => {
      assert(
        !/\b(to_json|to_jsonb|row_to_json|json_agg|jsonb_agg|hstore|row)\b/i.test(
          semTexto,
        ),
      );
      assert(!/\w\.\*/.test(semTexto), "`apelido.*` le a linha inteira");
      // toda leitura de tabela de dado tem NENHUM apelido ou EXATAMENTE pf (profiles), rv (reviews),
      // qs (questions), o (storage.objects); public_profiles sem apelido. Outro apelido escaparia das
      // regras abaixo (ex.: `string_agg(x::text, ',') FROM public.profiles x`).
      const APELIDO_DA_TABELA = {
        "public.profiles": "pf",
        "public.reviews": "rv",
        "public.questions": "qs",
        "public.public_profiles": null,
        "storage.objects": "o",
      };
      const SEGUEM_SEM_APELIDO = new Set([
        "where",
        "group",
        "order",
        "union",
        "left",
        "join",
        "cross",
        "inner",
        "on",
        "limit",
        "",
      ]);
      const leituras = [
        ...semTexto.matchAll(
          /\b(?:FROM|JOIN)\s+(public\.(?:profiles|reviews|questions|public_profiles)|storage\.objects)\b\s*(?:AS\s)?\s*([a-z_]\w*|)/gi,
        ),
      ];
      assert(leituras.length >= 6, "as leituras das tabelas de dado");
      for (const [trecho, tabela, seguinte = ""] of leituras) {
        const apelido = seguinte.toLowerCase();
        assert(
          SEGUEM_SEM_APELIDO.has(apelido) ||
            apelido === APELIDO_DA_TABELA[tabela.toLowerCase()],
          `${trecho}: apelido fora do permitido (so ${APELIDO_DA_TABELA[tabela.toLowerCase()] ?? "nenhum"})`,
        );
      }
      // os apelidos das tabelas de dado so aparecem na declaracao ou seguidos de `.coluna`
      const semDeclaracao = semTexto.replace(
        /\b(FROM|JOIN)\s+(public|storage)\.(profiles|reviews|questions|objects)\s+(pf|rv|qs|o)\b/gi,
        "",
      );
      assert(
        !/\b(pf|rv|qs|o)\b(?!\.)/.test(semDeclaracao),
        "apelido de tabela de dado usado como linha inteira (cast, funcao ou agregado)",
      );
      // o nome da tabela do app nunca aparece solto (linha inteira sem apelido)
      const semQualificado = semTexto.replace(
        /\b(FROM|JOIN)\s+(public\.(profiles|public_profiles|reviews|questions)|storage\.(objects|buckets))\b/gi,
        "",
      );
      assert(
        !/\b(profiles|public_profiles|reviews|questions|objects)\b/i.test(
          semQualificado,
        ),
        "tabela do app citada fora do FROM/JOIN qualificado",
      );
    },
  );
  await t.step(
    "colunas de pessoa so na igualdade do autor: pf/rv/qs so em `rv|qs.user_id = pf.id`; id e user_id nunca soltos",
    () => {
      const semIgualdade = semTexto.replace(
        /\b(rv|qs)\.user_id = pf\.id\b/g,
        "",
      );
      assert(
        !/\b(pf|rv|qs)\./.test(semIgualdade),
        "pf./rv./qs. fora de `user_id = pf.id`",
      );
      assertEquals(
        [...semTexto.matchAll(/\b(rv|qs)\.user_id = pf\.id\b/g)].length,
        2,
        "as duas igualdades do autor (avaliacao e pergunta)",
      );
      // `id` so como pf.id (acima), b.id / ba.id (o id do bucket) ou a coluna da CTE buckets_alvo
      const semIdPermitido = semIgualdade
        .replace(/\b(b|ba)\.id\b/g, "")
        .replace(/\bbuckets_alvo\(id\)/g, "");
      assert(
        !/\bid\b/.test(semIdPermitido),
        "`id` solto: leria o id de uma tabela do app",
      );
      assert(!/\buser_id\b/.test(semIgualdade), "`user_id` solto");
    },
  );
  await t.step(
    "texto de politica, gatilho e indice sai SEM LITERAIS (aspas viram '?'); o texto inteiro so entra no md5",
    () => {
      const SEM_LITERAL = String.raw`, '''\[\^''\]\*''', '''\?''', 'g'\)`;
      const ALVO = String.raw`(?:pg_get_expr\(pol\.(?:polqual|polwithcheck), pol\.polrelid\)|pg_get_triggerdef\(tg\.oid\)|x\.indexdef)`;
      // eslint-disable-next-line security/detect-non-literal-regexp -- os dois pedacos sao constantes deste teste, nunca entrada externa
      const sanitizado = new RegExp(
        String.raw`regexp_replace\(${ALVO}${SEM_LITERAL}`,
        "g",
      );
      // eslint-disable-next-line security/detect-non-literal-regexp -- idem
      const emMd5 = new RegExp(String.raw`md5\(${ALVO}\)`, "g");
      assertEquals(
        [...limpo.matchAll(sanitizado)].length,
        4,
        "qual, check, gatilho e indice sanitizados",
      );
      const resto = limpo
        .replace(sanitizado, "")
        .replace(emMd5, "")
        .replace(/md5\(replace\(f\.prosrc, chr\(13\), ''\)\)/g, "")
        // a CTE `fc` so repassa o corpo adiante; ele so sai pelo md5 acima
        .replace(/\bp\.prosecdef, p\.prosrc, p\.proacl\b/, "");
      assert(
        !/\b(pg_get_expr|pg_get_triggerdef|indexdef|prosrc|pg_get_viewdef|pg_get_functiondef)\b/.test(
          resto,
        ),
        "texto de politica/gatilho/indice/corpo sai cru (com literais) em algum lugar",
      );
      // e reviews.status nao e citada (a coluna nao existe em toda loja): so o catalogo diz se ela existe
      assert(
        !/\bstatus\b/.test(semTexto),
        "citar reviews.status derruba a consulta numa loja sem a 20261031",
      );
      assertStringIncludes(limpo, "at.attname = 'status'");
    },
  );
  await t.step(
    "avatar_url/cover_url so entram por tamanho, nulidade, prefixo fixo ou o tipo MIME de formato fechado",
    () => {
      const restante = limpo
        .replace(/octet_length\((avatar_url|cover_url)\)/g, "")
        .replace(/\b(avatar_url|cover_url) IS NULL\b/g, "")
        .replace(/\b(avatar_url|cover_url) LIKE '[^']*'/g, "")
        .replace(
          /substring\(lower\(left\((avatar_url|cover_url), 120\)\), '\^data:\(\(image\|application\|text\|video\|audio\)\/\[a-z0-9\.\+-\]\{1,40\}\)\[;,\]'\)/g,
          "",
        );
      assert(
        !/\b(avatar_url|cover_url)\b/.test(restante),
        "avatar_url/cover_url aparecem fora de octet_length / IS NULL / LIKE / tipo MIME fechado: o valor poderia sair no log",
      );
      // e a coluna e citada de fato (senao o teste acima e vacuo)
      assert(/octet_length\(avatar_url\)/.test(limpo));
      assert(/octet_length\(cover_url\)/.test(limpo));
    },
  );
  await t.step(
    "de storage.objects so saem o tamanho e o tipo MIME de formato fechado, agregados por bucket",
    () => {
      const usos = [...limpo.matchAll(/\bmetadata\b[^\n]{0,20}/g)].map(
        (m) => m[0],
      );
      assert(usos.length > 0, "a 22m nao mede o storage");
      for (const uso of usos)
        assert(
          /^metadata->>'(size|mimetype)'/.test(uso),
          `uso de metadata fora de size/mimetype: ${uso}`,
        );
      assertStringIncludes(limpo, "GROUP BY o.bucket_id");
    },
  );
  await t.step(
    "nao e consulta de rol fechado: o portao da release nunca a trata como prova (sem coluna ok, sem entrada em ROL_FECHADO_POR_CONSULTA)",
    () => {
      assert(!Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_22M));
      assert(!/\bAS ok\b/i.test(semTexto), "a 22m nao tem coluna ok");
      assertEquals(
        veredictoDaConsulta({
          consulta: NOME_22M,
          ref: "ref",
          sha: "sha",
          linhas: [{ tipo: "controle", objeto: "papel que leu", detalhe: "d" }],
        }),
        null,
      );
    },
  );
});

// A5a-A5d (10/10/2026) — a MEDICAO "o que um estranho faz com as portas abertas": tres scripts em
// tests/banco/ que o rpc-ci roda, cada um num CLONE do banco migrado (rodar-isolado.cjs), e deixam no
// log uma linha `PORTA <recurso> -> escreveu|vazou|recusou|...` por caso. Sao medicao, nao portao:
// saem sempre 0. Este teste prende o que faz a tabela aparecer no log do run: os tres passos existem,
// UMA vez, no job bloqueante, depois de `aplica` e antes da prova que escreve no banco base, e os
// arquivos existem. Sem o passo, o check some em silencio (check ausente tem a cara de check verde).
Deno.test("rpc-ci.yml roda as tres medicoes de portas do anonimo no job bloqueante, cada uma num clone, e os scripts existem", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  const iInvariantes = linhas.indexOf(
    "      - name: Prova os invariantes de dinheiro",
  );
  assert(iInvariantes > 0, "nao achei o passo dos invariantes de dinheiro");
  const iAplica = bloqueante.indexOf("id: aplica");
  assert(iAplica > 0);
  for (const [prova, nome] of [
    [
      "portas-anon-exploracao-dinheiro",
      "Medicao das portas do anonimo - dinheiro (A5a, nao e portao)",
    ],
    [
      "portas-anon-exploracao-dados",
      "Medicao das portas do anonimo - dados pessoais (A5b, nao e portao)",
    ],
    [
      "portas-anon-exploracao-estoque-otp",
      "Medicao das portas do anonimo - estoque, OTP e servico (A5c, nao e portao)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(linhas[k - 2], `      - name: ${nome}`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assert(
      k < iInvariantes,
      `${prova} tem de rodar antes da prova que escreve no banco base`,
    );
    assert(
      bloqueante.indexOf(linhas.at(k) ?? "") > iAplica,
      `${prova} antes do passo aplica`,
    );
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(!yaml.slice(inicioInformacional).includes(prova));
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  assert(
    (await Deno.stat(`${RAIZ}/tests/banco/portas-anon-exploracao-comum.cjs`))
      .isFile,
    "falta o motor compartilhado das tres medicoes",
  );
});

Deno.test("as tres medicoes de portas: so rodam no efemero, saem 0, tem autoteste e nunca escrevem fora de uma transacao desfeita", async () => {
  const comum = await Deno.readTextFile(
    `${RAIZ}/tests/banco/portas-anon-exploracao-comum.cjs`,
  );
  // Trava de banco: a unica conexao passa por lerDatabaseUrlEfemera (recusa banco que nao seja o do job).
  assertStringIncludes(comum, "lerDatabaseUrlEfemera()");
  // Cada caso e BEGIN ... ROLLBACK, e o ROLLBACK esta num `finally` (vale ate quando a medicao quebra).
  assert(/await c\.query\("BEGIN"\);/.test(comum));
  assert(
    /finally \{\s*await c\.query\("ROLLBACK"\)/.test(comum),
    "o ROLLBACK do caso tem de estar num finally",
  );
  assert(!/\bCOMMIT\b/.test(comum), "a medicao nunca da COMMIT");
  // O classificador se prova antes dos casos reais.
  assertStringIncludes(comum, "CASOS_AUTOTESTE");
  assertStringIncludes(comum, "MEDIÇÃO INVÁLIDA");
  for (const veredito of [
    "escreveu",
    "vazou",
    "recusou",
    "executou",
    "inconclusivo",
    "AUSENTE",
  ])
    assertStringIncludes(comum, `"${veredito}"`);
  for (const nome of ["dinheiro", "dados", "estoque-otp"]) {
    const fonte = await Deno.readTextFile(
      `${RAIZ}/tests/banco/portas-anon-exploracao-${nome}.cjs`,
    );
    assertStringIncludes(
      fonte,
      'require("./portas-anon-exploracao-comum.cjs")',
    );
    assert(/\brodar\(/.test(fonte), `${nome}: nao chama o motor`);
    assert(
      !/process\.exit\(/.test(fonte),
      `${nome}: medicao nao pode sair com codigo diferente de 0 por conta propria`,
    );
    assert(!/\bCOMMIT\b/.test(fonte), `${nome}: nunca da COMMIT`);
  }
  assert(
    !/process\.exit\(/.test(comum),
    "o motor so sai pela trava de banco (falhar), nunca por process.exit proprio",
  );
});

// 19a/19b (11/10/2026) — a PROVA DE OBJETOS do lote da migration 20261215000000 (a política de
// devolução não mostra quem a editou, achado L: `anon` e `authenticated` perdem o SELECT da tabela
// `politica_devolucao` inteira e ganham SELECT em 15 das 16 colunas, sem `updated_by`). A 19a é a
// consulta do lote (DEPOIS do apply); a 19b é a de ausência (ANTES). As duas são de ROL FECHADO (9
// linhas cada) e só leem o catálogo: a linha da tabela nunca é lida. Estes testes medem o texto dos
// .sql contra a migration DESTA árvore; a decisão de cada consulta num Postgres real fica com
// tests/banco/politica-devolucao-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_19A = "19a-conferir-politica-devolucao-aplicado";
const NOME_19B = "19b-antes-politica-devolucao-grant-de-tabela";
const MIGRACAO_215 = `${MIGRATIONS_DIR}/20261215000000_a_politica_de_devolucao_nao_mostra_quem_a_editou.sql`;
const MIGRACAO_75 = `${MIGRATIONS_DIR}/20261175000000_a_devolucao_nasce_no_pedido.sql`;

/** Texto do SQL sem comentário e sem o conteúdo dos literais (sobra só a estrutura). */
const semLiterais = (sql: string) =>
  sqlSemComentarios(sql).replace(/'(?:[^']|'')*'/g, "''");

for (const [nome, depois] of [
  [NOME_19A, true],
  [NOME_19B, false],
] as Array<[string, boolean]>) {
  Deno.test(`${nome} — no menu, UM statement só leitura (WITH), rol fechado de 9 itens, só catálogo e a linha da tabela nunca é lida`, async () => {
    const { contarStatements } = require(SCRIPT);
    const { ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "começa por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentário/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinâmico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saída item/esperado/vivo/ok com as reprovadas primeiro",
    );
    // SÓ catálogo e CTEs: nenhum FROM/JOIN na tabela de dados (a linha, com updated_by, não é lida)
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_class",
      "pg_attribute",
      "pg_policies",
      "tab",
      "cols",
      "itens",
      "c",
      "p",
      "a",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `lê de "${alvo}", que não é catálogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.)?politica_devolucao\b/i.test(estrutura),
      "a consulta leu a tabela politica_devolucao",
    );
    // o rol: 6 itens, sem repetição, e CADA item aparece como literal no .sql
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, 9);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
    assert(depois === (nome === NOME_19A));
  });
}

Deno.test("19a/19b — o que as consultas ESPERAM nasce da migration: 15 colunas concedidas de 16, sem updated_by; a política pública de SELECT tem o nome da 20261175", async () => {
  const mig = await Deno.readTextFile(MIGRACAO_215);
  const m75 = await Deno.readTextFile(MIGRACAO_75);
  const a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_19A}.sql`),
  );
  const b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_19B}.sql`),
  );
  // as colunas da tabela, do CREATE TABLE da 20261175
  const ini = m75.indexOf(
    "CREATE TABLE IF NOT EXISTS public.politica_devolucao",
  );
  const corpo = m75.slice(ini, m75.indexOf("\n);", ini));
  const colunas = corpo
    .split("\n")
    .slice(1)
    .map((l) => l.match(/^ {2}([a-z_]+) /)?.[1])
    .filter((x): x is string => !!x);
  assertEquals(colunas.length, 16, "a tabela tem 16 colunas");
  assert(colunas.includes("updated_by"));
  // as concedidas, do GRANT da migration (sem comentários)
  const g = sqlSemComentarios(mig).match(
    /GRANT SELECT \(([^)]*)\) ON public\.politica_devolucao TO anon, authenticated;/,
  );
  assert(g, "falta o GRANT por coluna na migration");
  const concedidas = g[1].split(",").map((c) => c.trim());
  assertEquals(concedidas.length, 15);
  assertEquals(
    colunas.filter((c) => !concedidas.includes(c)),
    ["updated_by"],
    "a única coluna não concedida é updated_by",
  );
  // os números que as consultas esperam são esses
  assertStringIncludes(a, "'15 de 16'");
  assertStringIncludes(b, "'16 de 16'");
  assertStringIncludes(
    a,
    "SELECT 'controle: colunas de politica_devolucao visiveis a este papel', '16'",
  );
  assertStringIncludes(
    b,
    "SELECT 'controle: colunas de politica_devolucao visiveis a este papel', '16'",
  );
  // o esperado de cada linha de grant: 'nao' no depois, 'sim' no antes
  for (const papel of ["anon", "authenticated"])
    for (const item of ["SELECT da tabela inteira", "SELECT em updated_by"]) {
      assertStringIncludes(a, `SELECT '${papel}: ${item}', 'nao'`);
      assertStringIncludes(b, `SELECT '${papel}: ${item}', 'sim'`);
    }
  for (const sql of [a, b]) {
    assertStringIncludes(
      sql,
      "SELECT 'service_role: SELECT da tabela inteira', 'sim'",
    );
    // a política pública da 20261175 (mesmo nome, USING (true)) é a que a consulta procura
    assertStringIncludes(m75, "politica_devolucao_publica_select_policy");
    assertStringIncludes(
      sql,
      "p.policyname = 'politica_devolucao_publica_select_policy'",
    );
    assertStringIncludes(sql, "p.cmd = 'SELECT' AND p.qual = 'true'");
    // privilégios medidos por função do catálogo, com o papel inexistente reportado, nunca escondido
    assertStringIncludes(sql, "has_table_privilege(");
    assertStringIncludes(sql, "has_column_privilege(");
    assertStringIncludes(
      sql,
      "to_regrole('anon') IS NULL THEN 'papel ausente'",
    );
    assertStringIncludes(
      sql,
      "to_regrole('authenticated') IS NULL THEN 'papel ausente'",
    );
    assertStringIncludes(sql, "THEN 'AUSENTE'");
  }
});

Deno.test("19a/19b — o rpc-ci.yml roda a prova viva do portão da política de devolução no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const prova = "politica-devolucao-portao-viva";
  const linhas = bloqueante.split("\n");
  const k = linhas.indexOf(
    `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
  );
  assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
  assertEquals(
    linhas[k - 1],
    "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
  );
  assertEquals(
    linhas[k - 2],
    "      - name: Prova viva do portao da politica de devolucao (consultas 19a e 19b)",
  );
  assert(
    bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
      bloqueante.indexOf("id: aplica"),
  );
  assert(!yaml.slice(inicioInformacional).includes(prova));
  assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
  assert(
    (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
    `tests/banco/${prova}.cjs não existe`,
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_19A}.sql`,
      `scripts/publicacao/consultas/${NOME_19B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 20a/20b (11/10/2026) — a PROVA DE OBJETOS do lote da migration 20261216000000 (o cliente apaga a
// foto de devolução que não usou: uma política de DELETE em `storage.objects`, só `authenticated`,
// só no bucket `devolucoes`, só na pasta do cliente e só se nenhuma devolução referencia o objeto).
// A 20a é a consulta do lote (DEPOIS do apply); a 20b é a de ausência (ANTES). As duas são de ROL
// FECHADO (6 linhas cada) e só leem o catálogo (pg_policies): nenhum objeto do bucket e nenhuma
// linha de devolução é lido. Estes testes medem o texto dos .sql contra a migration DESTA árvore; a
// decisão de cada consulta num Postgres real fica com tests/banco/fotos-da-devolucao-portao-viva.cjs
// (rodado no rpc-ci.yml).
const NOME_20A = "20a-conferir-fotos-da-devolucao-aplicado";
const NOME_20B = "20b-antes-fotos-da-devolucao-sem-delete";
const MIGRACAO_216 = `${MIGRATIONS_DIR}/20261216000000_o_cliente_apaga_a_foto_de_devolucao_que_nao_usou.sql`;

for (const [nome, depois] of [
  [NOME_20A, true],
  [NOME_20B, false],
] as Array<[string, boolean]>) {
  Deno.test(`${nome} — no menu, UM statement só leitura (WITH), rol fechado de 6 itens, só catálogo e nenhuma linha de dado é lida`, async () => {
    const { contarStatements } = require(SCRIPT);
    const { ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "começa por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentário/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinâmico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saída item/esperado/vivo/ok com as reprovadas primeiro",
    );
    // SÓ catálogo e CTEs: nenhum FROM/JOIN na tabela de dados (nem as fotos, nem as devoluções, são lidas)
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set(["pg_policies", "pol", "del", "itens"]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `lê de "${alvo}", que não é catálogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|storage\.)?(?:devolucoes|objects)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados (devolucoes ou storage.objects)",
    );
    // o rol: 6 itens, sem repetição, e CADA item aparece como literal no .sql
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, 6);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
    assert(depois === (nome === NOME_20A));
  });
}

Deno.test("20a/20b — o que as consultas ESPERAM nasce da migration: DELETE só authenticated, no bucket, na pasta do cliente e fora da foto em uso; o nome da política é o da migration", async () => {
  const mig = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_216));
  const m75 = await Deno.readTextFile(MIGRACAO_75);
  const a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_20A}.sql`),
  );
  const b = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_20B}.sql`),
  );
  // a política que a migration cria
  const criada = mig.match(
    /CREATE POLICY (\w+) ON storage\.objects\s+FOR DELETE TO (\w+)\s+USING \(([\s\S]*?)\);\s*$/,
  );
  assert(
    criada,
    "a migration não cria uma política de DELETE em storage.objects",
  );
  assertEquals(criada[1], "devolucoes_cliente_delete_policy");
  assertEquals(criada[2], "authenticated");
  const condicao = criada[3].replace(/\s+/g, " ");
  for (const peca of [
    "bucket_id = 'devolucoes'",
    "split_part(name, '/', 1) = (SELECT auth.uid())::text",
    "NOT EXISTS",
    "= ANY (d.fotos)",
  ])
    assertStringIncludes(condicao, peca);
  // as consultas procuram por esse nome e conferem as mesmas peças no texto da política
  for (const sql of [a, b]) {
    assertStringIncludes(sql, "'devolucoes_cliente_delete_policy'");
    assertStringIncludes(sql, "papeis = '{authenticated}'");
    for (const peca of [
      "bucket_id = ''devolucoes''",
      "split_part(name",
      "auth.uid()",
      "NOT (EXISTS",
      "ANY (d.fotos)",
    ])
      assertStringIncludes(sql, peca);
    // INSERT e SELECT do cliente: os nomes vêm da 20261175
    for (const nome of [
      "devolucoes_cliente_insert_policy",
      "devolucoes_dono_ou_admin_select_policy",
    ]) {
      assertStringIncludes(m75, nome);
      assertStringIncludes(sql, `'${nome}'`);
    }
  }
  // 20a espera 1 política e 'sim'; 20b espera 0 e 'AUSENTE'
  assertStringIncludes(a, "'devolucoes: politicas de DELETE do cliente', '1'");
  assertStringIncludes(b, "'devolucoes: politicas de DELETE do cliente', '0'");
  assertStringIncludes(a, "'devolucoes: DELETE so para authenticated', 'sim'");
  assertStringIncludes(
    b,
    "'devolucoes: DELETE so para authenticated', 'AUSENTE'",
  );
});

Deno.test("20a/20b — as políticas de DELETE/ALL já existentes nos snapshots de storage cabem na lista fechada de buckets da linha 'nenhuma outra política'", async () => {
  const a = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_20A}.sql`),
  );
  // a lista fechada de buckets que a 20a aceita
  const lista = a.match(/\^\[\(\]\+bucket_id = ''\(([\w|]+)\)''/);
  assert(lista, "a 20a não traz a lista fechada de buckets");
  // eslint-disable-next-line security/detect-non-literal-regexp -- padrão montado da lista fechada lida da própria 20a (arquivo do repo), nunca de entrada externa
  const permitido = new RegExp(
    `^[(]+bucket_id = '(${lista[1]})'::text[)] AND `,
  );
  let vistas = 0;
  for (const arq of ["storage-principal.sql", "storage-savy.sql"]) {
    const texto = await Deno.readTextFile(
      `${RAIZ}/tests/identity-database/${arq}`,
    );
    for (const linha of texto.split("\n")) {
      const m = linha.match(/ FOR (DELETE|ALL) TO [\w,]+ USING \((.*)\);?\s*$/);
      if (!m) continue;
      vistas++;
      assert(
        permitido.test(m[2]),
        `${arq}: política de ${m[1]} alcança bucket fora da lista da 20a: ${linha}`,
      );
    }
  }
  assert(vistas > 0, "nenhuma política de DELETE encontrada nos snapshots");
});

Deno.test("20a/20b — o rpc-ci.yml roda a prova viva do portão das fotos da devolução no job bloqueante (sem continue-on-error, depois de aplica) e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const prova = "fotos-da-devolucao-portao-viva";
  const linhas = bloqueante.split("\n");
  const k = linhas.indexOf(
    `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
  );
  assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
  assertEquals(
    linhas[k - 1],
    "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
  );
  assertEquals(
    linhas[k - 2],
    "      - name: Prova viva do portao das fotos da devolucao (consultas 20a e 20b)",
  );
  assert(
    bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
      bloqueante.indexOf("id: aplica"),
  );
  assert(!yaml.slice(inicioInformacional).includes(prova));
  assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
  assert(
    (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
    `tests/banco/${prova}.cjs não existe`,
  );
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_20A}.sql`,
      `scripts/publicacao/consultas/${NOME_20B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 21a/21b (12/10/2026) — a PROVA DE OBJETOS do lote da migration 20261217000000 (o e-mail da loja
// tem teto e o código do convidado não se queima). A 21a é a consulta do lote (DEPOIS: corpo e
// EXECUTE das seis funções e a tabela de contadores fechada); a 21b é a de ausência (ANTES: os três
// corpos vigentes, o EXECUTE de sempre e as colunas que os corpos novos leem). As duas são de ROL
// FECHADO (14 e 8 linhas) e só leem o catálogo. Estes testes medem o texto dos .sql contra os
// ARQUIVOS desta árvore; a decisão de cada consulta num Postgres real fica com
// tests/banco/teto-de-email-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_21A = "21a-conferir-teto-de-email-aplicado";
const NOME_21B = "21b-antes-teto-de-email-corpos-vigentes";
const MIGRACAO_217 = `${MIGRATIONS_DIR}/20261217000000_o_email_da_loja_tem_teto_e_o_codigo_nao_se_queima.sql`;

/** As funções do lote 21: de onde vem o corpo de ANTES (null = nova) e a assinatura do pré-voo. */
const FUNCOES_21 = [
  {
    nome: "generate_order_otp_v2",
    assinatura: "public.generate_order_otp_v2(text,text,text)",
    antes: `${MIGRATIONS_DIR}/20260820000000_otp_v2_devolve_o_codigo.sql`,
    versaoAntes: "20260820000000",
    acl: "PUBLIC=nao anon=nao authenticated=nao service_role=sim",
  },
  {
    nome: "reivindicar_email_de_confirmacao",
    assinatura: "public.reivindicar_email_de_confirmacao(uuid)",
    antes: `${MIGRATIONS_DIR}/20260821000000_confirmacao_de_pedido_uma_vez.sql`,
    versaoAntes: "20260821000000",
    acl: "PUBLIC=nao anon=nao authenticated=nao service_role=sim",
  },
  {
    nome: "get_orders_by_otp_v1",
    assinatura: "public.get_orders_by_otp_v1(text,text)",
    antes: `${MIGRATIONS_DIR}/20261181000000_pedido_por_whatsapp_fecha_para_anon.sql`,
    versaoAntes: "20261181000000",
    acl: "PUBLIC=nao anon=sim authenticated=sim",
  },
  {
    nome: "get_orders_by_otp_v2",
    assinatura: "public.get_orders_by_otp_v2(text,text,text,text)",
    antes: null,
    versaoAntes: null,
    acl: "PUBLIC=nao anon=sim authenticated=sim",
  },
  {
    nome: "reservar_vaga_de_email",
    assinatura: "public.reservar_vaga_de_email(text,integer)",
    antes: null,
    versaoAntes: null,
    acl: "PUBLIC=nao anon=nao authenticated=nao service_role=sim",
  },
  {
    nome: "chave_do_destinatario",
    assinatura: "public.chave_do_destinatario(text)",
    antes: null,
    versaoAntes: null,
    acl: "PUBLIC=nao anon=nao authenticated=nao service_role=sim",
  },
];

/** Os corpos do lote 21 recalculados dos ARQUIVOS (ANTES, DEPOIS e o que o rollback devolve). */
async function hashesDoLote21() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const ler = async (a: string) =>
    (await Deno.readTextFile(a)).replace(/\r\n/g, "\n");
  const corpoDe = (texto: string, nome: string) => {
    const cab = `CREATE OR REPLACE FUNCTION public.${nome}(`;
    const ini = texto.indexOf(cab);
    assert(ini >= 0, `não achei ${cab}`);
    assertEquals(texto.indexOf(cab, ini + 1), -1, `${nome} definida 2x`);
    const abre = texto.indexOf("AS $$", ini) + "AS $$".length;
    const fim = texto.indexOf("$$;", abre);
    assert(fim > abre, `não achei o fim do corpo de ${nome}`);
    return texto.slice(abre, fim);
  };
  const tres = (c: string) => ({
    lf: sha(c),
    crlf: sha(c.replace(/\n/g, "\r\n")),
    md5: md5(c),
    corpo: c,
  });
  const mig = await ler(MIGRACAO_217);
  const rb = await ler(rollbackDe(MIGRACAO_217));
  const porFuncao = new Map();
  for (const f of FUNCOES_21)
    porFuncao.set(f.nome, {
      depois: tres(corpoDe(mig, f.nome)),
      antes: f.antes ? tres(corpoDe(await ler(f.antes), f.nome)) : null,
      rollback: f.antes ? tres(corpoDe(rb, f.nome)) : null,
    });
  // As SUCESSORAS que redefinem a v2 (20261341: trava de linha; 20261342: sem a nota do pedido): a 21a aceita o corpo
  // delas tambem (LF e CRLF), calculado dos ARQUIVOS, nunca digitado.
  const sucessorasDaV2 = [];
  for (const arq of [
    "20261341000000_o_codigo_do_convidado_trava_a_linha_na_tentativa.sql",
    "20261342000000_o_rastreio_do_convidado_nao_devolve_a_nota_do_pedido.sql",
    "20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql",
  ])
    sucessorasDaV2.push(
      tres(
        corpoDe(
          await ler(
            MIGRACAO_217.slice(
              0,
              Math.max(
                MIGRACAO_217.lastIndexOf("/"),
                MIGRACAO_217.lastIndexOf("\\"),
              ) + 1,
            ) + arq,
          ),
          "get_orders_by_otp_v2",
        ),
      ),
    );
  const reenvio = await ler(
    `${MIGRATIONS_DIR}/20261665000000_o_codigo_do_pedido_vale_nos_dois_celulares.sql`,
  );
  sucessorasDaV2.push(tres(corpoDe(reenvio, "get_orders_by_otp_v2")));
  const vencimentoDaVisitante = await ler(
    `${MIGRATIONS_DIR}/20261681000000_visitante_sem_confirmacao_vence.sql`,
  );
  sucessorasDaV2.push(
    tres(corpoDe(vencimentoDaVisitante, "get_orders_by_otp_v2")),
  );
  const prioridade = await ler(
    `${MIGRATIONS_DIR}/20261673000000_cada_pedido_tem_um_codigo_por_dia_garantido.sql`,
  );
  const tetoVisitante = await ler(
    `${MIGRATIONS_DIR}/20261680000000_o_pedido_de_visitante_tem_dois_codigos_por_dia.sql`,
  );
  const sucessorasDaEmissao = [reenvio, prioridade, tetoVisitante].map((sql) =>
    tres(corpoDe(sql, "generate_order_otp_v2")),
  );
  const sucessoraDoComprovante = tres(
    corpoDe(
      await ler(
        `${MIGRATIONS_DIR}/20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql`,
      ),
      "reivindicar_email_de_confirmacao",
    ),
  );
  // A 20261700000000 (o comprovante aguenta o dia forte) redefine a reserva so para o teto da loja vir de uma funcao.
  const sucessoraDoComprovanteTeto = tres(
    corpoDe(
      await ler(
        `${MIGRATIONS_DIR}/20261700000000_o_comprovante_aguenta_o_dia_forte.sql`,
      ),
      "reivindicar_email_de_confirmacao",
    ),
  );
  return {
    porFuncao,
    mig,
    rb,
    sucessorasDaV2,
    sucessorasDaEmissao,
    sucessoraDoComprovante,
    sucessoraDoComprovanteTeto,
  };
}

for (const [nome, nItens] of [
  [NOME_21A, 14],
  [NOME_21B, 8],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement só leitura (WITH), rol fechado de ${nItens} itens, só catálogo e nenhuma linha de dado é lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "começa por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentário/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinâmico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saída item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_class",
      "pg_attribute",
      "aclexplode",
      "unnest",
      "alvo",
      "fn",
      "tab",
      "faltam",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `lê de "${alvo}", que não é catálogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:marketplace_orders|otp_verifications|email_da_loja_contadores|users)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, nItens);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("21a/21b — os hashes são EXATAMENTE os dos corpos que os arquivos definem; o pré-voo cita (vigente, desta); o rollback devolve o corpo de ANTES byte a byte", async (t) => {
  const {
    porFuncao,
    mig,
    rb,
    sucessorasDaV2,
    sucessorasDaEmissao,
    sucessoraDoComprovante,
    sucessoraDoComprovanteTeto,
  } = await hashesDoLote21();
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_21A}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_21B}.sql`),
  );
  const hex64 = (sql: string) => [
    ...new Set([...sql.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1])),
  ];
  await t.step(
    "21a: só os hashes da 1217 e das sucessoras da emissão, consulta e comprovante (LF e CRLF)",
    () => {
      assertEquals(
        sucessorasDaV2.map((x: { md5: string }) => x.md5),
        [
          "34199947ecded0fd9400b5fd0276ea47",
          "02208ac9d2abe2e8b03790349d491ecb",
          "96f080db2a488d8887a2dfd959bd9862",
          "95d6957283869602683047a97d608074",
          "d1cd252b7d296d826d32d50a0b8dacfa",
        ],
      );
      const suc = sucessorasDaV2.flatMap((x: { lf: string; crlf: string }) => [
        x.lf,
        x.crlf,
      ]);
      const todos = FUNCOES_21.flatMap((f) => {
        const x = porFuncao.get(f.nome).depois;
        return [x.lf, x.crlf];
      });
      assertEquals(new Set(todos).size, 12);
      const emissao = sucessorasDaEmissao.flatMap(({ lf, crlf }) => [lf, crlf]);
      const comprovante = [
        sucessoraDoComprovante.lf,
        sucessoraDoComprovante.crlf,
        sucessoraDoComprovanteTeto.lf,
        sucessoraDoComprovanteTeto.crlf,
      ];
      assertEquals(
        hex64(sqlA).sort(),
        [...todos, ...suc, ...emissao, ...comprovante].sort(),
      );
      for (const f of FUNCOES_21) {
        const x = porFuncao.get(f.nome).depois;
        const linha = linhaDoItem(
          sqlA,
          `${f.nome}: corpo e o da 20261217000000 (sha256)`,
        );
        const posteriores =
          f.nome === "get_orders_by_otp_v2"
            ? suc
            : f.nome === "generate_order_otp_v2"
              ? emissao
              : f.nome === "reivindicar_email_de_confirmacao"
                ? comprovante
                : [];
        assertEquals(
          [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
          [x.lf, x.lf, x.crlf, ...posteriores, x.lf],
        );
        assertStringIncludes(
          linha,
          `FROM fn f WHERE f.nome = '${f.nome}'), 'AUSENTE')`,
        );
        assertStringIncludes(
          linhaDoItem(sqlA, `${f.nome}: EXECUTE`),
          `'${f.acl}'`,
        );
      }
    },
  );
  await t.step(
    "21b: só os 6 sha256 do ANTES das três trocadas, nenhum do DEPOIS",
    () => {
      const trocadas = FUNCOES_21.filter((f) => f.antes);
      assertEquals(trocadas.length, 3);
      const todos = trocadas.flatMap((f) => {
        const x = porFuncao.get(f.nome).antes;
        return [x.lf, x.crlf];
      });
      assertEquals(hex64(sqlB).sort(), [...todos].sort());
      for (const f of trocadas) {
        const x = porFuncao.get(f.nome).antes;
        assertEquals(
          [
            ...linhaDoItem(
              sqlB,
              `${f.nome}: corpo e o da ${f.versaoAntes} (sha256)`,
            ).matchAll(/'([0-9a-f]{64})'/g),
          ].map((m) => m[1]),
          [x.lf, x.lf, x.crlf, x.lf],
        );
        assertStringIncludes(
          linhaDoItem(sqlB, `${f.nome}: EXECUTE`),
          `'${f.acl}'`,
        );
        const y = porFuncao.get(f.nome).depois;
        for (const proibido of [y.lf, y.crlf])
          assert(!sqlB.includes(proibido), `21b aceitaria ${proibido}`);
      }
    },
  );
  await t.step(
    "pré-voo da migration e do rollback; o rollback devolve o corpo de ANTES",
    () => {
      assertStringIncludes(
        mig,
        "AS esperado(assinatura, hash_vigente, hash_desta)",
      );
      assertStringIncludes(rb, "AS esperado(assinatura, hash_desta)");
      for (const f of FUNCOES_21) {
        const x = porFuncao.get(f.nome);
        assertStringIncludes(
          mig,
          `('${f.assinatura}', ${x.antes ? `'${x.antes.md5}'` : "NULL"}, '${x.depois.md5}')`,
          `${f.nome}: o pré-voo não cita (vigente, desta)`,
        );
        if (!x.antes) continue;
        assertStringIncludes(
          rb,
          `('${f.assinatura}', '${x.depois.md5}')`,
          `${f.nome}: o pré-voo do rollback não exige o corpo desta`,
        );
        assertEquals(x.rollback.corpo, x.antes.corpo, `${f.nome}: rollback`);
        assert(x.antes.md5 !== x.depois.md5, `${f.nome}: o corpo não muda`);
      }
    },
  );
});

Deno.test("21a/21b — o EXECUTE que as consultas esperam é o que a migration deixa: as de servidor só service_role, as duas portas do rastreio para anon e authenticated, e as trocadas sem GRANT/REVOKE (CREATE OR REPLACE preserva a ACL)", async () => {
  const mig = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_217));
  for (const f of [
    "chave_do_destinatario(text)",
    "reservar_vaga_de_email(text, integer)",
  ]) {
    for (const papel of ["PUBLIC", "anon", "authenticated"])
      assertStringIncludes(
        mig,
        `REVOKE EXECUTE ON FUNCTION public.${f} FROM ${papel};`,
      );
    assertStringIncludes(
      mig,
      `GRANT EXECUTE ON FUNCTION public.${f} TO service_role;`,
    );
  }
  const v2 = "get_orders_by_otp_v2(text, text, text, text)";
  assertStringIncludes(
    mig,
    `REVOKE EXECUTE ON FUNCTION public.${v2} FROM PUBLIC;`,
  );
  for (const papel of ["anon", "authenticated", "service_role"])
    assertStringIncludes(
      mig,
      `GRANT EXECUTE ON FUNCTION public.${v2} TO ${papel};`,
    );
  for (const trocada of [
    "generate_order_otp_v2",
    "reivindicar_email_de_confirmacao",
    "get_orders_by_otp_v1",
  ])
    assert(
      // eslint-disable-next-line security/detect-non-literal-regexp -- nome fixo do array literal acima
      !new RegExp(`\\b(?:GRANT|REVOKE)\\b[^;]*\\bpublic\\.${trocada}\\b`).test(
        mig,
      ),
      `a migration mexe na ACL de ${trocada}`,
    );
  // a tabela de contadores: RLS ligada e REVOKE de tudo para PUBLIC, anon e authenticated
  assertStringIncludes(
    mig,
    "ALTER TABLE public.email_da_loja_contadores ENABLE ROW LEVEL SECURITY;",
  );
  for (const papel of ["PUBLIC", "anon", "authenticated"])
    assertStringIncludes(
      mig,
      `REVOKE ALL ON TABLE public.email_da_loja_contadores FROM ${papel};`,
    );
  // as colunas que a 21b exige aparecem nos corpos novos
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_21B}.sql`);
  const lista = b.match(/unnest\(ARRAY\[([\s\S]*?)\]\)/);
  assert(lista, "a 21b não traz a lista de colunas");
  const colunas = [...lista[1].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]);
  assertEquals(colunas.length, 14);
  for (const c of colunas)
    assertStringIncludes(
      mig,
      c.split(".")[2],
      `a coluna ${c} não aparece na migration`,
    );
});

Deno.test("21a/21b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portão) no job bloqueante, depois de aplica, e é disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "teto-de-email-viva",
      "      - name: Prova viva do teto de e-mail e do codigo do convidado (migration 20261217)",
    ],
    [
      "teto-de-email-portao-viva",
      "      - name: Prova viva do portao do teto de e-mail (consultas 21a e 21b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} não está no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs não existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `não achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_21A}.sql`,
      `scripts/publicacao/consultas/${NOME_21B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 22a/22b (12/10/2026) — a PROVA DE OBJETOS do lote 20261218000000 + 20261218000100 +
// 20261219000000 (a foto do perfil tem teto; a contagem do push e a view de produtos do painel
// deixam de atender o visitante sem login; configuracoes e codigos so pelo servidor; a lista de
// perfis publicos so para quem esta logado). A 22a e' a consulta do lote (DEPOIS); a 22b a de
// ausencia (ANTES). As duas sao de ROL FECHADO (15 e 11 linhas) e so leem o catalogo. Estes testes
// medem o texto dos .sql contra os ARQUIVOS desta arvore; a decisao de cada consulta num Postgres
// real fica com tests/banco/portas-do-banco-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_22A = "22a-conferir-portas-do-banco-aplicado";
const NOME_22B = "22b-antes-portas-do-banco-estado-vigente";
const MIGRACAO_218 = `${MIGRATIONS_DIR}/20261218000000_a_foto_do_perfil_tem_teto_e_o_painel_fecha_ao_visitante.sql`;
const MIGRACAO_2181 = `${MIGRATIONS_DIR}/20261218000100_configuracoes_e_codigos_so_do_servidor.sql`;
const MIGRACAO_219 = `${MIGRATIONS_DIR}/20261219000000_perfil_publico_so_de_quem_escreveu.sql`;

/** Os valores do lote 22 recalculados dos ARQUIVOS. */
async function hashesDoLote22() {
  const { createHash } = require("node:crypto");
  const sha = (s: string) =>
    createHash("sha256").update(s, "utf8").digest("hex");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const ler = async (a: string) =>
    (await Deno.readTextFile(a)).replace(/\r\n/g, "\n");
  /** O texto entre as aspas de dolar da ULTIMA definicao de public.<nome>( no texto. */
  const corpoDe = (texto: string, nome: string) => {
    // eslint-disable-next-line security/detect-non-literal-regexp -- nome fixo das chamadas abaixo
    const re = new RegExp(
      `^CREATE (?:OR REPLACE )?FUNCTION public\\.${nome}\\(`,
      "gm",
    );
    const achados = [...texto.matchAll(re)];
    if (achados.length === 0) return null;
    const ini = achados[achados.length - 1].index as number;
    const tag = texto.slice(ini).match(/\bAS (\$[a-z_]*\$)/);
    assert(tag && tag.index !== undefined, `sem aspas de dolar em ${nome}`);
    const abre = ini + tag.index + tag[0].length;
    const fim = texto.indexOf(tag[1], abre);
    assert(fim > abre, `sem o fim do corpo de ${nome}`);
    return texto.slice(abre, fim);
  };
  /** A ULTIMA migration versionada (ate `ate`, inclusive) que define public.<nome>. */
  const ultimaDefinicao = async (nome: string, ate: string) => {
    const nomes = [...Deno.readDirSync(MIGRATIONS_DIR)]
      .filter(
        (e) => e.isFile && /^\d{14}_.*\.sql$/.test(e.name) && e.name <= ate,
      )
      .map((e) => e.name)
      .sort();
    let achado: { arquivo: string; corpo: string } | null = null;
    for (const n of nomes) {
      const c = corpoDe(await ler(`${MIGRATIONS_DIR}/${n}`), nome);
      if (c !== null) achado = { arquivo: n, corpo: c };
    }
    assert(achado, `nenhuma migration define ${nome}`);
    return achado;
  };
  const mig218 = await ler(MIGRACAO_218);
  const rb218 = await ler(rollbackDe(MIGRACAO_218));
  const mig2181 = await ler(MIGRACAO_2181);
  const mig219 = await ler(MIGRACAO_219);
  const rb219 = await ler(rollbackDe(MIGRACAO_219));
  const gatilho = corpoDe(mig218, "perfil_recusa_imagem_grande");
  assert(gatilho !== null);
  const push = await ultimaDefinicao(
    "get_segmented_push_count",
    "20261219999999",
  );
  const admin = await ultimaDefinicao("rls_admin_atual", "20261219999999");
  // o literal deparseado que o pre-voo e a conferencia da 20261219 citam (E'' com \n e '')
  const lit = mig219.match(/v_qual = E'((?:[^']|'')*)'/);
  assert(lit, "a 20261219 nao cita o literal deparseado");
  const deparse = lit[1].replace(/''/g, "'").replace(/\\n/g, "\n");
  return {
    gatilho: {
      lf: sha(gatilho),
      crlf: sha(gatilho.replace(/\n/g, "\r\n")),
      md5: md5(gatilho),
    },
    push: { arquivo: push.arquivo, md5: md5(push.corpo) },
    // A sucessora da contagem (20261693000000: o aviso em massa nao conta a equipe da loja), que a 22a aceita ao lado do corpo da 99.
    pushSucessora: md5(
      corpoDe(
        await ler(
          `${MIGRATIONS_DIR}/20261693000000_o_aviso_em_massa_nao_conta_a_equipe_da_loja.sql`,
        ),
        "get_segmented_push_count",
      ) as string,
    ),
    admin: { arquivo: admin.arquivo, md5: md5(admin.corpo) },
    politica: md5(deparse.replace(/public\./g, "").replace(/auth\./g, "")),
    deparse,
    mig218,
    rb218,
    mig2181,
    mig219,
    rb219,
  };
}

for (const [nome, nItens] of [
  [NOME_22A, 15],
  [NOME_22B, 11],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${nItens} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_class",
      "pg_attribute",
      "pg_policy",
      "pg_trigger",
      "pg_roles",
      "aclexplode",
      "unnest",
      "lateral",
      "fn",
      "pol",
      "tab",
      "fechada",
      "faltam",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.)?(?:profiles|public_profiles|reviews|questions|app_settings|otp_verifications|vw_produtos_admin)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, nItens);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("22a/22b — os hashes sao EXATAMENTE os que os arquivos definem (gatilho, politica, push da ULTIMA definicao, rls_admin_atual) e cruzam com os pre-voos e as conferencias", async (t) => {
  const h = await hashesDoLote22();
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22A}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22B}.sql`),
  );
  // todo token hex de 32 (md5) ou 64 (sha256) digitos, sozinho no literal ou seguido de texto
  // ('<md5> PUBLIC=...')
  const hex = (sql: string, n: 32 | 64) => [
    ...new Set(
      [
        ...sql.matchAll(
          n === 64
            ? /(?<![0-9a-f])([0-9a-f]{64})(?![0-9a-f])/g
            : /(?<![0-9a-f])([0-9a-f]{32})(?![0-9a-f])/g,
        ),
      ].map((m) => m[1]),
    ),
  ];
  await t.step("as definicoes de onde vem cada valor sao as esperadas", () => {
    assertEquals(
      h.push.arquivo,
      "20261199000000_portas_do_painel_exigem_admin_atual.sql",
    );
    assertEquals(
      h.admin.arquivo,
      "20261197000000_dinheiro_exige_admin_atual.sql",
    );
    assert(h.gatilho.lf !== h.gatilho.crlf);
  });
  await t.step(
    "22a: so os 2 sha256 do corpo do gatilho, na linha [LF, LF, CRLF, LF]",
    () => {
      assertEquals(hex(sqlA, 64).sort(), [h.gatilho.lf, h.gatilho.crlf].sort());
      const linha = linhaDoItem(
        sqlA,
        "perfil_recusa_imagem_grande: corpo e o da 20261218000000 (sha256)",
      );
      assertEquals(
        [...linha.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]),
        [h.gatilho.lf, h.gatilho.lf, h.gatilho.crlf, h.gatilho.lf],
      );
    },
  );
  await t.step(
    "22a: so os md5 da politica (do literal da migration), do push e da sucessora do push",
    () => {
      assertEquals(
        hex(sqlA, 32).sort(),
        [h.politica, h.push.md5, h.pushSucessora].sort(),
      );
      assertStringIncludes(
        linhaDoItem(sqlA, "get_segmented_push_count: corpo e o vigente (md5)"),
        `CASE WHEN f.m = '${h.pushSucessora}' THEN '${h.push.md5}' ELSE f.m END`,
      );
      assertStringIncludes(
        linhaDoItem(
          sqlA,
          "public_profiles: condicao da politica e a da 20261219000000 (md5)",
        ),
        `'${h.politica}'`,
      );
      assertStringIncludes(
        linhaDoItem(sqlA, "get_segmented_push_count: corpo e o vigente (md5)"),
        `'${h.push.md5}'`,
      );
    },
  );
  await t.step(
    "22b: nenhum sha256; so os md5 do push e do rls_admin_atual; nada do DEPOIS",
    () => {
      assertEquals(hex(sqlB, 64), []);
      assertEquals(hex(sqlB, 32).sort(), [h.push.md5, h.admin.md5].sort());
      assertStringIncludes(
        linhaDoItem(
          sqlB,
          "get_segmented_push_count: corpo e o da 20261199000000 (md5)",
        ),
        `'${h.push.md5}'`,
      );
      assertStringIncludes(
        linhaDoItem(
          sqlB,
          "rls_admin_atual: corpo da 20261197000000 (md5) e EXECUTE",
        ),
        `'${h.admin.md5} PUBLIC=nao anon=nao authenticated=sim service_role=sim'`,
      );
      for (const proibido of [h.politica, h.gatilho.lf, h.gatilho.crlf])
        assert(!sqlB.includes(proibido), `22b aceitaria ${proibido}`);
    },
  );
  await t.step(
    "pre-voos e conferencias das migrations e dos rollbacks citam os mesmos valores",
    () => {
      for (const [arq, texto] of [
        ["20261218000000", h.mig218],
        ["rollback 20261218000000", h.rb218],
      ]) {
        assertStringIncludes(
          texto,
          `'${h.push.md5}'`,
          `${arq}: sem o md5 do push`,
        );
        assertStringIncludes(
          texto,
          `'${h.gatilho.md5}'`,
          `${arq}: sem o md5 do gatilho`,
        );
      }
      assertStringIncludes(
        h.mig219,
        `'${h.admin.md5}'`,
        "20261219: sem o md5 de rls_admin_atual",
      );
      // o literal deparseado aparece no pre-voo e na conferencia da migration e no pre-voo do rollback
      const literal = h.mig219.match(/v_qual = E'((?:[^']|'')*)'/);
      assert(literal);
      assertEquals(
        h.mig219.split(literal[1]).length - 1,
        2,
        "pre-voo e conferencia da 20261219",
      );
      assertStringIncludes(
        h.rb219,
        literal[1],
        "pre-voo do rollback da 20261219",
      );
    },
  );
  await t.step(
    "a definicao do gatilho que a 22a exige e a que a migration cria e confere",
    () => {
      const i = h.mig218.indexOf(
        "CREATE OR REPLACE TRIGGER tr_perfil_recusa_imagem_grande",
      );
      assert(i >= 0);
      const criado = h.mig218
        .slice(i, h.mig218.indexOf(";", i))
        .replace(/\s+/g, " ")
        .replace("CREATE OR REPLACE TRIGGER", "CREATE TRIGGER")
        .replace(/public\./g, "");
      const def =
        "CREATE TRIGGER tr_perfil_recusa_imagem_grande BEFORE INSERT OR UPDATE OF avatar_url, cover_url ON profiles FOR EACH ROW EXECUTE FUNCTION perfil_recusa_imagem_grande()";
      assertEquals(criado, def);
      assertStringIncludes(sqlA, `'${def}'`);
      assertStringIncludes(
        h.mig218,
        `'${def}'`,
        "a conferencia da 20261218 nao cita a definicao",
      );
    },
  );
});

Deno.test("22a/22b — os papeis e a condicao que as consultas esperam sao os que as migrations e os rollbacks deixam", async () => {
  const mig218 = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_218));
  const rb218 = sqlSemComentarios(
    await Deno.readTextFile(rollbackDe(MIGRACAO_218)),
  );
  const mig2181 = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_2181));
  const mig219 = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_219));
  const rb219 = sqlSemComentarios(
    await Deno.readTextFile(rollbackDe(MIGRACAO_219)),
  );
  const sqlA = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22A}.sql`),
  );
  const sqlB = sqlSemComentarios(
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22B}.sql`),
  );
  // gatilho: EXECUTE fechado para os tres e nao e' SECURITY DEFINER
  for (const papel of ["PUBLIC", "anon", "authenticated"])
    assertStringIncludes(
      mig218,
      `REVOKE ALL ON FUNCTION public.perfil_recusa_imagem_grande() FROM ${papel};`,
    );
  const cab = mig218.slice(
    mig218.indexOf(
      "CREATE OR REPLACE FUNCTION public.perfil_recusa_imagem_grande()",
    ),
  );
  assert(!/SECURITY DEFINER/i.test(cab.slice(0, cab.indexOf("AS $$"))));
  assertStringIncludes(
    linhaDoItem(
      sqlA,
      "perfil_recusa_imagem_grande: EXECUTE fechado e sem SECURITY DEFINER",
    ),
    "'PUBLIC=nao anon=nao authenticated=nao definer=nao'",
  );
  // push: DEPOIS so authenticated e service_role; o rollback devolve PUBLIC e anon (= a 22b)
  const push = "public.get_segmented_push_count(text, numeric, integer)";
  for (const papel of ["PUBLIC", "anon"])
    assertStringIncludes(
      mig218,
      `REVOKE ALL ON FUNCTION ${push} FROM ${papel};`,
    );
  for (const papel of ["authenticated", "service_role"])
    assertStringIncludes(
      mig218,
      `GRANT EXECUTE ON FUNCTION ${push} TO ${papel};`,
    );
  for (const papel of ["PUBLIC", "anon"])
    assertStringIncludes(
      rb218,
      `GRANT EXECUTE ON FUNCTION ${push} TO ${papel};`,
    );
  assertStringIncludes(
    linhaDoItem(sqlA, "get_segmented_push_count: EXECUTE"),
    "'PUBLIC=nao anon=nao authenticated=sim service_role=sim'",
  );
  assertStringIncludes(
    linhaDoItem(sqlB, "get_segmented_push_count: EXECUTE"),
    "'PUBLIC=sim anon=sim authenticated=sim service_role=sim'",
  );
  assert(
    !/CREATE (?:OR REPLACE )?FUNCTION public\.get_segmented_push_count/.test(
      mig218,
    ),
    "a 20261218 recria o push",
  );
  // view do painel: REVOKE ALL de PUBLIC e anon; o rollback devolve SELECT e REFERENCES ao anon
  for (const papel of ["PUBLIC", "anon"])
    assertStringIncludes(
      mig218,
      `REVOKE ALL ON TABLE public.vw_produtos_admin FROM ${papel};`,
    );
  assert(
    !/\b(?:GRANT|REVOKE)\b[^;]*\bvw_produtos_admin\b[^;]*\bauthenticated\b/.test(
      mig218,
    ),
    "a 20261218 mexe no authenticated da view",
  );
  assertStringIncludes(
    rb218,
    "GRANT SELECT, REFERENCES ON TABLE public.vw_produtos_admin TO anon;",
  );
  // configuracoes e codigos: REVOKE ALL dos tres papeis nas duas tabelas
  for (const tabela of ["app_settings", "otp_verifications"])
    for (const papel of ["PUBLIC", "anon", "authenticated"])
      assertStringIncludes(
        mig2181,
        `REVOKE ALL ON TABLE public.${tabela} FROM ${papel};`,
      );
  // politica: DEPOIS so authenticated; o rollback devolve USING (true) para todos (= a 22b)
  assertStringIncludes(
    mig219,
    "CREATE POLICY public_profiles_select_policy ON public.public_profiles\n  FOR SELECT TO authenticated\n",
  );
  assertStringIncludes(
    rb219,
    "CREATE POLICY public_profiles_select_policy ON public.public_profiles FOR SELECT USING (true);",
  );
  assertStringIncludes(
    sqlA,
    "'public_profiles_select_policy SELECT permissiva authenticated'",
  );
  assertStringIncludes(
    sqlB,
    "'public_profiles_select_policy SELECT permissiva public'",
  );
  // as colunas que a 22b exige aparecem nas migrations do lote
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_22B}.sql`);
  const lista = b.match(/unnest\(ARRAY\[([\s\S]*?)\]\)/);
  assert(lista, "a 22b nao traz a lista de colunas");
  const colunas = [...lista[1].matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]);
  assertEquals(colunas.length, 6);
  for (const c of colunas) {
    const [, tabela, coluna] = c.split(".");
    const texto = tabela === "profiles" ? mig218 : mig219;
    assertStringIncludes(
      texto,
      coluna,
      `a coluna ${c} nao aparece na migration`,
    );
  }
});

Deno.test("22a/22b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "portas-do-banco-viva",
      "      - name: Prova viva das portas pequenas do banco (migrations 20261218 e 20261219)",
    ],
    [
      "portas-do-banco-portao-viva",
      "      - name: Prova viva do portao das portas pequenas do banco (consultas 22a e 22b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      "scripts/publicacao/conferir-banco.cjs",
      `scripts/publicacao/consultas/${NOME_22A}.sql`,
      `scripts/publicacao/consultas/${NOME_22B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "scripts/frota/publicar-release.mjs",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 23a/23b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261220000000 (a consulta antiga de
// pedido por codigo, get_orders_by_otp_v1, fecha para o visitante e para a conta logada). A 23a e'
// a consulta do lote (DEPOIS: v1 fechada, v2 aberta, corpos); a 23b a de ausencia (ANTES: v1 aberta).
// As duas sao de ROL FECHADO (5 e 5 linhas) e so leem o catalogo. Estes testes medem o texto dos
// .sql contra os ARQUIVOS desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/consulta-antiga-de-pedido-portao-viva.cjs (rodado no rpc-ci.yml).
const NOME_23A = "23a-conferir-consulta-antiga-de-pedido-fechada";
const NOME_23B = "23b-antes-consulta-antiga-de-pedido-aberta";
const MIGRACAO_220 = `${MIGRATIONS_DIR}/20261220000000_a_consulta_antiga_de_pedido_por_codigo_fecha_para_o_visitante.sql`;

for (const [nome, nItens] of [
  [NOME_23A, 5],
  [NOME_23B, 5],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${nItens} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:marketplace_orders|otp_verifications|email_da_loja_contadores|users)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, nItens);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("23a/23b — os md5 sao EXATAMENTE os dos corpos da 20261217000000 (v1 e v2), os mesmos do pre-voo da 20261220000000 e do rollback; o EXECUTE esperado e o que a migration e o rollback deixam", async () => {
  const { porFuncao } = await hashesDoLote21();
  const v1 = porFuncao.get("get_orders_by_otp_v1").depois.md5;
  const v2 = porFuncao.get("get_orders_by_otp_v2").depois.md5;
  assertEquals(v1, "277776acaf395fa864cc3e2cb0638237");
  assertEquals(v2, "53b5e632657b82206daa6aa992a50c0d");
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_23A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_23B}.sql`);
  const mig = await Deno.readTextFile(MIGRACAO_220);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_220));
  for (const [nome, sql] of [
    [NOME_23A, a],
    [NOME_23B, b],
  ] as Array<[string, string]>) {
    assertStringIncludes(sql, `'${v1}'`, `${nome}: md5 da v1`);
    assertStringIncludes(sql, `'${v2}'`, `${nome}: md5 da v2`);
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  }
  assertStringIncludes(mig, `'${v1}'`);
  assertStringIncludes(rb, `'${v1}'`);
  // o EXECUTE: a 23a espera a v1 FECHADA (service_role sim) e a 23b ABERTA; a v2 aberta nas duas
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=nao service_role=sim'",
  );
  const aberta = /'PUBLIC=nao anon=sim authenticated=sim service_role=sim'/g;
  assertEquals([...a.matchAll(aberta)].length, 1, "23a: so a v2 esta aberta");
  assertEquals([...b.matchAll(aberta)].length, 2, "23b: v1 e v2 abertas");
  // a migration fecha e o rollback abre exatamente o que as consultas medem
  const m = sqlSemComentarios(mig);
  for (const papel of ["PUBLIC", "anon", "authenticated"])
    assertStringIncludes(
      m,
      `REVOKE EXECUTE ON FUNCTION public.get_orders_by_otp_v1(text, text) FROM ${papel};`,
    );
  const r = sqlSemComentarios(rb);
  for (const papel of ["anon", "authenticated"])
    assertStringIncludes(
      r,
      `GRANT EXECUTE ON FUNCTION public.get_orders_by_otp_v1(text, text) TO ${papel};`,
    );
});

Deno.test("21a continua certa depois do corte: a linha de EXECUTE da v1 vale aberta ou fechada; a 21b NAO foi afrouxada e diz que o rollback da 20261220 vem antes", async () => {
  const a21 = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_21A}.sql`);
  assertStringIncludes(a21, "'PUBLIC=nao anon=nao authenticated=nao'");
  assertStringIncludes(a21, "'PUBLIC=nao anon=sim authenticated=sim'");
  assertStringIncludes(a21, "20261220000000");
  const b21 = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_21B}.sql`);
  assertStringIncludes(b21, "20261220000000");
  assertStringIncludes(b21, "SEMPRE");
  assertStringIncludes(
    b21,
    "SELECT 'get_orders_by_otp_v1: EXECUTE', 'PUBLIC=nao anon=sim authenticated=sim',",
  );
});

Deno.test("23a/23b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "consulta-antiga-de-pedido-viva",
      "      - name: Prova viva da consulta antiga de pedido por codigo (migration 20261220)",
    ],
    [
      "consulta-antiga-de-pedido-portao-viva",
      "      - name: Prova viva do portao da consulta antiga de pedido (consultas 23a e 23b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_23A}.sql`,
      `scripts/publicacao/consultas/${NOME_23B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 24a/24b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261221000000 (a media de avaliacoes,
// get_reviews_metrics, e o voto "util", increment_helpful, fecham para o visitante sem login). A 24a e'
// a consulta do lote (DEPOIS: as duas FECHADAS para anon, authenticated e service_role sim); a 24b a de
// ausencia (ANTES: as duas abertas a anon e authenticated). As duas sao de ROL FECHADO (3 e 3 linhas) e so
// leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS desta arvore; a decisao de cada
// consulta num Postgres real fica com tests/banco/avaliacoes-fechadas-ao-visitante-portao-viva.cjs.
const NOME_24A = "24a-conferir-avaliacoes-fechadas-ao-visitante";
const NOME_24B = "24b-antes-avaliacoes-abertas-ao-visitante";
const MIGRACAO_221 = `${MIGRATIONS_DIR}/20261221000000_a_media_de_avaliacoes_e_o_voto_util_fecham_para_o_visitante.sql`;

for (const nome of [NOME_24A, NOME_24B]) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de 3 itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:reviews|review_votes|marketplace_orders|users)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, 3);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("24a/24b — o EXECUTE esperado e o que a migration e o rollback deixam: a 24a espera as duas FECHADAS para anon, a 24b ABERTAS; a migration fecha PUBLIC e anon e o rollback abre so anon", async () => {
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_24A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_24B}.sql`);
  const fechada = /'PUBLIC=nao anon=nao authenticated=sim service_role=sim'/g;
  const aberta = /'PUBLIC=nao anon=sim authenticated=sim service_role=sim'/g;
  assertEquals([...a.matchAll(fechada)].length, 2, "24a: as duas fechadas");
  assertEquals([...a.matchAll(aberta)].length, 0, "24a: nenhuma aberta");
  assertEquals([...b.matchAll(aberta)].length, 2, "24b: as duas abertas");
  assertEquals([...b.matchAll(fechada)].length, 0, "24b: nenhuma fechada");
  for (const sql of [a, b])
    for (const f of [
      "public.get_reviews_metrics(text,integer)",
      "public.increment_helpful(uuid)",
    ])
      assertStringIncludes(sql, `'${f}'`);
  const m = sqlSemComentarios(await Deno.readTextFile(MIGRACAO_221));
  const r = sqlSemComentarios(
    await Deno.readTextFile(rollbackDe(MIGRACAO_221)),
  );
  for (const f of [
    "public.get_reviews_metrics(text, integer)",
    "public.increment_helpful(uuid)",
  ]) {
    assertStringIncludes(
      m,
      `REVOKE EXECUTE ON FUNCTION ${f} FROM PUBLIC, anon;`,
    );
    assertStringIncludes(m, `GRANT EXECUTE ON FUNCTION ${f} TO authenticated;`);
    assertStringIncludes(r, `GRANT EXECUTE ON FUNCTION ${f} TO anon;`);
  }
});

Deno.test("24a/24b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "avaliacoes-fechadas-ao-visitante-viva",
      "      - name: Prova viva das avaliacoes fechadas ao visitante (migration 20261221)",
    ],
    [
      "avaliacoes-fechadas-ao-visitante-portao-viva",
      "      - name: Prova viva do portao das avaliacoes fechadas ao visitante (consultas 24a e 24b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_24A}.sql`,
      `scripts/publicacao/consultas/${NOME_24B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 25a/25b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261222000000 (a media de avaliacoes,
// get_reviews_metrics, so responde ao administrador: o corpo passa a exigir is_admin()). A 25a e' a consulta do
// lote (DEPOIS: corpo novo por md5, guarda no corpo, atributos de sempre, EXECUTE fechado ao visitante); a 25b a
// de ausencia (ANTES: o corpo da baseline sem a guarda e os atributos; NAO mede a ACL, que e' da 24a). As duas
// sao de ROL FECHADO (5 e 4 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS
// desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/media-de-avaliacoes-so-admin-portao-viva.cjs.
const NOME_25A = "25a-conferir-media-de-avaliacoes-so-admin";
const NOME_25B = "25b-antes-media-de-avaliacoes-sem-guarda";
const MIGRACAO_222 = `${MIGRATIONS_DIR}/20261222000000_a_media_de_avaliacoes_so_responde_ao_administrador.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_25A, 5],
  [NOME_25B, 4],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:reviews|review_votes|marketplace_orders|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("25a/25b — o md5 da 25a e' o do corpo NOVO que o arquivo da migration carrega, o da 25b e' o do corpo da BASELINE (o mesmo do pre-voo e do rollback); a 25b nao mede ACL e a 25a espera a ACL fechada da 20261221000000", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, de = 0) => {
    const i = sql.indexOf("AS $$", de) + 5;
    return sql.slice(i, sql.indexOf("$$;", i));
  };
  const mig = await Deno.readTextFile(MIGRACAO_222);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_222));
  const base = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20260806000000_baseline_do_schema_vivo.sql`,
  );
  const novo = md5(corpoDe(mig));
  const antigo = md5(
    corpoDe(base, base.indexOf("CREATE FUNCTION public.get_reviews_metrics(")),
  );
  assertEquals(antigo, "f7fb638c20dce1ae26509f4ffc563120");
  assertEquals(
    md5(corpoDe(rb)),
    antigo,
    "o rollback recria o corpo da baseline",
  );
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_25A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_25B}.sql`);
  assertStringIncludes(a, `'${novo}'`, "25a: md5 do corpo novo");
  assert(!a.includes(antigo), "25a nao cita o corpo antigo");
  assertStringIncludes(b, `'${antigo}'`, "25b: md5 do corpo da baseline");
  assert(!b.includes(novo), "25b nao cita o corpo novo");
  for (const [nome, sql] of [
    [NOME_25A, a],
    [NOME_25B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // o pre-voo e a conferencia da migration declaram os mesmos dois hashes
  assertStringIncludes(mig, `'${novo}'`);
  assertStringIncludes(mig, `'${antigo}'`);
  assertStringIncludes(rb, `'${novo}'`);
  // a ACL: a 25a espera a fechada, a 25b nem a mede (e a 25b nao exige a 20261221000000 aplicada)
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=sim service_role=sim'",
  );
  assert(!/aclexplode|has_function_privilege/.test(sqlSemComentarios(b)));
  // a guarda que as duas medem e' a mesma que a migration escreve
  assertStringIncludes(mig, "IF NOT public.is_admin() THEN");
  for (const sql of [a, b])
    assertStringIncludes(sql, "'IF NOT public.is_admin() THEN'");
  // a sucessora (20261381) troca so a guarda: a 25a aceita o md5 dela e a guarda nova (a 25b nunca)
  const mig81 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261381000000_ex_admin_perde_o_acesso_na_hora_no_resto_do_painel.sql`,
  );
  const ini81 = mig81.indexOf(
    "CREATE OR REPLACE FUNCTION public.get_reviews_metrics(",
  );
  assert(ini81 >= 0, "a 20261381 nao define get_reviews_metrics");
  const corpo81 = (() => {
    const i = mig81.indexOf("AS $function$", ini81) + "AS $function$".length;
    return mig81.slice(i, mig81.indexOf("$function$", i));
  })();
  const md5Sucessora = md5(corpo81);
  assertStringIncludes(
    a,
    `'${md5Sucessora}'`,
    "25a: aceita o md5 da sucessora",
  );
  assert(!b.includes(md5Sucessora), "25b nao cita o corpo da sucessora");
  assertStringIncludes(a, "'IF NOT public.is_admin_atual() THEN'");
  assert(!b.includes("is_admin_atual"), "25b nao conhece a guarda nova");
  // a 24a/24b (so ACL) nao foram tocadas: continuam sem medir corpo
  const a24 = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_24A}.sql`);
  assert(!/prosrc/.test(sqlSemComentarios(a24)));
});

Deno.test("25a/25b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "media-de-avaliacoes-so-admin-viva",
      "      - name: Prova viva da media de avaliacoes so para o admin (migration 20261222)",
    ],
    [
      "media-de-avaliacoes-so-admin-portao-viva",
      "      - name: Prova viva do portao da media de avaliacoes so-admin (consultas 25a e 25b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_25A}.sql`,
      `scripts/publicacao/consultas/${NOME_25B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 26a/26b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261223000000 (o voto util, increment_helpful, so
// vale em avaliacao que o publico ve: o corpo passa a exigir reviews.status = 'publicada'). A 26a e' a consulta do
// lote (DEPOIS: corpo novo por md5, guarda no corpo, atributos de sempre, EXECUTE fechado ao visitante); a 26b a
// de ausencia (ANTES: o corpo da 20261050000000 sem a guarda e os atributos; NAO mede a ACL, que e' da 24a). As duas
// sao de ROL FECHADO (5 e 4 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS
// desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/voto-util-so-em-avaliacao-publica-portao-viva.cjs.
const NOME_26A = "26a-conferir-voto-util-so-em-avaliacao-publica";
const NOME_26B = "26b-antes-voto-util-sem-guarda-de-status";
const MIGRACAO_223 = `${MIGRATIONS_DIR}/20261223000000_o_voto_util_so_em_avaliacao_que_o_publico_ve.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_26A, 5],
  [NOME_26B, 4],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:reviews|review_votes|marketplace_orders|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("26a/26b — o md5 da 26a e' o do corpo NOVO que o arquivo da migration carrega, o da 26b e' o do corpo da 20261050000000 (o mesmo do pre-voo e do rollback); a 26b nao mede ACL e a 26a espera a ACL fechada da 20261221000000", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string) => {
    const i = sql.indexOf("AS $function$") + "AS $function$".length;
    return sql.slice(i, sql.indexOf("$function$;", i));
  };
  const mig = await Deno.readTextFile(MIGRACAO_223);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_223));
  const antiga = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261050000000_o_voto_util_tem_memoria_no_servidor.sql`,
  );
  const novo = md5(corpoDe(mig));
  const antigo = md5(corpoDe(antiga));
  assertEquals(antigo, "25931ffa61160aa410e265f29c23532d");
  assertEquals(
    md5(corpoDe(rb)),
    antigo,
    "o rollback recria o corpo da 20261050000000",
  );
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_26A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_26B}.sql`);
  assertStringIncludes(a, `'${novo}'`, "26a: md5 do corpo novo");
  assert(!a.includes(antigo), "26a nao cita o corpo antigo");
  assertStringIncludes(b, `'${antigo}'`, "26b: md5 do corpo da 20261050000000");
  assert(!b.includes(novo), "26b nao cita o corpo novo");
  for (const [nome, sql] of [
    [NOME_26A, a],
    [NOME_26B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // o pre-voo e a conferencia da migration declaram os mesmos dois hashes
  assertStringIncludes(mig, `'${novo}'`);
  assertStringIncludes(mig, `'${antigo}'`);
  assertStringIncludes(rb, `'${novo}'`);
  // a ACL: a 26a espera a fechada, a 26b nem a mede (e a 26b nao exige a 20261221000000 aplicada)
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=sim service_role=sim'",
  );
  assert(!/aclexplode|has_function_privilege/.test(sqlSemComentarios(b)));
  // a guarda que as duas medem e' a mesma que o corpo da migration escreve
  assertStringIncludes(
    corpoDe(mig),
    "id = v_review_id AND status = 'publicada'",
  );
  for (const sql of [a, b])
    assertStringIncludes(sql, "id = v_review_id AND status = ''publicada''");
  // a 24a/24b (so ACL) nao foram tocadas: continuam sem medir corpo
  const a24 = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_24A}.sql`);
  assert(!/prosrc/.test(sqlSemComentarios(a24)));
});

Deno.test("26a/26b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "voto-util-so-em-avaliacao-publica-viva",
      "      - name: Prova viva do voto util so em avaliacao publica (migration 20261223)",
    ],
    [
      "voto-util-so-em-avaliacao-publica-portao-viva",
      "      - name: Prova viva do portao do voto util so em avaliacao publica (consultas 26a e 26b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_26A}.sql`,
      `scripts/publicacao/consultas/${NOME_26B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 27m (14/10/2026) — MEDICAO das avaliacoes que podem ter sido forjadas pela API antes do gatilho da migration
// 20261224000000 (a avaliacao nasce sem a resposta da loja). Consulta de LEITURA, de rol ABERTO (molde da 18a/22m:
// tipo/objeto/detalhe, sem coluna `ok`, nunca prova do portao). O que este teste prende: ela le so o catalogo, o
// registro de migrations e DUAS tabelas (reviews e push_notifications_log) SO por agregado; nenhuma coluna de
// pessoa, nenhum id e nenhum texto de resposta sai no log do run (merchant_reply so e' testada por "vazia?").
// O COMPORTAMENTO (as contagens certas, a resposta legitima nao contada, o limite por produto) e' provado com
// Postgres real em tests/banco/avaliacao-nasce-sem-resposta-da-loja-viva.cjs.
const NOME_27M = "27m-medir-avaliacao-forjada";
Deno.test(`${NOME_27M} — no menu, UM SELECT so leitura de rol aberto, so catalogo e duas tabelas por agregado, nenhum dado de pessoa nem texto de resposta`, async (t) => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_27M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  await t.step("esta no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "nao achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${NOME_27M}\n`, i) > i,
      `falta a opcao ${NOME_27M} no workflow`,
    );
  });
  await t.step(
    "um statement, comeca por WITH, sem palavra de escrita e sem SQL dinamico",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentario/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml|dblink\w*|format|pg_read_file|lo_import|pg_sleep)\b/i.test(
          semTexto,
        ),
        "SQL dinamico, leitura de arquivo ou espera",
      );
    },
  );
  await t.step("a saida final e tipo, objeto, detalhe, em ordem fixa", () => {
    assert(
      /SELECT tipo, objeto, detalhe\s+FROM r\s+ORDER BY ordem, objeto, detalhe;/.test(
        limpo,
      ),
      "a saida final tem de ser tipo, objeto, detalhe, com ORDER BY ordem, objeto, detalhe",
    );
  });
  await t.step(
    "rol ABERTO: sem coluna `ok` e fora de ROL_FECHADO_POR_CONSULTA e de CONSULTAS_DE_ROL_FECHADO (nunca vira prova do portao)",
    async () => {
      assert(!/\bAS ok\b/i.test(semTexto), "a 27m nao tem coluna ok");
      assert(
        !Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_27M),
        "a 27m e de rol aberto: nao pode estar no rol fechado",
      );
      const { CONSULTAS_DE_ROL_FECHADO } = await import(
        "../scripts/frota/publicar-release.mjs"
      );
      assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_27M));
    },
  );
  await t.step(
    "so le catalogo, o registro de migrations e DUAS tabelas (reviews, push_notifications_log)",
    () => {
      const permitidos = new Set([
        "public.reviews",
        "public.push_notifications_log",
        "pg_roles",
        "pg_trigger",
        "pg_proc",
        "supabase_migrations.schema_migrations",
        // as CTEs da propria consulta
        "av",
        "sinais",
        "nomes",
        "ativos",
        "contados",
        "r",
      ]);
      const alvos = [...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi)]
        .map((m) => m[1].toLowerCase())
        .filter((a) => a !== "lateral"); // `CROSS JOIN LATERAL (VALUES ...)` nao e' tabela
      assert(alvos.length > 0);
      for (const a of alvos)
        assert(permitidos.has(a), `a 27m le ${a}, fora da lista do permitido`);
      assert(alvos.includes("public.reviews"));
      assert(alvos.includes("public.push_notifications_log"));
    },
  );
  await t.step(
    "nenhuma coluna de pessoa nem de texto livre, nenhum id: merchant_reply so e' testada por vazia (IS NOT NULL / btrim)",
    () => {
      assert(
        !/\b(comment|user_id|email|full_name|cpf|phone|whatsapp|customer\w*|avatar\w*|id)\b/i.test(
          semTexto,
        ),
        "a 27m toca coluna de pessoa, texto livre ou id",
      );
      const semPermitido = semTexto.replace(
        /\(r\.merchant_reply IS NOT NULL AND btrim\(r\.merchant_reply\) <> ''\)/,
        "",
      );
      assert(
        !/\bmerchant_reply\b(?!_at)/.test(semPermitido),
        "merchant_reply aparece fora do teste de vazia",
      );
    },
  );
  await t.step(
    "cobre cada medicao: controle, gatilho, migration, contagem e os 11 sinais, com zero tambem aparecendo",
    () => {
      for (const tipo of [
        "controle",
        "gatilho",
        "migration",
        "contagem",
        "sinal",
      ])
        assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
      for (const nome of [
        "resposta preenchida",
        "resposta sem data da resposta",
        "data da resposta no futuro",
        "resposta sem nenhum log do produto",
        "resposta sem log na data (+-10 min)",
        "helpful maior que 0",
        "helpful >= 100",
        "helpful maior que 0 em avaliacao pendente",
        "criada no futuro",
        "criada mais de 1 dia no futuro",
        "SUSPEITA FORTE",
      ])
        assertStringIncludes(limpo, `'${nome}'`, `falta o sinal ${nome}`);
      // zero aparece: a lista de nomes e' LEFT JOIN dos contados, nunca so o que tem linha
      assert(
        /FROM nomes n\s+LEFT JOIN contados c ON c\.ordem = n\.ordem/.test(
          limpo,
        ),
      );
    },
  );
  await t.step(
    "o md5 do corpo e a versao da migration citados sao os da migration de verdade",
    async () => {
      const { createHash } = require("node:crypto");
      const migracao = (
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql`,
        )
      ).replace(/\r\n/g, "\n");
      const i = migracao.indexOf("AS $function$") + "AS $function$".length;
      const corpo = migracao.slice(i, migracao.indexOf("$function$;", i));
      const md5 = createHash("md5").update(corpo).digest("hex");
      assertStringIncludes(sql, `'${md5}'`);
      assertStringIncludes(sql, "'20261224000000'");
      assertStringIncludes(sql, "tr_avaliacao_nasce_sem_a_resposta_da_loja");
    },
  );
});

// 27a/27b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261224000000 (a avaliacao nasce sem a resposta da
// loja). A 27a e' a consulta do lote (DEPOIS: corpo por md5, limpeza das quatro colunas, atributos, EXECUTE fechado a
// todos, gatilho BEFORE INSERT); a 27b a de ausencia (ANTES: funcao e gatilho AUSENTES e o terreno de pe). As duas
// sao de ROL FECHADO (6 e 6 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS desta
// arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/avaliacao-nasce-sem-resposta-da-loja-portao-viva.cjs.
const NOME_27A = "27a-conferir-avaliacao-nasce-sem-resposta-da-loja";
const NOME_27B = "27b-antes-avaliacao-aceita-resposta-forjada";
const MIGRACAO_224 = `${MIGRATIONS_DIR}/20261224000000_a_avaliacao_nasce_sem_a_resposta_da_loja.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_27A, 6],
  [NOME_27B, 6],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "pg_trigger",
      "pg_attribute",
      "pg_type",
      "aclexplode",
      "alvo",
      "fn",
      "gat",
      "colunas",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:reviews|review_votes|marketplace_orders|users|public_profiles|produtos|push_notifications_log)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("27a/27b — o md5 da 27a e' o do corpo que o arquivo da migration carrega (o mesmo do pre-voo, da conferencia e do rollback); a 27b nao cita o corpo e nao mede ACL", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string) => {
    const i = sql.indexOf("AS $function$") + "AS $function$".length;
    return sql.slice(i, sql.indexOf("$function$;", i));
  };
  const mig = await Deno.readTextFile(MIGRACAO_224);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_224));
  const novo = md5(corpoDe(mig));
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_27A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_27B}.sql`);
  assertStringIncludes(a, `'${novo}'`, "27a: md5 do corpo");
  assert(!b.includes(novo), "27b nao cita o corpo novo");
  assertStringIncludes(
    a,
    "md5(replace(p.prosrc, chr(13), ''))",
    "27a: o md5 e do corpo sem \\r",
  );
  assertStringIncludes(mig, `'${novo}'`);
  assertStringIncludes(rb, `'${novo}'`);
  // a 27a espera a funcao FECHADA a todos (gatilho nao precisa de EXECUTE de quem grava); a 27b nem a mede
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=nao service_role=nao'",
  );
  assert(
    !/aclexplode|has_function_privilege|prosrc/.test(sqlSemComentarios(b)),
  );
  // o gatilho que as duas medem e' o que a migration cria
  for (const sql of [a, b])
    assertStringIncludes(sql, "tr_avaliacao_nasce_sem_a_resposta_da_loja");
  assertStringIncludes(
    mig,
    "CREATE OR REPLACE TRIGGER tr_avaliacao_nasce_sem_a_resposta_da_loja",
  );
});

Deno.test("27a/27b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const prova of [
    "avaliacao-nasce-sem-resposta-da-loja-viva",
    "avaliacao-nasce-sem-resposta-da-loja-portao-viva",
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_27A}.sql`,
      `scripts/publicacao/consultas/${NOME_27B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 30a/30b (14/10/2026) — a PROVA DE OBJETOS do lote das migrations 20261227000000 (crm_visao) e 20261228000000
// (painel_inicio): os numeros do painel. A 30a e' a consulta do lote (DEPOIS: os dois corpos novos por md5, o
// corte na mesma hora no corpo, atributos de sempre, EXECUTE fechado ao visitante: 9 linhas); a 30b a de ausencia
// (ANTES: o corpo da 20261199000000 e o da 20261212000000, sem o corte, e os atributos; NAO mede a ACL: 7 linhas).
// As duas sao de ROL FECHADO e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS desta
// arvore; a decisao de cada consulta num Postgres real fica com tests/banco/numeros-do-painel-portao-viva.cjs.
const NOME_30A = "30a-conferir-numeros-do-painel-aplicado";
const NOME_30B = "30b-antes-numeros-do-painel-corpos-vigentes";
const MIGRACAO_227 = `${MIGRATIONS_DIR}/20261227000000_o_crm_compara_o_que_e_comparavel.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_30A, 9],
  [NOME_30B, 7],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:marketplace_orders|order_refunds|devolucoes|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("30a/30b — os md5 da 30a sao os dos corpos NOVOS que os arquivos das duas migrations carregam, os da 30b os dos corpos VIGENTES (os mesmos do pre-voo e dos rollbacks); a 30b nao mede ACL e a 30a espera a ACL fechada", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, fn: string) => {
    const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini)) as RegExpExecArray;
    const abre = ini + m.index + m[0].length;
    return sql.slice(abre, sql.indexOf(m[1], abre));
  };
  const m27 = await Deno.readTextFile(MIGRACAO_227);
  const m28 = await Deno.readTextFile(MIGRACAO_228);
  const r27 = await Deno.readTextFile(rollbackDe(MIGRACAO_227));
  const r28 = await Deno.readTextFile(rollbackDe(MIGRACAO_228));
  const novoCrm = md5(corpoDe(m27, "crm_visao"));
  const novoPai = md5(corpoDe(m28, "painel_inicio"));
  const velhoCrm = md5(corpoDe(r27, "crm_visao"));
  const velhoPai = md5(corpoDe(r28, "painel_inicio"));
  assertEquals(novoCrm, "c33073503fccc6caa5f1085265501eae");
  assertEquals(novoPai, "ad5620273997ba9266f240f272bf399b");
  assertEquals(velhoCrm, "7f6ec1bc0fa9f40591c0b577201b7c36");
  assertEquals(velhoPai, "f11d22d076c59ab54d1beb280954dd15");
  // o corpo de antes e' o da migration que o definiu por ultimo (a 99 para o CRM, a 12 para o painel)
  assertEquals(
    md5(
      corpoDe(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261199000000_portas_do_painel_exigem_admin_atual.sql`,
        ),
        "crm_visao",
      ),
    ),
    velhoCrm,
  );
  assertEquals(
    md5(
      corpoDe(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261212000000_o_inicio_conta_estoque_baixo_pela_regra_da_loja.sql`,
        ),
        "painel_inicio",
      ),
    ),
    velhoPai,
  );
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_30A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_30B}.sql`);
  for (const novo of [novoCrm, novoPai]) {
    assertStringIncludes(a, `'${novo}'`, "30a: md5 do corpo novo");
    assert(!b.includes(novo), "30b nao cita corpo novo");
  }
  for (const velho of [velhoCrm, velhoPai]) {
    assertStringIncludes(b, `'${velho}'`, "30b: md5 do corpo vigente");
    assert(!a.includes(velho), "30a nao cita corpo vigente");
  }
  for (const [nome, sql] of [
    [NOME_30A, a],
    [NOME_30B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // o pre-voo e a conferencia das migrations e dos rollbacks declaram os mesmos hashes
  for (const sql of [m27, r27]) assertStringIncludes(sql, `'${novoCrm}'`);
  for (const sql of [m28, r28]) assertStringIncludes(sql, `'${novoPai}'`);
  assertStringIncludes(m27, `'${velhoCrm}'`);
  assertStringIncludes(m28, `'${velhoPai}'`);
  assertStringIncludes(r27, `'${velhoCrm}'`);
  assertStringIncludes(r28, `'${velhoPai}'`);
  // a ACL: a 30a espera a fechada nas duas funcoes, a 30b nem a mede
  assertEquals(
    a.split("'PUBLIC=nao anon=nao authenticated=sim service_role=sim'").length -
      1,
    2,
  );
  assert(!/aclexplode|has_function_privilege/.test(sqlSemComentarios(b)));
  // o marcador que as duas medem e' o corte que os corpos novos escrevem (e os vigentes nao tem)
  assertStringIncludes(corpoDe(m27, "crm_visao"), "::time <= v_hora");
  assertStringIncludes(corpoDe(m28, "painel_inicio"), "::time <= v_hora");
  // a sucessora da 28 (a 20261390, o lucro do Início conta o mês inteiro): a 30a a aceita (o `vivo` mostra o
  // esperado) e mantém o marcador do corte na mesma hora; a 30b (o ANTES) nunca a cita.
  const sucessoraPai = md5(
    corpoDe(await Deno.readTextFile(MIGRACAO_390), "painel_inicio"),
  );
  assertEquals(sucessoraPai, "b4aa318b777824bd49aab4175d9133f8");
  assertStringIncludes(a, `'${sucessoraPai}'`, "30a: aceita a sucessora");
  assert(!b.includes(sucessoraPai), "30b nao cita a sucessora");
  assertStringIncludes(
    corpoDe(await Deno.readTextFile(MIGRACAO_390), "painel_inicio"),
    "::time <= v_hora",
  );
  // a sucessora da 390 (a 20261398, o Início compara o mês anterior até a mesma hora): a 30a também a aceita (o `vivo` mostra o
  // esperado) e mantém o marcador do corte; a 30b (o ANTES) nunca a cita.
  const sucessoraPai398 = md5(
    corpoDe(await Deno.readTextFile(MIGRACAO_398), "painel_inicio"),
  );
  assertEquals(sucessoraPai398, "01d29aedf98b7f95851c1a1001b5c7ca");
  assertStringIncludes(
    a,
    `'${sucessoraPai398}'`,
    "30a: aceita a sucessora da 390",
  );
  assert(!b.includes(sucessoraPai398), "30b nao cita a sucessora da 390");
  assertStringIncludes(
    corpoDe(await Deno.readTextFile(MIGRACAO_398), "painel_inicio"),
    "::time <= v_hora",
  );
  assert(!corpoDe(r27, "crm_visao").includes("::time <= v_hora"));
  assert(!corpoDe(r28, "painel_inicio").includes("::time <= v_hora"));
  for (const sql of [a, b])
    assertStringIncludes(sql, "position('::time <= v_hora' IN p.prosrc)");
});

Deno.test("30a/30b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "numeros-do-painel-viva",
      "      - name: Prova viva dos numeros do painel (migrations 20261227 e 20261228)",
    ],
    [
      "numeros-do-painel-portao-viva",
      "      - name: Prova viva do portao dos numeros do painel (consultas 30a e 30b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_30A}.sql`,
      `scripts/publicacao/consultas/${NOME_30B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});
// 33a/33b/33m (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261232000000 (a grade do CRM mede a recencia do
// mesmo instante da lista: crm_visao passa a ancorar o periodo em LEAST(meia-noite de amanha, now())). A 33a e' a
// consulta do lote (DEPOIS: o corpo novo por md5, a ancora de agora, atributos de sempre, EXECUTE fechado: 5 linhas); a
// 33b a de ausencia (ANTES: o corpo da 20261227000000, sem a ancora, e os atributos; NAO mede a ACL: 4 linhas). As duas
// sao de ROL FECHADO e so leem o catalogo. A 33m e' a medicao de rol ABERTO (so agregado). Estes testes medem o texto
// dos .sql contra os ARQUIVOS desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/a-grade-do-crm-mede-a-recencia-portao-viva.cjs.
const NOME_33A = "33a-conferir-grade-do-crm-aplicado";
const NOME_33B = "33b-antes-grade-do-crm-corpo-vigente";
const NOME_33M = "33m-medir-grade-do-crm";
const MIGRACAO_232 = `${MIGRATIONS_DIR}/20261232000000_a_grade_do_crm_mede_a_recencia_do_mesmo_instante_da_lista.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_33A, 5],
  [NOME_33B, 4],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:marketplace_orders|order_refunds|devolucoes|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("33a/33b — o md5 da 33a e' o do corpo NOVO que o arquivo da migration carrega, o da 33b o do corpo VIGENTE (o da 20261227: o mesmo do pre-voo e do rollback); a 33b nao mede ACL e a 33a espera a ACL fechada", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, fn: string) => {
    const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini)) as RegExpExecArray;
    const abre = ini + m.index + m[0].length;
    return sql.slice(abre, sql.indexOf(m[1], abre));
  };
  const m32 = await Deno.readTextFile(MIGRACAO_232);
  const r32 = await Deno.readTextFile(rollbackDe(MIGRACAO_232));
  const m27 = await Deno.readTextFile(MIGRACAO_227);
  const novo = md5(corpoDe(m32, "crm_visao"));
  const velho = md5(corpoDe(r32, "crm_visao"));
  assertEquals(novo, "0dfda3ea5129c6f8aabfcf0052fd2936");
  assertEquals(velho, "c33073503fccc6caa5f1085265501eae");
  // o corpo de antes e' o que a 20261227000000 escreveu (o rollback devolve esse, byte a byte)
  assertEquals(md5(corpoDe(m27, "crm_visao")), velho);
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_33A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_33B}.sql`);
  assertStringIncludes(a, `'${novo}'`, "33a: md5 do corpo novo");
  assert(!b.includes(novo), "33b nao cita o corpo novo");
  assertStringIncludes(b, `'${velho}'`, "33b: md5 do corpo vigente");
  assert(!a.includes(velho), "33a nao cita o corpo vigente");
  for (const [nome, sql] of [
    [NOME_33A, a],
    [NOME_33B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // o pre-voo e a conferencia da migration e do rollback declaram os mesmos hashes (vigente, desta)
  for (const sql of [m32, r32])
    assertStringIncludes(sql, `'${velho}', '${novo}'`);
  // a ACL: a 33a espera a fechada, a 33b nem a mede
  assertEquals(
    a.split("'PUBLIC=nao anon=nao authenticated=sim service_role=sim'").length -
      1,
    1,
  );
  assert(!/aclexplode|has_function_privilege/.test(sqlSemComentarios(b)));
  // o marcador que as duas medem e' a ancora de agora (o corpo novo a escreve, o vigente nao)
  const marcador =
    "LEAST(((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'), now())";
  assertStringIncludes(corpoDe(m32, "crm_visao"), marcador);
  assert(!corpoDe(r32, "crm_visao").includes(marcador));
  assertStringIncludes(
    a,
    `position('${marcador.replace(/'/g, "''")}' IN p.prosrc)`,
  );
  assertStringIncludes(
    b,
    `position('${marcador.replace(/'/g, "''")}' IN p.prosrc)`,
  );
});

Deno.test(`${NOME_33M} — no menu, UM SELECT so leitura de rol aberto, sem coluna ok, nunca no rol fechado, so agregado (nenhum dado de pessoa)`, async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_33M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  const yaml = await Deno.readTextFile(WORKFLOW);
  const i = yaml.indexOf("consulta:");
  assert(i >= 0, "nao achei a entrada `consulta`");
  assert(
    yaml.indexOf(`\n          - ${NOME_33M}\n`, i) > i,
    `falta a opcao ${NOME_33M} no workflow`,
  );
  assertEquals(contarStatements(sql), 1);
  assert(/^\s*WITH\b/i.test(limpo));
  assert(
    !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
      semTexto,
    ),
    "palavra de escrita fora de comentario/string",
  );
  assert(
    !/\b(EXECUTE|query_to_xml|dblink\w*|format|pg_read_file|lo_import|pg_sleep)\b/i.test(
      semTexto,
    ),
    "SQL dinamico, leitura de arquivo ou espera",
  );
  assert(!/\bAS ok\b/i.test(semTexto), "a 33m nao tem coluna ok");
  assert(
    !Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_33M),
    "a 33m e de rol aberto: nao pode estar no rol fechado",
  );
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_33M));
  // so le a funcao de perfis (por agregado), o catalogo e a CTE
  const permitidos = new Set([
    "public.crm__clientes_rfm",
    "pg_roles",
    "pg_class",
    "r",
  ]);
  const alvos = [
    ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
  ].map((m) => m[1].toLowerCase());
  assert(alvos.length > 0);
  for (const a of alvos)
    assert(permitidos.has(a), `a 33m le ${a}, fora da lista do permitido`);
  // nenhuma coluna de pessoa nem id: so a coluna `dias_sem_comprar` da lista e agregados
  assert(
    !/\b(user_id|email|full_name|cpf|phone|whatsapp|customer\w*|avatar\w*|nome|id)\b/i.test(
      semTexto,
    ),
    "a 33m toca coluna de pessoa ou id",
  );
  assertEquals(
    [...semTexto.matchAll(/\bc\.(\w+)/g)]
      .map((m) => m[1])
      .filter(
        (c) =>
          c !== "oid" && c !== "relrowsecurity" && c !== "dias_sem_comprar",
      ),
    [],
    "a 33m le coluna fora de dias_sem_comprar",
  );
  for (const tipo of ["controle", "contagem"])
    assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
  for (const dias of [30, 60, 120, 240])
    assertStringIncludes(limpo, `dias = ${dias}`, `falta a virada de ${dias}`);
});

Deno.test("33a/33b/33m — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas tres consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "a-grade-do-crm-mede-a-recencia-viva",
      "      - name: Prova viva da grade do CRM (migration 20261232)",
    ],
    [
      "a-grade-do-crm-mede-a-recencia-portao-viva",
      "      - name: Prova viva do portao da grade do CRM (consultas 33a e 33b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_33A}.sql`,
      `scripts/publicacao/consultas/${NOME_33B}.sql`,
      `scripts/publicacao/consultas/${NOME_33M}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 31a/31b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261229000000 (o endereco da compra fica no pedido:
// create_marketplace_order_v23 e v24 passam a copiar o endereco da conta para customer_data.address no instante da
// compra). A 31a e' a consulta do lote (DEPOIS: os dois corpos novos por md5, a copia antes do pedido, atributos de
// sempre, ACL de sempre); a 31b a de ausencia (ANTES: os dois corpos da 20261174000000 sem a copia e os atributos;
// NAO mede a ACL). As duas sao de ROL FECHADO (9 e 7 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql
// contra os ARQUIVOS desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/endereco-no-pedido-portao-viva.cjs.
const NOME_31A = "31a-conferir-endereco-da-compra-fica-no-pedido";
const NOME_31B = "31b-antes-endereco-da-compra-so-no-ponteiro";
const MIGRACAO_229 = `${MIGRATIONS_DIR}/20261229000000_o_endereco_da_compra_fica_no_pedido.sql`;
const MIGRACAO_236 = `${MIGRATIONS_DIR}/20261236000000_a_compra_que_da_zero_reais_nao_se_paga_pelo_app.sql`;
const MIGRACAO_244 = `${MIGRATIONS_DIR}/20261244000000_a_loja_escolhe_como_entrega_na_cidade.sql`;
const MIGRACAO_350 = `${MIGRATIONS_DIR}/20261350000000_a_compra_online_trava_o_preco_e_espera_a_mesma_chave.sql`;
const MIGRACAO_384 = `${MIGRATIONS_DIR}/20261384000000_o_pedido_pelo_app_exige_conta_e_nao_prende_estoque_de_visitante.sql`;
const MIGRACAO_394 = `${MIGRATIONS_DIR}/20261394000000_o_pedido_de_visitante_na_entrega_tem_freio.sql`;
const MIGRACAO_394200 = `${MIGRATIONS_DIR}/20261394200000_a_v23_recusa_o_pagamento_pelo_app.sql`;
const MIGRACAO_397_CUPOM = `${MIGRATIONS_DIR}/20261397000000_o_desconto_do_cupom_e_arredondado_ao_centavo.sql`;
const MIGRACAO_QUEM_RECEBE = `${MIGRATIONS_DIR}/20261399997000_o_pedido_guarda_quem_vai_receber.sql`;
const MIGRACAO_SEM_ITEM = `${MIGRATIONS_DIR}/20261696000000_pedido_sem_item_e_recusado.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_31A, 9],
  [NOME_31B, 7],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:marketplace_orders|user_addresses|profiles|users|public_profiles|produtos|marketplace_order_items)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("31a/31b — o md5 da 31a e' o do corpo NOVO de cada funcao no arquivo da migration, o da 31b e' o do corpo da 20261174000000 (o mesmo do pre-voo e do rollback); a 31b nao mede ACL e a 31a espera a ACL de sempre (PUBLIC nao; anon, authenticated e service_role sim)", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, fn: string) => {
    const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const i = sql.indexOf("AS $function$", ini) + "AS $function$".length;
    return sql.slice(i, sql.indexOf("$function$;", i));
  };
  const mig = await Deno.readTextFile(MIGRACAO_229);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_229));
  const viva = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261174000000_formas_de_pagamento_por_loja.sql`,
  );
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_31A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_31B}.sql`);
  const sa = sqlSemComentarios(a);
  const sb = sqlSemComentarios(b);
  for (const fn of [
    "create_marketplace_order_v23",
    "create_marketplace_order_v24",
  ]) {
    const novo = md5(corpoDe(mig, fn));
    const antigo = md5(corpoDe(viva, fn));
    assert(novo !== antigo, `${fn}: o corpo novo e o antigo sao o mesmo`);
    assertEquals(
      md5(corpoDe(rb, fn)),
      antigo,
      `${fn}: o rollback recria o corpo da 20261174000000`,
    );
    assertStringIncludes(a, `'${novo}'`, `31a: md5 do corpo novo de ${fn}`);
    assert(!a.includes(antigo), `31a nao cita o corpo antigo de ${fn}`);
    assertStringIncludes(
      b,
      `'${antigo}'`,
      `31b: md5 do corpo da 20261174000000 de ${fn}`,
    );
    assert(!b.includes(novo), `31b nao cita o corpo novo de ${fn}`);
    // o pre-voo e a conferencia da migration declaram os mesmos dois hashes; o rollback tambem
    assertStringIncludes(mig, `'${novo}'`);
    assertStringIncludes(mig, `'${antigo}'`);
    assertStringIncludes(rb, `'${novo}'`);
    assertStringIncludes(rb, `'${antigo}'`);
    // o corpo novo e' o antigo mais o bloco 6-bis, antes do passo 7, e mais nada
    const ancora = "    -- 7. Create Order Header\n    BEGIN\n";
    const n = corpoDe(mig, fn);
    const iniBloco = n.indexOf(
      "    -- 6-bis. O ENDEREÇO DA COMPRA FICA NO PEDIDO",
    );
    assert(iniBloco > 0, `${fn}: sem o bloco 6-bis`);
    assertEquals(
      corpoDe(viva, fn).replace(
        ancora,
        n.slice(iniBloco, n.indexOf(ancora)) + ancora,
      ),
      n,
      `${fn}: o corpo novo nao e o antigo mais o bloco 6-bis, byte a byte`,
    );
    // a copia que as duas consultas medem e' a que o corpo escreve
    assertStringIncludes(n, "FROM public.user_addresses ua");
    assertStringIncludes(
      n,
      "WHERE ua.id = p_address_id AND ua.user_id = v_user_id;",
    );
  }
  for (const [nome, sql] of [
    [NOME_31A, a],
    [NOME_31B, b],
  ] as Array<[string, string]>) {
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
    assertStringIncludes(sql, "FROM public.user_addresses ua");
    assertStringIncludes(sql, "INSERT INTO public.marketplace_orders");
  }
  // a ACL: a 31a espera a de sempre, a 31b nem a mede
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=sim authenticated=sim service_role=sim'",
  );
  assert(!/aclexplode|has_function_privilege/.test(sb));
  assert(/aclexplode/.test(sa));
});

Deno.test("31a/31b — a 31a aceita o corpo SUCESSOR da 20261236000000 (a compra de zero reais nao se paga pelo app) na v24 e o da 20261244000000 (a loja escolhe como entrega na cidade) na v23 e na v24, ao lado do da 20261229000000; a 31b nao cita nenhum sucessor", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, fn: string) => {
    const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
    const i = sql.indexOf("AS $function$", ini) + "AS $function$".length;
    return sql.slice(i, sql.indexOf("$function$;", i));
  };
  const m229 = await Deno.readTextFile(MIGRACAO_229);
  const m236 = await Deno.readTextFile(MIGRACAO_236);
  const m244 = await Deno.readTextFile(MIGRACAO_244);
  const m350 = await Deno.readTextFile(MIGRACAO_350);
  const m384 = await Deno.readTextFile(MIGRACAO_384);
  const m394 = await Deno.readTextFile(MIGRACAO_394);
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_31A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_31B}.sql`);
  const v24da229 = md5(corpoDe(m229, "create_marketplace_order_v24"));
  const v24da236 = md5(corpoDe(m236, "create_marketplace_order_v24"));
  const v24da244 = md5(corpoDe(m244, "create_marketplace_order_v24"));
  const v23da229 = md5(corpoDe(m229, "create_marketplace_order_v23"));
  const v23da244 = md5(corpoDe(m244, "create_marketplace_order_v23"));
  const v24da350 = md5(corpoDe(m350, "create_marketplace_order_v24"));
  const v23da350 = md5(corpoDe(m350, "create_marketplace_order_v23"));
  const v24da384 = md5(corpoDe(m384, "create_marketplace_order_v24"));
  const v24da394 = md5(corpoDe(m394, "create_marketplace_order_v24"));
  const v23da394 = md5(corpoDe(m394, "create_marketplace_order_v23"));
  // a 20261394200000 (a v23 recusa o pagamento pelo app) redefine SO a v23, em cima do corpo da 394000
  const m394200 = await Deno.readTextFile(MIGRACAO_394200);
  const v23da394200 = md5(corpoDe(m394200, "create_marketplace_order_v23"));
  assert(
    v23da394200 !== v23da394,
    "os corpos da v23 da 394 e da 394200 sao o mesmo",
  );
  // a 20261397000000 (o desconto do cupom e' arredondado ao centavo) redefine a v23 e a v24, uma linha cada
  const m397 = await Deno.readTextFile(MIGRACAO_397_CUPOM);
  const v23da397 = md5(corpoDe(m397, "create_marketplace_order_v23"));
  const v24da397 = md5(corpoDe(m397, "create_marketplace_order_v24"));
  assert(
    v23da397 !== v23da394200,
    "os corpos da v23 da 394200 e da 397 sao o mesmo",
  );
  assert(v24da397 !== v24da394, "os corpos da v24 da 394 e da 397 sao o mesmo");
  // a 20261399997000 (o pedido guarda quem vai receber) redefine a v23 e a v24, uma chave a mais cada, em cima do corpo da 397
  const mQuemRecebe = await Deno.readTextFile(MIGRACAO_QUEM_RECEBE);
  const v23daQuemRecebe = md5(
    corpoDe(mQuemRecebe, "create_marketplace_order_v23"),
  );
  const v24daQuemRecebe = md5(
    corpoDe(mQuemRecebe, "create_marketplace_order_v24"),
  );
  assert(
    v23daQuemRecebe !== v23da397,
    "os corpos da v23 da 397 e da 3999970 sao o mesmo",
  );
  assert(
    v24daQuemRecebe !== v24da397,
    "os corpos da v24 da 397 e da 3999970 sao o mesmo",
  );
  // a 20261696000000 (o pedido sem item e recusado) redefine a v23 e a v24, uma guarda a mais cada, em cima do corpo da 3997
  const mSemItem = await Deno.readTextFile(MIGRACAO_SEM_ITEM);
  const v23daSemItem = md5(corpoDe(mSemItem, "create_marketplace_order_v23"));
  const v24daSemItem = md5(corpoDe(mSemItem, "create_marketplace_order_v24"));
  assert(
    v23daSemItem !== v23daQuemRecebe,
    "os corpos da v23 da 3997 e da 1696 sao o mesmo",
  );
  assert(
    v24daSemItem !== v24daQuemRecebe,
    "os corpos da v24 da 3997 e da 1696 sao o mesmo",
  );
  assert(v24da384 !== v24da350, "os corpos da v24 da 350 e da 384 sao o mesmo");
  assert(v24da394 !== v24da384, "os corpos da v24 da 384 e da 394 sao o mesmo");
  assert(v23da394 !== v23da350, "os corpos da v23 da 350 e da 394 sao o mesmo");
  assert(v24da229 !== v24da236, "os dois corpos da v24 sao o mesmo");
  assert(v24da244 !== v24da350, "os corpos da v24 da 244 e da 350 sao o mesmo");
  assert(v23da244 !== v23da350, "os corpos da v23 da 244 e da 350 sao o mesmo");
  assert(v24da236 !== v24da244, "os corpos da v24 da 236 e da 244 sao o mesmo");
  assert(v23da229 !== v23da244, "os corpos da v23 da 229 e da 244 sao o mesmo");
  const sa = sqlSemComentarios(a);
  // a v24 aceita os SEIS hashes (229, 236, 244, 350, 384 e a sucessora 394) e responde sempre com o da 20261229000000 (o rol e os rotulos nao mudam)
  assertStringIncludes(
    sa,
    `f.m IN ('${v24da229}', '${v24da236}', '${v24da244}', '${v24da350}', '${v24da384}', '${v24da394}', '${v24da397}', '${v24daQuemRecebe}', '${v24daSemItem}')`,
    "31a: a v24 aceita o corpo da 20261229000000, o da 20261236000000, o da 20261244000000, o da 20261350000000, o da 20261384000000, o da 20261394000000, o da 20261397000000, o da 20261399997000 OU o da 20261696000000",
  );
  assertStringIncludes(sa, `THEN '${v24da229}'`);
  // a v23 aceita os CINCO (o da 229, o da 244, o da 350, a sucessora 394 e a 394200) e responde sempre com o da 20261229000000
  assertStringIncludes(
    sa,
    `f.m IN ('${v23da229}', '${v23da244}', '${v23da350}', '${v23da394}', '${v23da394200}', '${v23da397}', '${v23daQuemRecebe}', '${v23daSemItem}')`,
    "31a: a v23 aceita o corpo da 20261229000000, o da 20261244000000, o da 20261350000000, o da 20261394000000, o da 20261394200000, o da 20261397000000, o da 20261399997000 OU o da 20261696000000",
  );
  assertStringIncludes(sa, `THEN '${v23da229}'`);
  // o hash da 236 so entra na linha da v24 (uma vez); os da 244, uma vez em cada linha
  assertEquals(
    sa.split(v24da236).length - 1,
    1,
    "31a: o hash da 20261236000000 aparece uma vez so (a linha da v24)",
  );
  assertEquals(
    sa.split(v24da244).length - 1,
    1,
    "31a: o hash da v24 da 244 aparece uma vez so",
  );
  assertEquals(
    sa.split(v23da244).length - 1,
    1,
    "31a: o hash da v23 da 244 aparece uma vez so",
  );
  assertEquals(
    sa.split(v24da350).length - 1,
    1,
    "31a: o hash da v24 da 350 aparece uma vez so",
  );
  assertEquals(
    sa.split(v23da350).length - 1,
    1,
    "31a: o hash da v23 da 350 aparece uma vez so",
  );
  assertEquals(
    sa.split(v24da384).length - 1,
    1,
    "31a: o hash da v24 da 384 aparece uma vez so",
  );
  assertEquals(
    sa.split(v24da394).length - 1,
    1,
    "31a: o hash da v24 da 394 aparece uma vez so",
  );
  assertEquals(
    sa.split(v23da394).length - 1,
    1,
    "31a: o hash da v23 da 394 aparece uma vez so",
  );
  assertEquals(
    sa.split(v23da394200).length - 1,
    1,
    "31a: o hash da v23 da 394200 aparece uma vez so",
  );
  assert(
    !b.includes(v24da350) && !b.includes(v23da350),
    "31b nao cita o corpo da 20261350000000",
  );
  assert(!b.includes(v24da236), "31b nao cita o corpo da 20261236000000");
  assert(
    !b.includes(v24da244) && !b.includes(v23da244),
    "31b nao cita o corpo da 20261244000000",
  );
  // a v23 nao e' tocada pela 20261236000000
  assert(
    !m236.includes(
      "CREATE OR REPLACE FUNCTION public.create_marketplace_order_v23(",
    ),
    "a 20261236000000 nao redefine a v23",
  );
});

Deno.test("31a/31b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "endereco-no-pedido-viva",
      "      - name: Prova viva do endereco da compra no pedido (migration 20261229)",
    ],
    [
      "endereco-no-pedido-portao-viva",
      "      - name: Prova viva do portao do endereco da compra no pedido (consultas 31a e 31b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_31A}.sql`,
      `scripts/publicacao/consultas/${NOME_31B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 28a/28b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261225000000 (o reembolso da devolucao so e
// "liberado" quando o dinheiro sai: o gatilho de aviso da devolucao le o estado REAL do reembolso, a auxiliar
// interna deduplica e a funcao de gatilho de order_refunds avisa "liberado" quando o dinheiro sai). A 28a e' a
// consulta do lote (DEPOIS: tres corpos novos por md5, aviso pelo estado real, atributos, EXECUTE fechado, gatilho
// ligado); a 28b a de ausencia (ANTES: o corpo da 20261175000000, os atributos e os objetos novos ausentes). As duas
// sao de ROL FECHADO (8 e 5 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS
// desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/reembolso-da-devolucao-portao-viva.cjs.
const NOME_28A = "28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro";
const NOME_28B = "28b-antes-reembolso-da-devolucao-avisa-liberado-na-conclusao";
const MIGRACAO_225 = `${MIGRATIONS_DIR}/20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_28A, 8],
  [NOME_28B, 5],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "pg_trigger",
      "aclexplode",
      "alvo",
      "fn",
      "gat",
      "novos",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:devolucoes|order_refunds|notificacoes|devolucao_eventos|marketplace_orders|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("28a/28b — os md5 da 28a sao os dos tres corpos NOVOS que o arquivo da migration carrega, o da 28b e' o do corpo da 20261175000000 (o mesmo do pre-voo e do rollback); a 28b nao mede ACL", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDaTag = (sql: string, tag: string) => {
    const a = sql.indexOf(`AS $${tag}$`) + `AS $${tag}$`.length;
    return sql.slice(a, sql.indexOf(`$${tag}$;`, a));
  };
  const mig = await Deno.readTextFile(MIGRACAO_225);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_225));
  const antiga = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261175000000_a_devolucao_nasce_no_pedido.sql`,
  );
  const i = antiga.indexOf(
    "CREATE OR REPLACE FUNCTION public.devolucao_avisa_o_cliente()",
  );
  const a0 = antiga.indexOf("AS $$", i) + "AS $$".length;
  const corpoAntigo = antiga.slice(a0, antiga.indexOf("$$;", a0));
  const antigo = md5(corpoAntigo);
  assertEquals(antigo, "0bf0bf168c1c0db817220329c47b64ef");
  assertEquals(
    md5(corpoDaTag(rb, "rollback_avisa")),
    antigo,
    "o rollback recria o corpo da 20261175000000",
  );
  const novos = [
    md5(corpoDaTag(mig, "avisa_o_cliente")),
    md5(corpoDaTag(mig, "avisar_reembolso")),
    md5(corpoDaTag(mig, "avisa_liberado")),
  ];
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_28A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_28B}.sql`);
  for (const h of novos) {
    assertStringIncludes(a, `'${h}'`, "28a: md5 de corpo novo");
    assert(!b.includes(h), "28b nao cita corpo novo");
    assertStringIncludes(mig, `'${h}'`);
    assertStringIncludes(rb, `'${h}'`);
  }
  assertStringIncludes(b, `'${antigo}'`, "28b: md5 do corpo da 20261175000000");
  assert(!a.includes(antigo), "28a nao cita o corpo antigo");
  assertStringIncludes(mig, `'${antigo}'`);
  for (const [nome, sql] of [
    [NOME_28A, a],
    [NOME_28B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // a 28a espera a ACL fechada; a 28b nem a mede
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=nao auxiliar_service_role=nao'",
  );
  assert(!/aclexplode|has_function_privilege/.test(sqlSemComentarios(b)));
  // os marcadores de "estado real" que as duas medem sao os que o corpo da migration escreve
  assertStringIncludes(
    corpoDaTag(mig, "avisa_o_cliente"),
    "SELECT r.status INTO v_estado",
  );
  for (const sql of [a, b])
    assertStringIncludes(sql, "SELECT r.status INTO v_estado");
});

Deno.test("28a/28b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "reembolso-da-devolucao-viva",
      "      - name: Prova viva do reembolso da devolucao so liberado com o dinheiro (migration 20261225)",
    ],
    [
      "reembolso-da-devolucao-portao-viva",
      "      - name: Prova viva do portao do reembolso da devolucao (consultas 28a e 28b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_28A}.sql`,
      `scripts/publicacao/consultas/${NOME_28B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 29a/29b (14/10/2026) — a PROVA DE OBJETOS do lote da migration 20261226000000 (a reemissao do reembolso consulta o
// Mercado Pago antes de pagar de novo: a tabela so-servidor `order_refund_diagnostico` e as tres funcoes novas). A 29a
// e' a consulta do lote (DEPOIS: tres corpos novos por md5, atributos, EXECUTE por papel, tabela fechada); a 29b a de
// ausencia (ANTES: objetos novos ausentes e os corpos que a migration chama conhecidos). As duas sao de ROL FECHADO
// (9 e 5 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql contra os ARQUIVOS desta arvore; a decisao
// de cada consulta num Postgres real fica com tests/banco/reemissao-do-reembolso-portao-viva.cjs.
const NOME_29A = "29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes";
const NOME_29B = "29b-antes-reemissao-do-reembolso-base-conhecida";
const MIGRACAO_226 = `${MIGRATIONS_DIR}/20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_29A, 9],
  [NOME_29B, 5],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "pg_class",
      "pg_policy",
      "aclexplode",
      "alvo",
      "fn",
      "tab",
      "novos",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:devolucoes|order_refunds|order_refund_diagnostico|notificacoes|devolucao_eventos|marketplace_orders|users|public_profiles|produtos)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("29a/29b — os md5 da 29a sao os dos tres corpos NOVOS que o arquivo da migration carrega (o mesmo do pre-voo, da conferencia e do rollback); os da 29b sao os dos tres corpos que a migration CHAMA, lidos dos arquivos das migrations que os definem; a 29b nao mede ACL", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDaTag = (sql: string, tag: string) => {
    const a = sql.indexOf(`AS $${tag}$`) + `AS $${tag}$`.length;
    return sql.slice(a, sql.indexOf(`$${tag}$;`, a));
  };
  const corpoSemTag = (sql: string, inicio: string) => {
    const i = sql.indexOf(inicio);
    assert(i >= 0, inicio);
    const a = sql.indexOf("AS $$", i) + "AS $$".length;
    return sql.slice(a, sql.indexOf("$$;", a));
  };
  const mig = await Deno.readTextFile(MIGRACAO_226);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_226));
  const novos = [
    md5(corpoDaTag(mig, "registrar_diagnostico")),
    md5(corpoDaTag(mig, "reemitir")),
    md5(corpoDaTag(mig, "por_fora")),
  ];
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_29A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_29B}.sql`);
  for (const h of novos) {
    assertStringIncludes(a, `'${h}'`, "29a: md5 de corpo novo");
    assert(!b.includes(h), "29b nao cita corpo novo");
    assertEquals(mig.split(`'${h}')`).length - 1, 2, "pre-voo e conferencia");
    assertEquals(rb.split(`'${h}')`).length - 1, 1, "rollback");
  }
  const conhecidos = [
    md5(
      corpoSemTag(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/2026110000100_concluir_estorno.sql`,
        ),
        "CREATE OR REPLACE FUNCTION public.concluir_estorno(",
      ),
    ),
    md5(
      corpoSemTag(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261198000000_cancelar_pedido_anula_a_cobranca.sql`,
        ),
        "CREATE OR REPLACE FUNCTION public.pedido__saldo_a_estornar",
      ),
    ),
    md5(
      corpoDaTag(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql`,
        ),
        "avisar_reembolso",
      ),
    ),
  ];
  assertEquals(conhecidos[1], "9579d2b56b57cf948659936a928dd7dc");
  assertEquals(conhecidos[2], "769267b826e4629b91da056c28b393da");
  for (const h of conhecidos) {
    assertStringIncludes(b, `'${h}'`, "29b: md5 de corpo conhecido");
    assert(!a.includes(h), "29a nao cita corpo conhecido");
    assertStringIncludes(mig, `'${h}'`, "o pre-voo declara o mesmo md5");
  }
  for (const [nome, sql] of [
    [NOME_29A, a],
    [NOME_29B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // a 29a espera a ACL por papel; a 29b nem a mede
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=nao service_role=sim'",
  );
  assertStringIncludes(a, "'PUBLIC=nao anon=nao authenticated=sim'");
  assertStringIncludes(a, "'rls=sim politicas=0 anon=nao authenticated=nao'");
  assert(
    !/aclexplode|has_function_privilege|has_table_privilege/.test(
      sqlSemComentarios(b),
    ),
  );
  // as tres funcoes novas e a tabela que a 29b espera ausentes sao as que a migration cria
  for (const nome of [
    "public.registrar_diagnostico_do_estorno(uuid,text,boolean,boolean)",
    "public.reemitir_reembolso_da_devolucao(uuid,uuid,uuid,jsonb)",
    "public.admin_devolucao_reembolso_por_fora(uuid,uuid)",
  ]) {
    assertStringIncludes(a, nome);
    assertStringIncludes(b, nome);
  }
  assertStringIncludes(a, "public.order_refund_diagnostico");
  assertStringIncludes(b, "public.order_refund_diagnostico");
});

Deno.test("29a/29b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "reemissao-do-reembolso-viva",
      "      - name: Prova viva da reemissao do reembolso que consulta o MP antes (migration 20261226)",
    ],
    [
      "reemissao-do-reembolso-portao-viva",
      "      - name: Prova viva do portao da reemissao do reembolso (consultas 29a e 29b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_29A}.sql`,
      `scripts/publicacao/consultas/${NOME_29B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 42m — MEDICAO do "reembolso em duvida" (tarefa T0 do plano do reembolso A/B, 15/10/2026), ANTES da migration que
// faz o saldo a estornar descontar as linhas falhou/recusado que PODEM TER SAIDO no Mercado Pago. Consulta de
// LEITURA, de rol ABERTO (molde da 18a/22m/27m/35m: tipo/objeto/detalhe, sem coluna `ok`, nunca prova do portao).
// O que este teste prende: a regra "pode ter saido" com o texto e a ordem do plano (e a lista fechada IGUAL a
// `CODIGOS_NADA_SAIU` de estorno.ts e ao `v_sem_post` da 20261226000000), a conta do saldo IGUAL a
// `pedido__saldo_a_estornar` da 20261198000000, o controle de RLS, as tabelas lidas e que NENHUM id, nome, e-mail,
// endereco, codigo ou id do MP sai no log do run (id de pedido e de linha so dentro de count()).
const NOME_42M = "42m-medir-saldo-em-duvida";
Deno.test(`${NOME_42M} — no menu, UM SELECT so leitura de rol aberto, regra "pode ter saido" na ordem do plano, conta do saldo da 20261198, so agregados`, async (t) => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_42M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  const normal = (s: string) => s.replace(/\s+/g, " ").trim();
  const LISTA_NADA_SAIU = [
    "insufficient_money_for_refund",
    "order_payment_not_yet_enabled_for_refund",
  ];
  await t.step("esta no menu do workflow", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "nao achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${NOME_42M}\n`, i) > i,
      `falta a opcao ${NOME_42M} no workflow`,
    );
    const runbook = await Deno.readTextFile(
      `${RAIZ}/docs/runbooks/producao-unica-fonte.md`,
    );
    assertStringIncludes(
      runbook,
      `**\`${NOME_42M}\`**`,
      "a 42m saiu do runbook",
    );
  });
  await t.step(
    "um statement, comeca por WITH, sem palavra de escrita e sem SQL dinamico",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentario/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml|dblink\w*|format|pg_read_file|lo_import|pg_sleep|FOR\s+UPDATE|FOR\s+SHARE)\b/i.test(
          semTexto,
        ),
        "SQL dinamico, leitura de arquivo, trava ou espera",
      );
      // nenhuma funcao do banco e chamada: a conta e reescrita em linha (as funcoes de dinheiro sao fechadas para o
      // leitor, e chamar autorizar_post_do_estorno ESCREVERIA o carimbo)
      assert(
        !/\b(pedido__saldo_a_estornar|autorizar_post_do_estorno|registrar_\w+|reemitir_\w+|admin_\w+)\s*\(/i.test(
          semTexto,
        ),
        "a 42m chama funcao de dinheiro",
      );
    },
  );
  await t.step("a saida final e tipo, objeto, detalhe, em ordem fixa", () => {
    assert(
      /SELECT tipo, objeto, detalhe\s+FROM r\s+ORDER BY ordem, objeto, detalhe;/.test(
        limpo,
      ),
      "a saida final tem de ser tipo, objeto, detalhe, com ORDER BY ordem, objeto, detalhe",
    );
  });
  await t.step(
    "rol ABERTO: sem coluna `ok` e fora de ROL_FECHADO_POR_CONSULTA e de CONSULTAS_DE_ROL_FECHADO (nunca vira prova do portao)",
    async () => {
      assert(!/\bAS ok\b/i.test(semTexto), "a 42m nao tem coluna ok");
      assert(
        !Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_42M),
        "a 42m e de rol aberto: nao pode estar no rol fechado",
      );
      const { CONSULTAS_DE_ROL_FECHADO } = await import(
        "../scripts/frota/publicar-release.mjs"
      );
      assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_42M));
    },
  );
  await t.step(
    "so le o catalogo e QUATRO tabelas (marketplace_orders, order_refunds, order_refund_diagnostico, devolucoes)",
    () => {
      const permitidos = new Set([
        "public.marketplace_orders",
        "public.order_refunds",
        "public.order_refund_diagnostico",
        "public.devolucoes",
        "pg_roles",
        "pg_class",
        // as CTEs da propria consulta
        "ped",
        "lin",
        "morta",
        "saldo",
        "viva",
        "formas",
        "categorias",
        "r",
      ]);
      const alvos = [
        ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
      ].map((m) => m[1].toLowerCase());
      assert(alvos.length > 0);
      for (const a of alvos)
        assert(permitidos.has(a), `a 42m le ${a}, fora da lista do permitido`);
      for (const tabela of [
        "public.marketplace_orders",
        "public.order_refunds",
        "public.order_refund_diagnostico",
        "public.devolucoes",
      ])
        assert(alvos.includes(tabela), `a 42m nao le ${tabela}`);
    },
  );
  await t.step(
    "controle de RLS como a 35m: quem leu, BYPASSRLS e se a RLS vale em CADA tabela lida; e se order_refund_prova ja existe",
    () => {
      assertStringIncludes(
        limpo,
        "'superusuario=' || (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)::text",
      );
      assertStringIncludes(
        limpo,
        "'|bypassrls=' || (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)::text",
      );
      for (const tabela of [
        "marketplace_orders",
        "order_refunds",
        "order_refund_diagnostico",
        "devolucoes",
      ]) {
        assertStringIncludes(
          limpo,
          `'|rls_vale_em_${tabela}=' || (SELECT (c.relrowsecurity AND NOT COALESCE(a.rolbypassrls, false) AND NOT COALESCE(a.rolsuper, false))::text`,
        );
        assertStringIncludes(
          limpo,
          `WHERE c.oid = 'public.${tabela}'::regclass AND a.rolname = current_user)`,
        );
      }
      assertStringIncludes(
        limpo,
        "to_regclass('public.order_refund_prova') IS NOT NULL",
      );
      assertStringIncludes(
        limpo,
        "count(*) FILTER (WHERE pode_ter_saido = (categoria LIKE 'passo3%' OR categoria LIKE 'passo4%'))",
      );
    },
  );
  await t.step(
    "a regra 'pode ter saido': texto do plano no cabecalho, na ORDEM, e a mesma ordem no CASE",
    async () => {
      const cab = normal(sql.slice(0, sql.indexOf("WITH ped AS")));
      const passos = [
        "(1) mp_refund_id presente -> true;",
        "(2) nada_saiu_provado_em presente -> false;",
        "(3) recusado sem post_autorizado_em -> false;",
        "(4) falhou com diagnostico, sem carimbo e codigo na lista fechada -> false;",
        "(5) senao true (inclui falhou antiga sem diagnostico).",
      ];
      let ultimo = -1;
      for (const p of passos) {
        const i = cab.indexOf(`-- ${p}`);
        assert(i > ultimo, `o passo "${p}" saiu do cabecalho ou da ordem`);
        ultimo = i;
      }
      assertStringIncludes(
        cab,
        "O passo (2) e IGNORADO aqui: a tabela `order_refund_prova` ainda nao existe",
      );
      // a regra final publicada (20261241000000) DIFERE desta: a 42m foi medicao ANTES dela, e o cabecalho tem de
      // dizer isso (nao pode voltar a afirmar que o texto e identico ao da funcao publicada)
      assertStringIncludes(
        cab,
        "medicao feita ANTES da migration 20261241; a regra final publicada",
      );
      assertStringIncludes(
        cab,
        "DIFERE nos passos 2 e 3 e acrescenta a regra legada",
      );
      assert(
        !/texto IDENTICO a ordem do plano/.test(cab),
        "o cabecalho voltou a afirmar que a regra e identica a da funcao publicada",
      );
      // o que o cabecalho afirma da funcao final tem de ser verdade na migration publicada
      const mig41 = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql`,
        ),
      );
      assertStringIncludes(
        mig41,
        "WHEN pv.substituida_por_manual_em IS NOT NULL THEN false WHEN r.criada_sob_autorizacao IS NOT TRUE AND r.tentativas > 1 THEN true WHEN r.status = 'recusado' AND r.post_autorizado_em IS NULL THEN false",
      );
      assertStringIncludes(
        normal(limpo),
        normal(`CASE
           WHEN r.mp_refund_id IS NOT NULL THEN true
           WHEN r.status = 'recusado' AND r.post_autorizado_em IS NULL THEN false
           WHEN r.status = 'falhou'
                AND dg.refund_id IS NOT NULL
                AND dg.post_incerto_em IS NULL
                AND dg.mp_codigo IN ('insufficient_money_for_refund', 'order_payment_not_yet_enabled_for_refund') THEN false
           ELSE true
         END AS pode_ter_saido`),
      );
      // forma: cartao = credito/debito; todo o resto (pix E NULL) e pix
      assertStringIncludes(
        limpo,
        "CASE WHEN o.metodo_online IN ('credito', 'debito') THEN 'cartao' ELSE 'pix' END AS forma",
      );
    },
  );
  await t.step(
    "a lista fechada e IGUAL a CODIGOS_NADA_SAIU de estorno.ts e ao v_sem_post da 20261226000000",
    async () => {
      const estorno = await Deno.readTextFile(
        `${RAIZ}/supabase/functions/_shared/estorno.ts`,
      );
      const m = estorno.match(
        /const CODIGOS_NADA_SAIU = new Set\(\[([\s\S]*?)\]\);/,
      );
      assert(m, "nao achei CODIGOS_NADA_SAIU em estorno.ts");
      const doTs = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]).sort();
      assertEquals(doTs, [...LISTA_NADA_SAIU].sort());
      const mig = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql`,
      );
      const listaSql = `IN (${LISTA_NADA_SAIU.map((c) => `'${c}'`).join(", ")})`;
      const vSemPost = mig.slice(
        mig.indexOf("v_sem_post := "),
        mig.indexOf("IF v_sem_post THEN"),
      );
      assertStringIncludes(vSemPost, `v_diag.mp_codigo ${listaSql}`);
      // as duas aparicoes na 42m (o CASE da regra e a marca codigo_na_lista) usam a lista inteira, nada a mais
      assertEquals(limpo.split(`mp_codigo ${listaSql}`).length - 1, 2);
      assertEquals(
        limpo.split("mp_codigo").length - 1,
        2,
        "mp_codigo so aparece nos dois testes de lista",
      );
    },
  );
  await t.step(
    "a conta do saldo e a de pedido__saldo_a_estornar (20261198000000) e a de autorizar_post_do_estorno (20261196000000)",
    async () => {
      const m98 = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261198000000_cancelar_pedido_anula_a_cobranca.sql`,
        ),
      );
      // a migration (alias r.) e a 42m (alias l.) descontam as MESMAS linhas
      assertStringIncludes(
        m98,
        "AND (r.status IN ('solicitado', 'em_processamento') OR (r.status = 'concluido' AND r.concluido_em IS NULL))), 0)",
      );
      assertStringIncludes(
        normal(limpo),
        "AND (l.status IN ('solicitado', 'em_processamento') OR (l.status = 'concluido' AND l.concluido_em IS NULL))), 0)",
      );
      assertStringIncludes(
        m98,
        "WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual), 0)",
      );
      assertStringIncludes(
        normal(limpo),
        "WHERE d.order_id = o.id AND d.status = 'concluida' AND d.reembolso_manual), 0) AS manual",
      );
      // em duvida = falhou/recusado com a regra verdadeira
      assertStringIncludes(
        normal(limpo),
        "AND l.status IN ('falhou', 'recusado') AND l.pode_ter_saido), 0) AS em_duvida",
      );
      const m96 = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261196000000_a_contestacao_decide_sob_a_trava_do_pedido.sql`,
        ),
      );
      assertStringIncludes(
        m96,
        "AND id <> v_linha.id AND status IN ('solicitado', 'em_processamento'); v_disponivel := v_total - v_estornado - v_em_voo_outras;",
      );
      assertStringIncludes(
        normal(limpo),
        "AND o2.linha <> l.linha AND o2.status IN ('solicitado', 'em_processamento')), 0) AS disp_hoje",
      );
      assertStringIncludes(normal(limpo), "AND l.solicitado_por <> 'sistema'");
    },
  );
  await t.step(
    "travadas: em_processamento com tentativas >= 5, idade desde COALESCE(post_autorizado_em, created_at), 3 e 7 dias",
    () => {
      assertStringIncludes(
        limpo,
        "l.status = 'em_processamento' AND l.tentativas >= 5",
      );
      assertStringIncludes(
        limpo,
        "now() - COALESCE(l.post_autorizado_em, l.created_at) >= interval '3 days'",
      );
      assertStringIncludes(
        limpo,
        "now() - COALESCE(l.post_autorizado_em, l.created_at) >= interval '7 days'",
      );
    },
  );
  await t.step(
    "nenhum dado pessoal nem do MP: nenhuma coluna de pessoa/texto livre; mp_refund_id so por IS NOT NULL; id de pedido e de linha so dentro de count()",
    () => {
      assert(
        !/\b(email|customer_\w+|full_name|nome|cpf|phone|telefone|whatsapp|endereco\w*|address\w*|user_id|motivo|ultimo_erro|protocolo|mp_status\w*|mp_chargeback\w*|observacao\w*|mensagem\w*|codigo_rastreio|fotos|gateway_payment_id)\b/i.test(
          semTexto,
        ),
        "a 42m toca coluna de pessoa, texto livre ou dado do MP",
      );
      assert(
        !/\bd\.detalhe\b/.test(semTexto),
        "a 42m le o texto livre da devolucao",
      );
      const semTesteDeId = semTexto.replace(
        /\br\.mp_refund_id IS NOT NULL\b/g,
        "",
      );
      assert(
        !/\bmp_refund_id\b/.test(semTesteDeId),
        "mp_refund_id aparece fora do teste IS NOT NULL",
      );
      const blocoR = semTexto.slice(semTexto.indexOf("), r AS ("));
      assert(blocoR.length > 100, "nao achei o bloco final `r`");
      const semContagem = blocoR.replace(
        /count\((?:DISTINCT )?\w+\.(?:pedido|linha)\)/g,
        "count()",
      );
      assert(
        !/\b\w+\.(?:pedido|linha)\b/.test(semContagem),
        "id de pedido ou de linha aparece na saida fora de count()",
      );
      // Guarda de vazamento de identificador na saida (bloco final `r`, o que vira a coluna `detalhe`). Achada pela
      // revisao do PR #887: `o.id` / `r.id` passavam. Dentro do bloco `r` NENHUM identificador individual pode
      // aparecer, com ou sem alias (id, o.id, r.id, user_id, order_id, refund_id, pedido, linha, mp_refund_id...),
      // nem coringa (`*`, `x.*`) fora de count(*), nem agregador que junte valores em lista (string_agg, array_agg,
      // json*). LIMITE do criterio: ele olha o bloco `r` INTEIRO, nao so a lista de colunas (o `r` nao tem JOIN/WHERE
      // com ids: as ids vivem nas CTEs de cima, onde `o.id AS pedido` / `r.id AS linha` e JOIN/WHERE sao legitimos
      // e ficam FORA desta guarda). Se um dia o `r` precisar de um id num JOIN/WHERE, esta guarda barra de proposito:
      // a pessoa tem de provar que ele nao sai no log. Contagens `count(x.pedido)` e `count(x.linha)` sao permitidas.
      const semCountEstrela = semContagem.replace(/count\(\*\)/gi, "count()");
      // `tem_mp_refund_id` e a unica coluna *_id legitima do bloco `r`: um BOOLEANO calculado na CTE `lin`
      // (mp_refund_id IS NOT NULL), nunca o id. Sai antes da regra generica de sufixo `_id`.
      const semBooleano = semCountEstrela.replace(/\btem_mp_refund_id\b/g, "");
      assert(
        !/\b(?:id|pedido|linha|\w+_id)\b/i.test(semBooleano),
        "identificador individual (id, o.id, r.id, pedido, linha, *_id) aparece na saida da 42m",
      );
      assert(
        !/\*/.test(semCountEstrela),
        "coringa (* ou x.*) na saida da 42m devolveria linhas inteiras",
      );
      assert(
        !/\b(?:string_agg|array_agg|json\w*|jsonb\w*|to_json\w*|row_to_json|xmlagg)\s*\(/i.test(
          semCountEstrela,
        ),
        "agregador que junta valores individuais em lista na saida da 42m",
      );
    },
  );
  await t.step(
    "legado, dobro e manual: as tres contagens pedidas pelo coordenador, com a regra de cada uma no texto",
    () => {
      // regra do LEGADO de linhaPodeJaTerChegadoAoMp (estorno.ts) e quantas delas o v_sem_post chama de "nada saiu"
      assertStringIncludes(
        limpo,
        "(r.criada_sob_autorizacao IS NOT TRUE AND r.tentativas > 1) AS legado_tentativas",
      );
      assertStringIncludes(
        limpo,
        "FILTER (WHERE m.legado_tentativas AND NOT m.pode_ter_saido)",
      );
      // o restante do pedido: total - valor_estornado - manual; dobro so quando o valor e MENOR que ele
      assertStringIncludes(
        limpo,
        "p.total - p.estornado - p.manual AS restante",
      );
      assertStringIncludes(
        limpo,
        "FILTER (WHERE m.pode_ter_saido AND m.amount < m.restante)",
      );
      // reembolso manual registrado: "Ja estornei" (pedido) ou "por fora" (devolucao, qualquer status)
      assertStringIncludes(
        limpo,
        "(o.estorno_manual_registrado_em IS NOT NULL) AS ja_estornei",
      );
      assertStringIncludes(
        normal(limpo),
        "WHERE d2.order_id = o.id AND d2.reembolso_manual) AS por_fora",
      );
      assertStringIncludes(
        limpo,
        "FILTER (WHERE m.pode_ter_saido AND (m.ja_estornei OR m.por_fora))",
      );
      const ts = sql.slice(0, sql.indexOf("WITH ped AS"));
      assertStringIncludes(ts, "linhaPodeJaTerChegadoAoMp");
    },
  );
  await t.step(
    "cobre cada medicao (controle, a_linha, a_marca, b_saldo, c_cancel, d_travada, e_viva, f_legado, g_dobro, h_manual), com as 7 categorias e as 2 formas aparecendo mesmo em zero",
    () => {
      for (const tipo of [
        "controle",
        "a_linha",
        "a_marca",
        "b_saldo",
        "c_cancel",
        "d_travada",
        "e_viva",
        "f_legado",
        "g_dobro",
        "h_manual",
      ])
        assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
      for (const categoria of [
        "passo1 com mp_refund_id",
        "passo3 recusado sem post autorizado",
        "passo4 falhou com codigo da lista nada saiu",
        "passo5 falhou com carimbo post_incerto_em",
        "passo5 falhou com codigo fora da lista",
        "passo5 falhou legado sem diagnostico",
        "passo5 recusado com post autorizado",
      ]) {
        // nasce no CASE da categoria E na lista de VALUES (a que garante o zero)
        assertEquals(limpo.split(`'${categoria}'`).length - 1, 2, categoria);
      }
      assertStringIncludes(limpo, "(VALUES ('cartao'), ('pix')) v(f)");
      assertStringIncludes(limpo, "CROSS JOIN formas f");
    },
  );
});

// 41a/41b/41m (15/10/2026) — a PROVA DE OBJETOS do lote da migration 20261240000000 (a cliente e avisada quando a loja
// responde a pergunta dela: as DUAS sobrecargas de `answer_question_atomic` criam UM aviso no sino `notificacoes` e
// deixam de gravar a linha falsa em `push_notifications_log`). A 41a e' a consulta do lote (DEPOIS: os dois corpos novos
// por md5, o aviso no sino sem o log de push, atributos e EXECUTE por papel); a 41b a de ausencia (ANTES: as duas
// sobrecargas com os corpos vigentes das 20261065000000 e 20261064000000). As duas sao de ROL FECHADO (10 e 8 linhas) e
// so leem o catalogo; a 41m e' a medicao de rol aberto (so contagens). Estes testes medem o texto dos .sql contra os
// ARQUIVOS desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/pergunta-respondida-avisa-portao-viva.cjs.
const NOME_41A = "41a-conferir-pergunta-respondida-avisa-a-cliente-aplicado";
const NOME_41B = "41b-antes-pergunta-respondida-corpos-vigentes";
const NOME_41M = "41m-medir-pergunta-respondida";
const MIGRACAO_240 = `${MIGRATIONS_DIR}/20261240000000_a_cliente_e_avisada_quando_a_loja_responde_sua_pergunta.sql`;

for (const [nome, linhasDoRol] of [
  [NOME_41A, 10],
  [NOME_41B, 8],
] as Array<[string, number]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const permitidos = new Set([
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "aclexplode",
      "alvo",
      "fn",
      "itens",
    ]);
    for (const alvo of alvos)
      assert(
        permitidos.has(alvo),
        `le de "${alvo}", que nao e catalogo nem CTE`,
      );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("41m-medir-pergunta-respondida — no menu, UM SELECT so leitura de rol aberto (sem coluna ok), so contagens, nenhum dado de pessoa, texto nem id, e nunca portao", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_41M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const estrutura = semLiterais(sql);
  const yaml = await Deno.readTextFile(WORKFLOW);
  assertStringIncludes(yaml, `- ${NOME_41M}\n`);
  assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
  assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
  assert(
    !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
      estrutura,
    ),
    "palavra de escrita fora de comentario/literal",
  );
  assert(!/\bAS\s+ok\b/i.test(estrutura), "rol aberto: sem coluna ok");
  assertEquals(
    Object.entries(ROL_FECHADO_POR_CONSULTA).find(([n]) => n === NOME_41M)?.[1],
    undefined,
  );
  assertEquals(
    [
      ...new Set(
        [...estrutura.matchAll(/\b(?:FROM|JOIN)\s+public\.(\w+)/gi)].map(
          (m) => m[1],
        ),
      ),
    ].sort(),
    ["answers", "notificacoes", "push_notifications_log", "questions"],
  );
  // Nenhum texto nem pessoa na saida: as colunas de texto e de dono das tabelas nunca aparecem na estrutura.
  assert(
    !/\b(question|answer|mensagem|titulo|body|usuario_id|created_by)\b/i.test(
      estrutura,
    ),
    "a medicao toca coluna de texto ou de pessoa",
  );
  assertStringIncludes(limpo, "'Sua pergunta foi respondida!'");
  assertStringIncludes(limpo, "n.dados ->> 'question_id' = q.id::text");
});

Deno.test("41a/41b — os md5 da 41a sao os dos DOIS corpos NOVOS que o arquivo da migration carrega (o mesmo do pre-voo e da conferencia final); os da 41b sao os dos corpos VIGENTES (20261065 na de 2 args, 20261064 na de 3, o mesmo do pre-voo e do rollback); a 41b nao mede ACL", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  const corpoDe = (sql: string, assinatura: string) => {
    const cabeca = `CREATE OR REPLACE FUNCTION public.answer_question_atomic(${assinatura})`;
    const i = sql.indexOf(cabeca);
    assert(i >= 0, `${assinatura}: nao achada`);
    const a = sql.indexOf("AS $function$", i) + "AS $function$".length;
    return sql.slice(a, sql.indexOf("$function$;", a));
  };
  const DOIS = "p_question_id uuid, p_answer text";
  const TRES = "p_question_id uuid, p_answer text, p_admin_id uuid";
  const mig = await Deno.readTextFile(MIGRACAO_240);
  const rb = await Deno.readTextFile(rollbackDe(MIGRACAO_240));
  const m65 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261065000000_a_sobrecarga_que_o_app_usa_tambem_nasce_honesta.sql`,
  );
  const m64 = await Deno.readTextFile(
    `${MIGRATIONS_DIR}/20261064000000_o_log_de_push_nasce_honesto.sql`,
  );
  const novos = [md5(corpoDe(mig, DOIS)), md5(corpoDe(mig, TRES))];
  const antes = [md5(corpoDe(m65, DOIS)), md5(corpoDe(m64, TRES))];
  assertEquals(novos, [
    "1268df6cb364dfb46b5c535e007bb2d0",
    "b62a4186ff8d58955973f53d6c0f302b",
  ]);
  assertEquals(antes, [
    "8cf000b6c9ed27f482906752469f08ff",
    "ad99d54575ac95445103ea5b78e4a1e8",
  ]);
  // O rollback devolve os corpos de ANTES byte a byte.
  assertEquals(
    [md5(corpoDe(rb, DOIS)), md5(corpoDe(rb, TRES))],
    antes,
    "o rollback nao devolve os corpos de antes",
  );
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_41A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_41B}.sql`);
  for (const h of novos) {
    assertEquals(
      a.split(`'${h}'`).length - 1,
      2,
      "41a: esperado e normalizacao da sucessora 1360",
    );
    assert(!b.includes(h), "41b nao cita corpo novo");
    assertEquals(
      mig.split(`'${h}'`).length - 1,
      2,
      "pre-voo (hash_desta) e conferencia final",
    );
    // o pre-voo do rollback cita o corpo NOVO uma vez (hash_desta: e o que ele aceita desfazer); a conferencia final nunca
    assertEquals(
      rb.split(`'${h}'`).length - 1,
      1,
      "o rollback cita o corpo novo so no pre-voo (hash_desta)",
    );
  }
  for (const h of antes) {
    assertEquals(
      rb.split(`'${h}'`).length - 1,
      2,
      "o rollback cita o corpo de antes no pre-voo (hash_antes) e na conferencia final",
    );
    assertEquals(b.split(`'${h}'`).length - 1, 1, "41b: md5 de corpo vigente");
    assert(!a.includes(h), "41a nao cita corpo vigente");
    assertEquals(mig.split(`'${h}'`).length - 1, 1, "pre-voo (hash_vigente)");
  }
  for (const [nome, sql] of [
    [NOME_41A, a],
    [NOME_41B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  // a 41a espera a ACL de sempre (so authenticated executa), nas duas funcoes; a 41b nem a mede
  assertEquals(
    a.split("'PUBLIC=nao anon=nao authenticated=sim'").length - 1,
    2,
  );
  assert(
    !/aclexplode|has_function_privilege|has_table_privilege/.test(
      sqlSemComentarios(b),
    ),
  );
  // as DUAS assinaturas que a migration troca sao as que as duas consultas medem
  for (const sql of [a, b])
    for (const assinatura of [
      "public.answer_question_atomic(uuid,text)",
      "public.answer_question_atomic(uuid,text,uuid)",
    ])
      assertStringIncludes(sql, assinatura);
  // a migration nao toca a funcao da avaliacao (a 27m usa a linha do log dela)
  assert(!sqlSemComentarios(mig).includes("reply_review_atomic"));
});

Deno.test("41a/41b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas tres consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "pergunta-respondida-avisa-viva",
      "      - name: Prova viva da pergunta respondida que avisa a cliente (migration 20261240)",
    ],
    [
      "pergunta-respondida-avisa-portao-viva",
      "      - name: Prova viva do portao da pergunta respondida (consultas 41a e 41b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_41A}.sql`,
      `scripts/publicacao/consultas/${NOME_41B}.sql`,
      `scripts/publicacao/consultas/${NOME_41M}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
});

// 43a/43b (15/10/2026) — a PROVA DE OBJETOS do lote da migration 20261241000000 (o reembolso em duvida prende o saldo:
// a regra unica `order_refund__pode_ter_saido`, a espera unica `order_refund__liberavel_apos_espera`, a tabela de marcas
// `order_refund_prova`, o saldo que desconta o "em duvida", as duas saidas dos 7 dias, a leitura do painel e a funcao
// antiga fechada ao logado). A 43a e' a consulta do lote (DEPOIS: os doze corpos por md5, atributos, EXECUTE por papel,
// a tabela so do servidor e dois marcadores); a 43b a de ausencia (ANTES: os objetos novos ausentes e os sete corpos
// vigentes). As duas sao de ROL FECHADO (21 e 14 linhas) e so leem o catalogo. Estes testes medem o texto dos .sql
// contra os ARQUIVOS desta arvore; a decisao de cada consulta num Postgres real fica com
// tests/banco/reembolso-em-duvida-portao-viva.cjs.
const NOME_43A = "43a-conferir-reembolso-em-duvida-aplicado";
const NOME_43B = "43b-antes-reembolso-em-duvida-base-vigente";
const MIGRACAO_241 = `${MIGRATIONS_DIR}/20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql`;

for (const [nome, linhasDoRol, permitidos] of [
  [
    NOME_43A,
    21,
    [
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "pg_class",
      "pg_attribute",
      "pg_policy",
      "aclexplode",
      "alvo",
      "fn",
      "antiga",
      "tab",
      "itens",
    ],
  ],
  [
    NOME_43B,
    14,
    [
      "pg_proc",
      "pg_namespace",
      "pg_language",
      "pg_trigger",
      "alvo",
      "fn",
      "chamadas",
      "novos",
      "gat",
      "itens",
    ],
  ],
] as Array<[string, number, string[]]>) {
  Deno.test(`${nome} — no menu, UM statement so leitura (WITH), rol fechado de ${linhasDoRol} itens, so catalogo e nenhuma linha de dado e lida`, async () => {
    const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    const limpo = sqlSemComentarios(sql);
    const estrutura = semLiterais(sql);
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertStringIncludes(yaml, `- ${nome}\n`);
    assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
    assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
    assert(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      "palavra de escrita fora de comentario/literal",
    );
    assert(
      !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
        estrutura,
      ),
      "SQL dinamico (ou leitura de arquivo)",
    );
    assert(
      /SELECT item, esperado, vivo, COALESCE\(vivo = esperado, false\) AS ok\s+FROM itens\s+ORDER BY ok, item;/.test(
        limpo,
      ),
      "saida item/esperado/vivo/ok com as reprovadas primeiro",
    );
    const alvos = [
      ...estrutura.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
    ].map((m) => m[1].toLowerCase());
    assert(alvos.length > 0);
    const ok = new Set(permitidos);
    for (const alvo of alvos)
      assert(ok.has(alvo), `le de "${alvo}", que nao e catalogo nem CTE`);
    assert(
      !/\b(?:FROM|JOIN)\s+(?:public\.|auth\.)?(?:devolucoes|order_refunds|order_refund_prova|order_refund_diagnostico|marketplace_orders|notificacoes|users|profiles)\b/i.test(
        estrutura,
      ),
      "a consulta leu uma tabela de dados",
    );
    // eslint-disable-next-line security/detect-object-injection -- `nome` vem do array literal de duas consultas deste teste.
    const rol = ROL_FECHADO_POR_CONSULTA[nome];
    assertEquals(rol.length, linhasDoRol);
    assertEquals(new Set(rol).size, rol.length);
    for (const item of rol)
      assertStringIncludes(limpo, `'${item}'`, `item "${item}" fora do .sql`);
    assertEquals(
      [...limpo.matchAll(/SELECT '([^']+)',/g)].length,
      rol.length,
      "o .sql tem mais (ou menos) linhas que o rol",
    );
  });
}

Deno.test("43a/43b — os md5 da 43a sao os dos DOZE corpos que o arquivo da migration deixa (os mesmos do pre-voo e da conferencia final); os da 43b sao os dos SETE corpos vigentes, lidos dos arquivos das migrations que os deixaram (os mesmos do pre-voo e do rollback); a 43b nao mede ACL", async () => {
  const { createHash } = require("node:crypto");
  const md5 = (s: string) =>
    createHash("md5").update(s.replace(/\r/g, "")).digest("hex");
  /** Corpo (prosrc) da ULTIMA definicao de `fn` num texto: entre "AS $tag$" e "$tag$;". */
  const corpoDe = (sql: string, fn: string) => {
    const cabeca = `CREATE OR REPLACE FUNCTION public.${fn}(`;
    const i = sql.lastIndexOf(cabeca);
    assert(i >= 0, `${fn}: nao achada`);
    const m = /\nAS (\$[A-Za-z_]*\$)/.exec(sql.slice(i));
    assert(m, `${fn}: sem AS $tag$`);
    const ini = i + m.index + m[0].length;
    return sql.slice(ini, sql.indexOf(`${m[1]};`, ini));
  };
  const ler = (n: string) => Deno.readTextFile(`${MIGRATIONS_DIR}/${n}`);
  const mig = await ler(
    "20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql",
  );
  const rb = await ler(
    "rollback-manual-20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql",
  );
  const DEPOIS: Record<string, string> = {
    order_refund__pode_ter_saido: "bdbb28b3d91588c8b10283d57bfb73d6",
    order_refund__liberavel_apos_espera: "cb37f24646fda24e1a51c8f01983e083",
    pedido__saldo_a_estornar: "99741b4cdbf1e8d8340f80440e6da094",
    solicitar_estorno: "840de50f44958fe43b55f5222691df9b",
    admin_devolucao_concluir: "ebb901efff59a53082836a13e053cd1a",
    autorizar_post_do_estorno: "c73e48294c08f34240abc3843aa7d1f1",
    reemitir_reembolso_da_devolucao: "fd5d79042efa68f9a17298fff1e950bd",
    admin_devolucao_reembolso_por_fora: "76eaffb4f9438f7fe557961e1bdaad81",
    devolucao_avisa_o_cliente: "56502b960dcf3e136c1d0d5c41091c20",
    admin_devolucao_reembolso_por_fora_apos_espera:
      "92dd1608d02ef5e9fd9fe34e0bd7c49f",
    registrar_estorno_manual_apos_espera: "7b1403e418b2d80d02db287444f8a0ef",
    pedido_reembolsos_e_saldo: "86dd0eaaaa571a4d5e85622e90442bc0",
  };
  // De onde vem cada corpo VIGENTE (a ultima migration antes desta que o define).
  const ANTES: Record<string, [string, string]> = {
    pedido__saldo_a_estornar: [
      "20261198000000_cancelar_pedido_anula_a_cobranca.sql",
      "9579d2b56b57cf948659936a928dd7dc",
    ],
    solicitar_estorno: [
      "20261197000000_dinheiro_exige_admin_atual.sql",
      "069c3d12a470cc4708099d909c57ca02",
    ],
    admin_devolucao_concluir: [
      "20261197000000_dinheiro_exige_admin_atual.sql",
      "26080db4aeb82bdfb9fcd0c6f7169ebb",
    ],
    autorizar_post_do_estorno: [
      "20261196000000_a_contestacao_decide_sob_a_trava_do_pedido.sql",
      "e128f7ad54ebc82c97b97af4aa7baa08",
    ],
    reemitir_reembolso_da_devolucao: [
      "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql",
      "872fcb1d2bac9816e2d2b1c7c2e868c0",
    ],
    admin_devolucao_reembolso_por_fora: [
      "20261226000000_a_reemissao_do_reembolso_consulta_o_mercado_pago_antes_de_pagar_de_novo.sql",
      "0a7e06d7004c3fb70897e87c4dfa8cf9",
    ],
    devolucao_avisa_o_cliente: [
      "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
      "2cd21f47021cafc15cae4ccd0c8c67e5",
    ],
  };
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_43A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_43B}.sql`);
  for (const [fn, h] of Object.entries(DEPOIS)) {
    assertEquals(
      md5(corpoDe(mig, fn)),
      h,
      `${fn}: o md5 novo nao e o do arquivo`,
    );
    // alvo (hash_desta) e a linha do corpo
    assertEquals(a.split(`'${h}'`).length - 1, 2, `43a: md5 novo de ${fn}`);
    assert(!b.includes(h), `43b nao cita corpo novo (${fn})`);
    assertEquals(
      mig.split(`'${h}'`).length - 1,
      2,
      `${fn}: pre-voo (hash_desta) e conferencia final`,
    );
    assertEquals(
      rb.split(`'${h}'`).length - 1,
      1,
      `${fn}: o rollback cita o corpo novo so no pre-voo`,
    );
  }
  for (const [fn, [arquivo, h]] of Object.entries(ANTES)) {
    assertEquals(md5(corpoDe(await ler(arquivo), fn)), h, `${fn}: vigente`);
    assertEquals(
      md5(corpoDe(rb, fn)),
      h,
      `${fn}: o rollback nao devolve o corpo de antes`,
    );
    assertEquals(b.split(`'${h}'`).length - 1, 1, `43b: md5 vigente de ${fn}`);
    assertEquals(
      mig.split(`'${h}'`).length - 1,
      1,
      `${fn}: pre-voo (hash_vigente)`,
    );
    assertEquals(
      rb.split(`'${h}'`).length - 1,
      2,
      `${fn}: o rollback cita o de antes no pre-voo e na conferencia final`,
    );
    // a 43a so cita o vigente se ele for aceito como sucessor por outra consulta: nunca
    assert(!a.includes(h), `43a nao cita corpo vigente (${fn})`);
  }
  for (const [nome, sql] of [
    [NOME_43A, a],
    [NOME_43B, b],
  ] as Array<[string, string]>)
    assertStringIncludes(
      sql,
      "md5(replace(p.prosrc, chr(13), ''))",
      `${nome}: o md5 e do corpo sem \\r`,
    );
  assert(
    !/aclexplode|has_function_privilege|has_table_privilege/.test(
      sqlSemComentarios(b),
    ),
    "a 43b nao mede ACL",
  );
  assertStringIncludes(
    a,
    "'PUBLIC=nao anon=nao authenticated=nao service_role=nao'",
  );
  assertStringIncludes(a, "'PUBLIC=nao anon=nao authenticated=sim'");
  assertStringIncludes(a, "'PUBLIC=nao anon=nao authenticated=nao'");
  assertStringIncludes(
    a,
    "'rls=sim politicas=0 anon=nao authenticated=nao service_role=nao'",
  );
});

Deno.test("43a/43b — as consultas dos lotes 28, 29 e 8e aceitam o corpo da 20261241000000 como SUCESSOR (seguem POSITIVAS depois do apply) sem afrouxar o resto", async () => {
  const a28 = await Deno.readTextFile(
    `${CONSULTAS_DIR}/28a-conferir-reembolso-da-devolucao-so-liberado-com-dinheiro.sql`,
  );
  const a29 = await Deno.readTextFile(
    `${CONSULTAS_DIR}/29a-conferir-reemissao-do-reembolso-consulta-o-mp-antes.sql`,
  );
  const limpo28 = sqlSemComentarios(a28).replace(/\s+/g, " ");
  const limpo29 = sqlSemComentarios(a29).replace(/\s+/g, " ");
  // 28a: avisa_o_cliente aceita o da 1225, o da 1241 OU o da 20261645000000 (a sucessora da 1241: so a frase do vale muda) e mostra
  // o da 1225
  assertStringIncludes(
    limpo28,
    "CASE WHEN f.m IN ('2cd21f47021cafc15cae4ccd0c8c67e5', '56502b960dcf3e136c1d0d5c41091c20', '68792e520aa47e6e62330718430d82a8') THEN '2cd21f47021cafc15cae4ccd0c8c67e5' ELSE f.m END FROM fn f WHERE f.chave = 'avisa'",
  );
  // 29a: reemitir e por fora, cada um com o PROPRIO sucessor
  assertStringIncludes(
    limpo29,
    "CASE WHEN f.m IN ('872fcb1d2bac9816e2d2b1c7c2e868c0', 'fd5d79042efa68f9a17298fff1e950bd') THEN '872fcb1d2bac9816e2d2b1c7c2e868c0' ELSE f.m END FROM fn f WHERE f.chave = 'reemitir'",
  );
  assertStringIncludes(
    limpo29,
    "CASE WHEN f.m IN ('0a7e06d7004c3fb70897e87c4dfa8cf9', '76eaffb4f9438f7fe557961e1bdaad81') THEN '0a7e06d7004c3fb70897e87c4dfa8cf9' ELSE f.m END FROM fn f WHERE f.chave = 'porfora'",
  );
  // os outros corpos dessas consultas seguem exatos (nenhum IN a mais)
  assertEquals((limpo28.match(/CASE WHEN f\.m IN \(/g) || []).length, 1);
  assertEquals((limpo29.match(/CASE WHEN f\.m IN \(/g) || []).length, 2);
});

Deno.test("43a/43b — o rpc-ci.yml roda as duas provas vivas do lote (comportamento e portao) no job bloqueante, depois de aplica, e e' disparado pelas duas consultas", async () => {
  const yaml = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  const inicioBloqueante = yaml.indexOf("\n  contrato-dinheiro:");
  const inicioInformacional = yaml.indexOf("\n  provas-informacionais:");
  assert(inicioBloqueante > 0 && inicioInformacional > inicioBloqueante);
  const bloqueante = yaml.slice(inicioBloqueante, inicioInformacional);
  assert(!/^\s*continue-on-error:/m.test(bloqueante));
  const linhas = bloqueante.split("\n");
  for (const [prova, titulo] of [
    [
      "reembolso-em-duvida-viva",
      "      - name: Prova viva do reembolso em duvida que prende o saldo (migration 20261241)",
    ],
    [
      "reembolso-em-duvida-portao-viva",
      "      - name: Prova viva do portao do reembolso em duvida (consultas 43a e 43b)",
    ],
  ]) {
    const k = linhas.indexOf(
      `        run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs`,
    );
    assert(k >= 2, `o passo de ${prova} nao esta no job bloqueante`);
    assertEquals(
      linhas[k - 1],
      "        if: ${{ !cancelled() && steps.aplica.outcome == 'success' }}",
    );
    assertEquals(linhas[k - 2], titulo);
    assert(
      bloqueante.indexOf(`tests/banco/${prova}.cjs`) >
        bloqueante.indexOf("id: aplica"),
    );
    assert(!yaml.slice(inicioInformacional).includes(`${prova}.cjs`));
    assertEquals(bloqueante.split(`tests/banco/${prova}.cjs`).length - 1, 1);
    assert(
      (await Deno.stat(`${RAIZ}/tests/banco/${prova}.cjs`)).isFile,
      `tests/banco/${prova}.cjs nao existe`,
    );
  }
  for (const gatilho of ["pull_request:", "push:"]) {
    const ini = yaml.indexOf(`\n  ${gatilho}`);
    assert(ini > 0, `nao achei o gatilho ${gatilho}`);
    const bloco = yaml.slice(ini, yaml.indexOf("\n  workflow_dispatch:"));
    const caminhos =
      gatilho === "pull_request:"
        ? bloco.slice(0, bloco.indexOf("\n  push:"))
        : bloco;
    for (const arquivo of [
      `scripts/publicacao/consultas/${NOME_43A}.sql`,
      `scripts/publicacao/consultas/${NOME_43B}.sql`,
      "scripts/frota/canais-de-backend.json",
      "supabase/migrations/**",
      "tests/banco/**",
    ])
      assertStringIncludes(
        caminhos,
        `- "${arquivo}"`,
        `${gatilho} sem o caminho ${arquivo}`,
      );
  }
  assert(MIGRACAO_241.endsWith(".sql"));
});

Deno.test("45m — a medicao de pagamento apos expirar esta no menu e e uma leitura de rol aberto", async () => {
  const consulta = "45m-medir-pago-apos-expirar";
  const menu = await Deno.readTextFile(WORKFLOW);
  assert(
    menu.includes(`\n          - ${consulta}\n`),
    `falta a opcao ${consulta} no workflow`,
  );

  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
  const limpo = sqlSemComentarios(sql);
  assertEquals(contarStatements(sql), 1);
  assert(/^\s*WITH\b/i.test(limpo));
  assert(!/\bAS ok\b/i.test(limpo));
  assert(!Object.hasOwn(ROL_FECHADO_POR_CONSULTA, consulta));
  assert(!CONSULTAS_DE_ROL_FECHADO.has(consulta));

  const colunasLidas = [
    ...new Set(Array.from(limpo.matchAll(/\bo\.(\w+)/g), (m) => m[1])),
  ].sort();
  assert(
    !/total_amount|\bvalor\b|\bsum\s*\(/i.test(limpo),
    "45m não pode ler valores nem somá-los no log público",
  );
  assertEquals(colunasLidas, [
    "created_at",
    "payment_method",
    "payment_status",
  ]);
  assert(!/\bSELECT\s+(?:o\.)?\*/i.test(limpo));
});

Deno.test("46m — mede variacoes independentes no menu sem escrever nem ler dados de cliente", async () => {
  const consulta = "46m-medir-produtos-com-variacoes-independentes";
  const menu = await Deno.readTextFile(WORKFLOW);
  assert(
    menu.includes(`\n          - ${consulta}\n`),
    `falta a opcao ${consulta} no workflow`,
  );

  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${consulta}.sql`);
  const limpo = sqlSemComentarios(sql);
  assertEquals(contarStatements(sql), 1);
  assert(/^\s*WITH\b/i.test(limpo));
  assert(
    !/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|INTO)\b/i.test(
      limpo,
    ),
  );
  assert(!/\bAS ok\b/i.test(limpo));
  assert(!Object.hasOwn(ROL_FECHADO_POR_CONSULTA, consulta));
  assert(!CONSULTAS_DE_ROL_FECHADO.has(consulta));
  assertEquals([...new Set(limpo.match(/\bpublic\.\w+/g))].sort(), [
    "public.product_variants",
    "public.produtos",
  ]);
  assert(!/\bSELECT\s+\*/i.test(limpo));
  assert(!/\bSELECT\s+\w+\.\*/i.test(limpo));
  assert(/\bp\.ativo IS TRUE\s+AND p\.deleted_at IS NULL\b/i.test(limpo));
  assert(/\bHAVING count\(DISTINCT chave\) > 1\b/i.test(limpo));
  assert(/\bLIMIT 20\b/i.test(limpo));
  assert(
    !/\b(?:nome|soma_estoque)\b/i.test(limpo),
    "46m não pode ler nome de produto nem mostrar soma de estoque no log público",
  );
  assert(
    /\bSELECT 1, 'produto', id::text,\s*'variacoes_independentes'\s+FROM amostra\b/i.test(
      limpo,
    ),
  );
  assert(/\bSELECT tipo, objeto, detalhe\s+FROM r\b/i.test(limpo));
});

// 44m — MEDICAO dos numeros enganosos por pedido de R$ 0,00 e por desconto (15/10/2026), ANTES de qualquer migration.
// Consulta de LEITURA, de rol ABERTO (molde da 35m/42m: tipo/objeto/detalhe, sem coluna `ok`, nunca prova do portao).
// O que este teste prende: o filtro do painel IDENTICO ao de get_admin_analytics_v2 (corpo vigente da 20261245000000),
// a conta histórica do lucro IDENTICA após retirar SOMENTE o rateio da 45 e usar o custo de hoje, a regra de venda e de chave de cliente IDENTICA a
// crm__vendas (20261178000000), a lista de payment_status IGUAL a CHECK da 20261020000000, o controle de RLS, as
// tabelas lidas e que NENHUM id, nome, e-mail, telefone ou WhatsApp sai no log do run.
const NOME_44M = "44m-medir-pedidos-de-zero-e-desconto";
Deno.test(`${NOME_44M} — no menu, UM SELECT so leitura de rol aberto, filtro e lucro do painel identicos a 20261234, cliente igual ao crm__vendas, so agregados`, async (t) => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_44M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const semTexto = limpo.replace(/'(?:[^']|'')*'/g, "''");
  const normal = (s: string) => s.replace(/\s+/g, " ").trim();
  const bloco = (ini: string, fim: string) => {
    const i = limpo.indexOf(ini);
    const j = limpo.indexOf(fim, i);
    assert(i >= 0 && j > i, `nao achei o bloco ${ini}`);
    return normal(limpo.slice(i, j));
  };
  const migracoes: string[] = [];
  for await (const e of Deno.readDir(MIGRATIONS_DIR))
    if (e.isFile && /^\d{14}_.*\.sql$/.test(e.name)) migracoes.push(e.name);
  migracoes.sort();
  const ultimaQueDefine = async (assinatura: string) => {
    let ultima = "";
    for (const nome of migracoes) {
      const txt = await Deno.readTextFile(`${MIGRATIONS_DIR}/${nome}`);
      if (txt.includes(assinatura)) ultima = nome;
    }
    return ultima;
  };
  const FILTRO_PAINEL =
    "o.status NOT IN ('cancelled', 'returned') AND (o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega'))";
  const LUCRO_PAINEL =
    "SUM(oi.quantity * (oi.price - p.custo)) FILTER (WHERE p.custo IS NOT NULL)";

  await t.step("esta no menu do workflow e no runbook", async () => {
    const yaml = await Deno.readTextFile(WORKFLOW);
    const i = yaml.indexOf("consulta:");
    assert(i >= 0, "nao achei a entrada `consulta`");
    assert(
      yaml.indexOf(`\n          - ${NOME_44M}\n`, i) > i,
      `falta a opcao ${NOME_44M} no workflow`,
    );
    const runbook = await Deno.readTextFile(
      `${RAIZ}/docs/runbooks/producao-unica-fonte.md`,
    );
    assertStringIncludes(
      runbook,
      `**\`${NOME_44M}\`**`,
      "a 44m saiu do runbook",
    );
  });
  await t.step(
    "um statement, comeca por WITH, sem palavra de escrita, sem SQL dinamico e sem chamar funcao do banco",
    () => {
      assertEquals(contarStatements(sql), 1);
      assert(/^\s*WITH\b/i.test(limpo));
      assert(
        !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
          semTexto,
        ),
        "palavra de escrita fora de comentario/string",
      );
      assert(
        !/\b(EXECUTE|query_to_xml|dblink\w*|format|pg_read_file|lo_import|pg_sleep|FOR\s+UPDATE|FOR\s+SHARE)\b/i.test(
          semTexto,
        ),
        "SQL dinamico, leitura de arquivo, trava ou espera",
      );
      // as regras sao reescritas em linha: as funcoes do painel e do CRM sao fechadas para o leitor (is_admin)
      assert(
        !/\b(get_admin_analytics\w*|crm_\w+|fin__\w+|painel_\w+|admin_\w+|is_admin\w*)\s*\(/i.test(
          semTexto,
        ),
        "a 44m chama funcao do banco",
      );
    },
  );
  await t.step("a saida final e tipo, objeto, detalhe, em ordem fixa", () => {
    assert(
      /SELECT tipo, objeto, detalhe\s+FROM r\s+ORDER BY ordem, objeto, detalhe;/.test(
        limpo,
      ),
      "a saida final tem de ser tipo, objeto, detalhe, com ORDER BY ordem, objeto, detalhe",
    );
  });
  await t.step(
    "rol ABERTO: sem coluna `ok` e fora de ROL_FECHADO_POR_CONSULTA e de CONSULTAS_DE_ROL_FECHADO (nunca vira prova do portao)",
    async () => {
      assert(!/\bAS ok\b/i.test(semTexto), "a 44m nao tem coluna ok");
      assert(!Object.hasOwn(ROL_FECHADO_POR_CONSULTA, NOME_44M));
      const { CONSULTAS_DE_ROL_FECHADO } = await import(
        "../scripts/frota/publicar-release.mjs"
      );
      assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_44M));
    },
  );
  await t.step(
    "so le o catalogo e TRES tabelas (marketplace_orders, marketplace_order_items, produtos)",
    () => {
      const permitidos = new Set([
        "public.marketplace_orders",
        "public.marketplace_order_items",
        "public.produtos",
        "pg_roles",
        "pg_class",
        // as CTEs da propria consulta
        "janelas",
        "ped",
        "item",
        "painel",
        "base",
        "base_chave",
        "wa_da_conta",
        "crm",
        "cliente",
        "pagtos",
        "canais",
        "r",
      ]);
      const alvos = [
        ...semTexto.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][\w.]*)/gi),
      ].map((m) => m[1].toLowerCase());
      assert(alvos.length > 0);
      for (const a of alvos)
        assert(permitidos.has(a), `a 44m le ${a}, fora da lista do permitido`);
      for (const tabela of [
        "public.marketplace_orders",
        "public.marketplace_order_items",
        "public.produtos",
      ])
        assert(alvos.includes(tabela), `a 44m nao le ${tabela}`);
    },
  );
  await t.step(
    "controle de RLS como a 35m/42m: quem leu, BYPASSRLS e se a RLS vale em CADA tabela lida",
    () => {
      assertStringIncludes(
        limpo,
        "'superusuario=' || (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)::text",
      );
      assertStringIncludes(
        limpo,
        "'|bypassrls=' || (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)::text",
      );
      for (const tabela of [
        "marketplace_orders",
        "marketplace_order_items",
        "produtos",
      ]) {
        assertStringIncludes(
          limpo,
          `'|rls_vale_em_${tabela}=' || (SELECT (c.relrowsecurity AND NOT COALESCE(a.rolbypassrls, false) AND NOT COALESCE(a.rolsuper, false))::text`,
        );
        assertStringIncludes(
          limpo,
          `WHERE c.oid = 'public.${tabela}'::regclass AND a.rolname = current_user)`,
        );
      }
    },
  );
  await t.step(
    "a 45 vigente so acrescenta o rateio nas duas formulas da 42; filtro e lucro historico da 44m seguem identicos",
    async () => {
      const vigente = await ultimaQueDefine(
        "FUNCTION public.get_admin_analytics_v2",
      );
      // A 44m mede o lucro histórico SEM rateio e com custo de HOJE. A 42 só trocou a fonte do custo;
      // a 45 acrescentou o rateio no diário E ranking. Prendemos a função INTEIRA da 45 à da 42,
      // retirando exatamente as duas fórmulas declaradas, antes de comparar a regra histórica à 44m.
      // A 1712 (os numeros do CRM e do painel fecham com a lista) sucede o corpo da 1683 e SO acrescenta, nas tres consultas de totais
      // (mes, mes anterior e total), o NOT EXISTS do reembolso manual integral que crm__vendas ja tem (20261412000000). Nao toca o
      // grafico do lucro (daily_items), o ranking nem o bloco `painel`/`item` que a 44m mede: a regra historica segue comparada ao corpo da
      // 251. A prova de que nenhuma outra linha mudou e' tests/migration_os_numeros_do_crm_e_do_painel_fecham_com_a_lista_test.ts
      // (o corpo novo, com as trocas desfeitas, e' o da 1683 byte a byte).
      assertEquals(
        vigente,
        "20261712000000_os_numeros_do_crm_e_do_painel_fecham_com_a_lista.sql",
        "o painel mudou de corpo: refaca a regra da 44m contra o corpo novo",
      );
      // A 3997 (o ranking de lucro desconta a devolucao e o estorno) so troca a conta do lucro das vendas COM devolucao concluida ou
      // estorno: sem elas o numero e o da 251 (provado no CI por tests/banco/o-ranking-de-lucro-desconta-a-devolucao-viva.cjs, JSON inteiro
      // igual). A 44m mede a regra historica SEM devolucao, entao segue comparada ao corpo da 251, o ultimo antes dela.
      // A 3994 (o item "Nao veio" fica com a cliente) so muda a conta das vendas COM item "Nao veio" numa devolucao: tambem nao muda
      // o numero sem devolucao (tests/banco/o-item-que-nao-veio-fica-com-a-cliente-no-ranking-de-lucro-viva.cjs, JSON inteiro igual).
      // A 3995 (o lucro do ranking casa com o Financeiro) tambem nao muda o numero sem devolucao nem estorno (tests/banco/o-lucro-do-ranking-casa-com-o-financeiro-viva.cjs, JSON inteiro igual).
      // A 1659 (o vale-troca nao e dinheiro no ranking) so muda o dinheiro devolvido da devolucao concluida por VALE: tambem nao muda o numero
      // sem devolucao (tests/banco/a-peca-de-produto-excluido-viva.cjs, JSON inteiro igual sem devolucao).
      // A 1662 (so o reembolso que saiu conta, e o frete de ida so quando foi devolvido) so muda o dinheiro devolvido da devolucao por
      // reembolso: tambem nao muda o numero sem devolucao (tests/banco/o-frete-de-ida-so-sai-do-lucro-viva.cjs, V4 com o JSON inteiro igual).
      // A 1678 só restringe as devoluções manuais que compensam o residual do MP;
      // a prova da 1678 confere que nenhuma outra linha do corpo muda.
      // A 1683 (a troca baixa a peca entregue) so soma a troca COM peca entregue: sem devolucao o numero nao muda (a peca entregue so
      // existe com devolucao concluida como troca; tests/banco/a-troca-baixa-a-peca-entregue-viva.cjs mede a troca antiga sem linha igual).
      const corpoDaRegraHistorica =
        "20261251000000_o_lucro_do_estoque_usa_o_preco_da_variante.sql";
      const funcao = (sql: string) => {
        const i = sql.indexOf(
          "CREATE OR REPLACE FUNCTION public.get_admin_analytics_v2(",
        );
        const fim = sql.indexOf("$$;", i);
        assert(i >= 0 && fim > i, "não achei a função inteira do analytics");
        return sql.slice(i, fim + 3);
      };
      const atual = funcao(
        (
          await Deno.readTextFile(`${MIGRATIONS_DIR}/${corpoDaRegraHistorica}`)
        ).replace(/\r/g, ""),
      )
        .replace(
          "    inv_revenue_without_cost numeric;\n    inv_products_without_cost bigint;\n    inv_products_with_cost bigint;\n",
          "",
        )
        .replace(
          "SUM(faturamento) FILTER (WHERE custo IS NOT NULL)",
          "SUM(preco_venda * estoque) FILTER (WHERE custo IS NOT NULL)",
        )
        .replace(
          ",\n        COALESCE(SUM(faturamento) FILTER (WHERE custo IS NULL), 0),\n        COUNT(*) FILTER (WHERE custo IS NULL AND estoque > 0),\n        COUNT(*) FILTER (WHERE custo IS NOT NULL AND estoque > 0)",
          "",
        )
        .replace(
          ", inv_revenue_without_cost, inv_products_without_cost, inv_products_with_cost",
          "",
        )
        .replace(
          ",\n            'revenueWithoutCost', inv_revenue_without_cost,\n            'productsWithoutCost', inv_products_without_cost,\n            'productsWithCost', inv_products_with_cost",
          "",
        )
        .replace("    inv_revenue_total numeric;\n", "")
        .replace(",\n        COALESCE(SUM(faturamento), 0)", "")
        .replace(
          ",\n            CASE\n                WHEN COALESCE(v.qtd_ativas, 0) > 0 THEN COALESCE(v.soma_venda, 0)\n                ELSE p.preco_venda * p.estoque\n            END AS faturamento",
          "",
        )
        .replace(
          ",\n                SUM(COALESCE(pv.price_override, p.preco_venda) * COALESCE(pv.stock_increment, 0)) FILTER (WHERE pv.active) AS soma_venda",
          "",
        )
        .replace("inv_value_total, inv_revenue_total", "inv_value_total")
        .replace(",\n            'totalRevenue', inv_revenue_total", "");
      const anterior = funcao(
        (
          await Deno.readTextFile(
            `${MIGRATIONS_DIR}/20261242000000_o_lucro_usa_o_custo_do_dia_da_venda.sql`,
          )
        ).replace(/\r/g, ""),
      );
      const comRateio = `oi.quantity * (oi.price - COALESCE(oic.custo, p.custo) - CASE
                    WHEN COALESCE(o.discount, 0) <= 0 THEN 0
                    ELSE oi.price * LEAST(1, GREATEST(0, COALESCE(o.discount, 0)) / NULLIF(
                        (SELECT SUM(desconto_item.quantity * desconto_item.price)
                           FROM public.marketplace_order_items desconto_item
                          WHERE desconto_item.order_id = o.id), 0))
                END)`;
      assertEquals(
        atual.split(comRateio).length - 1,
        2,
        "o rateio exato deve ocorrer no diário e no ranking",
      );
      const semRateio = atual.replaceAll(
        comRateio,
        "oi.quantity * (oi.price - COALESCE(oic.custo, p.custo))",
      );
      assertEquals(
        semRateio,
        anterior,
        "a 45 só pode diferir da função da 42 nas duas fórmulas de lucro; filtros, junções e janelas devem permanecer iguais",
      );
      const mig = normal(semRateio);
      // o grafico do lucro (daily_items) da migration: o mesmo JOIN, o mesmo filtro, a mesma conta
      const daily = mig
        .slice(
          mig.indexOf("daily_items AS ("),
          mig.indexOf("GROUP BY", mig.indexOf("daily_items AS (")),
        )
        .replaceAll("COALESCE(oic.custo, p.custo)", "p.custo");
      assertStringIncludes(daily, LUCRO_PAINEL);
      assertStringIncludes(
        daily,
        "JOIN public.produtos p ON oi.product_id = p.id",
      );
      assertStringIncludes(daily, `AND ${FILTRO_PAINEL}`);
      assert(
        !/deleted_at/.test(daily),
        "o grafico passou a filtrar produto apagado: a 44m tem de acompanhar",
      );
      // a 44m: o lucro do painel no bloco `item`, o filtro no bloco `painel`, sem filtro de produto apagado
      const item = bloco("item AS (", "), painel AS (");
      assertStringIncludes(
        item,
        `COALESCE(${LUCRO_PAINEL}, 0) AS lucro_painel`,
      );
      assertStringIncludes(
        item,
        "JOIN public.produtos p ON oi.product_id = p.id",
      );
      assert(!/deleted_at/.test(item));
      const painel = bloco("painel AS (", "), base AS (");
      assertStringIncludes(painel, `WHERE ${FILTRO_PAINEL}`);
      // o desconto concedido: teto no subtotal, como a create_marketplace_order_v24
      assertStringIncludes(
        painel,
        "LEAST(GREATEST(COALESCE(o.discount, 0), 0), GREATEST(o.subtotal, 0)) AS desconto_concedido",
      );
      const v24 = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261236000000_a_compra_que_da_zero_reais_nao_se_paga_pelo_app.sql`,
        ),
      );
      assertStringIncludes(
        v24,
        "IF v_discount_amount > v_calculated_subtotal THEN v_discount_amount := v_calculated_subtotal;",
      );
      // a contagem "no painel" da a_zero usa o mesmo filtro (sobre o payment_status de lista fechada)
      assertStringIncludes(
        normal(limpo),
        "p.status NOT IN ('cancelled', 'returned') AND p.pagto IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega')",
      );
    },
  );
  await t.step(
    "a medicao historica 44m preserva a regra da 20261399990000, distinta do CRM atual",
    async () => {
      assertEquals(
        await ultimaQueDefine("FUNCTION public.crm__vendas"),
        "20261412000000_o_crm_ignora_reembolso_integral.sql",
        "crm__vendas mudou: reavalie a diferenca da medicao historica 44m",
      );
      assertStringIncludes(sql, "REGRA DE CLIENTE HISTORICA");
      const mig = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261399990000_o_crm_nao_duplica_o_comprador_com_e_sem_55.sql`,
        ),
      );
      const base = bloco("base AS (", "), base_chave AS (");
      const venda =
        "WHERE o.payment_status IN ('pago', 'pago_apos_expirar', 'recebido_na_entrega') AND o.status NOT IN ('cancelled', 'returned') AND COALESCE(o.pagamento_recebido_em, o.paid_at) IS NOT NULL AND COALESCE(o.pagamento_recebido_em, o.paid_at) <=";
      assertStringIncludes(mig, `${venda} p_ate`);
      assertStringIncludes(base, `${venda} now()`);
      const wa =
        "NULLIF(regexp_replace(COALESCE(o.customer_data ->> 'whatsapp', ''), '\\D', '', 'g'), '')";
      assertStringIncludes(mig, `${wa} AS wa`);
      assertStringIncludes(base, `${wa} AS wa`);
      // a chave: a migration usa user_id, a 44m o apelido `conta` (o resto do texto e o mesmo)
      const chave =
        "COALESCE(b.user_id::text, w.user_id::text, CASE WHEN b.wa_chave IS NOT NULL THEN 'wa:' || b.wa_chave END)";
      assertStringIncludes(mig, chave);
      assertStringIncludes(
        normal(limpo),
        `${chave.replaceAll("user_id", "conta")} AS chave`,
      );
      // o numero SEM o 55 (12 ou 13 digitos comecando por 55): a mesma expressao nos dois textos
      const semOCinquentaECinco =
        "SELECT b.*, CASE WHEN length(b.wa) IN (12, 13) AND left(b.wa, 2) = '55' THEN substring(b.wa FROM 3) ELSE b.wa END AS wa_chave FROM base b";
      assertStringIncludes(mig, semOCinquentaECinco);
      assertStringIncludes(normal(limpo), semOCinquentaECinco);
      assertStringIncludes(
        mig,
        "LEFT JOIN wa_da_conta w ON w.wa_chave = b.wa_chave AND b.user_id IS NULL",
      );
      assertStringIncludes(
        normal(limpo),
        "LEFT JOIN wa_da_conta w ON w.wa_chave = b.wa_chave AND b.conta IS NULL",
      );
      assertStringIncludes(
        mig,
        "SELECT DISTINCT ON (b.wa_chave) b.wa_chave, b.user_id FROM base_chave b WHERE b.wa_chave IS NOT NULL AND b.user_id IS NOT NULL ORDER BY b.wa_chave, b.pago_em DESC",
      );
      assertStringIncludes(
        normal(limpo),
        "SELECT DISTINCT ON (b.wa_chave) b.wa_chave, b.conta FROM base_chave b WHERE b.wa_chave IS NOT NULL AND b.conta IS NOT NULL ORDER BY b.wa_chave, b.pago_em DESC",
      );
    },
  );
  await t.step(
    "a janela e a do grafico: dia de calendario de Sao Paulo, os ultimos N dias CONTANDO HOJE (slice(-30)/slice(-90)), nunca now() - intervalo",
    async () => {
      const DIA_DO_PEDIDO =
        "(o.created_at AT TIME ZONE 'America/Sao_Paulo')::date";
      const HOJE = "(now() AT TIME ZONE 'America/Sao_Paulo')::date";
      // o painel: serie de dias que termina HOJE, pedidos no balde do dia de Sao Paulo (daily_orders e daily_items)
      const mig = normal(
        await Deno.readTextFile(
          `${MIGRATIONS_DIR}/20261234000000_o_lucro_so_conta_produto_com_custo.sql`,
        ),
      );
      const historico = mig.slice(
        mig.indexOf("WITH days AS ("),
        mig.indexOf("ORDER BY d.day ASC"),
      );
      assertStringIncludes(historico, `${HOJE}, interval '1 day'`);
      assertEquals(historico.split(`${DIA_DO_PEDIDO} AS day`).length - 1, 2);
      assertStringIncludes(
        historico,
        "LEFT JOIN daily_items dit ON d.day = dit.day",
      );
      // o grafico mostra os ULTIMOS N dias da serie e o hook pede a serie inteira (Tudo)
      const grafico = await Deno.readTextFile(
        `${RAIZ}/src/components/admin/dashboard/OperationalPerformanceChart.tsx`,
      );
      // 30 dias: em Vendas, os 30 dias fechados (sem hoje); no modo de estoque, os 30 ultimos
      assertStringIncludes(grafico, 'if (timeframe === "30") {');
      assertStringIncludes(grafico, "? diasFechados");
      assertStringIncludes(grafico, ": revenueHistory.slice(-DIAS_DA_JANELA);");
      assertStringIncludes(
        grafico,
        'if (timeframe === "90") return revenueHistory.slice(-90);',
      );
      const hook = await Deno.readTextFile(`${RAIZ}/src/hooks/useAnalytics.ts`);
      assertStringIncludes(hook, "export const JANELA_TUDO_DIAS = 3650;");
      assertStringIncludes(hook, "{ p_limit_days: JANELA_TUDO_DIAS }");
      // a 44m: N dias contando hoje, no mesmo balde, e o "primeiro pedido" no balde da primeira compra
      const janelas = bloco("janelas AS (", "), ped AS (");
      assertStringIncludes(janelas, `ELSE ${HOJE} - (dias - 1) END AS desde`);
      assertStringIncludes(
        janelas,
        "('30 dias', 30, 1), ('90 dias', 90, 2), ('total', NULL::integer, 3)",
      );
      assertStringIncludes(
        bloco("ped AS (", "), item AS ("),
        `${DIA_DO_PEDIDO} AS dia`,
      );
      assertStringIncludes(
        bloco("painel AS (", "), base AS ("),
        `${DIA_DO_PEDIDO} AS dia`,
      );
      const cliente = bloco("cliente AS (", "), pagtos AS (");
      assertStringIncludes(
        cliente,
        "(min(c.pago_em) AT TIME ZONE 'America/Sao_Paulo')::date AS dia_da_primeira",
      );
      assertStringIncludes(
        cliente,
        "(array_agg(c.total ORDER BY c.pago_em, c.pedido))[1] AS total_da_primeira",
      );
      const r = normal(limpo.slice(limpo.indexOf("), r AS (")));
      assertEquals(
        r.split("(j.desde IS NULL OR p.dia >= j.desde)").length - 1,
        4,
      );
      assertEquals(
        r.split("(j.desde IS NULL OR pn.dia >= j.desde)").length - 1,
        1,
      );
      assertEquals(
        r.split("(j.desde IS NULL OR cl.dia_da_primeira >= j.desde)").length -
          1,
        1,
      );
      assert(
        !/now\(\)\s*-/.test(semTexto),
        "janela por tempo decorrido (now() - intervalo) voltou",
      );
      assert(
        !/\binterval\b/i.test(semTexto),
        "intervalo de tempo na 44m: a janela e por dia de calendario",
      );
    },
  );
  await t.step(
    "a lista de payment_status e a da CHECK (20261020000000), mais nulo e outro",
    async () => {
      const mig = await Deno.readTextFile(
        `${MIGRATIONS_DIR}/20261020000000_lojista_registra_pagamento_recebido.sql`,
      );
      const check = mig.slice(
        mig.indexOf("ADD CONSTRAINT marketplace_orders_payment_status_check"),
      );
      const daCheck = [
        ...check.slice(0, check.indexOf("])")).matchAll(/'([a-z_]+)'::text/g),
      ]
        .map((m) => m[1])
        .sort();
      assertEquals(daCheck.length, 7);
      const ped = bloco("ped AS (", "), item AS (");
      const m = ped.match(
        /WHEN o\.payment_status IN \(([^)]*)\) THEN o\.payment_status/,
      );
      assert(m, "nao achei a lista do payment_status no bloco ped");
      assertEquals(
        [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort(),
        daCheck,
      );
      const pagtos = bloco("pagtos AS (", "), canais AS (");
      assertEquals(
        [...pagtos.matchAll(/\('([a-z_]+)'\)/g)].map((x) => x[1]).sort(),
        [...daCheck, "nulo", "outro"].sort(),
      );
    },
  );
  await t.step(
    "nenhum dado pessoal: conta e WhatsApp so no bloco `base`; id de pedido e chave da cliente so dentro de count()",
    () => {
      const ini = semTexto.indexOf("base AS (");
      const fim = semTexto.indexOf("), wa_da_conta AS (");
      assert(ini > 0 && fim > ini);
      const foraDaBase = semTexto.slice(0, ini) + semTexto.slice(fim);
      assert(
        !/\b(email|customer_\w+|full_name|nome|cpf|phone|telefone|whatsapp|endereco\w*|address\w*|user_id|notes|observation|coupon_code|gateway_payment_id|idempotency_key)\b/i.test(
          foraDaBase,
        ),
        "a 44m toca coluna de pessoa ou texto livre fora do bloco base",
      );
      // dentro da base: so a conta e o WhatsApp (via customer_data ->> 'whatsapp'), nada mais de pessoa
      const base = semTexto.slice(ini, fim);
      assert(
        !/\b(email|customer_name|customer_phone|full_name|nome|cpf|phone|telefone)\b/i.test(
          base,
        ),
      );
      const blocoR = semTexto.slice(semTexto.indexOf("), r AS ("));
      assert(blocoR.length > 100, "nao achei o bloco final `r`");
      const semContagem = blocoR
        .replace(/count\((?:DISTINCT )?\w+\.(?:pedido|chave)\)/g, "count()")
        .replace(/\b\w+\.chave IS NULL\b/g, "");
      assert(
        !/\b\w+\.(?:pedido|chave|conta|wa|id|product_id|order_id)\b/.test(
          semContagem,
        ),
        "id de pedido, de conta ou chave da cliente aparece na saida fora de count()",
      );
    },
  );
});

// 117a/117b (02/11/2026) — a PROVA DE OBJETOS da 20261399000000 (as visitas da loja contam pelo porteiro: a tabela visitas_por_dia, a escrita
// contar_entrada e a leitura crm_visitas). A 117a e' a consulta do lote (DEPOIS do apply, so catalogo, 8 linhas, NENHUMA linha da tabela e' lida);
// a 117b e' a de ausencia (ANTES, 4 linhas). As duas sao de ROL FECHADO. Estes testes medem o texto dos .sql contra a migration DESTA arvore;
// a decisao de cada consulta num Postgres real fica com tests/banco/as-visitas-da-loja-viva.cjs (rpc-ci.yml).
const NOME_117A =
  "117a-conferir-as-visitas-da-loja-contam-pelo-porteiro-aplicado";
const NOME_117B = "117b-antes-as-visitas-da-loja-contam-pelo-porteiro-ausente";
const MIGRACAO_399 = `${MIGRATIONS_DIR}/20261399000000_as_visitas_da_loja_contam_pelo_porteiro.sql`;

Deno.test("117a/117b — o rol fechado (8 e 4 linhas) bate com os rotulos do SQL, cada consulta tem UM statement, e so le catalogo (nenhuma linha da tabela de visitas)", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { [NOME_117A]: rol117a, [NOME_117B]: rol117b } =
    ROL_FECHADO_POR_CONSULTA;
  assertEquals(rol117a?.length, 8);
  assertEquals(rol117b?.length, 4);
  for (const [nome, rol] of [
    [NOME_117A, rol117a],
    [NOME_117B, rol117b],
  ] as Array<[string, string[]]>) {
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    assertEquals(contarStatements(sql), 1, `${nome}: tem de ser UM statement`);
    // O veredito compara por nome: cada rotulo do rol esta no SQL, com o texto exato, e nenhum rotulo a mais.
    for (const item of rol) assertStringIncludes(sql, `'${item}'`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != rol`,
    );
    // So leitura, e de catalogo: nada de INSERT/UPDATE/DELETE/DDL e nenhuma referencia a LINHA da tabela de visitas.
    const codigo = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/.test(
        codigo,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?visitas_por_dia\b/i.test(codigo),
      `${nome}: nao le linha da tabela de visitas`,
    );
  }
});

Deno.test("117a — o md5 dos DOIS corpos e' o das funcoes que a migration 20261399000000 grava, uma vez cada", async () => {
  const { createHash } = await import("node:crypto");
  const mig = (await Deno.readTextFile(MIGRACAO_399)).replace(/\r/g, "");
  const a = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_117A}.sql`)
  ).replace(/\r/g, "");
  for (const funcao of ["contar_entrada", "crm_visitas"]) {
    const marca = `CREATE OR REPLACE FUNCTION public.${funcao}(`;
    const i = mig.indexOf(marca);
    assert(i >= 0, `${funcao} nao esta na migration`);
    const abre = mig.indexOf("AS $function$", i) + "AS $function$".length;
    const corpo = mig.slice(abre, mig.indexOf("$function$;", abre));
    const h = createHash("md5").update(corpo).digest("hex");
    assertEquals(
      a.split(`'${h}'`).length - 1,
      1,
      `${funcao}: md5 ${h} na 117a`,
    );
  }
});

Deno.test("117a/117b — registradas no menu do conferir-banco-da-loja, nos dois caminhos do rpc-ci e no portao de rol fechado da release", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = await Deno.readTextFile(
    `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
  );
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of [NOME_117A, NOME_117B]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nas duas listas de caminhos do rpc-ci`,
    );
  }
});

// 180a/180b (24/11/2026) — a PROVA DE OBJETOS da 20261440000000 (a loja guarda o cadastro fiscal, e so o dono altera: as tabelas fiscal_cadastro e
// fiscal_cadastro_log e a funcao fiscal_cadastro_salvar). A 180a e' a consulta do lote (DEPOIS do apply, so catalogo, 9 linhas, NENHUMA linha de
// fiscal_cadastro, fiscal_cadastro_log, dono_da_loja ou fin_lancamentos e' lida); a 180b e' a de ausencia (ANTES, 6 linhas: os objetos novos ausentes
// e a base que o pre-voo da migration exige; o fin_dre fica de fora: a funcao nao o le e a migration nao o confere). As duas sao de ROL FECHADO. Estes testes medem o texto dos .sql contra a migration DESTA arvore; a decisao
// de cada consulta num Postgres real fica com a prova viva (tests/banco/o-cadastro-fiscal-so-o-dono-altera-viva.cjs, rpc-ci.yml).
const NOME_180A = "180a-conferir-o-cadastro-fiscal-aplicado";
const NOME_180B = "180b-antes-o-cadastro-fiscal-ausente";
const MIGRACAO_1440 = `${MIGRATIONS_DIR}/20261440000000_a_loja_guarda_o_cadastro_fiscal.sql`;

Deno.test("180a/180b — o rol fechado (9 e 6 linhas) bate com os rotulos do SQL, cada consulta tem UM statement, e so le catalogo (nenhuma linha das tabelas fiscais, do dono ou de lancamentos)", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { [NOME_180A]: rol180a, [NOME_180B]: rol180b } =
    ROL_FECHADO_POR_CONSULTA;
  assertEquals(rol180a?.length, 9);
  assertEquals(rol180b?.length, 6);
  for (const [nome, rol] of [
    [NOME_180A, rol180a],
    [NOME_180B, rol180b],
  ] as Array<[string, string[]]>) {
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    assertEquals(contarStatements(sql), 1, `${nome}: tem de ser UM statement`);
    // O veredito compara por nome: cada rotulo do rol esta no SQL, com o texto exato, e nenhum rotulo a mais.
    for (const item of rol) assertStringIncludes(sql, `'${item}'`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != rol`,
    );
    // So leitura, e de catalogo: nada de INSERT/UPDATE/DELETE/DDL e nenhuma referencia a LINHA das tabelas de dado.
    const codigo = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/.test(
        codigo,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(fiscal_cadastro|fiscal_cadastro_log|dono_da_loja|fin_lancamentos|profiles)\b/i.test(
        codigo,
      ),
      `${nome}: nao le linha de tabela de dado`,
    );
    assert(!/\bauth\.users\b/i.test(codigo), `${nome}: nao le auth.users`);
  }
});

Deno.test("180a/180b — todo md5 das consultas e' o que a migration 20261440000000 grava ou exige, e o da funcao e' o do corpo desta arvore", async () => {
  const { createHash } = await import("node:crypto");
  const mig = (await Deno.readTextFile(MIGRACAO_1440)).replace(/\r/g, "");
  const a = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_180A}.sql`)
  ).replace(/\r/g, "");
  const b = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_180B}.sql`)
  ).replace(/\r/g, "");
  // O corpo de fiscal_cadastro_salvar: o md5 da 180a e' o do texto entre os dollar-quotes que esta arvore grava, uma vez.
  const marca = "CREATE OR REPLACE FUNCTION public.fiscal_cadastro_salvar(";
  const i = mig.indexOf(marca);
  assert(i >= 0, "fiscal_cadastro_salvar nao esta na migration");
  const abre = mig.indexOf("AS $function$", i) + "AS $function$".length;
  const corpo = mig.slice(abre, mig.indexOf("$function$;", abre));
  const h = createHash("md5").update(corpo).digest("hex");
  assertEquals(a.split(`'${h}'`).length - 1, 1, `md5 ${h} na 180a`);
  // Nenhum md5 solto: cada um que as consultas citam esta na migration (pre-voo ou pos-voo), entao nenhuma das tres evolui sozinha.
  for (const [nome, sql] of [
    [NOME_180A, a],
    [NOME_180B, b],
  ]) {
    const hashes = [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
    assert(hashes.length > 0, `${nome}: sem md5`);
    for (const x of hashes)
      assert(mig.includes(`'${x}'`), `${nome}: md5 ${x} nao esta na migration`);
  }
});

Deno.test("180a/180b — as guardas que decidem 'sim' estao no texto da 180a (RLS ligada, escrita direta fechada ate por coluna, EXECUTE so do authenticated, politica so do admin atual) e a 180b nao exige o fin_dre", async () => {
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_180A}.sql`);
  const b = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_180B}.sql`);
  for (const pedaco of [
    "t.relrowsecurity AND NOT t.relforcerowsecurity",
    "(SELECT count(*) FROM pg_policy p WHERE p.polrelid = t.oid) = 1",
    "p.polcmd = 'r' AND p.polpermissive AND p.polwithcheck IS NULL",
    "= '( SELECT rls_admin_atual() AS rls_admin_atual)'",
    "NOT has_table_privilege('authenticated', t.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')",
    "NOT has_table_privilege('service_role', t.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')",
    "NOT has_any_column_privilege('authenticated', t.oid, 'INSERT, UPDATE, REFERENCES')",
    "NOT has_any_column_privilege('service_role', t.oid, 'INSERT, UPDATE, REFERENCES')",
    "NOT has_any_column_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')",
    "AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')",
    "AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')",
    "AND has_function_privilege('authenticated', p.oid, 'EXECUTE')",
    "f.proconfig = ARRAY['search_path=public']::text[]",
    "f.prosecdef",
  ])
    assertStringIncludes(a, pedaco, `180a sem a guarda: ${pedaco}`);
  // A migration nao le nem confere o fin_dre: exigir a assinatura dele aqui travaria a publicacao quando uma sucessora legitima o trocasse.
  assert(!/fin_dre/.test(b.replace(/--.*$/gm, "")), "180b exige o fin_dre");
});

Deno.test("180a/180b — registradas no menu do conferir-banco-da-loja, nos dois caminhos do rpc-ci e no portao de rol fechado da release", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = await Deno.readTextFile(
    `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
  );
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of [NOME_180A, NOME_180B]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nas duas listas de caminhos do rpc-ci`,
    );
  }
});

// 181a/181b (25/11/2026) — a PROVA DE OBJETOS da 20261450000000 (a loja guarda os fornecedores, e so o admin da loja mexe: a tabela
// public.fornecedores e a funcao do gatilho que carimba as datas). A 181a e' a consulta do lote (DEPOIS do apply, so catalogo, 9 linhas, NENHUMA
// linha de fornecedores e' lida); a 181b e' a de ausencia (ANTES, 5 linhas: os objetos novos ausentes e a base que o pre-voo da migration exige:
// a porta rls_admin_atual() e o gen_random_uuid()). As duas sao de ROL FECHADO. Estes testes medem o texto dos .sql contra a migration DESTA
// arvore; a decisao de cada consulta num Postgres real fica com a prova viva (tests/banco/os-fornecedores-so-o-admin-da-loja-viva.cjs, rpc-ci.yml).
const NOME_181A = "181a-conferir-os-fornecedores-aplicado";
const NOME_181B = "181b-antes-os-fornecedores-ausentes";
const MIGRACAO_1450 = `${MIGRATIONS_DIR}/20261450000000_a_loja_guarda_os_fornecedores.sql`;

Deno.test("181a/181b — o rol fechado (9 e 5 linhas) bate com os rotulos do SQL, cada consulta tem UM statement, e so le catalogo (nenhuma linha de fornecedores)", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { [NOME_181A]: rol181a, [NOME_181B]: rol181b } =
    ROL_FECHADO_POR_CONSULTA;
  assertEquals(rol181a?.length, 9);
  assertEquals(rol181b?.length, 5);
  for (const [nome, rol] of [
    [NOME_181A, rol181a],
    [NOME_181B, rol181b],
  ] as Array<[string, string[]]>) {
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    assertEquals(contarStatements(sql), 1, `${nome}: tem de ser UM statement`);
    for (const item of rol) assertStringIncludes(sql, `'${item}'`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != rol`,
    );
    const codigo = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/.test(
        codigo,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(fornecedores|profiles|fin_lancamentos)\b/i.test(
        codigo,
      ),
      `${nome}: nao le linha de tabela de dado`,
    );
    assert(!/\bauth\.users\b/i.test(codigo), `${nome}: nao le auth.users`);
  }
});

Deno.test("181a/181b — todo md5 das consultas e' o que a migration 20261450000000 grava ou exige, e o da funcao e' o do corpo desta arvore", async () => {
  const { createHash } = await import("node:crypto");
  const mig = (await Deno.readTextFile(MIGRACAO_1450)).replace(/\r/g, "");
  const a = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_181A}.sql`)
  ).replace(/\r/g, "");
  const b = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_181B}.sql`)
  ).replace(/\r/g, "");
  // O corpo de fornecedores_carimba_atualizado_em: o md5 da 181a e' o do texto entre os dollar-quotes que esta arvore grava, uma vez.
  const marca =
    "CREATE OR REPLACE FUNCTION public.fornecedores_carimba_atualizado_em(";
  const i = mig.indexOf(marca);
  assert(i >= 0, "fornecedores_carimba_atualizado_em nao esta na migration");
  const abre = mig.indexOf("AS $$", i) + "AS $$".length;
  const corpo = mig.slice(abre, mig.indexOf("$$;", abre));
  const h = createHash("md5").update(corpo).digest("hex");
  assertEquals(a.split(`'${h}'`).length - 1, 1, `md5 ${h} na 181a`);
  assertEquals(
    mig.split(`'${h}'`).length - 1 >= 2,
    true,
    "pre-voo e pos-voo da migration citam o mesmo md5",
  );
  for (const [nome, sql] of [
    [NOME_181A, a],
    [NOME_181B, b],
  ]) {
    const hashes = [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
    assert(hashes.length > 0, `${nome}: sem md5`);
    for (const x of hashes)
      assert(mig.includes(`'${x}'`), `${nome}: md5 ${x} nao esta na migration`);
  }
});

Deno.test("181a/181b — as guardas que decidem 'sim' estao no texto da 181a (RLS ligada sem FORCE, quatro politicas so do admin atual, privilegios so do authenticated, nada para anon/PUBLIC/service_role, gatilho, funcao sem SECURITY DEFINER e sem EXECUTE)", async () => {
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_181A}.sql`);
  for (const pedaco of [
    "t.relrowsecurity AND NOT t.relforcerowsecurity",
    "(SELECT count(*) FROM pg_policy p WHERE p.polrelid = t.oid) = 4",
    "'( SELECT rls_admin_atual() AS rls_admin_atual)'",
    "NOT has_table_privilege('authenticated', t.oid, 'TRUNCATE, REFERENCES, TRIGGER')",
    "NOT has_table_privilege('service_role', t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')",
    "NOT has_any_column_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')",
    "NOT has_any_column_privilege('service_role', t.oid, 'SELECT, INSERT, UPDATE, REFERENCES')",
    "a.grantee = 0",
    "NOT f.prosecdef",
    "f.proconfig = ARRAY['search_path=public']::text[]",
    "NOT has_function_privilege('authenticated', f.oid, 'EXECUTE')",
    "'fornecedores_carimba_atualizado_em:23:O:fornecedores_carimba_atualizado_em'",
  ])
    assertStringIncludes(a, pedaco, `181a sem a guarda: ${pedaco}`);
});

Deno.test("181a/181b — registradas no menu do conferir-banco-da-loja, nos dois caminhos do rpc-ci e no portao de rol fechado da release", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = await Deno.readTextFile(
    `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
  );
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of [NOME_181A, NOME_181B]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nas duas listas de caminhos do rpc-ci`,
    );
  }
  assertStringIncludes(
    rpc,
    "node tests/banco/rodar-isolado.cjs tests/banco/os-fornecedores-so-o-admin-da-loja-viva.cjs",
  );
});

// 182a/182b (26/11/2026) — a PROVA DE OBJETOS da 20261460000000 (a loja tem estado de vida: as colunas estado, estado_desde e estado_sha em
// public.frota_lojas, a resolver_loja com o filtro do estado e a resolver_loja_com_estado nova). A 182a e' a consulta do lote (DEPOIS do apply,
// so catalogo, 8 linhas, NENHUMA linha da caderneta e' lida); a 182b e' a de ausencia (ANTES, 6 linhas: os objetos novos ausentes e a base que o
// pre-voo da migration exige). As duas sao de ROL FECHADO. Estes testes medem o texto dos .sql contra a migration DESTA arvore; a decisao de
// cada consulta num Postgres real fica com a prova viva (tests/banco/a-loja-tem-estado-de-vida-viva.cjs, rpc-ci.yml).
const NOME_182A = "182a-conferir-o-estado-de-vida-da-loja-aplicado";
const NOME_182B = "182b-antes-o-estado-de-vida-da-loja-ausente";
const MIGRACAO_1460 = `${MIGRATIONS_DIR}/20261460000000_a_loja_tem_estado_de_vida.sql`;

Deno.test("182a/182b — o rol fechado (8 e 6 linhas) bate com os rotulos do SQL, cada consulta tem UM statement, e so le catalogo (nenhuma linha da caderneta)", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { [NOME_182A]: rol182a, [NOME_182B]: rol182b } =
    ROL_FECHADO_POR_CONSULTA;
  assertEquals(rol182a?.length, 8);
  assertEquals(rol182b?.length, 6);
  for (const [nome, rol] of [
    [NOME_182A, rol182a],
    [NOME_182B, rol182b],
  ] as Array<[string, string[]]>) {
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    assertEquals(contarStatements(sql), 1, `${nome}: tem de ser UM statement`);
    for (const item of rol) assertStringIncludes(sql, `'${item}'`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != rol`,
    );
    const codigo = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/.test(
        codigo,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(frota_lojas|frota_segredo)\b/i.test(codigo),
      `${nome}: nao le linha da caderneta`,
    );
    assert(
      !/\bresolver_loja(_com_estado)?\s*\(/.test(codigo),
      `${nome}: nao chama a porta da caderneta`,
    );
  }
});

Deno.test("182a/182b — todo md5 das consultas e' o que a migration 20261460000000 grava ou exige, e os das duas funcoes sao os dos corpos desta arvore", async () => {
  const { createHash } = await import("node:crypto");
  const mig = (await Deno.readTextFile(MIGRACAO_1460)).replace(/\r/g, "");
  const a = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_182A}.sql`)
  ).replace(/\r/g, "");
  const b = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_182B}.sql`)
  ).replace(/\r/g, "");
  const corpoDe = (sql: string, nome: string) => {
    const i = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nome}(`);
    assert(i >= 0, `${nome} nao esta no arquivo`);
    const abre = sql.indexOf("AS $$", i) + "AS $$".length;
    return sql.slice(abre, sql.indexOf("$$;", abre));
  };
  for (const nome of [
    "public.resolver_loja",
    "public.resolver_loja_com_estado",
  ]) {
    const h = createHash("md5").update(corpoDe(mig, nome)).digest("hex");
    assertEquals(
      a.split(`'${h}'`).length - 1,
      1,
      `md5 ${h} de ${nome} na 182a`,
    );
    assert(
      mig.split(`'${h}'`).length - 1 >= 2,
      `pre-voo e pos-voo da migration citam o md5 de ${nome}`,
    );
  }
  // A 182b exige o corpo da 20261141 (o vigente antes): o md5 e' o do arquivo da caderneta.
  const caderneta = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261141000000_caderneta_da_frota.sql`,
    )
  ).replace(/\r/g, "");
  const h1141 = createHash("md5")
    .update(corpoDe(caderneta, "public.resolver_loja"))
    .digest("hex");
  assertEquals(b.split(`'${h1141}'`).length - 1, 1, "md5 da 20261141 na 182b");
  // A 182a aceita tambem a SUCESSORA das duas portas, a 20261490000000 (so a conferencia da chave muda): o md5 de cada corpo dela
  // aparece uma vez na 182a, e a 182b (antes) nunca o cita.
  const sucessora = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261490000000_a_caderneta_confere_a_chave_sem_bcrypt_por_chamada.sql`,
    )
  ).replace(/\r/g, "");
  const hSucessora = [
    "public.resolver_loja",
    "public.resolver_loja_com_estado",
  ].map((nome) =>
    createHash("md5").update(corpoDe(sucessora, nome)).digest("hex"),
  );
  for (const h of hSucessora) {
    assertEquals(
      a.split(`'${h}'`).length - 1,
      1,
      `md5 ${h} da sucessora na 182a`,
    );
    assert(!b.includes(h), `182b cita a sucessora ${h}`);
  }
  for (const [nome, sql] of [
    [NOME_182A, a],
    [NOME_182B, b],
  ]) {
    const hashes = [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
    assert(hashes.length > 0, `${nome}: sem md5`);
    for (const x of hashes)
      assert(
        mig.includes(`'${x}'`) ||
          (nome === NOME_182A && hSucessora.includes(x)),
        `${nome}: md5 ${x} nao esta na migration nem e' da sucessora`,
      );
  }
});

Deno.test("182a/182b — as guardas que decidem 'sim' estao no texto (EXECUTE so do anon nas duas funcoes, search_path vazio, os retornos de 6 e de 7 colunas, CHECK dos tres estados, caderneta fechada)", async () => {
  const a = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_182A}.sql`);
  for (const pedaco of [
    "AND has_function_privilege('anon', p.oid, 'EXECUTE')",
    "AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')",
    "AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE') AS so_anon",
    "a.grantee = 0 AND a.privilege_type = 'EXECUTE'",
    "f.proconfig = ARRAY['search_path=\"\"']::text[]",
    "'TABLE(id text, nome text, dominio_publico text, project_ref text, supabase_url text, publishable_key text)'",
    "'TABLE(id text, nome text, dominio_publico text, project_ref text, supabase_url text, publishable_key text, estado text)'",
    "'CHECK ((estado = ANY (ARRAY[''ativa''::text, ''adormecida''::text, ''encerrada''::text])))'",
    "NOT has_table_privilege('anon', t.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')",
    "NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = t.oid)",
  ])
    assertStringIncludes(a, pedaco, `182a sem a guarda: ${pedaco}`);
});

Deno.test("182a/182b — registradas no menu do conferir-banco-da-loja, nos dois caminhos do rpc-ci e no portao de rol fechado da release", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = await Deno.readTextFile(
    `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
  );
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of [NOME_182A, NOME_182B]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nas duas listas de caminhos do rpc-ci`,
    );
  }
  assertStringIncludes(
    rpc,
    "node tests/banco/rodar-isolado.cjs tests/banco/a-loja-tem-estado-de-vida-viva.cjs",
  );
});

// ---------------------------------------------------------------------------
// O `if` do job `ledger` fica FECHADO para loja assinante nova (lacuna 4 do
// plano da org central, 26/11/2026). Ele grava o REGISTRO de migrations antigas
// que só a IKCOUS e a Savy pularam (92-202, 60-66) e as faixas 72..83 de
// loja/sandbox; o próprio comentário do workflow diz "qualquer outro nome (loja
// assinante nova): NENHUMA (o job nem roda)". Abrir o `if` para outras lojas
// seria um defeito. O teste AVALIA a expressão como o GitHub avalia (não procura
// texto), para todo valor do menu `gravar_ledger`, todo `confirmar` e os dois
// booleanos, com nomes de loja nova inclusive os parecidos com os de hoje.
// ---------------------------------------------------------------------------

/* eslint-disable security/detect-object-injection -- o avaliador indexa a expressão do workflow versionado por posição numérica e os inputs por chave conferida com Object.hasOwn; nada vem de fora do teste. */
/**
 * Avaliador do SUBCONJUNTO de expressões do GitHub Actions que o `if` usa:
 * `( ) ! && || == !=`, `'texto'` (com `''` escapado), `inputs.<nome>`. Segue a
 * documentação de expressões: precedência `!` > comparação > `&&` > `||`;
 * `&&`/`||` devolvem o operando; falsos são false, 0, "" e null; texto se
 * compara SEM diferenciar maiúsculas. Qualquer coisa fora disso LANÇA (forma
 * nova do `if` = teste a revisar, nunca "falso" por engano).
 */
function avaliarExpressaoDoGitHub(
  expressao: string,
  inputs: Record<string, string | boolean>,
): boolean {
  const m = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/.exec(expressao.trim());
  if (!m) throw new Error(`não é uma expressão de workflow: ${expressao}`);
  const fonte = m[1];
  const fichas: { t: string; v?: unknown }[] = [];
  let i = 0;
  while (i < fonte.length) {
    const c = fonte[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const dois = fonte.slice(i, i + 2);
    if (["&&", "||", "==", "!="].includes(dois)) {
      fichas.push({ t: dois });
      i += 2;
      continue;
    }
    if (c === "(" || c === ")" || c === "!") {
      fichas.push({ t: c });
      i++;
      continue;
    }
    if (c === "'") {
      let s = "";
      i++;
      for (;;) {
        if (i >= fonte.length) throw new Error("texto sem fechar aspas");
        if (fonte[i] === "'") {
          if (fonte[i + 1] === "'") {
            s += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += fonte[i++];
      }
      fichas.push({ t: "texto", v: s });
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(fonte.slice(i));
    if (!id) throw new Error(`caractere fora do subconjunto: ${c}`);
    const nome = id[0];
    i += nome.length;
    if (nome === "true" || nome === "false")
      fichas.push({ t: "valor", v: nome === "true" });
    else if (nome.startsWith("inputs.")) {
      const chave = nome.slice("inputs.".length);
      if (!Object.hasOwn(inputs, chave))
        throw new Error(`input não previsto no teste: ${chave}`);
      fichas.push({ t: "valor", v: inputs[chave] });
    } else throw new Error(`identificador fora do subconjunto: ${nome}`);
  }
  let p = 0;
  const olhar = () => fichas[p]?.t;
  const verdadeiro = (v: unknown) =>
    !(v === false || v === 0 || v === "" || v === null || v === undefined);
  const igual = (a: unknown, b: unknown) => {
    if (typeof a !== typeof b)
      throw new Error(`comparação entre tipos diferentes: ${a} e ${b}`);
    return typeof a === "string"
      ? a.toLowerCase() === (b as string).toLowerCase()
      : a === b;
  };
  function primario(): unknown {
    const f = fichas[p];
    if (!f) throw new Error("expressão terminou cedo");
    if (f.t === "(") {
      p++;
      const v = ou();
      if (olhar() !== ")") throw new Error(`esperava ) na ficha ${p}`);
      p++;
      return v;
    }
    if (f.t === "texto" || f.t === "valor") {
      p++;
      return f.v;
    }
    throw new Error(`ficha inesperada: ${f.t}`);
  }
  function unario(): unknown {
    if (olhar() === "!") {
      p++;
      return !verdadeiro(unario());
    }
    return primario();
  }
  function comparacao(): unknown {
    const a = unario();
    const op = olhar();
    if (op === "==" || op === "!=") {
      p++;
      const b = unario();
      return op === "==" ? igual(a, b) : !igual(a, b);
    }
    return a;
  }
  function conjuncao(): unknown {
    let v = comparacao();
    while (olhar() === "&&") {
      p++;
      const d = comparacao();
      v = verdadeiro(v) ? d : v;
    }
    return v;
  }
  function ou(): unknown {
    let v = conjuncao();
    while (olhar() === "||") {
      p++;
      const d = conjuncao();
      v = verdadeiro(v) ? v : d;
    }
    return v;
  }
  const resultado = ou();
  if (p !== fichas.length) throw new Error(`sobrou expressão na ficha ${p}`);
  return verdadeiro(resultado);
}
/* eslint-enable security/detect-object-injection */

Deno.test("A21 — o job do ledger NUNCA roda numa loja assinante nova: todo gravar_ledger do menu (e fora dele), todo confirmar, os dois booleanos", async () => {
  const { parse } = await import(
    "https://deno.land/std@0.177.0/encoding/yaml.ts"
  );
  const doc = parse(await Deno.readTextFile(WORKFLOW));
  const expressao = doc.jobs.ledger.if;
  assertEquals(typeof expressao, "string", "o job ledger perdeu o `if`");
  const disparo = (doc.on ?? doc[true]).workflow_dispatch.inputs;
  const doMenu = disparo.gravar_ledger.options.map(String);
  assert(doMenu.includes("92-202") && doMenu.includes("60-66"));
  const faixas = [...doMenu, "", "NAO", "92-202 ", "qualquer", "72..83"];
  const confirmacoes = ["GRAVAR", "gravar", "", "nao"];
  const rodaria = (
    projeto: string,
    faixa: string,
    confirmar: string,
    original = false,
    publicado = false,
  ) =>
    avaliarExpressaoDoGitHub(expressao, {
      projeto,
      gravar_ledger: faixa,
      confirmar,
      ikcous_original: original,
      ikcous_publicado: publicado,
    });

  // CONTROLE: o avaliador não é "sempre falso" — as lojas de hoje gravam o que
  // o comentário do workflow diz que gravam, e só com GRAVAR.
  assertEquals(rodaria("ikcous-publicada", "92-202", "GRAVAR"), true);
  assertEquals(rodaria("ikcous-publicada", "60-66", "GRAVAR"), true);
  assertEquals(rodaria("savy", "92-202", "GRAVAR"), true);
  assertEquals(rodaria("savy", "60-66", "GRAVAR"), false);
  assertEquals(rodaria("loja", "72-74", "GRAVAR"), true);
  assertEquals(rodaria("sandbox", "83", "GRAVAR"), true);
  assertEquals(rodaria("loja", "92-202", "GRAVAR"), false);
  assertEquals(rodaria("savy", "92-202", "nao"), false);
  assertEquals(rodaria("savy", "92-202", "GRAVAR", true), false);
  assertEquals(rodaria("ikcous-publicada", "nao", "GRAVAR"), false);

  // Loja nova: nomes inventados, inclusive os que COMEÇAM ou TERMINAM como os
  // de hoje (uma guarda por prefixo ou `contains` passaria neles).
  const lojasNovas = [
    "loja-teste-xyz",
    "loja-da-maria",
    "savy2",
    "savy-filial",
    "ikcous-publicada-2",
    "nova-ikcous-publicada",
    "loja2",
    "sandbox-b",
    "lo",
    `loja-${"x".repeat(35)}`,
  ];
  let combinacoes = 0;
  for (const projeto of lojasNovas)
    for (const faixa of faixas)
      for (const confirmar of confirmacoes)
        for (const original of [false, true])
          for (const publicado of [false, true]) {
            combinacoes++;
            assertEquals(
              rodaria(projeto, faixa, confirmar, original, publicado),
              false,
              `ledger rodaria em ${projeto} (gravar_ledger=${faixa}, confirmar=${confirmar}, ikcous_original=${original}, ikcous_publicado=${publicado})`,
            );
          }
  assertEquals(
    combinacoes,
    lojasNovas.length * faixas.length * confirmacoes.length * 4,
  );
});

// 194a/194b (26/11/2026) — a prova de objetos da migration 20261570000000 (o endereco antigo encaminha para o novo). A 194a (DEPOIS, 6
// linhas) prova a tabela nova fechada com a forma exata, o gatilho e as duas portas pelo md5; a 194b (ANTES, 5 linhas) prova que nada disso
// existe e a base do pre-voo (a 20261490 aplicada; a chave e o CHECK de frota_lojas). As duas leem so o catalogo. A decisao real (as duas
// EXECUTADAS no catalogo vivo, com defeitos plantados) fica com tests/banco/o-endereco-antigo-encaminha-viva.cjs.
const NOME_194A = "194a-conferir-o-endereco-antigo-encaminha-aplicado";
const NOME_194B = "194b-antes-o-endereco-antigo-encaminha-ausente";
const MIGRACAO_1570 = `${MIGRATIONS_DIR}/20261570000000_o_endereco_antigo_encaminha_para_o_novo.sql`;

Deno.test("194a/194b — o rol fechado (6 e 5 linhas) bate com os rotulos do SQL, cada consulta tem UM statement, e so le catalogo (nenhuma linha da caderneta)", async () => {
  const { contarStatements, ROL_FECHADO_POR_CONSULTA } = require(SCRIPT);
  const { [NOME_194A]: rolA, [NOME_194B]: rolB } = ROL_FECHADO_POR_CONSULTA;
  assertEquals(rolA?.length, 6);
  assertEquals(rolB?.length, 5);
  for (const [nome, rol] of [
    [NOME_194A, rolA],
    [NOME_194B, rolB],
  ] as Array<[string, string[]]>) {
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${nome}.sql`);
    assertEquals(contarStatements(sql), 1, `${nome}: tem de ser UM statement`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos,
      [...rol],
      `${nome}: rotulos do SQL != rol (na ordem)`,
    );
    const codigo = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(/^\s*WITH\b/i.test(codigo), `${nome}: comeca por WITH`);
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/.test(
        codigo,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(frota_lojas|frota_segredo|frota_enderecos_que_encaminham)\b/i.test(
        codigo,
      ),
      `${nome}: nao le linha da caderneta`,
    );
    assert(
      !/\b(resolver_loja(_com_estado)?|resolver_encaminhamento|frota_trocar_dominio)\s*\(/.test(
        codigo,
      ),
      `${nome}: nao chama porta nenhuma`,
    );
  }
});

Deno.test("194a/194b — os md5 da 194a sao os dos tres corpos da 20261570000000 desta arvore, e a 194b exige os corpos da 20261490000000", async () => {
  const { createHash } = await import("node:crypto");
  const md5 = (s: string) => createHash("md5").update(s).digest("hex");
  const corpoDe = (sql: string, nome: string) => {
    const i = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nome}(`);
    assert(i >= 0, `${nome} nao esta no arquivo`);
    const abre = sql.indexOf("AS $$", i) + "AS $$".length;
    return sql.slice(abre, sql.indexOf("$$;", abre));
  };
  const mig = (await Deno.readTextFile(MIGRACAO_1570)).replace(/\r/g, "");
  const a = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_194A}.sql`)
  ).replace(/\r/g, "");
  const b = (
    await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_194B}.sql`)
  ).replace(/\r/g, "");
  const novos = [
    "public.frota_enderecos_que_encaminham_nao_e_principal",
    "public.resolver_encaminhamento",
    "public.frota_trocar_dominio",
  ].map((nome) => md5(corpoDe(mig, nome)));
  for (const h of novos) {
    assertEquals(a.split(`'${h}'`).length - 1, 1, `md5 ${h} na 194a`);
    assert(
      mig.split(`'${h}'`).length - 1 >= 2,
      `pre-voo e pos-voo da migration citam o md5 ${h}`,
    );
    assert(!b.includes(h), `194b cita o corpo novo ${h}`);
  }
  const m1490 = (
    await Deno.readTextFile(
      `${MIGRATIONS_DIR}/20261490000000_a_caderneta_confere_a_chave_sem_bcrypt_por_chamada.sql`,
    )
  ).replace(/\r/g, "");
  for (const nome of [
    "public.resolver_loja",
    "public.resolver_loja_com_estado",
  ]) {
    const h = md5(corpoDe(m1490, nome));
    assertEquals(
      b.split(`'${h}'`).length - 1,
      1,
      `194b exige o corpo da 20261490 de ${nome}`,
    );
  }
  for (const [nome, sql, aceitos] of [
    [NOME_194A, a, novos],
    [
      NOME_194B,
      b,
      ["public.resolver_loja", "public.resolver_loja_com_estado"].map((n) =>
        md5(corpoDe(m1490, n)),
      ),
    ],
  ] as Array<[string, string, string[]]>) {
    for (const [, x] of sql.matchAll(/'([0-9a-f]{32})'/g))
      assert(aceitos.includes(x), `${nome}: md5 ${x} desconhecido`);
  }
});

Deno.test("194a/194b — registradas no menu do conferir-banco-da-loja, nos dois caminhos do rpc-ci e no portao de rol fechado da release; o lote da 20261570 cita a 194b como prova de ausencia", async () => {
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const { listarConsultas } = require(SCRIPT);
  const menu = (
    await Deno.readTextFile(
      `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
    )
  ).replace(/\r/g, "");
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  for (const nome of [NOME_194A, NOME_194B]) {
    assert(listarConsultas().includes(nome), `falta a consulta ${nome}`);
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nas duas listas de caminhos do rpc-ci`,
    );
  }
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes("20261570000000"),
  );
  assertEquals(lotes.length, 1, "um lote so para a 20261570");
  const [lote] = lotes;
  assertEquals(lote.versoes, ["20261570000000"]);
  assertEquals(lote.consulta, NOME_194A);
  assertEquals(lote.ausenciaConfirmadaPor, NOME_194B);
  assert(
    !("backfillLedger" in lote) &&
      !("nuncaAplicar" in lote) &&
      !("soNosRefs" in lote),
    "apply normal",
  );
  for (const pedaco of [
    "aditiva pela carta branca",
    "IKCOUS_FROTA_URL",
    "194b antes e 194a depois",
    "depois da 20261490000000",
  ])
    assertStringIncludes(lote._comentario, pedaco);
  // Anexado no fim: os lotes anteriores nao sao reordenados. Depois dele, so os lotes das SUCESSORAS conhecidas, na ordem.
  const SUCESSORAS_DA_1570 = [
    // 20261590000000: a loja guarda o dia da pausa do teste.
    "195a-conferir-a-loja-guarda-o-dia-da-pausa-do-teste-aplicado",
    // 20261600000000: a loja pausa o pedido novo.
    "196a-conferir-a-loja-pausa-o-pedido-novo-aplicado",
    // 20261610000000: o catalogo e a configuracao chegam ao vivo em toda loja.
    "197a-conferir-o-catalogo-chega-ao-vivo-aplicado",
    // 20261620000000: a soma das categorias fecha com o faturamento no centavo.
    "198a-conferir-a-soma-das-categorias-fecha-no-centavo-aplicado",
    // 20261630000000: a loja ja suspensa tambem pausa.
    "199a-conferir-a-loja-ja-suspensa-tambem-pausa-aplicado",
    // 20261640000000: a devolucao com a mesma chave nao paga duas vezes.
    "200a-conferir-a-devolucao-com-a-mesma-chave-nao-paga-duas-vezes-aplicado",
    // 20261641000000: uma avaliacao por cliente e produto, e a media do painel so das publicadas.
    "201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado",
    // 20261642000000: a peca que volta sem tamanho espera a lojista.
    "202a-conferir-a-peca-que-volta-sem-tamanho-aplicado",
    // 20261643000000: as listas dos ajustes nao somem entre aparelhos.
    "203a-conferir-as-listas-dos-ajustes-nao-somem-entre-aparelhos-aplicado",
    // 20261645000000: o aviso do vale-troca diz que a loja combina.
    "205a-conferir-o-aviso-do-vale-troca-diz-que-a-loja-combina-aplicado",
    // 20261650000000: a categoria so com produto excluido pode sair.
    "206a-conferir-a-categoria-so-com-produto-excluido-pode-sair-aplicado",
    // 20261651000000: a ordem dos banners muda numa trava so.
    "207a-conferir-a-ordem-dos-banners-numa-trava-so-aplicado",
    // 20261652000000: a loja nova confirma a entrega e o pagamento.
    "208a-conferir-a-loja-nova-confirma-entrega-e-pagamento-aplicado",
    // 20261653000000: a peca da variacao desligada espera a lojista.
    "209a-conferir-a-peca-da-variacao-desligada-espera-a-lojista-aplicado",
    // 20261654000000: o caixa pertence ao dia em que abriu.
    "210a-conferir-o-caixa-pertence-ao-dia-em-que-abriu-aplicado",
    // 20261655000000: a loja nova so vende o que confirmou.
    "211a-conferir-a-loja-nova-so-vende-o-que-confirmou-aplicado",
    // 20261656000000: a visitante deixa o e-mail depois da compra.
    "212a-conferir-a-visitante-deixa-o-email-aplicado",
    // 20261657000000: o produto todo desligado nao volta a venda.
    "213a-conferir-o-produto-todo-desligado-nao-volta-a-venda-aplicado",
    // 20261658000000: o frete de ida so volta com reembolso.
    "214a-conferir-o-frete-de-ida-so-volta-com-reembolso-aplicado",
    // 20261659000000: a peca de produto excluido fica fora do estoque e o vale nao e dinheiro no ranking.
    "215a-conferir-a-peca-de-produto-excluido-fica-fora-e-o-vale-nao-e-dinheiro-aplicado",
    // 20261660000000: o caixa de ontem aberto nao some do saldo.
    "216a-conferir-o-caixa-de-ontem-aberto-nao-some-do-saldo-aplicado",
    // 20261661000000: a loja que saiu pausa o pedido novo.
    "217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado",
    // 20261662000000: o lucro do ranking so desconta o reembolso que saiu, e o frete de ida so quando foi devolvido.
    "218a-conferir-o-frete-de-ida-so-sai-do-lucro-quando-foi-devolvido-aplicado",
    // 20261663000000: a despesa nao entra no caixa fechado.
    "219a-conferir-a-despesa-nao-entra-no-caixa-fechado-aplicado",
    // 20261665000000: o reenvio não invalida o código que já chegou.
    "221a-conferir-o-codigo-do-pedido-vale-nos-dois-celulares-aplicado",
    "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado",
    "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado",
    "226a-conferir-cada-pedido-tem-um-codigo-por-dia-garantido-aplicado",
    "227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado",
    // 20261675000000: a devolução por fora guarda a origem.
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
    // 20261688000000: o Início desconta o que pode já ter saído (a 241; a 1687/240 não entra neste trem).
    "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado",
    // 20261689000000: a devolução em duas partes fecha o pedido (a 242).
    "242a-conferir-a-devolucao-em-duas-partes-fecha-o-pedido-aplicado",
    // 20261690000000 e 20261691000000: o lucro tira o pedido cancelado (243) e a taxa de devolucao ignora o cancelamento (244); a 1689 e do LOTE-782.
    "243a-conferir-o-lucro-tira-o-dinheiro-do-pedido-cancelado-aplicado",
    "244a-conferir-a-taxa-de-devolucao-nao-conta-o-cancelado-antes-do-envio-aplicado",
    // 20261692000000: os avisos da cliente não afirmam o que não se sabe (a 245).
    "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado",
    // 20261693000000: o aviso em massa nao conta a equipe da loja (a 246; entra no trem-259 junto com as 242 a 245).
    "246a-conferir-o-aviso-em-massa-nao-conta-a-equipe-aplicado",
    // 20261694000000: o banco diz o seu nivel (a 247; funcao nova so de leitura, lote Q da valvula de nivel).
    "247a-conferir-o-banco-diz-o-seu-nivel-aplicado",
    // 20261695000000: a saude da loja conta os aparelhos do aviso de pedido novo (a 248; saude_da_loja redefinida, so leitura).
    "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado",
    // 20261696000000: o pedido sem item e recusado (a 249; v23 e v24 ganham UMA guarda, sem objeto novo).
    "249a-conferir-o-pedido-sem-item-e-recusado-aplicado",
    // 20261698000000: a devolucao inteira devolve o que foi pago (a 250; solicitar_devolucao fecha o centavo do cupom do pedido inteiro).
    "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado",
    // 20261700000000: o comprovante aguenta o dia forte (a 251; o teto da loja sobe de 40 para 150 e mora numa funcao so).
    "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado",
    // 20261701000000: o dinheiro sem registro fica anotado (a 252; tabela fechada e porta so do service_role, objetos novos).
    "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado",
    // 20261703000000: o pedido de conta sem aceite vence em 7 dias (a 256; a varredura e a reconferencia ganham o prazo da conta).
    "256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado",
    // 20261704000000: a conta com 3 pedidos pelo app sem pagar espera 24 h (a 257; gatilho BEFORE INSERT em marketplace_orders).
    "257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado",
    // 20261705000000: a gestao le ha quantos dias o pedido de privacidade espera (a 254; funcao NOVA com a chave da loja; saude_da_loja nao muda).
    "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado",
    // 20261706000000: analise por categoria filtra pedidos antes de ler itens (a 258; preserva a invariante no centavo).
    "258a-conferir-analise-por-categoria-filtra-pedidos-antes-aplicado",
    // 20261707000000: indices aditivos puros para banco grande (a 260; Grupo 1 escala 300).
    "260a-conferir-indices-banco-grande-aplicado",
    // 20261708000000: indices aditivos puros para banco grande — Fase 2 (a 261; T48-04 + apoio a 1682).
    "261a-conferir-indices-banco-grande-fase2-aplicado",
    // 20261709000000: encapsula auth.uid() em (SELECT auth.uid()) em order_refunds_cliente_le (a 262; T48-01).
    "262a-conferir-order-refunds-rls-initplan-aplicado",
    // 20261710000000: hardening e otimizacao das 4 RPCs paginadas e metricas do painel (a 263; T48-02/T48-03/T48-04).
    "263a-conferir-rpcs-paginadas-painel-escala-aplicado",
    "220a-conferir-desistencia-por-contato",
    // 20261712000000: os numeros do CRM e do painel fecham com a lista (a 264; crm__pedidos_nao_pagos, painel, categoria e crm_visao).
    "264a-conferir-os-numeros-do-crm-e-do-painel-fecham-com-a-lista-aplicado",
    // 20261713000000: desfazer o recebimento recusa dinheiro de caixa fechado (a 265).
    "265a-conferir-desfazer-recebimento-de-caixa-fechado-aplicado",
    // 20261714000000: a desistencia sem conta continua visivel no painel (a 266).
    "266a-conferir-a-desistencia-continua-visivel-aplicado",
    // 20261715000000 e 20261716000000: a devolucao aguenta nao ter dono (a 267) e a loja registra a devolucao (a 268).
    "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado",
    "268a-conferir-a-loja-registra-a-devolucao-aplicado",
    // 20261717000000: o aviso do pagamento fora do prazo diz que a loja devolve (a 269).
    "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado",
    // 20261718000000: a loja desfaz o registro de devolucao (a 270).
    "270a-conferir-a-loja-desfaz-o-registro-de-devolucao-aplicado",
  ];
  assertEquals(
    canais.provasDeObjetos
      .slice(-(SUCESSORAS_DA_1570.length + 1))
      .map((p) => p.consulta),
    [NOME_194A, ...SUCESSORAS_DA_1570],
    "o lote da 20261570 e' o ultimo antes dos das sucessoras",
  );
  assertEquals(
    canais.provasDeObjetos.at(-(SUCESSORAS_DA_1570.length + 2)).consulta,
    "193a-conferir-o-infinito-nao-entra-no-banco-aplicado",
    "anexado logo depois do lote da 20261560",
  );
});

// 196m (26/11/2026) — MEDICAO de quem cria pedido, ANTES da migration 20261600000000 (a loja pausa o pedido novo por um gatilho
// BEFORE INSERT em marketplace_orders). Rol ABERTO (sem coluna ok, nunca portao): a pessoa que le decide se para (funcao que
// insere pedido fora do mapa, outro gatilho de INSERT, loja com manutencao=true hoje). So catalogo e dado da LOJA: nunca linha de
// pedido, de cliente nem a chave da assinatura.
const NOME_196M = "196m-medir-quem-cria-pedido";

Deno.test("196m-medir-quem-cria-pedido — no menu e nos dois caminhos do rpc-ci, UM SELECT so leitura de rol aberto, so catalogo e dado da loja, sem chave nem pedido, e nunca portao", async () => {
  const { contarStatements, listarConsultas, ROL_FECHADO_POR_CONSULTA } =
    require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  assert(
    listarConsultas().includes(NOME_196M),
    `falta a consulta ${NOME_196M}`,
  );
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_196M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const estrutura = semLiterais(sql);
  const yaml = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  assertStringIncludes(yaml, `          - ${NOME_196M}\n`);
  assertEquals(
    rpc.split(`"scripts/publicacao/consultas/${NOME_196M}.sql"`).length - 1,
    2,
    "nas duas listas de caminhos do rpc-ci",
  );
  assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
  assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
  assert(
    !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
      estrutura,
    ),
    "palavra de escrita fora de comentario/literal",
  );
  assert(
    !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
      estrutura,
    ),
    "SQL dinamico (ou leitura de arquivo)",
  );
  assert(!/\bAS\s+ok\b/i.test(estrutura), "rol aberto: sem coluna ok");
  assertEquals(
    Object.entries(ROL_FECHADO_POR_CONSULTA).find(
      ([n]) => n === NOME_196M,
    )?.[1],
    undefined,
  );
  assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_196M), "medicao nao e portao");
  // Dado lido: so as 3 tabelas da LOJA (configuracao e cartao da assinatura); nada de pedido, item, cliente ou auth.
  assertEquals(
    [
      ...new Set(
        [...estrutura.matchAll(/\b(?:FROM|JOIN)\s+public\.(\w+)/gi)].map(
          (m) => m[1],
        ),
      ),
    ].sort(),
    ["assinatura_da_loja", "assinatura_da_loja_chave", "store_config"],
  );
  assert(!/\bauth\./i.test(estrutura), "le auth");
  assert(!/chave_hash/i.test(limpo), "toca o hash da chave da assinatura");
  // Da chave so a contagem; do cartao so status e datas; do store_config so manutencao.
  assertStringIncludes(limpo, "FROM public.assinatura_da_loja_chave)");
  assertStringIncludes(limpo, "to_jsonb(s) ->> 'manutencao'");
  for (const campo of [...limpo.matchAll(/c\.j (?:->>|\?) '(\w+)'/g)].map(
    (m) => m[1],
  ))
    assert(
      [
        "status",
        "teste_ate",
        "proxima_cobranca_em",
        "pausa_em",
        "atualizado_em",
      ].includes(campo),
      `le do cartao o campo ${campo}`,
    );
  // O que a decisao de parar precisa: quem INSERE em marketplace_orders, os gatilhos dela e as premissas do pre-voo.
  assertStringIncludes(
    limpo,
    String.raw`'insert\s+into\s+(public\.)?marketplace_orders\M'`,
  );
  assertStringIncludes(
    limpo,
    "g.tgrelid = to_regclass('public.marketplace_orders') AND NOT g.tgisinternal",
  );
  for (const premissa of [
    "'marketplace_orders', 'canal'",
    "'marketplace_orders', 'idempotency_key'",
    "'store_config', 'manutencao'",
    "'assinatura_da_loja', 'pausa_em'",
    "'public.is_admin_atual()'",
    "'pausa_de_vendas'",
  ])
    assertStringIncludes(limpo, premissa);
  assert(
    /ORDER BY ordem, objeto COLLATE "C";\s*$/.test(limpo),
    "ordem deterministica (collation C)",
  );
});

// 259m (02/12/2026) — MEDICAO, so leitura, das devolucoes por fora sem origem gravada + aviso/estorno do Mercado Pago
// (decisao do socio/dono ao fechar #2134 e concluir #2187: contar registros antigos sem origem + aviso MP na Savy e na
// IKCOUS). Rol ABERTO (sem coluna ok, nunca portao): so contagens agregadas, nenhum id, nome, email, cpf ou valor.
const NOME_259M = "259m-medir-devolucoes-por-fora-sem-origem-com-aviso-mp";

Deno.test("259m-medir-devolucoes-por-fora-sem-origem-com-aviso-mp — no menu, UM SELECT so leitura de rol aberto, so contagens agregadas sem PII nem valor, e nunca portao", async () => {
  const { contarStatements, listarConsultas, ROL_FECHADO_POR_CONSULTA } =
    require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  assert(
    listarConsultas().includes(NOME_259M),
    `falta a consulta ${NOME_259M}`,
  );
  const yaml = await Deno.readTextFile(WORKFLOW);
  assertStringIncludes(yaml, `          - ${NOME_259M}\n`);
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_259M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const estrutura = semLiterais(sql);

  assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
  assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
  assert(
    !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
      estrutura,
    ),
    "palavra de escrita fora de comentario/literal",
  );
  assert(
    !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
      estrutura,
    ),
    "SQL dinamico (ou leitura de arquivo)",
  );
  assert(!/\bAS\s+ok\b/i.test(estrutura), "rol aberto: sem coluna ok");
  assertEquals(
    Object.entries(ROL_FECHADO_POR_CONSULTA).find(
      ([n]) => n === NOME_259M,
    )?.[1],
    undefined,
  );
  assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_259M), "medicao nao e portao");

  // Tabelas lidas: apenas as 4 tabelas de devolucao/estorno/pedido (e catalogo pg_*).
  assertEquals(
    [
      ...new Set(
        [...estrutura.matchAll(/\b(?:FROM|JOIN)\s+public\.(\w+)/gi)].map(
          (m) => m[1],
        ),
      ),
    ].sort(),
    [
      "devolucao_conferencia_mp",
      "devolucoes",
      "marketplace_orders",
      "order_refunds",
    ],
  );
  assert(!/\bauth\./i.test(estrutura), "nao le auth");

  // Zero PII, zero texto livre e zero valor monetario em reais no resultado.
  assert(
    !/\b(email|customer_\w+|full_name|nome|cpf|phone|telefone|whatsapp|endereco\w*|address\w*|user_id|motivo|ultimo_erro|protocolo|observacao\w*|mensagem\w*|codigo_rastreio|fotos|gateway_payment_id|total|amount|valor_reembolso|valor_estornado)\b/i.test(
      estrutura,
    ),
    "toca coluna de pessoa, texto livre ou valor monetario",
  );
  assert(!/\bd\.detalhe\b/i.test(estrutura), "le texto livre da devolucao");
  assert(
    !/\bSELECT\s+\*/i.test(estrutura) && !/\bSELECT\s+\w+\.\*/i.test(estrutura),
    "proibido SELECT *",
  );

  // Guarda no bloco final `r`: nenhum identificador individual sai no log.
  const blocoR = estrutura.slice(
    estrutura.indexOf("r (ordem, tipo, objeto, detalhe) AS ("),
  );
  assert(blocoR.length > 100, "nao achei o bloco final r");
  const semCountEstrela = blocoR.replace(/count\(\*\)/gi, "count()");
  assert(
    !/\b(?:id|order_id|refund_id|devolucao_id|mp_refund_id|\w+_id)\b/i.test(
      semCountEstrela,
    ),
    "identificador individual aparece no bloco final r",
  );
  assert(
    !/\*/.test(semCountEstrela),
    "coringa (* ou x.*) no bloco final r devolveria linhas inteiras",
  );
  assert(
    !/\b(?:string_agg|array_agg|json\w*|jsonb\w*|to_json\w*|row_to_json|xmlagg)\s*\(/i.test(
      semCountEstrela,
    ),
    "agregador que junta valores individuais em lista no bloco final r",
  );

  // Cobre visibilidade (RLS), schema da 20261675 e os recortes de devolucao por fora + aviso MP + estorno manual.
  assertStringIncludes(limpo, "row_security_active('public.devolucoes')");
  assertStringIncludes(
    limpo,
    "row_security_active('public.devolucao_conferencia_mp')",
  );
  assertStringIncludes(limpo, "row_security_active('public.order_refunds')");
  assertStringIncludes(
    limpo,
    "row_security_active('public.marketplace_orders')",
  );
  assertStringIncludes(limpo, "origem_saida");
  assertStringIncludes(limpo, "estorno_manual_origem_saida");
  assertStringIncludes(limpo, "devolucao_conferencia_mp");
  assertStringIncludes(limpo, "reembolso_manual");
  assertStringIncludes(limpo, "'mp_nao_conferido'");
  assertStringIncludes(limpo, "'possivel_pagamento_em_dobro'");
  for (const tipo of [
    "controle",
    "devolucoes_por_fora",
    "conferencia_mp",
    "estornos_manuais_pedido",
  ]) {
    assertStringIncludes(limpo, `'${tipo}'`, `falta o tipo ${tipo}`);
  }
  assert(
    /SELECT\s+tipo,\s+objeto,\s+detalhe\s+FROM r\s+ORDER BY ordem, objeto COLLATE "C";\s*$/.test(
      limpo,
    ),
    "saida deterministica tipo/objeto/detalhe com collation C",
  );
});

// 256m (02/12/2026) — MEDICAO do pedido de conta sem aceite, ANTES da migration 20261703000000 (o de conta vence em 7 dias). Rol ABERTO (sem
// coluna ok, nunca portao): quem le decide pela REGRA DE PARADA escrita no cabecalho da ficha. Le SO pedido e historico de status, e devolve
// UMA linha de contagens, datas (sem hora) e percentis: nunca id, nome, e-mail, telefone, nota nem valor. Os numeros certos sao provados no
// banco (tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs, secao "medicao").
const NOME_256M = "256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias";

Deno.test("256m — no menu e nos dois caminhos do rpc-ci, UM SELECT so leitura de rol aberto, so pedido e historico, so agregados, sem dado pessoal, e nunca portao", async () => {
  const { contarStatements, listarConsultas, ROL_FECHADO_POR_CONSULTA } =
    require(SCRIPT);
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  assert(
    listarConsultas().includes(NOME_256M),
    `falta a consulta ${NOME_256M}`,
  );
  const sql = await Deno.readTextFile(`${CONSULTAS_DIR}/${NOME_256M}.sql`);
  const limpo = sqlSemComentarios(sql);
  const estrutura = semLiterais(sql);
  const yaml = await Deno.readTextFile(WORKFLOW);
  const rpc = await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`);
  assertStringIncludes(yaml, `          - ${NOME_256M}\n`);
  assertEquals(
    rpc.split(`"scripts/publicacao/consultas/${NOME_256M}.sql"`).length - 1,
    2,
    "nas duas listas de caminhos do rpc-ci",
  );
  assertEquals(contarStatements(sql), 1, "exatamente 1 statement");
  assert(/^\s*WITH\b/i.test(limpo), "comeca por WITH");
  assert(
    !/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|BEGIN|COMMIT|INTO|LOCK)\b/i.test(
      estrutura,
    ),
    "palavra de escrita fora de comentario/literal",
  );
  assert(
    !/\b(EXECUTE|query_to_xml\w*|dblink\w*|format|pg_read_file|lo_import)\b/i.test(
      estrutura,
    ),
    "SQL dinamico (ou leitura de arquivo)",
  );
  assert(!/\bAS\s+ok\b/i.test(estrutura), "rol aberto: sem coluna ok");
  assertEquals(
    Object.entries(ROL_FECHADO_POR_CONSULTA).find(
      ([n]) => n === NOME_256M,
    )?.[1],
    undefined,
  );
  assert(!CONSULTAS_DE_ROL_FECHADO.has(NOME_256M), "medicao nao e portao");
  // Dado lido: so os pedidos e o historico de status deles; nada de item, cliente, cupom, auth nem perfil.
  assertEquals(
    [
      ...new Set(
        [...estrutura.matchAll(/\b(?:FROM|JOIN)\s+public\.(\w+)/gi)].map(
          (m) => m[1],
        ),
      ),
    ].sort(),
    ["marketplace_order_history", "marketplace_orders"],
  );
  assert(!/\bauth\./i.test(estrutura), "le auth");
  // Nenhuma coluna de dado pessoal ou de identificacao e' lida; do pedido so as colunas da regra.
  assert(
    !/\b(customer_name|customer_data|customer_email|customer_phone|email|phone|whatsapp|telefone|notes|shipping_address|cpf|cep)\b/i.test(
      limpo,
    ),
    "a ficha toca dado pessoal",
  );
  const colunasDoPedido = [
    ...new Set([...limpo.matchAll(/\bo\.(\w+)/g)].map((m) => m[1])),
  ].sort();
  assertEquals(colunasDoPedido, [
    "created_at",
    "gateway_payment_id",
    "id", // so dentro do vinculo com o historico (h.order_id = o.id); nunca na saida
    "payment_method",
    "payment_status",
    "status",
    "user_id", // so IS NOT NULL: nunca o valor
  ]);
  assert(
    /FROM public\.marketplace_orders o\s+WHERE o\.user_id IS NOT NULL AND o\.payment_method IS DISTINCT FROM 'online'/.test(
      limpo,
    ),
    "o filtro da conta mudou (user_id preenchido, nao online)",
  );
  // A SAIDA e' uma linha so, e o SELECT final so projeta as duas colunas de RLS mais os dois blocos de agregados (p.* e a.*).
  const final = limpo.slice(limpo.lastIndexOf("SELECT row_security_active"));
  assert(/FROM p CROSS JOIN a;\s*$/.test(final), "a linha final nao e p x a");
  assertEquals(
    [...final.matchAll(/AS (\w+)/g)].map((m) => m[1]),
    ["rls_visivel_pedidos", "rls_visivel_historico"],
  );
  // Todo agregado dos blocos p e a e' contagem, data (::date) ou percentil/maximo em dias arredondado: nada de string_agg, array_agg ou jsonb.
  assert(
    !/\b(string_agg|array_agg|json_agg|jsonb_agg|to_jsonb|row_to_json)\b/i.test(
      limpo,
    ),
    "agregado que carrega valor de linha",
  );
  // A regra de PARADA esta escrita na ficha, na coluna que a prova viva confere.
  assertStringIncludes(sql, "REGRA DE PARADA");
  assertStringIncludes(sql, "`entregues_apos_mais_de_7_dias_em_novo`");
  assertStringIncludes(sql, "MAIOR QUE ZERO na Savy");
  // O corte da regra e' o mesmo da migration (2026-12-03 18:00 UTC).
  assertStringIncludes(limpo, "timestamptz '2026-12-03 18:00:00+00'");
});

Deno.test("buscarBackups envia AbortSignal de timeout e redirect error", async () => {
  const { buscarBackups } = require(SCRIPT);
  const fetchOriginal = globalThis.fetch;
  const chamadas: Array<{ url: string; opts: RequestInit }> = [];
  // @ts-ignore -- stub de rede
  globalThis.fetch = (url: string, opts: RequestInit = {}) => {
    chamadas.push({ url, opts });
    return Promise.resolve({
      ok: true,
      status: 200,
      text: () =>
        Promise.resolve(
          JSON.stringify({
            region: "sa-east-1",
            pitr_enabled: false,
            backups: [],
          }),
        ),
    });
  };
  try {
    const json = await buscarBackups({
      ref: "gnjsrucsmjkajijrakzr",
      token: "tk-teste",
    });
    assertEquals(json.region, "sa-east-1");
    assertEquals(chamadas.length, 1);
    assertEquals(
      chamadas[0].url,
      "https://api.supabase.com/v1/projects/gnjsrucsmjkajijrakzr/database/backups",
    );
    assertEquals(chamadas[0].opts.redirect, "error");
    assert(
      chamadas[0].opts.signal instanceof AbortSignal,
      "buscarBackups precisa enviar AbortSignal.timeout",
    );
    assertEquals(
      (chamadas[0].opts.headers as Record<string, string>).Authorization,
      "Bearer tk-teste",
    );
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});

Deno.test("chamarManagementApi: parse estrutural — array com colunas error/message em 200 passa; objeto de topo com espaço após dois-pontos rejeita", async () => {
  const { chamarManagementApi } = require(SCRIPT);
  const fetchOriginal = globalThis.fetch;
  try {
    // (1) HTTP 200 com array JSON contendo colunas "error" e "message" NÃO é erro
    for (const corpoValido of [
      '[{"error": false, "message": "ok"}]',
      '[{"error":false,"message":"ok"}]',
      "[]",
      '"error"',
      "null",
    ]) {
      // @ts-ignore -- stub de rede
      globalThis.fetch = () =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(corpoValido),
        });
      const res = await chamarManagementApi("/v1/projects/x/database/query", {
        token: "tk-teste",
        corpo: { query: "select 1" },
      });
      assertEquals(res, corpoValido, `não devia rejeitar ${corpoValido}`);
    }

    // (2) HTTP 200/201 com objeto JSON de erro no topo (inclusive com espaço após ':') REJEITA
    for (const corpoErro of [
      '{"message": "timeout"}',
      '{"message":"x"}',
      '{"error": "db down"}',
      '{"error":"x"}',
      '{"error": null}',
    ]) {
      // @ts-ignore -- stub de rede
      globalThis.fetch = () =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(corpoErro),
        });
      await assertRejects(
        () =>
          chamarManagementApi("/v1/projects/x/database/query", {
            token: "tk-teste",
            corpo: { query: "select 1" },
          }),
        Error,
        undefined,
        `devia rejeitar ${corpoErro}`,
      );
    }
  } finally {
    globalThis.fetch = fetchOriginal;
  }
});
