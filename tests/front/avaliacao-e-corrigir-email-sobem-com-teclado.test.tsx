/* eslint-disable security/detect-non-literal-fs-filename -- Lê somente fontes locais fixas do repositório. */
// @vitest-environment jsdom
//
// Regressões de teclado no celular:
// 1. Folha de avaliação em OrderDetailsView: usa `useFolhaSobeComOTeclado`
//    para expor `--teclado-da-folha` e `--altura-da-folha` no envoltório e
//    rolar o campo focado à vista, com regras CSS restritas a < 1024px.
// 2. Diálogo "Corrigir meu e-mail" em PrivacidadeEMeusDados: idem, subindo
//    acima do teclado quando aberto no celular sem alterar o estado fechado
//    nem o computador.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Order } from "@/types";
import postcss from "postcss";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let estadoDoTeclado = { altura: 0, alturaVisivel: 0 };
vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => estadoDoTeclado,
}));

const pedidoEntregue: Order = {
  id: "pedido-avaliacao-teclado",
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Tênis feminino",
      price: 100,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "cash",
  status: "delivered",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  cancelledAfterShipping: false,
};

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({
    orders: [pedidoEntregue],
    fetchUserOrders: vi.fn().mockResolvedValue([pedidoEntregue]),
    updateOrderStatus: vi.fn(),
  }),
}));

vi.mock("@/hooks/useReviews", () => ({
  useReviews: () => ({ addReview: vi.fn().mockResolvedValue({ id: "r-1" }) }),
}));

const usuario = { id: "user-teclado-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuario, profile: { full_name: "Cliente Teste" } }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true, whatsappNumber: "34999999999" },
  }),
}));

vi.mock("@/hooks/usePedidosDePrivacidade", () => ({
  usePedidosDePrivacidade: () => ({
    carga: "pronta",
    pedidos: [],
    enviando: null,
    recarregar: vi.fn().mockResolvedValue(undefined),
    pedir: vi.fn().mockResolvedValue({ ok: true }),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Folha de avaliação e diálogo Corrigir meu e-mail — teclado no celular", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    estadoDoTeclado = { altura: 0, alturaVisivel: 0 };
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
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montarPedidoEAbrirAvaliacao() {
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId="pedido-avaliacao-teclado"
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    const estrela = hospedeiro.querySelector<HTMLButtonElement>(
      '[aria-label="Dar 4 estrelas para Tênis feminino"]',
    );
    expect(estrela).not.toBeNull();
    await act(async () => {
      estrela?.click();
    });
  }

  async function montarPrivacidadeEAbrirCorrigirEmail() {
    const { PrivacidadeEMeusDados } = await import(
      "@/components/account/PrivacidadeEMeusDados"
    );
    await act(async () => {
      raiz.render(
        <PrivacidadeEMeusDados
          userId="user-teclado-1"
          emailAtual="atual@exemplo.com"
        />,
      );
    });
    const botaoCorrigir = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Corrigir meu e-mail",
    );
    expect(botaoCorrigir).toBeDefined();
    await act(async () => {
      botaoCorrigir?.click();
    });
  }

  it("folha de avaliação: sem teclado não grava variáveis; com teclado publica --teclado-da-folha e --altura-da-folha e rola campo focado", async () => {
    await montarPedidoEAbrirAvaliacao();
    const envoltorio = document.body.querySelector<HTMLElement>(
      '[data-pedido-detalhe-envoltorio="avaliacao"]',
    );
    expect(envoltorio).not.toBeNull();
    expect(envoltorio?.style.getPropertyValue("--teclado-da-folha")).toBe("");
    expect(envoltorio?.style.bottom).toBe("");

    vi.useFakeTimers();
    estadoDoTeclado = { altura: 310, alturaVisivel: 500 };
    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId="pedido-avaliacao-teclado"
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });

    expect(envoltorio?.style.getPropertyValue("--teclado-da-folha")).toBe(
      "310px",
    );
    expect(envoltorio?.style.getPropertyValue("--altura-da-folha")).toBe(
      "calc(500px - 1rem)",
    );
    expect(envoltorio?.style.bottom).toBe("");

    const campoComentario = document.body.querySelector<HTMLTextAreaElement>(
      '[data-pedido-detalhe-dialogo="avaliacao"] textarea',
    );
    expect(campoComentario).not.toBeNull();
    const rolar = vi.fn();
    campoComentario!.scrollIntoView = rolar;
    await act(async () => {
      campoComentario?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vi.advanceTimersByTime(150);
    });
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("diálogo Corrigir meu e-mail: sobe com o teclado por variáveis e rola o campo de e-mail ao focar", async () => {
    await montarPrivacidadeEAbrirCorrigirEmail();
    const dialogo = document.body.querySelector<HTMLElement>(
      "[data-dialogo-corrigir-email]",
    );
    expect(dialogo).not.toBeNull();
    expect(dialogo?.getAttribute("data-teclado-aberto")).toBeNull();
    expect(dialogo?.style.getPropertyValue("--teclado-da-folha")).toBe("");

    vi.useFakeTimers();
    estadoDoTeclado = { altura: 290, alturaVisivel: 480 };
    const { PrivacidadeEMeusDados } = await import(
      "@/components/account/PrivacidadeEMeusDados"
    );
    await act(async () => {
      raiz.render(
        <PrivacidadeEMeusDados
          userId="user-teclado-1"
          emailAtual="atual@exemplo.com"
        />,
      );
    });

    const dialogoAtualizado = document.body.querySelector<HTMLElement>(
      "[data-dialogo-corrigir-email]",
    );
    expect(dialogoAtualizado?.getAttribute("data-teclado-aberto")).toBe("true");
    expect(
      dialogoAtualizado?.style.getPropertyValue("--teclado-da-folha"),
    ).toBe("290px");
    expect(dialogoAtualizado?.style.getPropertyValue("--altura-da-folha")).toBe(
      "calc(480px - 1rem)",
    );

    const campoEmail = document.getElementById(
      "privacidade-email-novo",
    ) as HTMLInputElement | null;
    expect(campoEmail).not.toBeNull();
    const rolar = vi.fn();
    campoEmail!.scrollIntoView = rolar;
    await act(async () => {
      campoEmail?.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      vi.advanceTimersByTime(150);
    });
    expect(rolar).toHaveBeenCalledWith({ block: "nearest" });
  });

  it("src/index.css aplica as regras de teclado da avaliação e de corrigir e-mail apenas abaixo de 1024px", () => {
    const arvore = postcss.parse(
      readFileSync(resolve(process.cwd(), "src/index.css"), "utf8"),
    );
    let bottomAvaliacao = "";
    let maxHeightAvaliacao = "";
    let bottomEmail = "";
    let maxHeightEmail = "";

    arvore.walkAtRules("media", (media) => {
      if (media.params !== "(max-width: 1023.98px)") return;
      media.walkRules((regra) => {
        if (regra.selector === '[data-pedido-detalhe-envoltorio="avaliacao"]') {
          regra.walkDecls("bottom", (d) => {
            bottomAvaliacao = d.value;
          });
        }
        if (
          regra.selector.includes(
            '[data-pedido-detalhe-dialogo="avaliacao"]',
          )
        ) {
          regra.walkDecls("max-height", (d) => {
            maxHeightAvaliacao = d.value;
          });
        }
        if (
          regra.selector ===
          '[data-dialogo-corrigir-email][data-teclado-aberto="true"]'
        ) {
          regra.walkDecls("bottom", (d) => {
            bottomEmail = d.value;
          });
          regra.walkDecls("max-height", (d) => {
            maxHeightEmail = d.value;
          });
        }
      });
    });

    expect(bottomAvaliacao).toContain("var(--teclado-da-folha, 0px)");
    expect(maxHeightAvaliacao).toContain("var(--altura-da-folha, 100dvh)");
    expect(bottomEmail).toContain("var(--teclado-da-folha, 0px)");
    expect(maxHeightEmail).toContain("var(--altura-da-folha, 85dvh)");
  });
});
