// @vitest-environment jsdom
//
// Bordas de DadosDaEmpresa:
// 1. Documento legado inválido no banco não bloqueia salvar razão social ou e-mail
//    quando o campo de documento não foi tocado; alterar o documento mantém validação estrita.
// 2. Guarda `isCurrent` em `updateConfig` e desmontagem no meio do save: não dispara
//    toast nem atualiza estado após desmontar.
// 3. Trava síncrona `salvandoRef`: duas chamadas síncronas a `editor.salvar()` ou dois
//    cliques no mesmo tick antes do re-render disparam `updateConfig` apenas UMA vez.
import type { EditorDeMinhaLoja } from "@/views/admin/AdminAboutStoreView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const updateConfig = vi.fn(
  async (
    _updates: Record<string, unknown>,
    _options?: { silentSuccess?: boolean; isCurrent?: () => boolean },
  ) => true,
);
const toastSuccess = vi.fn();
const toastError = vi.fn();
const { estado } = vi.hoisted(() => ({
  estado: {
    offline: false,
    isLoaded: true,
    config: {} as Record<string, unknown>,
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: estado.config,
    isLoaded: estado.isLoaded,
    updateConfig,
    refresh: vi.fn(),
    products: [],
  }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => estado.offline,
}));
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

describe("Minha loja › Dados da empresa — documento legado, desmontagem e trava síncrona", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let editor: EditorDeMinhaLoja | null;

  beforeEach(() => {
    vi.clearAllMocks();
    updateConfig.mockImplementation(async () => true);
    estado.offline = false;
    estado.isLoaded = true;
    estado.config = {};
    editor = null;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function abrir(registrar = true) {
    const { DadosDaEmpresa } = await import(
      "@/components/admin/minha-loja/DadosDaEmpresa"
    );
    await act(async () => {
      raiz.render(
        <DadosDaEmpresa
          onRegistrarSalvamento={
            registrar
              ? (e) => {
                  editor = e;
                }
              : undefined
          }
        />,
      );
    });
    await act(async () => {
      await esperar(10);
    });
  }

  const campo = (id: string) =>
    hospedeiro.querySelector(`#${id}`) as HTMLInputElement;
  const razao = () => campo("empresa-razao-social");
  const documento = () => campo("empresa-documento");
  const email = () => campo("empresa-email");
  const botaoSalvar = () =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("Salvar dados da empresa"),
    ) as HTMLButtonElement;

  async function digitar(el: HTMLInputElement, valor: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(el, valor);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  describe("documento legado inválido no banco", () => {
    it.each([
      ["CNPJ com DV inválido", "11222333000182", "11.222.333/0001-82"],
      ["CPF com DV inválido", "52998224720", "529.982.247-20"],
      ["documento curto legado", "12345", "123.45"],
    ] as const)(
      "editar só a razão social não bloqueia nem reenvia %s",
      async (_caso, docLegado, docFormatado) => {
        estado.config = {
          storeLegalName: "Loja antiga",
          storeLegalDocument: docLegado,
          storeSupportEmail: "oi@loja.com",
        };
        await abrir();
        await digitar(razao(), "Loja nova Ltda");
        let salvou = false;
        await act(async () => {
          salvou = (await editor?.salvar()) ?? false;
        });

        expect(salvou).toBe(true);
        expect(updateConfig).toHaveBeenCalledTimes(1);
        expect(updateConfig).toHaveBeenCalledWith(
          { storeLegalName: "Loja nova Ltda" },
          expect.objectContaining({
            silentSuccess: true,
            isCurrent: expect.any(Function),
          }),
        );
        expect(hospedeiro.querySelector("#empresa-documento-erro")).toBeNull();
        expect(documento().value).toBe(docFormatado);
        expect(toastSuccess).toHaveBeenCalledWith("Dados da empresa salvos");
      },
    );

    it("editar só o e-mail com documento legado inválido salva só o e-mail", async () => {
      estado.config = {
        storeLegalDocument: "11222333000182",
        storeSupportEmail: "antigo@loja.com",
      };
      await abrir();
      await digitar(email(), "novo@loja.com");
      let salvou = false;
      await act(async () => {
        salvou = (await editor?.salvar()) ?? false;
      });
      expect(salvou).toBe(true);
      expect(updateConfig).toHaveBeenCalledWith(
        { storeSupportEmail: "novo@loja.com" },
        expect.objectContaining({
          silentSuccess: true,
          isCurrent: expect.any(Function),
        }),
      );
    });

    it("alterar o documento legado para outro valor inválido CONTINUA bloqueado", async () => {
      estado.config = {
        storeLegalName: "Loja antiga",
        storeLegalDocument: "11222333000182",
      };
      await abrir();
      await digitar(documento(), "11.222.333/0001-83");
      let salvou = true;
      await act(async () => {
        salvou = (await editor?.salvar()) ?? true;
      });
      expect(salvou).toBe(false);
      expect(updateConfig).not.toHaveBeenCalled();
      expect(
        hospedeiro.querySelector("#empresa-documento-erro")?.textContent,
      ).toMatch(/não confere/);
      expect(document.activeElement).toBe(documento());
    });

    it("apagar documento legado inválido é permitido e envia storeLegalDocument: null", async () => {
      estado.config = { storeLegalDocument: "11222333000182" };
      await abrir();
      await digitar(documento(), "");
      let salvou = false;
      await act(async () => {
        salvou = (await editor?.salvar()) ?? false;
      });
      expect(salvou).toBe(true);
      expect(updateConfig).toHaveBeenCalledWith(
        { storeLegalDocument: null },
        expect.objectContaining({
          silentSuccess: true,
          isCurrent: expect.any(Function),
        }),
      );
    });
  });

  describe("guarda isCurrent e desmontagem em voo", () => {
    it("passa isCurrent que vira false ao desmontar e não dispara toast de sucesso após desmontar", async () => {
      let resolver: (v: boolean) => void = () => {};
      let isCurrentPassado: (() => boolean) | undefined;
      updateConfig.mockImplementation((_updates, options) => {
        isCurrentPassado = options?.isCurrent;
        return new Promise<boolean>((r) => {
          resolver = r;
        });
      });

      await abrir();
      await digitar(razao(), "Loja Nova");
      let promessa: Promise<boolean> | undefined;
      await act(async () => {
        promessa = editor?.salvar();
      });

      expect(typeof isCurrentPassado).toBe("function");
      expect(isCurrentPassado?.()).toBe(true);

      act(() => raiz.unmount());
      expect(isCurrentPassado?.()).toBe(false);

      let resultado = true;
      await act(async () => {
        resolver(true);
        resultado = (await promessa) ?? true;
      });
      expect(resultado).toBe(false);
      expect(toastSuccess).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
    });

    it("rejeição de updateConfig após desmontar não dispara toast de erro", async () => {
      let rejeitar: (e: Error) => void = () => {};
      updateConfig.mockImplementation(
        () =>
          new Promise<boolean>((_r, reject) => {
            rejeitar = reject;
          }),
      );

      await abrir();
      await digitar(razao(), "Loja Nova");
      let promessa: Promise<boolean> | undefined;
      await act(async () => {
        promessa = editor?.salvar();
      });

      act(() => raiz.unmount());

      let resultado = true;
      await act(async () => {
        rejeitar(new Error("falha tardia"));
        resultado = (await promessa) ?? true;
      });
      expect(resultado).toBe(false);
      expect(toastError).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
    });
  });

  describe("trava síncrona salvandoRef no mesmo tick", () => {
    it("duas chamadas síncronas a editor.salvar() no mesmo tick chamam updateConfig apenas uma vez", async () => {
      let resolver: (v: boolean) => void = () => {};
      updateConfig.mockImplementation(
        () =>
          new Promise<boolean>((r) => {
            resolver = r;
          }),
      );

      await abrir();
      await digitar(razao(), "Loja Duplo Tick");

      let p1: Promise<boolean> | undefined;
      let p2: Promise<boolean> | undefined;
      await act(async () => {
        // Ambas no MESMO tick síncrono, antes do state `salvando` re-renderizar.
        p1 = editor?.salvar();
        p2 = editor?.salvar();
      });

      expect(updateConfig).toHaveBeenCalledTimes(1);
      expect(await p2).toBe(false);

      await act(async () => {
        resolver(true);
        expect(await p1).toBe(true);
      });
      expect(toastSuccess).toHaveBeenCalledTimes(1);
    });

    it("dois cliques síncronos no botão próprio no mesmo tick chamam updateConfig apenas uma vez", async () => {
      let resolver: (v: boolean) => void = () => {};
      updateConfig.mockImplementation(
        () =>
          new Promise<boolean>((r) => {
            resolver = r;
          }),
      );

      await abrir(false);
      await digitar(razao(), "Loja Dois Cliques");
      const btn = botaoSalvar();
      await act(async () => {
        btn.click();
        btn.click();
      });
      expect(updateConfig).toHaveBeenCalledTimes(1);
      await act(async () => {
        resolver(true);
        await esperar(5);
      });
    });
  });
});
