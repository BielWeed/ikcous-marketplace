// @vitest-environment jsdom
//
// Ficha do pedido (painel): a anotação interna e o código de rastreio
// DIGITADOS e não salvos sumiam quando a ficha fechava (toque na aba
// "Pedidos") ou passava direto a outro pedido. Agora o rascunho fica em
// memória, por pedido, e volta ao reabrir; salvar, cancelar a edição e
// sair da conta o apagam. Valor que outro aparelho salvou nesse meio tempo
// aparece com aviso, nunca é sobrescrito em silêncio.
import type { Order } from "@/types";
import { limparCachesDeAdmin } from "@/utils/admin_cache";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { banco, rastreio, gravarNota, servidor } = vi.hoisted(() => ({
  // "Banco" das anotações internas; o carimbo é derivado do texto.
  banco: new Map<string, string>(),
  rastreio: vi.fn(),
  gravarNota: vi.fn(),
  // Respostas do servidor para o rastreio: linhas gravadas e a releitura.
  servidor: {
    linhas: [{ id: "A" }] as { id: string }[],
    releitura: (): Promise<unknown> =>
      Promise.resolve({ data: null, error: null }),
    // Preenchida: a gravação fica sem resposta até o teste responder.
    semResposta: null as null | ((resposta: unknown) => void) | "esperar",
  },
}));
const carimboDe = (nota: string) => `v-${nota}`;

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: () => ({
        eq: (_coluna: string, id: string) => {
          const consulta = {
            abortSignal: () => consulta,
            neq: () => ({
              limit: () => Promise.resolve({ data: [], error: null }),
            }),
            maybeSingle: () => {
              if (tabela === "marketplace_orders") return servidor.releitura();
              if (tabela !== "marketplace_order_internal_notes") {
                return Promise.resolve({ data: null, error: null });
              }
              const nota = banco.get(id);
              return Promise.resolve({
                data:
                  nota === undefined
                    ? null
                    : { note: nota, updated_at: carimboDe(nota) },
                error: null,
              });
            },
          };
          return consulta;
        },
      }),
      insert: (valores: { order_id: string; note: string }) => ({
        select: () => {
          gravarNota(valores.order_id, valores.note);
          if (banco.has(valores.order_id)) {
            return Promise.resolve({ data: null, error: { code: "23505" } });
          }
          banco.set(valores.order_id, valores.note);
          return Promise.resolve({
            data: [{ updated_at: carimboDe(valores.note) }],
            error: null,
          });
        },
      }),
      update: (valores: { note?: string; tracking_code?: string }) => {
        const filtros = new Map<string, unknown>();
        const cadeia = {
          eq: (coluna: string, valor: unknown) => {
            filtros.set(coluna, valor);
            return cadeia;
          },
          or: () => cadeia,
          select: () => {
            if (tabela !== "marketplace_order_internal_notes") {
              rastreio(valores.tracking_code, filtros.get("tracking_code"));
              if (servidor.semResposta) {
                return new Promise((resolve) => {
                  servidor.semResposta = resolve;
                });
              }
              return Promise.resolve({ data: servidor.linhas, error: null });
            }
            const id = filtros.get("order_id") as string;
            gravarNota(id, valores.note);
            const bate =
              banco.has(id) &&
              filtros.get("updated_at") === carimboDe(banco.get(id) ?? "");
            if (!bate) return Promise.resolve({ data: [], error: null });
            banco.set(id, valores.note as string);
            if (servidor.semResposta) {
              return new Promise((resolve) => {
                servidor.semResposta = resolve;
              });
            }
            return Promise.resolve({
              data: [{ updated_at: carimboDe(valores.note as string) }],
              error: null,
            });
          },
        };
        return cadeia;
      },
    }),
    functions: { invoke: vi.fn() },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/components/admin/orders/EtiquetaDoPedidoCard", () => ({
  EtiquetaDoPedidoCard: () => null,
}));
vi.mock("@/components/admin/orders/EstornoCard", () => ({
  EstornoCard: () => null,
}));
vi.mock("@/components/admin/orders/DevolucaoDoPedidoAdminCard", () => ({
  DevolucaoDoPedidoAdminCard: () => null,
}));

import { OrderDetail } from "@/components/admin/orders/OrderDetail";
import { PRAZO_DAS_ACOES_DO_PEDIDO_MS } from "@/lib/prazo-da-requisicao";
import { toast } from "sonner";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function pedido(id = "A", trackingCode = `CODIGO-${id}`): Order {
  return {
    id,
    notes: "",
    trackingCode,
    customer: { name: "Cliente Teste", whatsapp: "34999999999" },
    items: [],
    subtotal: 100,
    shipping: 0,
    discount: 0,
    total: 100,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status: "processing",
    createdAt: "2026-10-16T10:00:00Z",
    updatedAt: "2026-10-16T10:00:00Z",
    cancelledAfterShipping: false,
  };
}

describe("ficha do pedido — o rascunho não salvo volta ao reabrir", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;
  const onStatusChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    limparCachesDeAdmin();
    servidor.linhas = [{ id: "A" }];
    servidor.semResposta = null;
    servidor.releitura = () => Promise.resolve({ data: null, error: null });
    banco.clear();
    banco.set("A", "Interna de A");
    banco.set("B", "Interna de B");
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
  });

  async function assentar() {
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  async function mostrar(order: Order) {
    await act(async () => {
      raiz.render(
        <OrderDetail order={order} onStatusChange={onStatusChange} />,
      );
    });
    await assentar();
  }

  // A ficha fecha de verdade (toque na aba "Pedidos").
  async function fechar() {
    await act(async () => raiz.render(<div />));
  }

  const campo = <T extends HTMLElement = HTMLTextAreaElement>(s: string) =>
    hospedeiro.querySelector<T>(s);
  const nota = () => campo("#notes-textarea")?.value;
  const codigo = () => campo<HTMLInputElement>("#tracking-input")?.value;

  async function clicar(texto: string) {
    const botao = [...hospedeiro.querySelectorAll("button")].find(
      (b) =>
        b.textContent === texto ||
        b.getAttribute("title") === texto ||
        b.getAttribute("aria-label") === texto,
    );
    if (!botao) throw new Error(`Botão ausente: ${texto}`);
    await act(async () => botao.click());
    await assentar();
  }

  function digitar(seletor: string, texto: string) {
    const elemento = campo<HTMLInputElement>(seletor);
    if (!elemento) throw new Error(`Campo ausente: ${seletor}`);
    const setter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(elemento),
      "value",
    )?.set;
    act(() => {
      setter?.call(elemento, texto);
      elemento.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function rascunhar(order: Order, anotacao: string, rastreador: string) {
    await mostrar(order);
    await clicar("Editar notas");
    digitar("#notes-textarea", anotacao);
    await clicar("Editar Código");
    digitar("#tracking-input", rastreador);
  }

  it("fechar e reabrir a ficha devolve a anotação e o código digitados, sem gravar nada", async () => {
    await rascunhar(pedido("A"), "Entregar depois das 18h", "BR111111111BR");
    await fechar();
    await mostrar(pedido("A"));

    expect(nota()).toBe("Entregar depois das 18h");
    expect(codigo()).toBe("BR111111111BR");
    expect(gravarNota).not.toHaveBeenCalled();
    expect(rastreio).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(hospedeiro.textContent).not.toContain("mudou em outro aparelho");
  });

  it("passar direto a outro pedido não leva o rascunho junto, e voltar o devolve", async () => {
    await rascunhar(pedido("A"), "Rascunho de A", "BR111111111BR");
    await mostrar(pedido("B"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(campo("#tracking-input")).toBeNull();
    await clicar("Editar notas");
    expect(nota()).toBe("Interna de B");

    await mostrar(pedido("A"));
    expect(nota()).toBe("Rascunho de A");
    expect(codigo()).toBe("BR111111111BR");
  });

  it("cancelar a edição apaga o rascunho: ao reabrir os campos vêm fechados", async () => {
    await rascunhar(pedido("A"), "Desisti disto", "BR111111111BR");
    await clicar("Cancelar edição das anotações");
    await clicar("Cancelar edição do código");
    await fechar();
    await mostrar(pedido("A"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(campo("#tracking-input")).toBeNull();
  });

  it("salvar apaga o rascunho: a mudança seguinte de outro aparelho não traz o texto antigo", async () => {
    await mostrar(pedido("A"));
    await clicar("Editar notas");
    digitar("#notes-textarea", "Já salva");
    await clicar("Salvar");
    await clicar("Editar Código");
    digitar("#tracking-input", "BR111111111BR");
    await clicar("Salvar");
    await fechar();

    banco.set("A", "Mudada depois em outro aparelho");
    await mostrar(pedido("A", "BR222222222BR"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(campo("#tracking-input")).toBeNull();
    expect(hospedeiro.textContent).toContain("Mudada depois em outro aparelho");
  });

  it("anotação salva em outro aparelho: o rascunho volta com a nova à vista, e o primeiro Salvar não a sobrescreve", async () => {
    await mostrar(pedido("A"));
    await clicar("Editar notas");
    digitar("#notes-textarea", "Meu rascunho");
    await fechar();

    banco.set("A", "Escrita no outro aparelho");
    await mostrar(pedido("A"));

    expect(nota()).toBe("Meu rascunho");
    expect(hospedeiro.textContent).toContain("mudou em outro aparelho");
    expect(hospedeiro.textContent).toContain("Escrita no outro aparelho");

    await clicar("Salvar");
    expect(banco.get("A")).toBe("Escrita no outro aparelho");
    expect(nota()).toBe("Meu rascunho");

    await clicar("Salvar");
    expect(banco.get("A")).toBe("Meu rascunho");
  });

  it("código salvo em outro aparelho: o rascunho volta com aviso, e o Salvar só vale sobre o código que ela viu", async () => {
    await mostrar(pedido("A"));
    await clicar("Editar Código");
    digitar("#tracking-input", "BR111111111BR");
    await fechar();

    await mostrar(pedido("A", "BR222222222BR"));

    expect(codigo()).toBe("BR111111111BR");
    expect(toast.info).toHaveBeenCalledWith(
      "O código de rastreio mudou em outro aparelho. O que você digitou foi mantido.",
    );
    await clicar("Salvar");
    // A gravação é condicionada ao código ANTIGO: no banco real dá 0 linhas.
    expect(rastreio).toHaveBeenCalledWith("BR111111111BR", "CODIGO-A");
  });

  it("outro aparelho salvou exatamente o que ela digitou: não há rascunho a devolver", async () => {
    await rascunhar(pedido("A"), "Igual", "BR111111111BR");
    await fechar();

    banco.set("A", "Igual");
    await mostrar(pedido("A", "BR111111111BR"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(campo("#tracking-input")).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("sair ou trocar de conta apaga os rascunhos; nada vai para o aparelho", async () => {
    const gravarNoAparelho = vi.spyOn(Storage.prototype, "setItem");
    await rascunhar(pedido("A"), "Dado da cliente", "BR111111111BR");
    await fechar();
    expect(JSON.stringify(gravarNoAparelho.mock.calls)).not.toContain(
      "Dado da cliente",
    );
    gravarNoAparelho.mockRestore();

    limparCachesDeAdmin();
    await mostrar(pedido("A"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(campo("#tracking-input")).toBeNull();
  });

  it.each(["a ficha aberta", "a ficha já noutro pedido"])(
    "0 linhas e o código já no servidor, com %s: o rascunho acaba e não volta depois de superado",
    async (caso) => {
      servidor.linhas = [];
      let responder!: (resposta: unknown) => void;
      servidor.releitura = () =>
        new Promise((resolve) => {
          responder = resolve;
        });
      await mostrar(pedido("A"));
      await clicar("Editar Código");
      digitar("#tracking-input", "BR111111111BR");
      await clicar("Salvar");
      if (caso === "a ficha já noutro pedido") await mostrar(pedido("B"));
      await act(async () =>
        responder({
          data: { tracking_code: "BR111111111BR" },
          error: null,
        }),
      );
      await fechar();

      await mostrar(pedido("A", "BR222222222BR"));

      expect(campo("#tracking-input")).toBeNull();
      expect(toast.info).not.toHaveBeenCalled();
    },
  );

  // "Salvar" sem resposta: estoura o prazo, a ficha relê, e a resposta
  // original se perde (erro de rede) depois de o banco ter gravado.
  async function salvarSemResposta() {
    servidor.semResposta = "esperar";
    vi.useFakeTimers();
    const salvar = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent === "Salvar",
    );
    await act(async () => salvar?.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PRAZO_DAS_ACOES_DO_PEDIDO_MS);
    });
    vi.useRealTimers();
    const responder = servidor.semResposta as unknown;
    if (typeof responder !== "function") throw new Error("nada foi enviado");
    await act(async () =>
      responder({ data: null, error: new Error("rede caiu") }),
    );
    await assentar();
  }

  it("prazo estourado e o código relido é o enviado: o rascunho acaba e não volta depois de superado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    servidor.releitura = () =>
      Promise.resolve({
        data: { tracking_code: "BR111111111BR" },
        error: null,
      });
    await mostrar(pedido("A"));
    await clicar("Editar Código");
    digitar("#tracking-input", "BR111111111BR");
    await salvarSemResposta();
    await fechar();

    await mostrar(pedido("A", "BR222222222BR"));

    expect(campo("#tracking-input")).toBeNull();
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("prazo estourado e a anotação relida é a enviada: o rascunho acaba e não volta depois de superado", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await mostrar(pedido("A"));
    await clicar("Editar notas");
    digitar("#notes-textarea", "Já chegou");
    await salvarSemResposta();
    await fechar();

    banco.set("A", "Superada em outro aparelho");
    await mostrar(pedido("A"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(hospedeiro.textContent).toContain("Superada em outro aparelho");
  });

  it("conflito em que a anotação salva já é a enviada: o rascunho acaba e não volta depois de superado", async () => {
    await mostrar(pedido("A"));
    await clicar("Editar notas");
    digitar("#notes-textarea", "Já chegou");
    // Um envio anterior, de resposta perdida, já tinha gravado este texto.
    banco.set("A", "Já chegou");
    await clicar("Salvar");
    await fechar();

    banco.set("A", "Superada em outro aparelho");
    await mostrar(pedido("A"));

    expect(campo("#notes-textarea")).toBeNull();
    expect(hospedeiro.textContent).toContain("Superada em outro aparelho");
  });
});
