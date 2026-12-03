// @vitest-environment jsdom
/**
 * AccountSettingsView — proteção síncrona contra duplo disparo nos 6 handlers
 * de avatar/capa (`atualizandoAvatarRef`, `atualizandoCapaRef`) e em
 * `handleChangePassword` (`atualizandoSenhaRef`):
 * 1. Dois cliques/submits/changes síncronos no mesmo `act` disparam só 1 operação.
 * 2. Early returns de validação (sem arquivo, não-imagem, 4 validações de senha)
 *    não travam as refs; `reader.onabort`, `reader.onerror`, `!base64` e `catch`
 *    liberam a ref.
 * 3. Troca de conta A → B zera as refs de avatar/capa para não travar B, e o
 *    fim tardio da operação de A (resolve/rejeita/onerror/onabort) NÃO destrava
 *    a operação em curso de B, liberando sempre `operacao-sensivel`.
 */
import { haOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { compressImage } from "@/utils/avatars";
import { compressCoverImage } from "@/utils/covers";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, fetchProfile, updateProfile, updatePassword } = vi.hoisted(() => ({
  rpc: vi.fn(),
  fetchProfile: vi.fn(),
  updateProfile: vi.fn(),
  updatePassword: vi.fn(),
}));

const CONTA_A = { id: "conta-a", email: "conta-a@fixture.invalid" };
const CONTA_B = { id: "conta-b", email: "conta-b@fixture.invalid" };
const PERFIL_A = { avatar_url: "/avatar-a.png", cover_url: "/capa-a.png" };
const PERFIL_B = { avatar_url: "/avatar-b.png", cover_url: "/capa-b.png" };
const autenticacao: {
  user: typeof CONTA_A | null;
  profile: typeof PERFIL_A;
} = { user: CONTA_A, profile: PERFIL_A };

const BASE64 = "data:image/png;base64,Zm90by1vcmlnaW5hbA==";
const COMPRIMIDA = "data:image/jpeg;base64,Zm90by1jb21wcmltaWRh";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: autenticacao.user,
    profile: autenticacao.profile,
    fetchProfile,
    updateProfile,
    updatePassword,
  }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { rpc } }));
vi.mock("@/components/account/PrivacidadeEMeusDados", () => ({
  PrivacidadeEMeusDados: () => null,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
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
vi.stubGlobal("ResizeObserver", ObserverStub);
vi.stubGlobal("IntersectionObserver", ObserverStub);

type Leitor = {
  onload:
    | ((evento: { target: { result: string | null } }) => Promise<void>)
    | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  readAsDataURL: ReturnType<typeof vi.fn>;
};

function adiar<T>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

function digitar(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
}

function botaoDialog(texto: string) {
  const encontrado = [
    ...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button"),
  ].find((el) => el.textContent?.trim() === texto);
  if (!encontrado) throw new Error(`botão não encontrado no dialog: ${texto}`);
  return encontrado;
}

const modalidades = [
  {
    nome: "avatar",
    abrirSelector: "[role=button][tabindex='0']",
    abaUpload: "Foto Própria",
    inputId: "account-avatar-upload-icon",
    removerTexto: "Remover Foto",
    prontoSelector: "[role=dialog] .grid-cols-4 button",
    comprimir: vi.mocked(compressImage),
  },
  {
    nome: "capa",
    abrirSelector: "[title='Alterar capa de fundo']",
    abaUpload: "Enviar Foto",
    inputId: "cover_file_input",
    removerTexto: "Remover",
    prontoSelector: '[role=dialog] button[class*="aspect-[16/10]"]',
    comprimir: vi.mocked(compressCoverImage),
  },
] as const;

describe("AccountSettingsView — duplo disparo em avatar, capa e senha + troca de conta", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let leitores: Leitor[];

  beforeEach(() => {
    vi.resetAllMocks();
    autenticacao.user = CONTA_A;
    autenticacao.profile = PERFIL_A;
    leitores = [];
    // biome-ignore lint/complexity/useArrowFunction: o vitest 4 só aceita function ou class num dublê chamado com new.
    vi.spyOn(globalThis, "FileReader").mockImplementation(function () {
      const leitor: Leitor = {
        onload: null,
        onerror: null,
        onabort: null,
        readAsDataURL: vi.fn(),
      };
      leitores.push(leitor);
      return leitor as unknown as FileReader;
    });
    rpc.mockImplementation((nome: string) =>
      Promise.resolve({
        data:
          nome === "get_my_complete_profile"
            ? [{ full_name: `Nome ${autenticacao.user?.id}`, whatsapp: "" }]
            : "",
        error: null,
      }),
    );
    updateProfile.mockResolvedValue(true);
    updatePassword.mockResolvedValue(true);
    vi.mocked(compressImage).mockResolvedValue(COMPRIMIDA);
    vi.mocked(compressCoverImage).mockResolvedValue(COMPRIMIDA);
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    expect(haOperacaoSensivel()).toBe(false);
  });

  async function montar() {
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });
  }

  async function abrirModal(
    modalidade: (typeof modalidades)[number],
    irParaUpload: boolean,
  ) {
    if (!document.querySelector("[role=dialog]")) {
      await act(async () => {
        document.querySelector<HTMLElement>(modalidade.abrirSelector)!.click();
      });
    }
    if (irParaUpload) {
      await act(async () => {
        botaoDialog(modalidade.abaUpload).click();
      });
    }
  }

  function dispararChangeArquivo(inputId: string, arquivo: File | null) {
    const input = document.getElementById(inputId) as HTMLInputElement;
    Object.defineProperty(input, "files", {
      configurable: true,
      value: arquivo ? [arquivo] : [],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  describe.each(modalidades)("$nome", (modalidade) => {
    it("dois cliques síncronos em item pronto disparam updateProfile só 1 vez e liberam no finally", async () => {
      const pendente = adiar<boolean>();
      updateProfile.mockReturnValueOnce(pendente.promessa);
      await montar();
      await abrirModal(modalidade, false);

      const itens = [
        ...document.querySelectorAll<HTMLButtonElement>(
          modalidade.prontoSelector,
        ),
      ];
      await act(async () => {
        itens[0].click();
        itens[1].click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);

      await act(async () => {
        pendente.resolver(false);
        await Promise.resolve();
      });

      updateProfile.mockResolvedValueOnce(true);
      await act(async () => {
        itens[1].click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(2);
    });

    it("dois cliques síncronos em remover disparam updateProfile só 1 vez e liberam no finally", async () => {
      const pendente = adiar<boolean>();
      updateProfile.mockReturnValueOnce(pendente.promessa);
      await montar();
      await abrirModal(modalidade, true);

      const remover = botaoDialog(modalidade.removerTexto);
      await act(async () => {
        remover.click();
        remover.click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);

      await act(async () => {
        pendente.resolver(false);
        await Promise.resolve();
      });

      updateProfile.mockResolvedValueOnce(true);
      await act(async () => {
        botaoDialog(modalidade.removerTexto).click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(2);
    });

    it("dois changes síncronos no upload criam só 1 FileReader; early returns e onabort não travam", async () => {
      await montar();
      await abrirModal(modalidade, true);

      // Early returns: sem arquivo e arquivo não-imagem não podem travar a ref.
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, null);
        dispararChangeArquivo(
          modalidade.inputId,
          new File(["oi"], "doc.txt", { type: "text/plain" }),
        );
      });
      expect(leitores).toHaveLength(0);
      expect(toast.error).toHaveBeenCalledTimes(1);

      // Dois changes síncronos com imagem válida → apenas 1 FileReader.
      const foto = new File(["img"], "foto.png", { type: "image/png" });
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(1);
      expect(leitores[0].readAsDataURL).toHaveBeenCalledTimes(1);

      // onabort libera a ref e o estado de loading para uma nova tentativa.
      expect(leitores[0].onabort).toBeTypeOf("function");
      await act(async () => {
        leitores[0].onabort!();
      });

      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(2);

      // !base64 também libera a ref.
      await act(async () => {
        await leitores[1].onload!({ target: { result: null } });
      });

      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(3);

      // onerror também libera a ref.
      await act(async () => {
        leitores[2].onerror!();
      });

      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(4);

      // Conclui o 4º normalmente.
      await act(async () => {
        await leitores[3].onload!({ target: { result: BASE64 } });
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);
    });

    it("erro síncrono ao chamar readAsDataURL (catch externo) libera a ref para nova tentativa", async () => {
      await montar();
      await abrirModal(modalidade, true);
      const foto = new File(["img"], "foto.png", { type: "image/png" });

      // biome-ignore lint/complexity/useArrowFunction: o vitest 4 só aceita function ou class num dublê chamado com new.
      vi.spyOn(globalThis, "FileReader").mockImplementationOnce(function () {
        const leitor: Leitor = {
          onload: null,
          onerror: null,
          onabort: null,
          readAsDataURL: vi.fn(() => {
            throw new Error("falha síncrona de leitura");
          }),
        };
        leitores.push(leitor);
        return leitor as unknown as FileReader;
      });
      const erroConsole = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      erroConsole.mockRestore();

      // A ref foi liberada no catch externo e aceita o próximo arquivo.
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(2);
      await act(async () => {
        await leitores[1].onload!({ target: { result: BASE64 } });
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);
    });

    it("troca de conta A→B não trava B e o fim (ou onabort) de A não destrava a operação de B", async () => {
      const envioA = adiar<boolean>();
      const envioB = adiar<boolean>();
      updateProfile
        .mockReturnValueOnce(envioA.promessa)
        .mockReturnValueOnce(envioB.promessa);
      await montar();
      await abrirModal(modalidade, true);

      // Conta A inicia remoção (fica pendente).
      await act(async () => {
        botaoDialog(modalidade.removerTexto).click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);

      // Troca para Conta B sem desmontar: useEffect([user?.id]) zera a ref e destrava B.
      autenticacao.user = CONTA_B;
      autenticacao.profile = PERFIL_B;
      await montar();
      await abrirModal(modalidade, true);

      // Conta B inicia sua própria remoção (2 cliques síncronos → 1 chamada para B).
      const removerB = botaoDialog(modalidade.removerTexto);
      await act(async () => {
        removerB.click();
        removerB.click();
      });
      expect(updateProfile).toHaveBeenCalledTimes(2);

      // Operação antiga de A termina enquanto B ainda está em curso:
      // NÃO pode zerar a ref de B!
      await act(async () => {
        envioA.resolver(true);
        await Promise.resolve();
      });

      // Mesmo que outro clique/disparo chegue em B antes de envioB terminar, segue bloqueado.
      await act(async () => {
        dispararChangeArquivo(
          modalidade.inputId,
          new File(["b"], "b.png", { type: "image/png" }),
        );
      });
      expect(leitores).toHaveLength(0);
      expect(updateProfile).toHaveBeenCalledTimes(2);

      // Quando envioB termina, libera tudo e desmarca operação sensível.
      await act(async () => {
        envioB.resolver(true);
        await Promise.resolve();
      });
      expect(haOperacaoSensivel()).toBe(false);
    });

    it("reader.onabort tardio de A após troca para B não destrava o upload em curso de B", async () => {
      await montar();
      await abrirModal(modalidade, true);
      const foto = new File(["a"], "a.png", { type: "image/png" });

      // Conta A dispara FileReader (pendente na leitura).
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(1);
      const leitorA = leitores[0];

      // Troca para conta B e inicia upload de B.
      autenticacao.user = CONTA_B;
      autenticacao.profile = PERFIL_B;
      await montar();
      await abrirModal(modalidade, true);
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(2);
      const leitorB = leitores[1];

      // onabort tardio de A dispara enquanto B ainda lê: não destrava B!
      await act(async () => {
        leitorA.onabort!();
      });
      await act(async () => {
        dispararChangeArquivo(modalidade.inputId, foto);
      });
      expect(leitores).toHaveLength(2);

      // Conclui leitura de B normalmente.
      await act(async () => {
        await leitorB.onload!({ target: { result: BASE64 } });
      });
      expect(updateProfile).toHaveBeenCalledTimes(1);
    });
  });

  describe("handleChangePassword", () => {
    async function abrirAbaSeguranca() {
      await montar();
      await act(async () => {
        [...hospedeiro.querySelectorAll("button")]
          .find((b) => b.textContent?.includes("Segurança"))!
          .click();
      });
    }

    it.each(["false", "rejeicao"] as const)(
      "dois requestSubmit() síncronos no mesmo act chamam updatePassword só 1 vez e destravam após %s",
      async (desfecho) => {
        const pendente = adiar<boolean>();
        updatePassword.mockReturnValueOnce(pendente.promessa);
        await abrirAbaSeguranca();

        await act(async () => {
          digitar("new_password", "senhaForte123");
          digitar("confirm_password", "senhaForte123");
        });

        const form = document.getElementById("form-senha") as HTMLFormElement;
        await act(async () => {
          form.requestSubmit();
          form.requestSubmit();
        });
        expect(updatePassword).toHaveBeenCalledTimes(1);

        const erroConsole = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        await act(async () => {
          if (desfecho === "false") pendente.resolver(false);
          else pendente.rejeitar(new Error("QuotaExceededError"));
          await Promise.resolve();
        });
        erroConsole.mockRestore();

        updatePassword.mockResolvedValueOnce(true);
        await act(async () => {
          form.requestSubmit();
        });
        expect(updatePassword).toHaveBeenCalledTimes(2);
      },
    );

    it("os 4 early returns de validação não travam a troca de senha seguinte", async () => {
      await abrirAbaSeguranca();
      const form = document.getElementById("form-senha") as HTMLFormElement;

      // 1. Senhas diferentes
      await act(async () => {
        digitar("new_password", "senhaValida123");
        digitar("confirm_password", "outraSenha123");
      });
      await act(async () => form.requestSubmit());

      // 2. Só espaços
      await act(async () => {
        digitar("new_password", "        ");
        digitar("confirm_password", "        ");
      });
      await act(async () => form.requestSubmit());

      // 3. Menor que 8 caracteres
      await act(async () => {
        digitar("new_password", "1234567");
        digitar("confirm_password", "1234567");
      });
      await act(async () => form.requestSubmit());

      // 4. Acima de 72 bytes
      const longa = "a".repeat(73);
      await act(async () => {
        digitar("new_password", longa);
        digitar("confirm_password", longa);
      });
      await act(async () => form.requestSubmit());

      expect(updatePassword).not.toHaveBeenCalled();

      // Agora com senha válida, deve enviar normalmente!
      await act(async () => {
        digitar("new_password", "senhaValida123");
        digitar("confirm_password", "senhaValida123");
      });
      await act(async () => form.requestSubmit());
      expect(updatePassword).toHaveBeenCalledTimes(1);
    });
  });
});
