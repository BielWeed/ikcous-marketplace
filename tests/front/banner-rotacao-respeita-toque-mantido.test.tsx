// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Banner } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// de home-nao-pula-contrato.test.tsx.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// O embla real não roda em jsdom (mede layout de verdade). Nenhum teste do
// repo mockava isto antes — a forma abaixo é a mínima que o BannerCarousel
// precisa: um ref qualquer e uma API com os métodos que o componente chama.
const { emblaApi } = vi.hoisted(() => ({
  emblaApi: {
    scrollNext: vi.fn(),
    scrollTo: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    selectedScrollSnap: vi.fn(() => 0),
  },
}));

vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn(), emblaApi],
}));

class IntersectionObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** Stub de matchMedia POR QUERY: só `prefers-reduced-motion` responde de
 * acordo com `reduzMovimento`; qualquer outra query devolve `false` — um
 * `matches: true` para tudo esconderia a mutação M4 (ver relatório). */
function matchMediaStub(reduzMovimento: boolean) {
  return (consulta: string) => ({
    matches: reduzMovimento && consulta.includes("prefers-reduced-motion"),
    media: consulta,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
  });
}

function criarBanner(overrides: Partial<Banner> & { id: string }): Banner {
  return {
    imageUrl: "https://example.com/banner.jpg",
    title: "Título do banner",
    position: "home_top",
    active: true,
    order: 1,
    overlayOpacity: 0,
    ...overrides,
  };
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.stubGlobal("matchMedia", matchMediaStub(false));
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
  emblaApi.selectedScrollSnap.mockReturnValue(0);
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("pausa a rotação durante um toque mantido e retoma ao soltar", async () => {
  vi.useFakeTimers();
  const intervalo = 2_000;
  const { BannerCarousel } = await import(
    "@/components/ui/custom/BannerCarousel"
  );
  act(() => {
    raiz.render(
      <BannerCarousel
        banners={[criarBanner({ id: "a" }), criarBanner({ id: "b" })]}
        autoPlay
        interval={intervalo}
      />,
    );
  });
  const regiao = hospedeiro.querySelector('[role="region"]')!;
  const passar = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  const tocar = (tipo: string) =>
    act(() => {
      regiao.dispatchEvent(new Event(tipo, { bubbles: true }));
    });

  passar(intervalo);
  expect(emblaApi.scrollNext).toHaveBeenCalledTimes(1);

  // Começa com o relógio da rotação já andando; não move mouse nem foco.
  passar(intervalo - 1);
  tocar("touchstart");
  passar(intervalo * 2);
  expect(emblaApi.scrollNext).toHaveBeenCalledTimes(1);

  tocar("touchend");
  passar(intervalo);
  expect(emblaApi.scrollNext).toHaveBeenCalledTimes(2);
});
