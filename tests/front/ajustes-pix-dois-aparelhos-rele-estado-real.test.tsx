// @vitest-environment jsdom
//
// Achado 1 — Formas de pagamento (dois aparelhos): o painel congelava o estado
// do PIX no retrato do boot (`pagamentoOnlineLigado()`), travando Cartão e
// bloqueando desligar a última forma na entrega quando a lojista ativava o
// Mercado Pago em outro aparelho (e mantendo `pixLigado = true` no sentido
// inverso quando pausava fora). Agora Ajustes e Início relêem o estado real
// via `relerPagamentoPeloAppNoPainel()` sem exigir abrir a sanfona Mercado Pago.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  bootLigado: false,
  bootChave: null as string | null,
  entrega: ["cash"] as string[],
  respostaMp: {
    pix_ligado: false,
    public_key_na_loja: false,
  } as Record<string, unknown> | null,
  lerCartao: vi.fn(),
  salvarCartao: vi.fn(),
  atualizarEntrega: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  invoke: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja Teste",
      storeCity: "Manaus",
      storeState: "AM",
      formasPagamentoEntrega: estado.entrega,
    },
    isLoaded: true,
    products: [{ isActive: true }],
    loadingProducts: false,
    updateConfig: estado.atualizarEntrega,
    refresh: vi.fn(),
    fetchProducts: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "adm-1" },
    session: { user: { id: "adm-1" } },
    profile: { full_name: "Lojista Teste" },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/hooks/useScrollRestoration", () => ({
  useScrollRestoration: () => ({ ref: { current: null } }),
}));
vi.mock("@/hooks/usePrefetchOnHover", () => ({
  usePrefetchOnHover: () => ({ prefetchView: vi.fn() }),
}));
vi.mock("@/hooks/useEmailDaLoja", () => ({
  useEmailDaLoja: () => ({
    carga: "pronto",
    status: {
      usuario: "loja@exemplo.test",
      senhaGuardada: true,
      ultimoTeste: null,
      origem: "loja",
      cofrePronto: true,
      registroIlegivel: false,
      falha: null,
    },
    recarregar: vi.fn(),
  }),
}));
vi.mock("@/lib/flags", () => ({
  pagamentoOnlineLigado: () => estado.bootLigado,
}));
vi.mock("@/config/configuracaoDaLoja", () => ({
  chavePublicaMercadoPago: () => estado.bootChave,
}));
vi.mock("@/lib/config-do-cartao", () => ({
  PARCELAS_MAX_TETO: 12,
  buscarConfigDoCartao: estado.lerCartao,
  salvarConfigDoCartao: estado.salvarCartao,
}));
vi.mock("@/components/admin/AdminPageHeader", () => ({
  AdminPageHeader: ({
    titulo,
    children,
  }: {
    titulo: string;
    children?: React.ReactNode;
  }) => (
    <>
      <h1>{titulo}</h1>
      {children}
    </>
  ),
}));
vi.mock("@/components/admin/AdminHelpModal", () => ({
  AdminHelpModal: () => null,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: () => Promise.resolve({ data: null, error: null }),
    channel: () => {
      const canal = { on: () => canal, subscribe: () => canal };
      return canal;
    },
    removeChannel: () => undefined,
    functions: {
      invoke: (...args: unknown[]) => estado.invoke(...args),
    },
  },
}));
vi.mock("sonner", () => ({ toast: estado.toast }));

import {
  chaveDoPixPeloAppAgora,
  esquecerEcoDoPagamentoPeloApp,
  pagamentoPeloAppAgora,
  publicarPagamentoPeloApp,
} from "@/lib/pagamento-pelo-app-no-painel";
import { relerPagamentoPeloAppNoPainel } from "@/lib/reler-pagamento-pelo-app";
import { AdminDashboardView } from "@/views/admin/AdminDashboardView";
import { AdminSettingsView } from "@/views/admin/AdminSettingsView";

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

async function drenar() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function invokePadrao(
  nome: string,
  opcoes?: { body?: { acao?: string; action?: string } },
) {
  if (nome === "credenciais-mercado-pago" && opcoes?.body?.acao === "ler") {
    return Promise.resolve({ data: estado.respostaMp, error: null });
  }
  if (opcoes?.body?.action === "ler_configuracao_frete") {
    return Promise.resolve({
      data: {
        success: true,
        modo: "multi",
        ligados: ["melhor_envio"],
        provedores: {
          melhor_envio: { tem_chave: true, sandbox: false, servicos: null },
          superfrete: { tem_chave: false, sandbox: false, servicos: null },
          frenet: { tem_chave: false, sandbox: false, servicos: null },
        },
      },
      error: null,
    });
  }
  return Promise.resolve({ data: null, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
  esquecerEcoDoPagamentoPeloApp();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  estado.bootLigado = false;
  estado.bootChave = null;
  estado.entrega = ["cash"];
  estado.respostaMp = { pix_ligado: false, public_key_na_loja: false };
  estado.lerCartao.mockReset().mockResolvedValue({
    ok: true,
    config: { credito: false, debito: false, parcelasMax: 1 },
  });
  estado.salvarCartao.mockReset();
  estado.atualizarEntrega.mockReset().mockResolvedValue(true);
  estado.invoke.mockReset().mockImplementation(invokePadrao);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  esquecerEcoDoPagamentoPeloApp();
  vi.unstubAllGlobals();
});

async function montarAjustes(active = true) {
  await act(async () => {
    root.render(<AdminSettingsView onNavigate={vi.fn()} active={active} />);
  });
  await drenar();
}

async function abrirFormasDePagamentoSemAbrirMercadoPago() {
  const grupo = host.querySelector<HTMLButtonElement>(
    'button[data-cabecalho-grupo][aria-label="Pagamentos"]',
  );
  if (grupo && grupo.getAttribute("aria-expanded") === "false") {
    await act(async () => grupo.click());
  }
  const formas = [
    ...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"),
  ].find((b) => b.textContent?.includes("Formas de pagamento"));
  expect(formas).toBeDefined();
  if (formas!.getAttribute("aria-expanded") === "false") {
    await act(async () => formas!.click());
    await drenar();
  }
  const mp = [
    ...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]"),
  ].find((b) => b.textContent?.includes("Mercado Pago"));
  expect(mp?.getAttribute("aria-expanded")).toBe("false");
}

const switchPorLabel = (label: string) =>
  host.querySelector<HTMLButtonElement>(
    `button[role="switch"][aria-label="${label}"]`,
  );

describe("Formas de pagamento e Início: estado real do PIX entre dois aparelhos", () => {
  it("primeira visita com as seções fechadas: o subtítulo segue o servidor, não a ficha da abertura", async () => {
    estado.bootLigado = true;
    estado.bootChave = "APP_USR-chave-de-teste";
    estado.respostaMp = { pix_ligado: false, public_key_na_loja: true };

    await montarAjustes(true);

    const subtitulo = host.querySelector(
      "#grupo-de-ajustes-pagamentos [data-grupo-subtitulo]",
    )?.textContent;
    expect(subtitulo).toBe("Na entrega");
  });

  it("outro aparelho ativou o PIX: sem abrir Mercado Pago, libera Crédito/Débito e permite desligar a última forma na entrega", async () => {
    // Boot com loja nova (pagamento_online = false, sem chave), mas o servidor
    // já tem PIX ligado e chave pública publicada pelo outro aparelho.
    estado.bootLigado = false;
    estado.bootChave = null;
    estado.respostaMp = { pix_ligado: true, public_key_na_loja: true };

    await montarAjustes(true);
    await abrirFormasDePagamentoSemAbrirMercadoPago();

    const subtitulo = host.querySelector(
      "#grupo-de-ajustes-pagamentos [data-grupo-subtitulo]",
    )?.textContent;
    expect(subtitulo).toBe("Na entrega + PIX");

    const termometroPix = host.querySelector<HTMLButtonElement>(
      'button[aria-label^="Pagamento online (PIX):"]',
    );
    expect(termometroPix?.textContent).toContain("Funcionando");

    const credito = switchPorLabel("Cartão de crédito pelo app");
    const debito = switchPorLabel("Cartão de débito pelo app");
    expect(credito?.disabled).toBe(false);
    expect(debito?.disabled).toBe(false);
    expect(host.textContent).not.toContain(
      "Indisponível: libere o pagamento pelo app.",
    );

    // Desligar a última forma na entrega ("Dinheiro") deve ser permitido.
    const dinheiro = switchPorLabel("Dinheiro na entrega ou retirada");
    expect(dinheiro).not.toBeNull();
    await act(async () => {
      dinheiro!.click();
    });
    await drenar();

    expect(estado.toast.error).not.toHaveBeenCalled();
    expect(estado.atualizarEntrega).toHaveBeenCalledTimes(1);
    expect(estado.atualizarEntrega.mock.calls[0]?.[0]).toMatchObject({
      formasPagamentoEntrega: [],
    });
  });

  it("sentido inverso: outro aparelho pausou o Mercado Pago — ao voltar à aba Ajustes trava Crédito/Débito e barra desligar a última forma na entrega", async () => {
    estado.bootLigado = true;
    estado.bootChave = "chave-publica-teste";
    estado.respostaMp = { pix_ligado: true, public_key_na_loja: true };

    await montarAjustes(true);
    expect(
      host.querySelector("#grupo-de-ajustes-pagamentos [data-grupo-subtitulo]")
        ?.textContent,
    ).toBe("Na entrega + PIX");

    // Sai da aba; no outro aparelho a lojista pausa o Mercado Pago.
    await montarAjustes(false);
    estado.respostaMp = { pix_ligado: false, public_key_na_loja: true };
    await montarAjustes(true);
    await abrirFormasDePagamentoSemAbrirMercadoPago();

    expect(
      host.querySelector("#grupo-de-ajustes-pagamentos [data-grupo-subtitulo]")
        ?.textContent,
    ).toBe("Na entrega");
    expect(
      host.querySelector<HTMLButtonElement>(
        'button[aria-label^="Pagamento online (PIX):"]',
      )?.textContent,
    ).toContain("Desligado");

    expect(switchPorLabel("Cartão de crédito pelo app")?.disabled).toBe(true);
    expect(switchPorLabel("Cartão de débito pelo app")?.disabled).toBe(true);
    expect(host.textContent).toContain(
      "Indisponível: libere o pagamento pelo app.",
    );

    await act(async () => {
      switchPorLabel("Dinheiro na entrega ou retirada")!.click();
    });
    await drenar();

    expect(estado.atualizarEntrega).not.toHaveBeenCalled();
    expect(estado.toast.error).toHaveBeenCalledWith(
      expect.stringContaining("Não dá para desligar a última forma"),
    );
  });

  it("Início: sincronizar relê o PIX no servidor e remove o passo quando outro aparelho ligou", async () => {
    estado.bootLigado = false;
    estado.bootChave = null;
    estado.respostaMp = { pix_ligado: false, public_key_na_loja: false };

    await act(async () => {
      root.render(<AdminDashboardView active={true} onNavigate={vi.fn()} />);
    });
    await drenar();

    expect(host.textContent).toContain("Ligar o pagamento pelo app (PIX)");

    // O Início só consulta 200 ms depois de abrir; até lá o botão fica travado.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await drenar();

    // Outro aparelho ativou o PIX; lojista toca no botão de sincronizar do Início.
    estado.respostaMp = { pix_ligado: true, public_key_na_loja: true };
    const sincronizar = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Sincronizar os números do Início"]',
    );
    expect(sincronizar).not.toBeNull();
    expect(sincronizar!.disabled).toBe(false);
    await act(async () => {
      sincronizar!.click();
    });
    await drenar();

    expect(host.textContent).not.toContain("Ligar o pagamento pelo app (PIX)");
  });

  it("corrida e falha de rede: releitura atrasada não atropela publicação mais nova e erro preserva estado conhecido", async () => {
    let resolverAntiga!: (valor: {
      data: Record<string, unknown>;
      error: null;
    }) => void;
    estado.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        resolverAntiga = resolve;
      }),
    );

    const leituraAntiga = relerPagamentoPeloAppNoPainel();
    // Antes de a leitura antiga voltar, a lojista ligou o PIX localmente.
    publicarPagamentoPeloApp(true, true);
    expect(pagamentoPeloAppAgora()).toBe(true);
    expect(chaveDoPixPeloAppAgora()).toBe(true);

    // A leitura antiga volta atrasada dizendo "false": deve ser descartada.
    resolverAntiga({
      data: { pix_ligado: false, public_key_na_loja: false },
      error: null,
    });
    await leituraAntiga;
    expect(pagamentoPeloAppAgora()).toBe(true);
    expect(chaveDoPixPeloAppAgora()).toBe(true);

    // Falha de rede numa próxima releitura preserva o último estado conhecido.
    estado.invoke.mockRejectedValueOnce(new Error("sem rede"));
    await relerPagamentoPeloAppNoPainel();
    expect(pagamentoPeloAppAgora()).toBe(true);
    expect(chaveDoPixPeloAppAgora()).toBe(true);
  });
});
