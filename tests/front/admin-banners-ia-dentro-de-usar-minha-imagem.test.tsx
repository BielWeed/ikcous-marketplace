// @vitest-environment jsdom
// Pedido do dono (29/11): "Criar com IA" não é um terceiro caminho, é um jeito
// de CONSEGUIR a imagem que depois sobe em "Usar minha imagem". A tela de
// escolha tem só dois cartões, e a IA mora dentro do cartão de imagem.
import { EscolherCriacaoDoBanner } from "@/components/admin/banners/EscolherCriacaoDoBanner";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A prévia do modelo usa LazyImage, que observa a rolagem; o jsdom não tem.
class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// @ts-expect-error flag de testes do React.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("Banners · escolher como criar: IA dentro de Usar minha imagem", () => {
  let raiz: Root;
  let tela: HTMLDivElement;
  const aoEscolher = vi.fn();

  beforeEach(() => {
    aoEscolher.mockReset();
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    tela = document.createElement("div");
    document.body.appendChild(tela);
    raiz = createRoot(tela);
    act(() => raiz.render(<EscolherCriacaoDoBanner aoEscolher={aoEscolher} />));
  });
  afterEach(() => {
    act(() => raiz.unmount());
    tela.remove();
    vi.unstubAllGlobals();
  });

  function botoes() {
    return Array.from(tela.querySelectorAll("button"));
  }
  function botaoQueContem(trecho: string) {
    const achado = botoes().find((b) => b.textContent?.includes(trecho));
    expect(achado, trecho).toBeTruthy();
    return achado as HTMLButtonElement;
  }

  it("mostra só dois cartões: Modelo pronto e Usar minha imagem", () => {
    const cartoes = tela.querySelectorAll("article");
    expect(cartoes).toHaveLength(2);
    expect(cartoes[0]?.textContent).toContain("Modelo pronto");
    expect(cartoes[1]?.textContent).toContain("Usar minha imagem");
    // O cartão próprio da IA (com o texto "Eu explico como") saiu.
    expect(tela.textContent).not.toContain("Eu explico como");
  });

  it("a entrada da IA fica DENTRO do cartão de Usar minha imagem", () => {
    const cartaoDaImagem =
      botaoQueContem("Usar minha imagem").closest("article");
    expect(cartaoDaImagem).not.toBeNull();
    const ia = botaoQueContem("Criar com IA");
    expect(cartaoDaImagem?.contains(ia)).toBe(true);
    expect(cartaoDaImagem?.textContent).toContain("Não tem a imagem?");
    expect(ia.textContent).toContain("ChatGPT ou Gemini");
  });

  it("cada botão leva ao seu caminho", () => {
    act(() => botaoQueContem("Modelo pronto").click());
    act(() => botaoQueContem("Usar minha imagem").click());
    act(() => botaoQueContem("Criar com IA").click());
    expect(aoEscolher.mock.calls).toEqual([["modelos"], ["editor"], ["ia"]]);
  });

  it("a entrada da IA é secundária: não é um botão cheio igual aos outros", () => {
    const ia = botaoQueContem("Criar com IA");
    const usar = botaoQueContem("Usar minha imagem");
    // Os dois caminhos principais ocupam a largura toda; a IA é um link.
    expect(usar.className).toContain("w-full");
    expect(ia.className).not.toContain("w-full");
    // Alvo de toque continua confortável no celular.
    expect(ia.className).toContain("min-h-11");
  });
});
