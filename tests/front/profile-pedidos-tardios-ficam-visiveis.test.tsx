// @vitest-environment jsdom
//
// Bug real encontrado ao vivo após o login: `ProfileView` monta o container
// `<motion.div variants={containerVariants} initial="hidden" animate="visible">`
// antes de `fetchUserOrders` resolver (`orders: []`). Quando os pedidos (ou o
// aviso de erro) chegam num re-render posterior, uma `<motion.section>`
// condicional que só recebe `variants={itemVariants}` (sem `initial`/`animate`
// próprios) herda `hidden` (`opacity: 0`) do contexto do pai e fica presa
// invisível ocupando toda a altura da seção (buraco branco) sob `StrictMode`
// (como em `src/main.tsx`).
//
// Este teste usa o `framer-motion` REAL (sem mockar `motion.section` nem
// `opacity`) para provar que as seções condicionais animam até `opacity: 1`
// quando montam depois que a animação inicial do container pai já concluiu.
import type { Order } from "@/types";
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pedidosAtuais: Order[] = [];
let erroDePedidos: string | null = null;

vi.mock("@/hooks/useAuth", () => {
  const usuario = {
    id: "user-1",
    email: "cliente@exemplo.test",
    user_metadata: {},
  };
  const perfil = {
    full_name: "Cliente Teste",
    avatar_url: null,
    cover_url: null,
    whatsapp: "34988887777",
  };
  return {
    useAuth: () => ({
      user: usuario,
      profile: perfil,
      fetchProfile: async () => true,
      logout: vi.fn(),
      isAdmin: false,
      loading: false,
      updateProfile: async () => true,
    }),
  };
});

vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: async () => {},
    deleteAddress: async () => true,
    loading: false,
    erroAoCarregar: false,
  }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: pedidosAtuais,
    ordersLoadError: erroDePedidos,
    fetchUserOrders: async () => pedidosAtuais,
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      businessHours: "Seg-Sex: 8h às 19h",
      whatsappNumber: "34999999999",
    },
  }),
}));

vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => <div data-testid="address-list-stub" />,
}));

vi.mock("@/components/ui/custom/OrderTimeline", () => ({
  OrderTimeline: () => <div data-testid="order-timeline-stub" />,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function criarPedidoEmAndamento(): Order {
  return {
    id: "pedido-tardio-0001",
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [
      {
        productId: "prod-1",
        name: "Camiseta Teste",
        price: 89.9,
        quantity: 1,
        image: "",
      },
    ],
    subtotal: 89.9,
    shipping: 0,
    discount: 0,
    total: 89.9,
    paymentMethod: "online",
    status: "pending",
    paymentStatus: "pago",
    createdAt: "2026-10-04T15:00:00Z",
    updatedAt: "2026-10-04T15:00:00Z",
    cancelledAfterShipping: false,
  };
}

function opacidadeDaSecao(secao: HTMLElement): number {
  const bruto = secao.style.opacity;
  return bruto === "" ? 1 : Number.parseFloat(bruto);
}

async function esperarOpacidadeVisivel(
  secao: HTMLElement,
  limiteMs = 1500,
): Promise<number> {
  const fim = Date.now() + limiteMs;
  while (opacidadeDaSecao(secao) < 0.99 && Date.now() < fim) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  return opacidadeDaSecao(secao);
}

describe("ProfileView — seções condicionais tardias ficam visíveis (opacity: 1)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    pedidosAtuais = [];
    erroDePedidos = null;
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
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

  async function renderizar(comStrictMode: boolean) {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    const arvore = <ProfileView onNavigate={() => {}} isActive />;
    await act(async () => {
      raiz.render(comStrictMode ? <StrictMode>{arvore}</StrictMode> : arvore);
    });
  }

  function secaoPorTitulo(tituloTexto: string): HTMLElement {
    const titulo = [...hospedeiro.querySelectorAll("h2")].find(
      (h) => h.textContent?.trim() === tituloTexto,
    );
    expect(titulo).toBeDefined();
    const secao = titulo!.closest("section");
    expect(secao).not.toBeNull();
    return secao!;
  }

  it.each([
    ["montagem padrão", false],
    ["StrictMode (igual ao main.tsx)", true],
  ])(
    "%s: Pedidos em andamento que chegam após a animação do container pai ficam visíveis",
    async (_rotulo, comStrictMode) => {
      await renderizar(comStrictMode);
      // Garante que a animação inicial do container pai já terminou antes de
      // os pedidos chegarem (como ocorre após `fetchUserOrders` no login).
      const meusDados = secaoPorTitulo("Meus dados");
      expect(await esperarOpacidadeVisivel(meusDados)).toBeGreaterThanOrEqual(
        0.99,
      );
      expect(hospedeiro.textContent).not.toContain("Pedidos em andamento");

      pedidosAtuais = [criarPedidoEmAndamento()];
      await renderizar(comStrictMode);

      const secaoPedidos = secaoPorTitulo("Pedidos em andamento");
      expect(
        await esperarOpacidadeVisivel(secaoPedidos),
      ).toBeGreaterThanOrEqual(0.99);
      expect(secaoPedidos.textContent).toContain("Camiseta Teste");
    },
  );

  it.each([
    ["montagem padrão", false],
    ["StrictMode (igual ao main.tsx)", true],
  ])(
    "%s: seção de erro de pedidos que chega após a animação do container pai fica visível",
    async (_rotulo, comStrictMode) => {
      await renderizar(comStrictMode);
      const meusDados = secaoPorTitulo("Meus dados");
      expect(await esperarOpacidadeVisivel(meusDados)).toBeGreaterThanOrEqual(
        0.99,
      );
      expect(hospedeiro.textContent).not.toContain(
        "Não conseguimos carregar seus pedidos agora.",
      );

      erroDePedidos = "Falha na consulta";
      await renderizar(comStrictMode);

      const aviso = [...hospedeiro.querySelectorAll('p[role="status"]')].find(
        (p) =>
          p.textContent?.includes(
            "Não conseguimos carregar seus pedidos agora.",
          ),
      );
      expect(aviso).toBeDefined();
      const secaoErro = aviso!.closest("section");
      expect(secaoErro).not.toBeNull();
      expect(await esperarOpacidadeVisivel(secaoErro!)).toBeGreaterThanOrEqual(
        0.99,
      );
    },
  );

  it("StrictMode: Pedidos em andamento já presentes no mount inicial (cache) também ficam visíveis", async () => {
    pedidosAtuais = [criarPedidoEmAndamento()];
    await renderizar(true);

    const secaoPedidos = secaoPorTitulo("Pedidos em andamento");
    expect(await esperarOpacidadeVisivel(secaoPedidos)).toBeGreaterThanOrEqual(
      0.99,
    );
  });
});
