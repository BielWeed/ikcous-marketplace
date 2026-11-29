// @vitest-environment jsdom
//
// Achado AdminBannersView-1120: o listener global de Escape
// (handleKeyDown, useEffect ~1120-1135) testava `isDialogOpen` ANTES de
// `isAdjusterOpen` num if/else-if. `openAdjuster` é chamado de DENTRO do
// próprio diálogo de banner (botão "Ajustar" sobre a imagem recém-
// enviada) — então quando o recorte está aberto, os dois estados
// (`isDialogOpen` e `isAdjusterOpen`) são `true` ao mesmo tempo. Como o
// ramo de `isDialogOpen` vinha primeiro, o Esc rodava `handleOpenChange
// (false)`: para um banner NOVO (`editingBanner` indefinido),
// `formData.imageUrl` sempre difere de `editingBanner?.imageUrl`, então a
// função apaga a imagem recém-enviada do Storage (`deleteStorageFile`),
// zera o rascunho e fecha o diálogo no ESTADO — mas nunca reseta
// `isAdjusterOpen`, então o `ImageAdjuster` (que não tem handler de
// Escape próprio: é um `createPortal` cru, sem Dialog/Escape do Radix)
// continuava visível por cima de um formulário que, no componente, já
// tinha sido fechado e teve o upload apagado.
//
// Correção: inverter a prioridade do if/else-if (isAdjusterOpen antes de
// isDialogOpen) — o Esc fecha só o overlay mais no topo visualmente.
//
// Este arquivo prova, no nível do componente (mesmo padrão de montagem
// de admin-banners-salvo-falho-nao-deixa-upload-orfao.test.tsx: view
// real, React puro via createRoot + act, sem @testing-library):
//
// 1. Com o ImageAdjuster aberto sobre o diálogo, um Escape fecha só o
//    recorte — o diálogo continua aberto ("Salvar Banner" ainda existe).
// 2. Esse mesmo Escape NÃO apaga a imagem recém-enviada do Storage (a
//    perda de dado que o achado descreve) nem limpa o campo de imagem do
//    formulário.
// 3. Um SEGUNDO Escape, agora só com o diálogo aberto (adjuster já
//    fechado), continua fechando o diálogo normalmente — a correção não
//    quebra o comportamento existente do Escape no diálogo puro.
import { gerarPiramide } from "@/lib/gerar-piramide";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirNovoBannerPelaBarra,
  escolherImagemPropria,
} from "./helpers/editor-de-banner";

const addBanner = vi.fn();
const updateBanner = vi.fn();
const deleteStorageFile = vi.fn();
const uploadBannerImage = vi.fn();
const onNavigate = vi.fn();

const urlImagemEnviada =
  "https://proj.supabase.co/storage/v1/object/public/banners/imagem-em-ajuste.jpg";

// O botão "Novo Banner" só renderiza com a lista populada
// (AdminBannersView: `isLoaded && banners.length > 0`).
const bannerPublicado = {
  id: "banner-existente-1",
  imageUrl:
    "https://proj.supabase.co/storage/v1/object/public/banners/banner-publicado-na-home.jpg",
  title: "Campanha Ativa",
  link: "",
  position: "home_top" as const,
  active: true,
  order: 1,
};

// L10: o rascunho do formulário de banner é do usuário (`:<uid>`) — a tela
// agora lê o hook de auth, dublado aqui.
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", () => ({
  useBanners: () => ({
    banners: [bannerPublicado],
    isLoaded: true,
    uploadBannerImage,
    addBanner,
    updateBanner,
    deleteBanner: vi.fn(),
    deleteStorageFile,
    reorderBanners: vi.fn(),
    refreshBanners: vi.fn(),
  }),
}));

vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));

vi.mock("@/hooks/useCoupons", () => ({
  useCoupons: () => ({}),
}));

vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: toastError,
    loading: vi.fn(() => "toast-id"),
  },
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function esperarMicrotarefas(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function localizarBotaoPorTexto(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function selecionarArquivo(id: string, arquivo: File) {
  const el = document.getElementById(id) as HTMLInputElement;
  Object.defineProperty(el, "files", {
    value: [arquivo],
    configurable: true,
  });
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function apertarEscape() {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
}

// Caminho real do teclado: o Esc nasce no elemento focado (o editor de foto
// move o foco para dentro de si ao abrir), borbulha pelo `document` e só
// depois chega à janela.
function apertarEscapeNoFoco() {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

// Cabeçalho fixo do ImageAdjuster (src/components/ui/custom/
// ImageAdjuster.tsx) — só existe no DOM enquanto `isOpen` é true, mesmo
// sem a imagem ter terminado de carregar (bandeira `loading` interna não
// afeta esse header).
function adjusterEstaAberto(): boolean {
  return [...document.body.querySelectorAll("h3")].some((h3) =>
    h3.textContent?.includes("Ajustar Imagem"),
  );
}

describe("AdminBannersView — Escape com o ImageAdjuster aberto fecha só o recorte", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    deleteStorageFile.mockResolvedValue(undefined);
    vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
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
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");

    await act(async () => {
      raiz.render(<AdminBannersView onNavigate={onNavigate} active={true} />);
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
  }

  /** Abre "Novo Banner", sobe uma imagem e clica em "Ajustar" — reproduz
   * exatamente o cenário do achado: recorte aberto POR CIMA do diálogo,
   * os dois com estado `true` ao mesmo tempo. */
  async function abrirDialogoESubirImagemEAjustar() {
    uploadBannerImage.mockResolvedValue(urlImagemEnviada);

    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();

    const arquivo = new File(["conteudo"], "imagem-em-ajuste.jpg", {
      type: "image/jpeg",
    });
    await act(async () => {
      selecionarArquivo("banner-upload", arquivo);
      await esperarMicrotarefas();
      await esperarMicrotarefas();
    });
    expect(uploadBannerImage).toHaveBeenCalledWith(arquivo, {
      piramide: gerarPiramide,
    });

    const botaoAjustar = localizarBotaoPorTexto(hospedeiro, "Ajustar")!;
    expect(
      botaoAjustar,
      "botão Ajustar só existe com imageUrl setado",
    ).toBeDefined();
    await act(async () => {
      botaoAjustar.click();
    });

    expect(adjusterEstaAberto()).toBe(true);
  }

  it("Escape com o cropper aberto fecha só o cropper — o diálogo de banner continua aberto", async () => {
    await montar();
    await abrirDialogoESubirImagemEAjustar();

    await act(async () => {
      apertarEscape();
    });

    // O cropper fechou...
    expect(adjusterEstaAberto()).toBe(false);
    // ...mas o diálogo de banner, por trás, continua aberto — é o defeito
    // que este achado descreve: antes da correção, esse mesmo Escape
    // rodava handleOpenChange(false) e o botão "Salvar Banner" sumia.
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();
  });

  it("Escape com o cropper aberto NÃO apaga a imagem recém-enviada nem limpa o formulário", async () => {
    await montar();
    await abrirDialogoESubirImagemEAjustar();

    await act(async () => {
      apertarEscape();
    });

    // A perda de dado do achado: handleOpenChange(false) apagaria a
    // imagem nova do Storage (formData.imageUrl difere de
    // editingBanner?.imageUrl para banner novo) e o rascunho de auto-save
    // teria o campo de imagem zerado.
    expect(deleteStorageFile).not.toHaveBeenCalled();

    // formData.imageUrl sobreviveu: a miniatura da imagem enviada e o
    // botão "Ajustar" (só renderizam com formData.imageUrl preenchido)
    // continuam no DOM — se handleOpenChange(false) tivesse rodado, o
    // campo de imagem do formulário teria sido limpo junto com o Storage.
    expect(localizarBotaoPorTexto(hospedeiro, "Ajustar")).toBeDefined();
    const miniatura = hospedeiro.querySelector<HTMLImageElement>(
      'img[alt="Miniatura do banner"]',
    );
    expect(miniatura?.src).toBe(urlImagemEnviada);
  });

  async function descartarAImagemNova() {
    const pergunta = hospedeiro.querySelector('[role="alertdialog"]');
    expect(pergunta?.textContent).toContain("Descartar o que você escreveu?");
    expect(deleteStorageFile).not.toHaveBeenCalled();
    await act(async () =>
      localizarBotaoPorTexto(pergunta!, "Descartar")!.click(),
    );
    expect(deleteStorageFile).toHaveBeenCalledExactlyOnceWith(urlImagemEnviada);
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeUndefined();
  }

  it("o segundo Escape pede confirmação antes de fechar o diálogo com a imagem nova", async () => {
    await montar();
    await abrirDialogoESubirImagemEAjustar();

    await act(async () => {
      apertarEscape();
    });
    expect(adjusterEstaAberto()).toBe(false);
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();

    await act(async () => {
      apertarEscape();
    });

    await descartarAImagemNova();
  });

  // O recorte ajustado e ainda não aplicado também é trabalho: com o
  // enquadramento mexido (aqui, o zoom), Esc, Voltar e Cancelar perguntam
  // antes de jogar o ajuste fora. Sem mexer, fecham direto (casos acima).
  async function mexerNoEnquadramento() {
    const maisZoom = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Aumentar zoom"]',
    );
    expect(maisZoom).not.toBeNull();
    await act(async () => maisZoom!.click());
  }
  const perguntaNaTela = () =>
    document.body.querySelector('[role="alertdialog"]');

  it.each(["Esc", "Voltar do recorte", "Cancelar do recorte"] as const)(
    "com o enquadramento mexido, %s pergunta; Continuar mantém o recorte, Descartar fecha só ele",
    async (como) => {
      await montar();
      await abrirDialogoESubirImagemEAjustar();
      await mexerNoEnquadramento();
      const fecharRecorte = async () => {
        if (como === "Esc") {
          await act(async () => apertarEscapeNoFoco());
          return;
        }
        // O editor de banner, por baixo, também tem um "Cancelar".
        const recorte = document.body.querySelector(
          '[role="dialog"][aria-label="Ajustar imagem"]',
        )!;
        const botao =
          como === "Voltar do recorte"
            ? recorte.querySelector<HTMLButtonElement>('button[title="Voltar"]')
            : localizarBotaoPorTexto(recorte, "Cancelar");
        await act(async () => botao!.click());
      };

      await fecharRecorte();
      expect(perguntaNaTela()?.textContent).toContain(
        "Descartar o que você escreveu?",
      );
      expect(adjusterEstaAberto()).toBe(true);
      await act(async () =>
        localizarBotaoPorTexto(
          perguntaNaTela()!,
          "Continuar editando",
        )!.click(),
      );
      expect(perguntaNaTela()).toBeNull();
      expect(adjusterEstaAberto()).toBe(true);

      await fecharRecorte();
      await act(async () =>
        localizarBotaoPorTexto(perguntaNaTela()!, "Descartar")!.click(),
      );
      expect(adjusterEstaAberto()).toBe(false);
      // Descartar o ajuste não descarta o banner: o editor e a imagem seguem.
      expect(perguntaNaTela()).toBeNull();
      expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();
      expect(deleteStorageFile).not.toHaveBeenCalled();
    },
  );

  it("com o enquadramento mexido, o Voltar da barra do painel pergunta antes de fechar o recorte", async () => {
    let override: (() => void) | null = null;
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={onNavigate}
          active={true}
          onSetBackOverride={(fn: unknown) => {
            override =
              typeof fn === "function"
                ? (fn as () => (() => void) | null)()
                : (fn as (() => void) | null);
          }}
        />,
      );
    });
    await act(async () => {
      await esperarMicrotarefas();
    });
    await abrirDialogoESubirImagemEAjustar();
    await mexerNoEnquadramento();

    await act(async () => override!());
    expect(perguntaNaTela()?.textContent).toContain(
      "Descartar o que você escreveu?",
    );
    expect(adjusterEstaAberto()).toBe(true);
    // Com a pergunta na tela, o Voltar seguinte é "continuar editando".
    await act(async () => override!());
    expect(perguntaNaTela()).toBeNull();
    expect(adjusterEstaAberto()).toBe(true);

    await act(async () => override!());
    await act(async () =>
      localizarBotaoPorTexto(perguntaNaTela()!, "Descartar")!.click(),
    );
    expect(adjusterEstaAberto()).toBe(false);
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();
  });

  it("Escape no elemento focado fecha só o cropper; o próximo pede confirmação", async () => {
    await montar();
    await abrirDialogoESubirImagemEAjustar();

    await act(async () => {
      apertarEscapeNoFoco();
    });
    expect(adjusterEstaAberto()).toBe(false);
    expect(localizarBotaoPorTexto(hospedeiro, "Salvar Banner")).toBeDefined();
    expect(deleteStorageFile).not.toHaveBeenCalled();

    await act(async () => {
      apertarEscapeNoFoco();
    });
    await descartarAImagemNova();
  });
});
