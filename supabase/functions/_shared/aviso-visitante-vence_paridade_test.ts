// lote-792 — PARIDADE: o pedido que o push avisa ("vai ser cancelado") tem de
// ser EXATAMENTE o pedido que o banco cancela em 72 h. Se uma migration nova
// mudar o filtro do 2º laço de `expirar_pedidos_vencidos` (ou a reconferência
// sob trava em `pedido__mudar_status_com_etapa`) e a edge não acompanhar, este
// teste quebra: a lojista seria avisada de um cancelamento que não vai
// acontecer, ou deixaria de ser avisada de um que vai.
//
// Lê o SQL de verdade (a migration MAIS NOVA que redefine cada função) e
// compara com os filtros que a edge aplica, capturados por um construtor de
// consulta falso — nada de lista copiada à mão dos dois lados.
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { aplicarFiltroDoVisitanteQueVence } from "./aviso-visitante-vence.ts";

const PASTA = new URL("../../migrations/", import.meta.url);

function migrationMaisNovaCom(marca: string): { nome: string; sql: string } {
  const nomes = [...Deno.readDirSync(PASTA)]
    .map((e) => e.name)
    .filter((n) => /^\d+_.*\.sql$/.test(n))
    .sort();
  for (const nome of nomes.reverse()) {
    const sql = Deno.readTextFileSync(new URL(nome, PASTA)).replace(/\r/g, "");
    if (sql.includes(marca)) return { nome, sql };
  }
  throw new Error(`nenhuma migration com ${marca}`);
}

const normalizar = (s: string) => s.replace(/\s+/g, " ").trim();

/** As condições do 2º laço (pedido de visitante), sem o prefixo `o.`. */
function condicoesDoLaco(): string[] {
  const { sql } = migrationMaisNovaCom("CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos()");
  const corpo = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos()"));
  const laco = corpo.match(/FROM public\.marketplace_orders o\s+WHERE ([\s\S]*?)\s+ORDER BY/);
  assert(laco, "o 2º laço (pedido de visitante) sumiu da expirar_pedidos_vencidos");
  return laco[1].split(/\s+AND\s+/).map((c) => normalizar(c).replace(/\bo\./g, ""));
}

/** A reconferência sob trava: as condições que fazem o cancelamento NÃO acontecer. */
function condicoesDaReconferencia(): string[] {
  const marca = "CREATE OR REPLACE FUNCTION public.pedido__mudar_status_com_etapa(";
  const { sql } = migrationMaisNovaCom(marca);
  const corpo = sql.slice(sql.indexOf(marca));
  const bloco = corpo.match(/IF v_expira_visitante AND \(([\s\S]*?)\) THEN\s+RETURN NULL;/);
  assert(bloco, "a reconferência do visitante sumiu da pedido__mudar_status_com_etapa");
  return bloco[1].split(/\s+OR\s+/).map(normalizar);
}

/** O que a edge pede ao PostgREST, traduzido para SQL. */
function condicoesDaEdge(): string[] {
  const condicoes: string[] = [];
  const consulta = {
    is(coluna: string, valor: null) {
      assertEquals(valor, null);
      condicoes.push(`${coluna} IS NULL`);
      return consulta;
    },
    eq(coluna: string, valor: string) {
      condicoes.push(`${coluna} = '${valor}'`);
      return consulta;
    },
    or(filtro: string) {
      const distinto = filtro.match(/^(\w+)\.is\.null,\1\.neq\.(\w+)$/);
      assert(distinto, `or não traduzido: ${filtro}`);
      condicoes.push(`${distinto[1]} IS DISTINCT FROM '${distinto[2]}'`);
      return consulta;
    },
    gt(coluna: string, valor: string) {
      condicoes.push(`${coluna} > ${valor}`);
      return consulta;
    },
    lte(coluna: string, valor: string) {
      condicoes.push(`${coluna} <= ${valor}`);
      return consulta;
    },
  };
  aplicarFiltroDoVisitanteQueVence(consulta, Date.parse("2026-11-30T15:00:00Z"));
  return condicoes;
}

Deno.test("paridade: a edge pede ao banco as MESMAS condições do 2º laço da expirar_pedidos_vencidos", () => {
  const doBanco = condicoesDoLaco();
  const semData = (c: string) => !c.startsWith("created_at");
  // O laço do banco: o resto, idêntico, sem condição a mais nem a menos.
  assertEquals(
    condicoesDaEdge().filter(semData).filter((c) => c !== "gateway_payment_id IS NULL").sort(),
    doBanco.filter(semData).sort(),
  );
  // A data: o banco cancela o que passou de 72 h; a edge avisa o que ainda não passou.
  assertEquals(doBanco.filter((c) => !semData(c)), ["created_at < now() - interval '72 hours'"]);
  assertEquals(
    condicoesDaEdge().filter((c) => !semData(c)),
    ["created_at > 2026-11-27T15:00:00.000Z", "created_at <= 2026-11-28T15:00:00.000Z"],
  );
});

Deno.test("paridade: a cobrança na vaga, que a reconferência sob trava recusa, também fica fora do aviso", () => {
  const reconferencia = condicoesDaReconferencia();
  // Cada condição da edge é a NEGAÇÃO de uma condição da reconferência.
  const negacao = new Map<string, string>([
    ["status = 'pending'", "v_old_status IS DISTINCT FROM 'pending'"],
    ["user_id IS NULL", "v_user_id IS NOT NULL"],
    ["payment_method IS DISTINCT FROM 'online'", "v_payment_method IS NOT DISTINCT FROM 'online'"],
    ["payment_status IS NULL", "v_payment_status IS NOT NULL"],
    ["gateway_payment_id IS NULL", "v_gateway_payment_id IS NOT NULL"],
  ]);
  const negadas = [...negacao.values()];
  const daEdge = condicoesDaEdge().filter((c) => !c.startsWith("created_at"));
  assertEquals(daEdge.map((c) => negacao.get(c)).sort(), [...negadas].sort());
  for (const c of negadas) assert(reconferencia.includes(c), `reconferência perdeu: ${c}`);
  // O resto da reconferência é sobre a data, que o teste acima cobre.
  assertEquals(
    reconferencia.filter((c) => !negadas.includes(c)).sort(),
    ["v_created_at >= now() - interval '72 hours'", "v_created_at IS NULL"],
  );
});
