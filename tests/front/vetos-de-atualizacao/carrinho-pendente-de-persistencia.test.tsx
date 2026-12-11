// @vitest-environment jsdom
/**
 * Defeito 2 da atualização do app instalado:
 * Enquanto `CartContext` segura a gravação em `localStorage` (`syncLocked` ou
 * `isInitialLoad` ativos durante boot frio lento ou pós-login em internet
 * fraca), um item recém-adicionado ao carrinho existe apenas em memória.
 * Sem `marcarOperacaoSensivel`, trocar para tela fora de `TELAS_DE_COMPRA` ou
 * minimizar o app acionava a recarga automática do `PWAUpdateManager` e fazia
 * o produto desaparecer sem aviso.
 *
 * Prova aqui:
 * 1) Pós-login (após a graça de 8 s já ter vencido): `addToCart` durante
 *    `syncFromDB` pendente veta a atualização na troca de tela e no
 *    `visibilitychange -> hidden`; quando `syncFromDB` conclui, o item é
 *    gravado em `localStorage`, o veto é liberado, o instalador instala no
 *    próximo ponto de parada e o item sobrevive ao reload.
 * 2) Boot frio lento (`authLoading=true` atrasando o início de `syncFromDB` e
 *    do `safetyTimeout` de 8 s além da graça do instalador): mesma proteção
 *    até o `safetyTimeout` destravar e gravar o item em `localStorage`.
 * 3) Limpeza sem vazamento: `clearCart`, logout e unmount soltam a marca
 *    imediatamente.
 */
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import { JANELA_DE_CONSULTA_MS } from "@/lib/atualizacao/coordenacao-entre-abas";
import { definirEstadoDaAtualizacao } from "@/lib/atualizacao/estado-da-atualizacao";
import {
  GRACA_DE_INICIALIZACAO_MS,
  useInstaladorNoPontoDeParada,
} from "@/lib/atualizacao/instalador";
import {
  haOperacaoSensivel,
  motivosDeOperacaoSensivel,
} from "@/lib/atualizacao/operacao-sensivel";
import { limparRecargaPendente } from "@/lib/atualizacao/recarga-pendente";
import { definirAvaliadorDeMomentoSeguro } from "@/lib/atualizacao/veto-de-recarga";
import type { CartItem, Product } from "@/types";
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "../duble-consulta-paginada";
import { adiar } from "./apoio";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type RespostaDb = { data: unknown[]; error: unknown };

const mundo = vi.hoisted(() => ({
  user: null as null | { id: string },
  authLoading: false,
  dbItems: [] as Record<string, unknown>[],
  segurarDbItems: false,
  dbItemsAdiado: null as null | ReturnType<typeof adiar<RespostaDb>>,
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.user, loading: mundo.authLoading }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    success: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => {
          if (tabela === "cart_items") {
            if (mundo.segurarDbItems) {
              const pendente = adiar<RespostaDb>();
              mundo.dbItemsAdiado = pendente;
              return pendente.promessa;
            }
            return Promise.resolve({
              data: mundo.dbItems.slice(),
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        },
        in: comPaginacao((_col: string, ids: string[]) => {
          if (tabela === "product_variants") {
            return Promise.resolve({ data: [], error: null });
          }
          return Promise.resolve({
            data: ids.map((id) => ({
              id,
              nome: `Produto ${id}`,
              preco_venda: 25,
              estoque: 10,
              ativo: true,
              imagens: [],
            })),
            error: null,
          });
        }),
      }),
    }),
    auth: {
      getSession: async () => ({
        data: { session: mundo.user ? { user: mundo.user } : null },
      }),
    },
    rpc: vi.fn(async () => ({ error: null })),
    channel: () => {
      const canal = {
        on: () => canal,
        subscribe: () => canal,
      };
      return canal;
    },
    removeChannel: async () => "ok",
  },
}));

class CanalDeTeste {
  static todos: CanalDeTeste[] = [];
  nome: string;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  fechado = false;
  constructor(nome: string) {
    this.nome = nome;
    CanalDeTeste.todos.push(this);
  }
  postMessage(dado: unknown) {
    for (const outro of CanalDeTeste.todos) {
      if (outro !== this && !outro.fechado && outro.nome === this.nome) {
        outro.onmessage?.({ data: dado });
      }
    }
  }
  close() {
    this.fechado = true;
  }
}

function criarStorage(mapa: Map<string, string>) {
  return {
    getItem: (chave: string) => mapa.get(chave) ?? null,
    setItem: (chave: string, valor: string) => {
      mapa.set(chave, String(valor));
    },
    removeItem: (chave: string) => {
      mapa.delete(chave);
    },
    clear: () => mapa.clear(),
    get length() {
      return mapa.size;
    },
    key: (indice: number) => Array.from(mapa.keys()).at(indice) ?? null,
  };
}

function produto(id: string): Product {
  return {
    id,
    name: `Produto ${id}`,
    description: "",
    price: 25,
    images: [],
    category: "geral",
    stock: 10,
    sold: 0,
    isActive: true,
    isBestseller: false,
    freeShipping: false,
    createdAt: new Date(0).toISOString(),
  };
}

function itensSalvosNoStorage(armazem: Map<string, string>): CartItem[] {
  for (const valor of armazem.values()) {
    try {
      const lido = JSON.parse(valor) as unknown;
      if (
        Array.isArray(lido) &&
        lido.every(
          (item) =>
            typeof item === "object" &&
            item !== null &&
            "product" in item &&
            "quantity" in item,
        )
      ) {
        return lido as CartItem[];
      }
    } catch {
      // ignora chaves de outros módulos
    }
  }
  return [];
}

let carrinhoAtual: ReturnType<typeof useCartContext>;

function SondaDoCarrinho() {
  const ctx = useCartContext();
  useEffect(() => {
    carrinhoAtual = ctx;
  }, [ctx]);
  return null;
}

function InstaladorDeAtualizacao({
  view,
  instalar,
}: {
  readonly view: string;
  readonly instalar: () => void;
}) {
  useInstaladorNoPontoDeParada({
    ativo: true,
    modo: "instalar",
    alvo: "2.0.0-sha.novo",
    origem: "1.0.0-sha.velho",
    versaoNova: "2.0.0",
    view,
    adminDirty: false,
    instalar,
    gracaDeInicializacaoMs: GRACA_DE_INICIALIZACAO_MS,
    fabricaDeCanal: (nome) => new CanalDeTeste(nome),
  });
  return null;
}

describe("CartContext — item pendente de persistência local veta recarga automática de atualização", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let local: Map<string, string>;
  let sessao: Map<string, string>;
  let visibilidade: "visible" | "hidden";
  let visibilidadeOriginal: PropertyDescriptor | undefined;
  let onLineOriginal: boolean;
  let instalar: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    CanalDeTeste.todos = [];
    local = new Map();
    sessao = new Map();
    vi.stubGlobal("localStorage", criarStorage(local));
    vi.stubGlobal("sessionStorage", criarStorage(sessao));
    vi.stubGlobal("BroadcastChannel", CanalDeTeste);
    visibilidade = "visible";
    visibilidadeOriginal = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibilidade,
    });
    onLineOriginal = navigator.onLine;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    });
    mundo.user = null;
    mundo.authLoading = false;
    mundo.dbItems = [];
    mundo.segurarDbItems = false;
    mundo.dbItemsAdiado = null;
    instalar = vi.fn();

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    definirAvaliadorDeMomentoSeguro(null);
    limparRecargaPendente();
    definirEstadoDaAtualizacao({ fase: "nenhuma", versaoNova: null });
    if (visibilidadeOriginal) {
      Object.defineProperty(document, "visibilityState", visibilidadeOriginal);
    } else {
      Reflect.deleteProperty(document, "visibilityState");
    }
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => onLineOriginal,
    });
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderizar(view: string) {
    await act(async () => {
      raiz.render(
        <CartProvider>
          <SondaDoCarrinho />
          <InstaladorDeAtualizacao view={view} instalar={instalar} />
        </CartProvider>,
      );
    });
  }

  async function esperarConsultaDeAbas() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(JANELA_DE_CONSULTA_MS + 50);
    });
  }

  it("Cenário A (pós-login): addToCart durante syncFromDB lento veta atualização até gravar em localStorage e preserva o item no reload", async () => {
    // 1. Visitante navega por mais de 8 s: a graça de inicialização já venceu.
    await renderizar("product-detail");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GRACA_DE_INICIALIZACAO_MS + 100);
    });
    expect(instalar).not.toHaveBeenCalled();

    // 2. Faz login em internet fraca: userId muda, religa isInitialLoad/syncLocked
    //    e segura syncFromDB.
    mundo.user = { id: "u1" };
    mundo.segurarDbItems = true;
    await renderizar("product-detail");
    expect(mundo.dbItemsAdiado).not.toBeNull();

    // 3. Adiciona produto antes da leitura do banco terminar: ainda não grava
    //    em localStorage, mas marca operação sensível imediatamente.
    await act(async () => {
      carrinhoAtual.addToCart(produto("p1"), 2);
    });
    expect(itensSalvosNoStorage(local)).toEqual([]);
    expect(haOperacaoSensivel()).toBe(true);
    expect(motivosDeOperacaoSensivel()).toContain(
      "carrinho-pendente-de-persistencia",
    );

    // 4. Troca para tela fora de TELAS_DE_COMPRA e minimiza o app:
    //    a atualização NÃO pode recarregar enquanto o item está só em memória.
    await renderizar("favorites");
    await esperarConsultaDeAbas();
    expect(instalar).not.toHaveBeenCalled();

    visibilidade = "hidden";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await esperarConsultaDeAbas();
    expect(instalar).not.toHaveBeenCalled();

    // 5. Volta a ficar visível (o CartContext refaz a leitura pendente) e
    //    syncFromDB conclui trazendo item remoto: grava a união em localStorage
    //    e libera o veto.
    visibilidade = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      mundo.dbItemsAdiado?.resolver({
        data: [
          {
            product_id: "pRemoto",
            variant_id: "",
            quantity: 1,
            updated_at: new Date().toISOString(),
          },
        ],
        error: null,
      });
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(haOperacaoSensivel()).toBe(false);
    expect(
      itensSalvosNoStorage(local)
        .map((item) => [item.product.id, item.quantity])
        .sort(),
    ).toEqual([
      ["p1", 2],
      ["pRemoto", 1],
    ]);

    // 6. Agora, no próximo ponto de parada seguro, a atualização instala — e
    //    ao reabrir o app com o mesmo localStorage, o item está preservado.
    await renderizar("home");
    await esperarConsultaDeAbas();
    expect(instalar).toHaveBeenCalledTimes(1);

    act(() => {
      raiz.unmount();
    });
    mundo.segurarDbItems = true;
    raiz = createRoot(hospedeiro);
    await renderizar("home");
    expect(
      carrinhoAtual.cart.map((item) => [item.product.id, item.quantity]).sort(),
    ).toEqual([
      ["p1", 2],
      ["pRemoto", 1],
    ]);
  });

  it("Cenário B (boot frio lento com authLoading): veta recarga após os 8 s do instalador até o safetyTimeout gravar em localStorage", async () => {
    mundo.user = { id: "u1" };
    mundo.authLoading = true;
    mundo.segurarDbItems = true;

    await renderizar("product-detail");
    // authLoading demora 5 s antes de liberar o safetyTimeout de 8 s do carrinho.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    mundo.authLoading = false;
    await renderizar("product-detail");

    // Mais 3,5 s: graça de 8 s do instalador já venceu, mas syncLocked segue true.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });

    // Adiciona item e já navega para a vitrine (fora de TELAS_DE_COMPRA).
    await act(async () => {
      carrinhoAtual.addToCart(produto("p2"), 1);
    });
    expect(haOperacaoSensivel()).toBe(true);
    expect(itensSalvosNoStorage(local)).toEqual([]);

    await renderizar("home");
    await esperarConsultaDeAbas();
    expect(instalar).not.toHaveBeenCalled();

    // Quando o safetyTimeout de 8 s do CartContext destrava, grava no disco e
    // libera o veto para a próxima troca de tela.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(haOperacaoSensivel()).toBe(false);
    expect(itensSalvosNoStorage(local).map((item) => item.product.id)).toEqual([
      "p2",
    ]);

    await renderizar("profile");
    await esperarConsultaDeAbas();
    expect(instalar).toHaveBeenCalledTimes(1);
  });

  it("sem vazamento: clearCart, logout e unmount soltam a marca imediatamente durante carga travada", async () => {
    mundo.user = { id: "u1" };
    mundo.segurarDbItems = true;
    await renderizar("product-detail");

    // 1) clearCart solta a marca
    await act(async () => {
      carrinhoAtual.addToCart(produto("p1"), 1);
    });
    expect(haOperacaoSensivel()).toBe(true);

    await act(async () => {
      carrinhoAtual.clearCart({ silencioso: true });
    });
    expect(haOperacaoSensivel()).toBe(false);

    // 2) logout solta a marca
    await act(async () => {
      carrinhoAtual.addToCart(produto("p2"), 1);
    });
    expect(haOperacaoSensivel()).toBe(true);

    mundo.user = null;
    await renderizar("product-detail");
    expect(haOperacaoSensivel()).toBe(false);

    // 3) unmount solta a marca
    mundo.user = { id: "u2" };
    mundo.segurarDbItems = true;
    await renderizar("product-detail");
    await act(async () => {
      carrinhoAtual.addToCart(produto("p3"), 1);
    });
    expect(haOperacaoSensivel()).toBe(true);

    act(() => {
      raiz.unmount();
    });
    expect(haOperacaoSensivel()).toBe(false);
    // Evita unmount duplo no afterEach.
    raiz = createRoot(hospedeiro);
  });
});
