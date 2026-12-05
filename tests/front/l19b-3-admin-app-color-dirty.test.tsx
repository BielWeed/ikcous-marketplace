// @vitest-environment jsdom
import type { StoreIdentityIntent } from "@/lib/adminStoreIdentity";
import { AdminAppColorView } from "@/views/admin/AdminAppColorView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  refresh: vi.fn(),
  origin: "https://abcdefghijklmnopqrst.supabase.co",
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-a" },
    isAdmin: true,
    adminStatus: "admin",
    session: { user: { id: "admin-a" }, access_token: "synthetic-session" },
  }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: {}, refresh: h.refresh }),
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => h.origin,
  lerChaveSupabase: () => "sb_publishable_synthetic",
}));

vi.mock("@/lib/adminStoreIdentity", () => ({
  readAdminStoreIdentity: h.read,
  saveAdminStoreIdentity: h.save,
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => false,
}));

// @ts-expect-error React testing flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function asset(name: string, width?: number, height?: number) {
  return {
    path: `v1/${"a".repeat(64)}/${name}`,
    sha256: "a".repeat(64),
    bytes: 100,
    media_type: "image/png",
    ...(width === undefined ? {} : { width, height }),
  };
}

function snapshot() {
  return {
    revision: "9007199254740993",
    identity: {
      store_name: "Loja Teste",
      store_city: "Cidade Teste",
      store_state: "SP",
      primary_color: "#234567",
      secondary_color: "#059669",
      accent_color: "#f4f4f5",
      logo_url: `${h.origin}/storage/v1/object/public/branding/${asset("header.png").path}`,
      branding_assets: {
        version: 1,
        originals: [asset("original.png")],
        header: asset("header.png"),
        loader: asset("loader.png"),
        favicon: asset("favicon.png"),
        apple_touch: asset("apple.png", 180, 180),
        icon_192: asset("192.png", 192, 192),
        icon_512: asset("512.png", 512, 512),
        maskable_512: asset("mask.png", 512, 512),
        og: asset("og.png", 1200, 630),
      },
    },
  };
}

describe("AdminAppColorView — limpeza de onSetDirty sem armadilha de identidade", () => {
  let host: HTMLDivElement;
  let root: Root;

  const flush = () =>
    act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

  async function render(active: boolean, onSetDirty: (dirty: boolean) => void) {
    await act(async () =>
      root.render(
        <AdminAppColorView
          active={active}
          onNavigate={vi.fn()}
          onSetDirty={onSetDirty}
        />,
      ),
    );
    await flush();
  }

  async function typeColor(value: string) {
    const input = host.querySelector<HTMLInputElement>("#app-color-hex")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    h.read.mockResolvedValue(snapshot());
    h.save.mockImplementation(async (intent: StoreIdentityIntent) => ({
      status: "confirmed",
      source: "response",
      snapshot: { revision: "2", identity: intent.desired },
    }));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("trocar identidade de onSetDirty enquanto suja não dispara onSetDirty(false)", async () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    await render(true, dirty1);
    await typeColor("#0F766E");
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    await render(true, dirty2);

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalledWith(false);
    expect(dirty2).not.toHaveBeenCalled();
  });

  it("quando active muda para false com edição pendente, limpa com onSetDirty(false)", async () => {
    const dirty = vi.fn();
    await render(true, dirty);
    await typeColor("#0F766E");
    expect(dirty).toHaveBeenLastCalledWith(true);

    dirty.mockClear();
    await render(false, dirty);

    expect(dirty).toHaveBeenCalledWith(false);
    expect(dirty).toHaveBeenLastCalledWith(false);
  });

  it("ao desmontar após troca de identidade de onSetDirty, chama a última callback com false", async () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    await render(true, dirty1);
    await typeColor("#0F766E");
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    await render(true, dirty2);
    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalled();

    act(() => root.unmount());

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).toHaveBeenCalledTimes(1);
    expect(dirty2).toHaveBeenCalledWith(false);
  });
});
