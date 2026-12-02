// @vitest-environment jsdom
//
// Caça de 02/12/2026 (L4-25): a cliente corrige o endereço no Perfil depois de
// pagar e acha que a correção vale para o pedido que já fez. O pedido guarda a
// CÓPIA do endereço da compra (de propósito), então o formulário de EDIÇÃO diz
// isso numa linha fixa. Endereço novo não tem pedido nenhum para confundir:
// nada de linha ali.
//
// Caça de 02/12/2026 (endereço, achado 1): "continuam com o endereço" era falso
// para pedido aberto ANTIGO (criado antes da cópia do endereço existir), que
// passa a usar o endereço novo. A frase agora vale nos dois casos e manda a
// cliente falar com a loja para mudar a entrega de pedido em andamento.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FRASE =
  "Pedidos que você já fez guardam o endereço da compra. Para mudar a entrega de um pedido em andamento, fale com a loja.";

const { lista } = vi.hoisted(() => ({ lista: { itens: [] as unknown[] } }));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1", user_metadata: {} },
    profile: { full_name: "Mariana Lopes" },
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: lista.itens,
    loading: false,
    fetchAddresses: vi.fn(),
    addAddress: vi.fn(),
    updateAddress: vi.fn(),
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja de Teste", shippingCoverage: "local" },
    isLoaded: true,
  }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function esvaziar() {
  await act(async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  });
}

const salvo = {
  id: "end-1",
  user_id: "u1",
  name: "Casa",
  recipient_name: "Mariana Lopes",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "10",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  is_default: false,
};

describe("editar endereço: pedido já feito continua com o endereço da compra", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    lista.itens = [salvo];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: async () => ({}) }),
      ),
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function abrirATela(addressId?: string) {
    const { AddressFormView } = await import(
      "@/views/customer/AddressFormView"
    );
    await act(async () => {
      raiz.render(<AddressFormView addressId={addressId} onBack={vi.fn()} />);
    });
    await esvaziar();
  }

  async function abrirOFormulario(initialData?: typeof salvo) {
    const { AddressForm } = await import("@/components/ui/custom/AddressForm");
    await act(async () => {
      raiz.render(
        <AddressForm
          initialData={initialData as never}
          onSubmit={vi.fn()}
          onCancel={vi.fn()}
        />,
      );
    });
    await esvaziar();
  }

  it("na tela Editar endereço, a frase fixa aparece uma vez", async () => {
    await abrirATela("end-1");
    expect(hospedeiro.textContent).toContain("Editar endereço");
    const quantas = (hospedeiro.textContent ?? "").split(FRASE).length - 1;
    expect(quantas).toBe(1);
  });

  it("na tela de endereço NOVO, a frase não aparece", async () => {
    await abrirATela();
    expect(hospedeiro.textContent).toContain("Novo endereço");
    expect(hospedeiro.textContent).not.toContain(FRASE);
  });

  it("o formulário em edição (também o do checkout) traz a frase", async () => {
    await abrirOFormulario(salvo);
    expect(hospedeiro.textContent).toContain(FRASE);
  });

  it("o formulário sem endereço salvo (cadastro) não traz a frase", async () => {
    await abrirOFormulario();
    expect(hospedeiro.textContent).not.toContain(FRASE);
  });
});
