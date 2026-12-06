// @vitest-environment jsdom
//
// Dois defeitos de acessibilidade no ajuste de imagem do painel:
//  1. O controle deslizante do zoom não tinha nome acessível: "Zoom da Imagem"
//     era um <span> solto, então o leitor de tela anunciava só o valor.
//  2. O interruptor "Simular textos do banner" usava `focus:outline-none` sem
//     substituto, então o foco por teclado ficava invisível.
import { ImageAdjuster } from "@/components/ui/custom/ImageAdjuster";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let redimensionar: (width: number, height: number) => void;

class ObserverStub {
  private callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(elemento: Element) {
    if (elemento.getAttribute("data-slot") !== "ajuste-quadro") return;
    redimensionar = (width, height) =>
      this.callback(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        this,
      );
  }

  unobserve() {}
  disconnect() {}
}

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ObserverStub);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

function montar(banner = true) {
  act(() => {
    raiz.render(
      <ImageAdjuster
        isOpen
        onClose={() => {}}
        onConfirm={async () => {}}
        imageUrl="https://example.com/foto.jpg"
        allowedPresets={banner ? ["2:1"] : undefined}
        defaultPreset={banner ? "2:1" : undefined}
        bannerPreview={banner ? { title: "Título" } : undefined}
      />,
    );
  });
}

function botao(nome: string) {
  return [...document.body.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === nome,
  );
}

describe("ImageAdjuster — editor de foto do produto", () => {
  it("preserva o zoom e o mesmo ponto da foto ao redimensionar o quadro", () => {
    montar(false);
    const quadro = document.querySelector('[data-slot="ajuste-quadro"]')!;
    const foto = quadro.querySelector("img")!;
    const zoom = document.querySelector<HTMLInputElement>("#zoom-slider")!;
    Object.defineProperties(foto, {
      naturalWidth: { value: 800 },
      naturalHeight: { value: 1000 },
    });
    act(() => {
      redimensionar(400, 500);
      foto.dispatchEvent(new Event("load"));
    });
    act(() => botao("Aumentar zoom")?.click());
    const valor = zoom.value;
    expect(Number(valor)).toBeGreaterThan(1);
    const mover = (type: string, clientX: number, clientY: number) =>
      act(() =>
        quadro.dispatchEvent(
          new MouseEvent(type, { bubbles: true, clientX, clientY }),
        ),
      );
    mover("mousedown", 200, 250);
    mover("mousemove", 240, 275);
    mover("mouseup", 240, 275);
    expect(foto.style.transform).toContain("translate(-160px, -225px)");

    act(() => redimensionar(240, 300));
    expect(zoom.value).toBe(valor);
    expect(foto.style.transform).toContain("translate(-256px, -335px)");

    act(() => botao("Detalhe (1:1)")?.click());
    act(() => redimensionar(240, 240));
    expect(zoom.value).toBe("1");
    expect(foto.style.transform).toContain("translate(-280px, -380px)");
  });

  it("Enquadrar e Filtros conservam a mesma prévia montada", () => {
    montar(false);
    const previa = document.body.querySelector(
      'section[aria-label="Prévia do recorte"]',
    );
    const img = previa?.querySelector("img");
    expect(img).toBeTruthy();
    expect(botao("Enquadrar")?.getAttribute("aria-pressed")).toBe("true");
    act(() => botao("Filtros")?.click());
    expect(botao("Filtros")?.getAttribute("aria-pressed")).toBe("true");
    expect(botao("Enquadrar")?.getAttribute("aria-pressed")).toBe("false");
    expect(previa?.querySelector("img")).toBe(img);
    expect(
      document.querySelector('input[aria-label="Zoom da imagem"]'),
    ).toBeNull();
    expect(document.querySelector('input[name="brightness"]')).not.toBeNull();
  });

  it("anuncia a proporção e a guia selecionadas ao trocar o enquadramento", () => {
    montar(false);
    expect(botao("Vitrine (4:5)")?.getAttribute("aria-pressed")).toBe("true");
    act(() => botao("Detalhe (1:1)")?.click());
    expect(botao("Detalhe (1:1)")?.getAttribute("aria-pressed")).toBe("true");
    expect(botao("Vitrine (4:5)")?.getAttribute("aria-pressed")).toBe("false");
    expect(botao("Terços")?.getAttribute("aria-pressed")).toBe("true");
    act(() => botao("Sem grade")?.click());
    expect(botao("Sem grade")?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("ImageAdjuster — acessibilidade do zoom e do interruptor", () => {
  it("reserva o gesto à foto sem bloquear a rolagem fora dela", () => {
    montar();
    const recorte = document.body.querySelector(
      '[role="application"][aria-label="Ajustador de imagem: clique e arraste para posicionar"]',
    );
    expect(recorte).not.toBeNull();
    expect(recorte?.classList.contains("touch-none")).toBe(true);
    const rolavel = recorte?.closest(".overflow-y-auto");
    expect(rolavel).not.toBeNull();
    expect(rolavel?.classList.contains("touch-none")).toBe(false);
  });

  it.each(["Voltar", "Diminuir zoom", "Aumentar zoom"])(
    "o botão %s garante uma área de toque de pelo menos 44 por 44",
    (nome) => {
      montar();
      const botao = Array.from(document.body.querySelectorAll("button")).find(
        (elemento) =>
          (elemento.getAttribute("aria-label") ??
            elemento.textContent?.trim()) === nome,
      );
      expect(botao).toBeDefined();
      expect(botao?.classList.contains("min-h-11")).toBe(true);
      expect(botao?.classList.contains("min-w-11")).toBe(true);
    },
  );

  it("o controle deslizante do zoom é achado pelo nome 'zoom'", () => {
    montar();
    const slider = document.body.querySelector<HTMLInputElement>(
      'input[type="range"]#zoom-slider',
    );
    expect(slider).not.toBeNull();
    const nome =
      slider?.getAttribute("aria-label") ??
      slider?.getAttribute("aria-labelledby");
    expect(nome, "o slider precisa de nome acessível").toBeTruthy();
    expect(nome).toMatch(/zoom/i);
  });

  it("a simulação fica junto da prévia do banner também na aba Filtros", () => {
    montar();
    const previa = document.querySelector(
      'section[aria-label="Prévia do banner"]',
    );
    const simulacao = previa?.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="Simular textos do banner"]',
    );
    expect(simulacao?.getAttribute("aria-checked")).toBe("true");
    act(() => botao("Filtros")?.click());
    expect(simulacao?.isConnected).toBe(true);
    act(() => simulacao?.click());
    expect(simulacao?.getAttribute("aria-checked")).toBe("false");
  });

  it("o interruptor 'Simular textos do banner' mostra o foco por teclado", () => {
    montar();
    const chave = document.body.querySelector<HTMLButtonElement>(
      'button[role="switch"][aria-label="Simular textos do banner"]',
    );
    expect(chave).not.toBeNull();
    const classes = chave?.className ?? "";
    expect(classes).toMatch(/focus-visible:ring-2/);
    expect(classes).not.toMatch(/(^|\s)focus:outline-none/);
  });
});
