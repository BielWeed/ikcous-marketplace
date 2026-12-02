// @vitest-environment jsdom
//
// Achado 5a — RealtimeSyncEngine:
// 1. `stop()` + `start()` antes de o servidor confirmar `removeChannel` não
//    deixa `datavault-sync` surdo no estado "saindo": após `confirmarSaidas()`,
//    o novo canal entra juntado e entrega mudanças ao DataVault / onSync.
// 2. `stop()` chamado DURANTE o `await` de `start()` aborta o `start()` por
//    geração e nunca vaza `_channel`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  tempoReal: null as null | ReturnType<
    typeof import("./fixtures/tempo-real-fiel").criarTempoRealFiel
  >,
}));

vi.mock("@/lib/supabase", async () => {
  const { criarTempoRealFiel } = await import("./fixtures/tempo-real-fiel");
  h.tempoReal = criarTempoRealFiel();
  return {
    supabase: {
      channel: (nome: string) => h.tempoReal!.channel(nome),
      removeChannel: (canal: any) => h.tempoReal!.removeChannel(canal),
    },
  };
});

function cofreFalso() {
  return {
    isClosed: () => false,
    getAllOrThrow: vi.fn(async () => []),
    getById: vi.fn(async () => undefined),
    put: vi.fn(async () => {}),
    putMany: vi.fn(async () => {}),
    deleteById: vi.fn(async () => {}),
    setLastSync: vi.fn(async () => {}),
    replaceAll: vi.fn(async () => {}),
    getByIndex: vi.fn(async () => []),
    mutate: vi.fn(async () => {}),
  };
}

async function drenarMicrotasks() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("Achado 5a — RealtimeSyncEngine espera saída de datavault-sync e cancela start abortado", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        postMessage() {}
        close() {}
        addEventListener() {}
        removeEventListener() {}
      },
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(async () => {
    const { RealtimeSyncEngine } = await import("@/lib/realtimeSyncEngine");
    RealtimeSyncEngine.stop();
    h.tempoReal?.confirmarSaidas();
    await drenarMicrotasks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stop() + start() rápido antes de confirmarSaidas volta a juntar datavault-sync e aplica eventos", async () => {
    const { RealtimeSyncEngine } = await import("@/lib/realtimeSyncEngine");
    const catchUpSpy = vi
      .spyOn(RealtimeSyncEngine, "catchUp")
      .mockResolvedValue(undefined);
    const vault = cofreFalso();
    const eventos: unknown[] = [];
    const desinscrever = RealtimeSyncEngine.onSync((ev) => eventos.push(ev));

    try {
      const parar1 = RealtimeSyncEngine.start(vault as any, true, true, true);
      const tempoReal = h.tempoReal!;
      expect(tempoReal.juntados("datavault-sync")).toHaveLength(1);

      parar1();
      const parar2 = RealtimeSyncEngine.start(vault as any, true, true, true);
      tempoReal.confirmarSaidas();
      await drenarMicrotasks();

      expect(tempoReal.juntados("datavault-sync")).toHaveLength(1);

      tempoReal.emitir("categorias", {
        eventType: "INSERT",
        new: { id: "cat-1", nome: "Camisas", slug: "camisas", ativo: true },
        old: {},
      });
      await drenarMicrotasks();

      expect(vault.put).toHaveBeenCalledTimes(1);
      expect(eventos).toHaveLength(1);

      parar2();
      tempoReal.confirmarSaidas();
      await drenarMicrotasks();
    } finally {
      desinscrever();
      catchUpSpy.mockRestore();
    }
  });

  it("stop() durante o await de start() aborta o start em andamento e não vaza canal", async () => {
    const { RealtimeSyncEngine } = await import("@/lib/realtimeSyncEngine");
    const catchUpSpy = vi
      .spyOn(RealtimeSyncEngine, "catchUp")
      .mockResolvedValue(undefined);
    const vault = cofreFalso();

    try {
      const parar1 = RealtimeSyncEngine.start(vault as any, true, true, true);
      const tempoReal = h.tempoReal!;
      expect(tempoReal.juntados("datavault-sync")).toHaveLength(1);

      // stop() inicia a saída; start() fica aguardando; novo stop() cancela antes de confirmar.
      parar1();
      const parar2 = RealtimeSyncEngine.start(vault as any, true, true, true);
      parar2();

      tempoReal.confirmarSaidas();
      await drenarMicrotasks();

      expect(tempoReal.juntados("datavault-sync")).toHaveLength(0);
    } finally {
      catchUpSpy.mockRestore();
    }
  });
});
