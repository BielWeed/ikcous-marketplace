// @vitest-environment jsdom
//
// T53-04 — TTL curto (60 s) em `resumoDoBancoPorProduto` no `useReviews`:
//  - evita 5 queries HTTP paralelas `count: "exact", head: true` em leituras
//    repetidas dentro da janela ("Ver mais avaliações", remontagem, volta à
//    aba do visitante);
//  - expira exatamente aos 60 000 ms (sem deslizar o TTL em hit) e também em
//    recuo de relógio (`Date.now() < atualizadoEm`);
//  - não reutiliza quando `geracaoAtualDoCache()` ou `anonimo` mudam;
//  - invalida no sucesso de `addReview`, `aprovarReview`, `deleteReview`,
//    eventos Realtime (`subscribeToReviews`, incluindo reconexão) e
//    `BroadcastChannel`, preservando o SWR inicial e o fallback em erro;
//  - renova posição LRU mesmo quando o hit de TTL evita ir ao banco.
const estadoBc = vi.hoisted(() => ({
  ouvintes: [] as Array<(e: MessageEvent) => void>,
  enviadas: [] as Array<{ nome: string; mensagem: unknown }>,
}));

vi.hoisted(() => {
  class BroadcastChannelFalso {
    nome: string;
    constructor(nome: string) {
      this.nome = nome;
    }
    postMessage(mensagem: unknown): void {
      estadoBc.enviadas.push({ nome: this.nome, mensagem });
    }
    addEventListener(tipo: string, ouvinte: (e: MessageEvent) => void): void {
      if (tipo === "message") estadoBc.ouvintes.push(ouvinte);
    }
    removeEventListener(
      tipo: string,
      ouvinte: (e: MessageEvent) => void,
    ): void {
      if (tipo === "message") {
        estadoBc.ouvintes = estadoBc.ouvintes.filter((o) => o !== ouvinte);
      }
    }
    close(): void {}
  }
  (globalThis as unknown as Record<string, unknown>).BroadcastChannel =
    BroadcastChannelFalso;
});

type Pedido = {
  tabela: string;
  operacao: "select" | "insert" | "update" | "delete";
  filtros: [string, unknown][];
  limite?: number;
  contagem?: { count?: string; head?: boolean };
};

type CanalFalso = {
  nome: string;
  ouvintes: Array<(payload: unknown) => void>;
  aoStatus: ((status: string, err?: unknown) => void) | null;
  on: (
    tipo: string,
    filtro: unknown,
    cb: (payload: unknown) => void,
  ) => CanalFalso;
  subscribe: (cb?: (status: string, err?: unknown) => void) => CanalFalso;
};

const h = vi.hoisted(() => ({
  pedidos: [] as Pedido[],
  usuario: null as { id: string } | null,
  isAdmin: false,
  isLeader: false,
  canais: [] as CanalFalso[],
  linhasPorProduto: new Map<string, Record<string, unknown>[]>(),
  porNotaPorProduto: new Map<string, number[]>(),
  contagemFalha: false,
  portaoLista: null as Promise<void> | null,
  portaoContagem: null as Promise<void> | null,
  aoIniciarContagem: null as (() => void) | null,
  resultadoInsert: {
    data: { id: "rev-nova", product_id: "prod-1" } as unknown,
    error: null as unknown,
  },
  resultadoUpdate: {
    data: [{ id: "rev-1", product_id: "prod-1" }] as unknown,
    error: null as unknown,
  },
  resultadoDelete: {
    data: [{ id: "rev-1", product_id: "prod-1" }] as unknown,
    error: null as unknown,
  },
  existenteParaAdd: [] as unknown[],
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    channel: vi.fn((nome: string) => {
      const canal: CanalFalso = {
        nome,
        ouvintes: [],
        aoStatus: null,
        on(_tipo, _filtro, cb) {
          canal.ouvintes.push(cb);
          return canal;
        },
        subscribe(cb) {
          canal.aoStatus = cb ?? null;
          cb?.("SUBSCRIBED");
          return canal;
        },
      };
      h.canais.push(canal);
      return canal;
    }),
    removeChannel: vi.fn(() => Promise.resolve()),
    from: (tabela: string) => {
      const pedido: Pedido = {
        tabela,
        operacao: "select",
        filtros: [],
      };
      h.pedidos.push(pedido);
      let colunas = "";
      const builder: Record<string, unknown> = {};
      builder.select = (campos: string, opcoes?: Pedido["contagem"]) => {
        colunas = campos;
        if (opcoes) pedido.contagem = opcoes;
        return builder;
      };
      builder.insert = () => {
        pedido.operacao = "insert";
        return builder;
      };
      builder.update = () => {
        pedido.operacao = "update";
        return builder;
      };
      builder.delete = () => {
        pedido.operacao = "delete";
        return builder;
      };
      builder.eq = (coluna: string, valor: unknown) => {
        pedido.filtros.push([coluna, valor]);
        return builder;
      };
      builder.in = () => builder;
      builder.order = () => builder;
      builder.limit = (n: number) => {
        pedido.limite = n;
        return builder;
      };
      builder.single = () => builder;
      builder.maybeSingle = () => builder;
      // biome-ignore lint/suspicious/noThenProperty: mock do query builder thenable do Supabase
      builder.then = (resolve: (v: unknown) => unknown) => {
        if (pedido.operacao === "insert") {
          return Promise.resolve(h.resultadoInsert).then(resolve);
        }
        if (pedido.operacao === "update") {
          return Promise.resolve(h.resultadoUpdate).then(resolve);
        }
        if (pedido.operacao === "delete") {
          return Promise.resolve(h.resultadoDelete).then(resolve);
        }
        if (pedido.contagem?.head) {
          h.aoIniciarContagem?.();
          const produto = String(
            pedido.filtros.find(([c]) => c === "product_id")?.[1] ?? "",
          );
          const nota = Number(
            pedido.filtros.find(([c]) => c === "rating")?.[1] ?? 0,
          );
          const responder = () =>
            h.contagemFalha
              ? {
                  data: null,
                  count: null,
                  error: { message: "Failed to fetch" },
                }
              : {
                  data: null,
                  count:
                    (h.porNotaPorProduto.get(produto) ?? [0, 0, 0, 0, 25]).at(
                      nota - 1,
                    ) ?? 0,
                  error: null,
                };
          const prom = h.portaoContagem
            ? h.portaoContagem.then(responder)
            : Promise.resolve(responder());
          return prom.then(resolve);
        }
        if (
          tabela === "reviews" &&
          colunas === "id" &&
          pedido.limite === 1 &&
          pedido.filtros.some(([c]) => c === "user_id")
        ) {
          return Promise.resolve({
            data: h.existenteParaAdd,
            error: null,
          }).then(resolve);
        }
        if (tabela === "reviews" || tabela === "vw_reviews_public") {
          const produto = String(
            pedido.filtros.find(([c]) => c === "product_id")?.[1] ?? "",
          );
          const todas = h.linhasPorProduto.get(produto) ?? [];
          const linhas = todas.slice(0, pedido.limite ?? todas.length);
          const responder = () => ({ data: linhas, error: null });
          const prom = h.portaoLista
            ? h.portaoLista.then(responder)
            : Promise.resolve(responder());
          return prom.then(resolve);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return builder;
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: h.usuario, isAdmin: h.isAdmin }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: h.isLeader }),
}));
vi.mock("@/utils/admin_cache", () => ({
  cachedReviewsData: null,
  setCachedReviewsData: vi.fn(),
  lerGeracaoDosCachesDeAdmin: () => 0,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReviews } from "@/hooks/useReviews";
import {
  esquecerAvaliacoesGuardadas,
  esvaziarAvaliacoesEmMemoria,
} from "@/lib/cache-de-avaliacoes";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function criarLocalStorageFake() {
  const mapa = new Map<string, string>();
  return {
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
  };
}

function criarAvaliacoes(productId: string, quantas = 25) {
  return Array.from({ length: quantas }, (_, i) => ({
    id: `${productId}-r${i + 1}`,
    product_id: productId,
    user_id: `u${i + 1}`,
    rating: 5,
    comment: `Comentário ${i + 1}`,
    verified: true,
    status: "publicada",
    helpful: 0,
    created_at: "2026-11-01T12:00:00Z",
    merchant_reply: null,
    author_name: "Cliente",
    author_avatar_url: null,
  }));
}

const contagens = (productId?: string) =>
  h.pedidos.filter(
    (p) =>
      p.contagem?.head &&
      (!productId ||
        p.filtros.some(([c, v]) => c === "product_id" && v === productId)),
  );

describe("T53-04 — TTL curto de 60 s em resumoDoBancoPorProduto (useReviews)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let api: ReturnType<typeof useReviews> | undefined;

  function Sonda() {
    const r = useReviews();
    useEffect(() => {
      api = r;
    });
    return null;
  }

  async function montar() {
    await act(async () => {
      raiz.render(<Sonda />);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
    vi.stubGlobal("localStorage", criarLocalStorageFake());
    esquecerAvaliacoesGuardadas();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.pedidos = [];
    h.usuario = null;
    h.isAdmin = false;
    h.isLeader = false;
    h.canais = [];
    h.linhasPorProduto = new Map([
      ["prod-1", criarAvaliacoes("prod-1", 45)],
      ["prod-2", criarAvaliacoes("prod-2", 45)],
    ]);
    h.porNotaPorProduto = new Map([
      ["prod-1", [1, 2, 3, 4, 35]],
      ["prod-2", [0, 0, 5, 10, 30]],
    ]);
    h.contagemFalha = false;
    h.portaoLista = null;
    h.portaoContagem = null;
    h.aoIniciarContagem = null;
    h.resultadoInsert = {
      data: { id: "rev-nova", product_id: "prod-1" },
      error: null,
    };
    h.resultadoUpdate = {
      data: [{ id: "rev-1", product_id: "prod-1" }],
      error: null,
    };
    h.resultadoDelete = {
      data: [{ id: "rev-1", product_id: "prod-1" }],
      error: null,
    };
    h.existenteParaAdd = [];
    estadoBc.ouvintes = [];
    estadoBc.enviadas = [];
    api = undefined;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    esquecerAvaliacoesGuardadas();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("reutiliza porNota dentro de 60 s em 'Ver mais avaliações', releitura e volta à aba do visitante", async () => {
    await montar();

    // 1. Primeira leitura dispara 5 contagens.
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);
    expect(api!.resumoDasAvaliacoes).toEqual({
      productId: "prod-1",
      temMais: true,
      porNota: [1, 2, 3, 4, 35],
    });

    // 2. "Ver mais avaliações" dentro do TTL não dispara nenhuma nova contagem.
    await act(async () => {
      await api!.carregarMaisAvaliacoes("prod-1");
    });
    expect(api!.reviews).toHaveLength(40);
    expect(contagens("prod-1")).toHaveLength(5);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([1, 2, 3, 4, 35]);

    // 3. Visitante volta à aba após 35 s (passou o intervalo de 30 s do
    // aoVoltarAAba, mas ainda está dentro do TTL de 60 s): relê a lista sem recontar.
    let desinscrever: (() => void) | undefined;
    await act(async () => {
      desinscrever = api!.subscribeToReviews(undefined, "prod-1");
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      vi.advanceTimersByTime(35_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
      await Promise.resolve();
    });
    desinscrever?.();
    expect(contagens("prod-1")).toHaveLength(5);

    // 4. Aos 59 999 ms (1 ms antes da fronteira): ainda reutiliza.
    await act(async () => {
      vi.advanceTimersByTime(24_999);
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);
  });

  it("expira exatamente aos 60 000 ms (hit no meio não desliza o TTL) e em recuo de relógio", async () => {
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Hit aos 30 s NÃO deve empurrar o prazo para t=90 s.
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Banco muda e o relógio chega exatamente em t=60 000 ms desde a gravação original.
    h.porNotaPorProduto.set("prod-1", [2, 2, 3, 4, 36]);
    await act(async () => {
      vi.advanceTimersByTime(30_000);
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(10);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([2, 2, 3, 4, 36]);

    // Recuo de relógio (NTP / ajuste manual): Date.now() < atualizadoEm trata como expirado.
    h.porNotaPorProduto.set("prod-1", [3, 2, 3, 4, 37]);
    vi.setSystemTime(new Date("2026-12-03T12:00:30.000Z"));
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(15);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([3, 2, 3, 4, 37]);
  });

  it("não reutiliza quando geracaoAtualDoCache() sobe ou quando anonimo muda", async () => {
    await montar();

    // Visitante lê prod-1.
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Limpeza de geração (logout / troca de conta) invalida reutilização do TTL.
    esvaziarAvaliacoesEmMemoria();
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(10);

    // Mudança de visitante -> cliente logada SEM mudar geração: anonimo mudou,
    // deve recontar na tabela `reviews` com status = "publicada".
    h.usuario = { id: "cliente-1" };
    await montar();
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(15);
    const ultimas5 = contagens("prod-1").slice(-5);
    for (const p of ultimas5) {
      expect(p.tabela).toBe("reviews");
      expect(p.filtros).toContainEqual(["status", "publicada"]);
    }
  });

  it("invalida em addReview bem-sucedido (e não invalida em falha nem em outro produto)", async () => {
    h.usuario = { id: "cliente-1" };
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(5);
    expect(contagens("prod-2")).toHaveLength(5);

    // Falha no addReview NÃO invalida o cache de prod-1.
    h.resultadoInsert = { data: null, error: { message: "falha" } };
    await act(async () => {
      await api!.addReview({ productId: "prod-1", rating: 5, comment: "Oi" });
    });
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Sucesso no addReview invalida prod-1 (a releitura de bastidor já reconta)
    // e preserva prod-2 quente.
    h.resultadoInsert = {
      data: { id: "rev-nova", product_id: "prod-1" },
      error: null,
    };
    await act(async () => {
      await api!.addReview({ productId: "prod-1", rating: 5, comment: "Bom" });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(contagens("prod-1")).toHaveLength(10);

    await act(async () => {
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-2")).toHaveLength(5);
  });

  it("invalida em aprovarReview e deleteReview com sucesso (com ou sem product_id) e preserva em falha", async () => {
    h.usuario = { id: "admin-1" };
    h.isAdmin = true;
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(5);
    expect(contagens("prod-2")).toHaveLength(5);

    // Falha em aprovarReview não invalida.
    h.resultadoUpdate = { data: [], error: null };
    await act(async () => {
      expect(await api!.aprovarReview("rev-1")).toBe(false);
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Sucesso em aprovarReview com product_id invalida só prod-1.
    h.resultadoUpdate = {
      data: [{ id: "rev-1", product_id: "prod-1" }],
      error: null,
    };
    await act(async () => {
      expect(await api!.aprovarReview("rev-1")).toBe(true);
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(10);
    expect(contagens("prod-2")).toHaveLength(5);

    // Falha / 0 linhas em deleteReview não invalida.
    h.resultadoDelete = { data: [], error: null };
    await act(async () => {
      expect(await api!.deleteReview("rev-1")).toBeNull();
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(10);

    // Sucesso em deleteReview com product_id invalida só prod-1.
    h.resultadoDelete = {
      data: [{ id: "rev-1", product_id: "prod-1" }],
      error: null,
    };
    await act(async () => {
      expect(await api!.deleteReview("rev-1")).toBe(true);
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(15);
    expect(contagens("prod-2")).toHaveLength(5);

    // Sucesso sem product_id no retorno (fallback seguro) invalida tudo.
    h.resultadoUpdate = { data: [{ id: "rev-2" }], error: null };
    await act(async () => {
      expect(await api!.aprovarReview("rev-2")).toBe(true);
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-2")).toHaveLength(10);
  });

  it("invalida em evento Realtime do líder, reconexão de socket e BroadcastChannel na seguidora", async () => {
    h.usuario = { id: "cliente-1" };
    h.isLeader = true;
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(5);
    expect(contagens("prod-2")).toHaveLength(5);

    // Líder assina prod-1 e recebe postgres_changes -> invalida só prod-1.
    let desinscreverLider: (() => void) | undefined;
    await act(async () => {
      desinscreverLider = api!.subscribeToReviews(undefined, "prod-1");
    });
    const canal = h.canais[0];
    await act(async () => {
      canal.ouvintes[0]({
        eventType: "UPDATE",
        new: { id: "r1", product_id: "prod-1" },
      });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(contagens("prod-1")).toHaveLength(10);
    await act(async () => {
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-2")).toHaveLength(5);

    // Queda + reconexão do socket no líder invalida prod-1 e reconta.
    await act(async () => {
      canal.aoStatus?.("CHANNEL_ERROR");
      canal.aoStatus?.("SUBSCRIBED");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(contagens("prod-1")).toHaveLength(15);
    desinscreverLider?.();

    // Aba seguidora recebe BroadcastChannel para prod-1 -> invalida só prod-1.
    h.isLeader = false;
    await montar();
    let desinscreverSeguidora: (() => void) | undefined;
    await act(async () => {
      desinscreverSeguidora = api!.subscribeToReviews(undefined, "prod-1");
    });
    const [ouvinteBc] = estadoBc.ouvintes;
    await act(async () => {
      ouvinteBc(
        new MessageEvent("message", {
          data: { type: "reviews_change", productId: "prod-1" },
        }),
      );
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(contagens("prod-1")).toHaveLength(20);
    await act(async () => {
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-2")).toHaveLength(5);
    desinscreverSeguidora?.();
  });

  it("invalidação durante contagem em voo impede gravar TTL fresco com contagem anterior", async () => {
    h.usuario = { id: "admin-1" };
    h.isAdmin = true;
    await montar();

    let liberarContagem = () => {};
    h.portaoContagem = new Promise<void>((resolve) => {
      liberarContagem = resolve;
    });

    let promessaLeitura: Promise<void> | undefined;
    await act(async () => {
      promessaLeitura = api!.getReviewsByProduct("prod-1");
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Enquanto a contagem está em voo, admin aprova uma avaliação de prod-1.
    await act(async () => {
      expect(await api!.aprovarReview("rev-1")).toBe(true);
    });

    // Contagem antiga termina: não pode carimbar TTL fresco.
    h.portaoContagem = null;
    await act(async () => {
      liberarContagem();
      await promessaLeitura;
    });

    // Leitura seguinte dentro de 60 s precisa recontar de novo.
    h.porNotaPorProduto.set("prod-1", [1, 2, 3, 4, 36]);
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(10);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([1, 2, 3, 4, 36]);
  });

  it("após TTL expirar: preserva SWR inicial sem piscar e, se a recontagem falhar, mantém barras sem renovar TTL", async () => {
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(5);

    // Avança além do TTL (61 s) e trava a rede para observar SWR inicial.
    vi.advanceTimersByTime(61_000);
    let liberarLista = () => {};
    h.portaoLista = new Promise<void>((resolve) => {
      liberarLista = resolve;
    });
    h.contagemFalha = true;

    let promessaFalha: Promise<void> | undefined;
    await act(async () => {
      promessaFalha = api!.getReviewsByProduct("prod-1");
    });
    // SWR inicial mantém o último porNota sem piscar para null.
    expect(api!.resumoDasAvaliacoes).toEqual({
      productId: "prod-1",
      temMais: true,
      porNota: [1, 2, 3, 4, 35],
    });

    // Rede responde lista, mas contagem falha -> fallback preserva barras...
    h.portaoLista = null;
    await act(async () => {
      liberarLista();
      await promessaFalha;
    });
    expect(contagens("prod-1")).toHaveLength(10);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([1, 2, 3, 4, 35]);

    // ...e NÃO renovou o TTL: leitura imediata tenta recontar e pega o valor novo.
    h.contagemFalha = false;
    h.porNotaPorProduto.set("prod-1", [0, 0, 0, 10, 40]);
    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
    });
    expect(contagens("prod-1")).toHaveLength(15);
    expect(api!.resumoDasAvaliacoes?.porNota).toEqual([0, 0, 0, 10, 40]);
  });

  it("hit de TTL renova posição LRU em resumoDoBancoPorProduto sem disparar novas contagens", async () => {
    for (let i = 1; i <= 60; i++) {
      const pid = `lru-${i}`;
      h.linhasPorProduto.set(pid, criarAvaliacoes(pid, 25));
      h.porNotaPorProduto.set(pid, [0, 0, 0, 0, 20 + i]);
    }
    await montar();

    for (let i = 1; i <= 50; i++) {
      await act(async () => {
        await api!.getReviewsByProduct(`lru-${i}`);
      });
    }
    expect(contagens("lru-1")).toHaveLength(5);

    // Hit de TTL em lru-1: 0 novas contagens, mas deve renovar posição no LRU.
    await act(async () => {
      await api!.getReviewsByProduct("lru-1");
    });
    expect(contagens("lru-1")).toHaveLength(5);

    // Mais 10 produtos: descarta lru-2 .. lru-11 e preserva lru-1.
    for (let i = 51; i <= 60; i++) {
      await act(async () => {
        await api!.getReviewsByProduct(`lru-${i}`);
      });
    }

    // lru-1 ainda está no cache e dentro do TTL -> 0 novas contagens!
    await act(async () => {
      await api!.getReviewsByProduct("lru-1");
    });
    expect(contagens("lru-1")).toHaveLength(5);

    // lru-2 foi descartado do LRU -> dispara 5 novas contagens!
    await act(async () => {
      await api!.getReviewsByProduct("lru-2");
    });
    expect(contagens("lru-2")).toHaveLength(10);
  });

  it("invalida em evento Realtime no canal independente do painel (reviews_all_painel)", async () => {
    h.usuario = { id: "admin-1" };
    h.isAdmin = true;
    h.isLeader = false;
    await montar();

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(5);
    expect(contagens("prod-2")).toHaveLength(5);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    const aoMudar = vi.fn();
    let desinscrever: (() => void) | undefined;
    await act(async () => {
      desinscrever = api!.subscribeToReviews(aoMudar, undefined, {
        independenteDaLideranca: true,
      });
    });

    const canalPainel = h.canais.find((c) => c.nome === "reviews_all_painel");
    expect(canalPainel).toBeDefined();
    await act(async () => {
      canalPainel!.ouvintes[0]({
        eventType: "UPDATE",
        new: { id: "r1", product_id: "prod-1" },
      });
    });

    await act(async () => {
      await api!.getReviewsByProduct("prod-1");
      await api!.getReviewsByProduct("prod-2");
    });
    expect(contagens("prod-1")).toHaveLength(10);
    expect(contagens("prod-2")).toHaveLength(5);
    desinscrever?.();
  });
});
