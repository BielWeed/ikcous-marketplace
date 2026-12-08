// @vitest-environment jsdom
//
// A prévia de WhatsApp da "Mensagem de compartilhamento" é vista por TODA
// lojista: o avatar leva as iniciais do nome da loja DELA (nunca as de outra
// marca) e, sem nome, o ponto neutro de `iniciaisDaLoja`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const loja = vi.hoisted(() => ({
  config: {} as { storeName?: string },
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ products: [], config: loja.config }),
}));

import { MensagemDeCompartilhar } from "@/components/admin/minha-loja/MensagemDeCompartilhar";

describe("MensagemDeCompartilhar — avatar da prévia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    loja.config = {};
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function textoDoAvatar() {
    await act(async () => {
      raiz.render(
        <MensagemDeCompartilhar
          texto="Olá"
          carga={{ texto: "Olá", id: 1 }}
          onMudar={() => {}}
        />,
      );
    });
    // O primeiro redondo dentro da janela da conversa é o avatar do cabeçalho.
    return hospedeiro
      .querySelector("[data-tema-fixo] .rounded-full")
      ?.textContent?.trim();
  }

  it("mostra as iniciais do nome da loja configurada", async () => {
    loja.config = { storeName: "Brisa Modas" };
    expect(await textoDoAvatar()).toBe("BM");
  });

  it("nome de uma palavra só: as duas primeiras letras", async () => {
    loja.config = { storeName: "Savy" };
    expect(await textoDoAvatar()).toBe("SA");
  });

  it.each([undefined, "", "   "])(
    "sem nome (%j): um ponto neutro, nunca a marca de outra loja",
    async (storeName) => {
      loja.config = { storeName };
      expect(await textoDoAvatar()).toBe("•");
    },
  );
});
