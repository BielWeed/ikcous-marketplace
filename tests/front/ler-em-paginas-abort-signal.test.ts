import { describe, expect, it, vi } from "vitest";

import { TAMANHO_DA_PAGINA, lerEmPaginas } from "@/lib/ler-em-paginas";

describe("lerEmPaginas — cancelamento via AbortSignal", () => {
  it("signal já abortado antes de iniciar não chama buscar e devolve { data: null, error }", async () => {
    const controller = new AbortController();
    const motivo = new Error("cancelado antes");
    controller.abort(motivo);
    const buscar = vi.fn();

    const resultado = await lerEmPaginas(buscar, { signal: controller.signal });

    expect(buscar).not.toHaveBeenCalled();
    expect(resultado.data).toBeNull();
    expect(resultado.error).toBe(motivo);
  });

  it("signal abortado sem motivo explícito devolve erro não nulo e data null", async () => {
    const controller = new AbortController();
    controller.abort();
    const buscar = vi.fn();

    const resultado = await lerEmPaginas(buscar, { signal: controller.signal });

    expect(buscar).not.toHaveBeenCalled();
    expect(resultado.data).toBeNull();
    expect(resultado.error).toBeTruthy();
  });

  it("abortado durante a página 1 não pede a página 2 e devolve { data: null, error }", async () => {
    const controller = new AbortController();
    const motivo = new Error("abortado em voo");
    const pedidos: Array<[number, number]> = [];

    const resultado = await lerEmPaginas(
      async (de, ate) => {
        pedidos.push([de, ate]);
        controller.abort(motivo);
        return {
          data: new Array(TAMANHO_DA_PAGINA).fill({ id: "p1" }),
          error: null,
        };
      },
      { signal: controller.signal },
    );

    expect(pedidos).toEqual([[0, TAMANHO_DA_PAGINA - 1]]);
    expect(resultado.data).toBeNull();
    expect(resultado.error).toBe(motivo);
  });

  it("abortado durante página incompleta devolve { data: null, error } sem entregar dados parciais", async () => {
    const controller = new AbortController();
    const motivo = new Error("abortado na pagina parcial");

    const resultado = await lerEmPaginas(
      async () => {
        controller.abort(motivo);
        return {
          data: [{ id: "p1" }, { id: "p2" }],
          error: null,
        };
      },
      { signal: controller.signal },
    );

    expect(resultado.data).toBeNull();
    expect(resultado.error).toBe(motivo);
  });

  it("sem opcoes mantém a leitura multipágina inalterada", async () => {
    const pedidos: Array<[number, number]> = [];
    const { data, error } = await lerEmPaginas(async (de, ate) => {
      pedidos.push([de, ate]);
      if (de === 0) {
        return {
          data: Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) => i),
          error: null,
        };
      }
      return { data: [1000, 1001], error: null };
    });

    expect(error).toBeNull();
    expect(pedidos).toEqual([
      [0, TAMANHO_DA_PAGINA - 1],
      [TAMANHO_DA_PAGINA, TAMANHO_DA_PAGINA * 2 - 1],
    ]);
    expect(data).toHaveLength(TAMANHO_DA_PAGINA + 2);
  });
});
