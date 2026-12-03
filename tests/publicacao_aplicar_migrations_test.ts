// @ts-nocheck
/**
 * scripts/publicacao/aplicar-migrations.cjs — o passo "Prova, apply e
 * verificação" de .github/workflows/aplicar-migrations.yml, que até
 * af36f9a56 era um `node -e "…"` de ~455 linhas dentro do YAML (01/12/2026,
 * T1 do plano E2 "um disparo por versão": o job da frota precisa rodar o
 * MESMO apply sem passar pelo bash do workflow).
 *
 * Aqui o ARQUIVO roda de verdade, num `node` filho, com a raiz do repositório
 * como diretório atual (o mesmo do runner) e um `--require` que troca o
 * `fetch` por um falso (nenhuma rede) e anota, em ordem, cada leitura de
 * variável com TOKEN no nome e cada requisição. Nenhum segredo real: o filho
 * nasce com o ambiente LIMPO e um token inventado aqui mesmo.
 *
 * O CONTROLE da mudança de lugar (o corpo do arquivo é o `node -e` de
 * af36f9a56, com os escapes do bash desfeitos, ignorando espaço) só roda onde
 * o commit af36f9a56 existe no clone: no CI o checkout é raso e o caso
 * aparece como IGNORADO, nunca como verde. Ele prova a MUDANÇA DE LUGAR, e
 * desde a trava no banco (01/12/2026) prova também que a trava é a ÚNICA
 * mudança de lógica: o corpo, sem os blocos TRAVA_DO_BANCO_* e com a única
 * linha alterada desfeita (SUBSTITUICOES_DA_TRAVA), volta a ser o antigo.
 * Mudança de lógica nova entra na mesma disciplina (bloco marcado ou linha
 * listada), nunca apagando o controle.
 *
 * Como no CI esse controle não roda, a equivalência BYTE A BYTE foi provada
 * fora dele, pela revisão Opus de 01/12/2026: `cmp` do argumento que o bash
 * real entrega ao `node -e` de af36f9a56 contra as linhas 43–485 deste .cjs
 * (o corpo entre os marcadores CORPO_DO_APPLY_*).
 */
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const SCRIPT = join(RAIZ, "scripts/publicacao/aplicar-migrations.cjs");
const WORKFLOW = join(RAIZ, ".github/workflows/aplicar-migrations.yml");
const COMMIT_DO_NODE_E = "af36f9a56";
const M201 = "20261201000000_linha_nova_nasce_sob_autorizacao.sql";
const TOKEN_FALSO = "token-falso-do-teste";

/** Carregado no filho ANTES do script: troca o fetch e espia o ambiente. */
const PRELOAD = String.raw`
const fs = require("node:fs");
const registro = process.env.REGISTRO_DO_TESTE;
const cenario = process.env.CENARIO_DO_TESTE || "saudavel";
const anotar = (e) => fs.appendFileSync(registro, JSON.stringify(e) + "\n");
const envReal = process.env;
process.env = new Proxy(envReal, {
  get(alvo, chave) {
    if (typeof chave === "string" && /TOKEN/.test(chave)) {
      anotar({ tipo: "env", chave });
    }
    return alvo[chave];
  },
});
const SONDA = JSON.stringify([{
  sonda1: JSON.stringify({ isolamento: "repeatable read", somente_leitura: "on", pid: 123, agora: "2026-12-01 12:00:00+00", relogio: 1000.0 }),
  sonda2: JSON.stringify({ isolamento: "repeatable read", somente_leitura: "on", pid: 123, agora: "2026-12-01 12:00:00+00", relogio: 1000.2 }),
}]);
const FP_OK = JSON.stringify([{ tabela: "marketplace_orders", linhas_antes: 3, md5_antes: "aa", linhas_depois: 3, md5_depois: "aa", colunas_novas: "-", defaults_alterados: "-", resultado: "igual" }]);
// O erro que a API devolve quando o Postgres levanta um RAISE (P0001).
const erroDoPostgres = (mensagem) => ({
  status: 400,
  corpo: JSON.stringify({ message: "Failed to run sql query: ERROR:  P0001: " + mensagem }),
});
// A TRANCA DO LEDGER (01/12/2026): a 1ª instrução da prova e do envelope. Os
// erros vêm no formato da API (ERROR:  <SQLSTATE>: <mensagem do Postgres>).
const TRANCA = "LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;";
const ENVELOPE_TRANCADO = "BEGIN ISOLATION LEVEL REPEATABLE READ;\n" + TRANCA + "\nDO $fp_antes$";
const PROVA_TRANCADA = "BEGIN;\n" + TRANCA + "\n";
const ERRO_LEDGER_TRANCADO = {
  status: 400,
  corpo: JSON.stringify({ message: 'Failed to run sql query: ERROR:  55P03: could not obtain lock on relation "supabase_migrations.schema_migrations"' }),
};
const ERRO_SEM_PERMISSAO = {
  status: 400,
  corpo: JSON.stringify({ message: "Failed to run sql query: ERROR:  42501: permission denied for table schema_migrations" }),
};
// O LEDGER simulado (cerca da lista, 01/12/2026): OUTRAS linhas que a lista
// não toca, mais as versões presentes. Começa com LEDGER_DO_TESTE (versões
// separadas por vírgula). O envelope só muda o ledger se COMMITAR, pelo
// INSERT/DELETE que ele próprio carrega — a conta é do falso, independente da
// do script: se as duas discordarem no caminho normal, o falso recusa.
let outrasLinhas = 40;
const noLedger = new Set((process.env.LEDGER_DO_TESTE || "").split(",").filter(Boolean));
const linhasDoLedger = () => outrasLinhas + noLedger.size;
let envelopesComitados = 0;
function responder(q) {
  if (q.startsWith("SELECT version FROM supabase_migrations.schema_migrations")) {
    const pedidas = [...q.matchAll(/'([0-9]{14})'/g)].map((m) => m[1]);
    if (cenario === "ledger-ja-tem") for (const v of pedidas) noLedger.add(v);
    return JSON.stringify(pedidas.filter((v) => noLedger.has(v)).map((version) => ({ version })));
  }
  if (q.startsWith("SELECT count(*)::int AS linhas")) {
    if (cenario === "cerca-ilegivel") return '[{"linhas":"quarenta","presentes":""}]';
    const pedidas = [...q.matchAll(/'([0-9]{14})'/g)].map((m) => m[1]);
    const presentes = [...noLedger].filter((v) => pedidas.includes(v)).sort().join(",");
    return JSON.stringify([{ linhas: linhasDoLedger(), presentes }]);
  }
  if (q.includes("ikcous.sonda1")) return SONDA;
  if (q.includes("txid_current_if_assigned")) return cenario === "resposta-aninhada" ? '[[],[{"pid":123,"txid":null}]]' : '[{"pid":123,"txid":null}]';
  if (q.includes("marketplace_orders where status")) return '[{"pedidos":3,"cancelados":0}]';
  if (q.startsWith("BEGIN ISOLATION LEVEL REPEATABLE READ;\n")) {
    if (cenario === "apply-cai") throw new Error("a conexao caiu depois do envio");
    // A TRANCA DO LEDGER: outra transação segura o ledger (ROW EXCLUSIVE de
    // um INSERT/DELETE sem COMMIT). Só o LOCK ... NOWAIT como PRIMEIRA
    // instrução percebe; sem ele (ou esperando, ou depois da impressão
    // digital ANTES) o falso aplica — como o banco aplicaria — e o teste acusa.
    if (q.startsWith(ENVELOPE_TRANCADO)) {
      if (cenario === "ledger-trancado-no-apply") return ERRO_LEDGER_TRANCADO;
      if (cenario === "sem-permissao-no-apply") return ERRO_SEM_PERMISSAO;
    }
    // O banco só recusa o que o envelope PEDIU: sem a trava (ou sem a
    // reconferência do ledger) no texto, o falso aplica — e o teste acusa.
    if (cenario === "trava-ocupada" && q.includes("pg_catalog.pg_try_advisory_xact_lock(20261201, 1)")) {
      return erroDoPostgres("TRAVA_OCUPADA: outra aplicacao de migrations esta rodando nesta loja");
    }
    const reconfere = /IF EXISTS \(SELECT 1 FROM supabase_migrations\.schema_migrations WHERE version = '([0-9]{14})'\)/.exec(q);
    if (cenario === "ledger-chegou-depois" && reconfere) {
      return erroDoPostgres("VERSAO_JA_REGISTRADA: " + reconfere[1] + " ja esta no ledger desta loja");
    }
    // A cerca da lista: o falso só recusa se o envelope PEDIU a conferência
    // da contagem — e compara com o SEU ledger, não com a conta do script.
    const cerca = /IF v_linhas <> ([0-9]+) THEN/.exec(q);
    if (cerca && Number(cerca[1]) !== linhasDoLedger()) {
      anotar({ tipo: "recusou", cerca: Number(cerca[1]), ledger: linhasDoLedger() });
      return erroDoPostgres("LISTA_INTERCALADA: outra aplicacao de migrations gravou no ledger desta loja durante esta lista");
    }
    // COMMIT: o efeito do registro que o envelope carrega.
    const insere = /INSERT INTO supabase_migrations\.schema_migrations \(version, name\) VALUES \('([0-9]{14})'/.exec(q);
    const apaga = /DELETE FROM supabase_migrations\.schema_migrations WHERE version = '([0-9]{14})'/.exec(q);
    if (insere) noLedger.add(insere[1]);
    if (apaga) noLedger.delete(apaga[1]);
    anotar({ tipo: "comitou", insere: insere && insere[1], apaga: apaga && apaga[1], cerca: cerca ? Number(cerca[1]) : null });
    envelopesComitados += 1;
    // OUTRA aplicação grava uma linha no ledger logo depois do 1º COMMIT.
    if (cenario === "intercalada" && envelopesComitados === 1) outrasLinhas += 1;
    return cenario === "resposta-aninhada" ? JSON.stringify([[], JSON.parse(FP_OK)]) : FP_OK;
  }
  if (q.startsWith("BEGIN;\n")) {
    if (q.startsWith(PROVA_TRANCADA)) {
      if (cenario === "ledger-trancado") return ERRO_LEDGER_TRANCADO;
      if (cenario === "sem-permissao") return ERRO_SEM_PERMISSAO;
    }
    return "[]";
  }
  if (q.includes("query_to_xml")) return cenario === "resposta-aninhada" ? '[[],[{"tabela":"marketplace_orders","linhas_agora":3}]]' : '[{"tabela":"marketplace_orders","linhas_agora":3}]';
  if (q.includes("has_function_privilege")) return cenario === "resposta-aninhada" ? '[[],[{"paged8":true,"venda":true}]]' : '[{"paged8":true,"venda":true}]';
  throw new Error("consulta inesperada no fetch falso: " + q.slice(0, 80));
}
globalThis.fetch = async (url, init) => {
  const query = JSON.parse(init.body).query;
  anotar({ tipo: "fetch", url: String(url), query, auth: init.headers.Authorization });
  const r = responder(query);
  const { status, corpo } = typeof r === "string" ? { status: 201, corpo: r } : r;
  return { status, ok: status >= 200 && status < 300, text: async () => corpo };
};
`;

type Evento =
  | { tipo: "env"; chave: string }
  | { tipo: "fetch"; url: string; query: string; auth: string }
  | {
      tipo: "comitou";
      insere: string | null;
      apaga: string | null;
      cerca: number | null;
    }
  | { tipo: "recusou"; cerca: number; ledger: number };

async function rodarScript(opcoes: {
  projeto: string;
  migracoes?: string;
  permitirReaplicar?: string;
  cenario?: string;
  ledger?: string;
}) {
  const dir = await Deno.makeTempDir({ prefix: "aplicar-migrations-" });
  try {
    const preload = join(dir, "preload.cjs");
    const registro = join(dir, "registro.jsonl");
    await Deno.writeTextFile(preload, PRELOAD);
    await Deno.writeTextFile(registro, "");
    const env: Record<string, string> = {
      // Só o que o node precisa para nascer; nenhum segredo do ambiente real.
      PATH: Deno.env.get("PATH") ?? "",
      SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
      MIGRACOES: opcoes.migracoes ?? "",
      PROJETO: opcoes.projeto,
      PERMITIR_REAPLICAR: opcoes.permitirReaplicar ?? "false",
      REGISTRO_DO_TESTE: registro,
      CENARIO_DO_TESTE: opcoes.cenario ?? "saudavel",
      LEDGER_DO_TESTE: opcoes.ledger ?? "",
    };
    const raizDoSistema = Deno.env.get("SystemRoot");
    if (raizDoSistema) env.SystemRoot = raizDoSistema;
    const saida = await new Deno.Command("node", {
      args: ["--require", preload, SCRIPT],
      cwd: RAIZ,
      env,
      clearEnv: true,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const eventos: Evento[] = (await Deno.readTextFile(registro))
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const stdout = new TextDecoder().decode(saida.stdout);
    const stderr = new TextDecoder().decode(saida.stderr);
    return {
      codigo: saida.code,
      stdout,
      stderr,
      texto: `${stdout}\n${stderr}`,
      eventos,
      requisicoes: eventos.filter((e) => e.tipo === "fetch"),
      leiturasDeToken: eventos.filter((e) => e.tipo === "env"),
      noLedgerFalso: eventos.filter(
        (e) => e.tipo === "comitou" || e.tipo === "recusou",
      ),
    };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("loja desconhecida é recusada ANTES de ler qualquer token e sem nenhuma requisição", async () => {
  for (const projeto of ["loja-que-nao-existe", "cafkrminfnokvgjqtkle"]) {
    const r = await rodarScript({ projeto, migracoes: M201 });
    assertEquals(r.codigo, 1, r.texto);
    assertStringIncludes(r.stderr, "RECUSADO (projeto desconhecido)");
    assertEquals(r.leiturasDeToken, [], "leu token antes de recusar a loja");
    assertEquals(r.requisicoes.length, 0, r.texto);
  }
});

Deno.test("CONTROLE da espia: loja conhecida lê o SEU token antes da primeira requisição e termina (só fingerprint)", async () => {
  const r = await rodarScript({ projeto: "loja", migracoes: "" });
  assertEquals(r.codigo, 0, r.texto);
  assertStringIncludes(r.stdout, "FIM: tudo aplicado e verificado.");
  assert(r.leiturasDeToken.length > 0, "a espia não viu a leitura do token");
  assertEquals(r.eventos[0], { tipo: "env", chave: "SUPABASE_ACCESS_TOKEN" });
  for (const req of r.requisicoes) {
    assertStringIncludes(
      req.url,
      "https://api.supabase.com/v1/projects/cafkrminfnokvgjqtkle/database/query",
    );
    assertEquals(req.auth, `Bearer ${TOKEN_FALSO}`);
  }
  // gate, registro (não decide) e fingerprint; nenhum apply
  assertEquals(r.requisicoes.length, 3, r.texto);
});

Deno.test("versão que já está no ledger é recusada sem PERMITIR_REAPLICAR, e nada é provado nem aplicado", async () => {
  for (const permitirReaplicar of ["false", "", "TRUE", "sim"]) {
    const r = await rodarScript({
      projeto: "loja",
      migracoes: M201,
      permitirReaplicar,
      cenario: "ledger-ja-tem",
    });
    assertEquals(r.codigo, 1, r.texto);
    assertStringIncludes(
      r.stderr,
      `RECUSADO (versão já aplicada nesta loja; reaplicar pode desfazer correção mais nova): ${M201}`,
    );
    assert(
      !r.requisicoes.some(
        (q) =>
          q.query.startsWith("BEGIN;\n") ||
          q.query.startsWith("BEGIN ISOLATION LEVEL REPEATABLE READ;\n"),
      ),
      `prova ou apply depois da recusa: ${r.texto}`,
    );
    assert(!r.texto.includes("FIM:"), r.texto);
  }
});

Deno.test("CONTROLE da guarda: com PERMITIR_REAPLICAR=true a mesma versão segue, avisando em voz alta", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    permitirReaplicar: "true",
    cenario: "ledger-ja-tem",
  });
  assertEquals(r.codigo, 0, r.texto);
  assertStringIncludes(r.stdout, "REAPLICAÇÃO DELIBERADA");
  assertStringIncludes(r.stdout, `=== APLICADA: ${M201}`);
  assertStringIncludes(r.stdout, "FIM: tudo aplicado e verificado.");
});

Deno.test("falha no meio do apply imprime ESTADO DESCONHECIDO, sai 1 e não segue nem repete", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    cenario: "apply-cai",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(r.stderr, `FALHOU: FALHOU no apply de ${M201}`);
  assertStringIncludes(r.stderr, "a conexao caiu depois do envio");
  assertStringIncludes(r.stderr, "ESTADO DESCONHECIDO");
  // "no meio": a prova já tinha ido; depois do apply que caiu, nada mais.
  const consultas = r.requisicoes.map((q) => q.query);
  const iProva = consultas.findIndex((q) => q.startsWith("BEGIN;\n"));
  const iApply = consultas.findIndex((q) =>
    q.startsWith("BEGIN ISOLATION LEVEL REPEATABLE READ;\n"),
  );
  assert(iProva >= 0 && iApply > iProva, r.texto);
  assertEquals(iApply, consultas.length - 1, "requisição depois da queda");
  assert(!r.texto.includes("FIM:"), r.texto);
});

// ---------------------------------------------------------------------------
// TRAVA NO BANCO DA LOJA (01/12/2026): dois applies na mesma loja nunca se
// cruzam. A trava é de TRANSAÇÃO, dentro do envelope (a API não guarda sessão
// entre requisições): o COMMIT, o RAISE ou a queda da conexão a soltam. O
// Postgres de verdade está em tests/banco/impressao-digital-viva.cjs, caso (k).
// ---------------------------------------------------------------------------
const M192 = "20261192000000_o_ledger_registra_cada_estorno_do_mp_uma_vez.sql";
const RB201 =
  "rollback-manual-20261201000000_linha_nova_nasce_sob_autorizacao.sql";
const ENVELOPE = "BEGIN ISOLATION LEVEL REPEATABLE READ;\n";
const PEGA_A_TRAVA = "pg_catalog.pg_try_advisory_xact_lock(20261201, 1)";
const RECONFERE_O_LEDGER =
  "IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = ";
/** Trava de SESSÃO (que sobrevive ao COMMIT e precisaria de unlock). */
const TRAVA_DE_SESSAO =
  /pg_(try_)?advisory_lock(_shared)?\s*\(|pg_advisory_unlock/;

Deno.test("trava NEGADA: outra aplicação na mesma loja → sai 1 com o motivo claro, e nada mais é aplicado nem provado", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    cenario: "trava-ocupada",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.stderr,
    `RECUSADO (outra aplicação de migrations está rodando nesta loja): ${M201}`,
  );
  assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
  assert(!r.texto.includes("ESTADO DESCONHECIDO"), r.texto);
  assert(!r.texto.includes("=== APLICADA"), r.texto);
  assert(!r.texto.includes("FIM:"), r.texto);
  const consultas = r.requisicoes.map((q) => q.query);
  const applies = consultas.filter((q) => q.startsWith(ENVELOPE));
  assertEquals(applies.length, 1, "só o envelope recusado saiu");
  assertEquals(
    consultas.at(-1),
    applies[0],
    "depois da recusa nenhuma requisição (nem a prova da segunda migration)",
  );
  assertEquals(
    consultas.filter((q) => q.startsWith("BEGIN;\n")).length,
    1,
    "a prova da segunda migration não roda",
  );
});

Deno.test("trava CONCEDIDA: o envelope pega a trava de transação antes do corpo, aplica, e a solta no próprio COMMIT (sem unlock, sem trava de sessão)", async () => {
  const corpo = await Deno.readTextFile(
    join(RAIZ, "supabase/migrations", M201),
  );
  const r = await rodarScript({ projeto: "loja", migracoes: M201 });
  assertEquals(r.codigo, 0, r.texto);
  assertStringIncludes(r.stdout, `=== APLICADA: ${M201}`);
  assertStringIncludes(r.stdout, "FIM: tudo aplicado e verificado.");
  const consultas = r.requisicoes.map((q) => q.query);
  const applies = consultas.filter((q) => q.startsWith(ENVELOPE));
  assertEquals(applies.length, 1);
  const apply = applies[0];
  const iTrava = apply.indexOf(PEGA_A_TRAVA);
  const iReconfere = apply.indexOf(`${RECONFERE_O_LEDGER}'20261201000000')`);
  const iCorpo = apply.indexOf(corpo);
  assert(iTrava > 0, `o envelope não pega a trava: ${apply.slice(0, 200)}`);
  assert(
    iTrava < iReconfere && iReconfere < iCorpo,
    "trava, depois a reconferência do ledger, depois o corpo",
  );
  assertEquals(apply.split(PEGA_A_TRAVA).length - 1, 1, "uma trava só");
  assert(
    apply.trimEnd().endsWith("COMMIT;"),
    "a trava some no COMMIT da mesma requisição",
  );
  // A trava só no envelope: nem na prova, nem em requisição à parte.
  assertEquals(
    consultas.filter((q) => q.includes("advisory")).length,
    1,
    "a trava aparece numa requisição só (o envelope)",
  );
  for (const q of consultas) {
    assert(
      !TRAVA_DE_SESSAO.test(q),
      `trava de sessão ou unlock: ${q.slice(0, 80)}`,
    );
  }
});

Deno.test("versão registrada por OUTRA aplicação entre a guarda do ledger e o envelope → recusa clara, nada aplicado", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    cenario: "ledger-chegou-depois",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.stderr,
    `RECUSADO (versão já aplicada nesta loja por outra aplicação, depois da conferência do ledger): ${M201}`,
  );
  assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
  assert(!r.texto.includes("=== APLICADA"), r.texto);
  assert(!r.texto.includes("FIM:"), r.texto);
  const consultas = r.requisicoes.map((q) => q.query);
  assertEquals(consultas.filter((q) => q.startsWith(ENVELOPE)).length, 1);
  assert(consultas.at(-1).startsWith(ENVELOPE), r.texto);
});

Deno.test("CONTROLE da reconferência: com PERMITIR_REAPLICAR=true o envelope pega a trava mas NÃO reconfere o ledger; o rollback-manual também não", async () => {
  const reaplicar = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    permitirReaplicar: "true",
    cenario: "ledger-ja-tem",
  });
  const desfazer = await rodarScript({ projeto: "loja", migracoes: RB201 });
  for (const r of [reaplicar, desfazer]) {
    assertEquals(r.codigo, 0, r.texto);
    const apply = r.requisicoes
      .map((q) => q.query)
      .find((q) => q.startsWith(ENVELOPE));
    assertStringIncludes(apply, PEGA_A_TRAVA);
    assert(!apply.includes(RECONFERE_O_LEDGER), apply.slice(0, 400));
  }
});

// ---------------------------------------------------------------------------
// TRANCA DO LEDGER (01/12/2026): a PRIMEIRA instrução da prova e do envelope é
// LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE
// NOWAIT. Em REPEATABLE READ a foto nasce no primeiro SELECT/DML; o LOCK vem
// antes dela, então a foto já enxerga tudo o que outra transação gravou no
// ledger antes de soltá-lo. A prova viva está em impressao-digital-viva.cjs (m).
// ---------------------------------------------------------------------------
const TRANCA =
  "LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;";
const ENVELOPE_TRANCADO = `${ENVELOPE}${TRANCA}\nDO $fp_antes$`;
const PROVA_TRANCADA = `BEGIN;\n${TRANCA}\n`;

Deno.test("TRANCA do ledger: toda prova e todo envelope começam trancando o ledger (LOCK … NOWAIT como 1ª instrução, antes da impressão digital ANTES), e só eles", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
  });
  assertEquals(r.codigo, 0, r.texto);
  const consultas = r.requisicoes.map((q) => q.query);
  const applies = consultas.filter((q) => q.startsWith(ENVELOPE));
  const provas = consultas.filter((q) => q.startsWith("BEGIN;\n"));
  assertEquals(applies.length, 2);
  assertEquals(provas.length, 2);
  for (const q of applies) {
    assert(
      q.startsWith(ENVELOPE_TRANCADO),
      `o envelope não tranca o ledger como 1ª instrução: ${q.slice(0, 160)}`,
    );
  }
  for (const q of provas) {
    assert(q.startsWith(PROVA_TRANCADA), q.slice(0, 160));
  }
  for (const q of consultas) {
    const n = q.split("LOCK TABLE").length - 1;
    assertEquals(
      n,
      q.startsWith(ENVELOPE) || q.startsWith("BEGIN;\n") ? 1 : 0,
      `LOCK TABLE fora do lugar: ${q.slice(0, 80)}`,
    );
  }
});

Deno.test("TRANCA: o ledger já trancado por outra transação no APPLY (55P03) → recusa como trava ocupada, nada aplicado, sai 1 (sem ESTADO DESCONHECIDO)", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    cenario: "ledger-trancado-no-apply",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.stderr,
    `RECUSADO (outra aplicação de migrations está rodando nesta loja): ${M201}`,
  );
  assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
  assert(!r.texto.includes("ESTADO DESCONHECIDO"), r.texto);
  assert(!r.stdout.includes("=== APLICADA:"), r.texto);
  assertEquals(r.noLedgerFalso, [], "nada comitou");
  const consultas = r.requisicoes.map((q) => q.query);
  assertEquals(consultas.filter((q) => q.startsWith(ENVELOPE)).length, 1);
  assert(consultas.at(-1).startsWith(ENVELOPE), "nada sai depois da recusa");
});

Deno.test("TRANCA: o ledger trancado já na PROVA → a mesma recusa, e nenhum envelope sai", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    cenario: "ledger-trancado",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.stderr,
    `RECUSADO (outra aplicação de migrations está rodando nesta loja): ${M201}`,
  );
  assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
  assert(!r.requisicoes.some((q) => q.query.startsWith(ENVELOPE)), r.texto);
});

Deno.test("TRANCA: sem permissão de trancar o ledger (42501), na prova ou no apply → recusa clara, nada aplicado, nunca segue sem a tranca", async () => {
  for (const cenario of ["sem-permissao", "sem-permissao-no-apply"]) {
    const r = await rodarScript({ projeto: "loja", migracoes: M201, cenario });
    assertEquals(r.codigo, 1, `${cenario}: ${r.texto}`);
    assertStringIncludes(
      r.stderr,
      `RECUSADO (sem permissão para trancar o ledger desta loja): ${M201}`,
    );
    assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
    assert(!r.texto.includes("ESTADO DESCONHECIDO"), r.texto);
    assert(!r.stdout.includes("=== APLICADA:"), r.texto);
    assertEquals(r.noLedgerFalso, [], `${cenario}: nada comitou`);
  }
});

// ---------------------------------------------------------------------------
// CERCA DA LISTA (01/12/2026): a trava é por ARQUIVO; duas listas diferentes
// podiam intercalar arquivos (lista A = [m1, m2], lista B = [m3] cai entre m1
// e m2) sem nada avisar. Cada envelope confere, SOB a trava, que o ledger tem
// exatamente as linhas que a contagem inicial mais o que ESTA lista já gravou
// dizem. O falso tem o SEU ledger (40 linhas de outras versões + as da lista)
// e só recusa o que o envelope pediu.
// ---------------------------------------------------------------------------
const M167 = "20261167000000_sobre_a_loja_ganha_endereco_e_descricao.sql";
const RB280 =
  "rollback-manual-20261280000000_o_balcao_registra_so_o_total_conferido.sql";
const LEITURA_DA_CERCA = "SELECT count(*)::int AS linhas";
/** O número que cada envelope exige do ledger, na ordem dos envelopes. */
const cercasPedidas = (r: { requisicoes: { query: string }[] }) =>
  r.requisicoes
    .map((q) => q.query)
    .filter((q) => q.startsWith(ENVELOPE))
    .map((q) => {
      const m = /IF v_linhas <> ([0-9]+) THEN/.exec(q);
      return m ? Number(m[1]) : null;
    });

Deno.test("LISTA INTERCALADA: lista de 2, outra aplicação grava 1 linha no ledger entre elas → o 2º recusa com motivo claro e nada dele é aplicado", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    cenario: "intercalada",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.stderr,
    `RECUSADO (outra aplicação de migrations gravou no ledger desta loja durante esta lista): ${M192}`,
  );
  assertStringIncludes(r.stderr, "Nada deste arquivo foi aplicado");
  assertStringIncludes(r.stderr, "reconfira o banco antes de seguir");
  assert(!r.texto.includes("ESTADO DESCONHECIDO"), r.texto);
  assertStringIncludes(r.stdout, `=== APLICADA: ${M201}`);
  assert(!r.stdout.includes(`=== APLICADA: ${M192}`), r.texto);
  assert(!r.texto.includes("FIM:"), r.texto);
  // o 1º comitou (exigindo 40), o 2º exigiu 41 e o ledger tinha 42: recusou
  assertEquals(r.noLedgerFalso, [
    { tipo: "comitou", insere: "20261201000000", apaga: null, cerca: 40 },
    { tipo: "recusou", cerca: 41, ledger: 42 },
  ]);
  const consultas = r.requisicoes.map((q) => q.query);
  assert(consultas.at(-1).startsWith(ENVELOPE), "nada sai depois da recusa");
});

Deno.test("CONTROLE da cerca: o caminho normal de 3 arquivos passa, cada envelope exige contagem inicial + o que esta lista já gravou, e a leitura da contagem vem depois da guarda e antes do fingerprint", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192},${M167}`,
  });
  assertEquals(r.codigo, 0, r.texto);
  assertStringIncludes(r.stdout, "FIM: tudo aplicado e verificado.");
  assertEquals(cercasPedidas(r), [40, 41, 42]);
  const consultas = r.requisicoes.map((q) => q.query);
  const iGuarda = consultas.findIndex((q) =>
    q.startsWith("SELECT version FROM supabase_migrations.schema_migrations"),
  );
  const leituras = consultas.filter((q) => q.startsWith(LEITURA_DA_CERCA));
  assertEquals(leituras.length, 1, "a contagem inicial é lida UMA vez");
  const iCerca = consultas.indexOf(leituras[0]);
  const iFp = consultas.findIndex((q) =>
    q.includes("marketplace_orders where status"),
  );
  assert(iGuarda >= 0 && iGuarda < iCerca && iCerca < iFp, r.texto);
  assert(!/INSERT|DELETE|UPDATE/i.test(leituras[0]), "a leitura só lê");
  // a cerca mora no envelope, sob a trava, antes do corpo; nunca na prova
  const corpo = await Deno.readTextFile(
    join(RAIZ, "supabase/migrations", M201),
  );
  const apply = consultas.find((q) => q.startsWith(ENVELOPE));
  const iTrava = apply.indexOf(PEGA_A_TRAVA);
  const iConta = apply.indexOf("IF v_linhas <> 40 THEN");
  assert(iTrava > 0 && iTrava < iConta && iConta < apply.indexOf(corpo));
  assert(
    !consultas.some((q) => q.startsWith("BEGIN;\n") && q.includes("v_linhas")),
    "a prova (BEGIN … ROLLBACK) não conta nem confere",
  );
});

Deno.test("cerca com permitir_reaplicar=true: a versão que JÁ estava no ledger não soma (ON CONFLICT DO NOTHING), a nova soma, a repetida na lista soma uma vez — e a intercalação continua recusada", async () => {
  // M201 já registrada, M192 nova: 41 (40 + M201) antes das duas
  const misto = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    permitirReaplicar: "true",
    ledger: "20261201000000",
  });
  assertEquals(misto.codigo, 0, misto.texto);
  assertStringIncludes(misto.stdout, "REAPLICAÇÃO DELIBERADA");
  assertEquals(cercasPedidas(misto), [41, 41]);
  // a mesma versão duas vezes (só com permitir_reaplicar): soma uma vez
  const repetida = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M201}`,
    permitirReaplicar: "true",
  });
  assertEquals(repetida.codigo, 0, repetida.texto);
  assertEquals(cercasPedidas(repetida), [40, 41]);
  // todas já registradas: nada soma
  const todas = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    permitirReaplicar: "true",
    cenario: "ledger-ja-tem",
  });
  assertEquals(todas.codigo, 0, todas.texto);
  assertEquals(cercasPedidas(todas), [42, 42]);
  const intercalada = await rodarScript({
    projeto: "loja",
    migracoes: `${M201},${M192}`,
    permitirReaplicar: "true",
    cenario: "intercalada",
  });
  assertEquals(intercalada.codigo, 1, intercalada.texto);
  assertStringIncludes(intercalada.stderr, `durante esta lista): ${M192}`);
});

Deno.test("cerca no rollback-manual: o DELETE tira uma linha só se a versão estava lá; a ausente não muda a conta — e a intercalação continua recusada", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: `${RB201},${RB280}`,
    ledger: "20261201000000",
  });
  assertEquals(r.codigo, 0, r.texto);
  assertEquals(cercasPedidas(r), [41, 40]);
  const intercalada = await rodarScript({
    projeto: "loja",
    migracoes: `${RB201},${RB280}`,
    ledger: "20261201000000",
    cenario: "intercalada",
  });
  assertEquals(intercalada.codigo, 1, intercalada.texto);
  assertStringIncludes(
    intercalada.stderr,
    `RECUSADO (outra aplicação de migrations gravou no ledger desta loja durante esta lista): ${RB280}`,
  );
});

Deno.test("cerca: contagem inicial ilegível → nada é provado nem aplicado (não ver o ledger não é ledger vazio)", async () => {
  const r = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    cenario: "cerca-ilegivel",
  });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(r.stderr, "FALHOU a contagem do ledger");
  assertStringIncludes(r.stderr, "Nada foi aplicado");
  assert(
    !r.requisicoes.some(
      (q) => q.query.startsWith("BEGIN;\n") || q.query.startsWith(ENVELOPE),
    ),
    r.texto,
  );
});

/** Linhas do step do YAML, do `- name:` dele até o próximo `- ` do mesmo recuo. */
function linhasDoStep(yaml: string, nome: string): string[] {
  const linhas = yaml.split(/\r?\n/);
  const i = linhas.findIndex((l) => l.includes(`- name: "${nome}"`));
  assert(i >= 0, `step "${nome}" não achado`);
  const recuo = linhas.at(i).indexOf("-");
  const fim = linhas.findIndex(
    (l, j) => j > i && /^\s*- /.test(l) && l.indexOf("-") === recuo,
  );
  return linhas.slice(i, fim < 0 ? undefined : fim);
}

/** Só as linhas do `env:` do step (sem o `run`). */
function envDoStep(linhas: string[]): string {
  const iEnv = linhas.findIndex((l) => /^\s*env:\s*$/.test(l));
  const iRun = linhas.findIndex((l) => /^\s*run:/.test(l));
  assert(iEnv > 0 && iRun > iEnv, "env/run do step não achados");
  return linhas.slice(iEnv, iRun).join("\n");
}

Deno.test("aplicar-migrations.yml: o passo de apply chama o arquivo, sem node -e no workflow", async () => {
  const yaml = await Deno.readTextFile(WORKFLOW);
  assert(!yaml.includes("node -e"), "o workflow ainda tem node -e inline");
  const step = linhasDoStep(yaml, "Prova, apply e verificação");
  const run = step.filter((l) => /^\s*run:/.test(l));
  assertEquals(
    run.map((l) => l.trim()),
    ["run: node scripts/publicacao/aplicar-migrations.cjs"],
  );
  const env = envDoStep(step);
  for (const chave of ["MIGRACOES", "PROJETO", "PERMITIR_REAPLICAR"]) {
    assertStringIncludes(env, `${chave}: \${{ inputs.`);
  }
});

Deno.test("linhasDaResposta: achata respostas aninhadas multi-statement [[{...}]] e preserva array plano, [] e nulos sem retornar undefined", async () => {
  const script = await Deno.readTextFile(SCRIPT);
  const ini = script.indexOf("ENVELOPE_INICIO");
  const fim = script.indexOf("ENVELOPE_FIM");
  assert(ini > 0 && fim > ini, "marcadores ENVELOPE_* ausentes no script");
  const trecho = script.slice(ini, fim).split("\n").slice(1).join("\n");
  const { linhasDaResposta } = new Function(
    "fs",
    "require",
    "console",
    `${trecho}\nreturn { linhasDaResposta };`,
  )({}, () => ({}), { log() {}, error() {} }) as {
    linhasDaResposta: (texto: unknown) => Array<Record<string, unknown>>;
  };

  // Array plano tradicional
  const plano = linhasDaResposta('[{"venda":true}]');
  assertEquals(plano, [{ venda: true }]);
  assertEquals(plano[0]?.venda, true);

  // Resposta aninhada multi-statement [[{...}]]
  const aninhado = linhasDaResposta('[[{"venda":true}]]');
  assertEquals(aninhado, [{ venda: true }]);
  assertEquals(aninhado[0]?.venda, true);

  // Multiplos statements com resultados vazios intercalados
  const multi = linhasDaResposta(
    '[[],[{"tabela":"marketplace_orders"}],[{"tabela":"produtos"}]]',
  );
  assertEquals(multi, [
    { tabela: "marketplace_orders" },
    { tabela: "produtos" },
  ]);

  // Vazios, nao-array, JSON invalido e nulos nunca retornam undefined
  for (const entrada of [
    "[]",
    "[[]]",
    "null",
    "{}",
    '"ok"',
    "nao-json",
    null,
    undefined,
  ]) {
    const r = linhasDaResposta(entrada);
    assert(r !== undefined, `retornou undefined para ${String(entrada)}`);
    assertEquals(r, [], `entrada=${String(entrada)}`);
  }

  // Integracao real no node com respostas multi-statement aninhadas [[], [{...}]]
  const r = await rodarScript({
    projeto: "loja",
    migracoes: M201,
    cenario: "resposta-aninhada",
  });
  assertEquals(r.codigo, 0, r.texto);
  assertStringIncludes(r.stdout, `FP_ANTES  ${M201} marketplace_orders`);
  assertStringIncludes(r.stdout, `FP_DEPOIS ${M201} marketplace_orders`);
  assertStringIncludes(r.stdout, "marketplace_orders linhas_agora=3");
  assertStringIncludes(r.stdout, "FIM: tudo aplicado e verificado.");
});

// ---------------------------------------------------------------------------
// CONTROLE da mudança de lugar (af36f9a56 → arquivo).
// ---------------------------------------------------------------------------
async function gitShow(caminho: string): Promise<string | null> {
  const r = await new Deno.Command("git", {
    args: ["-C", RAIZ, "show", `${COMMIT_DO_NODE_E}:${caminho}`],
    stdout: "piped",
    stderr: "null",
  }).output();
  return r.success ? new TextDecoder().decode(r.stdout) : null;
}

const yamlAntigo = await gitShow(".github/workflows/aplicar-migrations.yml");

/** O argumento do `node -e "…"` do step, com os escapes do bash desfeitos:
 * dentro de aspas duplas o bash só tira a barra antes de \ $ " e crase. */
function nodeEAntigo(yaml: string): string {
  const step = linhasDoStep(yaml, "Prova, apply e verificação");
  const iAbre = step.findIndex((l) => /^\s*node -e "\s*$/.test(l));
  const iFecha = step.findIndex((l, i) => i > iAbre && /^\s*"\s*$/.test(l));
  assert(iAbre > 0 && iFecha > iAbre, "node -e antigo não achado");
  return step
    .slice(iAbre + 1, iFecha)
    .join("\n")
    .replace(/\\([\\$"`])/g, "$1");
}

/** O corpo do arquivo, entre os marcadores (sem eles). */
function corpoDoArquivo(texto: string): string {
  const linhas = texto.split(/\r?\n/);
  const ini = linhas.findIndex((l) => l.includes("CORPO_DO_APPLY_INICIO"));
  const fim = linhas.findIndex((l) => l.includes("CORPO_DO_APPLY_FIM"));
  assert(ini >= 0 && fim > ini, "marcadores CORPO_DO_APPLY_* não achados");
  return linhas.slice(ini + 1, fim).join("\n");
}

const semEspaco = (s: string) => s.replace(/\s+/g, "");

/**
 * A TRAVA NO BANCO (01/12/2026) é a ÚNICA mudança de lógica desde
 * af36f9a56: blocos inteiros entre linhas TRAVA_DO_BANCO_INICIO/FIM e UMA
 * linha antiga alterada (a montagem do envelope, que passou a incluir a
 * trava). `semATrava` tira os blocos e desfaz a substituição listada (cada
 * uma achada EXATAMENTE uma vez); o que sobra tem de ser o node -e antigo.
 * Qualquer outra diferença — fora dos blocos ou fora desta lista — reprova.
 * Desde a TRANCA DO LEDGER (01/12/2026) são DUAS linhas listadas: a
 * montagem do envelope (que abre TRANCADO) e a prova (que também tranca).
 */
const SUBSTITUICOES_DA_TRAVA: [string, string][] = [
  [
    "return abrirTrancado(s.abrir) + '\\n' + travaDoBanco(arquivo) + '\\n' + corpo + '\\n'",
    "return s.abrir + '\\n' + corpo + '\\n'",
  ],
  [
    "await provaDoArquivo(sql, arquivo, 'BEGIN;\\n' + TRANCA_O_LEDGER + '\\n' + corpo + '\\n'",
    "await sql('prova ' + arquivo, 'BEGIN;\\n' + corpo + '\\n'",
  ],
  [
    "return Array.isArray(l) ? l.flat() : [];",
    "return Array.isArray(l) ? l : [];",
  ],
];
/** O que os blocos da trava TÊM de conter, exatamente uma vez cada: a tranca
 * do ledger com NOWAIT, e ela como 1ª instrução depois do BEGIN do envelope
 * (antes da impressão digital ANTES, que é o primeiro SELECT e tira a foto). */
const EXIGIDO_NOS_BLOCOS = [
  "const TRANCA_O_LEDGER = 'LOCK TABLE supabase_migrations.schema_migrations IN SHARE ROW EXCLUSIVE MODE NOWAIT;';",
  "const BEGIN_DO_ENVELOPE = 'BEGIN ISOLATION LEVEL REPEATABLE READ;\\n';",
  "return BEGIN_DO_ENVELOPE + TRANCA_O_LEDGER + '\\n' + abrir.slice(BEGIN_DO_ENVELOPE.length);",
];
/** A linha do marcador é SÓ o comentário: `// TRAVA_DO_BANCO_INICIO …` ou
 * `// TRAVA_DO_BANCO_FIM`. Código antes do marcador na mesma linha (ou o nome
 * do marcador numa string, ou no meio de outro comentário) seria engolido com
 * o bloco e escaparia do controle — reprova. */
const LINHA_DO_MARCADOR = /^\s*\/\/ TRAVA_DO_BANCO_(INICIO|FIM)(\s|$)/;
function semATrava(corpo: string): string {
  for (const exigido of EXIGIDO_NOS_BLOCOS) {
    assertEquals(
      corpo.split(exigido).length - 1,
      1,
      `a trava exige, uma vez: ${exigido}`,
    );
  }
  const linhas = corpo.split("\n");
  const fora: string[] = [];
  let dentro = false;
  let blocos = 0;
  for (const l of linhas) {
    if (!l.includes("TRAVA_DO_BANCO_")) {
      if (!dentro) fora.push(l);
      continue;
    }
    const marcador = LINHA_DO_MARCADOR.exec(l);
    assert(marcador, `linha do marcador com mais que o comentário: ${l}`);
    if (marcador[1] === "INICIO") {
      assert(!dentro, "bloco da trava aninhado");
      dentro = true;
      blocos += 1;
    } else {
      assert(dentro, "TRAVA_DO_BANCO_FIM sem INICIO");
      assertEquals(l.trim(), "// TRAVA_DO_BANCO_FIM", "o FIM é só o marcador");
      dentro = false;
    }
  }
  assert(!dentro, "bloco da trava sem FIM");
  assertEquals(
    blocos,
    4,
    "os quatro blocos da trava (a montagem, a recusa, a abertura da cerca da lista e o avanço dela)",
  );
  let texto = fora.join("\n");
  for (const [novo, antigo] of SUBSTITUICOES_DA_TRAVA) {
    assertEquals(
      texto.split(novo).length - 1,
      1,
      `substituição achada 1 vez: ${novo}`,
    );
    texto = texto.replace(novo, antigo);
  }
  return texto;
}

/** Sem af36f9a56 no clone (checkout raso do CI) o nome diz POR QUE o caso
 * aparece como ignorado, para ninguém ler o "ignored" como esquecimento. */
const MOTIVO_DO_IGNORADO =
  yamlAntigo === null
    ? ` [ignorado: checkout raso, ${COMMIT_DO_NODE_E} ausente]`
    : "";

Deno.test({
  name: `CONTROLE: o corpo do arquivo, SEM os blocos da trava no banco, é o node -e de ${COMMIT_DO_NODE_E} (escapes do bash desfeitos, ignorando espaço), e o env do passo é o mesmo${MOTIVO_DO_IGNORADO}`,
  ignore: yamlAntigo === null,
  fn: async () => {
    const antigo = nodeEAntigo(yamlAntigo);
    const corpo = corpoDoArquivo(await Deno.readTextFile(SCRIPT));
    assert(antigo.length > 10000, "node -e antigo curto demais");
    assertEquals(semEspaco(semATrava(corpo)), semEspaco(antigo));
    const yaml = await Deno.readTextFile(WORKFLOW);
    assertEquals(
      envDoStep(linhasDoStep(yaml, "Prova, apply e verificação")),
      envDoStep(linhasDoStep(yamlAntigo, "Prova, apply e verificação")),
    );
  },
});

Deno.test({
  name: `CONTROLE do controle: uma troca de um caractere FORA da trava é vista, e sem tirar a trava o corpo não é o antigo${MOTIVO_DO_IGNORADO}`,
  ignore: yamlAntigo === null,
  fn: async () => {
    const antigo = nodeEAntigo(yamlAntigo);
    const corpo = corpoDoArquivo(await Deno.readTextFile(SCRIPT));
    const mutado = corpo.replace("=== 'true'", "!== 'true'");
    assert(mutado !== corpo, "a mutação não achou o alvo");
    assert(semEspaco(semATrava(mutado)) !== semEspaco(antigo));
    // a trava está lá de verdade: é tirá-la que iguala ao antigo
    assert(semEspaco(corpo) !== semEspaco(antigo));
    // e uma linha nova FORA dos blocos (logo depois de um FIM) é vista
    const vazado = corpo.replace(
      "// TRAVA_DO_BANCO_FIM",
      "// TRAVA_DO_BANCO_FIM\nconsole.log('fora da trava');",
    );
    assert(vazado !== corpo, "a mutação não achou o alvo");
    assert(semEspaco(semATrava(vazado)) !== semEspaco(antigo));
    // código na MESMA linha do marcador (antes dele) não some com o bloco
    for (const marcador of [
      "// TRAVA_DO_BANCO_FIM",
      "// TRAVA_DO_BANCO_INICIO",
    ]) {
      const mesmaLinha = corpo.replace(
        marcador,
        `console.log('fora da trava'); ${marcador}`,
      );
      assert(mesmaLinha !== corpo, "a mutação não achou o alvo");
      assertThrows(() => semATrava(mesmaLinha));
    }
    // nem o nome do marcador dentro de uma string
    const naString = corpo.replace(
      "// TRAVA_DO_BANCO_FIM",
      "// TRAVA_DO_BANCO_FIM\nconst x = 'TRAVA_DO_BANCO_FIM';",
    );
    assert(naString !== corpo, "a mutação não achou o alvo");
    assertThrows(() => semATrava(naString));
  },
});
