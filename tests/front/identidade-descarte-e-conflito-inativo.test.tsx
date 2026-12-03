// @vitest-environment jsdom
//
// Bordas de IdentitySettingsSection e useStoreIdentityEditor:
// 1. Caixa "Descartar as alterações deste rascunho?" não reaparece após salvar,
//    não permanece com a tela inativa (!active), e não salta sozinha na próxima edição.
// 2. Cancelar `read()` (`kind: "checking"`) por `!active` a partir de `phase: "conflict"`
//    (tanto `source: "readback"` quanto `source: "server"`) NÃO converte para `phase: "pending"`
//    com "A gravação pode ter ocorrido" e NÃO cai em `phase: "editing"` no conflito de servidor.
// 3. Controle: cancelar `read()` (`kind: "checking"`) por `!active` a partir de `phase: "pending"`
//    continua preservando `phase: "pending"`.
import { IdentitySettingsSection } from "@/components/admin/settings/IdentitySettingsSection";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  refresh: vi.fn(),
  dirty: vi.fn(),
  origin: "https://abcdefghijklmnopqrst.supabase.co",
  auth: {
    user: { id: "admin-a" },
    isAdmin: true,
    adminStatus: "admin",
    session: { user: { id: "admin-a" }, access_token: "synthetic-session" },
  },
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => h.auth }));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { storeCity: "Uberlândia", storeState: "MG" },
    isLoaded: true,
    updateConfig: vi.fn(),
    refresh: h.refresh,
  }),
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
  prepareIdentityImage: vi.fn(),
  prepareIdentityAppIcons: vi.fn(),
}));
vi.mock("@/lib/uploadIdentityImage", () => ({ uploadIdentityImage: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function asset(name: string, media_type = "image/svg+xml") {
  return {
    path: `v1/${"a".repeat(64)}/${name}`,
    sha256: "a".repeat(64),
    bytes: 100,
    media_type,
  };
}

function snapshot(storeName = "Loja Teste", revision = "9007199254740993") {
  return {
    revision,
    identity: {
      store_name: storeName,
      store_city: "Uberlândia",
      store_state: "MG",
      primary_color: "#ABCDEF",
      secondary_color: "#000000",
      accent_color: "#000000",
      logo_url: `${h.origin}/storage/v1/object/public/branding/${asset("header.svg").path}`,
      branding_assets: {
        version: 1,
        originals: [asset("source.svg")],
        header: asset("header.svg"),
        loader: asset("loader.svg"),
        favicon: asset("favicon.ico", "image/vnd.microsoft.icon"),
        apple_touch: {
          ...asset("apple.png", "image/png"),
          width: 180,
          height: 180,
        },
        icon_192: { ...asset("192.png", "image/png"), width: 192, height: 192 },
        icon_512: { ...asset("512.png", "image/png"), width: 512, height: 512 },
        maskable_512: {
          ...asset("mask.png", "image/png"),
          width: 512,
          height: 512,
        },
        og: { ...asset("og.png", "image/png"), width: 1200, height: 630 },
      },
    },
  };
}

let host: HTMLDivElement;
let root: Root;

const input = (id: string) => host.querySelector<HTMLInputElement>(`#${id}`)!;
const findButton = (text: string) =>
  [...host.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === text,
  );
const button = (text: string) => {
  const b = findButton(text);
  if (!b) throw new Error(`botão "${text}" não encontrado`);
  return b;
};

async function render(active = true) {
  await act(async () => {
    root.render(
      <IdentitySettingsSection active={active} onDirtyChange={h.dirty} />,
    );
  });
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

async function click(text: string) {
  await act(async () => {
    button(text).click();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.read.mockImplementation(async () => snapshot());
  h.save.mockImplementation(async (intent) => ({
    status: "confirmed",
    source: "response",
    snapshot: { revision: "9007199254740994", identity: intent.desired },
  }));
  h.refresh.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("IdentitySettingsSection — caixa de descarte", () => {
  it("não reaparece após salvar nem salta sozinha na próxima edição", async () => {
    await render();
    await type("store-name", "Nome Editado");
    await click("Descartar alterações");
    expect(host.textContent).toContain(
      "Descartar as alterações deste rascunho?",
    );

    // Em vez de descartar, a lojista salva.
    await click("Salvar identidade");
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );

    // Editar novamente não deve reabrir a caixa de descarte sozinha.
    await type("store-name", "Segunda Edição");
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );
  });

  it("desaparece quando a tela fica inativa (!active) e não reaparece ao reativar", async () => {
    await render(true);
    await type("store-name", "Nome Editado");
    await click("Descartar alterações");
    expect(host.textContent).toContain(
      "Descartar as alterações deste rascunho?",
    );

    await render(false);
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );

    await render(true);
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );
  });

  it("desaparece quando a lojista volta o campo ao valor salvo manualmente", async () => {
    await render(true);
    await type("store-name", "Nome Editado");
    await click("Descartar alterações");
    expect(host.textContent).toContain(
      "Descartar as alterações deste rascunho?",
    );

    await type("store-name", "Loja Teste");
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );

    // Nova edição depois disso não deve reabrir a caixa.
    await type("store-name", "Outro Nome");
    expect(host.textContent).not.toContain(
      "Descartar as alterações deste rascunho?",
    );
  });
});

describe("useStoreIdentityEditor — checking cancelado por !active a partir de conflict", () => {
  it("conflito com readback: cancelar checking por !active preserva conflict e NÃO vira pending", async () => {
    const externo = snapshot("Nome Externo", "4");
    h.save.mockResolvedValueOnce({
      status: "conflict",
      source: "readback",
      current: externo,
    });
    await render(true);
    await type("store-name", "Meu Rascunho");
    await click("Salvar identidade");
    expect(host.textContent).toContain("Outra configuração foi encontrada");
    expect(findButton("Revisar meu rascunho")).toBeDefined();

    // Inicia read() (kind: "checking") a partir de conflict e inativa a tela no meio.
    const releitura = deferred<ReturnType<typeof snapshot>>();
    h.read.mockReturnValueOnce(releitura.promise);
    await click("Conferir configuração atual");
    const opcoesDaReleitura = h.read.mock.calls.at(-1)?.[0];

    await render(false);
    expect(opcoesDaReleitura.signal.aborted).toBe(true);

    // Resposta tardia da releitura abortada é ignorada.
    await act(async () => {
      releitura.resolve(snapshot("Nome Tardio", "9"));
    });

    await render(true);
    expect(host.textContent).not.toContain("A gravação pode ter ocorrido");
    expect(host.textContent).not.toContain("confirmação está pendente");
    expect(host.textContent).toContain("Outra configuração foi encontrada");
    expect(findButton("Conferir configuração atual")).toBeDefined();
    expect(findButton("Revisar meu rascunho")).toBeDefined();
    expect(findButton("Usar configuração atual")).toBeDefined();
    expect(button("Salvar identidade").disabled).toBe(true);
    expect(input("store-name").value).toBe("Meu Rascunho");
  });

  it("conflito do servidor (sem current): cancelar checking por !active preserva conflict (NÃO vira pending nem editing)", async () => {
    h.save.mockResolvedValueOnce({
      status: "conflict",
      source: "server",
    });
    await render(true);
    await type("store-name", "Meu Rascunho");
    await click("Salvar identidade");
    expect(host.textContent).toContain("Outra configuração foi encontrada");
    expect(findButton("Revisar meu rascunho")).toBeUndefined();

    // Inicia read() (kind: "checking") a partir de conflict(server) e inativa a tela.
    const releitura = deferred<ReturnType<typeof snapshot>>();
    h.read.mockReturnValueOnce(releitura.promise);
    await click("Conferir configuração atual");
    const opcoesDaReleitura = h.read.mock.calls.at(-1)?.[0];

    await render(false);
    expect(opcoesDaReleitura.signal.aborted).toBe(true);

    await act(async () => {
      releitura.resolve(snapshot("Nome Tardio", "9"));
    });

    await render(true);
    // NÃO pode virar pending ("A gravação pode ter ocorrido")
    expect(host.textContent).not.toContain("A gravação pode ter ocorrido");
    expect(host.textContent).not.toContain("confirmação está pendente");
    // NÃO pode cair em editing (Salvar deve seguir bloqueado e exigir conferência!)
    expect(host.textContent).toContain("Outra configuração foi encontrada");
    expect(findButton("Conferir configuração atual")).toBeDefined();
    expect(findButton("Revisar meu rascunho")).toBeUndefined();
    expect(button("Salvar identidade").disabled).toBe(true);
    expect(input("store-name").value).toBe("Meu Rascunho");

    // Conferir de verdade depois ainda permite conciliar normalmente.
    h.read.mockResolvedValueOnce(snapshot("Nome Atual do Servidor", "5"));
    await click("Conferir configuração atual");
    expect(findButton("Usar configuração atual")).toBeDefined();
    await click("Usar configuração atual");
    expect(input("store-name").value).toBe("Nome Atual do Servidor");
  });

  it("controle — pendência real: cancelar checking por !active continua em pending", async () => {
    h.save.mockResolvedValueOnce({
      status: "pending",
      reason: "unconfirmed",
    });
    await render(true);
    await type("store-name", "Meu Rascunho");
    await click("Salvar identidade");
    expect(host.textContent).toContain("A gravação pode ter ocorrido");

    const releitura = deferred<ReturnType<typeof snapshot>>();
    h.read.mockReturnValueOnce(releitura.promise);
    await click("Conferir novamente");

    await render(false);
    await act(async () => {
      releitura.resolve(snapshot("Outro", "8"));
    });

    await render(true);
    expect(host.textContent).toContain("A gravação pode ter ocorrido");
    expect(findButton("Conferir novamente")).toBeDefined();
    expect(button("Salvar identidade").disabled).toBe(true);
  });
});
