// @vitest-environment jsdom
//
// Lote 358 (2): foto de perfil e capa em AccountSettingsView e UserProfileView
// precisam cair para iniciais/ícone ou capa padrão quando o link da imagem
// quebra (`error`), sem mostrar ícone de imagem quebrada do navegador e sem
// alterar o layout nem as classes existentes.
import { CAPA_PADRAO_URL } from "@/utils/covers";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, estado } = vi.hoisted(() => ({
  rpc: vi.fn(),
  estado: {
    user: { id: "conta-1", email: "ana@example.com" },
    profile: {
      avatar_url: "https://cdn.exemplo.test/avatar-quebrado.jpg" as
        | string
        | null,
      cover_url: "https://cdn.exemplo.test/capa-quebrada.jpg" as string | null,
    },
    nomeSalvo: "Ana Maria Souza",
    perfilPublico: {
      id: "perfil-1",
      nome_publico: "Ana Maria Souza",
      avatar_url: "https://cdn.exemplo.test/avatar-publico-quebrado.jpg" as
        | string
        | null,
      created_at: "2026-03-10T12:00:00.000Z",
      cover_url: "https://cdn.exemplo.test/capa-publica-quebrada.jpg" as
        | string
        | null,
    },
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: estado.user,
    profile: estado.profile,
    fetchProfile: vi.fn(),
    updateProfile: vi.fn(),
    updatePassword: vi.fn(),
    logout: vi.fn(),
    isAdmin: false,
    loading: false,
  }),
}));
vi.mock("@/hooks/useAddresses", () => ({
  useAddresses: () => ({
    addresses: [],
    fetchAddresses: vi.fn(),
    deleteAddress: vi.fn(),
    loading: false,
  }),
}));
vi.mock("@/hooks/useOrders", () => ({
  useOrders: () => ({ orders: [], fetchUserOrders: vi.fn() }),
}));
vi.mock("@/components/ui/custom/AddressList", () => ({
  AddressList: () => null,
}));
vi.mock("@/components/ui/custom/OrderList", () => ({
  OrderList: () => null,
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: true },
  }),
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session: { access_token: "sessao-teste", user: estado.user },
          },
        }),
    },
    rpc,
    from: (tabela: string) => {
      if (tabela === "public_profiles") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: estado.perfilPublico, error: null }),
            }),
          }),
        };
      }
      throw new Error(`from inesperado neste teste: ${tabela}`);
    },
  },
}));
vi.mock("@/components/account/PrivacidadeEMeusDados", () => ({
  PrivacidadeEMeusDados: () => null,
}));
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof import("framer-motion")>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function dispararErro(img: HTMLImageElement | null) {
  expect(img).not.toBeNull();
  act(() => {
    img!.dispatchEvent(new Event("error"));
  });
}

function botaoNoDialogo(texto: string) {
  return [
    ...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button"),
  ].find((b) => b.textContent?.trim() === texto);
}

describe("Fallback de foto e capa quebradas em Minha Conta e Perfil Público", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    estado.profile = {
      avatar_url: "https://cdn.exemplo.test/avatar-quebrado.jpg",
      cover_url: "https://cdn.exemplo.test/capa-quebrada.jpg",
    };
    estado.nomeSalvo = "Ana Maria Souza";
    estado.perfilPublico = {
      id: "perfil-1",
      nome_publico: "Ana Maria Souza",
      avatar_url: "https://cdn.exemplo.test/avatar-publico-quebrado.jpg",
      created_at: "2026-03-10T12:00:00.000Z",
      cover_url: "https://cdn.exemplo.test/capa-publica-quebrada.jpg",
    };
    rpc.mockImplementation((nome: string) => {
      if (nome === "get_my_complete_profile") {
        return Promise.resolve({
          data: [{ full_name: estado.nomeSalvo, whatsapp: "" }],
          error: null,
        });
      }
      if (
        nome === "perfil_publico_avaliacoes" ||
        nome === "perfil_publico_perguntas"
      ) {
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function montarConta() {
    const { AccountSettingsView } = await import(
      "@/views/customer/AccountSettingsView"
    );
    await act(async () => {
      raiz.render(<AccountSettingsView />);
    });
    const inicio = Date.now();
    while (true) {
      const campo = document.getElementById(
        "full_name",
      ) as HTMLInputElement | null;
      if (campo && !campo.disabled && campo.value === estado.nomeSalvo) break;
      if (Date.now() - inicio > 3000) throw new Error("perfil não carregou");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  async function montarPerfilPublico() {
    const { UserProfileView } = await import(
      "@/views/customer/UserProfileView"
    );
    await act(async () => {
      raiz.render(<UserProfileView userId="perfil-1" onNavigate={() => {}} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  async function montarPerfil() {
    const { ProfileView } = await import("@/views/customer/ProfileView");
    await act(async () => {
      raiz.render(<ProfileView onNavigate={vi.fn()} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }

  describe("AccountSettingsView", () => {
    it("avatar quebrado no cartão cai para iniciais e recupera ao trocar a URL", async () => {
      await montarConta();
      const cartaoAvatar = hospedeiro.querySelector<HTMLElement>(
        '[aria-label="Alterar foto de perfil"]',
      )!;
      const img = cartaoAvatar.querySelector<HTMLImageElement>(
        'img[alt="Sua foto de perfil"]',
      );
      expect(img?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/avatar-quebrado.jpg",
      );

      dispararErro(img);
      expect(cartaoAvatar.querySelector("img")).toBeNull();
      expect(
        cartaoAvatar.querySelector('span[aria-hidden="true"]')?.textContent,
      ).toBe("AS");

      estado.profile = {
        ...estado.profile,
        avatar_url: "https://cdn.exemplo.test/avatar-novo.jpg",
      };
      await montarConta();
      expect(
        cartaoAvatar
          .querySelector<HTMLImageElement>('img[alt="Sua foto de perfil"]')
          ?.getAttribute("src"),
      ).toBe("https://cdn.exemplo.test/avatar-novo.jpg");
    });

    it("avatar quebrado no cartão sem nome salvo cai para o ícone de usuário", async () => {
      estado.nomeSalvo = "";
      await montarConta();
      const cartaoAvatar = hospedeiro.querySelector<HTMLElement>(
        '[aria-label="Alterar foto de perfil"]',
      )!;
      dispararErro(
        cartaoAvatar.querySelector<HTMLImageElement>(
          'img[alt="Sua foto de perfil"]',
        ),
      );
      expect(cartaoAvatar.querySelector("img")).toBeNull();
      expect(cartaoAvatar.textContent).toBe("");
      expect(cartaoAvatar.querySelector("svg")).not.toBeNull();
    });

    it("foto customizada quebrada na prévia do modal 'Foto Própria' cai para iniciais", async () => {
      await montarConta();
      await act(async () => {
        hospedeiro
          .querySelector<HTMLElement>('[aria-label="Alterar foto de perfil"]')!
          .click();
      });
      await act(async () => {
        botaoNoDialogo("Foto Própria")!.click();
      });

      const img = document.querySelector<HTMLImageElement>(
        'img[alt="Foto customizada"]',
      );
      expect(img?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/avatar-quebrado.jpg",
      );
      const preview = img!.parentElement!;

      dispararErro(img);
      expect(preview.querySelector("img")).toBeNull();
      expect(
        preview.querySelector('span[aria-hidden="true"]')?.textContent,
      ).toBe("AS");
    });

    it("foto customizada quebrada sem nome salvo cai para o ícone de usuário", async () => {
      estado.nomeSalvo = "";
      await montarConta();
      await act(async () => {
        hospedeiro
          .querySelector<HTMLElement>('[aria-label="Alterar foto de perfil"]')!
          .click();
      });
      await act(async () => {
        botaoNoDialogo("Foto Própria")!.click();
      });

      const img = document.querySelector<HTMLImageElement>(
        'img[alt="Foto customizada"]',
      );
      const preview = img!.parentElement!;

      dispararErro(img);
      expect(preview.querySelector("img")).toBeNull();
      expect(preview.querySelector("svg")).not.toBeNull();
    });

    it("capa e mini avatar quebrados no modal 'Capa de Fundo' caem para capa padrão e ícone", async () => {
      await montarConta();
      await act(async () => {
        hospedeiro
          .querySelector<HTMLElement>('[title="Alterar capa de fundo"]')!
          .click();
      });

      const previa = document.querySelector<HTMLElement>(
        '[data-perfil-peca="previa-da-capa"]',
      )!;
      const capa = previa.querySelector<HTMLImageElement>(
        'img[alt="Capa de Perfil"]',
      );
      const miniAvatar =
        previa.querySelector<HTMLImageElement>('img[alt="Avatar"]');
      expect(capa?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/capa-quebrada.jpg",
      );
      expect(miniAvatar?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/avatar-quebrado.jpg",
      );
      const boxMiniAvatar = miniAvatar!.parentElement!;

      dispararErro(capa);
      expect(
        previa
          .querySelector<HTMLImageElement>('img[alt="Capa de Perfil"]')
          ?.getAttribute("src"),
      ).toBe(CAPA_PADRAO_URL);

      dispararErro(miniAvatar);
      expect(boxMiniAvatar.querySelector("img")).toBeNull();
      expect(boxMiniAvatar.querySelector("svg")).not.toBeNull();
    });
  });

  describe("UserProfileView", () => {
    it("capa quebrada cai para a capa padrão e avatar quebrado cai para as iniciais", async () => {
      await montarPerfilPublico();

      const capa = hospedeiro.querySelector<HTMLImageElement>(
        'img[alt="Capa de Perfil"]',
      );
      const avatar = hospedeiro.querySelector<HTMLImageElement>(
        'img[alt="Ana Maria Souza"]',
      );
      expect(capa?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/capa-publica-quebrada.jpg",
      );
      expect(avatar?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/avatar-publico-quebrado.jpg",
      );
      expect(hospedeiro.querySelector("div.select-none")).toBeNull();

      dispararErro(capa);
      expect(
        hospedeiro
          .querySelector<HTMLImageElement>('img[alt="Capa de Perfil"]')
          ?.getAttribute("src"),
      ).toBe(CAPA_PADRAO_URL);

      dispararErro(avatar);
      expect(hospedeiro.querySelector('img[alt="Ana Maria Souza"]')).toBeNull();
      expect(hospedeiro.querySelector("div.select-none")?.textContent).toBe(
        "AS",
      );
    });
  });

  describe("ProfileView", () => {
    it("capa e prévia quebradas caem para a capa padrão", async () => {
      await montarPerfil();

      const moldura = hospedeiro.querySelector<HTMLElement>(
        '[data-perfil-peca="capa"]',
      )!;
      const capa = moldura.querySelector<HTMLImageElement>(
        'img[alt="Capa de Perfil"]',
      );
      expect(capa?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/capa-quebrada.jpg",
      );

      dispararErro(capa);
      expect(
        moldura
          .querySelector<HTMLImageElement>('img[alt="Capa de Perfil"]')
          ?.getAttribute("src"),
      ).toBe(CAPA_PADRAO_URL);

      await act(async () => {
        hospedeiro
          .querySelector<HTMLElement>('[title="Alterar capa de fundo"]')!
          .click();
      });

      const previa = document.querySelector<HTMLElement>(
        '[data-perfil-peca="previa-da-capa"]',
      )!;
      const capaPrevia = previa.querySelector<HTMLImageElement>(
        'img[alt="Capa de Perfil"]',
      );
      expect(capaPrevia?.getAttribute("src")).toBe(
        "https://cdn.exemplo.test/capa-quebrada.jpg",
      );

      dispararErro(capaPrevia);
      expect(
        previa
          .querySelector<HTMLImageElement>('img[alt="Capa de Perfil"]')
          ?.getAttribute("src"),
      ).toBe(CAPA_PADRAO_URL);
    });

    it("falha da capa padrão cai para fundo neutro", async () => {
      estado.profile = { ...estado.profile, cover_url: null };
      await montarPerfil();

      const moldura = hospedeiro.querySelector<HTMLElement>(
        '[data-perfil-peca="capa"]',
      )!;
      const capa = moldura.querySelector<HTMLImageElement>(
        'img[alt="Capa de Perfil"]',
      );
      expect(capa?.getAttribute("src")).toBe(CAPA_PADRAO_URL);

      dispararErro(capa);
      expect(moldura.querySelector("img")).toBeNull();
      expect(moldura.querySelector('div[aria-hidden="true"]')).not.toBeNull();
    });
  });
});
