// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  painelPendentes: [] as Array<(dados: unknown) => void>,
  chamadasPainel: 0,
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "lojista-A" } } }),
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
        return new Promise((resolve) => {
          h.painelPendentes.push((data) => resolve({ data, error: null }));
        });
      }
      return Promise.resolve({ data: null, error: null });
    }),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const soltar = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("usePainelInicio — limpeza de cache, buscaEmVoo e buscaForcadaSeguinte na saída (L19a)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.resetModules();
    h.painelPendentes.length = 0;
    h.chamadasPainel = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function montar() {
    const mod = await import("@/hooks/usePainelInicio");
    const cache = await import("@/utils/admin_cache");
    const saida: { atual: ReturnType<typeof mod.usePainelInicio> | null } = {
      atual: null,
    };
    function Sonda() {
      const estado = mod.usePainelInicio(false);
      useEffect(() => {
        saida.atual = estado;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<Sonda />);
    });
    return { mod, cache, saida };
  }

  it("logout limpa retratoEmCache: conta B não herda retrato de A", async () => {
    const { cache, saida: saidaA } = await montar();
    let cargaA!: Promise<void> | undefined;
    await act(async () => {
      cargaA = saidaA.atual?.atualizar();
    });
    expect(h.chamadasPainel).toBe(1);

    await act(async () => {
      h.painelPendentes[0]({ receitaHoje: 5555 });
      await cargaA;
    });
    expect(saidaA.atual?.painel).toEqual({ receitaHoje: 5555 });

    act(() => raiz.unmount());
    cache.limparCachesDeAdmin();
    raiz = createRoot(hospedeiro);

    const { saida: saidaB } = await montar();
    expect(saidaB.atual?.painel).toBeNull();
  });

  it("logout com buscaEmVoo e buscaForcadaSeguinte não entrega retrato de A para B, não dispara busca fantasma e não regrava cache", async () => {
    const { mod, cache, saida: saidaA } = await montar();

    // Conta A inicia buscaEmVoo (prefetch) e enfileira buscaForcadaSeguinte (atualizar).
    mod.prefetchPainelInicio();
    expect(h.chamadasPainel).toBe(1);
    let forcadaDeA!: Promise<void> | undefined;
    await act(async () => {
      forcadaDeA = saidaA.atual?.atualizar();
    });

    // Logout ocorre com ambas pendentes.
    cache.limparCachesDeAdmin();

    // Conta A resolve sua buscaEmVoo atrasada: NÃO pode gravar retratoEmCache,
    // NÃO pode disparar a buscaForcadaSeguinte fantasma e NÃO pode pintar A.
    await act(async () => {
      h.painelPendentes[0]({ receitaHoje: 7777 });
      await forcadaDeA;
      await soltar();
    });

    expect(h.chamadasPainel).toBe(1);
    expect(saidaA.atual?.painel).toBeNull();

    // Nova montagem (conta B) vê cache limpo e dispara busca própria (não carona em A).
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    const { saida: saidaB } = await montar();
    expect(saidaB.atual?.painel).toBeNull();

    // Cenário concorrente: busca de A ainda em voo quando B entra após logout.
    cache.limparCachesDeAdmin();
    mod.prefetchPainelInicio(); // busca de A (#2)
    expect(h.chamadasPainel).toBe(2);
    cache.limparCachesDeAdmin(); // logout antes de #2 resolver

    // B inicia sua própria busca (#3) enquanto #2 (de A) ainda não voltou!
    let cargaDeB!: Promise<void> | undefined;
    await act(async () => {
      cargaDeB = saidaB.atual?.atualizar();
    });
    expect(h.chamadasPainel).toBe(3);

    // #2 (de A) resolve antes de #3 (de B): não pode poluir cache nem apagar #3.
    await act(async () => {
      h.painelPendentes[1]({ receitaHoje: 8888 });
      await soltar();
    });
    expect(saidaB.atual?.painel).toBeNull();

    // #3 (de B) resolve: entrega retrato de B.
    await act(async () => {
      h.painelPendentes[2]({ receitaHoje: 123 });
      await cargaDeB;
    });
    expect(saidaB.atual?.painel).toEqual({ receitaHoje: 123 });
  });
});
