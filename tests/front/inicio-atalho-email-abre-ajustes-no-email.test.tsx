// @vitest-environment jsdom
import { LojaProntaEEstoqueBaixo } from "@/components/admin/dashboard/LojaProntaEEstoqueBaixo";
import { AdminArea } from "@/components/layouts/AdminArea";
import { pendentesRecomendados } from "@/lib/passos-recomendados";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { type Mock, afterEach, beforeEach, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ desktop: true }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { formasPagamentoEntrega: ["pix", "card", "cash"] },
    isLoaded: true,
    updateConfig: vi.fn(),
    refresh: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => "",
}));
vi.mock("@/lib/flags", () => ({ pagamentoOnlineLigado: () => false }));
vi.mock("@/lib/config-do-cartao", () => ({
  PARCELAS_MAX_TETO: 12,
  buscarConfigDoCartao: async () => ({
    ok: true,
    config: { credito: false, debito: false, parcelasMax: 12 },
  }),
  salvarConfigDoCartao: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: async () => ({ data: null, error: null }) },
  },
}));
vi.mock("@/components/layouts/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: import("react").ReactNode }) =>
    children,
}));
vi.mock("@/components/admin/AdminHelpModal", () => ({
  AdminHelpModal: () => null,
}));
vi.mock("@/components/admin/settings/MercadoPagoSection", () => ({
  MercadoPagoSection: () => null,
}));
vi.mock("@/components/admin/settings/EmailDaLojaSection", () => ({
  EmailDaLojaSection: () => <div data-teste="email-da-loja-aberto" />,
}));
import { AdminSettingsView } from "@/views/admin/AdminSettingsView";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let rolagem: Mock<(arg?: boolean | ScrollIntoViewOptions) => void>;

beforeEach(() => {
  estado.desktop = true;
  vi.stubGlobal("matchMedia", () => ({
    matches: estado.desktop,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  rolagem = vi.fn();
  Element.prototype.scrollIntoView = rolagem;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([{ desktop: false }, { desktop: true }])(
  "o atalho de e-mail da loja leva direto à seção do e-mail em Ajustes (desktop: $desktop)",
  async ({ desktop }) => {
    estado.desktop = desktop;
    const navegar = vi.fn();
    await act(async () =>
      root.render(
        <LojaProntaEEstoqueBaixo
          stats={{ inventoryAlerts: 0 }}
          config={{}}
          ligado={false}
          chaveOk={false}
          formasNaEntrega={["cash"]}
          produtos={[{ isActive: true, stock: 5 }]}
          configCarregando={false}
          produtosCarregando={false}
          recomendados={pendentesRecomendados({
            email: "nao_configurado",
            pixOk: true,
            pagamentoPeloAppLigado: true,
            nomesLigados: ["Melhor Envio"],
            config: {
              shippingCoverage: "national",
              localDeliveryEnabled: true,
            },
            configCarregando: false,
          })}
          onNavigate={navegar}
          onTentarDeNovo={vi.fn()}
        />,
      ),
    );

    const botao = [...host.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Cadastrar o e-mail da loja"),
    );
    expect(botao).toBeDefined();
    expect(botao?.textContent).toContain("confirmam cadastro");
    expect(botao?.textContent).toContain("recuperam senha");

    await act(async () => botao!.click());
    expect(navegar).toHaveBeenCalledExactlyOnceWith("admin-settings", "email");

    await act(async () =>
      root.render(
        <AdminArea
          currentView={navegar.mock.calls[0][0]}
          selectedProductId={navegar.mock.calls[0][1]}
          onNavigate={navegar}
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={false}
        />,
      ),
    );

    const grupoMinhaLoja = host.querySelector<HTMLElement>(
      "#grupo-de-ajustes-minha-loja",
    )!;
    const conteudoMinhaLoja = host.querySelector<HTMLElement>(
      "#conteudo-minha-loja",
    )!;
    const secaoEmail = host.querySelector<HTMLElement>("#secao-email-da-loja")!;
    const cabecalhoEmail = secaoEmail.querySelector<HTMLButtonElement>(
      "button[aria-expanded]",
    )!;

    expect(grupoMinhaLoja.hidden).toBe(false);
    expect(conteudoMinhaLoja.hidden).toBe(false);
    expect(cabecalhoEmail.getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(rolagem).toHaveBeenCalled());
    expect(rolagem.mock.contexts).toContain(secaoEmail);
  },
);

it("o atalho de e-mail abre a seção mesmo se Ajustes já estava montado em outro grupo", async () => {
  await act(async () =>
    root.render(
      <AdminSettingsView
        onNavigate={vi.fn()}
        active
        grupoInicial="pagamentos"
      />,
    ),
  );
  expect(
    host.querySelector<HTMLElement>("#grupo-de-ajustes-pagamentos")!.hidden,
  ).toBe(false);

  await act(async () =>
    root.render(
      <AdminSettingsView onNavigate={vi.fn()} active grupoInicial="email" />,
    ),
  );
  const secaoEmail = host.querySelector<HTMLElement>("#secao-email-da-loja")!;
  expect(
    host.querySelector<HTMLElement>("#grupo-de-ajustes-minha-loja")!.hidden,
  ).toBe(false);
  expect(
    secaoEmail
      .querySelector<HTMLButtonElement>("button[aria-expanded]")
      ?.getAttribute("aria-expanded"),
  ).toBe("true");
});
