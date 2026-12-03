// @vitest-environment jsdom
//
// Concorrência e rollback cirúrgico em `useBanners`:
//  - `bannersRef` sempre atualizado sincronamente (`applyLocalBanners`,
//    `fetchBanners`, `useSyncListener`);
//  - mutações em IDs diferentes (`updateBanner(b1)` + `updateBanner(b2)` ou
//    `deleteBanner(b2)`) não se sobrescrevem por closure velha;
//  - falha de `updateBanner(b1)` faz rollback CIRÚRGICO só de `b1`, sem
//    desfazer `b2` ou ressuscitar um banner já excluído;
//  - segunda chamada simultânea no MESMO `id` (`updateBanner(b1)`) é travada.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resultado = { data: unknown; error: unknown };

function adiada() {
  let resolver!: (r: Resultado) => void;
  const promessa = new Promise<Resultado>((resolve) => {
    resolver = resolve;
  });
  return { promessa, resolver };
}

const h = vi.hoisted(() => ({
  linhasIniciais: [] as Array<Record<string, unknown>>,
  selectPromessas: [] as Array<Promise<Resultado>>,
  cofreLinhas: [] as Array<Record<string, unknown>>,
  syncCallback: null as null | (() => Promise<void>),
  updatePromessas: new Map<string, Promise<Resultado>>(),
  deletePromessas: new Map<string, Promise<Resultado>>(),
  rpcPromessas: new Map<string, Promise<Resultado>>(),
  updateChamadas: [] as string[],
  deleteChamadas: [] as string[],
  rpcChamadas: [] as Array<{ nome: string; args: { p_position?: string } }>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => {
        const responder = () =>
          h.selectPromessas.shift() ??
          Promise.resolve({ data: h.linhasIniciais, error: null });
        return {
          order: () => ({
            order: responder,
          }),
          eq: () => ({
            order: () => ({
              order: responder,
            }),
          }),
        };
      },
      update: () => ({
        eq: (_col: string, id: string) => {
          h.updateChamadas.push(id);
          return {
            select: () =>
              h.updatePromessas.get(id) ??
              Promise.resolve({ data: [{ id }], error: null }),
          };
        },
      }),
      delete: () => ({
        eq: (_col: string, id: string) => {
          h.deleteChamadas.push(id);
          return {
            select: () =>
              h.deletePromessas.get(id) ??
              Promise.resolve({ data: [{ id }], error: null }),
          };
        },
      }),
    }),
    rpc: (nome: string, args: { p_position?: string }) => {
      h.rpcChamadas.push({ nome, args });
      return (
        h.rpcPromessas.get(args.p_position ?? "") ??
        Promise.resolve({ data: null, error: null })
      );
    },
    storage: { from: () => ({ remove: () => Promise.resolve({}) }) },
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useDataVault", () => ({
  useSyncListener: (_tabelas: string[], cb: () => Promise<void>) => {
    h.syncCallback = cb;
  },
}));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: async () => [],
      getAllOrThrow: async () => h.cofreLinhas,
      replaceAll: async () => undefined,
      setLastSync: vi.fn(),
    }),
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function linha(
  id: string,
  titulo: string,
  active = true,
  order = 1,
  position: "home_top" | "home_middle" | "home_bottom" = "home_top",
) {
  return {
    id,
    title: titulo,
    image_url: `https://example.com/${id}.jpg`,
    position,
    active,
    order,
  };
}

describe("useBanners — bannersRef, trava por id e rollback cirúrgico", () => {
  let raiz: Root;
  let alvo: HTMLDivElement;
  let hook!: ReturnType<typeof import("@/hooks/useBanners")["useBanners"]>;

  beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.linhasIniciais = [
      linha("b1", "Um", true, 1),
      linha("b2", "Dois", true, 2),
    ];
    h.selectPromessas.length = 0;
    h.cofreLinhas = [];
    h.syncCallback = null;
    h.updatePromessas.clear();
    h.deletePromessas.clear();
    h.rpcPromessas.clear();
    h.updateChamadas.length = 0;
    h.deleteChamadas.length = 0;
    h.rpcChamadas.length = 0;

    const { useBanners } = await import("@/hooks/useBanners");
    function Sonda() {
      const atual = useBanners(true);
      useEffect(() => {
        hook = atual;
      });
      return null;
    }
    alvo = document.createElement("div");
    document.body.appendChild(alvo);
    raiz = createRoot(alvo);
    await act(async () => raiz.render(<Sonda />));
  });

  afterEach(() => {
    act(() => raiz.unmount());
    alvo.remove();
    vi.restoreAllMocks();
  });

  it("falha em updateBanner(b1) faz rollback cirúrgico sem desfazer updateBanner(b2)", async () => {
    const p1 = adiada();
    const p2 = adiada();
    h.updatePromessas.set("b1", p1.promessa);
    h.updatePromessas.set("b2", p2.promessa);

    let r1!: Promise<void>;
    let r2!: Promise<void>;
    await act(async () => {
      r1 = hook.updateBanner("b1", { active: false }).catch(() => {});
      r2 = hook.updateBanner("b2", { active: false });
    });

    // Ambos atualizados otimisticamente sem um apagar o outro.
    expect(hook.banners.find((b) => b.id === "b1")?.active).toBe(false);
    expect(hook.banners.find((b) => b.id === "b2")?.active).toBe(false);

    // b2 confirma com sucesso; b1 falha depois.
    await act(async () => {
      p2.resolver({ data: [{ id: "b2" }], error: null });
      await r2;
    });
    await act(async () => {
      p1.resolver({ data: null, error: { message: "boom" } });
      await r1;
    });

    // Só b1 voltou para true; b2 continua false.
    expect(hook.banners.find((b) => b.id === "b1")?.active).toBe(true);
    expect(hook.banners.find((b) => b.id === "b2")?.active).toBe(false);
  });

  it("deleteBanner(b2) em paralelo com updateBanner(b1) não ressuscita estado velho de b1", async () => {
    const pUpdate = adiada();
    const pDelete = adiada();
    h.updatePromessas.set("b1", pUpdate.promessa);
    h.deletePromessas.set("b2", pDelete.promessa);

    let rUpdate!: Promise<void>;
    let rDelete!: Promise<void>;
    await act(async () => {
      rUpdate = hook.updateBanner("b1", { active: false });
      rDelete = hook.deleteBanner("b2");
    });

    await act(async () => {
      pUpdate.resolver({ data: [{ id: "b1" }], error: null });
      pDelete.resolver({ data: [{ id: "b2" }], error: null });
      await Promise.all([rUpdate, rDelete]);
    });

    expect(hook.banners.map((b) => b.id)).toEqual(["b1"]);
    expect(hook.banners[0].active).toBe(false);
  });

  it("trava por id bloqueia segunda chamada concorrente para o mesmo banner", async () => {
    const p1 = adiada();
    h.updatePromessas.set("b1", p1.promessa);

    let r1!: Promise<void>;
    let r2!: Promise<void>;
    await act(async () => {
      r1 = hook.updateBanner("b1", { active: false });
      r2 = hook.updateBanner("b1", { active: true });
    });

    expect(h.updateChamadas).toEqual(["b1"]);

    await act(async () => {
      p1.resolver({ data: [{ id: "b1" }], error: null });
      await Promise.all([r1, r2]);
    });
  });

  it("useSyncListener atualiza bannersRef sincronamente para mutação imediata em seguida", async () => {
    h.cofreLinhas = [
      {
        id: "b1",
        title: "Um",
        imageUrl: "https://example.com/b1.jpg",
        position: "home_top",
        active: true,
        order: 1,
      },
      {
        id: "b3",
        title: "Novo do Realtime",
        imageUrl: "https://example.com/b3.jpg",
        position: "home_top",
        active: true,
        order: 2,
      },
    ];

    expect(h.syncCallback).not.toBeNull();
    await act(async () => {
      await h.syncCallback!();
      await hook.deleteBanner("b1");
    });

    expect(hook.banners.map((b) => b.id)).toEqual(["b3"]);
  });

  it("rollback de reorderBanners com colisão de order (empate em 7) restaura exatamente [b1, b2] quando select falha", async () => {
    const empate = [
      linha("b1", "Um", true, 7, "home_top"),
      linha("b2", "Dois", true, 7, "home_top"),
    ];
    await act(async () => {
      h.linhasIniciais = empate;
      await hook.refreshBanners(false, true, true);
    });
    expect(hook.banners.map((b) => [b.id, b.order])).toEqual([
      ["b1", 7],
      ["b2", 7],
    ]);

    h.rpcPromessas.set(
      "home_top",
      Promise.resolve({ data: null, error: { message: "falha rpc" } }),
    );
    // Releitura pós-erro falha, deixando a decisão inteiramente no rollback local.
    h.selectPromessas.push(
      Promise.resolve({ data: null, error: { message: "falha select" } }),
    );

    await act(async () => {
      await hook.reorderBanners("b1", "b2", "baixo");
    });

    expect(hook.banners.map((b) => [b.id, b.order])).toEqual([
      ["b1", 7],
      ["b2", 7],
    ]);
  });

  it("falha em home_top (reorderBanners e updateBanner) NÃO reverte reordenação já confirmada em home_bottom", async () => {
    await act(async () => {
      h.linhasIniciais = [
        linha("t1", "Topo 1", true, 1, "home_top"),
        linha("t2", "Topo 2", true, 2, "home_top"),
        linha("r1", "Base 1", true, 1, "home_bottom"),
        linha("r2", "Base 2", true, 2, "home_bottom"),
      ];
      await hook.refreshBanners(false, true, true);
    });

    const rpcTop = adiada();
    h.rpcPromessas.set("home_top", rpcTop.promessa);
    const selectTop = adiada();
    h.selectPromessas.push(selectTop.promessa);

    // 1) reorderBanners em home_top em voo enquanto deleteBanner em home_bottom
    // normaliza r2 para order 1 (sem esperar naFilaDaOrdem).
    let reordenaTop!: Promise<void>;
    await act(async () => {
      reordenaTop = hook.reorderBanners("t1", "t2", "baixo");
      await hook.deleteBanner("r1");
    });

    expect(
      hook.banners
        .filter((b) => b.position === "home_bottom")
        .map((b) => [b.id, b.order]),
    ).toEqual([["r2", 1]]);

    await act(async () => {
      rpcTop.resolver({ data: null, error: { message: "boom top" } });
      await reordenaTop;
    });

    // home_top voltou para [t1(1), t2(2)], mas home_bottom permaneceu [r2(1)]!
    expect(
      hook.banners
        .filter((b) => b.position === "home_top")
        .map((b) => [b.id, b.order]),
    ).toEqual([
      ["t1", 1],
      ["t2", 2],
    ]);
    expect(
      hook.banners
        .filter((b) => b.position === "home_bottom")
        .map((b) => [b.id, b.order]),
    ).toEqual([["r2", 1]]);

    // 2) updateBanner(t1, { order: 2 }) em voo enquanto reorderBanners em home_bottom conclui.
    await act(async () => {
      h.linhasIniciais = [
        linha("t1", "Topo 1", true, 1, "home_top"),
        linha("t2", "Topo 2", true, 2, "home_top"),
        linha("r1", "Base 1", true, 1, "home_bottom"),
        linha("r2", "Base 2", true, 2, "home_bottom"),
      ];
      await hook.refreshBanners(false, true, true);
    });
    h.rpcPromessas.clear();
    h.rpcPromessas.set(
      "home_bottom",
      Promise.resolve({ data: "r2", error: null }),
    );
    const updTop = adiada();
    h.updatePromessas.set("t1", updTop.promessa);
    let rUpdTop!: Promise<void>;
    await act(async () => {
      rUpdTop = hook.updateBanner("t1", { order: 2 }).catch(() => {});
      await hook.reorderBanners("r1", "r2", "baixo");
    });
    expect(
      hook.banners
        .filter((b) => b.position === "home_bottom")
        .map((b) => [b.id, b.order]),
    ).toEqual([
      ["r2", 1],
      ["r1", 2],
    ]);

    await act(async () => {
      updTop.resolver({ data: null, error: { message: "boom update top" } });
      await rUpdTop;
    });

    expect(
      hook.banners
        .filter((b) => b.position === "home_top")
        .map((b) => [b.id, b.order]),
    ).toEqual([
      ["t1", 1],
      ["t2", 2],
    ]);
    expect(
      hook.banners
        .filter((b) => b.position === "home_bottom")
        .map((b) => [b.id, b.order]),
    ).toEqual([
      ["r2", 1],
      ["r1", 2],
    ]);
  });

  it("reorderBanners em voo bloqueia updateBanner e deleteBanner concorrentes e libera os ids no finally", async () => {
    await act(async () => {
      h.linhasIniciais = [
        linha("b1", "Um", true, 1, "home_top"),
        linha("b2", "Dois", true, 2, "home_top"),
        linha("b3", "Três", true, 3, "home_top"),
      ];
      await hook.refreshBanners(false, true, true);
    });

    const pRpc = adiada();
    h.rpcPromessas.set("home_top", pRpc.promessa);

    let reordena!: Promise<void>;
    await act(async () => {
      reordena = hook.reorderBanners("b1", "b2", "baixo");
      await hook.updateBanner("b1", { active: false });
      await hook.deleteBanner("b2");
      await hook.updateBanner("b3", { order: 1 });
    });

    expect(h.updateChamadas).toEqual([]);
    expect(h.deleteChamadas).toEqual([]);
    expect(hook.banners.find((b) => b.id === "b1")?.active).toBe(true);
    expect(hook.banners.some((b) => b.id === "b2")).toBe(true);

    await act(async () => {
      pRpc.resolver({ data: "b2", error: null });
      await reordena;
    });

    await act(async () => {
      await hook.updateBanner("b1", { active: false });
      await hook.deleteBanner("b3");
    });

    expect(h.updateChamadas).toEqual(["b1"]);
    expect(h.deleteChamadas).toEqual(["b3"]);
  });

  it("updateBanner ou deleteBanner em voo na mesma posição bloqueia reorderBanners concorrente e libera ao concluir", async () => {
    await act(async () => {
      h.linhasIniciais = [
        linha("b1", "Um", true, 1, "home_top"),
        linha("b2", "Dois", true, 2, "home_top"),
        linha("b3", "Três", true, 3, "home_top"),
      ];
      await hook.refreshBanners(false, true, true);
    });

    const pUpdate = adiada();
    h.updatePromessas.set("b3", pUpdate.promessa);

    let upd!: Promise<void>;
    await act(async () => {
      upd = hook.updateBanner("b3", { order: 1 });
      await hook.reorderBanners("b1", "b2", "baixo");
    });

    expect(h.rpcChamadas).toEqual([]);

    await act(async () => {
      pUpdate.resolver({ data: [{ id: "b3" }], error: null });
      await upd;
    });

    await act(async () => {
      await hook.reorderBanners("b3", "b1", "baixo");
    });

    expect(
      h.rpcChamadas.filter((c) => c.nome === "move_banner_atomic"),
    ).toHaveLength(1);

    // Também com deleteBanner em voo bloqueando reorderBanners e liberando no finally
    const pDel = adiada();
    h.deletePromessas.set("b1", pDel.promessa);
    let del!: Promise<void>;
    await act(async () => {
      del = hook.deleteBanner("b1");
      await hook.reorderBanners("b2", "b3", "baixo");
    });
    expect(
      h.rpcChamadas.filter((c) => c.nome === "move_banner_atomic"),
    ).toHaveLength(1);

    await act(async () => {
      pDel.resolver({ data: [{ id: "b1" }], error: null });
      await del;
    });
    await act(async () => {
      await hook.reorderBanners("b2", "b3", "baixo");
    });
    expect(
      h.rpcChamadas.filter((c) => c.nome === "move_banner_atomic"),
    ).toHaveLength(2);
  });

  it("rejeição em reorderBanners libera mutacoesEmVooPorIdRef no finally", async () => {
    h.rpcPromessas.set("home_top", Promise.reject(new Error("falha de rede")));

    await act(async () => {
      await hook.reorderBanners("b1", "b2", "baixo");
    });

    await act(async () => {
      await hook.updateBanner("b1", { active: false });
      await hook.deleteBanner("b2");
    });

    expect(h.updateChamadas).toEqual(["b1"]);
    expect(h.deleteChamadas).toEqual(["b2"]);
  });

  it("reorderBanners consigo mesmo é no-op seguro e não trava mutacoesEmVooPorIdRef", async () => {
    await act(async () => {
      await hook.reorderBanners("b1", "b1", "baixo");
    });

    expect(h.rpcChamadas).toEqual([]);

    await act(async () => {
      await hook.updateBanner("b1", { active: false });
    });

    expect(h.updateChamadas).toEqual(["b1"]);
  });
});
