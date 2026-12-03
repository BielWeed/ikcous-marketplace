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

    it("unmount durante compressão (resolve e rejeição) não chama updateProfile, não exibe toast e limpa operacao-sensivel", async () => {
      for (const desfecho of ["resolve", "reject"] as const) {
        vi.clearAllMocks();
        autenticacao.user = CONTA_A;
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
          if (desfecho === "resolve") compressao.resolver(COMPRIMIDA);
          else compressao.rejeitar(new Error("falha compressao"));
          await leitura;
        });

        expect(updateProfile).not.toHaveBeenCalled();
        esperarSemToast();
        expect(erroConsole).not.toHaveBeenCalled();
        expect(haOperacaoSensivel()).toBe(false);
        erroConsole.mockRestore();
        raiz = createRoot(hospedeiro);
      }
    });

    it("unmount durante updateProfile descarta sucesso e rejeição sem toast e limpa operacao-sensivel", async () => {
      for (const desfecho of ["resolve", "reject"] as const) {
        vi.clearAllMocks();
        autenticacao.user = CONTA_A;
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
          if (desfecho === "resolve") gravacao.resolver(true);
          else gravacao.rejeitar(new Error("falha de rede"));
          await leitura;
        });

        esperarSemToast();
        expect(erroConsole).not.toHaveBeenCalled();
        expect(haOperacaoSensivel()).toBe(false);
        erroConsole.mockRestore();
        raiz = createRoot(hospedeiro);
      }
    });

    it("troca de conta durante compressão rejeitada descarta erro sem toast nem destravar conta B", async () => {
      const compressaoA = adiar<string>();
      u.comprimir.mockReturnValueOnce(compressaoA.promessa);
      const leitorA = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      let envioA!: Promise<void>;
      await act(async () => {
        envioA = leitorA.onload!({ target: { result: BASE64 } });
      });

      autenticacao.user = CONTA_B;
      await renderizar();

      const gravacaoB = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacaoB.promessa);
      u.comprimir.mockResolvedValueOnce(COMPRIMIDA);
      const leitorB = await iniciarUpload(u);
      let envioB!: Promise<void>;
      await act(async () => {
        envioB = leitorB.onload!({ target: { result: BASE64 } });
      });

      await act(async () => {
        compressaoA.rejeitar(new Error("falha compressao A"));
        await envioA;
      });
      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(
        (document.getElementById(u.inputId) as HTMLInputElement).disabled,
      ).toBe(true);

      await act(async () => {
        gravacaoB.resolver(true);
        await envioB;
      });
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(u.sucesso);
    });

    it("troca de conta durante updateProfile rejeitado descarta erro sem toast nem destravar conta B", async () => {
      const gravacaoA = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacaoA.promessa);
      const leitorA = await iniciarUpload(u);
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      let envioA!: Promise<void>;
      await act(async () => {
        envioA = leitorA.onload!({ target: { result: BASE64 } });
      });

      autenticacao.user = CONTA_B;
      await renderizar();

      const gravacaoB = adiar<boolean>();
      updateProfile.mockReturnValueOnce(gravacaoB.promessa);
      const leitorB = await iniciarUpload(u);
      let envioB!: Promise<void>;
      await act(async () => {
        envioB = leitorB.onload!({ target: { result: BASE64 } });
      });

      await act(async () => {
        gravacaoA.rejeitar(new Error("falha rede A"));
        await envioA;
      });
      esperarSemToast();
      expect(erroConsole).not.toHaveBeenCalled();
      expect(
        (document.getElementById(u.inputId) as HTMLInputElement).disabled,
      ).toBe(true);

      await act(async () => {
        gravacaoB.resolver(true);
        await envioB;
      });
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(u.sucesso);
    });

    it.each([
      ["A -> B -> A", CONTA_B],
      ["A -> null -> A", null],
    ] as const)(
      "bug ABA (%s): envio antigo #1 de A (após compressão e updateProfile, resolve/reject) não afeta operação #2 de A",
      async (_rotulo, intermediario) => {
        const compressao1 = adiar<string>();
        u.comprimir.mockReturnValueOnce(compressao1.promessa);
        const leitor1 = await iniciarUpload(u);
        let envio1!: Promise<void>;
        await act(async () => {
          envio1 = leitor1.onload!({ target: { result: BASE64 } });
        });

        // A sai para intermediário (B ou null) e volta para A sem desmontar.
        autenticacao.user = intermediario;
        await renderizar();
        autenticacao.user = CONTA_A;
        await renderizar();

        // Inicia operação #2 de A.
        const gravacao2 = adiar<boolean>();
        u.comprimir.mockResolvedValueOnce(COMPRIMIDA);
        updateProfile.mockReturnValueOnce(gravacao2.promessa);
        const leitor2 = await iniciarUpload(u);
        let envio2!: Promise<void>;
        await act(async () => {
          envio2 = leitor2.onload!({ target: { result: BASE64 } });
        });
        expect(updateProfile).toHaveBeenCalledTimes(1);
        expect(
          (document.getElementById(u.inputId) as HTMLInputElement).disabled,
        ).toBe(true);

        // Compressão antiga #1 resolve tarde: NÃO pode chamar updateProfile nem destravar #2.
        await act(async () => {
          compressao1.resolver(COMPRIMIDA);
          await envio1;
        });
        expect(updateProfile).toHaveBeenCalledTimes(1);
        esperarSemToast();
        expect(document.querySelector("[role=dialog]")).not.toBeNull();
        expect(
          (document.getElementById(u.inputId) as HTMLInputElement).disabled,
        ).toBe(true);

        // Agora também testa promessa #1 em voo no updateProfile (rejeição) com ABA.
        await act(async () => {
          gravacao2.resolver(true);
          await envio2;
        });
        expect(toast.success).toHaveBeenCalledTimes(1);
        vi.mocked(toast.success).mockClear();

        const gravacao3 = adiar<boolean>();
        u.comprimir.mockResolvedValueOnce(COMPRIMIDA);
        updateProfile.mockReturnValueOnce(gravacao3.promessa);
        const leitor3 = await iniciarUpload(u);
        let envio3!: Promise<void>;
        await act(async () => {
          envio3 = leitor3.onload!({ target: { result: BASE64 } });
        });

        autenticacao.user = intermediario;
        await renderizar();
        autenticacao.user = CONTA_A;
        await renderizar();

        const gravacao4 = adiar<boolean>();
        u.comprimir.mockResolvedValueOnce(COMPRIMIDA);
        updateProfile.mockReturnValueOnce(gravacao4.promessa);
        const leitor4 = await iniciarUpload(u);
        let envio4!: Promise<void>;
        await act(async () => {
          envio4 = leitor4.onload!({ target: { result: BASE64 } });
        });

        const erroConsole = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        await act(async () => {
          gravacao3.rejeitar(new Error("falha antiga A"));
          await envio3;
        });
        esperarSemToast();
        expect(erroConsole).not.toHaveBeenCalled();
        expect(document.querySelector("[role=dialog]")).not.toBeNull();
        expect(
          (document.getElementById(u.inputId) as HTMLInputElement).disabled,
        ).toBe(true);

        await act(async () => {
          gravacao4.resolver(true);
          await envio4;
        });
        expect(toast.success).toHaveBeenCalledExactlyOnceWith(u.sucesso);
        expect(document.querySelector("[role=dialog]")).toBeNull();
      },
    );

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

  it("uploads simultâneos de avatar e capa na mesma conta não abortam o leitor um do outro", async () => {
    const [avatarSpec, coverSpec] = uploads;
    const gravacaoAvatar = adiar<boolean>();
    const gravacaoCapa = adiar<boolean>();

    const leitorAvatar = await iniciarUpload(avatarSpec);
    await act(async () => {
      document
        .querySelector("[role=dialog]")
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });

    const leitorCapa = await iniciarUpload(coverSpec);
    expect(leitorAvatar.abort).not.toHaveBeenCalled();
    expect(leitorCapa.abort).not.toHaveBeenCalled();

    updateProfile
      .mockReturnValueOnce(gravacaoAvatar.promessa)
      .mockReturnValueOnce(gravacaoCapa.promessa);

    let envioAvatar!: Promise<void>;
    let envioCapa!: Promise<void>;
    await act(async () => {
      envioAvatar = leitorAvatar.onload!({ target: { result: BASE64 } });
      envioCapa = leitorCapa.onload!({ target: { result: BASE64 } });
    });

    expect(updateProfile).toHaveBeenCalledTimes(2);
    expect(updateProfile).toHaveBeenNthCalledWith(
      1,
      { avatar_url: COMPRIMIDA },
      "conta-a",
    );
    expect(updateProfile).toHaveBeenNthCalledWith(
      2,
      { cover_url: COMPRIMIDA },
      "conta-a",
    );

    await act(async () => {
      gravacaoAvatar.resolver(true);
      gravacaoCapa.resolver(true);
      await Promise.all([envioAvatar, envioCapa]);
    });

    expect(toast.success).toHaveBeenCalledWith(avatarSpec.sucesso);
    expect(toast.success).toHaveBeenCalledWith(coverSpec.sucesso);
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

    it.each([
      ["A -> B -> A", CONTA_B],
      ["A -> null -> A", null],
    ] as const)(
      "bug ABA (%s): resposta tardia #1 de A (resolve/reject) não destrava nem fecha modal de operação #2 de A",
      async (_rotulo, intermediario) => {
        const p1 = adiar<boolean>();
        updateProfile.mockReturnValueOnce(p1.promessa);
        await renderizar();
        await acionar();

        autenticacao.user = intermediario;
        await renderizar();
        autenticacao.user = CONTA_A;
        await renderizar();

        const p2 = adiar<boolean>();
        updateProfile.mockReturnValueOnce(p2.promessa);
        await acionar();

        const btn2 = () =>
          acao.seletorBotao
            ? document.querySelector<HTMLButtonElement>(acao.seletorBotao)!
            : botaoDoDialogo(acao.textoBotao)!;
        expect(btn2().disabled).toBe(true);

        const erroConsole = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        await act(async () => {
          p1.rejeitar(new Error("erro tardio A1"));
        });
        esperarSemToast();
        expect(erroConsole).not.toHaveBeenCalled();
        expect(document.querySelector("[role=dialog]")).not.toBeNull();
        expect(btn2().disabled).toBe(true);

        await act(async () => {
          p2.resolver(true);
        });
        expect(toast.success).toHaveBeenCalledExactlyOnceWith(acao.sucesso);
        expect(document.querySelector("[role=dialog]")).toBeNull();
      },
    );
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

    it("unmount durante logout pendente (resolve e reject) finaliza sem erro nem log", async () => {
      for (const desfecho of ["resolve", "reject"] as const) {
        vi.clearAllMocks();
        autenticacao.user = CONTA_A;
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
          if (desfecho === "resolve") p.resolver(undefined);
          else p.rejeitar(new Error("falha logout unmount"));
        });
        expect(erroConsole).not.toHaveBeenCalled();
        erroConsole.mockRestore();
        raiz = createRoot(hospedeiro);
      }
    });

    it("troca de conta durante logout de A (resolve e reject) não loga erro nem destrava botão 'Saindo…' de B", async () => {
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

      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      await act(async () => {
        logoutA.rejeitar(new Error("falha logout A"));
      });
      expect(erroConsole).not.toHaveBeenCalled();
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

    it.each([
      ["A -> B -> A", CONTA_B],
      ["A -> null -> A", null],
    ] as const)(
      "bug ABA (%s): logout antigo #1 de A rejeitando tarde não loga erro nem destrava saída #2 de A",
      async (_rotulo, intermediario) => {
        const logout1 = adiar<void>();
        logout.mockReturnValueOnce(logout1.promessa);
        await renderizar();
        await clicarSimSair();

        autenticacao.user = intermediario;
        await renderizar();
        autenticacao.user = CONTA_A;
        await renderizar();

        const logout2 = adiar<void>();
        logout.mockReturnValueOnce(logout2.promessa);
        await clicarSimSair();

        const botaoSaindo2 = () =>
          [...hospedeiro.querySelectorAll("button")].find((b) =>
            b.textContent?.includes("Saindo"),
          ) as HTMLButtonElement | undefined;
        expect(botaoSaindo2()?.disabled).toBe(true);

        const erroConsole = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        await act(async () => {
          logout1.rejeitar(new Error("falha antiga logout A"));
        });
        expect(erroConsole).not.toHaveBeenCalled();
        expect(botaoSaindo2()?.disabled).toBe(true);

        await act(async () => {
          logout2.resolver(undefined);
        });
        expect(
          [...hospedeiro.querySelectorAll("button")].find((b) =>
            b.textContent?.includes("Encerrar sessão"),
          )?.disabled,
        ).toBe(false);
      },
    );
  });
});
