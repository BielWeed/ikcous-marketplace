// @vitest-environment jsdom
//
// Lote T53-D (T53-07): leitura REST do carrinho (`cart_items` e
// `lerProdutosEVariacoes` — `vw_produtos_public` / `product_variants`) sob
// prazo seguro (`PRAZO_LEITURA_DO_CARRINHO_MS = 15_000 ms`) e guarda
// `!superada()` no `catch` de `syncFromDB`.
//
// Problema real: se `cart_items`, `vw_produtos_public` ou `product_variants`
// ficar pendurado (TCP half-open), o `safetyTimeout` de 8 s destrava a tela
// (`isLoading = false`), mas sem prazo na promessa o `catch` nunca executava e
// `agendarReleitura()` nunca iniciava o backoff automático — o carrinho ficava
// preso em `remotoMesclado = false` até ação manual/evento externo.
import { CartProvider, useCartContext } from "@/contexts/CartContext";
import type { Product } from "@/types";
import { StrictMode, act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { comPaginacao } from "./duble-consulta-paginada";

type Linha = Record<string, unknown>;
type Resposta = { data: Linha[] | null; error: unknown };
type Deferred<T> = {
  promise: Promise<T>;
  resolve: (valor: T) => void;
  reject: (erro: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (valor: T) => void;
  let reject!: (erro: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const PRAZO_LEITURA_MS = 15_000;
const T = 1_760_000_000_000;
const SALVO = "prod-salvo-na-conta";
const DO_CONVIDADO = "prod-do-convidado";
const DE_OUTRA_LEITURA = "prod-antigo-descartado";

const mundo = vi.hoisted(() => ({
  usuario: null as null | { id: string },
  itensNoBanco: [] as Linha[],
  catalogo: [] as Linha[],
  variantes: [] as Linha[],
  filaCartItems: [] as Array<() => Promise<Resposta>>,
  filaProdutos: [] as Array<() => Promise<Resposta>>,
  filaVariantes: [] as Array<() => Promise<Resposta>>,
  semprePendurarCartItems: false,
  leiturasCartItems: 0,
  leiturasProdutos: 0,
  leiturasVariantes: 0,
  rpc: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mundo.usuario, loading: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { shippingFee: 0, freeShippingMin: 0 } }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));
vi.mock("sonner", () => ({
  toast: {
    error: mundo.toastError,
    success: vi.fn(),
    info: mundo.toastInfo,
    warning: mundo.toastWarning,
  },
}));
vi.mock("@/lib/catalogo-do-carrinho", () => ({
  montarCatalogo: () => ({}),
  aplicarCatalogoAoCarrinho: (itens: unknown[]) => itens,
  avisosDoCarrinho: async () => [],
}));
vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: () => {
          mundo.leiturasCartItems += 1;
          const roteiro = mundo.filaCartItems.shift();
          if (roteiro) return roteiro();
          if (mundo.semprePendurarCartItems) {
            return new Promise<Resposta>(() => {});
          }
          return Promise.resolve({
            data: mundo.itensNoBanco.slice(),
            error: null,
          });
        },
        in: comPaginacao(() => {
          if (tabela === "vw_produtos_public") {
            mundo.leiturasProdutos += 1;
            const roteiro = mundo.filaProdutos.shift();
            if (roteiro) return roteiro();
            return Promise.resolve({
              data: mundo.catalogo.slice(),
              error: null,
            });
          }
          if (tabela === "product_variants") {
            mundo.leiturasVariantes += 1;
            const roteiro = mundo.filaVariantes.shift();
            if (roteiro) return roteiro();
            return Promise.resolve({
              data: mundo.variantes.slice(),
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        }),
      }),
    }),
    auth: {
      getSession: async () => ({
        data: { session: mundo.usuario ? { user: mundo.usuario } : null },
      }),
    },
    rpc: mundo.rpc,
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: async () => {},
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function produto(id: string): Product {
  return {
    id,
    name: id,
    price: 10,
    images: [],
    stock: 10,
  } as unknown as Product;
}

function linhaDoCatalogo(id: string): Linha {
  return {
    id,
    nome: id,
    preco_venda: 10,
    estoque: 10,
    ativo: true,
    imagens: [],
    categoria: "geral",
  };
}

function linhaDoBanco(productId: string, quantity: number): Linha {
  return {
    product_id: productId,
    variant_id: "",
    quantity,
    updated_at: new Date(T).toISOString(),
  };
}

let ctxAtual!: ReturnType<typeof useCartContext>;
function Sonda() {
  const ctx = useCartContext();
  useEffect(() => {
    ctxAtual = ctx;
  }, [ctx]);
  return null;
}

const quantidades = () =>
  Object.fromEntries(ctxAtual.cart.map((i) => [i.product.id, i.quantity]));

function ultimaGravacao(): Record<string, number> {
  const chamada = mundo.rpc.mock.calls.at(-1);
  expect(chamada).toBeDefined();
  expect(chamada?.at(0)).toBe("sync_cart_atomic");
  const itens = (chamada?.at(1) as { p_cart_items: Linha[] }).p_cart_items;
  return Object.fromEntries(
    itens.map((i) => [i.product_id as string, i.quantity as number]),
  );
}

describe("CartContext — leitura REST do carrinho sem resposta tem prazo e guarda !superada()", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);

    mundo.usuario = null;
    mundo.itensNoBanco = [linhaDoBanco(SALVO, 2)];
    mundo.catalogo = [
      linhaDoCatalogo(SALVO),
      linhaDoCatalogo(DO_CONVIDADO),
      linhaDoCatalogo(DE_OUTRA_LEITURA),
    ];
    mundo.variantes = [];
    mundo.filaCartItems = [];
    mundo.filaProdutos = [];
    mundo.filaVariantes = [];
    mundo.semprePendurarCartItems = false;
    mundo.leiturasCartItems = 0;
    mundo.leiturasProdutos = 0;
    mundo.leiturasVariantes = 0;
    mundo.rpc.mockResolvedValue({ error: null });

    const valores = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => valores.get(k) ?? null,
      setItem: (k: string, v: string) => void valores.set(k, v),
      removeItem: (k: string) => void valores.delete(k),
      clear: () => void valores.clear(),
    });
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage = null;
        postMessage() {}
        close() {}
      },
    );

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderizar() {
    await act(async () => {
      raiz.render(
        <CartProvider>
          <Sonda />
        </CartProvider>,
      );
    });
  }

  async function avancar(ms: number) {
    let restante = ms;
    while (restante > 0) {
      const passo = Math.min(500, restante);
      restante -= passo;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(passo);
      });
    }
  }

  async function passarExato(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  /** Convidada com 1 item local entra na conta "u1". */
  async function convidadaEntraNaConta(uid = "u1") {
    await renderizar();
    await act(async () => {
      ctxAtual.addToCart(produto(DO_CONVIDADO));
    });
    await avancar(1_100);
    expect(mundo.rpc).not.toHaveBeenCalled();

    mundo.usuario = { id: uid };
    await renderizar();
  }

  it("1) cart_items pendurado no boot: destrava tela em 8s, estoura prazo em 15s, preserva carrinho local e recupera no backoff automático", async () => {
    const primeiraLeitura = deferred<Resposta>();
    mundo.filaCartItems.push(() => primeiraLeitura.promise);

    await convidadaEntraNaConta();
    expect(mundo.leiturasCartItems).toBe(1);
    expect(ctxAtual.isLoading).toBe(true);

    // Aos 7,999 s ainda carregando; aos 8 s o safetyTimeout destrava a tela.
    await passarExato(7_999);
    expect(ctxAtual.isLoading).toBe(true);
    await passarExato(1);
    expect(ctxAtual.isLoading).toBe(false);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(true);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1 });
    // remotoMesclado segue false: nada gravado por cima do carrinho salvo.
    expect(mundo.rpc).not.toHaveBeenCalled();

    // 1 ms antes do prazo de 15 s ainda não houve releitura.
    await avancar(6_999);
    expect(mundo.leiturasCartItems).toBe(1);
    expect(mundo.rpc).not.toHaveBeenCalled();

    // Cruza os 15 s: aguardarComPrazo rejeita -> catch -> agendarReleitura (2 s).
    await passarExato(1);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(true);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1 });
    expect(mundo.rpc).not.toHaveBeenCalled();

    // Passa o backoff base (2 s): 2ª leitura dispara sozinha e responde.
    await avancar(2_100);
    expect(mundo.leiturasCartItems).toBe(2);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });

    // Passa o debounce de gravação (1 s): grava a UNIÃO no servidor.
    await avancar(1_100);
    expect(mundo.rpc).toHaveBeenCalledTimes(1);
    expect(ultimaGravacao()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });

    // Resposta tardia da 1ª leitura abandonada é descartada sem sobrescrever.
    await act(async () => {
      primeiraLeitura.resolve({
        data: [linhaDoBanco(DE_OUTRA_LEITURA, 4)],
        error: null,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    await avancar(1_500);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });
    expect(mundo.rpc).toHaveBeenCalledTimes(1);
  });

  it("2a) vw_produtos_public pendurado em lerProdutosEVariacoes: estoura prazo em 15s, recupera no backoff e resposta tardia não chama product_variants", async () => {
    const prodPendurado = deferred<Resposta>();
    mundo.filaProdutos.push(() => prodPendurado.promise);

    await convidadaEntraNaConta();
    expect(mundo.leiturasCartItems).toBe(1);
    expect(mundo.leiturasProdutos).toBe(1);
    expect(mundo.leiturasVariantes).toBe(0);

    // 8 s: safetyTimeout destrava a tela; nada gravado.
    await avancar(8_100);
    expect(ctxAtual.isLoading).toBe(false);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(true);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1 });
    expect(mundo.rpc).not.toHaveBeenCalled();

    // Cruza os 15 s + backoff base (2 s): releitura automática recupera tudo.
    await avancar(PRAZO_LEITURA_MS - 8_100 + 2_100);
    expect(mundo.leiturasCartItems).toBe(2);
    expect(mundo.leiturasProdutos).toBe(2);
    expect(mundo.leiturasVariantes).toBe(1);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });

    await avancar(1_100);
    expect(mundo.rpc).toHaveBeenCalledTimes(1);
    expect(ultimaGravacao()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });

    // Se a 1ª consulta de vw_produtos_public resolver tarde, NÃO dispara product_variants órfã.
    await act(async () => {
      prodPendurado.resolve({ data: mundo.catalogo.slice(), error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mundo.leiturasVariantes).toBe(1);
  });

  it("2b) product_variants pendurado em lerProdutosEVariacoes: estoura prazo em 15s, recupera no backoff sem apagar item local nem disparar toast falso", async () => {
    const varPendurado = deferred<Resposta>();
    mundo.filaVariantes.push(() => varPendurado.promise);

    await convidadaEntraNaConta();
    expect(mundo.leiturasCartItems).toBe(1);
    expect(mundo.leiturasProdutos).toBe(1);
    expect(mundo.leiturasVariantes).toBe(1);

    await avancar(8_100);
    expect(ctxAtual.isLoading).toBe(false);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(true);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1 });
    expect(mundo.rpc).not.toHaveBeenCalled();

    // Cruza os 15 s + backoff base (2 s): releitura completa e mescla a união.
    await avancar(PRAZO_LEITURA_MS - 8_100 + 2_100);
    expect(mundo.leiturasCartItems).toBe(2);
    expect(mundo.leiturasVariantes).toBe(2);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });
    expect(mundo.toastError).not.toHaveBeenCalled();

    await avancar(1_100);
    expect(mundo.rpc).toHaveBeenCalledTimes(1);
    expect(ultimaGravacao()).toEqual({ [DO_CONVIDADO]: 1, [SALVO]: 2 });

    // Resolução tardia da 1ª consulta de variantes é descartada sem efeito.
    await act(async () => {
      varPendurado.resolve({ data: [], error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mundo.leiturasVariantes).toBe(2);
  });

  it("3a) corrida de geração: 2ª leitura completa antes dos 15s -> estouro da 1ª é ignorado sem disparar releitura nem sobrescrever carrinho", async () => {
    const leitura1 = deferred<Resposta>();
    mundo.filaCartItems.push(() => leitura1.promise);

    mundo.usuario = { id: "u1" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // Em t = 5 s, 2ª leitura começa e responde imediatamente.
    await avancar(5_000);
    await act(async () => {
      await ctxAtual.relerCarrinhoSalvo();
    });
    expect(mundo.leiturasCartItems).toBe(2);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [SALVO]: 2 });

    // Avança além dos 15 s da 1ª leitura + margem de backoff + debounce.
    await avancar(15_000);
    expect(mundo.leiturasCartItems).toBe(2);
    expect(quantidades()).toEqual({ [SALVO]: 2 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("3b) corrida de geração (!superada() no catch): 2ª leitura AINDA em voo quando a 1ª estoura os 15s NÃO dispara backoff duplicado", async () => {
    const leitura1 = deferred<Resposta>();
    const leitura2 = deferred<Resposta>();
    mundo.filaCartItems.push(
      () => leitura1.promise,
      () => leitura2.promise,
    );

    mundo.usuario = { id: "u1" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // Em t = 10 s (safetyTimeout já destravou; remotoMesclado AINDA é false),
    // uma 2ª leitura mais nova começa e fica em voo (vai até t = 25 s).
    await avancar(10_000);
    expect(ctxAtual.isLoading).toBe(false);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(true);
    let promessaReleitura!: Promise<void>;
    await act(async () => {
      promessaReleitura = ctxAtual.relerCarrinhoSalvo();
    });
    expect(mundo.leiturasCartItems).toBe(2);

    // Em t = 15 s a 1ª leitura estoura o prazo e cai no catch com
    // remotoMescladoRef.current === false e userId === "u1".
    // Sem `!superada()`, armaria backoff de 2 s e faria uma 3ª leitura em t = 17 s.
    await avancar(10_000); // t = 20 s (5 s depois do estouro da 1ª; 2ª com 10 s de vida)
    expect(mundo.leiturasCartItems).toBe(2);

    // A 2ª leitura responde dentro do seu prazo (aos 10 s dela).
    await act(async () => {
      leitura2.resolve({ data: [linhaDoBanco(SALVO, 2)], error: null });
      await promessaReleitura;
    });
    expect(mundo.leiturasCartItems).toBe(2);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [SALVO]: 2 });

    await avancar(5_000);
    expect(mundo.leiturasCartItems).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("3c) troca de conta e ciclo rápido uA -> null -> uA: estouro de prazo da leitura antiga não dispara backoff na nova sessão", async () => {
    const leituraAntiga = deferred<Resposta>();
    const leituraNova = deferred<Resposta>();
    mundo.filaCartItems.push(
      () => leituraAntiga.promise,
      () => leituraNova.promise,
    );

    mundo.usuario = { id: "uA" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // Em t = 5 s: logout e relogin rápido na MESMA conta uA (userId continua "uA"!).
    await avancar(5_000);
    mundo.usuario = null;
    await renderizar();
    mundo.usuario = { id: "uA" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(2);

    // Em t = 15 s a leitura antiga de uA estoura o prazo.
    // Até t = 18 s (3 s após o estouro; 13 s de vida da nova), NENHUMA 3ª leitura!
    await avancar(13_000);
    expect(mundo.leiturasCartItems).toBe(2);

    // Nova sessão completa dentro do próprio prazo.
    await act(async () => {
      leituraNova.resolve({ data: [linhaDoBanco(SALVO, 3)], error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    await avancar(500);
    expect(quantidades()).toEqual({ [SALVO]: 3 });
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(mundo.leiturasCartItems).toBe(2);
  });

  it("3d) troca de conta uA -> uB: estouro de prazo de uA não agenda releitura nem afeta uB", async () => {
    const leituraA = deferred<Resposta>();
    const leituraB = deferred<Resposta>();
    mundo.filaCartItems.push(
      () => leituraA.promise,
      () => leituraB.promise,
    );

    mundo.usuario = { id: "uA" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // Em t = 10 s troca para uB (leituraB em voo até t = 25 s).
    await avancar(10_000);
    mundo.usuario = { id: "uB" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(2);

    // Em t = 15 s leituraA estoura -> ignorada; em t = 20 s segue em 2 leituras.
    await avancar(10_000);
    expect(mundo.leiturasCartItems).toBe(2);

    await act(async () => {
      leituraB.resolve({ data: [linhaDoBanco(SALVO, 5)], error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    await avancar(500);
    expect(quantidades()).toEqual({ [SALVO]: 5 });
    expect(mundo.leiturasCartItems).toBe(2);
  });

  it("3e) rejeição de leitura antiga (rede caiu) enquanto a 2ª ainda está em voo NÃO dispara agendarReleitura duplicado (!superada() no catch)", async () => {
    const leitura1 = deferred<Resposta>();
    const leitura2 = deferred<Resposta>();
    mundo.filaCartItems.push(
      () => leitura1.promise,
      () => leitura2.promise,
    );

    mundo.usuario = { id: "u1" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // 2ª leitura começa em t = 2 s e fica em voo (remotoMesclado ainda false).
    await avancar(2_000);
    let promessaReleitura!: Promise<void>;
    await act(async () => {
      promessaReleitura = ctxAtual.relerCarrinhoSalvo();
    });
    expect(mundo.leiturasCartItems).toBe(2);

    // Leitura 1 rejeita agora (cai no catch com remotoMesclado=false e mesmo uid).
    await act(async () => {
      leitura1.reject(new Error("socket reset tardio da leitura 1"));
      await Promise.resolve();
      await Promise.resolve();
    });

    // Passa 5 s (> backoff base de 2 s): NÃO pode disparar uma 3ª leitura.
    await avancar(5_000);
    expect(mundo.leiturasCartItems).toBe(2);

    await act(async () => {
      leitura2.resolve({ data: [linhaDoBanco(SALVO, 2)], error: null });
      await promessaReleitura;
    });
    expect(quantidades()).toEqual({ [SALVO]: 2 });
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(mundo.leiturasCartItems).toBe(2);
  });

  it("4a) controle: leitura rápida limpa todos os timers sem deixar temporizador órfão", async () => {
    mundo.usuario = { id: "u1" };
    await renderizar();
    await avancar(1_500);
    expect(mundo.leiturasCartItems).toBe(1);
    expect(quantidades()).toEqual({ [SALVO]: 2 });
    await avancar(8_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("4b) todas as tentativas penduradas respeitam o teto de 5 releituras (6 leituras no total) sem gravar por cima", async () => {
    mundo.semprePendurarCartItems = true;
    mundo.usuario = { id: "u2" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // 6 tentativas x 15 s + backoffs (2+4+8+16+30 = 60 s) = 150 s; avança 5 min.
    await avancar(5 * 60_000);
    expect(mundo.leiturasCartItems).toBe(6);

    // Mais 5 min: não insiste mais e nunca grava por cima.
    await avancar(5 * 60_000);
    expect(mundo.leiturasCartItems).toBe(6);
    expect(mundo.rpc).not.toHaveBeenCalled();
  });

  it("5a) desmonte de CartProvider com cart_items pendurado: pós-desmonte não dispara agendarReleitura zumbi nem deixa timers", async () => {
    mundo.semprePendurarCartItems = true;
    mundo.usuario = { id: "u1" };
    await renderizar();
    expect(mundo.leiturasCartItems).toBe(1);

    // Desmonta enquanto cart_items segue pendurado em aguardarComPrazo(15s).
    act(() => raiz.unmount());

    // Avança 20 s (passa os 15 s do prazo + 2 s do backoff base):
    // sem incrementar geracaoDaLeituraDaConta no cleanup de desmonte,
    // o catch veria !superada() === true e dispararia cascata de releituras.
    await avancar(20_000);
    expect(mundo.leiturasCartItems).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(mundo.toastError).not.toHaveBeenCalled();
    expect(mundo.toastInfo).not.toHaveBeenCalled();
    expect(mundo.toastWarning).not.toHaveBeenCalled();
  });

  it("5b) desmonte de CartProvider com renovarCarrinhoPeloCatalogo pendurado: pós-desmonte não dispara toast nem product_variants", async () => {
    const prodPendurado = deferred<Resposta>();

    // Convidada com 1 item local para que renovarCarrinhoPeloCatalogo consulte REST.
    await renderizar();
    await act(async () => {
      ctxAtual.addToCart(produto(DO_CONVIDADO));
    });
    await avancar(1_100);
    mundo.leiturasProdutos = 0;
    mundo.leiturasVariantes = 0;
    mundo.toastInfo.mockClear();

    mundo.filaProdutos.push(() => prodPendurado.promise);
    let promessaRenovar!: Promise<void>;
    await act(async () => {
      promessaRenovar = ctxAtual.renovarCarrinhoPeloCatalogo();
    });
    expect(mundo.leiturasProdutos).toBe(1);
    expect(mundo.leiturasVariantes).toBe(0);

    // Desmonta com vw_produtos_public pendurado em lerProdutosEVariacoes.
    act(() => raiz.unmount());

    // Avança 20 s (passa o prazo de 15 s): sem incrementar geracaoDoCatalogoRef
    // no cleanup de desmonte, o catch chamaria avisarQueNaoDeu() (toast.info).
    await avancar(20_000);
    await promessaRenovar;
    expect(vi.getTimerCount()).toBe(0);
    expect(mundo.toastInfo).not.toHaveBeenCalled();
    expect(mundo.toastError).not.toHaveBeenCalled();
    expect(mundo.toastWarning).not.toHaveBeenCalled();
    expect(mundo.leiturasVariantes).toBe(0);

    // Resolução tardia pós-desmonte tampouco chama product_variants.
    await act(async () => {
      prodPendurado.resolve({ data: mundo.catalogo.slice(), error: null });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mundo.leiturasVariantes).toBe(0);
  });

  it("5c) controle StrictMode: cleanup síncrono no mount não bloqueia carregamento da conta nem deixa timers", async () => {
    mundo.usuario = { id: "u1" };
    await act(async () => {
      raiz.render(
        <StrictMode>
          <CartProvider>
            <Sonda />
          </CartProvider>
        </StrictMode>,
      );
    });
    await avancar(1_500);
    expect(ctxAtual.isLoading).toBe(false);
    expect(ctxAtual.carrinhoSalvoNaoLido).toBe(false);
    expect(quantidades()).toEqual({ [SALVO]: 2 });

    await avancar(8_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
