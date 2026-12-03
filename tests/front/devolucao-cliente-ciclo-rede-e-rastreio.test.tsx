// @vitest-environment jsdom
//
// Lote D2: ciclo de vida, rede, timers e visibilidade nos módulos do cliente:
// - DevolucaoDoPedidoCard: polling de reembolso com ordem/prazo/visibilidade,
//   reset em `atual.id` (e NÃO em `atual.status`), guarda de resposta tardia
//   em cancelar/informarEnvio e fechamento automático do AlertDialog ao perder
//   a ação "cancelar".
// - useDevolucaoCliente: falha de rede em cancelar/informarEnvio tratada como
//   incerta, e cancelamento/descarte de foto e solicitação após unmount/troca.
// - OrderDetailsView: timer do botão de copiar rastreio (clearTimeout +
//   unmount/troca de orderId) e trava síncrona + limpeza de "Tentar de novo".
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type Desfecho,
  type DevolucaoDoCliente,
  useDevolucaoCliente,
} from "@/hooks/useDevolucaoCliente";
import type { Order } from "@/types";
import type { DevolucaoDetalhe } from "@/types/devolucao";

const {
  rpc,
  fromFn,
  upload,
  remove,
  redimensionar,
  copiar,
  fetchUserOrdersMock,
} = vi.hoisted(() => ({
  rpc: vi.fn(),
  fromFn: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  redimensionar: vi.fn(),
  copiar: vi.fn(),
  fetchUserOrdersMock: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    from: fromFn,
    storage: { from: () => ({ upload, remove }) },
  },
}));
vi.mock("@/lib/redimensiona-imagem", () => ({
  redimensionarImagem: redimensionar,
}));
vi.mock("@/lib/copiar-para-clipboard", () => ({
  copiarParaClipboard: copiar,
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

let mockOrdersList: Order[] = [];
let mockOrdersLoadError: string | null = null;

vi.mock("@/hooks/useOrders", () => ({
  ErroCancelamentoNaoConcluido: class extends Error {},
  useOrders: () => ({
    orders: mockOrdersList,
    ordersLoadError: mockOrdersLoadError,
    fetchUserOrders: fetchUserOrdersMock,
    updateOrderStatus: vi.fn(),
    reenviarComprovante: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "user-1" }, profile: null, loading: false }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { enableReviews: false, whatsappNumber: "34999999999" },
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pendente<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

function criarDevolucao(
  over: Partial<DevolucaoDetalhe> = {},
): DevolucaoDetalhe {
  return {
    id: "d-1",
    protocolo: "DV1",
    order_id: "o-1",
    tipo: "arrependimento",
    motivo: "desisti",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: "reembolso",
    modalidade: "nacional",
    metodo_retorno: "envio_proprio",
    status: "aprovada",
    valor_itens: 100,
    valor_frete_ida: 0,
    valor_reembolso: 100,
    refund_id: null,
    reembolso_manual: false,
    fotos: [],
    codigo_rastreio: null,
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: null,
    entregue_em: null,
    prazo_ate: "2026-12-10",
    politica: null,
    created_at: "2026-12-01T12:00:00Z",
    aprovada_em: "2026-12-02T12:00:00Z",
    postada_em: null,
    recebida_em: null,
    concluida_em: null,
    encerrada_em: null,
    itens: [
      {
        id: "i-1",
        order_item_id: "oi-1",
        product_id: "p-1",
        variant_id: null,
        product_name: "Tênis",
        image_url: null,
        quantidade: 1,
        valor_unitario: 100,
        condicao: null,
        reestocar: null,
        reestocado_em: null,
      },
    ],
    eventos: [],
    pedido: null,
    ...over,
  } as DevolucaoDetalhe;
}

const criarPedido = (id: string, trackingCode: string): Order => ({
  id,
  customer: { name: "Cliente Teste", whatsapp: "34999999999" },
  items: [
    {
      productId: "prod-1",
      name: "Blusa Teste",
      price: 100,
      quantity: 1,
      image: "",
    },
  ],
  subtotal: 100,
  shipping: 0,
  discount: 0,
  total: 100,
  paymentMethod: "cash",
  paymentStatus: null,
  status: "shipping",
  trackingCode,
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  cancelledAfterShipping: false,
});

const ELEGIBILIDADE = {
  pode: true,
  modalidade: "nacional",
  janelas: {},
  itens: [],
  politica: {
    prazo_arrependimento_dias: 7,
    prazo_troca_dias: 30,
    prazo_vicio_dias: 90,
  },
};

let raiz: Root;
let hospedeiro: HTMLDivElement;

function definirVisibilidade(estado: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => estado,
  });
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  vi.clearAllMocks();
  definirVisibilidade("visible");
  mockOrdersList = [];
  mockOrdersLoadError = null;
  fetchUserOrdersMock.mockResolvedValue([]);
  fromFn.mockImplementation((tabela: string) => {
    if (tabela === "order_refunds") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: { status: "pendente" }, error: null }),
          }),
        }),
      };
    }
    return {
      select: () => ({
        eq: () => ({
          in: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
        }),
      }),
    };
  });
  rpc.mockImplementation((nome: string) =>
    Promise.resolve({
      data: nome === "devolucao_elegibilidade" ? ELEGIBILIDADE : [],
      error: null,
    }),
  );
  upload.mockResolvedValue({ data: { path: "x" }, error: null });
  remove.mockResolvedValue({ data: [], error: null });
  redimensionar.mockImplementation(async (arquivo: File) => arquivo);
  copiar.mockResolvedValue(true);

  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const botaoPorTexto = (texto: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;

describe("DevolucaoDoPedidoCard — ciclo de vida, polling e AlertDialog", () => {
  it("pausa polling de reembolso quando aba fica hidden, relê ao voltar visible e descarta resposta fora de ordem", async () => {
    const r1 = pendente<{ data: { status: string } | null; error: unknown }>();
    const r2 = pendente<{ data: { status: string } | null; error: unknown }>();
    let chamadasRefund = 0;
    fromFn.mockImplementation((tabela: string) => {
      if (tabela === "order_refunds") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => {
                chamadasRefund += 1;
                if (chamadasRefund === 1) return r1.promessa;
                if (chamadasRefund === 2) return r2.promessa;
                return Promise.resolve({
                  data: { status: "concluido" },
                  error: null,
                });
              },
            }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            in: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    });

    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({
            status: "concluida",
            resolucao_final: "reembolso",
            reembolso_manual: false,
            refund_id: "ref-1",
          })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={vi.fn()}
        />,
      );
    });
    expect(chamadasRefund).toBe(1);

    // Aba fica hidden -> polling para; avançar 60s não faz novas consultas.
    definirVisibilidade("hidden");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(chamadasRefund).toBe(1);

    // Aba volta a visible -> dispara r2 imediatamente.
    definirVisibilidade("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(chamadasRefund).toBe(2);

    // Com r1 (rodada 1) e r2 (rodada 2) ambos pendentes (ativo === true),
    // r1 resolve primeiro com "concluido" e é descartado por rodada !== rodadaAtual.
    await act(async () => {
      r1.resolver({ data: { status: "concluido" }, error: null });
    });
    expect(hospedeiro.textContent).not.toContain("liberado");

    // Só quando r2 (rodada atual) resolve com "concluido" a tela atualiza.
    await act(async () => {
      r2.resolver({ data: { status: "concluido" }, error: null });
    });
    expect(hospedeiro.textContent).toContain("liberado");
  });

  it("useStatusDoReembolso usa aguardarComPrazo e descarta resposta que chega após 12 s", async () => {
    let chamadasRefund = 0;
    const pendurada = pendente<{
      data: { status: string } | null;
      error: unknown;
    }>();
    fromFn.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => {
            chamadasRefund += 1;
            if (chamadasRefund === 1) return pendurada.promessa;
            return Promise.resolve({
              data: { status: "concluido" },
              error: null,
            });
          },
        }),
      }),
    }));

    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={criarDevolucao({
            status: "concluida",
            resolucao_final: "reembolso",
            reembolso_manual: false,
            refund_id: "ref-2",
          })}
          anteriores={[]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={vi.fn()}
        />,
      );
    });
    expect(chamadasRefund).toBe(1);

    // Aos 12 s o aguardarComPrazo encerra a espera da 1ª consulta.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    // Resposta que chega aos 13 s (depois do prazo de 12 s) é ignorada.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
      pendurada.resolver({ data: { status: "concluido" }, error: null });
    });
    expect(hospedeiro.textContent).not.toContain("liberado");

    // Em 15 s totais o polling faz a 2ª consulta e conclui.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(chamadasRefund).toBe(2);
    expect(hospedeiro.textContent).toContain("liberado");
  });

  it("trocar atual.id reseta estado e ignora resposta tardia, mas mudar só atual.status preserva erro de envioJaAvancou", async () => {
    const p1 = pendente<Desfecho>();
    const onInformarEnvio = vi.fn(() => p1.promessa);
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );

    const renderCard = async (atual: DevolucaoDetalhe) => {
      await act(async () => {
        raiz.render(
          <DevolucaoDoPedidoCard
            atual={atual}
            anteriores={[]}
            enderecoDaLoja={null}
            horarioDaLoja={null}
            onCancelar={vi.fn()}
            onInformarEnvio={onInformarEnvio}
          />,
        );
      });
    };

    await renderCard(
      criarDevolucao({
        id: "d-1",
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "POST12345",
      }),
    );

    await act(async () => {
      botaoPorTexto("Já postei o pacote")?.click();
    });
    expect(botaoPorTexto("Já postei o pacote")?.disabled).toBe(true);

    // Troca de devolução (atual.id = "d-2") com a promise de d-1 ainda em voo:
    await renderCard(
      criarDevolucao({
        id: "d-2",
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "POST99999",
      }),
    );
    expect(botaoPorTexto("Já postei o pacote")?.disabled).toBe(false);

    // Resposta tardia de d-1 falha, mas NÃO pinta erro em d-2 nem mostra toast.
    await act(async () => {
      p1.resolver({ ok: false, erro: "Erro tardio de d-1" });
    });
    expect(hospedeiro.textContent).not.toContain("Erro tardio de d-1");
    expect(toast.success).not.toHaveBeenCalled();

    // Agora em d-2, um envio falha e logo em seguida apenas atual.status muda para "recebida":
    onInformarEnvio.mockResolvedValueOnce({
      ok: false,
      erro: "Só depois da aprovação.",
    });
    await act(async () => {
      botaoPorTexto("Já postei o pacote")?.click();
    });
    expect(hospedeiro.textContent).toContain("Só depois da aprovação.");

    await renderCard(
      criarDevolucao({
        id: "d-2",
        status: "recebida",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "POST99999",
      }),
    );
    expect(hospedeiro.textContent).toContain(
      "Essa devolução já avançou; veja o status acima.",
    );
  });

  it("fecha e limpa o AlertDialog de cancelamento quando a devolução perde a ação 'cancelar'", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    const renderCard = async (atual: DevolucaoDetalhe) => {
      await act(async () => {
        raiz.render(
          <DevolucaoDoPedidoCard
            atual={atual}
            anteriores={[]}
            enderecoDaLoja={null}
            horarioDaLoja={null}
            onCancelar={vi.fn()}
            onInformarEnvio={vi.fn()}
          />,
        );
      });
    };

    await renderCard(criarDevolucao({ id: "d-1", status: "solicitada" }));
    await act(async () => {
      botaoPorTexto("Cancelar devolução")?.click();
    });
    expect(document.body.textContent).toContain("Cancelar esta devolução?");

    // Passa a ter me_reverse_id preso -> não tem mais ação "cancelar"
    await renderCard(
      criarDevolucao({
        id: "d-1",
        status: "aprovada",
        me_reverse_id: "me-1",
      }),
    );
    expect(document.body.textContent).not.toContain("Cancelar esta devolução?");

    // Se voltar a poder cancelar, não reabre sozinho.
    await renderCard(criarDevolucao({ id: "d-1", status: "solicitada" }));
    expect(document.body.textContent).not.toContain("Cancelar esta devolução?");
  });
});

describe("useDevolucaoCliente — rede incerta e descarte em troca/unmount", () => {
  let leitura: DevolucaoDoCliente;
  function Sonda({ id }: { id: string }) {
    const lida = useDevolucaoCliente(id, true);
    useEffect(() => {
      leitura = lida;
    });
    return null;
  }

  it("cancelar e informarEnvio tratam falha de rede (error e throw) como envio incerto", async () => {
    await act(async () => {
      raiz.render(<Sonda id="o-1" />);
    });

    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "TypeError: Failed to fetch", code: "" },
    });
    let r1: Desfecho | undefined;
    await act(async () => {
      r1 = await leitura.cancelar("d-1");
    });
    expect(r1).toEqual({
      ok: false,
      erro: "Sem resposta da rede. Confira se a mudança apareceu no pedido antes de tentar de novo.",
    });

    rpc.mockRejectedValueOnce(new TypeError("Load failed"));
    let r2: Desfecho | undefined;
    await act(async () => {
      r2 = await leitura.cancelar("d-1");
    });
    expect(r2).toEqual({
      ok: false,
      erro: "Sem resposta da rede. Confira se a mudança apareceu no pedido antes de tentar de novo.",
    });

    rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "TypeError: Failed to fetch", code: "" },
    });
    let r3: Desfecho | undefined;
    await act(async () => {
      r3 = await leitura.informarEnvio("d-1", "AB123456789BR");
    });
    expect(r3).toEqual({
      ok: false,
      erro: "Sem resposta da rede. Confira se a mudança apareceu no pedido antes de tentar de novo.",
    });

    rpc.mockRejectedValueOnce(new TypeError("Load failed"));
    let r4: Desfecho | undefined;
    await act(async () => {
      r4 = await leitura.informarEnvio("d-1", "AB123456789BR");
    });
    expect(r4).toEqual({
      ok: false,
      erro: "Sem resposta da rede. Confira se a mudança apareceu no pedido antes de tentar de novo.",
    });
  });

  it("enviarFoto aborta antes do upload se trocar de pedido no redimensionamento e descarta se trocar durante o upload", async () => {
    const redimPend = pendente<File>();
    redimensionar.mockReturnValueOnce(redimPend.promessa);

    await act(async () => {
      raiz.render(<Sonda id="o-1" />);
    });

    const arquivo = new File(["abc"], "foto.jpg", { type: "image/jpeg" });
    let promessaFoto1!: Promise<Desfecho<string>>;
    await act(async () => {
      promessaFoto1 = leitura.enviarFoto(arquivo, "user-1");
    });

    // Troca para o-2 antes de terminar o redimensionamento.
    await act(async () => {
      raiz.render(<Sonda id="o-2" />);
    });
    await act(async () => {
      redimPend.resolver(arquivo);
    });
    const res1 = await promessaFoto1;
    expect(res1.ok).toBe(false);
    expect(upload).not.toHaveBeenCalled();

    // Agora testa troca durante o upload (com upload concluindo sem erro -> chama remove).
    redimensionar.mockImplementationOnce(async (f: File) => f);
    const uploadPend = pendente<{ data: unknown; error: unknown }>();
    upload.mockReturnValueOnce(uploadPend.promessa);

    let promessaFoto2!: Promise<Desfecho<string>>;
    await act(async () => {
      promessaFoto2 = leitura.enviarFoto(arquivo, "user-1");
    });
    expect(upload).toHaveBeenCalledTimes(1);

    await act(async () => {
      raiz.render(<Sonda id="o-3" />);
    });
    await act(async () => {
      uploadPend.resolver({ data: { path: "p" }, error: null });
    });
    const res2 = await promessaFoto2;
    expect(res2.ok).toBe(false);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("solicitar não grava solicitacaoIncertaRef após troca de pedido/unmount", async () => {
    const rpcPend = pendente<{ data: unknown; error: unknown }>();
    await act(async () => {
      raiz.render(<Sonda id="o-1" />);
    });

    rpc.mockImplementation((nome: string) => {
      if (nome === "solicitar_devolucao") return rpcPend.promessa;
      return Promise.resolve({
        data: nome === "devolucao_elegibilidade" ? ELEGIBILIDADE : [],
        error: null,
      });
    });

    let promessaSolicitar!: Promise<Desfecho<unknown>>;
    await act(async () => {
      promessaSolicitar = leitura.solicitar({
        itens: [{ order_item_id: "oi-1", quantidade: 1 }],
        motivo: "desisti",
        detalhe: "",
        resolucao: "reembolso",
        metodo: "envio_proprio",
        fotos: [],
      });
    });

    // Troca para o-2 enquanto solicitar_devolucao está pendente e estoura prazo.
    await act(async () => {
      raiz.render(<Sonda id="o-2" />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await promessaSolicitar;

    // Volta ao pedido o-1 com `devolucoes_do_pedido` falhando: se `solicitacaoIncertaRef`
    // tivesse sido gravado ao sair de o-1, `solicitar` barraria aqui com SEM_RESPOSTA
    // em vez de chamar `solicitar_devolucao`.
    await act(async () => {
      raiz.render(<Sonda id="o-1" />);
    });
    rpc.mockImplementation((nome: string) => {
      if (nome === "solicitar_devolucao") {
        return Promise.resolve({
          data: {
            id: "dev-ok",
            protocolo: "DV-OK",
            tipo: "arrependimento",
            status: "solicitada",
          },
          error: null,
        });
      }
      if (nome === "devolucoes_do_pedido") {
        return Promise.resolve({
          data: null,
          error: { message: "falha na releitura" },
        });
      }
      return Promise.resolve({
        data: ELEGIBILIDADE,
        error: null,
      });
    });

    let resFinal: Desfecho<unknown> | undefined;
    await act(async () => {
      resFinal = await leitura.solicitar({
        itens: [{ order_item_id: "oi-1", quantidade: 1 }],
        motivo: "desisti",
        detalhe: "",
        resolucao: "reembolso",
        metodo: "envio_proprio",
        fotos: [],
      });
    });
    expect(resFinal).toMatchObject({ ok: true });
  });
});

describe("OrderDetailsView — timer de copiar rastreio e trava de Tentar de novo", () => {
  it("cancela o timer anterior ao copiar rastreio duas vezes e reseta ao trocar de orderId", async () => {
    const p1 = criarPedido("pedido-1", "AA111111111BR");
    const p2 = criarPedido("pedido-2", "BB222222222BR");
    mockOrdersList = [p1, p2];
    fetchUserOrdersMock.mockResolvedValue([p1, p2]);

    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    const renderView = async (orderId: string) => {
      await act(async () => {
        raiz.render(
          <OrderDetailsView
            orderId={orderId}
            onBack={() => {}}
            onNavigate={() => {}}
          />,
        );
      });
    };

    await renderView("pedido-1");
    const btnCopiar = () =>
      hospedeiro.querySelector<HTMLButtonElement>(
        'button[title="Copiar código de rastreio"]',
      );

    await act(async () => btnCopiar()?.click());
    expect(btnCopiar()?.querySelector(".lucide-check")).not.toBeNull();

    // Avança 1500 ms e clica novamente: o 1º timer é cancelado.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    await act(async () => btnCopiar()?.click());

    // Em +600 ms (2100 ms do 1º clique), o visto ainda está visível!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(btnCopiar()?.querySelector(".lucide-check")).not.toBeNull();

    // Trocar de pedido zera o visto imediatamente.
    await renderView("pedido-2");
    expect(btnCopiar()?.querySelector(".lucide-copy")).not.toBeNull();
    expect(btnCopiar()?.querySelector(".lucide-check")).toBeNull();
  });

  it("trava duplo clique síncrono em 'Tentar de novo' e reseta trava ao trocar de orderId", async () => {
    const p1 = criarPedido("pedido-1", "AA111111111BR");
    const p2 = criarPedido("pedido-2", "BB222222222BR");
    mockOrdersList = [p1, p2];
    mockOrdersLoadError = "Falha de conexão";

    const buscaPendente = pendente<Order[]>();
    fetchUserOrdersMock.mockResolvedValue([p1, p2]);

    const { OrderDetailsView } = await import(
      "@/views/customer/OrderDetailsView"
    );
    const renderView = async (orderId: string) => {
      await act(async () => {
        raiz.render(
          <OrderDetailsView
            orderId={orderId}
            onBack={() => {}}
            onNavigate={() => {}}
          />,
        );
      });
    };

    await renderView("pedido-1");
    const chamadasIniciais = fetchUserOrdersMock.mock.calls.length;
    fetchUserOrdersMock.mockReturnValue(buscaPendente.promessa);

    const btnTentar = botaoPorTexto("Tentar de novo");
    expect(btnTentar).toBeDefined();

    await act(async () => {
      btnTentar?.click();
      btnTentar?.click();
    });
    expect(fetchUserOrdersMock.mock.calls.length).toBe(chamadasIniciais + 1);
    expect(botaoPorTexto("Carregando…")?.disabled).toBe(true);

    // Troca para pedido-2 enquanto buscaPendente de pedido-1 ainda está pendurada:
    fetchUserOrdersMock.mockResolvedValue([p1, p2]);
    await renderView("pedido-2");
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);

    // Quando a busca antiga de pedido-1 resolver, não interfere no pedido-2.
    await act(async () => {
      buscaPendente.resolver([p1, p2]);
    });
    expect(botaoPorTexto("Tentar de novo")?.disabled).toBe(false);
  });
});
