// @vitest-environment jsdom
//
// Regressão (achado #6 — guias "?" das seções): `camadaAberta` e o desvio de
// Voltar incluíam apenas `showHelpModal` (o "?" do topo), deixando de fora
// `showPhotoGuide` (Fotos) e `expandedHelp` (Essencial, Variações, Custo e
// lucro). Com um desses 4 guias aberto, o Voltar físico do celular caía no
// `popstate` do App: saía do cadastro quando o formulário estava limpo, ou
// abria "Alterações Não Salvas" por cima da ajuda quando estava sujo.
import {
  type ComponentType,
  type ReactNode,
  act,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(true),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: vi.fn(),
    fetchProduct: vi.fn(),
  }),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({
    categories: [{ id: "cat-1", name: "Geral", slug: "geral" }],
    addCategory: vi.fn(),
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingCoverage: "national" } }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: { rpc: mocks.rpc } }));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("sonner", () => ({
  toast: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const botaoPorTexto = (texto: string) =>
  [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;

const esperar = (ms = 40) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

const placar = {
  popstates: 0,
  saiuDoCadastro: false,
  pendenteDeDescarte: false,
  desvioVigente: null as (() => void) | null,
  sujo: false,
};

type PropsDaTela = {
  userId: string;
  onNavigate: () => void;
  onSetDirty: (sujo: boolean) => void;
  onSetBackOverride: (fn: (() => void) | null) => void;
};

function HospedeiroDoApp({ Tela }: { Tela: ComponentType<PropsDaTela> }) {
  const [desvio, setDesvio] = useState<(() => void) | null>(null);
  const desvioRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    desvioRef.current = desvio;
    placar.desvioVigente = desvio;
  }, [desvio]);
  const aoSujar = useCallback((sujo: boolean) => {
    placar.sujo = sujo;
  }, []);
  useEffect(() => {
    const aoVoltar = () => {
      placar.popstates += 1;
      if (desvioRef.current) {
        desvioRef.current();
        return;
      }
      if (placar.sujo) {
        placar.pendenteDeDescarte = true;
      } else {
        placar.saiuDoCadastro = true;
      }
    };
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, []);
  return (
    <Tela
      userId="u-teste"
      onNavigate={vi.fn()}
      onSetDirty={aoSujar}
      onSetBackOverride={setDesvio}
    />
  );
}

const GUIAS_DAS_SECOES = [
  {
    secao: "Fotos",
    secaoParaExpandir: null as string | null,
    seletorBotao: 'button[aria-label="Guia de Fotos do Produto"]',
    titulo: "Guia de Fotos do Produto",
  },
  {
    secao: "Essencial",
    secaoParaExpandir: null as string | null,
    seletorBotao: 'button[aria-label="Guia de Cadastro e Informações"]',
    titulo: "Guia de Cadastro e Informações",
  },
  {
    secao: "Variações",
    secaoParaExpandir: "Variações",
    seletorBotao: 'button[title="Ajuda / Guia de Variações"]',
    titulo: "Como usar as Variações",
  },
  {
    secao: "Custo e lucro",
    secaoParaExpandir: "Custo e lucro",
    seletorBotao: 'button[title="Ajuda / Guia de Precificação"]',
    titulo: "Guia de Custos e Margens",
  },
] as const;

describe("AdminProductFormView — Voltar físico fecha só o guia '?' da seção", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    placar.popstates = 0;
    placar.saiuDoCadastro = false;
    placar.pendenteDeDescarte = false;
    placar.desvioVigente = null;
    placar.sujo = false;
    mocks.rpc.mockResolvedValue({ data: { encontrado: false }, error: null });
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => {
        armazem.set(c, v);
      },
      removeItem: (c: string) => {
        armazem.delete(c);
      },
    });
    // Pilha real: lista de produtos -> cadastro do produto, para que um
    // `history.back()` sem entrada da camada dispare `popstate` no jsdom.
    window.history.replaceState(
      { view: "admin-products" },
      "",
      "/admin-products",
    );
    window.history.pushState(
      { view: "admin-product-form" },
      "",
      "/admin-product-form",
    );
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
    vi.restoreAllMocks();
  });

  async function montar(sujar: boolean) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(<HospedeiroDoApp Tela={AdminProductFormView} />);
    });
    await esperar();
    if (sujar) {
      await act(async () => {
        digitar("product-name", "Camiseta mexida");
        await new Promise((r) => setTimeout(r, 300));
      });
      expect(placar.sujo).toBe(true);
    }
  }

  function dialogoComTitulo(titulo: string) {
    return (
      [...document.body.querySelectorAll('[role="dialog"]')].find((d) =>
        d.textContent?.includes(titulo),
      ) ?? null
    );
  }

  async function abrirGuia(guia: (typeof GUIAS_DAS_SECOES)[number]) {
    if (guia.secaoParaExpandir) {
      await act(async () => {
        botaoPorTexto(guia.secaoParaExpandir ?? "")?.click();
      });
      await esperar();
    }
    const botao = document.querySelector<HTMLButtonElement>(guia.seletorBotao);
    expect(botao).not.toBeNull();
    await act(async () => {
      botao!.click();
    });
    await esperar();
    expect(dialogoComTitulo(guia.titulo)).not.toBeNull();
  }

  it.each(GUIAS_DAS_SECOES)(
    "com formulário limpo, Voltar físico fecha só o guia de $secao e mantém o cadastro",
    async (guia) => {
      await montar(false);
      await abrirGuia(guia);

      expect(window.history.state).toMatchObject({
        view: "admin-product-form",
        modal: "produto",
      });
      expect(placar.desvioVigente).toBeInstanceOf(Function);

      await act(async () => {
        window.history.back();
      });
      await vi.waitFor(() => expect(dialogoComTitulo(guia.titulo)).toBeNull(), {
        timeout: 3000,
      });

      expect(placar.popstates).toBe(1);
      expect(placar.saiuDoCadastro).toBe(false);
      expect(placar.pendenteDeDescarte).toBe(false);
      expect(document.getElementById("product-name")).not.toBeNull();
      expect(window.history.state).toMatchObject({
        view: "admin-product-form",
      });
      expect(window.history.state?.modal).toBeUndefined();
      expect(placar.desvioVigente).toBeNull();
    },
  );

  it.each(GUIAS_DAS_SECOES)(
    "com formulário sujo, Voltar físico fecha só o guia de $secao sem abrir 'Alterações Não Salvas'",
    async (guia) => {
      await montar(true);
      await abrirGuia(guia);

      await act(async () => {
        window.history.back();
      });
      await vi.waitFor(() => expect(dialogoComTitulo(guia.titulo)).toBeNull(), {
        timeout: 3000,
      });

      expect(placar.popstates).toBe(1);
      expect(placar.pendenteDeDescarte).toBe(false);
      expect(placar.saiuDoCadastro).toBe(false);
      expect(
        (document.getElementById("product-name") as HTMLInputElement).value,
      ).toBe("Camiseta mexida");
      expect(placar.desvioVigente).toBeNull();
    },
  );

  it.each(GUIAS_DAS_SECOES)(
    "fechar o guia de $secao pelo botão 'Entendi' com formulário sujo devolve o histórico sem abrir descarte",
    async (guia) => {
      await montar(true);
      await abrirGuia(guia);
      expect(window.history.state).toMatchObject({ modal: "produto" });

      await act(async () => {
        botaoPorTexto("Entendi")?.click();
      });
      await vi.waitFor(() => expect(dialogoComTitulo(guia.titulo)).toBeNull(), {
        timeout: 3000,
      });
      await vi.waitFor(() => expect(placar.desvioVigente).toBeNull(), {
        timeout: 3000,
      });

      expect(placar.popstates).toBe(1);
      expect(placar.pendenteDeDescarte).toBe(false);
      expect(window.history.state?.modal).toBeUndefined();
      expect(placar.desvioVigente).toBeNull();
    },
  );
});
