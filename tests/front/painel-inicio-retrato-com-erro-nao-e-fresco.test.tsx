// @vitest-environment jsdom
//
// Início do painel (`usePainelInicio`): uma busca que falha carimba `lidoEm`
// com o instante em que saiu, mas retrato com erro NÃO pode contar como fresco
// por 30 s — senão voltar à tela ou aquecer o cache no menu fica bloqueado
// mesmo depois que a internet voltou.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface EstadoVisto {
  readonly painel: unknown;
  readonly assinatura: unknown;
  readonly assinaturaLida: boolean;
  readonly erro: string | null;
  readonly erroAssinatura: string | null;
  readonly releituraFalhou: boolean;
  readonly desatualizado: boolean;
}

const h = vi.hoisted(() => ({
  chamadasPainel: 0,
  modoPainel: "ok" as "ok" | "erro" | "rejeita",
  modoAssinatura: "ok" as "ok" | "erro",
  statusDoCanal: null as null | ((status: string) => void),
  estado: null as null | EstadoVisto,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "admin-1" } } }),
}));

vi.mock("@/lib/crm", () => ({
  lerPainelInicio: (d: unknown) => d,
  lerAssinaturaDaLoja: (d: unknown) => d,
  mensagemDeErroDoPainel: (_e: unknown, o: string) => `erro ao ${o}`,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) => {
      if (nome === "painel_inicio") {
        h.chamadasPainel += 1;
        if (h.modoPainel === "rejeita") {
          return Promise.reject(new Error("Failed to fetch"));
        }
        if (h.modoPainel === "erro") {
          return Promise.resolve({
            data: null,
            error: { message: "Failed to fetch" },
          });
        }
        return Promise.resolve({
          data: { leitura: h.chamadasPainel },
          error: null,
        });
      }
      if (nome === "assinatura_da_loja_ler") {
        if (h.modoAssinatura === "erro") {
          return Promise.resolve({
            data: null,
            error: { message: "Failed to fetch" },
          });
        }
        return Promise.resolve({
          data: { plano: "Loja Pro" },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    }),
    channel: vi.fn(() => {
      const canal = {
        on: vi.fn(() => canal),
        subscribe: vi.fn((cb: (status: string) => void) => {
          h.statusDoCanal = cb;
          return canal;
        }),
      };
      return canal;
    }),
    removeChannel: vi.fn(),
  },
}));

describe("usePainelInicio — retrato com erro não é fresco", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  const passar = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  async function montar(ativo = true) {
    const mod = await import("@/hooks/usePainelInicio");
    function Sonda() {
      const estado = mod.usePainelInicio(ativo);
      useEffect(() => {
        h.estado = estado;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
    return mod;
  }

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-15T15:00:00Z"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.chamadasPainel = 0;
    h.modoPainel = "ok";
    h.modoAssinatura = "ok";
    h.statusDoCanal = null;
    h.estado = null;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("erro na busca inicial do painel não bloqueia nova tentativa em 5 s quando a rede volta", async () => {
    h.modoPainel = "erro";
    await montar(true);
    await passar(300);

    expect(h.chamadasPainel).toBe(1);
    expect(h.estado?.painel).toBeNull();
    expect(h.estado?.erro).toContain("erro ao");

    // 5 s depois (bem abaixo dos 30 s de frescor), a internet voltou e a pessoa
    // retorna à janela: precisa tentar de novo na hora.
    h.modoPainel = "ok";
    await passar(5_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await passar(100);

    expect(h.chamadasPainel).toBe(2);
    expect(h.estado?.painel).toEqual({ leitura: 2 });
    expect(h.estado?.erro).toBeNull();
  });

  it("falha de rede no prefetch não bloqueia novo prefetch 5 s depois", async () => {
    h.modoPainel = "rejeita";
    const mod = await import("@/hooks/usePainelInicio");
    mod.prefetchPainelInicio();
    await passar(100);
    expect(h.chamadasPainel).toBe(1);

    h.modoPainel = "ok";
    await passar(5_000);
    mod.prefetchPainelInicio();
    await passar(100);

    expect(h.chamadasPainel).toBe(2);
  });

  it("erro só na assinatura também deixa o retrato não fresco para tentar de novo antes de 30 s", async () => {
    h.modoAssinatura = "erro";
    await montar(true);
    await passar(300);

    expect(h.chamadasPainel).toBe(1);
    expect(h.estado?.painel).toEqual({ leitura: 1 });
    expect(h.estado?.erro).toBeNull();
    expect(h.estado?.erroAssinatura).toContain("erro ao");
    expect(h.estado?.assinaturaLida).toBe(false);

    h.modoAssinatura = "ok";
    await passar(5_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await passar(100);

    expect(h.chamadasPainel).toBe(2);
    expect(h.estado?.erroAssinatura).toBeNull();
    expect(h.estado?.assinaturaLida).toBe(true);
    expect(h.estado?.assinatura).toEqual({ plano: "Loja Pro" });
  });

  it("releitura silenciosa que falha sobre retrato recente não bloqueia nova tentativa em 5 s", async () => {
    await montar(true);
    await passar(300);
    expect(h.chamadasPainel).toBe(1);

    // Canal confirma e dispara a releitura silenciosa, que falha.
    h.modoPainel = "erro";
    await act(async () => {
      h.statusDoCanal?.("SUBSCRIBED");
    });
    await passar(2_000);

    expect(h.chamadasPainel).toBe(2);
    expect(h.estado?.releituraFalhou).toBe(true);
    expect(h.estado?.desatualizado).toBe(true);

    // Ainda dentro dos 30 s da primeira leitura: voltar ao foco deve tentar de novo.
    h.modoPainel = "ok";
    await passar(5_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await passar(100);

    expect(h.chamadasPainel).toBe(3);
    expect(h.estado?.releituraFalhou).toBe(false);
    expect(h.estado?.desatualizado).toBe(false);
    expect(h.estado?.painel).toEqual({ leitura: 3 });
  });

  it("controle: retrato sem erro segue fresco por 30 s e não repete a busca em 10 s", async () => {
    const mod = await montar(true);
    await passar(300);
    expect(h.chamadasPainel).toBe(1);

    await passar(10_000);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    mod.prefetchPainelInicio();
    await passar(100);

    expect(h.chamadasPainel).toBe(1);
  });
});
