// @vitest-environment jsdom
//
// Achado 4 — useQuestions:
// 1. Ramo seguidor do painel (`questions_all_painel`): esconder e voltar rápido
//    antes de o servidor confirmar `removeChannel` volta com o canal juntado e
//    ouvindo `questions` e `answers`; desmontar durante a espera não abre canal.
// 2. Ramo líder (`questions_all` e `questions_prod_<id>`): sair e voltar rápido
//    ao mesmo produto (A -> B -> A) ou tela antes de `confirmarSaidas()` volta
//    a ouvir; desmontar durante a espera não abre canal fantasma.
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

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let visibilidade: "visible" | "hidden" = "visible";

async function mudarVisibilidade(novo: "visible" | "hidden") {
  visibilidade = novo;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

async function drenarMicrotasks() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Achado 4 — useQuestions não fica surdo em reabertura rápida", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    h.isLeader = false;
    h.isAdmin = true;
    h.user = { id: "admin-1" };
    visibilidade = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidade,
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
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
    await drenarMicrotasks();
    hospedeiro.remove();
    Reflect.deleteProperty(document, "visibilityState");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("seguidora do painel: esconder e voltar antes de confirmarSaidas mantém questions_all_painel ouvindo", async () => {
    h.isLeader = false;
    const { useQuestions } = await import("@/hooks/useQuestions");
    const aoMudar = vi.fn();

    function Sonda() {
      const { subscribeToQuestions } = useQuestions();
      useEffect(
        () =>
          subscribeToQuestions(aoMudar, undefined, {
            independenteDaLideranca: true,
          }),
        [subscribeToQuestions],
      );
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda />);
    });
    await drenarMicrotasks();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("questions_all_painel")).toHaveLength(1);

    await mudarVisibilidade("hidden");
    await mudarVisibilidade("visible");
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("questions_all_painel")).toHaveLength(1);
    const antes = aoMudar.mock.calls.length;
    await act(async () => {
      tempoReal.emitir("answers", { eventType: "INSERT", new: {} });
    });
    expect(aoMudar.mock.calls.length).toBeGreaterThan(antes);

    // Borda: esconder de novo antes de confirmarSaidas não abre canal escondido.
    await mudarVisibilidade("hidden");
    await mudarVisibilidade("visible");
    await mudarVisibilidade("hidden");
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();
    expect(tempoReal.juntados("questions_all_painel")).toHaveLength(0);
  });

  it("líder: trocar produto A -> B -> A antes de confirmarSaidas volta a ouvir A; desmontar durante a espera não abre canal", async () => {
    h.isLeader = true;
    const { useQuestions } = await import("@/hooks/useQuestions");
    const aoMudar = vi.fn();

    function Sonda({ produto }: { produto: string | null }) {
      const { subscribeToQuestions } = useQuestions(produto ?? undefined);
      useEffect(() => {
        if (!produto) return;
        return subscribeToQuestions(aoMudar, produto);
      }, [produto, subscribeToQuestions]);
      return null;
    }

    await act(async () => {
      raiz.render(<Sonda produto="prod-A" />);
    });
    await drenarMicrotasks();
    const tempoReal = h.tempoReal!;
    expect(tempoReal.juntados("questions_prod_prod-A")).toHaveLength(1);

    // Troca rápida A -> B -> A antes da confirmação da saída de A.
    await act(async () => {
      raiz.render(<Sonda produto="prod-B" />);
    });
    await act(async () => {
      raiz.render(<Sonda produto="prod-A" />);
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("questions_prod_prod-A")).toHaveLength(1);
    await act(async () => {
      tempoReal.emitir("questions", { eventType: "INSERT", new: { id: "q1" } });
    });
    expect(aoMudar).toHaveBeenCalledTimes(1);

    // Borda: A -> null -> A -> null antes de confirmarSaidas não abre canal órfão.
    await act(async () => {
      raiz.render(<Sonda produto={null} />);
    });
    await act(async () => {
      raiz.render(<Sonda produto="prod-A" />);
    });
    await act(async () => {
      raiz.render(<Sonda produto={null} />);
    });
    await act(async () => {
      tempoReal.confirmarSaidas();
    });
    await drenarMicrotasks();

    expect(tempoReal.juntados("questions_prod_prod-A")).toHaveLength(0);
  });
});
