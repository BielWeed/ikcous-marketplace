// @vitest-environment jsdom
//
// Trem 15 (`src/lib/realtimeSyncEngine.ts`, `_applyChangeAndNotify` -> `case "DELETE"`):
// Quando um produto é excluído em tempo real — seja DELETE real ou soft-delete
// (`UPDATE`/`INSERT` com `deleted_at != null`) — o cofre deve apagar também
// todas as variantes filhas órfãs em `"product_variants"` via índice
// `"by_product_id"`, espelhando o que `catchUp` já faz.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DataVault } from "@/lib/dataVault";
import type { SyncEvent } from "@/lib/realtimeSyncEngine";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const { RealtimeSyncEngine, TABLE_CONFIGS } = await import(
  "@/lib/realtimeSyncEngine"
);

function configDe(tabela: string) {
  const config = TABLE_CONFIGS.find((c) => c.table === tabela);
  expect(config, `TABLE_CONFIGS não tem a tabela "${tabela}"`).toBeDefined();
  return config!;
}

function copiar<T>(valor: T): T {
  return valor === undefined
    ? valor
    : (JSON.parse(JSON.stringify(valor)) as unknown as T);
}

/**
 * Cofre `DataVault` real sobre fronteira IDB em memória com índice
 * `by_product_id` funcional em `product_variants`.
 */
function criarCofreRealEmMemoria() {
  const lojas = new Map<string, Map<string, any>>();
  const lojaDe = (nome: string) => {
    let loja = lojas.get(nome);
    if (!loja) {
      loja = new Map<string, any>();
      lojas.set(nome, loja);
    }
    return loja;
  };
  let fila = Promise.resolve();
  const db = {
    transaction(nome: string, modo: IDBTransactionMode) {
      const loja = lojaDe(nome);
      const tarefas: (() => void)[] = [];
      const tx = {
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
        error: null,
        abort: () => tx.onabort?.(),
        objectStore: () => ({
          get(id: string) {
            const req = {
              result: undefined as unknown,
              onsuccess: null as (() => void) | null,
            };
            tarefas.push(() => {
              req.result = copiar(loja.get(id));
              req.onsuccess?.();
            });
            return req;
          },
          getAll() {
            const req = {
              result: [] as unknown[],
              onsuccess: null as (() => void) | null,
            };
            tarefas.push(() => {
              req.result = copiar([...loja.values()]);
              req.onsuccess?.();
            });
            return req;
          },
          put(registro: { id?: string; store?: string }) {
            if (modo !== "readwrite") {
              throw new DOMException("ReadOnly", "ReadOnlyError");
            }
            const copia = copiar(registro);
            tarefas.push(() => {
              loja.set((copia.id ?? copia.store)!, copia);
            });
          },
          delete(id: string) {
            const req = { onsuccess: null as (() => void) | null };
            tarefas.push(() => {
              loja.delete(id);
              req.onsuccess?.();
            });
            return req;
          },
          index(nomeIndice: string) {
            return {
              getAll(valor: IDBValidKey) {
                const req = {
                  result: [] as unknown[],
                  onsuccess: null as (() => void) | null,
                };
                tarefas.push(() => {
                  const campo =
                    nomeIndice === "by_product_id" ? "productId" : nomeIndice;
                  req.result = copiar(
                    [...loja.values()].filter(
                      (item) => Reflect.get(item, campo) === valor,
                    ),
                  );
                  req.onsuccess?.();
                });
                return req;
              },
            };
          },
        }),
      };
      fila = fila.then(() => {
        for (let i = 0; i < tarefas.length; i++) tarefas.at(i)!();
        tx.oncomplete?.();
      });
      return tx;
    },
  };

  const cofre = Object.create(DataVault.prototype) as DataVault;
  (cofre as unknown as { db: unknown }).db = db;
  return cofre;
}

describe("realtimeSyncEngine — DELETE/soft-delete de produto limpa variantes órfãs em product_variants", () => {
  let eventos: SyncEvent[];
  let removerOuvinte: () => void;

  beforeEach(() => {
    eventos = [];
    removerOuvinte = RealtimeSyncEngine.onSync((ev) => eventos.push(ev));
  });

  afterEach(() => {
    removerOuvinte();
    vi.restoreAllMocks();
  });

  it("DELETE real de produto apaga o produto e suas variantes filhas via índice by_product_id, preservando variantes de outro produto", async () => {
    const cofre = criarCofreRealEmMemoria();
    await cofre.put("products", { id: "prod-1", name: "Camiseta" });
    await cofre.put("products", { id: "prod-2", name: "Calça" });
    await cofre.putMany("product_variants", [
      { id: "var-1", productId: "prod-1", name: "Tamanho", value: "P" },
      { id: "var-2", productId: "prod-1", name: "Tamanho", value: "M" },
      { id: "var-3", productId: "prod-2", name: "Tamanho", value: "G" },
    ]);

    const spySetLastSync = vi.spyOn(cofre, "setLastSync");
    const spyGetByIndex = vi.spyOn(cofre, "getByIndex");

    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      configDe("produtos"),
      "DELETE",
      {},
      { id: "prod-1" },
    );

    expect(spyGetByIndex).toHaveBeenCalledWith(
      "product_variants",
      "by_product_id",
      "prod-1",
    );
    expect(await cofre.getById("products", "prod-1")).toBeUndefined();
    expect(await cofre.getById("products", "prod-2")).toMatchObject({
      id: "prod-2",
    });
    expect(
      await cofre.getByIndex("product_variants", "by_product_id", "prod-1"),
    ).toEqual([]);
    expect(await cofre.getAll("product_variants")).toEqual([
      { id: "var-3", productId: "prod-2", name: "Tamanho", value: "G" },
    ]);
    expect(spySetLastSync).toHaveBeenCalledWith("products");
    expect(spySetLastSync).toHaveBeenCalledWith("product_variants");
    expect(eventos).toEqual([
      expect.objectContaining({
        table: "produtos",
        store: "products",
        eventType: "DELETE",
      }),
    ]);
  });

  it.each([
    ["UPDATE com old vazio", "UPDATE" as const, {}],
    ["UPDATE com id no old", "UPDATE" as const, { id: "prod-soft" }],
    ["INSERT já excluído", "INSERT" as const, {}],
  ])(
    "soft-delete (%s) limpa o produto e todas as variantes filhas em product_variants",
    async (_rotulo, tipo, old) => {
      const cofre = criarCofreRealEmMemoria();
      await cofre.put("products", { id: "prod-soft", name: "Boné" });
      await cofre.putMany("product_variants", [
        { id: "var-a", productId: "prod-soft", name: "Cor", value: "Preto" },
        { id: "var-b", productId: "prod-soft", name: "Cor", value: "Branco" },
        { id: "var-outro", productId: "prod-vivo", name: "Cor", value: "Azul" },
      ]);

      await RealtimeSyncEngine._applyChangeAndNotify(
        cofre,
        configDe("produtos"),
        tipo,
        {
          id: "prod-soft",
          nome: "Boné",
          preco_venda: 39.9,
          estoque: 2,
          ativo: false,
          deleted_at: "2026-12-03T12:00:00Z",
        },
        old,
      );

      expect(await cofre.getById("products", "prod-soft")).toBeUndefined();
      expect(await cofre.getAll("product_variants")).toEqual([
        { id: "var-outro", productId: "prod-vivo", name: "Cor", value: "Azul" },
      ]);
      expect(eventos).toHaveLength(1);
      expect(eventos[0].eventType).toBe("DELETE");
      expect(eventos[0].store).toBe("products");
    },
  );

  it("é idempotente: repetir o DELETE do mesmo produto (ex.: replay de broadcast entre abas) não falha nem altera outros registros", async () => {
    const cofre = criarCofreRealEmMemoria();
    await cofre.put("products", { id: "prod-1", name: "Camiseta" });
    await cofre.putMany("product_variants", [
      { id: "var-1", productId: "prod-1", name: "Tamanho", value: "P" },
      { id: "var-2", productId: "prod-2", name: "Tamanho", value: "G" },
    ]);

    const config = configDe("produtos");
    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      config,
      "DELETE",
      {},
      { id: "prod-1" },
    );

    const spyDelete = vi.spyOn(cofre, "deleteById");
    const spySetLastSync = vi.spyOn(cofre, "setLastSync");

    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      config,
      "DELETE",
      {},
      { id: "prod-1" },
    );

    expect(spyDelete).toHaveBeenCalledExactlyOnceWith("products", "prod-1");
    expect(spySetLastSync).toHaveBeenCalledExactlyOnceWith("products");
    expect(await cofre.getAll("product_variants")).toEqual([
      { id: "var-2", productId: "prod-2", name: "Tamanho", value: "G" },
    ]);
  });

  it("DELETE de outra tabela (categorias) NÃO consulta nem apaga product_variants", async () => {
    const cofre = criarCofreRealEmMemoria();
    await cofre.put("categories", { id: "cat-1", name: "Moda" });
    await cofre.put("product_variants", {
      id: "var-1",
      productId: "cat-1",
      name: "Cor",
      value: "Azul",
    });

    const spyGetByIndex = vi.spyOn(cofre, "getByIndex");

    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      configDe("categorias"),
      "DELETE",
      {},
      { id: "cat-1" },
    );

    expect(spyGetByIndex).not.toHaveBeenCalled();
    expect(await cofre.getAll("product_variants")).toHaveLength(1);
  });
});
