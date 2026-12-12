// @vitest-environment jsdom
//
// A conexão cai DEPOIS de o banner novo gravar. A tela dizia "Erro ao salvar
// as configurações do banner.", continuava em "Novo Banner" e o segundo Salvar
// fazia outro INSERT: dois banners iguais para todas as clientes. Agora o
// editor de banner novo gera o id no aparelho ao abrir e manda o MESMO id em
// toda tentativa; se a lista relida já traz o banner, o editor sai do modo
// novo. O dublê do `addBanner` faz o papel do banco: guarda a linha mesmo
// quando a resposta se perde, e trata id repetido como "já gravado" (o hook
// real faz isso pelo 23505 `banners_pkey`, provado no teste do hook).
import { chaveDoUsuario } from "@/lib/fila-offline-por-usuario";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  abrirNovoBannerPelaBarra,
  escolherImagemPropria,
  esperarEditorFechadoPorSalvar,
} from "./helpers/editor-de-banner";

type BannerFalso = Record<string, unknown> & { id: string };

const h = vi.hoisted(() => ({
  banco: [] as Array<Record<string, unknown> & { id: string }>,
  // A lista que a tela enxerga (muda quando o "hook" relê).
  definirLista: null as null | ((lista: unknown[]) => void),
  respostaDoAdd: "normal" as "normal" | "queda" | "recusa",
  // Se a releitura da lista depois da queda traz o banner gravado.
  releituraTrazOBanner: true,
  // Simula remontagem (F5) em que a lista ainda não trouxe o banner gravado.
  listaAoMontarSoExistente: false,
  addBanner: vi.fn(),
  updateBanner: vi.fn(),
  uploadBannerImage: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

const existente: BannerFalso = {
  id: "banner-existente-1",
  imageUrl:
    "https://proj.supabase.co/storage/v1/object/public/banners/existente.jpg",
  title: "Campanha Ativa",
  link: "",
  position: "home_top",
  active: true,
  order: 1,
};

const urlNova =
  "https://proj.supabase.co/storage/v1/object/public/banners/novo.jpg";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" } }),
}));

vi.mock("@/hooks/useBanners", async () => {
  const { useState } = await import("react");
  return {
    useBanners: () => {
      const [lista, setLista] = useState<unknown[]>(() =>
        h.listaAoMontarSoExistente ? [{ ...existente }] : [...h.banco],
      );
      h.definirLista = setLista;
      return {
        banners: lista,
        isLoaded: true,
        uploadBannerImage: h.uploadBannerImage,
        addBanner: h.addBanner,
        updateBanner: h.updateBanner,
        deleteBanner: vi.fn(),
        deleteStorageFile: vi.fn().mockResolvedValue(undefined),
        reorderBanners: vi.fn(),
        refreshBanners: vi.fn(),
      };
    },
  };
});
vi.mock("@/hooks/useProducts", () => ({
  useProducts: () => ({ products: [] }),
}));
vi.mock("@/hooks/useCoupons", () => ({ useCoupons: () => ({}) }));
vi.mock("@/hooks/useCategories", () => ({
  useCategories: () => ({ categories: [] }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { primaryColor: "#FFBF00" } }),
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: h.toastError,
    info: h.toastInfo,
    warning: vi.fn(),
    loading: vi.fn(() => "toast-id"),
    dismiss: vi.fn(),
  },
}));

class ObservadorFalso {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const esperar = (ms = 0) => new Promise((r) => setTimeout(r, ms));

const botaoSalvar = () =>
  [...document.body.querySelectorAll("button")].find((b) =>
    ["Salvar Banner", "Salvar Alterações"].includes(
      b.textContent?.trim() ?? "",
    ),
  ) as HTMLButtonElement | undefined;

const tituloDoEditor = () =>
  [...document.body.querySelectorAll("h1, h2")]
    .map((t) => t.textContent?.trim())
    .find((t) => t === "Novo Banner" || t === "Editar Banner");

const novosNoBanco = () => h.banco.filter((l) => l.id !== existente.id);

// O "banco": guarda a linha antes de decidir a resposta. Id repetido = já
// gravado (o hook real devolve sucesso pelo 23505 da chave primária).
function addBannerQueGrava(
  banner: Record<string, unknown>,
  opcoes?: { idDoFormulario?: string },
) {
  const id = opcoes?.idDoFormulario ?? `gerado-${h.banco.length}`;
  if (h.respostaDoAdd === "recusa") {
    return Promise.reject({ code: "23514", message: "check violation" });
  }
  const jaGravado = h.banco.find((l) => l.id === id);
  if (jaGravado) {
    return Promise.resolve({
      id,
      recuperadoAposConflito: true,
      bannerGravado: jaGravado,
    });
  }
  const linha = { ...banner, id };
  h.banco.push(linha);
  if (h.respostaDoAdd === "queda") {
    // O hook real avisa e relê a lista; aqui a releitura é a troca da lista.
    if (h.releituraTrazOBanner) h.definirLista?.([...h.banco]);
    return Promise.reject({ message: "TypeError: Failed to fetch", code: "" });
  }
  return Promise.resolve({
    id,
    recuperadoAposConflito: false,
    bannerGravado: linha,
  });
}

describe("AdminBannersView — a conexão cai depois de o banner novo gravar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let armazem: Map<string, string>;
  const CHAVE_RASCUNHO = chaveDoUsuario("admin_banner_form_draft", "lojista-1");
  const UUID_V4 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  beforeEach(() => {
    vi.clearAllMocks();
    h.banco = [{ ...existente }];
    h.respostaDoAdd = "normal";
    h.releituraTrazOBanner = true;
    h.listaAoMontarSoExistente = false;
    h.addBanner.mockImplementation(addBannerQueGrava);
    h.updateBanner.mockResolvedValue(undefined);
    h.uploadBannerImage.mockResolvedValue(urlNova);
    vi.stubGlobal("IntersectionObserver", ObservadorFalso);
    vi.stubGlobal("ResizeObserver", ObservadorFalso);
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
    armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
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

  async function renderizar() {
    const { AdminBannersView } = await import("@/views/admin/AdminBannersView");
    await act(async () => {
      raiz.render(
        <AdminBannersView
          onNavigate={vi.fn()}
          active={true}
          onSetDirty={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await esperar();
    });
  }

  async function remontar() {
    act(() => {
      raiz.unmount();
    });
    raiz = createRoot(hospedeiro);
    await renderizar();
  }

  async function escolherEEnviarImagem(nomeArquivo = "novo.jpg") {
    await escolherImagemPropria();
    const campo = document.getElementById("banner-upload") as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      value: [new File(["x"], nomeArquivo, { type: "image/jpeg" })],
      configurable: true,
    });
    await act(async () => {
      campo.dispatchEvent(new Event("change", { bubbles: true }));
      await esperar();
      await esperar();
    });
  }

  async function montarEAbrirNovoComImagem() {
    await renderizar();
    await abrirNovoBannerPelaBarra();
    await escolherEEnviarImagem("novo.jpg");
  }

  async function clicarNoAviso(texto: string) {
    const aviso = hospedeiro.querySelector("aside");
    if (!aviso) throw new Error("Aviso de rascunho ausente");
    const botao = [...aviso.querySelectorAll("button")].find((b) =>
      b.textContent?.includes(texto),
    ) as HTMLButtonElement | undefined;
    if (!botao) throw new Error(`Botão ${texto} ausente no aviso`);
    await act(async () => botao.click());
    await act(async () => {
      await esperar();
      await esperar();
    });
  }

  async function tocarSalvar() {
    const salvar = botaoSalvar();
    expect(salvar).toBeDefined();
    await act(async () => {
      salvar!.click();
      await esperar();
      await esperar();
    });
  }

  it("gravou, caiu, a lista relida traz o banner: sai do modo novo e não cria outro", async () => {
    await montarEAbrirNovoComImagem();
    expect(tituloDoEditor()).toBe("Novo Banner");

    h.respostaDoAdd = "queda";
    await tocarSalvar();
    expect(h.toastError).not.toHaveBeenCalledWith(
      "Erro ao salvar as configurações do banner.",
    );
    expect(tituloDoEditor()).toBe("Editar Banner");

    h.respostaDoAdd = "normal";
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(1);
    expect(novosNoBanco()).toHaveLength(1);
    esperarEditorFechadoPorSalvar();
  });

  it("gravou, caiu, a releitura não trouxe: o 2º Salvar repete o MESMO id e o banco fica com UM", async () => {
    await montarEAbrirNovoComImagem();
    h.respostaDoAdd = "queda";
    h.releituraTrazOBanner = false;
    await tocarSalvar();
    expect(tituloDoEditor()).toBe("Novo Banner");

    h.respostaDoAdd = "normal";
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(2);
    const [, primeira] = h.addBanner.mock.calls[0];
    const [, segunda] = h.addBanner.mock.calls[1];
    expect(primeira?.idDoFormulario).toEqual(expect.any(String));
    expect(segunda?.idDoFormulario).toBe(primeira?.idDoFormulario);
    expect(novosNoBanco()).toHaveLength(1);
    esperarEditorFechadoPorSalvar();
  });

  it("controle: recusa real do banco (23514) não é queda e continua avisando erro", async () => {
    await montarEAbrirNovoComImagem();
    h.respostaDoAdd = "recusa";
    await tocarSalvar();

    expect(novosNoBanco()).toHaveLength(0);
    expect(h.toastError).toHaveBeenCalledWith(
      "Erro ao salvar as configurações do banner.",
    );
    expect(tituloDoEditor()).toBe("Novo Banner");
  });

  it("cada banner novo ganha um id próprio (abrir o editor de novo não reaproveita)", async () => {
    await montarEAbrirNovoComImagem();
    await tocarSalvar();
    esperarEditorFechadoPorSalvar();

    await abrirNovoBannerPelaBarra();
    await escolherImagemPropria();
    const campo = document.getElementById("banner-upload") as HTMLInputElement;
    Object.defineProperty(campo, "files", {
      value: [new File(["y"], "outro.jpg", { type: "image/jpeg" })],
      configurable: true,
    });
    await act(async () => {
      campo.dispatchEvent(new Event("change", { bubbles: true }));
      await esperar();
      await esperar();
    });
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(2);
    const [, primeira] = h.addBanner.mock.calls[0];
    const [, segunda] = h.addBanner.mock.calls[1];
    expect(segunda?.idDoFormulario).not.toBe(primeira?.idDoFormulario);
    expect(novosNoBanco()).toHaveLength(2);
  });

  it("gravou, caiu, F5 + Recuperar (lista ainda sem o banner): 2º Salvar envia o MESMO UUID e não duplica", async () => {
    await montarEAbrirNovoComImagem();
    h.respostaDoAdd = "queda";
    h.releituraTrazOBanner = false;
    h.listaAoMontarSoExistente = true;
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(1);
    const id1 = h.addBanner.mock.calls[0][1]?.idDoFormulario as string;
    expect(id1).toMatch(UUID_V4);
    expect(JSON.parse(armazem.get(CHAVE_RASCUNHO)!).idDoFormulario).toBe(id1);

    await remontar();
    await abrirNovoBannerPelaBarra();
    await clicarNoAviso("Recuperar");
    expect(tituloDoEditor()).toBe("Novo Banner");

    h.respostaDoAdd = "normal";
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(2);
    expect(h.addBanner.mock.calls[1][1]?.idDoFormulario).toBe(id1);
    expect(novosNoBanco()).toHaveLength(1);
    expect(armazem.has(CHAVE_RASCUNHO)).toBe(false);
    esperarEditorFechadoPorSalvar();
  });

  it("gravou, caiu, F5 + Recuperar (lista já traz o banner): troca para Editar Banner sem duplicar", async () => {
    await montarEAbrirNovoComImagem();
    h.respostaDoAdd = "queda";
    h.releituraTrazOBanner = false;
    h.listaAoMontarSoExistente = false;
    await tocarSalvar();

    const id1 = h.addBanner.mock.calls[0][1]?.idDoFormulario as string;
    expect(id1).toMatch(UUID_V4);
    expect(JSON.parse(armazem.get(CHAVE_RASCUNHO)!).idDoFormulario).toBe(id1);

    await remontar();
    await abrirNovoBannerPelaBarra();
    await clicarNoAviso("Recuperar");

    expect(tituloDoEditor()).toBe("Editar Banner");
    expect(h.toastInfo).toHaveBeenCalledWith(
      "O banner foi salvo. Agora você está na edição dele.",
    );

    h.respostaDoAdd = "normal";
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(1);
    expect(novosNoBanco()).toHaveLength(1);
    expect(armazem.has(CHAVE_RASCUNHO)).toBe(false);
    esperarEditorFechadoPorSalvar();
  });

  it("após sucesso confirmado, limpa rascunho/UUID e novo banner após F5 usa UUID diferente", async () => {
    await montarEAbrirNovoComImagem();
    await tocarSalvar();
    esperarEditorFechadoPorSalvar();

    const id1 = h.addBanner.mock.calls[0][1]?.idDoFormulario as string;
    expect(id1).toMatch(UUID_V4);
    expect(armazem.has(CHAVE_RASCUNHO)).toBe(false);

    await remontar();
    await abrirNovoBannerPelaBarra();
    expect(hospedeiro.querySelector("aside")).toBeNull();
    await escolherEEnviarImagem("outro.jpg");
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(2);
    const id2 = h.addBanner.mock.calls[1][1]?.idDoFormulario as string;
    expect(id2).toMatch(UUID_V4);
    expect(id2).not.toBe(id1);
    expect(novosNoBanco()).toHaveLength(2);
    expect(armazem.has(CHAVE_RASCUNHO)).toBe(false);
  });

  it("clicar em Descartar no aviso de rascunho limpa o UUID e novo banner usa outro", async () => {
    const idAntigo = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    armazem.set(
      CHAVE_RASCUNHO,
      JSON.stringify({
        formData: {
          imageUrl: urlNova,
          title: "Rascunho antigo",
          position: "home_top",
          active: true,
          order: 2,
        },
        idDoFormulario: idAntigo,
        savedAt: new Date().toISOString(),
      }),
    );

    await renderizar();
    await abrirNovoBannerPelaBarra();
    await clicarNoAviso("Descartar");
    expect(hospedeiro.querySelector("aside")).toBeNull();
    expect(armazem.has(CHAVE_RASCUNHO)).toBe(false);

    await escolherEEnviarImagem("fresco.jpg");
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(1);
    const idNovo = h.addBanner.mock.calls[0][1]?.idDoFormulario as string;
    expect(idNovo).toMatch(UUID_V4);
    expect(idNovo).not.toBe(idAntigo);
  });

  it("rascunho antigo de banner novo com idDoFormulario inválido recupera normalmente e gera UUID v4", async () => {
    armazem.set(
      CHAVE_RASCUNHO,
      JSON.stringify({
        formData: {
          imageUrl: urlNova,
          title: "Banner legado",
          position: "home_top",
          active: true,
          order: 2,
        },
        idDoFormulario: "invalido",
        savedAt: new Date().toISOString(),
      }),
    );

    await renderizar();
    await abrirNovoBannerPelaBarra();
    await clicarNoAviso("Recuperar");
    await tocarSalvar();

    expect(h.addBanner).toHaveBeenCalledTimes(1);
    const idEnviado = h.addBanner.mock.calls[0][1]?.idDoFormulario as string;
    expect(idEnviado).toMatch(UUID_V4);
    expect(idEnviado).not.toBe("invalido");
    esperarEditorFechadoPorSalvar();
  });
});
