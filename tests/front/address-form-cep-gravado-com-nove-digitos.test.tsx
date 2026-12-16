// @vitest-environment jsdom
//
// O formulário de endereço não regrava em silêncio um CEP que não tem 8
// números. Pela digitação não dá para chegar a 9 dígitos (o campo corta em 8),
// mas um endereço ANTIGO, gravado com 9 dígitos, reabre assim na edição: ao
// salvar, o formulário tem de pedir "os 8 números do CEP" em vez de aceitar.
// Dados 100% inventados.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockConfig = vi.hoisted(() => ({
  shippingCoverage: "local" as const,
  originCep: "38500-000",
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: mockConfig, isLoaded: true }),
}));

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MENSAGEM_DO_CEP = "Digite os 8 números do CEP.";

function enderecoSalvo(cep: string) {
  return {
    id: "end-inventado-1",
    user_id: "cliente-inventada",
    name: "Casa",
    recipient_name: "Maria Inventada",
    cep,
    street: "Rua Inventada",
    number: "10",
    complement: "",
    neighborhood: "Bairro Inventado",
    city: "Cidade Inventada",
    state: "MG",
    reference: "",
    is_default: false,
  };
}

describe("AddressForm: endereço salvo com CEP fora do padrão de 8 números", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  async function abrirEEnviar(cep: string) {
    const onSubmit = vi.fn();
    const { AddressForm } = await import("@/components/ui/custom/AddressForm");
    await act(async () => {
      raiz.render(
        <AddressForm
          onSubmit={onSubmit}
          onCancel={vi.fn()}
          initialData={enderecoSalvo(cep)}
        />,
      );
    });
    await act(async () => {
      for (let i = 0; i < 30; i++) await Promise.resolve();
    });
    const formulario = hospedeiro.querySelector("form");
    expect(formulario).not.toBeNull();
    await act(async () => {
      formulario?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    // A validação do react-hook-form é assíncrona: espera o desfecho aparecer.
    for (let i = 0; i < 40; i += 1) {
      if (
        onSubmit.mock.calls.length > 0 ||
        (hospedeiro.textContent ?? "").includes(MENSAGEM_DO_CEP)
      ) {
        break;
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    return onSubmit;
  }

  it("CEP de 9 números: pede os 8 números e não envia", async () => {
    const onSubmit = await abrirEEnviar("123456789");
    expect(hospedeiro.textContent).toContain(MENSAGEM_DO_CEP);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("controle: CEP de 8 números é aceito e segue para o envio", async () => {
    const onSubmit = await abrirEEnviar("38500000");
    expect(hospedeiro.textContent).not.toContain(MENSAGEM_DO_CEP);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
