// @vitest-environment jsdom
//
// "Pedidos em aberto agora" (Relatórios): tocar numa etapa leva a Pedidos. A
// tela Pedidos guarda no aparelho o filtro, a busca e o canal da última visita;
// sem o recado "abra limpa" (o mesmo que o Início já pede), quem saiu de
// Pedidos em "Cancelados" tocava na fila e caía numa lista sem relação com ela.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FunilEPedidosDoCrm } from "@/components/admin/crm/FunilEPedidosDoCrm";
import { consumirPedidoDePedidosSemFiltroAntigo } from "@/lib/atalho-do-inicio-para-pedidos";
import type { VisaoDoCrm } from "@/types/crm";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VISAO: VisaoDoCrm = {
  kpis: {
    receita: null,
    receitaAnterior: null,
    pedidos: null,
    pedidosAnterior: null,
    ticketMedio: null,
    ticketMedioAnterior: null,
    clientesCompradores: null,
    clientesNovos: null,
    taxaRecompra: null,
    receitaRecorrentePct: null,
    ltvMedio: null,
    receitaEmRisco: null,
    taxaDevolucao: null,
  },
  canais: [],
  formas: [],
  funil: {
    visitas: null,
    produtosVistos: null,
    carrinhos: 12,
    pedidosCriados: 6,
    pedidosPagos: 4,
  },
  pipeline: [
    { status: "processing", quantidade: 3, maisAntigoEm: null },
    { status: "shipping", quantidade: 2, maisAntigoEm: null },
  ],
  segmentos: [],
};

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  // Esvazia qualquer recado deixado por outro teste do mesmo arquivo.
  consumirPedidoDePedidosSemFiltroAntigo();
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

it("tocar numa etapa da fila abre Pedidos e pede a abertura limpa", () => {
  const onNavigate = vi.fn();
  act(() =>
    raiz.render(
      <FunilEPedidosDoCrm
        visao={VISAO}
        carregando={false}
        onNavigate={onNavigate}
      />,
    ),
  );
  const fila = hospedeiro.querySelector(
    '[aria-labelledby="crm-pipeline-titulo"]',
  );
  const botoes = [...(fila?.querySelectorAll("button") ?? [])];
  expect(botoes.length).toBeGreaterThan(0);
  // Antes do toque ninguém pediu nada.
  expect(consumirPedidoDePedidosSemFiltroAntigo()).toBeNull();

  act(() => botoes[0]!.click());

  expect(onNavigate).toHaveBeenCalledWith("admin-orders");
  expect(consumirPedidoDePedidosSemFiltroAntigo()).toBe("open");
  // O recado vale uma vez só.
  expect(consumirPedidoDePedidosSemFiltroAntigo()).toBeNull();
});
