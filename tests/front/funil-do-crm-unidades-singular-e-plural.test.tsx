// @vitest-environment jsdom
//
// Lote 354 (1): unidades do funil de CRM usam singular quando o valor é 1
// ("entrada", "pessoa", "pedido", "pago", "entrada (contagem no limite)",
// "pré-visualização de link ou robô") e mantêm o plural para 0 e > 1.
import { FunilEPedidosDoCrm } from "@/components/admin/crm/FunilEPedidosDoCrm";
import { lerVisitasDoCrm } from "@/lib/crm";
import type { IntervaloDeDatas, VisaoDoCrm } from "@/types/crm";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PERIODO: IntervaloDeDatas = { inicio: "2026-10-01", fim: "2026-11-03" };

function criarVisao(funil: Partial<VisaoDoCrm["funil"]> = {}): VisaoDoCrm {
  return {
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
      carrinhos: 1,
      pedidosCriados: 1,
      pedidosPagos: 1,
      ...funil,
    },
    pipeline: [],
    segmentos: [],
  };
}

const criarVisitas = (extra: Record<string, unknown> = {}) =>
  lerVisitasDoCrm({
    contando_desde: "2026-09-01",
    visitas: 1,
    canais: [{ canal: "direto", visitas: 1 }],
    previas: 1,
    ...extra,
  });

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
});

function montar(props: {
  visao?: VisaoDoCrm;
  visitas?: ReturnType<typeof criarVisitas>;
  intervalo?: IntervaloDeDatas;
}) {
  act(() =>
    raiz.render(
      <FunilEPedidosDoCrm
        visao={props.visao ?? criarVisao()}
        carregando={false}
        onNavigate={() => {}}
        visitas={props.visitas}
        intervalo={props.intervalo}
      />,
    ),
  );
}

const texto = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");
const unidadeDaEtapa = (rotulo: string) =>
  hospedeiro.querySelector(`[aria-label="${rotulo}"] p:last-of-type`)
    ?.textContent;

describe("FunilEPedidosDoCrm — singular e plural das unidades", () => {
  it("usa singular nas 4 etapas e nas pré-visualizações quando o valor é 1", () => {
    montar({
      visao: criarVisao({ carrinhos: 1, pedidosCriados: 1, pedidosPagos: 1 }),
      visitas: criarVisitas({ visitas: 1, previas: 1 }),
      intervalo: PERIODO,
    });

    expect(unidadeDaEtapa("Visitas")).toBe("entrada");
    expect(unidadeDaEtapa("Carrinhos")).toBe("pessoa");
    expect(unidadeDaEtapa("Pedidos criados")).toBe("pedido");
    expect(unidadeDaEtapa("Pedidos pagos")).toBe("pago");
    expect(texto()).toContain(
      "Fora da conta: 1 pré-visualização de link ou robô",
    );
    expect(texto()).not.toContain("pré-visualizações de link e robôs");
  });

  it("usa singular em 'entrada (contagem no limite)' quando visitas é 1 no teto", () => {
    montar({
      visitas: criarVisitas({
        visitas: 1,
        no_teto: [{ dia: "2026-10-20", canal: "direto" }],
      }),
      intervalo: PERIODO,
    });

    expect(unidadeDaEtapa("Visitas")).toBe("entrada (contagem no limite)");
  });

  it("mantém o plural para 0 e para valores maiores que 1 (inclusive no limite)", () => {
    montar({
      visao: criarVisao({ carrinhos: 0, pedidosCriados: 2, pedidosPagos: 0 }),
      visitas: criarVisitas({
        visitas: 9,
        previas: 9,
        no_teto: [{ dia: "2026-10-20", canal: "direto" }],
      }),
      intervalo: PERIODO,
    });

    expect(unidadeDaEtapa("Visitas")).toBe("entradas (contagem no limite)");
    expect(unidadeDaEtapa("Carrinhos")).toBe("pessoas");
    expect(unidadeDaEtapa("Pedidos criados")).toBe("pedidos");
    expect(unidadeDaEtapa("Pedidos pagos")).toBe("pagos");
    expect(texto()).toContain(
      "Fora da conta: 9 pré-visualizações de link e robôs",
    );
  });
});
