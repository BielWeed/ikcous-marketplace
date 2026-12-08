// @vitest-environment jsdom
import type { Product } from "@/types";
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast }));

const normalizeTextSpy = vi.hoisted(() =>
  vi.fn<(t?: string | null) => string>(),
);
vi.mock("@/lib/utils", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/utils")>();
  normalizeTextSpy.mockImplementation(real.normalizeText);
  return {
    ...real,
    normalizeText: normalizeTextSpy,
  };
});

vi.mock("framer-motion", async (importOriginal) => {
  const real = await importOriginal<typeof import("framer-motion")>();
  return {
    ...real,
    Reorder: {
      Group: (props: { children: React.ReactNode }) =>
        createElement("div", null, props.children),
      Item: (props: { children: React.ReactNode }) =>
        createElement("div", null, props.children),
    },
  };
});

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { FolhaEditarVitrine } = await import(
  "@/components/admin/vitrines/FolhaEditarVitrine"
);
const { CartaoDaVitrine } = await import(
  "@/components/admin/vitrines/CartaoDaVitrine"
);
const { ordenarParaVitrine } = await import("@/lib/vitrine");

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const produto = (id: string, name: string, category = ""): Product =>
  ({
    id,
    name,
    price: 10,
    category,
    images: [],
    isActive: true,
    stock: 5,
  }) as unknown as Product;

const SECAO_BASE = {
  id: "custom_1",
  title: "Kits",
  active: true,
  isCustom: true,
  productIds: [] as string[],
};

async function renderFolha(opcoes: {
  secao?: typeof SECAO_BASE;
  produtos?: Product[];
  idsEmExibicao?: string[];
  aoFechar?: () => void;
  aoRenomear?: (t: string) => Promise<boolean>;
  aoPedirExclusao?: () => void;
  aberta?: boolean;
  travado?: boolean;
}) {
  await act(async () => {
    raiz.render(
      createElement(FolhaEditarVitrine, {
        secao: opcoes.secao ?? SECAO_BASE,
        posicao: 1,
        produtos: opcoes.produtos ?? [],
        idsEmExibicao: opcoes.idsEmExibicao ?? [],
        aoFechar: opcoes.aoFechar ?? (() => {}),
        aoRenomear: opcoes.aoRenomear ?? (async () => true),
        aoMudarQuantidade: () => {},
        aoAlternarProduto: () => {},
        aoVoltarAoAutomatico: () => {},
        aoEscolherManualmente: () => {},
        aoPedirExclusao: opcoes.aoPedirExclusao,
        aberta: opcoes.aberta ?? true,
        travado: opcoes.travado ?? false,
      }),
    );
  });
}

const campoNome = () =>
  document.querySelector<HTMLInputElement>(
    'input[name="title"]',
  ) as HTMLInputElement;

const botaoComTexto = (texto: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim() === texto,
  ) as HTMLButtonElement;

const botaoFechar = () =>
  document.querySelector<HTMLButtonElement>(
    '[aria-label="Fechar"]',
  ) as HTMLButtonElement;

const campoBusca = () =>
  document.querySelector<HTMLInputElement>(
    'input[aria-label="Buscar produto"]',
  ) as HTMLInputElement;

async function digitarNome(texto: string, esperarDebounce = true) {
  await act(async () => {
    campoNome().dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campoNome(), texto);
    campoNome().dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (esperarDebounce) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });
  }
}

async function blurNome() {
  await act(async () => {
    campoNome().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

async function clicar(el: HTMLElement) {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Item 1 — nomePendente obsoleto em FolhaEditarVitrine", () => {
  it("limpa nomePendente, resultadoSemUso e falhouNome ao restaurar campo após blur com título vazio", async () => {
    const aoRenomear = vi.fn(async () => false);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("Nome Que Falha");
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    await digitarNome("   ", false);
    await blurNome();

    expect(toast.error).toHaveBeenCalledWith(
      "Informe um título para a vitrine",
    );
    expect(campoNome().value).toBe("Kits");
    expect(document.querySelector('[role="alert"]')).toBeNull();

    // Tocar em Concluir agora deve fechar sem reenviar o nome falho antigo
    await clicar(botaoComTexto("Concluir"));
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("limpa nomePendente, resultadoSemUso e falhouNome quando secao.title muda externamente", async () => {
    const aoRenomear = vi.fn(async () => false);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("Nome Que Falha", false);
    await blurNome();
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    // Conflito otimista / Realtime atualiza o título externamente
    await renderFolha({
      secao: { ...SECAO_BASE, title: "Titulo Externo" },
      aoRenomear,
      aoFechar,
    });

    expect(campoNome().value).toBe("Titulo Externo");
    expect(document.querySelector('[role="alert"]')).toBeNull();

    await clicar(botaoComTexto("Concluir"));
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("NÃO limpa nomePendente quando secao.title continua igual após falha de rede (preserva retry)", async () => {
    const aoRenomear = vi
      .fn<(t: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("Nome Retry", false);
    await blurNome();
    expect(aoRenomear).toHaveBeenCalledTimes(1);

    // Re-render com mesmo título (falha de rede não mudou secao.title)
    await renderFolha({ secao: { ...SECAO_BASE }, aoRenomear, aoFechar });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();

    // 1º Concluir consome resultadoSemUso
    await clicar(botaoComTexto("Concluir"));
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(aoFechar).not.toHaveBeenCalled();

    // 2º Concluir tenta novamente o mesmo nome
    await clicar(botaoComTexto("Concluir"));
    expect(aoRenomear).toHaveBeenCalledTimes(2);
    expect(aoRenomear).toHaveBeenLastCalledWith("Nome Retry");
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });
});

describe("Item 2 — Fechar por X/véu/Esc/Voltar descarta sem gravar nem dar toast", () => {
  it("pointerdown no X seguido de blur com texto alterado descarta sem chamar aoRenomear", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("Rascunho Nao Salvo", false);
    await act(async () => {
      botaoFechar().dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true }),
      );
    });
    await blurNome();
    await clicar(botaoFechar());

    expect(aoRenomear).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("pointerdown no X seguido de blur com campo vazio descarta sem toast de erro", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("", false);
    await act(async () => {
      botaoFechar().dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true }),
      );
    });
    await blurNome();
    await clicar(botaoFechar());

    expect(aoRenomear).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("durante saída de 320ms (aberta=false), blur tardio ou debounce de 200ms são ignorados", async () => {
    const getComputedOriginal = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const estilo = getComputedOriginal(el, pseudo);
      if (
        el instanceof Element &&
        el.hasAttribute("data-folha-inferior") &&
        el.getAttribute("data-state") === "closed"
      ) {
        return { ...estilo, animationName: "fadeOut" } as CSSStyleDeclaration;
      }
      return estilo;
    });

    const aoRenomear = vi.fn(async () => true);
    await renderFolha({ aoRenomear, aberta: true });

    await digitarNome("Texto Durante Saida", false);
    // Pai inicia fechamento (Esc / Voltar / X) passando aberta=false, mantendo montada pela animação
    await renderFolha({ aoRenomear, aberta: false });
    await blurNome();

    await act(async () => {
      await new Promise((r) => setTimeout(r, 250));
    });

    expect(aoRenomear).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("folha aberta mantém auto-save no debounce de 200ms e blur interno normalmente", async () => {
    const aoRenomear = vi.fn(async () => true);
    await renderFolha({ aoRenomear, aberta: true });

    await digitarNome("Salvo Auto", true);
    expect(aoRenomear).toHaveBeenCalledWith("Salvo Auto");

    await digitarNome("", false);
    // Clique em outro elemento interno da folha (não X/véu)
    await act(async () => {
      campoBusca().dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true }),
      );
    });
    await blurNome();
    expect(toast.error).toHaveBeenCalledWith(
      "Informe um título para a vitrine",
    );
  });

  it("gesto cancelado no X (soltou fora sem click): Concluir salva o nome novo visível", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("Kits de Natal", false);
    await act(async () => {
      botaoFechar().dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true }),
      );
    });
    await blurNome();
    // Soltou fora do X (sem click no X -> folha continua aberta)
    await act(async () => {
      window.dispatchEvent(
        new Event("pointerup", { bubbles: true, cancelable: true }),
      );
    });
    expect(aoRenomear).not.toHaveBeenCalled();
    expect(aoFechar).not.toHaveBeenCalled();

    // Clicar em Concluir em seguida deve salvar "Kits de Natal" e fechar
    await clicar(botaoComTexto("Concluir"));
    expect(aoRenomear).toHaveBeenCalledTimes(1);
    expect(aoRenomear).toHaveBeenCalledWith("Kits de Natal");
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("gesto cancelado no X com campo vazio: Concluir valida, mostra toast e restaura sem fechar", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    await digitarNome("", false);
    await act(async () => {
      botaoFechar().dispatchEvent(
        new Event("pointerdown", { bubbles: true, cancelable: true }),
      );
    });
    await blurNome();
    await act(async () => {
      window.dispatchEvent(
        new Event("pointerup", { bubbles: true, cancelable: true }),
      );
    });
    expect(toast.error).not.toHaveBeenCalled();

    await clicar(botaoComTexto("Concluir"));
    expect(toast.error).toHaveBeenCalledWith(
      "Informe um título para a vitrine",
    );
    expect(campoNome().value).toBe("Kits");
    expect(aoRenomear).not.toHaveBeenCalled();
    expect(aoFechar).not.toHaveBeenCalled();
  });

  it("arrasto curto ou cancelado na alça não trava auto-save nem Concluir", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    const alca = document.querySelector<HTMLElement>(
      '[data-testid="folha-alca"]',
    ) as HTMLElement;
    expect(alca).not.toBeNull();

    // Inicia gesto na alça e faz arrasto curto (30px <= 64px) -> folha volta sem fechar
    await act(async () => {
      alca.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          clientY: 100,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientY: 130,
        }),
      );
      window.dispatchEvent(
        new MouseEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          clientY: 130,
        }),
      );
    });
    expect(aoFechar).not.toHaveBeenCalled();

    // Digitar e esperar debounce de 200ms funciona imediatamente (sem ficar preso)
    await digitarNome("Pós Arrasto Curto", true);
    expect(aoRenomear).toHaveBeenCalledWith("Pós Arrasto Curto");

    await clicar(botaoComTexto("Concluir"));
    expect(aoFechar).toHaveBeenCalledTimes(1);
  });

  it("arrasto cancelado na alça seguida de blur sem voltar ao campo respeita janela de saída e destrava só se continuar aberta", async () => {
    const aoRenomear = vi.fn(async () => true);
    const aoFechar = vi.fn();
    await renderFolha({ aoRenomear, aoFechar });

    const alca = document.querySelector<HTMLElement>(
      '[data-testid="folha-alca"]',
    ) as HTMLElement;
    await act(async () => {
      alca.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          clientY: 100,
        }),
      );
    });
    await blurNome();
    await act(async () => {
      window.dispatchEvent(
        new MouseEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          clientY: 120,
        }),
      );
    });
    // Aguardar janela MS_DA_SAIDA (>260ms) mantendo folha aberta
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    await digitarNome("Novo Após Janela", false);
    await blurNome();
    expect(aoRenomear).toHaveBeenCalledWith("Novo Após Janela");
  });
});

describe("Item 3 (FolhaEditarVitrine) — Botão Excluir desabilitado quando travado ou salvando", () => {
  it("Excluir fica disabled quando travado=true", async () => {
    await renderFolha({ aoPedirExclusao: vi.fn(), travado: true });
    expect(botaoComTexto("Excluir").disabled).toBe(true);
  });

  it("Excluir fica disabled enquanto Concluir está salvando", async () => {
    let resolver!: (ok: boolean) => void;
    const aoRenomear = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolver = r;
        }),
    );
    await renderFolha({ aoPedirExclusao: vi.fn(), aoRenomear });
    await digitarNome("Novo", false);
    await blurNome();

    await act(async () => {
      botaoComTexto("Concluir").click();
    });
    expect(botaoComTexto("Excluir").disabled).toBe(true);

    await act(async () => {
      resolver(true);
    });
  });
});

describe("Item 4 — Escala 3.000+ produtos (pré-normalização síncrona + Map + ordenarParaVitrine)", () => {
  it("pré-normaliza produtos 1x e mantém busca síncrona para 3.000 produtos sem re-normalizar por tecla", async () => {
    const catalogo = Array.from({ length: 3000 }, (_, i) =>
      produto(
        `p${i + 1}`,
        i === 2999 ? "Aliança Especial Ouro" : `Produto Genérico ${i + 1}`,
        i === 2999 ? "Joalheria" : "Geral",
      ),
    );
    await renderFolha({
      produtos: catalogo,
      idsEmExibicao: ["p10", "p3000"],
      secao: { ...SECAO_BASE, productIds: ["p10", "p3000"] },
    });

    // Montagem inicial normalizou os 3.000 produtos (nome + categoria = 6.000 chamadas)
    expect(normalizeTextSpy).toHaveBeenCalledTimes(6000);
    normalizeTextSpy.mockClear();

    // Digitação síncrona: imediatamente após o input (sem timer), lista já filtrou!
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campoBusca(), "alianca");
      campoBusca().dispatchEvent(new Event("input", { bubbles: true }));
    });

    const visiveis = [...document.querySelectorAll("[data-produto-id]")].map(
      (el) => el.getAttribute("data-produto-id"),
    );
    expect(visiveis).toEqual(["p3000"]);
    // Badge de posição 2 (p3000 está na posição 1 de idsEmExibicao -> exibe "2")
    expect(
      document.querySelector('[data-produto-id="p3000"]')?.textContent,
    ).toContain("2");
    // Normalizou APENAS a string digitada ("alianca"), não os 3.000 produtos!
    expect(normalizeTextSpy).toHaveBeenCalledTimes(1);

    // Segunda tecla
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campoBusca(), "alianca especial");
      campoBusca().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(normalizeTextSpy).toHaveBeenCalledTimes(2);
  });

  it("ordenarParaVitrine pré-computa disponibilidade O(N) em vez de O(N log N) no comparador", () => {
    let leiturasDeVariants = 0;
    const itens = Array.from({ length: 200 }, (_, i) => {
      const item = {
        id: `id-${String(i).padStart(3, "0")}`,
        stock: i % 2 === 0 ? 5 : 0,
        createdTime: i,
      } as {
        id: string;
        stock: number;
        createdTime: number;
        variants?: readonly {
          name: string;
          active: boolean;
          stockIncrement?: number;
        }[];
      };
      Object.defineProperty(item, "variants", {
        get() {
          leiturasDeVariants += 1;
          return undefined;
        },
      });
      return item;
    });

    const ordenados = ordenarParaVitrine(itens);
    expect(ordenados[0].stock).toBe(5);
    expect(ordenados.at(-1)?.stock).toBe(0);
    // Com pré-computação antes do sort, cada item é lido exatamente 1 vez (200),
    // nunca > 200 (O(N log N) seria > 1.000 leituras).
    expect(leiturasDeVariants).toBe(200);
  });
});

describe("Item 6 (CartaoDaVitrine) — pointer-events na linha de Layout sem alterar aria-label", () => {
  it("wrapper da linha de Layout tem pointer-events-none e botões têm pointer-events-auto e aria-label exato", async () => {
    await act(async () => {
      raiz.render(
        createElement(CartaoDaVitrine, {
          secao: { ...SECAO_BASE, layout: "padrao" },
          indice: 0,
          total: 1,
          produtosEmExibicao: [],
          aoAbrir: () => {},
          aoAlternarAtiva: () => {},
          aoMover: () => {},
          aoSoltar: () => {},
          aoAlterarLayout: () => {},
          travado: false,
        }),
      );
    });

    for (const rotulo of [
      "Layout Padrão",
      "Layout Compacto",
      "Layout Lateral",
      "Layout Lateral em duas fileiras",
    ]) {
      const btn = document.querySelector<HTMLButtonElement>(
        `[aria-label="${rotulo}"]`,
      );
      expect(btn).not.toBeNull();
      expect(btn?.className).toContain("pointer-events-auto");
      expect(btn?.parentElement?.className).toContain("pointer-events-none");
    }
  });
});
