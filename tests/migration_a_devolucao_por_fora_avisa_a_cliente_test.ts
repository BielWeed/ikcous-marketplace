import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const nome = "20261685000000_a_devolucao_por_fora_avisa_a_cliente.sql";
const antes = "238b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente";
const depois = "238a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );
const existe = (caminho: string) => {
  try {
    return Deno.statSync(new URL(`../${caminho}`, import.meta.url)).isFile;
  } catch (erro) {
    if (erro instanceof Deno.errors.NotFound) return false;
    throw erro;
  }
};

Deno.test("só a primeira marca de devolução por fora acende o sino, sem mexer nas portas do dinheiro", () => {
  const caminho = `supabase/migrations/${nome}`;
  assert.ok(
    existe(caminho),
    "falta o gatilho que avisa a cliente quando a loja registra a devolução por fora",
  );
  const sql = ler(caminho);
  assert.match(
    sql,
    /CREATE TRIGGER tr_marketplace_orders_avisa_estorno_manual\s+AFTER UPDATE OF payment_status, estorno_manual_registrado_em ON public\.marketplace_orders\s+FOR EACH ROW\s+WHEN \(NEW\.payment_status = 'estornado'\s+AND OLD\.payment_status IS DISTINCT FROM 'estornado'\s+AND OLD\.estorno_manual_registrado_em IS NULL\s+AND NEW\.estorno_manual_registrado_em IS NOT NULL\)\s+EXECUTE FUNCTION public\.estorno_manual_avisa_cliente\(\);/,
  );
  assert.match(sql, /^SET LOCAL lock_timeout = '5s';$/m);
  // Aditiva: nenhuma função de dinheiro é redefinida, nada é apagado.
  assert.doesNotMatch(
    sql,
    /CREATE OR REPLACE FUNCTION|^\s*(?:BEGIN|COMMIT);|\bDROP\b|\bDELETE\b|\bTRUNCATE\b/im,
  );
});

Deno.test("o aviso exclui o balcão e o convidado, não repete e não derruba o estorno", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const corpo = sql.split("$avisa_estorno_manual$")[1];
  assert.match(
    sql,
    /RETURNS trigger\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = ''\s+SET lock_timeout = '250ms'/,
  );
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.estorno_manual_avisa_cliente\(\) FROM PUBLIC, anon, authenticated, service_role;/,
  );
  assert.match(
    corpo,
    /NEW\.user_id IS NULL OR NEW\.canal IS NOT DISTINCT FROM 'presencial'/,
  );
  assert.match(
    corpo,
    /n\.usuario_id = NEW\.user_id\s+AND n\.dados ->> 'evento' = 'estorno_manual_registrado'\s+AND n\.dados ->> 'order_id' = NEW\.id::text/,
  );
  assert.match(
    corpo,
    /VALUES \(NEW\.user_id, 'info', 'A loja informou a devolução',\s+'A loja informou que já devolveu o dinheiro deste pedido\. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer\. Se não recebeu, fale com a loja informando o número do pedido\.',\s+jsonb_build_object\('order_id', NEW\.id, 'evento', 'estorno_manual_registrado'\)\);/,
  );
  // Sem valor em R$: a loja pode ter devolvido por outro meio e outro valor.
  assert.doesNotMatch(corpo, /R\$|total|valor/);
  assert.match(
    corpo,
    /INSERT INTO public\.notificacoes[\s\S]*?EXCEPTION WHEN query_canceled OR OTHERS THEN\s+RAISE WARNING/,
  );
});

Deno.test("rollback só retira o gatilho e a função novos; as fichas 238a/238b protegem a aplicação", async () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.match(
    rollback,
    /DROP TRIGGER IF EXISTS tr_marketplace_orders_avisa_estorno_manual ON public\.marketplace_orders;[\s\S]*?DROP FUNCTION IF EXISTS public\.estorno_manual_avisa_cliente\(\);/,
  );
  assert.doesNotMatch(
    rollback,
    /\b(?:DELETE FROM public\.|TRUNCATE|CASCADE|DROP TABLE)\b/i,
  );
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const hash = createHash("md5")
    .update(sql.split("$avisa_estorno_manual$")[1])
    .digest("hex");
  for (const consulta of [antes, depois]) {
    const ficha = ler(`scripts/publicacao/consultas/${consulta}.sql`);
    assert.equal(contarStatements(ficha), 1);
    const itens = [...ficha.matchAll(/SELECT '([^']+)'/g)].map((m) => m[1]);
    assert.equal(itens.length, 4);
    // eslint-disable-next-line security/detect-object-injection -- nomes fechados das duas fichas.
    assert.deepEqual(ROL_FECHADO_POR_CONSULTA[consulta], itens);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.equal(ficha.includes(hash), consulta === depois);
    assert.doesNotMatch(ficha, /\b(?:FROM|JOIN)\s+public\./i);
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
  const { provasDeObjetos } = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  );
  assert.ok(
    provasDeObjetos.some(
      (p: {
        consulta: string;
        ausenciaConfirmadaPor: string;
        versoes: string[];
      }) =>
        p.consulta === depois &&
        p.ausenciaConfirmadaPor === antes &&
        p.versoes.length === 1 &&
        p.versoes[0] === "20261685000000",
    ),
  );
  assert.ok(
    ler(".github/workflows/rpc-ci.yml").includes(
      "node tests/banco/rodar-isolado.cjs tests/banco/a-devolucao-por-fora-avisa-a-cliente-viva.cjs",
    ),
    "a prova viva roda no job do dinheiro",
  );
});
