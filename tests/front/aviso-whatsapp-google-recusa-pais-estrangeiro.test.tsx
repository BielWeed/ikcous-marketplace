// @vitest-environment jsdom
import { MENSAGEM_TELEFONE_ESTRANGEIRO } from "@/lib/telefone-br";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function digitar(el: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AvisoWhatsappGoogle — recusa WhatsApp de outro país na entrada", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(async () => {
    vi.resetModules();
    localStorage.clear();
    history.replaceState(null, "", "/profile");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const { AvisoWhatsappGoogle } = await import(
      "@/views/shared/AvisoWhatsappGoogle"
    );
    await act(async () => {
      root.render(
        <AvisoWhatsappGoogle
          key="conta-a"
          user={{ id: "conta-a", identities: [{ provider: "google" }] }}
          profile={{ id: "conta-a", role: "customer", whatsapp: null }}
          habilitado
          updateProfile={vi.fn().mockResolvedValue(true)}
        />,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const campo = () =>
    document.getElementById("google-whatsapp") as HTMLInputElement;

  it("recusa +51 987 654 321 sem virar (51) 98765-4321 e limpa ao colar +55", async () => {
    await act(async () => digitar(campo(), "+51 987 654 321"));

    expect(campo().value).toBe("");
    expect(campo().value).not.toBe("(51) 98765-4321");
    expect(campo().getAttribute("aria-invalid")).toBe("true");
    expect(campo().getAttribute("aria-describedby")).toBe(
      "google-whatsapp-erro",
    );
    expect(document.getElementById("google-whatsapp-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar(campo(), "+55 34 99999-1234"));

    expect(campo().value).toBe("(34) 99999-1234");
    expect(campo().getAttribute("aria-invalid")).toBe("false");
    expect(document.getElementById("google-whatsapp-erro")).toBeNull();
  });

  it("preserva o número já preenchido ao colar outro país e aceita +55 (011)", async () => {
    await act(async () => digitar(campo(), "+55 34 99999-1234"));
    expect(campo().value).toBe("(34) 99999-1234");

    await act(async () => digitar(campo(), "+51 987 654 321"));

    expect(campo().value).toBe("(34) 99999-1234");
    expect(document.getElementById("google-whatsapp-erro")?.textContent).toBe(
      MENSAGEM_TELEFONE_ESTRANGEIRO,
    );

    await act(async () => digitar(campo(), "+55 (011) 99999-8888"));

    expect(campo().value).toBe("(11) 99999-8888");
    expect(document.getElementById("google-whatsapp-erro")).toBeNull();
  });
});
