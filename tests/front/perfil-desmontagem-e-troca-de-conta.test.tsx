// @vitest-environment jsdom
//
// Peça 2 (Trem 9): blindagem de `ProfileView` contra desmontagem, StrictMode
// e troca de conta durante leitura de FileReader, compressão, gravação no
// perfil (upload, avatar/capa predefinidos e remoção) e encerramento de sessão.
import { haOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { PREDEFINED_AVATARS, compressImage } from "@/utils/avatars";
import { PREDEFINED_COVERS, compressCoverImage } from "@/utils/covers";
import { type ReactNode, StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { adiar } from "./vetos-de-atualizacao/apoio";

const { updateProfile, logout, fetchAddresses, fetchUserOrders, onNavigate } =
  vi.hoisted(() => ({
    updateProfile: vi.fn(),
    logout: vi.fn(),
    fetchAddresses: vi.fn(),
    fetchUserOrders: vi.fn(),
    onNavigate: vi.fn(),
  }));

const CONTA_A = { id: "conta-a", email: "conta-a@example.com" };
const CONTA_B = { id: "conta-b", email: "conta-b@example.com" };
const PERFIL_COM_MIDIA = {
  full_name: "Cliente Teste",
  avatar_url: "https://fotos.test/avatar.png",
  cover_url: "https://fotos.test/capa.png",
};

const autenticacao: {
  user: typeof CONTA_A | null;
  profile: typeof PERFIL_COM_MIDIA;
} = {
  user: CONTA_A,
  profile: PERFIL_COM_MIDIA,
};

const BASE64 = "data:image/png;base64,Zm90by1vcmlnaW5hbA==";
const COMPRIMIDA = "data:image/jpeg;base64,Zm90by1jb21wcmltaWRh";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: autenticacao.user,
    profile: autenticacao.profile,
    fetchProfile: vi.fn(),
    logout,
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
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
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

type LeitorStub = {
  onload: ((ev: { target: { result: string } }) => Promise<void>) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  readAsDataURL: ReturnType<typeof vi.fn>;
  abort: ReturnType<typeof vi.fn>;
};

const uploads = [
  {
    nome: "foto",
    campo: "avatar_url",
    abrir: "button[aria-label='Trocar foto de perfil']",
    aba: "Foto Própria",
    inputId: "profile-avatar-upload-icon",
    comprimir: vi.mocked(compressImage),
    sucesso: "Foto de perfil atualizada!",
  },
  {
    nome: "capa",
    campo: "cover_url",
    abrir: "[title='Alterar capa de fundo']",
    aba: "Enviar Foto",
    inputId: "cover_file_input_profile",
    comprimir: vi.mocked(compressCoverImage),
    sucesso: "Capa de perfil personalizada atualizada!",
  },
] as const;

const acoesDiretas = [
  {
    nome: "avatar predefinido",
    abrir: "button[aria-label='Trocar foto de perfil']",
    aba: null,
    seletorBotao: `[role=dialog] button[title='${PREDEFINED_AVATARS[0].label}']`,
    campo: "avatar_url",
    sucesso: "Avatar atualizado com sucesso!",
  },
  {
    nome: "remover avatar",
    abrir: "button[aria-label='Trocar foto de perfil']",
    aba: "Foto Própria",
    seletorBotao: null,
    textoBotao: "Remover Foto",
    campo: "avatar_url",
    sucesso: "Foto de perfil removida.",
  },
  {
    nome: "capa predefinida",
    abrir: "[title='Alterar capa de fundo']",
    aba: null,
    seletorBotao: `[role=dialog] button[title='${PREDEFINED_COVERS[0].label}']`,
    campo: "cover_url",
    sucesso: "Capa de perfil atualizada!",
  },
  {
    nome: "remover capa",
    abrir: "[title='Alterar capa de fundo']",
    aba: null,
    seletorBotao: null,
    textoBotao: "Remover",
    campo: "cover_url",
    sucesso: "Capa de perfil removida.",
  },
] as const;

describe("ProfileView — blindagem contra desmontagem, StrictMode e troca de conta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let leitores: LeitorStub[];

  beforeAll(async () => {
    await import("@/views/customer/ProfileView");
  }, 60_000);

  beforeEach(() => {
    vi.resetAllMocks();
    autenticacao.user = CONTA_A;
    autenticacao.profile = PERFIL_COM_MIDIA;
    leitores = [];
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    // biome-ignore lint/complexity/useArrowFunction: vitest 4 exige function/class com new.
    vi.spyOn(globalThis, "FileReader").mockImplementation(function () {
      const leitor: LeitorStub = {
        onload: null,
        onerror: null,
        onabort: null,
        readAsDataURL: vi.fn(),
        abort: vi.fn(),
      };
      leitores.push(leitor);
      return leitor as unknown as FileReader;
    });
    vi.mocked(compressImage).mockResolvedValue(COMPRIMIDA);
    vi.mocked(compressCoverImage).mockResolvedValue(COMPRIMIDA);
    updateProfile.mockResolvedValue(true);
    logout.mockResolvedValue(undefined);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(haOperacaoSensivel()).toBe(false);
  });

  async function renderizar(strictMode = false) {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    const tela = <ProfileView onNavigate={onNavigate} />;
    await act(async () => {
      raiz.render(strictMode ? <StrictMode>{tela}</StrictMode> : tela);
    });
  }

  function botaoDoDialogo(texto: string) {
    return [
      ...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button"),
    ].find((b) => b.textContent?.trim() === texto);
  }

  async function abrirModal(abrirSeletor: string, aba: string | null) {
    if (!document.querySelector("[role=dialog]")) {
      await act(async () => {
        hospedeiro.querySelector<HTMLElement>(abrirSeletor)!.click();
      });
    }
    if (aba) {
      await act(async () => {
        botaoDoDialogo(aba)!.click();
      });
    }
  }

  async function iniciarUpload(u: (typeof uploads)[number], strict = false) {
    await renderizar(strict);
    await abrirModal(u.abrir, u.aba);
    const input = document.getElementById(u.inputId) as HTMLInputElement;
    const arquivo = new File(["img"], "foto.png", { type: "image/png" });
    await act(async () => {
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [arquivo],
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(leitores.length).toBeGreaterThanOrEqual(1);
    return leitores[leitores.length - 1];
  }

  function esperarSemToast() {
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  }

  describe.each(uploads)("upload de $nome", (u) => {
    it("unmount durante FileReader aborta leitor e ignora onload/onerror/onabort tardios", async () => {
      const leitor = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      act(() => raiz.unmount());

      expect(leitor.abort).toHaveBeenCalledTimes(1);

      await act(async () => {
        await leitor.onload?.({ target: { result: BASE64 } });
        leitor.onerror?.();
        leitor.onabort?.();
      });

      expect(u.comprimir).not.toHaveBeenCalled();
      expect(updateProfile).not.toHaveBeenCalled();
      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
    });

    it("unmount durante compressão não chama updateProfile, não exibe toast e limpa operacao-sensivel", async () => {
      const compressao = adiar<string>();
      u.comprimir.mockReturnValueOnce(compressao.promessa);
      const leitor = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      let leitura!: Promise<void>;
      await act(async () => {
        leitura = leitor.onload!({ target: { result: BASE64 } });
      });
      expect(u.comprimir).toHaveBeenCalledTimes(1);

      act(() => raiz.unmount());

      await act(async () => {
        compressao.resolver(COMPRIMIDA);
        await leitura;
      });

      expect(updateProfile).not.toHaveBeenCalled();
      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(haOperacaoSensivel()).toBe(false);
    });

    it("unmount durante updateProfile descarta sucesso/rejeição sem toast e limpa operacao-sensivel", async () => {
      const gravacao = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacao.promessa);
      const leitor = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      let leitura!: Promise<void>;
      await act(async () => {
        leitura = leitor.onload!({ target: { result: BASE64 } });
      });
      expect(updateProfile).toHaveBeenCalledExactlyOnceWith(
        { [u.campo]: COMPRIMIDA },
        "conta-a",
      );

      act(() => raiz.unmount());

      await act(async () => {
        gravacao.resolver(true);
        await leitura;
      });

      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(haOperacaoSensivel()).toBe(false);
    });

    it("troca de conta durante FileReader aborta leitor, descarta erro/leitura tardia e mantém conta B livre", async () => {
      const leitor = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      autenticacao.user = CONTA_B;
      await renderizar();

      expect(leitor.abort).toHaveBeenCalledTimes(1);
      const inputB = document.getElementById(u.inputId) as HTMLInputElement;
      expect(inputB.disabled).toBe(false);

      await act(async () => {
        await leitor.onload?.({ target: { result: BASE64 } });
        leitor.onerror?.();
      });

      expect(u.comprimir).not.toHaveBeenCalled();
      expect(updateProfile).not.toHaveBeenCalled();
      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(inputB.disabled).toBe(false);
    });

    it("troca de conta durante compressão/gravação de A não fecha modal nem destrava envio em curso de B", async () => {
      const gravacaoA = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacaoA.promessa);
      const leitorA = await iniciarUpload(u);
      let envioA!: Promise<void>;
      await act(async () => {
        envioA = leitorA.onload!({ target: { result: BASE64 } });
      });

      autenticacao.user = CONTA_B;
      await renderizar();
      expect(
        (document.getElementById(u.inputId) as HTMLInputElement).disabled,
      ).toBe(false);

      // Inicia envio da conta B enquanto A ainda aguarda updateProfile.
      const gravacaoB = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacaoB.promessa);
      const leitorB = await iniciarUpload(u);
      let envioB!: Promise<void>;
      await act(async () => {
        envioB = leitorB.onload!({ target: { result: BASE64 } });
      });
      expect(
        (document.getElementById(u.inputId) as HTMLInputElement).disabled,
      ).toBe(true);

      // Resposta tardia de A não pode avisar nem destravar o envio de B.
      await act(async () => {
        gravacaoA.resolver(true);
        await envioA;
      });
      esperarSemToast();
      expect(document.querySelector("[role=dialog]")).not.toBeNull();
      expect(
        (document.getElementById(u.inputId) as HTMLInputElement).disabled,
      ).toBe(true);

      // Só a resposta de B conclui B.
      await act(async () => {
        gravacaoB.resolver(true);
        await envioB;
      });
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(u.sucesso);
      expect(document.querySelector("[role=dialog]")).toBeNull();
    });

    it("StrictMode remonta montadoRef como true e o upload funciona normalmente", async () => {
      const leitor = await iniciarUpload(u, true);
      await act(async () => {
        await leitor.onload!({ target: { result: BASE64 } });
      });

      expect(updateProfile).toHaveBeenCalledExactlyOnceWith(
        { [u.campo]: COMPRIMIDA },
        "conta-a",
      );
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(u.sucesso);
      expect(document.querySelector("[role=dialog]")).toBeNull();
    });
  });

  describe.each(acoesDiretas)("$nome", (acao) => {
    async function acionar() {
      await abrirModal(acao.abrir, acao.aba);
      const btn = acao.seletorBotao
        ? document.querySelector<HTMLButtonElement>(acao.seletorBotao)!
        : botaoDoDialogo(acao.textoBotao)!;
      await act(async () => {
        btn.click();
      });
    }

    it("propaga contaDonaId na chamada a updateProfile", async () => {
      await renderizar();
      await acionar();

      expect(updateProfile).toHaveBeenCalledTimes(1);
      expect(updateProfile.mock.calls[0][1]).toBe("conta-a");
      expect(updateProfile.mock.calls[0][0]).toHaveProperty(acao.campo);
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(acao.sucesso);
    });

    it("unmount durante updateProfile descarta toast/setState (inclusive em rejeição)", async () => {
      const p1 = adiar<boolean>();
      updateProfile.mockReturnValueOnce(p1.promessa);
      await renderizar();
      await acionar();
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      act(() => raiz.unmount());
      await act(async () => {
        p1.rejeitar(new Error("falha de rede"));
      });

      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(haOperacaoSensivel()).toBe(false);
    });

    it("troca de conta durante updateProfile descarta resultado tardio sem afetar conta B", async () => {
      const pA = adiar<boolean>();
      updateProfile.mockReturnValueOnce(pA.promessa);
      await renderizar();
      await acionar();

      autenticacao.user = CONTA_B;
      await renderizar();

      await act(async () => {
        pA.resolver(true);
      });

      esperarSemToast();
      expect(document.querySelector("[role=dialog]")).not.toBeNull();
      expect(haOperacaoSensivel()).toBe(false);
    });
  });

  describe("encerrarSessao", () => {
    async function clicarSimSair() {
      const btnSair = [...hospedeiro.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Encerrar sessão"),
      )!;
      await act(async () => {
        btnSair.click();
      });
      const sim = [...document.body.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Sim, sair"),
      )!;
      await act(async () => {
        sim.click();
      });
    }

    it("unmount durante logout pendente (resolve/reject) finaliza sem erro", async () => {
      const p = adiar<void>();
      logout.mockReturnValueOnce(p.promessa);
      await renderizar();
      await clicarSimSair();
      expect(logout).toHaveBeenCalledTimes(1);

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      act(() => raiz.unmount());

      await act(async () => {
        p.resolver(undefined);
      });
      expect(erroConsole).not.toHaveBeenCalled();
    });

    it("troca de conta durante logout de A não destrava botão 'Saindo…' de B", async () => {
      const logoutA = adiar<void>();
      logout.mockReturnValueOnce(logoutA.promessa);
      await renderizar();
      await clicarSimSair();

      autenticacao.user = CONTA_B;
      await renderizar();

      const logoutB = adiar<void>();
      logout.mockReturnValueOnce(logoutB.promessa);
      await clicarSimSair();

      const botaoSaindoB = () =>
        [...hospedeiro.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("Saindo"),
        ) as HTMLButtonElement | undefined;
      expect(botaoSaindoB()?.disabled).toBe(true);

      await act(async () => {
        logoutA.resolver(undefined);
      });
      expect(botaoSaindoB()?.disabled).toBe(true);

      await act(async () => {
        logoutB.resolver(undefined);
      });
      expect(
        [...hospedeiro.querySelectorAll("button")].find((b) =>
          b.textContent?.includes("Encerrar sessão"),
        )?.disabled,
      ).toBe(false);
    });
  });
});
