// CATÁLOGO EM TRÂNSITO — a espera PADRÃO e a promessa de "sem nada em voo,
// nenhum relógio". As suítes do motor (catchup-*) só observam o resultado;
// nenhuma trava o número do código nem o relógio que não pode existir.
//
// Até 01/12/2026 o padrão era um prazo de 8 s: numa loja grande no celular o
// download inicial passa disso e a sincronização baixava o catálogo inteiro
// de novo. Agora o padrão espera o download TERMINAR; o único relógio é a rede
// de segurança contra um registro que nunca fecha (defeito), maior que o
// download mais longo possível (50 páginas x 25 s de prazo cada).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS,
  abrirCatalogoEmVoo,
  catalogoEmVoo,
  esperarCatalogoEmVoo,
} from "@/lib/deposito-do-catalogo";

const abertos: Array<() => void> = [];

function abrir(): () => void {
  const fechar = abrirCatalogoEmVoo();
  abertos.push(fechar);
  return fechar;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  // Estado do módulo é global: fecha o que o teste abriu, na ordem inversa.
  while (abertos.length > 0) abertos.pop()?.();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("esperarCatalogoEmVoo — espera padrão", () => {
  it("a rede de segurança passa do download mais longo possível (50 páginas x 25 s)", () => {
    expect(REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS).toBe(30 * 60_000);
    expect(REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS).toBeGreaterThan(
      50 * 25_000,
    );
  });

  it("download lento: sem argumento, NÃO libera aos 8 s nem aos 5 minutos -- só quando ele fecha", async () => {
    const fechar = abrir();
    let liberou = false;
    const espera = esperarCatalogoEmVoo().then(() => {
      liberou = true;
    });

    await vi.advanceTimersByTimeAsync(8_001);
    expect(liberou).toBe(false);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(liberou).toBe(false);

    fechar();
    await vi.advanceTimersByTimeAsync(0);
    expect(liberou).toBe(true);
    await espera;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("registro que nunca fecha: sem argumento, libera exatamente na rede de segurança", async () => {
    abrir();
    let liberou = false;
    const espera = esperarCatalogoEmVoo().then(() => {
      liberou = true;
    });

    await vi.advanceTimersByTimeAsync(
      REDE_DE_SEGURANCA_DA_ESPERA_DO_CATALOGO_MS - 1,
    );
    expect(liberou).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(liberou).toBe(true);
    await espera;
  });

  it("prazo passado por fora continua valendo", async () => {
    abrir();
    let liberou = false;
    const espera = esperarCatalogoEmVoo(1_000).then(() => {
      liberou = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(liberou).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(liberou).toBe(true);
    await espera;
  });

  it("consulta que fecha antes do prazo libera na hora, sem esperar o relógio", async () => {
    const fechar = abrir();
    let liberou = false;
    const espera = esperarCatalogoEmVoo().then(() => {
      liberou = true;
    });

    await vi.advanceTimersByTimeAsync(1000);
    expect(liberou).toBe(false);

    fechar();
    await vi.advanceTimersByTimeAsync(0);
    expect(liberou).toBe(true);
    await espera;
    // e a rede de segurança foi desarmada: nada pendente depois da liberação
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("esperarCatalogoEmVoo — sem nada registrado", () => {
  it("volta na hora e NÃO cria relógio nenhum", async () => {
    const relogio = vi.spyOn(globalThis, "setTimeout");
    expect(catalogoEmVoo()).toBe(false);

    await esperarCatalogoEmVoo();

    expect(relogio).not.toHaveBeenCalled();
  });

  it("depois que a única consulta fecha, também não há mais nada em voo nem relógio", async () => {
    const fechar = abrir();
    expect(catalogoEmVoo()).toBe(true);
    fechar();
    expect(catalogoEmVoo()).toBe(false);

    const relogio = vi.spyOn(globalThis, "setTimeout");
    await esperarCatalogoEmVoo();
    expect(relogio).not.toHaveBeenCalled();
  });
});
