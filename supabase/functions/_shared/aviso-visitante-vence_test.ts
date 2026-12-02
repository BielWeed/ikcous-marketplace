// lote-792: o pedido de VISITANTE sem pagamento pelo app (entrega ou retirada
// combinada) que a loja não aceita em 72 h é cancelado pelo banco
// (`expirar_pedidos_vencidos`, nota 'visitante_sem_confirmacao_72h'). Antes,
// ninguém era avisado. Aqui: a lojista recebe UM push quando faltam 24 h (só
// em horário comercial de São Paulo) e a cliente recebe UM e-mail no
// cancelamento (só se deixou e-mail, e só cancelamento das últimas 6 h).
//
// Banco, push e e-mail são FALSOS: o fetch falso recusa qualquer endereço fora
// do banco fictício, e nenhum e-mail ou push de verdade sai daqui.
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  avisarVisitantesQueVencem,
  chaveDoAvisoDeVisitanteQueVence,
  chaveDoEmailDoCanceladoPor72h,
  emailCertamenteNaoSaiu,
  emHorarioDeAvisarALojista,
  montarAvisoDeVisitanteQueVence,
  montarEmailDoCanceladoPor72h,
} from "./aviso-visitante-vence.ts";
import { enviarEmail as enviarEmailReal } from "./smtp.ts";

const BANCO = "https://banco.example.org";
const HORA = 60 * 60 * 1000;
// Segunda-feira, 30/11/2026, 12:00 em São Paulo (UTC-3): horário comercial.
const MEIO_DIA_EM_SP = Date.parse("2026-11-30T15:00:00Z");

type Linha = Record<string, unknown>;

function pedido(id: string, horasDeIdade: number, agora: number, mudancas: Linha = {}): Linha {
  return {
    id,
    user_id: null,
    payment_method: "cash",
    status: "pending",
    payment_status: null,
    gateway_payment_id: null,
    customer_name: "Ana Maria Souza",
    customer_data: { email: "ana@example.org" },
    created_at: new Date(agora - horasDeIdade * HORA).toISOString(),
    ...mudancas,
  };
}

function cancelamento(orderId: string, horasAtras: number, agora: number, mudancas: Linha = {}): Linha {
  return {
    id: `h-${orderId}`,
    order_id: orderId,
    new_status: "cancelled",
    created_by: null,
    notes: "visitante_sem_confirmacao_72h",
    created_at: new Date(agora - horasAtras * HORA).toISOString(),
    ...mudancas,
  };
}

// ── PostgREST falso: avalia de verdade os filtros que a consulta mandou ──────
// (um filtro não simulado LANÇA: o teste nunca passa por ignorar uma condição).
function valorPara(condicao: string, valor: unknown): boolean {
  const ponto = condicao.indexOf(".");
  const op = condicao.slice(0, ponto);
  const alvo = condicao.slice(ponto + 1);
  if (op === "is" && alvo === "null") return valor === null || valor === undefined;
  if (valor === null || valor === undefined) return false; // lógica de 3 valores do SQL
  const texto = String(valor);
  if (op === "eq") return texto === alvo;
  if (op === "neq") return texto !== alvo;
  if (op === "in") return alvo.slice(1, -1).split(",").includes(texto);
  const t = Date.parse(texto);
  const limite = Date.parse(alvo.replace(/^"|"$/g, ""));
  if (op === "gt") return t > limite;
  if (op === "gte") return t >= limite;
  if (op === "lt") return t < limite;
  if (op === "lte") return t <= limite;
  throw new Error(`filtro não simulado: ${condicao}`);
}

const PARAMETROS_SEM_FILTRO = new Set(["select", "order", "limit", "offset"]);

function passa(filtros: URLSearchParams, objeto: Linha): boolean {
  const linha = new Map(Object.entries(objeto));
  for (const [chave, condicao] of filtros.entries()) {
    if (PARAMETROS_SEM_FILTRO.has(chave)) continue;
    if (chave === "or") {
      const termos = condicao.replace(/^\(|\)$/g, "").split(",");
      const algum = termos.some((termo) => {
        const ponto = termo.indexOf(".");
        return valorPara(termo.slice(ponto + 1), linha.get(termo.slice(0, ponto)));
      });
      if (!algum) return false;
      continue;
    }
    if (!valorPara(condicao, linha.get(chave))) return false;
  }
  return true;
}

type Opcoes = {
  pedidos?: Linha[];
  historico?: Linha[];
  avisos?: Map<string, boolean>;
  erroNaBuscaDePedidos?: boolean;
  erroNaBuscaDoHistorico?: boolean;
  /** Quantas chamadas a `confirmar_aviso_ao_lojista` falham antes de dar certo. */
  falhasNoConfirmar?: number;
};

function bancoFalso(opcoes: Opcoes) {
  const avisos = opcoes.avisos ?? new Map<string, boolean>();
  // Reservas NÃO confirmadas e ainda no prazo de 2 minutos. `vencerReservas`
  // simula o prazo passando (a rodada seguinte do cron vem 10 min depois).
  const emEnvio = new Set<string>();
  let falhasNoConfirmar = opcoes.falhasNoConfirmar ?? 0;
  const reservas: string[] = [];
  const confirmados: string[] = [];
  const liberados: string[] = [];
  const supabase = createClient(BANCO, "chave-ficticia", {
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.origin !== BANCO) throw new Error(`chamada real recusada: ${url.origin}`);
        const { pathname, searchParams: filtros } = url;
        const limite = filtros.get("limit");
        const inicio = Number(filtros.get("offset") ?? 0);
        const cortar = (linhas: Linha[]) =>
          limite === null ? linhas.slice(inicio) : linhas.slice(inicio, inicio + Number(limite));
        if (pathname === "/rest/v1/marketplace_orders") {
          if (opcoes.erroNaBuscaDePedidos) return Response.json({ code: "57014" }, { status: 500 });
          const linhas = (opcoes.pedidos ?? [])
            .filter((p) => passa(filtros, p))
            .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
          return Response.json(
            cortar(linhas).map((p) => ({
              id: p.id,
              customer_name: p.customer_name,
              created_at: p.created_at,
              status: p.status,
              email: (p.customer_data as Linha | null)?.email ?? null,
            })),
          );
        }
        if (pathname === "/rest/v1/marketplace_order_history") {
          if (opcoes.erroNaBuscaDoHistorico) return Response.json({ code: "57014" }, { status: 500 });
          const linhas = (opcoes.historico ?? [])
            .filter((h) => passa(filtros, h))
            .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
          return Response.json(cortar(linhas).map(({ order_id, created_at }) => ({ order_id, created_at })));
        }
        if (pathname === "/rest/v1/avisos_ao_lojista") {
          const linhas = [...avisos.entries()].map(([chave, enviado]) => ({ chave, enviado }));
          return Response.json(cortar(linhas.filter((a) => passa(filtros, a))).map(({ chave }) => ({ chave })));
        }
        if (pathname === "/rest/v1/store_config") return Response.json([{ store_name: "Loja Fictícia" }]);
        if (pathname.endsWith("/reservar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          reservas.push(chave);
          if (avisos.get(chave) === true) return Response.json("enviado");
          if (emEnvio.has(chave)) return Response.json("em_envio");
          emEnvio.add(chave);
          return Response.json("reservado");
        }
        if (pathname.endsWith("/confirmar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          if (falhasNoConfirmar > 0) {
            falhasNoConfirmar--;
            return Response.json({ code: "57014" }, { status: 500 });
          }
          confirmados.push(chave);
          emEnvio.delete(chave);
          avisos.set(chave, true);
          return Response.json(true);
        }
        if (pathname.endsWith("/liberar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          liberados.push(chave);
          return Response.json(emEnvio.delete(chave));
        }
        throw new Error(`rota não simulada: ${pathname}`);
      },
    },
  });
  return { supabase, avisos, reservas, confirmados, liberados, vencerReservas: () => emEnvio.clear() };
}

type Rodada = {
  agora?: number;
  falhaNoPush?: boolean;
  falhaNoEmail?: boolean;
  semRemetente?: boolean;
  /**
   * O que o servidor SMTP falso faz com a mensagem: a resposta passa pelo
   * `enviarEmail` REAL (`_shared/smtp.ts`), que a embrulha como em produção.
   * Ausente: o envio de teste de sempre (sem o SMTP real).
   */
  smtp?: () => Promise<unknown>;
  /** Roda antes do envio (o teste de duas rodadas simultâneas segura a 1ª aqui). */
  antesDeEnviar?: () => Promise<void>;
};

/** Um nodemailer falso: nenhuma conexão sai daqui. */
function nodemailerFalso(enviar: () => Promise<unknown>) {
  return async () => ({
    default: {
      createTransport: () => ({ sendMail: enviar, close() {} }),
    },
  });
}

async function rodar(banco: ReturnType<typeof bancoFalso>, rodada: Rodada = {}) {
  const pushes: { title: string; body: string; url: string }[] = [];
  const emails: { para: string; assunto: string; html: string; texto?: string }[] = [];
  const logs: string[] = [];
  const originais = { log: console.log, warn: console.warn, error: console.error };
  const guardar = (...partes: unknown[]) => logs.push(partes.map(String).join(" "));
  console.log = guardar;
  console.warn = guardar;
  console.error = guardar;
  let resultado;
  try {
    resultado = await avisarVisitantesQueVencem({
      supabase: banco.supabase,
      agora: () => rodada.agora ?? MEIO_DIA_EM_SP,
      tempoRestante: () => 60_000,
      enviarPushContado: async ({ aviso }) => {
        if (rodada.falhaNoPush) throw new Error("push fora do ar");
        pushes.push(aviso);
        return 1;
      },
      deps: {
        resolverRemetente: async () => ({
          origem: rodada.semRemetente ? "nenhum" : "ambiente",
          usuario: rodada.semRemetente ? null : "loja@example.org",
          senha: rodada.semRemetente ? null : "senha-ficticia",
          motivo: null,
          reserva: null,
        }),
        enviarEmail: async (mensagem, remetente, opcoes) => {
          await rodada.antesDeEnviar?.();
          if (rodada.smtp) {
            const smtp = rodada.smtp;
            emails.push(mensagem); // a tentativa saiu daqui; o servidor decide
            return await enviarEmailReal(mensagem, remetente, {
              ...opcoes,
              carregarNodemailer: nodemailerFalso(smtp),
            });
          }
          if (rodada.falhaNoEmail) throw new Error("SMTP fora do ar");
          emails.push(mensagem);
          return { origem: "ambiente" };
        },
      },
    });
  } finally {
    Object.assign(console, originais);
  }
  return { resultado, pushes, emails, logs };
}

// ── A lojista: UM push quando faltam 24 h ───────────────────────────────────

Deno.test("duas rodadas seguidas: 1 push à lojista e 1 e-mail à cliente, nunca dois", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [
      pedido("vence-amanha-0001", 50, agora),
      pedido("ja-cancelado-0002", 73, agora, { status: "cancelled" }),
    ],
    historico: [cancelamento("ja-cancelado-0002", 1, agora)],
  });
  const primeira = await rodar(banco);
  const segunda = await rodar(banco);
  assertEquals(primeira.pushes.length, 1);
  assertEquals(primeira.emails.length, 1);
  assertEquals(segunda.pushes.length, 0);
  assertEquals(segunda.emails.length, 0);
  assertEquals(banco.confirmados.sort(), ["cliente_cancelado_72h:ja-cancelado-0002", "visitante_vence:vence-amanha-0001"]);
});

Deno.test("o push diz o primeiro nome, o prazo em São Paulo e leva ao pedido", async () => {
  const agora = MEIO_DIA_EM_SP;
  // Criado sábado 28/11 às 10:00 de SP (13:00Z); 72 h depois = 01/12 13:00Z,
  // terça-feira às 10:00 de SP. Às 12:00 de segunda ele tem 50 h.
  const banco = bancoFalso({ pedidos: [{ ...pedido("abc123def456", 0, agora), created_at: "2026-11-28T13:00:00Z" }] });
  const { pushes } = await rodar(banco);
  assertEquals(pushes, [{
    title: "Pedido perto de vencer",
    body:
      "Pedido de Ana espera você: aceite até 10:00 de terça-feira, senão ele é cancelado e as peças voltam ao estoque.",
    url: "/admin-orders?id=abc123def456",
  }]);
});

Deno.test("montarAvisoDeVisitanteQueVence: sem nome vira 'cliente'", () => {
  const aviso = montarAvisoDeVisitanteQueVence({
    id: "x",
    customer_name: "   ",
    created_at: "2026-11-28T13:00:00Z",
  });
  assert(aviso.body.startsWith("Pedido de cliente espera você"));
});

Deno.test("pedido com pagamento marcado, aceito, com cobrança, de quem tem conta ou pago pelo app não é avisado", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [
      pedido("pagamento-marcado", 50, agora, { payment_status: "pago" }),
      pedido("aceito", 50, agora, { status: "processing" }),
      pedido("com-cobranca", 50, agora, { gateway_payment_id: "123" }),
      pedido("com-conta", 50, agora, { user_id: "u-1" }),
      pedido("pago-pelo-app", 50, agora, { payment_method: "online" }),
      pedido("sem-forma", 50, agora, { payment_method: null }),
    ],
  });
  const { pushes } = await rodar(banco);
  // `payment_method` NULL passa no IS DISTINCT FROM 'online' do banco: é visitante.
  assertEquals(pushes.map((p) => new URL(p.url, BANCO).searchParams.get("id")), ["sem-forma"]);
});

Deno.test("às 22h e às 7h59 de SP não avisa; às 8h avisa", async () => {
  const dezDaNoite = Date.parse("2026-12-01T01:00:00Z"); // 30/11 22:00 em SP
  const seteECinquentaENove = Date.parse("2026-12-01T10:59:00Z");
  const oito = Date.parse("2026-12-01T11:00:00Z");
  for (const [agora, esperado] of [[dezDaNoite, 0], [seteECinquentaENove, 0], [oito, 1]] as const) {
    const banco = bancoFalso({ pedidos: [pedido("p1", 55, agora)] });
    const { pushes } = await rodar(banco, { agora });
    assertEquals(pushes.length, esperado, new Date(agora).toISOString());
  }
});

Deno.test("emHorarioDeAvisarALojista: 8:00 a 20:59 de São Paulo", () => {
  assertEquals(emHorarioDeAvisarALojista(Date.parse("2026-11-30T11:00:00Z")), true); // 08:00
  assertEquals(emHorarioDeAvisarALojista(Date.parse("2026-11-30T23:59:00Z")), true); // 20:59
  assertEquals(emHorarioDeAvisarALojista(Date.parse("2026-12-01T00:00:00Z")), false); // 21:00
  assertEquals(emHorarioDeAvisarALojista(Date.parse("2026-11-30T10:59:00Z")), false); // 07:59
});

Deno.test("janela: 30 h e 73 h ficam de fora; 49 h e 71 h entram", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [
      pedido("trinta-horas", 30, agora),
      pedido("setenta-e-tres", 73, agora),
      pedido("quarenta-e-nove", 49, agora),
      pedido("setenta-e-uma", 71, agora),
    ],
  });
  const { pushes } = await rodar(banco);
  assertEquals(
    pushes.map((p) => new URL(p.url, BANCO).searchParams.get("id")).sort(),
    ["quarenta-e-nove", "setenta-e-uma"],
  );
});

Deno.test("push que falha não derruba a rodada: a reserva volta e o e-mail sai mesmo assim", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("p1", 50, agora), pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
  });
  const { emails } = await rodar(banco, { falhaNoPush: true });
  assertEquals(banco.liberados, ["visitante_vence:p1"]);
  assertEquals(emails.length, 1);
});

Deno.test("limite de 20 avisos à lojista por rodada", async () => {
  const agora = MEIO_DIA_EM_SP;
  const pedidos = Array.from({ length: 25 }, (_, i) => pedido(`p-${String(i).padStart(2, "0")}`, 50 + i / 10, agora));
  const { pushes } = await rodar(bancoFalso({ pedidos }));
  assertEquals(pushes.length, 20);
});

// ── A cliente: UM e-mail no cancelamento ────────────────────────────────────

Deno.test("cancelado há 7 h não recebe e-mail (nada retroativo); há 5 h recebe", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [
      pedido("antigo-000001", 79, agora, { status: "cancelled" }),
      pedido("recente-00002", 77, agora, { status: "cancelled", customer_data: { email: "bia@example.org" } }),
    ],
    historico: [cancelamento("antigo-000001", 7, agora), cancelamento("recente-00002", 5, agora)],
  });
  const { emails } = await rodar(banco);
  assertEquals(emails.map((e) => e.para), ["bia@example.org"]);
});

Deno.test("só o cancelamento do SISTEMA pelas 72 h: o da loja ou de outro motivo não manda e-mail", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [
      pedido("pela-loja", 73, agora, { status: "cancelled" }),
      pedido("outra-nota", 73, agora, { status: "cancelled" }),
    ],
    historico: [
      cancelamento("pela-loja", 1, agora, { created_by: "admin-1" }),
      cancelamento("outra-nota", 1, agora, { notes: "outra coisa" }),
    ],
  });
  const { emails } = await rodar(banco);
  assertEquals(emails, []);
});

Deno.test("visitante sem e-mail: nada sai, nada é reservado, nada lança", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("sem-email", 73, agora, { status: "cancelled", customer_data: { email: "  " } })],
    historico: [cancelamento("sem-email", 1, agora)],
  });
  const { emails } = await rodar(banco);
  assertEquals(emails, []);
  assertEquals(banco.reservas, []);
});

Deno.test("pedido reativado depois do cancelamento não recebe e-mail", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("reativado", 73, agora, { status: "processing" })],
    historico: [cancelamento("reativado", 1, agora)],
  });
  const { emails } = await rodar(banco);
  assertEquals(emails, []);
});

Deno.test("sem remetente: pula, não reserva e loga uma palavra fixa (nunca o e-mail)", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
  });
  const { emails, logs } = await rodar(banco, { semRemetente: true });
  assertEquals(emails, []);
  assertEquals(banco.reservas, []);
  assert(logs.some((l) => l.includes("sem_remetente")));
  assert(!logs.some((l) => l.includes("ana@example.org")));
});

Deno.test("e-mail que falha devolve a reserva (tenta na próxima rodada) e não vaza o endereço no log", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
  });
  const { logs } = await rodar(banco, { falhaNoEmail: true });
  assertEquals(banco.liberados, ["cliente_cancelado_72h:c1"]);
  assert(!logs.some((l) => l.includes("ana@example.org")));
  const depois = await rodar(banco);
  assertEquals(depois.emails.length, 1);
});

// ── A fila anda: o limite de 20 conta quem AINDA precisa do e-mail ──────────
// O defeito: a leitura cortava nos 20 cancelamentos mais antigos ANTES de olhar
// a reserva. Com mais de 20 na janela de 6 h, a rodada seguinte relia os mesmos
// 20 (já enviados) e do 21º em diante ninguém recebia nada.

/** `quantos` visitantes cancelados pelas 72 h, do mais antigo (c-00) ao mais novo. */
function filaDeCancelados(quantos: number, agora: number, mudancas: (i: number) => Linha = () => ({})) {
  const ids = Array.from({ length: quantos }, (_, i) => `c-${String(i).padStart(2, "0")}`);
  return {
    ids,
    pedidos: ids.map((id, i) =>
      pedido(id, 73, agora, { status: "cancelled", customer_data: { email: `${id}@example.org` }, ...mudancas(i) })
    ),
    // Todos dentro das 6 h; o c-00 é o mais antigo.
    historico: ids.map((id, i) => cancelamento(id, 5.9 - i / 100, agora)),
  };
}

Deno.test("30 cancelados na janela: a 1ª rodada manda 20 e a 2ª manda os 10 que ficaram", async () => {
  const agora = MEIO_DIA_EM_SP;
  const { ids, pedidos, historico } = filaDeCancelados(30, agora);
  const banco = bancoFalso({ pedidos, historico });
  const primeira = await rodar(banco);
  const segunda = await rodar(banco);
  const terceira = await rodar(banco);
  assertEquals(primeira.emails.map((e) => e.para), ids.slice(0, 20).map((id) => `${id}@example.org`));
  assertEquals(segunda.emails.map((e) => e.para), ids.slice(20).map((id) => `${id}@example.org`));
  assertEquals(terceira.emails, []);
  assertEquals(banco.confirmados.length, 30);
});

Deno.test("os 20 mais antigos já enviados não ocupam as vagas: os outros 10 recebem na rodada", async () => {
  const agora = MEIO_DIA_EM_SP;
  const { ids, pedidos, historico } = filaDeCancelados(30, agora);
  const avisos = new Map(ids.slice(0, 20).map((id) => [chaveDoEmailDoCanceladoPor72h(id), true] as const));
  const banco = bancoFalso({ pedidos, historico, avisos });
  const { emails } = await rodar(banco);
  assertEquals(emails.map((e) => e.para), ids.slice(20).map((id) => `${id}@example.org`));
});

Deno.test("20 cancelados sem e-mail (ou reativados) não seguram a fila dos que têm e-mail", async () => {
  const agora = MEIO_DIA_EM_SP;
  const { pedidos, historico } = filaDeCancelados(25, agora, (i) =>
    i < 10 ? { customer_data: { email: "" } } : i < 20 ? { status: "processing" } : {});
  const { emails } = await rodar(bancoFalso({ pedidos, historico }));
  assertEquals(emails.map((e) => e.para), [20, 21, 22, 23, 24].map((i) => `c-${i}@example.org`));
});

Deno.test("fila maior que uma página do histórico: 60 já enviados no topo, os 20 seguintes recebem", async () => {
  const agora = MEIO_DIA_EM_SP;
  const { ids, pedidos, historico } = filaDeCancelados(120, agora);
  const avisos = new Map(ids.slice(0, 60).map((id) => [chaveDoEmailDoCanceladoPor72h(id), true] as const));
  const { emails } = await rodar(bancoFalso({ pedidos, historico, avisos }));
  assertEquals(emails.map((e) => e.para), ids.slice(60, 80).map((id) => `${id}@example.org`));
});

// ── No máximo UM e-mail (revisão de 30/11) ──────────────────────────────────

function bancoComUmCancelado() {
  const agora = MEIO_DIA_EM_SP;
  return bancoFalso({
    pedidos: [pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
  });
}

Deno.test("duas rodadas simultâneas: a 2ª encontra a reserva 'em_envio' e NÃO envia", async () => {
  const banco = bancoComUmCancelado();
  let avisarQueReservou!: () => void;
  const reservou = new Promise<void>((r) => (avisarQueReservou = r));
  let soltar!: () => void;
  const portao = new Promise<void>((r) => (soltar = r));
  const primeira = rodar(banco, {
    antesDeEnviar: () => {
      avisarQueReservou();
      return portao;
    },
  });
  await reservou; // a 1ª já tem a reserva e está no meio do envio
  const segunda = await rodar(banco);
  soltar();
  const r1 = await primeira;
  assertEquals(banco.reservas, ["cliente_cancelado_72h:c1", "cliente_cancelado_72h:c1"]);
  assertEquals(segunda.emails, []);
  assertEquals(r1.emails.length, 1);
  assertEquals(banco.confirmados, ["cliente_cancelado_72h:c1"]);
});

for (
  const [nome, falha] of [
    ["estouro de tempo", { code: "ETIMEDOUT" }],
    ["conexão caída no meio", { code: "ECONNRESET" }],
    ["socket com erro", { code: "ESOCKET" }],
    // nodemailer 10.1.4: "Connection closed unexpectedly" também sai DEPOIS de o
    // servidor receber a mensagem inteira (revisão de 30/11/2026).
    ["conexão fechada sem resposta", { code: "ECONNECTION", message: "Connection closed unexpectedly" }],
    ["erro sem código", {}],
  ] as const
) {
  Deno.test(`resposta ambígua (${nome}): conta como enviado, a rodada seguinte NÃO reenvia`, async () => {
    const banco = bancoComUmCancelado();
    const primeira = await rodar(banco, { smtp: () => Promise.reject(falha) });
    assertEquals(primeira.emails.length, 1);
    assertEquals(banco.liberados, []);
    assertEquals(banco.confirmados, ["cliente_cancelado_72h:c1"]);
    banco.vencerReservas(); // a próxima rodada vem 10 min depois
    const segunda = await rodar(banco, { smtp: () => Promise.resolve({}) });
    assertEquals(segunda.emails, []);
  });
}

for (
  const [nome, falha] of [
    ["recusa explícita do servidor", { responseCode: 550, response: "550 5.1.1 caixa inexistente" }],
    ["recusa temporária do servidor", { responseCode: 451, response: "451 4.3.0 tente depois" }],
    ["login recusado", { code: "EAUTH", responseCode: 535, response: "535 5.7.8 senha" }],
    ["endereço do servidor não resolveu", { code: "EDNS" }],
  ] as const
) {
  Deno.test(`falha certa antes de entregar (${nome}): libera, e a rodada seguinte reenvia`, async () => {
    const banco = bancoComUmCancelado();
    await rodar(banco, { smtp: () => Promise.reject(falha) });
    assertEquals(banco.liberados, ["cliente_cancelado_72h:c1"]);
    assertEquals(banco.confirmados, []);
    banco.vencerReservas();
    const segunda = await rodar(banco, { smtp: () => Promise.resolve({}) });
    assertEquals(segunda.emails.length, 1);
    assertEquals(banco.confirmados, ["cliente_cancelado_72h:c1"]);
  });
}

Deno.test("emailCertamenteNaoSaiu: o que o enviarEmail REAL lança antes de conectar é falha certa", async () => {
  let erro: unknown;
  try {
    await enviarEmailReal(
      { para: "ana@example.org", assunto: "x", html: "x" },
      { origem: "ambiente", usuario: "loja@example.org", senha: null, motivo: null, reserva: null },
      { carregarNodemailer: nodemailerFalso(() => Promise.resolve({})) },
    );
  } catch (e) {
    erro = e;
  }
  assert(erro, "deveria ter lançado");
  assertEquals(emailCertamenteNaoSaiu(erro), true);
});

Deno.test("emailCertamenteNaoSaiu: o prazo nosso que acaba antes do SMTP conta como ambíguo", async () => {
  let erro: unknown;
  try {
    await enviarEmailReal(
      { para: "ana@example.org", assunto: "x", html: "x" },
      { origem: "ambiente", usuario: "loja@example.org", senha: "senha-ficticia", motivo: null, reserva: null },
      { prazoFinalMs: performance.now() - 1, carregarNodemailer: nodemailerFalso(() => Promise.resolve({})) },
    );
  } catch (e) {
    erro = e;
  }
  assert(erro, "deveria ter lançado");
  assertEquals(emailCertamenteNaoSaiu(erro), false);
});

Deno.test("confirmar que falha duas vezes é repetido: a rodada seguinte não reenvia", async () => {
  const agora = MEIO_DIA_EM_SP;
  const banco = bancoFalso({
    pedidos: [pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
    falhasNoConfirmar: 2,
  });
  const primeira = await rodar(banco);
  assertEquals(primeira.emails.length, 1);
  assertEquals(banco.confirmados, ["cliente_cancelado_72h:c1"]);
  banco.vencerReservas();
  assertEquals((await rodar(banco)).emails, []);
});

Deno.test("e-mail fora do horário comercial também sai (o horário vale só para a lojista)", async () => {
  const agora = Date.parse("2026-12-01T05:00:00Z"); // 02:00 em SP
  const banco = bancoFalso({
    pedidos: [pedido("c1", 73, agora, { status: "cancelled" })],
    historico: [cancelamento("c1", 1, agora)],
  });
  const { emails } = await rodar(banco, { agora });
  assertEquals(emails.length, 1);
});

Deno.test("busca fora do ar não lança: a outra metade continua", async () => {
  const agora = MEIO_DIA_EM_SP;
  const semHistorico = bancoFalso({ pedidos: [pedido("p1", 50, agora)], erroNaBuscaDoHistorico: true });
  assertEquals((await rodar(semHistorico)).pushes.length, 1);
  const semPedidos = bancoFalso({ historico: [cancelamento("c1", 1, agora)], erroNaBuscaDePedidos: true });
  assertEquals((await rodar(semPedidos)).emails.length, 0);
});

Deno.test("o texto do e-mail: escapa o nome, diz o número e nunca promete 'nada foi cobrado'", () => {
  const email = montarEmailDoCanceladoPor72h({
    id: "aaaa-bbbb-cccc-12ab34",
    customer_name: "<b>Ana</b>&cia Souza",
    nomeDaLoja: "Loja <Fictícia>",
  });
  assertEquals(email.assunto, "Pedido #12AB34 cancelado · Loja <Fictícia>");
  // A saudação usa o primeiro nome, escapado.
  assert(email.html.includes("Olá, &lt;b&gt;Ana&lt;/b&gt;&amp;cia."));
  assert(!email.html.includes("Souza"));
  assert(!email.html.includes("<b>Ana</b>"));
  assert(email.html.includes("Loja &lt;Fictícia&gt;"));
  const frase =
    "Seu pedido #12AB34 não foi confirmado pela loja em 3 dias e foi cancelado. As peças voltaram para a loja. " +
    "Se você já pagou direto para a loja, fale com ela. Se ainda quiser, faça um novo pedido.";
  assert(email.texto.includes(frase));
  assert(email.html.includes(frase));
  assert(!/nada foi cobrado/i.test(email.html + email.texto));
});

Deno.test("as chaves de idempotência", () => {
  assertEquals(chaveDoAvisoDeVisitanteQueVence("p1"), "visitante_vence:p1");
  assertEquals(chaveDoEmailDoCanceladoPor72h("p1"), "cliente_cancelado_72h:p1");
});
