// @vitest-environment jsdom
//
// Trem 15 — Lote 1 (`AddressForm.tsx`):
//   Estende `camposEditadosAMaoRef` para incluir `city` e `state` (igual ao
//   `CheckoutView.tsx`): redigitar o MESMO CEP não sobrescreve cidade nem UF
//   editados manualmente (incluindo UF colada via `onPaste`), enquanto limpar
//   para vazio volta a aceitar o provedor e trocar para um CEP DIFERENTE limpa
//   o Set e preenche todos os campos novos.
import type { DadosDoFormularioDeEndereco } from "@/components/ui/custom/AddressForm";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { shippingCoverage: "national", originCep: "38500-000" },
    isLoaded: true,
  }),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ENDERECOS = new Map<string, Record<string, string>>([
  [
    "38500000",
    {
      logradouro: "Rua Tiradentes",
      bairro: "Centro",
      localidade: "Monte Carmelo",
      uf: "MG",
    },
  ],
  [
    "01310100",
    {
      logradouro: "Avenida Paulista",
      bairro: "Bela Vista",
      localidade: "São Paulo",
      uf: "SP",
    },
  ],
]);

function digitar(id: string, valor: string) {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function botao(texto: string): HTMLButtonElement {
  const b = [...document.querySelectorAll("button")].find(
    (x) => x.textContent?.trim() === texto,
  );
  if (!b) throw new Error(`botão "${texto}" não existe na tela`);
  return b as HTMLButtonElement;
}

const cartao = () =>
  document.querySelector('[data-testid="cartao-do-endereco"]')?.textContent ??
  null;

async function esvaziar() {
  await act(async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  });
}

describe("AddressForm — cidade e UF editadas à mão sobrevivem à re-busca do mesmo CEP", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;

  async function renderizar() {
    const { AddressForm } = await import("@/components/ui/custom/AddressForm");
    await act(async () => {
      raiz.render(
        <AddressForm
          onSubmit={vi.fn<(a: DadosDoFormularioDeEndereco) => Promise<void>>()}
          onCancel={vi.fn()}
        />,
      );
    });
  }

  async function digitarOCep(cep: string) {
    await act(async () => {
      digitar("cep", cep);
    });
    await esvaziar();
  }

  const buscasDoCep = (cep: string) =>
    fetchMock.mock.calls.filter(([url]) => String(url).includes(cep)).length;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    fetchMock = vi.fn((url: string) => {
      const cep = /(\d{8})/.exec(url)?.[1] ?? "";
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ENDERECOS.get(cep),
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function buscarEAbrirEdicao() {
    await renderizar();
    await digitarOCep("38500000");
    expect(cartao()).toContain("Monte Carmelo");
    expect(cartao()).toContain("MG");
    await act(async () => {
      botao("Editar").click();
    });
  }

  it("redigitar o mesmo CEP preserva city e state corrigidos à mão", async () => {
    await buscarEAbrirEdicao();
    await act(async () => {
      digitar("city", "Patos de Minas");
      digitar("state", "GO");
    });

    const antes = buscasDoCep("38500000");
    await digitarOCep("3850000");
    await digitarOCep("38500000");

    expect(buscasDoCep("38500000")).toBeGreaterThan(antes);
    expect(cartao()).toContain("Patos de Minas");
    expect(cartao()).toContain("GO");
    expect(cartao()).not.toContain("Monte Carmelo");
    expect(cartao()).not.toContain("– MG");
  });

  it("colar a UF via onPaste também marca state e sobrevive à re-busca do mesmo CEP", async () => {
    await buscarEAbrirEdicao();
    const campoUf = document.getElementById("state") as HTMLInputElement;
    campoUf.setSelectionRange(0, campoUf.value.length);

    await act(async () => {
      const eventoPaste = new Event("paste", {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(eventoPaste, "clipboardData", {
        value: { getData: () => " RJ " },
      });
      campoUf.dispatchEvent(eventoPaste);
    });
    expect(campoUf.value).toBe("RJ");

    await digitarOCep("3850000");
    await digitarOCep("38500000");

    expect(cartao()).toContain("RJ");
    expect(cartao()).not.toContain("– MG");
  });

  it("esvaziar city manualmente e redigitar o mesmo CEP volta a aceitar o valor do provedor", async () => {
    await buscarEAbrirEdicao();
    await act(async () => {
      digitar("city", "Patos de Minas");
      digitar("city", "   ");
    });

    await digitarOCep("3850000");
    await digitarOCep("38500000");

    expect(cartao()).toContain("Monte Carmelo");
  });

  it("trocar para CEP DIFERENTE limpa o Set e preenche city e state novos (e voltar ao antigo também preenche de novo)", async () => {
    await buscarEAbrirEdicao();
    await act(async () => {
      digitar("city", "Patos de Minas");
      digitar("state", "GO");
    });

    await digitarOCep("01310100");
    expect(cartao()).toContain("São Paulo");
    expect(cartao()).toContain("SP");
    expect(cartao()).not.toContain("Patos de Minas");
    expect(cartao()).not.toContain("GO");

    await digitarOCep("38500000");
    expect(cartao()).toContain("Monte Carmelo");
    expect(cartao()).toContain("MG");
  });
});
