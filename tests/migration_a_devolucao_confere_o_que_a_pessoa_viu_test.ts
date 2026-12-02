// A ordem das guardas é decisiva. O comportamento e o mutante rodam no Postgres efêmero do CI.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { avaliarFase0 } = require("../scripts/db-prove-rollback.cjs");
const nome = "20261674000000_a_devolucao_confere_o_que_a_pessoa_viu.sql";
const ler = (arquivo: string) =>
  Deno.readTextFileSync(new URL(`../${arquivo}`, import.meta.url)).replace(
    /\r/g,
    "",
  );

Deno.test("a trava da mesma chave vem antes da conferência da lista vista", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const corpo = sql.split("$function$")[1];
  assert.ok(corpo, "a RPC nova tem um corpo");
  const guardas = [
    "public.is_admin_atual()",
    "FOR UPDATE",
    "WHERE chave_da_solicitacao = p_chave",
    "v_quantidade_atual IS DISTINCT FROM p_quantidade_vista",
    "ERRCODE = 'PDR01'",
  ];
  let anterior = -1;
  for (const guarda of guardas) {
    const posicao = corpo.indexOf(guarda);
    assert.ok(posicao > anterior, `fora de ordem ou ausente: ${guarda}`);
    anterior = posicao;
  }
  assert.match(
    corpo.slice(anterior),
    /RETURN public\.solicitar_estorno_com_chave\(/,
  );
});

Deno.test("a mudança é aditiva e o rollback tira só a RPC nova", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.equal(
    avaliarFase0({
      sqlMigration: sql,
      sqlRollback: rollback,
      temRollback: true,
    }).recusado,
    false,
  );
  const assinatura =
    "public.solicitar_estorno_com_estado_visto(uuid, numeric, text, uuid, integer)";
  assert.ok(sql.includes("SET LOCAL lock_timeout = '5s'"));
  assert.match(sql, /SECURITY DEFINER\s+SET search_path TO 'public'/);
  assert.ok(
    sql.includes(`GRANT EXECUTE ON FUNCTION ${assinatura} TO authenticated;`),
  );
  assert.doesNotMatch(
    sql,
    /CREATE (?:OR REPLACE )?FUNCTION public\.solicitar_estorno_com_chave\s*\(/i,
  );
  assert.deepEqual(
    [...rollback.matchAll(/^DROP FUNCTION (?:IF EXISTS )?(.+);$/gm)].map(
      ([, alvo]) => alvo,
    ),
    [assinatura],
  );
  const corpo = sql.split("$function$")[1];
  assert.ok(corpo);
  const md5 = createHash("md5").update(corpo).digest("hex");
  for (const arquivo of [
    `supabase/migrations/${nome}`,
    `supabase/migrations/rollback-manual-${nome}`,
    "scripts/publicacao/consultas/227a-conferir-a-devolucao-confere-o-que-a-pessoa-viu-aplicado.sql",
    "scripts/publicacao/consultas/227b-antes-a-devolucao-confere-o-que-a-pessoa-viu-base-vigente.sql",
  ]) {
    assert.ok(ler(arquivo).includes(md5), `md5 do corpo ausente: ${arquivo}`);
  }
});
