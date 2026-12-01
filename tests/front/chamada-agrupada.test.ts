// O resumo de Pedidos (get_admin_analytics_v2) era recalculado a CADA evento
// ao vivo: com 50 pedidos/h, ~200 recálculos/h por aba aberta. A chamada
// agrupada deixa no máximo UMA em voo; eventos que chegam durante ela pedem
// UMA nova ao terminar, com espaçamento mínimo entre inícios (~2 s).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ESPACO_MINIMO_DO_RESUMO_MS,
  criarChamadaAgrupada,
} from "@/lib/chamada-agrupada";

/** Chamada falsa que termina quando o teste manda (ou após `duracaoMs`). */
function chamadaFalsa(duracaoMs = 100) {
  const executar = vi.fn(
    () => new Promise<void>((resolve) => setTimeout(resolve, duracaoMs)),
  );
  return executar;
}

describe("criarChamadaAgrupada", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("o espaçamento padrão do resumo é ~2 s", () => {
    expect(ESPACO_MINIMO_DO_RESUMO_MS).toBe(2000);
  });

  it("o primeiro pedido sai na hora (o número não espera sem pico)", () => {
    const executar = chamadaFalsa();
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir();
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it("10 eventos em 1 s viram no máximo 2 chamadas", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    for (let i = 0; i < 10; i++) {
      resumo.pedir();
      await vi.advanceTimersByTimeAsync(100);
    }
    // Espera tudo assentar, bem depois de qualquer reagendamento.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it("nunca há duas chamadas em voo ao mesmo tempo, mesmo com chamada lenta", async () => {
    let emVoo = 0;
    let maximo = 0;
    const executar = vi.fn(async () => {
      emVoo++;
      maximo = Math.max(maximo, emVoo);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      emVoo--;
    });
    const resumo = criarChamadaAgrupada(executar, 2000);
    for (let i = 0; i < 30; i++) {
      resumo.pedir();
      await vi.advanceTimersByTimeAsync(300);
    }
    await vi.advanceTimersByTimeAsync(30_000);
    expect(maximo).toBe(1);
    // 9 s de eventos com chamada de 5 s: a primeira, e uma por término.
    expect(executar.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("evento que chega durante a chamada dispara UMA nova ao terminar, respeitando o espaçamento", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir(); // t=0, sai na hora
    await vi.advanceTimersByTimeAsync(50);
    resumo.pedir(); // t=50, em voo: marca "precisa de outra"
    resumo.pedir();
    await vi.advanceTimersByTimeAsync(1800); // t=1850: ainda dentro dos 2 s
    expect(executar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200); // t=2050: passou o espaçamento
    expect(executar).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it("sem evento durante a chamada, nada de chamada extra", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it("evento depois que a anterior terminou e o espaço passou: nova chamada na hora", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir();
    await vi.advanceTimersByTimeAsync(3000);
    expect(executar).toHaveBeenCalledTimes(1);
    resumo.pedir();
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it("evento logo depois que a anterior terminou espera o espaçamento, não some", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir(); // t=0
    await vi.advanceTimersByTimeAsync(500); // terminou em t=100
    resumo.pedir(); // t=500: dentro dos 2 s
    expect(executar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1600); // t=2100
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it("chamada que falha não trava a fila: o próximo evento ainda busca", async () => {
    const executar = vi.fn(async () => {
      throw new Error("rede caiu");
    });
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir();
    await vi.advanceTimersByTimeAsync(3000);
    resumo.pedir();
    expect(executar).toHaveBeenCalledTimes(2);
  });

  it("cancelar descarta a chamada agendada e ignora pedidos seguintes", async () => {
    const executar = chamadaFalsa(100);
    const resumo = criarChamadaAgrupada(executar, 2000);
    resumo.pedir(); // t=0
    await vi.advanceTimersByTimeAsync(150); // a primeira já terminou
    resumo.pedir(); // agenda a próxima para t=2000
    expect(vi.getTimerCount()).toBe(1);
    resumo.cancelar();
    // O relógio agendado sai de cena na hora (desmontar não deixa timer vivo).
    expect(vi.getTimerCount()).toBe(0);
    resumo.pedir();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(executar).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
