// A data da compra que a cliente vê é a do calendário da LOJA, não a do fuso do
// aparelho: uma compra de 12/11 às 22h30 de Brasília é 01h30 UTC de 13/11, e
// quem abre o app em UTC lia o dia seguinte. As opções do formato passam
// intactas (sem opções, o mesmo "dd/mm/aaaa" de `toLocaleDateString("pt-BR")`).
export const FUSO_DA_LOJA = "America/Sao_Paulo";

const FORMATADOR_ANO_DA_LOJA = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO_DA_LOJA,
  year: "numeric",
});

const FORMATADOR_DIA_DA_LOJA = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO_DA_LOJA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const FORMATADOR_MES_ANO_CURTO_DA_LOJA = new Intl.DateTimeFormat("pt-BR", {
  month: "short",
  year: "numeric",
  timeZone: FUSO_DA_LOJA,
});

const FORMATADOR_MES_ANO_LONGO_DA_LOJA = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: FUSO_DA_LOJA,
});

/** Ano de 4 dígitos ("2026") no calendário da loja (Brasília). */
export function anoNoFusoDaLoja(quando: Date = new Date()): string {
  return FORMATADOR_ANO_DA_LOJA.format(quando);
}

/** Dia civil ("YYYY-MM-DD") no calendário da loja (Brasília). */
export function diaNoFusoDaLoja(quando: Date = new Date()): string {
  let ano = "";
  let mes = "";
  let dia = "";
  for (const parte of FORMATADOR_DIA_DA_LOJA.formatToParts(quando)) {
    if (parte.type === "year") ano = parte.value;
    else if (parte.type === "month") mes = parte.value;
    else if (parte.type === "day") dia = parte.value;
  }
  return `${ano}-${mes}-${dia}`;
}

/**
 * Mês e ano de um instante no calendário da loja (Brasília):
 * - "curto": "out/2026" (selo "Cliente desde" no Perfil);
 * - "longo": "março de 2026" (selo "Membro desde" no Perfil público).
 * Entrada ausente ou ilegível devolve `null`.
 */
export function mesAnoNoFusoDaLoja(
  iso: string | null | undefined,
  formato: "curto" | "longo",
): string | null {
  if (typeof iso !== "string" || !iso) return null;
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return null;

  const formatador =
    formato === "curto"
      ? FORMATADOR_MES_ANO_CURTO_DA_LOJA
      : FORMATADOR_MES_ANO_LONGO_DA_LOJA;
  const partes = formatador.formatToParts(data);
  const mes = partes.find((parte) => parte.type === "month")?.value;
  const ano = partes.find((parte) => parte.type === "year")?.value;
  if (!mes || !ano) return null;

  if (formato === "curto") {
    return `${mes.replace(/\./g, "").toLowerCase()}/${ano}`;
  }
  return `${mes.toLowerCase()} de ${ano}`;
}

export function dataNoFusoDaLoja(
  quando: Date,
  opcoes?: Intl.DateTimeFormatOptions,
): string {
  return quando.toLocaleDateString("pt-BR", {
    ...opcoes,
    timeZone: FUSO_DA_LOJA,
  });
}

/** Exibe um instante no fuso da loja, sem inventar data quando a entrada é inválida. */
export function formatarDataHoraBrasilia(
  iso: string | null | undefined,
  formato: "completo" | "curto" = "completo",
): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";

  const dia = { day: "2-digit", month: "2-digit" } as const;
  const hora = { hour: "2-digit", minute: "2-digit" } as const;
  if (formato === "curto") {
    return `${dataNoFusoDaLoja(data, dia)} às ${data.toLocaleTimeString(
      "pt-BR",
      {
        ...hora,
        timeZone: FUSO_DA_LOJA,
      },
    )}`;
  }
  return data.toLocaleString("pt-BR", {
    ...dia,
    ...hora,
    year: "numeric",
    timeZone: FUSO_DA_LOJA,
  });
}
