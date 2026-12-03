import {
  type ArmazenamentoDeChecagem,
  CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO,
  INTERVALO_CHECAGEM_ATUALIZACAO_MS,
  PISO_CHECAGEM_INTERVALO_MS,
  PISO_CHECAGEM_VISIBILIDADE_MS,
  gravarUltimaChecagemCompartilhada,
  lerUltimaChecagemCompartilhada,
  reservarJanelaDeChecagem,
} from "@/lib/atualizacao/throttle-checagem";
import { chaveSobreviveAPurga } from "@/lib/localStoragePurgeWhitelist";
import { describe, expect, it, vi } from "vitest";

function criarStorageMemoria(
  inicial: Record<string, string> = {},
): ArmazenamentoDeChecagem & { dados: Map<string, string> } {
  const dados = new Map<string, string>(Object.entries(inicial));
  return {
    dados,
    getItem: (chave) => dados.get(chave) ?? null,
    setItem: (chave, valor) => {
      dados.set(chave, valor);
    },
  };
}

describe("throttle-checagem — coordenação cross-tab em localStorage", () => {
  it("usa a chave pwa_last_update_check_at que sobrevive à purga do localStorage", () => {
    expect(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO).toBe("pwa_last_update_check_at");
    expect(chaveSobreviveAPurga(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(true);
    expect(INTERVALO_CHECAGEM_ATUALIZACAO_MS).toBe(20 * 60 * 1000);
    expect(PISO_CHECAGEM_VISIBILIDADE_MS).toBe(60 * 1000);
    expect(PISO_CHECAGEM_INTERVALO_MS).toBe(19 * 60 * 1000);
  });

  it("piso do intervalo (19 min) absorve jitter negativo e bloqueia 2ª aba escalonada (10 min)", () => {
    const base = 10_000_000;
    const storage = criarStorageMemoria({
      [CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO]: String(base),
    });

    // 2ª aba tentando 10 min depois (< 19 min): bloqueada.
    expect(
      reservarJanelaDeChecagem({
        agora: base + 10 * 60 * 1000,
        pisoMs: PISO_CHECAGEM_INTERVALO_MS,
        ultimaEmMemoria: Number.NEGATIVE_INFINITY,
        storage,
      }),
    ).toBe(false);

    // 1 ms abaixo de 19 min: bloqueada.
    expect(
      reservarJanelaDeChecagem({
        agora: base + PISO_CHECAGEM_INTERVALO_MS - 1,
        pisoMs: PISO_CHECAGEM_INTERVALO_MS,
        ultimaEmMemoria: Number.NEGATIVE_INFINITY,
        storage,
      }),
    ).toBe(false);

    // Jitter negativo de 15 ms em um ciclo de 20 min (19m 59.985s >= 19m): liberada.
    const comJitter = base + INTERVALO_CHECAGEM_ATUALIZACAO_MS - 15;
    expect(
      reservarJanelaDeChecagem({
        agora: comJitter,
        pisoMs: PISO_CHECAGEM_INTERVALO_MS,
        ultimaEmMemoria: base,
        storage,
      }),
    ).toBe(true);
    expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      String(comJitter),
    );
  });

  it("primeira checagem libera e grava o carimbo no storage", () => {
    const storage = criarStorageMemoria();
    const liberou = reservarJanelaDeChecagem({
      agora: 1_000_000,
      pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
      ultimaEmMemoria: Number.NEGATIVE_INFINITY,
      storage,
    });
    expect(liberou).toBe(true);
    expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      "1000000",
    );
  });

  it("respeita exatamente a borda do piso (pisoMs - 1 bloqueia sem sobrescrever; pisoMs libera)", () => {
    const storage = criarStorageMemoria({
      [CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO]: "1000000",
    });

    const antesDoPiso = reservarJanelaDeChecagem({
      agora: 1_000_000 + PISO_CHECAGEM_VISIBILIDADE_MS - 1,
      pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
      ultimaEmMemoria: Number.NEGATIVE_INFINITY,
      storage,
    });
    expect(antesDoPiso).toBe(false);
    expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      "1000000",
    );

    const noLimite = reservarJanelaDeChecagem({
      agora: 1_000_000 + PISO_CHECAGEM_VISIBILIDADE_MS,
      pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
      ultimaEmMemoria: Number.NEGATIVE_INFINITY,
      storage,
    });
    expect(noLimite).toBe(true);
    expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      String(1_000_000 + PISO_CHECAGEM_VISIBILIDADE_MS),
    );
  });

  it("usa o máximo entre memória local e localStorage (deduplica 2ª aba mesmo com memória antiga)", () => {
    const storage = criarStorageMemoria({
      [CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO]: "2000000",
    });

    const liberou = reservarJanelaDeChecagem({
      agora: 2_030_000,
      pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
      ultimaEmMemoria: 1_000_000,
      storage,
    });
    expect(liberou).toBe(false);
  });

  it("ignora valores inválidos, vazios, NaN, negativos ou infinitos no storage", () => {
    for (const lixo of [
      "",
      "   ",
      "abc",
      "NaN",
      "Infinity",
      "-Infinity",
      "-1",
    ]) {
      const storage = criarStorageMemoria({
        [CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO]: lixo,
      });
      expect(lerUltimaChecagemCompartilhada(storage), lixo).toBeNull();
      expect(
        reservarJanelaDeChecagem({
          agora: 5_000,
          pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
          ultimaEmMemoria: Number.NEGATIVE_INFINITY,
          storage,
        }),
        lixo,
      ).toBe(true);
      expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe("5000");
    }
  });

  it("carimbo no futuro no localStorage é ignorado mas NÃO anula um piso válido em memória", () => {
    const storage = criarStorageMemoria({
      [CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO]: "9000000",
    });

    // Memória checou há 10 s (válido) — mesmo com storage no futuro, ainda bloqueia.
    expect(
      reservarJanelaDeChecagem({
        agora: 2_000_000,
        pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
        ultimaEmMemoria: 1_990_000,
        storage,
      }),
    ).toBe(false);

    // Memória também está no futuro (relógio recuou) — libera e regrava o carimbo atual.
    expect(
      reservarJanelaDeChecagem({
        agora: 2_000_000,
        pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
        ultimaEmMemoria: 5_000_000,
        storage,
      }),
    ).toBe(true);
    expect(storage.dados.get(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      "2000000",
    );
  });

  it("storage que lança SecurityError ou QuotaExceededError cai no fallback em memória sem lançar", () => {
    const bloqueado: ArmazenamentoDeChecagem = {
      getItem: vi.fn(() => {
        throw new DOMException("Blocked", "SecurityError");
      }),
      setItem: vi.fn(() => {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }),
    };

    expect(lerUltimaChecagemCompartilhada(bloqueado)).toBeNull();
    expect(() =>
      gravarUltimaChecagemCompartilhada(1_000_000, bloqueado),
    ).not.toThrow();

    expect(
      reservarJanelaDeChecagem({
        agora: 1_000_000,
        pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
        ultimaEmMemoria: Number.NEGATIVE_INFINITY,
        storage: bloqueado,
      }),
    ).toBe(true);

    // 2ª chamada 20 s depois é bloqueada pela memória local.
    expect(
      reservarJanelaDeChecagem({
        agora: 1_020_000,
        pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
        ultimaEmMemoria: 1_000_000,
        storage: bloqueado,
      }),
    ).toBe(false);
  });

  it("getter de globalThis.localStorage que lança SecurityError não derruba a checagem", () => {
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    );
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
    try {
      expect(lerUltimaChecagemCompartilhada()).toBeNull();
      expect(
        reservarJanelaDeChecagem({
          agora: 1_000_000,
          pisoMs: PISO_CHECAGEM_VISIBILIDADE_MS,
          ultimaEmMemoria: Number.NEGATIVE_INFINITY,
        }),
      ).toBe(true);
    } finally {
      if (original) {
        Object.defineProperty(globalThis, "localStorage", original);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }
  });
});
