// @vitest-environment jsdom
//
// Defeito 3 (`FolhaDeNovaCategoria`): tocar em "Criar categoria" antes dos
// 150ms do LocalBufferedInput (sem blur no iPhone) lia o estado atrasado tanto
// no clique quanto no `aria-disabled`. O botão precisa usar o valor vivo
// (`nomeAoVivoRef` / `nomeAoVivoPreenchido`).
import { FolhaDeNovaCategoria } from "@/components/admin/products/FolhaDeNovaCategoria";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const h = vi.hoisted(() => ({
  adicionar: vi.fn(),
  criada: vi.fn(),
  fechar: vi.fn(),
  erro: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(() => "criando"),
    dismiss: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    error: h.erro,
  },
}));

describe("FolhaDeNovaCategoria — clique em Criar categoria antes do atraso do campo", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    h.adicionar.mockResolvedValue({ id: "cat-nova" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => [] }),
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    await act(async () => {
      raiz.render(
        <FolhaDeNovaCategoria
          categoriasDaLoja={[]}
          adicionar={h.adicionar}
          atualizarIcone={vi.fn()}
          aoCriada={h.criada}
          aoFechar={h.fechar}
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const campo = () => document.getElementById("cat-name") as HTMLInputElement;
  const botaoCriar = () => {
    const encontrado = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((b) => b.textContent?.trim() === "Criar categoria");
    if (!encontrado) throw new Error("Botão Criar categoria ausente");
    return encontrado;
  };

  async function digitarSemBlur(valor: string) {
    await act(async () => {
      campo().focus();
      Object.getOwnPropertyDescriptor(
        globalThis.HTMLInputElement.prototype,
        "value",
      )?.set?.call(campo(), valor);
      campo().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("habilita imediatamente e cria com o texto vivo sem blur e antes dos 150ms", async () => {
    expect(botaoCriar().getAttribute("aria-disabled")).toBe("true");

    await digitarSemBlur("  Calçados  ");
    expect(document.activeElement).toBe(campo());
    expect(botaoCriar().getAttribute("aria-disabled")).toBe("false");

    await act(async () => {
      botaoCriar().click();
    });

    expect(h.adicionar).toHaveBeenCalledExactlyOnceWith(
      { name: "Calçados", description: "", isActive: true },
      true,
    );
    expect(h.criada).toHaveBeenCalledExactlyOnceWith("Calçados");
    expect(h.fechar).toHaveBeenCalledTimes(1);
  });

  it("apagar o nome sem blur já marca aria-disabled e clicar antes dos 150ms não cria com o nome antigo", async () => {
    await digitarSemBlur("Calçados");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(botaoCriar().getAttribute("aria-disabled")).toBe("false");

    await digitarSemBlur("   ");
    expect(botaoCriar().getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      botaoCriar().click();
    });

    expect(h.adicionar).not.toHaveBeenCalled();
    expect(h.erro).not.toHaveBeenCalled();
  });
});
