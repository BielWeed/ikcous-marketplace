// @vitest-environment jsdom
/**
 * Lote 330 — a ficha do pedido reconhece a gravação que ela mesma fez quando
 * a resposta anterior se perdeu na rede:
 *
 * (1b) Anotação interna: se a primeira gravação chegou ao servidor mas a
 * resposta se perdeu (estourou o prazo da tela), a releitura de fundo atualiza
 * o carimbo (`updated_at`) SOMENTE quando o texto relido é igual ao que esta
 * tela enviou. O próximo Salvar usa o carimbo novo sem conflito falso; se a
 * releitura trouxer um texto diferente (outro aparelho), o carimbo antigo é
 * preservado e o conflito segue protegendo a edição do outro aparelho.
 *
 * (5) Código de rastreio: se o update condicionado ao código anterior devolve
 * zero linhas porque o servidor já tem o código enviado (após a mesma
 * normalização usada no envio), a ficha trata como sucesso sem nova chamada e
 * sem acusar conflito de outro aparelho; se o servidor tiver outro código, o
 * conflito permanece como hoje.
 */
import type { Order, OrderStatus } from "@/types";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type RespostaNota = {
  data: Array<{ updated_at: string }> | null;
  error: Error | { code: string; message?: string } | null;
};

type EnvioNotaControlado = {
  gravarAntesDePerderResposta: boolean;
  resposta: Promise<RespostaNota>;
};

const {
  bancoNotas,
  rastreios,
  carimbo,
  gravacoesNota,
  updatesRastreio,
  estado,
} = vi.hoisted(() => ({
  bancoNotas: new Map<string, { note: string; updated_at: string }>(),
  rastreios: new Map<string, string | null>(),
  carimbo: { n: 0 },
  gravacoesNota: [] as Array<{
    operacao: "insert" | "update" | "delete";
    valores?: unknown;
    filtros: Array<[string, unknown]>;
  }>,
  updatesRastreio: [] as Array<{
    pedidoId: string;
    trackingCode: string | null;
    condicao: string;
    linhasAfetadas: number;
  }>,
  estado: {
    proximoEnvioNota: null as EnvioNotaControlado | null,
    leiturasNota: 0,
  },
}));

function novoCarimbo() {
  carimbo.n += 1;
  return `2026-12-12T10:00:00.${String(carimbo.n).padStart(6, "0")}+00:00`;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      const consultaNota = (
        operacao: "insert" | "update" | "delete",
        valores?: { order_id?: string; note?: string },
      ) => {
        const filtros: Array<[string, unknown]> = [];
        const aplicarNoServidor = (): RespostaNota => {
          const id =
            (filtros.find(([c]) => c === "order_id")?.[1] as string) ??
            valores?.order_id ??
            "";
          const atual = bancoNotas.get(id);
          if (operacao === "insert") {
            if (atual) {
              return {
                data: null,
                error: { code: "23505", message: "duplicate key" },
              };
            }
            const updated_at = novoCarimbo();
            bancoNotas.set(id, {
              note: valores?.note ?? "",
              updated_at,
            });
            return { data: [{ updated_at }], error: null };
          }
          const bate =
            atual !== undefined &&
            filtros.every(([coluna, valor]) =>
              coluna === "updated_at" ? atual.updated_at === valor : true,
            );
          if (!atual || !bate) return { data: [], error: null };
          if (operacao === "delete") {
            bancoNotas.delete(id);
            return { data: [{ updated_at: atual.updated_at }], error: null };
          }
          const updated_at = novoCarimbo();
          bancoNotas.set(id, {
            note: valores?.note ?? "",
            updated_at,
          });
          return { data: [{ updated_at }], error: null };
        };

        const cadeia = {
          eq: (coluna: string, valor: unknown) => {
            filtros.push([coluna, valor]);
            return cadeia;
          },
          select: () => {
            gravacoesNota.push({ operacao, valores, filtros: [...filtros] });
            const controlado = estado.proximoEnvioNota;
            estado.proximoEnvioNota = null;
            if (controlado) {
              if (controlado.gravarAntesDePerderResposta) {
                aplicarNoServidor();
              }
              return controlado.resposta;
            }
            return Promise.resolve(aplicarNoServidor());
          },
        };
        return cadeia;
      };

      return {
        select: () => ({
          eq: (_coluna: string, id: string) => {
            const consulta = {
              maybeSingle: () => {
                if (tabela === "config_mototaxi") {
                  return Promise.resolve({
                    data: { whatsapp: null, nome: null },
                    error: null,
                  });
                }
                if (tabela === "marketplace_orders") {
                  return Promise.resolve({
                    data: { tracking_code: rastreios.get(id) ?? null },
                    error: null,
                  });
                }
                estado.leiturasNota += 1;
                return Promise.resolve({
                  data: bancoNotas.get(id) ?? null,
                  error: null,
                });
              },
            };
            return {
              ...consulta,
              abortSignal: () => consulta,
              neq: () => ({
                limit: () => Promise.resolve({ data: [], error: null }),
              }),
            };
          },
        }),
        insert: (valores: { order_id: string; note: string }) =>
          consultaNota("insert", valores),
        delete: () => consultaNota("delete"),
        update: (valores: {
          note?: string;
          tracking_code?: string | null;
        }) => {
          if (tabela === "marketplace_order_internal_notes") {
            return consultaNota("update", valores);
          }
          let pedidoId = "";
          let condicao = "SEM-CONDICAO";
          const cadeia = {
            eq: (coluna: string, valor: unknown) => {
              if (coluna === "id") pedidoId = String(valor);
              if (coluna === "tracking_code") condicao = String(valor);
              return cadeia;
            },
            or: () => {
              condicao = "VAZIO";
              return cadeia;
            },
            select: () => {
              const atual = rastreios.get(pedidoId) ?? "";
              const confere =
                condicao === "SEM-CONDICAO" ||
                (condicao === "VAZIO" ? atual === "" : atual === condicao);
              if (!confere) {
                updatesRastreio.push({
                  pedidoId,
                  trackingCode: valores.tracking_code ?? null,
                  condicao,
                  linhasAfetadas: 0,
                });
                return Promise.resolve({ data: [], error: null });
              }
              rastreios.set(pedidoId, valores.tracking_code ?? null);
              updatesRastreio.push({
                pedidoId,
                trackingCode: valores.tracking_code ?? null,
                condicao,
                linhasAfetadas: 1,
              });
              return Promise.resolve({
                data: [{ id: pedidoId }],
                error: null,
              });
            },
          };
          return cadeia;
        },
      };
    },
    functions: { invoke: vi.fn() },
  },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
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
import {
  MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
  PRAZO_DAS_ACOES_DO_PEDIDO_MS,
} from "@/lib/prazo-da-requisicao";
import { toast } from "sonner";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AVISO_CONFLITO_RASTREIO =
  "O código de rastreio mudou em outro aparelho. O que você digitou foi mantido. Confira antes de salvar de novo.";

function pedido(
  id: string,
  trackingCode = "",
  status: OrderStatus = "processing",
): Order {
  return {
    id,
    notes: "",
    trackingCode,
    customer: { name: "Cliente Exemplo", whatsapp: "34999999999" },
    items: [],
    subtotal: 120,
    shipping: 0,
    discount: 0,
    total: 120,
    paymentMethod: "pix",
    paymentStatus: "pago",
    status,
    createdAt: "2026-12-12T09:00:00Z",
    updatedAt: "2026-12-12T09:00:00Z",
    cancelledAfterShipping: false,
  };
}

// Todo envio pendurado é concluído no fim do teste para nunca deixar a fila
// de módulo (`filaNotas`) travada para o teste seguinte.
const enviosPendurados: Array<(resposta: RespostaNota) => void> = [];
function programarEnvioDeNotaPendente(gravarAntesDePerderResposta: boolean) {
  let concluir!: (resposta: RespostaNota) => void;
  const resposta = new Promise<RespostaNota>((resolve) => {
    concluir = resolve;
  });
  enviosPendurados.push(concluir);
  estado.proximoEnvioNota = { gravarAntesDePerderResposta, resposta };
  return { concluir };
}

describe("ficha do pedido — releitura reconhece a própria gravação", () => {
  let hospedeiro: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    bancoNotas.clear();
    rastreios.clear();
    carimbo.n = 0;
    gravacoesNota.length = 0;
    updatesRastreio.length = 0;
    estado.proximoEnvioNota = null;
    estado.leiturasNota = 0;
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(async () => {
    await act(async () => {
      for (const concluir of enviosPendurados.splice(0)) {
        concluir({ data: null, error: new Error("encerrado no afterEach") });
      }
      await vi.advanceTimersByTimeAsync(10);
    });
    act(() => raiz.unmount());
    hospedeiro.remove();
    vi.useRealTimers();
  });

  async function mostrar(
    order: Order,
    onTrackingSaved?: (orderId: string, trackingCode: string) => void,
  ) {
    await act(async () => {
      raiz.render(
        <OrderDetail
          order={order}
          onStatusChange={vi.fn()}
          onTrackingSaved={onTrackingSaved}
        />,
      );
    });
  }

  function campo<T extends HTMLInputElement | HTMLTextAreaElement>(
    seletor: string,
  ): T {
    const elemento = hospedeiro.querySelector<T>(seletor);
    if (!elemento) throw new Error(`Campo ausente: ${seletor}`);
    return elemento;
  }

  function clicar(texto: string) {
    const botao = [...hospedeiro.querySelectorAll("button")].find(
      (b) => b.textContent === texto || b.getAttribute("title") === texto,
    );
    if (!botao) throw new Error(`Botão ausente: ${texto}`);
    act(() => botao.click());
  }

  function digitar(seletor: string, texto: string) {
    const elemento = campo(seletor);
    const prototipo =
      elemento instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototipo, "value")?.set;
    if (!setter) throw new Error("Campo sem setter de valor");
    act(() => {
      setter.call(elemento, texto);
      elemento.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function avancar(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function salvarNotaNoServidor(id: string, note: string) {
    const updated_at = novoCarimbo();
    bancoNotas.set(id, { note, updated_at });
    return updated_at;
  }

  // ------------------------------------------------------- anotação interna

  it("anotação: primeira gravação chega ao servidor mas estoura na tela; a releitura recupera o carimbo e o próximo Salvar não acusa conflito", async () => {
    const carimboInicial = salvarNotaNoServidor("PED-NOTA-1", "Nota original");
    await mostrar(pedido("PED-NOTA-1"));
    await act(async () => clicar("Editar notas"));
    digitar("#notes-textarea", "Nota da lojista");

    const primeiroEnvio = programarEnvioDeNotaPendente(true);
    const leiturasAntes = estado.leiturasNota;
    await act(async () => clicar("Salvar"));

    const carimboGravado = bancoNotas.get("PED-NOTA-1")?.updated_at;
    expect(bancoNotas.get("PED-NOTA-1")?.note).toBe("Nota da lojista");
    expect(carimboGravado).toBeDefined();
    expect(carimboGravado).not.toBe(carimboInicial);

    // Estoura o prazo da tela: a releitura de fundo encontra o mesmo texto.
    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS);
    expect(toast.error).toHaveBeenCalledWith(
      MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
    );
    expect(estado.leiturasNota).toBe(leiturasAntes + 1);

    // A resposta perdida do primeiro envio falha na rede sem atualizar o
    // carimbo pela via normal; a fila libera para o próximo Salvar.
    await act(async () => {
      primeiroEnvio.concluir({
        data: null,
        error: new Error("Conexão perdida"),
      });
    });
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();

    digitar("#notes-textarea", "Nota da lojista revisada");
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(gravacoesNota).toHaveLength(2);
    expect(gravacoesNota[1].filtros).toContainEqual([
      "updated_at",
      carimboGravado,
    ]);
    expect(bancoNotas.get("PED-NOTA-1")?.note).toBe("Nota da lojista revisada");
    expect(toast.success).toHaveBeenCalledWith("Anotação interna salva!");
    expect(toast.error).not.toHaveBeenCalled();
    expect(hospedeiro.querySelector("#notes-textarea")).toBeNull();
    expect(hospedeiro.textContent).toContain("Nota da lojista revisada");
  });

  it("anotação: primeira criação chega ao servidor mas estoura na tela; o próximo Salvar atualiza usando o carimbo relido sem erro de linha duplicada", async () => {
    await mostrar(pedido("PED-NOTA-NOVA"));
    await act(async () => clicar("Adicionar anotação"));
    digitar("#notes-textarea", "Primeira anotação");

    const primeiroEnvio = programarEnvioDeNotaPendente(true);
    await act(async () => clicar("Salvar"));
    const carimboCriado = bancoNotas.get("PED-NOTA-NOVA")?.updated_at;
    expect(carimboCriado).toBeDefined();

    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS);
    await act(async () => {
      primeiroEnvio.concluir({
        data: null,
        error: new Error("Conexão perdida"),
      });
    });
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();

    digitar("#notes-textarea", "Primeira anotação ajustada");
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(gravacoesNota).toHaveLength(2);
    expect(gravacoesNota[0].operacao).toBe("insert");
    expect(gravacoesNota[1].operacao).toBe("update");
    expect(gravacoesNota[1].filtros).toContainEqual([
      "updated_at",
      carimboCriado,
    ]);
    expect(bancoNotas.get("PED-NOTA-NOVA")?.note).toBe(
      "Primeira anotação ajustada",
    );
    expect(toast.success).toHaveBeenCalledWith("Anotação interna salva!");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("anotação: quando a releitura traz texto diferente (outro aparelho), o carimbo NÃO é atualizado e o próximo Salvar ainda acusa conflito", async () => {
    const carimboInicial = salvarNotaNoServidor("PED-NOTA-2", "Nota original");
    await mostrar(pedido("PED-NOTA-2"));
    await act(async () => clicar("Editar notas"));
    digitar("#notes-textarea", "Nota da lojista");

    // Outro aparelho gravou um texto diferente antes do envio desta tela.
    const carimboOutroAparelho = salvarNotaNoServidor(
      "PED-NOTA-2",
      "Nota da funcionária",
    );
    const primeiroEnvio = programarEnvioDeNotaPendente(false);
    const leiturasAntes = estado.leiturasNota;
    await act(async () => clicar("Salvar"));

    await avancar(PRAZO_DAS_ACOES_DO_PEDIDO_MS);
    expect(toast.error).toHaveBeenCalledWith(
      MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA,
    );
    expect(estado.leiturasNota).toBe(leiturasAntes + 1);

    await act(async () => {
      primeiroEnvio.concluir({
        data: null,
        error: new Error("Conexão perdida"),
      });
    });
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();

    // O próximo Salvar continua mandando o carimbo inicial e acusa conflito.
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(gravacoesNota).toHaveLength(2);
    expect(gravacoesNota[1].filtros).toContainEqual([
      "updated_at",
      carimboInicial,
    ]);
    expect(gravacoesNota[1].filtros).not.toContainEqual([
      "updated_at",
      carimboOutroAparelho,
    ]);
    expect(bancoNotas.get("PED-NOTA-2")?.note).toBe("Nota da funcionária");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain(
      "Esta anotação mudou em outro aparelho",
    );
    expect(campo<HTMLTextAreaElement>("#notes-textarea").value).toBe(
      "Nota da lojista",
    );
    expect(hospedeiro.textContent).toContain("Nota da funcionária");
  });

  // ----------------------------------------------------- código de rastreio

  it("rastreio: se o servidor já tem o código enviado, trata como sucesso sem aviso de outro aparelho e sem nova chamada", async () => {
    const onTrackingSaved = vi.fn();
    rastreios.set("PED-RAST-1", "AA123456789BR");
    await mostrar(pedido("PED-RAST-1", "CODIGO-ANTIGO"), onTrackingSaved);

    clicar("Editar Código");
    digitar("#tracking-input", "AA123456789BR");
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(updatesRastreio).toHaveLength(1);
    expect(updatesRastreio[0]).toMatchObject({
      pedidoId: "PED-RAST-1",
      trackingCode: "AA123456789BR",
      condicao: "CODIGO-ANTIGO",
      linhasAfetadas: 0,
    });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Código de rastreio salvo!");
    expect(onTrackingSaved).toHaveBeenCalledTimes(1);
    expect(onTrackingSaved).toHaveBeenCalledWith("PED-RAST-1", "AA123456789BR");
    expect(hospedeiro.querySelector("#tracking-input")).toBeNull();
    expect(hospedeiro.textContent).toContain("AA123456789BR");
    expect(hospedeiro.textContent).not.toContain("CODIGO-ANTIGO");
  });

  it("rastreio: usa a mesma normalização do envio ao comparar com o servidor e entrega a mesma saída do sucesso", async () => {
    const onTrackingSaved = vi.fn();
    // Servidor guarda o código sem normalizar (espaços e minúsculas).
    rastreios.set("PED-RAST-2", "aa 123 456 789 br");
    await mostrar(
      pedido("PED-RAST-2", "CODIGO-ANTIGO", "shipping"),
      onTrackingSaved,
    );

    clicar("Editar Código");
    digitar("#tracking-input", "aa 123 456 789 br");
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(updatesRastreio).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      "Código de rastreio salvo!",
      expect.objectContaining({
        action: expect.objectContaining({ label: "WhatsApp" }),
        duration: 8000,
      }),
    );
    expect(onTrackingSaved).toHaveBeenCalledTimes(1);
    expect(onTrackingSaved).toHaveBeenCalledWith("PED-RAST-2", "AA123456789BR");
    expect(hospedeiro.querySelector("#tracking-input")).toBeNull();
    expect(hospedeiro.textContent).toContain("AA123456789BR");
  });

  it("rastreio: se o servidor tem outro código, mantém o aviso de conflito e preserva o rascunho", async () => {
    const onTrackingSaved = vi.fn();
    rastreios.set("PED-RAST-3", "BB987654321BR");
    await mostrar(pedido("PED-RAST-3", "CODIGO-ANTIGO"), onTrackingSaved);

    clicar("Editar Código");
    digitar("#tracking-input", "AA123456789BR");
    await act(async () => clicar("Salvar"));
    await avancar(0);

    expect(updatesRastreio).toHaveLength(1);
    expect(updatesRastreio[0].linhasAfetadas).toBe(0);
    expect(rastreios.get("PED-RAST-3")).toBe("BB987654321BR");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(AVISO_CONFLITO_RASTREIO);
    expect(onTrackingSaved).toHaveBeenCalledTimes(1);
    expect(onTrackingSaved).toHaveBeenCalledWith("PED-RAST-3", "BB987654321BR");
    expect(campo<HTMLInputElement>("#tracking-input").value).toBe(
      "AA123456789BR",
    );
    expect(hospedeiro.textContent).toContain("Salvo agora: BB987654321BR");
  });
});
