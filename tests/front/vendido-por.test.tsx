// @vitest-environment jsdom
import { VendidoPor } from "@/components/customer/VendidoPor";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("VendidoPor", () => {
  it.each([
    [{ storeLegalName: "Loja Exemplo" }, "Loja Exemplo"],
    [{ storeLegalDocument: "11222333000181" }, "CNPJ 11.222.333/0001-81"],
    [{ storeLegalDocument: "52998224725" }, "CPF 529.982.247-25"],
  ])(
    "mostra a identidade preenchida sem separador sobrando",
    (config, quem) => {
      const host = document.createElement("div");
      const raiz = createRoot(host);
      try {
        const onNavigate = vi.fn();
        act(() =>
          raiz.render(<VendidoPor config={config} onNavigate={onNavigate} />),
        );
        expect(host.textContent).toBe(
          `Vendido por ${quem} · Informações da loja`,
        );
        const link = host.querySelector("a");
        expect(link?.getAttribute("href")).toBe("/about-store");
        expect(link?.classList.contains("min-h-11")).toBe(true);
        act(() => link?.click());
        expect(onNavigate).toHaveBeenCalledWith("about-store");
      } finally {
        act(() => raiz.unmount());
      }
    },
  );

  it("não renderiza nada sem nome ou documento, mesmo que haja e-mail", () => {
    const host = document.createElement("div");
    const raiz = createRoot(host);
    try {
      act(() =>
        raiz.render(
          <VendidoPor
            config={{
              storeLegalName: " ",
              storeSupportEmail: "contato@example.com",
            }}
          />,
        ),
      );
      expect(host.firstChild).toBeNull();
    } finally {
      act(() => raiz.unmount());
    }
  });
});
