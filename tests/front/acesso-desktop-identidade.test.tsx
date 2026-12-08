// @vitest-environment jsdom
import { ContextoDoAcessoDesktop } from "@/views/shared/ContextoDoAcessoDesktop";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/buildIdentity", () => ({
  buildIdentity: { localUrls: { header: "/identidade/logo-da-loja.png" } },
}));

describe("identidade visual do acesso desktop da loja", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: ReturnType<typeof createRoot>;
  const loja = "Casa Ipê";
  const logo = "/loja/logo-configurada.png";
  const imagem = () => hospedeiro.querySelector("img[data-acesso-logo]");
  const logoAtual = () => imagem()?.getAttribute("src");
  const falharImagem = () =>
    act(() => {
      imagem()!.dispatchEvent(new Event("error"));
    });
  const montar = (logoUrl?: string) =>
    act(() => {
      raiz.render(<ContextoDoAcessoDesktop nome={loja} logoUrl={logoUrl} />);
    });

  function simularDesktop(desktop: boolean) {
    vi.stubGlobal("matchMedia", () => ({ matches: desktop }));
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    simularDesktop(true);
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.unstubAllGlobals();
  });

  it("mostra a logo, uma chamada e a arte de entrega sem simular um pedido", () => {
    montar(logo);
    expect(logoAtual()).toBe(logo);
    expect(hospedeiro.textContent).toContain(loja);
    expect(hospedeiro.querySelector("[data-acesso-chamada]")?.textContent).toBe(
      "Do pedido à entrega.",
    );
    const arte = hospedeiro.querySelector("img[data-acesso-arte]");
    expect(arte?.getAttribute("aria-hidden")).toBe("true");
    expect(arte?.getAttribute("alt")).toBe("");
    expect(arte?.getAttribute("src")).toMatch(/\.svg(?:\?|$)/);
    expect(hospedeiro.querySelector("[data-acesso-ilustracao]")).toBeNull();
    expect(hospedeiro.querySelector("button, a, input")).toBeNull();
  });

  it("não monta a lateral decorativa no celular", () => {
    simularDesktop(false);
    montar(logo);
    expect(hospedeiro.querySelector("[data-acesso-contexto]")).toBeNull();
  });

  it("tenta a imagem da mesma loja e não deixa ícone quebrado se as duas falharem", () => {
    montar(logo);
    falharImagem();
    expect(logoAtual()).toBe("/identidade/logo-da-loja.png");
    falharImagem();
    expect(imagem()).toBeNull();
    expect(hospedeiro.textContent).toContain(loja);

    montar("/loja/logo-nova.png");
    expect(logoAtual()).toBe("/loja/logo-nova.png");
  });

  it("sem logo configurada começa pela imagem local da identidade", () => {
    montar();
    expect(logoAtual()).toBe("/identidade/logo-da-loja.png");
  });
});
