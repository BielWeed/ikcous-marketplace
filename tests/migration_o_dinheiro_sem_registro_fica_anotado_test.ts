// @ts-nocheck
/* eslint-disable security/detect-non-literal-regexp, security/detect-object-injection --
 * Os RegExp vêm de nomes de lista do próprio repositório (TIPOS/ORIGENS lidos de pagamento-sem-registro.ts e colunas fixas deste teste) e
 * as chaves indexadas são constantes literais deste arquivo (A252, B252, NOME): nunca entrada de rede nem de terceiro. */
// O DINHEIRO SEM REGISTRO FICA ANOTADO — prova offline da 20261701000000, dos dois rollbacks, das consultas 252a/252b e do registro
// delas no portao (Lote 1 do plano "dinheiro pago no Mercado Pago que o app nao conhece", Fase A, 02/12/2026).
//
// O DEFEITO QUE ESTE TESTE FIXA: quando o banco volta de uma copia de seguranca, a venda paga depois da copia some; o Mercado Pago ja
// recebeu "ok" e nao avisa de novo. Em outros casos o pedido existe sem a cobranca gravada, ou nao foi confirmado. Hoje isso so vai para
// o LOG. A migration cria o REGISTRO que fica: a tabela fechada `pagamentos_sem_registro` e a porta `anotar_pagamento_sem_registro`
// (EXECUTE so do service_role), que as edges `webhook-mercadopago` e `reconciliar-pagamentos` chamam (PR #2428, _shared/pagamento-sem-registro.ts).
// A decisao real (papeis, 42501, nova/repetida, concorrencia, CHECKs, pre-voo, mutantes) fica com
// tests/banco/o-dinheiro-sem-registro-fica-anotado-viva.cjs (so no CI).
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
  contarStatements,
  ROL_FECHADO_POR_CONSULTA,
} = require("../scripts/publicacao/conferir-banco.cjs");
const { VERIFICACOES } = require("../scripts/db-apply.cjs");

const DIR = fromFileUrl(new URL(".", import.meta.url));
const RAIZ = `${DIR}..`;
const VERSAO = "20261701000000";
const NOME = `${VERSAO}_o_dinheiro_sem_registro_fica_anotado.sql`;
const LER = (n) =>
  Deno.readTextFileSync(`${RAIZ}/supabase/migrations/${n}`).replace(/\r/g, "");
const migration = LER(NOME);
const rollback = LER(`rollback-manual-${NOME}`);
const destrutivo = LER(`rollback-manual-destrutivo-${NOME}`);
const A252 = "252a-conferir-o-dinheiro-sem-registro-fica-anotado-aplicado";
const B252 = "252b-antes-o-dinheiro-sem-registro-fica-anotado-ausente";
const PROVA_VIVA = "tests/banco/o-dinheiro-sem-registro-fica-anotado-viva.cjs";
const CONSULTA = (n) =>
  Deno.readTextFileSync(
    `${RAIZ}/scripts/publicacao/consultas/${n}.sql`,
  ).replace(/\r/g, "");
const CODIGO_DA_EDGE = Deno.readTextFileSync(
  `${RAIZ}/supabase/functions/_shared/pagamento-sem-registro.ts`,
).replace(/\r/g, "");

const norm = (s) => s.replace(/\s+/g, " ").trim();
const codigo = (s) => norm(removerRuido(s));
const md5 = (s) => createHash("md5").update(s).digest("hex");
/** O corpo (entre `AS $function$` e `$function$;`) da funcao `nome`. */
function corpo(sql, nome) {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nome}(`);
  assert(i >= 0, `${nome} nao encontrada`);
  const abre = sql.indexOf("AS $function$", i) + "AS $function$".length;
  return sql.slice(abre, sql.indexOf("$function$;", abre));
}
/** O SQL sem os corpos entre `$tag$ ... $tag$` (funcoes e blocos DO): o que sobra e' o que roda "no nivel de cima". */
const semCorpos = (s) =>
  removerRuido(s).replace(/\$([A-Za-z_0-9]*)\$[\s\S]*?\$\1\$/g, "$$$1$ $$$1$");
const TAB = "public.pagamentos_sem_registro";
const FN = "public.anotar_pagamento_sem_registro";
const ASSINATURA = `${FN}(text, uuid, text, numeric, text)`;
const MD5_FN = md5(corpo(migration, FN));
/** A lista que o CODIGO da edge declara (a fonte do CHECK do banco): le-se do arquivo, nao se copia. */
function listaDaEdge(nome) {
  const m = CODIGO_DA_EDGE.match(
    new RegExp(`export const ${nome} = \\[([\\s\\S]*?)\\] as const;`),
  );
  assert(m, `${nome} nao encontrada em pagamento-sem-registro.ts`);
  return [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
}
const TIPOS = listaDaEdge("TIPOS_SEM_REGISTRO");
const ORIGENS = listaDaEdge("ORIGENS_SEM_REGISTRO");

Deno.test("a lista de tipos e de origens do banco e' EXATAMENTE a do codigo da edge (contrato entre os dois)", () => {
  assertEquals(TIPOS.length, 5);
  assertEquals(ORIGENS, ["webhook", "varredura", "reconciliacao"]);
  const c = codigo(migration);
  assertStringIncludes(
    c,
    `CONSTRAINT pagamentos_sem_registro_tipo_check CHECK (tipo IN (${TIPOS.map(() => "''").join(", ")}))`,
  );
  assertStringIncludes(
    migration,
    `CHECK (tipo IN (${TIPOS.map((t) => `'${t}'`).join(", ")}))`,
  );
  assertStringIncludes(
    migration,
    `CHECK (origem IN (${ORIGENS.map((o) => `'${o}'`).join(", ")}))`,
  );
});

Deno.test("avaliarFase0 nao recusa o par migration + rollback comum (nem o destrutivo)", () => {
  for (const sqlRollback of [rollback, destrutivo]) {
    const r = avaliarFase0({
      sqlMigration: migration,
      sqlRollback,
      temRollback: true,
    });
    assertEquals(r.recusado, false, `motivos: ${(r.motivos || []).join("; ")}`);
  }
});

Deno.test("nenhum dos tres arquivos abre ou fecha transacao de nivel superior (a transacao e' do aplicador); os tres tem lock_timeout e statement_timeout", () => {
  for (const [nome, sql] of [
    ["migration", migration],
    ["rollback comum", rollback],
    ["rollback destrutivo", destrutivo],
  ]) {
    const t = detectarTransacaoExplicita(removerRuido(sql));
    assertEquals(t.achados, [], `${nome} contem controle de transacao`);
    assertStringIncludes(sql, "SET LOCAL lock_timeout = '5s';");
    assertStringIncludes(sql, "SET LOCAL statement_timeout = '30s';");
  }
  // O cabecalho diz por que nao ha BEGIN/COMMIT e quem abre a transacao.
  assertStringIncludes(
    migration,
    "Sem BEGIN/COMMIT aqui (com eles o ROLLBACK da prova viraria no-op",
  );
});

Deno.test("a tabela nasce fechada: IF NOT EXISTS, chave so em mp_id, dinheiro em numeric(12,2), CHECKs, RLS ligada sem politica e REVOKE ALL dos 4 papeis, sem GRANT, sem FK", () => {
  const c = codigo(migration);
  assertStringIncludes(
    migration,
    "CREATE TABLE IF NOT EXISTS public.pagamentos_sem_registro (",
  );
  for (const coluna of [
    "mp_id text NOT NULL",
    "tipo text NOT NULL",
    "pedido_id uuid,",
    "valor numeric(12,2),",
    "origem text NOT NULL",
    "primeira_vez_em timestamptz NOT NULL",
    "ultima_vez_em timestamptz NOT NULL",
    "vezes integer NOT NULL",
    "resolvida_em timestamptz,",
  ])
    assertStringIncludes(c, coluna);
  // A chave da LINHA e' so mp_id (a emenda do critico de desenho): o tipo se atualiza, nunca vira outra linha para a mesma cobranca.
  assertStringIncludes(
    c,
    "CONSTRAINT pagamentos_sem_registro_pkey PRIMARY KEY (mp_id)",
  );
  assert(!/\bchave\b\s+text/i.test(c), "nao ha coluna chave separada");
  assertStringIncludes(
    c,
    "CONSTRAINT pagamentos_sem_registro_vezes_check CHECK (vezes >= 1)",
  );
  assertStringIncludes(
    c,
    "CONSTRAINT pagamentos_sem_registro_valor_check CHECK (valor IS NULL OR (valor >= 0 AND valor <= 9999999999.99))",
  );
  assertStringIncludes(
    c,
    "ALTER TABLE public.pagamentos_sem_registro ENABLE ROW LEVEL SECURITY;",
  );
  assertStringIncludes(
    c,
    "REVOKE ALL ON TABLE public.pagamentos_sem_registro FROM PUBLIC, anon, authenticated, service_role;",
  );
  assert(
    !/CREATE\s+POLICY/i.test(c),
    "nenhuma politica: a RLS sem politica e a segunda fechadura",
  );
  assert(!/GRANT\s+[^;]*\bON\s+TABLE\b/i.test(c), "nenhum GRANT de tabela");
  assert(!/FORCE\s+ROW\s+LEVEL/i.test(c), "sem FORCE (o dono da funcao grava)");
  assert(
    !/\bREFERENCES\b|\bFOREIGN\s+KEY\b/i.test(c),
    "pedido_id sem chave estrangeira de proposito: o pedido pode nao existir",
  );
  assert(
    !/\bDEFAULT\b/i.test(c.replace(/CREATE OR REPLACE FUNCTION[\s\S]*$/i, "")),
    "a tabela nao tem default: a funcao grava tudo",
  );
  assert(
    !/\b(real|double precision|float)\b/i.test(c),
    "dinheiro nunca em ponto flutuante",
  );
});

Deno.test("aditiva: no nivel de cima so ha CREATE, ALTER da tabela nova, REVOKE/GRANT, COMMENT e NOTIFY; nenhum DROP, UPDATE, DELETE, TRUNCATE, INSERT nem CASCADE fora de corpo", () => {
  const c = semCorpos(migration);
  assert(
    !/\b(INSERT\s+INTO|UPDATE\s|DELETE\s+FROM|TRUNCATE|DROP\s|CASCADE)\b/i.test(
      c,
    ),
    "a migration escreve dado ou apaga objeto no nivel de cima",
  );
  const alteradas = [...c.matchAll(/ALTER\s+TABLE\s+([a-z_.]+)/gi)].map(
    (m) => m[1],
  );
  assertEquals([...new Set(alteradas)], [TAB], "so ALTER da tabela nova");
  const criadas = [
    ...c.matchAll(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+([a-z_.]+)\(/gi),
  ].map((m) => m[1]);
  assertEquals(criadas, [FN], "a unica funcao criada e' a porta");
  const tabelas = [
    ...c.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-z_.]+)/gi),
  ].map((m) => m[1]);
  assertEquals(tabelas, [TAB], "a unica tabela criada e' a nova");
});

Deno.test("anotar: SECURITY DEFINER, VOLATILE, search_path fixo, assinatura que a edge chama; EXECUTE SO do service_role; upsert atomico por mp_id", () => {
  const c = codigo(migration);
  assertStringIncludes(
    c,
    `CREATE OR REPLACE FUNCTION ${FN}(p_tipo text, p_pedido_id uuid, p_mp_id text, p_valor numeric, p_origem text) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS`,
  );
  assertStringIncludes(
    c,
    `REVOKE ALL ON FUNCTION ${ASSINATURA} FROM PUBLIC, anon, authenticated, service_role;`,
  );
  assertStringIncludes(
    c,
    `GRANT EXECUTE ON FUNCTION ${ASSINATURA} TO service_role;`,
  );
  assertEquals(
    c.split(`GRANT EXECUTE ON FUNCTION ${ASSINATURA}`).length - 1,
    1,
    "um GRANT so",
  );
  // Os nomes dos 5 parametros sao os que a edge manda no rpc(): se um mudar de nome, o PostgREST responde 404 PGRST202.
  const chamada = CODIGO_DA_EDGE.slice(
    CODIGO_DA_EDGE.indexOf('rpc("anotar_pagamento_sem_registro"'),
  );
  const doCodigo = [
    ...chamada.slice(0, chamada.indexOf("}),")).matchAll(/\b(p_[a-z_]+):/g),
  ].map((m) => m[1]);
  assertEquals(doCodigo, [
    "p_tipo",
    "p_pedido_id",
    "p_mp_id",
    "p_valor",
    "p_origem",
  ]);
  const b = norm(corpo(migration, FN));
  assertStringIncludes(b, "ON CONFLICT (mp_id) DO UPDATE SET");
  assertStringIncludes(b, "RETURNING (xmax = 0)");
  assertStringIncludes(b, "THEN 'nova' ELSE 'repetida'");
  // o que o upsert preserva e o que ele atualiza
  assertStringIncludes(b, "tipo = EXCLUDED.tipo");
  assertStringIncludes(b, "valor = COALESCE(EXCLUDED.valor, t.valor)");
  assertStringIncludes(
    b,
    "pedido_id = COALESCE(EXCLUDED.pedido_id, t.pedido_id)",
  );
  assertStringIncludes(b, "vezes = t.vezes + 1");
  assertStringIncludes(
    b,
    "ultima_vez_em = GREATEST(t.ultima_vez_em, EXCLUDED.ultima_vez_em)",
  );
  const atualizacao = b.slice(b.indexOf("ON CONFLICT"));
  for (const intocada of ["resolvida_em", "primeira_vez_em", "origem", "mp_id"])
    assert(
      !new RegExp(`\\b${intocada}\\s*=`).test(atualizacao),
      `o upsert nao mexe em ${intocada}`,
    );
  // recusas sem gravar
  assertStringIncludes(
    b,
    "RAISE EXCEPTION 'valor_invalido' USING ERRCODE = '22023'",
  );
  for (const campo of ["p_tipo", "p_origem", "p_mp_id", "p_valor"])
    assertStringIncludes(b, `DETAIL = 'campo: ${campo}'`);
  for (const t of TIPOS) assertStringIncludes(b, `'${t}'`);
  for (const o of ORIGENS) assertStringIncludes(b, `'${o}'`);
});

Deno.test("pre-voo e pos-voo: primeiro comando depois dos SET LOCAL, B1/B2 com o md5 calculado do proprio arquivo; o pos-voo RODA a porta num bloco que se desfaz", () => {
  const iPre = migration.indexOf(`DO $preflight_${VERSAO}$`);
  const iTabela = migration.indexOf(
    "CREATE TABLE IF NOT EXISTS public.pagamentos_sem_registro",
  );
  const iPos = migration.indexOf(`DO $posvoo_${VERSAO}$`);
  assert(
    iPre > 0 && iTabela > iPre && iPos > iTabela,
    "pre-voo -> objetos -> pos-voo",
  );
  assertEquals(
    codigo(migration.slice(0, iPre))
      .replace(/SET LOCAL [^;]+;/g, "")
      .trim(),
    "",
    "nada alem de SET LOCAL antes do pre-voo",
  );
  const pre = migration.slice(iPre, iTabela);
  const pos = migration.slice(iPos);
  assertStringIncludes(pre, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(pos, "B2_POSVOO_DIVERGENTE");
  for (const parte of [pre, pos]) assertStringIncludes(parte, `'${MD5_FN}'`);
  // A ficha do cabecalho diz o md5 que o pos-voo exige.
  assertStringIncludes(migration.slice(0, iPre), MD5_FN);
  // O pos-voo chama a porta DUAS vezes (nova, depois repetida) e desfaz tudo com uma excecao propria; nada fica gravado.
  assertEquals(
    pos.split(":= public.anotar_pagamento_sem_registro(").length - 1,
    2,
    "duas chamadas",
  );
  assertStringIncludes(pos, "'nova'");
  assertStringIncludes(pos, "'repetida'");
  assertStringIncludes(pos, "SQLSTATE 'PZ701'");
  assertStringIncludes(pos, "ERRCODE = 'PZ701'");
  assertStringIncludes(migration, "NOTIFY pgrst, 'reload schema';");
});

Deno.test("rollback comum: tira SO a funcao (recusa corpo desconhecido) e MANTEM a tabela e as linhas; diz que a regra do corpo vivo nao se aplica", () => {
  const c = codigo(rollback);
  assertStringIncludes(c, `DROP FUNCTION IF EXISTS ${ASSINATURA};`);
  assert(!/DROP\s+TABLE/i.test(c), "o comum nao apaga a tabela");
  assert(
    !/\b(CASCADE|DELETE\s+FROM|TRUNCATE|INSERT\s+INTO|UPDATE\s+public\.)\b/i.test(
      c,
    ),
  );
  assertStringIncludes(rollback, "B1_BASELINE_DIVERGENT");
  assertStringIncludes(rollback, `'${MD5_FN}'`);
  assert(
    rollback.indexOf(`$preflight_rollback_${VERSAO}$`) <
      rollback.indexOf("DROP FUNCTION"),
    "pre-voo antes do DROP",
  );
  assertStringIncludes(rollback, `$conferencia_rollback_${VERSAO}$`);
  assertStringIncludes(
    migration,
    'a regra "rollback = corpo vivo byte a byte" NAO se aplica',
  );
});

Deno.test("rollback destrutivo: so com APAGAR, so depois do comum, recusa tabela de outra forma E linha pendente (resolvida_em nulo), sem CASCADE", () => {
  const c = codigo(destrutivo);
  assertStringIncludes(
    c,
    "DROP TABLE IF EXISTS public.pagamentos_sem_registro;",
  );
  assert(!/CASCADE|DROP\s+FUNCTION/i.test(c));
  assertStringIncludes(
    destrutivo,
    "app.confirmo_apagar_pagamentos_sem_registro",
  );
  assertStringIncludes(destrutivo, "'APAGAR'");
  assertStringIncludes(destrutivo, "ROLLBACK_COMUM_PRIMEIRO");
  assertStringIncludes(
    destrutivo,
    "PAGAMENTOS_SEM_REGISTRO_COM_PENDENCIA_ABERTA",
  );
  assertStringIncludes(destrutivo, "WHERE resolvida_em IS NULL");
  assert(
    destrutivo.indexOf(`DO $destrutivo_${VERSAO}$`) <
      destrutivo.indexOf("DROP TABLE"),
    "guarda antes do DROP",
  );
});

Deno.test("252a/252b: rol fechado (6 e 4 linhas) igual aos rotulos do SQL, UM statement, so catalogo (nenhuma linha lida, nenhuma porta chamada)", () => {
  const rolA = ROL_FECHADO_POR_CONSULTA[A252];
  const rolB = ROL_FECHADO_POR_CONSULTA[B252];
  assertEquals(rolA?.length, 6);
  assertEquals(rolB?.length, 4);
  for (const [nome, rol] of [
    [A252, rolA],
    [B252, rolB],
  ]) {
    const sql = CONSULTA(nome);
    assertEquals(new Set(rol).size, rol.length, `${nome}: rotulo repetido`);
    assertEquals(contarStatements(sql), 1, `${nome}: UM statement`);
    const rotulos = [...sql.matchAll(/SELECT '([^']+)', '(?:sim|nao)'/g)].map(
      (m) => m[1],
    );
    assertEquals(
      rotulos.sort(),
      [...rol].sort(),
      `${nome}: rotulos do SQL != rol`,
    );
    const cod = sql.replace(/--.*$/gm, "").replace(/'[^']*'/g, "''");
    assert(
      !/\b(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|TRUNCATE)\b/.test(
        cod,
      ),
      `${nome}: so leitura`,
    );
    assert(
      !/\bFROM\s+(public\.)?pagamentos_sem_registro\b/i.test(cod),
      `${nome}: nao le linha`,
    );
    assert(
      !/\banotar_pagamento_sem_registro\s*\(/.test(cod),
      `${nome}: nao chama a porta`,
    );
  }
  const hashes = [...CONSULTA(A252).matchAll(/'([0-9a-f]{32})'/g)].map(
    (m) => m[1],
  );
  assertEquals(hashes, [MD5_FN], "252a: o md5 da unica funcao desta migration");
});

Deno.test("lote de UMA migration em provasDeObjetos (252a depois, 252b antes) logo depois da 20261700, menu do conferir-banco-da-loja, os dois caminhos do rpc-ci, portao de rol fechado, a prova viva no job do dinheiro e o mapa do db-apply", async () => {
  const canais = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/scripts/frota/canais-de-backend.json`),
  );
  const lotes = canais.provasDeObjetos.filter((l) =>
    (l.versoes ?? []).includes(VERSAO),
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, [VERSAO]);
  assertEquals(lotes[0].consulta, A252);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B252);
  assert(
    !("backfillLedger" in lotes[0]) &&
      !("nuncaAplicar" in lotes[0]) &&
      !("soNosRefs" in lotes[0]) &&
      !("aplicarSozinho" in lotes[0]),
    "apply normal: nada de marca de apply sozinho nem de ledger",
  );
  // Anexado no fim quando entrou: logo depois do lote da 20261700000000 (lotes posteriores, como o da 20261705000000, vêm depois dele em ordem numérica).
  const i252 = canais.provasDeObjetos.findIndex((l) => l.consulta === A252);
  assert(i252 > 0, "lote da 20261701000000 ausente de provasDeObjetos");
  assertEquals(
    canais.provasDeObjetos[i252 - 1]?.consulta,
    "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado",
    "anexado logo depois do lote da 20261700000000",
  );
  for (const depois of canais.provasDeObjetos.slice(i252 + 1)) {
    for (const v of depois.versoes ?? []) {
      assert(
        BigInt(v) > BigInt(VERSAO),
        `lote depois da ${VERSAO} com versao anterior ou igual: ${v}`,
      );
    }
  }
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    new URL("../scripts/frota/publicar-release.mjs", import.meta.url).href
  );
  const menu = (
    await Deno.readTextFile(
      `${RAIZ}/.github/workflows/conferir-banco-da-loja.yml`,
    )
  ).replace(/\r/g, "");
  const rpc = (
    await Deno.readTextFile(`${RAIZ}/.github/workflows/rpc-ci.yml`)
  ).replace(/\r/g, "");
  for (const nome of [A252, B252]) {
    assert(
      CONSULTAS_DE_ROL_FECHADO.has(nome),
      `${nome} fora de CONSULTAS_DE_ROL_FECHADO`,
    );
    assertStringIncludes(menu, `          - ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length - 1,
      2,
      `${nome}: nos dois caminhos do rpc-ci`,
    );
  }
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
    "o-dinheiro-sem-registro-fica-anotado-viva.cjs",
  );
  // O db-apply confere, depois do COMMIT, que o corpo vivo da porta tem os marcadores da migration (sem entrada ele sai "PULADA").
  const entrada = VERIFICACOES[NOME];
  assert(
    Array.isArray(entrada) && entrada.length === 1,
    "entrada no mapa VERIFICACOES do db-apply",
  );
  assertEquals(entrada[0].funcao, "anotar_pagamento_sem_registro");
});

Deno.test("tipos: a tabela e a funcao estao em src/types/database.types.ts, com os 5 parametros que a edge manda", async () => {
  const tipos = (
    await Deno.readTextFile(`${RAIZ}/src/types/database.types.ts`)
  ).replace(/\r/g, "");
  for (const nome of [
    "pagamentos_sem_registro",
    "anotar_pagamento_sem_registro",
  ])
    assertStringIncludes(tipos, `\n      ${nome}: {`, `${nome} sem tipo`);
  const f = tipos.slice(
    tipos.indexOf("\n      anotar_pagamento_sem_registro: {"),
  );
  const args = f.slice(0, f.indexOf("Returns:"));
  for (const p of [
    "p_tipo: string",
    "p_pedido_id: string",
    "p_mp_id: string",
    "p_valor: number",
    "p_origem: string",
  ])
    assertStringIncludes(args, p);
});

Deno.test("o nivel exigido pelo codigo e' (no minimo) o desta migration: json e espelho .ts", async () => {
  const json = JSON.parse(
    await Deno.readTextFile(`${RAIZ}/src/hospedagem/nivel-exigido.json`),
  );
  const espelho = await Deno.readTextFile(
    `${RAIZ}/src/hospedagem/nivel-exigido.ts`,
  );
  assert(
    json.nivel >= Number(VERSAO),
    `nivel-exigido.json (${json.nivel}) < ${VERSAO}`,
  );
  assertStringIncludes(espelho, `export const NIVEL_EXIGIDO = ${json.nivel};`);
});

Deno.test("o runbook de producao conta o que a 20261701000000 faz e como ler as pendencias, sem prometer acao", async () => {
  const runbook = await Deno.readTextFile(
    `${RAIZ}/docs/runbooks/producao-unica-fonte.md`,
  );
  assertStringIncludes(runbook, VERSAO);
  assertStringIncludes(runbook, "pagamentos_sem_registro");
});
