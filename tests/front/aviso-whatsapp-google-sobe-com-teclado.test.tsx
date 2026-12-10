// @vitest-environment jsdom
//
// Regressão: AvisoWhatsappGoogle ficava atrás do teclado virtual ao focar o
// campo de WhatsApp no celular. Usando `useAlturaDoTeclado`, o cartão sobe
// acima do teclado e limita a altura à área visível; com o teclado fechado,
// preserva o posicionamento original (`bottom-[var(--customer-pb,80px)]`).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let estadoDoTeclado = { altura: 0, alturaVisivel: 0 };
vi.mock("@/hooks/useAlturaDoTeclado", () => ({
  useAlturaDoTeclado: () => estadoDoTeclado,
}));

// @ts-expect-error flag interna do React usada pela suíte.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AvisoWhatsappGoogle — sobe acima do teclado no celular", () => {
  let raiz: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    estadoDoTeclado = { altura: 0, alturaVisivel: 0 };
    localStorage.clear();
    history.replaceState(null, "", "/");
    host = document.createElement("div");
    document.body.append(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    host.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  async function montar() {
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );
    await act(async () => {
      raiz.render(
        <AvisoWhatsappGoogle
          user={{
            id: "conta-google-teclado",
            identities: [{ provider: "google" }],
          }}
          profile={{
            id: "conta-google-teclado",
            role: "customer",
            whatsapp: null,
          }}
          habilitado
          updateProfile={vi.fn().mockResolvedValue(true)}
        />,
      );
    });
  }

  it("com o teclado fechado mantém a posição original sem estilos inline", async () => {
    await montar();
    const cartao = host.querySelector("section");
    expect(cartao).not.toBeNull();
    expect(cartao?.className).toContain("bottom-[var(--customer-pb,80px)]");
    expect(cartao?.className).toContain("z-[125]");
    expect(cartao?.style.bottom).toBe("");
    expect(cartao?.style.maxHeight).toBe("");
  });

  it("com o teclado aberto sobe acima dele e limita a altura à área visível", async () => {
    estadoDoTeclado = { altura: 300, alturaVisivel: 500 };
    await montar();

    const cartao = host.querySelector("section");
    expect(cartao).not.toBeNull();
    expect(cartao?.style.bottom).toBe("calc(300px + 1rem)");
    expect(cartao?.style.maxHeight).toBe("calc(500px - 2rem)");
    expect(cartao?.style.overflowY).toBe("auto");

    // Fechar o teclado devolve o posicionamento original.
    estadoDoTeclado = { altura: 0, alturaVisivel: 0 };
    await montar();
    expect(cartao?.style.bottom).toBe("");
    expect(cartao?.style.maxHeight).toBe("");
  });
});
