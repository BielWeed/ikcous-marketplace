// @vitest-environment jsdom
//
// O gancho que a tela de Pedidos usa para o resumo ao vivo: agrupa os
// eventos (no máximo 1 chamada em voo, espaçamento mínimo) e, ao DESMONTAR a
// tela, cancela a chamada agendada — nada de buscar resumo de tela fechada.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useChamadaAgrupada } from "@/hooks/useChamadaAgrupada";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useChamadaAgrupada", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let pedir: () => void = () => {};

  function Sonda({ executar }: { executar: () => Promise<void> }) {
    const pedirDaSonda = useChamadaAgrupada(executar, 2000);
    useEffect(() => {
      pedir = pedirDaSonda;
    }, [pedirDaSonda]);
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });
  afterEach(() => {
    hospedeiro.remove();
    vi.useRealTimers();
  });

  const lenta = () =>
    vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

  it("10 eventos em 1 s: no máximo 2 chamadas", async () => {
    const executar = lenta();
    act(() => raiz.render(<Sonda executar={executar} />));
    for (let i = 0; i < 10; i++) {
      act(() => pedir());
      await act(() => vi.advanceTimersByTimeAsync(100));
    }
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(executar).toHaveBeenCalledTimes(2);
    act(() => raiz.unmount());
  });

  it("usa sempre a função MAIS NOVA (a tela troca o loadStats a cada render)", async () => {
    const antiga = lenta();
    const nova = lenta();
    act(() => raiz.render(<Sonda executar={antiga} />));
    act(() => raiz.render(<Sonda executar={nova} />));
    act(() => pedir());
    expect(antiga).not.toHaveBeenCalled();
    expect(nova).toHaveBeenCalledTimes(1);
    act(() => raiz.unmount());
  });

  it("desmontar cancela a chamada agendada", async () => {
    const executar = lenta();
    act(() => raiz.render(<Sonda executar={executar} />));
    act(() => pedir()); // sai na hora
    await act(() => vi.advanceTimersByTimeAsync(500));
    act(() => pedir()); // agendada para ~2 s
    act(() => raiz.unmount());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(1);
    // Pedido depois de desmontar (evento atrasado) também não busca.
    pedir();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(1);
  });
});
