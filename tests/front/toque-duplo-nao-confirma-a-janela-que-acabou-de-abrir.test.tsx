// @vitest-environment jsdom
//
// Toque duplo de 200 a 300 ms no botão que ABRE uma confirmação acertava o que
// CONFIRMA, porque a janela nasce sob o dedo (medido em 360/390/430 px:
// devolver dinheiro, cancelar pedido, "Recebi", excluir cupom).
import { AdminOrderCard } from "@/components/admin/orders/AdminOrderCard";
import { ConfirmarRecebimento } from "@/components/admin/orders/ConfirmarRecebimento";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import type { Order } from "@/types";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: vi.fn((nome: string) =>
      nome === "devolucoes_do_pedido" ? { data: [], error: null } : undefined,
    ),
    from: vi.fn(),
    functions: { invoke: vi.fn() },
    channel: vi.fn(),
    removeChannel: vi.fn(),
  },
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let raiz: Root;
let hospedeiro: HTMLDivElement;
let agora = 10_000;

beforeEach(() => {
  agora = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => agora);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

function passar(ms: number) {
  agora += ms;
}

function botao(texto: string): HTMLButtonElement {
  // Com janela aberta, o botão é o dela (o cartão repete alguns rótulos).
  const achado = [...(dialogo() ?? document).querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === texto,
  );
  if (!achado) throw new Error(`sem o botão "${texto}"`);
  return achado;
}

const dialogo = () =>
  document.querySelector('[role="dialog"], [role="alertdialog"]');

/** `detail` 1+ é dedo/mouse; 0 é teclado e leitor de tela. */
async function tocar(texto: string, detail = 1) {
  const evento = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    detail,
  });
  await act(async () => {
    botao(texto).dispatchEvent(evento);
  });
  return evento;
}

describe("AlertDialogAction — o toque duplo não confirma", () => {
  let confirmou: ReturnType<typeof vi.fn<() => void>>;

  function Janela() {
    const [aberta, setAberta] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setAberta(true)}>
          Abrir
        </button>
        <AlertDialog open={aberta} onOpenChange={setAberta}>
          <AlertDialogContent>
            <AlertDialogTitle>Devolver?</AlertDialogTitle>
            <AlertDialogDescription>Sem volta.</AlertDialogDescription>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmou}>Devolver</AlertDialogAction>
          </AlertDialogContent>
        </AlertDialog>
      </>
    );
  }

  beforeEach(() => {
    confirmou = vi.fn<() => void>();
    act(() => raiz.render(<Janela />));
  });

  it.each([
    [50, 2],
    [300, 2],
    // Acima de ~350 ms o navegador já conta um toque novo: `detail` 1.
    [449, 1],
  ])(
    "ignora o toque %i ms depois de abrir (detail %i) e não fecha a janela",
    async (ms, detail) => {
      await tocar("Abrir");
      passar(ms);
      const evento = await tocar("Devolver", detail);
      expect(confirmou).not.toHaveBeenCalled();
      expect(evento.defaultPrevented).toBe(true);
      expect(dialogo()).not.toBeNull();
    },
  );

  it("aceita o toque a partir de 450 ms, uma vez, e fecha", async () => {
    await tocar("Abrir");
    passar(450);
    await tocar("Devolver");
    expect(confirmou).toHaveBeenCalledTimes(1);
    expect(dialogo()).toBeNull();
  });

  it("teclado e leitor de tela (detail 0) confirmam na hora", async () => {
    await tocar("Abrir");
    await tocar("Devolver", 0);
    expect(confirmou).toHaveBeenCalledTimes(1);
  });

  it("desistir continua imediato", async () => {
    await tocar("Abrir");
    await tocar("Voltar");
    expect(dialogo()).toBeNull();
    expect(confirmou).not.toHaveBeenCalled();
  });

  it("reabrir a janela recomeça a carência", async () => {
    await tocar("Abrir");
    passar(1000);
    await tocar("Voltar");
    await tocar("Abrir");
    passar(100);
    await tocar("Devolver");
    expect(confirmou).not.toHaveBeenCalled();
  });
});

describe("duas perguntas em sequência (useConfirmarAcao)", () => {
  it("a segunda pergunta ganha carência própria, mesmo reabrindo sem fechar", async () => {
    const respostas: boolean[] = [];
    function Tela() {
      const { confirmar, dialogo: janela } = useConfirmarAcao();
      const perguntar = async () => {
        for (const verbo of ["Enviar", "Enviar para mais gente"]) {
          respostas.push(
            await confirmar({ titulo: "Enviar?", texto: "Sem volta.", verbo }),
          );
        }
      };
      return (
        <>
          <button type="button" onClick={() => void perguntar()}>
            Abrir
          </button>
          {janela}
        </>
      );
    }
    // No navegador a janela continua montada enquanto a animação de saída
    // corre; sem isto o jsdom a remonta e o botão ganharia carência de graça.
    const estiloReal = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((alvo) => {
      const estilo = estiloReal(alvo);
      Object.defineProperty(estilo, "animationName", {
        configurable: true,
        get: () =>
          alvo.getAttribute("data-state") === "closed" ? "sair" : "entrar",
      });
      return estilo;
    });
    act(() => raiz.render(<Tela />));
    await tocar("Abrir");
    passar(1000);
    await tocar("Enviar");
    passar(250);
    await tocar("Enviar para mais gente");
    expect(respostas).toEqual([true]);

    passar(300);
    await tocar("Enviar para mais gente");
    expect(respostas).toEqual([true, true]);
  });
});

describe("'Recebi' da ficha — o toque duplo não registra o dinheiro", () => {
  it("ignora o toque logo após abrir e aceita depois", async () => {
    const aoConfirmar = vi.fn(async () => {});
    act(() =>
      raiz.render(
        <ConfirmarRecebimento total={189.9} aoConfirmar={aoConfirmar} />,
      ),
    );
    await tocar("Marcar como recebido");
    passar(250);
    await tocar("Recebi");
    expect(aoConfirmar).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();

    passar(300);
    await tocar("Recebi");
    expect(aoConfirmar).toHaveBeenCalledTimes(1);
  });
});

describe("janela do cartão do pedido — o toque duplo não avança", () => {
  const pedido = {
    id: "pedido-abc123",
    customer: { name: "Maria", whatsapp: "11999999999" },
    items: [
      { productId: "p1", name: "Caneca", quantity: 1, price: 100, image: "" },
    ],
    subtotal: 100,
    total: 100,
    shipping: 0,
    discount: 0,
    status: "shipping",
    paymentMethod: "online",
    paymentStatus: "aguardando",
    createdAt: "2026-10-17T12:00:00Z",
    updatedAt: "2026-10-17T12:00:00Z",
    cancelledAfterShipping: false,
    pagamentoRecebidoEm: null,
    pagamentoRecebidoPor: null,
  } as Order;

  it("'Avançar sem pagamento confirmado' ignora o toque logo após abrir", async () => {
    const onStatusChange = vi.fn(async () => {});
    act(() =>
      raiz.render(
        <AdminOrderCard
          order={pedido}
          viewMode="compact"
          onSelect={vi.fn()}
          onWhatsApp={vi.fn()}
          onRegistrarPagamento={vi.fn()}
          registrandoPagamento={false}
          onStatusChange={onStatusChange}
          destaquePrimario
        />,
      ),
    );
    // O cartão e a janela usam o mesmo rótulo: este é o do cartão (a janela
    // ainda não existe).
    await act(async () => botao("Avançar sem pagamento confirmado").click());
    passar(250);
    await tocar("Avançar sem pagamento confirmado");
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(dialogo()).not.toBeNull();

    passar(300);
    await tocar("Avançar sem pagamento confirmado");
    expect(onStatusChange).toHaveBeenCalledTimes(1);
  });
});
