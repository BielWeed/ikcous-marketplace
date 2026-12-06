import { branding } from "@/config/branding";
import { useDocumentMeta } from "@/hooks/useDocumentMeta";
import { CartView } from "@/views/customer/CartView";
// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const config: { storeName?: string } = {};
const fetchUserOrders = vi.fn(async () => []);
const usuario = { id: "cliente-ficticio" };
vi.mock("@/contexts/StoreContext", () => ({ useStore: () => ({ config }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: usuario }) }));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ getFreeShippingEligibleProducts: () => [] }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({ addresses: [], fetchAddresses: vi.fn() }),
}));
vi.mock("@/hooks/useCart", () => ({
  useCart: () => ({ cart: [], cartTotal: 0, shippingFee: 0 }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ orders: [], fetchUserOrders }),
}));
vi.mock("@/hooks/useDeferredRender", () => ({ useDeferredRender: () => true }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/components/ui/custom/OrderSearch", () => ({
  OrderSearch: () => null,
}));
vi.mock("@/components/ui/custom/EmptyCart", () => ({ EmptyCart: () => null }));

// @ts-expect-error flag interna do React — padrão da casa.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Mesmo helper da Home, mantido montado sob a aba, como no App.
function VitrineMontada() {
  useDocumentMeta({ title: "Loja Fictícia | Cidade" });
  return null;
}

let raiz: Root;
let host: HTMLDivElement;
beforeEach(() => {
  config.storeName = "  Loja Fictícia  ";
  vi.stubGlobal("localStorage", window.localStorage);
  vi.stubGlobal("sessionStorage", window.sessionStorage);
  host = document.createElement("div");
  document.body.append(host);
  raiz = createRoot(host);
});
afterEach(() => {
  act(() => raiz.unmount());
  host.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function mostrar(initialTab: "cart" | "orders", isActive = true) {
  await act(async () =>
    raiz.render(
      <>
        <VitrineMontada />
        <CartView
          initialTab={initialTab}
          isActive={isActive}
          onNavigate={() => {}}
        />
      </>,
    ),
  );
}

it.each(["cart", "orders"] as const)(
  "nomeia %s e restaura a vitrine sem desmontar",
  async (aba) => {
    await mostrar(aba, false);
    expect(document.title).toBe("Loja Fictícia | Cidade");
    await mostrar(aba);
    expect(document.title).toBe(
      `${aba === "cart" ? "Carrinho" : "Meus pedidos"} — Loja Fictícia`,
    );
    await mostrar(aba, false);
    expect(document.title).toBe("Loja Fictícia | Cidade");
    await mostrar(aba);
    expect(document.title).toBe(
      `${aba === "cart" ? "Carrinho" : "Meus pedidos"} — Loja Fictícia`,
    );
  },
);

it("acompanha a troca interna entre Carrinho e Meus pedidos e a rota", async () => {
  await mostrar("cart");
  const pedidos =
    host.querySelector<HTMLButtonElement>('[role="tab"][id*="orders"]') ??
    Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (b) => b.textContent?.includes("Meus Pedidos"),
    );
  expect(pedidos).toBeDefined();
  await act(async () => pedidos?.click());
  expect(document.title).toBe("Meus pedidos — Loja Fictícia");
  await mostrar("orders");
  await mostrar("cart");
  expect(document.title).toBe("Carrinho — Loja Fictícia");
});

function definirLargura(largura: number) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(min-width: 1024px)" && largura >= 1024,
  }));
}

it("em 1024 px, Pedidos não monta o seletor e tem o próprio título acessível", async () => {
  definirLargura(1024);
  await mostrar("orders");
  const titulo = host.querySelector("h1")!;
  const painel = host.querySelector("#painel-orders")!;
  expect(titulo.textContent).toBe("Meus pedidos");
  expect(host.querySelector('[role="tablist"]')).toBeNull();
  expect(host.querySelector("#tab-cart")).toBeNull();
  expect(host.querySelector("#painel-cart")).toBeNull();
  expect(painel.getAttribute("role")).toBe("region");
  expect(painel.getAttribute("aria-labelledby")).toBe(titulo.id);
});

it("até 1023 px, o seletor continua alternando Carrinho e Pedidos", async () => {
  definirLargura(1023);
  await mostrar("orders");
  const painel = host.querySelector("#painel-orders")!;
  expect(painel.getAttribute("role")).toBe("tabpanel");
  expect(painel.getAttribute("aria-labelledby")).toBe("tab-orders");
  expect(host.querySelector("#tab-orders")?.getAttribute("aria-selected")).toBe(
    "true",
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>("#tab-cart")!.click(),
  );
  expect(host.querySelector("#tab-cart")?.getAttribute("aria-selected")).toBe(
    "true",
  );
  expect(document.title).toBe("Carrinho — Loja Fictícia");
});

it("em 1023 px, o painel do Carrinho continua ligado à aba", async () => {
  definirLargura(1023);
  await mostrar("cart");
  const painel = host.querySelector("#painel-cart")!;
  expect(painel.getAttribute("role")).toBe("tabpanel");
  expect(painel.getAttribute("aria-labelledby")).toBe("tab-cart");
  expect(host.querySelector("#tab-cart")?.getAttribute("aria-selected")).toBe(
    "true",
  );
});

it.each([1024, 1440])(
  "em %i px, Carrinho não monta o seletor e usa o próprio título",
  async (largura) => {
    definirLargura(largura);
    await mostrar("cart");
    const titulo = host.querySelector("h1")!;
    const painel = host.querySelector("#painel-cart")!;
    expect(titulo.textContent).toBe("Carrinho");
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(host.querySelector("#tab-cart, #tab-orders")).toBeNull();
    expect(painel.getAttribute("role")).toBe("region");
    expect(painel.getAttribute("aria-labelledby")).toBe(titulo.id);
  },
);

it.each([undefined, "", "   ", "​"])(
  "usa a identidade da loja quando o nome é %s",
  async (nome) => {
    config.storeName = nome;
    await mostrar("orders");
    expect(document.title).toBe(`Meus pedidos — ${branding.appName}`);
  },
);
