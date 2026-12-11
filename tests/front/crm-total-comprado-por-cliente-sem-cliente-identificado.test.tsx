// @vitest-environment jsdom
// "Total já comprado por cliente (média)" mostrava "R$ 0,00" quando a loja só
// tem vendas sem cliente identificado (balcão sem conta nem WhatsApp): o banco
// devolve média 0 porque não há cliente para medir. Era afirmar "um cliente
// gastou zero em média". A "Taxa de recompra" ao lado já mostrava "—" pelo
// mesmo motivo; agora o cartão do total comprado também.
import { lerVisaoDoCrm } from "@/lib/crm";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja fictícia" } }),
}));
vi.mock("@/components/admin/dashboard/OperationalPerformanceChart", () => ({
  OperationalPerformanceChart: () => null,
}));
vi.mock("@/components/admin/dashboard/StrategicIntelligenceBlocks", () => ({
  StrategicIntelligenceBlocks: () => null,
}));
vi.mock("@/components/admin/dashboard/TopProductsList", () => ({
  TopProductsList: () => null,
}));
vi.mock("embla-carousel-react", () => ({
  default: () => [vi.fn(), undefined],
}));

// @ts-expect-error flag de teste do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const kpis = (ltv: number) => ({
  receita: 170.88,
  receita_anterior: 187.37,
  pedidos: 9,
  pedidos_anterior: 2,
  ticket_medio: 18.99,
  ticket_medio_anterior: 93.69,
  clientes_compradores: 0,
  clientes_novos: 0,
  taxa_recompra: 0,
  receita_recorrente_pct: 0,
  ltv_medio: ltv,
  receita_em_risco: 0,
  taxa_devolucao: 0,
});
const base = {
  canais: [],
  formas: [],
  funil: {
    visitas: null,
    produtos_vistos: null,
    carrinhos: 6,
    pedidos_criados: 7,
    pedidos_pagos: 5,
  },
  pipeline: [],
};
// Só vendas anônimas: nenhum cliente em segmento de quem já comprou.
const semClienteIdentificado = lerVisaoDoCrm({
  ...base,
  kpis: kpis(0),
  segmentos: [{ segmento: "nunca_comprou", clientes: 4, receita: 0 }],
})!;
const comCliente = lerVisaoDoCrm({
  ...base,
  kpis: kpis(57.96),
  segmentos: [{ segmento: "leais", clientes: 3, receita: 173.88 }],
})!;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function montar(visao: typeof comCliente) {
  const { VisaoGeralDoCrm } = await import(
    "@/components/admin/crm/VisaoGeralDoCrm"
  );
  await act(async () =>
    root.render(
      <VisaoGeralDoCrm
        visao={visao}
        carregando={false}
        comparacao="vs. 30 dias antes"
        classico={
          {
            stats: null,
            categorias: [],
            carregando: false,
            erro: null,
            erroDeCategoria: null,
            carregar: vi.fn(),
          } as never
        }
        active
        onNavigate={vi.fn()}
        aoVerSegmento={vi.fn()}
      />,
    ),
  );
}

/** O texto do cartão cujo título é "Total já comprado por cliente (média)". */
function cartaoDoTotalComprado(): string {
  const titulo = [...host.querySelectorAll("*")].find((e) =>
    e.children.length === 0
      ? (e.textContent ?? "").includes("Total já comprado por cliente")
      : false,
  );
  let cartao: Element | null = titulo ?? null;
  // Sobe até o bloco que também traz o valor ("—" ou "R$ …").
  while (cartao !== null && !/—|R\$/.test(cartao.textContent ?? "")) {
    cartao = cartao.parentElement;
  }
  return (cartao?.textContent ?? "").replace(/\s+/g, " ");
}

it("sem nenhum cliente identificado no histórico: mostra '—', não 'R$ 0,00'", async () => {
  await montar(semClienteIdentificado);
  const texto = cartaoDoTotalComprado();
  expect(texto).toContain("Total já comprado por cliente");
  expect(texto).toContain("—");
  expect(texto).not.toContain("R$ 0,00");
});

it("com cliente identificado: o valor medido continua aparecendo", async () => {
  await montar(comCliente);
  expect(cartaoDoTotalComprado()).toContain("R$ 57,96");
});
