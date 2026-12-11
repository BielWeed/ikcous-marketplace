// @vitest-environment jsdom
//
// L-9 front (brief `lider-avancar-rele-o-pedido-0809`, 08/09/2026): a
// lojista está com a ficha do pedido aberta mostrando "Preparando"; o
// cliente cancela pelo app nesse instante; a lojista clica "Avançar" com a
// tela velha. Antes desta correção, `updateOrderStatus` (useOrders.ts)
// chamava a RPC `update_order_status_atomic` direto, sem conferir se o
// status em memória ainda batia com o do servidor — a RPC não valida o
// status ANTIGO para admin (só restringe destino para não-admin), então o
// pedido cancelado voltava a vivo.
//
// Este arquivo prova o HOOK de verdade (não um dublê) via uma sonda —
// mesmo padrão de cancelar-enviado-otimista-marca-que-precisa-devolver.test.tsx
// e pedidos-offline-toast-honesto.test.tsx: este projeto não tem
// @testing-library/react, então o hook se alcança por um componente que
// expõe `orders`/`updateOrderStatus` por efeito.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Order, OrderStatus } from "@/types";

const rpc = vi.fn();
const from = vi.fn();

/** Controla o que a releitura (`select("status").eq("id", …).single()`)
 * devolve — cada teste ajusta antes de chamar `updateOrderStatus`. */
let respostaDaReleitura: { data: { status: string } | null; error: unknown };

function builderDaReleitura() {
  const builder: any = {};
  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.single = vi.fn(() => Promise.resolve(respostaDaReleitura));
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "lojista-1" } } },
      }),
    },
    functions: { invoke: vi.fn() },
    rpc,
    from: (...args: unknown[]) => from(...args),
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
      unsubscribe: () => {},
    }),
    removeChannel: () => {},
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(() => "fila-do-pedido"),
    dismiss: vi.fn(),
  },
}));

const usuarioAdmin = { id: "lojista-1" };
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: usuarioAdmin, isAdmin: true }),
}));
vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: false }),
}));
vi.mock("@/hooks/useAnalytics", () => ({ clearAnalyticsCache: () => {} }));

// @ts-expect-error flag interna do React, sem tipo público — mesmo padrão
// dos outros testes de componente deste projeto.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedidoFake(status: OrderStatus, id = "pedido-1"): Order {
  return {
    id,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    status,
    paymentStatus: "pago",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    cancelledAfterShipping: false,
  };
}

/** Linha crua mínima que `mapOrderFromDB` aceita — mesmo padrão de
 * `linhaCanceladaFake` em cancelar-enviado-otimista-marca-que-precisa-devolver.test.tsx. */
function linhaCrua(pedido: Order) {
  return {
    id: pedido.id,
    status: pedido.status,
    created_at: pedido.createdAt,
    updated_at: pedido.updatedAt,
  };
}

let host: HTMLDivElement;
let raiz: Root;
let armazem: Map<string, string>;
let onLineOriginal: boolean;

type AtualizaStatus = (
  id: string,
  status: OrderStatus,
  notes?: string,
  silent?: boolean,
  statusEsperado?: OrderStatus,
) => Promise<unknown>;

let linhasParaCarga: unknown[] = [];
let chamadasUpdateOrderStatus: any[] = [];

/** Instala um `rpc` que sempre sabe responder `get_admin_orders_paged` (com
 * `linhasParaCarga`, ajustável por teste) e delega `update_order_status_atomic`
 * a `handlerUpdate` — evita a fragilidade de `mockImplementationOnce`
 * quando `fetchPedidosCancelados` dispara uma SEGUNDA chamada de
 * `get_admin_orders_paged` depois de um cancelamento bem-sucedido
 * (critério 4: a RPC de cancelar É chamada, e o sucesso dela recarrega o
 * balde de cancelados — comportamento de produção, não algo que este
 * arquivo testa, mas que não pode derrubar o teste por um mock incompleto). */
function instalarRpc(
  handlerUpdate: (args: any) => Promise<{ error: unknown }> = async () => ({
    error: null,
  }),
) {
  chamadasUpdateOrderStatus = [];
  rpc.mockImplementation((nome: string, args: any) => {
    if (nome === "get_admin_orders_paged") {
      return {
        abortSignal: () =>
          Promise.resolve({
            data: {
              data: linhasParaCarga,
              total_count: linhasParaCarga.length,
            },
            error: null,
          }),
      };
    }
    if (nome === "get_admin_orders_cancelados_recentes") {
      return {
        abortSignal: () =>
          Promise.resolve({ data: { data: [], total_count: 0 }, error: null }),
      };
    }
    if (
      nome === "update_order_status_atomic" ||
      nome === "avancar_status_do_pedido" ||
      nome === "cancelar_pedido_do_painel"
    ) {
      chamadasUpdateOrderStatus.push(args);
      return handlerUpdate(args);
    }
    return Promise.resolve({ error: null });
  });
}

/** Monta a sonda ADMIN (`enabled=true, isAdmin=true` — mesma combinação de
 * `montarSondaAdmin` em cancelar-enviado-otimista-marca-que-precisa-devolver.test.tsx)
 * e carrega `pedido` pelo caminho REAL que o hook expõe (`loadOrders`, RPC
 * `get_admin_orders_paged`) — nunca por injeção direta no módulo. Uma
 * chamada de `loadOrders` dispara um re-render (o `useEffect` da sonda
 * roda de novo e rebina `update`/`ordersAtuais` à closure NOVA, fechada
 * sobre o `orders` que acabou de chegar — mesmo motivo do docstring de
 * `montarSondaAdmin` no arquivo de referência: `updateOrderStatus` tem
 * `orders` nas próprias dependências). */
async function montarSondaAdmin(pedido: Order): Promise<{
  pegarOrders: () => Order[];
  updateOrderStatus: AtualizaStatus;
}> {
  linhasParaCarga = [linhaCrua(pedido)];

  const { useOrders: useOrdersImportado } = await import("@/hooks/useOrders");

  let ordersAtuais: Order[] = [];
  let update: AtualizaStatus = async () => {};
  let carregar: (
    page?: number,
    pageSize?: number,
    statusFilter?: string,
  ) => Promise<{ orders: Order[]; total: number }> = async () => ({
    orders: [],
    total: 0,
  });

  function Sonda() {
    const { orders, updateOrderStatus, loadOrders } = useOrdersImportado(
      true,
      true,
    );
    useEffect(() => {
      ordersAtuais = orders;
      update = updateOrderStatus;
      carregar = loadOrders;
    });
    return null;
  }

  await act(async () => {
    raiz.render(<Sonda />);
  });

  await act(async () => {
    await carregar(0, 20, "open");
  });

  return {
    pegarOrders: () => ordersAtuais,
    updateOrderStatus: (id, status, notes, silent, statusEsperado) =>
      update(id, status, notes, silent, statusEsperado),
  };
}

describe("updateOrderStatus (admin) relê o status no servidor antes de gravar — L-9 front", () => {
  beforeEach(() => {
    rpc.mockReset();
    from.mockReset();
    from.mockImplementation(() => builderDaReleitura());
    respostaDaReleitura = { data: { status: "processing" }, error: null };
    instalarRpc();
    armazem = new Map();
    onLineOriginal = navigator.onLine;
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    });
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
    vi.mocked(toast.warning).mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.info).mockClear();
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => onLineOriginal,
    });
  });

  it("critério 1 — servidor devolve status DIFERENTE (cancelled): a RPC não é chamada, o estado local vira 'cancelled', toast de aviso com 'Cancelado', e a função rejeita com o erro tipado", async () => {
    const { ErroPedidoMudou } = await import("@/hooks/useOrders");
    respostaDaReleitura = { data: { status: "cancelled" }, error: null };

    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    let erroCapturado: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "shipping");
      } catch (e) {
        erroCapturado = e;
      }
    });

    expect(erroCapturado).toBeInstanceOf(ErroPedidoMudou);
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
      "cancelled",
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.warning).mock.calls[0][0])).toContain(
      "Cancelado",
    );
    // A armadilha (item 2 do brief): nenhum toast.error empilhado por cima.
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("O1: situação capturada pelo diálogo prevalece sobre pedido já cancelado em memória", async () => {
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("cancelled"),
    );
    respostaDaReleitura = { data: { status: "cancelled" }, error: null };
    await act(async () => {
      await expect(
        updateOrderStatus(
          "pedido-1",
          "processing",
          undefined,
          false,
          "pending",
        ),
      ).rejects.toMatchObject({ statusVerdadeiro: "cancelled" });
    });
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
  });

  it("critério 2 — servidor CONFIRMA o status em memória (processing): a RPC é chamada uma vez com p_new_status/p_silent corretos, comportamento de hoje preservado", async () => {
    respostaDaReleitura = { data: { status: "processing" }, error: null };

    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    await act(async () => {
      await updateOrderStatus("pedido-1", "shipping", undefined, true);
    });

    expect(chamadasUpdateOrderStatus).toHaveLength(1);
    expect(chamadasUpdateOrderStatus[0]).toMatchObject({
      p_order_id: "pedido-1",
      p_new_status: "shipping",
      p_status_esperado: "processing",
    });
  });

  it("cancelamento do painel envia a etapa confirmada para a nova RPC", async () => {
    respostaDaReleitura = { data: { status: "shipping" }, error: null };
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("shipping"),
    );

    await act(async () => {
      await updateOrderStatus(
        "pedido-1",
        "cancelled",
        "motivo",
        true,
        "shipping",
      );
    });

    expect(rpc).toHaveBeenCalledWith("cancelar_pedido_do_painel", {
      p_order_id: "pedido-1",
      p_status_esperado: "shipping",
      p_notes: "motivo",
    });
  });

  it("não pinta cancelado se a nova RPC recusar uma etapa que mudou depois da releitura", async () => {
    respostaDaReleitura = { data: { status: "shipping" }, error: null };
    instalarRpc(async () => ({
      error: {
        code: "P0001",
        message: "pedido_status_mudou: situação já finalizada",
      },
    }));
    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("shipping"),
    );

    await act(async () => {
      await expect(
        updateOrderStatus(
          "pedido-1",
          "cancelled",
          undefined,
          false,
          "shipping",
        ),
      ).rejects.toMatchObject({ code: "P0001" });
    });

    expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
      "shipping",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "O pedido mudou de situação enquanto você olhava. Atualize e tente de novo.",
    );
  });

  it("M8: se mudou DEPOIS da releitura, a RPC recebe o esperado e a tela desfaz o avanço com mensagem amigavel", async () => {
    instalarRpc(async () => ({
      error: {
        code: "P0001",
        message: "pedido_status_mudou: processing -> cancelled",
      },
    }));
    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );
    let erro: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "shipping");
      } catch (e) {
        erro = e;
      }
    });
    expect(erro).toMatchObject({
      message: expect.stringContaining("pedido_status_mudou"),
    });
    expect(rpc).toHaveBeenCalledWith("avancar_status_do_pedido", {
      p_order_id: "pedido-1",
      p_status_esperado: "processing",
      p_new_status: "shipping",
      p_notes: null,
    });
    expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
      "processing",
    );
    expect(toast.error).toHaveBeenCalledWith(
      "O pedido mudou de situação enquanto você olhava. Atualize e tente de novo.",
    );
  });

  it("critério 3 — a releitura FALHA (erro de rede/RLS): a RPC não é chamada, sem update otimista, toast avisando que não conseguiu conferir", async () => {
    respostaDaReleitura = {
      data: null,
      error: { message: "Failed to fetch" },
    };

    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    const { ErroReleituraDeStatusFalhou } = await import("@/hooks/useOrders");
    let erroCapturado: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "shipping");
      } catch (e) {
        erroCapturado = e;
      }
    });

    expect(erroCapturado).toBeInstanceOf(ErroReleituraDeStatusFalhou);
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    // "Não sei" nunca vira "pode avançar": o status em memória continua
    // 'processing', o clique não mudou nada.
    expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
      "processing",
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.warning).mock.calls[0][0])).toContain(
      "conferir",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    { status: 401, message: "Unauthorized" },
    { code: "PGRST301", message: "JWT expired" },
    { code: "PGRST303", message: "JWT expired" },
    { message: "JWT expired" },
  ])(
    "critério 3b — releitura falha por sessão vencida (%j): orienta entrar de novo em vez de culpar a conexão e não grava",
    async (erroDeSessao) => {
      const { ErroReleituraDeStatusFalhou } = await import("@/hooks/useOrders");
      const { MENSAGEM_SESSAO_OU_PERMISSAO } = await import(
        "@/lib/erro-de-sessao-do-painel"
      );
      respostaDaReleitura = { data: null, error: erroDeSessao };

      const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
        pedidoFake("processing"),
      );

      let erroCapturado: unknown;
      await act(async () => {
        try {
          await updateOrderStatus("pedido-1", "shipping");
        } catch (e) {
          erroCapturado = e;
        }
      });

      expect(erroCapturado).toBeInstanceOf(ErroReleituraDeStatusFalhou);
      expect(chamadasUpdateOrderStatus).toHaveLength(0);
      expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
        "processing",
      );
      expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
        "Sessão expirada ou sem permissão.",
        { description: MENSAGEM_SESSAO_OU_PERMISSAO },
      );
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  // Caça 9, item 5: o aviso do realtime ("Pedido #N atualizado para…") não
  // deve repetir o clique da própria lojista. A marca nasce ANTES da gravação
  // (o evento do realtime pode chegar antes da resposta), só em ação com
  // aviso de sucesso (não silenciosa) e some se a gravação falha.
  describe("marca a ação própria para o aviso do realtime não repetir o clique", () => {
    it("avanço com aviso: a marca já existe DURANTE a gravação e continua depois", async () => {
      const { eAcaoPropriaDoPedido, esquecerAcaoPropriaDoPedido } =
        await import("@/lib/acao-propria-do-painel");
      esquecerAcaoPropriaDoPedido("pedido-1");
      let duranteAGravacao: boolean | undefined;
      instalarRpc(async () => {
        duranteAGravacao = eAcaoPropriaDoPedido("pedido-1", "shipping");
        return { error: null };
      });
      const { updateOrderStatus } = await montarSondaAdmin(
        pedidoFake("processing"),
      );
      await act(async () => {
        await updateOrderStatus("pedido-1", "shipping");
      });
      expect(duranteAGravacao).toBe(true);
      expect(eAcaoPropriaDoPedido("pedido-1", "shipping")).toBe(true);
      esquecerAcaoPropriaDoPedido("pedido-1");
    });

    it("avanço silencioso (sem aviso de sucesso): NÃO marca", async () => {
      const { eAcaoPropriaDoPedido, esquecerAcaoPropriaDoPedido } =
        await import("@/lib/acao-propria-do-painel");
      esquecerAcaoPropriaDoPedido("pedido-1");
      const { updateOrderStatus } = await montarSondaAdmin(
        pedidoFake("processing"),
      );
      await act(async () => {
        await updateOrderStatus("pedido-1", "shipping", undefined, true);
      });
      expect(eAcaoPropriaDoPedido("pedido-1", "shipping")).toBe(false);
    });

    it("gravação que FALHA: a marca é desfeita (uma mudança de outra pessoa depois ainda avisa)", async () => {
      const { eAcaoPropriaDoPedido, esquecerAcaoPropriaDoPedido } =
        await import("@/lib/acao-propria-do-painel");
      esquecerAcaoPropriaDoPedido("pedido-1");
      instalarRpc(async () => ({
        error: { code: "P0001", message: "pedido_status_mudou" },
      }));
      const { updateOrderStatus } = await montarSondaAdmin(
        pedidoFake("processing"),
      );
      await act(async () => {
        await updateOrderStatus("pedido-1", "shipping").catch(() => {});
      });
      expect(eAcaoPropriaDoPedido("pedido-1", "shipping")).toBe(false);
    });
  });

  // r43-e: o cancelamento pela RPC (pedido que NÃO é pagamento online) também
  // confere a etapa. Antes, "sem releitura (o servidor já guarda esse
  // caminho)": o servidor só guarda o CLIENTE; para o admin não há trava de
  // etapa, e a tela velha cancelava um pedido já entregue.
  it("critério 4 — admin CANCELANDO com a etapa confirmada pelo servidor: relê (uma vez) e a RPC é chamada normalmente", async () => {
    respostaDaReleitura = { data: { status: "processing" }, error: null };
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );
    from.mockClear();

    await act(async () => {
      await updateOrderStatus("pedido-1", "cancelled");
    });

    expect(from).toHaveBeenCalledTimes(1);
    expect(chamadasUpdateOrderStatus).toHaveLength(1);
    expect(chamadasUpdateOrderStatus[0]).toMatchObject({
      p_status_esperado: "processing",
    });
  });

  it("critério 4b — admin CANCELANDO com a tela velha (o servidor já entregou): a RPC NÃO é chamada, a ficha mostra a etapa verdadeira e o aviso é um só", async () => {
    const { ErroPedidoMudou } = await import("@/hooks/useOrders");
    respostaDaReleitura = { data: { status: "delivered" }, error: null };
    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    let erro: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "cancelled");
      } catch (e) {
        erro = e;
      }
    });

    expect(erro).toBeInstanceOf(ErroPedidoMudou);
    expect((erro as { statusVerdadeiro: string }).statusVerdadeiro).toBe(
      "delivered",
    );
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
      "delivered",
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("critério 4c — a etapa capturada pela ficha prevalece: ficha viu 'processing', servidor já está em 'shipping' → não cancela", async () => {
    respostaDaReleitura = { data: { status: "shipping" }, error: null };
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    await act(async () => {
      await expect(
        updateOrderStatus(
          "pedido-1",
          "cancelled",
          undefined,
          false,
          "processing",
        ),
      ).rejects.toMatchObject({ statusVerdadeiro: "shipping" });
    });
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
  });

  it("critério 4d — não consegue reler (rede caiu): NÃO cancela às cegas, e o aviso fala em CANCELAR (não em avançar)", async () => {
    const { ErroReleituraDeStatusFalhou } = await import("@/hooks/useOrders");
    respostaDaReleitura = { data: null, error: { message: "pool" } };
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    let erro: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "cancelled");
      } catch (e) {
        erro = e;
      }
    });

    expect(erro).toBeInstanceOf(ErroReleituraDeStatusFalhou);
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    const [, opcoes] = vi.mocked(toast.warning).mock.calls[0] as [
      string,
      { description: string },
    ];
    expect(opcoes.description).toContain("cancelar");
    expect(opcoes.description).not.toContain("avançar");
  });

  it("critério 6 — offline: cai na fila do localStorage como hoje, sem releitura (`from` não é chamado, RPC não é chamada)", async () => {
    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );
    from.mockClear();
    chamadasUpdateOrderStatus = [];

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => false,
    });

    await act(async () => {
      await updateOrderStatus("pedido-1", "shipping");
    });

    expect(from).not.toHaveBeenCalled();
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    const fila = JSON.parse(
      armazem.get("orders_offline_updates_queue:lojista-1") || "[]",
    );
    expect(fila).toHaveLength(1);
    expect(fila[0]).toMatchObject({
      orderId: "pedido-1",
      status: "shipping",
      statusEsperado: "processing",
    });
    expect(toast.info).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "revisao M8: dois avancos offline chegam a delivered preservando a origem (fila legada=%s)",
    async (legado) => {
      vi.useFakeTimers();
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        get: () => false,
      });
      let statusNoServidor = "processing";
      instalarRpc(async (args) => {
        if (args.p_status_esperado !== statusNoServidor) {
          return { error: { code: "P0001", message: "pedido_status_mudou" } };
        }
        statusNoServidor = args.p_new_status;
        linhasParaCarga = [linhaCrua(pedidoFake(args.p_new_status))];
        return { error: null };
      });
      try {
        const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
          pedidoFake("processing"),
        );
        await act(async () => {
          await updateOrderStatus("pedido-1", "shipping");
        });
        expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
          "shipping",
        );
        if (legado) {
          const [itemOriginal] = JSON.parse(
            armazem.get("orders_offline_updates_queue:lojista-1") || "[]",
          );
          itemOriginal.statusEsperado = undefined;
          armazem.set(
            "orders_offline_updates_queue:lojista-1",
            JSON.stringify([itemOriginal]),
          );
        }
        await act(async () => {
          await updateOrderStatus("pedido-1", "delivered");
        });
        expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
          "delivered",
        );
        expect(chamadasUpdateOrderStatus).toHaveLength(0);
        const fila = JSON.parse(
          armazem.get("orders_offline_updates_queue:lojista-1") || "[]",
        );
        expect(fila).toHaveLength(1);
        expect(fila[0].status).toBe("delivered");
        expect(fila[0].statusEsperado).toBe(legado ? undefined : "processing");
        Object.defineProperty(navigator, "onLine", {
          configurable: true,
          get: () => true,
        });
        await act(async () => {
          window.dispatchEvent(new Event("online"));
          await vi.advanceTimersByTimeAsync(1000);
        });
        expect(rpc).toHaveBeenCalledWith("avancar_status_do_pedido", {
          p_order_id: "pedido-1",
          p_status_esperado: "processing",
          p_new_status: "delivered",
          p_notes: null,
        });
        expect(statusNoServidor).toBe("delivered");
        expect(armazem.has("orders_offline_updates_queue:lojista-1")).toBe(
          false,
        );
        expect(pegarOrders().find((o) => o.id === "pedido-1")?.status).toBe(
          "delivered",
        );
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    },
  );

  // Rodada 2 (laudo do revisor, achado 1 BLOQUEIA): a condição original
  // exigia `order` (achada em `orders`), então o pedido que chega por deep
  // link ou paginação — fora da página carregada — pulava a guarda
  // INTEIRA, e a RPC gravava sem checar nada. `montarSondaAdmin` abaixo
  // carrega um pedido DIFERENTE ("pedido-carregado") para simular a lista
  // paginada; "pedido-do-deep-link" nunca entra em `orders`.
  it("critério A (achado 1, deep link) — pedido AUSENTE de `orders`, status esperado vem do chamador, servidor devolve DIFERENTE: a releitura ACONTECE, a RPC NÃO é chamada, UM toast de aviso, rejeita com ErroPedidoMudou", async () => {
    const { ErroPedidoMudou } = await import("@/hooks/useOrders");
    respostaDaReleitura = { data: { status: "cancelled" }, error: null };

    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing", "pedido-carregado"),
    );
    from.mockClear();

    let erroCapturado: unknown;
    await act(async () => {
      try {
        await updateOrderStatus(
          "pedido-do-deep-link",
          "shipping",
          undefined,
          false,
          "processing",
        );
      } catch (e) {
        erroCapturado = e;
      }
    });

    expect(erroCapturado).toBeInstanceOf(ErroPedidoMudou);
    expect(from).toHaveBeenCalled();
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.warning).mock.calls[0][0])).toContain(
      "Cancelado",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("critério B (falha fechada) — pedido AUSENTE de `orders` e SEM status esperado: a releitura NEM ACONTECE, a RPC não é chamada, sem update otimista, toast de 'não consegui conferir'", async () => {
    const { ErroStatusEsperadoDesconhecido } = await import(
      "@/hooks/useOrders"
    );

    const { pegarOrders, updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing", "pedido-carregado"),
    );
    from.mockClear();

    let erroCapturado: unknown;
    await act(async () => {
      try {
        await updateOrderStatus("pedido-do-deep-link", "shipping");
      } catch (e) {
        erroCapturado = e;
      }
    });

    expect(erroCapturado).toBeInstanceOf(ErroStatusEsperadoDesconhecido);
    // Sem status para comparar, a releitura nem é tentada.
    expect(from).not.toHaveBeenCalled();
    expect(chamadasUpdateOrderStatus).toHaveLength(0);
    // Sem update otimista: nenhum pedido novo entra em `orders`.
    expect(pegarOrders().some((o) => o.id === "pedido-do-deep-link")).toBe(
      false,
    );
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(toast.warning).mock.calls[0][0])).toContain(
      "conferir",
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("critério D (achado 2) — falha na releitura NÃO zera `cachedAdminOrders`: uma montagem NOVA do hook admin continua enxergando o pedido carregado antes", async () => {
    respostaDaReleitura = {
      data: null,
      error: { message: "Failed to fetch" },
    };

    const { updateOrderStatus } = await montarSondaAdmin(
      pedidoFake("processing"),
    );

    await act(async () => {
      try {
        await updateOrderStatus("pedido-1", "shipping");
      } catch {
        // esperado: ErroReleituraDeStatusFalhou — o que importa aqui é o
        // efeito colateral sobre `cachedAdminOrders`, não o erro em si.
      }
    });

    // Medido pelo revisor contra o hook de produção: sem o conserto, uma
    // montagem NOVA cai de 1 pedido para 0 (achado 2 — `cachedAdminOrders`
    // vira `null` na falha de releitura, e o inicializador do useState
    // admin parte de `cachedAdminOrders || []`).
    const { useOrders: useOrdersImportado } = await import("@/hooks/useOrders");
    let ordersNaMontagemNova: Order[] = [];
    function SondaNova() {
      const { orders } = useOrdersImportado(true, true);
      useEffect(() => {
        ordersNaMontagemNova = orders;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<SondaNova />);
    });

    expect(ordersNaMontagemNova).toHaveLength(1);
    expect(ordersNaMontagemNova[0]?.id).toBe("pedido-1");
  });
});

describe("updateOrderStatus (CLIENTE, isAdmin=false) cancelando — sem releitura, como hoje", () => {
  beforeEach(() => {
    rpc.mockReset();
    from.mockReset();
    from.mockImplementation(() => builderDaReleitura());
    respostaDaReleitura = { data: { status: "processing" }, error: null };
    instalarRpc();
    armazem = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (chave: string) => armazem.get(chave) ?? null,
      setItem: (chave: string, valor: string) => {
        armazem.set(chave, valor);
      },
      removeItem: (chave: string) => {
        armazem.delete(chave);
      },
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    raiz = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it("critério 5 — cliente cancela o próprio pedido: `from` não é chamado (o guard só entra para admin), a RPC é chamada", async () => {
    armazem.set(
      "ikcous_orders_cache_lojista-1",
      JSON.stringify([pedidoFake("processing")]),
    );

    const { useOrders } = await import("@/hooks/useOrders");
    let update: AtualizaStatus = async () => {};
    function SondaCliente() {
      const { updateOrderStatus } = useOrders(false, false);
      useEffect(() => {
        update = updateOrderStatus;
      });
      return null;
    }
    await act(async () => {
      raiz.render(<SondaCliente />);
    });

    await act(async () => {
      await update("pedido-1", "cancelled");
    });

    expect(from).not.toHaveBeenCalled();
    expect(chamadasUpdateOrderStatus).toHaveLength(1);
  });
});
