// @vitest-environment jsdom
//
// Regressão do AvisoWhatsappGoogle:
// O cartão fixo (z-[125]) não pode aparecer por cima da tela de manutenção
// (MaintenanceView). Quando `modoManutencao()` está ligado, o aviso fica
// inelegível (não renderiza e não instala observador em window.history);
// fora de manutenção, continua aparecendo normalmente.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({ manutencao: false }));

vi.mock("@/config/configuracaoDaLoja", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/configuracaoDaLoja")>()),
  modoManutencao: () => estado.manutencao,
}));

// @ts-expect-error flag interna do React usada pela suíte.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarLocalStorageFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

describe("AvisoWhatsappGoogle — não aparece por cima da tela de manutenção", () => {
  let root: Root;
  let host: HTMLDivElement;
  const updateProfile = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    estado.manutencao = false;
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    updateProfile.mockReset();
    document.body.removeAttribute("data-scroll-locked");
    history.replaceState(null, "", "/");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.removeAttribute("data-scroll-locked");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const user = { id: "conta-google", identities: [{ provider: "google" }] };
  const profile = { id: "conta-google", role: "customer", whatsapp: null };

  async function montar(rota = "/") {
    history.replaceState(null, "", rota);
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );

    await act(async () => {
      root.render(
        <AvisoWhatsappGoogle
          key={user.id}
          user={user}
          profile={profile}
          habilitado
          updateProfile={updateProfile}
        />,
      );
    });
  }

  it.each(["/", "/profile"])(
    "em manutenção não aparece na rota %s e não instala observador de rota",
    async (rota) => {
      estado.manutencao = true;
      await montar(rota);

      expect(host.querySelector("section")).toBeNull();
      expect(host.textContent).toBe("");
      expect(Object.prototype.hasOwnProperty.call(history, "pushState")).toBe(
        false,
      );
      expect(
        Object.prototype.hasOwnProperty.call(history, "replaceState"),
      ).toBe(false);
    },
  );

  it.each(["/", "/profile"])(
    "fora de manutenção continua aparecendo normalmente na rota %s",
    async (rota) => {
      estado.manutencao = false;
      await montar(rota);

      expect(host.querySelector("section")).not.toBeNull();
      expect(host.textContent).toContain(
        "Seu WhatsApp, para a loja avisar do pedido",
      );
    },
  );
});
