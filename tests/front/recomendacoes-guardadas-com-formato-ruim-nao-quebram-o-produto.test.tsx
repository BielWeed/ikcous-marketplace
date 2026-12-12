// @vitest-environment jsdom
//
// O cache de recomendações por produto (`ikcous_recs_v2_cache_<produto>`) fica
// no aparelho e é preservado pela recuperação do app (prefixo `ikcous_`).
// Sem validação, `JSON.parse` devolvia string, objeto ou `[null]` e o render
// de `ProductView.tsx` quebrava em loop ao acessar `recomendado.id`.
//
// Agora formato inválido vale como "sem cache": `getRecsCache` devolve `null`
// e apaga a chave do `localStorage` (e da memória).
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PREFIXO_DE_RECOMENDACOES } from "@/lib/copias-por-produto";
import type { Product } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarLocalStorageFake() {
  const armazem = new Map<string, string>();
  return {
    getItem: (chave: string) => armazem.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      armazem.set(chave, valor);
    },
    removeItem: (chave: string) => {
      armazem.delete(chave);
    },
    clear: () => {
      armazem.clear();
    },
    key: (index: number) => Array.from(armazem.keys()).at(index) ?? null,
    get length() {
      return armazem.size;
    },
  };
}

const PRODUTO = "prod-bolsa";
const CHAVE = `${PREFIXO_DE_RECOMENDACOES}${PRODUTO}`;

const RECOMENDADO = {
  id: "rec-1",
  name: "Bolsa Transversal",
  price: 120,
} as unknown as Product;

const FORMATOS_RUINS: [string, string][] = [
  ["JSON quebrado ('corrompido')", "corrompido"],
  ["string JSON ('corrompido')", JSON.stringify("corrompido")],
  ["null dentro da lista", JSON.stringify([null])],
  ["objeto vazio", JSON.stringify({})],
  ["número", JSON.stringify(123)],
  ["null", JSON.stringify(null)],
  ["objeto sem id", JSON.stringify([{}])],
  ["objeto com id numérico", JSON.stringify([{ id: 42, name: "X" }])],
  ["lista dentro da lista", JSON.stringify([[]])],
];

describe("recomendações guardadas com formato ruim não quebram a página do produto", () => {
  let storage: ReturnType<typeof criarLocalStorageFake>;
  type HookMod = typeof import("@/hooks/useRecomendacoesDeProduto");
  let getRecsCache: HookMod["getRecsCache"];
  let useRecomendacoesDeProduto: HookMod["useRecomendacoesDeProduto"];

  beforeEach(async () => {
    storage = criarLocalStorageFake();
    vi.stubGlobal("localStorage", storage);
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Módulo novo: `memoryRecsCache` começa vazio em cada teste.
    vi.resetModules();
    ({ getRecsCache, useRecomendacoesDeProduto } = await import(
      "@/hooks/useRecomendacoesDeProduto"
    ));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(FORMATOS_RUINS)(
    "%s: getRecsCache devolve null e a chave some",
    (_nome, bruto) => {
      storage.setItem(CHAVE, bruto);

      expect(getRecsCache(PRODUTO)).toBeNull();
      expect(storage.getItem(CHAVE)).toBeNull();
      // Nem a memória guarda o lixo: a segunda leitura também é "sem cache".
      expect(getRecsCache(PRODUTO)).toBeNull();
    },
  );

  it("lista válida com id string continua voltando igual e preserva a chave", () => {
    storage.setItem(CHAVE, JSON.stringify([RECOMENDADO]));

    expect(getRecsCache(PRODUTO)).toEqual([RECOMENDADO]);
    expect(storage.getItem(CHAVE)).not.toBeNull();
  });

  describe("hook useRecomendacoesDeProduto (consumido por ProductView)", () => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;

    beforeEach(() => {
      hospedeiro = document.createElement("div");
      document.body.appendChild(hospedeiro);
      raiz = createRoot(hospedeiro);
    });

    afterEach(async () => {
      await act(async () => {
        raiz.unmount();
      });
      hospedeiro.remove();
    });

    it.each([
      ["corrompido (JSON quebrado)", "corrompido"],
      ["string JSON corrompido", JSON.stringify("corrompido")],
      ["[null]", JSON.stringify([null])],
    ])(
      "%s: hook devolve lista vazia, apaga a chave e .filter por id não lança",
      async (_nome, bruto) => {
        storage.setItem(CHAVE, bruto);
        const aoAtualizar =
          vi.fn<
            (estado: ReturnType<HookMod["useRecomendacoesDeProduto"]>) => void
          >();
        const buscar = vi.fn(() => new Promise<Product[]>(() => {}));

        function Sonda() {
          aoAtualizar(useRecomendacoesDeProduto(PRODUTO, true, buscar));
          return null;
        }

        await act(async () => {
          raiz.render(<Sonda />);
        });

        const capturado = aoAtualizar.mock.lastCall?.[0];
        expect(storage.getItem(CHAVE)).toBeNull();
        expect(Array.isArray(capturado?.recomendacoes)).toBe(true);
        expect(capturado?.recomendacoes).toEqual([]);
        expect(capturado?.carregando).toBe(true);
        expect(capturado?.consultado).toBe(false);
        expect(() =>
          capturado?.recomendacoes.filter(
            (recomendado) => recomendado.id === "rec-1",
          ),
        ).not.toThrow();
      },
    );
  });
});
