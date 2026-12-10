// @vitest-environment jsdom
//
// Regressão do achado 5 (Banners -> "Criar imagem com IA"):
// foto HEIC/HEIF (inclusive sem tipo MIME ou com `application/octet-stream`),
// imagem > 12 MB, GIF > 3 MB ou envio sem internet NÃO podem desmontar a tela
// da IA nem descartar objetivo, nome do produto e estilo antes da validação.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  estado,
  uploadBannerImage,
  deleteStorageFile,
  toastError,
  toastSuccess,
} = vi.hoisted(() => ({
  estado: { offline: false },
  uploadBannerImage: vi.fn<(file: File) => Promise<string>>(),
  deleteStorageFile: vi.fn<(url: string) => Promise<void>>(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));
vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [],
    isLoaded: true,
    uploadBannerImage,
    deleteStorageFile,
    updateBanner: vi.fn(),
    addBanner: vi.fn(),
    deleteBanner: vi.fn(),
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useCoupons", () => ({ useCoupons: () => ({}) }));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => estado.offline,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeName: "Loja Exemplo", primaryColor: "#FFBF00" },
  }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
    dismiss: vi.fn(),
    loading: vi.fn(() => "toast-upload"),
  },
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function arquivoComTamanho(nome: string, tipo: string, tamanhoBytes: number) {
  const arquivo = new File(["x"], nome, { type: tipo });
  Object.defineProperty(arquivo, "size", {
    value: tamanhoBytes,
    configurable: true,
  });
  return arquivo;
}

describe("AdminBannersView + CriarBannerComIa — recusa mantém a tela da IA e o prompt intactos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    estado.offline = false;
    uploadBannerImage.mockReset();
    deleteStorageFile.mockReset().mockResolvedValue(undefined);
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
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
    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function botao(texto: string): HTMLButtonElement {
    const achado = [...document.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === texto,
    );
    if (!achado) throw new Error(`Botão "${texto}" não encontrado.`);
    return achado;
  }

  function campoDeArquivo(): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>(
      'input[aria-label="Escolher imagem pronta"]',
    );
  }

  function campoDoProduto(): HTMLInputElement {
    const achado = [...document.querySelectorAll("label")].find((l) =>
      l.textContent?.includes("Nome do produto"),
    )?.control;
    if (!(achado instanceof HTMLInputElement)) {
      throw new Error("Campo Nome do produto não encontrado.");
    }
    return achado;
  }

  function escolherArquivo(arquivo: File) {
    const campo = campoDeArquivo();
    expect(campo).not.toBeNull();
    Object.defineProperty(campo!, "files", {
      value: [arquivo],
      configurable: true,
    });
    campo!.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function abrirTelaDaIaComPromptPreenchido() {
    const { abrirNovoBannerPelaBarra } = await import(
      "./helpers/editor-de-banner"
    );
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(<AdminBannersView active={true} onNavigate={vi.fn()} />);
    });
    await abrirNovoBannerPelaBarra();
    const criarComIa = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Criar com IA"),
    );
    expect(criarComIa).toBeTruthy();
    await act(async () => criarComIa!.click());

    // Configura objetivo, produto e estilo — o que se perdia ao desmontar a tela da IA.
    await act(async () => botao("Frete grátis").click());
    await act(async () => botao("Claro").click());
    const produto = campoDoProduto();
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(produto, "Tênis Corrida");
      produto.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return AdminBannersView;
  }

  function exigirPromptIntacto() {
    expect(campoDeArquivo()).not.toBeNull();
    expect(botao("Frete grátis").getAttribute("aria-pressed")).toBe("true");
    expect(botao("Claro").getAttribute("aria-pressed")).toBe("true");
    expect(campoDoProduto().value).toBe("Tênis Corrida");
    const texto = document.querySelector("textarea")?.value ?? "";
    expect(texto).toContain("Tênis Corrida");
    expect(texto).toContain("fundo claro");
    expect(texto).toContain("entrega rápida");
  }

  it.each([
    { nome: "foto.heic", tipo: "image/heic" },
    { nome: "foto.heif", tipo: "image/heif" },
    { nome: "foto.heic", tipo: "" },
    { nome: "foto.heif", tipo: "application/octet-stream" },
  ])(
    "foto HEIC/HEIF ($nome, tipo $tipo) mantém a tela da IA com o prompt intacto e mostra o aviso orientativo",
    async ({ nome, tipo }) => {
      await abrirTelaDaIaComPromptPreenchido();

      await act(async () => {
        escolherArquivo(new File(["heic"], nome, { type: tipo }));
      });

      exigirPromptIntacto();
      expect(uploadBannerImage).not.toHaveBeenCalled();
      const alerta =
        document.querySelector('[role="alert"]')?.textContent ?? "";
      expect(alerta).toContain(`Não conseguimos abrir a foto "${nome}"`);
      expect(alerta).toContain("Salve como JPG ou PNG");
      expect(alerta).not.toContain("Escolha um arquivo de imagem");
    },
  );

  it("imagem acima de 12 MB e GIF acima de 3 MB mantêm o prompt na tela da IA com aviso claro", async () => {
    await abrirTelaDaIaComPromptPreenchido();

    await act(async () => {
      escolherArquivo(
        arquivoComTamanho("pesada.jpg", "image/jpeg", 13 * 1024 * 1024),
      );
    });
    exigirPromptIntacto();
    expect(uploadBannerImage).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "excede o tamanho limite de 12 MB",
    );

    await act(async () => {
      escolherArquivo(
        arquivoComTamanho("animado.gif", "image/gif", 4 * 1024 * 1024),
      );
    });
    exigirPromptIntacto();
    expect(uploadBannerImage).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "excede o tamanho limite de 3 MB para GIF",
    );
  });

  it("sem internet, escolher imagem válida mantém a tela da IA e o prompt intactos; ao voltar online, segue para o editor", async () => {
    const AdminBannersView = await abrirTelaDaIaComPromptPreenchido();

    estado.offline = true;
    await act(async () => {
      raiz.render(<AdminBannersView active={true} onNavigate={vi.fn()} />);
    });

    const valida = new File(["imagem"], "banner.webp", { type: "image/webp" });
    await act(async () => {
      escolherArquivo(valida);
    });

    exigirPromptIntacto();
    expect(uploadBannerImage).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(
      "Sem conexão com a internet",
      expect.anything(),
    );

    // Conexão volta: agora escolher a imagem válida sai da tela da IA e envia.
    estado.offline = false;
    uploadBannerImage.mockResolvedValueOnce("https://loja.test/ia-nova.webp");
    await act(async () => {
      raiz.render(<AdminBannersView active={true} onNavigate={vi.fn()} />);
    });
    await act(async () => {
      escolherArquivo(valida);
    });

    expect(campoDeArquivo()).toBeNull();
    expect(uploadBannerImage).toHaveBeenCalledTimes(1);
    expect(uploadBannerImage).toHaveBeenCalledWith(valida, expect.anything());
  });
});
