// @ts-nocheck
// O INICIO DESCONTA O QUE PODE JA TER SAIDO — prova offline do par 20261688000000 + rollback.
// O COMPORTAMENTO (o dinheiro a devolver nunca passa do saldo da ficha, pedidos_em_duvida, caso normal identico ao do corpo anterior,
// pre-voo, ACL, rollback, atomicidade e idempotencia) e' provado em tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs.
// Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o vigente (painel_inicio da 20261402000000) mais SO as trocas declaradas; o corpo do rollback tem de
// ser o vigente BYTE A BYTE; atributos e ACL nao mudam (nenhum GRANT/REVOKE); o pre-voo vem antes da troca e a conferencia depois; sem
// BEGIN/COMMIT de nivel superior; painel_inicio alimenta a tela inicial de TODAS as lojas.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = new URL("../", import.meta.url);
const VERSAO = "20261688000000";
const NOME = `${VERSAO}_o_inicio_desconta_o_que_pode_ja_ter_saido.sql`;
const NOME_VIGENTE =
  "20261402000000_o_inicio_mostra_o_dinheiro_a_devolver_e_a_margem_do_financeiro.sql";
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const limpo = (s) => removerRuido(s).replace(/\s+/g, " ");
const md5 = (s) => createHash("md5").update(s).digest("hex");

const H = {
  vigente: "b4c3665bd806ae8fe8960e5f6d9dde29",
  novo: "e48683f152d1e166a0bc34e258131e04",
};
const A = "241a-conferir-o-inicio-desconta-o-que-pode-ja-ter-saido-aplicado";
const B = "241b-antes-o-inicio-desconta-o-que-pode-ja-ter-saido-base-vigente";

/** O corpo (entre as aspas de dolar) do UM `CREATE OR REPLACE FUNCTION public.<nome>(` do arquivo. */
function corpoDe(sql, nome) {
  const marca = `CREATE OR REPLACE FUNCTION public.${nome}(`;
  assert.equal(sql.split(marca).length - 1, 1, `uma definicao de ${nome}`);
  const ini = sql.indexOf(marca);
  const m = /\bAS (\$\w*\$)/.exec(sql.slice(ini));
  const abre = ini + m.index + m[0].length;
  return sql.slice(abre, sql.indexOf(m[1], abre));
}
const VIGENTE = corpoDe(ler(NOME_VIGENTE), "painel_inicio");
const NOVO = corpoDe(migration, "painel_inicio");

Deno.test("1688: avaliarFase0 nao recusa o par migration+rollback", () => {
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
});

Deno.test("1688: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout", () => {
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(migration)).achados,
    [],
  );
  assert.deepEqual(
    detectarTransacaoExplicita(removerRuido(rollback)).achados,
    [],
  );
  for (const sql of [migration, rollback])
    assert.ok(sql.includes("SET LOCAL lock_timeout = '5s';"));
});

Deno.test("1688: os md5 conhecidos sao os dos corpos REAIS: o vigente (20261402000000) e o novo", () => {
  assert.equal(md5(VIGENTE), H.vigente);
  assert.equal(md5(NOVO), H.novo);
});

Deno.test("1688: o corpo novo e o vigente com SO as trocas declaradas (resto limitado ao saldo da ficha, pedidos_em_duvida) e todo o resto igual", () => {
  // Desfazendo cada troca, o texto volta a ser o vigente, byte a byte.
  let voltando = NOVO;
  const tira = (de, para) => {
    assert.equal(
      voltando.split(de).length - 1,
      1,
      `trecho unico: ${de.slice(0, 70)}`,
    );
    voltando = voltando.replace(de, () => para);
  };
  tira(
    "    --   * e nunca MAIS que o saldo do servidor, a conta da ficha do pedido (pedido__saldo_a_estornar; 20261688000000): o saldo desconta\n" +
      "    --     tambem o que PODE ja ter saido (linha falhou/recusado que pode ter saido no Mercado Pago, nao substituida nem liberada por fora, e o\n" +
      "    --     por fora parcial). Pedido cujo saldo fica abaixo da conta da lista esta EM DUVIDA: conta so o saldo e entra em pedidos_em_duvida.\n",
    "",
  );
  const cabecaNova =
    "    SELECT d.resto_da_lista,\n" +
    "           LEAST(d.resto_da_lista, GREATEST(COALESCE(d.saldo, 0), 0)) AS resto\n" +
    "      FROM (\n" +
    "        SELECT GREATEST(b.centavos - COALESCE(l.em_curso, 0) - GREATEST(COALESCE(l.concluido, 0) - b.estornado, 0), 0) AS resto_da_lista,\n" +
    "               round(public.pedido__saldo_a_estornar(b.id) * 100) AS saldo\n" +
    "          FROM (\n";
  const peNovo = "         WHERE b.centavos > 0\n      ) d\n  )\n";
  const ini = voltando.indexOf(cabecaNova);
  assert.ok(ini >= 0, "a cabeca nova do a_devolver");
  const fim = voltando.indexOf(peNovo, ini);
  assert.ok(fim > ini, "o pe novo do a_devolver");
  const miolo = voltando.slice(ini + cabecaNova.length, fim);
  // O miolo (o balde e o LATERAL do ledger) e' o de antes, so mais fundo 4 espacos.
  const mioloAntes = miolo
    .split("\n")
    .map((l) => {
      if (l === "") return l;
      assert.ok(l.startsWith("    "), `linha do miolo sem o recuo novo: ${l}`);
      return l.slice(4);
    })
    .join("\n");
  const cabecaAntes =
    "    SELECT GREATEST(b.centavos - COALESCE(l.em_curso, 0) - GREATEST(COALESCE(l.concluido, 0) - b.estornado, 0), 0) AS resto\n      FROM (\n";
  const peAntes = "     WHERE b.centavos > 0\n  )\n";
  voltando = `${voltando.slice(0, ini)}${cabecaAntes}${mioloAntes}${peAntes}${voltando.slice(fim + peNovo.length)}`;
  tira(
    " O valor nunca\n    -- passa do saldo da ficha; pedidos_em_duvida conta os pedidos em que o saldo ficou abaixo da conta da lista (20261688000000).\n",
    "\n",
  );
  tira(
    "      'pedidos', (SELECT count(*) FROM a_devolver WHERE resto > 0),\n      'pedidos_em_duvida', (SELECT count(*) FROM a_devolver WHERE resto < resto_da_lista)\n",
    "      'pedidos', (SELECT count(*) FROM a_devolver WHERE resto > 0)\n",
  );
  assert.equal(voltando, VIGENTE);
});

Deno.test("1688: o saldo e' CHAMADO (uma regra so), nunca copiado; o corpo nao escreve nada", () => {
  assert.equal(
    NOVO.split("public.pedido__saldo_a_estornar(").length - 1,
    1,
    "uma chamada ao saldo da ficha",
  );
  for (const copia of ["order_refund_prova", "order_refund__pode_ter_saido"])
    assert.ok(!NOVO.includes(copia), `copia da regra do saldo: ${copia}`);
  assert.doesNotMatch(
    limpo(NOVO),
    /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE)\b/i,
  );
});

Deno.test("1688: so aditiva: sem DROP, ALTER, GRANT, REVOKE nem escrita fora do CREATE OR REPLACE e dos DO de pre-voo e conferencia", () => {
  assert.doesNotMatch(
    limpo(migration),
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public)\b/i,
  );
  const codigo = migration
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 1);
  assert.ok(
    codigo.indexOf("$preflight_20261688$") <
      codigo.indexOf("CREATE OR REPLACE FUNCTION"),
  );
  assert.ok(
    codigo.indexOf("CREATE OR REPLACE FUNCTION") <
      codigo.indexOf("$conferencia_20261688$"),
  );
});

Deno.test("1688: o rollback devolve o corpo da 20261402000000 BYTE A BYTE, exige o corpo desta e confere o vigente depois", () => {
  assert.equal(corpoDe(rollback, "painel_inicio"), VIGENTE);
  assert.equal(md5(corpoDe(rollback, "painel_inicio")), H.vigente);
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.novo}'`),
    "o pre-voo do rollback exige o corpo novo",
  );
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.vigente}'`),
    "a conferencia do rollback exige o vigente",
  );
  // O CREATE OR REPLACE do rollback e' o MESMO texto da migration anterior (cabecalho incluso).
  const marca = "CREATE OR REPLACE FUNCTION public.painel_inicio()";
  const doVigente = ler(NOME_VIGENTE);
  const fim = "\n$$;\n";
  const ini = doVigente.indexOf(marca);
  const funcao = doVigente.slice(ini, doVigente.indexOf(fim, ini) + fim.length);
  assert.ok(
    rollback.includes(funcao),
    "o rollback nao carrega a funcao da 20261402000000 inteira",
  );
});

Deno.test("1688: o pre-voo cita (vigente, desta), recusa por conteudo, atributos, ACL e saldo da ficha ausente", () => {
  assert.ok(
    migration.includes(
      `('public.painel_inicio()', '${H.vigente}', '${H.novo}')`,
    ),
  );
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de painel_inicio",
    "B1_BASELINE_DIVERGENT: atributos de painel_inicio",
    "B1_BASELINE_DIVERGENT: ACL de painel_inicio",
    "B1_BASELINE_DIVERGENT: pedido__saldo_a_estornar(uuid) ausente",
    "'public.pedido__saldo_a_estornar(uuid)'",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1688: scripts/db-apply.cjs tem entrada NOVA, e cada marcador aparece o numero de vezes declarado no corpo novo", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.equal(entrada.length, 1);
  assert.equal(entrada[0].funcao, "painel_inicio");
  for (const m of entrada[0].esperado)
    assert.equal(
      NOVO.split(m.texto).length - 1,
      m.vezes,
      `marcador: ${m.texto}`,
    );
});

Deno.test("1688: publicacao: lote de apply normal 241a/241b, rol fechado (6 e 7 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261688000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  const b = lerRepo(`scripts/publicacao/consultas/${B}.sql`);
  assert.ok(a.includes(`'${H.novo}'`) && !b.includes(`'${H.novo}'`));
  assert.ok(b.includes(`'${H.vigente}'`) && !a.includes(`'${H.vigente}'`));
  for (const sql of [a, b]) {
    assert.doesNotMatch(
      limpo(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
  }
  // A 241a so le catalogo; a 241b le UMA contagem agregada (nunca devolve linha de pedido).
  assert.doesNotMatch(
    limpo(a),
    /\bFROM\s+(public\.)?(marketplace_orders|devolucoes|order_refunds|order_refund_prova)\b/i,
  );
  assert.doesNotMatch(limpo(b), /\border_refund_prova\b/i);
  assert.match(
    limpo(b),
    /SELECT count\(\*\) AS total FROM public\.marketplace_orders o/,
  );
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql, n] of [
    [A, a, 6],
    [B, b, 7],
  ]) {
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.equal(rol.length, n, `${nome}: rol fechado de ${n} linhas`);
    for (const item of rol)
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta a linha ${item}`);
  }
  for (const wf of [
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ])
    for (const nome of [A, B])
      assert.ok(lerRepo(wf).includes(nome), `${wf} nao registra ${nome}`);
  const liberacao = lerRepo("scripts/frota/publicar-release.mjs");
  assert.ok(liberacao.includes(`"${A}"`) && liberacao.includes(`"${B}"`));
  const rpc = lerRepo(".github/workflows/rpc-ci.yml");
  const prova =
    "tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-viva.cjs";
  assert.equal(
    rpc.split(prova).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  assert.ok(
    lerRepo(prova).includes("await rodarMutantes(cliente, nomesDosMutantes)"),
    "a rodada padrao da prova nao roda os mutantes",
  );
});

Deno.test("1688: as fichas vizinhas aceitam o corpo novo (e a 154a, a da 1402, normaliza ao esperado dela)", () => {
  for (const ficha of [
    "8e-conferir-92-a-202-aplicado",
    "30a-conferir-numeros-do-painel-aplicado",
    "97a-conferir-o-lucro-do-inicio-conta-o-mes-inteiro-aplicado",
    "116a-conferir-o-inicio-compara-o-mes-anterior-ate-a-mesma-hora-aplicado",
    "119a-conferir-a-busca-por-palavras-e-o-estorno-fora-do-vencido-aplicado",
    "154a-conferir-o-inicio-mostra-o-dinheiro-a-devolver-aplicado",
  ])
    assert.ok(
      lerRepo(`scripts/publicacao/consultas/${ficha}.sql`)
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .some((l) => l.includes(`'${H.novo}'`)),
      `${ficha} nao aceita o corpo da 1688 (fora de comentario)`,
    );
  const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
  const c17a = lerRepo(
    "scripts/publicacao/consultas/17a-conferir-estoque-do-painel-aplicado.sql",
  );
  for (const h of [sha(NOVO), sha(NOVO.replace(/\n/g, "\r\n"))])
    assert.ok(c17a.includes(`'${h}'`), `17a sem o sha256 ${h}`);
  // A ficha de ANTES da 1402 (154b) nunca aceita o corpo desta.
  assert.ok(
    !lerRepo(
      "scripts/publicacao/consultas/154b-antes-o-inicio-mostra-o-dinheiro-a-devolver-base-vigente.sql",
    ).includes(H.novo),
  );
});

Deno.test("1688: a cadeia de posteriores conhece a migration: sucessoras-da-99, o helper da 1402 a desfaz antes, a prova da 1402 tambem", () => {
  const suc = lerRepo("tests/banco/sucessoras-da-99.cjs");
  assert.ok(suc.includes(`"${NOME}"`));
  const helper1402 = lerRepo(
    "tests/banco/o-inicio-dinheiro-a-devolver-posterior.cjs",
  );
  assert.ok(
    helper1402.indexOf(
      "o-inicio-desconta-o-que-pode-ja-ter-saido-posterior.cjs",
    ) < helper1402.indexOf("rollback-manual-"),
    "o helper da 1402 desfaz a 1688 ANTES de desfazer a 1402",
  );
  assert.ok(
    lerRepo("tests/banco/o-inicio-dinheiro-a-devolver-viva.cjs").includes(
      "desfazerInicioDescontaADuvidaNaTransacao",
    ),
  );
  const helper = lerRepo(
    "tests/banco/o-inicio-desconta-o-que-pode-ja-ter-saido-posterior.cjs",
  );
  assert.ok(helper.includes(H.vigente) && helper.includes(H.novo));
});
