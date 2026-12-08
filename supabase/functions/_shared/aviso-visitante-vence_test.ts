// lote-792: o pedido de VISITANTE sem pagamento pelo app (entrega ou retirada
// combinada) que a loja não aceita em 72 h é cancelado pelo banco
// (`expirar_pedidos_vencidos`, nota 'visitante_sem_confirmacao_72h'). Antes,
// ninguém era avisado. Aqui: a lojista recebe UM push quando faltam 24 h (só
// em horário comercial de São Paulo) e a cliente recebe UM e-mail no
// cancelamento (só se deixou e-mail, e só cancelamento das últimas 6 h).
// 02/12/2026 (migration 20261703000000): o pedido de CONTA vence em 7 dias, e só se
// foi criado depois do início da regra; vale o mesmo aviso (no 7º dia) e o mesmo
// e-mail, com no máximo UM e-mail por conta por dia.
//
// Banco, push e e-mail são FALSOS: o fetch falso recusa qualquer endereço fora
// do banco fictício, e nenhum e-mail ou push de verdade sai daqui.
import { assert, assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  avisarVisitantesQueVencem,
  chaveDoAvisoDeVisitanteQueVence,
  chaveDoEmailDoCanceladoPor72h,
  chaveDoEmailDoCanceladoPorContaNoDia,
  DIAS_PARA_VENCER_PEDIDO_DE_CONTA,
  INICIO_DA_REGRA_DE_CONTA_ISO,
  emailCertamenteNaoSaiu,
  emHorarioDeAvisarALojista,
  montarAvisoDeVisitanteQueVence,
  montarEmailDoCanceladoPor72h,
} from "./aviso-visitante-vence.ts";
import { numeroDoPedido } from "./pedido.ts";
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
    // O pedido de CONTA nasce SEM e-mail dentro dele (so whatsapp, endereco e entrega); o e-mail dela e' o da conta.
    customer_data: mudancas.user_id ? { whatsapp: "11999990000" } : { email: "ana@example.org" },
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

/** Divide `texto` nas vírgulas do nível 0 (fora de parênteses e de aspas). */
function dividirNoNivelZero(texto: string): string[] {
  const partes: string[] = [];
  let nivel = 0;
  let aspas = false;
  let atual = "";
  for (const c of texto) {
    if (c === '"') aspas = !aspas;
    if (!aspas && c === "(") nivel++;
    if (!aspas && c === ")") nivel--;
    if (!aspas && nivel === 0 && c === ",") {
      partes.push(atual);
      atual = "";
    } else atual += c;
  }
  partes.push(atual);
  return partes;
}

/** Avalia `or(...)`, `and(...)` e `coluna.operador.valor` (com `not.` antes do operador). Termo não simulado LANÇA. */
function avaliarLogica(termo: string, linha: Map<string, unknown>): boolean {
  const grupo = termo.match(/^(and|or)\(([\s\S]*)\)$/);
  if (grupo) {
    const filhos = dividirNoNivelZero(grupo[2]).map((f) => avaliarLogica(f, linha));
    return grupo[1] === "and" ? filhos.every(Boolean) : filhos.some(Boolean);
  }
  const ponto = termo.indexOf(".");
  const coluna = termo.slice(0, ponto);
  const condicao = termo.slice(ponto + 1);
  if (condicao.startsWith("not.")) {
    const valor = linha.get(coluna);
    // `not.is.null`: o SQL "IS NOT NULL" (sem lógica de 3 valores).
    if (condicao === "not.is.null") return !(valor === null || valor === undefined);
    throw new Error(`filtro não simulado: ${termo}`);
  }
  return valorPara(condicao, linha.get(coluna));
}

const PARAMETROS_SEM_FILTRO = new Set(["select", "order", "limit", "offset"]);

function passa(filtros: URLSearchParams, objeto: Linha): boolean {
  const linha = new Map(Object.entries(objeto));
  for (const [chave, condicao] of filtros.entries()) {
    if (PARAMETROS_SEM_FILTRO.has(chave)) continue;
    if (chave === "or") {
      if (!avaliarLogica(`or${condicao}`, linha)) return false;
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
  /** A confirmacao dessas chaves responde 500 sempre. */
  confirmarFalhaPara?: (chave: string) => boolean;
  /** A reserva dessas chaves responde 500 (a tabela de reservas fora do ar para elas). */
  reservaFalhaPara?: (chave: string) => boolean;
};

function bancoFalso(opcoes: Opcoes) {
  const avisos = opcoes.avisos ?? new Map<string, boolean>();
  // Reservas NÃO confirmadas e ainda no prazo de 2 minutos. `vencerReservas`
  // simula o prazo passando (a rodada seguinte do cron vem 10 min depois).
  const emEnvio = new Set<string>();
  let falhasNoConfirmar = opcoes.falhasNoConfirmar ?? 0;
  const reservas: string[] = [];
  const confirmados: string[] = [];
  const tentativasDeConfirmar: string[] = [];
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
            .sort((a, b) =>
              String(a.created_at).localeCompare(String(b.created_at)) || String(a.id).localeCompare(String(b.id))
            );
          return Response.json(
            cortar(linhas).map((p) => ({
              id: p.id,
              customer_name: p.customer_name,
              created_at: p.created_at,
              status: p.status,
              user_id: p.user_id ?? null,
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
          if (opcoes.reservaFalhaPara?.(chave)) return Response.json({ code: "57014" }, { status: 500 });
          if (avisos.get(chave) === true) return Response.json("enviado");
          if (emEnvio.has(chave)) return Response.json("em_envio");
          emEnvio.add(chave);
          return Response.json("reservado");
        }
        if (pathname.endsWith("/confirmar_aviso_ao_lojista")) {
          const { p_chave: chave } = JSON.parse(String(init?.body));
          tentativasDeConfirmar.push(chave);
          if (opcoes.confirmarFalhaPara?.(chave)) return Response.json({ code: "57014" }, { status: 500 });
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
  return {
    supabase,
    avisos,
    reservas,
    confirmados,
    tentativasDeConfirmar,
    liberados,
    vencerReservas: () => emEnvio.clear(),
  };
}

/** O e-mail de cada CONTA (em producao: auth.admin.getUserById). `cancelada` registra aqui o da conta que ela cria. */
const EMAIL_DA_CONTA = new Map<string, string | null>();

type Rodada = {
  /** Sobrepoe o e-mail das contas nesta rodada. */
  contas?: Map<string, string | null>;
  /** A leitura da conta DESTAS contas falha (erro passageiro). */
  contaFalha?: Set<string>;
  agora?: number;
  tempoRestante?: () => number;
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
  const leiturasDeConta: string[] = [];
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
      tempoRestante: rodada.tempoRestante ?? (() => 60_000),
      enviarPushContado: async ({ aviso }) => {
        if (rodada.falhaNoPush) throw new Error("push fora do ar");
        pushes.push(aviso);
        return 1;
      },
      deps: {
        lerEmailDaConta: async (_supabase, userId) => {
          leiturasDeConta.push(userId);
          if (rodada.contaFalha?.has(userId)) return { falhou: true };
          return { falhou: false, email: (rodada.contas ?? EMAIL_DA_CONTA).get(userId) ?? null };
        },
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
  return { resultado, pushes, emails, logs, leiturasDeConta };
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

Deno.test("pedido com pagamento marcado, aceito, com cobrança, de conta com 50 h (o prazo dela é 7 dias) ou pago pelo app não é avisado", async () => {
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

// ── O pedido de CONTA: 7 dias, só depois do início da regra (migration 20261703000000) ──────────────────
// Sexta-feira, 11/12/2026, 12:00 em São Paulo (15:00Z): horário comercial e depois do início da regra de conta.
const SEXTA_11_12 = Date.parse("2026-12-11T15:00:00Z");
const DIA = 24 * HORA;
const idsDosPushes = (pushes: { url: string }[]) =>
  pushes.map((p) => new URL(p.url, BANCO).searchParams.get("id")).sort();

Deno.test("a conta é avisada no 7º dia: 6 d 1 h entra; 5 d 23 h e 7 d 1 h ficam de fora; 6 d exatos entram", async () => {
  const agora = SEXTA_11_12;
  const conta = (id: string, horas: number) => pedido(id, horas, agora, { user_id: "u-1" });
  const banco = bancoFalso({
    pedidos: [
      conta("seis-dias-e-1h", 6 * 24 + 1),
      conta("seis-dias-exatos", 6 * 24),
      conta("cinco-dias-23h", 5 * 24 + 23),
      conta("sete-dias-e-1h", 7 * 24 + 1),
      conta("sete-dias-exatos", 7 * 24),
      conta("tres-dias", 73),
    ],
  });
  const { pushes } = await rodar(banco, { agora });
  assertEquals(idsDosPushes(pushes), ["seis-dias-e-1h", "seis-dias-exatos"]);
});

Deno.test("o push da conta diz o prazo de 7 dias, não o de 3", async () => {
  const agora = SEXTA_11_12;
  // Criado sábado 05/12 às 10:00 de SP (13:00Z); mais 7 dias = sábado 12/12 às 10:00. Na sexta ao meio-dia ele tem 6 d 2 h.
  const banco = bancoFalso({
    pedidos: [{ ...pedido("conta-0001", 0, agora, { user_id: "u-1" }), created_at: "2026-12-05T13:00:00Z" }],
  });
  const { pushes } = await rodar(banco, { agora });
  assertEquals(pushes.length, 1);
  assertEquals(
    pushes[0].body,
    "Pedido de Ana espera você: aceite até 10:00 de sábado, senão ele é cancelado e as peças voltam ao estoque.",
  );
});

Deno.test("conta criada ANTES do início da regra nunca é avisada, mesmo no 7º dia", async () => {
  const agora = Date.parse("2026-12-10T12:00:00Z"); // quinta 10/12 09:00 SP
  const banco = bancoFalso({
    pedidos: [
      // 03/12 17:00Z, antes do início (03/12 18:00Z): 6 d 19 h de idade, dentro da janela do 7º dia
      { ...pedido("antes-do-inicio", 0, agora, { user_id: "u-1" }), created_at: "2026-12-03T17:00:00Z" },
      // 03/12 18:00:00Z em ponto: o início conta (>=) e tem 6 d 18 h
      { ...pedido("no-inicio", 0, agora, { user_id: "u-1" }), created_at: INICIO_DA_REGRA_DE_CONTA_ISO },
      { ...pedido("um-segundo-antes", 0, agora, { user_id: "u-1" }), created_at: "2026-12-03T17:59:59Z" },
    ],
  });
  const { pushes } = await rodar(banco, { agora });
  assertEquals(idsDosPushes(pushes), ["no-inicio"]);
});

Deno.test("conta: aceita, com pagamento marcado, com cobrança ou paga pelo app não é avisada", async () => {
  const agora = SEXTA_11_12;
  const conta = (id: string, mudancas: Linha) => pedido(id, 6 * 24 + 5, agora, { user_id: "u-1", ...mudancas });
  const banco = bancoFalso({
    pedidos: [
      conta("aceito", { status: "processing" }),
      conta("pago", { payment_status: "recebido_na_entrega" }),
      conta("cobranca", { gateway_payment_id: "123" }),
      conta("online", { payment_method: "online" }),
      conta("ok-0001", {}),
    ],
  });
  const { pushes } = await rodar(banco, { agora });
  assertEquals(idsDosPushes(pushes), ["ok-0001"]);
});

Deno.test("visitante e conta no mesmo dia: cada um no seu prazo, e o visitante de 72 h segue como sempre", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [
      pedido("visitante-50h", 50, agora),
      pedido("visitante-6d", 6 * 24 + 1, agora),
      pedido("conta-50h", 50, agora, { user_id: "u-1" }),
      pedido("conta-6d", 6 * 24 + 1, agora, { user_id: "u-1" }),
    ],
  });
  const { pushes } = await rodar(banco, { agora });
  assertEquals(idsDosPushes(pushes), ["conta-6d", "visitante-50h"]);
});

Deno.test("as constantes da edge: visitante 72 h, conta 7 dias", () => {
  assertEquals(DIAS_PARA_VENCER_PEDIDO_DE_CONTA, 7);
  assertEquals(INICIO_DA_REGRA_DE_CONTA_ISO, "2026-12-03T18:00:00.000Z");
});

// E-mail da conta: o texto diz 7 dias; no máximo UM por conta por dia.
const cancelada = (id: string, agora: number, user: string | null, email: string) => {
  // Conta: o e-mail e' o da CONTA (o pedido nao o traz); visitante: o do pedido.
  if (user !== null) EMAIL_DA_CONTA.set(user, email);
  return pedido(id, 7 * 24 + 1, agora, {
    status: "cancelled",
    user_id: user,
    ...(user === null ? { customer_data: { email } } : {}),
  });
};

Deno.test("o e-mail da conta diz 7 dias; o do visitante continua dizendo 3", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "conta@example.org"), cancelada("vis-00001", agora, null, "vis@example.org")],
    historico: [cancelamento("conta-0001", 1, agora), cancelamento("vis-00001", 1, agora)],
  });
  const { emails } = await rodar(banco, { agora });
  const daConta = emails.find((e) => e.para === "conta@example.org")!;
  const doVisitante = emails.find((e) => e.para === "vis@example.org")!;
  assert(daConta.texto!.includes("em 7 dias e foi cancelado"));
  assert(doVisitante.texto!.includes("em 3 dias e foi cancelado"));
});

Deno.test("conta com 3 pedidos cancelados na mesma rodada: UM e-mail que cita os 3; os 3 ficam confirmados e não voltam", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: ["a", "b", "c"].map((s) => cancelada(`conta-000${s}`, agora, "u-1", "conta@example.org")),
    historico: ["a", "b", "c"].map((s, i) => cancelamento(`conta-000${s}`, 3 - i, agora)),
  });
  const primeira = await rodar(banco, { agora });
  const segunda = await rodar(banco, { agora });
  assertEquals(primeira.emails.length, 1);
  assertEquals(segunda.emails.length, 0);
  assertEquals(primeira.resultado.cliente, 3);
  // O e-mail cita TODOS os pedidos (nenhum e' dado como enviado sem sair), e vai para o e-mail da CONTA.
  const unico = primeira.emails[0];
  assertEquals(unico.para, "conta@example.org");
  for (const s of ["a", "b", "c"]) {
    assert(unico.texto!.includes(numeroDoPedido(`conta-000${s}`)), `o e-mail nao cita o pedido ${s}`);
    assert(unico.assunto.includes(numeroDoPedido(`conta-000${s}`)));
  }
  assert(unico.texto!.includes("em 7 dias e foram cancelados"));
  assert(unico.assunto.startsWith("Pedidos "));
  assertEquals(
    banco.confirmados.sort(),
    [
      "cliente_cancelado_72h:conta-000a",
      "cliente_cancelado_72h:conta-000b",
      "cliente_cancelado_72h:conta-000c",
      chaveDoEmailDoCanceladoPorContaNoDia("u-1", agora),
    ].sort(),
  );
});

Deno.test("duas contas diferentes no mesmo dia: um e-mail para cada; visitante nunca tem teto por dia", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [
      cancelada("conta-0001", agora, "u-1", "um@example.org"),
      cancelada("conta-0002", agora, "u-2", "dois@example.org"),
      cancelada("vis-00001", agora, null, "v1@example.org"),
      cancelada("vis-00002", agora, null, "v2@example.org"),
    ],
    historico: ["conta-0001", "conta-0002", "vis-00001", "vis-00002"].map((id) => cancelamento(id, 1, agora)),
  });
  const { emails } = await rodar(banco, { agora });
  assertEquals(emails.map((e) => e.para).sort(), ["dois@example.org", "um@example.org", "v1@example.org", "v2@example.org"]);
});

Deno.test("no dia seguinte a mesma conta recebe de novo (a chave é por dia de São Paulo)", async () => {
  const agora = SEXTA_11_12;
  const amanha = agora + DIA;
  const pedidos = [cancelada("conta-0001", agora, "u-1", "conta@example.org")];
  const historico = [cancelamento("conta-0001", 1, agora)];
  const banco = bancoFalso({ pedidos, historico });
  const hoje = await rodar(banco, { agora });
  // O segundo cancelamento só acontece no dia seguinte.
  pedidos.push(cancelada("conta-0002", amanha, "u-1", "conta@example.org"));
  historico.push(cancelamento("conta-0002", 1, amanha));
  const outroDia = await rodar(banco, { agora: amanha });
  assertEquals(hoje.emails.length, 1);
  assertEquals(outroDia.emails.length, 1);
  assertEquals(
    chaveDoEmailDoCanceladoPorContaNoDia("u-1", agora) === chaveDoEmailDoCanceladoPorContaNoDia("u-1", amanha),
    false,
  );
});

Deno.test("a virada do dia é a de São Paulo, não a UTC: 23:30 e 00:30 de SP são dias diferentes; 20:00 e 23:30 de SP, o mesmo", () => {
  const as2330 = Date.parse("2026-12-12T02:30:00Z"); // 11/12 23:30 SP
  const as0030 = Date.parse("2026-12-12T03:30:00Z"); // 12/12 00:30 SP
  const as2000 = Date.parse("2026-12-11T23:00:00Z"); // 11/12 20:00 SP
  assertEquals(chaveDoEmailDoCanceladoPorContaNoDia("u", as2330), chaveDoEmailDoCanceladoPorContaNoDia("u", as2000));
  assert(chaveDoEmailDoCanceladoPorContaNoDia("u", as2330) !== chaveDoEmailDoCanceladoPorContaNoDia("u", as0030));
});

Deno.test("e-mail da conta que falha de forma certa solta as DUAS reservas, e a rodada seguinte reenvia", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "conta@example.org")],
    historico: [cancelamento("conta-0001", 1, agora)],
  });
  await rodar(banco, { agora, falhaNoEmail: true });
  assertEquals(banco.liberados.sort(), [chaveDoEmailDoCanceladoPorContaNoDia("u-1", agora), "cliente_cancelado_72h:conta-0001"].sort());
  const depois = await rodar(banco, { agora });
  assertEquals(depois.emails.length, 1);
});

Deno.test("a reserva do dia fora do ar: ninguém recebe agora, a reserva do pedido é solta e a rodada seguinte entrega", async () => {
  const agora = SEXTA_11_12;
  let fora = true;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "conta@example.org")],
    historico: [cancelamento("conta-0001", 1, agora)],
    reservaFalhaPara: (chave) => fora && chave.startsWith("cliente_cancelado_72h_conta:"),
  });
  const primeira = await rodar(banco, { agora });
  assertEquals(primeira.emails.length, 0);
  assertEquals(banco.liberados, ["cliente_cancelado_72h:conta-0001"]);
  fora = false;
  banco.vencerReservas();
  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails.length, 1);
});

// ── O e-mail da CONTA vem da conta, não do pedido (o pedido de conta nasce sem e-mail) ───────────────────

Deno.test("o pedido de conta não traz e-mail: o aviso vai para o e-mail da CONTA, lido uma vez por conta", async () => {
  const agora = SEXTA_11_12;
  const pedidos = ["a", "b"].map((s) => cancelada(`conta-000${s}`, agora, "u-1", "conta@example.org"));
  for (const p of pedidos) assertEquals((p.customer_data as Linha).email, undefined, "o pedido de conta nao tem e-mail");
  const banco = bancoFalso({ pedidos, historico: pedidos.map((p, i) => cancelamento(String(p.id), 2 - i, agora)) });
  const { emails, leiturasDeConta } = await rodar(banco, { agora });
  assertEquals(emails.map((e) => e.para), ["conta@example.org"]);
  assertEquals(leiturasDeConta, ["u-1"], "uma leitura da conta por rodada, nao uma por pedido");
});

Deno.test("conta sem e-mail na conta: nada sai, nada é reservado, nada lança", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "x@example.org")],
    historico: [cancelamento("conta-0001", 1, agora)],
  });
  const { emails, resultado } = await rodar(banco, { agora, contas: new Map([["u-1", null]]) });
  assertEquals(emails.length, 0);
  assertEquals(resultado.cliente, 0);
  assertEquals(banco.reservas, []);
});

Deno.test("a leitura da conta falha: ninguém é avisado nem reservado agora, nada vaza no log, e a rodada seguinte entrega", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "segredo-da-conta@example.org")],
    historico: [cancelamento("conta-0001", 1, agora)],
  });
  const primeira = await rodar(banco, { agora, contaFalha: new Set(["u-1"]) });
  assertEquals(primeira.emails.length, 0);
  assertEquals(banco.reservas, []);
  assert(!primeira.logs.join(" ").includes("segredo-da-conta"), "o e-mail da conta foi ao log");
  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails.map((e) => e.para), ["segredo-da-conta@example.org"]);
  assert(!segunda.logs.join(" ").includes("segredo-da-conta"), "o e-mail da conta foi ao log");
});

Deno.test("conta e visitante na mesma rodada: o visitante usa o e-mail do pedido, a conta o da conta, sem misturar", async () => {
  const agora = SEXTA_11_12;
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "da-conta@example.org"), cancelada("vis-00001", agora, null, "do-pedido@example.org")],
    historico: [cancelamento("conta-0001", 1, agora), cancelamento("vis-00001", 1, agora)],
  });
  const { emails, leiturasDeConta } = await rodar(banco, { agora });
  assertEquals(emails.map((e) => e.para).sort(), ["da-conta@example.org", "do-pedido@example.org"]);
  assertEquals(leiturasDeConta, ["u-1"], "o visitante nao gera leitura de conta");
});

// ── Teto por dia entre rodadas, concorrência e escalabilidade (achados da revisão) ───────────────────────

Deno.test("2º cancelamento da mesma conta em rodada posterior do mesmo dia: 0 e-mails, chave confirmada e não volta", async () => {
  const agora = SEXTA_11_12;
  const pedidos = [cancelada("conta-0001", agora, "u-1", "conta@example.org")];
  const historico = [cancelamento("conta-0001", 2, agora)];
  const banco = bancoFalso({ pedidos, historico });

  const primeira = await rodar(banco, { agora });
  assertEquals(primeira.emails.length, 1);

  // Novo cancelamento da MESMA conta 1 hora depois, no mesmo dia de SP.
  pedidos.push(cancelada("conta-0002", agora, "u-1", "conta@example.org"));
  historico.push(cancelamento("conta-0002", 1, agora));

  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails, []);
  assertEquals(banco.liberados, []);
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0002"), true);
  assert(banco.confirmados.includes("cliente_cancelado_72h:conta-0002"));

  // 3ª rodada: já confirmado, não volta à fila nem lê a conta de novo.
  const reservasAntes = banco.reservas.length;
  const terceira = await rodar(banco, { agora });
  assertEquals(terceira.emails, []);
  assertEquals(banco.reservas.length, reservasAntes);
  assertEquals(terceira.leiturasDeConta, []);
});

Deno.test("concorrência: estadoDoDia 'em_envio' libera a chave do pedido (não confirma) e permite envio se a 1ª rodada falhar", async () => {
  const agora = SEXTA_11_12;
  const pedidos = [cancelada("conta-0001", agora, "u-1", "conta@example.org")];
  const historico = [cancelamento("conta-0001", 2, agora)];
  const banco = bancoFalso({ pedidos, historico });

  let avisarQueReservou!: () => void;
  const reservou = new Promise<void>((r) => (avisarQueReservou = r));
  let soltar!: () => void;
  const portao = new Promise<void>((r) => (soltar = r));

  // Rodada 1 pega conta-0001 e a chaveDoDia, e pausa antes do SMTP (que vai recusar).
  const primeira = rodar(banco, {
    agora,
    smtp: () => Promise.reject({ responseCode: 550, response: "550 recusado" }),
    antesDeEnviar: () => {
      avisarQueReservou();
      return portao;
    },
  });
  await reservou;

  // Enquanto a 1ª está em voo (chaveDoDia em_envio), aparece conta-0002 da mesma conta.
  pedidos.push(cancelada("conta-0002", agora, "u-1", "conta@example.org"));
  historico.push(cancelamento("conta-0002", 1, agora));

  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails, []);
  assert(
    banco.liberados.includes("cliente_cancelado_72h:conta-0002"),
    "com chaveDoDia em_envio, a chave do pedido tem de ser liberada, não confirmada",
  );
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0002"), undefined);
  assert(!banco.confirmados.includes("cliente_cancelado_72h:conta-0002"));

  // A 1ª falha de forma certa e libera conta-0001 e chaveDoDia.
  soltar();
  await primeira;
  assertEquals(banco.confirmados, []);

  // Rodada 3 entrega UM e-mail com os DOIS pedidos — nenhum foi perdido.
  const terceira = await rodar(banco, { agora });
  assertEquals(terceira.emails.length, 1);
  assert(terceira.emails[0].texto!.includes(numeroDoPedido("conta-0001")));
  assert(terceira.emails[0].texto!.includes(numeroDoPedido("conta-0002")));
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0001"), true);
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0002"), true);
});

Deno.test("concorrência: estadoDoDia 'em_envio' libera na 2ª rodada, e quando a 1ª confirma a 3ª confirma silenciosamente sem 2º e-mail", async () => {
  const agora = SEXTA_11_12;
  const pedidos = [cancelada("conta-0001", agora, "u-1", "conta@example.org")];
  const historico = [cancelamento("conta-0001", 2, agora)];
  const banco = bancoFalso({ pedidos, historico });

  let avisarQueReservou!: () => void;
  const reservou = new Promise<void>((r) => (avisarQueReservou = r));
  let soltar!: () => void;
  const portao = new Promise<void>((r) => (soltar = r));

  const primeira = rodar(banco, {
    agora,
    antesDeEnviar: () => {
      avisarQueReservou();
      return portao;
    },
  });
  await reservou;

  pedidos.push(cancelada("conta-0002", agora, "u-1", "conta@example.org"));
  historico.push(cancelamento("conta-0002", 1, agora));

  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails, []);
  assert(banco.liberados.includes("cliente_cancelado_72h:conta-0002"));
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0002"), undefined);

  // Agora a 1ª tem sucesso e confirma conta-0001 e chaveDoDia.
  soltar();
  const r1 = await primeira;
  assertEquals(r1.emails.length, 1);

  // Rodada 3 vê estadoDoDia === 'enviado': 0 novos e-mails e confirma conta-0002.
  const terceira = await rodar(banco, { agora });
  assertEquals(terceira.emails, []);
  assertEquals(banco.avisos.get("cliente_cancelado_72h:conta-0002"), true);
});

Deno.test("avisarALojista não sofre starvation: >=20 pedidos de conta (6–7 d) já avisados não bloqueiam visitantes (48–72 h)", async () => {
  const agora = SEXTA_11_12;
  // 25 pedidos de conta na janela 6–7 d (created_at ~4 dias mais antigo que o visitante) + 5 visitantes (48–72 h).
  const contas = Array.from({ length: 25 }, (_, i) =>
    pedido(`conta-${String(i).padStart(2, "0")}`, 6 * 24 + 2 + i / 10, agora, { user_id: `u-${i}` }));
  const visitantes = Array.from({ length: 5 }, (_, i) =>
    pedido(`vis-${String(i).padStart(2, "0")}`, 50 + i / 10, agora));
  const banco = bancoFalso({ pedidos: [...contas, ...visitantes] });

  const primeira = await rodar(banco, { agora });
  const segunda = await rodar(banco, { agora });
  const terceira = await rodar(banco, { agora });

  assertEquals(primeira.pushes.length, 20);
  assertEquals(segunda.pushes.length, 10);
  assertEquals(terceira.pushes.length, 0);
  const todosIds = idsDosPushes([...primeira.pushes, ...segunda.pushes]);
  assertEquals(todosIds.length, 30);
  for (const v of visitantes) {
    assert(todosIds.includes(String(v.id)), `visitante ${v.id} sofreu starvation`);
  }
});

Deno.test("avisarALojista pagina além de 1 página (>50): 60 contas já avisadas no topo, os 3 visitantes recebem push", async () => {
  const agora = SEXTA_11_12;
  const contas = Array.from({ length: 60 }, (_, i) =>
    pedido(`conta-${String(i).padStart(2, "0")}`, 6 * 24 + 1 + i / 10, agora, { user_id: `u-${i}` }));
  const visitantes = ["vis-01", "vis-02", "vis-03"].map((id, i) => pedido(id, 50 + i, agora));
  const avisos = new Map(contas.map((p) => [chaveDoAvisoDeVisitanteQueVence(String(p.id)), true] as const));
  const banco = bancoFalso({ pedidos: [...contas, ...visitantes], avisos });

  const { pushes } = await rodar(banco, { agora });
  assertEquals(idsDosPushes(pushes), ["vis-01", "vis-02", "vis-03"]);
});

Deno.test("buscarQuemAindaPrecisaDoEmail filtra avisos_ao_lojista ANTES de chamar lerEmailDaConta (getUserById)", async () => {
  const agora = SEXTA_11_12;
  const jaAvisadas = Array.from({ length: 5 }, (_, i) =>
    cancelada(`ja-000${i}`, agora, `u-ja-${i}`, `ja${i}@example.org`));
  const nova = cancelada("nova-001", agora, "u-nova", "nova@example.org");
  const todos = [...jaAvisadas, nova];
  const avisos = new Map(jaAvisadas.map((p) => [chaveDoEmailDoCanceladoPor72h(String(p.id)), true] as const));
  const banco = bancoFalso({
    pedidos: todos,
    historico: todos.map((p, i) => cancelamento(String(p.id), 5 - i / 10, agora)),
    avisos,
  });

  const primeira = await rodar(banco, { agora });
  assertEquals(primeira.emails.map((e) => e.para), ["nova@example.org"]);
  assertEquals(primeira.leiturasDeConta, ["u-nova"], "contas já avisadas não devem chamar getUserById");

  const segunda = await rodar(banco, { agora });
  assertEquals(segunda.emails, []);
  assertEquals(segunda.leiturasDeConta, [], "quando todas já foram avisadas, nenhuma chamada a getUserById");
});

Deno.test("buscarQuemAindaPrecisaDoEmail para de chamar lerEmailDaConta se o orçamento de tempo baixar de TETO_DO_EMAIL_MS", async () => {
  const agora = SEXTA_11_12;
  const pedidos = ["1", "2", "3"].map((n) => cancelada(`conta-000${n}`, agora, `u-${n}`, `u${n}@example.org`));
  const banco = bancoFalso({
    pedidos,
    historico: pedidos.map((p, i) => cancelamento(String(p.id), 4 - i, agora)),
  });

  let restante = 60_000;
  let leituras = 0;
  const orig = EMAIL_DA_CONTA.get("u-1");
  assert(orig !== undefined);
  const { leiturasDeConta } = await rodar(banco, {
    agora,
    tempoRestante: () => restante,
    // Simula o tempo caindo abaixo do teto assim que a 1ª leitura de conta terminar.
    contas: new Map([
      ["u-1", "u1@example.org"],
      ["u-2", "u2@example.org"],
      ["u-3", "u3@example.org"],
    ]),
  });
  // Controle: com folga, as 3 contas são lidas.
  assertEquals(leiturasDeConta, ["u-1", "u-2", "u-3"]);

  // Agora num banco limpo onde o tempo esgota logo após a 1ª leitura de conta:
  const bancoCurto = bancoFalso({
    pedidos,
    historico: pedidos.map((p, i) => cancelamento(String(p.id), 4 - i, agora)),
  });
  const lidasNoCurto: string[] = [];
  restante = 60_000;
  await avisarVisitantesQueVencem({
    supabase: bancoCurto.supabase,
    agora: () => agora,
    tempoRestante: () => restante,
    enviarPushContado: async () => 1,
    deps: {
      lerEmailDaConta: async (_supabase, userId) => {
        leituras++;
        lidasNoCurto.push(userId);
        restante = 1_000; // abaixo de TETO_DO_EMAIL_MS
        return { falhou: false, email: `${userId}@example.org` };
      },
      resolverRemetente: async () => ({
        origem: "ambiente",
        usuario: "loja@example.org",
        senha: "senha-ficticia",
        motivo: null,
        reserva: null,
      }),
      enviarEmail: async () => ({ origem: "ambiente" }),
    },
  });
  assertEquals(leituras, 1);
  assertEquals(lidasNoCurto, ["u-1"]);
});

Deno.test("falha ao confirmar chaveDoDia após 3 tentativas registra console.error sem vazar o e-mail", async () => {
  const agora = SEXTA_11_12;
  const chaveDoDia = chaveDoEmailDoCanceladoPorContaNoDia("u-1", agora);
  const banco = bancoFalso({
    pedidos: [cancelada("conta-0001", agora, "u-1", "sigilo@example.org")],
    historico: [cancelamento("conta-0001", 1, agora)],
    confirmarFalhaPara: (chave) => chave === chaveDoDia,
  });

  const { emails, logs } = await rodar(banco, { agora });
  assertEquals(emails.length, 1);
  assertEquals(
    banco.tentativasDeConfirmar.filter((c) => c === chaveDoDia).length,
    3,
    "deve insistir 3 vezes na chaveDoDia",
  );
  assert(
    logs.some((l) => l.includes("confirmar") && l.includes("3")),
    `deveria logar falha de confirmação da chaveDoDia; logs: ${JSON.stringify(logs)}`,
  );
  assert(!logs.join(" ").includes("sigilo@example.org"), "e-mail não pode vazar no log");
});
