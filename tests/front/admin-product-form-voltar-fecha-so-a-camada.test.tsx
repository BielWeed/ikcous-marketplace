// @vitest-environment jsdom
//
// Na tela do produto, o Voltar do celular com "Ver app" (ou a ajuda, o
// recorte, o leitor de código) aberto tirava a lojista da tela e caía na lista
// de produtos. Agora a camada aberta empurra uma entrada de histórico própria
// (mesmo esquema da tela de Banners): o Voltar fecha SÓ a camada e o
// formulário continua; fechar pelo botão da camada devolve a entrada.
import { act } from "react";
import type { ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetchProduct: vi.fn(),
  uploadProductImages: vi.fn(),
  recorteSalvo: vi.fn(),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({
    addProduct: vi.fn(),
    updateProduct: vi.fn(),
    upsertVariants: vi.fn().mockResolvedValue(true),
    deleteVariants: vi.fn().mockResolvedValue(undefined),
    uploadProductImages: mocks.uploadProductImages,
    fetchProduct: mocks.fetchProduct,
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
    success: mocks.recorteSalvo,
    error: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
  },
}));

// A prévia pesada não importa aqui: só se ela está aberta ou não.
vi.mock("@/components/admin/PhoneSimulator", () => ({
  PhoneSimulator: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="previa">
      <button type="button" onClick={onClose}>
        Fechar prévia
      </button>
    </div>
  ),
}));

// O leitor de câmera de verdade precisa de câmera e de módulo pesado: aqui só
// importa se ele está aberto ou não.
vi.mock("@/components/admin/pdv/LeitorDeCodigo", () => ({
  LeitorDeCodigo: ({ aoFechar }: { aoFechar: () => void }) => (
    <div data-testid="duble-leitor">
      <button type="button" onClick={aoFechar}>
        Fechar leitor
      </button>
    </div>
  ),
}));

// O canvas pertence aos testes do editor; aqui exercitamos o envio real do formulário.
vi.mock("@/components/ui/custom/ImageAdjuster", () => ({
  ImageAdjuster: ({
    onConfirm,
    isSubmitting,
  }: {
    onConfirm: (blob: Blob) => void;
    isSubmitting: boolean;
  }) => (
    <div data-testid="recorte" data-enviando={isSubmitting}>
      <button
        type="button"
        onClick={() => onConfirm(new Blob(["recorte"], { type: "image/webp" }))}
      >
        Confirmar recorte
      </button>
    </div>
  ),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const botaoPorTexto = (texto: string) =>
  [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;

const esperar = (ms = 20) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });

describe("AdminProductFormView — Voltar do celular fecha só a camada aberta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let overrideAtual: (() => void) | null = null;
  // Imita o `setBackOverride` (useState) do App: recebe `() => fn`.
  const onSetBackOverride = vi.fn((fn: unknown) => {
    overrideAtual =
      typeof fn === "function"
        ? (fn as () => (() => void) | null)()
        : (fn as (() => void) | null);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    overrideAtual = null;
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
    window.history.replaceState(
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

  async function montar(productId?: string) {
    const { AdminProductFormView } = await import(
      "@/views/admin/AdminProductFormView"
    );
    await act(async () => {
      raiz.render(
        <AdminProductFormView
          productId={productId}
          userId="u-teste"
          onNavigate={vi.fn()}
          onSetDirty={vi.fn()}
          onSetBackOverride={onSetBackOverride}
        />,
      );
    });
    await esperar();
  }

  it("variação recebe o foco, contém Tab e fecha por Escape devolvendo o foco", async () => {
    await montar();
    const origem = botaoPorTexto("+ Novo");
    expect(origem).toBeTruthy();
    origem!.focus();
    await act(async () => origem!.click());
    await esperar();
    const dialogo = document.querySelector<HTMLElement>(
      '[aria-labelledby="titulo-da-variacao"]',
    )!;
    expect(dialogo.contains(document.activeElement)).toBe(true);
    const controles = [
      ...dialogo.querySelectorAll<HTMLElement>(
        "button, input, select, textarea, a[href], [tabindex]",
      ),
    ].filter(
      (el) =>
        el.tabIndex >= 0 &&
        !el.matches(":disabled") &&
        !el.closest("[hidden], [inert]"),
    );
    const primeiro = controles[0];
    const ultimo = controles[controles.length - 1];
    for (const [alvo, shiftKey, destino] of [
      [ultimo, false, primeiro],
      [primeiro, true, ultimo],
    ] as const) {
      alvo.focus();
      const evento = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        alvo.dispatchEvent(evento);
      });
      expect(evento.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(destino);
    }
    await act(async () => {
      primeiro.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await esperar(400);
    expect(
      document.querySelector('[aria-labelledby="titulo-da-variacao"]'),
    ).toBeNull();
    expect(document.activeElement).toBe(origem);
  });

  const FOTO = "https://fotos.fixture.invalid/original.webp";
  const RECORTADA = "https://fotos.fixture.invalid/recortada.webp";
  const recorte = () => document.querySelector('[data-testid="recorte"]');
  async function abrirRecorte() {
    mocks.fetchProduct.mockResolvedValue({
      id: "produto-fixture",
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 10,
      sold: 0,
      category: "Geral",
      images: [FOTO],
      variants: [],
      isActive: true,
    });
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    await montar("produto-fixture");
    await act(async () => {
      (
        document.querySelector(
          'button[title="Ajustar e Cortar"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(recorte()).not.toBeNull();
    expect(overrideAtual).toBeInstanceOf(Function);
  }

  it("Voltar sem envio fecha só o recorte e permite ajustar novamente a foto", async () => {
    await abrirRecorte();
    await voltarFisico();

    expect(recorte()).toBeNull();
    expect(overrideAtual).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(mocks.uploadProductImages).not.toHaveBeenCalled();
    await act(async () => {
      (
        document.querySelector(
          'button[title="Ajustar e Cortar"]',
        ) as HTMLButtonElement
      ).click();
    });
    expect(recorte()).not.toBeNull();
  });

  it("Voltar durante o envio mantém o recorte aberto e a foto só é trocada uma vez", async () => {
    let concluir!: (urls: string[]) => void;
    mocks.uploadProductImages.mockReturnValue(
      new Promise<string[]>((resolve) => {
        concluir = resolve;
      }),
    );
    await abrirRecorte();
    // Guarda também o desvio anterior ao render do envio: o ref deve valer
    // imediatamente, sem depender de registrar outro callback no App.
    const voltar = overrideAtual;
    await act(async () => {
      botaoPorTexto("Confirmar recorte")?.click();
      voltar?.();
    });
    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(recorte()).not.toBeNull();
    expect(recorte()?.getAttribute("data-enviando")).toBe("true");

    await voltarFisico();
    expect(recorte()).not.toBeNull();
    // O Voltar engolido gastou a entrada da camada: ela volta ao topo, senão
    // o Voltar seguinte (envio que falhou) sairia do cadastro.
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(document.querySelector(`img[src="${FOTO}"]`)).not.toBeNull();
    expect(document.querySelector(`img[src="${RECORTADA}"]`)).toBeNull();
    await act(async () => {
      concluir([RECORTADA]);
    });
    await esperar(60);
    expect(recorte()).toBeNull();
    expect(document.querySelector(`img[src="${FOTO}"]`)).toBeNull();
    expect(
      document.querySelectorAll(
        `[data-testid="foto-em-foco"] img[src="${RECORTADA}"]`,
      ),
    ).toHaveLength(1);
    expect(
      document
        .querySelector('[data-testid="foto-em-foco"]')
        ?.getAttribute("aria-label"),
    ).toBe("Foto 1 de 1");
    expect(mocks.uploadProductImages).toHaveBeenCalledTimes(1);
    expect(mocks.recorteSalvo).toHaveBeenCalledTimes(1);
  });

  const previaAberta = () =>
    document.querySelector('[data-testid="previa"]') !== null;

  it("abrir 'Ver app' empurra uma entrada própria e registra o Voltar", async () => {
    await montar();
    expect(overrideAtual).toBeNull();

    await act(async () => {
      botaoPorTexto("Ver app")?.click();
    });

    expect(previaAberta()).toBe(true);
    expect(window.history.state).toMatchObject({
      view: "admin-product-form",
      modal: "produto",
    });
    expect(window.location.pathname).toBe("/admin-product-form");
    expect(overrideAtual).toBeInstanceOf(Function);
  });

  it("Voltar do celular (o navegador já fez o pop) fecha a prévia e o formulário continua", async () => {
    await montar();
    await act(async () => {
      botaoPorTexto("Ver app")?.click();
    });
    const voltar = vi.spyOn(window.history, "back");

    // O navegador tira a entrada da camada sozinho, antes do override rodar.
    window.history.replaceState({ view: "admin-product-form" }, "");
    await act(async () => {
      overrideAtual?.();
    });
    await esperar();

    expect(previaAberta()).toBe(false);
    expect(document.getElementById("product-name")).not.toBeNull();
    // Não consome mais nenhuma entrada (senão sairia da tela).
    expect(voltar).not.toHaveBeenCalled();
    expect(overrideAtual).toBeNull();
  });

  it("fechar pelo botão da prévia devolve a entrada de histórico sem sair da tela", async () => {
    await montar();
    await act(async () => {
      botaoPorTexto("Ver app")?.click();
    });
    const voltar = vi.spyOn(window.history, "back");

    await act(async () => {
      botaoPorTexto("Fechar prévia")?.click();
    });
    await esperar();

    expect(previaAberta()).toBe(false);
    expect(voltar).toHaveBeenCalledTimes(1);
    expect(document.getElementById("product-name")).not.toBeNull();
  });
  // As janelas do formulário (variação, grade, categoria) também são camadas:
  // antes o Voltar com uma delas aberta deixava o App abrir "Alterações Não
  // Salvas" ATRÁS da janela (z-50 < z-[100]) e o toque ficava travado.
  const abrirVariacoes = async () => {
    await act(async () => {
      botaoPorTexto("Variações")?.click();
    });
    await esperar();
  };
  const voltarFisico = async () => {
    // O navegador tira a entrada da camada sozinho, antes do override rodar.
    window.history.replaceState({ view: "admin-product-form" }, "");
    await act(async () => {
      overrideAtual?.();
    });
    await esperar(60);
  };
  // A janela sai com animação de saída (framer-motion): espera ela sumir.
  const esperarSumir = async (achar: () => unknown) => {
    for (let i = 0; i < 40 && achar() !== null; i++) await esperar(50);
  };
  const janelaDeVariacao = () => document.getElementById("titulo-da-variacao");
  const janelaDaGrade = () => document.getElementById("titulo-da-grade");
  const folhaDeCategoria = () =>
    [...document.body.querySelectorAll('[role="dialog"]')].find((d) =>
      d.textContent?.includes("Onde este produto aparece na loja"),
    ) ?? null;

  it("Voltar com 'Nova variação' aberta fecha só a janela e não deixa desvio sobrando (o próximo Voltar já é do App)", async () => {
    await montar();
    await abrirVariacoes();
    await act(async () => {
      botaoPorTexto("+ Novo")?.click();
    });
    await esperar();

    expect(janelaDeVariacao()).not.toBeNull();
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(overrideAtual).toBeInstanceOf(Function);
    const voltar = vi.spyOn(window.history, "back");

    await voltarFisico();
    await esperarSumir(janelaDeVariacao);

    expect(janelaDeVariacao()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltar).not.toHaveBeenCalled();
    // Sem desvio sobrando: o próximo Voltar é o do App (sair do cadastro).
    expect(overrideAtual).toBeNull();
  });

  it("Voltar fecha a variação e, ao reabrir, a janela volta limpa e o Voltar volta a valer", async () => {
    await montar();
    await abrirVariacoes();
    await act(async () => {
      botaoPorTexto("+ Novo")?.click();
    });
    await esperar();
    await voltarFisico();
    await esperarSumir(janelaDeVariacao);
    expect(janelaDeVariacao()).toBeNull();
    // Reabrir depois do Voltar abre uma janela de variação NOVA e de pé.
    await act(async () => {
      botaoPorTexto("+ Novo")?.click();
    });
    await esperar();
    expect(janelaDeVariacao()?.textContent).toBe("Nova variação");
    expect(overrideAtual).toBeInstanceOf(Function);
  });

  function digitarNaCamada(id: string, texto: string) {
    const campo = document.getElementById(id) as HTMLInputElement;
    expect(campo).toBeInstanceOf(HTMLInputElement);
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    expect(campo.value).toBe(texto);
    return campo;
  }

  it.each(["Esc", "Voltar"] as const)(
    "%s protege o texto da variação até confirmar o descarte",
    async (atalho) => {
      await montar();
      await abrirVariacoes();
      const abrir = async () => {
        await act(async () => botaoPorTexto("+ Novo")!.click());
        await esperar();
        const campo = document.getElementById(
          "variant-sku",
        ) as HTMLInputElement;
        campo.closest("details")!.open = true;
        return campo;
      };
      const texto = "CAMISETA-AZUL";
      const campo = await abrir();
      act(() => digitarNaCamada("variant-sku", texto));
      const apertar = async (alvo: Element) => {
        if (atalho === "Esc") {
          act(() =>
            alvo.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
                cancelable: true,
              }),
            ),
          );
        } else {
          await voltarFisico();
        }
      };
      const perguntaAberta = () =>
        document.querySelector('[role="alertdialog"]');
      // Esc/Voltar pode chegar antes de o campo entregar a digitação ao pai.
      await apertar(campo);
      const pergunta = perguntaAberta();
      if (!pergunta) {
        await esperarSumir(janelaDeVariacao);
        // Diagnóstico da regressão: reabrir não recupera o rascunho.
        expect((await abrir()).value).toBe(texto);
      }
      expect(pergunta?.textContent).toContain("Descartar o que você escreveu?");
      expect(campo.value).toBe(texto);
      // O Voltar físico gastou a entrada da camada: ela volta ao topo, senão
      // o Voltar seguinte sairia do cadastro (molde: o teste da grade).
      if (atalho === "Voltar")
        expect(window.history.state?.modal).toBe("produto");
      // 2º Esc/Voltar com a pergunta aberta vale "Continuar editando": fecha
      // só a pergunta, a janela da variação e o texto continuam.
      await apertar(botaoPorTexto("Continuar editando")!);
      expect(perguntaAberta()).toBeNull();
      expect(janelaDeVariacao()).not.toBeNull();
      expect(campo.value).toBe(texto);
      // Reabre a pergunta para seguir até o descarte confirmado.
      await apertar(campo);
      expect(perguntaAberta()?.textContent).toContain(
        "Descartar o que você escreveu?",
      );
      act(() => botaoPorTexto("Descartar")!.click());
      await esperarSumir(janelaDeVariacao);
      expect(janelaDeVariacao()).toBeNull();
      expect((await abrir()).value).toBe("");
    },
  );

  // O botão "Cancelar" da janela fechava direto e perdia o texto: agora segue
  // a mesma regra do Esc/Voltar acima.
  const cancelarDaVariacao = () =>
    [
      ...(janelaDeVariacao()
        ?.closest('[role="dialog"]')
        ?.querySelectorAll("button") ?? []),
    ].find((b) => b.textContent?.trim() === "Cancelar") as
      | HTMLButtonElement
      | undefined;

  it("Cancelar da variação sem nada digitado fecha direto", async () => {
    await montar();
    await abrirVariacoes();
    await act(async () => botaoPorTexto("+ Novo")!.click());
    await esperar();
    act(() => cancelarDaVariacao()!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await esperarSumir(janelaDeVariacao);
    expect(janelaDeVariacao()).toBeNull();
  });

  it("Cancelar da variação com texto ainda no campo pergunta; Continuar mantém, Descartar perde", async () => {
    await montar();
    await abrirVariacoes();
    const abrir = async () => {
      await act(async () => botaoPorTexto("+ Novo")!.click());
      await esperar();
      const campo = document.getElementById("variant-sku") as HTMLInputElement;
      campo.closest("details")!.open = true;
      return campo;
    };
    const texto = "CAMISETA-AZUL";
    const campo = await abrir();
    act(() => digitarNaCamada("variant-sku", texto));

    act(() => cancelarDaVariacao()!.click());
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Descartar o que você escreveu?");
    expect(janelaDeVariacao()).not.toBeNull();
    act(() => botaoPorTexto("Continuar editando")!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(janelaDeVariacao()).not.toBeNull();
    expect(campo.value).toBe(texto);

    act(() => cancelarDaVariacao()!.click());
    act(() => botaoPorTexto("Descartar")!.click());
    await esperarSumir(janelaDeVariacao);
    expect(janelaDeVariacao()).toBeNull();
    expect((await abrir()).value).toBe("");
  });

  it("Voltar com a grade aberta fecha só a grade e o formulário continua", async () => {
    await montar();
    await abrirVariacoes();
    await act(async () => {
      (
        document.querySelector('[data-testid="abrir-grade"]') as HTMLElement
      )?.click();
    });
    await esperar();

    expect(janelaDaGrade()).not.toBeNull();
    expect(overrideAtual).toBeInstanceOf(Function);
    const voltar = vi.spyOn(window.history, "back");

    await voltarFisico();
    await esperarSumir(janelaDaGrade);

    expect(janelaDaGrade()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltar).not.toHaveBeenCalled();
    expect(overrideAtual).toBeNull();
  });

  it("Voltar pede confirmação em cada campo de Outro ainda em digitação", async () => {
    await montar();
    await abrirVariacoes();

    const abrirGradeComOutro = () => {
      act(() => {
        document
          .querySelector<HTMLElement>('[data-testid="abrir-grade"]')
          ?.click();
      });
      const dialogo = janelaDaGrade()?.closest('[role="dialog"]');
      if (!dialogo) throw new Error("A janela da grade não abriu");
      act(() => {
        const outro = [...dialogo.querySelectorAll("button")].find((botao) =>
          botao.textContent?.trim().startsWith("Outro"),
        );
        if (!outro) throw new Error("A opção Outro não apareceu");
        outro.click();
      });
      return dialogo.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input, textarea",
      );
    };

    let entradas = abrirGradeComOutro();
    const quantidade = entradas.length;
    expect(quantidade).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < quantidade; i++) {
      if (i > 0) entradas = abrirGradeComOutro();
      const entrada = entradas.item(i);
      if (!entrada) throw new Error(`Campo ${i + 1} ausente`);
      const rotulo = entrada.getAttribute("aria-label") ?? `campo ${i + 1}`;
      const texto = `${entrada.value}123`;
      act(() => {
        entrada.focus();
        const proto =
          entrada instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(
          entrada,
          texto,
        );
        entrada.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(document.activeElement, rotulo).toBe(entrada);

      await voltarFisico();

      expect(janelaDaGrade(), rotulo).not.toBeNull();
      expect(
        document.querySelector('[role="alertdialog"]')?.textContent,
        rotulo,
      ).toContain("Descartar a grade?");
      expect(window.history.state?.modal).toBe("produto");
      await act(async () => {
        botaoPorTexto("Continuar editando")?.click();
      });
      expect(entrada.value, rotulo).toBe(texto);
      expect(overrideAtual).toBeInstanceOf(Function);

      await voltarFisico();
      await act(async () => {
        botaoPorTexto("Descartar")?.click();
      });
      await esperarSumir(janelaDaGrade);
      expect(janelaDaGrade(), rotulo).toBeNull();
    }
  });

  it("Voltar com a folha de Categoria aberta fecha só a folha", async () => {
    await montar();
    await act(async () => {
      document.getElementById("product-category")?.click();
    });
    await esperar();

    expect(folhaDeCategoria()).not.toBeNull();
    expect(overrideAtual).toBeInstanceOf(Function);
    const voltar = vi.spyOn(window.history, "back");

    await voltarFisico();

    expect(folhaDeCategoria()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltar).not.toHaveBeenCalled();
    expect(overrideAtual).toBeNull();
  });

  it.each([false, true])(
    "Voltar na folha Nova categoria (nome digitado: %s)",
    async (sujo) => {
      await montar();
      const campoCategoria = await vi.waitUntil(
        () => document.getElementById("product-category"),
        { timeout: 3000 },
      );
      await act(async () => campoCategoria.click());

      const novaCategoria = await vi.waitUntil(
        () => botaoPorTexto("Nova categoria"),
        {
          timeout: 3000,
        },
      );
      await act(async () => novaCategoria.click());
      // O formulário da categoria só é importado depois do clique.
      await act(async () => vi.dynamicImportSettled());

      const dialogos = () => document.body.querySelectorAll('[role="dialog"]');
      await vi.waitFor(
        () => {
          const folhaNovaCategoria = [...dialogos()].find((dialogo) => {
            const tituloId = dialogo.getAttribute("aria-labelledby");
            return (
              tituloId &&
              document.getElementById(tituloId)?.textContent?.trim() ===
                "Nova categoria"
            );
          });
          expect(folhaNovaCategoria).toBeDefined();
        },
        { timeout: 3000 },
      );
      expect(overrideAtual).toBeInstanceOf(Function);
      expect(dialogos().length).toBeGreaterThan(0);

      if (sujo) {
        act(() => digitarNaCamada("cat-name", "Moda da estação"));
      }
      await voltarFisico();

      if (sujo) {
        expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
        expect(
          document.querySelector('[role="alertdialog"]')?.textContent,
        ).toContain("Descartar o que você escreveu?");
        expect(window.history.state?.modal).toBe("produto");
        expect(
          (document.getElementById("cat-name") as HTMLInputElement).value,
        ).toBe("Moda da estação");
        const devolverEntrada = vi.spyOn(window.history, "back");
        act(() => botaoPorTexto("Descartar")!.click());
        expect(devolverEntrada).toHaveBeenCalledTimes(1);
        // O hospedeiro guarda o override, mas não ouve o popstate do App.
        expect(overrideAtual).toBeInstanceOf(Function);
        act(() => overrideAtual?.());
      } else {
        expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      }

      await vi.waitFor(() => expect(dialogos().length).toBe(0), {
        timeout: 3000,
      });
      expect(document.getElementById("product-name")).not.toBeNull();
      expect(overrideAtual).toBeNull();
    },
    15_000,
  );
  // O leitor de câmera abre POR DENTRO da janela de variação. Há UMA entrada de
  // histórico para o conjunto: o 1º Voltar a consome (e fecha o leitor), então
  // a variação que continua aberta precisa de uma entrada nova -- senão o 2º
  // Voltar tiraria a lojista do cadastro inteiro, sem "Alterações não salvas".
  it("variação + leitor: 1º Voltar fecha o leitor, 2º fecha a variação, e o cadastro continua", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: vi.fn() },
      configurable: true,
      writable: true,
    });
    await montar();
    await abrirVariacoes();
    await act(async () => {
      botaoPorTexto("+ Novo")?.click();
    });
    await esperar();
    await act(async () => {
      botaoPorTexto("Ler com a câmera")?.click();
    });
    await esperar(100);
    const leitor = () => document.querySelector('[data-testid="duble-leitor"]');
    expect(leitor()).not.toBeNull();
    const voltar = vi.spyOn(window.history, "back");

    // 1º Voltar: fecha só o leitor; a variação segue aberta e com entrada nossa.
    await voltarFisico();
    expect(leitor()).toBeNull();
    expect(janelaDeVariacao()).not.toBeNull();
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(overrideAtual).toBeInstanceOf(Function);

    // 2º Voltar: fecha só a variação.
    await voltarFisico();
    await esperarSumir(janelaDeVariacao);
    expect(janelaDeVariacao()).toBeNull();
    expect(document.getElementById("product-name")).not.toBeNull();
    // O código nunca consome entrada por conta própria aqui (o Voltar físico já
    // consumiu) e não sobra desvio: o seguinte pertence ao App.
    expect(voltar).not.toHaveBeenCalled();
    expect(overrideAtual).toBeNull();
  });

  it("variação + leitor, fechando o leitor pelo botão: a entrada continua sendo uma só e o Voltar seguinte fecha a variação", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: vi.fn() },
      configurable: true,
      writable: true,
    });
    await montar();
    await abrirVariacoes();
    await act(async () => {
      botaoPorTexto("+ Novo")?.click();
    });
    await esperar();
    const push = vi.spyOn(window.history, "pushState");
    await act(async () => {
      botaoPorTexto("Ler com a câmera")?.click();
    });
    await esperar(100);
    await act(async () => {
      botaoPorTexto("Fechar leitor")?.click();
    });
    await esperar(60);

    // Abrir e fechar o leitor pelo botão não empurra entrada nenhuma.
    expect(push).not.toHaveBeenCalled();
    expect(janelaDeVariacao()).not.toBeNull();
    await voltarFisico();
    await esperarSumir(janelaDeVariacao);
    expect(janelaDeVariacao()).toBeNull();
    expect(overrideAtual).toBeNull();
  });

  it("Excluir variante?: Voltar fecha só a confirmação sem excluir, e Cancelar devolve a entrada", async () => {
    const PRODUTO_UUID = "36000002-0001-4000-8000-000000000001";
    const VARIANTE_UUID = "36000002-0002-4000-8000-000000000002";
    mocks.fetchProduct.mockResolvedValue({
      id: PRODUTO_UUID,
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 5,
      sold: 0,
      category: "Geral",
      images: [],
      isActive: true,
      variants: [
        {
          id: VARIANTE_UUID,
          productId: PRODUTO_UUID,
          name: "Tamanho",
          value: "P",
          stockIncrement: 5,
          active: true,
        },
      ],
    });
    await montar(PRODUTO_UUID);
    await esperar(60);

    const abrirExclusao = async () => {
      const lixeira = document.querySelector<HTMLButtonElement>(
        'button[aria-label="Excluir variação P"]',
      );
      expect(lixeira).not.toBeNull();
      await act(async () => {
        lixeira?.click();
      });
      await esperar();
    };

    await abrirExclusao();
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Excluir variante?");
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(overrideAtual).toBeInstanceOf(Function);

    const voltar = vi.spyOn(window.history, "back");
    await voltarFisico();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="variante-cadastrada"]')
        ?.textContent,
    ).toContain("Tamanho: P");
    expect(document.getElementById("product-name")).not.toBeNull();
    expect(voltar).not.toHaveBeenCalled();
    expect(overrideAtual).toBeNull();

    // Reabrir e cancelar pelo botão devolve a entrada sem excluir.
    await abrirExclusao();
    expect(window.history.state).toMatchObject({ modal: "produto" });
    await act(async () => {
      botaoPorTexto("Cancelar")?.click();
    });
    await esperar();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(voltar).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector('[data-testid="variante-cadastrada"]')
        ?.textContent,
    ).toContain("Tamanho: P");
  });

  it("Trocar o nome?: 1º Voltar fecha só a confirmação e mantém a variação aberta; 2º Voltar atua na variação", async () => {
    const PRODUTO_UUID = "36000002-0003-4000-8000-000000000003";
    const VARIANTE_P_UUID = "36000002-0004-4000-8000-000000000004";
    const VARIANTE_M_UUID = "36000002-0005-4000-8000-000000000005";
    mocks.fetchProduct.mockResolvedValue({
      id: PRODUTO_UUID,
      name: "Camiseta",
      description: "Algodão",
      price: 50,
      stock: 10,
      sold: 0,
      category: "Geral",
      images: [],
      isActive: true,
      variants: [
        {
          id: VARIANTE_P_UUID,
          productId: PRODUTO_UUID,
          name: "Tamanho",
          value: "P",
          stockIncrement: 5,
          active: true,
        },
        {
          id: VARIANTE_M_UUID,
          productId: PRODUTO_UUID,
          name: "Tamanho",
          value: "M",
          stockIncrement: 5,
          active: true,
        },
      ],
    });
    await montar(PRODUTO_UUID);
    await esperar(60);

    const editarP = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Editar variação P"]',
    );
    expect(editarP).not.toBeNull();
    await act(async () => {
      editarP?.click();
    });
    await esperar();
    expect(janelaDeVariacao()?.textContent).toBe("Editar variação");

    act(() => digitarNaCamada("variant-value", "Pequeno"));
    await esperar(320);
    await act(async () => {
      botaoPorTexto("Salvar variação")?.click();
    });
    await esperar();

    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Trocar o nome?");
    expect(janelaDeVariacao()).not.toBeNull();
    expect(overrideAtual).toBeInstanceOf(Function);

    // 1º Voltar físico: fecha SÓ "Trocar o nome?", mantém a edição aberta e
    // repõe a entrada da camada no histórico.
    await voltarFisico();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(janelaDeVariacao()?.textContent).toBe("Editar variação");
    expect(
      (document.getElementById("variant-value") as HTMLInputElement).value,
    ).toBe("Pequeno");
    expect(window.history.state).toMatchObject({ modal: "produto" });
    expect(overrideAtual).toBeInstanceOf(Function);

    // 2º Voltar físico: agora atua na janela de variação suja (pergunta descarte).
    await voltarFisico();
    expect(
      document.querySelector('[role="alertdialog"]')?.textContent,
    ).toContain("Descartar o que você escreveu?");
  });
});
