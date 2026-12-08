// @vitest-environment jsdom
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: (nome: string, args: unknown) => h.rpc(nome, args),
  },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ session: { user: { id: "adm-A" } } }),
}));

import { useCrmVisao, useCrmVisitas } from "@/hooks/useCrm";
import {
  cacheDaVisao,
  lerGeracaoDaVisaoDoCrm,
} from "@/lib/cache-da-visao-do-crm";
import type { IntervaloDeDatas, VisaoDoCrm, VisitasDoCrm } from "@/types/crm";
import { limparCachesDeAdmin } from "@/utils/admin_cache";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const VISITAS_JSON = (visitas: number) => ({
  contando_desde: "2026-09-01",
  visitas,
  canais: [{ canal: "direto", visitas }],
  previas: 0,
  periodo_completo: true,
});

const VISAO_JSON = {
  periodo: {
    receita: 1000,
    pedidos: 5,
    ticket_medio: 200,
    compradores: 4,
    novos_compradores: 2,
    recorrentes: 2,
  },
  anterior: {
    receita: 800,
    pedidos: 4,
    ticket_medio: 200,
    compradores: 3,
    novos_compradores: 1,
    recorrentes: 2,
  },
  funil: {
    carrinho: 10,
    checkout: 7,
    pedidos: 5,
    pagos: 4,
    entregues: 3,
  },
  canais: [],
  clientes: {
    total: 20,
    novos: 2,
    ativos: 10,
    recorrentes: 5,
    vip: 2,
    em_risco: 1,
    perdidos: 0,
    pediu_nao_pagou: 0,
    receita_em_risco: 0,
  },
};

describe("useCrm + cache-da-visao-do-crm — limpeza na saída, corrida em voo e LRU 12 (L19a)", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    limparCachesDeAdmin();
    cacheDaVisao.clear();
    h.rpc.mockReset();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => raiz.unmount());
    hospedeiro.remove();
    limparCachesDeAdmin();
    cacheDaVisao.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("limparCachesDeAdmin esvazia cacheDaVisao e sobe a geração da visão do CRM", () => {
    const geracaoAntes = lerGeracaoDaVisaoDoCrm();
    cacheDaVisao.set("2026-01-01:2026-01-31", {
      visao: { exemplo: true } as unknown as VisaoDoCrm,
      lidoEm: Date.now(),
    });
    expect(cacheDaVisao.size).toBe(1);

    limparCachesDeAdmin();

    expect(cacheDaVisao.size).toBe(0);
    expect(lerGeracaoDaVisaoDoCrm()).toBe(geracaoAntes + 1);
  });

  it("limparCachesDeAdmin limpa cacheDasVisitas e impede RPC crm_visitas em voo de repovoar", async () => {
    let ultimo!: { visitas: VisitasDoCrm | null; erro: boolean };
    function Sonda({ intervalo }: Readonly<{ intervalo: IntervaloDeDatas }>) {
      const lido = useCrmVisitas(intervalo, true);
      useEffect(() => {
        ultimo = lido;
      });
      return null;
    }

    const p1 = { inicio: "2026-01-01", fim: "2026-01-31" };
    h.rpc.mockResolvedValueOnce({ data: VISITAS_JSON(77), error: null });
    await act(async () => {
      raiz.render(<Sonda intervalo={p1} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });
    expect(ultimo.visitas?.visitas).toBe(77);

    // Logout limpa cacheDasVisitas: nova montagem vê null antes da RPC voltar.
    act(() => raiz.unmount());
    limparCachesDeAdmin();
    raiz = createRoot(hospedeiro);

    let resolverEmVoo!: (v: unknown) => void;
    h.rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverEmVoo = resolve;
        }),
    );

    await act(async () => {
      raiz.render(<Sonda intervalo={p1} />);
    });
    expect(ultimo.visitas).toBeNull();

    // Dispara a RPC (após debounce de 250ms) e faz novo logout enquanto ela está em voo.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(2);

    limparCachesDeAdmin();

    await act(async () => {
      resolverEmVoo({ data: VISITAS_JSON(999), error: null });
      await vi.advanceTimersByTimeAsync(0);
    });

    // A resposta atrasada pós-logout NÃO pode repovoar cacheDasVisitas.
    act(() => raiz.unmount());
    raiz = createRoot(hospedeiro);
    h.rpc.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => {
      raiz.render(<Sonda intervalo={p1} />);
    });
    expect(ultimo.visitas).toBeNull();
  });

  it("RPC crm_visao em voo durante limparCachesDeAdmin não repovoa cache nem dispara releitura automática", async () => {
    let ultimo!: ReturnType<typeof useCrmVisao>;
    function Sonda({ intervalo }: Readonly<{ intervalo: IntervaloDeDatas }>) {
      const lido = useCrmVisao(intervalo, true);
      useEffect(() => {
        ultimo = lido;
      });
      return null;
    }

    let resolverVisao!: (v: unknown) => void;
    h.rpc.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolverVisao = resolve;
        }),
    );

    const periodo = { inicio: "2026-02-01", fim: "2026-02-28" };
    await act(async () => {
      raiz.render(<Sonda intervalo={periodo} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);

    limparCachesDeAdmin();

    await act(async () => {
      resolverVisao({ data: VISAO_JSON, error: null });
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(cacheDaVisao.size).toBe(0);
    expect(ultimo.visao).toBeNull();
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it("cacheDasVisitas evicta o 1º período ao inserir o 13º (LRU 12)", async () => {
    function Sonda({ intervalo }: Readonly<{ intervalo: IntervaloDeDatas }>) {
      useCrmVisitas(intervalo, true);
      return null;
    }

    h.rpc.mockImplementation(
      async (_nome: string, args: { p_inicio: string }) => ({
        data: VISITAS_JSON(Number(args.p_inicio.slice(-2))),
        error: null,
      }),
    );

    // Insere 12 períodos distintos (dias 01..12).
    for (let dia = 1; dia <= 12; dia += 1) {
      const d = String(dia).padStart(2, "0");
      await act(async () => {
        raiz.render(
          <Sonda intervalo={{ inicio: `2026-05-${d}`, fim: `2026-05-${d}` }} />,
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
    }
    expect(h.rpc).toHaveBeenCalledTimes(12);

    // 1º período ainda está em cache (dentro do limite de 12): voltar a ele não chama RPC.
    // (Note: revisitar sem chamar RPC não reescreve no cache, mas o 13º deve evictar o mais antigo = dia 01.)
    await act(async () => {
      raiz.render(
        <Sonda intervalo={{ inicio: "2026-05-01", fim: "2026-05-01" }} />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(12);

    // Insere o 13º período (dia 13): evicta o 1º (dia 01).
    await act(async () => {
      raiz.render(
        <Sonda intervalo={{ inicio: "2026-05-13", fim: "2026-05-13" }} />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(13);

    // Voltar ao dia 01 agora precisa consultar de novo (foi evictado).
    await act(async () => {
      raiz.render(
        <Sonda intervalo={{ inicio: "2026-05-01", fim: "2026-05-01" }} />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(h.rpc).toHaveBeenCalledTimes(14);
  });
});
