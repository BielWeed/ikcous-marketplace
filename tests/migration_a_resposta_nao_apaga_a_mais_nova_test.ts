import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const nome = "20261670000000_a_resposta_nao_apaga_a_mais_nova.sql";
const antes = "223b-antes-a-resposta-nao-apaga-a-mais-nova-base-vigente";
const depois = "223a-conferir-a-resposta-nao-apaga-a-mais-nova-aplicado";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );

Deno.test("só grava se a versão bater na escrita, antes de avisar a cliente", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const corpo = sql.split("$function$")[1];
  assert.ok(corpo);
  assert.match(
    sql,
    /FUNCTION public\.answer_question_if_current\(\s*p_question_id uuid,\s*p_answer text,\s*p_versao_vista jsonb\s*\)\s*RETURNS boolean\s*LANGUAGE plpgsql\s*SECURITY DEFINER\s*SET search_path = ''/,
  );
  assert.doesNotMatch(sql, /FUNCTION public\.answer_question_atomic/);
  assert.match(
    corpo,
    /IF NOT public\.is_admin_atual\(\) THEN[\s\S]*?INSERT INTO public\.answers/,
  );
  assert.match(
    corpo,
    /IF p_versao_vista IS NULL THEN[\s\S]*?ON CONFLICT \(question_id\) DO NOTHING/,
  );
  assert.match(
    corpo,
    /UPDATE public\.answers AS a[\s\S]*?WHERE a\.question_id = p_question_id\s+AND a\.id = \(p_versao_vista ->> 'id'\)::uuid\s+AND a\.created_at = \(p_versao_vista ->> 'createdAt'\)::timestamptz\s+AND a\.answer = p_versao_vista ->> 'answer';/,
  );
  assert.match(
    corpo,
    /IF NOT FOUND THEN\s*RETURN false;\s*END IF;[\s\S]*?INSERT INTO public\.notificacoes[\s\S]*?RETURN true;/,
  );
  assert.match(
    sql,
    /REVOKE (?:ALL|EXECUTE) ON FUNCTION public\.answer_question_if_current\(uuid, text, jsonb\) FROM PUBLIC, anon;/,
  );
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.answer_question_if_current\(uuid, text, jsonb\) TO authenticated, service_role;/,
  );
});

Deno.test("pergunta só com espaços em branco é recusada sem validar linhas antigas; rollback remove apenas os objetos novos", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  assert.match(
    sql,
    /SET LOCAL lock_timeout = '5s';\s*ALTER TABLE public\.questions\s+ADD CONSTRAINT questions_question_nao_vazia CHECK \(question ~ '\[\^\[:space:\]\]'\) NOT VALID;/,
  );
  assert.match(
    rollback,
    /ALTER TABLE public\.questions\s+DROP CONSTRAINT IF EXISTS questions_question_nao_vazia;/,
  );
  assert.match(
    rollback,
    /DROP FUNCTION IF EXISTS public\.answer_question_if_current\(uuid, text, jsonb\);/,
  );
  assert.doesNotMatch(rollback, /\b(?:DELETE|TRUNCATE|DROP TABLE)\b/i);
});

Deno.test("a reversão da 97 reconhece a migration 670 pelas duas listas", () => {
  for (const arquivo of ["admin-atual-viva.cjs", "pagamentos-rpc-viva.cjs"]) {
    const prova = ler(`tests/banco/${arquivo}`);
    // A 1670 vem logo depois da ordem dos banners. As posteriores entram depois, em ordem.
    const itens = prova
      .split("\n")
      .map((linha: string) => linha.trim())
      .filter((linha: string) => linha.length > 0 && !linha.startsWith("//"));
    const inicio = itens.findIndex((linha: string) =>
      linha.startsWith("const POSTERIORES_A_97 = ["),
    );
    assert.ok(inicio >= 0, `${arquivo} sem POSTERIORES_A_97`);
    const fim = itens.indexOf("];", inicio);
    assert.deepEqual(itens.slice(fim - 7, fim + 1), [
      "A_ORDEM_DOS_BANNERS,",
      "A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA,",
      "DEVOLUCAO_COM_ESTADO_VISTO,",
      "ORIGEM_DA_DEVOLUCAO,",
      "DESISTENCIA_POR_CONTATO,",
      "DESISTENCIA_VISIVEL,",
      "DESFAZER_O_REGISTRO,",
      "];",
    ]);
    assert.match(
      prova,
      /require\("\.\/a-resposta-nao-apaga-a-mais-nova-posterior\.cjs"\)/,
    );
  }
  const require = createRequire(import.meta.url);
  const {
    A_RESPOSTA_NAO_APAGA_A_MAIS_NOVA: posterior,
  } = require("./banco/a-resposta-nao-apaga-a-mais-nova-posterior.cjs");
  assert.ok(Object.isFrozen(posterior));
  assert.equal(posterior.nome, nome);
  assert.match(
    posterior.noAr,
    /to_regprocedure\('public\.answer_question_if_current\(uuid,text,jsonb\)'\) IS NOT NULL AS sim$/,
  );
});

Deno.test("223a/223b conferem apenas catálogo, têm rol fechado e entram no plano de banco", async () => {
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const corpo = ler(`supabase/migrations/${nome}`).split("$function$")[1];
  const hash = createHash("md5").update(corpo).digest("hex");
  for (const consulta of [antes, depois]) {
    const sql = ler(`scripts/publicacao/consultas/${consulta}.sql`);
    assert.equal(contarStatements(sql), 1);
    const linhas = [...sql.matchAll(/SELECT '([^']+)'/g)].map((m) => m[1]);
    assert.equal(linhas.length, 4);
    // eslint-disable-next-line security/detect-object-injection -- consulta vem do par fixo 223a/223b.
    assert.deepEqual(ROL_FECHADO_POR_CONSULTA[consulta], linhas);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
    assert.equal(sql.includes(hash), consulta === depois);
    if (consulta === depois) {
      assert.ok(sql.includes("(question ~ ''[^[:space:]]''::text)"));
    }
    assert.doesNotMatch(sql, /\b(?:FROM|JOIN)\s+public\./i);
    assert.ok(
      ler(".github/workflows/conferir-banco-da-loja.yml").includes(
        `- ${consulta}\n`,
      ),
    );
  }
  const { provasDeObjetos } = JSON.parse(
    ler("scripts/frota/canais-de-backend.json"),
  );
  assert.deepEqual(
    provasDeObjetos.find((p: { consulta: string }) => p.consulta === depois)
      ?.versoes,
    ["20261670000000"],
  );
  assert.equal(
    provasDeObjetos.find((p: { consulta: string }) => p.consulta === depois)
      ?.ausenciaConfirmadaPor,
    antes,
  );
});
