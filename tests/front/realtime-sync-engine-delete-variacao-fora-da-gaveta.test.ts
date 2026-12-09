// @vitest-environment jsdom
//
// DELETE de uma variação num aparelho cujo cofre NUNCA gravou a gaveta
// "product_variants" (a carga inicial só grava "products"). Sem a variação na
// gaveta o motor não achava o produto e o outro aparelho seguia mostrando a
// variação apagada, com a soma antiga. A variação mora na lista do próprio
// produto, e é lá que se procura.
import { afterEach, describe, expect, it, vi } from "vitest";

import { DataVault } from "@/lib/dataVault";
import type { Product } from "@/types";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const { RealtimeSyncEngine, TABLE_CONFIGS } = await import(
  "@/lib/realtimeSyncEngine"
);

const copiar = <T>(v: T): T =>
  v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);

/** Cofre real sobre IDB em memória; só o que o DELETE usa. */
function criarCofre() {
  const lojas = new Map<string, Map<string, any>>();
  const lojaDe = (n: string) => {
    let l = lojas.get(n);
    if (!l) lojas.set(n, (l = new Map()));
    return l;
  };
  let fila = Promise.resolve();
  const db = {
    transaction(nome: string) {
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
              onsuccess: null as any,
            };
            tarefas.push(() => {
              req.result = copiar(loja.get(id));
              req.onsuccess?.();
            });
            return req;
          },
          getAll() {
            const req = { result: [] as unknown[], onsuccess: null as any };
            tarefas.push(() => {
              req.result = copiar([...loja.values()]);
              req.onsuccess?.();
            });
            return req;
          },
          put(registro: { id: string }) {
            const copia = copiar(registro);
            tarefas.push(() => {
              loja.set(copia.id, copia);
            });
          },
          delete(id: string) {
            const req = { onsuccess: null as any };
            tarefas.push(() => {
              loja.delete(id);
              req.onsuccess?.();
            });
            return req;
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

const variacao = (id: string, valor: string, estoque: number) => ({
  id,
  productId: "p-1",
  name: "Tamanho",
  value: valor,
  stockIncrement: estoque,
  active: true,
});

describe("realtimeSyncEngine — DELETE de variação que não está na gaveta product_variants", () => {
  afterEach(() => vi.restoreAllMocks());

  it("tira a variação do produto e refaz a soma, achando-a pela lista do produto", async () => {
    const cofre = criarCofre();
    await cofre.put("products", {
      id: "p-1",
      name: "Camiseta",
      stock: 7,
      estoqueDeBase: 0,
      variants: [variacao("v-p", "P", 2), variacao("v-m", "M", 5)],
    });
    // "product_variants" fica vazia de propósito.
    const eventos: { eventType: string; newRecord?: unknown }[] = [];
    const parar = RealtimeSyncEngine.onSync((ev) => eventos.push(ev));

    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      TABLE_CONFIGS.find((c) => c.table === "product_variants")!,
      "DELETE",
      {},
      { id: "v-m" },
    );
    parar();

    const produto = await cofre.getById<Product>("products", "p-1");
    expect(produto?.variants?.map((v) => v.id)).toEqual(["v-p"]);
    expect(produto?.stock).toBe(2);
    expect(
      eventos.some(
        (e) =>
          e.eventType === "UPDATE" && (e.newRecord as Product)?.stock === 2,
      ),
    ).toBe(true);
  });

  it("controle: DELETE de variação que nenhum produto tem não mexe nos produtos", async () => {
    const cofre = criarCofre();
    await cofre.put("products", {
      id: "p-1",
      name: "Camiseta",
      stock: 7,
      variants: [variacao("v-p", "P", 2), variacao("v-m", "M", 5)],
    });

    await RealtimeSyncEngine._applyChangeAndNotify(
      cofre,
      TABLE_CONFIGS.find((c) => c.table === "product_variants")!,
      "DELETE",
      {},
      { id: "v-inexistente" },
    );

    const produto = await cofre.getById<Product>("products", "p-1");
    expect(produto?.variants).toHaveLength(2);
    expect(produto?.stock).toBe(7);
  });
});
