// @vitest-environment jsdom
//
// T53-06 — Teto LRU em memória RAM (`LIMITE_EM_MEMORIA = 50`) nos 3 Maps de
// cache por produto:
//  1. `memoryReviewsCache` (`src/lib/cache-de-avaliacoes.ts`)
//  2. `memoryQuestionsCache` (`src/lib/cache-de-perguntas.ts`)
//  3. `memoryRecsCache` (`src/hooks/useRecomendacoesDeProduto.ts`)
//
// Todos devem manter no máximo 50 entradas em RAM, renovar a posição LRU em
// leitura (`get`) e escrita (`set`), respeitar o teto inclusive ao hidratar do
// `localStorage`, e preservar o teto de disco (`LIMITE_DE_COPIAS = 20`).
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Question } from "@/hooks/useQuestions";
import {
  esquecerAvaliacoesGuardadas,
  getReviewsCache,
  updateReviewsCache,
} from "@/lib/cache-de-avaliacoes";
import {
  esquecerPerguntasGuardadas,
  getQuestionsCache,
  updateQuestionsCache,
} from "@/lib/cache-de-perguntas";
import {
  LIMITE_DE_COPIAS,
  PREFIXO_DE_AVALIACOES,
  PREFIXO_DE_PERGUNTAS,
  PREFIXO_DE_RECOMENDACOES,
} from "@/lib/copias-por-produto";
import type { Product, Review } from "@/types";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TETO_RAM = 50;

function criarStorageFake() {
  const mapa = new Map<string, string>();
  return {
    mapa,
    storage: {
      getItem: (chave: string) => mapa.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        mapa.set(chave, valor);
      },
      removeItem: (chave: string) => {
        mapa.delete(chave);
      },
      clear: () => mapa.clear(),
      key: (indice: number) => [...mapa.keys()].at(indice) ?? null,
      get length() {
        return mapa.size;
      },
    },
  };
}

const avaliacao = (productId: string): Review => ({
  id: `rev-${productId}`,
  productId,
  customerName: "Cliente",
  rating: 5,
  comment: "Ótimo",
  verified: true,
  helpful: 0,
  createdAt: "2026-12-01T10:00:00Z",
});

const pergunta = (productId: string): Question => ({
  id: `q-${productId}`,
  productId,
  customerName: "Cliente",
  question: "Tem garantia?",
  createdAt: "2026-12-01T10:00:00Z",
  answers: [],
});

const produtoRec = (id: string) =>
  ({ id, name: `Rec ${id}`, price: 25 }) as unknown as Product;

describe("T53-06 — LRU limitado a 50 entradas em RAM", () => {
  let armazem: ReturnType<typeof criarStorageFake>;

  beforeEach(() => {
    armazem = criarStorageFake();
    vi.stubGlobal("localStorage", armazem.storage);
    esquecerAvaliacoesGuardadas();
    esquecerPerguntasGuardadas();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    esquecerAvaliacoesGuardadas();
    esquecerPerguntasGuardadas();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("memoryReviewsCache (cache-de-avaliacoes.ts)", () => {
    it("inserir 60 produtos mantém 50 em RAM, descarta os 10 mais antigos e preserva o lido recentemente", () => {
      for (let i = 1; i <= TETO_RAM; i++) {
        updateReviewsCache(`rev-${i}`, [avaliacao(`rev-${i}`)]);
      }

      // Leitura pura renova rev-1 para a ponta mais recente do LRU.
      expect(getReviewsCache("rev-1")?.[0]?.id).toBe("rev-rev-1");

      // Mais 10 produtos: devem sair rev-2 .. rev-11.
      for (let i = TETO_RAM + 1; i <= TETO_RAM + 10; i++) {
        updateReviewsCache(`rev-${i}`, [avaliacao(`rev-${i}`)]);
      }

      // Teto de localStorage segue em LIMITE_DE_COPIAS (20).
      const chavesDisco = [...armazem.mapa.keys()].filter((k) =>
        k.startsWith(PREFIXO_DE_AVALIACOES),
      );
      expect(chavesDisco).toHaveLength(LIMITE_DE_COPIAS);

      // Limpa o disco para provar EXCLUSIVAMENTE o que sobrou na RAM.
      armazem.storage.clear();

      for (let i = 2; i <= 11; i++) {
        expect(getReviewsCache(`rev-${i}`)).toBeNull();
      }
      expect(getReviewsCache("rev-1")?.[0]?.id).toBe("rev-rev-1");
      for (let i = 12; i <= TETO_RAM + 10; i++) {
        expect(getReviewsCache(`rev-${i}`)?.[0]?.id).toBe(`rev-rev-${i}`);
      }
    });

    it("hidratação do localStorage com RAM cheia respeita o teto de 50 e lista vazia [] renova LRU", () => {
      updateReviewsCache("rev-vazia", []);
      for (let i = 2; i <= TETO_RAM; i++) {
        updateReviewsCache(`rev-${i}`, [avaliacao(`rev-${i}`)]);
      }
      // Leitura de lista vazia renova sua posição LRU.
      expect(getReviewsCache("rev-vazia")).toEqual([]);

      // Hidratação vinda do disco (51ª entrada) precisa despejar rev-2 (mais antiga).
      armazem.storage.setItem(
        `${PREFIXO_DE_AVALIACOES}rev-disco`,
        JSON.stringify([avaliacao("rev-disco")]),
      );
      expect(getReviewsCache("rev-disco")?.[0]?.id).toBe("rev-rev-disco");

      armazem.storage.clear();
      expect(getReviewsCache("rev-2")).toBeNull();
      expect(getReviewsCache("rev-vazia")).toEqual([]);
      expect(getReviewsCache("rev-disco")?.[0]?.id).toBe("rev-rev-disco");
    });
  });

  describe("memoryQuestionsCache (cache-de-perguntas.ts)", () => {
    it("inserir 60 produtos mantém 50 em RAM, descarta os 10 mais antigos e renova LRU na leitura", () => {
      for (let i = 1; i <= TETO_RAM; i++) {
        updateQuestionsCache(`q-${i}`, undefined, [pergunta(`q-${i}`)]);
      }

      // Leitura pura renova q-1.
      expect(getQuestionsCache("q-1", undefined)?.[0]?.id).toBe("q-q-1");

      for (let i = TETO_RAM + 1; i <= TETO_RAM + 10; i++) {
        updateQuestionsCache(`q-${i}`, undefined, [pergunta(`q-${i}`)]);
      }

      const chavesDisco = [...armazem.mapa.keys()].filter((k) =>
        k.startsWith(PREFIXO_DE_PERGUNTAS),
      );
      expect(chavesDisco).toHaveLength(LIMITE_DE_COPIAS);

      armazem.storage.clear();

      for (let i = 2; i <= 11; i++) {
        expect(getQuestionsCache(`q-${i}`, undefined)).toBeNull();
      }
      expect(getQuestionsCache("q-1", undefined)?.[0]?.id).toBe("q-q-1");
      for (let i = 12; i <= TETO_RAM + 10; i++) {
        expect(getQuestionsCache(`q-${i}`, undefined)?.[0]?.id).toBe(
          `q-q-${i}`,
        );
      }
    });

    it("hidratação do localStorage respeita o teto de 50 e separa chaves por conta sem estourar o limite", () => {
      updateQuestionsCache("q-vazia", "conta-a", []);
      for (let i = 2; i <= TETO_RAM; i++) {
        updateQuestionsCache(`q-${i}`, "conta-a", [pergunta(`q-${i}`)]);
      }
      expect(getQuestionsCache("q-vazia", "conta-a")).toEqual([]);

      // Hidratação de chave pública pelo disco ocupa a 51ª vaga e despeja q-2.
      armazem.storage.setItem(
        `${PREFIXO_DE_PERGUNTAS}q-disco:pub`,
        JSON.stringify([pergunta("q-disco")]),
      );
      expect(getQuestionsCache("q-disco", undefined)?.[0]?.id).toBe(
        "q-q-disco",
      );

      armazem.storage.clear();
      expect(getQuestionsCache("q-2", "conta-a")).toBeNull();
      expect(getQuestionsCache("q-vazia", "conta-a")).toEqual([]);
      expect(getQuestionsCache("q-vazia", undefined)).toBeNull();
      expect(getQuestionsCache("q-disco", undefined)?.[0]?.id).toBe(
        "q-q-disco",
      );
    });
  });

  describe("memoryRecsCache (useRecomendacoesDeProduto.ts)", () => {
    let raiz: Root;
    let hospedeiro: HTMLDivElement;
    type HookMod = typeof import("@/hooks/useRecomendacoesDeProduto");
    let useRecomendacoesDeProduto: HookMod["useRecomendacoesDeProduto"];

    beforeEach(async () => {
      vi.resetModules();
      ({ useRecomendacoesDeProduto } = await import(
        "@/hooks/useRecomendacoesDeProduto"
      ));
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

    it("inserir 60 produtos mantém 50 em RAM, renova LRU em leitura pura e preserva teto de 20 no disco", async () => {
      const buscar = vi.fn(async (id: string) => [produtoRec(`item-${id}`)]);
      let ultimoEstado:
        | ReturnType<typeof useRecomendacoesDeProduto>
        | undefined;

      function Sonda({
        id,
        visivel,
      }: Readonly<{ id: string; visivel: boolean }>) {
        const estado = useRecomendacoesDeProduto(id, visivel, buscar);
        useEffect(() => {
          ultimoEstado = estado;
        });
        return null;
      }

      // 1. Popula 50 produtos em RAM + disco.
      for (let i = 1; i <= TETO_RAM; i++) {
        await act(async () => {
          raiz.render(<Sonda key={`pop-${i}`} id={`rec-${i}`} visivel />);
          await Promise.resolve();
          await Promise.resolve();
        });
      }

      // 2. Leitura pura de rec-1 (visivel=false: chama só getRecsCache, sem updateRecsCache).
      await act(async () => {
        raiz.render(<Sonda key="touch-1" id="rec-1" visivel={false} />);
      });
      expect(ultimoEstado?.recomendacoes.map((p) => p.id)).toEqual([
        "item-rec-1",
      ]);

      // 3. Popula mais 10 produtos (51..60): devem sair rec-2 .. rec-11 da RAM.
      for (let i = TETO_RAM + 1; i <= TETO_RAM + 10; i++) {
        await act(async () => {
          raiz.render(<Sonda key={`pop-${i}`} id={`rec-${i}`} visivel />);
          await Promise.resolve();
          await Promise.resolve();
        });
      }

      // Disco permanece em LIMITE_DE_COPIAS (20).
      const chavesDisco = [...armazem.mapa.keys()].filter((k) =>
        k.startsWith(PREFIXO_DE_RECOMENDACOES),
      );
      expect(chavesDisco).toHaveLength(LIMITE_DE_COPIAS);

      // Limpa disco para observar EXCLUSIVAMENTE memoryRecsCache.
      armazem.storage.clear();

      for (let i = 2; i <= 11; i++) {
        await act(async () => {
          raiz.render(
            <Sonda key={`chk-out-${i}`} id={`rec-${i}`} visivel={false} />,
          );
        });
        expect(ultimoEstado?.recomendacoes).toEqual([]);
        expect(ultimoEstado?.consultado).toBe(false);
      }

      for (const i of [
        1,
        ...Array.from({ length: 49 }, (_, idx) => idx + 12),
      ]) {
        await act(async () => {
          raiz.render(
            <Sonda key={`chk-in-${i}`} id={`rec-${i}`} visivel={false} />,
          );
        });
        expect(ultimoEstado?.recomendacoes.map((p) => p.id)).toEqual([
          `item-rec-${i}`,
        ]);
        expect(ultimoEstado?.consultado).toBe(true);
        expect(ultimoEstado?.carregando).toBe(false);
      }
    });

    it("hidratação do localStorage respeita o teto de 50 em RAM", async () => {
      const buscar = vi.fn(async (id: string) => [produtoRec(`item-${id}`)]);
      let ultimoEstado:
        | ReturnType<typeof useRecomendacoesDeProduto>
        | undefined;

      function Sonda({
        id,
        visivel,
      }: Readonly<{ id: string; visivel: boolean }>) {
        const estado = useRecomendacoesDeProduto(id, visivel, buscar);
        useEffect(() => {
          ultimoEstado = estado;
        });
        return null;
      }

      for (let i = 1; i <= TETO_RAM; i++) {
        await act(async () => {
          raiz.render(<Sonda key={`hid-${i}`} id={`rec-${i}`} visivel />);
          await Promise.resolve();
          await Promise.resolve();
        });
      }

      // Coloca uma 51ª entrada só no disco e hidrata via leitura (visivel=false).
      armazem.storage.setItem(
        `${PREFIXO_DE_RECOMENDACOES}rec-disco`,
        JSON.stringify([produtoRec("item-rec-disco")]),
      );
      await act(async () => {
        raiz.render(<Sonda key="hid-disco" id="rec-disco" visivel={false} />);
      });
      expect(ultimoEstado?.recomendacoes.map((p) => p.id)).toEqual([
        "item-rec-disco",
      ]);

      armazem.storage.clear();

      // rec-1 (mais antigo) deve ter sido despejado da RAM; rec-disco permanece.
      await act(async () => {
        raiz.render(<Sonda key="chk-rec-1" id="rec-1" visivel={false} />);
      });
      expect(ultimoEstado?.recomendacoes).toEqual([]);
      expect(ultimoEstado?.consultado).toBe(false);

      await act(async () => {
        raiz.render(
          <Sonda key="chk-rec-disco" id="rec-disco" visivel={false} />,
        );
      });
      expect(ultimoEstado?.recomendacoes.map((p) => p.id)).toEqual([
        "item-rec-disco",
      ]);
    });
  });
});
