// @vitest-environment jsdom
//
// O carrossel de banners da Home não tem mais o botão redondo de pausa/play:
// a faixa fica só com os pontinhos. A pausa continua, mas só pelo gesto —
// segurar o dedo em cima do banner (hover do mouse e foco de teclado já são
// cobertos em banner-legivel-e-que-para.test.tsx e
// carrossel-pausa-o-autoplay-enquanto-o-dedo-esta-nele.test.tsx).
//
// Este arquivo trava o que é novo:
//  - nenhum botão de pausar/retomar na faixa, com 2+ banners e autoplay ligado;
//  - nada é gravado na aba com a chave antiga `ikcous:pausa-dos-banners:*`;
//  - o dedo que começa em cima de um pontinho (e não no fundo do banner) também
//    segura o carrossel, e soltar o último dedo volta a girar.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BannerCarousel } from "@/components/ui/custom/BannerCarousel";
import type { Banner } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { emblaApi } = vi.hoisted(() => ({
  emblaApi: {
    scrollNext: vi.fn(),
    scrollTo: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    selectedScrollSnap: () => 0,
  },
}));

vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn(), emblaApi],
}));

class StubObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function criarBanner(id: string): Banner {
  return {
    id,
    imageUrl: `https://example.com/${id}.jpg`,
    title: `Banner ${id}`,
    position: "home_top",
    active: true,
    order: 1,
    overlayOpacity: 0,
  };
}

const INTERVALO = 2000;

describe("BannerCarousel: sem botão de pausa, a pausa é segurar", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    emblaApi.scrollNext.mockClear();
    sessionStorage.clear();
    vi.stubGlobal("IntersectionObserver", StubObserver);
    vi.stubGlobal("ResizeObserver", StubObserver);
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: false,
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    hospedeiro = document.createElement("div");
    document.body.append(hospedeiro);
    raiz = createRoot(hospedeiro);
    act(() => {
      raiz.render(
        <BannerCarousel
          banners={[criarBanner("a"), criarBanner("b")]}
          interval={INTERVALO}
        />,
      );
    });
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const pontinho = () =>
    hospedeiro.querySelector<HTMLButtonElement>(
      'button[aria-label="Ir para slide 2"]',
    )!;
  const passar = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  it("a faixa só tem os pontinhos: nenhum botão de pausar ou retomar", () => {
    const nomes = [...hospedeiro.querySelectorAll("button")].map(
      (botao) => botao.getAttribute("aria-label") ?? botao.textContent ?? "",
    );
    // Controle: os pontinhos existem (senão a prova abaixo seria vazia).
    expect(nomes).toEqual(["Ir para slide 1", "Ir para slide 2"]);
    expect(nomes.some((nome) => /pausar|retomar/i.test(nome))).toBe(false);
  });

  it("controle: sem ninguém tocando, o carrossel gira", () => {
    passar(INTERVALO * 2);
    expect(emblaApi.scrollNext).toHaveBeenCalledTimes(2);
  });

  it("não grava nada na aba com a chave antiga da pausa", () => {
    passar(INTERVALO);
    act(() => {
      pontinho().click();
    });
    const chaves = Array.from(
      { length: sessionStorage.length },
      (_, i) => sessionStorage.key(i) ?? "",
    );
    expect(
      chaves.filter((chave) => chave.includes("pausa-dos-banners")),
    ).toEqual([]);
  });

  it("o dedo que começa em cima de um pontinho segura o carrossel; soltar volta a girar", () => {
    act(() => {
      pontinho().dispatchEvent(
        new Event("touchstart", { bubbles: true, cancelable: true }),
      );
    });
    passar(INTERVALO * 3);
    expect(emblaApi.scrollNext).not.toHaveBeenCalled();

    act(() => {
      pontinho().dispatchEvent(new Event("touchend", { bubbles: true }));
    });
    passar(INTERVALO);
    expect(emblaApi.scrollNext).toHaveBeenCalledTimes(1);
  });

  it("o dedo que começa na foto do slide também segura o carrossel", () => {
    const slide = hospedeiro.querySelector<HTMLElement>(
      '[aria-roledescription="slide"], [role="button"]',
    )!;
    act(() => {
      slide.dispatchEvent(new Event("touchstart", { bubbles: true }));
    });
    passar(INTERVALO * 3);
    expect(emblaApi.scrollNext).not.toHaveBeenCalled();
  });
});
