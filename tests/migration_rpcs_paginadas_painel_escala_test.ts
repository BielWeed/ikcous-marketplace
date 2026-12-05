// @ts-nocheck
/* eslint-disable security/detect-object-injection -- Todas as chaves indexadas sao constantes literais fechadas deste teste. */
// RPCS PAGINADAS E METRICAS DO PAINEL (Escala 300 Banco Fase 3 — T48-02, T48-03, T48-04, 03/12/2026):
// prova offline da migration 20261710000000_rpcs_paginadas_painel_escala.sql, do rollback-manual,
// das consultas 263a/263b (rol fechado de 13 linhas), da compatibilidade com todas as consultas
// historicas (8e, 9a, 25a, 86a, 92a, 123a, 125a, 140a, 148a, 166a, 201a), da prova viva no rpc-ci
// e do registro no portao.
import { createHash } from "node:crypto";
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
const { VERIFICACOES } = require("../scripts/db-apply.cjs");
const {
  contarStatements,
  listarConsultas,
  ROL_FECHADO_POR_CONSULTA,
  veredictoDaConsulta,
} = require("../scripts/publicacao/conferir-banco.cjs");
const {
  conferirLista,
  SUCESSORAS_DA_99,
} = require("./banco/sucessoras-da-99.cjs");
const {
  RPCS_PAGINADAS_PAINEL,
} = require("./banco/rpcs-paginadas-painel-escala-posterior.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const VERSAO = "20261710000000";
const NOME = `${VERSAO}_rpcs_paginadas_painel_escala.sql`;
const ROLLBACK_NOME = `rollback-manual-${NOME}`;
const A263 = "263a-conferir-rpcs-paginadas-painel-escala-aplicado";
const B263 = "263b-antes-rpcs-paginadas-painel-escala-base-vigente";
const PROVA_VIVA = "tests/banco/rpcs-paginadas-painel-escala-viva.cjs";
const POSTERIOR = "tests/banco/rpcs-paginadas-painel-escala-posterior.cjs";

const lerBruto = (rel) => Deno.readTextFileSync(`${RAIZ}/${rel}`);
const ler = (rel) => lerBruto(rel).replace(/\r/g, "");
const md5 = (texto) =>
  createHash("md5").update(texto.replace(/\r/g, ""), "utf8").digest("hex");

const FUNCOES = [
  {
    nome: "get_admin_orders_paged",
    assinatura:
      "public.get_admin_orders_paged(text,text,text,text,integer,integer,text,text)",
    origemAnterior:
      "supabase/migrations/20261410000000_a_lista_do_painel_e_o_rastreio_levam_o_nome_antigo_da_opcao.sql",
    searchPath: "SET search_path TO 'public', 'extensions'",
    hashAntes: "bfef98c2eeeaf9014d92d3e4cd97764d",
    hashDepois: "fd18e1ac8141196bebf8caffb2c68a38",
  },
  {
    nome: "get_admin_questions_paged",
    assinatura: "public.get_admin_questions_paged(text,text,integer,integer)",
    origemAnterior:
      "supabase/migrations/20261381000000_ex_admin_perde_o_acesso_na_hora_no_resto_do_painel.sql",
    searchPath: "SET search_path TO 'public', 'extensions'",
    hashAntes: "b81c0e320713adacfb5bf60ff1a8f100",
    hashDepois: "ff294685f31d3cf44f91d44263a5e979",
  },
  {
    nome: "get_admin_reviews_paged",
    assinatura:
      "public.get_admin_reviews_paged(text,text,integer,integer,text)",
    origemAnterior:
      "supabase/migrations/20261641000000_uma_avaliacao_por_cliente_e_a_media_do_painel_so_das_publicadas.sql",
    searchPath: "SET search_path TO 'public', 'extensions'",
    hashAntes: "21ba271d66edd776cab2443d32800db7",
    hashDepois: "16d2dc9ca78a2cade31931cc1bd383dc",
  },
  {
    nome: "get_reviews_metrics",
    assinatura: "public.get_reviews_metrics(text,integer)",
    origemAnterior:
      "supabase/migrations/20261641000000_uma_avaliacao_por_cliente_e_a_media_do_painel_so_das_publicadas.sql",
    searchPath: "SET search_path TO 'public'",
    hashAntes: "971268999fce410628356d65b99fbca5",
    hashDepois: "51d4b6decc4fd3e9d420525c0086a1ee",
  },
];

function extrairFuncao(sql, nome) {
  const marcador = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  const inicio = sql.indexOf(marcador);
  assert(inicio >= 0, `CREATE OR REPLACE FUNCTION public.${nome} ausente`);
  const asMatch = /\nAS (\$[a-z_]*\$)\n/g;
  asMatch.lastIndex = inicio;
  const m = asMatch.exec(sql);
  assert(m, `delimitador AS $...$ ausente em ${nome}`);
  const delim = m[1];
  const corpoInicio = m.index + m[0].length;
  const corpoFim = sql.indexOf(`\n${delim};`, corpoInicio);
  assert(corpoFim > corpoInicio, `fechamento ${delim}; ausente em ${nome}`);
  const cabecalho = sql.slice(inicio, m.index).trim();
  const corpo = `\n${sql.slice(corpoInicio, corpoFim)}\n`;
  return { cabecalho, corpo, delim };
}

Deno.test("1710: arquivos existem em LF puro (sem CR) no caminho canonico do repositorio", () => {
  for (const rel of [
    `supabase/migrations/${NOME}`,
    `supabase/migrations/${ROLLBACK_NOME}`,
    `scripts/publicacao/consultas/${A263}.sql`,
    `scripts/publicacao/consultas/${B263}.sql`,
    PROVA_VIVA,
    POSTERIOR,
  ]) {
    const bruto = lerBruto(rel);
    assert(bruto.length > 0, `${rel} vazio`);
    assert(!bruto.includes("\r"), `${rel} contem CRLF (CR_COUNT > 0)`);
  }
});

Deno.test("1710: avaliarFase0 aprova o par migration + rollback e recusa mutantes com BEGIN/COMMIT de topo", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const ok = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(ok.recusado, false, `motivos: ${(ok.motivos || []).join("; ")}`);

  const mutMig = avaliarFase0({
    sqlMigration: `BEGIN;\n${migration}\nCOMMIT;\n`,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(mutMig.recusado, true, "Fase 0 deve recusar BEGIN/COMMIT");

  const mutRb = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: `BEGIN;\n${rollback}\nCOMMIT;\n`,
    temRollback: true,
  });
  assertEquals(mutRb.recusado, true, "Fase 0 deve recusar BEGIN/COMMIT no rb");
});

Deno.test("1710: sem BEGIN/COMMIT de topo; lock_timeout 5s e statement_timeout 30s antes do pre-voo; NOTIFY no fim", () => {
  for (const [rotulo, rel, pre, pos] of [
    [
      "migration",
      `supabase/migrations/${NOME}`,
      `DO $preflight_${VERSAO}$`,
      `DO $posvoo_${VERSAO}$`,
    ],
    [
      "rollback",
      `supabase/migrations/${ROLLBACK_NOME}`,
      `DO $preflight_rb_${VERSAO}$`,
      `DO $posvoo_rb_${VERSAO}$`,
    ],
  ]) {
    const sql = ler(rel);
    assertEquals(
      detectarTransacaoExplicita(removerRuido(sql)).achados,
      [],
      `${rotulo}: controle de transacao de nivel superior proibido`,
    );
    const iLock = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    const iStmt = sql.indexOf("SET LOCAL statement_timeout = '30s';");
    const iPre = sql.indexOf(pre);
    const iPos = sql.indexOf(pos);
    const iNotify = sql.indexOf("NOTIFY pgrst, 'reload schema';");
    assert(iLock > 0 && iStmt > 0 && iPre > 0 && iPos > 0 && iNotify > 0);
    assert(iLock < iPre && iStmt < iPre && iPre < iPos && iPos < iNotify);
  }
});

Deno.test("1710: escopo estrito (4 CREATE OR REPLACE FUNCTION, sem DROP/GRANT/REVOKE/DDL de tabela/DML) e protecoes T48-02/03/04", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const codigo = removerRuido(migration);

  assertEquals(
    codigo.split("CREATE OR REPLACE FUNCTION").length - 1,
    4,
    "migration deve redefinir exatamente as 4 RPCs",
  );
  assert(
    !/\b(DROP\s+FUNCTION|DROP\s+TABLE|DROP\s+INDEX|DROP\s+POLICY|CREATE\s+TABLE|CREATE\s+INDEX|CREATE\s+POLICY|ALTER\s+TABLE|ALTER\s+POLICY|INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|GRANT\s+|REVOKE\s+|CASCADE)\b/i.test(
      codigo,
    ),
    "migration nao pode fazer DROP, DML, ACL nem DDL de tabela/indice/policy",
  );

  // Regras duras do parecer cetico 57e09041:
  assert(
    !/COUNT\s*\(\s*\*\s*\)\s*OVER\s*\(/i.test(codigo),
    "PROIBIDO COUNT(*) OVER() (zeraria total_count em pagina vazia)",
  );
  assert(
    !/array_agg\s*\(\s*id\s*\)/i.test(codigo),
    "PROIBIDO array_agg(id) sem LIMIT em get_reviews_metrics",
  );

  const orders = extrairFuncao(migration, "get_admin_orders_paged");
  assertStringIncludes(
    orders.corpo,
    "v_page := GREATEST(COALESCE(p_page, 0), 0);",
  );
  assertStringIncludes(
    orders.corpo,
    "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 100);",
  );
  assertStringIncludes(
    orders.corpo,
    "v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);",
  );
  assertStringIncludes(orders.corpo, "IF v_clean_search = '' THEN");
  assertStringIncludes(orders.corpo, "WITH filtrados AS MATERIALIZED (");
  assertStringIncludes(orders.corpo, "ORDER BY o.created_at DESC, o.id");
  assertStringIncludes(
    orders.corpo,
    "'variacao_nome_na_compra', oi.variacao_nome_na_compra,",
  );
  assertStringIncludes(
    orders.corpo,
    "'variacao_valor_na_compra', oi.variacao_valor_na_compra,",
  );
  // Ancora literal da 125a:
  const corte55 =
    "IF length(v_search_digitos) IN (12, 13) AND left(v_search_digitos, 2) = '55' THEN";
  assertEquals(
    orders.corpo.split(corte55).length - 1,
    1,
    "125a exige o corte do +55 exatamente 1 vez em get_admin_orders_paged",
  );

  const reviews = extrairFuncao(migration, "get_admin_reviews_paged");
  assertStringIncludes(
    reviews.corpo,
    "v_page := GREATEST(COALESCE(p_page, 0), 0);",
  );
  assertStringIncludes(
    reviews.corpo,
    "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);",
  );
  assertStringIncludes(
    reviews.corpo,
    "v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);",
  );
  assertStringIncludes(reviews.corpo, "IF v_clean_search = '' THEN");
  assertStringIncludes(reviews.corpo, "FILTER (WHERE r.status = 'publicada')");
  assertStringIncludes(reviews.corpo, "WITH filtradas AS MATERIALIZED (");

  const metrics = extrairFuncao(migration, "get_reviews_metrics");
  // Ancora literal da 25a:
  const posAdmin = metrics.corpo.indexOf("IF NOT public.is_admin_atual() THEN");
  const posSearch = metrics.corpo.indexOf("IF p_search IS NOT NULL");
  assert(
    posAdmin > 0 && posSearch > posAdmin,
    "25a exige is_admin_atual() antes de IF p_search IS NOT NULL em get_reviews_metrics",
  );
  assertStringIncludes(metrics.corpo, "FROM public.public_profiles pp");
  assertStringIncludes(
    metrics.corpo,
    "AND pp.full_name ILIKE v_search_pattern",
  );
  assertStringIncludes(metrics.corpo, "FROM public.produtos pr");
  assertStringIncludes(metrics.corpo, "AND pr.nome ILIKE v_search_pattern");

  const questions = extrairFuncao(migration, "get_admin_questions_paged");
  assertStringIncludes(
    questions.corpo,
    "v_page := GREATEST(COALESCE(p_page, 0), 0);",
  );
  assertStringIncludes(
    questions.corpo,
    "v_page_size := LEAST(GREATEST(COALESCE(p_page_size, 10), 1), 100);",
  );
  assertStringIncludes(
    questions.corpo,
    "v_offset := LEAST(v_page::BIGINT * v_page_size::BIGINT, 2147483647::BIGINT);",
  );
  assertStringIncludes(questions.corpo, "IF v_clean_search = '' THEN");
  assertStringIncludes(questions.corpo, "WITH filtradas AS MATERIALIZED (");
});

Deno.test("1710: rollback-manual restaura os 4 corpos vigentes anteriores BYTE A BYTE e todos os 8 md5 batem em pre-voo, pos-voo, 263a/263b e consultas historicas", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const rollback = ler(`supabase/migrations/${ROLLBACK_NOME}`);
  const sql263a = ler(`scripts/publicacao/consultas/${A263}.sql`);
  const sql263b = ler(`scripts/publicacao/consultas/${B263}.sql`);

  for (const fn of FUNCOES) {
    const anterior = extrairFuncao(ler(fn.origemAnterior), fn.nome);
    const nova = extrairFuncao(migration, fn.nome);
    const rb = extrairFuncao(rollback, fn.nome);

    // Cabecalhos e search_path identicos entre origem, migration e rollback:
    assertStringIncludes(nova.cabecalho, "SECURITY DEFINER");
    assertStringIncludes(nova.cabecalho, fn.searchPath);
    assertEquals(
      rb.cabecalho,
      nova.cabecalho,
      `${fn.nome}: cabecalho do rollback difere da migration`,
    );

    // Rollback fiel byte a byte ao corpo vivo anterior:
    assertEquals(
      rb.corpo,
      anterior.corpo,
      `${fn.nome}: corpo do rollback nao bate byte a byte com ${fn.origemAnterior}`,
    );

    // MD5 reais calculados do texto coincidem com os hashes registrados:
    assertEquals(
      md5(anterior.corpo),
      fn.hashAntes,
      `${fn.nome}: md5 anterior divergente`,
    );
    assertEquals(
      md5(rb.corpo),
      fn.hashAntes,
      `${fn.nome}: md5 do rollback divergente`,
    );
    assertEquals(
      md5(nova.corpo),
      fn.hashDepois,
      `${fn.nome}: md5 da migration divergente`,
    );

    // Presenca dos hashes em migration, rollback, 263a, 263b e posterior:
    assertStringIncludes(migration, fn.hashAntes);
    assertStringIncludes(migration, fn.hashDepois);
    assertStringIncludes(rollback, fn.hashAntes);
    assertStringIncludes(rollback, fn.hashDepois);
    assertStringIncludes(sql263a, fn.hashDepois);
    assertStringIncludes(sql263b, fn.hashAntes);
    assertEquals(RPCS_PAGINADAS_PAINEL.corpos[fn.assinatura], [
      fn.hashAntes,
      fn.hashDepois,
    ]);
  }

  // Consultas historicas aceitam os novos hashes da 1710 como sucessores validos:
  const historicas = [
    [
      "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/9a-conferir-60-a-66-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/25a-conferir-media-de-avaliacoes-so-admin.sql",
      ["51d4b6decc4fd3e9d420525c0086a1ee"],
    ],
    [
      "scripts/publicacao/consultas/86a-conferir-ex-admin-no-resto-do-painel-aplicado.sql",
      [
        "16d2dc9ca78a2cade31931cc1bd383dc",
        "51d4b6decc4fd3e9d420525c0086a1ee",
        "ff294685f31d3cf44f91d44263a5e979",
      ],
    ],
    [
      "scripts/publicacao/consultas/92a-conferir-a-busca-de-pedido-pelo-numero-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/123a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-em-moderacao-aplicado.sql",
      ["16d2dc9ca78a2cade31931cc1bd383dc"],
    ],
    [
      "scripts/publicacao/consultas/125a-conferir-a-busca-de-pedidos-acha-o-telefone-colado-com-o-55-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/140a-conferir-as-listas-do-painel-nao-repetem-ninguem-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/148a-conferir-o-painel-de-avaliacoes-filtra-o-que-esta-sem-resposta-aplicado.sql",
      ["16d2dc9ca78a2cade31931cc1bd383dc"],
    ],
    [
      "scripts/publicacao/consultas/166a-conferir-a-lista-do-painel-e-o-rastreio-levam-o-nome-antigo-da-opcao-aplicado.sql",
      ["fd18e1ac8141196bebf8caffb2c68a38"],
    ],
    [
      "scripts/publicacao/consultas/201a-conferir-uma-avaliacao-por-cliente-e-a-media-so-das-publicadas-aplicado.sql",
      ["16d2dc9ca78a2cade31931cc1bd383dc", "51d4b6decc4fd3e9d420525c0086a1ee"],
    ],
  ];
  for (const [rel, hashes] of historicas) {
    const txt = ler(rel);
    for (const h of hashes) {
      assertStringIncludes(txt, h, `${rel} sem hash ${h}`);
    }
  }
});

Deno.test("1710: consultas 263a e 263b (13 linhas cada) — rol fechado, 1 statement, somente catalogo, sem leitura de linhas nem schema_migrations", () => {
  const consultasDisco = listarConsultas();
  assert(consultasDisco.includes(A263), `falta ${A263}`);
  assert(consultasDisco.includes(B263), `falta ${B263}`);

  const rolA = ROL_FECHADO_POR_CONSULTA[A263];
  const rolB = ROL_FECHADO_POR_CONSULTA[B263];
  assertEquals(rolA?.length, 13);
  assertEquals(rolB?.length, 13);
  assertEquals(rolA, rolB);

  for (const [nome, rol] of [
    [A263, rolA],
    [B263, rolB],
  ]) {
    const sql = ler(`scripts/publicacao/consultas/${nome}.sql`);
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    assertEquals(contarStatements(sql), 1, `${nome}: exatamente 1 statement`);

    const estrutura = sql
      .replace(/--.*$/gm, "")
      .replace(/'(?:[^']|'')*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE|CALL|DO|SET|BEGIN|COMMIT|LOCK)\b/i.test(
        estrutura,
      ),
      `${nome}: deve ser estritamente somente leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?(marketplace_orders|reviews|questions|profiles|produtos)\b/i.test(
        estrutura,
      ),
      `${nome}: nao pode ler linhas de tabela de usuario`,
    );
    assert(
      !/\bFROM\s+supabase_migrations\.schema_migrations\b/i.test(estrutura),
      `${nome}: nao pode ler supabase_migrations.schema_migrations`,
    );

    const linhas = rol.map((item) => ({
      item,
      esperado: "sim",
      vivo: "sim",
      ok: true,
    }));
    assertStringIncludes(
      veredictoDaConsulta({
        consulta: nome,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas,
      }),
      "ok_false=0 ok_nao_booleano=0 rol=ok",
    );
    assertStringIncludes(
      veredictoDaConsulta({
        consulta: nome,
        ref: "aaaaaaaaaaaaaaaaaaaa",
        linhas: linhas.slice(1),
      }),
      "rol=invalido",
    );
  }
});

Deno.test("1710: VERIFICACOES em scripts/db-apply.cjs cobrem as 4 funcoes e casam exatamente os novos corpos", () => {
  const migration = ler(`supabase/migrations/${NOME}`);
  const regras = VERIFICACOES[NOME];
  assert(Array.isArray(regras), `VERIFICACOES[${NOME}] ausente`);
  assertEquals(
    regras.map((r) => r.funcao).sort(),
    FUNCOES.map((f) => f.nome).sort(),
  );
  for (const regra of regras) {
    const { corpo } = extrairFuncao(migration, regra.funcao);
    for (const item of regra.esperado) {
      const ocorrencias = corpo.split(item.texto).length - 1;
      assertEquals(
        ocorrencias,
        item.vezes,
        `${regra.funcao}: marcador "${item.texto}" esperado ${item.vezes}x, achado ${ocorrencias}x`,
      );
    }
  }
});

Deno.test("1710: registrada em sucessoras-da-99, canais-de-backend (SEM aplicarSozinho), publicar-release, menu, rpc-ci, LEIA-ME e nivel-exigido", async () => {
  // sucessoras-da-99.cjs sem furo na cadeia da 99:
  conferirLista();
  const entradas1710 = SUCESSORAS_DA_99.filter((s) => s.nome === NOME);
  assertEquals(entradas1710.length, 4);

  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes(VERSAO),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, [VERSAO]);
  assertEquals(lotes[0].consulta, A263);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B263);
  assert(
    !("aplicarSozinho" in lotes[0]) &&
      !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]),
    "1710 NAO pode ter aplicarSozinho nem flags proibidas",
  );

  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");

  for (const nome of [A263, B263]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome} precisa estar nas duas listas paths do rpc-ci.yml`,
    );
  }

  const passo = `run: node tests/banco/rodar-isolado.cjs ${PROVA_VIVA}`;
  assertEquals(
    rpc.split(passo).length - 1,
    1,
    "prova viva 1710 deve estar registrada exatamente 1 vez no rpc-ci.yml",
  );
  assert(
    rpc.indexOf(passo) > rpc.indexOf("\n  contrato-dinheiro:") &&
      rpc.indexOf(passo) < rpc.indexOf("\n  provas-informacionais:"),
    "prova viva 1710 deve rodar no job bloqueante contrato-dinheiro",
  );

  const viva = ler(PROVA_VIVA);
  assertStringIncludes(viva, `const NOME = "${NOME}";`);
  assertStringIncludes(viva, `const A263 = "${A263}";`);
  assertStringIncludes(viva, `const B263 = "${B263}";`);
  assertStringIncludes(viva, '"/prova_rpcs_paginadas_painel_escala_viva"');
  assertStringIncludes(viva, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(viva, "B2_POSTFLIGHT_FAILED");
  assertStringIncludes(viva, "EXPLAIN (COSTS OFF)");

  const leiaMe = ler("tests/banco/LEIA-ME.md");
  assertStringIncludes(leiaMe, "rpcs-paginadas-painel-escala-viva.cjs");

  const nivelJson = JSON.parse(ler("src/hospedagem/nivel-exigido.json")).nivel;
  const mTs = /NIVEL_EXIGIDO = (\d{14});/.exec(
    ler("src/hospedagem/nivel-exigido.ts"),
  );
  assert(mTs, "NIVEL_EXIGIDO ausente em src/hospedagem/nivel-exigido.ts");
  assertEquals(Number(mTs[1]), nivelJson);
  assert(
    nivelJson >= Number(VERSAO),
    `nivel-exigido (${nivelJson}) menor que ${VERSAO}`,
  );
});
