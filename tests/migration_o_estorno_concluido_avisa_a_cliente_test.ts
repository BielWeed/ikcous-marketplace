import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const nome = "20261677000000_o_estorno_concluido_avisa_a_cliente.sql";
const antes = "230b-antes-o-estorno-concluido-avisa-a-cliente-base-vigente";
const depois = "230a-conferir-o-estorno-concluido-avisa-a-cliente-aplicado";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );

Deno.test("só o carimbo de conclusão da parcela enfileira o sino no fim da transação", () => {
  const caminho = `supabase/migrations/${nome}`;
  assert.ok(
    (() => {
      try {
        return Deno.statSync(new URL(`../${caminho}`, import.meta.url)).isFile;
      } catch (erro) {
        if (erro instanceof Deno.errors.NotFound) return false;
        throw erro;
      }
    })(),
    "falta o gatilho que avisa quando a parcela do estorno é concluída",
  );
  const sql = ler(caminho);
  assert.match(
    sql,
    /CREATE CONSTRAINT TRIGGER tr_order_refunds_avisa_estorno_cancelado\s+AFTER UPDATE OF concluido_em ON public\.order_refunds\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW\s+WHEN \(OLD\.concluido_em IS NULL AND NEW\.concluido_em IS NOT NULL AND NEW\.status = 'concluido'\)/,
  );
  assert.doesNotMatch(
    sql,
    /CREATE OR REPLACE FUNCTION|^\s*(?:BEGIN|COMMIT);/im,
  );
});

Deno.test("cancelamento com conta avisa pelo id da parcela, sem competir com devolução de produto", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const corpo = sql.split("$avisa_estorno$")[1];
  assert.match(
    sql,
    /RETURNS trigger\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = ''\s+SET lock_timeout = '250ms'/,
  );
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.estorno_cancelado_avisa_cliente\(\) FROM PUBLIC, anon, authenticated, service_role;/,
  );
  assert.match(corpo, /o\.status = 'cancelled'\s+AND o\.user_id IS NOT NULL/);
  assert.match(
    corpo,
    /r\.id = NEW\.id\s+AND r\.status = 'concluido'\s+AND r\.concluido_em IS NOT NULL/,
  );
  assert.match(corpo, /d\.order_id = NEW\.order_id AND d\.refund_id = NEW\.id/);
  assert.match(corpo, /n\.dados ->> 'refund_id' = NEW\.id::text/);
  assert.match(corpo, /Seu dinheiro voltou: R\$ /);
  assert.match(corpo, /WHEN 'pix' THEN ' No Pix, cai na conta de origem\.'/);
  assert.match(
    corpo,
    /INSERT INTO public\.notificacoes[\s\S]*?'refund_id', NEW\.id[\s\S]*?EXCEPTION WHEN query_canceled OR OTHERS THEN\s+RAISE WARNING/,
  );
});

Deno.test("db-apply confere os quatro marcadores do corpo que avisa do estorno", () => {
  const require = createRequire(import.meta.url);
  const { VERIFICACOES, avaliarChecagem } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(nome);
  assert.ok(Array.isArray(entrada), "falta a entrada da migration no db-apply");
  assert.equal(entrada.length, 1);
  const [checagem] = entrada;
  assert.equal(checagem.funcao, "estorno_cancelado_avisa_cliente");
  assert.deepEqual(
    checagem.esperado.map((m: { texto: string; vezes: number }) => [
      m.texto,
      m.vezes,
    ]),
    [
      ["r.concluido_em IS NOT NULL", 1],
      ["d.refund_id = NEW.id", 1],
      ["INSERT INTO public.notificacoes", 1],
      ["RAISE WARNING", 1],
    ],
  );
  const corpo = ler(`supabase/migrations/${nome}`).split("$avisa_estorno$")[1];
  const resultado = avaliarChecagem(corpo, checagem);
  assert.equal(resultado.situacao, "verificada", resultado.linhas.join("\n"));
});

Deno.test("rollback só retira o gatilho e a função novos; as fichas 230a/230b protegem a aplicação", async () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.match(
    rollback,
    /DROP TRIGGER IF EXISTS tr_order_refunds_avisa_estorno_cancelado ON public\.order_refunds;[\s\S]*?DROP FUNCTION IF EXISTS public\.estorno_cancelado_avisa_cliente\(\);/,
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
    .update(sql.split("$avisa_estorno$")[1])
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
        p.versoes[0] === "20261677000000",
    ),
  );
});
