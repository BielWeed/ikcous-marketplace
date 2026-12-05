import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
const nome = "20261711000000_a_cliente_sem_conta_pede_desistencia.sql";
const pasta = new URL("../supabase/migrations/", import.meta.url);

function ler(arquivo: string) {
  try {
    return Deno.readTextFileSync(new URL(arquivo, pasta));
  } catch (erro) {
    if (erro instanceof Deno.errors.NotFound) return "";
    throw erro;
  }
}

Deno.test("desistência por contato guarda solicitações em tabela privada", () => {
  const sql = ler(nome);
  assert.match(
    sql,
    /CREATE TABLE IF NOT EXISTS public\.desistencias_por_contato/i,
  );
  assert.match(
    sql,
    /ALTER TABLE public\.desistencias_por_contato ENABLE ROW LEVEL SECURITY/i,
  );
  assert.match(
    sql,
    /REVOKE ALL ON TABLE public\.desistencias_por_contato FROM PUBLIC, anon, authenticated/i,
  );
});

Deno.test("desistência por contato só procura pedido se o número for informado", () => {
  assert.match(
    ler(nome),
    /AND v_numero IS NOT NULL\s+AND right\(o\.id::text, 6\) = lower\(v_numero\)/i,
  );
});

Deno.test("desistência por contato tem rollback e não abre transação própria", () => {
  const sqlMigration = ler(nome);
  const sqlRollback = ler(`rollback-manual-${nome}`);
  assert.match(
    sqlRollback,
    /DROP TABLE IF EXISTS public\.desistencias_por_contato/i,
  );
  assert.equal(
    avaliarFase0({ sqlMigration, sqlRollback, temRollback: true }).recusado,
    false,
  );
});

Deno.test("desistência por contato entra na publicação e nas provas do banco", () => {
  const raiz = new URL("../", import.meta.url);
  const arquivo = (nome: string) => Deno.readTextFileSync(new URL(nome, raiz));
  const antes = "220b-antes-desistencia-por-contato";
  const depois = "220a-conferir-desistencia-por-contato";
  for (const arq of [
    "scripts/frota/canais-de-backend.json",
    "scripts/publicacao/conferir-banco.cjs",
    "scripts/frota/publicar-release.mjs",
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ]) {
    assert.ok(arquivo(arq).includes(antes), `${arq}: ficha anterior ausente`);
    assert.ok(arquivo(arq).includes(depois), `${arq}: ficha posterior ausente`);
  }
  assert.ok(arquivo("scripts/db-apply.cjs").includes(nome));
  assert.ok(
    arquivo(".github/workflows/rpc-ci.yml").includes(
      "tests/banco/desistencia-por-contato-viva.cjs",
    ),
  );
  const { funcoes } = JSON.parse(
    arquivo("tests/banco/portas-do-visitante-permitidas.json"),
  );
  for (const nome of [
    "registrar_desistencia_por_contato",
    "admin_desistencias_listar",
    "admin_desistencia_marcar",
  ]) {
    assert.ok(
      funcoes.some((p: { funcao: string }) =>
        p.funcao.startsWith(`public.${nome}(`),
      ),
    );
  }
});
