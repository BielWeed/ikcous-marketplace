// @vitest-environment jsdom
//
// Lote 343 (2): na lista de prazos da folha de devolução/troca, o prazo de
// troca só omite o ano quando cai no mesmo ano do calendário da loja
// (Brasília). Se cruzar para o ano seguinte (ex.: 05/01/2027 visto em 2026),
// mostra o ano completo.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SolicitarDevolucaoSheet } from "@/components/devolucao/SolicitarDevolucaoSheet";
import type { DadosDaSolicitacao, Desfecho } from "@/hooks/useDevolucaoCliente";
import { formatarDiaDoPrazoCurto } from "@/lib/devolucao";
import type {
  ElegibilidadeDevolucao,
  ResultadoSolicitacao,
} from "@/types/devolucao";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock("@/lib/imagem-abre", () => ({ imagemAbre: async () => true }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function elegibilidadeComTrocaAte(trocaAte: string): ElegibilidadeDevolucao {
  return {
    pode: true,
    motivo_bloqueio: null,
    entregue_em: "2026-12-06T15:00:00Z",
    dias_desde_entrega: 9,
    modalidade: "nacional",
    metodos: ["etiqueta_reversa"],
    prazos: {
      arrependimento_ate: "2026-12-13",
      troca_ate: trocaAte,
      vicio_ate: "2027-03-06",
    },
    janelas: { arrependimento: false, troca: true, vicio: true },
    itens: [
      {
        order_item_id: "oi-1",
        product_id: "p-1",
        product_name: "Camiseta",
        image_url: null,
        quantidade: 1,
        ja_devolvida: 0,
        disponivel: 1,
        valor_unitario: 90,
      },
    ],
    politica: {
      prazo_arrependimento_dias: 7,
      prazo_troca_dias: 30,
      prazo_vicio_dias: 90,
      aceita_troca: true,
      aceita_vale: true,
      exige_fotos_vicio: true,
      metodos_locais: ["entrega_na_loja"],
      metodos_nacionais: ["etiqueta_reversa"],
      reembolso_momento: "ao_receber",
      frete_troca_pago_por: "cliente",
      categorias_sem_troca: [],
      texto_politica: null,
      endereco_devolucao: null,
      updated_at: null,
    },
  };
}

const solicitar =
  vi.fn<(d: DadosDaSolicitacao) => Promise<Desfecho<ResultadoSolicitacao>>>();
const enviarFoto = vi.fn<(a: File, u: string) => Promise<Desfecho<string>>>();

describe("formatarDiaDoPrazoCurto — ano condicional no fuso da loja", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mostra o ano quando o prazo é no ano seguinte e omite quando é no mesmo ano", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T15:00:00.000Z"));

    expect(formatarDiaDoPrazoCurto("2027-01-05")).toBe("05/01/2027");
    expect(formatarDiaDoPrazoCurto("2026-12-28")).toBe("28/12");
  });

  it("segue a virada do ano em Brasília (não em UTC)", () => {
    // 01/01/2027 02:30 UTC ainda é 31/12/2026 23:30 em Brasília.
    const fimDe2026Brt = new Date("2027-01-01T02:30:00.000Z");
    expect(formatarDiaDoPrazoCurto("2027-01-05", fimDe2026Brt)).toBe(
      "05/01/2027",
    );
    expect(formatarDiaDoPrazoCurto("2026-12-31", fimDe2026Brt)).toBe("31/12");

    // 01/01/2027 03:00 UTC já é 01/01/2027 00:00 em Brasília.
    const inicioDe2027Brt = new Date("2027-01-01T03:00:00.000Z");
    expect(formatarDiaDoPrazoCurto("2027-01-05", inicioDe2027Brt)).toBe(
      "05/01",
    );
  });
});

describe("SolicitarDevolucaoSheet — prazo de troca com ano condicional", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    solicitar.mockReset();
    enviarFoto.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  async function montarEm(instanteIso: string, trocaAte: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instanteIso));
    await act(async () => {
      raiz.render(
        <SolicitarDevolucaoSheet
          aberto
          onAbertoMudou={vi.fn()}
          elegibilidade={elegibilidadeComTrocaAte(trocaAte)}
          userId="u-1"
          enderecoDaLoja="Rua A, 10"
          horarioDaLoja="Seg a Sex, 9h às 18h"
          solicitar={solicitar}
          enviarFoto={enviarFoto}
        />,
      );
    });
    const folha = document.querySelector<HTMLElement>(
      '[data-testid="folha-devolucao"]',
    );
    const linhas = Array.from(
      folha?.querySelectorAll('ul[aria-label="Prazos"] li') ?? [],
    );
    return linhas.find((li) => li.textContent?.startsWith("Troca"));
  }

  it("prazo de troca em 05/01 do ano seguinte mostra o ano", async () => {
    const troca = await montarEm("2026-12-15T15:00:00.000Z", "2027-01-05");
    expect(troca?.textContent).toBe("Troca até 05/01/2027");
    expect(troca?.querySelector("time")?.dateTime).toBe("2027-01-05");
  });

  it("prazo de troca no mesmo ano omite o ano", async () => {
    const troca = await montarEm("2026-12-15T15:00:00.000Z", "2026-12-28");
    expect(troca?.textContent).toBe("Troca até 28/12");
    expect(troca?.querySelector("time")?.dateTime).toBe("2026-12-28");
  });
});
