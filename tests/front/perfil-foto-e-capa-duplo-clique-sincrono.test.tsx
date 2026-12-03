// @vitest-environment jsdom
//
// ProfileView: trava síncrona `useRef` contra duplo clique no mesmo tick
// nos 6 handlers de avatar e capa (predefinido, upload via FileReader e remover)
// e liberação da ref em todos os pontos de saída (sucesso, erro, !base64,
// onerror, onabort, catch de readAsDataURL e arquivo não-imagem).
import { PREDEFINED_AVATARS, compressImage } from "@/utils/avatars";
import { PREDEFINED_COVERS, compressCoverImage } from "@/utils/covers";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const { updateProfile, fetchAddresses, fetchUserOrders, onNavigate } =
  vi.hoisted(() => ({
    updateProfile: vi.fn(),
    fetchAddresses: vi.fn(),
    fetchUserOrders: vi.fn(),
    onNavigate: vi.fn(),
  }));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "conta-a", email: "conta-a@example.com" },
    profile: {
      full_name: "Cliente",
      avatar_url: "https://fotos.test/eu.png",
      cover_url: "https://fotos.test/capa.png",
    },
    logout: vi.fn(),
    isAdmin: false,
    loading: false,
    updateProfile,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses,
    deleteAddress: vi.fn(),
    loading: false,
  }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ orders: [], fetchUserOrders }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      storeName: "Loja de Teste",
      businessHours: "Seg-Sex: 8h as 19h",
      whatsappNumber: "34999999999",
    },
  }),
}));
vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => null,
}));
vi.mock("@/components/ui/custom/OrderTimeline", () => ({
  OrderTimeline: () => null,
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
vi.mock("@/utils/avatars", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/avatars")>()),
  compressImage: vi.fn(),
}));
vi.mock("@/utils/covers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utils/covers")>()),
  compressCoverImage: vi.fn(),
}));
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function pendurada<T>() {
  let resolver!: (v: T) => void;
  const promessa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

describe("ProfileView — trava síncrona contra duplo clique em avatar e capa", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeAll(async () => {
    await import("@/views/customer/ProfileView");
  }, 60_000);

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.mocked(compressImage).mockResolvedValue("data:image/jpeg;base64,avatar");
    vi.mocked(compressCoverImage).mockResolvedValue(
      "data:image/jpeg;base64,capa",
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderizar() {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz.render(<ProfileView onNavigate={onNavigate} />);
    });
  }

  const botaoDoDialogo = (texto: string) =>
    [
      ...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button"),
    ].find((b) => b.textContent?.trim() === texto);

  const botaoPorTitle = (title: string) =>
    [
      ...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button"),
    ].find((b) => b.getAttribute("title") === title);

  it("duplo clique síncrono em avatar predefinido dispara updateProfile 1x só", async () => {
    const p = pendurada<boolean>();
    updateProfile.mockReturnValue(p.promessa);
    await renderizar();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLElement>(
          "button[aria-label='Trocar foto de perfil']",
        )!
        .click();
    });

    const primeiro = botaoPorTitle(PREDEFINED_AVATARS[0].label)!;
    const segundo = botaoPorTitle(PREDEFINED_AVATARS[1].label)!;

    await act(async () => {
      primeiro.click();
      segundo.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    expect(updateProfile).toHaveBeenCalledTimes(1);

    await act(async () => p.resolver(true));
  });

  it("duplo clique síncrono em remover foto dispara updateProfile 1x só", async () => {
    const p = pendurada<boolean>();
    updateProfile.mockReturnValue(p.promessa);
    await renderizar();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLElement>(
          "button[aria-label='Trocar foto de perfil']",
        )!
        .click();
    });
    await act(async () => {
      botaoDoDialogo("Foto Própria")!.click();
    });

    const remover = botaoDoDialogo("Remover Foto")!;
    await act(async () => {
      remover.click();
      remover.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

    expect(updateProfile).toHaveBeenCalledTimes(1);

    await act(async () => p.resolver(true));
  });

  it("duplo clique síncrono em capa predefinida e remover capa dispara updateProfile 1x só", async () => {
    const p1 = pendurada<boolean>();
    updateProfile.mockReturnValueOnce(p1.promessa);
    await renderizar();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLElement>("[title='Alterar capa de fundo']")!
        .click();
    });

    const capa1 = botaoPorTitle(PREDEFINED_COVERS[0].label)!;
    const capa2 = botaoPorTitle(PREDEFINED_COVERS[1].label)!;
    await act(async () => {
      capa1.click();
      capa2.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(updateProfile).toHaveBeenCalledTimes(1);
    await act(async () => p1.resolver(false));

    const p2 = pendurada<boolean>();
    updateProfile.mockReturnValueOnce(p2.promessa);
    const removerCapa = botaoDoDialogo("Remover")!;
    await act(async () => {
      removerCapa.click();
      removerCapa.click();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(updateProfile).toHaveBeenCalledTimes(2);
    await act(async () => p2.resolver(true));
  });

  it("upload de foto e capa: segundo change síncrono durante FileReader ativo não abre outro leitor nem chama updateProfile 2x; erro/abort/!base64 liberam", async () => {
    const leitores: Array<{
      onload: ((ev: ProgressEvent<FileReader>) => unknown) | null;
      onerror: (() => void) | null;
      onabort: (() => void) | null;
      readAsDataURL: ReturnType<typeof vi.fn>;
    }> = [];
    // biome-ignore lint/complexity/useArrowFunction: dublê chamado com new pelo handler.
    vi.spyOn(globalThis, "FileReader").mockImplementation(function () {
      const r = {
        onload: null as ((ev: ProgressEvent<FileReader>) => unknown) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        readAsDataURL: vi.fn(),
      };
      leitores.push(r);
      return r as unknown as FileReader;
    });

    updateProfile.mockResolvedValue(false);
    await renderizar();
    await act(async () => {
      hospedeiro
        .querySelector<HTMLElement>(
          "button[aria-label='Trocar foto de perfil']",
        )!
        .click();
    });
    await act(async () => {
      botaoDoDialogo("Foto Própria")!.click();
    });

    const inputAvatar = document.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="file"]',
    )!;
    expect(inputAvatar).toBeTruthy();
    const disparar = (input: HTMLInputElement, arquivo: File) => {
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [arquivo],
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    const img = new File(["img"], "foto.png", { type: "image/png" });
    await act(async () => {
      disparar(inputAvatar, img);
      disparar(inputAvatar, img);
    });
    expect(leitores).toHaveLength(1);

    // Abort libera a ref para tentar de novo.
    await act(async () => {
      leitores[0].onabort?.();
    });
    await act(async () => {
      disparar(inputAvatar, img);
    });
    expect(leitores).toHaveLength(2);

    // !base64 também libera a ref.
    await act(async () => {
      await leitores[1].onload?.({
        target: { result: "" },
      } as unknown as ProgressEvent<FileReader>);
    });
    await act(async () => {
      disparar(inputAvatar, img);
    });
    expect(leitores).toHaveLength(3);

    // onload completo dispara updateProfile 1x e libera no finally.
    await act(async () => {
      await leitores[2].onload?.({
        target: { result: "data:image/png;base64,abc" },
      } as unknown as ProgressEvent<FileReader>);
    });
    expect(updateProfile).toHaveBeenCalledTimes(1);

    // Agora testa capa: segundo change síncrono bloqueado durante FileReader ativo, e onerror libera.
    await act(async () => {
      document
        .querySelector("[role=dialog]")
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });
    await act(async () => {
      hospedeiro
        .querySelector<HTMLElement>("[title='Alterar capa de fundo']")!
        .click();
    });
    await act(async () => {
      botaoDoDialogo("Enviar Foto")!.click();
    });
    const inputCapa = document.getElementById(
      "cover_file_input_profile",
    ) as HTMLInputElement;
    const antesCapa = leitores.length;
    await act(async () => {
      disparar(inputCapa, img);
      disparar(inputCapa, img);
    });
    expect(leitores).toHaveLength(antesCapa + 1);

    await act(async () => {
      leitores.at(antesCapa)?.onerror?.();
    });
    await act(async () => {
      disparar(inputCapa, img);
    });
    expect(leitores).toHaveLength(antesCapa + 2);

    // Erro síncrono em readAsDataURL também libera a ref.
    await act(async () => {
      leitores.at(antesCapa + 1)?.onabort?.();
    });
    // biome-ignore lint/complexity/useArrowFunction: dublê chamado com new pelo handler.
    vi.spyOn(globalThis, "FileReader").mockImplementationOnce(function () {
      const r = {
        onload: null,
        onerror: null,
        onabort: null,
        readAsDataURL: vi.fn(() => {
          throw new Error("Falha readAsDataURL");
        }),
      };
      leitores.push(r);
      return r as unknown as FileReader;
    });
    await act(async () => {
      disparar(inputCapa, img);
    });
    await act(async () => {
      disparar(inputCapa, img);
    });
    expect(leitores).toHaveLength(antesCapa + 4);
  });
});
