// O AVISO DO PAGAMENTO FORA DO PRAZO DIZ QUE A LOJA DEVOLVE (20261717000000): prova offline do par migration/rollback,
// da frase igual no sino e no e-mail e da publicação (fichas 269a/269b). O comportamento fica na prova viva
// tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs.
// Roda em `deno test --allow-read --allow-env --no-check --sloppy-imports`.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const DIR = new URL("../", import.meta.url);
const ler = (rel: string) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const M = "supabase/migrations/";
const N17 =
  "20261717000000_o_aviso_do_pago_fora_do_prazo_diz_que_a_loja_devolve.sql";
const N92 =
  "20261692000000_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql";
const FA = "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado";
const FB = "269b-antes-o-aviso-do-pago-fora-do-prazo-base-vigente";
const PROVA = "tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs";
const FN = "notifica_cliente_de_mudanca_de_pagamento";
const ficha = (n: string) => ler(`scripts/publicacao/consultas/${n}.sql`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex") as string;

const PROMESSA_ANTIGA =
  "A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago).";
const PROMESSA =
  "A loja vai entrar em contato para devolver o valor pago. Se ainda quiser a peça, pode fazer um pedido novo sem esperar: este valor volta para você do mesmo jeito.";
const FRASE_ANTIGA = `Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. ${PROMESSA_ANTIGA}`;
const FRASE_NOVA = `Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado, por isso ele não vai seguir. ${PROMESSA}`;

type Checagem = {
  funcao: string;
  esperado: { texto: string; vezes: number }[];
};

/** A instrução CREATE da função (a última do arquivo) e o que fica entre as marcas. */
function definicao(arquivo: string): { def: string; corpo: string } {
  const t = ler(M + arquivo);
  const i = t.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${FN}(`);
  assert(i >= 0, `${arquivo} nao define ${FN}`);
  const f = t.indexOf("\n$$;\n", i);
  const def = t.slice(i, f + "\n$$;".length);
  return {
    def,
    corpo: def.slice(def.indexOf("AS $$") + 5, def.lastIndexOf("$$;")),
  };
}

Deno.test("1717: o corpo é o VIVO (o da 1692) com SÓ a frase trocada, e o rollback devolve o anterior byte a byte", () => {
  const anteriores = [...Deno.readDirSync(new URL(M, DIR))]
    .map((e) => e.name)
    .filter((n) => /^\d{13,14}_.*\.sql$/.test(n) && n < N17)
    .sort()
    .filter((n) => ler(M + n).includes(`FUNCTION public.${FN}(`));
  assert.equal(anteriores.at(-1), N92, "o corpo vivo mudou de arquivo");

  const vivo = definicao(N92);
  const novo = definicao(N17);
  assert.equal(vivo.def.split(FRASE_ANTIGA).length - 1, 1);
  assert.equal(novo.def, vivo.def.replace(FRASE_ANTIGA, FRASE_NOVA));
  assert.equal(definicao(`rollback-manual-${N17}`).def, vivo.def);
  assert(novo.def.includes("'Pagamento recebido após o cancelamento',"));

  const h92 = md5(vivo.corpo);
  const h17 = md5(novo.corpo);
  assert.notEqual(h92, h17);
  for (const [arquivo, esperado] of [
    [N17, h17],
    [`rollback-manual-${N17}`, h92],
  ]) {
    const sql = ler(M + arquivo);
    assert(sql.includes(`NOT IN ('${h92}', '${h17}')`), `${arquivo}: pre-voo`);
    assert(
      sql.includes(`IS DISTINCT FROM '${esperado}'`),
      `${arquivo}: pos-voo`,
    );
  }
  assert(ficha(FA).includes(`'${h17}'`) && !ficha(FA).includes(h92));
  assert(ficha(FB).includes(`'${h92}'`) && !ficha(FB).includes(h17));
  // A 245a (da 1692) aceita o corpo da sucessora, senão a loja em dia reprova.
  assert(
    ficha("245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado").includes(
      `WHEN hash = '${h17}' THEN '${h92}'`,
    ),
  );
});

Deno.test("1717: o e-mail do mesmo caso promete o mesmo que o sino, sem reenvio e sem prazo", () => {
  const ts = ler("supabase/functions/_shared/efeitos-do-pagamento.ts");
  const ini = ts.indexOf("export function htmlDoAvisoDePagamentoAtrasado(");
  assert(ini > 0, "o e-mail de pagamento atrasado sumiu");
  const email = ts.slice(ini, ts.indexOf("\n}\n", ini)).replace(/\s+/g, " ");
  assert.equal(email.split(PROMESSA).length - 1, 1);
  assert(!/reenvi|para resolver/i.test(email));
  assert(FRASE_NOVA.endsWith(PROMESSA));
  assert(!/reenvi|estoque|prazo|até \d/i.test(FRASE_NOVA));
});

Deno.test("1717: aditiva, LF, sem BEGIN/COMMIT, com prazos de trava e sem escrever linha", () => {
  const {
    avaliarFase0,
    detectarTransacaoExplicita,
    removerRuido,
  } = require("../scripts/db-prove-rollback.cjs");
  const arquivos = [M + N17, `${M}rollback-manual-${N17}`];
  for (const rel of arquivos) {
    const bruto = Deno.readTextFileSync(new URL(rel, DIR));
    assert(!bruto.includes("\r"), `${rel}: CRLF`);
    assert.deepEqual(
      detectarTransacaoExplicita(removerRuido(bruto)).achados,
      [],
      rel,
    );
    assert(bruto.includes("SET LOCAL lock_timeout = '5s';"), rel);
    assert(bruto.includes("SET LOCAL statement_timeout = '30s';"), rel);
    assert.doesNotMatch(
      removerRuido(bruto),
      /\bDROP\b|\bDELETE\b|\bTRUNCATE\b|\bALTER TABLE\b|\bUPDATE\s+public\.|\bGRANT\b|\bREVOKE\b/i,
      rel,
    );
  }
  assert.deepEqual(
    avaliarFase0({
      sqlMigration: ler(arquivos[0]),
      sqlRollback: ler(arquivos[1]),
      temRollback: true,
    }).motivos,
    [],
  );
});

Deno.test("1717: db-apply, fichas, menu, rpc-ci, release, canais, nível e LEIA-ME registram o lote", async () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const corpoNovo = definicao(N17).corpo;
  const marcadores = new Map(Object.entries(VERIFICACOES));
  const desta = marcadores.get(N17) as Checagem[] | undefined;
  assert(desta, "a migration sairia PULADA no db-apply");
  for (const c of desta)
    for (const e of c.esperado)
      assert.equal(corpoNovo.split(e.texto).length - 1, e.vezes, e.texto);
  // O db-apply confere depois de aplicar TODOS os arquivos do lote: a conferência da 1692 tem de valer no corpo novo.
  for (const c of (marcadores.get(N92) as Checagem[]).filter(
    (v) => v.funcao === FN,
  ))
    for (const e of c.esperado)
      assert.equal(corpoNovo.split(e.texto).length - 1, e.vezes, e.texto);

  const {
    ROL_FECHADO_POR_CONSULTA,
    contarStatements,
    listarConsultas,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const menu = ler(".github/workflows/conferir-banco-da-loja.yml");
  const rpc = ler(".github/workflows/rpc-ci.yml");
  const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA));
  for (const f of [FA, FB]) {
    assert(listarConsultas().includes(f), f);
    assert.equal(contarStatements(ficha(f)), 1, f);
    const itens = rol.get(f) as string[];
    assert.equal(itens.length, 3, f);
    for (const item of itens)
      assert(ficha(f).includes(`'${item}'`), `${f}: ${item}`);
    assert.doesNotMatch(ficha(f), /\b(?:FROM|JOIN)\s+public\./i, f);
    assert(CONSULTAS_DE_ROL_FECHADO.has(f), f);
    assert(menu.includes(`          - ${f}\n`), f);
    assert.equal(
      rpc.split(`"scripts/publicacao/consultas/${f}.sql"`).length - 1,
      2,
      f,
    );
  }
  const lotes = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  ).provasDeObjetos.filter((l: { versoes: string[] }) =>
    l.versoes.includes("20261717000000"),
  );
  assert.equal(lotes.length, 1);
  const [lote] = lotes;
  assert.deepEqual(
    [lote.consulta, lote.versoes, lote.ausenciaConfirmadaPor],
    [FA, ["20261717000000"], FB],
  );
  assert.equal(
    rpc.split(`node tests/banco/rodar-isolado.cjs ${PROVA}\n`).length - 1,
    1,
  );
  assert(ler("tests/banco/LEIA-ME.md").includes("20261717000000"));
  // no mínimo: uma migration posterior sobe o nível sem deixar de exigir esta
  assert(
    JSON.parse(ler("src/hospedagem/nivel-exigido.json")).nivel >=
      20261717000000,
  );
});
