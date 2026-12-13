import { supabase } from "@/lib/supabase";

export const PAGINA_DE_DESISTENCIAS = 30;

export interface DesistenciaDoPainel {
  id: string;
  protocolo: string;
  recebida_em: string;
  numero_digitado: string | null;
  contato_tipo: "email" | "whatsapp";
  contato: string;
  motivo: string | null;
  pedido_id: string | null;
}

function lerItem(item: unknown): item is DesistenciaDoPainel {
  if (!item || typeof item !== "object") return false;
  const nullable = (v: unknown) => v === null || typeof v === "string";
  const i = item as Record<string, unknown>;
  return (
    typeof i.id === "string" &&
    typeof i.protocolo === "string" &&
    typeof i.recebida_em === "string" &&
    nullable(i.numero_digitado) &&
    (i.contato_tipo === "email" || i.contato_tipo === "whatsapp") &&
    typeof i.contato === "string" &&
    nullable(i.motivo) &&
    nullable(i.pedido_id)
  );
}

export async function lerDesistenciasDoPainel(pagina?: number) {
  const { data, error } = await supabase.rpc("admin_desistencias_listar", {
    p_ler_itens: pagina !== undefined,
    ...(pagina !== undefined ? { p_pagina: pagina } : {}),
  });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  const { total, itens } = data;
  if (
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Array.isArray(itens)
  ) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  const brutos: unknown[] = itens;
  if (!brutos.every(lerItem)) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  return { total, itens: brutos };
}

export async function contarDesistenciasDoPainel() {
  return (await lerDesistenciasDoPainel()).total;
}

// ---------------------------------------------------------------------------
// Conferidas (só leitura) e o aviso no pedido (20261714000000)
// ---------------------------------------------------------------------------

// Loja que ainda não recebeu a migration: PGRST202 (o PostgREST não acha a
// função) ou 42883 (o Postgres não a acha). Não é falha de leitura.
const FUNCAO_AUSENTE = new Set(["PGRST202", "42883"]);

export interface DesistenciaConferida extends DesistenciaDoPainel {
  conferida_em: string;
}

function lerConferida(item: unknown): item is DesistenciaConferida {
  return (
    lerItem(item) &&
    typeof (item as { conferida_em?: unknown }).conferida_em === "string"
  );
}

/** Sem `pagina`, só a contagem. `null`: esta loja ainda não tem a função. */
export async function lerDesistenciasConferidas(pagina?: number) {
  const { data, error } = await supabase.rpc("admin_desistencias_conferidas", {
    p_ler_itens: pagina !== undefined,
    ...(pagina !== undefined ? { p_pagina: pagina } : {}),
  });
  if (error && FUNCAO_AUSENTE.has(error.code)) return null;
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  const { total, itens } = data;
  if (
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total < 0 ||
    !Array.isArray(itens)
  ) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  const brutos: unknown[] = itens;
  if (!brutos.every(lerConferida)) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  return { total, itens: brutos };
}

export interface DesistenciaNoPedido {
  pedido_id: string;
  status: "a_conferir" | "conferida";
  protocolo: string;
  recebida_em: string;
}

function lerDoPedido(item: unknown): item is DesistenciaNoPedido {
  if (!item || typeof item !== "object") return false;
  const i = item as Record<string, unknown>;
  return (
    typeof i.pedido_id === "string" &&
    (i.status === "a_conferir" || i.status === "conferida") &&
    typeof i.protocolo === "string" &&
    typeof i.recebida_em === "string"
  );
}

/**
 * Quais destes pedidos (até 200) têm desistência localizada, pendente ou
 * conferida. `null`: esta loja ainda não tem a função. Falha de leitura LANÇA:
 * lista vazia só quando o banco respondeu que não há.
 */
export async function lerDesistenciasDosPedidos(pedidos: string[]) {
  const { data, error } = await supabase.rpc("admin_desistencias_dos_pedidos", {
    p_pedidos: pedidos,
  });
  if (error && FUNCAO_AUSENTE.has(error.code)) return null;
  const brutos: unknown = data;
  if (error || !Array.isArray(brutos) || !brutos.every(lerDoPedido)) {
    throw new Error("Não foi possível conferir as desistências.");
  }
  return brutos;
}

// O atalho de um pedido já conferido precisa abrir Devoluções nas conferidas.
// Mesmo desenho de `aviso-leva-a-devolucoes-solicitadas`: vale uma vez e
// expira, para um toque esquecido não trocar a lista de quem abriu pelo menu.
const VALIDADE_DO_ATALHO_MS = 30_000;
let atalhoDasConferidas: number | null = null;

export function pedirDesistenciasConferidas(agora: number = Date.now()): void {
  atalhoDasConferidas = agora;
}

/** Só espia (pode ser lida no render); quem gasta é o `consumir...`. */
export function espiarDesistenciasConferidas(
  agora: number = Date.now(),
): boolean {
  return (
    atalhoDasConferidas !== null &&
    agora - atalhoDasConferidas <= VALIDADE_DO_ATALHO_MS
  );
}

export function consumirDesistenciasConferidas(): void {
  atalhoDasConferidas = null;
}
