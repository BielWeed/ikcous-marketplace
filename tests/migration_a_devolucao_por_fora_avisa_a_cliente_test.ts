import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const versao = "20261686000000";
const nome = `${versao}_a_devolucao_por_fora_avisa_a_cliente.sql`;
const antes = "239b-antes-a-devolucao-por-fora-avisa-a-cliente-base-vigente";
const depois = "239a-conferir-a-devolucao-por-fora-avisa-a-cliente-aplicado";
const MARCA =
  "PERFORM set_config('app.estorno_por_fora', p_order_id::text, true);";
const ler = (caminho: string) =>
  Deno.readTextFileSync(new URL(`../${caminho}`, import.meta.url)).replace(
    /\r\n/g,
    "\n",
  );
const md5 = (s: string) => createHash("md5").update(s).digest("hex");
const existe = (caminho: string) => {
  try {
    return Deno.statSync(new URL(`../${caminho}`, import.meta.url)).isFile;
  } catch (erro) {
    if (erro instanceof Deno.errors.NotFound) return false;
    throw erro;
  }
};

/** A ÚLTIMA definição de `fn` num texto: do CREATE (em começo de linha) ao fechamento do corpo. */
function definicao(sql: string, fn: string): string | null {
  const cabeca = `\nCREATE OR REPLACE FUNCTION public.${fn}(`;
  const ultima = `\n${sql}`.lastIndexOf(cabeca);
  if (ultima < 0) return null;
  const resto = sql.slice(ultima);
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)\n/.exec(resto);
  assert.ok(abre, `${fn}: sem AS $tag$`);
  const fecha = resto.indexOf(`\n${abre[1]};`, abre.index + abre[0].length);
  assert.ok(fecha > 0, `${fn}: corpo sem fechamento`);
  return resto.slice(0, fecha + abre[1].length + 2);
}
const corpo = (def: string) => {
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)/.exec(def);
  assert.ok(abre);
  const ini = abre.index + abre[0].length;
  return def.slice(ini, def.indexOf(abre[1], ini));
};

/** O corpo VIVO antes desta: a última migration ANTERIOR que define a função. */
function vivoAntes(fn: string): { arquivo: string; def: string } {
  const nomes = [
    ...Deno.readDirSync(new URL("../supabase/migrations/", import.meta.url)),
  ]
    .filter((e) => e.isFile && /^\d{14}_.*\.sql$/.test(e.name) && e.name < nome)
    .map((e) => e.name)
    .sort()
    .reverse();
  for (const arquivo of nomes) {
    const def = definicao(ler(`supabase/migrations/${arquivo}`), fn);
    if (def !== null) return { arquivo, def };
  }
  throw new Error(`${fn}: nenhuma definição anterior`);
}

const PORTAS = [
  {
    fn: "registrar_estorno_manual",
    assinatura: "public.registrar_estorno_manual(uuid)",
    origem: "20261197000000_dinheiro_exige_admin_atual.sql",
    indent: "        ",
  },
  {
    fn: "registrar_estorno_manual_apos_espera",
    assinatura: "public.registrar_estorno_manual_apos_espera(uuid,uuid,text)",
    origem: "20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql",
    indent: "  ",
  },
];

Deno.test("1686: migration transacional pelo aplicador, reaplicável e sem apagar dado", () => {
  assert.ok(existe(`supabase/migrations/${nome}`), "falta a migration 1686");
  assert.ok(existe(`supabase/migrations/rollback-manual-${nome}`));
  const sql = ler(`supabase/migrations/${nome}`);
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  const require = createRequire(import.meta.url);
  const {
    avaliarFase0,
    removerRuido,
  } = require("../scripts/db-prove-rollback.cjs");
  const fase0 = avaliarFase0({
    sqlMigration: sql,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.deepEqual(fase0.motivos, []);
  assert.match(sql, /^SET LOCAL lock_timeout = '5s';$/m);
  assert.match(rollback, /^SET LOCAL lock_timeout = '5s';$/m);
  // Aditiva: fora dos corpos, nada se apaga nem se escreve; o gatilho entra por CREATE OR REPLACE.
  const fora = removerRuido(sql);
  assert.doesNotMatch(
    fora,
    /\bDROP\b|\bDELETE\b|\bTRUNCATE\b|\bALTER TABLE\b|\bINSERT\b|\bUPDATE\s+public\./i,
  );
  assert.match(
    sql,
    /^CREATE OR REPLACE TRIGGER tr_marketplace_orders_avisa_estorno_manual$/m,
  );
  assert.doesNotMatch(
    rollback,
    /\b(?:DELETE FROM|TRUNCATE|CASCADE|DROP TABLE)\b/i,
  );
  // O rollback desliga só os avisos futuros: o histórico do sino fica.
  assert.match(
    rollback,
    /DROP TRIGGER IF EXISTS tr_marketplace_orders_avisa_estorno_manual ON public\.marketplace_orders;\nDROP FUNCTION IF EXISTS public\.estorno_manual_avisa_cliente\(\);/,
  );
});

Deno.test("1686: as duas portas que estornam o pedido são o corpo VIVO + só a linha da marca, logo antes do UPDATE", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  for (const p of PORTAS) {
    const vivo = vivoAntes(p.fn);
    assert.equal(
      vivo.arquivo,
      p.origem,
      `${p.fn}: a última definição anterior`,
    );
    const novo = definicao(sql, p.fn);
    assert.ok(novo, `${p.fn}: a migration não redefine`);
    assert.equal(sql.split(`FUNCTION public.${p.fn}(`).length - 1, 1);
    const alvo = `\n${p.indent}UPDATE public.marketplace_orders\n${p.indent}   SET payment_status = 'estornado',`;
    assert.equal(
      vivo.def.split(alvo).length - 1,
      1,
      `${p.fn}: um UPDATE que estorna`,
    );
    assert.equal(
      novo,
      vivo.def.replace(alvo, `\n${p.indent}${MARCA}${alvo}`),
      `${p.fn}: algo além da marca mudou`,
    );
    const hVivo = md5(corpo(vivo.def));
    const hNovo = md5(corpo(novo));
    // Pré-voo (vigente, desta), postflight e as fichas citam os dois corpos.
    assert.ok(
      sql.includes(`('${p.assinatura}', '${hVivo}', '${hNovo}')`),
      p.fn,
    );
    assert.ok(
      ler(`scripts/publicacao/consultas/${antes}.sql`).includes(`'${hVivo}'`),
    );
    assert.ok(
      !ler(`scripts/publicacao/consultas/${antes}.sql`).includes(hNovo),
    );
    assert.ok(
      ler(`scripts/publicacao/consultas/${depois}.sql`).includes(`'${hNovo}'`),
    );
    assert.ok(
      !ler(`scripts/publicacao/consultas/${depois}.sql`).includes(hVivo),
    );
  }
});

Deno.test("1686: a porta com origem estorna pela porta de sempre e não muda", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const origem = vivoAntes("registrar_estorno_manual_com_origem");
  assert.equal(
    origem.arquivo,
    "20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql",
  );
  const c = corpo(origem.def);
  // As duas saídas dela chamam a porta que agora marca; nenhuma muda payment_status sozinha.
  assert.equal(
    c.split("public.registrar_estorno_manual(p_order_id)").length - 1,
    2,
  );
  assert.doesNotMatch(c, /payment_status\s*=\s*'estornado'/);
  assert.ok(
    !sql.includes("FUNCTION public.registrar_estorno_manual_com_origem("),
  );
  assert.ok(
    sql.includes(`IS DISTINCT FROM '${md5(c)}'`),
    "pré-voo confere o corpo da 1675",
  );
});

Deno.test("1686: o rollback devolve, byte a byte, os corpos vivos de antes", () => {
  const rollback = ler(`supabase/migrations/rollback-manual-${nome}`);
  const sql = ler(`supabase/migrations/${nome}`);
  for (const p of PORTAS) {
    const vivo = vivoAntes(p.fn);
    const devolvido = definicao(rollback, p.fn);
    assert.equal(devolvido, vivo.def, `${p.fn}: o rollback não é o corpo vivo`);
    const hNovo = md5(corpo(definicao(sql, p.fn) ?? ""));
    // O pré-voo do rollback aceita o desta e o vigente; o postflight exige o vigente.
    assert.ok(
      rollback.includes(
        `('${p.assinatura}', '${md5(corpo(vivo.def))}', '${hNovo}')`,
      ),
    );
    assert.ok(rollback.includes(`IS DISTINCT FROM '${md5(corpo(vivo.def))}'`));
  }
});

Deno.test("1686: o aviso só sai com a marca do próprio pedido; balcão e convidado ficam de fora", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const def = definicao(sql, "estorno_manual_avisa_cliente");
  assert.ok(def);
  assert.match(
    def,
    /RETURNS trigger\nLANGUAGE plpgsql\nSECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '250ms'/,
  );
  const c = corpo(def);
  // A guarda da marca é a PRIMEIRA instrução: sem ela o carimbo do MP/contestação/balcão avisaria.
  const instrucoes = c.replace(/^\s*--[^\n]*\n/gm, "").trim();
  assert.ok(
    instrucoes.startsWith(
      "BEGIN\n  IF current_setting('app.estorno_por_fora', true) IS DISTINCT FROM NEW.id::text THEN\n    RETURN NEW;\n  END IF;",
    ),
  );
  assert.match(
    c,
    /NEW\.user_id IS NULL OR NEW\.canal IS NOT DISTINCT FROM 'presencial'/,
  );
  assert.match(
    c,
    /n\.usuario_id = NEW\.user_id\s+AND n\.dados ->> 'evento' = 'estorno_manual_registrado'\s+AND n\.dados ->> 'order_id' = NEW\.id::text/,
  );
  assert.match(
    c,
    /VALUES \(NEW\.user_id, 'info', 'A loja informou a devolução',\s+'A loja informou que já devolveu o dinheiro deste pedido\. Dependendo de como foi feita a devolução, pode levar alguns dias para aparecer\. Se não recebeu, fale com a loja informando o número do pedido\.',\s+jsonb_build_object\('order_id', NEW\.id, 'evento', 'estorno_manual_registrado'\)\);/,
  );
  // Sem valor em R$: a loja pode ter devolvido por outro meio e outro valor.
  assert.doesNotMatch(c, /R\$|total|valor/);
  assert.match(
    c,
    /INSERT INTO public\.notificacoes[\s\S]*?EXCEPTION WHEN query_canceled OR OTHERS THEN\s+RAISE WARNING/,
  );
  assert.match(
    sql,
    /REVOKE ALL ON FUNCTION public\.estorno_manual_avisa_cliente\(\) FROM PUBLIC, anon, authenticated, service_role;/,
  );
  assert.match(
    sql,
    /CREATE OR REPLACE TRIGGER tr_marketplace_orders_avisa_estorno_manual\nAFTER UPDATE OF payment_status, estorno_manual_registrado_em ON public\.marketplace_orders\nFOR EACH ROW\nWHEN \(NEW\.payment_status = 'estornado'\n {6}AND OLD\.payment_status IS DISTINCT FROM 'estornado'\n {6}AND OLD\.estorno_manual_registrado_em IS NULL\n {6}AND NEW\.estorno_manual_registrado_em IS NOT NULL\)\nEXECUTE FUNCTION public\.estorno_manual_avisa_cliente\(\);/,
  );
  // Só as duas portas marcam: nenhuma outra função do repositório escreve a marca.
  assert.equal(sql.split(MARCA).length - 1, 2);
  const hAviso = md5(c);
  assert.ok(
    ler(`scripts/publicacao/consultas/${depois}.sql`).includes(`'${hAviso}'`),
  );
  assert.ok(!ler(`scripts/publicacao/consultas/${antes}.sql`).includes(hAviso));
});

Deno.test("1686: as fichas anteriores aceitam os corpos desta como sucessores, e só eles", () => {
  const sql = ler(`supabase/migrations/${nome}`);
  const [manual, espera] = PORTAS.map((p) => ({
    vivo: md5(corpo(vivoAntes(p.fn).def)),
    novo: md5(corpo(definicao(sql, p.fn) ?? "")),
  }));
  assert.ok(
    ler(
      "scripts/publicacao/consultas/8e-conferir-92-a-202-aplicado.sql",
    ).includes(`('registrar_estorno_manual', '${manual.novo}', '${versao}')`),
  );
  const limpa = (s: string) =>
    s.replace(/^\s*--[^\n]*\n/gm, "").replace(/\s+/g, " ");
  assert.ok(
    limpa(
      ler(
        "scripts/publicacao/consultas/228a-conferir-a-devolucao-por-fora-guarda-a-origem-aplicado.sql",
      ),
    ).includes(
      `WHEN t.nome = 'registrar_estorno_manual' AND md5(replace(p.prosrc, chr(13), '')) = '${manual.novo}' THEN '${manual.vivo}'`,
    ),
  );
  assert.ok(
    limpa(
      ler(
        "scripts/publicacao/consultas/43a-conferir-reembolso-em-duvida-aplicado.sql",
      ),
    ).includes(
      `WHEN t.chave = 'esperaped' AND md5(replace(p.prosrc, chr(13), '')) = '${espera.novo}' THEN t.hash_desta`,
    ),
  );
});

Deno.test("1686: fichas 239a/239b de rol fechado, só catálogo, e o lote registrado no portão e no CI", async () => {
  const require = createRequire(import.meta.url);
  const {
    contarStatements,
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  for (const consulta of [antes, depois]) {
    const ficha = ler(`scripts/publicacao/consultas/${consulta}.sql`);
    assert.equal(contarStatements(ficha), 1);
    const itens = [...ficha.matchAll(/SELECT '([^']+)', '/g)].map((m) => m[1]);
    assert.equal(itens.length, 8);
    // eslint-disable-next-line security/detect-object-injection -- nomes fechados das duas fichas.
    assert.deepEqual(ROL_FECHADO_POR_CONSULTA[consulta], itens);
    assert.ok(CONSULTAS_DE_ROL_FECHADO.has(consulta));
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
        p.versoes[0] === versao,
    ),
  );
  assert.ok(
    ler(".github/workflows/rpc-ci.yml").includes(
      "node tests/banco/rodar-isolado.cjs tests/banco/a-devolucao-por-fora-avisa-a-cliente-viva.cjs",
    ),
    "a prova viva roda no job do dinheiro",
  );
});

Deno.test("1686: quem desfaz a 1197, a 1241 ou a 1675 desfaz esta antes", () => {
  const posterior = "a-devolucao-por-fora-avisa-a-cliente-posterior.cjs";
  assert.ok(
    ler("tests/banco/origem-da-devolucao-posterior.cjs").includes(posterior),
  );
  for (const arq of [
    "reembolso-em-duvida-viva.cjs",
    "reembolso-em-duvida-portao-viva.cjs",
  ]) {
    const t = ler(`tests/banco/${arq}`);
    // Toda chamada que antecede o rollback da 1241 nessas provas chama também a desta.
    assert.equal(
      t.split(`${posterior}").desfazerAvisoDaDevolucaoPorForaNaTransacao(`)
        .length - 1,
      t.split("desfazerAvisoDoValeTrocaNaTransacao(\n").length - 1,
      arq,
    );
  }
  const sucessoras = ler("tests/banco/sucessoras-da-99.cjs");
  // NOMES é em ordem de aplicação e desfaz na ordem inversa: a 1686 vem DEPOIS da 1675 (cai antes dela).
  // Não precisa ser a última: a 20261688000000 (painel_inicio, função disjunta) entrou depois no trem-257.
  const fimDeNomes = sucessoras.indexOf("\n];");
  const posDesta = sucessoras.indexOf(`"${nome}",`);
  const posDa1675 = sucessoras.indexOf(
    '"20261675000000_a_devolucao_por_fora_guarda_de_onde_saiu_o_dinheiro.sql",',
  );
  assert.ok(
    posDa1675 >= 0 && posDesta > posDa1675 && posDesta < fimDeNomes,
    "a 1686 está em NOMES, depois da 1675",
  );
  assert.ok(sucessoras.includes(`["${nome}", 2]`));
});
