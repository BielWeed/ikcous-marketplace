// @vitest-environment jsdom
//
// Lote 343 (1): o pedido de privacidade mostra "Responder até DD/MM/AAAA" no
// fuso de Brasília, então o dia inteiro dessa data ainda está no prazo. Só
// vira "Prazo vencido" a partir de 00:00 (Brasília) do dia seguinte.
import { PrivacidadeDosClientesSection } from "@/components/admin/settings/PrivacidadeDosClientesSection";
import { TEXTOS_DA_LOJA } from "@/config/textos-de-privacidade";
import { prazoFinalDoPedido, prazoVencido } from "@/lib/pedidos-de-privacidade";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

type Linha = Record<string, unknown>;

const banco = {
  lista: [] as Linha[],
};

const valorDaColuna = (linha: Linha, nome: string): unknown =>
  new Map(Object.entries(linha)).get(nome);

function consultaDaLista() {
  const filtros: Array<(linha: Linha) => boolean> = [];
  const cadeia = {
    eq: (coluna: string, valor: unknown) => {
      filtros.push((l) => valorDaColuna(l, coluna) === valor);
      return cadeia;
    },
    neq: (coluna: string, valor: unknown) => {
      filtros.push((l) => valorDaColuna(l, coluna) !== valor);
      return cadeia;
    },
    order: () => cadeia,
    limit: () => cadeia,
    // biome-ignore lint/suspicious/noThenProperty: dublê thenable do query builder do Supabase.
    then: (
      resolve: (v: { data: Linha[]; error: null }) => unknown,
      reject?: (e: unknown) => unknown,
    ) => {
      const linhas = banco.lista.filter((l) => filtros.every((f) => f(l)));
      return Promise.resolve({ data: linhas, error: null }).then(
        resolve,
        reject,
      );
    },
  };
  return cadeia;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "profiles") {
        return {
          select: () => ({
            in: async () => ({
              data: [{ id: "cliente-1", full_name: "Ana Teste" }],
              error: null,
            }),
          }),
        };
      }
      return {
        select: () => consultaDaLista(),
      };
    },
  },
}));

// Pedido criado em 01/10/2026 às 09:00 de Brasília (12:00 UTC).
// Prazo de 15 dias termina no dia 16/10/2026 em Brasília.
const CRIADO_EM = "2026-10-01T12:00:00.000Z";
const QUINZE_DIAS_EXATOS_BRT = "2026-10-16T12:00:00.000Z";
const UM_MINUTO_DEPOIS_DA_HORA_BRT = "2026-10-16T12:01:00.000Z";
const ULTIMO_MINUTO_DO_DIA_BRT = "2026-10-17T02:59:00.000Z";
const VIRADA_DIA_SEGUINTE_BRT = "2026-10-17T03:00:00.000Z";

const fusoDaMaquina =
  process.env.TZ ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

async function assentar() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("prazoVencido — vence só no dia seguinte no calendário da loja", () => {
  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = fusoDaMaquina;
  });

  it("borda de 15 dias exatos, 09:01 e 23:59 BRT continuam no prazo; 17/10 00:00 BRT vence", () => {
    expect(prazoFinalDoPedido(CRIADO_EM)?.toISOString()).toBe(
      QUINZE_DIAS_EXATOS_BRT,
    );
    expect(prazoVencido(CRIADO_EM, new Date(QUINZE_DIAS_EXATOS_BRT))).toBe(
      false,
    );
    expect(
      prazoVencido(CRIADO_EM, new Date(UM_MINUTO_DEPOIS_DA_HORA_BRT)),
    ).toBe(false);
    expect(prazoVencido(CRIADO_EM, new Date(ULTIMO_MINUTO_DO_DIA_BRT))).toBe(
      false,
    );
    expect(prazoVencido(CRIADO_EM, new Date("2026-10-17T02:59:59.999Z"))).toBe(
      false,
    );
    expect(prazoVencido(CRIADO_EM, new Date(VIRADA_DIA_SEGUINTE_BRT))).toBe(
      true,
    );
  });

  it("respeita o dia de Brasília mesmo com aparelho em UTC", () => {
    process.env.TZ = "UTC";
    // Em UTC já é 17/10 02:59, mas em Brasília ainda é 16/10 23:59.
    expect(prazoVencido(CRIADO_EM, new Date(ULTIMO_MINUTO_DO_DIA_BRT))).toBe(
      false,
    );
    expect(prazoVencido(CRIADO_EM, new Date(VIRADA_DIA_SEGUINTE_BRT))).toBe(
      true,
    );
  });

  it("data inválida de criação ou de relógio devolve false sem lançar", () => {
    expect(prazoVencido("invalida", new Date(VIRADA_DIA_SEGUINTE_BRT))).toBe(
      false,
    );
    expect(prazoVencido(CRIADO_EM, new Date("invalida"))).toBe(false);
  });
});

describe("PrivacidadeDosClientesSection — exibição do prazo na virada do dia", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    banco.lista = [
      {
        id: "ped-1",
        user_id: "cliente-1",
        tipo: "excluir_conta",
        email_novo: null,
        situacao: "aberto",
        criado_em: CRIADO_EM,
        atendido_em: null,
        atendido_por: null,
        observacao: null,
      },
    ];
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    document.body.innerHTML = "";
    vi.useRealTimers();
    process.env.TZ = fusoDaMaquina;
  });

  async function montarEm(instanteIso: string): Promise<string> {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instanteIso));
    act(() => {
      raiz.render(
        <PrivacidadeDosClientesSection
          onNavigate={vi.fn()}
          onDirtyMudou={vi.fn()}
        />,
      );
    });
    await assentar();
    return document.body.textContent ?? "";
  }

  it("aos 15 dias exatos e às 16/10 23:59 BRT continua mostrando 'Responder até 16/10/2026'", async () => {
    const emQuinzeDias = await montarEm(QUINZE_DIAS_EXATOS_BRT);
    expect(emQuinzeDias).toContain(`${TEXTOS_DA_LOJA.prazoAte} 16/10/2026`);
    expect(emQuinzeDias).not.toContain("Prazo vencido");

    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);

    const as23h59 = await montarEm(ULTIMO_MINUTO_DO_DIA_BRT);
    expect(as23h59).toContain(`${TEXTOS_DA_LOJA.prazoAte} 16/10/2026`);
    expect(as23h59).not.toContain("Prazo vencido");
  });

  it("às 17/10 00:00 BRT passa a mostrar o aviso de prazo vencido", async () => {
    const texto = await montarEm(VIRADA_DIA_SEGUINTE_BRT);
    expect(texto).toContain(TEXTOS_DA_LOJA.prazoVencido);
    expect(texto).not.toContain(`${TEXTOS_DA_LOJA.prazoAte} 16/10/2026`);
  });

  it("com a tela aberta na meia-noite de Brasília, vira vencido", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-10-17T02:59:50.000Z"));
    banco.lista = [
      {
        id: "44444444-4444-4444-8444-444444444444",
        user_id: "55555555-5555-4555-8555-555555555555",
        tipo: "excluir_conta",
        email_novo: null,
        situacao: "aberto",
        criado_em: CRIADO_EM,
        atendido_em: null,
        atendido_por: null,
        observacao: null,
      },
    ];
    act(() => {
      raiz.render(
        <PrivacidadeDosClientesSection
          onNavigate={vi.fn()}
          onDirtyMudou={vi.fn()}
        />,
      );
    });
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    const antes = document.body.textContent ?? "";
    expect(antes).toContain(`${TEXTOS_DA_LOJA.prazoAte} 16/10/2026`);
    expect(antes).not.toContain(TEXTOS_DA_LOJA.prazoVencido);

    // 12 s depois já é 17/10 00:00:02 em Brasília: o prazo vira sozinho.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    const depois = document.body.textContent ?? "";
    expect(depois).toContain(TEXTOS_DA_LOJA.prazoVencido);
    expect(depois).not.toContain(`${TEXTOS_DA_LOJA.prazoAte} 16/10/2026`);
  });
});
