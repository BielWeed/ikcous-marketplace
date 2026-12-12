import { CriarBannerComIa } from "@/components/admin/banners/CriarBannerComIa";
// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("criar imagem do banner com IA", () => {
  let raiz: Root;
  let tela: HTMLDivElement;
  let desmontada: boolean;
  const aoEscolherImagem = vi.fn();
  const copiar = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    desmontada = false;
    copiar.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: copiar },
    });
    tela = document.createElement("div");
    document.body.appendChild(tela);
    raiz = createRoot(tela);
    act(() =>
      raiz.render(
        <CriarBannerComIa
          nomeDaLoja="Loja Exemplo"
          produtoInicial="Camiseta Azul"
          aoEscolherImagem={aoEscolherImagem}
        />,
      ),
    );
  });
  afterEach(() => {
    if (!desmontada) act(() => raiz.unmount());
    tela.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function botao(nome: string) {
    const elemento = Array.from(tela.querySelectorAll("button")).find(
      (b) =>
        b.textContent?.trim() === nome || b.getAttribute("aria-label") === nome,
    );
    expect(elemento, nome).toBeTruthy();
    return elemento as HTMLButtonElement;
  }
  function texto() {
    const caixa = tela.querySelector("textarea");
    expect(caixa).not.toBeNull();
    return caixa as HTMLTextAreaElement;
  }
  async function clicar(nome: string) {
    await act(async () => botao(nome).click());
  }

  it("trocar objetivo e fundo atualiza o texto que será copiado", async () => {
    const inicial = texto().value;
    expect(inicial).toContain("Camiseta Azul");
    expect(inicial).toContain("Loja Exemplo");
    await clicar("Frete grátis");
    expect(texto().value).not.toBe(inicial);
    expect(texto().value).toContain("entrega rápida");
    expect(botao("Frete grátis").getAttribute("aria-pressed")).toBe("true");
    await clicar("Claro");
    expect(texto().value).toContain("fundo claro");
  });

  it("o campo de produto atualiza o texto e os campos têm rótulos", () => {
    const campo = tela.querySelector('input[type="text"]') as HTMLInputElement;
    expect(campo).not.toBeNull();
    expect(campo.labels?.[0].textContent).toContain(
      "Nome do produto (opcional)",
    );
    expect(texto().labels?.[0].textContent).toContain("Copie este texto");
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(campo, "Tênis Verde");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(texto().value).toContain("Tênis Verde");
    expect(texto().value).not.toContain("Camiseta Azul");
  });

  it("copia o texto exibido e confirma de forma acessível", async () => {
    const esperado = texto().value;
    await clicar("Copiar texto");
    expect(copiar).toHaveBeenCalledWith(esperado);
    expect(tela.querySelector('[role="status"]')?.textContent).toBe(
      "Texto copiado",
    );
  });

  it("mantém o botão habilitado e o foco durante a cópia pendente", async () => {
    let concluir!: () => void;
    copiar.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          concluir = resolve;
        }),
    );
    const copiarBotao = botao("Copiar texto");
    copiarBotao.focus();
    act(() => copiarBotao.click());
    expect(copiarBotao.disabled).toBe(false);
    expect(document.activeElement).toBe(copiarBotao);
    await act(async () => concluir());
    expect(document.activeElement).toBe(copiarBotao);
    expect(tela.querySelector('[role="status"]')?.textContent).toBe(
      "Texto copiado",
    );
  });

  it.each(["text/plain", "application/pdf", ""])(
    "recusa arquivo que não é imagem (%s), avisa e permite corrigir",
    (tipo) => {
      const campo = tela.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      const limpar = vi.spyOn(campo, "value", "set");
      Object.defineProperty(campo, "files", {
        configurable: true,
        value: [new File(["arquivo"], "banner.txt", { type: tipo })],
      });
      act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
      expect(aoEscolherImagem).not.toHaveBeenCalled();
      expect(limpar).toHaveBeenCalledWith("");
      expect(tela.querySelector('[role="alert"]')?.textContent).toBe(
        "Escolha um arquivo de imagem (JPG, PNG ou WebP).",
      );
      const imagem = new File(["imagem"], "banner.webp", {
        type: "image/webp",
      });
      Object.defineProperty(campo, "files", {
        configurable: true,
        value: [imagem],
      });
      act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
      expect(aoEscolherImagem).toHaveBeenCalledWith(imagem);
      expect(tela.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it.each(["", "application/octet-stream"])(
    "aceita banner.png sem tipo reconhecido (%j), como o envio normal de foto",
    (tipo) => {
      const campo = tela.querySelector(
        'input[type="file"]',
      ) as HTMLInputElement;
      const imagem = new File(["imagem"], "banner.png", { type: tipo });
      Object.defineProperty(campo, "files", {
        configurable: true,
        value: [imagem],
      });
      act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
      expect(aoEscolherImagem).toHaveBeenCalledWith(imagem);
      expect(tela.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it("seleciona o texto e usa a cópia antiga se o clipboard recusar", async () => {
    copiar.mockRejectedValue(new Error("indisponível"));
    let selecionado = "";
    const antigo = vi.fn(() => {
      selecionado = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: antigo,
    });
    await clicar("Copiar texto");
    expect(antigo).toHaveBeenCalledWith("copy");
    expect(selecionado).toBe(texto().value);
    expect(tela.querySelector('[role="status"]')?.textContent).toBe(
      "Texto copiado",
    );
  });

  it("usa o fallback também quando a API moderna não existe", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    const antigo = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: antigo,
    });
    await clicar("Copiar texto");
    expect(antigo).toHaveBeenCalledWith("copy");
    expect(tela.querySelector('[role="status"]')?.textContent).toBe(
      "Texto copiado",
    );
  });

  it.each(["recusa", "exceção"])(
    "avisa sem quebrar quando ambos os meios falham (%s)",
    async (falha) => {
      copiar.mockRejectedValue(new Error("indisponível"));
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: () => {
          if (falha === "exceção") throw new Error("bloqueado");
          return false;
        },
      });
      await clicar("Copiar texto");
      expect(tela.querySelector('[role="status"]')?.textContent).toBe(
        "Não deu para copiar. Selecione o texto e copie.",
      );
    },
  );

  it("abre a escolha de imagem, entrega o arquivo e permite selecionar o mesmo novamente", async () => {
    const campo = tela.querySelector('input[type="file"]') as HTMLInputElement;
    expect(campo).not.toBeNull();
    expect(campo.accept).toBe("image/*");
    expect(
      campo.labels?.length || campo.getAttribute("aria-label"),
    ).toBeTruthy();
    const abrir = vi.spyOn(campo, "click");
    // O fim do guia leva direto ao envio, o mesmo de "Usar minha imagem".
    await clicar("Já criei, enviar a imagem");
    expect(abrir).toHaveBeenCalledOnce();
    const arquivo = new File(["imagem"], "banner.png", { type: "image/png" });
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [arquivo],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aoEscolherImagem).toHaveBeenCalledWith(arquivo);
    expect(campo.value).toBe("");
    Object.defineProperty(campo, "files", { configurable: true, value: [] });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aoEscolherImagem).toHaveBeenCalledTimes(1);
  });

  // Pedido do dono (02/12): havia dois "Voltar" na tela (o da barra superior do
  // painel e outro acima do título). Fica só o da barra.
  it("não tem botão Voltar próprio: o da barra superior é o único", () => {
    expect(tela.querySelector('[aria-label="Voltar"]')).toBeNull();
    const rotulos = Array.from(tela.querySelectorAll("button")).map(
      (b) => b.textContent?.trim() ?? "",
    );
    expect(rotulos.some((r) => /voltar/i.test(r))).toBe(false);
    expect(aoEscolherImagem).not.toHaveBeenCalled();
  });

  function simularHeicPendente() {
    let resolverBitmap!: (bitmap: {
      width: number;
      height: number;
      close: () => void;
    }) => void;
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolverBitmap = resolve;
          }),
      ),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (cb, tipo) => {
        cb(new Blob(["jpeg"], { type: tipo ?? "image/jpeg" }));
      },
    );
    return {
      concluir: async () => {
        await act(async () => {
          resolverBitmap({ width: 800, height: 600, close: vi.fn() });
          for (let i = 0; i < 10; i++) await Promise.resolve();
        });
      },
    };
  }

  it("ignora a conversão HEIC que termina depois que a etapa desmontou", async () => {
    const heic = simularHeicPendente();
    const campo = tela.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [new File(["heic"], "banner.heic", { type: "image/heic" })],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));

    act(() => raiz.unmount());
    desmontada = true;

    await heic.concluir();
    expect(aoEscolherImagem).not.toHaveBeenCalled();
  });

  it("ignora a conversão HEIC antiga se outro arquivo foi escolhido antes", async () => {
    const heic = simularHeicPendente();
    const campo = tela.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [new File(["heic"], "antiga.heic", { type: "image/heic" })],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));

    const nova = new File(["webp"], "nova.webp", { type: "image/webp" });
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [nova],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aoEscolherImagem).toHaveBeenCalledExactlyOnceWith(nova);

    await heic.concluir();
    expect(aoEscolherImagem).toHaveBeenCalledTimes(1);
  });

  it("controle: entrega o JPEG convertido quando a etapa continua aberta durante a conversão HEIC", async () => {
    const heic = simularHeicPendente();
    const campo = tela.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [new File(["heic"], "banner.heic", { type: "image/heic" })],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aoEscolherImagem).not.toHaveBeenCalled();

    await heic.concluir();
    expect(aoEscolherImagem).toHaveBeenCalledTimes(1);
    const enviado = aoEscolherImagem.mock.calls[0][0] as File;
    expect(enviado.type).toBe("image/jpeg");
    expect(enviado.name).toBe("banner.jpg");
  });

  it("recusa SVG (image/svg+xml) com o aviso de imagem", () => {
    const campo = tela.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      configurable: true,
      value: [new File(["<svg/>"], "banner.svg", { type: "image/svg+xml" })],
    });
    act(() => campo.dispatchEvent(new Event("change", { bubbles: true })));
    expect(aoEscolherImagem).not.toHaveBeenCalled();
    expect(tela.querySelector('[role="alert"]')?.textContent).toBe(
      "Escolha um arquivo de imagem (JPG, PNG ou WebP).",
    );
  });
});
