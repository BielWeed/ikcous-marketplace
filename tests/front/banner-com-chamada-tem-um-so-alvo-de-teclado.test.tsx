// @vitest-environment jsdom
//
// DEFEITO: o slide com destino era role="button" com tabIndex=0 e, quando o
// banner tinha botão de chamada ("Ver campanha"), esse <button> ficava DENTRO
// do slide-botão, sem onClick próprio (funcionava porque o clique subia até o
// slide). Pelo teclado eram duas paradas de Tab para o mesmo destino, e o
// leitor de tela encontrava um botão dentro de outro botão.
//
// Correção: com botão de chamada, o slide vira role="group" (slide do
// carrossel), sem parada de Tab, e o botão de chamada navega sozinho. O toque
// no resto da imagem continua navegando. Sem botão de chamada, o slide segue
// sendo o botão, como antes.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Banner } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("embla-carousel-react", () => ({
  default: () => [
    vi.fn(),
    {
      scrollNext: vi.fn(),
      scrollTo: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
      selectedScrollSnap: () => 0,
    },
  ],
}));

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const BASE: Banner = {
  id: "b1",
  imageUrl: "https://example.com/banner.jpg",
  title: "Campanha",
  position: "home_top",
  active: true,
  order: 1,
  link: "/profile",
  templateType: "split_center",
};

describe("BannerCarousel: slide com botão de chamada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let abrir: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    globalThis.history.replaceState({}, "", "/");
    abrir = vi.spyOn(globalThis.history, "pushState");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    globalThis.history.replaceState({}, "", "/");
  });

  async function montar(banner: Banner) {
    const { BannerCarousel } = await import(
      "@/components/ui/custom/BannerCarousel"
    );
    act(() => {
      raiz.render(
        <BannerCarousel primeiraSemFade banners={[banner]} autoPlay={false} />,
      );
    });
  }

  /** Tudo que o Tab alcança dentro do carrossel. */
  const alvosDeTab = () =>
    [
      ...hospedeiro.querySelectorAll<HTMLElement>(
        'button, a[href], [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((el) => !el.hasAttribute("disabled"));

  it("com chamada: um único alvo de Tab, que é o botão e navega", async () => {
    await montar({ ...BASE, buttonText: "Ver campanha" });

    expect(hospedeiro.querySelector('[role="button"]')).toBeNull();
    const slide = hospedeiro.querySelector<HTMLElement>(
      '[aria-roledescription="slide"]',
    );
    expect(slide?.getAttribute("role")).toBe("group");
    expect(slide?.hasAttribute("tabindex")).toBe(false);

    const alvos = alvosDeTab();
    expect(alvos).toHaveLength(1);
    expect(alvos[0].tagName).toBe("BUTTON");
    expect(alvos[0].textContent).toBe("Ver campanha");

    act(() => alvos[0].click());
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/profile");
  });

  it("com chamada: nenhum role=button contém outro botão", async () => {
    await montar({ ...BASE, buttonText: "Ver campanha" });

    for (const botao of hospedeiro.querySelectorAll('[role="button"]')) {
      expect(botao.querySelector('button, [role="button"]')).toBeNull();
    }
  });

  it("com chamada: tocar no resto da imagem continua abrindo o destino", async () => {
    await montar({ ...BASE, buttonText: "Ver campanha" });

    act(() => hospedeiro.querySelector("img")?.click());
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/profile");
  });

  it("sem chamada: o slide continua sendo o botão que abre o destino", async () => {
    await montar(BASE);

    const slide = hospedeiro.querySelector<HTMLElement>('[role="button"]');
    expect(slide).not.toBeNull();
    expect(slide?.tabIndex).toBe(0);
    expect(alvosDeTab()).toEqual([slide]);

    const evento = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      slide?.dispatchEvent(evento);
    });
    expect(abrir).toHaveBeenCalledTimes(1);
  });
});
