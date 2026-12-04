// @vitest-environment jsdom
//
// Lote T53-E (T53-03): busca pontual fallback por `orderId` + `user_id` em
// `OrderDetailsView` para pedidos antigos fora da 1ª página de 50 pedidos.
// Usa `useOrders` REAL e `OrderDetailsView` REAL; apenas a rede Supabase é
// controlada à mão para provar ordem, prazo (15 s), Realtime, erro recuperável
// e troca de `orderId`/conta.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ConsultaPendente = {
  tabela: string;
  filtros: Map<string, string>;
  usouMaybeSingle: boolean;
  sinal: AbortSignal | null;
  resolve: (corpo: unknown) => void;
  reject: (erro: unknown) => void;
};

const rede = vi.hoisted(() => ({
  listas: [] as Array<ConsultaPendente>,
  pontuais: [] as Array<ConsultaPendente>,
  eventos: new Map<string, (payload: unknown) => Promise<void>>(),
}));

const conta = vi.hoisted(() => ({
  atual: "cliente-antigo-1",
  usuarios: new Map<string, { id: string }>(),
}));

vi.mock("@/lib/supabase", () => {
  const builder = (tabela: string) => {
    const filtros = new Map<string, string>();
    let usouMaybeSingle = false;
    let sinal: AbortSignal | null = null;
    const alvo: Record<string, unknown> = {
      select: () => alvo,
      eq: (coluna: string, valor: string) => {
        filtros.set(coluna, valor);
        return alvo;
      },
      order: () => alvo,
      range: () => alvo,
      limit: () => alvo,
      or: () => alvo,
      in: () => alvo,
      abortSignal: (s: AbortSignal) => {
        sinal = s;
        return alvo;
      },
      single: () => alvo,
      maybeSingle: () => {
        usouMaybeSingle = true;
        return alvo;
      },
    };
    // biome-ignore lint/suspicious/noThenProperty: mock de consulta Supabase precisa ser awaitable
    Object.defineProperty(alvo, "then", {
      value: (res: (v: unknown) => unknown, rej: (r: unknown) => unknown) =>
        new Promise((resolve, reject) => {
          if (tabela === "marketplace_orders") {
            const entrada: ConsultaPendente = {
              tabela,
              filtros,
              usouMaybeSingle,
              sinal,
              resolve,
              reject,
            };
            if (usouMaybeSingle || filtros.has("id")) {
              rede.pontuais.push(entrada);
            } else {
              rede.listas.push(entrada);
            }
          } else {
            resolve({ data: [], error: null, count: 0 });
          }
        }).then(res, rej),
    });
    return alvo;
  };
  const canal = () => {
    const alvo: Record<string, unknown> = {
      on: (
        _tipo: string,
        filtro: { filter?: string },
        handler: (payload: unknown) => Promise<void>,
      ) => {
        rede.eventos.set(filtro.filter ?? "", handler);
        return alvo;
      },
      subscribe: (cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return alvo;
      },
    };
    return alvo;
  };
  return {
    supabase: {
      from: (tabela: string) => builder(tabela),
      rpc: () => builder("rpc"),
      channel: () => canal(),
      removeChannel: () => Promise.resolve("ok"),
      functions: { invoke: () => Promise.resolve({ data: null, error: null }) },
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: conta.atual } } },
          error: null,
        }),
      },
    },
  };
});

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => {
    let user = conta.usuarios.get(conta.atual);
    if (!user) {
      user = { id: conta.atual };
      conta.usuarios.set(conta.atual, user);
    }
    return { user, isAdmin: false, loading: false };
  },
}));

vi.mock("@/hooks/useLeaderElection", () => ({
  useLeaderElection: () => ({ isLeader: true }),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, whatsappNumber: "34999999999" },
  }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { OrderDetailsView } from "@/views/customer/OrderDetailsView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function linhaPedido(
  id: string,
  indice: number,
  usuario = conta.atual,
  overrides: Record<string, unknown> = {},
) {
  const baseMs = Date.parse("2026-12-01T12:00:00.000Z") - indice * 60_000;
  const iso = new Date(baseMs).toISOString();
  return {
    id,
    user_id: usuario,
    customer_name: "Cliente Recorrente",
    customer_data: { whatsapp: "34999999999" },
    items: [
      {
        id: `item-${id}`,
        order_id: id,
        product_id: "prod-1",
        variant_id: null,
        quantity: 1,
        price: 89.9,
        product_name: `Produto do ${id}`,
        image_url: null,
        product: { imagem_url: null, imagem_urls: null },
      },
    ],
    address: null,
    total: 89.9,
    subtotal: 89.9,
    shipping: 0,
    discount: 0,
    payment_method: "pix",
    payment_status: "pago",
    status: "delivered",
    created_at: iso,
    updated_at: iso,
    cancelled_after_shipping: false,
    returned_to_seller_at: null,
    ...overrides,
  };
}

function paginaUmTruncada(usuario = conta.atual) {
  const linhas = [];
  for (let i = 1; i <= 51; i += 1) {
    linhas.push(linhaPedido(`ped-${String(i).padStart(3, "0")}`, i, usuario));
  }
  return linhas;
}

const ID_PEDIDO_ANTIGO = "ped-055";
const NAO_ENCONTRADO = "Pedido não encontrado";

describe("OrderDetailsView — busca pontual fallback para pedido fora da 1ª página", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;
  let seqConta = 0;

  async function abrir(orderId = ID_PEDIDO_ANTIGO) {
    await act(async () => {
      raiz.render(
        <OrderDetailsView
          orderId={orderId}
          onBack={() => {}}
          onNavigate={() => {}}
        />,
      );
    });
  }

  async function drenarMicrotarefas() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  const texto = () => hospedeiro.textContent ?? "";
  const botao = (nome: string) =>
    [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === nome,
    ) as HTMLButtonElement | undefined;

  beforeEach(() => {
    seqConta += 1;
    conta.atual = `cliente-antigo-${seqConta}`;
    rede.listas.length = 0;
    rede.pontuais.length = 0;
    rede.eventos.clear();
    localStorage.clear();
    sessionStorage.clear();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("pedido #55 fora da 1ª página: busca por id + user_id via maybeSingle, mostra o pedido e acompanha UPDATE do Realtime", async () => {
    await abrir(ID_PEDIDO_ANTIGO);
    expect(rede.listas).toHaveLength(1);
    expect(texto()).toContain("Sincronizando");

    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();

    // Disparou a busca pontual fallback em vez de exibir "Pedido não encontrado".
    expect(rede.pontuais).toHaveLength(1);
    expect(rede.pontuais[0].usouMaybeSingle).toBe(true);
    expect(rede.pontuais[0].filtros.get("id")).toBe(ID_PEDIDO_ANTIGO);
    expect(rede.pontuais[0].filtros.get("user_id")).toBe(conta.atual);
    expect(texto()).toContain("Sincronizando");
    expect(texto()).not.toContain(NAO_ENCONTRADO);

    await act(async () => {
      rede.pontuais[0].resolve({
        data: linhaPedido(ID_PEDIDO_ANTIGO, 55, conta.atual, {
          status: "processing",
          payment_status: "pago",
        }),
        error: null,
      });
    });
    await drenarMicrotarefas();

    expect(texto()).not.toContain(NAO_ENCONTRADO);
    expect(texto()).not.toContain("Sincronizando");
    expect(texto()).toContain("Meu pedido");
    expect(texto()).toContain(`Produto do ${ID_PEDIDO_ANTIGO}`);
    expect(texto()).toContain("Preparando seu pedido");

    // Atualização ao vivo do pedido #55 pelo Realtime também reflete na ficha.
    const entregar = rede.eventos.get(`user_id=eq.${conta.atual}`);
    expect(entregar).toBeDefined();
    await act(async () => {
      await entregar!({
        eventType: "UPDATE",
        new: linhaPedido(ID_PEDIDO_ANTIGO, 55, conta.atual, {
          status: "shipping",
          payment_status: "pago",
          updated_at: "2026-12-03T15:00:00.000Z",
        }),
        old: { id: ID_PEDIDO_ANTIGO },
      });
    });
    await drenarMicrotarefas();
    expect(texto()).toContain("Chegando até você");
  });

  it("quando o banco devolve null (inexistente ou de outra conta) ou erro 22P02: exibe 'Pedido não encontrado'", async () => {
    await abrir("ped-inexistente");
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(1);

    await act(async () => {
      rede.pontuais[0].resolve({ data: null, error: null });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain(NAO_ENCONTRADO);
    expect(texto()).not.toContain("Não conseguimos carregar agora");

    // Erro 22P02 (sintaxe inválida de UUID) também é "não encontrado", não erro de rede.
    await abrir("id-malformado");
    await act(async () => {
      rede.listas[1].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(2);
    await act(async () => {
      rede.pontuais[1].resolve({
        data: null,
        error: { code: "22P02", message: "invalid input syntax for type uuid" },
      });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain(NAO_ENCONTRADO);
    expect(texto()).not.toContain("Não conseguimos carregar agora");
  });

  it("falha de rede na busca pontual NÃO diz 'Pedido não encontrado' e permite tentar novamente", async () => {
    await abrir(ID_PEDIDO_ANTIGO);
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(1);

    await act(async () => {
      rede.pontuais[0].resolve({
        data: null,
        error: { message: "connection reset" },
      });
    });
    await drenarMicrotarefas();

    expect(texto()).not.toContain(NAO_ENCONTRADO);
    expect(texto()).toContain("Não conseguimos carregar agora");
    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();

    // Tentar de novo encontra o pedido.
    await act(async () => {
      tentar?.click();
    });
    await act(async () => {
      rede.listas[1].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(2);
    await act(async () => {
      rede.pontuais[1].resolve({
        data: linhaPedido(ID_PEDIDO_ANTIGO, 55),
        error: null,
      });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain("Meu pedido");
    expect(texto()).toContain(`Produto do ${ID_PEDIDO_ANTIGO}`);
    expect(texto()).not.toContain("Não conseguimos carregar agora");
  });

  it("busca pontual pendurada estoura prazo de 15 s e exibe aviso recuperável sem falso 'Pedido não encontrado'", async () => {
    vi.useFakeTimers();
    await abrir(ID_PEDIDO_ANTIGO);
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(rede.pontuais).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(14_500);
    });
    expect(texto()).toContain("Sincronizando");
    expect(texto()).not.toContain(NAO_ENCONTRADO);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(texto()).not.toContain(NAO_ENCONTRADO);
    expect(texto()).toContain("Não conseguimos carregar agora");
    expect(botao("Tentar de novo")).toBeDefined();
  });

  it("troca de orderId ou de conta descarta a busca pontual tardia da abertura anterior", async () => {
    await abrir(ID_PEDIDO_ANTIGO);
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(1);

    // Troca para um pedido que está na 1ª página antes de a busca pontual voltar.
    await abrir("ped-001");
    await act(async () => {
      rede.listas[1].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(texto()).toContain("Produto do ped-001");

    // A busca pontual antiga de ped-055 resolve tarde e precisa ser ignorada.
    await act(async () => {
      rede.pontuais[0].resolve({
        data: linhaPedido(ID_PEDIDO_ANTIGO, 55),
        error: null,
      });
    });
    await drenarMicrotarefas();
    expect(texto()).toContain("Produto do ped-001");
    expect(texto()).not.toContain(`Produto do ${ID_PEDIDO_ANTIGO}`);
  });

  it("pedido #50 presente no cache local em pending/aguardando e empurrado para #51+ no servidor: dispara busca pontual e mostra versão fresca (processing/pago)", async () => {
    const t1 = "2026-11-30T10:00:00.000Z";
    const t2 = "2026-12-03T12:00:00.000Z";
    // Cache local com ped-001..ped-050, onde ped-050 ainda está stale (pending/aguardando).
    const cacheLocal = [];
    for (let i = 1; i <= 50; i += 1) {
      const id = `ped-${String(i).padStart(3, "0")}`;
      const baseMs = Date.parse("2026-12-01T12:00:00.000Z") - i * 60_000;
      cacheLocal.push({
        id,
        userId: conta.atual,
        customer: { name: "Cliente Recorrente", whatsapp: "34999999999" },
        items: [
          {
            productId: "prod-1",
            name: `Produto do ${id}`,
            price: 89.9,
            quantity: 1,
            image: "",
          },
        ],
        subtotal: 89.9,
        shipping: 0,
        discount: 0,
        total: 89.9,
        paymentMethod: "online",
        paymentStatus: i === 50 ? "aguardando" : "pago",
        status: i === 50 ? "pending" : "delivered",
        createdAt: new Date(baseMs).toISOString(),
        updatedAt: i === 50 ? t1 : new Date(baseMs).toISOString(),
        cancelledAfterShipping: false,
      });
    }
    localStorage.setItem(
      `ikcous_orders_cache_${conta.atual}`,
      JSON.stringify(cacheLocal),
    );

    await abrir("ped-050");
    // Pinta inicialmente com a cópia do cache (pending/aguardando).
    expect(texto()).toContain("Pedido recebido");

    // No servidor entraram 2 pedidos mais novos: a 1ª página (51 linhas) vai de ped-000a até ped-049 (sem ped-050).
    const paginaNova = [
      linhaPedido("ped-000a", -2),
      linhaPedido("ped-000b", -1),
    ];
    for (let i = 1; i <= 49; i += 1) {
      paginaNova.push(linhaPedido(`ped-${String(i).padStart(3, "0")}`, i));
    }
    await act(async () => {
      rede.listas[0].resolve({ data: paginaNova, error: null });
    });
    await drenarMicrotarefas();

    // Deve disparar busca pontual para revalidar ped-050 no servidor (em vez de aceitar a cópia stale do cache).
    expect(rede.pontuais).toHaveLength(1);
    expect(rede.pontuais[0].filtros.get("id")).toBe("ped-050");

    await act(async () => {
      rede.pontuais[0].resolve({
        data: linhaPedido("ped-050", 50, conta.atual, {
          status: "processing",
          payment_status: "pago",
          updated_at: t2,
        }),
        error: null,
      });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain("Preparando seu pedido");
    expect(texto()).not.toContain("Aguardando confirmação de pagamento");
  });

  it("AbortError externo na busca pontual com tela montada e geração vigente NÃO congela em Sincronizando e oferece Tentar de novo", async () => {
    await abrir(ID_PEDIDO_ANTIGO);
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(1);
    expect(rede.pontuais[0].sinal?.aborted).toBe(false);

    // Aborto externo (troca Wi-Fi/4G, proxy ou suspensão do SO): o nosso AbortController NÃO foi abortado.
    await act(async () => {
      rede.pontuais[0].reject(
        new DOMException("The operation was aborted", "AbortError"),
      );
    });
    await drenarMicrotarefas();

    expect(texto()).not.toContain("Sincronizando");
    expect(texto()).not.toContain(NAO_ENCONTRADO);
    expect(texto()).toContain("Não conseguimos carregar agora");
    const tentar = botao("Tentar de novo");
    expect(tentar).toBeDefined();

    // Tentar de novo recupera o pedido normalmente.
    await act(async () => {
      tentar?.click();
    });
    await act(async () => {
      rede.listas[1].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(2);
    await act(async () => {
      rede.pontuais[1].resolve({
        data: linhaPedido(ID_PEDIDO_ANTIGO, 55),
        error: null,
      });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain("Meu pedido");
    expect(texto()).toContain(`Produto do ${ID_PEDIDO_ANTIGO}`);
  });

  it("fail-closed: resposta da busca pontual sem user_id da conta atual é recusada como 'Pedido não encontrado'", async () => {
    await abrir(ID_PEDIDO_ANTIGO);
    await act(async () => {
      rede.listas[0].resolve({ data: paginaUmTruncada(), error: null });
    });
    await drenarMicrotarefas();
    expect(rede.pontuais).toHaveLength(1);

    await act(async () => {
      rede.pontuais[0].resolve({
        data: linhaPedido(ID_PEDIDO_ANTIGO, 55, conta.atual, {
          user_id: null,
        }),
        error: null,
      });
    });
    await drenarMicrotarefas();

    expect(texto()).toContain(NAO_ENCONTRADO);
    expect(texto()).not.toContain(`Produto do ${ID_PEDIDO_ANTIGO}`);
  });
});
