// @vitest-environment jsdom
//
// Achado 1 — AdminReviewsView + useReviews:
// 1. Em AdminReviewsView, trocar página/filtro/busca NÃO pode derrubar nem
//    reabrir o canal de tempo real (`reviews_all` / `reviews_all_painel`), e
//    um evento que chega depois deve recarregar a página e o filtro ATUAIS.
// 2. Em useReviews (seguidora do painel e líder), reabrir o mesmo canal antes
//    de o servidor confirmar `removeChannel` não pode deixar o canal surdo no
//    estado "saindo", e desmontar durante a espera não pode abrir canal órfão.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  isLeader: false,
  isAdmin: true,
  user: { id: "admin-1" } as { id: string } | null,
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
  chamadasChannel: 0,
  chamadasRemoveChannel: 0,
  chamadasRpc: [] as Array<{ nome: string; params: Record<string, unknown> }>,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: h.user,
    profile: null,
    isAdmin: h.isAdmin,
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
    isLoaded: true,
    updateConfig: vi.fn(async () => true),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  const builderContagem = () => {
    const b: Record<string, unknown> = {};
    b.select = vi.fn(() => b);
    b.eq = vi.fn(() => b);
    b.or = vi.fn(() => b);
    // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
    b.then = (
      resolve: (v: unknown) => unknown,
      reject?: (r: unknown) => unknown,
    ) => Promise.resolve({ count: 2, error: null }).then(resolve, reject);
    return b;
  };
  return {
    supabase: {
      from: vi.fn(() => builderContagem()),
      rpc: vi.fn((nome: string, params: Record<string, unknown> = {}) => {
        h.chamadasRpc.push({ nome, params });
        return Promise.resolve({
          data: {
            data: [],
            total_count: 25,
            average_rating: 4.5,
            global_total_count: 25,
            global_average_rating: 4.5,
            global_total_verified: 10,
            global_total_replied: 8,
          },
          error: null,
        });
      }),
      channel: (nome: string) => {
        h.chamadasChannel += 1;
        return h.tempoReal!.channel(nome);
      },
      removeChannel: (canal: any) => {
        h.chamadasRemoveChannel += 1;
        return h.tempoReal!.removeChannel(canal);
      },
    },
  };
});

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let visibilidade: "visible" | "hidden" = "visible";

async function mudarVisibilidade(novo: "visible" | "hidden") {
  visibilidade = novo;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function esperarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Achado 1 — AdminReviewsView e useReviews não deixam canal surdo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const armazem = new Map<string, string>();

  beforeEach(() => {
    h.isLeader = false;
    h.isAdmin = true;
    h.user = { id: "admin-1" };
    h.chamadasChannel = 0;
    h.chamadasRemoveChannel = 0;
    h.chamadasRpc.length = 0;
    armazem.clear();
    visibilidade = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidade,
    });
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    vi.spyOn(console, "log").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    h.tempoReal?.confirmarSaidas();
    await esperarMicrotasks();
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("AdminReviewsView: mudar filtro e página NÃO fecha nem reabre o canal e o evento seguinte relê o filtro atual", async () => {
    h.isLeader = true;
    const { AdminReviewsView } = await import("@/views/admin/AdminReviewsView");

    await act(async () => {
      raiz.render(<AdminReviewsView onNavigate={() => {}} active={true} />);
    });
    await esperarMicrotasks();

    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("reviews_all")).toHaveLength(1);
    expect(h.chamadasChannel).toBe(1);
    expect(h.chamadasRemoveChannel).toBe(0);

    const grupoSituacao = hospedeiro.querySelector(
      '[role="group"][aria-label="Filtrar por situação"]',
    );
    const botaoEmModeracao = Array.from(
      grupoSituacao?.querySelectorAll("button") ?? [],
    ).find((b) =>
      (b.textContent ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .startsWith("Em moderação"),
    ) as HTMLButtonElement;
    expect(botaoEmModeracao).toBeTruthy();

    await act(async () => {
      botaoEmModeracao.click();
    });
    await esperarMicrotasks();

    // Trocar nota também não pode derrubar o canal.
    const botaoQuatro = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "4 estrelas",
    ) as HTMLButtonElement;
    expect(botaoQuatro).toBeTruthy();
    await act(async () => {
      botaoQuatro.click();
    });
    await esperarMicrotasks();

    // Avançar página também não pode derrubar o canal.
    const botaoProxima = Array.from(hospedeiro.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").includes("Próxima"),
    ) as HTMLButtonElement | undefined;
    if (botaoProxima && !botaoProxima.disabled) {
      await act(async () => {
        botaoProxima.click();
      });
      await esperarMicrotasks();
    }

    // Canal permaneceu intacto (nunca removido nem recriado durante paginação/filtros).
    expect(h.chamadasRemoveChannel).toBe(0);
    expect(h.chamadasChannel).toBe(1);
    expect(tempoReal.juntados("reviews_all")).toHaveLength(1);

    // Evento de tempo real após mudar filtros deve reler com os filtros ATUAIS.
    const chamadasAntes = h.chamadasRpc.length;
    await act(async () => {
      tempoReal.emitir("reviews", { eventType: "INSERT" });
    });
    await esperarMicrotasks();

    expect(h.chamadasRpc.length).toBeGreaterThan(chamadasAntes);
    const ultimaRpc = h.chamadasRpc.at(-1)!;
    expect(ultimaRpc.nome).toBe("get_admin_reviews_paged");
    expect(ultimaRpc.params.p_status).toBe("pendente");
    expect(ultimaRpc.params.p_rating).toBe("4");
  });

  it("useReviews (seguidora do painel): esconder e voltar antes da confirmação da saída mantém reviews_all_painel vivo", async () => {
    h.isLeader = false;
    const { useReviews } = await import("@/hooks/useReviews");
    const aoMudar = vi.fn();

    function Sonda() {
      const { subscribeToReviews } = useReviews();
      useEffect(
        () =>
          subscribeToReviews(aoMudar, undefined, {
            independenteDaLideranca: true,
          }),
        [subscribeToReviews],
      );
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await esperarMicrotasks();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("reviews_all_painel")).toHaveLength(1);

    await mudarVisibilidade("hidden");
    // Volta antes de o servidor confirmar removeChannel.
    await mudarVisibilidade("visible");
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await esperarMicrotasks();

    expect(tempoReal.juntados("reviews_all_painel")).toHaveLength(1);
    const chamadasAntes = aoMudar.mock.calls.length;
    await act(async () => {
      tempoReal.emitir("reviews", { eventType: "INSERT" });
    });
    expect(aoMudar.mock.calls.length).toBeGreaterThan(chamadasAntes);
  });

  it("useReviews (líder): desmontar e remontar produto rápido antes da confirmação da saída volta a ouvir; desmontar durante a espera não abre canal", async () => {
    h.isLeader = true;
    const { useReviews } = await import("@/hooks/useReviews");
    const aoMudar = vi.fn();

    function Sonda({ ativo, produto }: { ativo: boolean; produto: string }) {
      const { subscribeToReviews } = useReviews();
      useEffect(() => {
        if (!ativo) return;
        return subscribeToReviews(aoMudar, produto);
      }, [ativo, produto, subscribeToReviews]);
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda ativo={true} produto="prod-42" />);
    });
    await esperarMicrotasks();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("reviews_prod_prod-42")).toHaveLength(1);

    // Sai e volta rápido ao mesmo produto antes da saída confirmar.
    await act(async () => {
      raiz.render(<Sonda ativo={false} produto="prod-42" />);
    });
    await act(async () => {
      raiz.render(<Sonda ativo={true} produto="prod-42" />);
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await esperarMicrotasks();

    expect(tempoReal.juntados("reviews_prod_prod-42")).toHaveLength(1);
    await act(async () => {
      tempoReal.emitir("reviews", { eventType: "INSERT" });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);

    // Borda: sai -> volta -> sai de novo ANTES de confirmarSaidas() não pode abrir canal fantasma.
    await act(async () => {
      raiz.render(<Sonda ativo={false} produto="prod-42" />);
    });
    await act(async () => {
      raiz.render(<Sonda ativo={true} produto="prod-42" />);
    });
    await act(async () => {
      raiz.render(<Sonda ativo={false} produto="prod-42" />);
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await esperarMicrotasks();

    expect(tempoReal.juntados("reviews_prod_prod-42")).toHaveLength(0);
  });
});
