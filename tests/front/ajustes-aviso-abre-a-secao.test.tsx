// @vitest-environment jsdom
//
// Os avisos do painel que levam a uma seção de Ajustes (14/12/2026): "Revisar privacidade" caía no topo, e o toque no
// aviso do celular com Ajustes já aberto não podia recarregar a janela (perderia o digitado) para chegar à seção.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { type Mock, afterEach, beforeEach, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ desktop: false }));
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
vi.mock("@/components/admin/AdminHelpModal", () => ({
  AdminHelpModal: () => null,
}));
vi.mock("@/components/admin/settings/MercadoPagoSection", () => ({
  MercadoPagoSection: () => null,
}));
vi.mock("@/components/admin/settings/EmailDaLojaSection", () => ({
  EmailDaLojaSection: () => <input data-teste="senha-de-app" />,
}));
vi.mock("@/components/admin/settings/PrivacidadeDosClientesSection", () => ({
  PrivacidadeDosClientesSection: () => null,
}));
import { AdminSettingsView } from "@/views/admin/AdminSettingsView";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let rolagem: Mock<(arg?: boolean | ScrollIntoViewOptions) => void>;
let servico: EventTarget;

beforeEach(() => {
  estado.desktop = false;
  vi.stubGlobal("matchMedia", () => ({
    matches: estado.desktop,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  servico = new EventTarget();
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: servico,
  });
  rolagem = vi.fn();
  Element.prototype.scrollIntoView = rolagem;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.unstubAllGlobals();
});

const montar = (grupoInicial?: string) =>
  act(async () =>
    root.render(
      <AdminSettingsView
        onNavigate={vi.fn()}
        active
        grupoInicial={grupoInicial}
      />,
    ),
  );
const q = (seletor: string) => host.querySelector<HTMLElement>(seletor)!;
const aberta = (seletor: string) =>
  q(`${seletor} button[aria-expanded]`).getAttribute("aria-expanded");
const mensagemDoSW = (data: unknown) =>
  act(async () => {
    servico.dispatchEvent(new MessageEvent("message", { data }));
  });

it.each([{ desktop: false }, { desktop: true }])(
  "privacidade: abre Minha loja e a seção dos pedidos, e rola até ela (desktop: $desktop)",
  async ({ desktop }) => {
    estado.desktop = desktop;
    await montar("privacidade");

    expect(q("#grupo-de-ajustes-minha-loja").hidden).toBe(false);
    expect(q("#conteudo-minha-loja").hidden).toBe(false);
    expect(aberta("#secao-privacidade-dos-clientes")).toBe("true");
    await vi.waitFor(() =>
      expect(rolagem.mock.contexts).toContain(
        q("#secao-privacidade-dos-clientes"),
      ),
    );
  },
);

it.each([
  ["pagamentos", "#grupo-de-ajustes-pagamentos"],
  ["email", "#secao-email-da-loja"],
])(
  "toque no aviso com Ajustes já aberto: abre %s sem trocar de endereço",
  async (secao, seletor) => {
    await montar();
    const antes = globalThis.location.href;

    await mensagemDoSW({ tipo: "ikcous:abrir-secao-dos-ajustes", secao });

    await vi.waitFor(() => expect(rolagem.mock.contexts).toContain(q(seletor)));
    expect(globalThis.location.href).toBe(antes);
  },
);

const toqueNaSecao = (secao: string) =>
  mensagemDoSW({ tipo: "ikcous:abrir-secao-dos-ajustes", secao });

it("o toque em outro aviso troca de grupo sem apagar o que estava digitado", async () => {
  estado.desktop = true;
  await montar("email");
  await vi.waitFor(() =>
    expect(host.querySelector('[data-teste="senha-de-app"]')).not.toBeNull(),
  );
  (q('[data-teste="senha-de-app"]') as HTMLInputElement).value = "abcd efgh";

  await toqueNaSecao("pagamentos");
  expect(q("#grupo-de-ajustes-minha-loja").hidden).toBe(true);
  await toqueNaSecao("email");

  expect((q('[data-teste="senha-de-app"]') as HTMLInputElement).value).toBe(
    "abcd efgh",
  );
});

it("o segundo toque reabre a seção que ela fechou", async () => {
  await montar();
  await toqueNaSecao("email");
  await act(async () =>
    q("#secao-email-da-loja button[aria-expanded]").click(),
  );
  expect(aberta("#secao-email-da-loja")).toBe("false");

  await toqueNaSecao("email");

  expect(aberta("#secao-email-da-loja")).toBe("true");
});

it("mensagem estranha do Service Worker não mexe na tela", async () => {
  await montar();

  await mensagemDoSW({ type: "HEARTBEAT_ACK" });
  await mensagemDoSW(null);
  await mensagemDoSW({ tipo: "ikcous:abrir-secao-dos-ajustes", secao: 1 });
  await new Promise((r) => setTimeout(r, 10));

  expect(rolagem).not.toHaveBeenCalled();
});
