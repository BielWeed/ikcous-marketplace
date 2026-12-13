// @vitest-environment jsdom
//
// A tela Avisos na Black Friday (29/11/2026): com 80 pedidos a preparar, o
// cartão "a cliente cancelou o pedido pago — não despache" ficava a ~6.000 px
// de rolagem. Aqui a TELA: o cancelamento aparece antes do primeiro pedido, e
// os pedidos param em 5 cartões + "Mais N pedidos esperando · Ver em Pedidos".
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { consumirPedidoDePedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import { type Aviso, montarAvisos } from "@/utils/avisos-do-lojista";

let AVISOS: Aviso[] = [];
let LISTAS_CORTADAS: string[] = [];

vi.mock("@/hooks/useAvisosDoLojista", () => ({
  useAvisosDoLojista: () => ({
    avisos: AVISOS,
    quantidadeNoCracha: AVISOS.filter((aviso) => aviso.contaNoCracha).length,
    carregando: false,
    fontesComFalha: [],
    listasCortadas: LISTAS_CORTADAS,
    recarregar: vi.fn(),
  }),
}));

vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({
    isSupported: false,
    permission: "default",
    subscription: null,
    semConta: true,
    sondado: true,
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function avisosDaBlackFriday(quantidadeDePedidos: number): Aviso[] {
  return montarAvisos({
    pedidos: Array.from({ length: quantidadeDePedidos }, (_, indice) => ({
      id: `ped-${String(indice + 1).padStart(3, "0")}`,
      customer_name: `Cliente ${indice + 1}`,
      total: 100,
      created_at: new Date(Date.UTC(2026, 10, 27, 0, indice)).toISOString(),
    })),
    cancelamentosDoCliente: [
      {
        id: "h1",
        order_id: "3f2a1b8c-4d5e-4f60-9a7b-1c2d3e4f5a6b",
        customer_name: "Nina",
        total: 179.9,
        created_at: "2026-11-28T08:40:00.000Z",
        situacao: "reembolso_automatico",
      },
    ],
    pagosDepoisDoCancelamento: [
      {
        id: "7c1d2e3f-0000-4000-8000-00000000abcd",
        customer_name: "Bia",
        total: 50,
        paid_at: "2026-11-28T09:00:00.000Z",
        updated_at: "2026-11-28T09:00:00.000Z",
        detalhe: "R$ 50,00 a devolver",
        pede_acao: true,
      },
    ],
    perguntasPendentes: 0,
    avaliacoes: [],
    produtos: [],
  });
}

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;
const onNavigate = vi.fn();

async function montar() {
  const { AdminNotificationsView } = await import(
    "@/views/admin/AdminNotificationsView"
  );
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  await act(async () => {
    raiz?.render(<AdminNotificationsView onNavigate={onNavigate} />);
  });
}

const cartoes = () =>
  Array.from(
    container?.querySelectorAll<HTMLElement>("[data-aviso], [data-resumo]") ??
      [],
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  LISTAS_CORTADAS = [];
  consumirPedidoDePedidosSemFiltroAntigo();
});

afterEach(() => {
  if (raiz) {
    const aFechar = raiz;
    act(() => aFechar.unmount());
  }
  raiz = null;
  container = null;
  document.body.innerHTML = "";
});

describe("Avisos — o urgente antes dos pedidos a preparar", () => {
  it("com 80 pedidos, o cancelamento e o 'devolva' vêm antes do primeiro pedido", async () => {
    AVISOS = avisosDaBlackFriday(80);
    await montar();

    const ordem = cartoes().map(
      (no) => no.getAttribute("data-aviso") ?? `resumo:${no.dataset.resumo}`,
    );
    expect(ordem).toEqual([
      "cancelamento",
      "pago_depois",
      "pedido",
      "pedido",
      "pedido",
      "pedido",
      "pedido",
      "resumo:pedido",
    ]);
    // O cancelamento mora no grupo de cima, que diz o que fazer.
    const cancelados = container?.querySelector('[data-bloco="cancelados"]');
    expect(cancelados?.querySelector('[data-aviso="cancelamento"]')).not.toBe(
      null,
    );
    expect(cancelados?.textContent).toContain("não separe nem envie");
  });

  it("o cartão-resumo diz quantos pedidos faltam e leva a Pedidos em aberto", async () => {
    AVISOS = avisosDaBlackFriday(80);
    await montar();

    const resumo = container?.querySelector<HTMLElement>(
      '[data-resumo="pedido"]',
    );
    expect(resumo?.tagName).toBe("BUTTON");
    expect(resumo?.textContent).toContain("Mais 75 pedidos esperando");
    expect(resumo?.textContent).toContain("Ver em Pedidos");
    // O mesmo cartão dos outros avisos.
    for (const classe of ["rounded-[18px]", "min-h-11", "bg-muted/30"]) {
      expect(resumo?.classList.contains(classe)).toBe(true);
    }

    act(() => resumo?.click());

    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate.mock.calls[0]).toEqual(["admin-orders"]);
    // A tela Pedidos abre limpa, em "Em aberto" (o recado do atalho do Início).
    expect(consumirPedidoDePedidosSemFiltroAntigo()).toBe("open");
  });

  it("o número de 'Precisa de você' segue contando todos os pedidos", async () => {
    AVISOS = avisosDaBlackFriday(80);
    await montar();

    const precisa = container?.querySelector('[data-bloco="precisa-de-voce"]');
    // pago depois + 80 pedidos = 81 itens, embora só 6 virem cartão.
    expect(precisa?.querySelector("span.text-3xl")?.textContent).toBe("81");
    expect(precisa?.textContent).toContain("81 itens");
  });

  it("lista cortada no teto: o resumo não afirma um número exato", async () => {
    AVISOS = avisosDaBlackFriday(100);
    LISTAS_CORTADAS = ["pedido"];
    await montar();

    const resumo = container?.querySelector('[data-resumo="pedido"]');
    expect(resumo?.textContent).toContain("Mais de 95 pedidos esperando");
    // O recado de lista cortada continua lá, com o mesmo texto.
    expect(
      container?.querySelector('[data-lista-cortada="pedido"]')?.textContent,
    ).toContain("aqui estão os mais antigos");
  });

  it("com 6 pedidos, o resumo fala em 1 pedido (singular)", async () => {
    AVISOS = avisosDaBlackFriday(6);
    await montar();

    expect(
      container?.querySelector('[data-resumo="pedido"]')?.textContent,
    ).toContain("Mais 1 pedido esperando");
  });

  it("com 5 pedidos ou menos, não há resumo e todos viram cartão", async () => {
    AVISOS = avisosDaBlackFriday(5);
    await montar();

    expect(container?.querySelector("[data-resumo]")).toBeNull();
    expect(
      container?.querySelectorAll('[data-aviso="pedido"]') ?? [],
    ).toHaveLength(5);
  });
});
