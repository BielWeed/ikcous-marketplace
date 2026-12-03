// @vitest-environment jsdom
//
// Testes unitários de borda do helper de módulo `src/lib/realtime-saidas.ts`:
// - saída que rejeita nunca propaga rejeição e limpa do Map;
// - removeChannel retornando undefined ou lançando erro síncrono não trava;
// - saída mais antiga terminando depois de saída mais recente não apaga a nova;
// - loop `while` em `aguardarSaidaDoCanal` espera segunda saída que entrou no meio;
// - `abrirAposSaidaDoCanal` é síncrono quando livre e aborta se `aindaAtivo()` virar false.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  removeChannel: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    removeChannel: (...args: unknown[]) => h.removeChannel(...args),
  },
}));

import {
  abrirAposSaidaDoCanal,
  aguardarSaidaDoCanal,
  registrarSaidaDoCanal,
  temSaidaDoCanalEmCurso,
} from "@/lib/realtime-saidas";

function deferred<T = unknown>() {
  let resolver!: (valor: T) => void;
  let rejeitar!: (motivo?: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

describe("realtime-saidas — bordas do helper compartilhado", () => {
  beforeEach(() => {
    h.removeChannel.mockReset();
  });

  it("executa abrirAposSaidaDoCanal sincronamente quando não há saída em curso", () => {
    const abrir = vi.fn();
    abrirAposSaidaDoCanal("canal-livre", () => true, abrir);
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(temSaidaDoCanalEmCurso("canal-livre")).toBe(false);
  });

  it("removeChannel que rejeita nunca rejeita registrar/aguardar e libera o canal", async () => {
    const d = deferred<string>();
    h.removeChannel.mockReturnValueOnce(d.promessa);

    const saida = registrarSaidaDoCanal("canal-rejeita", {} as any);
    expect(temSaidaDoCanalEmCurso("canal-rejeita")).toBe(true);

    const espera = aguardarSaidaDoCanal("canal-rejeita");
    d.rejeitar(new Error("timeout do socket"));

    await expect(saida).resolves.toBeUndefined();
    await expect(espera).resolves.toBeUndefined();
    expect(temSaidaDoCanalEmCurso("canal-rejeita")).toBe(false);
  });

  it("removeChannel retornando undefined ou lançando erro síncrono não quebra nem trava o Map", async () => {
    h.removeChannel.mockReturnValueOnce(undefined);
    await expect(
      registrarSaidaDoCanal("canal-sync", {} as any),
    ).resolves.toBeUndefined();
    expect(temSaidaDoCanalEmCurso("canal-sync")).toBe(false);

    h.removeChannel.mockImplementationOnce(() => {
      throw new Error("falha síncrona");
    });
    await expect(
      registrarSaidaDoCanal("canal-throw", {} as any),
    ).resolves.toBeUndefined();
    expect(temSaidaDoCanalEmCurso("canal-throw")).toBe(false);
  });

  it("saída mais antiga terminando antes não apaga saída mais recente do mesmo canal", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    h.removeChannel
      .mockReturnValueOnce(d1.promessa)
      .mockReturnValueOnce(d2.promessa);

    const s1 = registrarSaidaDoCanal("canal-duplo", { id: 1 } as any);
    const s2 = registrarSaidaDoCanal("canal-duplo", { id: 2 } as any);

    // Primeira saída termina antes da segunda: o Map precisa continuar marcado.
    d1.resolver("ok");
    await s1;
    expect(temSaidaDoCanalEmCurso("canal-duplo")).toBe(true);

    // Só depois de a segunda saída terminar é que o canal fica livre.
    d2.resolver("ok");
    await s2;
    expect(temSaidaDoCanalEmCurso("canal-duplo")).toBe(false);
  });

  it("saída mais recente que termina antes da anterior ainda espera a anterior concluir", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    h.removeChannel
      .mockReturnValueOnce(d1.promessa)
      .mockReturnValueOnce(d2.promessa);

    registrarSaidaDoCanal("canal-invertido", { id: 1 } as any);
    const s2 = registrarSaidaDoCanal("canal-invertido", { id: 2 } as any);

    // d2 resolve primeiro, mas d1 (mais antiga) ainda não concluiu!
    d2.resolver("ok");
    await Promise.resolve();
    await Promise.resolve();
    expect(temSaidaDoCanalEmCurso("canal-invertido")).toBe(true);

    d1.resolver("ok");
    await s2;
    expect(temSaidaDoCanalEmCurso("canal-invertido")).toBe(false);
  });

  it("aguardarSaidaDoCanal repete em while se nova saída entrar enquanto aguardava", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    h.removeChannel
      .mockReturnValueOnce(d1.promessa)
      .mockReturnValueOnce(d2.promessa);

    registrarSaidaDoCanal("canal-encadeado", { id: 1 } as any);

    let terminou = false;
    const espera = aguardarSaidaDoCanal("canal-encadeado").then(() => {
      terminou = true;
    });

    // Entra segunda saída assim que a primeira resolver.
    const gatilho = d1.promessa.then(() => {
      registrarSaidaDoCanal("canal-encadeado", { id: 2 } as any);
    });

    d1.resolver("ok");
    await gatilho;
    await Promise.resolve();
    await Promise.resolve();
    expect(terminou).toBe(false);

    d2.resolver("ok");
    await espera;
    expect(terminou).toBe(true);
    expect(temSaidaDoCanalEmCurso("canal-encadeado")).toBe(false);
  });

  it("abrirAposSaidaDoCanal aborta se aindaAtivo() virar false durante a espera", async () => {
    const d = deferred<string>();
    h.removeChannel.mockReturnValueOnce(d.promessa);
    registrarSaidaDoCanal("canal-abortado", {} as any);

    let ativo = true;
    const abrir = vi.fn();
    abrirAposSaidaDoCanal("canal-abortado", () => ativo, abrir);
    expect(abrir).not.toHaveBeenCalled();

    // Desmontou antes da saída confirmar.
    ativo = false;
    d.resolver("ok");
    await aguardarSaidaDoCanal("canal-abortado");
    await Promise.resolve();
    await Promise.resolve();

    expect(abrir).not.toHaveBeenCalled();
  });

  it("dois aguardadores simultâneos: se o 1º inicia nova saída antes do .then do 2º, o 2º aguarda a nova saída", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    h.removeChannel
      .mockReturnValueOnce(d1.promessa)
      .mockReturnValueOnce(d2.promessa);

    registrarSaidaDoCanal("canal-corrida", { id: 1 } as any);

    const ordem: string[] = [];
    const abrir2 = vi.fn(() => {
      ordem.push("abrir2");
    });

    abrirAposSaidaDoCanal(
      "canal-corrida",
      () => true,
      () => {
        ordem.push("abrir1");
        // 1º aguardador abre e logo inicia uma 2ª saída antes de o 2º rodar.
        registrarSaidaDoCanal("canal-corrida", { id: 2 } as any);
      },
    );
    abrirAposSaidaDoCanal("canal-corrida", () => true, abrir2);

    d1.resolver("ok");
    await new Promise((r) => setTimeout(r, 0));

    expect(ordem).toEqual(["abrir1"]);
    expect(abrir2).not.toHaveBeenCalled();
    expect(temSaidaDoCanalEmCurso("canal-corrida")).toBe(true);

    d2.resolver("ok");
    await new Promise((r) => setTimeout(r, 0));

    expect(ordem).toEqual(["abrir1", "abrir2"]);
    expect(abrir2).toHaveBeenCalledTimes(1);
    expect(temSaidaDoCanalEmCurso("canal-corrida")).toBe(false);
  });
});
