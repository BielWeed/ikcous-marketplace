// @vitest-environment jsdom
//
// Lote 1.5.315 (frente B): quando a leitura da configuração da loja falha na
// primeira visita sem cópia salva no aparelho (`configIndisponivel: true` no
// StoreContext), "Sobre a loja" (`AboutStoreView`) e o bloco de contato das
// políticas (`ConteudoDaPolitica`) não podem afirmar que a loja ainda não
// preencheu/cadastrou os dados. As duas telas trocam a frase por
// "Não conseguimos carregar os dados da loja agora." com um botão
// "Tentar de novo" que chama `refresh({ onlyConfig: true })`. Sem a marca
// (`false` ou `undefined`), tudo segue exatamente igual a antes.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  refresh: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => h.store,
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const cadeia = {
        select: () => cadeia,
        eq: () => cadeia,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return cadeia;
    },
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// Configuração de fábrica que o StoreContext mantém quando a leitura falha.
const CONFIG_DE_FABRICA: Record<string, unknown> = {
  storeName: undefined,
  logoUrl: undefined,
  storeCity: undefined,
  storeState: undefined,
  businessHours: undefined,
  whatsappNumber: undefined,
  storeAddress: undefined,
  originCep: undefined,
  storeDescription: undefined,
  storeSupportEmail: undefined,
};

const LOJA_COM_CONTATO: Record<string, unknown> = {
  storeName: "Ateliê da Serra",
  storeAddress: "Rua das Flores, 120 - Centro",
  whatsappNumber: "(34) 99999-9999",
  storeSupportEmail: "contato@atelie.example",
  businessHours: "Seg a Sex, 9h às 18h",
};

function definirLoja(parcial: Record<string, unknown>) {
  h.store = {
    config: CONFIG_DE_FABRICA,
    configIndisponivel: false,
    refresh: h.refresh,
    ...parcial,
  };
}

describe.each([
  {
    nome: "Sobre a loja (AboutStoreView)",
    montar: async (raiz: Root) => {
      const { AboutStoreView } = await import(
        "@/views/customer/AboutStoreView"
      );
      await act(async () => {
        raiz.render(<AboutStoreView />);
      });
    },
    escopo: (hospedeiro: HTMLDivElement) => hospedeiro,
    fraseDeVazio:
      "A loja ainda não preencheu estas informações. Volte em breve.",
    textoQuandoCarrega: "Seg a Sex, 9h às 18h",
  },
  {
    nome: "Contato nas políticas (ConteudoDaPolitica)",
    montar: async (raiz: Root) => {
      const { ConteudoDaPolitica } = await import(
        "@/components/politicas/ConteudoDaPolitica"
      );
      await act(async () => {
        raiz.render(<ConteudoDaPolitica tipo="termos" />);
      });
    },
    escopo: (hospedeiro: HTMLDivElement) =>
      hospedeiro.querySelector<HTMLElement>(
        'section[aria-labelledby="politica-contato-da-loja"]',
      ) ?? hospedeiro,
    fraseDeVazio:
      "A loja ainda não cadastrou um contato neste app. Procure a loja pelos canais em que você a conheceu.",
    textoQuandoCarrega: "Rua das Flores, 120 - Centro",
  },
])(
  "$nome — leitura da loja falhou",
  ({ montar, escopo, fraseDeVazio, textoQuandoCarrega }) => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;

    beforeEach(() => {
      vi.clearAllMocks();
      vi.stubGlobal("ResizeObserver", ObserverMudo);
      vi.stubGlobal("IntersectionObserver", ObserverMudo);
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

    const alerta = () =>
      escopo(hospedeiro).querySelector<HTMLElement>('[role="alert"]');

    const botaoTentarDeNovo = () =>
      Array.from(
        escopo(hospedeiro).querySelectorAll<HTMLButtonElement>("button"),
      ).find((b) => b.textContent?.includes("Tentar de novo")) ?? null;

    it("CONTROLE (configIndisponivel: false): loja sem dados mantém a frase original, sem alerta", async () => {
      definirLoja({ configIndisponivel: false });
      await montar(raiz);

      expect(escopo(hospedeiro).textContent).toContain(fraseDeVazio);
      expect(alerta()).toBeNull();
      expect(botaoTentarDeNovo()).toBeNull();
    });

    it("CONTROLE legado (dublê só com { config }, sem configIndisponivel): nada muda", async () => {
      h.store = { config: CONFIG_DE_FABRICA };
      await montar(raiz);

      expect(escopo(hospedeiro).textContent).toContain(fraseDeVazio);
      expect(alerta()).toBeNull();
      expect(botaoTentarDeNovo()).toBeNull();
    });

    it("leitura falhou (configIndisponivel: true): não afirma falta e mostra aviso com 'Tentar de novo'", async () => {
      definirLoja({ configIndisponivel: true });
      await montar(raiz);

      expect(escopo(hospedeiro).textContent).not.toContain(fraseDeVazio);
      expect(alerta()).not.toBeNull();
      expect(alerta()?.textContent).toContain(
        "Não conseguimos carregar os dados da loja agora.",
      );
      expect(botaoTentarDeNovo()).not.toBeNull();
    });

    it("clicar em 'Tentar de novo' chama refresh({ onlyConfig: true })", async () => {
      definirLoja({ configIndisponivel: true });
      await montar(raiz);

      const botao = botaoTentarDeNovo();
      expect(botao).not.toBeNull();
      await act(async () => {
        botao?.click();
      });

      expect(h.refresh).toHaveBeenCalledTimes(1);
      expect(h.refresh).toHaveBeenCalledWith({ onlyConfig: true });
    });

    it("quando a leitura funciona depois: aviso some e os dados da loja aparecem", async () => {
      definirLoja({ configIndisponivel: true });
      await montar(raiz);
      expect(alerta()).not.toBeNull();

      definirLoja({
        config: LOJA_COM_CONTATO,
        configIndisponivel: false,
      });
      await montar(raiz);

      expect(alerta()).toBeNull();
      expect(botaoTentarDeNovo()).toBeNull();
      expect(escopo(hospedeiro).textContent).not.toContain(fraseDeVazio);
      expect(escopo(hospedeiro).textContent).toContain(textoQuandoCarrega);
    });
  },
);
