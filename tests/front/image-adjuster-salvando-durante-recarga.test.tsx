// @vitest-environment jsdom
//
// Ao tocar "Salvar Ajuste", `ImageAdjuster.handleCrop` recarrega a foto (prazo
// de até 15 s) antes de chamar `onConfirm`. Antes, só o ref `cropEmAndamento`
// ligava (sem redesenhar), então o botão continuava mostrando "Salvar Ajuste"
// e ativo durante toda a espera. Agora o estado `salvandoRecorte` espelha o
// ref: o botão mostra "Salvando..." desabilitado enquanto a recarga está
// pendente e volta ao normal no `finally` (após erro ou conclusão), sem
// alterar a trava de toque duplo nem o cancelamento.
import { ImageAdjuster } from "@/components/ui/custom/ImageAdjuster";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FOTO = "https://example.com/produto.jpg";

let raiz: Root;
let hospedeiro: HTMLDivElement;
let imagensCriadas: ImagemControlada[];

class ImagemControlada {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  crossOrigin = "";
  src = "";
  constructor() {
    imagensCriadas.push(this);
  }
}

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function instalarCanvas() {
  const contexto = {
    fillStyle: "",
    filter: "none",
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fillRect() {},
    drawImage() {},
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => contexto as never,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
    (cb: BlobCallback, tipo?: string) => {
      cb(new Blob(["x"], { type: tipo ?? "image/jpeg" }));
    },
  );
}

const botao = (nome: string) =>
  [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === nome,
  );

const botaoSalvar = () =>
  document.body.querySelector<HTMLButtonElement>(
    'button[data-slot="ajuste-salvar"]',
  );

async function abrir(
  onConfirm: (b: Blob) => Promise<void>,
  onClose: () => void = () => {},
) {
  await act(async () => {
    raiz.render(
      <ImageAdjuster
        isOpen
        onClose={onClose}
        onConfirm={onConfirm}
        imageUrl={FOTO}
      />,
    );
  });
  await act(async () => {
    document.body
      .querySelector<HTMLImageElement>('img[alt="Ajuste"]')
      ?.dispatchEvent(new Event("load"));
  });
}

async function esvaziarMicrotarefas() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  imagensCriadas = [];
  vi.stubGlobal("ResizeObserver", ObserverStub);
  vi.stubGlobal("Image", ImagemControlada);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(toast.error).mockClear();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
  instalarCanvas();
});

afterEach(() => {
  vi.useRealTimers();
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ImageAdjuster — botão mostra Salvando... durante recarga da foto", () => {
  it("durante o recarregamento pendente o botão mostra Salvando... e fica desabilitado; após erro volta ao normal", async () => {
    const onConfirm = vi.fn(async () => {});
    await abrir(onConfirm);

    expect(botaoSalvar()!.disabled).toBe(false);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvar Ajuste");

    await act(async () => {
      botaoSalvar()!.click();
    });

    expect(imagensCriadas).toHaveLength(1);
    expect(botaoSalvar()!.disabled).toBe(true);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvando...");
    expect(botao("Cancelar")!.disabled).toBe(false);
    expect(onConfirm).not.toHaveBeenCalled();

    // Erro no recarregamento: avisa e libera o botão de volta a "Salvar Ajuste".
    await act(async () => {
      imagensCriadas[0].onerror?.();
      await esvaziarMicrotarefas();
    });

    expect(toast.error).toHaveBeenCalledWith(
      "Erro ao recortar a imagem. Tente novamente.",
    );
    expect(onConfirm).not.toHaveBeenCalled();
    expect(botaoSalvar()!.disabled).toBe(false);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvar Ajuste");

    // Tentativa seguinte funciona e volta ao estado normal ao concluir.
    await act(async () => {
      botaoSalvar()!.click();
    });
    expect(imagensCriadas).toHaveLength(2);
    expect(botaoSalvar()!.disabled).toBe(true);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvando...");

    await act(async () => {
      imagensCriadas[1].onload?.();
      await esvaziarMicrotarefas();
    });

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(botaoSalvar()!.disabled).toBe(false);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvar Ajuste");
  });

  it("ao estourar o prazo de 15 s da recarga, o botão volta a Salvar Ajuste e fica ativo", async () => {
    const onConfirm = vi.fn(async () => {});
    await abrir(onConfirm);
    vi.useFakeTimers();

    await act(async () => {
      botaoSalvar()!.click();
      await vi.advanceTimersByTimeAsync(1_000);
    });

    expect(botaoSalvar()!.disabled).toBe(true);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvando...");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_000);
    });

    expect(toast.error).toHaveBeenCalledWith(
      "Não deu para carregar a foto agora. Tente salvar de novo.",
    );
    expect(onConfirm).not.toHaveBeenCalled();
    expect(botaoSalvar()!.disabled).toBe(false);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvar Ajuste");
  });

  it("Cancelar continua ativo durante o recarregamento e descarta o resultado tardio", async () => {
    const onConfirm = vi.fn(async () => {});
    const onClose = vi.fn();
    await abrir(onConfirm, onClose);

    await act(async () => {
      botaoSalvar()!.click();
    });

    expect(botaoSalvar()!.disabled).toBe(true);
    expect(botaoSalvar()!.textContent?.trim()).toBe("Salvando...");
    expect(botao("Cancelar")!.disabled).toBe(false);

    await act(async () => {
      botao("Cancelar")!.click();
      imagensCriadas[0].onload?.();
      await esvaziarMicrotarefas();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
