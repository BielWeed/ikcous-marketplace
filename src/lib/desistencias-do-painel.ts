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
