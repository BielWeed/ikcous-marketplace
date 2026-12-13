// @vitest-environment jsdom
// Regressão: duplo clique síncrono no mesmo frame ao salvar/limpar rastreio
// não pode disparar dois UPDATEs (que causavam falso erro "mudou em outro aparelho").
import type { Order } from "@/types";
import { avancarGeracaoDosCachesDeAdmin } from "@/utils/admin-cache-generation";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  trackingNoBanco: "CODIGO-ANTIGO" as string | null,
  atualizar: vi.fn(),
  salvarPersonalizado: null as
    | ((
        pedidoId: string,
        tracking: string | null,
      ) => Promise<{
        data: { id: string }[] | null;
        error: Error | null;
      }>)
    | null,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      update: (valores: { tracking_code: string | null }) => {
        h.atualizar(valores);
        let pedidoId = "";
        let esperado: string | null | undefined;
        let aceitaVazio = false;
        const cadeia = {
          eq: (coluna: string, valor: string) => {
            if (coluna === "id") pedidoId = valor;
            if (coluna === "tracking_code") esperado = valor;
            return cadeia;
          },
          or: (filtro: string) => {
            if (filtro.includes("tracking_code.is.null")) aceitaVazio = true;
            return cadeia;
          },
          select: async () => {
            if (h.salvarPersonalizado) {
              return h.salvarPersonalizado(pedidoId, valores.tracking_code);
            }
            const confere = aceitaVazio
              ? h.trackingNoBanco === null || h.trackingNoBanco === ""
              : h.trackingNoBanco === esperado;
            if (!confere) {
              return { data: [], error: null };
            }
            h.trackingNoBanco = valores.tracking_code;
            return { data: [{ id: pedidoId }], error: null };
          },
        };
        return cadeia;
      },
      select: () => {
        const cadeia = {
          eq: () => cadeia,
          neq: () => cadeia,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({
            data: { tracking_code: h.trackingNoBanco },
            error: null,
          }),
        };
        return cadeia;
      },
    }),
    functions: { invoke: vi.fn() },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/admin/orders/EtiquetaDoPedidoCard", () => ({
  EtiquetaDoPedidoCard: () => null,
}));
vi.mock("@/components/admin/orders/EstornoCard", () => ({
  EstornoCard: () => null,
}));
vi.mock("@/components/admin/orders/DevolucaoDoPedidoAdminCard", () => ({
  DevolucaoDoPedidoAdminCard: () => null,
}));

import { OrderDetail } from "@/components/admin/orders/OrderDetail";
import { toast } from "sonner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function pedido(id = "A", trackingCode = "CODIGO-ANTIGO"): Order {
  return {
    id,
    notes: `Nota de ${id}`,
    trackingCode,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status: "processing",
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    cancelledAfterShipping: false,
  };
}

function envioPendente() {
  let concluir!: (resposta: {
    data: { id: string }[] | null;
    error: Error | null;
  }) => void;
  const resposta = new Promise<{
    data: { id: string }[] | null;
    error: Error | null;
  }>((resolve) => {
    concluir = resolve;
  });
  return { resposta, concluir };
}

describe("pedido — duplo clique síncrono no rastreio", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const onStatusChange = vi.fn();

  beforeEach(() => {
    // Cada teste é uma sessão nova: o rascunho guardado não passa adiante.
    avancarGeracaoDosCachesDeAdmin();
    vi.clearAllMocks();
    h.trackingNoBanco = "CODIGO-ANTIGO";
    h.salvarPersonalizado = null;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  async function mostrar(order: Order) {
    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });
  }

  function botao(texto: string) {
    const encontrado = [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.textContent?.trim() === texto ||
        b.getAttribute("title") === texto ||
        b.getAttribute("aria-label") === texto,
    );
    if (!encontrado) throw new Error(`Botão ausente: ${texto}`);
    return encontrado;
  }

  function campo() {
    const encontrado =
      hospedeiro.querySelector<HTMLInputElement>("#tracking-input");
    if (!encontrado) throw new Error("Campo de rastreio ausente");
    return encontrado;
  }

  function digitar(texto: string) {
    const elemento = campo();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    if (!setter) throw new Error("Campo sem setter de valor");
    act(() => {
      setter.call(elemento, texto);
      elemento.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("duplo clique síncrono no mesmo act ao limpar rastreio existente dispara só 1 UPDATE sem falso aviso", async () => {
    await mostrar(pedido("A", "CODIGO-ANTIGO"));
    act(() => botao("Editar Código").click());
    digitar("");

    const salvarBtn = botao("Salvar");
    await act(async () => {
      salvarBtn.click();
      salvarBtn.click();
    });

    expect(h.atualizar).toHaveBeenCalledTimes(1);
    expect(h.atualizar).toHaveBeenCalledWith({ tracking_code: null });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Código de rastreio salvo!");
  });

  it("validação falha (link ou sem letra/dígito) não trava a ref para o salvamento seguinte", async () => {
    await mostrar(pedido("A", "CODIGO-ANTIGO"));
    act(() => botao("Editar Código").click());

    digitar("https://rastreio.exemplo.com/BR123");
    await act(async () => {
      botao("Salvar").click();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "Cole só o código de rastreio, não o link",
    );
    expect(h.atualizar).not.toHaveBeenCalled();

    digitar("---");
    await act(async () => {
      botao("Salvar").click();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "O código de rastreio precisa ter pelo menos uma letra ou número.",
    );
    expect(h.atualizar).not.toHaveBeenCalled();

    digitar("BR123456789BR");
    await act(async () => {
      botao("Salvar").click();
    });
    expect(h.atualizar).toHaveBeenCalledTimes(1);
    expect(h.atualizar).toHaveBeenCalledWith({
      tracking_code: "BR123456789BR",
    });
    expect(toast.success).toHaveBeenCalledWith("Código de rastreio salvo!");
  });

  it("A→B→A mantém o fluxo livre para novo envio e finally antigo não destrava o novo", async () => {
    const envioAntigo = envioPendente();
    const envioNovo = envioPendente();
    let chamada = 0;
    h.salvarPersonalizado = () => {
      chamada++;
      return chamada === 1 ? envioAntigo.resposta : envioNovo.resposta;
    };

    await mostrar(pedido("A", "CODIGO-A"));
    act(() => botao("Editar Código").click());
    digitar("RASTREIO-ANTIGO");
    await act(async () => {
      botao("Salvar").click();
    });
    expect(h.atualizar).toHaveBeenCalledTimes(1);

    await mostrar(pedido("B", "CODIGO-B"));
    await mostrar(pedido("A", "CODIGO-A"));
    // O código ainda não confirmado volta com o campo aberto.
    expect(campo().value).toBe("RASTREIO-ANTIGO");
    digitar("RASTREIO-NOVO");

    const salvarBtn = botao("Salvar");
    await act(async () => {
      salvarBtn.click();
      salvarBtn.click();
    });
    expect(h.atualizar).toHaveBeenCalledTimes(2);
    expect(campo().disabled).toBe(true);

    // Resposta do envio antigo não pode limpar o emVoo nem destravar o envio novo.
    await act(async () => {
      envioAntigo.concluir({ data: [{ id: "A" }], error: null });
    });
    expect(campo().disabled).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();

    // Falha no envio novo libera a ref no finally e permite tentar de novo.
    vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      envioNovo.concluir({ data: null, error: new Error("Falha de rede") });
    });
    expect(campo().disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(
      "Erro ao salvar código de rastreio.",
    );

    h.salvarPersonalizado = async (id, tracking) => {
      h.trackingNoBanco = tracking;
      return { data: [{ id }], error: null };
    };
    await act(async () => {
      botao("Salvar").click();
    });
    expect(h.atualizar).toHaveBeenCalledTimes(3);
    expect(toast.success).toHaveBeenCalledWith("Código de rastreio salvo!");
  });
});
