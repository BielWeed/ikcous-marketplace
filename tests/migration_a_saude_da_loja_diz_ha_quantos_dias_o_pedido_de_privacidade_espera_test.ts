// @ts-nocheck
// A SAUDE DA LOJA DIZ HA QUANTOS DIAS O PEDIDO DE PRIVACIDADE ESPERA — prova offline da 20261703000000, do rollback dela e do encaixe com as antecessoras
// (20261695000000, 20261500000000, fichas 187a/248a/254a/254b, provas vivas da 1500 e da 1695).
//
// O DEFEITO QUE ESTE TESTE FIXA: o pedido de privacidade da cliente final (15 dias de prazo, LGPD art. 19, II) so aparecia se a lojista abrisse o painel; o dono,
// com 150-300 lojas, nao via prazo nenhum. Agora saude_da_loja() (a unica coisa que o vigia do dono le) devolve tambem privacidade_dias: a IDADE, em dias, do
// pedido ABERTO mais antigo (nulo = nenhum). So a idade: nenhuma contagem, nenhum dado da cliente.
// A decisao real (nulo, 3, o mais antigo, atendido nao conta, 8 chaves identicas, rollback, pre-voo, mutantes) fica com
// tests/banco/a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs (so no CI).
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
  SAUDE_COM_PRIVACIDADE,
} = require("./banco/a-saude-da-loja-privacidade-posterior.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const NOME =
  "20261703000000_a_saude_da_loja_diz_ha_quantos_dias_o_pedido_de_privacidade_espera.sql";
const NOME_1695 =
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql";
const NOME_1500 = "20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql";
const LER = (n) =>
  Deno.readTextFileSync(`${RAIZ}/supabase/migrations/${n}`).replace(/\r/g, "");
const migration = LER(NOME);
const rollback = LER(`rollback-manual-${NOME}`);
const m1695 = LER(NOME_1695);
const PROVA_VIVA =
  "tests/banco/a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs";
const CONSULTA = (n) =>
  Deno.readTextFileSync(
    `${RAIZ}/scripts/publicacao/consultas/${n}.sql`,
  ).replace(/\r/g, "");
const A187 = "187a-conferir-a-saude-da-reconciliacao-aplicado";
const A248 =
  "248a-conferir-a-saude-da-loja-conta-os-aparelhos-do-aviso-aplicado";
const A252 =
  "254a-conferir-a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado";
const B252 =
  "254b-antes-a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-base-vigente";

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
  "'rodadas_degradadas_seguidas', v.rodadas_degradadas_seguidas,",
  "'inscricoes_push_do_admin', (SELECT count(*)::integer FROM public.push_subscriptions ps WHERE ps.user_id IN (SELECT pr.id FROM public.profiles pr WHERE pr.role = 'admin')),",
];
const CHAVE_NOVA =
  "'privacidade_dias', (SELECT greatest(0, floor(extract(epoch FROM (now() - m.criado_em)) / 86400))::integer FROM (SELECT min(pp.criado_em) AS criado_em FROM public.pedidos_de_privacidade pp WHERE pp.situacao = 'aberto') m WHERE m.criado_em IS NOT NULL));";
const MD5_NOVO = md5(corpo(migration));
const MD5_ANTIGO = md5(corpo(m1695));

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

Deno.test("o corpo novo e o corpo da 20261695000000 INTEIRO (as 8 chaves com a mesma expressao, na mesma ordem) mais UMA chave nova, no fim; mesmos atributos", () => {
  const novo = corpo(migration);
  const antigo = corpo(m1695);
  for (const k of CHAVES_DE_ANTES) {
    assertStringIncludes(
      antigo,
      k.replace(/,$/, ""),
      `controle: a 1695 tem ${k}`,
    );
    assertStringIncludes(novo, k, `o corpo novo manteve ${k}`);
  }
  assertStringIncludes(novo, CHAVE_NOVA);
  // A chave nova e a ULTIMA do jsonb_build_object (as 8 de antes ficam na mesma ordem, uma atras da outra).
  const posicoes = [...CHAVES_DE_ANTES, CHAVE_NOVA].map((k) => novo.indexOf(k));
  assert(!posicoes.includes(-1));
  assertEquals(
    posicoes,
    [...posicoes].sort((a, b) => a - b),
    "ordem das chaves",
  );
  // Tirada a chave nova, o resto do corpo e o da 1695 (so os comentarios acrescentados diferem; as linhas de codigo sao as mesmas).
  const semNova = novo.replace(`,\n    ${CHAVE_NOVA}`, ");");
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
  // So a PENDENTE conta (situacao = 'aberto'), o MAIS ANTIGO (min), em dias COMPLETOS (floor), sem negativo (greatest), nulo sem pedido (o WHERE do subselect).
  assertEquals(novo.split("pp.situacao = 'aberto'").length, 2);
  assertEquals(novo.split("min(pp.criado_em)").length, 2);
  assertEquals(novo.split("/ 86400").length, 2);
  assertStringIncludes(novo, "m.criado_em IS NOT NULL");
  // So le quatro tabelas; da de pedidos de privacidade le SO duas colunas (criado_em e situacao): nenhum dado da cliente (user_id, e-mail, tipo, id) sai nem entra.
  const lidas = [...novo.matchAll(/\b(?:FROM|JOIN)\s+([a-z_.]+)/gi)].map(
    (m) => m[1],
  );
  assertEquals([...new Set(lidas)].sort(), [
    "public.pedidos_de_privacidade",
    "public.profiles",
    "public.push_subscriptions",
    "public.saude_da_reconciliacao",
  ]);
  const colunasDePedido = [
    ...new Set([...novo.matchAll(/\bpp\.([a-z_]+)/g)].map((m) => m[1])),
  ].sort();
  assertEquals(colunasDePedido, ["criado_em", "situacao"]);
  // A chave nova nao e contagem: nenhum count() sobre pedidos_de_privacidade.
  assert(
    !/count\([^)]*\)[^;]*pedidos_de_privacidade/i.test(
      CHAVE_NOVA.replace(/\s+/g, " "),
    ),
  );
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
  assertEquals(MD5_ANTIGO, "8b09844077bd5ff91a9c822065adf743");
  assertEquals(MD5_NOVO, SAUDE_COM_PRIVACIDADE.hashDesta);
  assertEquals(MD5_ANTIGO, SAUDE_COM_PRIVACIDADE.hashVigente);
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
  assertStringIncludes(migration, NOME_1695);
  assertStringIncludes(migration, NOME_1500);
});

Deno.test("pre-voo fail-closed e pos-voo que RODA a funcao: papeis, tabelas lidas (inclusive a de pedidos de privacidade), sobrecarga, corpo; atributos, ACL, dono e as 9 chaves", () => {
  for (const trecho of [
    "RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.'",
    "public.saude_da_reconciliacao nao existe",
    "public.profiles nao tem as colunas id (uuid) e role (text)",
    "public.push_subscriptions nao tem a coluna user_id (uuid)",
    "public.pedidos_de_privacidade nao tem as colunas situacao (text) e criado_em (timestamptz)",
    "saude_da_loja tem sobrecarga em public",
    "ja existe com corpo desconhecido",
    "aplique a 20261695000000 antes",
    "B2_POSVOO_DIVERGENTE: corpo vivo de saude_da_loja",
    "alcancavel por PUBLIC",
    "'public.pedidos_de_privacidade'] LOOP",
    "v_j := public.saude_da_loja();",
    "'degradado', 'idade_rodada_s', 'idade_saudavel_s', 'inscricoes_push_do_admin', 'medidor', 'privacidade_dias', 'rodadas_degradadas_seguidas', 'ultima_rodada_em', 'ultima_saudavel_em'",
    "jsonb_typeof(v_j -> 'privacidade_dias') NOT IN ('null', 'number')",
  ])
    assertStringIncludes(norm(migration), norm(trecho), trecho);
  assertStringIncludes(migration, "NOTIFY pgrst, 'reload schema';");
});

Deno.test("rollback: devolve o corpo e o COMMENT da 20261695000000 byte a byte, sem apagar nada, com pre-voo e conferencia", () => {
  assertEquals(
    corpo(rollback),
    corpo(m1695),
    "o corpo do rollback e o da 1695, byte a byte",
  );
  assertEquals(md5(corpo(rollback)), MD5_ANTIGO);
  assertEquals(
    comentario(rollback),
    comentario(m1695),
    "o COMMENT do rollback e o da 1695",
  );
  assert(
    comentario(migration) !== comentario(m1695),
    "o COMMENT novo e diferente",
  );
  assertStringIncludes(comentario(migration), "privacidade_dias");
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
  assertStringIncludes(norm(rollback), "conferencia rollback 20261703000000");
  assertStringIncludes(
    rollback,
    "ANTES de qualquer rollback da 20261695000000",
  );
});

Deno.test("so a 1500, a 1695 e esta migration definem saude_da_loja(); o numero 20261703 e so desta; esta vem depois das antecessoras e nenhuma migration POSTERIOR a ela toca saude_da_loja", () => {
  const dir = `${RAIZ}/supabase/migrations`;
  const definem = [];
  const com1703 = [];
  const todas = [];
  for (const e of Deno.readDirSync(dir)) {
    if (!e.name.endsWith(".sql")) continue;
    if (e.name.startsWith("20261703")) com1703.push(e.name);
    if (e.name.startsWith("rollback-manual-")) continue;
    if (/^2026\d{10}_/.test(e.name)) todas.push(e.name);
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
    [NOME_1500, NOME_1695, NOME],
    "uma quarta redefinicao exige reabrir o encaixe (posteriores, 187a, 248a, vivas da 1500 e da 1695)",
  );
  assertEquals(
    com1703.filter((n) => !n.startsWith("rollback-manual-")),
    [NOME],
  );
  assert(NOME > NOME_1695 && NOME_1695 > NOME_1500);
  // Controle de numeracao: nenhuma migration de numero MAIOR que o dela toca saude_da_loja() (nem redefine, nem concede, nem remove).
  // Outras migrations podem ter numero maior (a 1701, a 1702 e a 1704 entram em frentes paralelas); o que a guarda proibe e' uma
  // POSTERIOR que mexa na funcao por cima desta sem reabrir o encaixe (posteriores, 187a, 248a, vivas da 1500 e da 1695).
  const numero = (n: string) => BigInt(n.slice(0, n.indexOf("_")));
  const posterioresQueTocam = todas
    .filter((n) => numero(n) > numero(NOME))
    .filter((n) =>
      /\bsaude_da_loja\b/i.test(
        norm(removerRuido(Deno.readTextFileSync(`${dir}/${n}`))),
      )
    );
  assertEquals(
    posterioresQueTocam,
    [],
    "uma migration posterior a esta toca saude_da_loja(): reabra o encaixe antes",
  );
});

Deno.test("encaixe: 187a e 248a aceitam o corpo desta migration (e so os conhecidos); 254a/254b conferem o corpo novo e o vigente; as vivas da 1500 e da 1695 desfazem esta antes de medir", () => {
  const f187 = CONSULTA(A187);
  assertStringIncludes(
    f187,
    `f.h IN ('511a9587f5d94666b8639e89a0128624', '${MD5_ANTIGO}', '${MD5_NOVO}')`,
  );
  const f248 = CONSULTA(A248);
  assertStringIncludes(
    f248,
    `CASE WHEN (SELECT h FROM fn) IN ('${MD5_ANTIGO}', '${MD5_NOVO}')`,
  );
  const hashesDe = (sql) =>
    [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
  assertEquals(
    [...new Set(hashesDe(CONSULTA(A252)))],
    [MD5_NOVO],
    "254a so conhece o corpo desta migration",
  );
  assertEquals(
    [...new Set(hashesDe(CONSULTA(B252)))],
    [MD5_ANTIGO],
    "254b so conhece o corpo vigente (o da 1695)",
  );
  // 254a e 254b so diferem no hash (e no cabecalho): a MESMA conferencia de catalogo, 1 statement, sem ler dado nem chamar funcao.
  const sem = (s) =>
    s
      .split("\n")
      .filter((l) => !l.startsWith("--"))
      .join("\n");
  assertEquals(
    sem(CONSULTA(A252)).replaceAll(MD5_NOVO, "X"),
    sem(CONSULTA(B252)).replaceAll(MD5_ANTIGO, "X"),
  );
  for (const [nome, sql] of [
    [A252, CONSULTA(A252)],
    [B252, CONSULTA(B252)],
  ]) {
    const cod = codigo(sem(sql));
    assert(
      !/\b(pedidos_de_privacidade|push_subscriptions|profiles|saude_da_reconciliacao)\b/i.test(
        cod,
      ),
      `${nome}: so catalogo, nao le pedido de privacidade, aparelho, perfil nem linha da saude`,
    );
    assert(
      !/saude_da_loja\s*\(\s*\)\s*(AS|;|\))/i.test(
        cod.replace(/to_regprocedure\('public\.saude_da_loja\(\)'\)/g, ""),
      ),
      `${nome}: nao chama a funcao`,
    );
  }
  for (const viva of [
    "tests/banco/a-loja-registra-a-saude-da-reconciliacao-viva.cjs",
    "tests/banco/a-saude-da-loja-conta-os-aparelhos-do-aviso-de-pedido-viva.cjs",
  ]) {
    const t = Deno.readTextFileSync(`${RAIZ}/${viva}`);
    assertStringIncludes(t, "desfazerSaudeComPrivacidadeNaTransacao(c)");
    assertStringIncludes(
      t,
      'require("./a-saude-da-loja-privacidade-posterior.cjs")',
    );
  }
});

Deno.test("registro: canais-de-backend (lote unico, 254a depois / 254b antes, ADITIVO), db-apply, menu do conferir-banco-da-loja, caminhos do rpc-ci, rol fechado e nivel exigido", async () => {
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes("20261703000000"),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, ["20261703000000"]);
  assertEquals(lotes[0].consulta, A252);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B252);
  assert(
    !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]),
  );
  // Vem DEPOIS do lote da 20261695000000 (lotes novos vao no fim, sem reordenar).
  const i1695 = canais.provasDeObjetos.findIndex((l) =>
    (l.versoes ?? []).includes("20261695000000"),
  );
  const i1703 = canais.provasDeObjetos.findIndex((l) =>
    (l.versoes ?? []).includes("20261703000000"),
  );
  assert(i1695 >= 0 && i1703 > i1695);
  const menu = (
    await Deno.readTextFile(
      `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
    )
  ).replace(/\r/g, "");
  for (const f of [A252, B252]) assertStringIncludes(menu, `- ${f}\n`);
  const rpc = (
    await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`)
  ).replace(/\r/g, "");
  for (const f of [A252, B252])
    assertEquals(
      rpc.split(`scripts/publicacao/consultas/${f}.sql`).length - 1,
      2,
      `${f}: nos dois caminhos do rpc-ci`,
    );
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
    "a-saude-da-loja-diz-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs",
  );
  const apply = await Deno.readTextFile(`${RAIZ}/scripts/db-apply.cjs`);
  assert(
    new RegExp(`"${NOME}":\\s*\\[`).test(apply),
    "db-apply: VERIFICACOES conhece a migration",
  );
  const release = await Deno.readTextFile(
    `${RAIZ}/scripts/frota/publicar-release.mjs`,
  );
  for (const f of [A252, B252]) assertStringIncludes(release, `"${f}",`);
  const nivel = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/src/hospedagem/nivel-exigido.json`),
  );
  // >=, nao ==: a 1704 (cupom) e outras entram por cima desta e sobem o nivel; o JSON == calculo e do teste do nivel exigido.
  assert(nivel.nivel >= 20261703000000);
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
