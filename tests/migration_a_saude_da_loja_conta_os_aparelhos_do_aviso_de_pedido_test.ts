// @ts-nocheck
// A SAUDE DA LOJA CONTA OS APARELHOS DO AVISO DE PEDIDO NOVO — prova offline da 20261695000000, do rollback dela e do encaixe com a antecessora
// (20261500000000, 187a, prova viva da 1500).
//
// O DEFEITO QUE ESTE TESTE FIXA: o aviso de pedido novo so chega a quem tem aparelho de ADMIN inscrito; sem nenhum, o servidor so faz console.warn e
// saude_da_loja() (a unica coisa que o vigia do dono le) dizia "saudavel". Agora ela devolve tambem inscricoes_push_do_admin (0 = ninguem recebe).
// A decisao real (0, N, cliente/gerente/vendedor/visitante nao contam, 7 chaves identicas, rollback, pre-voo, mutantes) fica com
// tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs (so no CI).
import { createRequire } from "node:module";
import { fromFileUrl } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const require = createRequire(import.meta.url);
const { createHash } = require("node:crypto");
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");
const {
  SAUDE_COM_APARELHOS,
} = require("./banco/a-saude-da-loja-aparelhos-posterior.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const NOME =
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql";
const NOME_1500 = "20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql";
// A 20262000000000 (privacidade_dias) recria saude_da_loja() por cima desta: o encaixe abaixo a conhece (187a, vivas da 1500 e desta).
const NOME_2000 =
  "20262000000000_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera.sql";
const MD5_2000 = "f606379a070efd4ec8e242a7490680f5";
const LER = (n) =>
  Deno.readTextFileSync(`${RAIZ}/supabase/migrations/${n}`).replace(/\r/g, "");
const migration = LER(NOME);
const rollback = LER(`rollback-manual-${NOME}`);
const m1500 = LER(NOME_1500);
const PROVA_VIVA =
  "tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs";
const A187 = "187a-conferir-a-saude-da-reconciliacao-aplicado";

const norm = (s) => s.replace(/\s+/g, " ").trim();
const codigo = (s) => norm(removerRuido(s));
const md5 = (s) => createHash("md5").update(s).digest("hex");
function corpo(sql) {
  const i = sql.indexOf("CREATE OR REPLACE FUNCTION public.saude_da_loja(");
  assert(i >= 0, "saude_da_loja nao encontrada");
  const abre = sql.indexOf("AS $function$", i) + "AS $function$".length;
  return sql.slice(abre, sql.indexOf("$function$;", abre));
}
const comentario = (sql) =>
  /COMMENT ON FUNCTION public\.saude_da_loja\(\) IS '([^']*)';/.exec(sql)[1];
const CHAVES_DE_ANTES = [
  "'medidor', 1,",
  "'ultima_rodada_em', v.ultima_rodada_em,",
  "'idade_rodada_s', floor(extract(epoch FROM (now() - v.ultima_rodada_em)))::bigint,",
  "'ultima_saudavel_em', v.ultima_saudavel_em,",
  "'idade_saudavel_s', floor(extract(epoch FROM (now() - v.ultima_saudavel_em)))::bigint,",
  "'degradado', v.degradado,",
  "'rodadas_degradadas_seguidas', v.rodadas_degradadas_seguidas",
];
const CONTAGEM =
  "'inscricoes_push_do_admin', (SELECT count(*)::integer FROM public.push_subscriptions ps WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')));";
const MD5_NOVO = md5(corpo(migration));
const MD5_ANTIGO = md5(corpo(m1500));

Deno.test("avaliarFase0 nao recusa o par migration + rollback", () => {
  const r = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assertEquals(r.recusado, false, `motivos: ${(r.motivos || []).join("; ")}`);
});

Deno.test("nenhum dos dois arquivos abre ou fecha transacao de nivel superior; os dois tem lock_timeout e statement_timeout", () => {
  for (const [nome, sql] of [
    ["migration", migration],
    ["rollback", rollback],
  ]) {
    const t = detectarTransacaoExplicita(removerRuido(sql));
    assertEquals(t.achados, [], `${nome} contem controle de transacao`);
    assertStringIncludes(sql, "SET LOCAL lock_timeout = '5s';");
    assertStringIncludes(sql, "SET LOCAL statement_timeout = '30s';");
  }
});

Deno.test("o corpo novo e o corpo da 20261500000000 INTEIRO (as 7 chaves com a mesma expressao) mais UMA chave nova, no fim; mesmos atributos", () => {
  const novo = corpo(migration);
  const antigo = corpo(m1500);
  for (const k of CHAVES_DE_ANTES) {
    assertStringIncludes(antigo, k, `controle: a 1500 tem ${k}`);
    assertStringIncludes(novo, k, `o corpo novo manteve ${k}`);
  }
  assertStringIncludes(novo, CONTAGEM);
  // A chave nova e a ULTIMA do jsonb_build_object (as 7 de antes ficam na mesma ordem, uma atras da outra).
  const posicoes = [...CHAVES_DE_ANTES, CONTAGEM].map((k) => novo.indexOf(k));
  assertEquals(
    posicoes,
    [...posicoes].sort((a, b) => a - b),
    "ordem das chaves",
  );
  assert(!posicoes.includes(-1));
  // Tirada a chave nova, o resto do corpo e BYTE A BYTE o da 1500 (so os comentarios acrescentados diferem; as linhas de codigo sao as mesmas).
  const semNova = novo.replace(`,\n    ${CONTAGEM}`, ");");
  const codigoDe = (s) =>
    s
      .split("\n")
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
  assertEquals(codigoDe(semNova), codigoDe(antigo));
  const c = codigo(migration);
  assertStringIncludes(
    c,
    "CREATE OR REPLACE FUNCTION public.saude_da_loja() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS",
  );
  assertStringIncludes(
    c,
    "REVOKE ALL ON FUNCTION public.saude_da_loja() FROM PUBLIC, anon, authenticated, service_role;",
  );
  assertStringIncludes(
    c,
    "GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;",
  );
  // A conta e a regra do ENVIO: so admin (profiles.role = 'admin'), por aparelho (inscricao), sem DISTINCT.
  const filtro = "pr.role = 'admin'";
  assertEquals(novo.split(filtro).length, 2);
  assert(!/DISTINCT/i.test(CONTAGEM));
  // So le tres tabelas; nenhuma delas e de pedido, pagamento, valor ou cliente alem do papel.
  const lidas = [...novo.matchAll(/\b(?:FROM|JOIN)\s+([a-z_.]+)/gi)].map(
    (m) => m[1],
  );
  assertEquals([...new Set(lidas)].sort(), [
    "public.profiles",
    "public.push_subscriptions",
    "public.saude_da_reconciliacao",
  ]);
});

Deno.test("aditiva: nao escreve dado nem apaga objeto, nao cria tabela, politica, gatilho nem grant de tabela; so a funcao e recriada", () => {
  const c = codigo(migration);
  assert(
    !/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|DROP\s+|CASCADE|CREATE\s+TABLE|CREATE\s+POLICY|CREATE\s+TRIGGER|ALTER\s+TABLE)\b/i.test(
      c,
    ),
    "a migration escreve dado, apaga ou cria objeto alem da funcao",
  );
  assertEquals(
    [...c.matchAll(/CREATE (?:OR REPLACE )?FUNCTION ([a-z_.]+)/gi)].map(
      (m) => m[1],
    ),
    ["public.saude_da_loja"],
  );
});

Deno.test("o md5 do corpo desta migration esta no cabecalho, no pre-voo, no pos-voo, no rollback e no modulo posterior; o da antecessora tambem", () => {
  assertEquals(MD5_ANTIGO, "511a9587f5d94666b8639e89a0128624");
  assertEquals(MD5_NOVO, SAUDE_COM_APARELHOS.hashDesta);
  assertEquals(MD5_ANTIGO, SAUDE_COM_APARELHOS.hashVigente);
  // cabecalho (1), pre-voo (1), pos-voo (1)
  assertEquals(
    migration.split(MD5_NOVO).length - 1,
    3,
    "md5 novo: cabecalho, pre-voo e pos-voo",
  );
  assertEquals(
    migration.split(MD5_ANTIGO).length - 1,
    3,
    "md5 antigo: cabecalho (antecessora e rollback) e pre-voo",
  );
  assertStringIncludes(migration, `NOT IN ('${MD5_ANTIGO}', '${MD5_NOVO}')`);
  assertStringIncludes(migration, `IS DISTINCT FROM '${MD5_NOVO}'`);
  assertStringIncludes(rollback, `NOT IN ('${MD5_NOVO}', '${MD5_ANTIGO}')`);
  assertStringIncludes(rollback, `IS DISTINCT FROM '${MD5_ANTIGO}'`);
  // A migration diz onde esta a antecessora.
  assertStringIncludes(migration, "ONDE ESTA A ANTECESSORA");
  assertStringIncludes(migration, NOME_1500);
});

Deno.test("pre-voo fail-closed e pos-voo que RODA a funcao: papeis, tabelas lidas, sobrecarga, corpo; atributos, ACL, dono e as 8 chaves", () => {
  for (const trecho of [
    "RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.'",
    "public.saude_da_reconciliacao nao existe",
    "public.profiles nao tem as colunas id (uuid) e role (text)",
    "public.push_subscriptions nao tem a coluna user_id (uuid)",
    "saude_da_loja tem sobrecarga em public",
    "ja existe com corpo desconhecido",
    "B2_POSVOO_DIVERGENTE: corpo vivo de saude_da_loja",
    "alcancavel por PUBLIC",
    "v_j := public.saude_da_loja();",
    "'degradado', 'idade_rodada_s', 'idade_saudavel_s', 'inscricoes_push_do_admin', 'medidor', 'rodadas_degradadas_seguidas', 'ultima_rodada_em', 'ultima_saudavel_em'",
    "jsonb_typeof(v_j -> 'inscricoes_push_do_admin') IS DISTINCT FROM 'number'",
  ])
    assertStringIncludes(norm(migration), norm(trecho), trecho);
  assertStringIncludes(migration, "NOTIFY pgrst, 'reload schema';");
});

Deno.test("rollback: devolve o corpo e o COMMENT da 20261500000000 byte a byte, sem apagar nada, com pre-voo e conferencia", () => {
  assertEquals(
    corpo(rollback),
    corpo(m1500),
    "o corpo do rollback e o da 1500, byte a byte",
  );
  assertEquals(md5(corpo(rollback)), MD5_ANTIGO);
  assertEquals(
    comentario(rollback),
    comentario(m1500),
    "o COMMENT do rollback e o da 1500",
  );
  assert(
    comentario(migration) !== comentario(m1500),
    "o COMMENT novo e diferente",
  );
  assertStringIncludes(comentario(migration), "inscricoes_push_do_admin");
  const c = codigo(rollback);
  assert(
    !/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|DROP\s+|CASCADE|ALTER\s+TABLE)\b/i.test(
      c,
    ),
    "o rollback nao apaga nem escreve nada",
  );
  assertStringIncludes(
    c,
    "GRANT EXECUTE ON FUNCTION public.saude_da_loja() TO anon, authenticated;",
  );
  assertStringIncludes(norm(rollback), "B1_BASELINE_DIVERGENT");
  assertStringIncludes(norm(rollback), "conferencia rollback 20261695000000");
  assertStringIncludes(
    rollback,
    "ANTES de qualquer rollback da 20261500000000",
  );
});

Deno.test("so a 1500, esta migration e a 20262000000000 definem saude_da_loja(); o numero 20261695 e so desta; esta vem depois da antecessora", () => {
  const dir = `${RAIZ}/supabase/migrations`;
  const definem = [];
  const com1695 = [];
  for (const e of Deno.readDirSync(dir)) {
    if (!e.name.endsWith(".sql")) continue;
    if (e.name.startsWith("20261695")) com1695.push(e.name);
    if (e.name.startsWith("rollback-manual-")) continue;
    const t = Deno.readTextFileSync(`${dir}/${e.name}`);
    if (
      /CREATE (OR REPLACE )?FUNCTION public\.saude_da_loja ?\(/i.test(
        norm(removerRuido(t)),
      )
    )
      definem.push(e.name);
  }
  assertEquals(
    definem.sort(),
    [NOME_1500, NOME, NOME_2000],
    "uma quarta redefinicao exige reabrir o encaixe (posteriores, 187a, vivas da 1500 e da 1695)",
  );
  assertEquals(
    com1695.filter((n) => !n.startsWith("rollback-manual-")),
    [NOME],
  );
  assert(NOME > NOME_1500);
});

Deno.test("encaixe com a antecessora: a 187a aceita os dois corpos (e so eles); a viva da 1500 desfaz esta migration antes de medir", () => {
  const f187 = Deno.readTextFileSync(
    `${RAIZ}/scripts/publicacao/consultas/${A187}.sql`,
  ).replace(/\r/g, "");
  assertStringIncludes(
    f187,
    `f.h IN ('${MD5_ANTIGO}', '${MD5_NOVO}', '${MD5_2000}')`,
  );
  const hashes = [...f187.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
  assertEquals(
    hashes.sort(),
    [
      md5(
        (() => {
          const i = m1500.indexOf(
            "CREATE OR REPLACE FUNCTION public.saude_da_reconciliacao_registrar(",
          );
          const abre =
            m1500.indexOf("AS $function$", i) + "AS $function$".length;
          return m1500.slice(abre, m1500.indexOf("$function$;", abre));
        })(),
      ),
      MD5_ANTIGO,
      MD5_NOVO,
      MD5_2000,
    ].sort(),
  );
  const viva1500 = Deno.readTextFileSync(
    `${RAIZ}/tests/banco/a-loja-registra-a-saude-da-reconciliacao-viva.cjs`,
  );
  assertStringIncludes(viva1500, "desfazerSaudeComAparelhosNaTransacao(c)");
  // A mais nova (20262000000000) sai antes, na viva da 1500 e na desta.
  assertStringIncludes(viva1500, "desfazerSaudeComPrivacidadeNaTransacao(c)");
  assertStringIncludes(
    Deno.readTextFileSync(`${RAIZ}/${PROVA_VIVA}`),
    "desfazerSaudeComPrivacidadeNaTransacao(c)",
  );
  assertStringIncludes(
    viva1500,
    'require("./a-saude-da-loja-aparelhos-posterior.cjs")',
  );
});

Deno.test("a prova viva roda no job do dinheiro (rpc-ci), com clone proprio, e esta descrita no LEIA-ME", async () => {
  const rpc = (
    await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`)
  ).replace(/\r/g, "");
  const dinheiro = rpc.slice(
    rpc.indexOf("\n  contrato-dinheiro:\n"),
    rpc.indexOf("\n  provas-informacionais:\n"),
  );
  assertStringIncludes(
    dinheiro,
    `run: node tests/banco/rodar-isolado.cjs ${PROVA_VIVA}`,
  );
  await Deno.stat(`${RAIZ}/${PROVA_VIVA}`);
  assertStringIncludes(
    await Deno.readTextFile(`${RAIZ}/tests/banco/LEIA-ME.md`),
    "a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs",
  );
});

Deno.test("os consumidores do JSON leem por chave (nenhum compara a lista de chaves): chave nova e aditiva", async () => {
  for (const arq of [
    "scripts/frota/nova-loja.mjs",
    "scripts/frota/segredos-da-loja.mjs",
  ]) {
    const t = await Deno.readTextFile(`${RAIZ}/${arq}`);
    assert(
      !/Object\.(keys|entries)\(\s*(saude|r\[0\]\??\.saude)/.test(t),
      `${arq} enumera as chaves da saude`,
    );
  }
});
