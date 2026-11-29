import { carimboLocalParaNomeDeArquivo, dataLocal } from "@/lib/data-local-csv";
import { rotuloDoPapel } from "@/lib/papel-da-conta";
import {
  PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  aguardarComPrazo,
  erroDeConsultaSemResposta,
} from "@/lib/prazo-da-requisicao";
import { sessaoAindaEhDoDono } from "@/lib/sessao-ainda-e-do-dono";
import { supabase } from "@/lib/supabase";
import type { Customer } from "@/utils/admin_cache";

const TAMANHO_DA_PAGINA = 200;
const COLUNAS = [
  "Nome",
  "E-mail",
  "Telefone",
  "Tipo de conta",
  "Cadastro",
  "Pedidos",
  "Total já comprado (R$)",
  "Último pedido",
];

interface OpcoesDaPlanilha {
  conta: string;
  sinal: AbortSignal;
  podeContinuar: () => boolean;
}

function linhasDosClientes(clientes: Customer[]) {
  return [
    COLUNAS,
    ...clientes.map((cliente) => [
      cliente.full_name ?? "",
      cliente.email ?? "",
      cliente.phone ?? "",
      rotuloDoPapel(cliente.role),
      dataLocal(cliente.created_at),
      Number(cliente.orders_count ?? 0),
      Number(cliente.total_spent ?? 0),
      cliente.last_order_date ? dataLocal(cliente.last_order_date) : "",
    ]),
  ];
}

export async function exportarClientesPlanilha({
  conta,
  sinal,
  podeContinuar,
}: OpcoesDaPlanilha): Promise<"xlsx" | "vazio"> {
  async function conferirSessao() {
    sinal.throwIfAborted();
    const sessaoValida = await aguardarComPrazo(
      sessaoAindaEhDoDono(conta),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      () => erroDeConsultaSemResposta("A sessão não respondeu."),
    );
    sinal.throwIfAborted();
    if (!sessaoValida || !podeContinuar()) throw new Error("A sessão mudou.");
  }

  const clientes: Customer[] = [];
  const ids = new Set<string>();
  let total: number | undefined;
  for (let pagina = 0; ; pagina++) {
    await conferirSessao();
    const { data, error } = await aguardarComPrazo(
      Promise.resolve(
        supabase
          .rpc("get_admin_customers_paged", {
            p_page: pagina,
            p_page_size: TAMANHO_DA_PAGINA,
            p_search: "",
            p_sort_field: "created_at",
            p_sort_direction: "asc",
          })
          .abortSignal(sinal),
      ),
      PRAZO_DA_CONSULTA_DO_PAINEL_MS,
      erroDeConsultaSemResposta,
    );
    if (error) throw error;
    const resposta = data as { data: Customer[]; total_count: number } | null;
    if (!Array.isArray(resposta?.data))
      throw new Error("Lista de clientes indisponível.");

    total ??= resposta.total_count;
    if (
      !Number.isSafeInteger(total) ||
      total < 0 ||
      total !== resposta.total_count ||
      resposta.data.length !==
        Math.min(TAMANHO_DA_PAGINA, total - clientes.length)
    )
      throw new Error("A lista mudou durante a leitura. Tente novamente.");

    for (const cliente of resposta.data) {
      if (!cliente?.id || ids.has(cliente.id))
        throw new Error("A lista mudou durante a leitura. Tente novamente.");
      if (
        (cliente.email !== null && typeof cliente.email !== "string") ||
        (cliente.phone !== null && typeof cliente.phone !== "string")
      )
        throw new Error("A consulta não retornou os campos de contato.");
      ids.add(cliente.id);
      clientes.push(cliente);
    }
    if (clientes.length === total) break;
  }

  if (clientes.length === 0) {
    await conferirSessao();
    return "vazio";
  }

  const { gerarXlsx } = await import("./planilha-xlsx");
  const blob = new Blob([gerarXlsx(linhasDosClientes(clientes), "Clientes")], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  await conferirSessao();
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = `clientes-${carimboLocalParaNomeDeArquivo(new Date())}.xlsx`;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return "xlsx";
}
