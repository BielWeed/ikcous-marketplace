import { readFileSync } from "node:fs";
import type { View } from "@/types";
// @vitest-environment jsdom
//
// SELO DE CONEXÃO EM PALAVRAS DE LOJISTA — painel simples, G7a. O selo do
// cabeçalho do painel (barra lateral e cabeçalho móvel) e o ponto de operação
// falavam em "Latência: 120ms", "Offline", "Lento" e, no celular, "Off/Sync/
// Slow/On" em fonte de 6,5px. Agora: "Sem internet / Lenta / Online /
// Sincronizado", o title diz "Conexão boa" ou "Conexão lenta" (sem milissegundo)
// e o texto do selo tem pelo menos 11px. A medição e o estado da conexão não
// mudam: o teste só troca o que o hook devolve.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Diagnostico = {
  isOffline: boolean;
  quality: "excellent" | "good" | "slow" | "offline";
  latency: number;
};
const diagnostico = vi.hoisted(() => ({
  atual: {
    isOffline: false,
    quality: "excellent",
    latency: 80,
  } as Diagnostico,
}));

vi.mock("@/hooks/useOnlineStatus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useOnlineStatus")>()),
  useConnectionDiagnostics: () => diagnostico.atual,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {} }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn(() => {
      const builder: any = {};
      builder.select = vi.fn(() => builder);
      builder.eq = vi.fn(() => builder);
      builder.in = vi.fn(() => builder);
      builder.or = vi.fn(() => builder);
      builder.is = vi.fn(() => builder);
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (resolve: any, reject?: any) =>
        Promise.resolve({ count: 0, error: null }).then(resolve, reject);
      return builder;
    }),
    rpc: vi.fn(() =>
      Promise.resolve({ data: { total_count: 0 }, error: null }),
    ),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    fetchExecutiveSummary: vi.fn(),
    fetchCategoryAnalytics: vi.fn(),
  }),
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));

vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ loadOrders: vi.fn() }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ loadProducts: vi.fn() }),
}));

describe("AdminLayout — selo de conexão em palavras de lojista", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    diagnostico.atual = { isOffline: false, quality: "excellent", latency: 80 };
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
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montar(currentView: View = "admin-dashboard") {
    const { AdminLayout } = await import("@/components/layouts/AdminLayout");
    await act(async () => {
      raiz.render(
        <AdminLayout currentView={currentView} onNavigate={vi.fn()}>
          <div />
        </AdminLayout>,
      );
    });
  }

  /** O selo é a pílula `cursor-help`: uma na barra lateral, outra no celular. */
  function selos(): HTMLElement[] {
    return Array.from(hospedeiro.querySelectorAll<HTMLElement>(".cursor-help"));
  }

  // O selo do cabeçalho do celular lê "Estado · Admin" (desenho Tinta); o da
  // barra lateral lê só o estado. O que este teste vigia é a PALAVRA do estado.
  function palavra(selo: HTMLElement): string {
    return (selo.textContent ?? "").trim().replace(/ · Admin$/, "");
  }

  it("mostra o selo na barra lateral e no cabeçalho do celular", async () => {
    await montar();
    expect(selos()).toHaveLength(2);
  });

  it("conexão boa: 'Online', title 'Conexão boa', sem milissegundo", async () => {
    await montar();
    for (const selo of selos()) {
      expect(palavra(selo)).toBe("Online");
      expect(selo.getAttribute("title")).toBe("Conexão boa");
    }
  });

  it("conexão 'good' (um pouco mais lenta que a ótima) também é 'Online'", async () => {
    diagnostico.atual = { isOffline: false, quality: "good", latency: 240 };
    await montar();
    for (const selo of selos()) {
      expect(palavra(selo)).toBe("Online");
      expect(selo.getAttribute("title")).toBe("Conexão boa");
    }
  });

  it("conexão lenta: 'Lenta' e title 'Conexão lenta'", async () => {
    diagnostico.atual = { isOffline: false, quality: "slow", latency: 1800 };
    await montar();
    for (const selo of selos()) {
      expect(palavra(selo)).toBe("Lenta");
      expect(selo.getAttribute("title")).toBe("Conexão lenta");
    }
  });

  it("sem internet: 'Sem internet' e title 'Sem conexão com o servidor'", async () => {
    diagnostico.atual = { isOffline: true, quality: "offline", latency: 0 };
    await montar();
    for (const selo of selos()) {
      expect(palavra(selo)).toBe("Sem internet");
      expect(selo.getAttribute("title")).toBe("Sem conexão com o servidor");
    }
  });

  it("offline mantém a explicação abaixo do cabeçalho e explica Novo banner indisponível", async () => {
    diagnostico.atual = { isOffline: true, quality: "offline", latency: 0 };
    await montar("admin-banners");
    const faixa = hospedeiro.querySelector('[role="alert"]');
    expect(faixa?.textContent).toContain(
      "Criação, edição e exclusão de dados estão temporariamente bloqueadas.",
    );
    expect(hospedeiro.querySelector("header")?.nextElementSibling).toBe(faixa);
    const novo = Array.from(hospedeiro.querySelectorAll("header button")).find(
      (b) => b.textContent?.includes("Indisponível offline"),
    ) as HTMLButtonElement;
    expect(novo.disabled).toBe(true);
    expect(novo.textContent).toContain("Indisponível offline");
    expect(
      document.getElementById(novo.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe("Disponível quando a conexão retornar.");
  });

  it("online preserva a ação Novo banner e o evento que abre o formulário", async () => {
    const abrir = vi.fn();
    window.addEventListener("admin:open-new-banner-dialog", abrir);
    try {
      await montar("admin-banners");
      const novo = Array.from(
        hospedeiro.querySelectorAll("header button"),
      ).find((b) => b.textContent === "Novo banner") as HTMLButtonElement;
      expect(novo.disabled).toBe(false);
      act(() => novo.click());
      expect(abrir).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("admin:open-new-banner-dialog", abrir);
    }
  });

  it("nenhuma palavra do selo é jargão: latência, ms, Off, Sync, Slow, Lento", async () => {
    for (const d of [
      { isOffline: false, quality: "excellent", latency: 80 },
      { isOffline: false, quality: "slow", latency: 1800 },
      { isOffline: true, quality: "offline", latency: 0 },
    ] as Diagnostico[]) {
      diagnostico.atual = d;
      await montar();
      for (const selo of selos()) {
        const texto = `${selo.textContent} ${selo.getAttribute("title")}`;
        expect(texto).not.toMatch(
          /lat[eê]ncia|\d\s*ms\b|\bOff\b|\bSync\b|\bSlow\b|\bLento\b|\bOffline\b/i,
        );
      }
    }
  });

  it("o texto do selo tem pelo menos 11px (nada de text-[7px] / [6.5px])", async () => {
    await montar();
    for (const selo of selos()) {
      // Barra lateral: o texto é o último span do selo. Cabeçalho do celular
      // (Tinta): o selo é só o texto, e o tamanho vem do span que o envolve.
      const texto = (selo.querySelector(":scope > span:last-child") ??
        selo.parentElement) as HTMLElement;
      // Nenhum `text-[Npx]` abaixo de 11 (a régua do painel, spec §7).
      const tamanhos = texto.className
        .split(/\s+/)
        .map((c) => /^text-\[([\d.]+)px\]$/.exec(c)?.[1])
        .filter((n): n is string => n !== undefined)
        .map(Number);
      expect(tamanhos.length).toBeGreaterThan(0);
      expect(Math.min(...tamanhos)).toBeGreaterThanOrEqual(11);
      // A barra lateral mantém exatamente 11px.
      if (selo.querySelector(":scope > span:last-child")) {
        expect(texto.className).toContain("text-[11px]");
      }
    }
  });

  it("sincronizado: ao voltar da queda mostra 'Sincronizado' nos dois selos e depois volta a 'Online'", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // 1) monta sem internet
      diagnostico.atual = { isOffline: true, quality: "offline", latency: 0 };
      await montar();
      for (const selo of selos()) {
        expect(palavra(selo)).toBe("Sem internet");
      }

      // 2) a internet volta: o efeito do AdminLayout acende o flash por 4s
      diagnostico.atual = {
        isOffline: false,
        quality: "excellent",
        latency: 90,
      };
      await montar();
      expect(selos()).toHaveLength(2);
      for (const selo of selos()) {
        expect(palavra(selo)).toBe("Sincronizado");
        expect(selo.getAttribute("title")).toBe("Sincronização concluída!");
      }

      // 3) passado o flash, volta ao estado normal
      await act(async () => {
        vi.advanceTimersByTime(4100);
      });
      for (const selo of selos()) {
        expect(palavra(selo)).toBe("Online");
        expect(selo.getAttribute("title")).toBe("Conexão boa");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("de 'sem internet' para 'lenta' o selo diz 'Lenta' — não acende 'Sincronizado' sem ter sincronizado nada", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      diagnostico.atual = { isOffline: true, quality: "offline", latency: 0 };
      await montar();

      // A rede existe, só está lenta: `isOffline` cai, `quality` vira "slow".
      diagnostico.atual = { isOffline: false, quality: "slow", latency: 3500 };
      await montar();

      expect(selos()).toHaveLength(2);
      for (const selo of selos()) {
        expect(palavra(selo)).toBe("Lenta");
        expect(selo.getAttribute("title")).toBe("Conexão lenta");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("o nome da loja pode quebrar e o selo fica no rodapé da barra lateral", async () => {
    await montar();
    const nome = hospedeiro.querySelector("aside .admin-lateral-loja");
    expect(nome?.textContent).toBeTruthy();
    expect(nome?.parentElement?.classList.contains("min-w-0")).toBe(true);
    const cssDaBarraLateral = readFileSync(
      "src/components/layouts/admin-barra-lateral.css",
      "utf8",
    );
    expect(cssDaBarraLateral).toMatch(
      /\.admin-lateral-loja\s*\{[^}]*overflow-wrap:\s*anywhere;/,
    );
    expect(selos()[0]?.closest("aside footer")).toBeTruthy();
  });

  it("a barra lateral não carrega mais o rótulo 'Navegação Unificada'", async () => {
    await montar();
    expect(hospedeiro.querySelector("aside")?.textContent).not.toContain(
      "Navegação Unificada",
    );
  });
});
