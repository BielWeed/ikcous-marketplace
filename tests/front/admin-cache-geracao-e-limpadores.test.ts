import * as geracaoModule from "@/utils/admin-cache-generation";
import { afterEach, describe, expect, it, vi } from "vitest";

type ModuloComLimpadores = typeof geracaoModule & {
  registrarLimpadorDeCachesDeAdmin?: (fn: () => void) => () => void;
};

describe("admin-cache-generation — registro e execução de limpadores", () => {
  const descadastros: Array<() => void> = [];

  afterEach(() => {
    for (const remover of descadastros.splice(0)) {
      remover();
    }
    vi.restoreAllMocks();
  });

  it("sobe a geração ANTES de rodar os limpadores registrados", () => {
    const mod = geracaoModule as ModuloComLimpadores;
    expect(typeof mod.registrarLimpadorDeCachesDeAdmin).toBe("function");

    const geracaoAntes = mod.lerGeracaoDosCachesDeAdmin();
    let geracaoVistaNoLimpador = -1;
    const remover = mod.registrarLimpadorDeCachesDeAdmin?.(() => {
      geracaoVistaNoLimpador = mod.lerGeracaoDosCachesDeAdmin();
    });
    if (remover) descadastros.push(remover);

    mod.avancarGeracaoDosCachesDeAdmin();

    expect(mod.lerGeracaoDosCachesDeAdmin()).toBe(geracaoAntes + 1);
    expect(geracaoVistaNoLimpador).toBe(geracaoAntes + 1);
  });

  it("executa todos os limpadores mesmo quando um deles lança erro", () => {
    const mod = geracaoModule as ModuloComLimpadores;
    expect(typeof mod.registrarLimpadorDeCachesDeAdmin).toBe("function");
    vi.spyOn(console, "error").mockImplementation(() => {});

    const ordem: string[] = [];
    const r1 = mod.registrarLimpadorDeCachesDeAdmin?.(() => {
      ordem.push("primeiro");
    });
    const r2 = mod.registrarLimpadorDeCachesDeAdmin?.(() => {
      ordem.push("falha");
      throw new Error("limpador quebrou");
    });
    const r3 = mod.registrarLimpadorDeCachesDeAdmin?.(() => {
      ordem.push("terceiro");
    });
    if (r1) descadastros.push(r1);
    if (r2) descadastros.push(r2);
    if (r3) descadastros.push(r3);

    expect(() => mod.avancarGeracaoDosCachesDeAdmin()).not.toThrow();
    expect(ordem).toEqual(["primeiro", "falha", "terceiro"]);
  });

  it("descadastro remove o callback (e é idempotente) e registro repetido deduplica", () => {
    const mod = geracaoModule as ModuloComLimpadores;
    expect(typeof mod.registrarLimpadorDeCachesDeAdmin).toBe("function");

    const fn = vi.fn();
    const r1 = mod.registrarLimpadorDeCachesDeAdmin?.(fn);
    const r2 = mod.registrarLimpadorDeCachesDeAdmin?.(fn);
    if (r1) descadastros.push(r1);
    if (r2) descadastros.push(r2);

    mod.avancarGeracaoDosCachesDeAdmin();
    expect(fn).toHaveBeenCalledTimes(1);

    r1?.();
    r1?.();
    mod.avancarGeracaoDosCachesDeAdmin();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
