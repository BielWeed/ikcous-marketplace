import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

// 20261692000000 — os avisos da cliente não afirmam o que não se sabe (lote 791, fichas 245b/245a).
// (a) o sino do pagamento depois do cancelamento troca "a loja já foi avisada" pela promessa do e-mail do mesmo caso;
// (b) o reembolso de devolução que vira 'falhou' avisa a cliente UMA vez (gatilho novo em order_refunds).
// O comportamento é provado no Postgres efêmero (tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs); aqui, o texto.

const versao = "20261692000000";
const nome = `${versao}_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql`;
const antes = "245b-antes-os-avisos-da-cliente-nao-afirmam-base-vigente";
const depois = "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado";
const PROVA = "tests/banco/os-avisos-da-cliente-nao-afirmam-viva.cjs";
const FRASE_ANTIGA = "A loja já foi avisada e vai resolver isso com você.";
const MSG_PROBLEMA =
  "Houve um problema no reembolso da sua devolução. A loja vai entrar em contato.";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const existe = (caminho: string) => {
  try {
    return Deno.statSync(new URL(`../${caminho}`, import.meta.url)).isFile;
  } catch (erro) {
    if (erro instanceof Deno.errors.NotFound) return false;
    throw erro;
  }
};

/** A ÚLTIMA definição de `fn` num texto: do CREATE (em começo de linha) ao fechamento do corpo. */
function definicao(sql: string, fn: string): string | null {
  const cabeca = `\nCREATE OR REPLACE FUNCTION public.${fn}(`;
  const ultima = `\n${sql}`.lastIndexOf(cabeca);
  if (ultima < 0) return null;
  const resto = sql.slice(ultima);
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)\n/.exec(resto);
  assert.ok(abre, `${fn}: sem AS $tag$`);
  const fecha = resto.indexOf(`\n${abre[1]};`, abre.index + abre[0].length);
  assert.ok(fecha > 0, `${fn}: corpo sem fechamento`);
  return resto.slice(0, fecha + abre[1].length + 2);
}
const corpo = (def: string) => {
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)/.exec(def);
  assert.ok(abre);
  const ini = abre.index + abre[0].length;
  return def.slice(ini, def.indexOf(abre[1], ini));
};

/** O corpo VIVO antes desta: a última migration ANTERIOR que define a função. */
function vivoAntes(fn: string): { arquivo: string; def: string } {
  const nomes = [
    ...Deno.readDirSync(new URL("../supabase/migrations/", import.meta.url)),
  ]
    .filter(
      (e) => e.isFile && /^\d{13,14}_.*\.sql$/.test(e.name) && e.name < nome,
    )
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const arquivo of nomes) {
    const def = definicao(ler(`supabase/migrations/${arquivo}`), fn);
    if (def !== null) return { arquivo, def };
  }
  throw new Error(`${fn}: nenhuma definição anterior`);
}

/** A promessa do e-mail do MESMO caso (pagamento depois do cancelamento): a frase do segundo parágrafo. */
function promessaDoEmail(): string {
  const ts = ler("supabase/functions/_shared/efeitos-do-pagamento.ts");
  const ini = ts.indexOf("export function htmlDoAvisoDePagamentoAtrasado(");
  assert.ok(ini > 0, "o e-mail de pagamento atrasado sumiu");
  const trecho = ts.slice(ini, ts.indexOf("\n}\n", ini));
  const m = /(A loja vai entrar em contato para resolver \([^)]*\)\.)/.exec(
    trecho,
  );
  assert.ok(m, "a promessa do e-mail mudou de forma: revise o sino junto");
  return m[1];
}

Deno.test("1692: migration transacional pelo aplicador, aditiva, reaplicável e sem apagar dado", () => {
  assert.ok(existe(`supabase/migrations/${nome}`), "falta a migration 1692");
  assert.ok(existe(`supabase/migrations/rollback-manual-${nome}`));
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  const require = createRequire(import.meta.url);
  const {
    avaliarFase0,
    removerRuido,
  } = require("../scripts/db-prove-rollback.cjs");
  const fase0 = avaliarFase0({
    sqlMigration: sql,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.deepEqual(fase0.motivos, []);
  assert.match(sql, /^SET LOCAL lock_timeout = '5s';$/m);
  assert.match(rollback, /^SET LOCAL lock_timeout = '5s';$/m);
  // Fora dos corpos nada se apaga nem se escreve; o gatilho entra por CREATE OR REPLACE.
  assert.doesNotMatch(
    removerRuido(sql),
    /\bDROP\b|\bDELETE\b|\bTRUNCATE\b|\bALTER TABLE\b|\bINSERT\b|\bUPDATE\s+public\./i,
  );
  assert.match(
    sql,
    /^CREATE OR REPLACE TRIGGER tr_order_refunds_avisa_reembolso_com_problema$/m,
  );
  assert.doesNotMatch(
    rollback,
    /\b(?:DELETE FROM|TRUNCATE|CASCADE|DROP TABLE)\b/i,
  );
  // O rollback desliga só os avisos futuros: o gatilho cai antes da função; o histórico do sino fica.
  assert.match(
    rollback,
    /DROP TRIGGER IF EXISTS tr_order_refunds_avisa_reembolso_com_problema ON public\.order_refunds;\nDROP FUNCTION IF EXISTS public\.devolucao_avisa_reembolso_com_problema\(\);/,
  );
});

Deno.test("1692 (a): o sino do pagamento depois do cancelamento é o corpo VIVO com SÓ a frase trocada pela promessa do e-mail", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const vivo = vivoAntes("notifica_cliente_de_mudanca_de_pagamento");
  assert.equal(vivo.arquivo, "20261027000000_o_pagamento_avisa_o_cliente.sql");
  assert.equal(vivo.def.split(FRASE_ANTIGA).length - 1, 1);
  const promessa = promessaDoEmail();
  assert.equal(
    promessa,
    "A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago).",
  );
  const novo = definicao(sql, "notifica_cliente_de_mudanca_de_pagamento");
  assert.ok(novo, "a migration não redefine o sino do pagamento");
  assert.equal(
    sql.split("FUNCTION public.notifica_cliente_de_mudanca_de_pagamento(")
      .length - 1,
    1,
  );
  assert.equal(
    novo,
    vivo.def.replace(FRASE_ANTIGA, promessa),
    "algo além da frase mudou",
  );
  assert.ok(
    !novo.includes("avisada"),
    "o sino não afirma que a loja foi avisada",
  );
  // Título, tipo e o ramo 'pago' seguem; o rollback e as fichas citam os dois corpos.
  assert.ok(
    novo.includes("'warning', 'Pagamento recebido após o cancelamento',"),
  );
  const hVivo = md5(corpo(vivo.def));
  const hNovo = md5(corpo(novo));
  assert.notEqual(hVivo, hNovo);
  assert.ok(sql.includes(`NOT IN ('${hVivo}', '${hNovo}')`), "pré-voo");
  assert.ok(sql.includes(`IS DISTINCT FROM '${hNovo}'`), "pós-voo");
  const a = ler(`scripts/publicacao/consultas/${depois}.sql`);
  const b = ler(`scripts/publicacao/consultas/${antes}.sql`);
  assert.ok(a.includes(`'${hNovo}'`) && !a.includes(hVivo));
  assert.ok(b.includes(`'${hVivo}'`) && !b.includes(hNovo));
});

Deno.test("1692: o rollback devolve, byte a byte, o corpo vivo do sino do pagamento e tira só o que esta criou", () => {
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  const sql = ler(`supabase/migrations/${nome}`);
  const vivo = vivoAntes("notifica_cliente_de_mudanca_de_pagamento");
  assert.equal(
    definicao(rollback, "notifica_cliente_de_mudanca_de_pagamento"),
    vivo.def,
    "o rollback não é o corpo vivo",
  );
  const hVivo = md5(corpo(vivo.def));
  const hNovo = md5(
    corpo(definicao(sql, "notifica_cliente_de_mudanca_de_pagamento") ?? ""),
  );
  assert.ok(rollback.includes(`NOT IN ('${hVivo}', '${hNovo}')`));
  assert.ok(rollback.includes(`IS DISTINCT FROM '${hVivo}'`));
  const hAviso = md5(
    corpo(definicao(sql, "devolucao_avisa_reembolso_com_problema") ?? ""),
  );
  assert.ok(
    rollback.includes(`<> '${hAviso}'`),
    "o rollback confere o corpo da função que tira",
  );
  // Nenhuma outra função ou gatilho sai: só os dois objetos desta.
  assert.deepEqual(
    [...rollback.matchAll(/^DROP (\w+) IF EXISTS ([^\s;(]+)/gm)].map(
      (m) => `${m[1]} ${m[2]}`,
    ),
    [
      "TRIGGER tr_order_refunds_avisa_reembolso_com_problema",
      "FUNCTION public.devolucao_avisa_reembolso_com_problema",
    ],
  );
});

Deno.test("1692 (b): o reembolso que falha avisa a cliente da devolução uma vez, sem mexer no dinheiro", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const def = definicao(sql, "devolucao_avisa_reembolso_com_problema");
  assert.ok(def);
  assert.match(
    def,
    /RETURNS trigger\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '250ms'/,
  );
  const c = corpo(def);
  // Só a devolução concluída com reembolso pelo Mercado Pago que aponta para a linha.
  assert.match(
    c,
    /WHERE d\.refund_id = NEW\.id\s+AND d\.status = 'concluida'\s+AND d\.resolucao_final = 'reembolso'\s+AND NOT d\.reembolso_manual/,
  );
  // Uma vez: nem depois do "ainda não foi liberado" da conclusão, nem na reemissão que falha de novo.
  assert.match(
    c,
    /n\.usuario_id = v_usuario\s+AND n\.dados ->> 'devolucao_id' = v_devolucao::text\s+AND n\.dados ->> 'evento' IN \('reembolso_nao_liberado', 'reembolso_com_problema'\)/,
  );
  assert.ok(
    c.includes(
      `PERFORM public.devolucao__avisar_reembolso(\n      v_devolucao, 'reembolso_com_problema', 'warning', 'Problema no reembolso',\n      '${MSG_PROBLEMA}');`,
    ),
  );
  // Sem valor e sem culpar ninguém.
  assert.doesNotMatch(MSG_PROBLEMA, /R\$|valor|Mercado Pago|culpa|erro/i);
  // Não escreve dinheiro nem status: o único efeito é o aviso pelo auxiliar.
  assert.doesNotMatch(c, /\bUPDATE\b|\bDELETE\b|\bINSERT\b/);
  assert.match(
    c,
    /EXCEPTION WHEN query_canceled OR OTHERS THEN\s+RAISE WARNING/,
  );
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.devolucao_avisa_reembolso_com_problema\(\) FROM PUBLIC, anon, authenticated, service_role;/,
  );
  // Só a virada para 'falhou': 'recusado' é também a linha substituída pelo "Já estornei" (dinheiro que a cliente já recebeu).
  assert.match(
    sql,
    /CREATE OR REPLACE TRIGGER tr_order_refunds_avisa_reembolso_com_problema\nAFTER UPDATE OF status ON public\.order_refunds\nFOR EACH ROW\nWHEN \(OLD\.status IS DISTINCT FROM NEW\.status AND NEW\.status = 'falhou'\)\nEXECUTE FUNCTION public\.devolucao_avisa_reembolso_com_problema\(\);/,
  );
  assert.ok(!c.includes("'recusado'"));
  const hAviso = md5(c);
  assert.ok(sql.includes(`<> '${hAviso}'`), "pré-voo aceita só o corpo desta");
  assert.ok(sql.includes(`= '${hAviso}'`), "pós-voo");
  assert.ok(
    ler(`scripts/publicacao/consultas/${depois}.sql`).includes(`'${hAviso}'`),
  );
  assert.ok(!ler(`scripts/publicacao/consultas/${antes}.sql`).includes(hAviso));
  // O auxiliar que esta chama é o da 20261225000000, conferido pelo hash no pré-voo e nas duas fichas.
  const aux = vivoAntes("devolucao__avisar_reembolso");
  assert.equal(
    aux.arquivo,
    "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
  );
  const hAux = md5(corpo(aux.def));
  assert.ok(sql.includes(`IS DISTINCT FROM '${hAux}'`));
  for (const ficha of [antes, depois])
    assert.ok(
      ler(`scripts/publicacao/consultas/${ficha}.sql`).includes(`'${hAux}'`),
    );
});

Deno.test("1692: fichas 245a/245b de rol fechado, o lote no portão, no CI e no aplicador", async () => {
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const rol = new Map<string, string[]>(
    Object.entries(ROL_FECHADO_POR_CONSULTA),
  );
  for (const [consulta, n] of [
    [depois, 6],
    [antes, 7],
  ] as const) {
    const ficha = ler(`scripts/publicacao/consultas/${consulta}.sql`);
    assert.equal(contarStatements(ficha), 1);
    const itens = rol.get(consulta);
    assert.ok(itens, `${consulta}: sem rol fechado`);
    assert.equal(itens.length, n);
    for (const item of itens)
      assert.ok(ficha.includes(`'${item}'`), `${consulta}: falta ${item}`);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.doesNotMatch(
      ficha.replace(/^\s*--[^\n]*\n/gm, ""),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${consulta}\n`,
      ),
    );
    assert.equal(
      ler(".github/workflows/rpc-ci.yml").split(
        `"scripts/publicacao/consultas/${consulta}.sql"`,
      ).length - 1,
      2,
      "a ficha dispara a prova no PR e na branch-base",
    );
  }
  // A 245a só lê catálogo; a 245b soma UMA contagem agregada (nunca devolve linha de devolução).
  const a = ler(`scripts/publicacao/consultas/${depois}.sql`);
  const b = ler(`scripts/publicacao/consultas/${antes}.sql`);
  assert.doesNotMatch(a, /\b(?:FROM|JOIN)\s+public\./i);
  assert.equal([...b.matchAll(/\b(?:FROM|JOIN)\s+public\./gi)].length, 2);
  assert.match(b, /SELECT count\(\*\) AS total\s+FROM public\.devolucoes d/);
  const { provasDeObjetos } = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  );
  const lote = provasDeObjetos.filter((p: { versoes: string[] }) =>
    p.versoes.includes(versao),
  );
  assert.equal(lote.length, 1);
  assert.deepEqual(lote[0].versoes, [versao]);
  assert.equal(lote[0].consulta, depois);
  assert.equal(lote[0].ausenciaConfirmadaPor, antes);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const rpc = ler(".github/workflows/rpc-ci.yml");
  assert.equal(
    rpc.split(`node tests/banco/rodar-isolado.cjs ${PROVA}`).length - 1,
    1,
    "a prova viva tem UM passo no job do dinheiro",
  );
  assert.ok(existe(PROVA));
  assert.ok(ler("tests/banco/LEIA-ME.md").includes(versao));
});

Deno.test("1692: scripts/db-apply.cjs confere as duas funções, cada marcador UMA vez no corpo desta", () => {
  const src = ler("scripts/db-apply.cjs");
  const inicio = new RegExp(`"${nome}":\\s*\\[`).exec(src);
  assert.ok(inicio, "sem entrada em VERIFICACOES (a migration sairia PULADA)");
  const resto = src.slice(inicio.index);
  const entrada = resto.slice(0, resto.search(/\n {2}\],\n/));
  const sql = ler(`supabase/migrations/${nome}`);
  for (const fn of [
    "notifica_cliente_de_mudanca_de_pagamento",
    "devolucao_avisa_reembolso_com_problema",
  ]) {
    assert.ok(entrada.includes(`funcao: "${fn}"`), fn);
  }
  const marcadores = [
    ...entrada.matchAll(/texto:\s*\n?\s*"((?:[^"\\]|\\.)*)"/g),
  ].map((m) => m[1]);
  assert.equal(marcadores.length, 8);
  const corpos = {
    pagamento: corpo(
      definicao(sql, "notifica_cliente_de_mudanca_de_pagamento") ?? "",
    ),
    aviso: corpo(
      definicao(sql, "devolucao_avisa_reembolso_com_problema") ?? "",
    ),
  };
  for (const m of marcadores)
    assert.equal(
      corpos.pagamento.split(m).length - 1 + corpos.aviso.split(m).length - 1,
      1,
      `marcador fora do corpo ou repetido: ${m}`,
    );
  assert.ok(!/vezes:\s*[02-9]/.test(entrada), "todas as contagens são 1");
});
