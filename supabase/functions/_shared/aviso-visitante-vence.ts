// @ts-nocheck
/**
 * PEDIDO QUE VAI VENCER, E O QUE VENCEU (lote-792, 30/11/2026; conta desde 02/12/2026).
 *
 * A regra das 72 h (migration 20261681000000) cancela o pedido de VISITANTE
 * sem pagamento pelo app (entrega ou retirada combinada) quando a loja não o
 * aceitou nem marcou pagamento: as peças voltam ao estoque e o histórico ganha
 * a nota 'visitante_sem_confirmacao_72h' (`created_by` NULL). Até aqui ninguém
 * era avisado — a lojista perdia a venda sem saber que o relógio corria, e a
 * cliente descobria só se fosse olhar o pedido.
 *
 * DOIS PRAZOS (migration 20261703000000): o VISITANTE continua em 72 h; o pedido
 * de CONTA vence em `DIAS_PARA_VENCER_PEDIDO_DE_CONTA` (7) dias, e SÓ se foi
 * criado a partir de `INICIO_DA_REGRA_DE_CONTA_ISO` (nenhum pedido antigo vence
 * de surpresa nem é avisado). O aviso "falta 1 dia" vale para os dois: visitante
 * no 3º dia, conta no 7º. Os números moram no banco (as duas constantes de
 * `expirar_pedidos_vencidos` e de `pedido__mudar_status_com_etapa`); o teste de
 * paridade lê a migration e quebra se algum divergir.
 *
 * Duas metades, cada uma com o próprio try (uma falha nunca cala a outra) e
 * nenhuma lança para quem chama (o cron `reconciliar-pagamentos`, onde a
 * conferência de pagamento é o que importa):
 *
 * 1. LOJISTA — UM push quando faltam 24 h (pedido com 48 h a 72 h), só entre
 *    8:00 e 20:59 de São Paulo. O filtro é o MESMO do 2º laço de
 *    `expirar_pedidos_vencidos` mais a cobrança na vaga que a reconferência sob
 *    trava recusa (`aplicarFiltroDoVisitanteQueVence`; o teste de paridade lê a
 *    migration e quebra se os dois divergirem). Reserva `visitante_vence:<id>`
 *    em `avisos_ao_lojista`, obrigatória (`exigirReserva`): reserva fora do ar
 *    não avisa no escuro, e push que não chega a ninguém libera a chave para a
 *    rodada seguinte (10 min) dentro da mesma janela.
 *
 * 2. CLIENTE — UM e-mail quando o banco cancelou pelas 72 h, só se ela deixou
 *    e-mail. Só cancelamento das ÚLTIMAS 6 h: é essa janela que impede o envio
 *    retroativo para os pedidos cancelados antes desta função existir (e cobre
 *    36 rodadas de nova tentativa se o SMTP falhar). Mesma tabela de reserva,
 *    chave `cliente_cancelado_72h:<id>`: 'reservado' envia; sucesso OU resposta
 *    ambígua (estouro de tempo, conexão caída ou fechada sem resposta)
 *    confirma — NO MÁXIMO um e-mail, aceitando o risco de nenhum; só a falha
 *    CERTA (recusa explícita, login recusado, servidor que nem resolveu)
 *    libera para a rodada seguinte
 *    (`emailCertamenteNaoSaiu`). 'em_envio'/'enviado'/erro na reserva não
 *    envia (e-mail em dobro para a cliente é pior que um atraso). Sem remetente
 *    configurado, nem reserva: loga uma palavra fixa e sai. O endereço nunca
 *    vai para o log.
 *
 * O texto NUNCA diz "nada foi cobrado": o pagamento combinado com a loja (PIX
 * direto, dinheiro) pode ter acontecido fora do app sem a loja marcar.
 */
import { type Aviso, avisarAdminUmaVez } from "./aviso-ao-lojista.ts";
import { lerEmailDaConta as lerEmailDaContaReal, ORCAMENTO_DO_ENVIO_MS } from "./comprovante.ts";
import { resolverRemetente as resolverRemetenteReal } from "./email-da-loja.ts";
import { escaparHtml, numeroDoPedido } from "./pedido.ts";
import { enviarEmail as enviarEmailReal, ErroDeEnvio } from "./smtp.ts";

const HORA_MS = 60 * 60 * 1000;
/** O prazo do banco para o VISITANTE (`expirar_pedidos_vencidos`). */
export const PRAZO_DO_VISITANTE_MS = 72 * HORA_MS;
/**
 * Dias que o pedido de CONTA espera a loja antes de vencer: o MESMO número de
 * `v_dias_para_vencer_pedido_de_conta` no banco (migration 20261703000000).
 * Princípio do dono (27/10/2026): quem tem conta ganha mais confiança que o
 * visitante, nunca menos; 7 dias é o "esperando há 7+ dias" que a lojista já vê.
 */
export const DIAS_PARA_VENCER_PEDIDO_DE_CONTA = 7;
export const PRAZO_DA_CONTA_MS = DIAS_PARA_VENCER_PEDIDO_DE_CONTA * 24 * HORA_MS;
/**
 * O pedido de conta só vence (e só é avisado) se foi criado a partir deste
 * instante (UTC): a MESMA data de `v_inicio_da_regra_de_7_dias_para_conta` no banco.
 */
export const INICIO_DA_REGRA_DE_CONTA_ISO = "2026-12-03T18:00:00.000Z";
/** O aviso à lojista abre quando faltam 24 h. */
const ANTECEDENCIA_DO_AVISO_MS = 24 * HORA_MS;
/** E-mail só para cancelamento recente: nada retroativo. */
const JANELA_DO_EMAIL_MS = 6 * HORA_MS;
const LIMITE_POR_RODADA = 20;
const NOTA_DO_CANCELAMENTO = "visitante_sem_confirmacao_72h";
const FUSO = "America/Sao_Paulo";
const PRIMEIRA_HORA = 8;
const HORA_QUE_PARA = 21;
/** Teto de espera de um push (o mesmo `TETO_DO_PUSH_MS` dos efeitos do pagamento). */
const TETO_DO_PUSH_MS = 5_000;
/** Um e-mail só começa com o orçamento inteiro do SMTP e folga para as leituras. */
const TETO_DO_EMAIL_MS = ORCAMENTO_DO_ENVIO_MS + 5_000;

export function chaveDoAvisoDeVisitanteQueVence(orderId: string): string {
  return `visitante_vence:${orderId}`;
}

export function chaveDoEmailDoCanceladoPor72h(orderId: string): string {
  return `cliente_cancelado_72h:${orderId}`;
}

const DIA_ISO_EM_SP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

/**
 * A vaga do dia de uma CONTA: no máximo UM e-mail de cancelamento por conta por dia
 * (de São Paulo), qualquer que seja o número de pedidos dela que venceram. Mesma
 * tabela de reservas (`avisos_ao_lojista`), chave nova; o visitante não tem.
 */
export function chaveDoEmailDoCanceladoPorContaNoDia(userId: string, agoraMs: number): string {
  return `cliente_cancelado_72h_conta:${userId}:${DIA_ISO_EM_SP.format(new Date(agoraMs))}`;
}

const HORA_EM_SP = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", hourCycle: "h23" });
const HORARIO_EM_SP = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const DIA_EM_SP = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, weekday: "long" });

/** 8:00 a 20:59 em São Paulo: push de madrugada acorda a lojista e não a faz aceitar mais rápido. */
export function emHorarioDeAvisarALojista(agoraMs: number): boolean {
  const hora = Number(HORA_EM_SP.format(new Date(agoraMs)));
  return hora >= PRIMEIRA_HORA && hora < HORA_QUE_PARA;
}

/**
 * As condições do pedido que o banco vai cancelar, com a janela do aviso (falta
 * no máximo 1 dia). Exportada para o teste de paridade — é ELA que a consulta
 * usa, não uma cópia.
 *
 * - O OU de dois ramos (o PostgREST soma os `or` com E): VISITANTE
 *   (`user_id IS NULL`, criado há mais de 48 h e há no máximo 72 h) ou CONTA
 *   (`user_id IS NOT NULL`, criado a partir do início da regra, há mais de 6 e há
 *   no máximo 7 dias). O valor da data vai entre aspas: tem `:` e `.`.
 * - `payment_method IS DISTINCT FROM 'online'`: o `neq` sozinho do PostgREST
 *   perderia o NULL, que o banco também cancela.
 * - `status = 'pending'` e `payment_status IS NULL`: ninguém aceitou nem marcou
 *   pagamento.
 * - `gateway_payment_id IS NULL`: com cobrança na vaga a reconferência sob
 *   trava (`pedido__mudar_status_com_etapa`) não cancela.
 */
export function aplicarFiltroDoVisitanteQueVence(consulta, agoraMs: number) {
  const iso = (ms: number) => new Date(ms).toISOString();
  const janela = (prazoMs: number) =>
    `created_at.gt."${iso(agoraMs - prazoMs)}",created_at.lte."${iso(agoraMs - prazoMs + ANTECEDENCIA_DO_AVISO_MS)}"`;
  return consulta
    .or("payment_method.is.null,payment_method.neq.online")
    .eq("status", "pending")
    .is("payment_status", null)
    .is("gateway_payment_id", null)
    .or(
      `and(user_id.is.null,${janela(PRAZO_DO_VISITANTE_MS)}),` +
        `and(user_id.not.is.null,created_at.gte."${INICIO_DA_REGRA_DE_CONTA_ISO}",${janela(PRAZO_DA_CONTA_MS)})`,
    );
}

function primeiroNome(nome: unknown): string {
  return String(nome ?? "").trim().split(/\s+/)[0] || "cliente";
}

export function montarAvisoDeVisitanteQueVence(pedido: {
  id: string;
  customer_name?: string | null;
  created_at: string;
  user_id?: string | null;
}): Aviso {
  const prazoMs = pedido.user_id ? PRAZO_DA_CONTA_MS : PRAZO_DO_VISITANTE_MS;
  const prazo = new Date(Date.parse(pedido.created_at) + prazoMs);
  return {
    title: "Pedido perto de vencer",
    body: `Pedido de ${primeiroNome(pedido.customer_name)} espera você: aceite até ${HORARIO_EM_SP.format(prazo)} de ${
      DIA_EM_SP.format(prazo)
    }, senão ele é cancelado e as peças voltam ao estoque.`,
    url: `/admin-orders?id=${encodeURIComponent(pedido.id)}`,
  };
}

export function montarEmailDoCanceladoPor72h(dados: {
  id: string;
  customer_name?: string | null;
  nomeDaLoja?: string | null;
  user_id?: string | null;
  /** Só a CONTA: todos os pedidos dela que venceram nesta rodada, num e-mail só (o primeiro é o `id` acima). */
  pedidos?: { id: string }[];
}): { assunto: string; html: string; texto: string } {
  const todos = (dados.pedidos?.length ?? 0) > 1 ? dados.pedidos!.map((p) => String(p.id)) : [String(dados.id)];
  const numeros = todos.map((id) => numeroDoPedido(id));
  const numero = numeros.join(", ");
  const varios = todos.length > 1;
  const loja = String(dados.nomeDaLoja ?? "").trim();
  const nome = String(dados.customer_name ?? "").trim().split(/\s+/)[0] ?? "";
  const saudacao = nome ? `Olá, ${nome}.` : "Olá.";
  const prazo = dados.user_id ? `${DIAS_PARA_VENCER_PEDIDO_DE_CONTA} dias` : "3 dias";
  const frases = [
    varios
      ? `Seus pedidos ${numero} não foram confirmados pela loja em ${prazo} e foram cancelados.`
      : `Seu pedido ${numero} não foi confirmado pela loja em ${prazo} e foi cancelado.`,
    "As peças voltaram para a loja.",
    "Se você já pagou direto para a loja, fale com ela.",
    "Se ainda quiser, faça um novo pedido.",
  ];
  const corpo = frases.join(" ");
  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin: 0; padding: 24px; background: #f4f4f5; font-family: Arial, Helvetica, sans-serif; color: #18181b;">
    <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; padding: 24px;">
      ${loja ? `<p style="margin: 0 0 16px; font-size: 18px; font-weight: 800;">${escaparHtml(loja)}</p>` : ""}
      <p style="margin: 0 0 12px; font-size: 15px; line-height: 22px;">${escaparHtml(saudacao)}</p>
      <p style="margin: 0; font-size: 15px; line-height: 22px;">${escaparHtml(corpo)}</p>
    </div>
  </body>
</html>`;
  return {
    assunto: `${varios ? "Pedidos" : "Pedido"} ${numero} cancelado${varios ? "s" : ""}${loja ? ` · ${loja}` : ""}`,
    html,
    texto: `${saudacao}\n\n${corpo}${loja ? `\n\n${loja}` : ""}`,
  };
}

type Supabase = unknown;
/** Um pedido cancelado pelo prazo, com o e-mail JÁ resolvido (o do pedido, se visitante; o da conta, se tem conta). */
type Destino = { id: string; customer_name: unknown; email: string; user_id: string | null };
type EnviarPushContado = (a: { supabase: Supabase; aviso: Aviso }) => Promise<number>;

export type DepsDoAvisoDoVisitante = {
  enviarEmail?: typeof enviarEmailReal;
  resolverRemetente?: typeof resolverRemetenteReal;
  /** O e-mail da CONTA (o pedido de conta nasce sem e-mail dentro dele): `auth.admin.getUserById`, como o comprovante. */
  lerEmailDaConta?: typeof lerEmailDaContaReal;
};

/** Pedidos perto de vencer lidos por página (o limite por rodada é `LIMITE_POR_RODADA`). */
const PAGINA_DOS_AVISOS = 50;

/**
 * Até `LIMITE_POR_RODADA` pedidos que AINDA precisam do push à lojista, do mais
 * antigo ao mais novo. O limite conta quem ainda não foi avisado, não quem foi
 * lido: como pedidos de conta na janela (6–7 dias) têm `created_at` sempre mais
 * antigo que visitantes (48–72 h), cortar em 20 ANTES de olhar `avisos_ao_lojista`
 * fazia ≥20 pedidos de conta já avisados segurarem todas as vagas e calarem os
 * visitantes até o vencimento. A reserva em `avisarAdminUmaVez` continua decidindo
 * contra rodada paralela.
 */
async function buscarQuemAindaPrecisaDoPush(args: {
  supabase;
  agoraMs: number;
  tempoRestante: () => number;
}) {
  const vistos = new Set<string>();
  const pendentes: { id: string; customer_name?: string | null; created_at: string; user_id?: string | null }[] = [];
  for (let inicio = 0; pendentes.length < LIMITE_POR_RODADA; inicio += PAGINA_DOS_AVISOS) {
    if (args.tempoRestante() < TETO_DO_PUSH_MS) break;
    const { data, error } = await aplicarFiltroDoVisitanteQueVence(
      args.supabase.from("marketplace_orders").select("id, customer_name, created_at, user_id"),
      args.agoraMs,
    )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(inicio, inicio + PAGINA_DOS_AVISOS - 1);
    if (error) throw error;
    const lidos = data ?? [];
    const novos = lidos.filter((p) => {
      const id = String(p.id);
      if (vistos.has(id)) return false;
      vistos.add(id);
      return true;
    });
    if (novos.length > 0) {
      const { data: avisos, error: erroAvisos } = await args.supabase
        .from("avisos_ao_lojista")
        .select("chave")
        .eq("enviado", true)
        .in("chave", novos.map(({ id }) => chaveDoAvisoDeVisitanteQueVence(String(id))));
      if (erroAvisos) throw erroAvisos;
      const enviados = new Set((avisos ?? []).map(({ chave }) => chave));
      for (const p of novos) {
        if (!enviados.has(chaveDoAvisoDeVisitanteQueVence(String(p.id)))) pendentes.push(p);
      }
    }
    if (lidos.length < PAGINA_DOS_AVISOS) break;
  }
  return pendentes.slice(0, LIMITE_POR_RODADA);
}

async function avisarALojista(args: {
  supabase;
  agoraMs: number;
  tempoRestante: () => number;
  enviarPushContado: EnviarPushContado;
  rotulo: string;
}): Promise<number> {
  if (!emHorarioDeAvisarALojista(args.agoraMs)) return 0;
  if (args.tempoRestante() < TETO_DO_PUSH_MS) return 0;
  const pendentes = await buscarQuemAindaPrecisaDoPush(args);

  let tentados = 0;
  for (const pedido of pendentes) {
    if (args.tempoRestante() < TETO_DO_PUSH_MS) break;
    tentados++;
    // Nunca lança; a reserva decide contra a rodada anterior ou paralela.
    await avisarAdminUmaVez({
      supabase: args.supabase,
      enviarPushContado: args.enviarPushContado,
      chave: chaveDoAvisoDeVisitanteQueVence(pedido.id),
      aviso: montarAvisoDeVisitanteQueVence(pedido),
      exigirReserva: true,
      rotulo: args.rotulo,
    });
  }
  return tentados;
}

/**
 * O e-mail CERTAMENTE não saiu? Só o que prova que o servidor não aceitou a
 * mensagem libera a reserva para a rodada seguinte tentar de novo:
 *
 * - erro que NÃO é `ErroDeEnvio`: `enviarEmail` embrulha toda falha do
 *   transporte em `ErroDeEnvio` (`_shared/smtp.ts`, `enviarPor`); o que chega
 *   cru nasceu ANTES de abrir conexão (remetente sem usuário/senha,
 *   destinatário vazio);
 * - resposta SMTP explícita (4xx/5xx em `respostaSmtp`): o servidor RECUSOU;
 * - `EAUTH` (login recusado) e `EDNS` (o nome do servidor nem resolveu).
 *
 * Todo o resto é AMBÍGUO: estouro de tempo (`ETIMEDOUT`, inclusive o nosso
 * prazo), socket caído no meio (`ESOCKET`, `ECONNRESET`), código desconhecido
 * — e `ECONNECTION`, que NÃO quer dizer "nem conectou": no nodemailer 10.1.4
 * (`_onClose`, smtp-connection) ele é também o "Connection closed
 * unexpectedly" de quando o servidor recebe a mensagem inteira e fecha antes
 * de responder ao ponto final (medido na revisão de 30/11/2026 com servidor
 * SMTP local: o servidor tinha a mensagem). O servidor pode ter aceitado a
 * mensagem antes de a resposta se perder.
 */
const CODIGOS_DE_FALHA_ANTES_DE_ENVIAR = new Set(["EAUTH", "EDNS"]);

export function emailCertamenteNaoSaiu(erro: unknown): boolean {
  if (!(erro instanceof ErroDeEnvio)) return true;
  if (erro.respostaSmtp !== null && erro.respostaSmtp !== undefined) return true;
  return CODIGOS_DE_FALHA_ANTES_DE_ENVIAR.has(erro.codigo);
}

/** Uma chamada de reserva; devolve se o banco confirmou. Nunca lança. */
async function chamarReserva(supabase, rpc: string, chave: string): Promise<boolean> {
  try {
    const { error } = await supabase.rpc(rpc, { p_chave: chave });
    return !error;
  } catch {
    return false;
  }
}

const TENTATIVAS_DE_CONFIRMAR = 3;

/** Cancelamentos lidos do histórico por página (o limite por rodada é outro: `LIMITE_POR_RODADA`). */
const PAGINA_DO_HISTORICO = 50;

/**
 * Até `LIMITE_POR_RODADA` pedidos que AINDA precisam do e-mail, do cancelamento
 * mais antigo ao mais novo da janela. O limite conta quem será tentado, não
 * quem foi lido: cortar a leitura no limite ANTES de olhar a reserva fazia os
 * 20 mais antigos (já enviados, sem e-mail ou reativados) voltarem a cada
 * rodada, e o 21º em diante saía da janela de 6 h sem nunca ser avisado. Por
 * isso lê por página, tira o que já tem reserva 'enviado' (a mesma conferência
 * do reaviso de "Pedido pago", `reconciliar-pagamentos`) e só para quando juntou
 * o limite ou acabou a janela. A reserva na hora de enviar continua decidindo
 * contra rodada paralela: esta leitura só decide quem ocupa uma vaga.
 */
async function buscarQuemAindaPrecisaDoEmail(args: {
  supabase;
  agoraMs: number;
  tempoRestante: () => number;
  deps: DepsDoAvisoDoVisitante;
  rotulo: string;
}): Promise<Destino[]> {
  const { supabase } = args;
  const desde = new Date(args.agoraMs - JANELA_DO_EMAIL_MS).toISOString();
  const vistos = new Set<string>();
  const destinos: Destino[] = [];
  // O pedido de CONTA nasce SEM e-mail dentro dele (a v23 só grava whatsapp, endereço e entrega; a função que
  // grava e-mail depois recusa conta): o endereço é o da própria conta (`auth.admin.getUserById`, como o
  // comprovante). Uma leitura por conta por rodada. Falha na leitura (ou conta sem e-mail) deixa o pedido de
  // fora desta rodada, sem reservar: a próxima tenta de novo, como o visitante sem e-mail. Nunca vai ao log.
  const emailsDasContas = new Map<string, string | null>();
  const emailDaConta = async (userId: string): Promise<string | null> => {
    if (emailsDasContas.has(userId)) return emailsDasContas.get(userId) ?? null;
    const lido = await (args.deps.lerEmailDaConta ?? lerEmailDaContaReal)(supabase, userId, args.rotulo);
    const email = lido.falhou ? "" : String(lido.email ?? "").trim();
    const util = email.includes("@") ? email : null;
    emailsDasContas.set(userId, util);
    return util;
  };
  for (let inicio = 0; destinos.length < LIMITE_POR_RODADA; inicio += PAGINA_DO_HISTORICO) {
    if (args.tempoRestante() < TETO_DO_EMAIL_MS) break;
    // `id` desempata o `created_at`: o banco cancela o lote na mesma transação.
    const { data: cancelamentos, error: erroHistorico } = await supabase
      .from("marketplace_order_history")
      .select("order_id, created_at")
      .eq("new_status", "cancelled")
      .is("created_by", null)
      .eq("notes", NOTA_DO_CANCELAMENTO)
      .gt("created_at", desde)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(inicio, inicio + PAGINA_DO_HISTORICO - 1);
    if (erroHistorico) throw erroHistorico;
    const lidos = cancelamentos ?? [];
    const ids = [...new Set(lidos.map(({ order_id }) => String(order_id)))].filter((id) => !vistos.has(id));
    ids.forEach((id) => vistos.add(id));
    if (ids.length > 0) {
      // Só o e-mail sai do `customer_data` (nunca CPF ou endereço). Pedido
      // reativado depois do cancelamento não recebe "foi cancelado".
      const { data: pedidos, error: erroPedidos } = await supabase
        .from("marketplace_orders")
        .select("id, customer_name, status, user_id, email:customer_data->>email")
        .in("id", ids);
      if (erroPedidos) throw erroPedidos;
      const porId = new Map(
        (pedidos ?? []).map((p) => [String(p.id), { ...p, user_id: p.user_id ?? null, email: String(p.email ?? "").trim() }]),
      );
      // A ordem do histórico (mais antigo primeiro) vale, não a do `in`.
      // Consulta `avisos_ao_lojista` ANTES de chamar `emailDaConta` (`getUserById`):
      // pedidos de conta já avisados voltam na janela de 6 h por 36 rodadas e não devem
      // gerar leituras seriais repetidas no Auth.
      const elegiveis = ids
        .map((id) => porId.get(id))
        .filter((p) => p !== undefined && p.status === "cancelled" && (Boolean(p.user_id) || p.email.includes("@")));
      if (elegiveis.length > 0) {
        const { data: avisos, error: erroAvisos } = await supabase
          .from("avisos_ao_lojista")
          .select("chave")
          .eq("enviado", true)
          .in("chave", elegiveis.map(({ id }) => chaveDoEmailDoCanceladoPor72h(id)));
        if (erroAvisos) throw erroAvisos;
        const enviados = new Set((avisos ?? []).map(({ chave }) => chave));
        for (const p of elegiveis) {
          if (destinos.length >= LIMITE_POR_RODADA) break;
          if (enviados.has(chaveDoEmailDoCanceladoPor72h(p.id))) continue;
          if (p.user_id) {
            if (args.tempoRestante() < TETO_DO_EMAIL_MS) break;
            const email = await emailDaConta(p.user_id);
            if (email !== null) destinos.push({ ...p, email });
          } else {
            destinos.push(p);
          }
        }
      }
    }
    if (lidos.length < PAGINA_DO_HISTORICO) break;
  }
  return destinos.slice(0, LIMITE_POR_RODADA);
}

async function avisarACliente(args: {
  supabase;
  agoraMs: number;
  tempoRestante: () => number;
  deps: DepsDoAvisoDoVisitante;
  rotulo: string;
}): Promise<number> {
  const { supabase, rotulo } = args;
  if (args.tempoRestante() < TETO_DO_EMAIL_MS) return 0;
  const destinos = await buscarQuemAindaPrecisaDoEmail(args);
  if (destinos.length === 0) return 0;

  // Falha fechada ANTES de reservar: sem remetente, nada a fazer nesta rodada.
  const remetente = await (args.deps.resolverRemetente ?? resolverRemetenteReal)(supabase);
  if (remetente.origem === "nenhum") {
    console.warn(`${rotulo}: e-mail ao visitante cancelado: sem_remetente`);
    return 0;
  }
  const { data: config } = await supabase.from("store_config").select("store_name").limit(1).maybeSingle();
  const enviar = args.deps.enviarEmail ?? enviarEmailReal;

  // Uma CONTA recebe UM e-mail por rodada com TODOS os pedidos dela que venceram (o segundo pedido da mesma
  // conta não pode ser dado como enviado sem sair); o visitante, um por pedido, sem teto por dia.
  const envios: Destino[][] = [];
  const porConta = new Map<string, Destino[]>();
  for (const d of destinos) {
    if (!d.user_id) {
      envios.push([d]);
      continue;
    }
    const grupo = porConta.get(d.user_id);
    if (grupo) grupo.push(d);
    else {
      const novo = [d];
      porConta.set(d.user_id, novo);
      envios.push(novo);
    }
  }

  let tentados = 0;
  for (const grupo of envios) {
    if (args.tempoRestante() < TETO_DO_EMAIL_MS) break;
    // Uma reserva por pedido: 'em_envio' (outra rodada está enviando AGORA), 'enviado' ou erro: este pedido não entra.
    const reservados: Destino[] = [];
    for (const candidato of grupo) {
      const chave = chaveDoEmailDoCanceladoPor72h(candidato.id);
      let estado: string | null = null;
      try {
        const { data, error } = await supabase.rpc("reservar_aviso_ao_lojista", { p_chave: chave });
        if (error) throw error;
        estado = typeof data === "string" ? data : null;
      } catch {
        console.error(`${rotulo}: reserva do e-mail ao visitante falhou — fica para a próxima rodada`);
      }
      if (estado === "reservado") reservados.push(candidato);
    }
    if (reservados.length === 0) continue;
    const chaves = reservados.map(({ id }) => chaveDoEmailDoCanceladoPor72h(id));
    const titular = reservados[0];
    // CONTA: no máximo UM e-mail por conta por dia. A vaga do dia é a MESMA reserva, outra chave. Só
    // `estadoDoDia === "enviado"` prova que o e-mail do dia já saiu — aí as reservas dos pedidos são
    // CONFIRMADAS para não voltarem à fila. Em `"em_envio"` (outra rodada ainda em voo pode falhar) ou
    // `null` (erro na reserva), soltam-se as dos pedidos para a próxima rodada reavaliar depois do desfecho.
    const chaveDoDia = titular.user_id ? chaveDoEmailDoCanceladoPorContaNoDia(titular.user_id, args.agoraMs) : null;
    if (chaveDoDia !== null) {
      let estadoDoDia: string | null = null;
      try {
        const { data, error } = await supabase.rpc("reservar_aviso_ao_lojista", { p_chave: chaveDoDia });
        if (error) throw error;
        estadoDoDia = typeof data === "string" ? data : null;
      } catch {
        console.error(`${rotulo}: reserva do dia do e-mail da conta falhou — fica para a próxima rodada`);
      }
      if (estadoDoDia !== "reservado") {
        for (const chave of chaves) {
          if (estadoDoDia === "enviado") {
            let confirmou = false;
            for (let tentativa = 0; tentativa < TENTATIVAS_DE_CONFIRMAR && !confirmou; tentativa++) {
              confirmou = await chamarReserva(supabase, "confirmar_aviso_ao_lojista", chave);
            }
            if (!confirmou) {
              console.error(`${rotulo}: confirmar o e-mail ao visitante falhou ${TENTATIVAS_DE_CONFIRMAR} vezes`);
            }
          } else {
            await chamarReserva(supabase, "liberar_aviso_ao_lojista", chave);
          }
        }
        continue;
      }
    }
    tentados += reservados.length;
    const email = montarEmailDoCanceladoPor72h({
      ...titular,
      pedidos: reservados,
      nomeDaLoja: config?.store_name ?? "",
    });
    try {
      await enviar(
        { para: titular.email, assunto: email.assunto, html: email.html, texto: email.texto },
        remetente,
        { prazoFinalMs: performance.now() + ORCAMENTO_DO_ENVIO_MS },
      );
    } catch (erro) {
      // NO MÁXIMO UM e-mail (decisão da revisão, 30/11/2026). Este aviso não
      // tem prazo legal nem dinheiro em jogo, e a cliente pode olhar o pedido;
      // o que machuca é a mesma notícia chegando várias vezes. Liberar a reserva
      // depois de uma resposta AMBÍGUA (o SMTP pode ter aceitado e a resposta se
      // perdido) fazia a próxima rodada reenviar, a cada 10 min por 6 h: até ~36
      // e-mails iguais. Então só a falha CERTA libera; a ambígua conta como
      // enviada, aceitando o risco de a cliente ficar sem o e-mail.
      if (emailCertamenteNaoSaiu(erro)) {
        console.error(`${rotulo}: e-mail ao visitante cancelado ${numeroDoPedido(titular.id)} recusado — nova tentativa`);
        for (const chave of chaves) {
          if (!await chamarReserva(supabase, "liberar_aviso_ao_lojista", chave)) {
            console.error(`${rotulo}: liberar a reserva do e-mail falhou — ela expira sozinha em 2 minutos`);
          }
        }
        if (chaveDoDia !== null) await chamarReserva(supabase, "liberar_aviso_ao_lojista", chaveDoDia);
        continue;
      }
      console.error(
        `${rotulo}: e-mail ao visitante cancelado ${numeroDoPedido(titular.id)} sem resposta certa — conta como enviado`,
      );
    }
    // Confirmar é o que impede o reenvio: a reserva sem confirmação vence em 2
    // minutos e a próxima rodada mandaria de novo. Insiste antes de desistir.
    for (const chave of chaves) {
      let confirmou = false;
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_CONFIRMAR && !confirmou; tentativa++) {
        confirmou = await chamarReserva(supabase, "confirmar_aviso_ao_lojista", chave);
      }
      if (!confirmou) {
        console.error(`${rotulo}: confirmar o e-mail ao visitante falhou ${TENTATIVAS_DE_CONFIRMAR} vezes`);
      }
    }
    if (chaveDoDia !== null) {
      let confirmouDia = false;
      for (let tentativa = 0; tentativa < TENTATIVAS_DE_CONFIRMAR && !confirmouDia; tentativa++) {
        confirmouDia = await chamarReserva(supabase, "confirmar_aviso_ao_lojista", chaveDoDia);
      }
      if (!confirmouDia) {
        console.error(
          `${rotulo}: confirmar o e-mail do dia da conta falhou ${TENTATIVAS_DE_CONFIRMAR} vezes`,
        );
      }
    }
  }
  return tentados;
}

/**
 * As duas metades numa chamada só (o cron chama isto dentro de
 * `comTempoLimite`). Nunca lança. Devolve quantos avisos cada metade TENTOU.
 */
export async function avisarVisitantesQueVencem(args: {
  supabase: Supabase;
  agora: () => number;
  tempoRestante: () => number;
  enviarPushContado: EnviarPushContado;
  deps?: DepsDoAvisoDoVisitante;
  rotulo?: string;
}): Promise<{ lojista: number; cliente: number }> {
  const rotulo = args.rotulo ?? "aviso-visitante-vence";
  const resultado = { lojista: 0, cliente: 0 };
  try {
    resultado.lojista = await avisarALojista({ ...args, agoraMs: args.agora(), rotulo });
  } catch {
    console.error(`${rotulo}: não conseguiu ler os pedidos de visitante perto de vencer`);
  }
  try {
    resultado.cliente = await avisarACliente({ ...args, agoraMs: args.agora(), deps: args.deps ?? {}, rotulo });
  } catch {
    console.error(`${rotulo}: não conseguiu ler os pedidos de visitante cancelados pelas 72 h`);
  }
  return resultado;
}
