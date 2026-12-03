// @vitest-environment jsdom
//
// Trem 15 — Lote 1 (`AddressFormView.tsx`):
//   No estado de erro ao abrir edição (`addressId && !editingAddress && buscou &&
//   erroAoCarregar`), oferece botão "Tentar de novo" chamando `fetchAddresses()`
//   com guarda contra duplo clique síncrono e contra retentativa concorrente,
//   sem aparecer quando o endereço realmente não existe mais.
import type { Address } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  addresses: [] as Address[],
  loading: false,
  erroAoCarregar: false,
  fetchAddresses: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1", user_metadata: {} },
    profile: { full_name: "Cliente Teste" },
  }),
}));

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: estado.addresses,
    loading: estado.loading,
    erroAoCarregar: estado.erroAoCarregar,
    fetchAddresses: estado.fetchAddresses,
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

const enderecoRecuperado: Address = {
  id: "end-1",
  user_id: "u1",
  name: "Casa",
  cep: "38500-000",
  street: "Rua Tiradentes",
  number: "123",
  complement: "",
  neighborhood: "Centro",
  city: "Monte Carmelo",
  state: "MG",
  reference: "",
  recipient_name: "Cliente Teste",
  is_default: true,
};

describe("AddressFormView — botão 'Tentar de novo' no erro de carregamento", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onBack = vi.fn();

  beforeEach(() => {
    estado.addresses = [];
    estado.loading = false;
    estado.erroAoCarregar = false;
    estado.fetchAddresses.mockReset();
    estado.fetchAddresses.mockResolvedValue(undefined);
    onBack.mockClear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montar() {
    const { AddressFormView } = await import(
      "@/views/customer/AddressFormView"
    );
    await act(async () => {
      raiz.render(<AddressFormView addressId="end-1" onBack={onBack} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const botao = (texto: string) =>
    [...hospedeiro.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.trim().includes(texto),
    );

  it("em erro de carregamento mostra 'Tentar de novo' e 'Voltar'; duplo clique síncrono chama fetchAddresses só 1 vez e abre o formulário quando recupera", async () => {
    estado.erroAoCarregar = true;
    await montar();
    estado.fetchAddresses.mockClear();

    expect(hospedeiro.textContent).toContain(
      "Não conseguimos carregar este endereço.",
    );
    const btnTentar = botao("Tentar de novo");
    expect(btnTentar).toBeDefined();
    expect(botao("Voltar")).toBeDefined();

    let resolver!: () => void;
    estado.fetchAddresses.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolver = resolve;
        }),
    );

    await act(async () => {
      btnTentar!.click();
      btnTentar!.click();
    });

    expect(estado.fetchAddresses).toHaveBeenCalledTimes(1);
    const btnDurante = botao("Tentando") ?? botao("Tentar de novo");
    expect(btnDurante?.disabled).toBe(true);
    expect(btnDurante?.getAttribute("aria-busy")).toBe("true");

    estado.addresses = [enderecoRecuperado];
    estado.erroAoCarregar = false;
    await act(async () => {
      resolver();
    });
    await montar();

    expect(hospedeiro.textContent).toContain("Editar endereço");
    expect(hospedeiro.querySelector("form")).not.toBeNull();
  });

  it("rejeição em fetchAddresses libera a guarda no finally e permite nova tentativa", async () => {
    estado.erroAoCarregar = true;
    await montar();
    estado.fetchAddresses.mockClear();

    let rejeitar!: (err: Error) => void;
    estado.fetchAddresses.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejeitar = reject;
        }),
    );

    const ouvintes = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const rejeicoes: unknown[] = [];
    const capturar = (motivo: unknown) => {
      rejeicoes.push(motivo);
    };
    process.on("unhandledRejection", capturar);
    try {
      await act(async () => {
        botao("Tentar de novo")!.click();
        botao("Tentar de novo")?.click();
      });
      expect(estado.fetchAddresses).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejeitar(new Error("sem conexao"));
      });
      await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.off("unhandledRejection", capturar);
      for (const ouvinte of ouvintes) {
        process.on("unhandledRejection", ouvinte);
      }
    }

    expect(rejeicoes).toHaveLength(1);
    const btnDepois = botao("Tentar de novo")!;
    expect(btnDepois.disabled).toBe(false);

    estado.fetchAddresses.mockResolvedValueOnce(undefined);
    await act(async () => {
      btnDepois.click();
    });
    expect(estado.fetchAddresses).toHaveBeenCalledTimes(2);
  });

  it("quando loading já é true no useAddresses, o botão nasce desabilitado e não dispara outra busca", async () => {
    estado.erroAoCarregar = true;
    estado.loading = true;
    await montar();
    estado.fetchAddresses.mockClear();

    const btn = botao("Tentando") ?? botao("Tentar de novo");
    expect(btn).toBeDefined();
    expect(btn?.disabled).toBe(true);
    await act(async () => {
      btn?.click();
    });
    expect(estado.fetchAddresses).not.toHaveBeenCalled();
  });

  it("controle negativo: endereço inexistente (erroAoCarregar=false) não mostra 'Tentar de novo'", async () => {
    estado.erroAoCarregar = false;
    await montar();

    expect(hospedeiro.textContent).toContain("Este endereço não existe mais.");
    expect(botao("Tentar de novo")).toBeUndefined();
    expect(botao("Voltar")).toBeDefined();
  });
});
