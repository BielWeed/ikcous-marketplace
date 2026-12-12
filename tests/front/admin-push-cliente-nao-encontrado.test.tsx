// @vitest-environment jsdom
import { AdminPushView } from "@/views/admin/AdminPushView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { buscarPerfil, buscarAlvos, inserirAviso, toastError } = vi.hoisted(
  () => ({
    buscarPerfil: vi.fn(),
    buscarAlvos: vi.fn(),
    inserirAviso: vi.fn(),
    toastError: vi.fn(),
  }),
);

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "00000000-0000-4000-8000-000000000000" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ isSupported: false, subscribe: vi.fn() }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: toastError, warning: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "profiles") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              single: () => buscarPerfil(id),
            }),
          }),
        };
      }
      if (tabela === "push_subscriptions") {
        return { select: () => Promise.resolve({ count: 0, error: null }) };
      }
      if (tabela === "notificacoes") return { insert: inserirAviso };
      return {
        select: () => ({
          not: () => ({
            order: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
          }),
          eq: () => ({
            order: () => ({
              order: () => ({
                range: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
        }),
      };
    },
    rpc: (nome: string, args?: { p_segment?: string }) => {
      const r =
        nome === "get_segmented_push_targets"
          ? buscarAlvos(args)
          : Promise.resolve({ data: 0, error: null });
      return Object.assign(r, { order: () => r, range: () => r });
    },
    functions: { invoke: vi.fn() },
  },
}));

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const UUID_INEXISTENTE = "00000000-0000-4000-8000-000000000404";

let tela: HTMLDivElement;
let raiz: Root;
const onNavigate = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  buscarAlvos.mockResolvedValue({ data: [], error: null });
  inserirAviso.mockResolvedValue({ error: null });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", ObservadorMudo);
  vi.stubGlobal("IntersectionObserver", ObservadorMudo);
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.clear();
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function abrir(targetUserId?: string) {
  await act(async () => {
    raiz.render(
      <AdminPushView onNavigate={onNavigate} targetUserId={targetUserId} />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

function botaoContendo(trecho: string): HTMLButtonElement | undefined {
  return [...tela.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(trecho),
  );
}

describe("AdminPushView — cliente-alvo inexistente vs erro de rede", () => {
  it("mostra Cliente não encontrado e trava o envio quando profiles devolve PGRST116", async () => {
    buscarPerfil.mockResolvedValue({
      data: null,
      error: {
        code: "PGRST116",
        message: "JSON object requested, multiple (or no) rows returned",
      },
    });

    await abrir(UUID_INEXISTENTE);

    expect(tela.textContent).toContain("Cliente não encontrado");
    expect(tela.textContent).not.toContain("Confira a conexão");
    expect(tela.textContent).not.toContain(
      "Este cliente não tem aparelho inscrito para push",
    );

    const modelo = botaoContendo("Convite para voltar");
    expect(modelo).toBeDefined();
    await act(async () => modelo?.click());

    const enviar = botaoContendo("Enviar agora para");
    expect(enviar?.disabled).toBe(true);
    await act(async () => enviar?.click());
    expect(buscarAlvos).not.toHaveBeenCalled();
    expect(inserirAviso).not.toHaveBeenCalled();

    const mudarParaTodos = botaoContendo("Mudar para todos os clientes");
    expect(mudarParaTodos).toBeDefined();
    await act(async () => mudarParaTodos?.click());
    expect(onNavigate).toHaveBeenCalledWith("admin-push");
  });

  it("também mostra Cliente não encontrado e trava o envio quando profiles devolve resultado vazio", async () => {
    buscarPerfil.mockResolvedValue({ data: null, error: null });

    await abrir(UUID_INEXISTENTE);

    expect(tela.textContent).toContain("Cliente não encontrado");
    expect(tela.textContent).not.toContain("Confira a conexão");
    expect(botaoContendo("Enviar agora para")?.disabled).toBe(true);
  });

  it("mantém a mensagem de conexão quando falha por erro de rede", async () => {
    buscarPerfil.mockResolvedValue({
      data: null,
      error: { code: "500", message: "Failed to fetch" },
    });

    await abrir(UUID_INEXISTENTE);

    expect(tela.textContent).toContain(
      "Não foi possível carregar o nome. Confira a conexão e abra esta tela de novo.",
    );
    expect(tela.textContent).not.toContain("Cliente não encontrado");
  });
});
