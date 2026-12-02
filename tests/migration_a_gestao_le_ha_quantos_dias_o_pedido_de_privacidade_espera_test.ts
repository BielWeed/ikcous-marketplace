// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-unsafe-regex --
 * Toda chave indexada vem de constante do proprio teste (nomes das duas fichas); a regex dos rotulos roda so sobre o texto das fichas do repositorio. */
// A GESTAO LE HA QUANTOS DIAS O PEDIDO DE PRIVACIDADE ESPERA — prova offline da 20261705000000, do rollback dela e do encaixe com a porta unica do plano
// (20261399998000) e com a saude_da_loja() (20261695000000, que NAO muda).
//
// O DEFEITO QUE ESTE TESTE FIXA: o pedido de privacidade da cliente final (promessa de 15 dias da tela da loja) so aparecia se a lojista abrisse o painel; o dono, com 150-300
// lojas, nao via prazo nenhum. A gestao passa a ler, 1x por dia, privacidade_da_loja_para_a_gestao(p_chave) com a chave PROPRIA da loja. A decisao do socio (02/12/2026) e que o numero
// NAO sai pela leitura publica (saude_da_loja, executavel pela chave publica que vai dentro do site de toda loja): este teste barra qualquer volta a isso.
// A decisao real (anon sem chave recusado, chave certa le, nulo, 3, o mais antigo, atendido nao conta, infinito, rollback, pre-voo, mutantes) fica com
// tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs (so no CI; e rodada em PG 17 efemero antes de entregar).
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
const CONF = require("../scripts/publicacao/conferir-banco.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const NOME =
  "20261705000000_a_gestao_le_ha_quantos_dias_o_pedido_de_privacidade_espera.sql";
const NOME_PORTA_UNICA =
  "20261399998000_a_loja_recebe_o_plano_por_porta_unica.sql";
const NOME_1695 =
  "20261695000000_a_saude_da_loja_conta_os_aparelhos_do_aviso_de_pedido.sql";
const NOME_1500 = "20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql";
const LER = (n) =>
  Deno.readTextFileSync(`${RAIZ}/supabase/migrations/${n}`).replace(/\r/g, "");
const migration = LER(NOME);
const rollback = LER(`rollback-manual-${NOME}`);
const porta_unica = LER(NOME_PORTA_UNICA);
const m1695 = LER(NOME_1695);
const PROVA_VIVA =
  "tests/banco/a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs";
const CONSULTA = (n) =>
  Deno.readTextFileSync(
    `${RAIZ}/scripts/publicacao/consultas/${n}.sql`,
  ).replace(/\r/g, "");
const A254 =
  "254a-conferir-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-aplicado";
const B254 =
  "254b-antes-a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-ausente";
const MD5_SAUDE_1695 = "8b09844077bd5ff91a9c822065adf743";

const norm = (s) => s.replace(/\s+/g, " ").trim();
const codigo = (s) => norm(removerRuido(s));
const md5 = (s) => createHash("md5").update(s).digest("hex");
function corpo(sql, nome) {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert(i >= 0, `${nome} nao encontrada`);
  const abre = sql.indexOf("AS $function$", i) + "AS $function$".length;
  return sql.slice(abre, sql.indexOf("$function$;", abre));
}
const CORPO = corpo(migration, "privacidade_da_loja_para_a_gestao");
const MD5 = md5(CORPO);
const sem_comentario_de_linha = (s) =>
  s
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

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

Deno.test("a funcao nova: STABLE, SECURITY DEFINER, search_path fixo, p_chave text -> jsonb; REVOKE de todos e GRANT so a anon e authenticated (nunca PUBLIC nem service_role)", () => {
  const c = codigo(migration);
  assertStringIncludes(
    c,
    "CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(p_chave text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS",
  );
  assertStringIncludes(
    c,
    "REVOKE ALL ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) FROM PUBLIC, anon, authenticated, service_role;",
  );
  assertStringIncludes(
    c,
    "GRANT EXECUTE ON FUNCTION public.privacidade_da_loja_para_a_gestao(text) TO anon, authenticated;",
  );
  // So um GRANT, e a nenhum outro papel.
  assertEquals(c.split("GRANT EXECUTE ON FUNCTION").length, 2);
  // (sem a flag i: "public." do nome do schema nao e' o papel PUBLIC)
  assert(
    !/GRANT[^;]*\b(PUBLIC|service_role)\b/.test(c.replace(/REVOKE[^;]*;/g, "")),
  );
  // O comentario da funcao existe e diz a regra (chave propria, so a idade, POST).
  const com =
    /COMMENT ON FUNCTION public\.privacidade_da_loja_para_a_gestao\(text\) IS '([^']*)';/.exec(
      migration,
    );
  assert(com, "COMMENT ON FUNCTION da porta");
  for (const t of [
    "chave PROPRIA",
    "nao_autorizado",
    "dias_do_mais_antigo",
    "POST",
  ])
    assertStringIncludes(com[1], t);
});

Deno.test("a fechadura e' a MESMA da porta unica do plano (assinatura_da_loja_gravar): hash da chave contra o hash guardado, antes de ler qualquer pedido, mesma excecao para todos os casos", () => {
  // As tres linhas da fechadura sao literais da 20261399998000 (a porta que a gestao ja usa): se uma mudar la, esta tem de mudar junto, de proposito.
  for (const linha of [
    "SELECT k.chave_hash INTO v_guardado FROM public.assinatura_da_loja_chave k WHERE k.id = 1;",
    "v_enviado := encode(sha256(convert_to(COALESCE(p_chave, ''), 'UTF8')), 'hex');",
    "IF v_guardado IS NULL OR p_chave IS NULL OR p_chave = '' OR v_enviado <> v_guardado THEN",
    "RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';",
  ]) {
    assertStringIncludes(CORPO, linha, `a fechadura: ${linha}`);
    assertStringIncludes(
      porta_unica,
      linha,
      `a 20261399998000 tem a mesma linha: ${linha}`,
    );
  }
  // A recusa vem ANTES de qualquer leitura de pedido, e so ha UMA excecao de recusa.
  const corpoCodigo = sem_comentario_de_linha(CORPO);
  const iRecusa = corpoCodigo.indexOf("RAISE EXCEPTION 'nao_autorizado'");
  const iLeitura = corpoCodigo.indexOf("FROM public.pedidos_de_privacidade");
  assert(iRecusa > 0 && iLeitura > iRecusa, "autentica ANTES de ler pedido");
  assertEquals(
    corpoCodigo.split("RAISE EXCEPTION").length,
    2,
    "uma so excecao: o motivo da recusa nunca se diferencia",
  );
  assert(
    !/USING[^;]*(DETAIL|HINT)/i.test(corpoCodigo),
    "a recusa nao traz DETAIL nem HINT",
  );
});

Deno.test("so le duas tabelas (a do hash e a de pedidos), de pedidos so situacao e criado_em; devolve UM inteiro (ou null) e nada mais: sem contagem, id, nome, e-mail ou tipo", () => {
  const c = sem_comentario_de_linha(CORPO);
  const lidas = [...c.matchAll(/\b(?:FROM|JOIN)\s+([a-z_.]+)/gi)].map(
    (m) => m[1],
  );
  assertEquals([...new Set(lidas)].sort(), [
    "public.assinatura_da_loja_chave",
    "public.pedidos_de_privacidade",
  ]);
  const colunas = [
    ...new Set([...c.matchAll(/\bpp\.([a-z_]+)/g)].map((m) => m[1])),
  ].sort();
  assertEquals(colunas, ["criado_em", "situacao"]);
  assert(!/\bcount\s*\(/i.test(c), "nenhuma contagem");
  assertStringIncludes(
    c,
    "RETURN jsonb_build_object('dias_do_mais_antigo', v_dias);",
  );
  assertEquals(
    c.split("jsonb_build_object").length,
    2,
    "uma so montagem de resposta",
  );
  // So o pedido ABERTO, o MAIS ANTIGO, em dias COMPLETOS (floor sobre 86400), nulo sem pedido (v_dias so recebe valor dentro do IF NOT NULL).
  assertEquals(c.split("pp.situacao = 'aberto'").length, 2);
  assertEquals(c.split("min(pp.criado_em)").length, 2);
  assertEquals(c.split("/ 86400").length, 2);
  assertStringIncludes(
    c,
    "floor(extract(epoch FROM (now() - v_mais_antigo)) / 86400)::integer",
  );
  assertStringIncludes(c, "IF v_mais_antigo IS NOT NULL THEN");
  // Data infinita ou futura nunca da erro: -infinity e' tratado ANTES da conta, e o futuro/+infinity tambem (a conta so roda no ramo finito do passado).
  const iMenos = c.indexOf("v_mais_antigo = '-infinity'::timestamptz");
  const iFuturo = c.indexOf("v_mais_antigo >= now()");
  const iConta = c.indexOf("floor(extract(epoch");
  assert(
    iMenos > 0 && iFuturo > iMenos && iConta > iFuturo,
    "-infinity e futuro tratados antes da conta",
  );
  assertStringIncludes(c, "v_dias := 2147483647;");
});

Deno.test("aditiva: nao escreve dado nem apaga objeto, nao cria tabela, politica, gatilho nem grant de tabela; UMA funcao nova e nenhuma existente recriada", () => {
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
    ["public.privacidade_da_loja_para_a_gestao"],
  );
});

Deno.test("saude_da_loja() (leitura PUBLICA) NAO muda e NAO diz privacidade: a migration so a olha (pre e pos-voo), e nenhum arquivo de migration da arvore tem privacidade_dias fora dos guardas", () => {
  const c = codigo(migration);
  // Nenhum comando que mude a leitura publica.
  assert(
    !/(CREATE (OR REPLACE )?FUNCTION|ALTER FUNCTION|DROP FUNCTION|GRANT[^;]*ON FUNCTION|REVOKE[^;]*ON FUNCTION|COMMENT ON FUNCTION)\s+public\.saude_da_loja/i.test(
      c,
    ),
    "a migration nao muda saude_da_loja",
  );
  // Quem define saude_da_loja() segue sendo so a 1500 e a 1695 (a 1703 nao entra na lista).
  const dir = `${RAIZ}/supabase/migrations`;
  const definem = [];
  const comNumero = [];
  for (const e of Deno.readDirSync(dir)) {
    if (!e.name.endsWith(".sql")) continue;
    const t = Deno.readTextFileSync(`${dir}/${e.name}`);
    if (/privacidade_dias/.test(t)) comNumero.push(e.name);
    if (e.name.startsWith("rollback-manual-")) continue;
    if (
      /CREATE (OR REPLACE )?FUNCTION public\.saude_da_loja ?\(/i.test(
        norm(removerRuido(t)),
      )
    )
      definem.push(e.name);
  }
  assertEquals(definem.sort(), [NOME_1500, NOME_1695]);
  assertEquals(
    comNumero.sort(),
    [NOME, `rollback-manual-${NOME}`]
      .filter((n) => /privacidade_dias/.test(LER(n)))
      .sort(),
    "so os guardas da 1703 (e o comentario do rollback, se citar) falam em privacidade_dias",
  );
  // O corpo vigente da saude_da_loja e' o da 1695 e o pre-voo/pos-voo o guardam sem copia: a 254b o pina por md5.
  assertEquals(md5(corpo(m1695, "saude_da_loja")), MD5_SAUDE_1695);
  assertStringIncludes(
    norm(migration),
    "position('privacidade_dias' IN p.prosrc) FROM pg_proc p WHERE p.oid = v_oid) > 0 THEN RAISE EXCEPTION 'B1_BASELINE_DIVERGENT",
  );
  assertStringIncludes(
    norm(migration),
    "position('privacidade_dias' IN p.prosrc) FROM pg_proc p WHERE p.oid = v_saude) > 0 THEN RAISE EXCEPTION 'B2_POSVOO_DIVERGENTE",
  );
  // A lista de portas abertas nao diz que saude_da_loja traz o numero.
  const portas = JSON.parse(
    Deno.readTextFileSync(
      `${RAIZ}/tests/banco/portas-do-visitante-permitidas.json`,
    ),
  );
  const saude = portas.funcoes.find(
    (f) => f.funcao === "public.saude_da_loja()",
  );
  assert(
    saude && !/privacidade/i.test(saude.porque),
    "a porta publica da saude nao fala em privacidade",
  );
});

Deno.test("o comentario do prazo diz so o que a lei diz: 15 dias da declaracao (art. 19, II), exclusao e correcao remetem a regulamento (art. 18, par. 5), e vale a promessa da tela da loja", () => {
  const cab = migration.split("SET LOCAL lock_timeout")[0];
  assertStringIncludes(cab, "art. 19, II");
  assertStringIncludes(cab, "art. 18");
  assertStringIncludes(cab, "regulamento");
  assertStringIncludes(cab, "NAO afirma nenhum prazo legal de exclusao");
  assertStringIncludes(cab, "PROMESSA de 15 dias que a tela da loja faz");
  assert(
    !/prazo legal de 15 dias/i.test(cab),
    "nao chama de prazo legal o que e' promessa da tela",
  );
  // A promessa da tela e' mesmo 15 (a fonte unica dos textos).
  const textos = Deno.readTextFileSync(
    `${RAIZ}/src/config/textos-de-privacidade.ts`,
  );
  assertStringIncludes(textos, "PRAZO_DE_RESPOSTA_EM_DIAS = 15");
});

Deno.test("o md5 do corpo esta no cabecalho, no pre-voo e no pos-voo da migration, no rollback e nas fichas; nenhum hash de corpo de saude_da_loja entra nesta migration", () => {
  assertEquals(
    migration.split(MD5).length - 1,
    3,
    "md5: cabecalho, pre-voo e pos-voo",
  );
  assertStringIncludes(migration, `IS DISTINCT FROM '${MD5}'`);
  assertEquals(
    rollback.split(MD5).length - 1,
    2,
    "md5 no rollback: cabecalho e pre-voo",
  );
  assertStringIncludes(rollback, `IS DISTINCT FROM '${MD5}'`);
  assert(
    !migration.includes("f606379a070efd4ec8e242a7490680f5"),
    "o hash do rascunho antigo nao existe mais",
  );
});

Deno.test("pre-voo fail-closed e pos-voo que CHAMA a porta com chave nula, vazia e errada: papeis, tabela da chave, pedidos, sobrecarga, corpo, atributos, ACL, dono e a leitura publica", () => {
  for (const trecho of [
    "RAISE EXCEPTION 'B1_BASELINE_DIVERGENT: faltam os papeis anon, authenticated ou service_role.'",
    "public.assinatura_da_loja_chave nao existe ou nao tem a forma da 20261399998000",
    "'chave_hash:text:true,criada_em:timestamp with time zone:true,id:smallint:true'",
    "public.pedidos_de_privacidade nao tem as colunas situacao (text) e criado_em (timestamptz)",
    "privacidade_da_loja_para_a_gestao tem sobrecarga em public",
    "existe em public com outra assinatura",
    "ja existe com corpo desconhecido",
    "ja diz privacidade_dias",
    "B2_POSVOO_DIVERGENTE: corpo vivo de privacidade_da_loja_para_a_gestao",
    "pg_get_function_identity_arguments(p.oid) = 'p_chave text'",
    "p.proconfig = ARRAY['search_path=public, pg_temp']::text[]",
    "alcancavel por PUBLIC",
    "has_function_privilege('service_role', v_oid, 'EXECUTE')",
    "ARRAY['public.assinatura_da_loja_chave', 'public.pedidos_de_privacidade'] LOOP",
    "ARRAY['(nula)', '', 'chave-que-ninguem-tem'] LOOP",
    "EXCEPTION WHEN SQLSTATE '42501' THEN",
    "a porta aceitou a chave",
  ])
    assertStringIncludes(norm(migration), norm(trecho), trecho);
  assertStringIncludes(migration, "NOTIFY pgrst, 'reload schema';");
  // O pre-voo vem antes da funcao e o pos-voo depois dela.
  const iPre = migration.indexOf("DO $preflight_20261705000000$");
  const iFn = migration.indexOf(
    "CREATE OR REPLACE FUNCTION public.privacidade_da_loja_para_a_gestao(",
  );
  const iPos = migration.indexOf("DO $posvoo_20261705000000$");
  assert(iPre > 0 && iFn > iPre && iPos > iFn);
});

Deno.test("rollback: so derruba a funcao nova (DROP FUNCTION IF EXISTS), recusa corpo alheio, sobrecarga e outra assinatura, confere que sumiu e nao toca saude_da_loja nem dado", () => {
  const c = codigo(rollback);
  assertEquals(
    [...c.matchAll(/DROP\s+[A-Z]+\s+(?:IF EXISTS\s+)?([a-z_.]+)/gi)].map(
      (m) => m[1],
    ),
    ["public.privacidade_da_loja_para_a_gestao"],
  );
  assertStringIncludes(
    c,
    "DROP FUNCTION IF EXISTS public.privacidade_da_loja_para_a_gestao(text);",
  );
  assert(
    !/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|TRUNCATE|CASCADE|ALTER\s+TABLE|CREATE\s+)/i.test(
      c,
    ),
    "o rollback so derruba",
  );
  assert(!/saude_da_loja/i.test(c), "o rollback nao toca saude_da_loja");
  for (const t of [
    "sobrecarga",
    "outra assinatura",
    "nao e o corpo da 20261705000000",
    "B1_BASELINE_DIVERGENT",
    "B2_POSVOO_DIVERGENTE",
  ])
    assertStringIncludes(norm(rollback), t);
  const iPre = rollback.indexOf("DO $preflight_rollback_20261705000000$");
  const iDrop = rollback.indexOf("\nDROP FUNCTION IF EXISTS");
  const iPos = rollback.indexOf("DO $posvoo_rollback_20261705000000$");
  assert(iPre > 0 && iDrop > iPre && iPos > iDrop);
});

Deno.test("numeracao: o numero 20261705 e so desta; esta vem depois da porta unica (a tabela da chave) e da tabela de pedidos de privacidade", () => {
  const dir = `${RAIZ}/supabase/migrations`;
  const com1703 = [];
  for (const e of Deno.readDirSync(dir))
    if (e.name.endsWith(".sql") && e.name.startsWith("20261705"))
      com1703.push(e.name);
  assertEquals(
    com1703.filter((n) => !n.startsWith("rollback-manual-")),
    [NOME],
  );
  const numero = (n: string) => BigInt(n.slice(0, n.indexOf("_")));
  assert(numero(NOME) > numero(NOME_PORTA_UNICA));
  const NOME_PEDIDOS = [...Deno.readDirSync(dir)]
    .map((e) => e.name)
    .find((n) => n.startsWith("20261238000000_"));
  assert(NOME_PEDIDOS && numero(NOME) > numero(NOME_PEDIDOS));
  // O cabecalho cita as dependencias.
  assertStringIncludes(migration, "20261399998000");
  assertStringIncludes(migration, "20261238000000");
});

Deno.test("fichas 254a/254b: so catalogo (nao le linha do hash nem pedido, nao chama funcao), rol fechado de 6 linhas igual aos rotulos do SQL; hashes certos", () => {
  const hashesDe = (sql) =>
    [...sql.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]);
  assertEquals(
    [...new Set(hashesDe(CONSULTA(A254)))],
    [MD5],
    "254a so conhece o corpo da funcao nova",
  );
  assertEquals(
    [...new Set(hashesDe(CONSULTA(B254)))].sort(),
    [MD5, MD5_SAUDE_1695].sort(),
    "254b conhece o corpo da funcao nova (reaplicacao) e o vigente da saude_da_loja",
  );
  const sem = (s) => sem_comentario_de_linha(s);
  for (const [nome, sql] of [
    [A254, CONSULTA(A254)],
    [B254, CONSULTA(B254)],
  ]) {
    const cod = codigo(sem(sql));
    // Nao le linha de tabela nenhuma: so pg_attribute / pg_proc / pg_class / pg_roles (catalogo). Nenhum FROM em tabela de aplicacao.
    const de = [...cod.matchAll(/\bFROM\s+([a-z_.]+)/gi)].map((m) => m[1]);
    for (const t of de)
      assert(
        /^pg_/.test(t) ||
          t === "aclexplode" ||
          t === "fn" ||
          t === "premissas" ||
          t === "saude" ||
          t === "itens",
        `${nome}: le ${t}, que nao e catalogo nem CTE`,
      );
    assert(
      !/\bFROM\s+public\./i.test(cod),
      `${nome}: nao le tabela de aplicacao`,
    );
    assert(
      !/privacidade_da_loja_para_a_gestao\s*\(\s*['$]/i.test(cod),
      `${nome}: nao chama a porta`,
    );
    assert(
      !/\bsaude_da_loja\s*\(\s*\)\s*(AS|;|\))/i.test(
        cod.replace(/to_regprocedure\('public\.saude_da_loja\(\)'\)/g, ""),
      ),
      `${nome}: nao chama saude_da_loja`,
    );
    // O rol (rotulos) do SQL e' o do conferir-banco: 6 linhas.
    const rotulos = [
      ...sql.matchAll(/SELECT '([^']+)',\s*(?:'[^']*',|\n)/g),
    ].map((m) => m[1]);
    assertEquals(
      [...rotulos].sort(),
      [...CONF.ROL_FECHADO_POR_CONSULTA[nome]].sort(),
      `${nome}: rotulos do SQL = rol fechado`,
    );
    assertEquals(CONF.ROL_FECHADO_POR_CONSULTA[nome].length, 6);
    assertEquals(CONF.contarStatements(sql), 1, `${nome}: um statement so`);
  }
  assertEquals(
    CONF.ROL_FECHADO_POR_CONSULTA[A254],
    CONF.ROL_FECHADO_POR_CONSULTA[B254],
  );
});

Deno.test("registro: canais-de-backend (lote unico, 254a depois / 254b antes, ADITIVO), db-apply, menu do conferir-banco-da-loja, caminhos do rpc-ci, lista de portas abertas, release, nivel exigido e LEIA-ME", async () => {
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes("20261705000000"),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, ["20261705000000"]);
  assertEquals(lotes[0].consulta, A254);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B254);
  assert(
    !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]),
  );
  assertStringIncludes(lotes[0]._comentario, MD5);
  assertStringIncludes(lotes[0]._comentario, "saude_da_loja() NAO e tocada");
  // Vem DEPOIS do lote da 20261695000000 (lotes novos vao no fim, sem reordenar).
  const i1695 = canais.provasDeObjetos.findIndex((l) =>
    (l.versoes ?? []).includes("20261695000000"),
  );
  const i1703 = canais.provasDeObjetos.findIndex((l) =>
    (l.versoes ?? []).includes("20261705000000"),
  );
  assert(i1695 >= 0 && i1703 > i1695);
  const menu = (
    await Deno.readTextFile(
      `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
    )
  ).replace(/\r/g, "");
  for (const f of [A254, B254]) assertStringIncludes(menu, `- ${f}\n`);
  const rpc = (
    await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`)
  ).replace(/\r/g, "");
  for (const f of [A254, B254])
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
    "a-gestao-le-ha-quantos-dias-o-pedido-de-privacidade-espera-viva.cjs",
  );
  const apply = await Deno.readTextFile(`${RAIZ}/scripts/db-apply.cjs`);
  assert(
    new RegExp(`"${NOME}":\\s*\\[`).test(apply),
    "db-apply: VERIFICACOES conhece a migration",
  );
  const release = await Deno.readTextFile(
    `${RAIZ}/scripts/frota/publicar-release.mjs`,
  );
  for (const f of [A254, B254]) assertStringIncludes(release, `"${f}",`);
  const nivel = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/src/hospedagem/nivel-exigido.json`),
  );
  // >=, nao ==: outras migrations entram por cima desta e sobem o nivel; o JSON == calculo e do teste do nivel exigido.
  assert(nivel.nivel >= 20261705000000);
  // A porta esta na lista das funcoes abertas, com o que ela e' (anon e authenticated; leitura; SECURITY DEFINER).
  const portas = JSON.parse(
    await Deno.readTextFile(
      `${RAIZ}/tests/banco/portas-do-visitante-permitidas.json`,
    ),
  );
  const minha = portas.funcoes.filter(
    (f) =>
      f.funcao === "public.privacidade_da_loja_para_a_gestao(p_chave text)",
  );
  assertEquals(minha.length, 1);
  assertEquals(minha[0].executa, ["anon", "authenticated"]);
  assertEquals(minha[0].tipo, "leitura");
  assertEquals(minha[0].secdef, true);
  assertStringIncludes(minha[0].porque, "20261705000000");
});

Deno.test("o contrato para a gestao esta no runbook (nome da funcao, POST com a chave no corpo, resposta, recusa)", async () => {
  const doc = (
    await Deno.readTextFile(`${RAIZ}/docs/runbooks/assinatura-da-loja.md`)
  ).replace(/\r/g, "");
  for (const t of [
    "privacidade_da_loja_para_a_gestao",
    "/rest/v1/rpc/privacidade_da_loja_para_a_gestao",
    "dias_do_mais_antigo",
    "nao_autorizado",
    "20261705000000",
  ])
    assertStringIncludes(doc, t);
});
