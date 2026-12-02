/* eslint-disable security/detect-object-injection -- Definicoes extraidas exclusivamente dos arquivos SQL fixos deste teste. */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const NOME = "20261672000000_o_comprovante_nao_gasta_a_cota_do_codigo.sql";
const DIR = new URL("../supabase/migrations/", import.meta.url);
const ler = (nome: string) =>
  Deno.readTextFileSync(new URL(nome, DIR)).replaceAll("\r", "");

const ANTERIOR = {
  reivindicar_email_de_confirmacao: ler(
    "20261217000000_o_email_da_loja_tem_teto_e_o_codigo_nao_se_queima.sql",
  ),
  reivindicar_comprovante_da_visitante: ler(
    "20261656000000_a_visitante_deixa_o_email_depois_da_compra.sql",
  ),
};

const DEFINICAO =
  /CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?^AS (\$\w*\$)[\s\S]*?^\2;/gm;

function definicoes(sql: string) {
  return Object.fromEntries(
    [...sql.matchAll(DEFINICAO)].map((m) => [m[1], m[0]]),
  );
}

function novoOuAnterior() {
  try {
    return ler(NOME);
  } catch (erro) {
    if (!(erro instanceof Deno.errors.NotFound)) throw erro;
    return Object.values(ANTERIOR).join("\n");
  }
}

Deno.test("os dois comprovantes reservam na mesma cota propria de destinatario e nao na do codigo", () => {
  const novas = definicoes(novoOuAnterior());
  for (const nome of Object.keys(ANTERIOR)) {
    assert(novas[nome], nome);
    assertStringIncludes(
      novas[nome],
      "'comprovante_dest:' || public.chave_do_destinatario(",
      nome,
    );
    assert(!novas[nome].includes("'destinatario:'"), nome);
  }
});

Deno.test("a migration troca so a chave dos comprovantes e preserva o contrato e as permissoes", () => {
  const sql = ler(NOME);
  const novas = [...sql.matchAll(DEFINICAO)].map((m) => m[1]).sort();
  assertEquals(novas, Object.keys(ANTERIOR).sort());
  assert(!/\b(?:GRANT|REVOKE)\s+\w+\s+ON\b/i.test(sql));
  for (const [nome, fonte] of Object.entries(ANTERIOR)) {
    const executavel = (s: string) =>
      s
        .split("\n")
        .filter((l) => !l.trimStart().startsWith("--"))
        .join("\n");
    assertEquals(
      executavel(definicoes(sql)[nome]),
      executavel(definicoes(fonte)[nome]).replace(
        "'destinatario:'",
        "'comprovante_dest:'",
      ),
    );
  }
});

Deno.test("rollback restaura as duas definicoes anteriores byte a byte", () => {
  const rollback = definicoes(ler(`rollback-manual-${NOME}`));
  assertEquals(Object.keys(rollback).sort(), Object.keys(ANTERIOR).sort());
  for (const [nome, fonte] of Object.entries(ANTERIOR)) {
    assertEquals(rollback[nome], definicoes(fonte)[nome], nome);
  }
});

const require = createRequire(import.meta.url);
const repo = (nome: string) =>
  Deno.readTextFileSync(new URL(`../${nome}`, import.meta.url)).replaceAll(
    "\r",
    "",
  );

Deno.test("migration e rollback passam a fase 0 e deixam a transacao com o aplicador", () => {
  const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
  const r = avaliarFase0({
    sqlMigration: ler(NOME),
    sqlRollback: ler(`rollback-manual-${NOME}`),
    temRollback: true,
  });
  assertEquals(r.recusado, false, r.motivos?.join("; "));
});

Deno.test("fichas conferem hashes da migration, do rollback e do codigo inalterado, e estao nos portoes", async () => {
  const A = "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado";
  const B = "225b-antes-o-comprovante-nao-gasta-a-cota-do-codigo-base-vigente";
  const {
    ROL_FECHADO_POR_CONSULTA,
    contarStatements,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const rpc = repo(".github/workflows/rpc-ci.yml");
  const menu = repo(".github/workflows/conferir-banco-da-loja.yml");
  const codigo = "generate_order_otp_v2";
  const hash = (d: string) => {
    const abre = /^AS (\$\w*\$)/m.exec(d);
    assert(abre);
    return createHash("md5")
      .update(d.slice(abre.index + abre[0].length, d.lastIndexOf(abre[1])))
      .digest("hex");
  };
  const otp = definicoes(ANTERIOR.reivindicar_email_de_confirmacao)[codigo];
  assertStringIncludes(otp, "'destinatario:' || public.chave_do_destinatario(");
  // São conhecidos apenas os corpos desta série que preservam o contrato.
  const emissoesConhecidas = [
    hash(otp),
    "133ed543a1ab73a235b059c8a4d8f87b", // 20261665000000
    "ffffa7d9794e09fda54444abc48a6584", // 20261673000000
    "e6fb069c5504ed13ae444a785984165c", // 20261680000000
  ].sort();
  for (const [nome, arquivo] of [
    [A, NOME],
    [B, `rollback-manual-${NOME}`],
  ]) {
    const ficha = repo(`scripts/publicacao/consultas/${nome}.sql`);
    const catalogo = ficha.replace(/^--.*$/gm, "");
    assertEquals(contarStatements(ficha), 1);
    // So a ficha "aplicado" aceita tambem o corpo da 20261700000000 (o teto da
    // loja vem de uma funcao so); a do rollback segue exata.
    const sucessoraDa1700: Record<string, string> =
      nome === A
        ? {
            reivindicar_email_de_confirmacao:
              "12bfa64191112bb162471e4f00a980aa",
            reivindicar_comprovante_da_visitante:
              "beaa9cec97f28ca863f00d6618230755",
          }
        : {};
    const hashesPorFuncao = [
      [codigo, emissoesConhecidas] as const,
      ...Object.entries(definicoes(ler(arquivo))).map(
        ([funcao, definicao]) =>
          [
            funcao,
            [
              hash(definicao),
              ...(sucessoraDa1700[funcao] ? [sucessoraDa1700[funcao]] : []),
            ].sort(),
          ] as const,
      ),
    ];
    for (const [funcao, esperados] of hashesPorFuncao) {
      const linha = catalogo
        .split("\n")
        .find((l) => l.includes(`'public.${funcao}(`));
      assert(linha, `${nome}: falta ${funcao}`);
      assertEquals(
        [...linha.matchAll(/'([0-9a-f]{32})'/g)].map((m) => m[1]).sort(),
        esperados,
        `${nome}: corpos aceitos por ${funcao}`,
      );
    }
    assertStringIncludes(
      catalogo,
      "coalesce(vivo = ANY(hashes) AND contrato, false) AS ok",
    );
    const semLiterais = catalogo.replace(/'(?:[^']|'')*'/g, "''");
    assert(
      !/\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|CALL|DO)\b/i.test(
        semLiterais,
      ),
      nome,
    );
    assertEquals(ROL_FECHADO_POR_CONSULTA[nome].length, 3);
    for (const item of ROL_FECHADO_POR_CONSULTA[nome])
      assertStringIncludes(ficha, `'${item}'`);
    assert(CONSULTAS_DE_ROL_FECHADO.has(nome));
    assertStringIncludes(menu, `- ${nome}\n`);
    assertEquals(
      rpc.split(`"scripts/publicacao/consultas/${nome}.sql"`).length,
      3,
    );
  }
  const canal = JSON.parse(repo("scripts/frota/canais-de-backend.json"));
  const lotes = canal.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A,
  );
  assertEquals(lotes.length, 1);
  assertEquals(lotes[0].versoes, ["20261672000000"]);
  assertEquals(lotes[0].ausenciaConfirmadaPor, B);
  assertStringIncludes(
    rpc,
    "run: node tests/banco/rodar-isolado.cjs tests/banco/o-comprovante-nao-gasta-a-cota-do-codigo-viva.cjs",
  );
});
