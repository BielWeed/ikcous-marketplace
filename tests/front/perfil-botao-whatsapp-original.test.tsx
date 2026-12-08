// @vitest-environment jsdom
//
// No cartão de pedidos do Perfil, o atalho discreto usa só o glifo ORIGINAL
// do WhatsApp e tem nome acessível, alvo de toque e foco. Continua abrindo
// o mesmo link (mesmo número, mensagem e isolamento da aba nova).
//
// RENDER DE VERDADE da tela; só os hooks de dados e a lista de endereços são
// dublês (mesmo molde de perfil-pedidos-em-andamento-falam-a-verdade).
import type { Order } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import { numeroDoPedido } from "@/lib/numero-do-pedido";

const config: { whatsappNumber: string | null } = {
  whatsappNumber: "34999999999",
};
let pedidosAtuais: Order[] = [];

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "cliente@ikcous.com", user_metadata: {} },
    profile: { full_name: "Cliente", avatar_url: null, cover_url: null },
    logout: vi.fn(),
    isAdmin: false,
    loading: false,
    updateProfile: async () => true,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    deleteAddress: async () => true,
    loading: false,
  }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: pedidosAtuais,
    fetchUserOrders: async () => pedidosAtuais,
  }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "IKCOUS - imports", ...config },
  }),
}));
vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => <div data-testid="address-list-stub" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ObserverStub);
vi.stubGlobal("IntersectionObserver", ObserverStub);

const pedido: Order = {
  id: "pedido-do-perfil-0001",
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    { productId: "p1", name: "Blusa", price: 100, quantity: 1, image: "" },
  ],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "cash",
  status: "processing",
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
};

const CAMINHO_OFICIAL = (() => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const r = createRoot(host);
  act(() => {
    r.render(<IconeWhatsapp />);
  });
  const d = host.querySelector("path")?.getAttribute("d") ?? "";
  act(() => {
    r.unmount();
  });
  host.remove();
  return d;
})();

describe("Perfil — o botão de WhatsApp do pedido é o original do WhatsApp", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let abrir: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    config.whatsappNumber = "34999999999";
    pedidosAtuais = [pedido];
    abrir = vi.fn();
    vi.stubGlobal("open", abrir);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  async function renderizar() {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz.render(<ProfileView onNavigate={() => {}} />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function botaoWhatsapp(): HTMLButtonElement | null {
    return hospedeiro.querySelector(
      'button[aria-label^="Falar pelo WhatsApp sobre o pedido #"]',
    );
  }

  it("mostra só o glifo oficial, imediatamente antes de Ver detalhes", async () => {
    expect(CAMINHO_OFICIAL.length).toBeGreaterThan(100);
    await renderizar();
    const botao = botaoWhatsapp();
    expect(botao).not.toBeNull();
    expect(botao?.textContent?.trim()).toBe("");
    expect(botao?.nextElementSibling?.textContent?.trim()).toBe("Ver detalhes");
    const caminhos = [...(botao?.querySelectorAll("svg path") ?? [])].map((p) =>
      p.getAttribute("d"),
    );
    expect(caminhos).toEqual([CAMINHO_OFICIAL]);
    expect(botao?.classList.contains("size-11")).toBe(true);
    expect(botao?.classList.contains("focus-visible:ring-2")).toBe(true);
  });

  it("o nome acessível do botão cita o pedido e o WhatsApp", async () => {
    await renderizar();
    const nome = botaoWhatsapp()?.getAttribute("aria-label") ?? "";
    expect(nome).toContain("WhatsApp");
    expect(nome).toContain("#");
  });

  it("clicar abre o MESMO link: DDI 55, mensagem do pedido, aba isolada", async () => {
    await renderizar();
    await act(async () => {
      botaoWhatsapp()?.click();
    });
    expect(abrir).toHaveBeenCalledTimes(1);
    const [url, alvo, recursos] = abrir.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(url.startsWith("https://wa.me/5534999999999?text=")).toBe(true);
    // O texto TEM de levar o número do pedido deste cartão (6 últimos
    // caracteres do id, em maiúsculas). Antes o padrão /#.+\./ aceitava
    // qualquer id: trocar order.id por 'x' não derrubava o teste.
    expect(numeroDoPedido(pedido.id)).toBe("L-0001");
    expect(decodeURIComponent(url.split("?text=")[1] ?? "")).toBe(
      `Olá! Tenho uma dúvida sobre meu pedido #${numeroDoPedido(pedido.id)}.`,
    );
    expect(alvo).toBe("_blank");
    expect(recursos).toBe("noopener,noreferrer");
  });

  // O `#` do número do pedido vai escapado (%23): solto, o WhatsApp lê o resto
  // como âncora e corta a mensagem. O teste acima decodifica a URL e não vê isso.
  it("o endereço é CRU: o # do pedido sai %23, sem espaço nem # soltos", async () => {
    await renderizar();
    await act(async () => {
      botaoWhatsapp()?.click();
    });
    const [url] = abrir.mock.calls[0] as [string];
    expect(url).toContain(`%23${numeroDoPedido(pedido.id)}`);
    expect(url).not.toContain("#");
    expect(url).not.toMatch(/\s/);
    expect(url.split("?")).toHaveLength(2);
  });

  it("loja sem WhatsApp cadastrado: o botão continua sumindo", async () => {
    config.whatsappNumber = null;
    await renderizar();
    expect(botaoWhatsapp()).toBeNull();
  });
});
