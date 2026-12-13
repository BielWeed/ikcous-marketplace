/* eslint-disable security/detect-object-injection, security/detect-unsafe-regex -- chaves e padrões literais deste teste, sem entrada externa. */
// A LOJA REGISTRA A DEVOLUCAO DO PEDIDO PAGO NA MAO (20261715000000 e 20261716000000): prova offline dos dois pares
// migration/rollback e da publicacao (fichas 267a/267b e 268a/268b). O comportamento (o dinheiro da devolucao da cliente nao muda,
// quem pode, aviso sem dono) fica nas provas vivas tests/banco/a-devolucao-aguenta-nao-ter-dono-viva.cjs e
// tests/banco/a-loja-registra-a-devolucao-viva.cjs.
// Roda em `deno test --allow-read --allow-env --no-check --sloppy-imports`.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const DIR = new URL("../", import.meta.url);
const ler = (rel: string) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const M = "supabase/migrations/";
const N15 = "20261715000000_a_devolucao_aguenta_nao_ter_dono.sql";
const N16 =
  "20261716000000_a_loja_registra_a_devolucao_do_pedido_pago_na_mao.sql";
const N98 = "20261698000000_a_devolucao_inteira_devolve_o_que_foi_pago.sql";
const N45 = "20261645000000_o_aviso_do_vale_troca_diz_que_a_loja_combina.sql";
const N25 =
  "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql";
const F267A = "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado";
const F267B = "267b-antes-a-devolucao-aguenta-nao-ter-dono-base-vigente";
const F268A = "268a-conferir-a-loja-registra-a-devolucao-aplicado";
const F268B = "268b-antes-a-loja-registra-a-devolucao-base-vigente";
const ficha = (n: string) => ler(`scripts/publicacao/consultas/${n}.sql`);
const md5 = (s: string) => createHash("md5").update(s).digest("hex") as string;

/** O corpo (entre as duas marcas) da ULTIMA definicao da funcao no arquivo. */
function corpo(arquivo: string, nome: string, tag: string): string {
  const t = ler(M + arquivo);
  const i = t.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
  assert(i >= 0, `${arquivo} nao define ${nome}`);
  const a = t.indexOf(`AS ${tag}`, i) + `AS ${tag}`.length;
  return t.slice(a, t.indexOf(`${tag};`, a));
}

const AVISA = "devolucao_avisa_o_cliente";
const REEMB = "devolucao__avisar_reembolso";
const SOLIC = "solicitar_devolucao";

Deno.test("1715/1716: os rollbacks trazem os corpos de antes byte a byte, e os pre-voos e as fichas citam os md5 dos arquivos", () => {
  const avisaVelho = corpo(N45, AVISA, "$avisa_o_cliente$");
  const reembVelho = corpo(N25, REEMB, "$avisar_reembolso$");
  const solicVelho = corpo(N98, SOLIC, "$$");
  assert.equal(
    corpo(`rollback-manual-${N15}`, AVISA, "$avisa_o_cliente$"),
    avisaVelho,
  );
  assert.equal(
    corpo(`rollback-manual-${N15}`, REEMB, "$avisar_reembolso$"),
    reembVelho,
  );
  assert.equal(corpo(`rollback-manual-${N16}`, SOLIC, "$$"), solicVelho);

  const novos = {
    [AVISA]: md5(corpo(N15, AVISA, "$avisa_o_cliente$")),
    [REEMB]: md5(corpo(N15, REEMB, "$avisar_reembolso$")),
    [SOLIC]: md5(corpo(N16, SOLIC, "$$")),
    abrir: md5(corpo(N16, "devolucao__abrir", "$$")),
    loja: md5(
      corpo(N16, "admin_devolucao_registrar_na_loja", "$registrar_na_loja$"),
    ),
  };
  for (const [nome, hashes] of [
    [N15, [md5(avisaVelho), md5(reembVelho), novos[AVISA], novos[REEMB]]],
    [
      `rollback-manual-${N15}`,
      [md5(avisaVelho), md5(reembVelho), novos[AVISA], novos[REEMB]],
    ],
    [N16, [md5(solicVelho), novos[SOLIC], novos.abrir, novos.loja]],
    [
      `rollback-manual-${N16}`,
      [md5(solicVelho), novos[SOLIC], novos.abrir, novos.loja],
    ],
  ] as [string, string[]][]) {
    const sql = ler(M + nome);
    for (const h of hashes) assert(sql.includes(`'${h}'`), `${nome}: ${h}`);
  }
  for (const [f, hashes] of [
    [F267A, [novos[AVISA], novos[REEMB]]],
    [F267B, [md5(avisaVelho), md5(reembVelho)]],
    [F268A, [novos.abrir, novos[SOLIC], novos.loja]],
    [F268B, [md5(solicVelho)]],
  ] as [string, string[]][]) {
    const sql = ficha(f);
    for (const h of hashes) assert(sql.includes(`'${h}'`), `${f}: ${h}`);
  }
});

Deno.test("1715: as guardas sao a UNICA diferenca dos dois corpos de aviso, e aparecem antes de qualquer INSERT", () => {
  for (const [nome, tag, antigo, alvo] of [
    [AVISA, "$avisa_o_cliente$", N45, "IF NEW.user_id IS NULL THEN"],
    [REEMB, "$avisar_reembolso$", N25, "IF v_d.user_id IS NULL THEN"],
  ]) {
    const novo = corpo(N15, nome, tag);
    const semGuarda = novo
      .replace(
        /\n[ \t]*-- 20261715000000:[^\n]*(\n[ \t]*--[^\n]*)?\n[ \t]*IF (NEW|v_d)\.user_id IS NULL THEN\n[ \t]*RETURN (NEW|false);\n[ \t]*END IF;/,
        "",
      )
      // A da loja, só no aviso de status: a devolução registrada pela loja não avisa a aprovação.
      .replace(
        /\n[ \t]*-- 20261715000000: devolução que a loja registra já nasce[^\n]*\n[^\n]*\n[ \t]*IF NEW\.origem = 'loja' AND NEW\.status = 'aprovada' THEN\n[ \t]*RETURN NEW;\n[ \t]*END IF;/,
        "",
      );
    assert.equal(semGuarda, corpo(antigo, nome, tag), nome);
    assert.equal(novo.split(alvo).length - 1, 1, nome);
    assert.equal(
      novo.split("IF NEW.origem = 'loja' AND NEW.status = 'aprovada' THEN")
        .length - 1,
      nome === AVISA ? 1 : 0,
      nome,
    );
    const insercao = novo.indexOf("INSERT INTO public.notificacoes");
    assert(insercao > 0 && novo.indexOf(alvo) < insercao, nome);
  }
});

Deno.test("1715/1716: LF, sem BEGIN/COMMIT, com prazos de trava, NOTIFY, e a porta nova so para authenticated", () => {
  const {
    detectarTransacaoExplicita,
    removerRuido,
  } = require("../scripts/db-prove-rollback.cjs");
  for (const nome of [N15, N16]) {
    for (const rel of [M + nome, `${M}rollback-manual-${nome}`]) {
      const bruto = Deno.readTextFileSync(new URL(rel, DIR));
      assert(!bruto.includes("\r"), `${rel}: CRLF`);
      assert.deepEqual(
        detectarTransacaoExplicita(removerRuido(bruto)).achados,
        [],
        rel,
      );
      assert(bruto.includes("SET LOCAL lock_timeout = '5s';"), rel);
      assert(bruto.includes("SET LOCAL statement_timeout = '30s';"), rel);
      assert(bruto.includes("NOTIFY pgrst, 'reload schema';"), rel);
    }
  }
  const sql = ler(M + N16);
  const porta =
    "public.admin_devolucao_registrar_na_loja(uuid, jsonb, text, text, text)";
  assert(
    sql.includes(
      `REVOKE ALL ON FUNCTION ${porta} FROM PUBLIC, anon, authenticated, service_role;`,
    ),
  );
  assert(sql.includes(`GRANT EXECUTE ON FUNCTION ${porta} TO authenticated;`));
  assert(
    sql.includes(
      "REVOKE ALL ON FUNCTION public.devolucao__abrir(text, uuid, jsonb, text, text, text, text, text[]) FROM PUBLIC, anon, authenticated, service_role;",
    ),
  );
  assert.equal((sql.match(/^GRANT /gm) ?? []).length, 1);
  assert(!/^\s*DROP\s/m.test(ler(M + N15)), "a 1715 nao apaga nada");
  assert(!/^\s*DROP\s/m.test(sql), "a 1716 nao apaga nada");
  // Nenhuma das duas reescreve linha no apply.
  for (const nome of [N15, N16])
    assert(!/^(UPDATE|DELETE|INSERT)\s/m.test(ler(M + nome)), nome);
});

Deno.test("1715/1716: db-apply, fichas, menu, rpc-ci, release, canais e a porta do visitante registram os dois lotes", async () => {
  const { VERIFICACOES, avaliarChecagem } = require("../scripts/db-apply.cjs");
  for (const nome of [N15, N16]) {
    const checagens = VERIFICACOES[nome];
    assert(checagens, nome);
    for (const c of checagens)
      for (const e of c.esperado) {
        const def = ler(M + nome);
        assert(def.includes(e.texto), `${nome}: ${e.texto}`);
      }
  }
  assert.equal(typeof avaliarChecagem, "function");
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
  for (const [f, linhas] of [
    [F267A, 7],
    [F267B, 7],
    [F268A, 9],
    [F268B, 6],
  ] as [string, number][]) {
    assert(listarConsultas().includes(f), f);
    assert.equal(contarStatements(ficha(f)), 1, f);
    assert.equal(ROL_FECHADO_POR_CONSULTA[f].length, linhas, f);
    for (const item of ROL_FECHADO_POR_CONSULTA[f])
      assert(ficha(f).includes(`'${item}'`), `${f}: ${item}`);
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
  ).provasDeObjetos;
  // Lado a lado e nesta ordem (a 1716 exige a 1715).
  const i = lotes.findIndex((l: { consulta: string }) => l.consulta === F267A);
  assert(i >= 0, "o lote 267 nao esta no canais");
  assert.deepEqual(
    lotes
      .slice(i, i + 2)
      .map((l: Record<string, unknown>) => [
        l.consulta,
        l.versoes,
        l.ausenciaConfirmadaPor,
      ]),
    [
      [F267A, ["20261715000000"], F267B],
      [F268A, ["20261716000000"], F268B],
    ],
  );
  for (const prova of [
    "a-devolucao-aguenta-nao-ter-dono-viva",
    "a-loja-registra-a-devolucao-viva",
  ])
    assert(
      rpc.includes(
        `run: node tests/banco/rodar-isolado.cjs tests/banco/${prova}.cjs\n`,
      ),
      prova,
    );
  assert(
    ler("tests/banco/portas-do-visitante-permitidas.json").includes(
      '"public.admin_devolucao_registrar_na_loja(p_order_id uuid, p_itens jsonb, p_motivo text, p_detalhe text, p_resolucao text)"',
    ),
  );
});
