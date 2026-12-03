// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  toastError: vi.fn(),
  isAdminResp: { data: true as boolean | null, error: null as unknown },
  rlsAdminAtual: vi.fn(),
  limparCachesDeAdmin: vi.fn(),
  esquecerCofreDeQuemSaiu: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: (...a: unknown[]) => h.toastError(...a), success: vi.fn() },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: async (nome: string) => {
      if (nome === "rls_admin_atual") return h.rlsAdminAtual();
      if (nome === "is_admin") return h.isAdminResp;
      return { data: null, error: null };
    },
  },
}));

vi.mock("@/utils/admin_cache", () => ({
  limparCachesDeAdmin: () => h.limparCachesDeAdmin(),
}));

vi.mock("@/lib/cofre-de-quem-saiu", () => ({
  esquecerCofreDeQuemSaiu: (eraLojista: boolean) =>
    h.esquecerCofreDeQuemSaiu(eraLojista),
}));

vi.mock("@/components/layouts/AdminArea", () => ({
  AdminArea: () => <div data-testid="painel-aberto">PAINEL ABERTO</div>,
}));

import { AdminAreaGate } from "@/components/layouts/AdminAreaGate";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const soltar = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("AdminAreaGate — revogação limpa caches admin/cofre e navega com bypass (L19a)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  const onNavigate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    h.isAdminResp = { data: true, error: null };
    h.rlsAdminAtual.mockReset().mockResolvedValue({ data: true, error: null });
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function abrirPortao() {
    await act(async () => {
      raiz.render(
        <AdminAreaGate
          currentView={"admin-dashboard" as never}
          onNavigate={onNavigate}
          selectedProductId={null}
          setIsAdminDirty={vi.fn()}
          setBackOverride={vi.fn()}
          handleAdminUserDetailBack={vi.fn()}
          backOverride={null}
          isTransitionSupported={false}
          fallback={<div data-testid="verificando">Verificando…</div>}
        />,
      );
    });
    await act(async () => {
      await soltar();
    });
  }

  async function voltarAAba() {
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    const visibilidade = vi.spyOn(document, "visibilityState", "get");
    await act(async () => {
      visibilidade.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      visibilidade.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => {
      await soltar();
    });
  }

  it("revogação na volta à aba chama limparCachesDeAdmin(), esquecerCofreDeQuemSaiu(true) e onNavigate('home', undefined, true)", async () => {
    await abrirPortao();
    expect(hospedeiro.textContent).toContain("PAINEL ABERTO");
    expect(h.limparCachesDeAdmin).not.toHaveBeenCalled();
    expect(h.esquecerCofreDeQuemSaiu).not.toHaveBeenCalled();

    h.rlsAdminAtual.mockResolvedValueOnce({ data: false, error: null });
    await voltarAAba();

    expect(h.limparCachesDeAdmin).toHaveBeenCalledTimes(1);
    expect(h.esquecerCofreDeQuemSaiu).toHaveBeenCalledExactlyOnceWith(true);
    expect(onNavigate).toHaveBeenCalledWith("home", undefined, true);
    expect(h.toastError).toHaveBeenCalledWith(
      "Acesso restrito a administradores.",
    );
    expect(hospedeiro.textContent).not.toContain("PAINEL ABERTO");
  });

  it("revogação no boot (is_admin=true, rls_admin_atual=false) limpa caches, esquece cofre de lojista e navega com bypass", async () => {
    h.rlsAdminAtual.mockResolvedValueOnce({ data: false, error: null });
    await abrirPortao();

    expect(h.limparCachesDeAdmin).toHaveBeenCalledTimes(1);
    expect(h.esquecerCofreDeQuemSaiu).toHaveBeenCalledExactlyOnceWith(true);
    expect(onNavigate).toHaveBeenCalledWith("home", undefined, true);
    expect(hospedeiro.textContent).not.toContain("PAINEL ABERTO");
  });

  it("negação inicial sem revogação (is_admin=false) limpa caches admin mas NÃO apaga catálogo público do cofre", async () => {
    h.isAdminResp = { data: false, error: null };
    await abrirPortao();

    expect(h.limparCachesDeAdmin).toHaveBeenCalledTimes(1);
    expect(h.esquecerCofreDeQuemSaiu).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith("home", undefined, true);
    expect(hospedeiro.textContent).not.toContain("PAINEL ABERTO");
  });

  it("controle: erro de rede na volta à aba mantém painel aberto e não limpa caches nem cofre", async () => {
    await abrirPortao();
    h.rlsAdminAtual.mockResolvedValueOnce({
      data: null,
      error: { message: "Failed to fetch" },
    });
    await voltarAAba();

    expect(h.limparCachesDeAdmin).not.toHaveBeenCalled();
    expect(h.esquecerCofreDeQuemSaiu).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).toContain("PAINEL ABERTO");
  });

  it("Voltar à loja na tela de falha chama onNavigate('home', undefined, true) sem limpar cofre nem acusar acesso restrito", async () => {
    h.isAdminResp = { data: null, error: { message: "network error" } };
    await abrirPortao();

    const voltar = [...hospedeiro.querySelectorAll("button")].find((b) =>
      /voltar à loja/i.test(b.textContent || ""),
    );
    expect(voltar).toBeDefined();

    await act(async () => {
      voltar?.click();
    });

    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("home", undefined, true);
    expect(h.esquecerCofreDeQuemSaiu).not.toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
