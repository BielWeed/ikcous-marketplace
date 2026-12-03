// @vitest-environment jsdom
//
// `lazyWithPreload` (src/utils/lazyWithPreload.ts): se `factory()` rejeitar
// durante `.preload()` ou no carregamento inicial, `factoryPromise` não pode
// ficar preso com a Promise rejeitada para sempre; uma nova tentativa
// (`preload()` ou montagem lazy) precisa chamar `factory()` novamente.
import React, { Suspense, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lazyWithPreload } from "@/utils/lazyWithPreload";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("lazyWithPreload — retenta após falha", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
  });

  it("após falha em preload(), a chamada seguinte a preload() invoca factory() novamente e resolve", async () => {
    const erroOriginal = new Error("falha de rede no chunk");
    const Componente = () => React.createElement("div", null, "Tela carregada");
    const factory = vi
      .fn<() => Promise<{ default: typeof Componente }>>()
      .mockRejectedValueOnce(erroOriginal)
      .mockResolvedValueOnce({ default: Componente });

    const LazyTela = lazyWithPreload(factory);

    await expect(LazyTela.preload()).rejects.toBe(erroOriginal);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(LazyTela.getLoaded()).toBeNull();

    const carregado = await LazyTela.preload();
    expect(carregado).toBe(Componente);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(LazyTela.getLoaded()).toBe(Componente);

    // Já carregado: chamada seguinte usa o cache e não chama factory() de novo.
    await expect(LazyTela.preload()).resolves.toBe(Componente);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("após falha em preload(), montar o componente lazy invoca factory() novamente e renderiza", async () => {
    const erroOriginal = new Error("chunk indisponível");
    const Componente = () => React.createElement("span", null, "Renderizou ok");
    const factory = vi
      .fn<() => Promise<{ default: typeof Componente }>>()
      .mockRejectedValueOnce(erroOriginal)
      .mockResolvedValueOnce({ default: Componente });

    const LazyTela = lazyWithPreload(factory);

    await expect(LazyTela.preload()).rejects.toBe(erroOriginal);
    expect(factory).toHaveBeenCalledTimes(1);

    await act(async () => {
      raiz.render(
        React.createElement(
          Suspense,
          { fallback: React.createElement("span", null, "carregando") },
          React.createElement(LazyTela),
        ),
      );
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    expect(factory).toHaveBeenCalledTimes(2);
    expect(hospedeiro.textContent).toContain("Renderizou ok");
    expect(LazyTela.getLoaded()).toBe(Componente);
  });

  it("chamadas simultâneas de preload() compartilham a tentativa em voo e retentam juntas após falha", async () => {
    const erroOriginal = new Error("timeout");
    const Componente = () => React.createElement("div", null, "ok");
    let rejeitar: (err: unknown) => void = () => {};
    const factory = vi
      .fn<() => Promise<{ default: typeof Componente }>>()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejeitar = reject;
          }),
      )
      .mockResolvedValueOnce({ default: Componente });

    const LazyTela = lazyWithPreload(factory);

    const p1 = LazyTela.preload();
    const p2 = LazyTela.preload();
    expect(factory).toHaveBeenCalledTimes(1);

    rejeitar(erroOriginal);
    await expect(p1).rejects.toBe(erroOriginal);
    await expect(p2).rejects.toBe(erroOriginal);

    await expect(LazyTela.preload()).resolves.toBe(Componente);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
