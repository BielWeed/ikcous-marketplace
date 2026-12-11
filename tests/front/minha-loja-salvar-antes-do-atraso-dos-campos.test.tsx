// @vitest-environment jsdom
//
// Defeito 1 (Minha loja no celular): tocar em "Salvar alterações" antes do
// atraso do LocalBufferedInput (no iPhone o botão não dispara `blur`) gravava o
// valor antigo ou vazio e anunciava sucesso. ContatoDaLoja, EnderecoDaLoja e
// AdminAboutStoreView precisam descarregar os rascunhos bufferizados antes de
// validar e ler os valores vivos.
import { ContatoDaLoja } from "@/components/admin/minha-loja/ContatoDaLoja";
import {
  ContextoDaBarra,
  useBarraAcoplada,
} from "@/components/layouts/AcaoDaBarra";
import { AdminAboutStoreView } from "@/views/admin/AdminAboutStoreView";
import { act, useContext } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pararABuscaDeCep } from "./duble-busca-de-cep";

const h = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  version: 0,
  listeners: new Set<() => void>(),
  update: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  refresh: vi.fn(),
  dirty: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/contexts/StoreContext", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useStore: () => {
      useSyncExternalStore(
        (cb) => {
          h.listeners.add(cb);
          return () => {
            h.listeners.delete(cb);
          };
        },
        () => h.version,
      );
      return {
        config: h.config,
        isLoaded: true,
        updateConfig: h.update,
        refresh: h.refresh,
        products: [],
      };
    },
  };
});

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-1" },
    session: { user: { id: "admin-1" }, access_token: "token-teste" },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
  lerChaveSupabase: () => "sb_publishable_synthetic",
}));
vi.mock("@/lib/adminStoreIdentity", () => ({
  readAdminStoreIdentity: h.read,
  saveAdminStoreIdentity: h.save,
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: h.toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Prateleira() {
  const barra = useContext(ContextoDaBarra);
  return (
    <nav>
      <div ref={barra?.receberPrateleira} data-prateleira />
    </nav>
  );
}

function Tela() {
  const barra = useBarraAcoplada();
  return (
    <ContextoDaBarra.Provider value={barra}>
      <main>
        <AdminAboutStoreView
          active={true}
          onNavigate={vi.fn()}
          onSetDirty={h.dirty}
        />
      </main>
      <Prateleira />
    </ContextoDaBarra.Provider>
  );
}

function publicar(updates: Record<string, unknown>) {
  h.config = { ...h.config, ...updates };
  h.version++;
  for (const cb of h.listeners) cb();
}

function digitarSemBlur(id: string, valor: string) {
  const campo = document.getElementById(id) as HTMLInputElement | null;
  if (!campo) throw new Error(`Campo #${id} ausente`);
  campo.focus();
  Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set?.call(campo, valor);
  campo.dispatchEvent(new Event("input", { bubbles: true }));
  return campo;
}

function botaoPorTexto(texto: string): HTMLButtonElement {
  const botao = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((b) => b.textContent?.trim() === texto);
  if (!botao) throw new Error(`Botão "${texto}" ausente`);
  return botao;
}

const drenar = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });

describe("Minha loja — salvar antes do atraso do LocalBufferedInput (sem blur)", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("matchMedia", (consulta: string) => ({
      matches: false,
      media: consulta,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    pararABuscaDeCep();
    h.config = {
      storeName: "Loja Teste",
      logoUrl: "https://exemplo.test/logo.png",
      originCep: "01310-100",
      storeAddress:
        "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
      storeCity: "São Paulo",
      storeState: "SP",
      whatsappNumber: "",
      shareText: "Confira [nome]: [link]",
      businessHours: "Seg a sex, 9h às 18h",
      storeDescription: null,
    };
    h.version++;
    h.update.mockImplementation(async (updates: Record<string, unknown>) => {
      publicar(updates);
      return true;
    });
    h.read.mockResolvedValue({
      revision: "1",
      identity: {
        store_name: "Loja Teste",
        store_city: "São Paulo",
        store_state: "SP",
        primary_color: "#ABCDEF",
        secondary_color: "#000000",
        accent_color: "#000000",
        logo_url: "https://exemplo.test/logo.png",
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function montarTela() {
    await act(async () => {
      root.render(<Tela />);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  }

  it("WhatsApp digitado e salvo imediatamente (sem blur e antes de 350ms) grava o número novo", async () => {
    await montarTela();

    let campo!: HTMLInputElement;
    await act(async () => {
      campo = digitarSemBlur("settings-whatsapp", "(34) 99876-5432");
    });
    expect(document.activeElement).toBe(campo);

    const botao = botaoPorTexto("Salvar alterações");
    expect(botao.getAttribute("aria-disabled")).toBe("false");

    await act(async () => {
      botao.click();
    });
    await drenar();

    expect(h.update).toHaveBeenCalledWith(
      { whatsappNumber: "5534998765432" },
      { silentSuccess: true },
    );
    expect(h.toast.success).toHaveBeenCalledWith("Contato salvo");
    expect(h.toast.error).not.toHaveBeenCalled();
  });

  it("WhatsApp inválido digitado e salvo imediatamente (sem blur) é recusado e NÃO grava o antigo", async () => {
    h.config = { ...h.config, whatsappNumber: "5511912345678" };
    h.version++;
    await montarTela();

    await act(async () => {
      digitarSemBlur("settings-whatsapp", "1199");
    });

    await act(async () => {
      botaoPorTexto("Salvar alterações").click();
    });
    await drenar();

    expect(h.update).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith("WhatsApp inválido");
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it("ContatoDaLoja avulso: digitar WhatsApp sem blur já habilita e grava o número novo", async () => {
    await act(async () => {
      root.render(
        <ContextoDaBarra.Provider value={null}>
          <ContatoDaLoja ativa={true} />
        </ContextoDaBarra.Provider>,
      );
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await act(async () => {
      digitarSemBlur("settings-whatsapp", "31987654321");
    });

    const botao = botaoPorTexto("Salvar contato");
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
    });
    await drenar();

    expect(h.update).toHaveBeenCalledWith(
      { whatsappNumber: "5531987654321" },
      { silentSuccess: true },
    );
  });

  it("Endereço editado (novo número) e salvo imediatamente (sem blur e antes de 200ms) grava o número novo", async () => {
    await montarTela();

    let campo!: HTMLInputElement;
    await act(async () => {
      campo = digitarSemBlur("endereco-numero", "2020");
    });
    expect(document.activeElement).toBe(campo);

    const botao = botaoPorTexto("Salvar alterações");
    expect(botao.getAttribute("aria-disabled")).toBe("false");

    await act(async () => {
      botao.click();
    });
    await drenar();

    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({
        originCep: "01310-100",
        storeAddress:
          "Avenida Paulista, 2020 — Bela Vista, São Paulo/SP — CEP 01310-100",
      }),
      expect.objectContaining({ silent: true }),
    );
    expect(h.toast.success).toHaveBeenCalledWith("Endereço e descrição salvos");
  });

  it("Endereço incompleto (falta número): digitar o número sem blur e clicar Salvar grava sem acusar falta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          cep: "01310-100",
          logradouro: "Avenida Paulista",
          bairro: "Bela Vista",
          localidade: "São Paulo",
          uf: "SP",
        }),
      })),
    );
    h.config = {
      ...h.config,
      originCep: "",
      storeAddress: "",
      storeCity: "",
      storeState: "",
    };
    h.version++;
    await montarTela();

    // Digita o CEP e espera a busca preencher rua, bairro, cidade e UF (falta só o número).
    await act(async () => {
      digitarSemBlur("endereco-cep", "01310-100");
      await vi.advanceTimersByTimeAsync(250);
    });
    await drenar();

    // Agora digita o número SEM blur e SEM esperar 200ms e já toca em Salvar.
    await act(async () => {
      digitarSemBlur("endereco-numero", "500");
    });

    await act(async () => {
      botaoPorTexto("Salvar alterações").click();
    });
    await drenar();

    expect(h.update).toHaveBeenCalledWith(
      expect.objectContaining({
        originCep: "01310-100",
        storeAddress:
          "Avenida Paulista, 500 — Bela Vista, São Paulo/SP — CEP 01310-100",
      }),
      expect.objectContaining({ silent: true }),
    );
  });

  it("Trocar o CEP sem blur enquanto a busca não terminou NÃO grava CEP novo misturado com rua antiga", async () => {
    await montarTela();

    await act(async () => {
      digitarSemBlur("endereco-cep", "30130-010");
    });

    await act(async () => {
      botaoPorTexto("Salvar alterações").click();
    });
    await drenar();

    expect(h.update).not.toHaveBeenCalled();
  });
});
