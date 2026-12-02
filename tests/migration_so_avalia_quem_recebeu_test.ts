import assert from "node:assert/strict";
import { createRequire } from "node:module";

const versao = "20261682000000";
const nome = `${versao}_so_avalia_quem_recebeu.sql`;
const antes = "235b-antes-so-avalia-quem-recebeu-base-vigente";
const depois = "235a-conferir-so-avalia-quem-recebeu-aplicado";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );
const codigo = (sql: string) =>
  sql
    .replace(/^\s*--[^\n]*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
const condicao = (sql: string) =>
  codigo(sql)
    .match(/WITH CHECK \((.*)\);$/)?.[1]
    ?.trim();
const regraAnterior = () =>
  condicao(
    ler("supabase/migrations/20261031000000_a_moderacao_ativa_e_real.sql"),
  );

Deno.test("a política de INSERT conserva as guardas e exige entrega própria do produto", () => {
  let sql = "";
  try {
    sql = ler(`supabase/migrations/${nome}`);
  } catch (erro) {
    if (!(erro instanceof Deno.errors.NotFound)) throw erro;
  }
  assert.ok(
    sql,
    "falta a política que exige pedido próprio entregue do produto",
  );
  assert.match(
    codigo(sql),
    /^SET LOCAL lock_timeout = '5s'; ALTER POLICY reviews_insert_policy ON public\.reviews WITH CHECK \([^;]+\);$/,
  );
  assert.ok(regraAnterior(), "a política anterior tem WITH CHECK");
  assert.equal(
    condicao(sql),
    `${regraAnterior()} AND EXISTS ( SELECT 1 FROM public.marketplace_orders o JOIN public.marketplace_order_items oi ON oi.order_id = o.id WHERE o.user_id = reviews.user_id AND o.status = 'delivered' AND oi.product_id = reviews.product_id )`,
  );
  assert.match(
    ler("src/views/customer/OrderDetailsView.tsx"),
    /const mostrarCartaoDeAvaliacao =\s*!!contaDona && config\.enableReviews && order\.status === "delivered";/,
  );
});

Deno.test("rollback volta à condição anterior sem mexer nas avaliações", () => {
  const sql = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.match(
    codigo(sql),
    /^SET LOCAL lock_timeout = '5s'; ALTER POLICY reviews_insert_policy ON public\.reviews WITH CHECK \([^;]+\);$/,
  );
  assert.equal(condicao(sql), regraAnterior());
});

Deno.test("fichas de catálogo e prova viva estão ligadas aos portões", async () => {
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const workflow = ler(".github/workflows/rpc-ci.yml");
  for (const consulta of [depois, antes]) {
    const caminho = `scripts/publicacao/consultas/${consulta}.sql`;
    const ficha = ler(caminho);
    assert.equal(contarStatements(ficha), 1);
    assert.doesNotMatch(ficha, /\b(?:FROM|JOIN)\s+public\./i);
    const itens = [...ficha.matchAll(/SELECT '([^']+)'/g)].map((m) => m[1]);
    assert.equal(itens.length, 3);
    // eslint-disable-next-line security/detect-object-injection -- nomes fixos das fichas deste lote.
    assert.deepEqual(ROL_FECHADO_POR_CONSULTA[consulta], itens);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${consulta}\n`,
      ),
    );
    assert.equal(workflow.split(`"${caminho}"`).length - 1, 2);
  }
  assert.match(
    workflow,
    /node tests\/banco\/rodar-isolado\.cjs tests\/banco\/so-avalia-quem-recebeu-viva\.cjs/,
  );
  const { provasDeObjetos } = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  );
  assert.deepEqual(
    provasDeObjetos.filter((p: { versoes: string[] }) =>
      p.versoes.includes(versao),
    ),
    [{ consulta: depois, versoes: [versao], ausenciaConfirmadaPor: antes }],
  );
});
