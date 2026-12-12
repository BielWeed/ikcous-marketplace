import { IdentitySettingsSection } from "@/components/admin/settings/IdentitySettingsSection";
import type {
  IdentityAdminOptions,
  StoreIdentityIntent,
} from "@/lib/adminStoreIdentity";
// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  prepare: vi.fn(),
  prepareIcons: vi.fn(),
  upload: vi.fn(),
  refresh: vi.fn(),
  update: vi.fn(),
  dirty: vi.fn(),
  navigate: vi.fn(),
  validaCor: vi.fn(),
  origin: "https://abcdefghijklmnopqrst.supabase.co",
  auth: {
    user: { id: "admin-a" },
    isAdmin: true,
    adminStatus: "admin",
    session: { user: { id: "admin-a" }, access_token: "synthetic-session" },
  },
  config: { businessHours: "Antigo", shippingFee: 1 },
  version: 0,
  listeners: new Set<() => void>(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => h.auth }));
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
      };
    },
  };
});
// Repassa à regra real; só o teste da "nenhuma cor válida" a força a recusar.
const { validaCorDaLoja: validaCorReal } = await vi.importActual<
  typeof import("@/config/cor-da-loja")
>("@/config/cor-da-loja");
vi.mock("@/config/cor-da-loja", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/cor-da-loja")>()),
  validaCorDaLoja: (valor: string) => h.validaCor(valor),
}));
vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => h.origin,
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
vi.mock("@/lib/uploadIdentityImage", () => ({ uploadIdentityImage: h.upload }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// @ts-expect-error React testing flag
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
function snapshot() {
  return {
    revision: "9007199254740993",
    identity: {
      store_name: "Loja Teste",
      store_city: "Uberlândia",
      store_state: "MG",
      primary_color: "#ABCDEF",
      secondary_color: "#000000",
      accent_color: "#000000",
      logo_url: `${h.origin}/storage/v1/object/public/branding/${asset("header.svg").path}`,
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
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let root: Root;
let host: HTMLDivElement;
let mounted = true;
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function render(active = true) {
  await act(async () => {
    root.render(
      <IdentitySettingsSection
        active={active}
        onDirtyChange={h.dirty}
        onNavigate={h.navigate}
      />,
    );
  });
  await flush();
}
function input(id: string) {
  const el = host.querySelector<HTMLInputElement>(`#${id}`);
  expect(el).not.toBeNull();
  return el!;
}
function button(text: string) {
  const el = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === text,
  );
  expect(el).toBeDefined();
  return el!;
}
function fileInput(label: string) {
  const id = `identity-upload-${encodeURIComponent(label)}`;
  const el = [
    ...host.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  ].find((node) => node.id === id);
  expect(el).toBeDefined();
  return el!;
}
async function click(text: string) {
  await act(async () => {
    button(text).click();
  });
  await flush();
}
async function type(id: string, value: string) {
  await act(async () => {
    const el = input(id);
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function select(
  label = "Trocar cabeçalho",
  file = new File(["unaltered-file"], "original.svg", {
    type: "image/svg+xml",
  }),
) {
  const el = [
    ...host.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  ].find((node) => node.id === `identity-upload-${encodeURIComponent(label)}`)!;
  expect(el).toBeDefined();
  await act(async () => {
    Object.defineProperty(el, "files", { configurable: true, value: [file] });
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
  return file;
}
beforeEach(() => {
  vi.clearAllMocks();
  h.read.mockReset();
  h.save.mockReset();
  h.prepare.mockReset();
  h.prepareIcons.mockReset();
  h.upload.mockReset();
  h.validaCor.mockReset();
  h.validaCor.mockImplementation(validaCorReal);
  h.refresh.mockResolvedValue(undefined);
  h.origin = "https://abcdefghijklmnopqrst.supabase.co";
  h.auth = {
    user: { id: "admin-a" },
    isAdmin: true,
    adminStatus: "admin",
    session: { user: { id: "admin-a" }, access_token: "synthetic-session" },
  };
  h.config = { businessHours: "Antigo", shippingFee: 1 };
  h.read.mockImplementation(async () => snapshot());
  h.save.mockImplementation(async (intent: StoreIdentityIntent) => ({
    status: "confirmed",
    source: "response",
    snapshot: { revision: "9007199254740994", identity: intent.desired },
  }));
  h.prepare.mockImplementation(async (file: File) => ({
    blob: file,
    asset: asset("new.svg", undefined, undefined, "image/svg+xml"),
  }));
  h.upload.mockImplementation(async (image) => ({
    asset: image.asset,
    url: `${h.origin}/storage/v1/object/public/branding/${image.asset.path}`,
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  mounted = true;
});
afterEach(() => {
  if (mounted) act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("editor de identidade sobre fotografia RPC", () => {
  it("a Marca não edita cores, oferece atalho e salva as três cores intactas", async () => {
    const before = snapshot();
    before.identity.primary_color = "#abCDef";
    before.identity.secondary_color = "#05a669";
    before.identity.accent_color = "#f4F4f5";
    h.read.mockResolvedValue(before);
    await render();
    expect(host.querySelector("#store-color-hex")).toBeNull();
    expect(host.querySelector("#store-secondary-color")).toBeNull();
    expect(host.querySelector("#store-accent-color")).toBeNull();
    expect(host.textContent).toContain("A cor do app fica em Aparência do app");
    await click("A cor do app fica em Aparência do app");
    expect(h.navigate).toHaveBeenCalledExactlyOnceWith("admin-app-color");
    await type("store-name", "Nova loja");
    await click("Salvar identidade");
    expect(h.save.mock.calls[0][0].desired).toEqual({
      ...before.identity,
      store_name: "Nova loja",
    });
  });

  function preparedIcons() {
    const large = {
      blob: new Blob(["large"]),
      asset: asset("new-512.png", 512, 512),
    };
    return {
      icon_512: large,
      maskable_512: {
        blob: new Blob(["maskable"]),
        asset: asset("new-maskable.png", 512, 512),
      },
      icon_192: {
        blob: new Blob(["small"]),
        asset: asset("new-192.png", 192, 192),
      },
      apple_touch: {
        blob: new Blob(["apple"]),
        asset: asset("new-180.png", 180, 180),
      },
    };
  }

  it("upload principal salva todos os tamanhos e preserva ícone avançado", async () => {
    const icons = preparedIcons();
    h.prepareIcons.mockResolvedValue(icons);
    h.prepare.mockResolvedValueOnce({
      blob: new Blob(["custom"]),
      asset: asset("custom.png", 192, 192),
    });
    await render();
    await select("Trocar Ícone pequeno (192 × 192)");
    await select("Trocar ícone do aplicativo");
    expect(h.prepareIcons).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({
        primaryColor: "#abcdef",
        logoUrl: `${h.origin}/storage/v1/object/public/branding/${snapshot().identity.branding_assets.header.path}`,
      }),
    );
    expect(host.textContent).toContain(
      "No Android, o ícone mostra a logo da loja sobre a cor do app.",
    );
    // O envio avulso do "Ícone pequeno (192 × 192)" já passa onProgress: a asserção olha só as
    // 4 chamadas do envio principal (as últimas), uma por papel, na ordem.
    expect(h.upload).toHaveBeenCalledTimes(5);
    const principal = h.upload.mock.calls.slice(-4);
    expect(principal.map(([image]) => image.asset.path)).toEqual(
      [
        icons.icon_512,
        icons.icon_192,
        icons.apple_touch,
        icons.maskable_512,
      ].map(({ asset }) => asset.path),
    );
    for (const [, options] of principal)
      expect(options).toEqual(
        expect.objectContaining({ onProgress: expect.any(Function) }),
      );
    await click("Salvar identidade");
    const saved = h.save.mock.calls[0][0].desired.branding_assets;
    expect(saved.icon_512).toEqual(icons.icon_512.asset);
    expect(saved.maskable_512).toEqual(icons.maskable_512.asset);
    expect(saved.apple_touch).toEqual(icons.apple_touch.asset);
    expect(saved.icon_192.path).toContain("custom.png");
    expect(saved.favicon).toEqual(snapshot().identity.branding_assets.favicon);
  });

  it("falha parcial no upload principal mantém todos os ícones anteriores", async () => {
    h.prepareIcons.mockResolvedValue(preparedIcons());
    h.upload
      .mockImplementationOnce(async (image) => ({
        asset: image.asset,
        url: `${h.origin}/storage/v1/object/public/branding/${image.asset.path}`,
      }))
      .mockRejectedValueOnce(new Error("upload failed"));
    await render();
    await select("Trocar ícone do aplicativo");
    expect(host.textContent).toContain("Não foi possível conferir esta imagem");
    expect(h.upload).toHaveBeenCalledTimes(2);
    await type("store-name", "Nome alterado");
    await click("Salvar identidade");
    expect(h.save.mock.calls[0][0].desired.branding_assets).toEqual(
      snapshot().identity.branding_assets,
    );
  });

  it.each([
    ["formato inválido", "#0"],
    ["preto", "#000000"],
  ])(
    "cor principal do rascunho com %s: o maskable usa a cor salva",
    async (_motivo) => {
      h.prepareIcons.mockResolvedValue(preparedIcons());
      await render();
      // A cor não é mais editável aqui; a proteção do preparador continua.
      h.validaCor.mockReturnValueOnce({
        ok: false,
        motivo: _motivo === "preto" ? "preto" : "formato",
      });
      await select("Trocar ícone do aplicativo");
      expect(h.prepareIcons).toHaveBeenCalledExactlyOnceWith(
        expect.any(File),
        expect.objectContaining({ primaryColor: "#abcdef" }),
      );
      expect(h.upload).toHaveBeenCalledTimes(4);
    },
  );

  it("cor principal válida do rascunho, normalizada, é a do maskable", async () => {
    h.prepareIcons.mockResolvedValue(preparedIcons());
    const current = snapshot();
    current.identity.primary_color = "#12ab34";
    h.read.mockResolvedValue(current);
    await render();
    await select("Trocar ícone do aplicativo");
    expect(h.prepareIcons).toHaveBeenCalledExactlyOnceWith(
      expect.any(File),
      expect.objectContaining({ primaryColor: "#12ab34" }),
    );
  });

  it("sem nenhuma cor válida (rascunho e salva) recusa o envio do ícone do aplicativo", async () => {
    await render();
    h.validaCor.mockReturnValue({ ok: false, motivo: "formato" });
    await select("Trocar ícone do aplicativo");
    expect(h.prepareIcons).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "Escolha a cor do app (Ajustes → Aparência do app → Cor do app) antes de enviar o ícone",
    );
    expect(input("store-name").closest("fieldset")?.disabled).toBe(false);
  });

  it("carrega somente RPC e preserva nome/cor digitados ao publicar config externa", async () => {
    await render();
    await type("store-name", "Meu rascunho");
    await act(async () => {
      h.config = { businessHours: "Outro", shippingFee: 99 };
      h.version++;
      for (const listener of h.listeners) listener();
    });
    expect(input("store-name").value).toBe("Meu rascunho");
    expect(host.querySelector("#store-color-hex")).toBeNull();
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.update).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
    expect(h.dirty).toHaveBeenLastCalledWith(true);
  });
  it("não inicia leitura sem administrador coerente", async () => {
    h.auth.isAdmin = false;
    await render();
    expect(h.read).not.toHaveBeenCalled();
    expect(host.textContent).toContain("sessão de administrador");
  });
  it("sessão de outro usuário não lê", async () => {
    h.auth.session.user.id = "outro";
    await render();
    expect(h.read).not.toHaveBeenCalled();
  });
  it("identidade incompleta bloqueia upload e save sem fallback config/build", async () => {
    h.read.mockResolvedValue({
      ...snapshot(),
      identity: { ...snapshot().identity, branding_assets: null },
    });
    await render();
    expect(host.textContent).toContain("preparação inicial");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("erro de leitura é fixo e nova tentativa é somente leitura", async () => {
    h.read.mockRejectedValueOnce(new Error("PRIVATE_SERVER_MESSAGE"));
    await render();
    expect(host.textContent).not.toContain("PRIVATE_SERVER_MESSAGE");
    await click("Tentar novamente");
    expect(input("store-name").value).toBe("Loja Teste");
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.save).not.toHaveBeenCalled();
  });
  it("renovação do mesmo usuário conserva rascunho e authorize usa sessão recente", async () => {
    await render();
    await type("store-name", "Novo");
    h.auth.session = {
      user: { id: "admin-a" },
      access_token: "renewed-synthetic",
    };
    await render();
    await click("Salvar identidade");
    const options = h.save.mock.calls[0][1] as IdentityAdminOptions;
    expect(options.userId).toBe("admin-a");
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0][0].desired.store_name).toBe("Novo");
  });
  it("salva uma intenção, bloqueia clique duplicado e edição, atualiza somente leitura uma vez", async () => {
    const request = deferred<unknown>();
    h.save.mockReturnValue(request.promise);
    await render();
    await type("store-name", "Novo");
    await click("Salvar identidade");
    expect(input("store-name").disabled).toBe(false);
    expect(input("store-name").closest("fieldset")?.disabled).toBe(true);
    await act(async () => button("Salvando identidade…").click());
    expect(h.save).toHaveBeenCalledTimes(1);
    const intent = h.save.mock.calls[0][0];
    await act(async () =>
      request.resolve({
        status: "confirmed",
        source: "response",
        snapshot: { revision: "9007199254740994", identity: intent.desired },
      }),
    );
    expect(h.refresh).toHaveBeenCalledExactlyOnceWith({ onlyConfig: true });
    expect(h.update).not.toHaveBeenCalled();
    expect(h.dirty).toHaveBeenLastCalledWith(false);
    expect(host.textContent).toContain("próxima atualização");
  });
  it("falha do refresh não desfaz confirmação", async () => {
    h.refresh.mockRejectedValue(new Error("secret"));
    await render();
    await type("store-name", "Novo");
    await click("Salvar identidade");
    expect(host.textContent).toContain("Identidade salva no cadastro");
    expect(h.dirty).toHaveBeenLastCalledWith(false);
  });
  it("mantém a rede de segurança da primária antes da RPC sem reabrir o campo", async () => {
    await render();
    await type("store-name", "Outra loja");
    h.validaCor.mockReturnValue({ ok: false, motivo: "preto" });
    await click("Salvar identidade");
    expect(h.save).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "Ajustes → Aparência do app → Cor do app",
    );
  });
  it("aceita preto secundário/destaque e preserva a primária salva", async () => {
    await render();
    await type("store-name", "Outra loja");
    await click("Salvar identidade");
    expect(h.save.mock.calls[0][0].desired).toMatchObject({
      primary_color: "#ABCDEF",
      secondary_color: "#000000",
      accent_color: "#000000",
    });
  });
  it("rejeição preserva rascunho sem anunciar sucesso", async () => {
    h.save.mockResolvedValue({ status: "rejected", code: "permission" });
    await render();
    await type("store-name", "Não perdido");
    await click("Salvar identidade");
    expect(input("store-name").value).toBe("Não perdido");
    expect(h.refresh).not.toHaveBeenCalled();
    expect(host.textContent).toContain("não foi gravada");
  });
  it("descartar requer escolha explícita e retorna à fotografia sem rede", async () => {
    await render();
    await type("store-name", "Novo");
    await click("Descartar alterações");
    expect(input("store-name").value).toBe("Novo");
    await click("Sim, descartar rascunho");
    expect(input("store-name").value).toBe("Loja Teste");
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("cancelamento, concorrência e resposta incerta", () => {
  it("trocar projeto rejeita upload tardio e carrega somente a nova fotografia", async () => {
    const old = deferred<unknown>();
    h.upload.mockReturnValueOnce(old.promise);
    await render();
    await select();
    const options = h.upload.mock.calls[0][1];
    h.origin = "https://zyxwvutsrqponmlkjihg.supabase.co";
    await render();
    await act(async () =>
      old.resolve({
        asset: asset("bad.svg", undefined, undefined, "image/svg+xml"),
        url: "https://invalid.test",
      }),
    );
    expect(options.signal.aborted).toBe(true);
    expect(h.save).not.toHaveBeenCalled();
    expect(
      host
        .querySelector('section[aria-label="Prévia: Cabeçalho"] img')
        ?.getAttribute("src"),
    ).toContain("zyxwvutsrqponmlkjihg");
  });
  it("authorize resolve a sessão renovada enquanto a operação está ativa", async () => {
    let captured = "";
    h.save.mockImplementation(
      async (intent: StoreIdentityIntent, options: IdentityAdminOptions) => {
        captured = (await options.authorize()).accessToken;
        return {
          status: "confirmed",
          source: "response",
          snapshot: { revision: "2", identity: intent.desired },
        };
      },
    );
    await render();
    await type("store-name", "Novo");
    h.auth.session = {
      user: { id: "admin-a" },
      access_token: "renewed-fixture",
    };
    await render();
    await click("Salvar identidade");
    expect(captured).toBe("renewed-fixture");
  });
  it.each(["same", "different", "failure"])(
    "pendência só relê: %s",
    async (answer) => {
      h.save.mockResolvedValue({ status: "pending", reason: "unconfirmed" });
      await render();
      await type("store-name", "Meu nome");
      await click("Salvar identidade");
      expect(button("Salvar identidade").disabled).toBe(true);
      if (answer === "same")
        h.read.mockResolvedValue({
          revision: "7",
          identity: h.save.mock.calls[0][0].desired,
        });
      else if (answer === "failure")
        h.read.mockRejectedValue(new Error("private"));
      else h.read.mockResolvedValue(snapshot());
      await click("Conferir novamente");
      expect(h.save).toHaveBeenCalledTimes(1);
      expect(h.read).toHaveBeenCalledTimes(2);
      expect(host.textContent).toContain(
        answer === "same"
          ? "Esta identidade está salva"
          : answer === "different"
            ? "Outra configuração"
            : "confirmação está pendente",
      );
    },
  );
  it("conflito só concilia após clique e preserva cidade externa não tocada", async () => {
    const current = snapshot();
    current.revision = "4";
    current.identity.store_city = "Cidade externa";
    h.save.mockResolvedValue({
      status: "conflict",
      source: "readback",
      current,
    });
    await render();
    await type("store-name", "Meu nome");
    await click("Salvar identidade");
    // a cidade não é campo da marca, mas a tela de conflito a compara
    expect(host.textContent).toContain("Cidade: Uberlândia / Cidade externa");
    expect(host.querySelector("#store-city")).toBeNull();
    await click("Revisar meu rascunho");
    expect(input("store-name").value).toBe("Meu nome");
    expect(h.save).toHaveBeenCalledTimes(1);
    await click("Salvar identidade");
    expect(h.save.mock.calls[1][0].expected.revision).toBe("4");
    // a cidade externa não tocada entra no pacote da nova tentativa
    expect(h.save.mock.calls[1][0].desired.store_city).toBe("Cidade externa");
  });
  it("conflito da Marca não inventa diferença pela semente da primária nula nem pela caixa das cores", async () => {
    const before = {
      ...snapshot(),
      identity: {
        ...snapshot().identity,
        primary_color: null,
        secondary_color: "#AABBCC",
        accent_color: "#DDEEFF",
      },
    };
    h.read.mockResolvedValue(before);
    h.save.mockResolvedValue({
      status: "conflict",
      source: "readback",
      current: {
        ...before,
        revision: "4",
        identity: {
          ...before.identity,
          store_name: "Nome externo",
          secondary_color: "#aabbcc",
          accent_color: "#dDeEfF",
        },
      },
    });
    await render();
    await type("store-name", "Meu nome");
    await click("Salvar identidade");
    const diferencas = host.querySelector("ul")!.textContent;
    expect(diferencas).toContain("Nome da loja: Meu nome / Nome externo");
    expect(diferencas).not.toContain("Cor do app:");
    expect(diferencas).not.toContain("Cor secundária:");
    expect(diferencas).not.toContain("Cor de destaque:");
  });
  it("o conflito continua mostrando uma diferença real nas cores de apoio", async () => {
    const current = snapshot();
    current.identity.secondary_color = "#AABBCC";
    h.save.mockResolvedValue({
      status: "conflict",
      source: "readback",
      current,
    });
    await render();
    await type("store-name", "Meu nome");
    await click("Salvar identidade");
    expect(host.querySelector("ul")!.textContent).toContain(
      "Cor secundária: #000000 / #AABBCC",
    );
  });
  it("conflito do servidor exige leitura antes de conciliar", async () => {
    h.save.mockResolvedValue({ status: "conflict", source: "server" });
    await render();
    await type("store-name", "Meu nome");
    await click("Salvar identidade");
    expect(host.textContent).not.toContain("Revisar meu rascunho");
    await click("Conferir configuração atual");
    await click("Usar configuração atual");
    expect(input("store-name").value).toBe("Loja Teste");
    expect(h.save).toHaveBeenCalledTimes(1);
  });
  it("inativar durante save conserva pendência e rejeita confirmação tardia", async () => {
    const old = deferred<unknown>();
    h.save.mockReturnValue(old.promise);
    await render();
    await type("store-name", "Rascunho");
    await click("Salvar identidade");
    const options = h.save.mock.calls[0][1];
    await render(false);
    expect(options.signal.aborted).toBe(true);
    await act(async () =>
      old.resolve({
        status: "confirmed",
        source: "response",
        snapshot: { revision: "2", identity: h.save.mock.calls[0][0].desired },
      }),
    );
    await render(true);
    expect(host.textContent).toContain("confirmação está pendente");
    expect(input("store-name").value).toBe("Rascunho");
    expect(h.refresh).not.toHaveBeenCalled();
    expect(button("Salvar identidade").disabled).toBe(true);
  });
  it("trocar usuário retira rascunho antigo e impede A de substituir B", async () => {
    const old = deferred<unknown>();
    h.read.mockReturnValueOnce(old.promise);
    await render();
    const options = h.read.mock.calls[0][0];
    h.auth = {
      ...h.auth,
      user: { id: "admin-b" },
      session: { user: { id: "admin-b" }, access_token: "synthetic-b" },
    };
    await render();
    await type("store-name", "B editando");
    await act(async () => old.resolve(snapshot()));
    expect(input("store-name").value).toBe("B editando");
    expect(options.isCurrent()).toBe(false);
    expect(options.signal.aborted).toBe(true);
  });
  it("perda de admin retira dados e save tardio não refresca", async () => {
    const old = deferred<unknown>();
    h.save.mockReturnValue(old.promise);
    await render();
    await type("store-name", "Privado");
    await click("Salvar identidade");
    h.auth.isAdmin = false;
    await render();
    await act(async () =>
      old.resolve({
        status: "confirmed",
        snapshot: snapshot(),
        source: "response",
      }),
    );
    expect(host.textContent).not.toContain("Privado");
    expect(h.refresh).not.toHaveBeenCalled();
  });
  it("desmontar cancela leitura e bloqueia callback tardio", async () => {
    const old = deferred<unknown>();
    h.read.mockReturnValue(old.promise);
    await render();
    const options = h.read.mock.calls[0][0];
    act(() => root.unmount());
    mounted = false;
    await act(async () => old.resolve(snapshot()));
    expect(options.signal.aborted).toBe(true);
    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("imagem original e fontes explícitas", () => {
  it("nove trocas comuns não aumentam a lista de fontes", async () => {
    await render();
    for (let index = 0; index < 9; index++) {
      h.prepare.mockResolvedValueOnce({
        blob: new Blob(["unchanged"]),
        asset: asset(
          `change${index}.svg`,
          undefined,
          undefined,
          "image/svg+xml",
        ),
      });
      await select();
    }
    await click("Salvar identidade");
    expect(h.upload).toHaveBeenCalledTimes(9);
    expect(h.save.mock.calls[0][0].desired.branding_assets.originals).toEqual(
      snapshot().identity.branding_assets.originals,
    );
  });
  it("adicionar e substituir fonte usam a mesma fila e a mesma conferência", async () => {
    await render();
    await select("Adicionar fonte");
    h.prepare.mockResolvedValueOnce({
      blob: new Blob(["replacement"]),
      asset: asset("replacement.svg", undefined, undefined, "image/svg+xml"),
    });
    await select("Substituir fonte 1");
    await click("Salvar identidade");
    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(
      h.save.mock.calls[0][0].desired.branding_assets.originals.map(
        (item: { path: string }) => item.path.split("/").at(-1),
      ),
    ).toEqual(["replacement.svg", "new.svg"]);
  });
  it("duplicata em substituir fonte é recusada antes do envio", async () => {
    const snap = snapshot();
    snap.identity.branding_assets.originals.push(
      asset("new.svg", undefined, undefined, "image/svg+xml"),
    );
    h.read.mockResolvedValue(snap);
    await render();
    await select("Substituir fonte 1");
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
  it("preparador recebe o File original e upload só muda rascunho do cabeçalho", async () => {
    await render();
    const file = await select();
    expect(h.prepare.mock.calls[0][0]).toBe(file);
    expect(h.upload.mock.calls[0][0].blob).toBe(file);
    expect(h.save).not.toHaveBeenCalled();
    await click("Salvar identidade");
    const changed = h.save.mock.calls[0][0].desired.branding_assets;
    expect(changed.header.path).toContain("new.svg");
    expect(changed.loader).toEqual(snapshot().identity.branding_assets.loader);
    expect(changed.originals).toEqual(
      snapshot().identity.branding_assets.originals,
    );
    expect(changed.icon_512).toEqual(
      snapshot().identity.branding_assets.icon_512,
    );
  });
  it("usar também na abertura altera exatamente os dois papéis", async () => {
    await render();
    await act(async () =>
      host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
    );
    await select();
    await click("Salvar identidade");
    const changed = h.save.mock.calls[0][0].desired.branding_assets;
    expect(changed.header).toEqual(changed.loader);
    expect(changed.og).toEqual(snapshot().identity.branding_assets.og);
  });
  it("dimensão incompatível com papel não envia", async () => {
    await render();
    await select("Trocar ícone do aplicativo");
    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain("formato e as dimensões");
  });
  it("erro do preparador não envia e permite selecionar o mesmo arquivo", async () => {
    h.prepare.mockRejectedValueOnce(new Error("PRIVATE"));
    await render();
    const file = await select();
    expect(h.upload).not.toHaveBeenCalled();
    await select("Trocar cabeçalho", file);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(host.textContent).not.toContain("PRIVATE");
  });
  it("orienta a usar WebP estático e explica a recusa de animação", async () => {
    h.prepare.mockRejectedValueOnce(
      Object.assign(new Error(), {
        name: "IdentityImageError",
        code: "IDENTITY_IMAGE_ANIMATED_WEBP",
      }),
    );
    await render();
    expect(host.textContent).toContain("WebP estático");
    await select(
      "Trocar cabeçalho",
      new File(["webp"], "logo.webp", { type: "image/webp" }),
    );
    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "Esse WebP é animado. Envie uma versão estática (PNG, JPEG, WebP sem animação ou SVG).",
    );
  });

  describe("falha no envio da imagem diz a causa certa", () => {
    const SEM_REDE =
      "Não conseguimos enviar a imagem. Confira sua internet e tente de novo; o arquivo não tem problema.";
    const SESSAO = "Sua sessão expirou. Entre de novo e tente enviar.";
    it.each([
      ["IDENTITY_UPLOAD_SESSION", SESSAO],
      ["IDENTITY_UPLOAD_NETWORK", SEM_REDE],
      ["IDENTITY_UPLOAD_TIMEOUT", SEM_REDE],
      ["IDENTITY_UPLOAD_UNCONFIRMED", SEM_REDE],
    ] as const)("%s não culpa o formato do arquivo", async (code, texto) => {
      const { IdentityImageUploadError } = await vi.importActual<
        typeof import("@/lib/uploadIdentityImage")
      >("@/lib/uploadIdentityImage");
      h.upload.mockRejectedValueOnce(new IdentityImageUploadError(code));
      await render();
      await select();
      expect(host.textContent).toContain(texto);
      expect(host.textContent).not.toContain("formato e as dimensões");
    });
    it.each([
      "IDENTITY_UPLOAD_INVALID",
      "IDENTITY_UPLOAD_ORIGIN",
      "IDENTITY_UPLOAD_PROTOCOL",
      "IDENTITY_UPLOAD_CANCELED",
    ] as const)("%s mantém a mensagem de formato e dimensões", async (code) => {
      const { IdentityImageUploadError } = await vi.importActual<
        typeof import("@/lib/uploadIdentityImage")
      >("@/lib/uploadIdentityImage");
      h.upload.mockRejectedValueOnce(new IdentityImageUploadError(code));
      await render();
      await select();
      expect(host.textContent).toContain("formato e as dimensões");
      expect(host.textContent).not.toContain("Confira sua internet");
      expect(host.textContent).not.toContain("sessão expirou");
    });
    it("erro comum no envio mantém a mensagem de formato e dimensões", async () => {
      h.upload.mockRejectedValueOnce(new Error("qualquer coisa"));
      await render();
      await select();
      expect(host.textContent).toContain("formato e as dimensões");
    });
    it("falha do preparador mantém a mensagem de formato e dimensões", async () => {
      h.prepare.mockRejectedValueOnce(new Error("PRIVATE"));
      await render();
      await select();
      expect(host.textContent).toContain("formato e as dimensões");
      expect(host.textContent).not.toContain("Confira sua internet");
    });
  });
  describe("falha ao preparar a imagem diz a causa certa (L5-21)", () => {
    const rejeitaCom = (code: string) =>
      h.prepare.mockRejectedValueOnce(
        Object.assign(new Error(), { name: "IdentityImageError", code }),
      );
    it.each([
      [
        "IDENTITY_IMAGE_SIZE",
        "Essa imagem é grande demais. Para a logo, fotos vão até 50 MB; SVG e ícones, até 20 MB. Escolha uma menor e tente de novo.",
      ],
      [
        "IDENTITY_IMAGE_FORMAT",
        "Esse arquivo não é uma imagem que o painel aceita. Use o tipo indicado abaixo do botão (por exemplo PNG ou JPEG).",
      ],
      [
        "IDENTITY_IMAGE_DIMENSIONS",
        "As medidas dessa imagem não servem para este campo. Confira o tamanho indicado abaixo do botão.",
      ],
      [
        "IDENTITY_IMAGE_DECODE",
        "Não conseguimos abrir essa imagem. Ela pode estar danificada; salve de novo como PNG ou JPEG e tente outra vez.",
      ],
      [
        "IDENTITY_IMAGE_TIMEOUT",
        "A imagem demorou demais para ser lida. Tente de novo ou escolha uma menor.",
      ],
    ] as const)("%s mostra a sua própria frase", async (code, texto) => {
      rejeitaCom(code);
      await render();
      await select();
      expect(host.textContent).toContain(texto);
      expect(host.textContent).not.toContain("formato e as dimensões");
      expect(h.upload).not.toHaveBeenCalled();
    });
    it("medida exata (ícone do aplicativo, 512 × 512) não fala em tamanho máximo", async () => {
      h.prepareIcons.mockRejectedValueOnce(
        Object.assign(new Error(), {
          name: "IdentityImageError",
          code: "IDENTITY_IMAGE_DIMENSIONS",
        }),
      );
      await render();
      await select("Trocar ícone do aplicativo");
      expect(host.textContent).toContain(
        "As medidas dessa imagem não servem para este campo. Confira o tamanho indicado abaixo do botão.",
      );
      expect(host.textContent).not.toMatch(/máximo/i);
      expect(host.textContent).not.toContain("8192");
    });
    it("tamanho de uma imagem que não é a logo cita o limite de 20 MB", async () => {
      rejeitaCom("IDENTITY_IMAGE_SIZE");
      await render();
      await select("Adicionar fonte");
      expect(host.textContent).toContain(
        "Essa imagem passa de 20 MB. Escolha uma menor e tente de novo.",
      );
    });
    it("rede, sessão e o código que o sistema não conhece não ganham frase de imagem", async () => {
      rejeitaCom("IDENTITY_IMAGE_INVALID");
      await render();
      await select();
      expect(host.textContent).toContain("formato e as dimensões");
    });
    it("a logo (cabeçalho e abertura) pede a redução; fonte e favicon não", async () => {
      await render();
      await select("Trocar cabeçalho");
      expect(h.prepare).toHaveBeenLastCalledWith(
        expect.any(File),
        expect.objectContaining({ reduzirParaLogo: true }),
      );
      await select("Trocar abertura");
      expect(h.prepare).toHaveBeenLastCalledWith(
        expect.any(File),
        expect.objectContaining({ reduzirParaLogo: true }),
      );
      await select("Adicionar fonte");
      expect(h.prepare.mock.lastCall?.[1]).not.toHaveProperty(
        "reduzirParaLogo",
      );
      await select("Trocar Ícone da aba do navegador");
      expect(h.prepare.mock.lastCall?.[1]).not.toHaveProperty(
        "reduzirParaLogo",
      );
    });
    it("a dica da logo promete a redução; a das outras imagens, não", async () => {
      await render();
      const dica = (rotulo: string) =>
        fileInput(rotulo).parentElement?.textContent ?? "";
      expect(dica("Trocar cabeçalho")).toContain(
        "Fotos até 50 MB, reduzidas para 1024 px; SVG até 20 MB.",
      );
      expect(dica("Trocar abertura")).toContain(
        "Fotos até 50 MB, reduzidas para 1024 px; SVG até 20 MB.",
      );
      expect(dica("Adicionar fonte")).toContain(
        "Até 20 MB, sem alterar o arquivo original.",
      );
    });
  });
  it("cancelar A e iniciar B impede A tardio de alterar imagem ou progresso", async () => {
    const old = deferred<unknown>();
    h.upload.mockReturnValueOnce(old.promise);
    await render();
    await select();
    const options = h.upload.mock.calls[0][1];
    await click("Cancelar envio");
    await select();
    await act(async () => {
      options.onProgress({
        stage: "verifying",
        uploadedBytes: 100,
        totalBytes: 100,
      });
      old.resolve({
        asset: asset("old.svg", undefined, undefined, "image/svg+xml"),
        url: `${h.origin}/storage/v1/object/public/branding/${asset("old.svg").path}`,
      });
    });
    expect(options.signal.aborted).toBe(true);
    await click("Salvar identidade");
    expect(
      h.save.mock.calls[0][0].desired.branding_assets.header.path,
    ).toContain("new.svg");
  });
  it("upload em andamento bloqueia save e outros uploads; progresso só confirmado", async () => {
    const request = deferred<unknown>();
    h.upload.mockReturnValue(request.promise);
    await render();
    await select();
    const options = h.upload.mock.calls[0][1];
    expect(button("Salvar identidade").disabled).toBe(true);
    expect(
      [...host.querySelectorAll<HTMLInputElement>('input[type="file"]')].every(
        (el) => el.disabled,
      ),
    ).toBe(true);
    await act(async () =>
      options.onProgress({
        stage: "uploading",
        uploadedBytes: 6,
        totalBytes: 10,
      }),
    );
    expect(host.textContent).toContain("6 de 10 bytes confirmados");
    await act(async () =>
      options.onProgress({
        stage: "verifying",
        uploadedBytes: 10,
        totalBytes: 10,
      }),
    );
    expect(host.textContent).toContain("Conferindo imagem");
    await click("Cancelar envio");
  });
  it("inativar no preparo mantém imagem antiga e retorno preserva texto", async () => {
    const request = deferred<unknown>();
    h.prepare.mockReturnValue(request.promise);
    await render();
    await type("store-name", "Meu nome");
    await select();
    await render(false);
    await act(async () =>
      request.resolve({
        blob: new Blob(),
        asset: asset("late.svg", undefined, undefined, "image/svg+xml"),
      }),
    );
    await render();
    expect(input("store-name").value).toBe("Meu nome");
    expect(h.upload).not.toHaveBeenCalled();
    expect(
      host
        .querySelector('section[aria-label="Prévia: Cabeçalho"] img')
        ?.getAttribute("src"),
    ).toContain("header.svg");
  });
  it("oito fontes bloqueiam nona fonte mas não troca comum e nunca apagam bytes", async () => {
    const snap = snapshot();
    snap.identity.branding_assets.originals = Array.from(
      { length: 8 },
      (_, i) => asset(`source${i}.svg`, undefined, undefined, "image/svg+xml"),
    );
    h.read.mockResolvedValue(snap);
    await render();
    expect(host.textContent).toContain("Limite de oito fontes");
    await select();
    await click("Salvar identidade");
    expect(
      h.save.mock.calls[0][0].desired.branding_assets.originals,
    ).toHaveLength(8);
    expect(h.upload).toHaveBeenCalledTimes(1);
  });
  it("papel de compartilhamento aceita somente PNG; cabeçalho aceita PNG, JPEG, WebP e SVG (sem ICO)", async () => {
    await render();
    expect(fileInput("Trocar compartilhamento").accept).toBe("image/png");
    expect(fileInput("Trocar cabeçalho").accept).toBe(
      "image/png,image/jpeg,image/webp,image/svg+xml",
    );
  });
  it("accept de cada campo de arquivo acompanha as regras do papel", async () => {
    const logo = "image/png,image/jpeg,image/webp,image/svg+xml";
    const iconeAba = "image/png,image/svg+xml,image/vnd.microsoft.icon,.ico";
    const todos =
      "image/png,image/jpeg,image/webp,image/svg+xml,image/vnd.microsoft.icon,.ico";
    await render();
    expect(fileInput("Trocar cabeçalho").accept).toBe(logo);
    expect(fileInput("Trocar abertura").accept).toBe(logo);
    expect(fileInput("Trocar ícone do aplicativo").accept).toBe("image/png");
    expect(fileInput("Trocar compartilhamento").accept).toBe("image/png");
    expect(fileInput("Trocar Ícone da aba do navegador").accept).toBe(iconeAba);
    expect(fileInput("Trocar Ícone do iPhone").accept).toBe("image/png");
    expect(fileInput("Trocar Ícone pequeno (192 × 192)").accept).toBe(
      "image/png",
    );
    expect(fileInput("Trocar Ícone grande (512 × 512)").accept).toBe(
      "image/png",
    );
    expect(fileInput("Trocar Ícone do Android (recortado)").accept).toBe(
      "image/png",
    );
    expect(fileInput("Trocar Arte de compartilhamento").accept).toBe(
      "image/png",
    );
    expect(fileInput("Substituir fonte 1").accept).toBe(todos);
    expect(fileInput("Adicionar fonte").accept).toBe(todos);

    await act(async () =>
      host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(),
    );
    expect(fileInput("Trocar cabeçalho").accept).toBe(logo);
  });
  it("arquivo não-PNG no papel de compartilhamento devolve mensagem específica", async () => {
    await render();
    await select("Trocar compartilhamento");
    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "A arte de compartilhamento precisa ser PNG, 1200 x 630.",
    );
  });
  it("WebP animado para compartilhamento pede PNG 1200 × 630", async () => {
    h.prepare.mockRejectedValueOnce(
      Object.assign(new Error(), {
        name: "IdentityImageError",
        code: "IDENTITY_IMAGE_ANIMATED_WEBP",
      }),
    );
    await render();
    await select(
      "Trocar compartilhamento",
      new File(["webp"], "cartaz.webp", { type: "image/webp" }),
    );

    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).toContain(
      "Esse WebP é animado. Envie a arte de compartilhamento em PNG, 1200 × 630.",
    );
    expect(host.textContent).not.toContain("Envie uma versão estática");
  });

  it("arquivo não-PNG no cabeçalho não mostra a mensagem do papel de compartilhamento", async () => {
    await render();
    await select(
      "Trocar cabeçalho",
      new File(["jpeg"], "foto.jpg", { type: "image/jpeg" }),
    );
    expect(host.textContent).not.toContain(
      "A arte de compartilhamento precisa ser PNG, 1200 x 630.",
    );
  });
  it("PNG com dimensão errada no papel de compartilhamento mostra a mensagem genérica", async () => {
    await render();
    h.prepare.mockResolvedValueOnce({
      blob: new Blob(["png"]),
      asset: asset("og-errado.png", 600, 400, "image/png"),
    });
    await select(
      "Trocar compartilhamento",
      new File(["png"], "og-errado.png", { type: "image/png" }),
    );
    expect(h.upload).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain(
      "A arte de compartilhamento precisa ser PNG, 1200 x 630.",
    );
    expect(host.textContent).toContain("formato e as dimensões");
  });
  it("última fonte não pode sair; guardar referência não reenvia e retirada só muda lista", async () => {
    await render();
    expect(button("Retirar referência 1").disabled).toBe(true);
    await click("Guardar cabeçalho como fonte");
    expect(h.upload).not.toHaveBeenCalled();
    expect(button("Guardar cabeçalho como fonte").disabled).toBe(true);
    await click("Retirar referência 1");
    await click("Salvar identidade");
    expect(h.save.mock.calls[0][0].desired.branding_assets.originals).toEqual([
      snapshot().identity.branding_assets.header,
    ]);
  });
});

describe("alvos de toque de 44px na identidade (onda K · K-D)", () => {
  it("todo campo de texto e de arquivo pede h-11 (vence o h-9 do Input) e a linha 'Usar também na abertura' tem 44px", async () => {
    await render();
    const campos = [
      ...host.querySelectorAll<HTMLInputElement>("input:not([type=checkbox])"),
    ];
    expect(campos.length).toBeGreaterThan(5);
    for (const campo of campos) {
      expect(campo.className).toMatch(/\bh-11\b/);
      expect(campo.className).not.toMatch(/\bh-9\b/);
    }
    const caixa = host.querySelector<HTMLInputElement>(
      'label input[type="checkbox"]',
    );
    expect(caixa).not.toBeNull();
    expect(caixa?.className).toMatch(/\bsize-5\b/);
    const linha = caixa?.closest("label");
    expect(linha?.textContent).toContain("Usar também na abertura");
    expect(linha?.className).toMatch(/\bmin-h-11\b/);
  });
});
