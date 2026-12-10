// @vitest-environment jsdom
//
// Achado 3 — Nome e logo (Minha loja): durante upload de logo (`busy`), após
// falha em rede fraca (`pending`) ou conflito de 2 aparelhos (`conflict`), o
// botão principal "Salvar alterações" da barra inferior entrava em loop de
// erro mudo e devolvia o foco a si mesmo sem rolar até o Bloco 1.
import {
  ContextoDaBarra,
  useBarraAcoplada,
} from "@/components/layouts/AcaoDaBarra";
import type { StoreIdentityIntent } from "@/lib/adminStoreIdentity";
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
  prepare: vi.fn(),
  prepareIcons: vi.fn(),
  upload: vi.fn(),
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
    user: { id: "admin-a" },
    session: { user: { id: "admin-a" }, access_token: "sessao-teste" },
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
vi.mock("@/lib/prepareIdentityImage", () => ({
  prepareIdentityImage: h.prepare,
  prepareIdentityAppIcons: h.prepareIcons,
}));
vi.mock("@/lib/uploadIdentityImage", () => ({
  uploadIdentityImage: h.upload,
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: h.toast }));

// @ts-expect-error flag interna do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function asset(
  name: string,
  width?: number,
  height?: number,
  media_type = "image/png",
) {
  return {
    path: `v1/${"a".repeat(64)}/${name}`,
    sha256: "a".repeat(64),
    bytes: 100,
    media_type,
    ...(width === undefined ? {} : { width, height }),
  };
}

function snapshot(storeName = "Loja Teste", revision = "10") {
  return {
    revision,
    identity: {
      store_name: storeName,
      store_city: "São Paulo",
      store_state: "SP",
      primary_color: "#ABCDEF",
      secondary_color: "#000000",
      accent_color: "#000000",
      logo_url: `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/branding/${asset("header.svg").path}`,
      branding_assets: {
        version: 1,
        originals: [asset("source.svg", undefined, undefined, "image/svg+xml")],
        header: asset("header.svg", undefined, undefined, "image/svg+xml"),
        loader: asset("loader.svg", undefined, undefined, "image/svg+xml"),
        favicon: asset(
          "favicon.ico",
          undefined,
          undefined,
          "image/vnd.microsoft.icon",
        ),
        apple_touch: asset("apple.png", 180, 180),
        icon_192: asset("192.png", 192, 192),
        icon_512: asset("512.png", 512, 512),
        maskable_512: asset("mask.png", 512, 512),
        og: asset("og.png", 1200, 630),
      },
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

let root: Root;
let host: HTMLDivElement;
let scrollIntoViewSpy: ReturnType<typeof vi.fn<HTMLElement["scrollIntoView"]>>;
const pausa = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function publicar(updates: Record<string, unknown>) {
  h.config = { ...h.config, ...updates };
  h.version++;
  for (const cb of h.listeners) cb();
}

beforeEach(() => {
  vi.clearAllMocks();
  scrollIntoViewSpy = vi.fn<HTMLElement["scrollIntoView"]>();
  HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
  h.config = {
    storeName: "Loja Teste",
    logoUrl: snapshot().identity.logo_url,
    originCep: "01310-100",
    storeAddress:
      "Avenida Paulista, 1578 — Bela Vista, São Paulo/SP — CEP 01310-100",
    storeCity: "São Paulo",
    storeState: "SP",
    whatsappNumber: "5511912345678",
    shareText: "Confira [nome]: [link]",
    businessHours: "Seg a sex, 9h às 18h",
    storeDescription: null,
  };
  h.update
    .mockReset()
    .mockImplementation(async (updates: Record<string, unknown>) => {
      publicar(updates);
      return true;
    });
  h.read.mockReset().mockResolvedValue(snapshot());
  h.save
    .mockReset()
    .mockImplementation(async (intent: StoreIdentityIntent) => ({
      status: "confirmed",
      source: "response",
      snapshot: { revision: "11", identity: intent.desired },
    }));
  h.prepare.mockReset().mockImplementation(async (file: File) => ({
    blob: file,
    asset: asset("nova-logo.svg", undefined, undefined, "image/svg+xml"),
  }));
  h.upload
    .mockReset()
    .mockImplementation(async (image: { asset: ReturnType<typeof asset> }) => ({
      asset: image.asset,
      url: `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/branding/${image.asset.path}`,
    }));
  h.refresh.mockResolvedValue(undefined);
  pararABuscaDeCep();
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: false,
    media,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function abrir() {
  await act(async () => {
    root.render(<Tela />);
    await pausa(30);
  });
  for (
    let tentativa = 0;
    tentativa < 40 && !host.querySelector("#store-name");
    tentativa++
  ) {
    await act(async () => {
      await pausa(25);
    });
  }
  expect(host.querySelector("#store-name")).not.toBeNull();
}

async function digitar(id: string, valor: string) {
  const campo = host.querySelector<HTMLInputElement>(`#${id}`)!;
  expect(campo).not.toBeNull();
  await act(async () => {
    campo.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    campo.blur();
  });
  await act(async () => {
    await pausa(10);
  });
}

function botaoDaBarra() {
  const button = host.querySelector<HTMLButtonElement>(
    '[aria-label="Ações de Minha loja"] button',
  );
  expect(button).not.toBeNull();
  return button!;
}

function statusDaBarra() {
  return (
    host.querySelector('[aria-label="Ações de Minha loja"] [role="status"]')
      ?.textContent ?? ""
  );
}

function blocoMarca() {
  const section = [...host.querySelectorAll("section")].find(
    (s) => s.querySelector("h2")?.textContent === "Marca da loja",
  );
  expect(section).toBeDefined();
  return section!;
}

function botaoPorTexto(texto: string) {
  const el = [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  expect(el, texto).toBeDefined();
  return el!;
}

async function clicarBarra() {
  await act(async () => {
    botaoDaBarra().click();
    await pausa(10);
  });
}

describe("Minha loja: barra inferior respeita Marca ocupada, pendente e em conflito", () => {
  it("durante upload de logo (busy): barra informa envio em andamento e não falha o salvamento com erro vermelho", async () => {
    const envio = deferred<{
      asset: ReturnType<typeof asset>;
      url: string;
    }>();
    h.upload.mockReturnValueOnce(envio.promise);

    await abrir();

    const inputLogo = host.querySelector<HTMLInputElement>(
      `input[id="identity-upload-${encodeURIComponent("Trocar cabeçalho")}"]`,
    )!;
    expect(inputLogo).not.toBeNull();
    const arquivo = new File(["svg"], "nova-logo.svg", {
      type: "image/svg+xml",
    });
    await act(async () => {
      Object.defineProperty(inputLogo, "files", {
        configurable: true,
        value: [arquivo],
      });
      inputLogo.dispatchEvent(new Event("change", { bubbles: true }));
      await pausa(15);
    });

    expect(statusDaBarra()).toContain("Enviando imagem da marca");
    expect(botaoDaBarra().textContent).toContain("Enviando imagem");
    expect(botaoDaBarra().getAttribute("aria-disabled")).toBe("true");
    expect(h.dirty).toHaveBeenLastCalledWith(true);

    // Tocar no botão principal durante o envio não tenta salvar nem mostra erro vermelho.
    await clicarBarra();
    expect(h.save).not.toHaveBeenCalled();
    expect(blocoMarca().textContent).not.toContain(
      "Não foi possível salvar marca",
    );

    // Quando o envio termina, o botão volta a "Salvar alterações" e grava normalmente.
    const novoAtivo = asset(
      "nova-logo.svg",
      undefined,
      undefined,
      "image/svg+xml",
    );
    await act(async () => {
      envio.resolve({
        asset: novoAtivo,
        url: `https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/branding/${novoAtivo.path}`,
      });
      await pausa(15);
    });

    expect(botaoDaBarra().textContent).toContain("Salvar alterações");
    expect(botaoDaBarra().getAttribute("aria-disabled")).toBe("false");

    await clicarBarra();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(statusDaBarra()).toContain("Tudo salvo");
  });

  it("após falha em rede fraca (pending): rola e foca 'Conferir novamente' e o botão da barra não entra em loop de erro mudo", async () => {
    await abrir();
    await digitar("store-name", "Marca nova");
    h.save.mockResolvedValueOnce({ status: "pending", reason: "unconfirmed" });

    await clicarBarra();

    const botaoConferir = botaoPorTexto("Conferir novamente");
    expect(document.activeElement).toBe(botaoConferir);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(statusDaBarra()).toContain("Marca aguarda confirmação");
    expect(statusDaBarra()).not.toContain("Tudo salvo");
    expect(botaoDaBarra().textContent).toContain("Conferir marca");
    expect(botaoDaBarra().getAttribute("aria-disabled")).toBe("false");

    // Simula a lojista rolando até o Contato e clicando no botão da barra inferior.
    scrollIntoViewSpy.mockClear();
    act(() => {
      host.querySelector<HTMLInputElement>("#settings-whatsapp")?.focus();
    });
    expect(document.activeElement).not.toBe(botaoConferir);

    await clicarBarra();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(botaoConferir);
  });

  it("após conflito de dois aparelhos (conflict): rola e foca 'Revisar meu rascunho', permite salvar outros blocos sem erro mudo e volta a salvar após conciliar", async () => {
    await abrir();
    await digitar("store-name", "Meu nome");
    h.save.mockResolvedValueOnce({
      status: "conflict",
      source: "readback",
      current: snapshot("Nome do outro aparelho", "12"),
    });

    await clicarBarra();

    const botaoRevisar = botaoPorTexto("Revisar meu rascunho");
    expect(document.activeElement).toBe(botaoRevisar);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(statusDaBarra()).toContain("Conflito na marca");
    expect(botaoDaBarra().textContent).toContain("Resolver conflito da marca");

    // Se editar Horário com a Marca em conflito, salva SÓ o Horário sem chamar editor.save() de novo.
    await digitar("store-business-hours", "Seg a sáb, 9h às 19h");
    expect(statusDaBarra()).toContain("1 alteração para salvar");
    expect(statusDaBarra()).toContain("Horário");
    expect(statusDaBarra()).toContain("Conflito na marca");
    expect(botaoDaBarra().textContent).toContain("Salvar alterações");

    await clicarBarra();
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.update.mock.calls[0]?.[0]).toEqual({
      businessHours: "Seg a sáb, 9h às 19h",
    });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(blocoMarca().textContent).not.toContain(
      "Não foi possível salvar marca",
    );

    // Agora só resta o conflito da Marca: clicar na barra rola e foca "Revisar meu rascunho".
    expect(botaoDaBarra().textContent).toContain("Resolver conflito da marca");
    scrollIntoViewSpy.mockClear();
    await clicarBarra();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(botaoRevisar);

    // Após clicar "Revisar meu rascunho", a Marca volta a poder salvar normalmente.
    await act(async () => {
      botaoRevisar.click();
      await pausa(10);
    });
    expect(botaoDaBarra().textContent).toContain("Salvar alterações");
    await clicarBarra();
    expect(h.save).toHaveBeenCalledTimes(2);
    expect(statusDaBarra()).toContain("Tudo salvo");
  });
});
