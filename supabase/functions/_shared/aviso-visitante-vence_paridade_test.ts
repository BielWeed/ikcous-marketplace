// lote-792 — PARIDADE: o pedido que o push avisa ("vai ser cancelado") tem de
// ser EXATAMENTE o pedido que o banco cancela. Se uma migration nova mudar o
// filtro do 2º laço de `expirar_pedidos_vencidos` (ou a reconferência sob trava
// em `pedido__mudar_status_com_etapa`) e a edge não acompanhar, este teste
// quebra: a lojista seria avisada de um cancelamento que não vai acontecer, ou
// deixaria de ser avisada de um que vai.
//
// Desde a migration 20261703000000 são DOIS prazos: visitante 72 h (sem data) e
// conta 7 dias (só criada a partir do início da regra). Os números moram no
// banco; a edge os repete (`PRAZO_DO_VISITANTE_MS`, `DIAS_PARA_VENCER_PEDIDO_DE_CONTA`,
// `INICIO_DA_REGRA_DE_CONTA_ISO`) e este teste lê a migration MAIS NOVA que
// redefine cada função e confere os números e a forma dos filtros — nada de
// lista copiada à mão dos dois lados.
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  aplicarFiltroDoVisitanteQueVence,
  DIAS_PARA_VENCER_PEDIDO_DE_CONTA,
  INICIO_DA_REGRA_DE_CONTA_ISO,
  PRAZO_DO_VISITANTE_MS,
} from "./aviso-visitante-vence.ts";

const PASTA = new URL("../../migrations/", import.meta.url);
const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;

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

/** Divide `texto` no separador (AND ou OR) SÓ no nível 0 de parênteses. */
function dividirNoNivelZero(texto: string, separador: "AND" | "OR"): string[] {
  const partes: string[] = [];
  let nivel = 0;
  let atual = "";
  const palavra = ` ${separador} `;
  const t = normalizar(texto);
  for (let i = 0; i < t.length; i++) {
    const c = t.charAt(i);
    if (c === "(") nivel++;
    if (c === ")") nivel--;
    if (nivel === 0 && t.startsWith(palavra, i)) {
      partes.push(atual);
      atual = "";
      i += palavra.length - 1;
    } else atual += c;
  }
  partes.push(atual);
  return partes.map((p) => p.trim());
}

const ASSINATURA_EXPIRAR = "CREATE OR REPLACE FUNCTION public.expirar_pedidos_vencidos()";
const ASSINATURA_MUDAR = "CREATE OR REPLACE FUNCTION public.pedido__mudar_status_com_etapa(";

/** O bloco da função na migration mais nova que a redefine: da assinatura até o fecha do dollar-quote dela. */
function corpoDaFuncao(marca: string): string {
  const { sql } = migrationMaisNovaCom(marca);
  const ini = sql.indexOf(marca);
  const fecha = marca === ASSINATURA_EXPIRAR ? "$expirar$;" : "$$;";
  return sql.slice(ini, sql.indexOf(fecha, ini) + fecha.length);
}

/** As constantes do banco numa função: o início da regra de conta e os dias. Têm de aparecer UMA vez. */
function constantesDoBanco(corpo: string): { inicio: string; dias: number } {
  const inicio = [...corpo.matchAll(/v_inicio_da_regra_de_7_dias_para_conta CONSTANT timestamptz := '([^']+)';/g)];
  const dias = [...corpo.matchAll(/v_dias_para_vencer_pedido_de_conta CONSTANT integer := (\d+);/g)];
  assertEquals(inicio.length, 1, "a data do início da regra de conta tem de aparecer uma vez");
  assertEquals(dias.length, 1, "os dias da conta têm de aparecer uma vez");
  return { inicio: inicio[0][1], dias: Number(dias[0][1]) };
}

/** O 2º laço: [grupo de prazos (visitante OU conta), ...condições simples], sem o prefixo `o.`. */
function lacoDoBanco(): { grupo: string; simples: string[] } {
  const corpo = corpoDaFuncao(ASSINATURA_EXPIRAR);
  const laco = corpo.match(/FROM public\.marketplace_orders o\s+WHERE ([\s\S]*?)\s+ORDER BY/);
  assert(laco, "o 2º laço (pedido de visitante e de conta) sumiu da expirar_pedidos_vencidos");
  const [grupo, ...simples] = dividirNoNivelZero(laco[1], "AND");
  return { grupo, simples: simples.map((c) => c.replace(/\bo\./g, "")) };
}

/** A reconferência sob trava: os termos (nível 0) que fazem o cancelamento NÃO acontecer. */
function termosDaReconferencia(): string[] {
  const corpo = corpoDaFuncao(ASSINATURA_MUDAR);
  const bloco = corpo.match(/IF v_expira_visitante AND \(([\s\S]*?)\) THEN\s+RETURN NULL;/);
  assert(bloco, "a reconferência do visitante sumiu da pedido__mudar_status_com_etapa");
  return dividirNoNivelZero(bloco[1], "OR");
}

type Termos = string[];

/** O que a edge pede ao PostgREST: as condições simples e os ramos do `or` dos prazos, já traduzidos. */
function condicoesDaEdge(agoraMs: number): { simples: Termos; ramos: Termos[] } {
  const simples: Termos = [];
  const ramos: Termos[] = [];
  const consulta = {
    is(coluna: string, valor: null) {
      assertEquals(valor, null);
      simples.push(`${coluna} IS NULL`);
      return consulta;
    },
    eq(coluna: string, valor: string) {
      simples.push(`${coluna} = '${valor}'`);
      return consulta;
    },
    or(filtro: string) {
      const distinto = filtro.match(/^(\w+)\.is\.null,\1\.neq\.(\w+)$/);
      if (distinto) {
        simples.push(`${distinto[1]} IS DISTINCT FROM '${distinto[2]}'`);
        return consulta;
      }
      // Dois ramos: and(...),and(...). Cada termo é coluna.operador.valor, com o valor entre aspas se tiver ':' ou '.'.
      const grupos = filtro.match(/^and\(([^)]*)\),and\(([^)]*)\)$/);
      assert(grupos, `or não traduzido: ${filtro}`);
      for (const g of [grupos[1], grupos[2]]) ramos.push(g.split(",").map((t) => t.replace(/"/g, "")));
      return consulta;
    },
  };
  aplicarFiltroDoVisitanteQueVence(consulta, agoraMs);
  return { simples, ramos };
}

Deno.test("paridade: as constantes da edge são as do banco, e as duas funções do banco concordam entre si", () => {
  const noLaco = constantesDoBanco(corpoDaFuncao(ASSINATURA_EXPIRAR));
  const naReconferencia = constantesDoBanco(corpoDaFuncao(ASSINATURA_MUDAR));
  assertEquals(noLaco, naReconferencia, "a data e os dias têm de ser os mesmos nas duas funções");
  assertEquals(noLaco.dias, DIAS_PARA_VENCER_PEDIDO_DE_CONTA, "dias da conta: banco x edge");
  assertEquals(new Date(noLaco.inicio).toISOString(), INICIO_DA_REGRA_DE_CONTA_ISO, "início da regra: banco x edge");
  // O prazo do visitante, em horas, no 2º laço.
  const { grupo } = lacoDoBanco();
  const horas = grupo.match(/o\.user_id IS NULL AND o\.created_at < now\(\) - interval '(\d+) hours'/);
  assert(horas, "o ramo do visitante sumiu do 2º laço");
  assertEquals(Number(horas[1]) * HORA, PRAZO_DO_VISITANTE_MS, "prazo do visitante: banco x edge");
});

Deno.test("paridade: o 2º laço do banco tem os dois ramos de prazo e as MESMAS condições simples da edge", () => {
  const { grupo, simples } = lacoDoBanco();
  assertEquals(
    normalizar(grupo),
    "( (o.user_id IS NULL AND o.created_at < now() - interval '72 hours') OR " +
      "(o.user_id IS NOT NULL AND o.created_at >= v_inicio_da_regra_de_7_dias_para_conta " +
      "AND o.created_at < now() - make_interval(days => v_dias_para_vencer_pedido_de_conta)) )",
  );
  const daEdge = condicoesDaEdge(Date.parse("2026-12-11T15:00:00Z")).simples;
  // O resto do laço, idêntico, sem condição a mais nem a menos (a cobrança na vaga é da reconferência, abaixo).
  assertEquals(daEdge.filter((c) => c !== "gateway_payment_id IS NULL").sort(), simples.sort());
});

Deno.test("paridade: a edge avisa a janela de 1 dia ANTES de cada prazo, no ramo certo", () => {
  const agora = Date.parse("2026-12-11T15:00:00Z");
  const { ramos } = condicoesDaEdge(agora);
  const iso = (ms: number) => new Date(ms).toISOString();
  // visitante: criado entre agora-72h (exclusive) e agora-48h; conta: depois do início, entre agora-7d (exclusive) e agora-6d.
  assertEquals(ramos, [
    ["user_id.is.null", `created_at.gt.${iso(agora - 72 * HORA)}`, `created_at.lte.${iso(agora - 48 * HORA)}`],
    [
      "user_id.not.is.null",
      `created_at.gte.${INICIO_DA_REGRA_DE_CONTA_ISO}`,
      `created_at.gt.${iso(agora - 7 * DIA)}`,
      `created_at.lte.${iso(agora - 6 * DIA)}`,
    ],
  ]);
});

Deno.test("paridade: a cobrança na vaga, que a reconferência sob trava recusa, também fica fora do aviso", () => {
  const reconferencia = termosDaReconferencia();
  // Cada condição simples da edge é a NEGAÇÃO de um termo da reconferência.
  const negacao = new Map<string, string>([
    ["status = 'pending'", "v_old_status IS DISTINCT FROM 'pending'"],
    ["payment_method IS DISTINCT FROM 'online'", "v_payment_method IS NOT DISTINCT FROM 'online'"],
    ["payment_status IS NULL", "v_payment_status IS NOT NULL"],
    ["gateway_payment_id IS NULL", "v_gateway_payment_id IS NOT NULL"],
  ]);
  const negadas = [...negacao.values()];
  const daEdge = condicoesDaEdge(Date.parse("2026-12-11T15:00:00Z")).simples;
  assertEquals(daEdge.map((c) => negacao.get(c)).sort(), [...negadas].sort());
  for (const c of negadas) assert(reconferencia.includes(c), `reconferência perdeu: ${c}`);
  // O resto da reconferência é sobre a data e o dono: a data nula e os dois prazos (visitante 72 h; conta: antes do início OU menos de 7 dias).
  assertEquals(
    reconferencia.filter((c) => !negadas.includes(c)).sort(),
    [
      "(v_user_id IS NOT NULL AND (v_created_at < v_inicio_da_regra_de_7_dias_para_conta OR v_created_at >= now() - make_interval(days => v_dias_para_vencer_pedido_de_conta)))",
      "(v_user_id IS NULL AND v_created_at >= now() - interval '72 hours')",
      "v_created_at IS NULL",
    ].sort(),
  );
});
