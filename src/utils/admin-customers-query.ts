import type { Customer } from "./admin_cache";

export const CONSULTA_INICIAL_DE_CLIENTES = {
  p_search: "",
  p_sort_field: "total_spent",
  p_sort_direction: "desc",
  p_page: 0,
  p_page_size: 12,
} as const;

export function chaveDaConsultaDeClientes(
  busca: string,
  campo: keyof Customer,
  direcao: "asc" | "desc",
  pagina: number,
) {
  return JSON.stringify([
    busca,
    campo,
    direcao,
    pagina,
    CONSULTA_INICIAL_DE_CLIENTES.p_page_size,
  ]);
}

export const CHAVE_INICIAL_DE_CLIENTES = chaveDaConsultaDeClientes(
  CONSULTA_INICIAL_DE_CLIENTES.p_search,
  CONSULTA_INICIAL_DE_CLIENTES.p_sort_field,
  CONSULTA_INICIAL_DE_CLIENTES.p_sort_direction,
  CONSULTA_INICIAL_DE_CLIENTES.p_page,
);
